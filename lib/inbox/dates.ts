// P0-4: dates in a condition-change email are resolved from the email's own words and the exchange calendar — never
// from the model's guess. The model still decides WHICH condition changes; this decides WHEN.
//   "tomorrow" / "today" / "tonight" / a weekday / "31 December" / "Dec 31" / "December 31st"
// Rules: a weekday means the next such day (today if it is that day); "tomorrow (Thursday)" that disagree → conflict
// (both returned, caller covers both and asks Karthik to confirm); an explicit date without a year is this year, or
// next year if already past; a "close" on a non-trading day rolls to the next trading day; half-days use their
// early close.
export const DOW = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

export type CalDayLite = { date: string; open?: string; close: string };
export type DateRef = { date: string; how: "tomorrow" | "today" | "weekday" | "explicit"; also?: string; conflict?: string };

const addDaysIso = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const dowOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

export function nextDowDate(name: string, today: string) {
  const i = DOW.indexOf(name.toLowerCase() as (typeof DOW)[number]);
  return addDaysIso(today, (i - dowOf(today) + 7) % 7);
}

/** The one date the email refers to (first explicit date wins, then tomorrow/today, then a weekday). */
export function resolveDateRef(text: string, today: string): DateRef | null {
  const t = text.toLowerCase();
  // explicit day + month
  const mon = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
  const m1 = t.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${mon}\\b(?:,?\\s+(\\d{4}))?`));
  const m2 = t.match(new RegExp(`\\b${mon}\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s+(\\d{4}))?`));
  const pick = m1 ? { d: Number(m1[1]), m: m1[2], y: m1[3] } : m2 ? { d: Number(m2[2]), m: m2[1], y: m2[3] } : null;
  if (pick && pick.d >= 1 && pick.d <= 31) {
    const mi = MONTHS.indexOf(pick.m.slice(0, 3)) + 1;
    let y = pick.y ? Number(pick.y) : Number(today.slice(0, 4));
    let iso = `${y}-${String(mi).padStart(2, "0")}-${String(pick.d).padStart(2, "0")}`;
    if (!pick.y && iso < today) { y += 1; iso = `${y}-${String(mi).padStart(2, "0")}-${String(pick.d).padStart(2, "0")}`; }
    return { date: iso, how: "explicit" };
  }
  const named = DOW.find((d) => new RegExp(`\\b${d}\\b`).test(t));
  const namedDate = named ? nextDowDate(named, today) : null;
  if (/\btomorrow\b/.test(t)) {
    const tm = addDaysIso(today, 1);
    if (namedDate && namedDate !== tm) return { date: tm, how: "tomorrow", also: namedDate, conflict: `"tomorrow" is ${tm} but "${named}" is ${namedDate}` };
    return { date: tm, how: "tomorrow" };
  }
  if (/\b(today|tonight|this afternoon|this evening)\b/.test(t)) return { date: today, how: "today" };
  if (namedDate) return { date: namedDate, how: "weekday" };
  return null;
}

/** Trading day on or after `d` (calendar when known, else Mon–Fri). */
export function tradingDayOnOrAfter(d: string, cal: CalDayLite[]) {
  let x = d;
  for (let i = 0; i < 10; i++) {
    const known = cal.length ? cal.some((c) => c.date === x) : ![0, 6].includes(dowOf(x));
    if (known) return x;
    x = addDaysIso(x, 1);
  }
  return d;
}

export function closeOf(d: string, cal: CalDayLite[]) { return cal.find((c) => c.date === d)?.close || "16:00"; }

/** "by <day>'s close" → that trading day's close minus 15 minutes, as ET wall time "HH:MM". */
export function closeMinus15Hhmm(d: string, cal: CalDayLite[]) {
  const [h, m] = closeOf(d, cal).split(":").map(Number);
  const t = h * 60 + m - 15;
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}
