// V3 P0-4 R-X9 catalyst horizon. Each event is INTRADAY (sell at 3:45 pm ET the same trading day) or MULTI_DAY (the
// existing max-hold rule). The event type's default applies unless the calibration replay (90 days, rules-only,
// excess vs SPY from the next open) has n ≥ 15 for the type: then its median excess decides — peak at the day-1
// close → INTRADAY, peak at the day-2 or day-3 close → MULTI_DAY. The AI's suggestion is shown, never decides.
import { closeMinus, sellByFor, type CalDay } from "../calendar";

export type Horizon = "INTRADAY" | "MULTI_DAY";
export const HORIZON_DEFAULT: Record<string, Horizon> = {
  analyst_upgrade: "INTRADAY", product_launch: "INTRADAY", exec_appointment: "INTRADAY", other_positive: "INTRADAY",
  earnings_beat: "MULTI_DAY", guidance_raise: "MULTI_DAY", mna_target: "MULTI_DAY", fda_approval: "MULTI_DAY",
  contract_win: "MULTI_DAY", buyback: "MULTI_DAY", dividend_increase: "MULTI_DAY", activist_stake: "MULTI_DAY",
};
export type CalRow = { type: string; n: number; median1d: number | null; median2d: number | null; median3d: number | null };
export type HorizonPick = { horizon: Horizon; basis: string };

export function horizonFor(eventType: string, cal?: CalRow | null): HorizonPick {
  const def = HORIZON_DEFAULT[eventType] ?? "MULTI_DAY";
  if (cal && cal.n >= 15 && cal.median1d !== null && cal.median2d !== null && cal.median3d !== null) {
    const later = Math.max(cal.median2d, cal.median3d);
    const h: Horizon = cal.median1d > later ? "INTRADAY" : "MULTI_DAY";
    const pct = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(2)}%`;
    return { horizon: h, basis: `calibration (n ${cal.n}: median excess day 1 ${pct(cal.median1d)}, day 2 ${pct(cal.median2d)}, day 3 ${pct(cal.median3d)} → peak ${h === "INTRADAY" ? "day 1" : cal.median2d >= cal.median3d ? "day 2" : "day 3"})${h !== def ? `; type default was ${def}` : ""}` };
  }
  return { horizon: def, basis: `type default for ${eventType}${cal ? ` (calibration n ${cal.n} < 15)` : ""}` };
}

/** Time-stop for a trade: INTRADAY → 3:45 pm ET (close − 15 min) on the entry day; MULTI_DAY → existing rule. */
export function sellByForHorizon(cal: CalDay[], entryDate: string, horizon: Horizon | null | undefined, maxHold: number, bookEnd: string) {
  if (horizon === "INTRADAY") return { date: entryDate, at: closeMinus(cal, entryDate, 15) };
  return sellByFor(cal, entryDate, maxHold, bookEnd);
}
