/**
 * The centralized matching engine's single entry point.
 *
 * Every state change is a Command. `execute` runs one command against a
 * mutable state, assigns it a sequence number, logs it, and checks cheap
 * invariants (no negative balances) before returning; an invariant failure
 * throws. `applyCommand` wraps that in an Immer transaction so a failing
 * command leaves the previous state untouched (all-or-nothing).
 *
 * `SequencedExchange` is the "server": commands submitted concurrently are
 * queued and applied strictly one at a time in arrival order, so two orders
 * racing for the same liquidity or the same balance can never both win.
 */
import { produce } from "immer";
import { appendCapped, deposit, EngineInvariantError, MAX_COMMAND_LOG } from "./ledger";
import { cancelAllForUser, cancelOrder, modifyOrder, placeOrder } from "./matching";
import { setMarketStatus, settleMarket } from "./settlement";
import { addMarket, createMarket } from "./state";
import type { ExchangeState, MatchInfo, Outcome, Player, Result, Side, TimeInForce, User } from "./types";

export type Command =
  | {
      type: "PLACE_ORDER";
      userId: string;
      marketId: string;
      side: Side;
      outcome: Outcome;
      price: number;
      quantity: number;
      tif?: TimeInForce;
      clientOrderId?: string;
    }
  | { type: "CANCEL_ORDER"; userId: string; orderId: string }
  | { type: "MODIFY_ORDER"; userId: string; orderId: string; price?: number; quantity?: number }
  | { type: "CANCEL_ALL"; userId: string; marketId?: string }
  | { type: "DEPOSIT"; userId: string; amount: number; memo?: string }
  | { type: "SET_MARKET_STATUS"; marketId: string; status: "OPEN" | "CLOSED" }
  | { type: "SETTLE_MARKET"; marketId: string; winner: Outcome; score: string }
  | { type: "REGISTER_TRADER"; userId: string; name: string; kind: User["kind"]; strategy?: User["strategy"] }
  | { type: "CREATE_MARKET"; marketId: string; playerA: Player; playerB: Player; match: MatchInfo; fairValue?: number };

export type CommandResult = Result<unknown>;

function dispatch(state: ExchangeState, cmd: Command, now: number): CommandResult {
  switch (cmd.type) {
    case "PLACE_ORDER": {
      const { type: _t, ...input } = cmd;
      void _t;
      return placeOrder(state, input, now);
    }
    case "CANCEL_ORDER":
      return cancelOrder(state, cmd.orderId, cmd.userId, now);
    case "MODIFY_ORDER":
      return modifyOrder(state, cmd, now);
    case "CANCEL_ALL":
      return { ok: true, value: cancelAllForUser(state, cmd.userId, cmd.marketId ?? null, now) };
    case "DEPOSIT":
      if (!state.users[cmd.userId]) return { ok: false, error: "Unknown user." };
      if (!Number.isInteger(cmd.amount) || cmd.amount <= 0) return { ok: false, error: "Deposit must be a positive whole number of cents." };
      deposit(state, cmd.userId, cmd.amount, now, cmd.memo);
      return { ok: true, value: cmd.amount };
    case "SET_MARKET_STATUS":
      return setMarketStatus(state, cmd.marketId, cmd.status, now);
    case "SETTLE_MARKET":
      return settleMarket(state, cmd.marketId, cmd.winner, cmd.score, now);
    case "REGISTER_TRADER": {
      if (!cmd.userId || !cmd.name) return { ok: false, error: "Trader id and name are required." };
      if (state.users[cmd.userId]) return { ok: false, error: "Trader already registered." };
      state.users[cmd.userId] = { id: cmd.userId, name: cmd.name, kind: cmd.kind, ...(cmd.strategy ? { strategy: cmd.strategy } : {}) };
      state.accounts[cmd.userId] = { available: 0, reserved: 0 };
      return { ok: true, value: cmd.userId };
    }
    case "CREATE_MARKET": {
      if (!cmd.marketId) return { ok: false, error: "Market id is required." };
      if (state.markets[cmd.marketId]) return { ok: false, error: "Market already exists." };
      addMarket(state, createMarket(cmd.marketId, cmd.playerA, cmd.playerB, cmd.match, cmd.fairValue ?? 50));
      return { ok: true, value: cmd.marketId };
    }
  }
}

/** Cheap post-conditions checked after every command (the full audit is in audit.ts). */
function assertNonNegative(state: ExchangeState, userIds: string[]): void {
  for (const u of userIds) {
    const a = state.accounts[u];
    if (a && (a.available < 0 || a.reserved < 0)) throw new EngineInvariantError(`Negative balance for ${u}`);
  }
}

/** Run one command on a mutable state (plain object or Immer draft). Throws on invariant violation. */
export function execute<T = unknown>(state: ExchangeState, cmd: Command, now: number): Result<T> {
  const result = dispatch(state, cmd, now);
  const userIds = "userId" in cmd ? [cmd.userId] : [];
  // Counterparties of any trades are also checked.
  if (result.ok && cmd.type === "PLACE_ORDER") {
    const v = result.value as { trades: { makerUserId: string }[] };
    for (const t of v.trades) userIds.push(t.makerUserId);
  }
  assertNonNegative(state, cmd.type === "SETTLE_MARKET" ? Object.keys(state.accounts) : userIds);
  state.seq += 1;
  appendCapped(
    state.commandLog,
    { seq: state.seq, t: now, type: cmd.type, userId: "userId" in cmd ? cmd.userId : undefined, ok: result.ok, error: result.ok ? undefined : result.error },
    MAX_COMMAND_LOG,
  );
  return result as Result<T>;
}

/** Atomic, immutable version: returns the next state, or the unchanged state if the command threw. */
export function applyCommand<T = unknown>(state: ExchangeState, cmd: Command, now: number): { state: ExchangeState; result: Result<T> } {
  let result: Result<T> = { ok: false, error: "Not executed" };
  try {
    const next = produce(state, (draft) => {
      // Results may reference draft objects, which are revoked after produce: snapshot them now.
      result = JSON.parse(JSON.stringify(execute<T>(draft, cmd, now)));
    });
    return { state: next, result };
  } catch (e) {
    return { state, result: { ok: false, error: `Rejected by engine safety check: ${(e as Error).message}` } };
  }
}

/** A centralized exchange that serialises concurrent submissions into one ordered stream. */
export class SequencedExchange {
  private queue: Promise<unknown> = Promise.resolve();
  private submitted = 0;

  constructor(
    private state: ExchangeState,
    private clock: () => number = Date.now,
  ) {}

  getState(): ExchangeState {
    return this.state;
  }

  /** Commands accepted so far, in processing order. */
  get processed(): number {
    return this.submitted;
  }

  submit<T = unknown>(cmd: Command): Promise<Result<T>> {
    const run = async () => {
      // Yield to the event loop so callers can genuinely interleave submissions.
      await Promise.resolve();
      const { state, result } = applyCommand<T>(this.state, cmd, this.clock());
      this.state = state;
      this.submitted += 1;
      return result;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }
}
