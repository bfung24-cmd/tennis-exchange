/**
 * Persist exactly what one command changed.
 *
 * The engine itself knows nothing about the database. We run each command
 * through Immer's produceWithPatches; the patch paths tell us which keyed
 * entities changed (orders, accounts, positions, markets, traders,
 * settlements), and anything appended during the command (trades, ledger
 * journals, activity) has a sequence number above the pre-command `seq`.
 * Everything is written in the caller's transaction, together with the
 * command's status, so Postgres and the in-memory engine never diverge.
 */
import type { Patch } from "immer";
import type { ExchangeState } from "../../../src/lib/engine";
import { insertMany, ts, upsert, type Tx } from "../../shared/db";

export interface ChangeSet {
  users: Set<string>;
  accounts: Set<string>;
  positions: Set<string>;
  markets: Set<string>;
  orders: Set<string>;
  settlements: Set<string>;
}

export function collectChanges(patches: Patch[]): ChangeSet {
  const c: ChangeSet = { users: new Set(), accounts: new Set(), positions: new Set(), markets: new Set(), orders: new Set(), settlements: new Set() };
  for (const p of patches) {
    const [root, key] = p.path as [string, string | number | undefined];
    if (key === undefined) continue;
    if (root in c) {
      // Removals are in-memory pruning only; the database keeps full history.
      if (p.op === "remove" && p.path.length === 2) continue;
      c[root as keyof ChangeSet].add(String(key));
    }
  }
  return c;
}

const seqOf = (id: string) => parseInt(id.split("_")[1], 36);

export async function writeChanges(tx: Tx, before: ExchangeState, after: ExchangeState, patches: Patch[]): Promise<void> {
  const c = collectChanges(patches);
  const since = before.seq;

  // 1. Traders (engine-registered). Humans already have a row from sign-up: keep their auth link and admin flag.
  await upsert(
    tx,
    "traders",
    ["id", "display_name", "kind", "strategy"],
    [...c.users].map((id) => after.users[id]).filter(Boolean).map((u) => [u.id, u.name, u.kind, u.strategy ?? null]),
    ["id"],
  );

  // 2. Accounts
  await upsert(
    tx,
    "accounts",
    ["trader_id", "available", "reserved", "updated_at"],
    [...c.accounts].map((id) => [id, after.accounts[id].available, after.accounts[id].reserved, new Date()]),
    ["trader_id"],
  );

  // 3. Markets (books are derived from orders and not stored)
  await upsert(
    tx,
    "markets",
    ["id", "player_a", "player_b", "match", "status", "collateral", "pairs", "last_price", "volume", "notional", "history", "resolution", "updated_at"],
    [...c.markets].map((id) => {
      const m = after.markets[id];
      return [
        m.id,
        JSON.stringify(m.playerA),
        JSON.stringify(m.playerB),
        JSON.stringify(m.match),
        m.status,
        m.collateral,
        m.pairs,
        m.lastPrice,
        m.volume,
        m.notional,
        JSON.stringify(m.history),
        m.resolution ? JSON.stringify(m.resolution) : null,
        new Date(),
      ];
    }),
    ["id"],
  );

  // 4. Orders (before trades, which reference them)
  await upsert(
    tx,
    "orders",
    ["id", "seq", "client_order_id", "market_id", "trader_id", "side", "outcome", "price", "quantity", "filled", "filled_notional", "tif", "status", "revisions", "created_at", "updated_at"],
    [...c.orders]
      .map((id) => after.orders[id])
      .filter(Boolean)
      .map((o) => [o.id, o.seq, o.clientOrderId ?? null, o.marketId, o.userId, o.side, o.outcome, o.price, o.quantity, o.filled, o.filledNotional, o.tif, o.status, o.revisions, ts(o.createdAt), ts(o.updatedAt)]),
    ["id"],
  );

  // 5. New trades
  const trades = tail(after.trades, (t) => t.seq > since);
  await insertMany(
    tx,
    "trades",
    ["id", "seq", "market_id", "type", "quantity", "taker_order_id", "maker_order_id", "taker_id", "maker_id", "taker_side", "taker_outcome", "maker_side", "maker_outcome", "taker_price", "maker_price", "yes_price", "taker_is_bid", "executed_at"],
    trades.map((t) => [t.id, t.seq, t.marketId, t.type, t.quantity, t.takerOrderId, t.makerOrderId, t.takerUserId, t.makerUserId, t.takerSide, t.takerOutcome, t.makerSide, t.makerOutcome, t.takerPrice, t.makerPrice, t.yesPrice, t.takerIsBid, ts(t.timestamp)]),
  );

  // 6. Positions (both contract rows for each touched trader/market)
  const posRows: unknown[][] = [];
  for (const key of c.positions) {
    const p = after.positions[key];
    if (!p) continue;
    for (const o of ["YES", "NO"] as const) posRows.push([p.userId, p.marketId, o, p[o].shares, p[o].reserved, p[o].cost, p[o].realized, new Date()]);
  }
  await upsert(tx, "positions", ["trader_id", "market_id", "outcome", "shares", "reserved", "cost", "realized", "updated_at"], posRows, ["trader_id", "market_id", "outcome"]);

  // 7. Ledger journals and lines (balanced; enforced again by a deferred trigger at commit)
  const journals = tail(after.journal, (j) => j.seq > since);
  await insertMany(
    tx,
    "ledger_journals",
    ["id", "seq", "type", "market_id", "order_id", "trade_id", "memo", "posted_at"],
    journals.map((j) => [j.id, j.seq, j.type, j.marketId ?? null, j.orderId ?? null, j.tradeId ?? null, j.memo ?? null, ts(j.t)]),
  );
  await insertMany(
    tx,
    "ledger_lines",
    ["journal_id", "account", "amount"],
    journals.flatMap((j) => j.lines.map((l) => [j.id, l.account, l.amount])),
  );

  // 8. Settlements
  for (const id of c.settlements) {
    const r = after.settlements[id];
    if (!r || before.settlements[id]) continue;
    await insertMany(tx, "settlements", ["market_id", "winner", "score", "settled_at", "cancelled_orders", "total_payout"], [
      [r.marketId, r.winner, r.score, ts(r.settledAt), r.cancelledOrders, r.totalPayout],
    ]);
    await insertMany(
      tx,
      "settlement_payouts",
      ["market_id", "trader_id", "winning_shares", "losing_shares", "payout", "pnl"],
      r.payouts.map((p) => [r.marketId, p.userId, p.winningShares, p.losingShares, p.payout, p.pnl]),
    );
  }

  // 9. Activity (human-readable history)
  const acts = tail(after.activity, (a) => seqOf(a.id) > since);
  await insertMany(
    tx,
    "activity",
    ["id", "trader_id", "kind", "market_id", "order_id", "side", "outcome", "price", "quantity", "cash_delta", "note", "created_at"],
    acts.map((a) => [a.id, a.userId, a.kind, a.marketId ?? null, a.orderId ?? null, a.side ?? null, a.outcome ?? null, a.price ?? null, a.quantity ?? null, a.cashDelta, a.note ?? null, ts(a.timestamp)]),
  );
}

/** Items at the end of an append-only log that satisfy `isNew` (scans backwards). */
function tail<T>(list: readonly T[], isNew: (x: T) => boolean): T[] {
  let i = list.length;
  while (i > 0 && isNew(list[i - 1])) i--;
  return list.slice(i);
}
