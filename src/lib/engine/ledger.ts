/**
 * Accounting.
 *
 * Cash moves ONLY through `post()`, which writes a double-entry journal whose
 * lines sum to zero and applies each line to its account. Accounts:
 *   user:<id>:available     spendable cash
 *   user:<id>:reserved      collateral held for open BUY orders
 *   market:<id>:collateral  $1 per outstanding YES+NO pair
 *   external:faucet         source of simulated USDC (goes negative as funds are issued)
 * The audit can therefore prove: balance = opening balance + Σ journal lines.
 *
 * Contract holdings (positions) are tracked alongside, with average-cost P&L.
 */
import type { Activity, CashAccount, ExchangeState, Journal, JournalLine, OutcomeHolding, Position } from "./types";

/*
 * Logs are append-only (oldest first) and trimmed in batches. Inserting at the
 * front or trimming one element at a time would touch every element of a large
 * array on every command, which is slow under copy-on-write state (Immer).
 */
export const MAX_TRADES = 2000;
export const MAX_ACTIVITY = 3000;
export const MAX_JOURNAL = 2000;
export const MAX_COMMAND_LOG = 300;
const TRIM_BATCH = 500;

/** Append, and when the log exceeds max + batch, drop the oldest `batch` entries at once. */
export function appendCapped<T>(list: T[], item: T, max: number, onDrop?: (dropped: T[]) => void): void {
  list.push(item);
  if (list.length > max + TRIM_BATCH) {
    const dropped = list.splice(0, list.length - max);
    onDrop?.(dropped);
  }
}

/** Newest-first view of an append-only log, with an optional filter and limit. */
export function newest<T>(list: readonly T[], limit = Infinity, pred?: (x: T) => boolean): T[] {
  const out: T[] = [];
  for (let i = list.length - 1; i >= 0 && out.length < limit; i--) if (!pred || pred(list[i])) out.push(list[i]);
  return out;
}

export class EngineInvariantError extends Error {}

export function nextSeq(state: ExchangeState): number {
  state.seq += 1;
  return state.seq;
}

export function nextId(state: ExchangeState, prefix: string): string {
  return `${prefix}_${nextSeq(state).toString(36)}`;
}

export function account(state: ExchangeState, userId: string): CashAccount {
  let a = state.accounts[userId];
  if (!a) {
    a = { available: 0, reserved: 0 };
    state.accounts[userId] = a;
  }
  return a;
}

export const acct = {
  available: (userId: string) => `user:${userId}:available`,
  reserved: (userId: string) => `user:${userId}:reserved`,
  collateral: (marketId: string) => `market:${marketId}:collateral`,
  faucet: "external:faucet",
};

/** Read the live balance behind a ledger account key. */
export function balanceOf(state: ExchangeState, key: string): number {
  const [kind, id, bucket] = key.split(":");
  if (kind === "user") {
    const a = state.accounts[id] ?? { available: 0, reserved: 0 };
    return bucket === "available" ? a.available : a.reserved;
  }
  if (kind === "market") return state.markets[id]?.collateral ?? 0;
  return state.externalFaucet;
}

function apply(state: ExchangeState, line: JournalLine): void {
  const [kind, id, bucket] = line.account.split(":");
  if (kind === "user") {
    const a = account(state, id);
    if (bucket === "available") a.available += line.amount;
    else a.reserved += line.amount;
  } else if (kind === "market") {
    state.markets[id].collateral += line.amount;
  } else {
    state.externalFaucet += line.amount;
  }
}

/** Post a balanced journal. Zero-amount lines are dropped; an all-zero journal is not recorded. */
export function post(state: ExchangeState, j: Omit<Journal, "id" | "seq" | "lines">, lines: JournalLine[]): Journal | null {
  const nonZero = lines.filter((l) => l.amount !== 0);
  const sum = nonZero.reduce((s, l) => s + l.amount, 0);
  if (sum !== 0) throw new EngineInvariantError(`Unbalanced journal ${j.type}: lines sum to ${sum}`);
  for (const l of nonZero) {
    if (!Number.isInteger(l.amount)) throw new EngineInvariantError(`Non-integer amount on ${l.account}`);
  }
  if (nonZero.length === 0) return null;
  const seq = nextSeq(state);
  const journal: Journal = { ...j, id: `jnl_${seq.toString(36)}`, seq, lines: nonZero };
  for (const l of nonZero) apply(state, l);
  appendCapped(state.journal, journal, MAX_JOURNAL, (dropped) => {
    // Carry compacted journals forward as opening balances.
    for (const d of dropped) for (const l of d.lines) state.openingBalances[l.account] = (state.openingBalances[l.account] ?? 0) + l.amount;
  });
  return journal;
}


/* ---------------- Positions ---------------- */

const emptyHolding = (): OutcomeHolding => ({ shares: 0, reserved: 0, cost: 0, realized: 0 });

export const positionKey = (userId: string, marketId: string) => `${userId}:${marketId}`;

export function position(state: ExchangeState, userId: string, marketId: string): Position {
  const key = positionKey(userId, marketId);
  let p = state.positions[key];
  if (!p) {
    p = { userId, marketId, YES: emptyHolding(), NO: emptyHolding() };
    state.positions[key] = p;
  }
  return p;
}

export function addShares(h: OutcomeHolding, qty: number, pricePer: number): void {
  h.shares += qty;
  h.cost += qty * pricePer;
}

/** Remove shares at `pricePer`, booking realised P&L against average cost. */
export function removeShares(h: OutcomeHolding, qty: number, pricePer: number): void {
  const costOut = h.shares === qty ? h.cost : Math.round((h.cost / h.shares) * qty);
  h.shares -= qty;
  h.cost -= costOut;
  h.realized += qty * pricePer - costOut;
}

/* ---------------- Activity (human-readable history) ---------------- */

export function logActivity(state: ExchangeState, entry: Omit<Activity, "id">): void {
  if (state.users[entry.userId]?.kind !== "human") return; // bots are recorded in trades + ledger only
  appendCapped(state.activity, { ...entry, id: `act_${nextSeq(state).toString(36)}` }, MAX_ACTIVITY);
}

/** Issue simulated USDC from the faucet. */
export function deposit(state: ExchangeState, userId: string, cents: number, now: number, memo = "Test funds"): void {
  if (!Number.isInteger(cents) || cents <= 0) throw new EngineInvariantError("Deposit must be a positive whole number of cents");
  post(state, { t: now, type: "DEPOSIT", memo }, [
    { account: acct.faucet, amount: -cents },
    { account: acct.available(userId), amount: cents },
  ]);
  logActivity(state, { userId, kind: "DEPOSIT", cashDelta: cents, note: memo, timestamp: now });
}

/**
 * Drop finished orders nothing needs. Human orders are kept (most recent
 * `keepHuman`) for order history; bot orders only while they rest.
 */
export function pruneOrders(state: ExchangeState, keepHuman = 500): void {
  const human: { id: string; t: number }[] = [];
  for (const o of Object.values(state.orders)) {
    if (o.status === "OPEN" || o.status === "PARTIAL") continue;
    if (state.users[o.userId]?.kind === "human") human.push({ id: o.id, t: o.updatedAt });
    else delete state.orders[o.id];
  }
  if (human.length > keepHuman) {
    human.sort((a, b) => b.t - a.t);
    for (const h of human.slice(keepHuman)) delete state.orders[h.id];
  }
  // Client-order index entries for orders that no longer exist.
  for (const [k, id] of Object.entries(state.clientOrderIndex)) if (!state.orders[id]) delete state.clientOrderIndex[k];
}
