// Context sources: Finnhub (news for held/watchlist, profiles, earnings), FRED (VIX, releases), FX, regime.
import { desc, eq } from "drizzle-orm";
import { db, schema } from "../db/client";
import { sql } from "drizzle-orm";
import { haltBlocks } from "../rules/gates";
import { env, secretEnv } from "../env";
import { kvGet, kvSet } from "../store";
import { addDays, etDate } from "../time";
import { fetchText, markSource, storeItems, type NewsItemIn } from "./common";
import { dailyBars, snapshots } from "../alpaca/data";

const FH = "https://finnhub.io/api/v1";
async function fh<T>(path: string): Promise<T> {
  const key = secretEnv("FINNHUB_API_KEY");
  if (!key) throw new Error("FINNHUB_API_KEY missing");
  const sep = path.includes("?") ? "&" : "?";
  return JSON.parse(await fetchText(`${FH}${path}${sep}token=${key}`, {}, 10000)) as T;
}

export const PAYWALL_DOMAINS = ["wsj.com", "ft.com", "bloomberg.com", "barrons.com", "reuters.com", "economist.com", "nytimes.com", "seekingalpha.com", "investors.com", "thestreet.com/pro"];

/** P1-2: Finnhub company news for a watchlist = held tickers first, then today's top 30 scored tickers.
 *  One call per ticker (free plan: 60/min); stops at the deadline and reports how many it reached. */
export async function finnhubWatchlist(held: string[]) {
  const r = await db().execute(sql`SELECT ticker FROM signals WHERE at > now() - interval '24 hours' AND score IS NOT NULL
    GROUP BY ticker ORDER BY MAX(score) DESC LIMIT 30`);
  return [...new Set([...held, ...((r.rows ?? []) as { ticker: string }[]).map((x) => x.ticker)])];
}

export async function ingestFinnhubNews(symbols: string[], budgetMs = 20000) {
  const syms = [...new Set(symbols)].slice(0, 40);
  if (!syms.length) { await markSource("finnhub", true, 0); return { added: 0, polled: 0, watchlist: 0 }; }
  let added = 0, polled = 0; const deadline = Date.now() + budgetMs;
  try {
    const to = etDate(); const from = addDays(to, -2);
    for (const s of syms) {
      if (Date.now() > deadline) break;
      polled++;
      type FN = { datetime: number; headline: string; source: string; summary: string; url: string; related: string; id: number };
      const r = await fh<FN[]>(`/company-news?symbol=${s}&from=${from}&to=${to}`);
      const items: NewsItemIn[] = (r || []).slice(0, 15)
        .filter((n) => n.url && !PAYWALL_DOMAINS.some((d) => n.url.includes(d)))
        .map((n) => ({
          channel: "finnhub", publisher: n.source || "unknown", author: null, url: n.url, publishedAt: new Date(n.datetime * 1000),
          tickers: [s], headline: n.headline, bodyText: n.summary, raw: { id: n.id, related: n.related },
        }));
      added += await storeItems(items);
    }
    await markSource("finnhub", true, added);
  } catch (e) { await markSource("finnhub", false, 0, (e as Error).message); }
  return { added, polled, watchlist: syms.length };
}

export type Profile = { name?: string; marketCapitalization?: number; finnhubIndustry?: string; ticker?: string; exchange?: string; logo?: string };
export async function profile(symbol: string): Promise<Profile | null> {
  const key = `profile:${symbol}`;
  const c = await kvGet<Profile | null>(key);
  if (c && Date.now() - new Date(c.updatedAt).getTime() < 7 * 24 * 3600_000) return c.value;
  try {
    const p = await fh<Profile>(`/stock/profile2?symbol=${symbol}`);
    const v = p && p.name ? p : null;
    await kvSet(key, v);
    return v;
  } catch { return c?.value ?? null; }
}

export async function recommendation(symbol: string) {
  try {
    const r = await fh<{ period: string; strongBuy: number; buy: number; hold: number; sell: number; strongSell: number }[]>(`/stock/recommendation?symbol=${symbol}`);
    return r?.[0] ?? null;
  } catch { return null; }
}

export async function earningsSurprise(symbol: string) {
  const key = `surprise:${symbol}`;
  const c = await kvGet<unknown>(key);
  if (c && Date.now() - new Date(c.updatedAt).getTime() < 12 * 3600_000) return c.value as { period: string; actual: number; estimate: number; surprisePercent: number }[] | null;
  try {
    const r = await fh<{ period: string; actual: number; estimate: number; surprisePercent: number }[]>(`/stock/earnings?symbol=${symbol}`);
    await kvSet(key, r || []);
    return r || [];
  } catch { return null; }
}

/** Earnings calendar for the next 10 days (daily refresh). */
export async function refreshEarningsCalendar() {
  const c = await kvGet<string>("earnings:refreshed");
  if (c && Date.now() - new Date(c.updatedAt).getTime() < 6 * 3600_000) return 0;
  try {
    const from = etDate(); const to = addDays(from, 10);
    const r = await fh<{ earningsCalendar: { symbol: string; date: string; hour: string; epsEstimate: number | null }[] }>(`/calendar/earnings?from=${from}&to=${to}`);
    const rows = (r.earningsCalendar || []).filter((e) => e.symbol && e.date);
    for (let i = 0; i < rows.length; i += 200) {
      const chunk = rows.slice(i, i + 200).map((e) => ({ symbol: e.symbol, date: e.date, hour: e.hour || null, epsEstimate: e.epsEstimate ?? null }));
      await db().insert(schema.earningsCalendar).values(chunk).onConflictDoNothing();
    }
    await kvSet("earnings:refreshed", new Date().toISOString());
    await markSource("finnhub_earnings", true, rows.length);
    return rows.length;
  } catch (e) { await markSource("finnhub_earnings", false, 0, (e as Error).message); return 0; }
}

export async function upcomingEarnings(symbol: string) {
  return db().select().from(schema.earningsCalendar)
    .where(eq(schema.earningsCalendar.symbol, symbol)).then((r) => r.filter((x) => x.date >= etDate()).sort((a, b) => a.date.localeCompare(b.date)));
}

// ---------------- FX ----------------
export async function refreshFx() {
  const today = etDate();
  const ex = await db().select().from(schema.fxDaily).where(eq(schema.fxDaily.date, today)).limit(1);
  if (ex[0]) return;
  try {
    const r = JSON.parse(await fetchText("https://api.frankfurter.app/latest?from=USD&to=INR", {}, 8000)) as { rates: { INR: number }; date: string };
    await db().insert(schema.fxDaily).values({ date: today, usdInr: r.rates.INR, source: `Frankfurter (ECB) ${r.date}` }).onConflictDoNothing();
    await markSource("fx", true, 1);
  } catch (e) {
    await db().insert(schema.fxDaily).values({ date: today, usdInr: Number(env("USD_INR_RATE", "84.5")), source: "fallback (USD_INR_RATE)" }).onConflictDoNothing();
    await markSource("fx", false, 0, (e as Error).message);
  }
}

// ---------------- FRED + regime (R-15) ----------------
async function fred<T>(path: string): Promise<T> {
  const key = secretEnv("FRED_API_KEY");
  if (!key) throw new Error("FRED_API_KEY missing");
  return JSON.parse(await fetchText(`https://api.stlouisfed.org/fred/${path}&api_key=${key}&file_type=json`, {}, 10000)) as T;
}

export async function refreshMacro(vixRiskOff: number) {
  const today = etDate();
  const ex = await db().select().from(schema.macroDaily).where(eq(schema.macroDaily.date, today)).limit(1);
  // VIX + releases once per ~2h; SPY intraday change every call
  let vix: number | null = ex[0]?.vix ?? null; let vixDate = ex[0]?.vixDate ?? null; let releases = ex[0]?.releases ?? null;
  const stale = !ex[0] || !ex[0].vix || (await kvGet("macro:fred"))?.updatedAt === undefined ||
    Date.now() - new Date((await kvGet("macro:fred"))!.updatedAt).getTime() > 2 * 3600_000;
  if (stale) {
    try {
      const o = await fred<{ observations: { date: string; value: string }[] }>(`series/observations?series_id=VIXCLS&sort_order=desc&limit=10`);
      const latest = o.observations.find((x) => x.value !== ".");
      if (latest) { vix = Number(latest.value); vixDate = latest.date; }
      const rel = await fred<{ release_dates: { release_id: number; release_name: string; date: string }[] }>(`releases/dates?realtime_start=${today}&realtime_end=${today}&include_release_dates_with_no_data=true&limit=60`);
      releases = (rel.release_dates || []).filter((r) => r.date === today).map((r) => r.release_name).slice(0, 25);
      await kvSet("macro:fred", { vix, vixDate });
      await markSource("fred", true, 1);
    } catch (e) { await markSource("fred", false, 0, (e as Error).message); }
  }
  let spyClose: number | null = null, spyMa20: number | null = null, spyChangePct: number | null = null;
  try {
    const [snap, bars] = await Promise.all([snapshots(["SPY"]), dailyBars(["SPY"], 25)]);
    const s = snap.SPY; const b = bars.SPY || [];
    if (b.length >= 20) spyMa20 = b.slice(-20).reduce((x, y) => x + y.c, 0) / 20;
    if (s?.price && s.prevClose) { spyClose = s.price; spyChangePct = (s.price / s.prevClose - 1) * 100; }
  } catch { /* keep nulls */ }
  const riskOff = (vix !== null && vix >= vixRiskOff) || (spyClose !== null && spyMa20 !== null && spyChangePct !== null && spyClose < spyMa20 && spyChangePct < -1);
  await db().insert(schema.macroDaily).values({ date: today, vix, vixDate, spyClose, spyMa20, spyChangePct, riskOff, releases })
    .onConflictDoUpdate({ target: schema.macroDaily.date, set: { vix, vixDate, spyClose, spyMa20, spyChangePct, riskOff, releases } });
  return { vix, riskOff, spyChangePct };
}

export async function latestMacro() {
  const r = await db().select().from(schema.macroDaily).orderBy(desc(schema.macroDaily.date)).limit(1);
  return r[0] ?? null;
}

export async function recentHalt(symbol: string, minutes = 30) {
  const r = await db().select().from(schema.halts).where(eq(schema.halts.symbol, symbol));
  return haltBlocks(r.map((h) => ({ ...h, haltedAt: new Date(h.haltedAt as Date), resumedAt: h.resumedAt ? new Date(h.resumedAt as Date) : null })), new Date(), minutes);
}
