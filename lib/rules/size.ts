// §5.6 sizing + R-03 cash floor shrink. Pure.

export function sharesFor(equity: number, sizePct: number, ask: number) {
  if (!ask || ask <= 0) return 0;
  return Math.floor((equity * sizePct) / 100 / ask);
}

export function stopPct(atr: number | null, price: number, mult: number, minPct: number, maxPct: number) {
  if (!atr || !price) return maxPct;
  const raw = ((mult * atr) / price) * 100;
  return Math.min(maxPct, Math.max(minPct, raw));
}

/**
 * R-03: cash after the order (including open buy orders) must stay ≥ floor% of equity.
 * If not, shrink the order to fit when the result is still ≥ 3% of equity; otherwise reject.
 */
export function applyCashFloor(o: { equity: number; cash: number; openBuyNotional: number; orderNotional: number; floorPct: number; price: number }) {
  const floor = (o.equity * o.floorPct) / 100;
  const available = o.cash - o.openBuyNotional - floor;
  if (o.orderNotional <= available) return { ok: true as const, notional: o.orderNotional, shares: Math.floor(o.orderNotional / o.price), shrunk: false };
  const minNotional = o.equity * 0.03;
  if (available >= minNotional) {
    const shares = Math.floor(available / o.price);
    return { ok: true as const, notional: shares * o.price, shares, shrunk: true };
  }
  return { ok: false as const, notional: 0, shares: 0, shrunk: false, reason: `cash after order would breach the ${o.floorPct}% floor (available above floor $${Math.max(0, available).toFixed(0)} < 3% of equity)` };
}

export const round2 = (x: number) => Math.round(x * 100) / 100;

export function bracketPrices(entry: number, stopPctV: number, takeProfitR: number) {
  const stop = round2(entry * (1 - stopPctV / 100));
  const target = round2(entry * (1 + (takeProfitR * stopPctV) / 100));
  return { stop, target };
}
