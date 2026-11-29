/**
 * Rebuild the engine's in-memory state from Postgres at startup.
 *
 * The books are not stored: they are reconstructed from OPEN/PARTIAL orders,
 * inserted in their original sequence order, which reproduces the exact
 * price-time priority they had before the restart.
 */
import {
  acct,
  createExchangeState,
  emptyBooks,
  insertOrder,
  MAX_TRADES,
  type ExchangeState,
  type Market,
  type Order,
  type OutcomeHolding,
  type Trade,
} from "../../../src/lib/engine";
import type { Tx } from "../../shared/db";

const ms = (d: Date | string | null) => (d === null ? 0 : new Date(d).getTime());
const n = (v: string | number | null) => (v === null ? 0 : Number(v));

export async function loadSnapshot(db: Pick<Tx, "query">): Promise<ExchangeState> {
  const s = createExchangeState();

  const meta = (await db.query("select seq, external_faucet from engine_state")).rows[0];
  s.seq = n(meta.seq);
  s.externalFaucet = n(meta.external_faucet);

  for (const t of (await db.query("select id, display_name, kind, strategy from traders")).rows) {
    s.users[t.id] = { id: t.id, name: t.display_name, kind: t.kind, ...(t.strategy ? { strategy: t.strategy } : {}) };
  }
  // Only traders the engine has registered have accounts.
  for (const a of (await db.query("select trader_id, available, reserved from accounts")).rows) {
    s.accounts[a.trader_id] = { available: n(a.available), reserved: n(a.reserved) };
  }
  for (const id of Object.keys(s.users)) if (!s.accounts[id]) delete s.users[id];

  for (const r of (await db.query("select * from markets order by created_at, id")).rows) {
    const m: Market = {
      id: r.id,
      playerA: r.player_a,
      playerB: r.player_b,
      match: r.match,
      status: r.status,
      books: emptyBooks(),
      collateral: n(r.collateral),
      pairs: n(r.pairs),
      lastPrice: r.last_price,
      volume: n(r.volume),
      notional: n(r.notional),
      history: r.history ?? [],
      resolution: r.resolution ?? undefined,
      fairValue: 50,
      anchorValue: 50,
    };
    s.markets[m.id] = m;
    s.marketOrder.push(m.id);
  }

  const open = await db.query("select * from orders where status in ('OPEN','PARTIAL') order by seq");
  for (const r of open.rows) {
    const o: Order = {
      id: r.id,
      seq: n(r.seq),
      ...(r.client_order_id ? { clientOrderId: r.client_order_id } : {}),
      marketId: r.market_id,
      userId: r.trader_id,
      side: r.side,
      outcome: r.outcome,
      price: r.price,
      quantity: n(r.quantity),
      filled: n(r.filled),
      filledNotional: n(r.filled_notional),
      tif: r.tif,
      status: r.status,
      revisions: r.revisions,
      createdAt: ms(r.created_at),
      updatedAt: ms(r.updated_at),
    };
    s.orders[o.id] = o;
    if (o.clientOrderId) s.clientOrderIndex[`${o.userId}:${o.clientOrderId}`] = o.id;
    insertOrder(s, s.markets[o.marketId], o);
  }

  const empty = (): OutcomeHolding => ({ shares: 0, reserved: 0, cost: 0, realized: 0 });
  for (const r of (await db.query("select * from positions")).rows) {
    const key = `${r.trader_id}:${r.market_id}`;
    const p = (s.positions[key] ??= { userId: r.trader_id, marketId: r.market_id, YES: empty(), NO: empty() });
    p[r.outcome as "YES" | "NO"] = { shares: n(r.shares), reserved: n(r.reserved), cost: n(r.cost), realized: n(r.realized) };
  }

  const total = n((await db.query("select count(*) from trades")).rows[0].count);
  const recent = await db.query("select * from (select * from trades order by seq desc limit $1) t order by seq", [MAX_TRADES]);
  s.trades = recent.rows.map(
    (r): Trade => ({
      id: r.id,
      seq: n(r.seq),
      marketId: r.market_id,
      type: r.type,
      quantity: n(r.quantity),
      takerOrderId: r.taker_order_id,
      makerOrderId: r.maker_order_id,
      takerUserId: r.taker_id,
      makerUserId: r.maker_id,
      takerSide: r.taker_side,
      takerOutcome: r.taker_outcome,
      makerSide: r.maker_side,
      makerOutcome: r.maker_outcome,
      takerPrice: r.taker_price,
      makerPrice: r.maker_price,
      yesPrice: r.yes_price,
      takerIsBid: r.taker_is_bid,
      timestamp: ms(r.executed_at),
    }),
  );
  s.tradesTrimmed = total - s.trades.length;

  for (const r of (await db.query("select * from settlements")).rows) {
    const payouts = (await db.query("select * from settlement_payouts where market_id = $1", [r.market_id])).rows;
    s.settlements[r.market_id] = {
      marketId: r.market_id,
      winner: r.winner,
      score: r.score,
      settledAt: ms(r.settled_at),
      cancelledOrders: r.cancelled_orders,
      totalPayout: n(r.total_payout),
      payouts: payouts.map((p) => ({
        userId: p.trader_id,
        winningShares: n(p.winning_shares),
        losingShares: n(p.losing_shares),
        payout: n(p.payout),
        pnl: n(p.pnl),
      })),
    };
  }

  // The in-memory journal starts empty; the full history stays in Postgres. Carry
  // current balances forward as opening balances so the in-memory audit holds.
  for (const [id, a] of Object.entries(s.accounts)) {
    s.openingBalances[acct.available(id)] = a.available;
    s.openingBalances[acct.reserved(id)] = a.reserved;
  }
  for (const m of Object.values(s.markets)) s.openingBalances[acct.collateral(m.id)] = m.collateral;
  s.openingBalances[acct.faucet] = s.externalFaucet;
  return s;
}
