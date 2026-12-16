// One place that explains a single signal/trade: what happened, the score, the Bull/Bear debate and the gate checklist.
// Feeds the Trade Reasoning Drawer (GET /api/reasoning) and the Trust Layer page.
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "./db/client";
import { currentConfig } from "./store";
import { derived } from "./config/schema";
import { SCORE_MAX, COMP_LABEL, type ScoreComp } from "./metrics";
import type { DebateOutput } from "./ai/debate";

export type Parts = { trust: number; event: number; corroboration: number; confirmation: number; freshness: number; penalties: number; total: number; raw?: number; maxAvailable?: number; rescaled?: boolean; notes: string[]; debateDelta?: number; baseTotal?: number };
export type CheckRow = { rule: string; label: string; state: "pass" | "fail" | "n/a"; detail: string };

/** Signal-stage + book-stage gates. Order matters: it is the order the engine evaluates them. */
export const GATE_LABELS: [string, string][] = [
  ["R-01", "Paper guard · paper-api + PA* account"], ["R-02", "Margin ×1, no shorting"], ["R-03", "Cash ≥ floor after order"],
  ["R-04", "Position ≤ entry cap"], ["R-05", "Open positions < max"], ["R-06", "One position per ticker"], ["R-07", "Daily loss halt not hit"],
  ["R-08", "Drawdown halt not hit"], ["R-09", "Inside entry window"], ["R-10", "Time-stop fits"], ["R-11", "Not paused by conditions"],
  ["R-12", "News link resolves (HTTP 2xx/3xx)"], ["R-13", "Not halted / quote fresh"], ["R-14", "No earnings before sell-by"], ["R-15", "VIX regime check"],
  ["R-16", "Sector concentration"], ["R-17", "Written reason with link + verified quote"],
];

export async function reasoningFor(q: { tradeId?: string | null; signalId?: number | null }) {
  let trade = q.tradeId ? (await db().select().from(schema.trades).where(eq(schema.trades.id, q.tradeId.toUpperCase())).limit(1))[0] ?? null : null;
  const signalId = q.signalId ?? trade?.signalId ?? null;
  const signal = signalId ? (await db().select().from(schema.signals).where(eq(schema.signals.id, signalId)).limit(1))[0] ?? null : null;
  if (!trade && signal) trade = (await db().select().from(schema.trades).where(eq(schema.trades.signalId, signal.id)).orderBy(desc(schema.trades.createdAt)).limit(1))[0] ?? null;
  if (!trade && !signal) return null;

  const debateRow = (await db().select().from(schema.tradeDebates)
    .where(or(signal ? eq(schema.tradeDebates.signalId, signal.id) : undefined, trade ? eq(schema.tradeDebates.tradeId, trade.id) : undefined))
    .orderBy(desc(schema.tradeDebates.at)).limit(1).catch(() => []))[0] ?? null;
  const feedback = await db().select().from(schema.aiFeedback)
    .where(or(trade ? eq(schema.aiFeedback.tradeId, trade.id) : undefined, signal ? eq(schema.aiFeedback.signalId, signal.id) : undefined))
    .orderBy(desc(schema.aiFeedback.at)).limit(20).catch(() => []);
  const audit = trade ? await db().select().from(schema.auditChain)
    .where(and(eq(schema.auditChain.entityType, "trade"), eq(schema.auditChain.entityId, trade.id))).orderBy(desc(schema.auditChain.seq)).limit(10).catch(() => []) : [];
  const src = trade?.sourceKey ? (await db().select().from(schema.sources).where(eq(schema.sources.key, trade.sourceKey)).limit(1))[0] : null;

  const ctx = (signal?.context ?? {}) as Record<string, unknown> & { read?: { key_quote?: string; event_type?: string }; url?: string; headline?: string; trust?: number; trustSource?: string; channel?: string; company?: string; sector?: string; price?: number; downgrades?: string[] };
  const parts = (signal?.components ?? null) as Parts | null;
  const cfg = (await currentConfig()).params;
  const d = derived(cfg);

  // ---- checklist ----
  const bookResults = (signal?.bookResults ?? {}) as Record<string, { decision: string; rule?: string; detail?: string }>;
  const blocked = Object.values(bookResults).find((r) => r.decision === "blocked");
  const notes = (trade?.notes ?? {}) as { linkStatus?: number | string; sizeMath?: string };
  const checks: CheckRow[] = [];
  if (signal && ["rejected", "near_miss", "negative"].includes(signal.decision) && !trade) {
    checks.push({ rule: signal.rejectRule ?? "SCORE", label: "Signal stage", state: "fail", detail: signal.rejectDetail ?? signal.decision });
  } else {
    for (const [rule, label] of GATE_LABELS) {
      if (blocked && blocked.rule === rule) { checks.push({ rule, label, state: "fail", detail: blocked.detail ?? "blocked" }); continue; }
      if (!trade) { checks.push({ rule, label, state: blocked ? "n/a" : "n/a", detail: blocked ? "not reached" : "evaluated at entry" }); continue; }
      const detail =
        rule === "R-01" ? "VERIFIED" :
        rule === "R-03" ? `cash floor ${cfg.cash_floor_pct}%` :
        rule === "R-04" ? `${(trade.sizePct ?? 0).toFixed(2)}% ≤ ${d.entryCapPct}%` :
        rule === "R-12" ? `HTTP ${notes.linkStatus ?? "2xx"}` :
        rule === "R-15" ? (ctx.riskOff ? "risk-off: size halved" : "normal regime") :
        rule === "R-17" ? (trade.newsQuote ? "quote verified" : "reason written") : "PASS";
      checks.push({ rule, label, state: "pass", detail });
    }
  }

  const SHORT: Record<ScoreComp, string> = { trust: "Trust", event: "Event", corroboration: "Corrob.", confirmation: "Tape", freshness: "Fresh" };
  const comps = parts ? (Object.keys(SCORE_MAX) as ScoreComp[]).map((k) => ({ key: k, label: COMP_LABEL[k], short: SHORT[k], value: parts[k] ?? 0, max: SCORE_MAX[k] })) : [];
  const debate = debateRow ? {
    id: debateRow.id, mode: debateRow.mode, verdict: debateRow.verdict, delta: debateRow.confidenceDelta ?? 0,
    bull: debateRow.bullCase as DebateOutput["bullCase"], bear: debateRow.bearCase as DebateOutput["bearCase"],
    fundamental: debateRow.fundamentalImpact as DebateOutput["fundamentalImpact"], summary: debateRow.synthesisSummary, whatIfNothing: debateRow.whatIfNothing, at: debateRow.at,
  } : null;

  return {
    id: trade?.id ?? `S-${signal!.id}`,
    signalId: signal?.id ?? null,
    tradeId: trade?.id ?? null,
    ticker: trade?.ticker ?? signal!.ticker,
    company: trade?.company ?? ctx.company ?? null,
    status: trade ? trade.status : signal!.decision,
    book: trade?.bookId ?? null,
    entry: trade?.entryPrice ?? trade?.limitPrice ?? null,
    sizePct: trade?.sizePct ?? null,
    sizeUsd: trade && trade.qty && (trade.entryPrice ?? trade.limitPrice) ? trade.qty * (trade.entryPrice ?? trade.limitPrice ?? 0) : null,
    stop: trade?.stopPrice ?? null, target: trade?.targetPrice ?? null,
    sellBy: trade?.sellBy ?? null, pnlUsd: trade?.pnlUsd ?? null, pnlPct: trade?.pnlPct ?? null, exitRule: trade?.exitRule ?? null,
    headline: trade?.newsHeadline ?? ctx.headline ?? null,
    url: trade?.newsUrl ?? ctx.url ?? null,
    quote: trade?.newsQuote ?? ctx.read?.key_quote ?? null,
    source: trade?.sourceKey ?? ctx.trustSource ?? ctx.channel ?? null,
    trust: trade?.trustAtEntry ?? ctx.trust ?? (src ? src.a / (src.a + src.b) : null),
    linkStatus: notes.linkStatus ?? null,
    eventType: ctx.read?.event_type ?? null,
    score: signal?.score ?? trade?.score ?? null,
    baseScore: parts?.baseTotal ?? null,
    debateDelta: parts?.debateDelta ?? null,
    threshold: { half: cfg.entry_threshold_half, full: cfg.entry_threshold_full },
    components: comps, penalties: parts?.penalties ?? 0, scoreNotes: parts?.notes ?? [], downgrades: ctx.downgrades ?? [],
    reason: trade?.reasonText ?? null, lesson: trade?.lessonText ?? null,
    checks, debate, feedback, audit,
  };
}

export type Reasoning = NonNullable<Awaited<ReturnType<typeof reasoningFor>>>;

/** Rows for the "Live AI Signals & Recent Trades" table: latest trades + scored signals, newest first. */
export async function recentSignalRows(bookId: string, limit = 30) {
  const trades = await db().select().from(schema.trades).where(eq(schema.trades.bookId, bookId)).orderBy(desc(schema.trades.createdAt)).limit(limit);
  const sigs = await db().select().from(schema.signals)
    .where(inArray(schema.signals.decision, ["candidate", "traded", "near_miss", "rejected"]))
    .orderBy(desc(schema.signals.at)).limit(limit * 2);
  const traded = new Set(trades.map((t) => t.signalId).filter(Boolean) as number[]);
  type Row = { key: string; ticker: string; company: string | null; headline: string | null; source: string | null; channel: string | null; score: number | null; band: string | null; horizon: string | null; kind: "executed" | "open" | "near_miss" | "vetoed" | "candidate"; status: string; pnlUsd: number | null; at: string; tradeId: string | null; signalId: number | null; rule: string | null };
  const rows: Row[] = trades.filter((t) => t.status !== "entry_cancelled").map((t) => ({
    key: t.id, ticker: t.ticker, company: t.company, headline: t.newsHeadline, source: t.sourceKey, channel: t.sourceKey?.split("|")[0] ?? null,
    score: t.score, band: t.band, horizon: t.horizon, kind: t.status === "closed" ? "executed" : "open", status: t.status, pnlUsd: t.pnlUsd,
    at: new Date(t.createdAt as Date).toISOString(), tradeId: t.id, signalId: t.signalId, rule: t.exitRule,
  }));
  for (const s of sigs) {
    if (traded.has(s.id) || s.score === null) continue;
    const c = (s.context ?? {}) as { company?: string; headline?: string; trustSource?: string; channel?: string; horizon?: string };
    const blocked = Object.values((s.bookResults ?? {}) as Record<string, { decision: string; rule?: string }>).find((r) => r.decision === "blocked");
    const kind: Row["kind"] = s.decision === "near_miss" ? "near_miss" : s.decision === "rejected" || blocked ? "vetoed" : "candidate";
    if (s.decision === "rejected" && (s.score ?? 0) < 40) continue; // keep the table about real contenders
    rows.push({ key: `S-${s.id}`, ticker: s.ticker, company: c.company ?? null, headline: c.headline ?? null, source: c.trustSource ?? null, channel: c.channel ?? null,
      score: s.score, band: s.band, horizon: c.horizon ?? null, kind, status: s.decision, pnlUsd: null, at: new Date(s.at as Date).toISOString(), tradeId: null, signalId: s.id,
      rule: blocked?.rule ?? s.rejectRule });
  }
  return rows.sort((a, b) => +new Date(b.at) - +new Date(a.at)).slice(0, limit);
}
export type SignalRow = Awaited<ReturnType<typeof recentSignalRows>>[number];
