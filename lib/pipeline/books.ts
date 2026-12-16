// Per-book execution: sync entries → manage exits → new entries (gates + sizing + bracket) → reconcile → NAV.
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/client";
import {
  type BookId, type Order, type Position, cancelOrder, enforceAccountConfig, getAccount, getOrderByClientId, getPositions,
  listOrders, paperGuard, replaceOrder, submitOrder, getOrder,
} from "../alpaca/client";
import { snapshots, dailyBars, atr14 } from "../alpaca/data";
import { type Book, bookEnd, kvGet, kvSet, audit } from "../store";
import { derived, type PilotConfig } from "../config/schema";
import { calDay, closeMinus, isTradingDay, sellByFor, type CalDay } from "../calendar";
import { etDate, etMinutes, hhmmToMin, minutesAgo, etToUtc, fmtEt } from "../time";
import { applyCashFloor, bracketPrices, round2, sharesFor, stopPct as stopPctFor } from "../rules/size";
import { recentHalt, upcomingEarnings } from "../sources/context";
import { horizonFor, sellByForHorizon, type Horizon } from "../rules/horizon";
import { entryReason, reasonGate } from "../rules/reason";
import { calibrationRow } from "./signals";
import { accountsDistinct, bookPhaseFor, isPaperAccountNumber, sectorBlocks, sectorName, trailStop, earningsBlocks, staleQuoteBlocks } from "../rules/gates";
import { writeReason } from "./writers";
import { secUserAgent } from "../env";
import { safeAudit } from "../audit/ledger";
import { linkDebate } from "../ai/debate";
import { regulatoryCaution } from "../sources/extra";

export type BookCtx = { cfg: PilotConfig; configVersion: number; cal: CalDay[]; flags: Record<string, boolean>; marketOpen: boolean; riskOff: boolean };
type Trade = typeof schema.trades.$inferSelect;
type Log = (msg: string, extra?: object) => void;

const nowIso = () => new Date().toISOString();

export function bookState(book: Book, cfg: PilotConfig, cal: CalDay[]) {
  const today = etDate();
  const end = bookEnd(book, cfg);
  const ph = bookPhaseFor(today, book.startDate, end);
  if (ph !== "active") return { phase: ph, today, end };
  return { phase: isTradingDay(cal, today) ? ("active" as const) : ("idle" as const), today, end };
}

async function nextSeq(bookId: string) {
  const r = await db().select({ m: sql<number>`COALESCE(MAX(${schema.trades.seq}),0)` }).from(schema.trades).where(eq(schema.trades.bookId, bookId));
  return Number(r[0]?.m ?? 0) + 1;
}
const tradeId = (book: string, seq: number) => `${book}-T${String(seq).padStart(3, "0")}`;
const clientBase = (t: { bookId: string; seq: number }) => `ANC-${t.bookId}-T${String(t.seq).padStart(3, "0")}`;

async function saveOrder(bookId: string, tradeIdV: string | null, o: Order, purpose: string) {
  const vals = {
    bookId, tradeId: tradeIdV, alpacaId: o.id, clientOrderId: o.client_order_id, side: o.side, type: o.type, purpose, status: o.status,
    qty: Number(o.qty || 0), filledQty: Number(o.filled_qty || 0), filledAvgPrice: o.filled_avg_price ? Number(o.filled_avg_price) : null,
    submittedAt: o.submitted_at ? new Date(o.submitted_at) : null, filledAt: o.filled_at ? new Date(o.filled_at) : null, raw: o as object, updatedAt: new Date(),
  };
  await db().insert(schema.orders).values(vals).onConflictDoUpdate({ target: schema.orders.alpacaId, set: { status: vals.status, filledQty: vals.filledQty, filledAvgPrice: vals.filledAvgPrice, filledAt: vals.filledAt, raw: vals.raw, updatedAt: new Date() } });
  for (const leg of o.legs || []) await saveOrder(bookId, tradeIdV, leg, leg.type === "stop" || leg.type === "stop_limit" ? "stop_leg" : "tp_leg");
}

// ---------------- link check (R-12) ----------------
export async function linkResolves(url: string): Promise<{ ok: boolean; status: number | string }> {
  try {
    const res = await fetch(url, { method: "GET", redirect: "follow", headers: { "User-Agent": url.includes("sec.gov") ? secUserAgent() : "Mozilla/5.0 (compatible; AnchorlinePilot/1.0; link check)" }, signal: AbortSignal.timeout(5000), cache: "no-store" });
    try { await res.body?.cancel(); } catch { /* ignore */ }
    return { ok: res.status >= 200 && res.status < 400, status: res.status };
  } catch (e) { return { ok: false, status: (e as Error).name }; }
}

// ---------------- main per-book run ----------------
export async function runBook(book: Book, ctx: BookCtx, log: Log) {
  const id = book.id as BookId;
  const st = bookState(book, ctx.cfg, ctx.cal);
  const out = { book: id, phase: st.phase, entries: 0, exits: 0, notes: [] as string[] };

  // Q-07 every tick (cheap GET; PATCH only on drift)
  const cfgCheck = await enforceAccountConfig(id);
  await db().update(schema.books).set({ configOk: cfgCheck.ok, configCheckedAt: new Date() }).where(eq(schema.books.id, id));
  if (!cfgCheck.ok) { log(`R-02 account config drift: ${cfgCheck.detail}`); out.notes.push("R-02 drift"); }

  const account = await getAccount(id);
  if (book.accountNumber !== account.account_number) await db().update(schema.books).set({ accountNumber: account.account_number }).where(eq(schema.books.id, id));
  // R-01b: every tick, the account behind this book's keys must be a paper account ("PA…"); otherwise halt the book
  // before any order (entries AND exits) and let Health show red.
  if (!isPaperAccountNumber(account.account_number)) {
    const reason = `R-01b account ${String(account.account_number ?? "?").slice(0, 2)}… is not a paper account (must start with "PA")`;
    if (book.status !== "halted" || book.haltedReason !== reason) await db().update(schema.books).set({ status: "halted", haltedReason: reason }).where(eq(schema.books.id, id));
    await audit("system", "paper_prefix_halt", { book: id });
    log(reason); out.notes.push("R-01b halt"); return out;
  }
  if (book.status === "halted" && book.haltedReason?.startsWith("R-01b")) await db().update(schema.books).set({ status: "scheduled", haltedReason: null }).where(eq(schema.books.id, id));
  // Once per ET day per book: record that the paper-only guards passed, so the hash chain shows live activity before the first trade.
  if (cfgCheck.ok) {
    const gk = `guard_logged:${id}`; const today = etDate();
    const prev = await kvGet<string>(gk);
    if (prev?.value !== today) {
      await safeAudit({ actor: "system", eventType: "ACCOUNT_GUARD_VERIFIED", entityType: "BOOK", entityId: id,
        summary: `Book ${id}: paper account …${String(account.account_number ?? "").slice(-4)} (R-01b), paper endpoint (R-01), margin×1 / no-shorting (R-02) verified`,
        payload: { book: id, day: today, accountSuffix: String(account.account_number ?? "").slice(-4) } });
      await kvSet(gk, today);
    }
  }
  const equity = Number(account.equity); const cash = Number(account.cash); const lastEquity = Number(account.last_equity);
  const positions = await getPositions(id);
  const posBy = new Map(positions.map((p) => [p.symbol, p]));

  await recordEquity(id, equity, cash, positions);

  if (st.phase === "before") {
    // "Pilot account clean" check
    const openOrders = await listOrders(id, { status: "all", limit: "5" });
    await kvSet(`clean:${id}`, { clean: openOrders.length === 0 && positions.length === 0, orders: openOrders.length, positions: positions.length, at: nowIso() });
    return out;
  }

  const trades = await db().select().from(schema.trades).where(and(eq(schema.trades.bookId, id), inArray(schema.trades.status, ["pending_entry", "open", "closing"])));

  // 1. sync pending entries
  for (const t of trades.filter((x) => x.status === "pending_entry")) await syncEntry(id, t, ctx, log);

  // 2. manage open / closing
  const live = await db().select().from(schema.trades).where(and(eq(schema.trades.bookId, id), inArray(schema.trades.status, ["open", "closing"])));
  const snaps = live.length ? await snapshots([...live.map((t) => t.ticker), "SPY", ...live.map((t) => t.sectorEtf || "SPY")]).catch(() => ({})) : {};
  for (const t of live) {
    const pos = posBy.get(t.ticker);
    if (!pos || Number(pos.qty) <= 0) { await finalizeClose(id, t, snaps as Record<string, { price: number | null }>, log); out.exits++; continue; }
    if (!ctx.marketOpen) continue;
    const r = await manageExit(id, t, pos, equity, ctx, st.end, snaps as Record<string, { price: number | null; bid: number | null }>, log);
    if (r) out.exits++;
  }

  // 3. new entries
  if (st.phase === "active" && ctx.marketOpen) {
    const n = await tryEntries(book, ctx, { equity, cash, lastEquity, positions }, st.end, log);
    out.entries = n;
  }

  // 4. reconcile
  const known = await db().select({ ticker: schema.trades.ticker }).from(schema.trades).where(and(eq(schema.trades.bookId, id), inArray(schema.trades.status, ["open", "closing", "pending_entry"])));
  const knownSet = new Set(known.map((k) => k.ticker));
  const orphans = positions.filter((p) => !knownSet.has(p.symbol)).map((p) => ({ symbol: p.symbol, qty: p.qty }));
  await kvSet(`recon:${id}`, { orphans, at: nowIso() });
  if (orphans.length) log(`reconcile: ${orphans.length} position(s) without a trade`, { orphans });
  return out;
}

/** Sector of each ticker this book traded (latest trade wins). */
async function tickerSectors(id: string) {
  const rows = await db().select({ t: schema.trades.ticker, s: schema.trades.sector }).from(schema.trades).where(eq(schema.trades.bookId, id)).orderBy(schema.trades.createdAt);
  return new Map(rows.map((r) => [r.t, r.s]));
}

async function recordEquity(id: string, equity: number, cash: number, positions: Position[]) {
  const sectorBy = await tickerSectors(id);
  const today = etDate();
  const maxW = positions.reduce((m, p) => Math.max(m, (Number(p.market_value) / equity) * 100), 0);
  const cashPct = (cash / equity) * 100;
  await kvSet(`positions:${id}`, { at: nowIso(), equity, cash, positions: positions.map((p) => ({ symbol: p.symbol, qty: Number(p.qty), marketValue: Number(p.market_value), price: Number(p.current_price), avgEntry: Number(p.avg_entry_price), unrealizedPl: Number(p.unrealized_pl), unrealizedPlPct: Number(p.unrealized_plpc) * 100, weightPct: (Number(p.market_value) / equity) * 100, sector: sectorName(sectorBy.get(p.symbol)) })) });
  await db().insert(schema.navDaily).values({ bookId: id, date: today, equity, cash, nav: equity / 10000 })
    .onConflictDoUpdate({ target: [schema.navDaily.bookId, schema.navDaily.date], set: { equity, cash, nav: equity / 10000 } });
  const last = await db().select({ at: schema.equitySnapshots.at }).from(schema.equitySnapshots).where(eq(schema.equitySnapshots.bookId, id)).orderBy(desc(schema.equitySnapshots.at)).limit(1);
  if (!last[0] || minutesAgo(last[0].at) >= 4) {
    let spy: number | null = null;
    try { spy = (await snapshots(["SPY"])).SPY?.price ?? null; } catch { /* ignore */ }
    await db().insert(schema.equitySnapshots).values({ bookId: id, equity, cash, longValue: equity - cash, spy, maxWeightPct: maxW, cashPct });
    if (spy) await db().update(schema.navDaily).set({ spyClose: spy }).where(and(eq(schema.navDaily.bookId, id), eq(schema.navDaily.date, today)));
  }
}

// ---------------- entries ----------------
async function syncEntry(id: BookId, t: Trade, ctx: BookCtx, log: Log) {
  const o = await getOrderByClientId(id, t.entryClientId!);
  if (!o) { if (minutesAgo(t.entrySubmittedAt) > 5) await db().update(schema.trades).set({ status: "entry_cancelled", notes: { reason: "entry order not found at broker" } }).where(eq(schema.trades.id, t.id)); return; }
  await saveOrder(id, t.id, o, "entry");
  const filled = Number(o.filled_qty || 0);
  const age = minutesAgo(t.entrySubmittedAt);
  if (o.status === "filled" || (filled > 0 && age >= 2)) {
    if (o.status !== "filled") { await cancelOrder(id, o.id); log(`${t.id}: partial fill ${filled}/${o.qty} — remainder cancelled`); }
    const entry = Number(o.filled_avg_price);
    const { stop, target } = bracketPrices(entry, t.stopPct!, ctx.cfg.take_profit_r);
    let spy: number | null = null, sec: number | null = null;
    try { const s = await snapshots(["SPY", t.sectorEtf || "SPY"]); spy = s.SPY?.price ?? null; sec = s[t.sectorEtf || "SPY"]?.price ?? null; } catch { /* ignore */ }
    await db().update(schema.trades).set({ status: "open", entryPrice: entry, qty: filled, entryTime: o.filled_at ? new Date(o.filled_at) : new Date(), stopPrice: stop, targetPrice: target, spyEntry: spy, sectorEntry: sec }).where(eq(schema.trades.id, t.id));
    // re-anchor legs to the actual fill if they differ by > 0.2%
    const full = await getOrder(id, o.id).catch(() => null);
    for (const leg of full?.legs || []) {
      if (!["new", "accepted", "held", "pending_new"].includes(leg.status)) continue;
      try {
        if ((leg.type === "stop") && leg.stop_price && Math.abs(Number(leg.stop_price) / stop - 1) > 0.002) await replaceOrder(id, leg.id, { stop_price: stop.toFixed(2) });
        if (leg.type === "limit" && leg.limit_price && Math.abs(Number(leg.limit_price) / target - 1) > 0.002) await replaceOrder(id, leg.id, { limit_price: target.toFixed(2) });
      } catch (e) { log(`${t.id}: leg re-anchor failed: ${(e as Error).message}`); }
    }
    log(`${t.id}: entry filled ${filled} @ ${entry}`);
    await safeAudit({
      actor: "broker", eventType: "order_filled", entityType: "trade", entityId: t.id,
      summary: `${id} entry filled ${filled} ${t.ticker} @ ${entry.toFixed(2)}`,
      payload: { book: id, ticker: t.ticker, side: "buy", filledQty: filled, avgPrice: entry, alpacaId: o.id, stop, target },
    });
    return;
  }
  if (["canceled", "expired", "rejected", "done_for_day"].includes(o.status) || age >= 2) {
    if (!["canceled", "expired", "rejected"].includes(o.status)) await cancelOrder(id, o.id);
    await db().update(schema.trades).set({ status: "entry_cancelled", notes: { reason: `entry not filled within 2 minutes (${o.status}) — never chase` } }).where(eq(schema.trades.id, t.id));
    log(`${t.id}: entry cancelled (${o.status})`);
  }
}

type AcctState = { equity: number; cash: number; lastEquity: number; positions: Position[] };

async function tryEntries(book: Book, ctx: BookCtx, acct: AcctState, end: string, log: Log) {
  const id = book.id as BookId;
  if (!ctx.flags.entries_enabled) return 0;
  paperGuard(); // R-01
  const today = etDate();
  const day = calDay(ctx.cal, today);
  if (!day) return 0;
  const nowMin = etMinutes();
  // eligibility window: fresh signals, plus overnight/pre-market signals during the first hour
  const openMin = hhmmToMin(day.open);
  const since = nowMin - openMin <= 60 ? new Date(Date.now() - 18 * 3600_000) : new Date(Date.now() - 90 * 60000);
  const cands = await db().select().from(schema.signals).where(and(eq(schema.signals.decision, "candidate"), gte(schema.signals.at, since))).orderBy(desc(schema.signals.score)).limit(25);
  const todo = cands.filter((s) => !((s.bookResults as Record<string, unknown> | null)?.[id]));
  if (!todo.length) return 0;

  const d = derived(ctx.cfg);
  const fail = async (sid: number, rule: string, detail: string) => {
    await db().update(schema.signals).set({ bookResults: sql`COALESCE(${schema.signals.bookResults}, '{}'::jsonb) || ${JSON.stringify({ [id]: { decision: "blocked", rule, detail, at: nowIso() } })}::jsonb` }).where(eq(schema.signals.id, sid));
    const ticker = todo.find((x) => x.id === sid)?.ticker ?? null;
    await safeAudit({
      actor: "risk_engine", eventType: "risk_veto", entityType: "signal", entityId: String(sid),
      severity: ["R-07", "R-08", "R-01", "R-02"].includes(rule) ? "CRITICAL" : "WARN",
      summary: `${id} ${ticker ?? ""} blocked by ${rule}: ${detail}`.slice(0, 480),
      payload: { book: id, ticker, rule, detail },
    });
  };
  let entries = 0;
  const openOrders = await listOrders(id, { status: "open", nested: "false" });
  const openBuyNotional = openOrders.filter((o) => o.side === "buy").reduce((s, o) => s + Number(o.qty) * Number(o.limit_price || 0), 0);
  let cash = acct.cash; let pendingBuys = openBuyNotional;
  const sectorBy = await tickerSectors(id);

  for (const s of todo) {
    const c = (s.context || {}) as Record<string, unknown> & { read?: { event_type: string }; url: string; price: number; atr: number | null; company: string; sector: string | null; sectorEtf: string; headline: string; trustSource: string; trust: number; publishedAt: string; riskOff: boolean };
    // R-02
    const b = (await db().select().from(schema.books).where(eq(schema.books.id, id)))[0];
    if (b.configOk === false) { await fail(s.id, "R-02", "account configuration not verified (margin/shorting)"); continue; }
    // G-18: both books on the same broker account → no entries in either book (exits still run)
    const other = (await db().select({ n: schema.books.accountNumber }).from(schema.books).where(sql`${schema.books.id} <> ${id}`))[0]?.n;
    if (!accountsDistinct(b.accountNumber, other)) { await fail(s.id, "R-01", "PRACTICE and PILOT keys point to the same Alpaca account — entries halted"); continue; }
    // R-08 pilot drawdown
    if (b.status === "halted" || acct.equity <= book.startEquity * (1 - ctx.cfg.pilot_drawdown_halt_pct / 100)) {
      if (b.status !== "halted") {
        await db().update(schema.books).set({ status: "halted", haltedReason: `R-08 drawdown ≥ ${ctx.cfg.pilot_drawdown_halt_pct}% from start` }).where(eq(schema.books.id, id));
        await kvSet(`alert:${id}:R-08`, { at: nowIso(), equity: acct.equity, sent: false });
      }
      await fail(s.id, "R-08", "pilot drawdown halt — no new entries for the rest of the book"); continue;
    }
    // R-07 daily loss
    const dayPnlPct = (acct.equity / acct.lastEquity - 1) * 100;
    if (dayPnlPct <= -ctx.cfg.daily_loss_halt_pct) { await fail(s.id, "R-07", `today's P&L ${dayPnlPct.toFixed(2)}% ≤ −${ctx.cfg.daily_loss_halt_pct}%`); continue; }
    // R-11 pause
    const paused = ctx.cfg.trading_paused && (!ctx.cfg.paused_from || new Date(ctx.cfg.paused_from) <= new Date()) && (!ctx.cfg.paused_until || new Date(ctx.cfg.paused_until) > new Date());
    if (paused) { await fail(s.id, "R-11", "new entries paused by Karthik's conditions"); continue; }
    // R-09 time window
    const lastDay = today === end;
    const closeMin = hhmmToMin(day.close);
    const latest = Math.min(hhmmToMin(ctx.cfg.no_new_entries_after_et), closeMin - 60, lastDay ? hhmmToMin("13:00") : 9999);
    // R-09 is a timing gate: outside the window the signal WAITS (no verdict stored), so pre-market news is bought at 9:35 ET
    // and an after-15:00 candidate is reconsidered in the next session's first hour. Recording a block here would consume it.
    if (nowMin < openMin + 5 || nowMin > latest) continue;
    if (ctx.cfg.flatten_all_by && new Date(ctx.cfg.flatten_all_by) <= new Date(Date.now() + 30 * 60000)) { await fail(s.id, "R-X8", "flatten-all deadline in force"); continue; }
    // R-05 / R-06 / R-U5
    const active = await db().select().from(schema.trades).where(and(eq(schema.trades.bookId, id), inArray(schema.trades.status, ["pending_entry", "open", "closing"])));
    if (active.length >= ctx.cfg.max_open_positions) { await fail(s.id, "R-05", `max open positions (${ctx.cfg.max_open_positions}) reached`); continue; }
    if (active.some((t) => t.ticker === s.ticker) || acct.positions.some((p) => p.symbol === s.ticker)) { await fail(s.id, "R-06", "already holding this ticker"); continue; }
    const recent = await db().select({ id: schema.trades.id }).from(schema.trades).where(and(eq(schema.trades.bookId, id), eq(schema.trades.ticker, s.ticker), gte(schema.trades.createdAt, new Date(Date.now() - 24 * 3600_000)), sql`${schema.trades.status} <> 'entry_cancelled'`)).limit(1);
    if (recent.length) { await fail(s.id, "R-U5", "traded this ticker in the last 24 h (cooldown)"); continue; }
    // R-U6 sector block (config may have changed since the signal)
    if (c.sector && ctx.cfg.blocked_sectors.map((x) => x.toLowerCase()).includes(c.sector.toLowerCase())) { await fail(s.id, "R-U6", `sector ${c.sector} blocked by conditions`); continue; }
    if (ctx.cfg.blocked_tickers.map((x) => x.toUpperCase()).includes(s.ticker)) { await fail(s.id, "R-U6", "ticker blocked by conditions"); continue; }
    if (ctx.cfg.allowed_tickers && !ctx.cfg.allowed_tickers.map((x) => x.toUpperCase()).includes(s.ticker)) { await fail(s.id, "R-U6", "not in allowed tickers"); continue; }
    // R-10 sell-by
    const hp = c.horizon ? { horizon: c.horizon as Horizon, basis: String(c.horizonBasis ?? "") } : horizonFor(c.read?.event_type || "", await calibrationRow(c.read?.event_type || ""));
    const sb = sellByForHorizon(ctx.cal, today, hp.horizon, ctx.cfg.max_hold_trading_days, end); // R-X9
    if (sb.at.getTime() - Date.now() < 30 * 60000) { await fail(s.id, "R-10", "time-stop would be under 30 minutes away"); continue; }
    // R-14 earnings
    const earn = await upcomingEarnings(s.ticker);
    const blocking = earningsBlocks(earn, today, sb.date, c.read?.event_type || "");
    if (blocking) { await fail(s.id, "R-14", `earnings on ${blocking.date} (${blocking.hour || "time n/a"}) before the sell-by`); continue; }
    // live quote, R-13 halt, chase check
    const snap = (await snapshots([s.ticker]))[s.ticker];
    if (!snap?.price) { await fail(s.id, "R-13", "no live quote"); continue; }
    const halt = await recentHalt(s.ticker, 30);
    if (halt) { await fail(s.id, "R-13", `trading halt (${halt.code}) at ${halt.haltedAt.toISOString()}`); continue; }
    const caution = await regulatoryCaution(s.ticker);
    if (caution) { await fail(s.id, "R-X10", `regulatory caution until ${caution.until.slice(0, 10)}: ${caution.source} — ${caution.title.slice(0, 140)} (${caution.url})`); continue; }
    if (staleQuoteBlocks(snap.tradeAt ? minutesAgo(snap.tradeAt) : null, nowMin - openMin)) { await fail(s.id, "R-13", `no trades for ${Math.round(minutesAgo(snap.tradeAt))} min — possible halt (proxy check)`); continue; }
    const move = snap.prevClose ? (snap.price / snap.prevClose - 1) * 100 : 0;
    if (move > 12) { await fail(s.id, "R-CH", `already up ${move.toFixed(1)}% — chasing`); continue; }
    // R-12 link
    const link = await linkResolves(c.url);
    if (!link.ok) { await fail(s.id, "R-12", `news link did not resolve (${link.status})`); continue; }

    // ---- sizing ----
    const band = s.band === "full" ? "full" : "half";
    let sizePct = band === "full" ? ctx.cfg.size_full_pct : ctx.cfg.size_half_pct;
    if (ctx.riskOff) sizePct *= 0.5; // R-15
    sizePct = Math.min(sizePct, d.entryCapPct); // R-04
    const base = snap.ask && snap.ask > 0 && snap.ask < snap.price * 1.02 ? snap.ask : snap.price;
    const limit = round2(base * 1.003);
    let qty = sharesFor(acct.equity, sizePct, limit);
    const capQty = Math.floor((acct.equity * d.entryCapPct) / 100 / limit);
    qty = Math.min(qty, capQty);
    const cf = applyCashFloor({ equity: acct.equity, cash, openBuyNotional: pendingBuys, orderNotional: qty * limit, floorPct: ctx.cfg.cash_floor_pct, price: limit });
    if (!cf.ok) { await fail(s.id, "R-03", cf.reason); continue; }
    qty = Math.min(qty, cf.shares);
    if (qty < 1) { await fail(s.id, "R-03", "position too small after limits"); continue; }
    // R-16 sector concentration: positions held + entries still pending, then this order
    {
      const held = acct.positions.map((p) => ({ sector: sectorBy.get(p.symbol) ?? null, value: Math.abs(Number(p.market_value)) }));
      const pending = active.filter((t) => t.status === "pending_entry" && !acct.positions.some((p) => p.symbol === t.ticker)).map((t) => ({ sector: t.sector, value: (t.qty ?? 0) * (t.limitPrice ?? 0) }));
      const why = sectorBlocks([...held, ...pending], { sector: c.sector, value: qty * limit }, acct.equity, ctx.cfg.max_positions_per_sector, ctx.cfg.max_sector_pct);
      if (why) { await fail(s.id, "R-16", `sector limit — ${why}`); continue; }
    }
    let bars: Record<string, { h: number; l: number; c: number; o: number; v: number; t: string }[]> = {};
    try { bars = await dailyBars([s.ticker], 25); } catch { /* fall back to max stop */ }
    const atr = atr14(bars[s.ticker] || []) ?? c.atr ?? null;
    const sp = stopPctFor(atr, limit, ctx.cfg.stop_atr_mult, ctx.cfg.stop_min_pct, ctx.cfg.stop_max_pct);
    const { stop, target } = bracketPrices(limit, sp, ctx.cfg.take_profit_r);

    // R-17 written reason before any entry: ≥ 80 characters, with the event URL and the verified key quote
    const keyQuote = (c.read as { key_quote?: string })?.key_quote ?? null;
    const reasonText = entryReason({ ticker: s.ticker, headline: c.headline, source: c.trustSource, score: s.score, band, sizePct: (qty * limit / acct.equity) * 100, stopPct: sp, sellBy: fmtEt(sb.at), horizon: hp.horizon, url: c.url, quote: keyQuote });
    const why17 = reasonGate(reasonText, c.url, keyQuote);
    if (why17) { await fail(s.id, "R-17", `no checkable written reason — ${why17}`); continue; }
    const seq = await nextSeq(id);
    const tid = tradeId(id, seq);
    const clientId = `${clientBase({ bookId: id, seq })}-ENTRY`;
    await db().insert(schema.trades).values({
      id: tid, bookId: id, seq, signalId: s.id, eventId: s.eventId, ticker: s.ticker, company: c.company, sector: c.sector, sectorEtf: c.sectorEtf || "SPY",
      status: "pending_entry", entryClientId: clientId, entrySubmittedAt: new Date(), limitPrice: limit, plannedQty: qty, qty,
      sizePct: (qty * limit / acct.equity) * 100, band, score: s.score, stopPct: sp, stopPrice: stop, targetPrice: target, sellBy: sb.at, horizon: hp.horizon, horizonBasis: hp.basis, reasonText, reasonMode: "template",
      configVersion: ctx.configVersion, newsUrl: c.url, newsHeadline: c.headline, newsQuote: (c.read as { key_quote?: string })?.key_quote ?? null,
      newsPublishedAt: c.publishedAt ? new Date(c.publishedAt) : null, sourceKey: c.trustSource, trustAtEntry: c.trust,
      notes: { cashFloorShrunk: cf.shrunk, riskOffHalved: ctx.riskOff, sizeMath: `floor(${acct.equity.toFixed(2)} × ${sizePct.toFixed(2)}% / ${limit}) = ${sharesFor(acct.equity, sizePct, limit)} sh; cap ${d.entryCapPct}% → ${capQty} sh; cash floor → ${cf.shares} sh; final ${qty}`, linkStatus: link.status, atr },
    });
    try {
      const o = await submitOrder(id, {
        symbol: s.ticker, qty: String(qty), side: "buy", type: "limit", limit_price: limit.toFixed(2), time_in_force: "gtc",
        order_class: "bracket", take_profit: { limit_price: target.toFixed(2) }, stop_loss: { stop_price: stop.toFixed(2) }, client_order_id: clientId,
      });
      await saveOrder(id, tid, o, "entry");
      await db().update(schema.trades).set({ entryAlpacaId: o.id }).where(eq(schema.trades.id, tid));
      await db().update(schema.signals).set({ decision: "traded", bookResults: sql`COALESCE(${schema.signals.bookResults}, '{}'::jsonb) || ${JSON.stringify({ [id]: { decision: "traded", tradeId: tid, at: nowIso() } })}::jsonb` }).where(eq(schema.signals.id, s.id));
      cash -= qty * limit; pendingBuys += qty * limit;
      entries++;
      log(`${tid}: BUY ${qty} ${s.ticker} @ ≤${limit} (stop ${stop}, target ${target}, sell-by ${sb.date})`);
      await audit("system", "order_submitted", { tradeId: tid, clientId, qty, limit });
      await safeAudit({
        actor: "execution", eventType: "order_submitted", entityType: "trade", entityId: tid,
        summary: `${id} BUY ${qty} ${s.ticker} limit ${limit.toFixed(2)} (bracket stop ${stop.toFixed(2)} / target ${target.toFixed(2)}, sell-by ${sb.date})`,
        payload: { book: id, ticker: s.ticker, signalId: s.id, clientOrderId: clientId, alpacaId: o.id, qty, limit, stop, target, band, score: s.score, sellBy: sb.date },
      });
      await linkDebate({ signalId: s.id, tradeId: tid });
      writeReason(tid).catch(() => {});
    } catch (e) {
      // deterministic client id: a duplicate means an earlier submit already landed
      const existing = await getOrderByClientId(id, clientId).catch(() => null);
      if (existing) { await saveOrder(id, tid, existing, "entry"); entries++; continue; }
      await db().update(schema.trades).set({ status: "entry_cancelled", notes: { error: (e as Error).message.slice(0, 400) } }).where(eq(schema.trades.id, tid));
      await fail(s.id, "ORDER", (e as Error).message.slice(0, 200));
      log(`${tid}: order rejected: ${(e as Error).message}`);
    }
  }
  return entries;
}

// ---------------- exits ----------------
async function cancelSymbolOrders(id: BookId, symbol: string) {
  const open = await listOrders(id, { status: "open", nested: "false", symbols: symbol });
  for (const o of open) if (o.symbol === symbol && o.side === "sell") await cancelOrder(id, o.id);
  // wait for shares to be released
  for (let i = 0; i < 8; i++) {
    const still = await listOrders(id, { status: "open", nested: "false", symbols: symbol });
    if (!still.some((o) => o.symbol === symbol && o.side === "sell")) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

async function sellNow(id: BookId, t: Trade, qty: number, reason: string, bid: number | null, market: boolean, log: Log) {
  const okCancel = await cancelSymbolOrders(id, t.ticker);
  if (!okCancel) log(`${t.id}: legs still cancelling; will retry`);
  const prior = await db().select({ c: sql<number>`count(*)` }).from(schema.orders).where(and(eq(schema.orders.tradeId, t.id), eq(schema.orders.side, "sell"), sql`${schema.orders.purpose} IN ('exit','trim')`));
  const n = Number(prior[0]?.c ?? 0);
  const clientId = `${clientBase(t)}-EXIT-${reason}${n ? `-R${n + 1}` : ""}`;
  const body: Record<string, unknown> = market || !bid
    ? { symbol: t.ticker, qty: String(qty), side: "sell", type: "market", time_in_force: "day", client_order_id: clientId }
    : { symbol: t.ticker, qty: String(qty), side: "sell", type: "limit", limit_price: round2(bid * 0.997).toFixed(2), time_in_force: "day", client_order_id: clientId };
  const o = await submitOrder(id, body);
  await saveOrder(id, t.id, o, reason === "TRIM" ? "trim" : "exit");
  log(`${t.id}: SELL ${qty} ${t.ticker} (${reason}${market ? ", market" : ""})`);
  await safeAudit({
    actor: "execution", eventType: "order_submitted", entityType: "trade", entityId: t.id,
    summary: `${id} SELL ${qty} ${t.ticker} (${reason}${market ? ", market" : ""})`,
    payload: { book: id, ticker: t.ticker, side: "sell", qty, reason, clientOrderId: clientId, alpacaId: o.id, type: body.type },
  });
  return o;
}

const EXIT_RULE: Record<string, string> = { TIME: "R-X5", NEWS: "R-X4", TRIM: "R-X6", END: "R-X7", CONFIG: "R-X8" };

async function manageExit(id: BookId, t: Trade, pos: Position, equity: number, ctx: BookCtx, end: string, snaps: Record<string, { price: number | null; bid: number | null }>, log: Log) {
  const price = Number(pos.current_price) || snaps[t.ticker]?.price || 0;
  const bid = snaps[t.ticker]?.bid ?? price;
  const qty = Number(pos.qty);
  const today = etDate();
  const day = calDay(ctx.cal, today);
  const closeAt = day ? closeMinus(ctx.cal, today, 0) : null;
  const minsToClose = closeAt ? (closeAt.getTime() - Date.now()) / 60000 : 999;
  const market = minsToClose <= 10;

  // already closing: escalate if not filled after 60 s
  if (t.status === "closing") {
    const exitOrders = await db().select().from(schema.orders).where(and(eq(schema.orders.tradeId, t.id), eq(schema.orders.purpose, "exit"))).orderBy(desc(schema.orders.submittedAt)).limit(1);
    const last = exitOrders[0];
    if (last) {
      const o = await getOrder(id, last.alpacaId).catch(() => null);
      if (o) await saveOrder(id, t.id, o, "exit");
      if (o && ["new", "accepted", "partially_filled", "pending_new"].includes(o.status) && (minutesAgo(o.submitted_at) >= 1 || market) && o.type !== "market") {
        await cancelOrder(id, o.id);
        await new Promise((r) => setTimeout(r, 600));
        const p2 = (await getPositions(id)).find((p) => p.symbol === t.ticker);
        if (p2) await sellNow(id, t, Number(p2.qty), (t.exitReason || "TIME"), null, true, log);
      } else if (!o || ["canceled", "expired", "rejected"].includes(o.status)) {
        await sellNow(id, t, qty, t.exitReason || "TIME", bid, market, log);
      }
    } else await sellNow(id, t, qty, t.exitReason || "TIME", bid, market, log);
    return true;
  }

  const startExit = async (reason: string) => {
    await db().update(schema.trades).set({ status: "closing", exitReason: reason, exitStartedAt: new Date() }).where(eq(schema.trades.id, t.id));
    await sellNow(id, { ...t, status: "closing" }, qty, reason, bid, market, log);
    return true;
  };

  // R-X7 book end / R-X8 flatten deadline
  const endAt = closeMinus(ctx.cal, end, 15);
  if (Date.now() >= endAt.getTime() && today >= end) return startExit("END");
  if (ctx.cfg.flatten_all_by && Date.now() >= new Date(ctx.cfg.flatten_all_by).getTime()) return startExit("CONFIG");
  const force = await kvGet<string[]>("force_exit");
  if (force?.value?.includes(t.ticker)) return startExit("CONFIG");
  // R-X5 time-stop (recomputed so a shorter max-hold from Karthik applies to open positions)
  const entryDay = t.entryTime ? etDate(new Date(t.entryTime)) : today;
  const sb = sellByForHorizon(ctx.cal, entryDay, t.horizon as Horizon | null, ctx.cfg.max_hold_trading_days, end); // R-X9 INTRADAY → same day 3:45 pm ET
  const sellBy = t.sellBy && new Date(t.sellBy) < sb.at ? new Date(t.sellBy) : sb.at;
  if (!t.sellBy || Math.abs(new Date(t.sellBy).getTime() - sellBy.getTime()) > 60000) await db().update(schema.trades).set({ sellBy }).where(eq(schema.trades.id, t.id));
  if (Date.now() >= sellBy.getTime()) return startExit("TIME");
  // R-X4 adverse news after entry
  const adv = await kvGet<{ at: string; eventId: number }>(`adverse:${t.ticker}`);
  if (adv && t.entryTime && new Date(adv.value.at) > new Date(t.entryTime)) return startExit("NEWS");
  // R-X6 / R-X8 cap drift (uses the current config's limit, so a tighter cap trims existing positions)
  const d = derived(ctx.cfg);
  const weight = (Number(pos.market_value) / equity) * 100;
  if (weight > d.trimTriggerPct) {
    const targetQty = Math.floor((equity * d.trimTargetPct) / 100 / price);
    const sellQty = qty - targetQty;
    if (sellQty >= 1) {
      if (targetQty < 1) return startExit("CONFIG");
      await sellNow(id, t, sellQty, "TRIM", bid, true, log);
      await new Promise((r) => setTimeout(r, 1200));
      // re-protect the remainder with an OCO (stop + target held at the broker)
      try {
        const o = await submitOrder(id, { symbol: t.ticker, qty: String(targetQty), side: "sell", type: "limit", time_in_force: "gtc", order_class: "oco",
          take_profit: { limit_price: (t.targetPrice ?? round2(price * 1.05)).toFixed(2) }, stop_loss: { stop_price: (t.ratchetDone ? Math.max(t.entryPrice!, t.stopPrice ?? 0) : t.stopPrice ?? round2(price * 0.96)).toFixed(2) },
          client_order_id: `${clientBase(t)}-OCO-${Date.now() % 100000}` });
        await saveOrder(id, t.id, o, "oco");
      } catch (e) { log(`${t.id}: OCO re-protect failed: ${(e as Error).message}`); }
      await db().update(schema.trades).set({ trimmed: true, qty: targetQty, notes: { ...(t.notes as object || {}), trim: { at: nowIso(), from: qty, to: targetQty, weight: +weight.toFixed(2), rule: ctx.configVersion > 1 ? "R-X8/R-X6" : "R-X6" } } }).where(eq(schema.trades.id, t.id));
      log(`${t.id}: trimmed ${sellQty} (weight ${weight.toFixed(2)}% > ${d.trimTriggerPct}%)`);
      return true;
    }
  }
  // R-X3 breakeven ratchet
  if (!t.ratchetDone && t.entryPrice && t.stopPct && price >= t.entryPrice * (1 + t.stopPct / 100)) {
    const open = await listOrders(id, { status: "open", nested: "false", symbols: t.ticker });
    const stopLeg = open.find((o) => o.symbol === t.ticker && o.side === "sell" && (o.type === "stop" || o.type === "stop_limit"));
    if (stopLeg) {
      try {
        const ro = await replaceOrder(id, stopLeg.id, { stop_price: t.entryPrice.toFixed(2) });
        await saveOrder(id, t.id, ro, "ratchet_stop");
        await db().update(schema.trades).set({ ratchetDone: true, stopPrice: t.entryPrice }).where(eq(schema.trades.id, t.id));
        log(`${t.id}: R-X3 stop raised to breakeven ${t.entryPrice}`);
      } catch (e) { log(`${t.id}: ratchet failed: ${(e as Error).message}`); }
    }
  }
  // R-X3b trailing stop at the broker: track the peak; at most one upward replacement per minute
  if (t.entryPrice && t.stopPct) {
    const peak = Math.max(t.peakPrice ?? t.entryPrice, price);
    if (peak > (t.peakPrice ?? 0) + 1e-9) await db().update(schema.trades).set({ peakPrice: peak }).where(eq(schema.trades.id, t.id));
    const curStop = t.stopPrice ?? 0;
    const next = trailStop({ entry: t.entryPrice, stopPct: t.stopPct, peak, currentStop: curStop, ratchetDone: !!t.ratchetDone });
    const due = !t.trailUpdatedAt || Date.now() - new Date(t.trailUpdatedAt).getTime() >= 60_000;
    if (next !== null && due && next < price) {
      const open = await listOrders(id, { status: "open", nested: "false", symbols: t.ticker });
      const stopLeg = open.find((o) => o.symbol === t.ticker && o.side === "sell" && (o.type === "stop" || o.type === "stop_limit"));
      if (stopLeg && Number(stopLeg.stop_price) < next) {
        try {
          const o = await replaceOrder(id, stopLeg.id, { stop_price: next.toFixed(2) });
          await saveOrder(id, t.id, o, "trail_stop");
          await db().update(schema.trades).set({ stopPrice: next, trailCount: (t.trailCount ?? 0) + 1, trailUpdatedAt: new Date() }).where(eq(schema.trades.id, t.id));
          await audit("system", "trail_stop", { tradeId: t.id, from: Number(stopLeg.stop_price), to: next, peak, replaced: stopLeg.id, newOrder: o.id });
          log(`${t.id}: R-X3b trailing stop ${stopLeg.stop_price} → ${next} (peak ${peak})`);
        } catch (e) { log(`${t.id}: trailing stop replace failed: ${(e as Error).message}`); }
      }
    }
  }
  return false;
}

async function finalizeClose(id: BookId, t: Trade, snaps: Record<string, { price: number | null }>, log: Log) {
  if (!t.entryTime) { await db().update(schema.trades).set({ status: "entry_cancelled" }).where(eq(schema.trades.id, t.id)); return; }
  const after = new Date(new Date(t.entryTime).getTime() - 60000).toISOString();
  const orders = await listOrders(id, { status: "closed", symbols: t.ticker, after, nested: "true" });
  const flat: Order[] = [];
  for (const o of orders) { flat.push(o); for (const l of o.legs || []) flat.push(l); }
  const sells = flat.filter((o) => o.side === "sell" && Number(o.filled_qty) > 0 && o.symbol === t.ticker);
  for (const o of sells) await saveOrder(id, t.id, o, o.client_order_id?.includes("-EXIT-") ? "exit" : (o.type === "stop" ? "stop_leg" : o.type === "limit" && !o.client_order_id?.startsWith("ANC-") ? "tp_leg" : "exit"));
  const fq = sells.reduce((s, o) => s + Number(o.filled_qty), 0);
  const exitPrice = fq ? sells.reduce((s, o) => s + Number(o.filled_qty) * Number(o.filled_avg_price), 0) / fq : (snaps[t.ticker]?.price ?? t.entryPrice!);
  const lastFill = sells.map((o) => o.filled_at).filter(Boolean).sort().pop();
  const final = sells.sort((a, b) => String(a.filled_at).localeCompare(String(b.filled_at))).pop();
  let rule = "R-X5";
  if (final) {
    const m = final.client_order_id?.match(/-EXIT-([A-Z]+)/);
    if (m) rule = EXIT_RULE[m[1]] ?? "R-X5";
    else if (final.type === "stop" || final.type === "stop_limit") rule = (t.trailCount ?? 0) > 0 ? "R-X1 (trailing stop, R-X3b)" : t.ratchetDone ? "R-X1 (breakeven stop, R-X3)" : "R-X1";
    else if (final.type === "limit") rule = "R-X2";
  }
  const entryCost = t.entryPrice! * (fq || Number(t.qty));
  const pnlUsd = fq ? sells.reduce((s, o) => s + Number(o.filled_qty) * (Number(o.filled_avg_price) - t.entryPrice!), 0) : 0;
  const pnlPct = (exitPrice / t.entryPrice! - 1) * 100;
  let spyExit = snaps.SPY?.price ?? null; let secExit = snaps[t.sectorEtf || "SPY"]?.price ?? null;
  if (spyExit === null) { try { const s = await snapshots(["SPY", t.sectorEtf || "SPY"]); spyExit = s.SPY?.price ?? null; secExit = s[t.sectorEtf || "SPY"]?.price ?? null; } catch { /* ignore */ } }
  const spyReturn = t.spyEntry && spyExit ? (spyExit / t.spyEntry - 1) * 100 : null;
  const sectorReturn = t.sectorEntry && secExit ? (secExit / t.sectorEntry - 1) * 100 : null;
  const bench = t.sectorEtf && t.sectorEtf !== "SPY" && sectorReturn !== null ? sectorReturn : spyReturn;
  const excess = bench !== null ? pnlPct - bench : pnlPct;
  await db().update(schema.trades).set({
    status: "closed", exitTime: lastFill ? new Date(lastFill) : new Date(), exitPrice: round2(exitPrice), exitRule: rule,
    pnlUsd: round2(pnlUsd), pnlPct: +pnlPct.toFixed(3), spyExit, spyReturn: spyReturn !== null ? +spyReturn.toFixed(3) : null,
    sectorExit: secExit, sectorReturn: sectorReturn !== null ? +sectorReturn.toFixed(3) : null, excess: +excess.toFixed(3),
    verdict: excess > 0 ? "right" : "wrong",
  }).where(eq(schema.trades.id, t.id));
  void entryCost;
  log(`${t.id}: CLOSED ${t.ticker} ${pnlPct.toFixed(2)}% (${rule}), excess ${excess.toFixed(2)}%`);
  await safeAudit({
    actor: "broker", eventType: "order_filled", entityType: "trade", entityId: t.id,
    summary: `${id} exit filled ${fq || t.qty} ${t.ticker} @ ${round2(exitPrice).toFixed(2)} (${rule}) P&L ${pnlPct.toFixed(2)}%`,
    payload: { book: id, ticker: t.ticker, side: "sell", filledQty: fq, avgPrice: round2(exitPrice), rule, pnlUsd: round2(pnlUsd), pnlPct: +pnlPct.toFixed(3), excess: +excess.toFixed(3) },
  });
}

export { etToUtc };
