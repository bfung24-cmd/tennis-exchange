/**
 * Order entry and matching.
 *
 * All functions mutate the state they are given (a plain object in tests, an
 * Immer draft in the app). They are only called through `execute()` in
 * commands.ts, which makes each command atomic and sequenced.
 *
 * Rules:
 *  - Price-time priority across BOTH books (see crossingMakers in book.ts).
 *  - Execution at the resting (maker) order's price; the taker gets any
 *    price improvement back immediately.
 *  - Partial fills: remainder rests (GTC) or is cancelled (IOC).
 *  - Self-trade prevention, cancel-newest: an order never fills against the
 *    same user's resting order; its remainder is cancelled instead.
 *  - No naked shorting: SELL requires owned, unreserved contracts. To bet
 *    against a player, buy the other contract.
 */
import {
  MAX_PRICE,
  MAX_QUANTITY,
  MIN_PRICE,
  PAYOUT,
  crossingMakers,
  insertOrder,
  isBid,
  remaining,
  removeFromBook,
  restingIds,
} from "./book";
import {
  EngineInvariantError,
  MAX_TRADES,
  account,
  appendCapped,
  acct,
  addShares,
  logActivity,
  nextId,
  nextSeq,
  position,
  post,
  removeShares,
} from "./ledger";
import type { ExchangeState, JournalLine, Market, MatchType, Order, PlaceOrderInput, Result, Trade } from "./types";

const MAX_HISTORY = 600;

export interface PlaceOrderResult {
  order: Order;
  trades: Trade[];
  /** True when this clientOrderId was already processed: nothing was executed again. */
  duplicate: boolean;
}

const validPrice = (p: unknown) => Number.isInteger(p) && (p as number) >= MIN_PRICE && (p as number) <= MAX_PRICE;
const validQty = (q: unknown) => Number.isInteger(q) && (q as number) >= 1 && (q as number) <= MAX_QUANTITY;

export function validateOrder(state: ExchangeState, input: PlaceOrderInput): string | null {
  const m = state.markets[input.marketId];
  if (!m) return "Market not found.";
  if (m.status !== "OPEN") return "This market is not open for trading.";
  if (!state.users[input.userId]) return "Unknown trader.";
  if (input.side !== "BUY" && input.side !== "SELL") return "Side must be BUY or SELL.";
  if (input.outcome !== "YES" && input.outcome !== "NO") return "Outcome must be YES or NO.";
  if (input.tif !== undefined && input.tif !== "GTC" && input.tif !== "IOC") return "Time in force must be GTC or IOC.";
  if (!validPrice(input.price)) return `Price must be a whole number of cents from ${MIN_PRICE}¢ to ${MAX_PRICE}¢ ($0.01 to $0.99).`;
  if (!validQty(input.quantity)) return `Quantity must be a whole number from 1 to ${MAX_QUANTITY.toLocaleString()}.`;
  if (input.side === "BUY") {
    const cost = input.price * input.quantity;
    const available = state.accounts[input.userId]?.available ?? 0;
    if (cost > available) return `Insufficient available balance: this order needs $${(cost / 100).toFixed(2)}, you have $${(available / 100).toFixed(2)}.`;
  } else {
    const h = state.positions[`${input.userId}:${input.marketId}`]?.[input.outcome];
    const free = h ? h.shares - h.reserved : 0;
    if (input.quantity > free)
      return `You can sell at most ${free} ${input.outcome} contracts. To bet against this outcome, buy the other contract instead.`;
  }
  return null;
}

export function placeOrder(state: ExchangeState, input: PlaceOrderInput, now: number): Result<PlaceOrderResult> {
  // Idempotency: the same client order id is never executed twice.
  if (input.clientOrderId) {
    const existing = state.clientOrderIndex[`${input.userId}:${input.clientOrderId}`];
    if (existing && state.orders[existing]) return { ok: true, value: { order: state.orders[existing], trades: [], duplicate: true } };
  }
  const error = validateOrder(state, input);
  if (error) return { ok: false, error };
  const m = state.markets[input.marketId];
  const tif = input.tif ?? "GTC";

  const id = nextId(state, "ord");
  const order: Order = {
    id,
    seq: state.seq,
    clientOrderId: input.clientOrderId,
    marketId: input.marketId,
    userId: input.userId,
    side: input.side,
    outcome: input.outcome,
    price: input.price,
    quantity: input.quantity,
    filled: 0,
    filledNotional: 0,
    tif,
    status: "OPEN",
    revisions: 0,
    createdAt: now,
    updatedAt: now,
  };
  state.orders[id] = order;
  if (input.clientOrderId) state.clientOrderIndex[`${input.userId}:${input.clientOrderId}`] = id;

  // 1. Reserve collateral: cash at the limit price for buys, contracts for sells.
  if (order.side === "BUY") {
    post(state, { t: now, type: "RESERVE", marketId: m.id, orderId: id, memo: "Order placed" }, [
      { account: acct.available(order.userId), amount: -order.price * order.quantity },
      { account: acct.reserved(order.userId), amount: order.price * order.quantity },
    ]);
  } else {
    position(state, order.userId, m.id)[order.outcome].reserved += order.quantity;
  }
  logActivity(state, {
    userId: order.userId,
    kind: "ORDER",
    marketId: m.id,
    orderId: id,
    side: order.side,
    outcome: order.outcome,
    price: order.price,
    quantity: order.quantity,
    cashDelta: 0,
    note: tif === "IOC" ? "Fill now or cancel" : undefined,
    timestamp: now,
  });

  // 2. Match, 3. rest or cancel the remainder.
  const trades = matchIncoming(state, m, order, now);
  if (remaining(order) > 0 && order.status !== "CANCELLED") {
    if (tif === "IOC") cancelRemainder(state, order, now, "Unfilled remainder of fill-or-cancel order");
    else insertOrder(state, m, order);
  }
  return { ok: true, value: { order, trades, duplicate: false } };
}

function matchIncoming(state: ExchangeState, m: Market, taker: Order, now: number): Trade[] {
  const trades: Trade[] = [];
  for (const { maker, takerPrice } of crossingMakers(state, m, taker)) {
    if (remaining(taker) === 0) break;
    if (maker.userId === taker.userId) {
      cancelRemainder(state, taker, now, "Cancelled: would have traded with your own resting order");
      break;
    }
    if ((maker.status !== "OPEN" && maker.status !== "PARTIAL") || remaining(maker) <= 0) {
      throw new EngineInvariantError(`Resting order ${maker.id} is not executable (${maker.status})`);
    }
    const qty = Math.min(remaining(taker), remaining(maker));
    trades.push(fill(state, m, taker, maker, qty, takerPrice, now));
    if (remaining(maker) === 0) removeFromBook(m, maker);
  }
  return trades;
}

/** Cash lines and holdings update for one side of a fill. `px` is in the party's outcome terms. */
function settleParty(state: ExchangeState, o: Order, qty: number, px: number, now: number, lines: JournalLine[]): void {
  const h = position(state, o.userId, o.marketId)[o.outcome];
  if (o.side === "BUY") {
    // Pay from the reservation; refund the difference to the limit (price improvement).
    lines.push({ account: acct.reserved(o.userId), amount: -o.price * qty });
    lines.push({ account: acct.available(o.userId), amount: (o.price - px) * qty });
    addShares(h, qty, px);
  } else {
    h.reserved -= qty;
    removeShares(h, qty, px);
    lines.push({ account: acct.available(o.userId), amount: px * qty });
  }
  o.filled += qty;
  o.filledNotional += px * qty;
  o.status = o.filled === o.quantity ? "FILLED" : "PARTIAL";
  o.updatedAt = now;
  logActivity(state, {
    userId: o.userId,
    kind: "FILL",
    marketId: o.marketId,
    orderId: o.id,
    side: o.side,
    outcome: o.outcome,
    price: px,
    quantity: qty,
    cashDelta: o.side === "BUY" ? -px * qty : px * qty,
    timestamp: now,
  });
}

function fill(state: ExchangeState, m: Market, taker: Order, maker: Order, qty: number, takerPrice: number, now: number): Trade {
  const makerPrice = maker.price;
  let type: MatchType = "TRANSFER";
  if (taker.outcome !== maker.outcome) type = taker.side === "BUY" ? "MINT" : "MERGE";
  if (type !== "TRANSFER" && takerPrice + makerPrice !== PAYOUT) throw new EngineInvariantError("Complementary prices must sum to $1");
  if (type === "TRANSFER" && takerPrice !== makerPrice) throw new EngineInvariantError("Transfer must execute at the maker price");

  const lines: JournalLine[] = [];
  settleParty(state, taker, qty, takerPrice, now, lines);
  settleParty(state, maker, qty, makerPrice, now, lines);
  if (type === "MINT") {
    lines.push({ account: acct.collateral(m.id), amount: PAYOUT * qty });
    m.pairs += qty;
  } else if (type === "MERGE") {
    lines.push({ account: acct.collateral(m.id), amount: -PAYOUT * qty });
    m.pairs -= qty;
  }

  const seq = nextSeq(state);
  const yesPrice = taker.outcome === "YES" ? takerPrice : PAYOUT - takerPrice;
  const trade: Trade = {
    id: `trd_${seq.toString(36)}`,
    seq,
    marketId: m.id,
    type,
    quantity: qty,
    takerOrderId: taker.id,
    makerOrderId: maker.id,
    takerUserId: taker.userId,
    makerUserId: maker.userId,
    takerSide: taker.side,
    takerOutcome: taker.outcome,
    makerSide: maker.side,
    makerOutcome: maker.outcome,
    takerPrice,
    makerPrice,
    yesPrice,
    takerIsBid: isBid(taker),
    timestamp: now,
  };
  post(state, { t: now, type: "TRADE", marketId: m.id, tradeId: trade.id, memo: `${type} ${qty} @ ${yesPrice}¢ YES` }, lines);

  appendCapped(state.trades, trade, MAX_TRADES, (dropped) => (state.tradesTrimmed += dropped.length));
  m.lastPrice = yesPrice;
  m.volume += qty;
  m.notional += yesPrice * qty;
  const last = m.history[m.history.length - 1];
  if (last && now - last.t < 1000) last.p = yesPrice;
  else m.history.push({ t: now, p: yesPrice });
  if (m.history.length > MAX_HISTORY) m.history.splice(0, m.history.length - MAX_HISTORY);
  return trade;
}

/** Release the reservation for an order's unfilled remainder and mark it cancelled. */
function cancelRemainder(state: ExchangeState, o: Order, now: number, note: string): void {
  const left = remaining(o);
  if (o.side === "BUY") {
    post(state, { t: now, type: "RELEASE", marketId: o.marketId, orderId: o.id, memo: note }, [
      { account: acct.reserved(o.userId), amount: -o.price * left },
      { account: acct.available(o.userId), amount: o.price * left },
    ]);
  } else {
    position(state, o.userId, o.marketId)[o.outcome].reserved -= left;
  }
  o.status = "CANCELLED";
  o.updatedAt = now;
  if (left > 0)
    logActivity(state, {
      userId: o.userId,
      kind: "CANCEL",
      marketId: o.marketId,
      orderId: o.id,
      side: o.side,
      outcome: o.outcome,
      price: o.price,
      quantity: left,
      cashDelta: 0,
      note,
      timestamp: now,
    });
}

export function cancelOrder(state: ExchangeState, orderId: string, userId: string | null, now: number, note = "Cancelled by user"): Result<Order> {
  const o = state.orders[orderId];
  if (!o) return { ok: false, error: "Order not found." };
  if (userId && o.userId !== userId) return { ok: false, error: "You can only cancel your own orders." };
  if (o.status !== "OPEN" && o.status !== "PARTIAL") return { ok: false, error: `Order is already ${o.status.toLowerCase()}.` };
  if (!removeFromBook(state.markets[o.marketId], o)) throw new EngineInvariantError(`Open order ${o.id} missing from book`);
  cancelRemainder(state, o, now, note);
  return { ok: true, value: o };
}

export function cancelAllForUser(state: ExchangeState, userId: string, marketId: string | null, now: number): number {
  let n = 0;
  for (const m of Object.values(state.markets)) {
    if (marketId && m.id !== marketId) continue;
    for (const id of restingIds(m)) {
      if (state.orders[id].userId === userId && cancelOrder(state, id, userId, now).ok) n++;
    }
  }
  return n;
}

export interface ModifyInput {
  orderId: string;
  userId: string;
  price?: number;
  quantity?: number;
}

/**
 * Amend a resting order.
 *  - Reducing quantity only: keeps time priority; releases the excess reservation.
 *  - Changing price or increasing quantity: loses time priority (new sequence
 *    number), adjusts the reservation, and is re-matched like a new order.
 * The new quantity is the total (including what has already filled).
 */
export function modifyOrder(state: ExchangeState, input: ModifyInput, now: number): Result<{ order: Order; trades: Trade[]; keptPriority: boolean }> {
  const o = state.orders[input.orderId];
  if (!o) return { ok: false, error: "Order not found." };
  if (o.userId !== input.userId) return { ok: false, error: "You can only modify your own orders." };
  if (o.status !== "OPEN" && o.status !== "PARTIAL") return { ok: false, error: `Order is already ${o.status.toLowerCase()}.` };
  const m = state.markets[o.marketId];
  if (m.status !== "OPEN") return { ok: false, error: "This market is not open for trading." };
  const price = input.price ?? o.price;
  const quantity = input.quantity ?? o.quantity;
  if (!validPrice(price)) return { ok: false, error: `Price must be a whole number of cents from ${MIN_PRICE}¢ to ${MAX_PRICE}¢.` };
  if (!validQty(quantity)) return { ok: false, error: "Quantity must be a positive whole number." };
  if (quantity <= o.filled) return { ok: false, error: `New quantity must be more than the ${o.filled} already filled. Cancel the order instead.` };
  if (price === o.price && quantity === o.quantity) return { ok: false, error: "Nothing to change." };

  const oldRem = o.quantity - o.filled;
  const newRem = quantity - o.filled;
  if (o.side === "BUY") {
    const delta = price * newRem - o.price * oldRem;
    if (delta > (state.accounts[o.userId]?.available ?? 0)) return { ok: false, error: "Insufficient available balance for the larger order." };
    post(state, { t: now, type: delta > 0 ? "RESERVE" : "RELEASE", marketId: m.id, orderId: o.id, memo: "Order modified" }, [
      { account: acct.available(o.userId), amount: -delta },
      { account: acct.reserved(o.userId), amount: delta },
    ]);
  } else {
    const h = position(state, o.userId, m.id)[o.outcome];
    const delta = newRem - oldRem;
    if (delta > h.shares - h.reserved) return { ok: false, error: "You don't hold enough unreserved contracts for the larger order." };
    h.reserved += delta;
  }

  const keptPriority = price === o.price && quantity < o.quantity;
  logActivity(state, {
    userId: o.userId,
    kind: "MODIFY",
    marketId: m.id,
    orderId: o.id,
    side: o.side,
    outcome: o.outcome,
    price,
    quantity,
    cashDelta: 0,
    note: `${o.quantity}@${o.price}¢ → ${quantity}@${price}¢${keptPriority ? ", priority kept" : ", re-queued"}`,
    timestamp: now,
  });
  o.revisions += 1;
  o.updatedAt = now;

  if (keptPriority) {
    o.quantity = quantity;
    return { ok: true, value: { order: o, trades: [], keptPriority } };
  }
  removeFromBook(m, o);
  o.price = price;
  o.quantity = quantity;
  o.seq = nextSeq(state);
  const trades = matchIncoming(state, m, o, now);
  if (remaining(o) > 0 && (o.status as string) !== "CANCELLED") insertOrder(state, m, o);
  return { ok: true, value: { order: o, trades, keptPriority } };
}

/** Funds check helper for the UI. */
export function availableCash(state: ExchangeState, userId: string): number {
  return account(state, userId).available;
}
