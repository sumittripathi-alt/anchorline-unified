// P0-1 f: replay the last N hours of scored signals under the v2 rules (calibrated event weights, corroboration check,
// no risk-off score penalty) and count how many would have cleared the bar. Uses only what each signal stored at the
// time (trust, materiality, move, relative volume, age, regime) plus the news already in the database — no new reads,
// no AI, no orders. "Would have traded" = cleared the half-size bar; the entry gates (market hours, cash floor,
// position limit, sector caps, max positions, link check) still apply at order time, so this is an upper bound.
import { and, gte, sql } from "drizzle-orm";
import { db, schema } from "./db/client";
import { currentConfig, flags as getFlags } from "./store";
import { scoreSignal, bandFor, type Band } from "./rules/score";
import { DEFAULT_WEIGHTS, type EventRead } from "./rules/read";
import { corroborate } from "./pipeline/signals";

export type ReplayRow = {
  signalId: number; ticker: string; type: string; headline: string; oldScore: number; newScore: number;
  oldDecision: string; oldBand: string; newBand: Band; corrOld: number; corrNew: number; matched: string[]; at: string;
};

export async function replayV2(hours = 24, thresholds?: { half: number; full: number }) {
  const since = new Date(Date.now() - hours * 3600_000);
  const cfg = (await currentConfig()).params;
  const half = thresholds?.half ?? cfg.entry_threshold_half; const full = thresholds?.full ?? cfg.entry_threshold_full;
  const stats = await db().select().from(schema.eventTypeStats);
  const fl = await getFlags();
  const feeds = { insider: !!fl.insider_feed_enabled, attention: !!fl.attention_feed_enabled };
  const weightOf = (t: string) => stats.find((s) => s.type === t)?.calibratedWeight ?? DEFAULT_WEIGHTS[t] ?? 0.3;
  const sigs = await db().select().from(schema.signals).where(and(gte(schema.signals.at, since), sql`${schema.signals.score} IS NOT NULL`));
  const evIds = [...new Set(sigs.map((s) => s.eventId))];
  const evs = evIds.length ? await db().select().from(schema.events).where(sql`${schema.events.id} = ANY(${`{${evIds.join(",")}}`}::int[])`) : [];
  const evById = new Map(evs.map((e) => [e.id, e]));
  const rows: ReplayRow[] = [];
  for (const s of sigs) {
    const c = (s.context ?? {}) as { trust?: number; read?: EventRead; movePct?: number | null; relVol?: number | null; ageMin?: number; riskOff?: boolean; headline?: string; sourceStatus?: string };
    const old = (s.components ?? {}) as { freshness?: number; corroboration?: number; notes?: string[] };
    const ev = evById.get(s.eventId);
    if (!c.read || !ev) continue;
    const corr = await corroborate(ev, c.read, c.headline ?? "").catch(() => ({ independentPublishers: ev.independentPublishers, hasTierA: !!ev.hasTierA, matched: [] as string[] }));
    const parts = scoreSignal({
      trust: c.trust ?? 0.5, eventWeight: weightOf(c.read.event_type), materiality: c.read.materiality, hasTierA: corr.hasTierA, independentPublishers: corr.independentPublishers,
      insiderBuy: false, movePct: c.movePct ?? null, relVol: c.relVol ?? null, attentionSpike: false, ageMinutes: c.ageMin ?? 999,
      sincePrevClose: (old.freshness ?? 0) >= 6, isRumour: !!c.read.is_rumour, riskOff: !!c.riskOff,
      earningsContradiction: (old.notes ?? []).some((n) => /contradicts/.test(n)),
      feeds,
    });
    let band = bandFor(parts.total, full, half);
    if (band === "full" && ((!corr.hasTierA && corr.independentPublishers < 2) || c.riskOff || c.read.is_rumour || c.sourceStatus === "probation")) band = "half";
    if (c.sourceStatus === "red_flag") band = "none";
    rows.push({ signalId: s.id, ticker: s.ticker, type: c.read.event_type, headline: (c.headline ?? "").slice(0, 140), oldScore: s.score ?? 0, newScore: parts.total,
      oldDecision: s.decision, oldBand: s.band ?? "none", newBand: band, corrOld: old.corroboration ?? 0, corrNew: parts.corroboration, matched: corr.matched, at: (s.at ?? new Date()).toISOString() });
  }
  rows.sort((a, b) => b.newScore - a.newScore);
  const oldCleared = rows.filter((r) => r.oldScore >= half).length;
  const cleared = rows.filter((r) => r.newBand !== "none");
  const tickers = [...new Set(cleared.map((r) => r.ticker))];
  return {
    at: new Date().toISOString(), hours, since: since.toISOString(), half, full, scored: rows.length,
    oldCleared, newCleared: cleared.length, newFull: rows.filter((r) => r.newBand === "full").length, distinctTickers: tickers.length,
    corroborationRaised: rows.filter((r) => r.corrNew > r.corrOld).length,
    avgOld: rows.length ? rows.reduce((a, r) => a + r.oldScore, 0) / rows.length : 0,
    avgNew: rows.length ? rows.reduce((a, r) => a + r.newScore, 0) / rows.length : 0,
    top: rows.slice(0, 15),
  };
}
