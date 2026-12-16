// Market data: snapshots (IEX, real-time), daily bars (SIP history ending yesterday → consolidated volume),
// calendar, assets. All cached where it makes sense.
import { data, trading, type BookId } from "./client";
import { kvGet, kvSet } from "../store";
import type { CalDay } from "../calendar";
import { addDays, etDate } from "../time";

export type Snapshot = {
  symbol: string;
  price: number | null; // latest trade
  bid: number | null; ask: number | null;
  prevClose: number | null;
  dayVolume: number | null; // IEX partial — use as a ratio only
  prevDayVolume: number | null;
  dayOpen: number | null;
  tradeAt: string | null;
};

type RawSnap = {
  latestTrade?: { p: number; t: string }; latestQuote?: { bp: number; ap: number };
  dailyBar?: { o: number; c: number; v: number }; prevDailyBar?: { c: number; v: number };
  minuteBar?: { c: number };
};

export async function snapshots(symbols: string[]): Promise<Record<string, Snapshot>> {
  const out: Record<string, Snapshot> = {};
  const uniq = [...new Set(symbols.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    const r = await data<Record<string, RawSnap>>(`/v2/stocks/snapshots?symbols=${chunk.join(",")}&feed=iex`);
    for (const [sym, s] of Object.entries(r || {})) {
      if (!s) continue;
      out[sym] = {
        symbol: sym,
        price: s.latestTrade?.p ?? s.minuteBar?.c ?? s.dailyBar?.c ?? null,
        bid: s.latestQuote?.bp || null,
        ask: s.latestQuote?.ap || null,
        prevClose: s.prevDailyBar?.c ?? null,
        dayVolume: s.dailyBar?.v ?? null,
        prevDayVolume: s.prevDailyBar?.v ?? null,
        dayOpen: s.dailyBar?.o ?? null,
        tradeAt: s.latestTrade?.t ?? null,
      };
    }
  }
  return out;
}

export type Bar = { t: string; o: number; h: number; l: number; c: number; v: number };

/** Daily bars ending before today (SIP feed allowed on the free plan for data older than 15 min). */
export async function dailyBars(symbols: string[], days = 30): Promise<Record<string, Bar[]>> {
  const out: Record<string, Bar[]> = {};
  const uniq = [...new Set(symbols)];
  const end = etDate(); // exclusive-ish: bars up to yesterday
  const start = addDays(end, -Math.ceil(days * 1.6));
  for (let i = 0; i < uniq.length; i += 30) {
    const chunk = uniq.slice(i, i + 30);
    let token: string | undefined;
    let feed = "sip";
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ symbols: chunk.join(","), timeframe: "1Day", start, end: `${end}T00:00:00Z`, limit: "10000", feed, adjustment: "split" });
      if (token) q.set("page_token", token);
      let r: { bars: Record<string, Bar[]>; next_page_token?: string };
      try {
        r = await data(`/v2/stocks/bars?${q}`);
      } catch (e) {
        if (feed === "sip") { feed = "iex"; page--; continue; }
        throw e;
      }
      for (const [s, bars] of Object.entries(r.bars || {})) (out[s] ||= []).push(...bars);
      if (!r.next_page_token) break;
      token = r.next_page_token;
    }
  }
  return out;
}

/** Bars over an arbitrary historical range (for calibration / shadows). */
export async function barsRange(symbols: string[], start: string, end: string, timeframe = "1Day"): Promise<Record<string, Bar[]>> {
  const out: Record<string, Bar[]> = {};
  const uniq = [...new Set(symbols)];
  for (let i = 0; i < uniq.length; i += 50) {
    const chunk = uniq.slice(i, i + 50);
    let token: string | undefined;
    for (let page = 0; page < 20; page++) {
      const q = new URLSearchParams({ symbols: chunk.join(","), timeframe, start, end, limit: "10000", feed: "sip", adjustment: "split" });
      if (token) q.set("page_token", token);
      const r = await data<{ bars: Record<string, Bar[]>; next_page_token?: string }>(`/v2/stocks/bars?${q}`);
      for (const [s, bars] of Object.entries(r.bars || {})) (out[s] ||= []).push(...bars);
      if (!r.next_page_token) break;
      token = r.next_page_token;
    }
  }
  return out;
}

export function atr14(bars: Bar[]): number | null {
  if (bars.length < 15) return null;
  const b = bars.slice(-15);
  let sum = 0;
  for (let i = 1; i < b.length; i++) {
    const tr = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - b[i - 1].c), Math.abs(b[i].l - b[i - 1].c));
    sum += tr;
  }
  return sum / 14;
}
export function avgDollarVolume(bars: Bar[], n = 20): number | null {
  if (!bars.length) return null;
  const b = bars.slice(-n);
  return b.reduce((s, x) => s + x.c * x.v, 0) / b.length;
}

// ---------- calendar (cached daily) ----------
export async function getCalendar(): Promise<CalDay[]> {
  const cached = await kvGet<CalDay[]>("calendar");
  if (cached && Date.now() - new Date(cached.updatedAt).getTime() < 12 * 3600_000 && cached.value?.length) return cached.value;
  try {
    const today = etDate();
    const raw = await trading<{ date: string; open: string; close: string }[]>("X" as BookId,
      `/v2/calendar?start=${addDays(today, -120)}&end=${addDays(today, 60)}`).catch(() =>
      trading<{ date: string; open: string; close: string }[]>("P", `/v2/calendar?start=${addDays(today, -120)}&end=${addDays(today, 60)}`));
    const cal = raw.map((c) => ({ date: c.date, open: c.open, close: c.close }));
    await kvSet("calendar", cal);
    return cal;
  } catch (e) {
    if (cached?.value?.length) return cached.value;
    throw e;
  }
}

// ---------- assets ----------
export type Asset = { symbol: string; name: string; exchange: string; tradable: boolean; status: string; fractionable: boolean; shortable?: boolean };

export async function getAsset(symbol: string): Promise<Asset | null> {
  const key = `asset:${symbol}`;
  const c = await kvGet<Asset | null>(key);
  if (c && Date.now() - new Date(c.updatedAt).getTime() < 24 * 3600_000) return c.value;
  try {
    const a = await trading<Asset>("X", `/v2/assets/${encodeURIComponent(symbol)}`).catch(() => trading<Asset>("P", `/v2/assets/${encodeURIComponent(symbol)}`));
    await kvSet(key, a);
    return a;
  } catch {
    await kvSet(key, null);
    return null;
  }
}
