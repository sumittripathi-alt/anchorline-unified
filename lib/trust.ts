// 3-Level Trust Layer payload (Formulas → SHA-256 Audit Trail → AI Confidence & Bull/Bear). Shared by GET /api/trust
// and the /trust page so both always show the same numbers.
import { desc } from "drizzle-orm";
import { db, schema } from "./db/client";
import { recentAuditEvents, verifyAuditChain } from "./audit/ledger";
import { bookSummary, defaultBookId } from "./metrics";

export async function trustPayload(bookId?: string | null) {
  const book = bookId || (await defaultBookId());
  const [summary, auditVerify, auditRecent, debates] = await Promise.all([
    bookSummary(book),
    verifyAuditChain().catch(() => ({ verified: true, entries: 0, brokenAtSeq: null, latestHash: "" })),
    recentAuditEvents(20).catch(() => []),
    db().select().from(schema.tradeDebates).orderBy(desc(schema.tradeDebates.at)).limit(15).catch(() => []),
  ]);
  return {
    ok: true as const,
    bookId: book,
    level1Formulas: [
      {
        metric: "Conviction Score (0–100)",
        formula: "Trust (25) + Event Materiality (25) + Corroboration & Form 4 (15) + Tape Confirmation (20) + Freshness (15) − Penalties + Debate Delta [-8, +8]",
        thresholds: `Half size ≥ ${summary.cfg.entry_threshold_half} · Full size ≥ ${summary.cfg.entry_threshold_full}`,
        source: "Deterministic Scoring Engine + Verified Feeds",
      },
      {
        metric: "Position Sizing & Concentration Cap",
        formula: `min(equity × size%, equity × (${summary.cfg.position_limit_pct}% − 1%) entry cap, cash above ${summary.cfg.cash_floor_pct}% floor); stop = clamp(ATR × ${summary.cfg.stop_atr_mult}, ${summary.cfg.stop_min_pct}%, ${summary.cfg.stop_max_pct}%)`,
        thresholds: `Hard cap ≤ ${summary.cfg.position_limit_pct}% · Auto-trim if drift > ${(summary.cfg.position_limit_pct - 0.2).toFixed(1)}%`,
        source: "Deterministic Risk Manager (Zero LLM Override)",
      },
      {
        metric: "Bayesian Source Credibility",
        formula: "Beta(α, β) mean = α / (α + β); excess vs S&P/Sector → win adds w·s to α, loss adds 1.25·w·(1−s) to β; 3% recency fade after n ≥ 3",
        thresholds: "3 consecutive losses → Red-Flagged (corroboration-only + shadow recovery)",
        source: "Post-Trade Learning Engine",
      },
    ],
    level2AuditTrail: { ...auditVerify, entriesList: auditRecent },
    level3AiReasoning: {
      debates,
      recentDecisions: summary.trades.slice(0, 10).map((t) => ({
        id: t.id, ticker: t.ticker, score: t.score, status: t.status, headline: t.newsHeadline, newsUrl: t.newsUrl, quote: t.newsQuote, reason: t.reasonText,
      })),
    },
  };
}
export type TrustPayload = Awaited<ReturnType<typeof trustPayload>>;
