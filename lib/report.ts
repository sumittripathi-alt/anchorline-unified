// §5.9 daily report per book at report_time_ist on each of its trading days + final wrap. Self-healing, idempotent.
import { PERSONAL_STATUS, personalNote } from "./inbox/privacy";
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "./db/client";
import { env, siteUrl, senderAddress } from "./env";
import { bookEnd, currentConfig, getBooks, kvGet, latestFx, type Book } from "./store";
import { sectorExposure } from "./rules/gates";
import { getCalendar } from "./alpaca/data";
import { closeMinus, isTradingDay, tradingDaysBetween, type CalDay } from "./calendar";
import { bookSummary, weeks, costTotals, missedTickMinutes } from "./metrics";
import { sendMail, esc, footerHtml, footerText } from "./mail/send";
import { generateText, numbersGrounded } from "./ai/client";
import { SUMMARY_SYSTEM } from "./ai/prompts";
import { PARAM_LABELS, fmtParam, type ConfigKey } from "./config/schema";
import { STATUS_ICON } from "./learning/trust";
import { EVENT_LABEL } from "./rules/read";
import { etDate, fmtDay, fmtEt, fmtIst, minutesAgo } from "./time";
import { getSourceHealth } from "./sources/common";

const RULE_WORDS: Record<string, string> = { "R-X1": "stop-loss hit (held at the broker)", "R-X2": "take-profit hit", "R-X3": "breakeven stop", "R-X4": "sold on adverse news", "R-X5": "time-stop (3-trading-day limit)", "R-X6": "trimmed for the position cap", "R-X7": "book end — flattened", "R-X8": "Karthik's condition change" };
const ruleWords = (r: string | null) => r ? (RULE_WORDS[r.slice(0, 4)] ?? r) : "—";

const usd = (n: number | null | undefined, d = 2) => n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
const pct = (n: number | null | undefined, d = 2) => n === null || n === undefined ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(d)}%`;
const inr = (n: number, rate: number) => `₹${Math.round(n * rate).toLocaleString("en-IN")}`;

/** IST due time for a report on ET trading date D: D at report_time_ist (+05:30). */
export function reportDueAt(date: string, reportTimeIst: string) {
  return new Date(`${date}T${reportTimeIst}:00+05:30`);
}

export async function reportsDue(force = false) {
  const books = await getBooks();
  const cfg = (await currentConfig()).params;
  const cal = await getCalendar();
  const out: { book: string; key: string; due: Date; kind: "report" | "wrap"; date: string }[] = [];
  const today = etDate();
  for (const b of books) {
    const end = bookEnd(b, cfg);
    const days = tradingDaysBetween(cal, b.startDate, end);
    for (const d of days) {
      if (d > today) continue;
      const due = reportDueAt(d, cfg.report_time_ist);
      if (Date.now() >= due.getTime() || force) out.push({ book: b.id, key: `report:${b.id}:${d}`, due, kind: "report", date: d });
    }
    if (days.length) {
      const last = days[days.length - 1];
      const wrapDue = new Date(closeMinus(cal, last, 0).getTime() + 30 * 60000);
      if (Date.now() >= wrapDue.getTime()) out.push({ book: b.id, key: `wrap:${b.id}`, due: wrapDue, kind: "wrap", date: last });
    }
  }
  // only those not yet sent, and only recent ones (don't backfill reports older than 36 h)
  const sent = await db().select({ k: schema.emailsOut.relatedKey, s: schema.emailsOut.status }).from(schema.emailsOut).where(inArray(schema.emailsOut.kind, ["report", "wrap"]));
  const sentSet = new Set(sent.filter((x) => x.s === "sent").map((x) => x.k));
  return out.filter((r) => !sentSet.has(r.key) && (force || Date.now() - r.due.getTime() < 36 * 3600_000));
}

export async function sendDueReports() {
  const due = await reportsDue();
  const res: string[] = [];
  for (const r of due) {
    const books = await getBooks();
    const b = books.find((x) => x.id === r.book)!;
    const built = await buildReport(b, r.date, r.kind);
    const to = b.id === "P" ? [env("REPORT_TO"), ...(await currentConfig()).params.extra_report_recipients] : [env("PRACTICE_REPORT_TO")];
    const s = await sendMail({ to, subject: built.subject, html: built.html, text: built.text, kind: r.kind, relatedKey: r.key, bookId: b.id });
    res.push(`${r.key}: ${s.ok ? "sent" : s.error}`);
  }
  return res;
}

export async function buildReport(b: Book, date: string, kind: "report" | "wrap") {
  const cfgRow = await currentConfig();
  const cfg = cfgRow.params;
  const cal: CalDay[] = await getCalendar();
  const fx = await latestFx();
  const s = await bookSummary(b.id);
  // window: since the previous report of this book (or book start)
  const prev = await db().select().from(schema.emailsOut).where(and(eq(schema.emailsOut.bookId, b.id), inArray(schema.emailsOut.kind, ["report", "wrap"]), eq(schema.emailsOut.status, "sent"))).orderBy(desc(schema.emailsOut.sentAt)).limit(1);
  const since = prev[0]?.sentAt ? new Date(prev[0].sentAt) : new Date(`${b.startDate}T00:00:00-05:00`);
  const bought = s.trades.filter((t) => t.entryTime && new Date(t.entryTime) >= since);
  const sold = s.trades.filter((t) => t.status === "closed" && t.exitTime && new Date(t.exitTime) >= since);
  const holding = s.live;
  // change since previous report
  const eqAtPrev = await db().select().from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, b.id), sql`${schema.equitySnapshots.at} <= ${since.toISOString()}`)).orderBy(desc(schema.equitySnapshots.at)).limit(1);
  const prevEq = eqAtPrev[0]?.equity ?? b.startEquity;
  const chg = s.equity - prevEq; const chgPct = (chg / prevEq) * 100;
  const label = b.id === "P" ? "[Anchorline Pilot]" : "[Anchorline PRACTICE]";
  const dayLabel = fmtDay(date);
  const quiet = !bought.length && !sold.length;
  const subject = kind === "wrap"
    ? `${label} Final wrap · ${b.name} book ${b.startDate} → ${bookEnd(b, cfg)} · ${s.completedCount} completed trades · ${usd(s.pnl, 0)} (${pct(s.pnlPct)})`
    : `${label} Daily report · ${dayLabel} · ${quiet ? "No trades — reason inside" : `${bought.length} bought · ${sold.length} sold · ${chg >= 0 ? "+" : "−"}${usd(Math.abs(chg), 0).replace("$", "$")} (${pct(chgPct)})`}`;

  // staleness
  const lastTick = await db().select().from(schema.ticks).orderBy(desc(schema.ticks.startedAt)).limit(1);
  const sh = await getSourceHealth();
  const staleSources = sh.filter((x) => ["benzinga", "sec_8k"].includes(x.channel) && minutesAgo(x.lastOkAt) > 360).map((x) => x.channel);
  const stale = minutesAgo(lastTick[0]?.startedAt) > 30 || staleSources.length > 0;

  // pipeline since window
  const counts = await db().execute(sql`SELECT
    (SELECT COUNT(*) FROM news_items WHERE fetched_at >= ${since.toISOString()}) AS items,
    (SELECT COUNT(*) FROM signals WHERE at >= ${since.toISOString()} AND score IS NOT NULL) AS scored,
    (SELECT COALESCE(MAX(score),0) FROM signals WHERE at >= ${since.toISOString()}) AS best`);
  const cr = (counts.rows?.[0] ?? {}) as Record<string, string>;
  const near = await db().select().from(schema.signals).where(and(gte(schema.signals.at, since), inArray(schema.signals.decision, ["near_miss", "candidate", "rejected"]), sql`${schema.signals.score} IS NOT NULL`)).orderBy(desc(schema.signals.score)).limit(3);
  const blockedHere = await db().select().from(schema.signals).where(and(gte(schema.signals.at, since), sql`${schema.signals.bookResults} ? ${b.id}`)).limit(10);

  const configChanges = await db().select().from(schema.configVersions).where(gte(schema.configVersions.createdAt, since)).orderBy(desc(schema.configVersions.version));
  const inboxAll = await db().select().from(schema.emailsIn).where(and(gte(schema.emailsIn.createdAt, since), eq(schema.emailsIn.rehearsal, false))).orderBy(desc(schema.emailsIn.receivedAt));
  const inbox = inboxAll.filter((e) => e.status !== PERSONAL_STATUS); const personalCount = inboxAll.length - inbox.length;
  const trustMoves = await db().select().from(schema.sourceTrustHistory).where(gte(schema.sourceTrustHistory.at, since)).orderBy(desc(schema.sourceTrustHistory.at)).limit(15);
  const statusChanges = trustMoves.filter((t) => t.statusAfter !== t.statusBefore);
  const costs = await costTotals();
  const gaps = await missedTickMinutes();
  const failedAi = await db().select({ c: sql<number>`count(*)` }).from(schema.aiCalls).where(and(gte(schema.aiCalls.at, since), eq(schema.aiCalls.ok, false)));
  const wk = (await weeks()).filter((w) => w.bookId === b.id || (b.id === "P" && w.bookId === "X"));
  const thisWeek = wk.find((w) => w.bookId === b.id && w.inProgress) ?? wk.filter((w) => w.bookId === b.id).pop();
  const lastWeek = thisWeek ? wk[wk.indexOf(thisWeek) - 1] : undefined;
  const heldTickers = holding.map((t) => t.ticker);
  const earnings = heldTickers.length ? await db().select().from(schema.earningsCalendar).where(inArray(schema.earningsCalendar.symbol, heldTickers)) : [];
  const macro = (await db().select().from(schema.macroDaily).orderBy(desc(schema.macroDaily.date)).limit(1))[0];
  const slots = cfg.max_open_positions - holding.length;

  // ----- HTML -----
  const th = (h: string[]) => `<tr style="background:#f5f5f7">${h.map((x) => `<th style="padding:6px 8px;text-align:left;font-weight:600;font-size:12px">${x}</th>`).join("")}</tr>`;
  const td = (v: string) => `<td style="padding:6px 8px;border-bottom:1px solid #eee;font-size:13px;vertical-align:top">${v}</td>`;
  const tbl = (head: string[], rows: string[][]) => `<table style="border-collapse:collapse;width:100%;margin:6px 0 14px">${th(head)}${rows.map((r) => `<tr>${r.map(td).join("")}</tr>`).join("")}</table>`;
  const H = (n: number, t: string) => `<h3 style="font-size:15px;margin:22px 0 6px">${n}. ${t}</h3>`;
  const link = (u: string | null, t: string) => u ? `<a href="${esc(u)}">${esc(t)}</a>` : esc(t);
  const page = (id: string) => `<a href="${siteUrl()}/trades/${id}">${id}</a>`;

  const factsForAi = [
    `Book ${b.name}; equity ${usd(s.equity)}; change since last report ${usd(chg)} (${pct(chgPct)}); since start ${usd(s.pnl)} (${pct(s.pnlPct)}); S&P 500 same period ${pct(s.spyRet)}`,
    `Bought ${bought.length}: ${bought.map((t) => t.ticker).join(", ") || "none"}; sold ${sold.length}: ${sold.map((t) => `${t.ticker} ${pct(t.pnlPct)}`).join(", ") || "none"}; completed trades ${s.completedCount} of 20`,
    `Items read ${cr.items}; scored ${cr.scored}; best score ${Number(cr.best).toFixed(1)} vs bar ${cfg.entry_threshold_half}`,
  ].join("\n");
  const ai = await generateText("report_summary", SUMMARY_SYSTEM, factsForAi);
  const aiOk = ai.ok && ai.text && numbersGrounded(ai.text, factsForAi);

  let n = 0;
  const parts: string[] = [];
  parts.push(`<div style="font-family:Inter,Arial,sans-serif;color:#111;max-width:780px">`);
  if (stale) parts.push(`<p style="background:#fff4e5;border:1px solid #f5c26b;padding:10px;border-radius:8px"><b>Data may be stale:</b> ${minutesAgo(lastTick[0]?.startedAt) > 30 ? `last successful tick ${fmtIst(lastTick[0]?.startedAt)}` : ""} ${staleSources.length ? `· stale sources: ${staleSources.join(", ")}` : ""}. Numbers below are from the latest stored state.</p>`);
  if (b.id === "X") parts.push(`<p style="color:#7a5b00"><b>Practice book</b> — its own paper account, not the graded pilot account.</p>`);
  parts.push(`<p>Good evening Karthik — here is ${kind === "wrap" ? "the final wrap" : "tonight's report"} for the <b>${b.name}</b> book (${dayLabel}).</p>`);
  if (aiOk) parts.push(`<p style="background:#f6fbe6;border-left:3px solid #9ccc2b;padding:8px 12px"><span style="font-size:11px;color:#5b7a00;font-weight:700">AI SUMMARY</span><br/>${esc(ai.text).replace(/\n/g, "<br/>")}</p>`);

  parts.push(H(++n, "Headline"));
  parts.push(tbl(["Portfolio value", "Since last report", "Since start", "S&P 500 (same period)", "Cash", "Completed trades", "Rule breaches", "Conditions"], [[
    `<b>${usd(s.equity)}</b><br/><span style="color:#777">${inr(s.equity, fx.rate)}</span>`, `${usd(chg)} (${pct(chgPct)})`, `${usd(s.pnl)} (${pct(s.pnlPct)})`, pct(s.spyRet),
    `${s.cashPct.toFixed(1)}%`, `<b>${s.completedCount} / 20</b>`, `<b>${s.breaches.length}</b>`, `v${cfgRow.version}`]]));
  if (thisWeek) parts.push(`<p style="font-size:13px;color:#444">${thisWeek.label}${thisWeek.inProgress ? ` (day ${thisWeek.daysElapsed} of ${thisWeek.days.length})` : ""}: ${usd(thisWeek.pnl)} (${pct(thisWeek.pnlPct)}) vs S&P 500 ${pct(thisWeek.spyRet)}${lastWeek ? ` · ${lastWeek.label}: ${usd(lastWeek.pnl)} (${pct(lastWeek.pnlPct)})${lastWeek.bookId !== thisWeek.bookId ? " — practice vs pilot, different accounts" : ""}` : ""}.</p>`);

  parts.push(H(++n, "Bought"));
  parts.push(bought.length ? tbl(["Trade", "Shares @ fill", "% of portfolio", "News (source, trust)", "Quote", "Score", "Exit plan"], bought.map((t) => [
    `${page(t.id)}<br/><b>${t.ticker}</b>`, `${t.qty} @ ${usd(t.entryPrice)}`, `${(t.sizePct ?? 0).toFixed(2)}%`,
    `${link(t.newsUrl, t.newsHeadline || "news")}<br/><span style="color:#777">${esc(t.sourceKey)} · trust ${(t.trustAtEntry ?? 0).toFixed(2)}</span>`,
    `<i>"${esc((t.newsQuote || "").slice(0, 220))}"</i>`, `${(t.score ?? 0).toFixed(1)} (${t.band})`,
    `stop ${usd(t.stopPrice)} · target ${usd(t.targetPrice)}<br/><b>sell by ${fmtEt(t.sellBy)}</b>`])) : `<p style="font-size:13px">Nothing bought since the last report.</p>`);

  parts.push(H(++n, "Sold"));
  parts.push(sold.length ? tbl(["Trade", "Entry → exit", "P&L", "Held", "Exit rule", "vs benchmark", "Verdict"], sold.map((t) => [
    `${page(t.id)}<br/><b>${t.ticker}</b>`, `${usd(t.entryPrice)} → ${usd(t.exitPrice)}`, `${usd(t.pnlUsd)} (${pct(t.pnlPct)})`,
    `${t.entryTime && t.exitTime ? tradingDaysBetween(cal, etDate(new Date(t.entryTime)), etDate(new Date(t.exitTime))).length : "—"} day(s)`,
    `${esc(t.exitRule)} — ${ruleWords(t.exitRule)}`, `SPY ${pct(t.spyReturn)}${t.sectorEtf && t.sectorEtf !== "SPY" ? ` · ${t.sectorEtf} ${pct(t.sectorReturn)}` : ""}<br/>excess ${pct(t.excess)}`,
    `${t.verdict === "right" ? "✅ right" : "❌ wrong"}<br/><span style="color:#777;font-size:12px">${esc((t.lessonText || "").slice(0, 160))}</span>`])) : `<p style="font-size:13px">Nothing sold since the last report.</p>`);

  parts.push(H(++n, "Still holding"));
  {
    const snap = await kvGet<{ equity: number; positions: { sector?: string; marketValue: number }[] }>(`positions:${b.id}`);
    const ex = sectorExposure((snap?.value?.positions ?? []).map((p) => ({ sector: p.sector ?? null, value: p.marketValue })), snap?.value?.equity ?? s.equity);
    parts.push(`<p style="font-size:13px"><b>Sector exposure</b> (limits ${cfg.max_positions_per_sector} positions and ${cfg.max_sector_pct}% per sector): ${ex.length ? ex.map((e) => `${esc(e.sector)} ${e.count} · ${e.pct.toFixed(1)}%`).join(" · ") : "none — all cash"}.</p>`);
  }
  parts.push(holding.length ? tbl(["Trade", "Entry", "Unrealised", "Day", "Sell by"], holding.map((t) => [
    `${page(t.id)} <b>${t.ticker}</b>`, usd(t.entryPrice), "see dashboard (live)", `${t.entryTime ? tradingDaysBetween(cal, etDate(new Date(t.entryTime)), etDate()).length : 1} of ${cfg.max_hold_trading_days}`, fmtEt(t.sellBy)])) : `<p style="font-size:13px">No open positions.</p>`);

  parts.push(H(++n, quiet ? "Why nothing was done" : "What the system read"));
  parts.push(`<p style="font-size:13px">Read <b>${cr.items}</b> items → <b>${cr.scored}</b> events passed the filters and were scored → best score <b>${Number(cr.best).toFixed(1)}</b> vs the bar of <b>${cfg.entry_threshold_half}</b>.${quiet ? " A trade without a good reason is worse than no trade, so the system waited." : ""}</p>`);
  if (near.length) parts.push(tbl(["Ticker", "Score", "Headline", "What stopped it"], near.map((x) => {
    const c = (x.context || {}) as { url?: string; headline?: string }; const br = ((x.bookResults || {}) as Record<string, { rule?: string; detail?: string }>)[b.id];
    return [`<b>${x.ticker}</b>`, (x.score ?? 0).toFixed(1), link(c.url || null, (c.headline || "").slice(0, 90)), esc(br ? `${br.rule}: ${br.detail}` : `${x.rejectRule ?? ""} ${x.rejectDetail ?? (x.decision === "candidate" ? "candidate — entry gates pending/outside hours" : "")}`)];
  })));
  void blockedHere;

  parts.push(H(++n, "Conditions in force"));
  parts.push(`<p style="font-size:13px">v${cfgRow.version}: max position ${cfg.position_limit_pct}% · cash floor ${cfg.cash_floor_pct}% · max hold ${cfg.max_hold_trading_days} trading days · max ${cfg.max_open_positions} positions · entry bar ${cfg.entry_threshold_half}/${cfg.entry_threshold_full}${cfg.blocked_sectors.length ? ` · blocked sectors: ${cfg.blocked_sectors.join(", ")}` : ""}${cfg.trading_paused ? " · <b>new entries paused</b>" : ""}${cfg.flatten_all_by ? ` · flatten by ${fmtEt(cfg.flatten_all_by)}` : ""}.</p>`);
  if (configChanges.length) parts.push(`<ul style="font-size:13px">${configChanges.map((c) => `<li><b>v${c.version}</b> (${fmtIst(c.effectiveAt)}): ${esc(c.summary)}${c.sourceEmailId ? ` — from email #${c.sourceEmailId}` : ""}</li>`).join("")}</ul>`);

  parts.push(H(++n, "Inbox"));
  parts.push(inbox.length ? tbl(["Received", "From", "Subject", "Authorised", "What was done"], inbox.map((e) => [fmtIst(e.receivedAt), esc(e.fromAddr), esc(e.subject), e.authorised ? "yes" : "no", esc(e.actionSummary || e.status)])) : `<p style="font-size:13px">No pilot-related emails received since the last report.</p>`);
  if (personalCount) parts.push(`<p style="font-size:12px;color:#666">${personalNote(personalCount)}.</p>`);

  parts.push(H(++n, "Sources"));
  parts.push(statusChanges.length || trustMoves.length ? `<ul style="font-size:13px">${(statusChanges.length ? statusChanges : trustMoves.slice(0, 6)).map((t) => `<li>${STATUS_ICON[t.statusAfter || "neutral"]} ${esc(t.sourceKey)}: ${(t.before ?? 0).toFixed(2)} → ${(t.after ?? 0).toFixed(2)}${t.statusAfter !== t.statusBefore ? ` (${t.statusBefore} → <b>${t.statusAfter}</b>)` : ""}${t.tradeId ? ` — after ${t.tradeId}` : " — shadow"}</li>`).join("")}</ul>` : `<p style="font-size:13px">No trust changes (trust only moves when a trade closes).</p>`);

  parts.push(H(++n, "Running cost"));
  parts.push(`<p style="font-size:13px">AI: last 24 h <b>$${costs.last24.toFixed(4)}</b> (${inr(costs.last24, fx.rate)}) · cumulative <b>$${costs.total.toFixed(4)}</b> (${inr(costs.total, fx.rate)}). Infra: $0 (Vercel Hobby + Neon free tier). FX ${fx.rate.toFixed(2)} ₹/$ (${esc(fx.source)}).</p>`);

  parts.push(H(++n, "System health"));
  parts.push(`<p style="font-size:13px">Longest tick gap in market hours: ${gaps.maxGap.toFixed(0)} min · failed AI calls: ${failedAi[0]?.c ?? 0} · stale sources: ${staleSources.join(", ") || "none"} · unreconciled positions: ${s.unreconciled}.</p>`);

  parts.push(H(++n, kind === "wrap" ? "Final position" : "Tonight"));
  parts.push(`<p style="font-size:13px">Cash available ${usd(s.cash, 0)} (${s.cashPct.toFixed(1)}%) · open slots ${slots} · regime: ${macro?.riskOff ? "risk-off (half sizes)" : "normal"}${macro?.vix ? ` (VIX ${macro.vix})` : ""}${earnings.length ? ` · earnings on holdings: ${earnings.map((e) => `${e.symbol} ${e.date} ${e.hour || ""}`).join(", ")}` : ""}${Array.isArray(macro?.releases) && (macro.releases as string[]).length ? ` · economic releases today: ${(macro.releases as string[]).slice(0, 5).join(", ")}` : ""}. Full pre-market brief: <a href="${siteUrl()}/brief">${siteUrl()}/brief</a></p>`);
  parts.push(footerHtml(), `</div>`);

  const text = [
    subject, "", stale ? "DATA MAY BE STALE — see dashboard." : "",
    `Equity ${usd(s.equity)} | since last report ${usd(chg)} (${pct(chgPct)}) | since start ${usd(s.pnl)} (${pct(s.pnlPct)}) | S&P 500 ${pct(s.spyRet)} | completed ${s.completedCount}/20 | breaches ${s.breaches.length} | conditions v${cfgRow.version}`,
    "", "BOUGHT:", ...(bought.length ? bought.map((t) => `- ${t.id} ${t.ticker} ${t.qty} @ ${usd(t.entryPrice)} | ${t.newsHeadline} | ${t.newsUrl} | score ${(t.score ?? 0).toFixed(1)} | sell by ${fmtEt(t.sellBy)}`) : ["- nothing"]),
    "", "SOLD:", ...(sold.length ? sold.map((t) => `- ${t.id} ${t.ticker} ${usd(t.entryPrice)} -> ${usd(t.exitPrice)} ${usd(t.pnlUsd)} (${pct(t.pnlPct)}) ${t.exitRule} excess ${pct(t.excess)} ${t.verdict}`) : ["- nothing"]),
    "", `READ: ${cr.items} items -> ${cr.scored} scored -> best ${Number(cr.best).toFixed(1)} vs bar ${cfg.entry_threshold_half}`,
    ...near.map((x) => `- near miss ${x.ticker} ${(x.score ?? 0).toFixed(1)}: ${x.rejectDetail ?? ""}`),
    "", `INBOX: ${inbox.length} pilot-related email(s)${personalCount ? `; ${personalNote(personalCount)}` : ""}`, ...inbox.map((e) => `- ${e.fromAddr}: ${e.subject} -> ${e.actionSummary}`),
    "", `COST: last 24h $${costs.last24.toFixed(4)}; cumulative $${costs.total.toFixed(4)}`,
  ].join("\n") + footerText();

  void EVENT_LABEL; void PARAM_LABELS; void fmtParam; void isTradingDay; void senderAddress;
  return { subject, html: parts.join("\n"), text };
}
export type { ConfigKey };

/** P1-7: for Health — each book's next report (due time, recipient, sender) and the last one sent (subject, status). */
export async function reportStatus() {
  const books = await getBooks();
  const cfg = (await currentConfig()).params;
  const cal = await getCalendar();
  const today = etDate();
  const rows = await db().select().from(schema.emailsOut).where(inArray(schema.emailsOut.kind, ["report", "wrap"])).orderBy(desc(schema.emailsOut.id)).limit(50);
  const mask = (a: string) => a.replace(/^([^@]{0,2})[^@]*@/, "$1•••@");
  return books.map((b) => {
    const end = bookEnd(b, cfg);
    const days = tradingDaysBetween(cal, b.startDate, end);
    const sentKeys = new Set(rows.filter((r) => r.status === "sent").map((r) => r.relatedKey));
    const nextDay = days.find((d) => d >= today && !sentKeys.has(`report:${b.id}:${d}`));
    const to = b.id === "P" ? [env("REPORT_TO"), ...cfg.extra_report_recipients].filter(Boolean) : [env("PRACTICE_REPORT_TO")];
    const last = rows.find((r) => r.bookId === b.id);
    return {
      book: b.id, name: b.name,
      next: nextDay ? { date: nextDay, due: reportDueAt(nextDay, cfg.report_time_ist) } : null,
      to: to.map(mask), from: mask(env("GMAIL_ADDRESS")),
      last: last ? { subject: last.subject, status: last.status, at: last.sentAt, key: last.relatedKey } : null,
    };
  });
}
