/**
 * Central limit order books: one book per contract (YES and NO), each with
 * bids and asks kept in price-time priority, in the contract's own prices.
 *
 * Because YES + NO always settle to exactly $1, the two books are linked:
 *  - a YES ask at a  ≡ buy YES at a           (direct)
 *  - a NO  bid at b  ≡ buy YES at 100 − b     (by minting a pair with that NO buyer)
 * so the *effective* best YES ask is min(YES ask, 100 − NO bid), and so on.
 */
import type { Book, ExchangeState, Market, Order, Outcome, Side } from "./types";

export const MIN_PRICE = 1;
export const MAX_PRICE = 99;
export const PAYOUT = 100;
export const MAX_QUANTITY = 10_000_000;

export const other = (o: Outcome): Outcome => (o === "YES" ? "NO" : "YES");
export const remaining = (o: Order) => o.quantity - o.filled;
export const outcomePrice = (yes: number, outcome: Outcome) => (outcome === "YES" ? yes : PAYOUT - yes);
/** Price of an order expressed on the YES axis. */
export const yesPrice = (o: Pick<Order, "outcome" | "price">) => outcomePrice(o.price, o.outcome);
/** True if the order adds YES exposure (BUY YES or SELL NO). */
export const isBid = (o: Pick<Order, "side" | "outcome">) => (o.side === "BUY") === (o.outcome === "YES");

export const emptyBooks = (): Record<Outcome, Book> => ({ YES: { bids: [], asks: [] }, NO: { bids: [], asks: [] } });

export function bookList(m: Market, outcome: Outcome, side: Side): string[] {
  return side === "BUY" ? m.books[outcome].bids : m.books[outcome].asks;
}

/** All resting order ids of a market. */
export function restingIds(m: Market): string[] {
  return [...m.books.YES.bids, ...m.books.YES.asks, ...m.books.NO.bids, ...m.books.NO.asks];
}

/** Insert keeping price-time priority. Bids high→low, asks low→high, then by seq. */
export function insertOrder(state: ExchangeState, m: Market, o: Order): void {
  const list = bookList(m, o.outcome, o.side);
  const buy = o.side === "BUY";
  let i = 0;
  for (; i < list.length; i++) {
    const x = state.orders[list[i]];
    const better = buy ? o.price > x.price : o.price < x.price;
    const sameButEarlier = o.price === x.price && o.seq < x.seq;
    if (better || sameButEarlier) break;
  }
  list.splice(i, 0, o.id);
}

export function removeFromBook(m: Market, o: Order): boolean {
  const list = bookList(m, o.outcome, o.side);
  const i = list.indexOf(o.id);
  if (i >= 0) list.splice(i, 1);
  return i >= 0;
}

export interface Level {
  price: number;
  quantity: number;
  orders: number;
  /** Portion of `quantity` that is implied from the complementary book. */
  implied: number;
}

/**
 * Depth for one contract. With `implied`, levels from the other book are
 * mirrored in (a NO bid at b shows as a YES ask at 100 − b), which is what a
 * taker can actually trade against.
 */
export function depth(
  state: ExchangeState,
  m: Market,
  outcome: Outcome,
  side: "bids" | "asks",
  maxLevels = 12,
  opts: { implied?: boolean } = { implied: true },
): Level[] {
  const map = new Map<number, Level>();
  const add = (price: number, qty: number, implied: boolean) => {
    const l = map.get(price) ?? { price, quantity: 0, orders: 0, implied: 0 };
    l.quantity += qty;
    l.orders += 1;
    if (implied) l.implied += qty;
    map.set(price, l);
  };
  for (const id of m.books[outcome][side]) add(state.orders[id].price, remaining(state.orders[id]), false);
  if (opts.implied !== false) {
    // Asks on X are implied by bids on the other contract, and vice versa.
    const src = side === "asks" ? m.books[other(outcome)].bids : m.books[other(outcome)].asks;
    for (const id of src) add(PAYOUT - state.orders[id].price, remaining(state.orders[id]), true);
  }
  const levels = [...map.values()].sort((a, b) => (side === "bids" ? b.price - a.price : a.price - b.price));
  return levels.slice(0, maxLevels);
}

export interface Quote {
  bestBid: number | null;
  bestAsk: number | null;
  mid: number | null;
  spread: number | null;
}

/** Effective best bid/ask for a contract, combining both books. Defaults to YES. */
export function quote(state: ExchangeState, m: Market, outcome: Outcome = "YES"): Quote {
  const top = (ids: string[]) => (ids.length ? state.orders[ids[0]].price : null);
  const o = other(outcome);
  const directBid = top(m.books[outcome].bids);
  const impliedBid = top(m.books[o].asks);
  const directAsk = top(m.books[outcome].asks);
  const impliedAsk = top(m.books[o].bids);
  const bids = [directBid, impliedBid === null ? null : PAYOUT - impliedBid].filter((x): x is number => x !== null);
  const asks = [directAsk, impliedAsk === null ? null : PAYOUT - impliedAsk].filter((x): x is number => x !== null);
  const bestBid = bids.length ? Math.max(...bids) : null;
  const bestAsk = asks.length ? Math.min(...asks) : null;
  return {
    bestBid,
    bestAsk,
    mid: bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null,
    spread: bestBid !== null && bestAsk !== null ? bestAsk - bestBid : null,
  };
}

/** Displayed YES price: midpoint when the spread is tight, else last trade (Polymarket convention). */
export function displayPrice(state: ExchangeState, m: Market): number {
  const q = quote(state, m);
  if (q.mid !== null && q.spread !== null && q.spread <= 10) return q.mid;
  if (m.lastPrice !== null) return m.lastPrice;
  if (q.mid !== null) return q.mid;
  return m.fairValue;
}

export interface Crossing {
  maker: Order;
  /** Price for the taker, in the taker's outcome terms. */
  takerPrice: number;
}

/**
 * Makers an incoming order would trade against, best first, across both books:
 *   BUY X : SELL X asks at a ≤ limit (TRANSFER)  |  BUY X̄ bids at b with 100−b ≤ limit (MINT)
 *   SELL X: BUY X bids at b ≥ limit (TRANSFER)   |  SELL X̄ asks at a with 100−a ≥ limit (MERGE)
 * Ties on price go to the earlier order (lower seq) regardless of which book it rests in.
 * Iterates over snapshots, so callers may remove filled makers while iterating.
 */
export function* crossingMakers(
  state: ExchangeState,
  m: Market,
  t: { side: Side; outcome: Outcome; price: number },
): Generator<Crossing> {
  const buy = t.side === "BUY";
  const direct = [...(buy ? m.books[t.outcome].asks : m.books[t.outcome].bids)];
  const cross = [...(buy ? m.books[other(t.outcome)].bids : m.books[other(t.outcome)].asks)];
  let i = 0;
  let j = 0;
  while (true) {
    const d = i < direct.length ? state.orders[direct[i]] : undefined;
    const c = j < cross.length ? state.orders[cross[j]] : undefined;
    const dp = d ? d.price : null;
    const cp = c ? PAYOUT - c.price : null;
    const dOk = dp !== null && (buy ? dp <= t.price : dp >= t.price);
    const cOk = cp !== null && (buy ? cp <= t.price : cp >= t.price);
    if (!dOk && !cOk) return;
    let pickDirect: boolean;
    if (dOk && cOk) {
      if (dp === cp) pickDirect = d!.seq < c!.seq;
      else pickDirect = buy ? dp! < cp! : dp! > cp!;
    } else pickDirect = dOk;
    if (pickDirect) {
      i++;
      yield { maker: d!, takerPrice: dp! };
    } else {
      j++;
      yield { maker: c!, takerPrice: cp! };
    }
  }
}
