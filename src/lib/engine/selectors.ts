/** Read-only derived views over the exchange state. */
import { crossingMakers, displayPrice, outcomePrice, quote, remaining, restingIds, yesPrice } from "./book";
import type { ExchangeState, Journal, Order, Outcome, Position, Side } from "./types";

export interface PositionView {
  marketId: string;
  outcome: Outcome;
  shares: number;
  reserved: number;
  avgPrice: number;
  cost: number;
  markPrice: number;
  value: number;
  unrealized: number;
  realized: number;
}

/** Open positions marked at the displayed price (midpoint, or last trade when the spread is wide). */
export function userPositions(state: ExchangeState, userId: string): PositionView[] {
  const out: PositionView[] = [];
  for (const p of Object.values(state.positions) as Position[]) {
    if (p.userId !== userId) continue;
    const m = state.markets[p.marketId];
    if (!m) continue;
    for (const outcome of ["YES", "NO"] as const) {
      const h = p[outcome];
      if (h.shares === 0) continue;
      const mark = outcomePrice(displayPrice(state, m), outcome);
      const value = Math.round(h.shares * mark);
      out.push({
        marketId: p.marketId,
        outcome,
        shares: h.shares,
        reserved: h.reserved,
        avgPrice: h.cost / h.shares,
        cost: h.cost,
        markPrice: mark,
        value,
        unrealized: value - h.cost,
        realized: h.realized,
      });
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

export function realizedPnl(state: ExchangeState, userId: string): number {
  let r = 0;
  for (const p of Object.values(state.positions)) if (p.userId === userId) r += p.YES.realized + p.NO.realized;
  return r;
}

export function openOrders(state: ExchangeState, userId: string, marketId?: string): Order[] {
  const out: Order[] = [];
  for (const m of Object.values(state.markets)) {
    if (marketId && m.id !== marketId) continue;
    for (const id of restingIds(m)) if (state.orders[id].userId === userId) out.push(state.orders[id]);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** Finished orders (filled, partially filled then cancelled, or cancelled), newest first. */
export function orderHistory(state: ExchangeState, userId: string, marketId?: string): Order[] {
  return Object.values(state.orders)
    .filter((o) => o.userId === userId && (!marketId || o.marketId === marketId) && (o.status === "FILLED" || o.status === "CANCELLED" || o.filled > 0))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export interface PortfolioSummary {
  available: number;
  reserved: number;
  positionsValue: number;
  equity: number;
  unrealized: number;
  realized: number;
}

export function portfolioSummary(state: ExchangeState, userId: string): PortfolioSummary {
  const a = state.accounts[userId] ?? { available: 0, reserved: 0 };
  const pos = userPositions(state, userId);
  const positionsValue = pos.reduce((s, p) => s + p.value, 0);
  return {
    available: a.available,
    reserved: a.reserved,
    positionsValue,
    equity: a.available + a.reserved + positionsValue,
    unrealized: pos.reduce((s, p) => s + p.unrealized, 0),
    realized: realizedPnl(state, userId),
  };
}

export function marketStats(state: ExchangeState, marketId: string, now = Date.now()) {
  const m = state.markets[marketId];
  const q = quote(state, m);
  const price = displayPrice(state, m);
  const first = m.history.find((h) => h.t >= now - 24 * 3600_000) ?? m.history[0];
  return { ...q, price, change: first ? price - first.p : 0 };
}

/** Notional (cents) resting within `band` cents of the YES mid, counting each order once. */
export function liquidity(state: ExchangeState, marketId: string, band = 10): number {
  const m = state.markets[marketId];
  const q = quote(state, m);
  const ref = q.mid ?? m.lastPrice ?? m.fairValue;
  let total = 0;
  for (const id of restingIds(m)) {
    const o = state.orders[id];
    if (Math.abs(yesPrice(o) - ref) <= band) total += o.price * remaining(o);
  }
  return total;
}

/**
 * For a market order: walk both books as the engine would and return the worst
 * price needed to fill `quantity`, plus how much is fillable. Stops at the
 * trader's own orders (self-trade prevention would stop there too).
 */
export function marketableLimit(
  state: ExchangeState,
  marketId: string,
  userId: string,
  side: Side,
  outcome: Outcome,
  quantity: number,
): { limit: number; fillable: number; notional: number } | null {
  const m = state.markets[marketId];
  let left = quantity;
  let worst: number | null = null;
  let notional = 0;
  const limit = side === "BUY" ? 99 : 1;
  for (const { maker, takerPrice } of crossingMakers(state, m, { side, outcome, price: limit })) {
    if (left <= 0) break;
    if (maker.userId === userId) break;
    const q = Math.min(left, remaining(maker));
    worst = takerPrice;
    notional += q * takerPrice;
    left -= q;
  }
  if (worst === null) return null;
  return { limit: worst, fillable: quantity - left, notional };
}

/** Preview of an order's immediate fills without changing anything. */
export function previewFill(state: ExchangeState, marketId: string, userId: string, side: Side, outcome: Outcome, price: number, quantity: number) {
  const m = state.markets[marketId];
  let left = quantity;
  let notional = 0;
  for (const { maker, takerPrice } of crossingMakers(state, m, { side, outcome, price })) {
    if (left <= 0 || maker.userId === userId) break;
    const q = Math.min(left, remaining(maker));
    notional += q * takerPrice;
    left -= q;
  }
  const filled = quantity - left;
  return { filled, avg: filled ? notional / filled : null, notional };
}

/** Sum of every user's cash plus all market collateral (equals simulated USDC issued). */
export function totalMoney(state: ExchangeState): number {
  let total = 0;
  for (const a of Object.values(state.accounts)) total += a.available + a.reserved;
  for (const m of Object.values(state.markets)) total += m.collateral;
  return total;
}

/** Journals touching a user's cash, newest first, with the running balance after each. */
export function userLedger(state: ExchangeState, userId: string, limit = 200) {
  const avail = `user:${userId}:available`;
  const res = `user:${userId}:reserved`;
  let a = state.openingBalances[avail] ?? 0;
  let r = state.openingBalances[res] ?? 0;
  const rows: { journal: Journal; available: number; reserved: number; dAvailable: number; dReserved: number }[] = [];
  for (const j of state.journal) {
    let da = 0;
    let dr = 0;
    for (const l of j.lines) {
      if (l.account === avail) da += l.amount;
      else if (l.account === res) dr += l.amount;
    }
    if (da === 0 && dr === 0) continue;
    a += da;
    r += dr;
    rows.push({ journal: j, available: a, reserved: r, dAvailable: da, dReserved: dr });
  }
  return rows.reverse().slice(0, limit);
}

export { outcomePrice };
