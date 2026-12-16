// V3 P0-2 R-U8 ambiguous tickers: short or English-word symbols count from free text only when written as a ticker
// ("$NOW", "(NYSE: NOW)", "(NASDAQ: NOW)", "NYSE:NOW"), when the feed itself tags the symbol (Alpaca symbols[], the
// EDGAR CIK map, a Finnhub symbol query), or when the company's own name appears in the text.
export const AMBIGUOUS_TICKERS = new Set([
  "A", "C", "F", "T", "V", "K", "O", "U", "X", "ALL", "NOW", "LOW", "COST", "CAT", "ARM", "ON", "IT", "BE", "SO", "ARE",
  "KEY", "FAST", "DE", "GE", "BA", "MU", "MA", "HD", "PG", "KO", "GS", "MS", "GM", "LIN", "AI", "CAR", "PLAY", "LOVE",
  "REAL", "OPEN", "BIG", "TRUE", "PEAK", "SAFE", "NICE",
]);
/** Channels whose symbols come from the feed's own tags, not from reading the text. */
export const FEED_TAGGED_CHANNELS = new Set(["benzinga", "sec_8k", "finnhub"]);

export const isAmbiguousTicker = (t: string) => AMBIGUOUS_TICKERS.has(t.toUpperCase());

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The text writes the symbol as a ticker: cashtag or exchange prefix. */
export function writtenAsTicker(ticker: string, text: string) {
  const t = esc(ticker.toUpperCase());
  return new RegExp(`\\$${t}\\b`).test(text)
    || new RegExp(`\\(\\s*(?:NYSE(?: American| Arca)?|NASDAQ|Nasdaq|NYSEAMERICAN|Cboe|CBOE)(?:\\s*(?:GS|GM|CM))?\\s*[:：]\\s*${t}\\s*\\)`).test(text)
    || new RegExp(`\\b(?:NYSE|NASDAQ|Nasdaq)\\s*[:：]\\s*${t}\\b`).test(text);
}

/** The company's core name (without Inc/Corp/…) appears in the text. */
export function companyNamed(companyName: string | null | undefined, text: string) {
  if (!companyName) return false;
  const core = companyName
    .replace(/\b(inc|corp|corporation|co|ltd|plc|holdings|group|class [a-c]|common stock|ordinary shares|the|company|incorporated|n\.v\.|s\.a\.|ads|wholesale|american depositary shares?)\b\.?/gi, "")
    .replace(/[^A-Za-z0-9& ]/g, " ").replace(/\s+/g, " ").trim();
  if (core.length < 3) return false;
  return new RegExp(`\\b${esc(core)}\\b`, "i").test(text);
}

/** R-U8: may this ticker be taken from this item? Non-ambiguous tickers always pass. */
export function ambiguousTickerOk(ticker: string, o: { channel: string; text: string; companyName?: string | null }) {
  if (!isAmbiguousTicker(ticker)) return true;
  if (FEED_TAGGED_CHANNELS.has(o.channel)) return true;
  return writtenAsTicker(ticker, o.text) || companyNamed(o.companyName, o.text);
}
