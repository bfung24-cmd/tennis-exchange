/**
 * Deterministic replay: rebuild the exchange purely from the command log.
 *
 * Every state change enters through `commands`, and each command runs with its
 * own received-at time as the clock, so re-executing the log from an empty
 * state must reproduce exactly what is in the tables. Commands marked FAILED
 * changed nothing when they ran, so they are skipped.
 *
 * Commands are replayed in the order the engine PROCESSED them, not by id.
 * Ids are handed out when a row is inserted, but transactions can commit out of
 * id order (a slow sign-up next to a fast order), and the engine only sees a
 * command once it is committed. Each command is processed in its own
 * transaction, one after another, so `processed_at` (the transaction's start
 * time) increases strictly in processing order; id breaks any theoretical tie.
 *
 *   DATABASE_URL=… npm run engine:verify-replay
 */
import { applyCommand, createExchangeState, type Command, type ExchangeState } from "../../../src/lib/engine";
import type { Db } from "../../shared/db";

export async function replayFromLog(db: Pick<Db, "query">): Promise<ExchangeState> {
  const { rows } = await db.query(
    "select id, type, payload, created_at from commands where status in ('DONE','REJECTED') order by processed_at, id",
  );
  let state = createExchangeState();
  let last = 0;
  for (const r of rows) {
    const now = Math.max(last, new Date(r.created_at).getTime());
    state = applyCommand(state, { ...r.payload, type: r.type } as Command, now).state;
    last = now;
  }
  return state;
}

export interface ReplayDiff {
  ok: boolean;
  differences: string[];
}

/** Compare a replayed state with what Postgres holds. */
export async function verifyReplay(db: Pick<Db, "query">): Promise<ReplayDiff> {
  const s = await replayFromLog(db);
  const diffs: string[] = [];
  const num = (v: unknown) => Number(v);

  for (const a of (await db.query("select trader_id, available, reserved from accounts")).rows) {
    const m = s.accounts[a.trader_id];
    if (!m || m.available !== num(a.available) || m.reserved !== num(a.reserved))
      diffs.push(`account ${a.trader_id}: db ${a.available}/${a.reserved}, replay ${m?.available}/${m?.reserved}`);
  }
  for (const o of (await db.query("select id, status, filled, price, quantity from orders")).rows) {
    const m = s.orders[o.id];
    if (!m || m.status !== o.status || m.filled !== num(o.filled) || m.price !== o.price || m.quantity !== num(o.quantity))
      diffs.push(`order ${o.id}: db ${o.status} ${o.filled}/${o.quantity}@${o.price}, replay ${m?.status} ${m?.filled}/${m?.quantity}@${m?.price}`);
  }
  const dbTrades = (await db.query("select id, quantity, yes_price from trades order by seq")).rows;
  const replayTrades = s.trades.slice(-dbTrades.length);
  if (s.tradesTrimmed === 0 && s.trades.length !== dbTrades.length) diffs.push(`trade count: db ${dbTrades.length}, replay ${s.trades.length}`);
  dbTrades.forEach((t, i) => {
    const r = replayTrades[i];
    if (!r || r.id !== t.id || r.quantity !== num(t.quantity) || r.yesPrice !== t.yes_price) diffs.push(`trade ${t.id} differs`);
  });
  for (const p of (await db.query("select trader_id, market_id, outcome, shares, cost, realized from positions")).rows) {
    const h = s.positions[`${p.trader_id}:${p.market_id}`]?.[p.outcome as "YES" | "NO"];
    if (!h || h.shares !== num(p.shares) || h.cost !== num(p.cost) || h.realized !== num(p.realized))
      diffs.push(`position ${p.trader_id}/${p.market_id}/${p.outcome} differs`);
  }
  const meta = (await db.query("select seq from engine_state")).rows[0];
  if (num(meta.seq) !== s.seq) diffs.push(`engine seq: db ${meta.seq}, replay ${s.seq}`);
  return { ok: diffs.length === 0, differences: diffs };
}
