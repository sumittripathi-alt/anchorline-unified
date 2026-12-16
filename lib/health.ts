// R9 visible health. Anything failing turns it red and shows a banner on every page.
import { desc, eq, gte, sql, and, ne } from "drizzle-orm";
import { PERSONAL_STATUS, personalNote } from "./inbox/privacy";
import { db, schema } from "./db/client";
import { missingEnv } from "./env";
import { getBooks, kvGet } from "./store";
import { getSourceHealth } from "./sources/common";
import { CHANNELS } from "./sources/registry";
import { fmtIst } from "./time";
import { reportStatus } from "./report";
import { isPaperAccountNumber } from "./rules/gates";
import { minutesAgo, etDate } from "./time";
import { getCalendar } from "./alpaca/data";
import { isTradingDay } from "./calendar";

export type HealthItem = { name: string; ok: boolean; detail: string; severity?: "red" | "amber" };

export async function healthSnapshot() {
  const items: HealthItem[] = [];
  const missing = missingEnv();
  items.push({ name: "Environment", ok: missing.length === 0, detail: missing.length ? `missing: ${missing.join(", ")}` : "all required variables set", severity: "red" });
  let lastTickAt: Date | null = null; let bySrc: Record<string, Date> = {};
  try {
    const ticks = await db().select().from(schema.ticks).orderBy(desc(schema.ticks.startedAt)).limit(200);
    lastTickAt = ticks[0]?.startedAt ?? null;
    for (const t of ticks) if (t.src && !bySrc[t.src]) bySrc[t.src] = t.startedAt as Date;
    let marketDay = false;
    try { marketDay = isTradingDay(await getCalendar(), etDate()); } catch { /* ignore */ }
    const stale = minutesAgo(lastTickAt) > (marketDay ? 10 : 30);
    items.push({ name: "Scheduler", ok: !stale && !!lastTickAt, detail: lastTickAt ? `last tick ${Math.round(minutesAgo(lastTickAt))} min ago · ${Object.entries(bySrc).map(([k, v]) => `${k === "github" ? "github (backup — GitHub may delay scheduled runs)" : k}: ${Math.round(minutesAgo(v))}m`).join(" · ")}` : "no ticks yet — check the Cloudflare Worker cron (anchorline-tick)", severity: "red" });
    const lastErr = ticks.find((t) => t.status === "error");
    items.push({ name: "Last tick status", ok: ticks[0]?.status !== "error", detail: `${ticks[0]?.status ?? "—"}${lastErr ? ` · last error tick #${lastErr.id} ${Math.round(minutesAgo(lastErr.startedAt))} min ago` : ""}`, severity: "amber" });
  } catch (e) { items.push({ name: "Database", ok: false, detail: (e as Error).message, severity: "red" }); bySrc = {}; }

  try {
    const books = await getBooks();
    for (const b of books) {
      items.push({ name: `Alpaca ${b.name} account`, ok: b.configOk !== false, detail: `${b.accountNumber ? `acct …${b.accountNumber.slice(-4)}` : "not connected yet"} · margin×1 / no-shorting ${b.configOk === null ? "unchecked" : b.configOk ? "verified" : "DRIFT"}${b.configCheckedAt ? ` (${Math.round(minutesAgo(b.configCheckedAt))}m ago)` : ""}${b.status === "halted" ? ` · HALTED: ${b.haltedReason}` : ""}`, severity: "red" });
      const recon = await kvGet<{ orphans: { symbol: string }[] }>(`recon:${b.id}`);
      if (recon?.value?.orphans?.length) items.push({ name: `Reconcile ${b.name}`, ok: false, detail: `positions without a trade: ${recon.value.orphans.map((o) => o.symbol).join(", ")}`, severity: "red" });
    }
    const p = books.find((b) => b.id === "P"); const x = books.find((b) => b.id === "X");
    for (const b of [x, p]) if (b?.accountNumber) items.push({ name: `${b.name}: paper account (R-01b)`, ok: isPaperAccountNumber(b.accountNumber), detail: isPaperAccountNumber(b.accountNumber) ? `account …${b.accountNumber.slice(-4)} starts with "PA"` : `account does not start with "PA" — book halted`, severity: "red" });
    if (p && x?.accountNumber && p.accountNumber) items.push({ name: "Books use different accounts", ok: p.accountNumber !== x.accountNumber, detail: p.accountNumber !== x.accountNumber ? "yes" : "SAME ACCOUNT — entries halted", severity: "red" });
    if (p && etDate() < p.startDate) {
      const c = await kvGet<{ clean: boolean; orders: number; positions: number }>("clean:P");
      items.push({ name: "Pilot account clean", ok: !!c?.value?.clean, detail: c ? `${c.value.orders} orders · ${c.value.positions} positions before ${p.startDate}` : "not checked yet", severity: "red" });
    }
  } catch (e) { items.push({ name: "Books", ok: false, detail: (e as Error).message, severity: "red" }); }

  try {
    const sh = await getSourceHealth();
    for (const c of CHANNELS) {
      if (c.dropped) { items.push({ name: `Source · ${c.label}`, ok: true, detail: `dropped: ${c.dropped}`, severity: "amber" }); continue; }
      const h = sh.find((x) => x.channel === c.channel);
      const threshold = c.channel === "nasdaq_halts" ? 99999 : c.role === "trade" ? 360 : 1440;
      const ok = !!h?.lastOkAt && minutesAgo(h.lastOkAt) < threshold;
      items.push({ name: `Source · ${c.label}`, ok: c.channel === "nasdaq_halts" ? true : ok, detail: h ? `${h.lastOkAt ? `ok ${Math.round(minutesAgo(h.lastOkAt))}m ago` : "never ok"} · last +${h.lastCount} · total ${h.itemsTotal}${h.lastError && (!h.lastOkAt || (h.lastErrorAt && h.lastErrorAt > h.lastOkAt)) ? ` · error: ${h.lastError.slice(0, 120)}` : ""}` : "not polled yet", severity: c.role === "trade" && ["benzinga", "sec_8k"].includes(c.channel) ? "red" : "amber" });
    }
  } catch { /* ignore */ }

  try {
    const since = new Date(Date.now() - 24 * 3600_000);
    const ai = await db().select({ total: sql<number>`count(*)`, failed: sql<number>`sum(case when ok then 0 else 1 end)` }).from(schema.aiCalls).where(gte(schema.aiCalls.at, since));
    const tot = Number(ai[0]?.total ?? 0), failed = Number(ai[0]?.failed ?? 0);
    const lastErr = await db().select({ error: schema.aiCalls.error, model: schema.aiCalls.model, at: schema.aiCalls.at }).from(schema.aiCalls).where(sql`${schema.aiCalls.ok} = false`).orderBy(sql`${schema.aiCalls.at} desc`).limit(1);
    const le = lastErr[0];
    // Show the newest failure so key/model problems are visible without DB access; strip anything key-like.
    const leText = le?.error ? ` · last error (${le.model ?? "?"}, ${Math.round(minutesAgo(le.at as Date))}m ago): ${le.error.replace(/"[^"]*"/g, '"***"').replace(/'[^']*'/g, "'***'").replace(/[A-Za-z0-9._~+\/=-]{20,}/g, "***").slice(0, 200)}` : "";
    items.push({ name: "AI calls (24 h)", ok: tot === 0 || failed / tot < 0.3, detail: `${tot} calls · ${failed} failed${leText}`, severity: "amber" });
    for (const r of await reportStatus()) {
      const lastOk = !r.last || r.last.status === "sent";
      items.push({ name: `Daily report · ${r.name}`, ok: lastOk, severity: "amber",
        detail: `${r.next ? `next ${fmtIst(r.next.due)} (for ${r.next.date})` : "no more reports due"} · to ${r.to.join(", ")} · from ${r.from}${r.last ? ` · last: "${r.last.subject}" — ${r.last.status}${r.last.at ? ` ${fmtIst(r.last.at)}` : ""}` : " · none sent yet"}` });
    }
    const fr = await aiFailures();
    const fmt = (b: Record<string, number>) => AI_REASONS.map((k) => `${AI_REASON_LABEL[k]} ${b[k] ?? 0}`).join(" · ");
    items.push({ name: "AI failures by reason", ok: !fr.amber, detail: `last hour: ${fr.hour.failed}/${fr.hour.total} failed (${(fr.hour.rate * 100).toFixed(1)}%) — ${fmt(fr.hour.by)} · 24 h: ${fr.day.failed}/${fr.day.total} — ${fmt(fr.day.by)}`, severity: "amber" });
    const out = await db().select({ status: schema.emailsOut.status, c: sql<number>`count(*)` }).from(schema.emailsOut).groupBy(schema.emailsOut.status);
    const inn = await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(ne(schema.emailsIn.status, PERSONAL_STATUS));
    const pers = await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(eq(schema.emailsIn.status, PERSONAL_STATUS));
    const failedOut = Number(out.find((o) => o.status === "failed")?.c ?? 0);
    const pendingIn = await db().select({ c: sql<number>`count(*)` }).from(schema.emailsIn).where(and(eq(schema.emailsIn.status, "retry")));
    items.push({ name: "Email", ok: failedOut === 0 && Number(pendingIn[0]?.c ?? 0) === 0, detail: `in ${inn[0]?.c ?? 0} · out sent ${out.find((o) => o.status === "sent")?.c ?? 0} · failed ${failedOut} · retrying ${pendingIn[0]?.c ?? 0} · ${personalNote(Number(pers[0]?.c ?? 0))}`, severity: "amber" });
  } catch { /* ignore */ }

  const red = items.filter((i) => !i.ok && i.severity !== "amber");
  return { ok: red.length === 0, items, red: red.map((r) => `${r.name}: ${r.detail}`), lastTickAt };
}

/** Cheap version for the banner on every page (3 queries). Full detail lives on /health. */
/** P1-3: AI call failures by reason, last hour and last 24 h. Amber when > 5% of the last hour's calls failed
 *  (at least 5 calls, so one failure overnight doesn't raise a banner). */
export const AI_REASONS = ["schema_invalid", "timeout", "quota", "other"] as const;
export const AI_REASON_LABEL: Record<string, string> = { schema_invalid: "schema invalid", timeout: "timeout", quota: "quota", other: "other" };
export async function aiFailures() {
  const r = await db().execute(sql`SELECT (at > now() - interval '1 hour') AS hr, failure_reason AS reason, ok, COUNT(*)::int AS n
    FROM ai_calls WHERE at > now() - interval '24 hours' AND cache_hit = false GROUP BY 1, 2, 3`);
  const rows = (r.rows ?? []) as { hr: boolean; reason: string | null; ok: boolean; n: number }[];
  const agg = (hourOnly: boolean) => {
    const sel = rows.filter((x) => !hourOnly || x.hr);
    const total = sel.reduce((a, x) => a + x.n, 0); const by: Record<string, number> = {};
    for (const x of sel) if (!x.ok) by[x.reason ?? "other"] = (by[x.reason ?? "other"] ?? 0) + x.n;
    const failed = Object.values(by).reduce((a, b) => a + b, 0);
    return { total, failed, rate: total ? failed / total : 0, by };
  };
  const hour = agg(true), day = agg(false);
  return { hour, day, amber: hour.total >= 5 && hour.rate > 0.05 };
}

export async function quickHealth() {
  const red: string[] = [];
  const amber: string[] = [];
  try {
    const f = await aiFailures();
    if (f.amber) {
      const top = Object.entries(f.hour.by).sort((a, b) => b[1] - a[1])[0];
      amber.push(`AI failures ${(f.hour.rate * 100).toFixed(0)}% in the last hour (${f.hour.failed} of ${f.hour.total}${top ? `, mostly ${AI_REASON_LABEL[top[0]] ?? top[0]}` : ""}) — the rules-only reader takes over for failed calls`);
    }
  } catch { /* ignore */ }
  const missing = missingEnv();
  if (missing.length) red.push(`Missing configuration: ${missing.join(", ")}`);
  let lastTickAt: Date | null = null;
  try {
    const t = await db().select().from(schema.ticks).orderBy(desc(schema.ticks.startedAt)).limit(1);
    lastTickAt = (t[0]?.startedAt as Date) ?? null;
    const books = await getBooks();
    for (const b of books) {
      if (b.status === "halted") red.push(`${b.name} book halted: ${b.haltedReason}`);
      if (b.configOk === false) red.push(`${b.name} account settings drifted (margin/shorting) — entries paused`);
    }
    const p = books.find((b) => b.id === "P"), x = books.find((b) => b.id === "X");
    if (p?.accountNumber && x?.accountNumber && p.accountNumber === x.accountNumber) red.push("Pilot and Practice use the same Alpaca account — entries halted");
    if (!lastTickAt) red.push("No scheduler ticks yet");
    else {
      const age = minutesAgo(lastTickAt);
      const et = new Date().toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", hour12: false });
      const marketish = !/Sat|Sun/.test(et) && (() => { const h = Number(et.split(", ")[1]); return h >= 9 && h < 16; })();
      if (age > (marketish ? 10 : 45)) red.push(`Scheduler stale: last tick ${Math.round(age)} min ago`);
    }
  } catch (e) { red.push(`Database unreachable: ${(e as Error).message.slice(0, 120)}`); }
  return { ok: red.length === 0, red, amber, lastTickAt };
}
