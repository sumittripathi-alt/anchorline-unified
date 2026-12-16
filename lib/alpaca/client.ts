// Alpaca PAPER client. Q-01: the trading base URL is hard-pinned to paper; the guard runs before every call.
import { DATA_URL, PAPER_URL, env, secretEnv } from "../env";
import { BOOK_KEY_ENV } from "../rules/gates";

export type BookId = "X" | "P";

export function paperGuard() {
  const configured = env("ALPACA_TRADING_BASE_URL", PAPER_URL).replace(/\/$/, "");
  if (configured !== PAPER_URL) {
    throw new Error(`R-01 PAPER GUARD: ALPACA_TRADING_BASE_URL is "${configured}", expected ${PAPER_URL}. Halting.`);
  }
  return PAPER_URL;
}

export function bookKeys(book: BookId) {
  const [idVar, secretVar] = BOOK_KEY_ENV[book];
  const id = secretEnv(idVar);
  const secret = secretEnv(secretVar);
  if (!id || !secret) throw new Error(`Alpaca keys missing for book ${book}`);
  return { id, secret };
}

function headers(book: BookId) {
  const k = bookKeys(book);
  return { "APCA-API-KEY-ID": k.id, "APCA-API-SECRET-KEY": k.secret, "Content-Type": "application/json" };
}

export class AlpacaError extends Error {
  constructor(public status: number, public body: string, public path: string) {
    super(`Alpaca ${status} ${path}: ${body.slice(0, 300)}`);
  }
}

async function call<T>(base: string, book: BookId, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(base + path, {
    ...init,
    headers: { ...headers(book), ...(init.headers || {}) },
    cache: "no-store",
    signal: init.signal ?? AbortSignal.timeout(12000),
  });
  const text = await res.text();
  if (!res.ok) throw new AlpacaError(res.status, text, path);
  return (text ? JSON.parse(text) : null) as T;
}

/** Trading API (paper only). */
export function trading<T>(book: BookId, path: string, init: RequestInit = {}) {
  const base = paperGuard();
  return call<T>(base, book, path, init);
}

/** Market data API (read-only). Uses the practice keys by default; any key works for data. */
export function data<T>(path: string, book: BookId = "X") {
  let b: BookId = book;
  try { bookKeys(b); } catch { b = b === "X" ? "P" : "X"; }
  return call<T>(env("ALPACA_DATA_BASE_URL", DATA_URL).replace(/\/$/, ""), b, path);
}

// ---------- typed helpers ----------
export type Account = {
  account_number: string; status: string; cash: string; equity: string; last_equity: string;
  buying_power: string; long_market_value: string; multiplier: string; shorting_enabled: boolean;
  trading_blocked: boolean; account_blocked: boolean;
};
export type Position = {
  symbol: string; qty: string; qty_available: string; avg_entry_price: string; market_value: string;
  current_price: string; unrealized_pl: string; unrealized_plpc: string; side: string; lastday_price: string;
};
export type Order = {
  id: string; client_order_id: string; symbol: string; side: string; type: string; status: string;
  qty: string; filled_qty: string; filled_avg_price: string | null; limit_price: string | null; stop_price: string | null;
  order_class: string; submitted_at: string; filled_at: string | null; legs?: Order[] | null; created_at: string;
  canceled_at: string | null; time_in_force: string;
};

export const getAccount = (book: BookId) => trading<Account>(book, "/v2/account");
export const getPositions = (book: BookId) => trading<Position[]>(book, "/v2/positions");
export const getClock = (book: BookId = "X") => trading<{ timestamp: string; is_open: boolean; next_open: string; next_close: string }>(book, "/v2/clock");

export async function listOrders(book: BookId, params: Record<string, string> = {}) {
  const q = new URLSearchParams({ status: "all", limit: "500", nested: "true", direction: "desc", ...params });
  return trading<Order[]>(book, `/v2/orders?${q}`);
}
export async function getOrderByClientId(book: BookId, clientId: string) {
  try {
    return await trading<Order>(book, `/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(clientId)}`);
  } catch (e) {
    if (e instanceof AlpacaError && e.status === 404) return null;
    throw e;
  }
}
export const getOrder = (book: BookId, id: string) => trading<Order>(book, `/v2/orders/${id}?nested=true`);
export async function cancelOrder(book: BookId, id: string) {
  try { await trading(book, `/v2/orders/${id}`, { method: "DELETE" }); return true; }
  catch (e) { if (e instanceof AlpacaError && (e.status === 422 || e.status === 404)) return false; throw e; }
}
export const submitOrder = (book: BookId, body: Record<string, unknown>) => {
  paperGuard();
  return trading<Order>(book, "/v2/orders", { method: "POST", body: JSON.stringify(body) });
};
export const replaceOrder = (book: BookId, id: string, body: Record<string, unknown>) =>
  trading<Order>(book, `/v2/orders/${id}`, { method: "PATCH", body: JSON.stringify(body) });

/** Q-07: enforce no margin + no shorting, then verify. */
export async function enforceAccountConfig(book: BookId): Promise<{ ok: boolean; detail: string }> {
  type Cfg = { max_margin_multiplier?: string; no_shorting?: boolean };
  let cfg = await trading<Cfg>(book, "/v2/account/configurations");
  if (String(cfg.max_margin_multiplier) !== "1" || cfg.no_shorting !== true) {
    cfg = await trading<Cfg>(book, "/v2/account/configurations", {
      method: "PATCH", body: JSON.stringify({ max_margin_multiplier: "1", no_shorting: true }),
    });
  }
  const ok = String(cfg.max_margin_multiplier) === "1" && cfg.no_shorting === true;
  return { ok, detail: `max_margin_multiplier=${cfg.max_margin_multiplier}, no_shorting=${cfg.no_shorting}` };
}
