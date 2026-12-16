// Environment access. Never throws at import time (so `next build` works without secrets);
// `missingEnv()` lists what is missing and Health shows it in red.

export const REQUIRED_ENV = [
  "DATABASE_URL",
  "ALPACA_PRACTICE_KEY_ID",
  "ALPACA_PRACTICE_SECRET_KEY",
  "ALPACA_PILOT_KEY_ID",
  "ALPACA_PILOT_SECRET_KEY",
  "ALPACA_TRADING_BASE_URL",
  "GEMINI_API_KEY",
  "FINNHUB_API_KEY",
  "FRED_API_KEY",
  "GMAIL_ADDRESS",
  "GMAIL_APP_PASSWORD",
  "AUTHORIZED_SENDER",
  "REPORT_TO",
  "PRACTICE_REPORT_TO",
  "CRON_SECRET",
  "FAMILY_TOKEN_SECRET",
  "NEXT_PUBLIC_SITE_URL",
] as const;

export function env(name: string, fallback = ""): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v.trim();
}

/** API keys/tokens: remove ALL whitespace (a key pasted with a line break otherwise breaks every request header). */
export function secretEnv(name: string): string {
  return env(name).replace(/\s+/g, "");
}

/** Single-Book mode: no PRACTICE keys → only the PILOT book runs, and practice-only settings become optional. */
export function singleBookMode() {
  return !env("ALPACA_PRACTICE_KEY_ID") && !env("ALPACA_PRACTICE_SECRET_KEY");
}
const PRACTICE_ONLY = new Set(["ALPACA_PRACTICE_KEY_ID", "ALPACA_PRACTICE_SECRET_KEY", "PRACTICE_REPORT_TO"]);

export function missingEnv(): string[] {
  const single = singleBookMode();
  return REQUIRED_ENV.filter((k) => (!process.env[k] || process.env[k] === "") && !(single && PRACTICE_ONLY.has(k)));
}

export const PAPER_URL = "https://paper-api.alpaca.markets";
export const DATA_URL = "https://data.alpaca.markets";

export function contactEmail() {
  return env("CONTACT_EMAIL", env("PRACTICE_REPORT_TO", env("GMAIL_ADDRESS", "ops@example.com")));
}
export function secUserAgent() {
  return env("SEC_USER_AGENT", `Anchorline Pilot ${contactEmail()}`);
}
export function wikimediaUserAgent() {
  return env("WIKIMEDIA_USER_AGENT", `AnchorlinePilot/1.0 (${contactEmail()})`);
}
export function siteUrl() {
  return env("NEXT_PUBLIC_SITE_URL", "http://localhost:3000").replace(/\/$/, "");
}
export function senderAddress() {
  return env("GMAIL_ADDRESS", "(sender not configured)");
}
export function startEquity() {
  return Number(env("START_EQUITY", "100000"));
}
