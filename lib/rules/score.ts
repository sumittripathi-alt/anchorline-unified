// §5.4 Signal score 0–100. Pure; every component is returned for the Why panel.
// v2 rules (16 Dec, P0-1): a risk-off market no longer subtracts 10 points. Risk-off already halves every position
// and blocks full size, so the score penalty counted the same risk twice and starved the scores on risk-off days.

export const RULES_VERSION = 2;
/** A scored signal within this many points of the half-size bar is a near-miss (shown and shadow-tracked). */
export const NEAR_MISS_BAND = 15;

export type ScoreInput = {
  trust: number; // effective trust 0–1
  eventWeight: number; // 0–1
  materiality: number; // 1–5
  hasTierA: boolean;
  independentPublishers: number;
  insiderBuy: boolean;
  movePct: number | null; // % move since previous close (signed, in news direction for positive news)
  relVol: number | null;
  attentionSpike: boolean;
  ageMinutes: number;
  sincePrevClose: boolean;
  isRumour: boolean;
  riskOff: boolean;
  earningsContradiction: boolean;
  /** P0-5: which optional feeds are switched on. Off (default) → their points are removed from the maximum. */
  feeds?: { insider: boolean; attention: boolean };
};

/** P0-5: points that depend on feeds that may be switched off. */
export const FEED_POINTS = { insider: 5, attention: 3 } as const;
export function maxAvailable(feeds: { insider: boolean; attention: boolean } = { insider: false, attention: false }) {
  return 100 - (feeds.insider ? 0 : FEED_POINTS.insider) - (feeds.attention ? 0 : FEED_POINTS.attention);
}
/** raw points out of `max` → score out of 100 (unchanged when every feed is on). */
export const rescale = (raw: number, max: number) => Math.round((max >= 100 ? raw : (raw / max) * 100) * 100) / 100;
export function feedNote(feeds: { insider: boolean; attention: boolean }) {
  const off = [!feeds.insider && "insider", !feeds.attention && "attention"].filter(Boolean) as string[];
  if (!off.length) return null;
  return `scored out of ${maxAvailable(feeds)} (${off.join(" and ")} feed${off.length > 1 ? "s" : ""} off), rescaled`;
}

export type ScoreParts = {
  trust: number; event: number; corroboration: number; confirmation: number; freshness: number;
  penalties: number; total: number;
  /** Adversarial debate adjustment (bounded −8…+8) and the pre-debate total, when a debate ran. */
  debateDelta?: number; baseTotal?: number;
  /** P0-5: points before rescaling, and the maximum they were scored out of */
  raw?: number; maxAvailable?: number; rescaled?: boolean;
  notes: string[];
};

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const r2 = (x: number) => Math.round(x * 100) / 100;

export function scoreSignal(i: ScoreInput): ScoreParts {
  const notes: string[] = [];
  const trust = clamp(i.trust, 0, 1) * 25;
  const event = clamp(i.eventWeight, 0, 1) * (clamp(i.materiality, 1, 5) / 5) * 25;

  let corr = (i.hasTierA ? 10 : 0) + 2.5 * Math.max(0, i.independentPublishers - 1) + (i.insiderBuy ? 5 : 0);
  corr = Math.min(15, corr);

  let conf = 0;
  if (i.movePct !== null) {
    if (i.movePct >= 0.5 && i.movePct <= 8) { conf += 10; notes.push(`moved +${i.movePct.toFixed(1)}% in the news direction (+10)`); }
    if (i.movePct > 12) { conf -= 10; notes.push(`up ${i.movePct.toFixed(1)}% already — chasing (−10)`); }
  } else notes.push("no price confirmation available");
  if (i.relVol !== null && i.relVol >= 2) { conf += 7; notes.push(`relative volume ${i.relVol.toFixed(1)}× (+7)`); }
  if (i.attentionSpike) { conf += 3; notes.push("attention spike (+3)"); }
  conf = clamp(conf, 0, 20);

  let fresh = 0;
  if (i.ageMinutes < 30) fresh = 15; else if (i.ageMinutes < 120) fresh = 10; else if (i.sincePrevClose) fresh = 6;

  let pen = 0;
  if (i.isRumour) { pen -= 20; notes.push("rumour wording (−20)"); }
  if (i.riskOff) notes.push("market risk-off today: size halved, no full size (no score penalty in v2 rules)");
  if (i.earningsContradiction) { pen -= 15; notes.push("text contradicts reported earnings surprise (−15)"); }

  const feeds = i.feeds ?? { insider: false, attention: false };
  const raw = Math.max(0, trust + event + corr + conf + fresh + pen);
  const max = maxAvailable(feeds);
  const total = Math.min(100, rescale(raw, max));
  const fn = feedNote(feeds); if (fn) notes.push(fn);
  return { trust: r2(trust), event: r2(event), corroboration: r2(corr), confirmation: r2(conf), freshness: fresh, penalties: pen, total: r2(total), raw: r2(raw), maxAvailable: max, rescaled: max < 100, notes };
}

export type Band = "full" | "half" | "none";
export function bandFor(score: number, full: number, half: number): Band {
  if (score >= full) return "full";
  if (score >= half) return "half";
  return "none";
}

/** What was missing (for near-miss "what would have changed the outcome"). */
export function biggestGap(p: ScoreParts, bar: number) {
  const need = Math.max(0, bar - p.total);
  const gaps: [string, number][] = [
    ["source trust", 25 - p.trust], ["event strength", 25 - p.event], ["corroboration (a second independent source adds 2.5–10)", 15 - p.corroboration],
    ["market confirmation", 20 - p.confirmation], ["freshness", 15 - p.freshness],
  ];
  gaps.sort((a, b) => b[1] - a[1]);
  return { need: r2(need), component: gaps[0][0] };
}
