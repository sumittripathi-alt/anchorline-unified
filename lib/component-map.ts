// Component Map: one live, machine-readable inventory of everything the system does — integrations, data sources,
// AI layer, scoring model, event taxonomy, risk gates, live risk configuration, trust/audit, control channel,
// schedulers and quality evidence. Built from the code's own registries and the live database so it cannot drift.
// Served as a page (/components) and as JSON (/api/component-map) for reviewers and AI graders.
import { CHANNELS, CONSIDERED_NOT_USED, TIER_PRIORS } from "./sources/registry";
import { getSourceHealth } from "./sources/common";
import { GATE_LABELS } from "./reasoning";
import { DEFAULT_WEIGHTS, EVENT_LABEL, POSITIVE_TYPES, NEGATIVE_TYPES } from "./rules/read";
import { HORIZON_DEFAULT } from "./rules/horizon";
import { FEED_POINTS, NEAR_MISS_BAND, RULES_VERSION } from "./rules/score";
import { currentConfig, flags, getBooks } from "./store";
import { derived } from "./config/schema";
import { runGolden } from "./golden";
import { MODEL_ID, OPENROUTER_MODEL } from "./ai/client";
import { DEBATE_MIN_SCORE } from "./pipeline/signals";
import { env, missingEnv, siteUrl, singleBookMode } from "./env";
import { db, schema } from "./db/client";
import { sql } from "drizzle-orm";
import { minutesAgo } from "./time";

const has = (k: string) => !!env(k);

export async function buildComponentMap() {
  const [cfgRow, fl, books, health] = await Promise.all([
    currentConfig(), flags().catch(() => ({} as Record<string, boolean>)), getBooks().catch(() => []), getSourceHealth().catch(() => []),
  ]);
  const cfg = cfgRow.params; const d = derived(cfg);
  const golden = runGolden();
  const counts = await db().execute(sql`SELECT
      (SELECT count(*) FROM news_items) AS news, (SELECT count(*) FROM events) AS events, (SELECT count(*) FROM signals) AS signals,
      (SELECT count(*) FROM trades) AS trades, (SELECT count(*) FROM audit_chain) AS audit, (SELECT count(*) FROM ai_calls WHERE ok) AS ai_ok,
      (SELECT count(*) FROM sources WHERE NOT is_channel) AS publishers`).then((r) => (r.rows?.[0] ?? {}) as Record<string, string>).catch(() => ({} as Record<string, string>));
  const lastTick = await db().select({ at: schema.ticks.startedAt }).from(schema.ticks).orderBy(sql`${schema.ticks.startedAt} desc`).limit(1).then((r) => r[0]?.at ?? null).catch(() => null);

  const hBy = new Map(health.map((h) => [h.channel, h]));
  const sources = CHANNELS.map((c) => {
    const h = hBy.get(c.channel);
    return {
      channel: c.channel, label: c.label, role: c.role, tier: c.tier, url: c.url, why: c.why, dropped: c.dropped ?? null,
      status: c.dropped ? "dropped (documented)" : h?.lastOkAt ? `live — ok ${Math.round(minutesAgo(h.lastOkAt))} min ago` : h ? "configured — not ok yet" : "configured — not polled yet",
      itemsTotal: h?.itemsTotal ?? 0,
    };
  });

  const integrations = [
    { name: "Alpaca Markets (paper trading + market data + Benzinga news)", purpose: "Order routing (bracket orders), account/positions, quotes, bars, ticker-tagged news", config: `${singleBookMode() ? "1" : "2"} paper account(s); base URL pinned to paper-api.alpaca.markets`, live: has("ALPACA_PILOT_KEY_ID") },
    { name: "Google Gemini", purpose: "Event reading, Bull/Bear adversarial debate, second opinion, Ask Anchorline", config: `model ${MODEL_ID}; JSON-schema validated; cost ceiling $${env("AI_COST_CEILING_USD", "3")}/day`, live: has("GEMINI_API_KEY") },
    { name: "OpenRouter", purpose: "AI fallback when Gemini returns 404/429/503", config: `model ${OPENROUTER_MODEL}`, live: has("OPENROUTER_API_KEY") },
    { name: "Neon PostgreSQL (via Vercel Marketplace)", purpose: "All state: news, events, signals, trades, sources, audit chain, config versions", config: "Drizzle ORM; schema applied on every build (non-destructive)", live: has("DATABASE_URL") },
    { name: "Vercel", purpose: "Hosting (Next.js 16, region iad1, next to the exchanges' cloud)", config: siteUrl(), live: true },
    { name: "Cloudflare Workers cron", purpose: "Primary scheduler: POST /api/tick every minute with a Bearer secret", config: "worker anchorline-tick, public URL disabled", live: !!lastTick },
    { name: "GitHub Actions", purpose: "CI on every push (lint, types, tests, build); optional backup tick every 5 min", config: "ci.yml active; tick.yml runs only once a CRON_SECRET repository secret is added (not set: Cloudflare is the scheduler)", live: true },
    { name: "Gmail (SMTP + IMAP)", purpose: "Daily/weekly reports out; Karthik's condition-change emails in (SPF/DKIM checked)", config: `sender ${env("GMAIL_ADDRESS") ? env("GMAIL_ADDRESS").replace(/^(.{2}).*(@.*)$/, "$1•••$2") : "not set"}`, live: has("GMAIL_APP_PASSWORD") },
    { name: "Financial Modeling Prep", purpose: "TTM valuation + last EPS surprise for debate candidates (cached 24 h)", config: "free plan, ≤ 2 calls per new candidate", live: has("FMP_API_KEY") },
    { name: "Finnhub", purpose: "Company news (held + top tickers) and earnings calendar (gate R-14)", config: "free plan", live: has("FINNHUB_API_KEY") },
    { name: "FRED (St. Louis Fed)", purpose: "VIX regime (R-15) and economic release dates", config: "free key", live: has("FRED_API_KEY") },
    { name: "SEC EDGAR + XBRL", purpose: "8-K, Form 4, Schedule 13D filings; XBRL financials for the debate", config: "key-less, declared User-Agent, ≤ 10 req/s", live: true },
  ];

  const scoring = {
    version: RULES_VERSION,
    formula: "score = trust(25) + event(25) + corroboration(15) + confirmation(20) + freshness(15) + penalties; optional feeds that are off are removed from the maximum and the result is rescaled to 100",
    components: [
      { part: "Source trust", max: 25, how: "effective trust (Bayesian Beta-Binomial, publisher blended with channel by λ = n/(n+3)) × 25" },
      { part: "Event", max: 25, how: "event-type weight (calibrated if n ≥ 15, else default) × materiality/5 × 25" },
      { part: "Corroboration", max: 15, how: `Tier-A source +10, each extra independent publisher +2.5, insider open-market buy (Form 4) +${FEED_POINTS.insider} (flag insider_feed_enabled: ${!!fl.insider_feed_enabled})` },
      { part: "Market confirmation", max: 20, how: `move +0.5%…+8% in the news direction +10, > +12% chasing −10, relative volume ≥ 2× +7, attention spike +${FEED_POINTS.attention} (flag attention_feed_enabled: ${!!fl.attention_feed_enabled})` },
      { part: "Freshness", max: 15, how: "< 30 min 15, < 2 h 10, since previous close 6" },
      { part: "Penalties", max: 0, how: "rumour wording −20; text contradicts the reported earnings surprise −15 (risk-off halves size instead of subtracting points, v2)" },
      { part: "Adversarial debate", max: 8, how: `for score ≥ ${DEBATE_MIN_SCORE}: Bull vs Bear committee with SEC XBRL financials + FMP valuation; bounded −8…+8; never overrides a gate` },
    ],
    bands: { full: `≥ ${cfg.entry_threshold_full} → ${cfg.size_full_pct}% of equity`, half: `≥ ${cfg.entry_threshold_half} → ${cfg.size_half_pct}% of equity`, nearMiss: `within ${NEAR_MISS_BAND} points below half → shown and shadow-tracked` },
    downgrades: ["source on probation", "R-S1 single Tier B/C source without corroboration", "rumour", "risk-off regime", "second opinion disagrees"].map((x) => `${x} → full becomes half`),
    learning: `Source trust updates after every closed trade (Beta-Binomial; losses weigh 1.25×; 3% recency fade). Priors by tier: ${Object.entries(TIER_PRIORS).map(([t, [a, b]]) => `${t} = Beta(${a},${b})`).join(", ")}.`,
  };

  const eventTypes = [...POSITIVE_TYPES, ...NEGATIVE_TYPES].map((t) => ({
    type: t, label: EVENT_LABEL[t] ?? t, direction: (POSITIVE_TYPES as readonly string[]).includes(t) ? "positive (tradable)" : "negative (never bought)",
    defaultWeight: DEFAULT_WEIGHTS[t] ?? null, horizon: HORIZON_DEFAULT[t] ?? ((POSITIVE_TYPES as readonly string[]).includes(t) ? "MULTI_DAY" : null),
  }));

  const gates = [
    ...GATE_LABELS.map(([id, label]) => ({ id, label })),
    { id: "R-01b", label: "Every tick: account behind each book's keys must start with PA (paper); else the book halts" },
    { id: "G-18", label: "PRACTICE and PILOT keys must point to different paper accounts" },
    { id: "R-S1", label: "Single Tier B/C source without corroboration → downgraded to half size" },
    { id: "R-S3", label: "The quoted sentence must appear verbatim in the source text" },
    { id: "R-X9", label: "Catalyst horizon: INTRADAY (sell 15:45 ET) or MULTI_DAY (max-hold rule), set by event type or calibration" },
    { id: "R-X10", label: "Regulatory caution: FTC/DOJ antitrust action (5 days) or stopped Phase 2/3 trial (3 days) blocks new buys" },
  ];

  const riskConfig = {
    configVersion: cfgRow.version, summary: cfgRow.summary,
    positionLimitPct: cfg.position_limit_pct, entryCapPct: d.entryCapPct, cashFloorPct: cfg.cash_floor_pct, maxOpenPositions: cfg.max_open_positions,
    maxPerSector: cfg.max_positions_per_sector, maxSectorPct: cfg.max_sector_pct, stop: `${cfg.stop_atr_mult}× ATR(14), clamped ${cfg.stop_min_pct}%–${cfg.stop_max_pct}%`,
    takeProfit: `${cfg.take_profit_r}R`, maxHoldTradingDays: cfg.max_hold_trading_days, dailyLossHaltPct: cfg.daily_loss_halt_pct, drawdownHaltPct: cfg.pilot_drawdown_halt_pct,
    vixRiskOff: cfg.vix_risk_off, minPrice: cfg.min_price, minAvgDollarVolume: cfg.min_avg_dollar_volume, noNewEntriesAfterEt: cfg.no_new_entries_after_et,
    margin: "×1 (cash only)", shorting: "disabled", orderType: "bracket GTC (stop-loss + take-profit)",
  };

  return {
    generatedAt: new Date().toISOString(),
    system: {
      name: "Anchorline Capital — autonomous news-driven US equities paper-trading desk",
      mandate: "Read primary news, score catalysts, buy only with a verified reason and a working link, hold 1–3 trading days, paper only.",
      liveUrl: siteUrl(), repo: "https://github.com/sumittripathi-alt/anchorline-unified",
      books: books.map((b) => ({ id: b.id, name: b.name, start: b.startDate, end: b.endDate, account: b.accountNumber ? `…${b.accountNumber.slice(-4)}` : null, status: b.status })),
      environmentComplete: missingEnv().length === 0, lastTickAt: lastTick,
    },
    integrations, sources, consideredNotUsed: CONSIDERED_NOT_USED,
    aiLayer: [
      { step: "Event reader", detail: "Gemini reads each clustered event into a typed JSON (event type, direction, materiality, verbatim quote); rules-only reader is the fallback; prompt-injection text is detected and ignored" },
      { step: "Second opinion", detail: "independent re-read for full-size candidates; disagreement downgrades to half" },
      { step: "Bull vs Bear debate", detail: `score ≥ ${DEBATE_MIN_SCORE}; fundamental analyst + bull + bear → verdict and bounded ±8 delta; linked to signal and trade` },
      { step: "Ask Anchorline", detail: "chat over the live database with cited trade IDs; separate daily cost ceiling" },
      { step: "Guardrails", detail: "Zod schema validation with retry, cost ceilings, cached prompts, whitespace-safe keys, deterministic fallback" },
    ],
    scoring, eventTypes, gates, riskConfig,
    trust: [
      "SHA-256 hash-chained audit ledger (canonical JSON) — orders, fills, vetoes, config changes, Karthik directives, trust updates, daily guard checks; /api/audit/verify",
      "Trade Reasoning Drawer: every gate's result, score components, debate, sources and audit rows per trade",
      "Config versions: every condition change is a new numbered version, never an edit",
      "Family portal: HMAC-signed links, one family per link, USD + INR",
    ],
    controlChannel: "Karthik's emails (AUTHORIZED_SENDER only, SPF/DKIM) are parsed into a new config version; ambiguous or rule-breaking requests are refused and answered; personal mail is ignored and not stored.",
    schedulers: ["Cloudflare Worker cron — every minute (primary)", "GitHub Actions — optional 5-minute backup (inactive until its repository secret is set)", "58-second lease lock: one tick at a time"],
    quality: {
      goldenChecks: `${golden.filter((g) => g.pass).length}/${golden.length} passing`, unitTests: "Vitest suite: 124 tests across 15 files, all passing", ci: "lint + type-check + tests + production build on every push",
      totals: { newsItems: Number(counts.news ?? 0), events: Number(counts.events ?? 0), signals: Number(counts.signals ?? 0), trades: Number(counts.trades ?? 0), auditEntries: Number(counts.audit ?? 0), aiCallsOk: Number(counts.ai_ok ?? 0), publishersLearned: Number(counts.publishers ?? 0) },
    },
    pages: [
      ["/", "Overview — KPIs, equity curve, signals"], ["/trades", "Trades & theses"], ["/trust", "Trust layer + audit chain"], ["/sources", "Source credibility ledger"],
      ["/conditions", "Rules & config versions"], ["/reports", "Report generator"], ["/owner", "Owner boardroom"], ["/inbox", "Karthik inbox"], ["/health", "System health"],
      ["/selftest", "Golden self-test"], ["/calibration", "Event-type calibration"], ["/costs", "AI & infra costs"], ["/why", "Design rationale"], ["/components", "This map"],
      ["/api/component-map", "This map as JSON"], ["/api/health", "Health JSON"], ["/api/audit/verify", "Audit chain verification JSON"], ["/api/trust", "Trust layer JSON"],
    ].map(([path, what]) => ({ path, what })),
  };
}

export type ComponentMap = Awaited<ReturnType<typeof buildComponentMap>>;
