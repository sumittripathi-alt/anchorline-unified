// Trading calendar maths (pure). The calendar array comes from Alpaca /v2/calendar (cached in kv).
import { etToUtc, hhmmToMin, minToHhmm } from "./time";

export type CalDay = { date: string; open: string; close: string };

export function isTradingDay(cal: CalDay[], date: string) {
  return cal.some((c) => c.date === date);
}
export function calDay(cal: CalDay[], date: string) {
  return cal.find((c) => c.date === date) || null;
}

/** Trading days in [start, end] inclusive. */
export function tradingDaysBetween(cal: CalDay[], start: string, end: string) {
  return cal.filter((c) => c.date >= start && c.date <= end).map((c) => c.date);
}

/** The n-th trading day counting `from` as day 1 (from must be a trading day; otherwise next trading day is day 1). */
export function nthTradingDay(cal: CalDay[], from: string, n: number): string | null {
  const days = cal.filter((c) => c.date >= from).map((c) => c.date);
  return days[n - 1] ?? null;
}

/** Time-stop moment: `minutesBeforeClose` before that day's close, ET. */
export function closeMinus(cal: CalDay[], date: string, minutesBeforeClose = 15): Date {
  const c = calDay(cal, date);
  const close = c ? c.close : "16:00";
  return etToUtc(date, minToHhmm(hhmmToMin(close) - minutesBeforeClose));
}

/**
 * Sell-by (Q-05): 3:45 pm ET (15 min before close on half-days) on trading day `maxHold`,
 * counting the entry day as day 1; never after the book's last day.
 */
export function sellByFor(cal: CalDay[], entryDate: string, maxHold: number, bookEnd: string): { date: string; at: Date } {
  let d = nthTradingDay(cal, entryDate, maxHold) || entryDate;
  if (d > bookEnd) {
    const days = tradingDaysBetween(cal, entryDate, bookEnd);
    d = days[days.length - 1] || entryDate;
  }
  return { date: d, at: closeMinus(cal, d, 15) };
}

/** Trading-day index of `date` inside a trade's life (entry day = 1). */
export function holdDayNumber(cal: CalDay[], entryDate: string, today: string) {
  return tradingDaysBetween(cal, entryDate, today).length;
}
