// §5.1 one tick: ingest → cluster → read/score → books (gates, orders, exits) → learn → inbox → reports → health.
// Idempotent and stateless; a lease lock makes double-firing (cron-job.org + GitHub Actions) harmless.
import { and, eq, inArray, lt } from "drizzle-orm";
import { db, schema } from "./db/client";
import { acquireLock, releaseLock, currentConfig, flags as getFlags, getBooks, kvGet, kvSet, audit } from "./store";
import { seedOnce } from "./seed";
import { getCalendar } from "./alpaca/data";
import { getClock, paperGuard } from "./alpaca/client";
import { ingestAlpacaNews, ingestEdgar8k, ingestEdgarForm4, ingestCnbcEarnings, ingestWires, ingestFda, ingestFed, ingestHalts } from "./sources/feeds";
import { ingestSec13d, ingestAntitrust, ingestClinicalTrials, refreshTreasury, refreshUsaspending } from "./sources/extra";
import { finnhubWatchlist, ingestFinnhubNews, refreshEarningsCalendar, refreshFx, refreshMacro } from "./sources/context";
import { clusterNew, produceSignals } from "./pipeline/signals";
import { runBook } from "./pipeline/books";
import { learnFromClosedTrades, updateShadows } from "./learning/learn";
import { updateAnandPick } from "./shadow";
import { pollInbox } from "./inbox/imap";
import { processInbox } from "./inbox/process";
import { sendDueReports } from "./report";
import { sendMail, footerHtml, footerText } from "./mail/send";
import { env, missingEnv, singleBookMode } from "./env";

type StepResult = { step: string; status: "ok" | "skipped" | "error"; ms: number; detail?: unknown; error?: string };

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T | { error: string }> {
  return Promise.race([p, new Promise<{ error: string }>((res) => setTimeout(() => res({ error: `${label} timed out after ${ms / 1000}s — continues next tick` }), ms))]);
}

async function every(key: string, minutes: number, fn: () => Promise<unknown>) {
  const last = await kvGet<string>(`every:${key}`);
  if (last && Date.now() - new Date(last.value).getTime() < minutes * 60000 - 5000) return { skipped: true };
  const r = await fn();
  await kvSet(`every:${key}`, new Date().toISOString());
  return r;
}

export async function runTick(src: string, opts: { books?: string[] } = {}) {
  const started = Date.now();
  const holder = `${src}-${started}`;
  if (!(await acquireLock("tick", holder, 58))) return { ok: true, skipped: "another tick is running" };
  // a tick killed mid-run (crash, platform timeout) never writes its end — mark it so it doesn't show "running" forever
  await db().update(schema.ticks).set({ status: "abandoned", finishedAt: new Date() })
    .where(and(eq(schema.ticks.status, "running"), lt(schema.ticks.startedAt, new Date(Date.now() - 5 * 60000))));
  const tick = (await db().insert(schema.ticks).values({ src, status: "running" }).returning({ id: schema.ticks.id }))[0];
  const results: StepResult[] = [];
  const logs: string[] = [];
  const log = (m: string, extra?: object) => { logs.push(m + (extra ? ` ${JSON.stringify(extra).slice(0, 300)}` : "")); };
  const elapsed = () => (Date.now() - started) / 1000;

  const step = async (name: string, fn: () => Promise<unknown>, opts: { budget?: number } = {}) => {
    if (opts.budget && elapsed() > opts.budget) { results.push({ step: name, status: "skipped", ms: 0, detail: "time budget" }); return null; }
    const t0 = Date.now();
    try {
      const detail = await fn();
      const skipped = (detail as { skipped?: boolean })?.skipped === true;
      results.push({ step: name, status: skipped ? "skipped" : "ok", ms: Date.now() - t0, detail });
      await db().insert(schema.tickSteps).values({ tickId: tick.id, step: name, status: skipped ? "skipped" : "ok", ms: Date.now() - t0, detail: detail as object });
      return detail;
    } catch (e) {
      const msg = (e as Error).message;
      results.push({ step: name, status: "error", ms: Date.now() - t0, error: msg });
      await db().insert(schema.tickSteps).values({ tickId: tick.id, step: name, status: "error", ms: Date.now() - t0, error: msg.slice(0, 1000) });
      return null;
    }
  };

  try {
    paperGuard(); // R-01 at startup of every tick
    const missing = missingEnv();
    await step("seed", () => seedOnce());
    const cfgRow = await currentConfig();
    const cfg = cfgRow.params;
    const fl = await getFlags();
    const cal = await step("calendar", () => getCalendar()) as Awaited<ReturnType<typeof getCalendar>> | null || [];
    const clock = await step("clock", () => getClock("X").catch(() => getClock("P"))) as { is_open: boolean } | null;
    const marketOpen = !!clock?.is_open;
    const books = await getBooks();
    await step("account_pair_check", async () => {
      const a = books.find((b) => b.id === "X")?.accountNumber; const b = books.find((x) => x.id === "P")?.accountNumber;
      if (a && b && a === b) throw new Error("PRACTICE and PILOT keys point to the SAME account — halting entries");
      return { practice: a, pilot: b };
    });
    if (missing.length) log(`missing env: ${missing.join(", ")}`);

    // ---- ingest (parallel, each guarded) ----
    await step("ingest", async () => {
      const T = 18000;
      const r = await Promise.allSettled([
        withTimeout(ingestAlpacaNews(), T, "benzinga"),
        withTimeout(every("edgar", 1, () => ingestEdgar8k(marketOpen ? 10 : 15)), T, "sec_8k"),
        withTimeout(every("wires", 2, () => ingestWires()), T, "wires"),
        withTimeout(every("edgar_form4", marketOpen ? 2 : 15, () => ingestEdgarForm4(marketOpen ? 12 : 20)), T, "sec_form4"),
        withTimeout(every("cnbc_earnings", marketOpen ? 3 : 15, () => ingestCnbcEarnings()), T, "cnbc_earnings"),
        withTimeout(every("fda", 10, () => ingestFda()), T, "fda"),
        withTimeout(every("fed", 30, () => ingestFed()), T, "fed"),
        withTimeout(every("halts", marketOpen ? 1 : 30, () => ingestHalts()), T, "halts"),
        withTimeout(every("fx", 360, () => refreshFx()), T, "fx"),
        withTimeout(every("earnings", 60, () => refreshEarningsCalendar()), T, "earnings"),
        withTimeout(every("macro", 10, () => refreshMacro(cfg.vix_risk_off)), T, "macro"),
        withTimeout(every("sec_13d", marketOpen ? 5 : 20, () => ingestSec13d()), T, "sec_13d"),
        withTimeout(every("antitrust", 15, () => ingestAntitrust()), T, "antitrust"),
        withTimeout(every("clinical_trials", 30, () => ingestClinicalTrials()), T, "clinical_trials"),
        withTimeout(every("treasury", 180, () => refreshTreasury()), T, "treasury"),
        withTimeout(every("usaspending", 360, () => refreshUsaspending()), T, "usaspending"),
      ]);
      return r.map((x) => (x.status === "fulfilled" ? x.value : { error: (x.reason as Error)?.message }));
    });
    await step("cluster", () => clusterNew(150, Math.max(3000, Math.min(12000, (26 - elapsed()) * 1000))), { budget: 30 });
    const held = await db().select({ t: schema.trades.ticker }).from(schema.trades).where(inArray(schema.trades.status, ["open", "closing", "pending_entry"]));
    const heldSet = new Set(held.map((h) => h.t));
    await step("finnhub_news", () => every("finnhub_news", 15, async () => ingestFinnhubNews(await finnhubWatchlist([...heldSet]), Math.max(3000, Math.min(15000, (30 - elapsed()) * 1000)))), { budget: 25 });
    await step("signals", () => produceSignals({ cfg, configVersion: cfgRow.version, flags: fl, cal, heldTickers: heldSet }, elapsed() > 20 ? 6 : 20, Math.max(4000, Math.min(16000, (36 - elapsed()) * 1000))), { budget: 34 });
    await step("anand_pick", () => updateAnandPick());

    // ---- books (practice first, then pilot; isolated) ----
    const macro = (await db().select().from(schema.macroDaily).orderBy(schema.macroDaily.date).limit(400)).pop();
    if (opts.books) log(`books limited to: ${opts.books.join(", ")}`);
    if (singleBookMode()) log("single-book mode: PRACTICE keys not set — only the PILOT book runs");
    for (const b of (await getBooks()).filter((x) => (!opts.books || opts.books.includes(x.id)) && !(x.id === "X" && singleBookMode()))) {
      await step(`book_${b.id}`, () => runBook(b, { cfg, configVersion: cfgRow.version, cal, flags: fl, marketOpen, riskOff: !!macro?.riskOff }, (m, e) => log(`[${b.id}] ${m}`, e)));
    }

    await step("learn", () => learnFromClosedTrades(), { budget: 45 });
    await step("shadows", () => every("shadows", 5, () => updateShadows(cal, cfg.max_hold_trading_days)), { budget: 45 });
    if (fl.inbox_enabled) {
      await step("inbox_poll", () => every("inbox", 2, () => pollInbox()), { budget: 44 });
      await step("inbox_process", () => processInbox(5), { budget: 48 });
    }
    if (fl.reports_enabled) await step("reports", () => sendDueReports(), { budget: 50 });
    await step("alerts", () => sendAlerts(), { budget: 54 });
    await step("family_letter", () => every("family_letter", 60, () => sendFamilyLetterSample(cal)), { budget: 55 });
  } catch (e) {
    results.push({ step: "fatal", status: "error", ms: 0, error: (e as Error).message });
    await audit("system", "tick_fatal", { error: (e as Error).message });
  } finally {
    const errors = results.filter((r) => r.status === "error").length;
    await db().update(schema.ticks).set({ finishedAt: new Date(), status: errors ? (errors > 3 ? "error" : "partial") : "ok", summary: { logs: logs.slice(0, 60), steps: results.map((r) => ({ s: r.step, st: r.status, ms: r.ms, e: r.error?.slice(0, 200) })) } }).where(eq(schema.ticks.id, tick.id));
    await releaseLock("tick", holder);
  }
  return { ok: true, tickId: tick.id, seconds: elapsed(), steps: results.map((r) => `${r.step}:${r.status}${r.error ? `(${r.error.slice(0, 120)})` : ""}`), logs };
}

async function sendAlerts() {
  const rows = await db().select().from(schema.kv).where(and(inArray(schema.kv.key, ["alert:P:R-08", "alert:X:R-08"])));
  const out: string[] = [];
  for (const r of rows) {
    const v = r.value as { sent?: boolean; equity?: number };
    if (v.sent) continue;
    const bookId = r.key.split(":")[1];
    const to = bookId === "P" ? env("REPORT_TO") : env("PRACTICE_REPORT_TO");
    const res = await sendMail({ to: [to], subject: `[Anchorline ${bookId === "P" ? "Pilot" : "PRACTICE"}] Alert · R-08 drawdown halt — no new entries`, kind: "alert", relatedKey: r.key, bookId,
      html: `<p>Karthik — the ${bookId === "P" ? "Pilot" : "Practice"} book's equity fell to $${(v.equity ?? 0).toFixed(2)}, past the pilot drawdown limit. No new entries will be made for the rest of this book. Exits continue normally (stops, targets and time-stops are held at the broker).</p>${footerHtml()}`,
      text: `R-08 drawdown halt: equity $${(v.equity ?? 0).toFixed(2)}. No new entries for the rest of this book; exits continue.${footerText()}` });
    if (res.ok) await kvSet(r.key, { ...v, sent: true });
    out.push(`${r.key}:${res.ok}`);
  }
  return out;
}

/** §5.14: every Friday (last trading day of the week) after the close, email the F-07 letter as a SAMPLE to
 * PRACTICE_REPORT_TO only — never to the faculty address. Idempotent by date. */
async function sendFamilyLetterSample(cal: { date: string; close: string }[]) {
  const { etDate, etMinutes, etParts, hhmmToMin } = await import("./time");
  const today = etDate();
  const day = cal.find((c) => c.date === today);
  if (!day) return { skipped: true };
  const next = cal.find((c) => c.date > today);
  const lastOfWeek = !next || etParts(new Date(next.date + "T12:00:00Z")).dow === "Mon" || etParts().dow === "Fri";
  if (!lastOfWeek || etMinutes() < hhmmToMin(day.close) + 15) return { skipped: true };
  const to = env("PRACTICE_REPORT_TO");
  if (!to) return { skipped: true };
  const { familyLetter } = await import("./family");
  const { REP_FAMILY } = await import("./seed");
  const { defaultBookId } = await import("./metrics");
  const book = await defaultBookId();
  const l = await familyLetter(REP_FAMILY, book, true);
  if (!l) return { skipped: true };
  const html = `<div style="font-family:Inter,Arial,sans-serif;font-size:14px;white-space:pre-line">${l.text.replace(/</g, "&lt;")}</div><p style="font-size:12px;color:#666">Sample family letter (${REP_FAMILY}) — sent to the practice address only.${l.mode === "ai" ? " Wording smoothed by AI; every number checked against the records." : ""}</p>${footerHtml()}`;
  const r = await sendMail({ to: [to], subject: `[Anchorline] Weekly family letter (sample, ${REP_FAMILY}) · ${today}`, kind: "letter", relatedKey: `letter:${REP_FAMILY}:${today}`, html, text: l.text + footerText() });
  return { sent: r.ok };
}
