/**
 * Exchange domain types.
 *
 * Units:
 *  - Cash: integer CENTS of simulated USDC (1 USDC = 100). Integers avoid
 *    float drift and map onto on-chain fixed point later.
 *  - Price: integer cents per contract, 1..99 ($0.01..$0.99), always in the
 *    order's own outcome terms. A winning contract settles at 100.
 *  - Quantity: whole contracts ("shares").
 */

export type Outcome = "YES" | "NO";
export type Side = "BUY" | "SELL";
export type TimeInForce = "GTC" | "IOC";

export type OrderStatus = "OPEN" | "PARTIAL" | "FILLED" | "CANCELLED";
export type MarketStatus = "OPEN" | "CLOSED" | "SETTLED";

/**
 * How a fill moved collateral (conditional-token model, as in Polymarket's CTF exchange).
 *  TRANSFER  BUY X vs SELL X: existing contracts change hands
 *  MINT      BUY YES vs BUY NO: $1 from the two buyers creates one YES + one NO
 *  MERGE     SELL YES vs SELL NO: one YES + one NO are burned and the $1 is split
 */
export type MatchType = "TRANSFER" | "MINT" | "MERGE";

export interface User {
  id: string;
  name: string;
  kind: "human" | "bot";
  strategy?: "market-maker" | "taker" | "contrarian";
}

/** A user's cash, split into two buckets. */
export interface CashAccount {
  available: number;
  /** Collateral reserved by open BUY orders (limit price × remaining quantity). */
  reserved: number;
}

export interface OutcomeHolding {
  /** Contracts owned, including those reserved by open SELL orders. */
  shares: number;
  /** Contracts reserved by open SELL orders. */
  reserved: number;
  /** Cost basis of `shares` in cents (average-cost method). */
  cost: number;
  /** Realised P&L in cents (sales and settlement). */
  realized: number;
}

export interface Position {
  userId: string;
  marketId: string;
  YES: OutcomeHolding;
  NO: OutcomeHolding;
}

export interface Order {
  id: string;
  /** Global arrival sequence: time priority. Reset when a modification loses priority. */
  seq: number;
  clientOrderId?: string;
  marketId: string;
  userId: string;
  side: Side;
  outcome: Outcome;
  price: number;
  quantity: number;
  filled: number;
  /** Sum of (fill price × fill qty) in the order's outcome terms, for average fill price. */
  filledNotional: number;
  tif: TimeInForce;
  status: OrderStatus;
  revisions: number;
  createdAt: number;
  updatedAt: number;
}

export interface Trade {
  id: string;
  seq: number;
  marketId: string;
  type: MatchType;
  quantity: number;
  takerOrderId: string;
  makerOrderId: string;
  takerUserId: string;
  makerUserId: string;
  takerSide: Side;
  takerOutcome: Outcome;
  makerSide: Side;
  makerOutcome: Outcome;
  /** Price each party traded at, in their own outcome terms. */
  takerPrice: number;
  makerPrice: number;
  /** Execution price in YES terms (for charts). */
  yesPrice: number;
  /** True when the taker gained YES exposure (up-tick). */
  takerIsBid: boolean;
  timestamp: number;
}

/** One side of a market's books for one outcome. Order ids, best first. */
export interface Book {
  bids: string[];
  asks: string[];
}

export interface Player {
  id: string;
  name: string;
  shortName: string;
  country: string;
  rank: number;
  tour: "ATP" | "WTA";
}

export interface MatchInfo {
  tour: "ATP" | "WTA";
  tournament: string;
  round: string;
  surface: "Hard" | "Clay" | "Grass" | "Indoor hard";
  bestOf: 3 | 5;
  court: string;
  startsAt: number;
  /** Where the match comes from: absent for simulated fixtures, "itf" for real ITF matches from the live feed. */
  source?: "itf";
  /** Where users can watch the match (opens the official ITF site). */
  watchUrl?: string;
}

export interface PricePoint {
  t: number;
  p: number; // YES price in cents
}

export interface Market {
  id: string;
  /** YES settles at $1 if playerA wins; NO settles at $1 if playerB wins. */
  playerA: Player;
  playerB: Player;
  match: MatchInfo;
  status: MarketStatus;
  /** Separate central limit order books per contract. */
  books: Record<Outcome, Book>;
  /** Cash held by the market against outstanding pairs (always 100 × pairs). */
  collateral: number;
  /** Outstanding complete sets: YES supply == NO supply == pairs. */
  pairs: number;
  lastPrice: number | null; // YES terms
  volume: number; // contracts traded
  notional: number; // cents traded (YES-terms notional)
  history: PricePoint[];
  resolution?: { winner: Outcome; score: string; settledAt: number };
  /** Simulation-only model price (YES, cents). Not used by the engine. */
  fairValue: number;
  anchorValue: number;
}

/* ---------------- Ledger ---------------- */

export type JournalType =
  | "DEPOSIT"
  | "RESERVE" // order placed / enlarged: available → reserved
  | "RELEASE" // cancel, reduce, IOC remainder, price improvement: reserved → available
  | "TRADE" // fill: cash between counterparties and/or market collateral
  | "SETTLEMENT"; // payout from market collateral

export interface JournalLine {
  /** `user:<id>:available` | `user:<id>:reserved` | `market:<id>:collateral` | `external:faucet` */
  account: string;
  amount: number; // signed cents
}

export interface Journal {
  id: string;
  seq: number;
  t: number;
  type: JournalType;
  marketId?: string;
  orderId?: string;
  tradeId?: string;
  memo?: string;
  /** Lines always sum to zero (double entry). */
  lines: JournalLine[];
}

export interface SettlementPayout {
  userId: string;
  winningShares: number;
  losingShares: number;
  payout: number; // cents (winning shares × 100)
  pnl: number; // payout − cost basis of all shares held
}

export interface SettlementRecord {
  marketId: string;
  winner: Outcome;
  score: string;
  settledAt: number;
  cancelledOrders: number;
  totalPayout: number;
  payouts: SettlementPayout[];
}

export type ActivityKind = "DEPOSIT" | "ORDER" | "FILL" | "CANCEL" | "MODIFY" | "SETTLEMENT";

/** Human-readable account history (the ledger is the source of truth for cash). */
export interface Activity {
  id: string;
  userId: string;
  kind: ActivityKind;
  marketId?: string;
  orderId?: string;
  side?: Side;
  outcome?: Outcome;
  price?: number;
  quantity?: number;
  cashDelta: number;
  note?: string;
  timestamp: number;
}

export interface CommandLogEntry {
  seq: number;
  t: number;
  type: string;
  userId?: string;
  ok: boolean;
  error?: string;
}

export interface ExchangeState {
  users: Record<string, User>;
  accounts: Record<string, CashAccount>;
  /** Keyed by `${userId}:${marketId}`. */
  positions: Record<string, Position>;
  markets: Record<string, Market>;
  marketOrder: string[];
  orders: Record<string, Order>;
  /** `${userId}:${clientOrderId}` → orderId, for idempotent submission. */
  clientOrderIndex: Record<string, string>;
  trades: Trade[]; // append-only (oldest first), trimmed in batches
  /** Number of trades dropped from the tape so far. */
  tradesTrimmed: number;
  journal: Journal[]; // oldest first, compacted
  /** Balances carried forward from compacted journals, by account key. */
  openingBalances: Record<string, number>;
  /** Faucet account: negative of all simulated USDC ever deposited. */
  externalFaucet: number;
  settlements: Record<string, SettlementRecord>;
  activity: Activity[]; // append-only, trimmed in batches
  commandLog: CommandLogEntry[]; // append-only, trimmed in batches
  seq: number;
}

export interface PlaceOrderInput {
  userId: string;
  marketId: string;
  side: Side;
  outcome: Outcome;
  price: number;
  quantity: number;
  tif?: TimeInForce;
  clientOrderId?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };
