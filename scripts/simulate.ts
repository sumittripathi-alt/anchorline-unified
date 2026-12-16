// V4 A-3 / V3 P1-3 Simulation lab. Replays the last 5 completed US trading days of historical Alpaca news and
// 15-minute bars through the live rule code — rules-only event read (zero AI cost), the universe gates, the score
// (out of 92, rescaled), bands and downgrades, every entry gate that can be replayed historically, sizing, the cash
// floor, R-17 written reason, horizons, broker-style brackets with the breakeven ratchet and trailing stop, time-stops
// and the learning update — on a simulated $100,000 book. Fills: next bar's open + 0.1% slippage (exits − 0.1%).
// Output goes ONLY to the separate Postgres schema `sim` (table sim.runs, data_source = 'SIMULATION'). It never
// writes live tables and never calls the broker's trading API. Usage: npx tsx scripts/simulate.ts
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

type N = { id: number; headline: string; summary?: string; symbols: string[]; created_at: string; url?: string; source?: string; author?: string };
type Bar = { t: string; o: number; h: number; l: number; c: number; v: number };
type SimTrade = {
  id: string; ticker: string; company: string; sector: string; type: string; horizon: string; horizonBasis: string; score: number; band: string;
  headline: string; url: string; quote: string; reason: string; newsAt: string; entryAt: string; entry: number; qty: number; sizePct: number;
  stopPct: number; stop: number; target: number; sellBy: string; peak: number; ratchet: boolean; trails: number;
  exitAt?: string; exit?: number; exitRule?: string; pnlUsd?: number; pnlPct?: number; spyPct?: number; excess?: number; holdDays?: number;
};

async function main() {
  const { data } = await import("../lib/alpaca/client");
  const { barsRange, getAsset, getCalendar, avgDollarVolume, atr14 } = await import("../lib/alpaca/data");
  const { rulesRead } = await import("../lib/rules/read");
  const { scoreSignal, bandFor } = await import("../lib/rules/score");
  const { bandAfterDowngrades, sectorBlocks, trailStop } = await import("../lib/rules/gates");
  const { ambiguousTickerOk } = await import("../lib/rules/tickers");
  const { entryReason, reasonGate } = await import("../lib/rules/reason");
  const { horizonFor, sellByForHorizon } = await import("../lib/rules/horizon");
  const { sharesFor, stopPct, applyCashFloor, bracketPrices } = await import("../lib/rules/size");
  const { outcomeScore, noiseWeight, updateBeta, forget } = await import("../lib/learning/trust");
  const { entityCheck, calibrationRow } = await import("../lib/pipeline/signals");
  const { profile } = await import("../lib/sources/context");
  const { sectorOf } = await import("../lib/sectors");
  const { currentConfig, flags } = await import("../lib/store");
  const { derived } = await import("../lib/config/schema");
  const { etToUtc, hhmmToMin } = await import("../lib/time");
  const { db, schema } = await import("../lib/db/client");
  const { sql, eq } = await import("drizzle-orm");

  const cfg = (await currentConfig()).params;
  const fl = await flags();
  const feeds = { insider: !!fl.insider_feed_enabled, attention: !!fl.attention_feed_enabled };
  const d = derived(cfg);
  const stats = await db().select().from(schema.eventTypeStats);
  const weightOf = (t: string) => stats.find((s) => s.type === t)?.calibratedWeight ?? 0.3;
  const src = (await db().select().from(schema.sources).where(eq(schema.sources.key, "benzinga")))[0];
  const trust = { a: src?.a ?? 4, b: src?.b ?? 3, priorA: src?.priorA ?? 4, priorB: src?.priorB ?? 3, n: src?.n ?? 0 };
  const trustBefore = trust.a / (trust.a + trust.b);

  // ---- the last 5 completed sessions ----
  const cal = await getCalendar();
  const todayEt = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const nowEtMin = Number(new Date().toLocaleString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }).replace(":", "").replace(/^(\d\d)(\d\d)$/, (_, h, m) => String(Number(h) * 60 + Number(m))));
  const past = cal.filter((c) => c.date < todayEt || (c.date === todayEt && nowEtMin > hhmmToMin(c.close) + 20));
  const days = past.slice(-5);
  const prevDay = past[past.length - 6];
  console.log(`Simulating ${days.map((x) => x.date).join(", ")}`);

  // ---- news: from the previous session's close to the last session's close ----
  const news: N[] = [];
  for (const day of [prevDay, ...days]) {
    let token: string | undefined;
    for (let page = 0; page < 60; page++) {
      const q = new URLSearchParams({ start: `${day.date}T00:00:00Z`, end: `${day.date}T23:59:59Z`, limit: "50", sort: "asc", include_content: "false" });
      if (token) q.set("page_token", token);
      const r = await data<{ news: N[]; next_page_token?: string }>(`/v1beta1/news?${q}`).catch(() => ({ news: [] as N[], next_page_token: undefined }));
      news.push(...(r.news || []));
      if (!r.next_page_token) break; token = r.next_page_token;
    }
  }
  console.log(`${news.length} news items`);

  // ---- rules-only read; keep positive, tradable-looking single/dual-ticker events ----
  type Cand = { n: N; ticker: string; read: ReturnType<typeof rulesRead>; at: Date };
  const cands: Cand[] = [];
  const seen = new Set<string>();
  for (const n of news) {
    if (!n.symbols?.length || n.symbols.length > 2) continue;
    const ticker = n.symbols[0];
    if (!/^[A-Z]{1,5}$/.test(ticker)) continue;
    const read = rulesRead({ channel: "benzinga", headline: n.headline || "", body: n.summary || "", tickers: n.symbols });
    if (read.direction !== "positive" || read.event_type === "neutral" || cfg.blocked_event_types.includes(read.event_type)) continue;
    const key = `${ticker}|${read.event_type}|${n.created_at.slice(0, 10)}`;
    if (seen.has(key)) continue; seen.add(key);
    cands.push({ n, ticker, read, at: new Date(n.created_at) });
  }
  console.log(`${cands.length} positive events after the rules-only read`);

  // ---- market data ----
  const tickers = [...new Set(cands.map((c) => c.ticker))];
  const fetchBars = async (syms: string[], start: string, end: string, tf: string) => {
    const out: Record<string, Bar[]> = {};
    for (let i = 0; i < syms.length; i += 50) {
      let chunk = syms.slice(i, i + 50);
      for (let tries = 0; tries < 15 && chunk.length; tries++) {
        try { Object.assign(out, await barsRange(chunk, start, end, tf)); break; }
        catch (e) { const m = /invalid symbol: ([A-Z0-9.\-]+)/.exec(String((e as Error).message)); if (!m) throw e; chunk = chunk.filter((t) => t !== m[1]); }
      }
    }
    return out;
  };
  const dStart = new Date(new Date(days[0].date).getTime() - 45 * 86400_000).toISOString().slice(0, 10);
  const daily = await fetchBars([...tickers, "SPY"], dStart, days[days.length - 1].date, "1Day");
  const intraday = await fetchBars([...tickers, "SPY"], `${prevDay.date}T00:00:00Z`, `${days[days.length - 1].date}T23:59:00Z`, "15Min");
  const dailyBefore = (sym: string, date: string) => (daily[sym] || []).filter((b) => b.t.slice(0, 10) < date);
  const dayBars = (sym: string, date: string) => (intraday[sym] || []).filter((b) => {
    const t = new Date(b.t); const c = days.find((x) => x.date === date)!;
    return b.t >= etToUtc(date, c.open).toISOString() && t < etToUtc(date, c.close);
  });

  // ---- regime per day (same rule as live: VIX ≥ level, or SPY below its 20-day mean and down > 1%) ----
  const vix: Record<string, number> = {};
  if (process.env.FRED_API_KEY) {
    try {
      const r = await fetch(`https://api.stlouisfed.org/fred/series/observations?series_id=VIXCLS&api_key=${process.env.FRED_API_KEY}&file_type=json&observation_start=${prevDay.date}`).then((x) => x.json()) as { observations: { date: string; value: string }[] };
      for (const o of r.observations || []) if (o.value !== ".") vix[o.date] = Number(o.value);
    } catch { /* regime falls back to SPY only */ }
  }
  const riskOffOn = (date: string) => {
    const prev = past[past.findIndex((c) => c.date === date) - 1]?.date;
    const v = prev ? vix[prev] : undefined;
    const sb = dailyBefore("SPY", date); const ma = sb.slice(-20).reduce((s, b) => s + b.c, 0) / Math.max(1, Math.min(20, sb.length));
    const last = sb[sb.length - 1], before = sb[sb.length - 2];
    return (v !== undefined && v >= cfg.vix_risk_off) || (!!last && !!before && last.c < ma && (last.c / before.c - 1) * 100 < -1);
  };

  // ---- the book ----
  let cash = 100_000; const start = 100_000;
  const open: SimTrade[] = []; const closed: SimTrade[] = []; const rejected: Record<string, number> = {};
  const rej = (rule: string) => { rejected[rule] = (rejected[rule] || 0) + 1; };
  const curve: { t: string; book: number; spy: number | null }[] = [];
  let maxPos = 0, minCash = 100; const trustPath: { at: string; ticker: string; before: number; after: number; s: number }[] = [];
  const priceAt = (sym: string, t: Date) => { const bs = (intraday[sym] || []).filter((b) => new Date(b.t) <= t); return bs[bs.length - 1]?.c ?? null; };
  const equityAt = (t: Date) => cash + open.reduce((s, x) => s + x.qty * (priceAt(x.ticker, t) ?? x.entry), 0);
  const assets = new Map<string, Awaited<ReturnType<typeof getAsset>>>();
  const sectors = new Map<string, string>();
  let seq = 0;

  const closeTrade = (t: SimTrade, at: Date, px: number, rule: string) => {
    t.exitAt = at.toISOString(); t.exit = +(px * 0.999).toFixed(4); t.exitRule = rule;
    t.pnlUsd = +((t.exit - t.entry) * t.qty).toFixed(2); t.pnlPct = +((t.exit / t.entry - 1) * 100).toFixed(3);
    const s0 = priceAt("SPY", new Date(t.entryAt)), s1 = priceAt("SPY", at);
    t.spyPct = s0 && s1 ? +((s1 / s0 - 1) * 100).toFixed(3) : 0; t.excess = +(t.pnlPct - t.spyPct).toFixed(3);
    t.holdDays = days.filter((x) => x.date >= t.entryAt.slice(0, 10) && x.date <= t.exitAt!.slice(0, 10)).length;
    cash += t.exit * t.qty; open.splice(open.indexOf(t), 1); closed.push(t);
    // learning: excess vs the market, losses 1.25×, 3% forgetting once n ≥ 3
    const s = outcomeScore(t.excess), w = noiseWeight(t.excess);
    const before = trust.a / (trust.a + trust.b);
    const f = forget(trust.a, trust.b, trust.priorA, trust.priorB, trust.n); const u = updateBeta(f.a, f.b, s, w);
    trust.a = u.a; trust.b = u.b; trust.n += w;
    trustPath.push({ at: t.exitAt, ticker: t.ticker, before: +before.toFixed(3), after: +(u.a / (u.a + u.b)).toFixed(3), s: +s.toFixed(2) });
  };

  for (const day of days) {
    const riskOff = riskOffOn(day.date);
    const openAt = etToUtc(day.date, day.open), closeAt = etToUtc(day.date, day.close);
    const latestEntry = etToUtc(day.date, `${String(Math.floor(Math.min(hhmmToMin(cfg.no_new_entries_after_et), hhmmToMin(day.close) - 60) / 60)).padStart(2, "0")}:${String(Math.min(hhmmToMin(cfg.no_new_entries_after_et), hhmmToMin(day.close) - 60) % 60).padStart(2, "0")}`);
    const spyDay = dayBars("SPY", day.date);
    let dayStartEq = equityAt(openAt);
    for (const bar of spyDay) {
      const t = new Date(bar.t);
      // manage open positions on this bar (stop first if both touched — conservative)
      for (const tr of [...open]) {
        const b = (intraday[tr.ticker] || []).find((x) => x.t === bar.t);
        if (!b) continue;
        if (new Date(tr.sellBy) <= t) { closeTrade(tr, t, b.o, "R-X5 time-stop"); continue; }
        if (b.l <= tr.stop) { closeTrade(tr, t, Math.min(b.o, tr.stop), tr.trails ? "R-X1 (trailing stop, R-X3b)" : tr.ratchet ? "R-X1 (breakeven stop, R-X3)" : "R-X1 stop"); continue; }
        if (b.h >= tr.target) { closeTrade(tr, t, Math.max(b.o, tr.target) / 0.999, "R-X2 target"); continue; }
        tr.peak = Math.max(tr.peak, b.h);
        if (!tr.ratchet && tr.peak >= tr.entry * (1 + tr.stopPct / 100)) { tr.ratchet = true; tr.stop = Math.max(tr.stop, +tr.entry.toFixed(2)); }
        const nx = trailStop({ entry: tr.entry, stopPct: tr.stopPct, peak: tr.peak, currentStop: tr.stop, ratchetDone: tr.ratchet });
        if (nx !== null && nx < b.c) { tr.stop = nx; tr.trails++; }
      }
      // entries: news published before this bar's open and not yet acted on
      if (t >= openAt && t <= latestEntry) {
        const eq0 = equityAt(t);
        if ((eq0 / dayStartEq - 1) * 100 <= -cfg.daily_loss_halt_pct) { continue; }
        const due = cands.filter((c) => c.at < t && c.at >= new Date(t.getTime() - (t.getTime() === openAt.getTime() ? 18 : 0.25) * 3600_000));
        for (const c of due) {
          cands.splice(cands.indexOf(c), 1);
          if (open.length >= cfg.max_open_positions) { rej("R-05 max positions"); continue; }
          if (open.some((x) => x.ticker === c.ticker)) { rej("R-06 already holding"); continue; }
          // fill at the next bar this stock actually traded in (same session, before the entry cut-off)
          const b = (intraday[c.ticker] || []).find((x) => x.t >= bar.t && new Date(x.t) <= latestEntry && new Date(x.t) >= openAt);
          if (!b) { rej("R-U3 no trade before the entry cut-off"); continue; }
          if (!assets.has(c.ticker)) assets.set(c.ticker, await getAsset(c.ticker).catch(() => null));
          const asset = assets.get(c.ticker);
          if (!asset || !asset.tradable || asset.status !== "active" || !["NYSE", "NASDAQ", "ARCA", "AMEX", "BATS"].includes(asset.exchange)) { rej("R-U1 not tradable"); continue; }
          if (/\b(2x|3x|ultra|bear|bull|inverse|leveraged)\b/i.test(asset.name) || /acquisition corp/i.test(asset.name)) { rej("R-U2 excluded instrument"); continue; }
          if (b.o < cfg.min_price) { rej("R-U3 price"); continue; }
          const hist = dailyBefore(c.ticker, day.date);
          const adv = avgDollarVolume(hist as never, 20);
          if (adv === null || adv < cfg.min_avg_dollar_volume) { rej("R-U4 liquidity"); continue; }
          if (cfg.blocked_tickers.includes(c.ticker)) { rej("R-U6 blocked"); continue; }
          if (!ambiguousTickerOk(c.ticker, { channel: "benzinga", text: `${c.n.headline} ${c.n.summary ?? ""}`, companyName: asset.name })) { rej("R-U8 ambiguous ticker"); continue; }
          if (!entityCheck(c.ticker, asset.name, c.n.headline, c.n.summary || "")) { rej("R-U7 not named"); continue; }
          const prevClose = hist[hist.length - 1]?.c ?? null;
          const movePct = prevClose ? (b.o / prevClose - 1) * 100 : null;
          const sofar = dayBars(c.ticker, day.date).filter((x) => new Date(x.t) < t);
          const avgVol = hist.slice(-20).reduce((s, x) => s + x.v, 0) / Math.max(1, Math.min(20, hist.length));
          const frac = (t.getTime() - openAt.getTime()) / (closeAt.getTime() - openAt.getTime());
          const relVol = sofar.length && frac > 0 && avgVol > 0 ? sofar.reduce((s, x) => s + x.v, 0) / (avgVol * frac) : null;
          const ageMin = (t.getTime() - c.at.getTime()) / 60000;
          const parts = scoreSignal({ trust: trust.a / (trust.a + trust.b), eventWeight: weightOf(c.read.event_type), materiality: c.read.materiality, hasTierA: false, independentPublishers: 1,
            insiderBuy: false, movePct, relVol, attentionSpike: false, ageMinutes: ageMin, sincePrevClose: true, isRumour: c.read.is_rumour, riskOff, earningsContradiction: false, feeds });
          let band = bandFor(parts.total, cfg.entry_threshold_full, cfg.entry_threshold_half);
          const downs: string[] = ["R-S1 single Tier B source, no corroboration"]; if (riskOff) downs.push("risk-off");
          band = bandAfterDowngrades(band, downs);
          if (band === "none") { rej(parts.total >= cfg.entry_threshold_half - 15 ? "below bar (near-miss)" : "below bar"); continue; }
          if (movePct !== null && movePct > 12) { rej("R-CH chasing"); continue; }
          if (!sectors.has(c.ticker)) sectors.set(c.ticker, sectorOf((await profile(c.ticker).catch(() => null))?.finnhubIndustry) ?? "Unknown");
          const sector = sectors.get(c.ticker)!;
          let sizePct = band === "full" ? cfg.size_full_pct : cfg.size_half_pct;
          if (riskOff) sizePct *= 0.5;
          sizePct = Math.min(sizePct, d.entryCapPct);
          const limit = +(b.o * 1.001).toFixed(2);
          let qty = Math.min(sharesFor(eq0, sizePct, limit), Math.floor((eq0 * d.entryCapPct) / 100 / limit));
          const cf = applyCashFloor({ equity: eq0, cash, openBuyNotional: 0, orderNotional: qty * limit, floorPct: cfg.cash_floor_pct, price: limit });
          if (!cf.ok) { rej("R-03 cash floor"); continue; }
          qty = Math.min(qty, cf.shares);
          if (qty < 1) { rej("R-03 too small"); continue; }
          const why16 = sectorBlocks(open.map((x) => ({ sector: sectors.get(x.ticker) ?? "Unknown", value: x.qty * (priceAt(x.ticker, t) ?? x.entry) })), { sector, value: qty * limit }, eq0, cfg.max_positions_per_sector, cfg.max_sector_pct);
          if (why16) { rej("R-16 sector limit"); continue; }
          const hp = horizonFor(c.read.event_type, await calibrationRow(c.read.event_type));
          const sb = sellByForHorizon(cal, day.date, hp.horizon, cfg.max_hold_trading_days, days[days.length - 1].date);
          const atr = atr14(hist as never);
          const sp = stopPct(atr, limit, cfg.stop_atr_mult, cfg.stop_min_pct, cfg.stop_max_pct);
          const { stop, target } = bracketPrices(limit, sp, cfg.take_profit_r);
          const url = c.n.url || "";
          const reason = entryReason({ ticker: c.ticker, headline: c.n.headline, source: "benzinga", score: parts.total, band, sizePct: (qty * limit / eq0) * 100, stopPct: sp, sellBy: sb.at.toISOString(), horizon: hp.horizon, url, quote: c.read.key_quote });
          if (reasonGate(reason, url, c.read.key_quote)) { rej("R-17 no checkable reason"); continue; }
          cash -= qty * limit;
          open.push({ id: `SIM-T${String(++seq).padStart(3, "0")}`, ticker: c.ticker, company: asset.name, sector, type: c.read.event_type, horizon: hp.horizon, horizonBasis: hp.basis, score: +parts.total.toFixed(1), band,
            headline: c.n.headline, url, quote: c.read.key_quote, reason, newsAt: c.at.toISOString(), entryAt: new Date(b.t).toISOString(), entry: limit, qty, sizePct: +((qty * limit / eq0) * 100).toFixed(2),
            stopPct: +sp.toFixed(2), stop, target, sellBy: sb.at.toISOString(), peak: limit, ratchet: false, trails: 0 });
        }
      }
      const eqNow = equityAt(new Date(t.getTime() + 15 * 60000));
      for (const x of open) maxPos = Math.max(maxPos, (x.qty * (priceAt(x.ticker, new Date(t.getTime() + 15 * 60000)) ?? x.entry)) / eqNow * 100);
      minCash = Math.min(minCash, cash / eqNow * 100);
      const spyNow = priceAt("SPY", new Date(t.getTime() + 15 * 60000)); const spyStart = dayBars("SPY", days[0].date)[0]?.o;
      curve.push({ t: new Date(t.getTime() + 15 * 60000).toLocaleString("en-US", { timeZone: "America/New_York", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }), book: +((eqNow / start - 1) * 100).toFixed(3), spy: spyNow && spyStart ? +((spyNow / spyStart - 1) * 100).toFixed(3) : null });
    }
    dayStartEq = equityAt(closeAt);
  }
  // anything still open at the end of the window: marked to the last close, labelled open
  const lastClose = etToUtc(days[days.length - 1].date, days[days.length - 1].close);
  const endEq = equityAt(lastClose);
  const spy0 = dayBars("SPY", days[0].date)[0]?.o, spy1 = priceAt("SPY", lastClose);
  const summary = {
    window: `${days[0].date} → ${days[days.length - 1].date}`, days: days.map((x) => x.date), newsItems: news.length, positiveEvents: seen.size,
    completedTrades: closed.length, openAtEnd: open.length, endEquity: +endEq.toFixed(2), pnlUsd: +(endEq - start).toFixed(2), returnPct: +((endEq / start - 1) * 100).toFixed(3),
    spyPct: spy0 && spy1 ? +((spy1 / spy0 - 1) * 100).toFixed(3) : null, maxPositionPct: +maxPos.toFixed(2), minCashPct: +minCash.toFixed(2),
    longestHoldDays: Math.max(0, ...closed.map((t) => t.holdDays ?? 0)), wins: closed.filter((t) => (t.excess ?? 0) > 0).length,
    curve, trustBefore: +trustBefore.toFixed(3), trustAfter: +(trust.a / (trust.a + trust.b)).toFixed(3), rejected,
    notReplayed: ["halt feed (no history)", "earnings calendar gate", "news-link HTTP check", "second opinion / AI read (rules-only by design)", "corroboration (Alpaca history has one feed)", "sector ETF benchmark (SPY used)"],
    config: { half: cfg.entry_threshold_half, full: cfg.entry_threshold_full, maxPositions: cfg.max_open_positions, limitPct: cfg.position_limit_pct, cashFloor: cfg.cash_floor_pct, feeds },
  };
  await db().execute(sql`CREATE SCHEMA IF NOT EXISTS sim`);
  await db().execute(sql`CREATE TABLE IF NOT EXISTS sim.runs (id serial PRIMARY KEY, ran_at timestamptz NOT NULL DEFAULT now(), data_source text NOT NULL DEFAULT 'SIMULATION', summary jsonb NOT NULL, trades jsonb NOT NULL, trust jsonb NOT NULL)`);
  await db().execute(sql`INSERT INTO sim.runs (data_source, summary, trades, trust) VALUES ('SIMULATION', ${JSON.stringify(summary)}::jsonb, ${JSON.stringify([...closed, ...open])}::jsonb, ${JSON.stringify(trustPath)}::jsonb)`);
  console.log(JSON.stringify(summary, null, 1));
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
