/**
 * Adversarial Bull vs. Bear Debate & Fundamental Impact Engine.
 *
 * Triggered on qualifying high-signal candidates (after deterministic universe &
 * context gates pass at $0 cost). Produces structured Bull/Bear arguments,
 * fundamental durability analysis, and a "What happens if we do nothing?" impact
 * summary for the Orven-inspired 3-Level Trust Layer & Trade Reasoning Drawer.
 *
 * INVARIANT: Debate can refine conviction within [-8, +8] points, but NEVER
 * overrides hard deterministic risk gates (R-01..R-17).
 */
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { db, schema } from "../db/client";
import { generateJson } from "./client";

export const DebateSchema = z.object({
  fundamentalImpact: z.object({
    catalystDurability: z.enum(["transient", "multi_day", "structural"]),
    revenueOrMarginEffect: z.string().min(10).max(260),
    pricedInRisk: z.enum(["low", "medium", "high"]),
  }),
  bullCase: z.object({
    thesis: z.string().min(10).max(260),
    points: z.array(z.string().min(5).max(180)).min(2).max(3),
    conviction: z.number().min(0).max(100),
  }),
  bearCase: z.object({
    thesis: z.string().min(10).max(260),
    points: z.array(z.string().min(5).max(180)).min(2).max(3),
    riskSeverity: z.enum(["low", "medium", "high"]),
  }),
  synthesis: z.object({
    verdict: z.enum(["PROCEED", "CAUTION", "REJECT"]),
    confidenceDelta: z.number().min(-8).max(8),
    summary: z.string().min(15).max(300),
    whatIfNothing: z.string().min(15).max(260),
  }),
});

export type DebateOutput = z.infer<typeof DebateSchema>;

const DEBATE_SYSTEM = `You are an institutional Investment Committee adversarial debate panel (Fundamental Analyst + Bull Advocate + Bear Risk Officer) for Anchorline Capital, a Coimbatore family office running a strict 1-to-3-day US equities event-driven paper pilot.

Given a verified news catalyst, verbatim quote, and market snapshot, return STRICT JSON matching the schema:
- fundamentalImpact: catalystDurability (transient|multi_day|structural), revenueOrMarginEffect, pricedInRisk (low|medium|high)
- bullCase: thesis, 2-3 concrete points grounded ONLY in the provided facts, conviction (0-100)
- bearCase: thesis, 2-3 concrete downside/execution risks (gap fade, priced-in move, sector drag, 3-day horizon risk), riskSeverity (low|medium|high)
- synthesis: verdict (PROCEED|CAUTION|REJECT), confidenceDelta (-8 to +8 integer adjustment to base score), summary, whatIfNothing (1-2 sentences explaining expected opportunity cost vs. capital preservation if we pass)

If "fundamentals" (latest SEC XBRL filing: revenue, netIncome, cash, longTermDebt in USD, asOf date) is present, you may use it to judge whether the catalyst is material relative to the company's size; if it is null, do not assume any figures. "valuation" (TTM P/E, net margin, debt/equity, last EPS actual vs estimate) may also be present; use it to judge priced-in risk, and never assume values that are null.
Never invent numbers not present in the input. Keep every field crisp and institutional.`;

export function deterministicDebateFallback(input: {
  ticker: string;
  headline: string;
  eventType: string;
  baseScore: number;
  priceChangePct?: number | null;
  sourceTrust: number;
}): DebateOutput {
  const move = input.priceChangePct ?? 0;
  const pricedInRisk = Math.abs(move) >= 6 ? "high" : Math.abs(move) >= 3 ? "medium" : "low";
  const verdict =
    input.baseScore >= 72 && pricedInRisk !== "high"
      ? "PROCEED"
      : input.baseScore >= 60
        ? "CAUTION"
        : "REJECT";

  return {
    fundamentalImpact: {
      catalystDurability: input.eventType.includes("earnings") || input.eventType.includes("fda")
        ? "multi_day"
        : "transient",
      revenueOrMarginEffect: `Event (${input.eventType}) on ${input.ticker} evaluated under deterministic rules-only fallback.`,
      pricedInRisk,
    },
    bullCase: {
      thesis: `Verified ${input.eventType} catalyst with source trust ${(input.sourceTrust * 100).toFixed(0)}% and base score ${input.baseScore.toFixed(0)}/100.`,
      points: [
        `Primary catalyst headline: ${input.headline.slice(0, 120)}`,
        `Deterministic score ${input.baseScore.toFixed(0)}/100 meets pilot discipline criteria.`,
      ],
      conviction: Math.min(95, Math.max(40, Math.round(input.baseScore))),
    },
    bearCase: {
      thesis: `Short 3-trading-day cap limits realization time; intraday move (${move.toFixed(1)}%) introduces mean-reversion risk.`,
      points: [
        `Priced-in risk assessed as ${pricedInRisk} based on current session move.`,
        `Adverse market/sector tape could trigger the broker-held stop-loss before catalyst follow-through.`,
      ],
      riskSeverity: pricedInRisk === "high" ? "high" : "medium",
    },
    synthesis: {
      verdict,
      confidenceDelta: verdict === "PROCEED" ? 2 : verdict === "REJECT" ? -4 : 0,
      summary: `Deterministic committee synthesis: ${verdict} on ${input.ticker} (base score ${input.baseScore.toFixed(0)}/100, priced-in risk ${pricedInRisk}).`,
      whatIfNothing: `Passing preserves 100% cash optionality and avoids gap-fade risk, at the cost of missing potential ${input.eventType} continuation over the next 1–3 sessions.`,
    },
  };
}

export async function runAdversarialDebate(input: {
  signalId?: number | null;
  tradeId?: string | null;
  ticker: string;
  company?: string | null;
  headline: string;
  quote: string;
  eventType: string;
  sourceKey: string;
  sourceTrust: number;
  baseScore: number;
  priceChangePct?: number | null;
  vix?: number | null;
  /** Latest SEC-filed financials (XBRL), or null when unavailable. */
  fundamentals?: { asOf: string | null; revenue: number | null; netIncome: number | null; cash: number | null; longTermDebt: number | null } | null;
  /** FMP valuation + last EPS surprise, or null when no key / unavailable. */
  valuation?: { peTTM: number | null; netMarginTTM: number | null; debtToEquityTTM: number | null; lastEps: { date: string; actual: number | null; estimate: number | null; surprisePct: number | null } | null } | null;
  /** false → skip the model entirely and use the deterministic committee (AI flag off / rules-only mode). */
  aiEnabled?: boolean;
}): Promise<{ debate: DebateOutput; mode: "ai" | "deterministic"; costUsd: number; debateId: number | null }> {
  const userPrompt = JSON.stringify({
    ticker: input.ticker,
    company: input.company ?? input.ticker,
    eventType: input.eventType,
    source: input.sourceKey,
    sourceTrust: Number(input.sourceTrust.toFixed(3)),
    baseScore: Number(input.baseScore.toFixed(1)),
    priceChangePct: input.priceChangePct ?? null,
    vix: input.vix ?? null,
    fundamentals: input.fundamentals ?? null,
    valuation: input.valuation ?? null,
    headline: input.headline,
    verifiedQuote: input.quote,
  });

  const res = input.aiEnabled === false
    ? ({ ok: false, error: "ai disabled", cost: 0 } as const)
    : await generateJson({
    purpose: "debate",
    promptVersion: "debate-v2",
    system: DEBATE_SYSTEM,
    user: userPrompt,
    schema: DebateSchema,
    temperature: 0.15,
  });

  const debate = res.ok ? res.data : deterministicDebateFallback(input);
  const mode = res.ok ? "ai" : "deterministic";
  const costUsd = res.cost;

  let debateId: number | null = null;
  try {
    const [row] = await db().insert(schema.tradeDebates).values({
      signalId: input.signalId ?? null,
      tradeId: input.tradeId ?? null,
      ticker: input.ticker,
      mode,
      verdict: debate.synthesis.verdict,
      confidenceDelta: debate.synthesis.confidenceDelta,
      bullCase: debate.bullCase,
      bearCase: debate.bearCase,
      fundamentalImpact: debate.fundamentalImpact,
      synthesisSummary: debate.synthesis.summary,
      whatIfNothing: debate.synthesis.whatIfNothing,
      costUsd,
    }).returning({ id: schema.tradeDebates.id });
    debateId = row?.id ?? null;
  } catch {
    // Never block trade execution if debate logging fails
  }

  return { debate, mode, costUsd, debateId };
}

/** Debate confidence delta is hard-bounded to [-8, +8] regardless of what the model (or a cached row) returned. */
export function boundedDelta(delta: number) {
  if (!Number.isFinite(delta)) return 0;
  return Math.max(-8, Math.min(8, Math.round(delta)));
}

/** Attach a debate row to the signal it scored (and, later, to the first trade opened on that signal). */
export async function linkDebate(opts: { debateId?: number | null; signalId: number; tradeId?: string | null }) {
  try {
    if (opts.debateId) {
      await db().update(schema.tradeDebates).set({ signalId: opts.signalId }).where(eq(schema.tradeDebates.id, opts.debateId));
    }
    if (opts.tradeId) {
      await db().update(schema.tradeDebates).set({ tradeId: opts.tradeId })
        .where(and(eq(schema.tradeDebates.signalId, opts.signalId), isNull(schema.tradeDebates.tradeId)));
    }
  } catch { /* never block */ }
}
