// Time helpers. All storage is UTC. Market logic is in US Eastern (ET); display adds IST.

const etFmt = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", weekday: "short",
});

export type EtParts = { y: number; m: number; d: number; hh: number; mm: number; ss: number; dow: string; date: string };

export function etParts(at: Date = new Date()): EtParts {
  const p: Record<string, string> = {};
  for (const x of etFmt.formatToParts(at)) p[x.type] = x.value;
  const y = +p.year, m = +p.month, d = +p.day;
  return { y, m, d, hh: +p.hour, mm: +p.minute, ss: +p.second, dow: p.weekday, date: `${p.year}-${p.month}-${p.day}` };
}

export function etDate(at: Date = new Date()) { return etParts(at).date; }

/** Minutes since midnight ET. */
export function etMinutes(at: Date = new Date()) { const p = etParts(at); return p.hh * 60 + p.mm; }

/** Convert an ET wall-clock time (YYYY-MM-DD, "HH:MM") into a UTC Date. */
export function etToUtc(date: string, hhmm: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const p = etParts(new Date(guess));
  const asIfUtc = Date.UTC(p.y, p.m - 1, p.d, p.hh, p.mm);
  const offset = asIfUtc - guess; // negative (ET is behind UTC)
  return new Date(guess - offset);
}

export function hhmmToMin(hhmm: string) { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; }
export function minToHhmm(min: number) {
  const h = Math.floor(min / 60), m = min % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

const istFmt = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const istDateFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });
const istHmFmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const etShortFmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export function fmtIst(at: Date | string | null | undefined) {
  if (!at) return "—";
  return istFmt.format(new Date(at)) + " IST";
}
export function fmtEt(at: Date | string | null | undefined) {
  if (!at) return "—";
  return etShortFmt.format(new Date(at)) + " ET";
}
export function istDate(at: Date = new Date()) { return istDateFmt.format(at); }
export function istHhmm(at: Date = new Date()) { return istHmFmt.format(at); }

export function fmtDay(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}
export function fmtShortDay(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

export function addDays(date: string, n: number) {
  const [y, m, d] = date.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n, 12));
  return t.toISOString().slice(0, 10);
}

export function minutesAgo(at: Date | string | null | undefined) {
  if (!at) return Infinity;
  return (Date.now() - new Date(at).getTime()) / 60000;
}
