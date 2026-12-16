import {
  pgTable, text, integer, serial, doublePrecision, boolean, timestamp, jsonb, primaryKey, uniqueIndex, index,
} from "drizzle-orm/pg-core";

const ts = (n: string) => timestamp(n, { withTimezone: true });

export const books = pgTable("books", {
  id: text("id").primaryKey(), // X = practice, P = pilot
  name: text("name").notNull(),
  accountNumber: text("account_number"),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  startEquity: doublePrecision("start_equity").notNull(),
  status: text("status").notNull().default("scheduled"),
  haltedReason: text("halted_reason"),
  configCheckedAt: ts("config_checked_at"),
  configOk: boolean("config_ok"),
});

export const kv = pgTable("kv", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
  updatedAt: ts("updated_at").defaultNow(),
});

export const locks = pgTable("locks", {
  key: text("key").primaryKey(),
  holder: text("holder"),
  expiresAt: ts("expires_at"),
});

export const sources = pgTable("sources", {
  id: serial("id").primaryKey(),
  key: text("key").notNull().unique(), // channel or channel|publisher
  channel: text("channel").notNull(),
  publisher: text("publisher"),
  isChannel: boolean("is_channel").notNull().default(false),
  tier: text("tier").notNull(),
  priorA: doublePrecision("prior_a").notNull(),
  priorB: doublePrecision("prior_b").notNull(),
  a: doublePrecision("a").notNull(),
  b: doublePrecision("b").notNull(),
  n: doublePrecision("n").notNull().default(0),
  wins: integer("wins").notNull().default(0),
  losses: integer("losses").notNull().default(0),
  status: text("status").notNull().default("neutral"),
  consecutiveWrong: integer("consecutive_wrong").notNull().default(0),
  itemsSeen: integer("items_seen").notNull().default(0),
  lastSeenAt: ts("last_seen_at"),
  createdAt: ts("created_at").defaultNow(),
});

export const sourceTrustHistory = pgTable("source_trust_history", {
  id: serial("id").primaryKey(),
  sourceId: integer("source_id").notNull(),
  sourceKey: text("source_key"),
  tradeId: text("trade_id"),
  shadowId: integer("shadow_id"),
  before: doublePrecision("before"),
  after: doublePrecision("after"),
  s: doublePrecision("s"),
  weight: doublePrecision("weight"),
  statusBefore: text("status_before"),
  statusAfter: text("status_after"),
  at: ts("at").defaultNow(),
});

export const eventTypeStats = pgTable("event_type_stats", {
  type: text("type").primaryKey(),
  a: doublePrecision("a").notNull().default(2),
  b: doublePrecision("b").notNull().default(2),
  n: doublePrecision("n").notNull().default(0),
  defaultWeight: doublePrecision("default_weight").notNull(),
  calibratedWeight: doublePrecision("calibrated_weight"),
  calibratedN: integer("calibrated_n"),
});

export const newsItems = pgTable("news_items", {
  id: text("id").primaryKey(),
  channel: text("channel").notNull(),
  publisher: text("publisher"),
  author: text("author"),
  url: text("url").notNull(),
  publishedAt: ts("published_at").notNull(),
  fetchedAt: ts("fetched_at").defaultNow(),
  tickers: text("tickers").array().notNull().default([]),
  headline: text("headline").notNull(),
  bodyText: text("body_text"),
  contentHash: text("content_hash"),
  raw: jsonb("raw"),
  status: text("status").notNull().default("new"),
  skipReason: text("skip_reason"),
  eventId: integer("event_id"),
}, (t) => [index("news_status_idx").on(t.status), index("news_pub_idx").on(t.publishedAt)]);

export const events = pgTable("events", {
  id: serial("id").primaryKey(),
  ticker: text("ticker").notNull(),
  primaryItemId: text("primary_item_id").notNull(),
  itemIds: text("item_ids").array().notNull().default([]),
  publishers: text("publishers").array().notNull().default([]),
  independentPublishers: integer("independent_publishers").notNull().default(1),
  hasTierA: boolean("has_tier_a").notNull().default(false),
  earliestAt: ts("earliest_at").notNull(),
  normTitle: text("norm_title"),
  contentHash: text("content_hash"),
  status: text("status").notNull().default("new"), // new | read | scored | skipped
  skipReason: text("skip_reason"),
  eventType: text("event_type"),
  direction: text("direction"),
  isNew: boolean("is_new").default(true),
  createdAt: ts("created_at").defaultNow(),
}, (t) => [index("events_ticker_idx").on(t.ticker), index("events_status_idx").on(t.status)]);

export const eventReads = pgTable("event_reads", {
  id: serial("id").primaryKey(),
  eventId: integer("event_id").notNull(),
  mode: text("mode").notNull(), // ai | rules
  pass: text("pass").notNull().default("first"),
  model: text("model"),
  json: jsonb("json"),
  quoteVerified: boolean("quote_verified"),
  confidence: doublePrecision("confidence"),
  injectionFlag: boolean("injection_flag").default(false),
  error: text("error"),
  costUsd: doublePrecision("cost_usd").default(0),
  at: ts("at").defaultNow(),
});

export const signals = pgTable("signals", {
  id: serial("id").primaryKey(),
  eventId: integer("event_id").notNull(),
  ticker: text("ticker").notNull(),
  score: doublePrecision("score"),
  components: jsonb("components"),
  band: text("band"), // full | half | none
  decision: text("decision").notNull(), // candidate | near_miss | rejected | traded
  rejectRule: text("reject_rule"),
  rejectDetail: text("reject_detail"),
  shadow: boolean("shadow").default(false),
  configVersion: integer("config_version"),
  context: jsonb("context"),
  bookResults: jsonb("book_results"),
  at: ts("at").defaultNow(),
}, (t) => [index("signals_at_idx").on(t.at)]);

export const trades = pgTable("trades", {
  id: text("id").primaryKey(), // X-T001 / P-T001
  bookId: text("book_id").notNull(),
  seq: integer("seq").notNull(),
  signalId: integer("signal_id"),
  eventId: integer("event_id"),
  ticker: text("ticker").notNull(),
  company: text("company"),
  sector: text("sector"),
  sectorEtf: text("sector_etf"),
  /** V3 R-X9: INTRADAY | MULTI_DAY and why */
  horizon: text("horizon"),
  horizonBasis: text("horizon_basis"),
  status: text("status").notNull(), // pending_entry | open | closing | closed | entry_cancelled
  entryClientId: text("entry_client_id"),
  entryAlpacaId: text("entry_alpaca_id"),
  entrySubmittedAt: ts("entry_submitted_at"),
  limitPrice: doublePrecision("limit_price"),
  entryTime: ts("entry_time"),
  entryPrice: doublePrecision("entry_price"),
  qty: doublePrecision("qty"),
  plannedQty: doublePrecision("planned_qty"),
  sizePct: doublePrecision("size_pct"),
  band: text("band"),
  score: doublePrecision("score"),
  stopPct: doublePrecision("stop_pct"),
  stopPrice: doublePrecision("stop_price"),
  targetPrice: doublePrecision("target_price"),
  sellBy: ts("sell_by"),
  exitStartedAt: ts("exit_started_at"),
  exitReason: text("exit_reason"),
  exitTime: ts("exit_time"),
  exitPrice: doublePrecision("exit_price"),
  exitRule: text("exit_rule"),
  pnlUsd: doublePrecision("pnl_usd"),
  pnlPct: doublePrecision("pnl_pct"),
  spyEntry: doublePrecision("spy_entry"),
  spyExit: doublePrecision("spy_exit"),
  spyReturn: doublePrecision("spy_return"),
  sectorEntry: doublePrecision("sector_entry"),
  sectorExit: doublePrecision("sector_exit"),
  sectorReturn: doublePrecision("sector_return"),
  excess: doublePrecision("excess"),
  verdict: text("verdict"),
  sScore: doublePrecision("s_score"),
  reasonText: text("reason_text"),
  reasonMode: text("reason_mode"),
  lessonText: text("lesson_text"),
  configVersion: integer("config_version"),
  newsUrl: text("news_url"),
  newsHeadline: text("news_headline"),
  newsQuote: text("news_quote"),
  newsPublishedAt: ts("news_published_at"),
  sourceKey: text("source_key"),
  trustAtEntry: doublePrecision("trust_at_entry"),
  ratchetDone: boolean("ratchet_done").default(false),
  /** V3 R-X3b trailing stop */
  peakPrice: doublePrecision("peak_price"),
  trailCount: integer("trail_count").default(0),
  trailUpdatedAt: ts("trail_updated_at"),
  learned: boolean("learned").default(false),
  trimmed: boolean("trimmed").default(false),
  notes: jsonb("notes"),
  createdAt: ts("created_at").defaultNow(),
}, (t) => [index("trades_book_idx").on(t.bookId), uniqueIndex("trades_book_seq").on(t.bookId, t.seq)]);

export const orders = pgTable("orders", {
  id: serial("id").primaryKey(),
  bookId: text("book_id").notNull(),
  tradeId: text("trade_id"),
  alpacaId: text("alpaca_id").notNull().unique(),
  clientOrderId: text("client_order_id"),
  side: text("side"),
  type: text("type"),
  purpose: text("purpose"),
  status: text("status"),
  qty: doublePrecision("qty"),
  filledQty: doublePrecision("filled_qty"),
  filledAvgPrice: doublePrecision("filled_avg_price"),
  submittedAt: ts("submitted_at"),
  filledAt: ts("filled_at"),
  raw: jsonb("raw"),
  updatedAt: ts("updated_at").defaultNow(),
});

export const configVersions = pgTable("config_versions", {
  id: serial("id").primaryKey(),
  version: integer("version").notNull().unique(),
  params: jsonb("params").notNull(),
  sourceEmailId: integer("source_email_id"),
  createdAt: ts("created_at").defaultNow(),
  effectiveAt: ts("effective_at").defaultNow(),
  summary: text("summary"),
  changes: jsonb("changes"),
  actor: text("actor"),
});

// P0-3: condition versions created by the grader rehearsal live here, never in the live timeline.
export const configArchive = pgTable("config_archive", {
  id: serial("id").primaryKey(),
  originalVersion: integer("original_version").notNull(),
  params: jsonb("params").notNull(),
  sourceEmailId: integer("source_email_id"),
  createdAt: ts("created_at"),
  effectiveAt: ts("effective_at"),
  summary: text("summary"),
  changes: jsonb("changes"),
  actor: text("actor"),
  label: text("label").notNull(),
  archivedAt: ts("archived_at").defaultNow(),
});

export const emailsIn = pgTable("emails_in", {
  id: serial("id").primaryKey(),
  messageId: text("message_id").notNull().unique(),
  fromAddr: text("from_addr"),
  fromName: text("from_name"),
  toAddr: text("to_addr"),
  subject: text("subject"),
  receivedAt: ts("received_at"),
  folder: text("folder"),
  authorised: boolean("authorised").default(false),
  authResults: text("auth_results"),
  kind: text("kind"),
  parsed: jsonb("parsed"),
  status: text("status").notNull().default("new"),
  actionSummary: text("action_summary"),
  bodyText: text("body_text"),
  latestText: text("latest_text"),
  inReplyTo: text("in_reply_to"),
  references: text("references"),
  attachments: jsonb("attachments"),
  rehearsal: boolean("rehearsal").default(false),
  attempts: integer("attempts").default(0),
  claimedAt: ts("claimed_at"),
  repliedAt: ts("replied_at"),
  createdAt: ts("created_at").defaultNow(),
});

export const emailsOut = pgTable("emails_out", {
  id: serial("id").primaryKey(),
  bookId: text("book_id"),
  toAddr: text("to_addr"),
  subject: text("subject"),
  kind: text("kind"), // report | wrap | ack | answer | alert | letter
  relatedKey: text("related_key").unique(),
  status: text("status"),
  error: text("error"),
  bodyHtml: text("body_html"),
  bodyText: text("body_text"),
  messageId: text("message_id"),
  sentAt: ts("sent_at").defaultNow(),
});

export const families = pgTable("families", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  sharePct: doublePrecision("share_pct").notNull(),
});

export const navDaily = pgTable("nav_daily", {
  bookId: text("book_id").notNull(),
  date: text("date").notNull(),
  equity: doublePrecision("equity"),
  cash: doublePrecision("cash"),
  nav: doublePrecision("nav"),
  spyClose: doublePrecision("spy_close"),
}, (t) => [primaryKey({ columns: [t.bookId, t.date] })]);

export const equitySnapshots = pgTable("equity_snapshots", {
  id: serial("id").primaryKey(),
  bookId: text("book_id").notNull(),
  at: ts("at").defaultNow(),
  equity: doublePrecision("equity"),
  cash: doublePrecision("cash"),
  longValue: doublePrecision("long_value"),
  spy: doublePrecision("spy"),
  maxWeightPct: doublePrecision("max_weight_pct"),
  cashPct: doublePrecision("cash_pct"),
}, (t) => [index("eq_book_at").on(t.bookId, t.at)]);

export const shadows = pgTable("shadows", {
  id: serial("id").primaryKey(),
  signalId: integer("signal_id"),
  ticker: text("ticker").notNull(),
  kind: text("kind").notNull(), // anand | red_flag | near_miss
  sourceKey: text("source_key"),
  date: text("date"),
  entryAt: ts("entry_at"),
  entryPrice: doublePrecision("entry_price"),
  exitAt: ts("exit_at"),
  exitPrice: doublePrecision("exit_price"),
  sellBy: ts("sell_by"),
  returnPct: doublePrecision("return_pct"),
  spyEntry: doublePrecision("spy_entry"),
  spyExit: doublePrecision("spy_exit"),
  excess: doublePrecision("excess"),
  score: doublePrecision("score"),
  status: text("status").notNull().default("open"),
  learned: boolean("learned").default(false),
});

export const halts = pgTable("halts", {
  id: serial("id").primaryKey(),
  symbol: text("symbol").notNull(),
  code: text("code"),
  haltedAt: ts("halted_at").notNull(),
  resumedAt: ts("resumed_at"),
  raw: jsonb("raw"),
}, (t) => [uniqueIndex("halts_uniq").on(t.symbol, t.haltedAt)]);

export const earningsCalendar = pgTable("earnings_calendar", {
  symbol: text("symbol").notNull(),
  date: text("date").notNull(),
  hour: text("hour"),
  epsEstimate: doublePrecision("eps_estimate"),
}, (t) => [primaryKey({ columns: [t.symbol, t.date] })]);

export const macroDaily = pgTable("macro_daily", {
  date: text("date").primaryKey(),
  vix: doublePrecision("vix"),
  vixDate: text("vix_date"),
  spyClose: doublePrecision("spy_close"),
  spyMa20: doublePrecision("spy_ma20"),
  spyChangePct: doublePrecision("spy_change_pct"),
  riskOff: boolean("risk_off"),
  releases: jsonb("releases"),
});

export const fxDaily = pgTable("fx_daily", {
  date: text("date").primaryKey(),
  usdInr: doublePrecision("usd_inr").notNull(),
  source: text("source").notNull(),
});

export const calibrationRuns = pgTable("calibration_runs", {
  id: serial("id").primaryKey(),
  ranAt: ts("ran_at").defaultNow(),
  window: text("window"),
  results: jsonb("results"),
});

export const chatLogs = pgTable("chat_logs", {
  id: serial("id").primaryKey(),
  ipHash: text("ip_hash"),
  question: text("question"),
  answer: text("answer"),
  toolsUsed: jsonb("tools_used"),
  costUsd: doublePrecision("cost_usd").default(0),
  at: ts("at").defaultNow(),
});

export const ticks = pgTable("ticks", {
  id: serial("id").primaryKey(),
  src: text("src"),
  startedAt: ts("started_at").defaultNow(),
  finishedAt: ts("finished_at"),
  status: text("status"),
  summary: jsonb("summary"),
}, (t) => [index("ticks_started_idx").on(t.startedAt)]);

export const tickSteps = pgTable("tick_steps", {
  id: serial("id").primaryKey(),
  tickId: integer("tick_id").notNull(),
  step: text("step").notNull(),
  status: text("status").notNull(),
  ms: integer("ms"),
  error: text("error"),
  detail: jsonb("detail"),
  at: ts("at").defaultNow(),
}, (t) => [index("tick_steps_tick_idx").on(t.tickId)]);

export const aiCalls = pgTable("ai_calls", {
  id: serial("id").primaryKey(),
  purpose: text("purpose").notNull(),
  model: text("model"),
  inputTokens: integer("input_tokens").default(0),
  outputTokens: integer("output_tokens").default(0),
  costUsd: doublePrecision("cost_usd").default(0),
  cacheHit: boolean("cache_hit").default(false),
  ok: boolean("ok").default(true),
  error: text("error"),
  /** P1-3: schema_invalid | timeout | quota | other (null when ok) */
  failureReason: text("failure_reason"),
  at: ts("at").defaultNow(),
}, (t) => [index("ai_calls_at_idx").on(t.at)]);

export const aiCache = pgTable("ai_cache", {
  key: text("key").primaryKey(),
  value: jsonb("value"),
  at: ts("at").defaultNow(),
});

export const featureFlags = pgTable("feature_flags", {
  key: text("key").primaryKey(),
  value: boolean("value").notNull(),
  updatedAt: ts("updated_at").defaultNow(),
});

export const auditLog = pgTable("audit_log", {
  id: serial("id").primaryKey(),
  actor: text("actor"),
  action: text("action"),
  detail: jsonb("detail"),
  at: ts("at").defaultNow(),
});

export const sourceHealth = pgTable("source_health", {
  channel: text("channel").primaryKey(),
  lastOkAt: ts("last_ok_at"),
  lastErrorAt: ts("last_error_at"),
  lastError: text("last_error"),
  itemsTotal: integer("items_total").default(0),
  lastCount: integer("last_count").default(0),
});


// === Unified Anchorline Extensions (SHA-256 Audit Chain, Bull/Bear Debate, AI Feedback) ===

export const auditChain = pgTable("audit_chain", {
  id: serial("id").primaryKey(),
  seq: integer("seq").notNull().unique(),
  prevHash: text("prev_hash").notNull(),
  entryHash: text("entry_hash").notNull(),
  actor: text("actor").notNull(),
  eventType: text("event_type").notNull(),
  entityType: text("entity_type").notNull(),
  entityId: text("entity_id").notNull(),
  severity: text("severity").notNull().default("INFO"),
  summary: text("summary").notNull(),
  payload: jsonb("payload"),
  at: ts("at").defaultNow(),
}, (t) => [index("audit_chain_seq_idx").on(t.seq)]);

export const tradeDebates = pgTable("trade_debates", {
  id: serial("id").primaryKey(),
  signalId: integer("signal_id"),
  tradeId: text("trade_id"),
  ticker: text("ticker").notNull(),
  mode: text("mode").notNull().default("ai"), // ai | deterministic
  verdict: text("verdict").notNull(), // PROCEED | CAUTION | REJECT
  confidenceDelta: doublePrecision("confidence_delta").default(0),
  bullCase: jsonb("bull_case").notNull(),
  bearCase: jsonb("bear_case").notNull(),
  fundamentalImpact: jsonb("fundamental_impact").notNull(),
  synthesisSummary: text("synthesis_summary").notNull(),
  whatIfNothing: text("what_if_nothing").notNull(),
  costUsd: doublePrecision("cost_usd").default(0),
  at: ts("at").defaultNow(),
}, (t) => [index("trade_debates_ticker_idx").on(t.ticker)]);

export const aiFeedback = pgTable("ai_feedback", {
  id: serial("id").primaryKey(),
  tradeId: text("trade_id"),
  signalId: integer("signal_id"),
  ticker: text("ticker"),
  author: text("author").notNull().default("Karthik (CIO)"),
  category: text("category").notNull().default("note"), // good_call | flag_source | review_risk | note
  comment: text("comment").notNull(),
  at: ts("at").defaultNow(),
}, (t) => [index("ai_feedback_at_idx").on(t.at)]);
