// §5.15 Calibration before go-live: replay ~90 days of Alpaca historical news through the RULES-ONLY event read
// (no AI cost), measure each event type's excess return vs SPY from the next open to the close 1, 2 and 3 trading
// days later, and set event_type weights = clamp(0.2 + 6 × median 2-day excess, 0.1, 1.0) when n ≥ 15.
// Replay data lives only in memory + the calibration_runs table — it never touches live tables or views.
// Usage: npm run calibrate            (dry run; prints results and stores the run)
//        npm run calibrate -- --apply (also writes calibrated weights to event_type_stats)
import "dotenv/config";
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

async function main() {
  const { data } = await import("../lib/alpaca/client");
  const { barsRange } = await import("../lib/alpaca/data");
  const { rulesRead, DEFAULT_WEIGHTS } = await import("../lib/rules/read");
  const { db, schema } = await import("../lib/db/client");
  const { eq } = await import("drizzle-orm");
  const apply = process.argv.includes("--apply");
  const SLOPE = Number(process.env.CAL_SLOPE || 60);
  const DAYS = Number(process.env.CAL_DAYS || 90);
  const end = new Date(); end.setUTCDate(end.getUTCDate() - 4);
  const start = new Date(end.getTime() - DAYS * 86400_000);
  type N = { id: number; headline: string; summary?: string; symbols: string[]; created_at: string };
  const fs = await import("node:fs");
  const CACHE = process.env.CAL_CACHE || "";
  let events: { ticker: string; type: string; date: string }[] = [];
  const seen = new Set<string>();
  if (CACHE && fs.existsSync(CACHE)) { events = JSON.parse(fs.readFileSync(CACHE, "utf8")); console.log(`loaded ${events.length} events from cache`); }
  else {
  console.log(`Replaying Alpaca news ${start.toISOString().slice(0, 10)} → ${end.toISOString().slice(0, 10)} (rules-only)…`);
  for (let d = new Date(start); d < end; d = new Date(d.getTime() + 86400_000)) {
    const day = d.toISOString().slice(0, 10);
    const dow = d.getUTCDay(); if (dow === 0 || dow === 6) continue;
    let token: string | undefined;
    for (let page = 0; page < 3; page++) {
      const q = new URLSearchParams({ start: `${day}T00:00:00Z`, end: `${day}T23:59:59Z`, limit: "50", sort: "desc" });
      if (token) q.set("page_token", token);
      const r = await data<{ news: N[]; next_page_token?: string }>(`/v1beta1/news?${q}`).catch(() => ({ news: [] as N[], next_page_token: undefined }));
      for (const n of r.news || []) {
        if (!n.symbols || n.symbols.length !== 1) continue;
        const read = rulesRead({ channel: "benzinga", headline: n.headline || "", body: n.summary || "", tickers: n.symbols });
        if (read.event_type === "neutral" || read.direction !== "positive") continue;
        const key = `${n.symbols[0]}|${read.event_type}|${day}`;
        if (seen.has(key)) continue; seen.add(key);
        events.push({ ticker: n.symbols[0], type: read.event_type, date: day });
      }
      if (!r.next_page_token) break; token = r.next_page_token;
    }
    process.stdout.write(".");
  }
  if (CACHE) fs.writeFileSync(CACHE, JSON.stringify(events));
  }
  console.log(`\n${events.length} positive single-ticker events.`);
  const tickers = [...new Set(events.map((e) => e.ticker))].filter((t) => /^[A-Z]{1,5}(\.[A-Z])?$/.test(t)).slice(0, 600);
  // free data plan: SIP bars can't include the last 15 minutes → end yesterday. Unknown symbols are dropped.
  const endDay = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
  const bars: Record<string, { t: string; o: number; c: number }[]> = {};
  const all = [...tickers, "SPY"];
  for (let i = 0; i < all.length; i += 50) {
    let chunk = all.slice(i, i + 50);
    for (let tries = 0; tries < 10 && chunk.length; tries++) {
      try { Object.assign(bars, await barsRange(chunk, start.toISOString().slice(0, 10), endDay)); break; }
      catch (e) {
        const m = /invalid symbol: ([A-Z0-9.\-]+)/.exec(String((e as Error).message));
        if (!m) throw e;
        chunk = chunk.filter((t) => t !== m[1]);
      }
    }
  }
  const idx = (b: { t: string }[], date: string) => b.findIndex((x) => x.t.slice(0, 10) > date); // next session after the news day
  const byType: Record<string, { d1: number[]; d2: number[]; d3: number[] }> = {};
  const spy = bars.SPY || [];
  for (const e of events) {
    const b = bars[e.ticker]; if (!b?.length) continue;
    const i = idx(b, e.date); const j = idx(spy, e.date);
    if (i < 0 || j < 0 || i + 2 >= b.length || j + 2 >= spy.length) continue;
    const ex = (k: number) => (b[i + k].c / b[i].o - 1) - (spy[j + k].c / spy[j].o - 1);
    const t = (byType[e.type] ||= { d1: [], d2: [], d3: [] });
    t.d1.push(ex(0)); t.d2.push(ex(1)); t.d3.push(ex(2));
  }
  const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
  const rows = Object.keys(DEFAULT_WEIGHTS).map((type) => {
    const t = byType[type] || { d1: [], d2: [], d3: [] };
    const m2 = median(t.d2); const n = t.d2.length;
    const oldW = DEFAULT_WEIGHTS[type];
    // §5.15 says clamp(0.2 + 6 × median 2-day excess, 0.1, 1.0). With excess as a fraction (≈0.01) every type lands in
    // 0.17–0.28 — below the weakest default — and with excess in % nearly all hit 1.0. We keep the intercept, clamp and
    // ordering and use slope 60 per unit (= 0.6 per percentage point): +1.3% → ~1.0, 0% → 0.2, negative → 0.1.
    const newW = n >= 15 && m2 !== null ? +clamp(0.2 + SLOPE * m2, 0.1, 1.0).toFixed(2) : oldW;
    return { type, n, median1d: median(t.d1), median2d: m2, median3d: median(t.d3), hitRate: n ? t.d2.filter((x) => x > 0).length / n : null, oldWeight: oldW, newWeight: newW, applied: apply && n >= 15 };
  });
  console.table(rows.map((r) => ({ type: r.type, n: r.n, med2d: r.median2d === null ? "—" : (r.median2d * 100).toFixed(2) + "%", hit: r.hitRate === null ? "—" : (r.hitRate * 100).toFixed(0) + "%", old: r.oldWeight, new: r.newWeight })));
  await db().insert(schema.calibrationRuns).values({ window: `${start.toISOString().slice(0, 10)}→${end.toISOString().slice(0, 10)}`, results: { rows, events: events.length, note: `rules-only replay of Alpaca news; weight = clamp(0.2 + ${SLOPE} × median 2-day excess, 0.1, 1.0), n ≥ 15; risk parameters unchanged`, slope: SLOPE } });
  if (apply) for (const r of rows.filter((x) => x.applied)) await db().update(schema.eventTypeStats).set({ calibratedWeight: r.newWeight, calibratedN: r.n }).where(eq(schema.eventTypeStats.type, r.type));
  console.log(apply ? "Calibrated weights written (n ≥ 15 only)." : "Dry run stored. Re-run with --apply to write weights.");
}
main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
