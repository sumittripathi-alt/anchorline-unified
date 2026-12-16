// V3 P0-7 R-17 written-reason gate: before any entry the trade must have a written reason of at least 80 characters
// that contains the event's URL and its verified key quote — never trade without a reason someone can check.
export const REASON_MIN_CHARS = 80;

export function reasonGate(text: string | null | undefined, url: string | null | undefined, quote: string | null | undefined): string | null {
  const t = (text ?? "").trim();
  if (!url || !/^https?:\/\//i.test(url)) return "no checkable event URL";
  if (!quote || quote.trim().length < 12) return "no verified key quote";
  if (t.length < REASON_MIN_CHARS) return `written reason is ${t.length} characters (minimum ${REASON_MIN_CHARS})`;
  if (!t.includes(url)) return "written reason does not contain the event URL";
  if (!t.includes(quote.trim())) return "written reason does not contain the verified key quote";
  return null;
}

/** The deterministic reason written before the order (numbers from code). */
export function entryReason(o: { ticker: string; headline: string | null; source: string | null; score: number | null; band: string; sizePct: number; stopPct: number; sellBy: string; horizon?: string | null; url: string | null; quote: string | null }) {
  const q = (o.quote ?? "").trim();
  return `Bought ${o.ticker} because of "${o.headline ?? ""}" (${o.source ?? "source"}). Evidence: "${q}" — ${o.url ?? ""}. ` +
    `The signal scored ${(o.score ?? 0).toFixed(1)}/100, enough for a ${o.band}-size position of ${o.sizePct.toFixed(2)}% of the portfolio. ` +
    `Risk is capped by a stop ${o.stopPct.toFixed(2)}% below entry held at the broker; ${o.horizon === "INTRADAY" ? "intraday catalyst, so it" : "it"} must be sold by ${o.sellBy}.`;
}
