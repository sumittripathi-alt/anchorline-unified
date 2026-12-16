// P1-6: entry gates as pure functions, used by the live order path (lib/pipeline/books.ts, signals.ts) AND by the
// golden set on /selftest — so the self-test exercises the deployed logic, not a re-statement of it.

/** R-13: a halt that is still on, resumed within `windowMin`, or started within `windowMin` blocks the entry. */
export function haltBlocks<H extends { code: string | null; haltedAt: Date; resumedAt: Date | null }>(halts: H[], now: Date, windowMin = 30): H | null {
  return haltBlocksImpl(halts, now, windowMin) as H | null;
}
function haltBlocksImpl(halts: { code: string | null; haltedAt: Date; resumedAt: Date | null }[], now: Date, windowMin = 30) {
  const since = new Date(now.getTime() - windowMin * 60000);
  return halts.find((h) => !h.resumedAt || h.resumedAt > since || h.haltedAt > since) ?? null;
}
/** R-13 proxy when the halt feed is unavailable: no trade print for > 5 min, more than 10 min after the open. */
export function staleQuoteBlocks(minutesSinceLastTrade: number | null, minutesSinceOpen: number) {
  return minutesSinceLastTrade !== null && minutesSinceOpen > 10 && minutesSinceLastTrade > 5;
}

/** R-14: an earnings report between today and the sell-by blocks an unrelated catalyst; the earnings news itself
 *  (earnings beat / guidance raise) is allowed. */
export function earningsBlocks(earn: { date: string; hour?: string | null }[], today: string, sellByDate: string, eventType: string) {
  if (["earnings_beat", "guidance_raise"].includes(eventType)) return null;
  return earn.find((e) => (e.date > today && e.date < sellByDate) || (e.date === sellByDate && e.hour === "bmo") || (e.date === today && e.hour === "amc")) ?? null;
}

/** Band after downgrades (R-S1 single source, probation, rumour, risk-off, second opinion disagrees → half). */
export function bandAfterDowngrades(band: "full" | "half" | "none", downgrades: string[]) {
  return band === "full" && downgrades.length ? "half" : band;
}

/** G-18 book isolation. */
export const BOOK_KEY_ENV = { X: ["ALPACA_PRACTICE_KEY_ID", "ALPACA_PRACTICE_SECRET_KEY"], P: ["ALPACA_PILOT_KEY_ID", "ALPACA_PILOT_SECRET_KEY"] } as const;
/** Entries need two different broker accounts; identical numbers in both key pairs stop all entries. */
export function accountsDistinct(practice: string | null | undefined, pilot: string | null | undefined) {
  return !(practice && pilot && practice === pilot);
}
/** A book places orders only between its start date and its end date (ET calendar dates). */
export function bookPhaseFor(today: string, startDate: string, endDate: string) {
  return today < startDate ? "before" : today > endDate ? "after" : "active";
}

/** R-01b: Alpaca paper account numbers start with "PA". Anything else is treated as a live account → halt the book. */
export function isPaperAccountNumber(n: string | null | undefined) {
  return typeof n === "string" && /^PA/.test(n.trim());
}

/** R-16 sector concentration. Unknown sector counts as its own sector "Unknown". */
export type SectorPos = { sector: string | null; value: number };
export const sectorName = (s: string | null | undefined) => s && s.trim() ? s : "Unknown";
export function sectorExposure(positions: SectorPos[], equity: number) {
  const m = new Map<string, { sector: string; count: number; value: number; pct: number }>();
  for (const p of positions) {
    const k = sectorName(p.sector);
    const e = m.get(k) ?? { sector: k, count: 0, value: 0, pct: 0 };
    e.count++; e.value += p.value; e.pct = equity > 0 ? (e.value / equity) * 100 : 0; m.set(k, e);
  }
  return [...m.values()].sort((a, b) => b.pct - a.pct);
}
/** After this order, the order's sector must stay within both limits; returns the reason when it would not. */
export function sectorBlocks(positions: SectorPos[], order: SectorPos, equity: number, maxPositions: number, maxPct: number) {
  const k = sectorName(order.sector);
  const cur = sectorExposure(positions, equity).find((e) => e.sector === k) ?? { count: 0, value: 0, pct: 0 };
  const count = cur.count + 1; const pct = equity > 0 ? ((cur.value + order.value) / equity) * 100 : 100;
  if (count > maxPositions) return `${k}: would be ${count} positions (max ${maxPositions} per sector)`;
  if (pct > maxPct + 1e-9) return `${k}: would be ${pct.toFixed(1)}% of the portfolio (max ${maxPct}% per sector)`;
  return null;
}

/**
 * R-X3b trailing stop (held at the broker). Only after the breakeven ratchet (R-X3). Once the peak reaches
 * entry + 1.5 × stop distance, the stop becomes max(entry, peak − 1 × stop distance). Returns the new stop, or null
 * when it would not move up (it never moves down).
 */
export function trailStop(o: { entry: number; stopPct: number; peak: number; currentStop: number; ratchetDone: boolean }) {
  if (!o.ratchetDone || !(o.entry > 0) || !(o.stopPct > 0)) return null;
  const dist = o.entry * (o.stopPct / 100);
  if (o.peak < o.entry + 1.5 * dist - 1e-9) return null;
  const next = Math.round(Math.max(o.entry, o.peak - dist) * 100) / 100;
  return next > o.currentStop + 0.005 ? next : null;
}
