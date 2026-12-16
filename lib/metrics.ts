// R7: one set of functions feeds the dashboard, emails, weekly history, Ask Anchorline and the API.
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db, schema } from "./db/client";
import { bookEnd, currentConfig, getBooks, kvGet, latestFx, type Book } from "./store";
import { getCalendar } from "./alpaca/data";
import { tradingDaysBetween, type CalDay } from "./calendar";
import { etDate, etToUtc, istDate } from "./time";
import type { PilotConfig } from "./config/schema";
import { singleBookMode } from "./env";

export type Trade = typeof schema.trades.$inferSelect;

export async function tradesFor(bookId?: string) {
  const q = db().select().from(schema.trades);
  const rows = bookId ? await q.where(eq(schema.trades.bookId, bookId)).orderBy(desc(schema.trades.createdAt)) : await q.orderBy(desc(schema.trades.createdAt));
  return rows;
}

export const isCompleted = (t: Trade) => t.status === "closed";
export const isLive = (t: Trade) => ["open", "closing", "pending_entry"].includes(t.status);

/** Default book: PILOT once it has started, else PRACTICE. */
export async function defaultBookId() {
  if (singleBookMode()) return "P";
  const books = await getBooks();
  const p = books.find((b) => b.id === "P");
  return p && etDate() >= p.startDate ? "P" : "X";
}

export async function latestEquity(bookId: string) {
  const r = await db().select().from(schema.equitySnapshots).where(eq(schema.equitySnapshots.bookId, bookId)).orderBy(desc(schema.equitySnapshots.at)).limit(1);
  return r[0] ?? null;
}

export async function equitySeries(bookId: string, since?: Date) {
  const where = since ? and(eq(schema.equitySnapshots.bookId, bookId), gte(schema.equitySnapshots.at, since)) : eq(schema.equitySnapshots.bookId, bookId);
  return db().select().from(schema.equitySnapshots).where(where).orderBy(asc(schema.equitySnapshots.at));
}

export async function dailyNav(bookId: string) {
  return db().select().from(schema.navDaily).where(eq(schema.navDaily.bookId, bookId)).orderBy(asc(schema.navDaily.date));
}

export type Summary = Awaited<ReturnType<typeof bookSummary>>;

export async function bookSummary(bookId: string) {
  const books = await getBooks();
  const book = books.find((b) => b.id === bookId)!;
  const cfg = (await currentConfig()).params;
  const trades = await tradesFor(bookId);
  const snap = await latestEquity(bookId);
  const equity = snap?.equity ?? book.startEquity;
  const cash = snap?.cash ?? book.startEquity;
  const completed = trades.filter(isCompleted);
  const live = trades.filter((t) => ["open", "closing"].includes(t.status));
  const wins = completed.filter((t) => (t.pnlUsd ?? 0) > 0);
  const pnl = equity - book.startEquity;
  // S&P 500 over the same period: first SPY snapshot in the book vs latest
  const first = await db().select().from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, bookId), sql`${schema.equitySnapshots.spy} IS NOT NULL`)).orderBy(asc(schema.equitySnapshots.at)).limit(1);
  const spyRet = first[0]?.spy && snap?.spy ? (snap.spy / first[0].spy - 1) * 100 : null;
  const series = await equitySeries(bookId);
  let peak = book.startEquity, maxDd = 0, maxW = 0, minCash = 100;
  for (const s of series) { peak = Math.max(peak, s.equity ?? 0); maxDd = Math.max(maxDd, (1 - (s.equity ?? peak) / peak) * 100); maxW = Math.max(maxW, s.maxWeightPct ?? 0); minCash = Math.min(minCash, s.cashPct ?? 100); }
  const cal = await getCalendar().catch(() => [] as CalDay[]);
  const holdDays = live.map((t) => t.entryTime ? tradingDaysBetween(cal, etDate(new Date(t.entryTime)), etDate()).length : 0);
  const breaches = await ruleBreaches(bookId, trades, cfg);
  const recon = (await kvGet<{ orphans: unknown[] }>(`recon:${bookId}`))?.value?.orphans ?? [];
  return {
    book, bookId, equity, cash, pnl, pnlPct: (pnl / book.startEquity) * 100, spyRet, excess: spyRet !== null ? (pnl / book.startEquity) * 100 - spyRet : null,
    trades, completed, live, completedCount: completed.length, opened: trades.filter((t) => t.status !== "entry_cancelled").length,
    winRate: completed.length ? (wins.length / completed.length) * 100 : null,
    cashPct: (cash / equity) * 100, maxWeightPct: maxW, minCashPct: series.length ? minCash : 100, maxDrawdownPct: maxDd,
    oldestHoldDay: holdDays.length ? Math.max(...holdDays) : 0, maxHoldDays: cfg.max_hold_trading_days,
    tradesWithoutLink: trades.filter((t) => t.status !== "entry_cancelled" && !t.newsUrl).length,
    breaches, unreconciled: recon.length, lastSnapshotAt: snap?.at ?? null, cfg,
  };
}

/** Rule breaches (should always be 0): position > limit at any snapshot, cash < 0, hold > max, trade without link. */
export async function ruleBreaches(bookId: string, trades: Trade[], cfg: PilotConfig) {
  const out: string[] = [];
  const over = await db().select({ c: sql<number>`count(*)` }).from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, bookId), sql`${schema.equitySnapshots.maxWeightPct} > ${Math.max(10, cfg.position_limit_pct) + 0.5}`));
  if (Number(over[0]?.c) > 0) out.push(`position above ${Math.max(10, cfg.position_limit_pct)}% in ${over[0].c} snapshot(s)`);
  const neg = await db().select({ c: sql<number>`count(*)` }).from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, bookId), sql`${schema.equitySnapshots.cash} < 0`));
  if (Number(neg[0]?.c) > 0) out.push("negative cash observed");
  for (const t of trades) if (t.status !== "entry_cancelled" && !t.newsUrl) out.push(`${t.id} has no news link`);
  for (const t of trades.filter((x) => x.status === "closed" && x.exitTime && x.sellBy)) if (new Date(t.exitTime!).getTime() - new Date(t.sellBy!).getTime() > 20 * 60000) out.push(`${t.id} sold after its sell-by`);
  return out;
}

// ---------------- weeks (§5.10) ----------------
export type Week = {
  key: string; label: string; bookId: string; weekNo: number; start: string; end: string; days: string[]; daysElapsed: number; inProgress: boolean; started: boolean;
  startEquity: number; endEquity: number; pnl: number; pnlPct: number; pnlInr: number; spyRet: number | null; excess: number | null; anandRet: number | null;
  opened: number; completed: number; winRate: number | null; avgWin: number | null; avgLoss: number | null; best: Trade | null; worst: Trade | null;
  maxDd: number; breaches: number; costUsd: number; costPerTrade: number | null; smallSample: boolean;
};

export function weekWindows(books: Book[], cfg: PilotConfig, cal: CalDay[]) {
  const out: { bookId: string; weekNo: number; start: string; end: string; days: string[] }[] = [];
  const x = books.find((b) => b.id === "X");
  if (x) { const days = tradingDaysBetween(cal, x.startDate, x.endDate); if (days.length) out.push({ bookId: "X", weekNo: 0, start: days[0], end: days[days.length - 1], days }); }
  const p = books.find((b) => b.id === "P");
  if (p) {
    const days = tradingDaysBetween(cal, p.startDate, bookEnd(p, cfg));
    for (let i = 0; i < days.length; i += 5) { const d = days.slice(i, i + 5); out.push({ bookId: "P", weekNo: i / 5 + 1, start: d[0], end: d[d.length - 1], days: d }); }
  }
  return out;
}

export async function weeks(): Promise<Week[]> {
  const books = await getBooks();
  const cfg = (await currentConfig()).params;
  const cal = await getCalendar().catch(() => [] as CalDay[]);
  const fx = await latestFx();
  const today = etDate();
  const out: Week[] = [];
  for (const w of weekWindows(books, cfg, cal)) {
    const book = books.find((b) => b.id === w.bookId)!;
    const from = etToUtc(w.start, "00:00"); const to = etToUtc(w.end, "23:59");
    const series = await db().select().from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, w.bookId), gte(schema.equitySnapshots.at, from), lte(schema.equitySnapshots.at, to))).orderBy(asc(schema.equitySnapshots.at));
    const prior = await db().select().from(schema.equitySnapshots).where(and(eq(schema.equitySnapshots.bookId, w.bookId), sql`${schema.equitySnapshots.at} < ${from.toISOString()}`)).orderBy(desc(schema.equitySnapshots.at)).limit(1);
    const startEq = prior[0]?.equity ?? (w.weekNo <= 1 ? book.startEquity : series[0]?.equity ?? book.startEquity);
    const endEq = series[series.length - 1]?.equity ?? startEq;
    const spyStart = prior[0]?.spy ?? series.find((s) => s.spy)?.spy ?? null;
    const spyEnd = [...series].reverse().find((s) => s.spy)?.spy ?? null;
    const spyRet = spyStart && spyEnd ? (spyEnd / spyStart - 1) * 100 : null;
    const trades = (await db().select().from(schema.trades).where(eq(schema.trades.bookId, w.bookId))).filter((t) => t.status !== "entry_cancelled");
    const inWeek = (d: Date | null) => !!d && etDate(new Date(d)) >= w.start && etDate(new Date(d)) <= w.end;
    const opened = trades.filter((t) => inWeek(t.entryTime ?? t.createdAt));
    const completed = trades.filter((t) => t.status === "closed" && inWeek(t.exitTime));
    const winsT = completed.filter((t) => (t.pnlUsd ?? 0) > 0); const lossT = completed.filter((t) => (t.pnlUsd ?? 0) <= 0);
    let peak = startEq, maxDd = 0; for (const s of series) { peak = Math.max(peak, s.equity ?? 0); maxDd = Math.max(maxDd, (1 - (s.equity ?? peak) / peak) * 100); }
    const cost = await costBetween(w.start, w.end);
    const anand = await anandReturn(w.start, w.end);
    const pnl = endEq - startEq;
    const sorted = [...completed].sort((a, b) => (b.pnlUsd ?? 0) - (a.pnlUsd ?? 0));
    const daysElapsed = w.days.filter((d) => d <= today).length;
    const label = w.bookId === "X" ? "Week 0 · Practice" : `Week ${w.weekNo} · Pilot`;
    out.push({
      key: `${w.bookId}-${w.weekNo}`, label, bookId: w.bookId, weekNo: w.weekNo, start: w.start, end: w.end, days: w.days, daysElapsed,
      inProgress: today >= w.start && today <= w.end, started: today >= w.start,
      startEquity: startEq, endEquity: endEq, pnl, pnlPct: (pnl / startEq) * 100, pnlInr: pnl * fx.rate, spyRet, excess: spyRet !== null ? (pnl / startEq) * 100 - spyRet : null,
      anandRet: anand, opened: opened.length, completed: completed.length, winRate: completed.length ? (winsT.length / completed.length) * 100 : null,
      avgWin: winsT.length ? winsT.reduce((s, t) => s + (t.pnlPct ?? 0), 0) / winsT.length : null,
      avgLoss: lossT.length ? lossT.reduce((s, t) => s + (t.pnlPct ?? 0), 0) / lossT.length : null,
      best: sorted[0] ?? null, worst: sorted[sorted.length - 1] ?? null, maxDd, breaches: 0,
      costUsd: cost, costPerTrade: completed.length ? cost / completed.length : null, smallSample: completed.length < 5,
    });
  }
  return out;
}

async function anandReturn(start: string, end: string) {
  const rows = await db().select().from(schema.shadows).where(and(eq(schema.shadows.kind, "anand"), gte(schema.shadows.date, start), lte(schema.shadows.date, end)));
  if (!rows.length) return null;
  // compound each day's pick as 100% of the portfolio (closed or marked-to-market)
  let acc = 1;
  for (const r of rows) if (r.returnPct !== null) acc *= 1 + (r.returnPct ?? 0) / 100;
  return (acc - 1) * 100;
}

// ---------------- costs ----------------
export async function costBetween(startEt: string, endEt: string) {
  const r = await db().execute(sql`SELECT COALESCE(SUM(cost_usd),0) AS c FROM ai_calls WHERE at >= ${etToUtc(startEt, "00:00").toISOString()} AND at <= ${etToUtc(endEt, "23:59").toISOString()}`);
  return Number((r.rows?.[0] as { c?: string })?.c ?? 0);
}

export async function costDaily() {
  const r = await db().execute(sql`SELECT (at AT TIME ZONE 'Asia/Kolkata')::date AS day,
      SUM(CASE WHEN purpose='ask' THEN cost_usd ELSE 0 END) AS ask,
      SUM(CASE WHEN purpose<>'ask' THEN cost_usd ELSE 0 END) AS pipeline,
      COUNT(*) AS calls, SUM(CASE WHEN cache_hit THEN 1 ELSE 0 END) AS cached, SUM(CASE WHEN ok THEN 0 ELSE 1 END) AS failed,
      SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens
    FROM ai_calls GROUP BY 1 ORDER BY 1 DESC LIMIT 60`);
  return (r.rows || []).map((x) => {
    const row = x as Record<string, string>;
    return { day: String(row.day).slice(0, 10), ask: Number(row.ask), pipeline: Number(row.pipeline), calls: Number(row.calls), cached: Number(row.cached), failed: Number(row.failed), inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens) };
  });
}

export async function costByPurpose() {
  const r = await db().execute(sql`SELECT purpose, COUNT(*) AS calls, SUM(cost_usd) AS cost, SUM(input_tokens) AS input_tokens, SUM(output_tokens) AS output_tokens FROM ai_calls GROUP BY purpose ORDER BY cost DESC`);
  return (r.rows || []).map((x) => { const row = x as Record<string, string>; return { purpose: row.purpose, calls: Number(row.calls), cost: Number(row.cost), inputTokens: Number(row.input_tokens), outputTokens: Number(row.output_tokens) }; });
}

export async function costTotals() {
  const r = await db().execute(sql`SELECT COALESCE(SUM(cost_usd),0) AS total,
     COALESCE(SUM(CASE WHEN at > now() - interval '24 hours' THEN cost_usd ELSE 0 END),0) AS last24 FROM ai_calls`);
  const row = (r.rows?.[0] ?? {}) as Record<string, string>;
  return { total: Number(row.total), last24: Number(row.last24), today: Number(row.last24), istDay: istDate() };
}

// ---------------- readiness (§5.11) ----------------
export async function readiness() {
  const s = await bookSummary("P");
  const checks: { name: string; pass: boolean; detail: string; na?: boolean }[] = [];
  checks.push({ name: "≥ 20 completed trades", pass: s.completedCount >= 20, detail: s.completedCount >= 20 ? `${s.completedCount} completed` : `${20 - s.completedCount} more completed trades needed (${s.completedCount}/20)` });
  checks.push({ name: "Zero rule breaches", pass: s.breaches.length === 0, detail: s.breaches.length ? s.breaches.join("; ") : "none" });
  checks.push({ name: "Every trade has a working link", pass: s.tradesWithoutLink === 0, detail: s.tradesWithoutLink ? `${s.tradesWithoutLink} without a link` : "all links checked before entry (R-12)" });
  // P1-4: sitting in cash while the index falls is not "beating" it — needs at least one completed trade
  if (s.completedCount < 1) checks.push({ name: "Beat the S&P 500", pass: false, na: true, detail: "— (no trades yet)" });
  else checks.push({ name: "Beat the S&P 500", pass: s.excess !== null && s.excess > 0, detail: s.excess === null ? "not enough data yet" : `${s.excess >= 0 ? "+" : ""}${s.excess.toFixed(2)}% vs S&P 500 (${s.completedCount} completed trade${s.completedCount === 1 ? "" : "s"})` });
  checks.push({ name: `Max drawdown < ${s.cfg.readiness_max_drawdown_pct}%`, pass: s.maxDrawdownPct < s.cfg.readiness_max_drawdown_pct, detail: `${s.maxDrawdownPct.toFixed(2)}%` });
  checks.push({ name: "No unreconciled positions", pass: s.unreconciled === 0, detail: s.unreconciled ? `${s.unreconciled} unreconciled` : "all matched" });
  const gaps = await missedTickMinutes();
  checks.push({ name: "No missed ticks > 10 min in market hours", pass: gaps.maxGap <= 10, detail: gaps.maxGap ? `longest gap ${gaps.maxGap.toFixed(0)} min` : "no data yet" });
  const pass = checks.every((c) => c.pass);
  return { verdict: pass ? "PASS" : "NOT YET", checks, started: etDate() >= s.book.startDate, footnote: "Going live is the committee's decision; this is evidence, not advice." };
}

export async function missedTickMinutes() {
  const r = await db().execute(sql`WITH t AS (SELECT started_at, LAG(started_at) OVER (ORDER BY started_at) AS prev FROM ticks WHERE status IN ('ok','partial') AND started_at > now() - interval '10 days')
    SELECT COALESCE(MAX(EXTRACT(EPOCH FROM (started_at - prev))/60),0) AS gap FROM t
    WHERE EXTRACT(DOW FROM started_at AT TIME ZONE 'America/New_York') BETWEEN 1 AND 5
      AND (started_at AT TIME ZONE 'America/New_York')::time BETWEEN '09:35' AND '15:55'
      AND (prev AT TIME ZONE 'America/New_York')::time BETWEEN '09:30' AND '16:00'`);
  return { maxGap: Number((r.rows?.[0] as { gap?: string })?.gap ?? 0) };
}

// ---------------- families ----------------
export async function familyView(familyId: string, bookId: string) {
  const fam = (await db().select().from(schema.families).where(eq(schema.families.id, familyId)))[0];
  if (!fam) return null;
  const s = await bookSummary(bookId);
  const fx = await latestFx();
  const units = 10000 * (fam.sharePct / 100);
  const navStart = s.book.startEquity / 10000; const nav = s.equity / 10000;
  const value = units * nav; const startValue = units * navStart;
  const cost = await costBetween(s.book.startDate, etDate());
  return { fam, units, nav, navStart, value, startValue, change: value - startValue, changePct: (value / startValue - 1) * 100, fx, costShare: cost * (fam.sharePct / 100), summary: s };
}

export async function sourcesLedger() {
  const raw = await db().select().from(schema.sources).orderBy(desc(schema.sources.n), asc(schema.sources.key));
  // P1-1: a channel's "items seen" is every news item it delivered (live count), not a counter that was never set
  const cnt = await db().execute(sql`SELECT channel, COUNT(*)::int AS n, MAX(published_at) AS last FROM news_items GROUP BY channel`);
  const by = new Map(((cnt.rows ?? []) as { channel: string; n: number; last: string }[]).map((r) => [r.channel, r]));
  const rows = raw.map((r) => r.isChannel ? { ...r, itemsSeen: by.get(r.channel)?.n ?? 0, lastSeenAt: by.get(r.channel)?.last ? new Date(by.get(r.channel)!.last) : null } : r);
  const hist = await db().select().from(schema.sourceTrustHistory).orderBy(desc(schema.sourceTrustHistory.at)).limit(300);
  return { rows, hist };
}

export async function nearMisses(limit = 50) {
  return db().select().from(schema.signals).where(inArray(schema.signals.decision, ["near_miss", "rejected"])).orderBy(desc(schema.signals.at)).limit(limit);
}

export async function lastTicks(n = 30) {
  return db().select().from(schema.ticks).orderBy(desc(schema.ticks.startedAt)).limit(n);
}

export async function pipelineCounts(sinceHours = 24) {
  const since = new Date(Date.now() - sinceHours * 3600_000).toISOString();
  const r = await db().execute(sql`SELECT
    (SELECT COUNT(*) FROM news_items WHERE fetched_at > ${since}) AS items,
    (SELECT COUNT(*) FROM events WHERE created_at > ${since}) AS events,
    (SELECT COUNT(*) FROM signals WHERE at > ${since} AND score IS NOT NULL) AS scored,
    (SELECT COUNT(*) FROM signals WHERE at > ${since} AND decision IN ('candidate','traded')) AS candidates,
    (SELECT COALESCE(MAX(score),0) FROM signals WHERE at > ${since}) AS best`);
  const row = (r.rows?.[0] ?? {}) as Record<string, string>;
  return { items: Number(row.items), events: Number(row.events), scored: Number(row.scored), candidates: Number(row.candidates), best: Number(row.best) };
}

// ---------------- live positions (written by each tick; no broker call on page load) ----------------
export type PosSnap = { symbol: string; qty: number; marketValue: number; price: number; avgEntry: number; unrealizedPl: number; unrealizedPlPct: number; weightPct: number; sector?: string };
export async function positionsSnap(bookId: string) {
  const r = await kvGet<{ at: string; equity: number; cash: number; positions: PosSnap[] }>(`positions:${bookId}`);
  return r?.value ?? null;
}

export async function currentWeek(bookId: string) {
  const all = await weeks();
  const mine = all.filter((w) => w.bookId === bookId);
  return { all, week: mine.find((w) => w.inProgress) ?? [...mine].reverse().find((w) => w.started) ?? mine[0] ?? null };
}

export async function latestConfigChange() {
  const v = await db().select().from(schema.configVersions).orderBy(desc(schema.configVersions.version)).limit(1);
  const row = v[0];
  if (!row || row.version === 1) return null;
  const email = row.sourceEmailId ? (await db().select().from(schema.emailsIn).where(eq(schema.emailsIn.id, row.sourceEmailId)).limit(1))[0] : undefined;
  const ack = email ? (await db().select().from(schema.emailsOut).where(eq(schema.emailsOut.relatedKey, `reply:${email.messageId}`)).limit(1))[0] : undefined;
  return { ...row, ackStatus: ack?.status ?? (row.sourceEmailId ? "pending" : "n/a"), ackAt: ack?.sentAt ?? null };
}

// ---------------- calibration panel (§5.13) ----------------
type CalRow = { key: string; n: number; hitRate: number | null; avgExcess: number | null; enough: boolean };
function agg(key: string, xs: number[]): CalRow {
  const n = xs.length;
  return { key, n, hitRate: n ? (xs.filter((x) => x > 0).length / n) * 100 : null, avgExcess: n ? xs.reduce((s, x) => s + x, 0) / n : null, enough: n >= 5 };
}
export async function calibrationPanel() {
  const trades = (await db().select().from(schema.trades).where(eq(schema.trades.status, "closed"))).filter((t) => t.excess !== null);
  const shadowsDone = (await db().select().from(schema.shadows).where(eq(schema.shadows.kind, "near_miss"))).filter((s) => s.excess !== null);
  const evIds = trades.map((t) => t.eventId).filter((x): x is number => !!x);
  const evs = evIds.length ? await db().select({ id: schema.events.id, type: schema.events.eventType }).from(schema.events).where(inArray(schema.events.id, evIds)) : [];
  const typeOf = new Map(evs.map((e) => [e.id, e.type ?? "unknown"]));
  const band = (s: number) => (s >= 70 ? "≥ 70" : s >= 60 ? "60–69" : "< 60 (shadow)");
  const pts = [...trades.map((t) => ({ score: t.score ?? 0, excess: t.excess!, type: typeOf.get(t.eventId ?? -1) ?? "unknown" })), ...shadowsDone.map((s) => ({ score: s.score ?? 0, excess: s.excess!, type: "near-miss shadow" }))];
  const bands = ["≥ 70", "60–69", "< 60 (shadow)"].map((b) => agg(b, pts.filter((p) => band(p.score) === b).map((p) => p.excess)));
  const types = [...new Set(pts.map((p) => p.type))].map((t) => agg(t, pts.filter((p) => p.type === t).map((p) => p.excess))).sort((a, b) => b.n - a.n);
  const hi = bands[0], mid = bands[1];
  let headline = "Not enough closed trades yet to judge the score (need 5 per band).";
  if (hi.enough || mid.enough) {
    const f = (r: CalRow) => `${r.avgExcess! >= 0 ? "beat" : "lagged"} the S&P 500 by ${Math.abs(r.avgExcess!).toFixed(1)}% on average (n=${r.n})`;
    headline = [hi.enough ? `Trades scored 70+ ${f(hi)}` : null, mid.enough ? `60–69 ${f(mid)}` : null].filter(Boolean).join("; ") + ".";
    if (hi.enough && mid.enough && hi.avgExcess! < mid.avgExcess!) headline += " The higher band did worse — the score is not separating winners yet.";
  }
  return { bands, types, headline, n: pts.length };
}

// ---------------- pre-market brief (§5.12) ----------------
export async function briefData() {
  const books = await getBooks();
  const cfg = (await currentConfig()).params;
  const cal = await getCalendar().catch(() => [] as CalDay[]);
  const today = etDate();
  const prev = [...cal].reverse().find((c) => c.date < today);
  const since = prev ? etToUtc(prev.date, prev.close) : new Date(Date.now() - 18 * 3600_000);
  const items = await db().select({ c: sql<number>`count(*)` }).from(schema.newsItems).where(gte(schema.newsItems.fetchedAt, since));
  const sigs = await db().select().from(schema.signals).where(gte(schema.signals.at, since)).orderBy(desc(schema.signals.score)).limit(60);
  const candidates = sigs.filter((s) => s.decision === "candidate" || s.decision === "traded");
  const watch = [...new Set(sigs.slice(0, 30).map((s) => s.ticker))];
  const live = await db().select().from(schema.trades).where(inArray(schema.trades.status, ["open", "closing", "pending_entry"]));
  const held = [...new Set(live.map((t) => t.ticker))];
  const earn = await db().select().from(schema.earningsCalendar).where(and(gte(schema.earningsCalendar.date, today), lte(schema.earningsCalendar.date, cal.find((c) => c.date > today)?.date ?? today)));
  const earnings = earn.filter((e) => watch.includes(e.symbol) || held.includes(e.symbol));
  const macro = (await db().select().from(schema.macroDaily).orderBy(desc(schema.macroDaily.date)).limit(1))[0] ?? null;
  const haltRows = await db().select().from(schema.halts).where(gte(schema.halts.haltedAt, since));
  const halts = haltRows.filter((h) => watch.includes(h.symbol) || held.includes(h.symbol));
  const sellToday = live.filter((t) => t.sellBy && etDate(new Date(t.sellBy)) === (cal.find((c) => c.date >= today)?.date ?? today));
  const perBook = await Promise.all(books.map(async (b) => {
    const pos = await positionsSnap(b.id);
    const open = live.filter((t) => t.bookId === b.id && t.status !== "pending_entry").length;
    return { id: b.id, name: b.name, cash: pos?.cash ?? null, equity: pos?.equity ?? null, slots: Math.max(0, cfg.max_open_positions - open), active: today >= b.startDate && today <= bookEnd(b, cfg) };
  }));
  const plans = Math.min(candidates.length, Math.max(0, ...perBook.filter((b) => b.active).map((b) => b.slots)));
  return { since, items: Number(items[0]?.c ?? 0), sigs, candidates, earnings, macro, halts, sellToday, perBook, plans, cfg };
}

// ---------------- P0-1 score report: what the last 24 h of scores looked like, component by component ----------------
export const SCORE_MAX = { trust: 25, event: 25, corroboration: 15, confirmation: 20, freshness: 15 } as const;
export type ScoreComp = keyof typeof SCORE_MAX;
export const COMP_LABEL: Record<ScoreComp, string> = { trust: "Source trust", event: "Event strength", corroboration: "Corroboration", confirmation: "Market confirmation", freshness: "Freshness" };

export async function scoreReport(hours = 24) {
  const since = new Date(Date.now() - hours * 3600_000);
  const cfg = (await currentConfig()).params;
  const rows = await db().select().from(schema.signals).where(and(gte(schema.signals.at, since), sql`${schema.signals.score} IS NOT NULL`)).orderBy(desc(schema.signals.score));
  type C = Record<string, number> & { penalties?: number };
  const comps = (Object.keys(SCORE_MAX) as ScoreComp[]).map((k) => {
    const vals = rows.map((r) => Number(((r.components ?? {}) as C)[k] ?? 0));
    const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    return { key: k, label: COMP_LABEL[k], max: SCORE_MAX[k], avg, share: avg / SCORE_MAX[k], zeroShare: vals.length ? vals.filter((v) => v === 0).length / vals.length : 0 };
  });
  const penAvg = rows.length ? rows.reduce((a, r) => a + Number(((r.components ?? {}) as C).penalties ?? 0), 0) / rows.length : 0;
  const starving = [...comps].sort((a, b) => a.share - b.share)[0];
  const half = cfg.entry_threshold_half, full = cfg.entry_threshold_full;
  const buckets = [
    { key: `< ${half - 15}`, n: rows.filter((r) => (r.score ?? 0) < half - 15).length },
    { key: `${half - 15}–${half - 0.01 > 0 ? half - 1 : half}`, n: rows.filter((r) => (r.score ?? 0) >= half - 15 && (r.score ?? 0) < half).length },
    { key: `${half}–${full - 1} (half size)`, n: rows.filter((r) => (r.score ?? 0) >= half && (r.score ?? 0) < full).length },
    { key: `≥ ${full} (full size)`, n: rows.filter((r) => (r.score ?? 0) >= full).length },
  ];
  const top = rows.slice(0, 10).map((r) => {
    const c = (r.context ?? {}) as { headline?: string; url?: string; read?: { event_type?: string } };
    return { id: r.id, ticker: r.ticker, score: r.score ?? 0, decision: r.decision, rule: r.rejectRule, detail: r.rejectDetail, components: (r.components ?? {}) as C, headline: c.headline ?? "", url: c.url ?? null, type: c.read?.event_type ?? "", at: r.at };
  });
  const allSignals = Number((await db().select({ c: sql<number>`count(*)` }).from(schema.signals).where(gte(schema.signals.at, since)))[0]?.c ?? 0);
  return { hours, since, n: rows.length, allSignals, comps, penAvg, starving, buckets, top, half, full, best: rows[0]?.score ?? null };
}

/** Near-misses: scored within NEAR_MISS_BAND of the half bar but below it. Shadow outcome attached when known. */
export async function recentNearMisses(hours = 72, limit = 40) {
  const since = new Date(Date.now() - hours * 3600_000);
  const rows = await db().select().from(schema.signals).where(and(eq(schema.signals.decision, "near_miss"), gte(schema.signals.at, since), sql`${schema.signals.score} IS NOT NULL`)).orderBy(desc(schema.signals.at)).limit(limit);
  const sh = rows.length ? await db().select().from(schema.shadows).where(inArray(schema.shadows.signalId, rows.map((r) => r.id))) : [];
  const byId = new Map(sh.map((s) => [s.signalId, s]));
  return rows.map((r) => {
    const c = (r.context ?? {}) as { headline?: string; url?: string; read?: { event_type?: string }; trustSource?: string };
    const s = byId.get(r.id);
    return { id: r.id, ticker: r.ticker, score: r.score ?? 0, detail: r.rejectDetail, headline: c.headline ?? "", url: c.url ?? null, type: c.read?.event_type ?? "", source: c.trustSource ?? "", at: r.at, shadowExcess: s?.excess ?? null };
  });
}
