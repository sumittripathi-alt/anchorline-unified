// Display helpers shared by pages, emails and Ask (numbers come from lib/metrics; this only formats).
export const usd = (n: number | null | undefined, d = 0) =>
  n === null || n === undefined || Number.isNaN(n) ? "—" : `${n < 0 ? "−" : ""}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`;
export const usdSigned = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? "—" : `${n >= 0 ? "+" : "−"}$${Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d })}`);
export const inr = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`);
export const pct = (n: number | null | undefined, d = 2) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${n.toFixed(d)}%`);
export const pctSigned = (n: number | null | undefined, d = 2) => (n === null || n === undefined || Number.isNaN(n) ? "—" : `${n >= 0 ? "+" : "−"}${Math.abs(n).toFixed(d)}%`);
export const num = (n: number | null | undefined, d = 0) => (n === null || n === undefined ? "—" : n.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d }));
export const tone = (n: number | null | undefined) => (n === null || n === undefined || n === 0 ? "text-muted" : n > 0 ? "text-good" : "text-bad");
export function countdown(to: Date | string | null | undefined) {
  if (!to) return "—";
  const ms = new Date(to).getTime() - Date.now();
  if (ms <= 0) return "due now";
  const h = Math.floor(ms / 3600_000), m = Math.floor((ms % 3600_000) / 60000);
  return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h ${m}m`;
}
export function ago(at: Date | string | null | undefined) {
  if (!at) return "never";
  const m = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
export function csvEscape(v: unknown) {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** P1-5: shorten text for a badge without leaving a bracket open: cut at a word boundary, then drop any trailing
 *  unmatched "(" segment and add an ellipsis. */
export function shortText(s: string, n = 60) {
  if (s.length <= n) return s;
  let t = s.slice(0, n).replace(/\s+\S*$/, "");
  let depth = 0, lastOpen = -1;
  for (let i = 0; i < t.length; i++) { if (t[i] === "(") { if (depth === 0) lastOpen = i; depth++; } else if (t[i] === ")" && depth > 0) depth--; }
  if (depth > 0 && lastOpen >= 0) t = t.slice(0, lastOpen);
  return `${t.replace(/[\s:;,·—-]+$/, "")}…`;
}
