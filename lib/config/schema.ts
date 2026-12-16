import { z } from "zod";

// §4.4 pilot conditions. v1 = these defaults. Only Karthik's email (or /admin) creates new versions.
export const ConfigSchema = z.object({
  position_limit_pct: z.number().min(1).max(25),
  cash_floor_pct: z.number().min(5).max(90),
  max_hold_trading_days: z.number().int().min(1).max(5),
  max_open_positions: z.number().int().min(0).max(20),
  // V3 R-16 sector concentration (defaults so older versions still parse)
  max_positions_per_sector: z.number().int().min(1).max(10).default(3),
  max_sector_pct: z.number().min(10).max(60).default(30),
  stop_atr_mult: z.number().min(0.5).max(4),
  stop_min_pct: z.number().min(0.5).max(10),
  stop_max_pct: z.number().min(1).max(15),
  take_profit_r: z.number().min(0.5).max(5),
  daily_loss_halt_pct: z.number().min(0.5).max(10),
  pilot_drawdown_halt_pct: z.number().min(1).max(20),
  entry_threshold_full: z.number().min(50).max(95),
  entry_threshold_half: z.number().min(50).max(95),
  size_full_pct: z.number().min(0.5).max(9),
  size_half_pct: z.number().min(0.25).max(9),
  min_price: z.number().min(1).max(1000),
  min_avg_dollar_volume: z.number().min(1_000_000).max(10_000_000_000),
  blocked_sectors: z.array(z.string()),
  blocked_tickers: z.array(z.string()),
  allowed_tickers: z.array(z.string()).nullable(),
  universe: z.enum(["all_us_listed", "sp500_only"]),
  blocked_event_types: z.array(z.string()),
  blocked_sources: z.array(z.string()),
  trading_paused: z.boolean(),
  paused_from: z.string().nullable().default(null), // ISO; null = from now
  paused_until: z.string().nullable(), // ISO; null = until resumed
  no_new_entries_after_et: z.string().regex(/^\d{2}:\d{2}$/),
  flatten_all_by: z.string().nullable(), // ISO
  pilot_end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  report_time_ist: z.string().regex(/^\d{2}:\d{2}$/),
  extra_report_recipients: z.array(z.string().email()),
  ai_enabled: z.boolean(),
  second_opinion_enabled: z.boolean(),
  vix_risk_off: z.number().min(10).max(80),
  readiness_max_drawdown_pct: z.number().min(1).max(20),
}).refine((c) => c.entry_threshold_full >= c.entry_threshold_half, { message: "full threshold must be ≥ half threshold" })
  .refine((c) => c.stop_max_pct >= c.stop_min_pct, { message: "stop max must be ≥ stop min" });

export type PilotConfig = z.infer<typeof ConfigSchema>;
export type ConfigKey = keyof PilotConfig;

export function defaultConfig(pilotEnd: string): PilotConfig {
  return {
    position_limit_pct: 10,
    cash_floor_pct: 10,
    max_hold_trading_days: 3,
    max_open_positions: 10,
    max_positions_per_sector: 3,
    max_sector_pct: 30,
    stop_atr_mult: 1.5,
    stop_min_pct: 2.5,
    stop_max_pct: 5,
    take_profit_r: 2,
    daily_loss_halt_pct: 3,
    pilot_drawdown_halt_pct: 6,
    entry_threshold_full: 70,
    entry_threshold_half: 60,
    size_full_pct: 8,
    size_half_pct: 4,
    min_price: 5,
    min_avg_dollar_volume: 25_000_000,
    blocked_sectors: [],
    blocked_tickers: [],
    allowed_tickers: null,
    universe: "all_us_listed",
    blocked_event_types: [],
    blocked_sources: [],
    trading_paused: false,
    paused_from: null,
    paused_until: null,
    no_new_entries_after_et: "15:00",
    flatten_all_by: null,
    pilot_end_date: pilotEnd,
    report_time_ist: "19:15",
    extra_report_recipients: [],
    ai_enabled: true,
    second_opinion_enabled: true,
    vix_risk_off: 25,
    readiness_max_drawdown_pct: 5,
  };
}

/** Derived limits (§4.4): entry cap = limit − 1, trim trigger = limit − 0.2, trim target = limit − 1. */
export function derived(c: PilotConfig) {
  return {
    entryCapPct: Math.max(0.5, c.position_limit_pct - 1),
    trimTriggerPct: c.position_limit_pct - 0.2,
    trimTargetPct: Math.max(0.5, c.position_limit_pct - 1),
  };
}

export const PARAM_LABELS: Record<ConfigKey, string> = {
  position_limit_pct: "Max position size (% of portfolio)",
  cash_floor_pct: "Minimum cash (% of portfolio)",
  max_hold_trading_days: "Max holding period (trading days)",
  max_open_positions: "Max open positions",
  max_positions_per_sector: "Max positions per sector",
  max_sector_pct: "Max % of portfolio in one sector",
  stop_atr_mult: "Stop-loss ATR multiple",
  stop_min_pct: "Stop-loss minimum %",
  stop_max_pct: "Stop-loss maximum %",
  take_profit_r: "Take-profit (× stop distance)",
  daily_loss_halt_pct: "Daily loss halt %",
  pilot_drawdown_halt_pct: "Pilot drawdown halt %",
  entry_threshold_full: "Score for a full-size trade",
  entry_threshold_half: "Score for a half-size trade",
  size_full_pct: "Full position size %",
  size_half_pct: "Half position size %",
  min_price: "Minimum share price ($)",
  min_avg_dollar_volume: "Minimum average daily $ volume",
  blocked_sectors: "Blocked sectors",
  blocked_tickers: "Blocked tickers",
  allowed_tickers: "Allowed tickers only",
  universe: "Universe",
  blocked_event_types: "Blocked event types",
  blocked_sources: "Blocked sources",
  trading_paused: "New entries paused",
  paused_from: "Paused from",
  paused_until: "Paused until",
  no_new_entries_after_et: "No new entries after (ET)",
  flatten_all_by: "Close everything by",
  pilot_end_date: "Pilot end date",
  report_time_ist: "Daily report time (IST)",
  extra_report_recipients: "Extra report recipients",
  ai_enabled: "AI reading enabled",
  second_opinion_enabled: "AI second opinion enabled",
  vix_risk_off: "VIX risk-off level",
  readiness_max_drawdown_pct: "Readiness: max drawdown %",
};

// ABSOLUTES that no email can change (shown on /why, Conditions, and in declines).
export const ABSOLUTES = [
  "Paper account only — never a live account or real money.",
  "Never margin, never shorting, never negative cash.",
  "Every entry has a specific news event, a working link and a written reason.",
];

export const SECTORS = [
  "Technology", "Financials", "Health Care", "Energy", "Industrials", "Consumer Discretionary",
  "Consumer Staples", "Utilities", "Materials", "Real Estate", "Communication Services",
];

export function fmtParam(v: unknown): string {
  if (v === null || v === undefined) return "none";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "none";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "number") return Number.isInteger(v) ? v.toLocaleString("en-US") : String(+v.toFixed(4));
  if (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)) {
    const d = new Date(v);
    if (!isNaN(+d)) return d.toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) + " ET";
  }
  return String(v);
}
