// Source registry: channels and the publishers inside them (auto-created on first sight, §4.3).
import { eq } from "drizzle-orm";
import { db, schema } from "../db/client";

export const TIER_PRIORS: Record<string, [number, number]> = { A: [6, 3], B: [4, 3], C: [2, 3] };

export const CHANNELS: { channel: string; label: string; tier: "A" | "B" | "C"; role: "trade" | "context"; url: string; why: string; dropped?: string }[] = [
  { channel: "sec_form4", label: "SEC EDGAR Form 4 (Insider Filings)", tier: "A", role: "trade", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=4", why: "Primary SEC insider buying/selling filings for corroboration & high-conviction signals." },
  { channel: "cnbc_earnings", label: "CNBC Earnings & Corporate Wire", tier: "B", role: "trade", url: "https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=15839135", why: "Fast corporate earnings and guidance announcements with public HTTP-200 links." },
  { channel: "sec_8k", label: "SEC EDGAR 8-K filings", tier: "A", role: "trade", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K", why: "Primary regulator filings with permanent links and item codes; works even with AI off." },
  { channel: "benzinga", label: "Alpaca News (Benzinga)", tier: "B", role: "trade", url: "https://docs.alpaca.markets/docs/news-api", why: "Real-time, ticker-tagged newswire; same key as trading; links anyone can open." },
  { channel: "globenewswire", label: "GlobeNewswire (issuer releases)", tier: "A", role: "trade", url: "https://www.globenewswire.com", why: "The company's own words, minutes before media rewrites.", dropped: "returns HTTP 403 to automated clients; we do not disguise requests as a browser" },
  { channel: "businesswire", label: "Business Wire (issuer releases)", tier: "A", role: "trade", url: "https://www.businesswire.com", why: "Issuer press releases: earnings, deals, guidance." },
  { channel: "prnewswire", label: "PR Newswire (issuer releases)", tier: "A", role: "trade", url: "https://www.prnewswire.com", why: "Issuer press releases with exchange tickers in the text." },
  { channel: "finnhub", label: "Finnhub company news", tier: "C", role: "trade", url: "https://finnhub.io/docs/api/company-news", why: "Extra publishers for held tickers and today's top 30 scored tickers (polled every 15 min); paywalled links skipped." },
  { channel: "fda", label: "FDA press announcements", tier: "A", role: "trade", url: "https://www.fda.gov/news-events/fda-newsroom/press-announcements", why: "Binary biotech catalysts from the regulator." },
  { channel: "nasdaq_halts", label: "Nasdaq trade halts", tier: "A", role: "context", url: "http://www.nasdaqtrader.com/rss.aspx?feed=tradehalts", why: "Gate R-13: never buy a halted or just-resumed stock." },
  { channel: "finnhub_earnings", label: "Finnhub earnings calendar", tier: "B", role: "context", url: "https://finnhub.io/docs/api/earnings-calendar", why: "Gate R-14: avoid holding through an unrelated earnings report." },
  { channel: "fred", label: "FRED (VIX, release dates)", tier: "A", role: "context", url: "https://fred.stlouisfed.org/series/VIXCLS", why: "Regime flag (R-15) and the economic calendar in the brief." },
  { channel: "fed", label: "Federal Reserve press releases", tier: "A", role: "context", url: "https://www.federalreserve.gov/newsevents/pressreleases.htm", why: "Macro context only; never a trade reason." },
  { channel: "sec_13d", label: "SEC Schedule 13D (activist stakes)", tier: "A", role: "trade", url: "https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=SCHEDULE%2013D", why: "Primary SEC filing when an investor who may push for change crosses 5%; a classic 1–3 day catalyst. Amendments skipped." },
  { channel: "antitrust", label: "FTC + DOJ antitrust actions", tier: "A", role: "context", url: "https://www.ftc.gov/feeds/press-release-competition.xml", why: "Gate R-X10: no new buys for 5 days in a company named in a merger challenge, lawsuit or antitrust charge." },
  { channel: "clinical_trials", label: "ClinicalTrials.gov (late-stage trial stops)", tier: "A", role: "context", url: "https://clinicaltrials.gov/data-api/api", why: "Gate R-X10: no new buys for 3 days when an industry-sponsored Phase 2/3 trial is terminated, suspended or withdrawn." },
  { channel: "treasury", label: "US Treasury daily yield curve", tier: "A", role: "context", url: "https://home.treasury.gov/resource-center/data-chart-center/interest-rates", why: "Macro context (10y, 2y, curve inversion) for briefs and Ask; never a trade reason." },
  { channel: "usaspending", label: "USAspending.gov federal awards", tier: "A", role: "context", url: "https://api.usaspending.gov", why: "Large ($100M+) federal contract awards for context; lags the company announcement, so never a trade reason." },
  { channel: "fmp", label: "Financial Modeling Prep (valuation, EPS surprise)", tier: "B", role: "context", url: "https://site.financialmodelingprep.com/developer/docs", why: "Optional key. Called only for debate candidates (score ≥ 60), cached 24 h: TTM P/E, net margin, debt/equity and last EPS surprise for the Bull/Bear debate." },
  { channel: "fx", label: "Frankfurter (ECB USD→INR)", tier: "A", role: "context", url: "https://www.frankfurter.app", why: "₹ figures for families and costs." },
];

export const CONSIDERED_NOT_USED: { name: string; why: string }[] = [
  { name: "GlobeNewswire", why: "Dropped: returns HTTP 403 to automated clients and we do not disguise requests as a browser. Business Wire and PR Newswire cover issuer releases." },
  { name: "LinkedIn", why: "User Agreement prohibits scraping; posts sit behind a login; judges couldn't open the links." },
  { name: "X / Twitter", why: "No free read access (reads are billed per post); scraping breaks its terms." },
  { name: "Hunter.io, Apollo.io", why: "Contact/email databases for sales outreach, not news." },
  { name: "Reddit, StockTwits", why: "Pump risk and unverifiable claims; terms restrict commercial use." },
  { name: "Bloomberg, WSJ, FT, Reuters", why: "Paywalled or no free feed; judges must be able to open every link." },
  { name: "NewsAPI.org", why: "Free tier is development-only and delayed." },
  { name: "Alpha Vantage", why: "25 calls/day is too few." },
  { name: "Yahoo / Google News scraping", why: "Terms of service and aggregator duplicates of the same story." },
  { name: "GDELT", why: "Too noisy and slow for trading." },
  { name: "Wikipedia pageviews", why: "Deferred: mapping a ticker to the right Wikipedia article by name is error-prone, and a wrong match would add false attention points to a score. Score part stays 0, labelled." },
];

const KNOWN_PUBLISHER_TIER: Record<string, "A" | "B" | "C"> = {
  "benzinga": "B", "globenewswire": "A", "business wire": "A", "pr newswire": "A", "sec": "A",
  "cnbc": "B", "marketwatch": "B", "yahoo": "C", "seekingalpha": "C", "motley fool": "C", "zacks": "C",
};

export function channelTier(channel: string): "A" | "B" | "C" {
  return CHANNELS.find((c) => c.channel === channel)?.tier ?? "C";
}

export function sourceKey(channel: string, publisher?: string | null) {
  return publisher ? `${channel}|${publisher}` : channel;
}

type SourceRow = typeof schema.sources.$inferSelect;

export async function ensureSource(channel: string, publisher?: string | null, tierOverride?: "A" | "B" | "C"): Promise<SourceRow> {
  const key = sourceKey(channel, publisher);
  const ex = await db().select().from(schema.sources).where(eq(schema.sources.key, key)).limit(1);
  if (ex[0]) return ex[0];
  let tier = tierOverride ?? channelTier(channel);
  if (publisher && !tierOverride) {
    const known = KNOWN_PUBLISHER_TIER[publisher.toLowerCase()];
    if (channel === "finnhub") tier = known ?? "C";
  }
  const [pa, pb] = TIER_PRIORS[tier];
  const r = await db().insert(schema.sources).values({
    key, channel, publisher: publisher ?? null, isChannel: !publisher, tier, priorA: pa, priorB: pb, a: pa, b: pb,
  }).onConflictDoNothing().returning();
  if (r[0]) return r[0];
  const again = await db().select().from(schema.sources).where(eq(schema.sources.key, key)).limit(1);
  return again[0];
}

export async function ensureChannels() {
  for (const c of CHANNELS) await ensureSource(c.channel, null, c.tier);
}

export const mean = (s: { a: number; b: number }) => s.a / (s.a + s.b);

/** §9c.3 effective trust = λ·publisher + (1−λ)·channel, λ = n/(n+3). */
export function effectiveTrust(pub: SourceRow | null, chan: SourceRow) {
  if (!pub || pub.isChannel) return mean(chan);
  const lam = pub.n / (pub.n + 3);
  return lam * mean(pub) + (1 - lam) * mean(chan);
}
