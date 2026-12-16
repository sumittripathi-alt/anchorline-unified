// §12 integration test — PRACTICE paper account ONLY. Never touches PILOT except read-only before/after counts.
//   npm run integration
// Places ONE 1-share limit BUY bracket far below market (cannot fill), verifies the client_order_id round-trip and
// the duplicate-id path the engine relies on, verifies account-config enforcement (paper guard, margin 1×, no
// shorting — a naked short is attempted and must be rejected), then cancels and confirms nothing is left behind.
// Client ids use the prefix "ANCIT-" so the trading engine (which only knows "ANC-X-T###") never matches them.
import { config as loadEnv } from "dotenv";
loadEnv({ path: ".env.local" });

type Check = { name: string; ok: boolean; detail: string };

async function main() {
  const { env, PAPER_URL } = await import("../lib/env");
  const A = await import("../lib/alpaca/client");
  const { snapshots } = await import("../lib/alpaca/data");
  const { audit, kvSet } = await import("../lib/store");

  const BOOK = "X" as const; // hard-coded. There is no flag to change it.
  const checks: Check[] = [];
  const add = (name: string, ok: boolean, detail: string) => { checks.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name} — ${detail}`); };
  const last4 = (s: string) => "…" + s.slice(-4);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const opened: string[] = []; // every order id this script created, cancelled in finally

  // ---------- 0. hard pre-flight guards ----------
  if (env("ALPACA_TRADING_BASE_URL", PAPER_URL).replace(/\/$/, "") !== PAPER_URL) throw new Error("ALPACA_TRADING_BASE_URL is not the paper URL — refusing.");
  if (!env("ALPACA_PRACTICE_KEY_ID") || env("ALPACA_PRACTICE_KEY_ID") === env("ALPACA_PILOT_KEY_ID")) throw new Error("PRACTICE key missing or identical to PILOT key — refusing.");
  const [accX, accP] = await Promise.all([A.getAccount("X"), A.getAccount("P")]);
  if (accX.account_number === accP.account_number) throw new Error("PRACTICE and PILOT resolve to the same Alpaca account — refusing.");
  add("Accounts distinct", true, `PRACTICE ${last4(accX.account_number)} ≠ PILOT ${last4(accP.account_number)}`);

  // PILOT baseline — read-only
  const [pOrders0, pPos0] = await Promise.all([A.listOrders("P", { status: "all", limit: "50" }), A.getPositions("P")]);
  const [xPos0, xOpen0] = await Promise.all([A.getPositions(BOOK), A.listOrders(BOOK, { status: "open", nested: "false" })]);
  console.log(`baseline: PILOT orders=${pOrders0.length} positions=${pPos0.length}; PRACTICE positions=${xPos0.length} open orders=${xOpen0.length}`);

  const SYMBOL = "F";
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const clientId = `ANCIT-${BOOK}-${stamp}`;

  try {
    // ---------- 1. paper guard (no network: guard throws before any request) ----------
    const saved = process.env.ALPACA_TRADING_BASE_URL;
    process.env.ALPACA_TRADING_BASE_URL = "https://api.alpaca.markets";
    let guardThrew = false; let submitThrew = false;
    try { A.paperGuard(); } catch { guardThrew = true; }
    try { await A.submitOrder(BOOK, { symbol: SYMBOL, qty: "1", side: "buy", type: "limit", limit_price: "0.01", time_in_force: "day" }); } catch (e) { submitThrew = /PAPER GUARD/.test((e as Error).message); }
    process.env.ALPACA_TRADING_BASE_URL = saved;
    add("R-01 paper guard", guardThrew && submitThrew, "live base URL → guard throws and submitOrder refuses before any request");

    // ---------- 2. account-config enforcement ----------
    const enf = await A.enforceAccountConfig(BOOK);
    const cfgNow = await A.trading<{ max_margin_multiplier?: string; no_shorting?: boolean }>(BOOK, "/v2/account/configurations");
    const acct = await A.getAccount(BOOK);
    add("Q-07 account config", enf.ok && String(cfgNow.max_margin_multiplier) === "1" && cfgNow.no_shorting === true,
      `configurations: max_margin_multiplier=${cfgNow.max_margin_multiplier}, no_shorting=${cfgNow.no_shorting}; account multiplier=${acct.multiplier}, shorting_enabled=${acct.shorting_enabled}`);

    // ---------- 3. far-from-market bracket ----------
    const snap = (await snapshots([SYMBOL]))[SYMBOL];
    const px = snap?.price ?? snap?.prevClose;
    if (!px) throw new Error(`no price for ${SYMBOL}`);
    const limit = round2(px * 0.5);
    const stop = round2(limit * 0.95);
    const target = round2(limit * 1.1);
    const body = {
      symbol: SYMBOL, qty: "1", side: "buy", type: "limit", limit_price: limit.toFixed(2), time_in_force: "gtc",
      order_class: "bracket", take_profit: { limit_price: target.toFixed(2) }, stop_loss: { stop_price: stop.toFixed(2) }, client_order_id: clientId,
    };
    const o = await A.submitOrder(BOOK, body);
    opened.push(o.id);
    const legs = o.legs || [];
    add("Bracket accepted", o.order_class === "bracket" && legs.length === 2 && !["filled", "partially_filled", "rejected"].includes(o.status),
      `BUY 1 ${SYMBOL} @ ≤$${limit} (last $${px}), stop $${stop}, target $${target}; status=${o.status}; legs=${legs.map((l) => `${l.type}:${l.status}`).join(", ")}; alpaca id …${o.id.slice(-6)}`);
    add("Far from market", limit <= px * 0.55, `limit is ${((1 - limit / px) * 100).toFixed(0)}% below last trade — cannot fill`);

    // ---------- 4. client_order_id round-trip ----------
    const byClient = await A.getOrderByClientId(BOOK, clientId);
    const byId = await A.getOrder(BOOK, o.id);
    const openList = await A.listOrders(BOOK, { status: "open", nested: "true" });
    add("client_order_id round-trip", o.client_order_id === clientId && byClient?.id === o.id && byId.client_order_id === clientId && openList.some((x) => x.id === o.id && x.client_order_id === clientId),
      `submit → ${o.client_order_id}; by_client_order_id → …${byClient?.id.slice(-6)}; by id → ${byId.client_order_id}; in open list`);

    // ---------- 5. duplicate client id (the engine's retry-safety path) ----------
    let dupStatus: number | string = "accepted?!";
    try {
      const dup = await A.submitOrder(BOOK, body);
      opened.push(dup.id);
    } catch (e) { dupStatus = e instanceof A.AlpacaError ? e.status : (e as Error).message; }
    const recovered = await A.getOrderByClientId(BOOK, clientId);
    add("Duplicate client id refused", dupStatus !== "accepted?!" && recovered?.id === o.id,
      `resubmit → HTTP ${dupStatus}; engine recovery lookup returns the original order …${recovered?.id.slice(-6)}`);

    // ---------- 6. no-shorting enforced by the broker ----------
    let shortResult = "accepted";
    try {
      const s = await A.submitOrder(BOOK, { symbol: SYMBOL, qty: "1", side: "sell", type: "limit", limit_price: round2(px * 2).toFixed(2), time_in_force: "day", client_order_id: `${clientId}-SHORT` });
      opened.push(s.id);
    } catch (e) { shortResult = e instanceof A.AlpacaError ? `HTTP ${e.status}: ${(JSON.parse(e.body || "{}").message ?? e.body).toString().slice(0, 80)}` : (e as Error).message; }
    add("Naked short rejected", shortResult !== "accepted", `SELL 1 ${SYMBOL} with no position → ${shortResult}`);

    // ---------- 7. cancel and confirm ----------
    const cancelled = await A.cancelOrder(BOOK, o.id);
    let final = await A.getOrder(BOOK, o.id);
    for (let i = 0; i < 10 && final.status !== "canceled"; i++) { await new Promise((r) => setTimeout(r, 1000)); final = await A.getOrder(BOOK, o.id); }
    const legStates = (final.legs || []).map((l) => l.status);
    add("Cancel", cancelled && final.status === "canceled" && legStates.every((s) => s === "canceled") && Number(final.filled_qty) === 0,
      `parent ${final.status}, legs ${legStates.join("/")}, filled ${final.filled_qty}`);
  } finally {
    for (const id of opened) { try { await A.cancelOrder(BOOK, id); } catch { /* best effort */ } }
  }

  // ---------- 8. nothing left behind; PILOT untouched ----------
  const [xPos1, xOpen1, pOrders1, pPos1] = await Promise.all([
    A.getPositions(BOOK), A.listOrders(BOOK, { status: "open", nested: "false" }), A.listOrders("P", { status: "all", limit: "50" }), A.getPositions("P"),
  ]);
  add("PRACTICE left clean", !xOpen1.some((x) => x.client_order_id.startsWith("ANCIT-")) && xPos1.length === xPos0.length && !xPos1.some((p) => p.symbol === SYMBOL && !xPos0.some((q) => q.symbol === SYMBOL)),
    `open test orders=${xOpen1.filter((x) => x.client_order_id.startsWith("ANCIT-")).length}, positions ${xPos0.length}→${xPos1.length}`);
  add("PILOT untouched", pOrders1.length === pOrders0.length && pPos1.length === pPos0.length, `orders ${pOrders0.length}→${pOrders1.length}, positions ${pPos0.length}→${pPos1.length}`);

  const passed = checks.filter((c) => c.ok).length;
  const result = { at: new Date().toISOString(), book: BOOK, account: last4(accX.account_number), clientId, passed, total: checks.length, checks };
  await kvSet("integration:X", result);
  await audit("integration", "integration_test_practice", result);
  console.log(`\n${passed}/${checks.length} passed`);
  process.exit(passed === checks.length ? 0 : 2);
}

main().catch((e) => { console.error("ABORTED:", (e as Error).message); process.exit(1); });
