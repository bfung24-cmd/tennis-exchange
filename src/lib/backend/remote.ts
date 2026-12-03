"use client";
/**
 * Supabase data source.
 *
 * Reads: builds a *mirror* of the exchange from what this user may see (public
 * market data + their own private rows) in the same ExchangeState shape the
 * engine uses, so every component and selector works unchanged. Other
 * traders' orders appear only as aggregated price levels owned by a
 * pseudo-trader, never as individual orders, and other traders' sides of the
 * trade tape are anonymous (the same pseudo-trader).
 *
 * Writes: RPCs that enqueue a command, then wait for the matching engine to
 * process it and return its result.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { acct, createExchangeState, emptyBooks, insertOrder, type ExchangeState, type Journal, type Market, type Order } from "../engine";
import type { TennisState } from "../sim/live";
import type { MatchState } from "../tennis/types";
import { BOOK_OWNER } from "./config";

type Row = Record<string, unknown>;
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));
const ms = (v: unknown) => (v ? new Date(v as string).getTime() : 0);

export interface MirrorRows {
  markets: Row[];
  levels: Row[]; // market_id, outcome, side, price, quantity, orders
  traders: Row[];
  trades: Row[];
  settlements: Row[];
  payouts: Row[];
  matchStates: Row[];
  account?: Row | null;
  positions?: Row[];
  orders?: Row[];
  activity?: Row[];
  ledger?: Row[]; // ledger_lines with embedded ledger_journals
}

/**
 * Settled simulated markets (the original demo fixtures, e.g. the Australian
 * Open) are history nobody needs to see once real ITF matches are listed, so
 * the site leaves them out. Their rows stay in the database: the ledger is
 * append-only and its audit covers them.
 */
export const isRetiredDemoMarket = (r: Row) => r.status === "SETTLED" && (r.match as { source?: string } | null)?.source !== "itf";

/** Pure: assemble an ExchangeState mirror (and the tennis feed) from rows. */
export function buildMirror(rows: MirrorRows, userId: string | null): { exchange: ExchangeState; tennis: TennisState } {
  // Keep any retired market the viewer traded in, so their portfolio history stays whole.
  const traded = new Set([...(rows.positions ?? []), ...(rows.orders ?? [])].map((r) => r.market_id as string));
  const retired = new Set(rows.markets.filter((r) => isRetiredDemoMarket(r) && !traded.has(r.id as string)).map((r) => r.id as string));
  if (retired.size) {
    const keep = (r: Row) => !retired.has(r.market_id as string);
    rows = {
      ...rows,
      markets: rows.markets.filter((r) => !retired.has(r.id as string)),
      trades: rows.trades.filter(keep),
      settlements: rows.settlements.filter(keep),
      matchStates: rows.matchStates.filter(keep),
    };
  }
  const s = createExchangeState();
  s.users[BOOK_OWNER] = { id: BOOK_OWNER, name: "Other traders", kind: "bot" };
  for (const t of rows.traders) s.users[t.id as string] = { id: t.id as string, name: t.display_name as string, kind: t.kind as "human" | "bot" };

  const fair = new Map(rows.matchStates.map((r) => [r.market_id as string, r.fair_value === null ? null : n(r.fair_value)]));
  for (const r of rows.markets) {
    const m: Market = {
      id: r.id as string,
      playerA: r.player_a as Market["playerA"],
      playerB: r.player_b as Market["playerB"],
      match: r.match as Market["match"],
      status: r.status as Market["status"],
      books: emptyBooks(),
      collateral: n(r.collateral),
      pairs: n(r.pairs),
      lastPrice: (r.last_price as number | null) ?? null,
      volume: n(r.volume),
      notional: n(r.notional),
      history: (r.history as Market["history"]) ?? [],
      resolution: (r.resolution as Market["resolution"]) ?? undefined,
      fairValue: fair.get(r.id as string) ?? 50,
      anchorValue: fair.get(r.id as string) ?? 50,
    };
    s.markets[m.id] = m;
    s.marketOrder.push(m.id);
  }
  s.marketOrder.sort((a, b) => s.markets[a].match.startsAt - s.markets[b].match.startsAt);

  // My orders (real), keyed so they can be netted out of the public levels.
  const mine = new Map<string, number>();
  for (const r of rows.orders ?? []) {
    const o: Order = {
      id: r.id as string,
      seq: n(r.seq),
      ...(r.client_order_id ? { clientOrderId: r.client_order_id as string } : {}),
      marketId: r.market_id as string,
      userId: r.trader_id as string,
      side: r.side as Order["side"],
      outcome: r.outcome as Order["outcome"],
      price: n(r.price),
      quantity: n(r.quantity),
      filled: n(r.filled),
      filledNotional: n(r.filled_notional),
      tif: r.tif as Order["tif"],
      status: r.status as Order["status"],
      revisions: n(r.revisions),
      createdAt: ms(r.created_at),
      updatedAt: ms(r.updated_at),
    };
    s.orders[o.id] = o;
    if ((o.status === "OPEN" || o.status === "PARTIAL") && s.markets[o.marketId]) {
      insertOrder(s, s.markets[o.marketId], o);
      const k = `${o.marketId}|${o.outcome}|${o.side}|${o.price}`;
      mine.set(k, (mine.get(k) ?? 0) + o.quantity - o.filled);
    }
  }

  // Everyone else's resting liquidity, one synthetic order per price level.
  for (const l of rows.levels) {
    const marketId = l.market_id as string;
    if (!s.markets[marketId]) continue;
    const k = `${marketId}|${l.outcome}|${l.side}|${l.price}`;
    const qty = n(l.quantity) - (mine.get(k) ?? 0);
    if (qty <= 0) continue;
    const o: Order = {
      id: `~${k}`,
      seq: 0,
      marketId,
      userId: BOOK_OWNER,
      side: l.side as Order["side"],
      outcome: l.outcome as Order["outcome"],
      price: n(l.price),
      quantity: qty,
      filled: 0,
      filledNotional: 0,
      tif: "GTC",
      status: "OPEN",
      revisions: 0,
      createdAt: 0,
      updatedAt: 0,
    };
    s.orders[o.id] = o;
    insertOrder(s, s.markets[marketId], o);
  }

  s.trades = rows.trades
    .map((r) => ({
      id: r.id as string,
      seq: n(r.seq),
      marketId: r.market_id as string,
      type: r.type as "TRANSFER",
      quantity: n(r.quantity),
      // Other traders are anonymous: their ids arrive as null and map to the pseudo-trader.
      takerOrderId: (r.taker_order_id as string | null) ?? "",
      makerOrderId: (r.maker_order_id as string | null) ?? "",
      takerUserId: (r.taker_id as string | null) ?? BOOK_OWNER,
      makerUserId: (r.maker_id as string | null) ?? BOOK_OWNER,
      takerSide: r.taker_side as "BUY",
      takerOutcome: r.taker_outcome as "YES",
      makerSide: r.maker_side as "BUY",
      makerOutcome: r.maker_outcome as "YES",
      takerPrice: n(r.taker_price),
      makerPrice: n(r.maker_price),
      yesPrice: n(r.yes_price),
      takerIsBid: Boolean(r.taker_is_bid),
      timestamp: ms(r.executed_at),
    }))
    .sort((a, b) => a.seq - b.seq);
  s.tradesTrimmed = 1; // the mirror only holds recent trades

  for (const r of rows.settlements) {
    s.settlements[r.market_id as string] = {
      marketId: r.market_id as string,
      winner: r.winner as "YES",
      score: r.score as string,
      settledAt: ms(r.settled_at),
      cancelledOrders: n(r.cancelled_orders),
      totalPayout: n(r.total_payout),
      payouts: rows.payouts
        .filter((p) => p.market_id === r.market_id)
        .map((p) => ({ userId: p.trader_id as string, winningShares: n(p.winning_shares), losingShares: n(p.losing_shares), payout: n(p.payout), pnl: n(p.pnl) })),
    };
  }

  if (userId) {
    const a = rows.account;
    s.accounts[userId] = { available: n(a?.available), reserved: n(a?.reserved) };
    if (!s.users[userId]) s.users[userId] = { id: userId, name: "You", kind: "human" };
    for (const r of rows.positions ?? []) {
      const key = `${userId}:${r.market_id}`;
      const zero = () => ({ shares: 0, reserved: 0, cost: 0, realized: 0 });
      const p = (s.positions[key] ??= { userId, marketId: r.market_id as string, YES: zero(), NO: zero() });
      p[r.outcome as "YES" | "NO"] = { shares: n(r.shares), reserved: n(r.reserved), cost: n(r.cost), realized: n(r.realized) };
    }
    s.activity = (rows.activity ?? [])
      .map((r) => ({
        id: r.id as string,
        userId,
        kind: r.kind as "FILL",
        marketId: (r.market_id as string) ?? undefined,
        orderId: (r.order_id as string) ?? undefined,
        side: (r.side as "BUY") ?? undefined,
        outcome: (r.outcome as "YES") ?? undefined,
        price: r.price === null ? undefined : n(r.price),
        quantity: r.quantity === null ? undefined : n(r.quantity),
        cashDelta: n(r.cash_delta),
        note: (r.note as string) ?? undefined,
        timestamp: ms(r.created_at),
      }))
      .sort((x, y) => x.timestamp - y.timestamp);

    // My side of the ledger: journals (only my lines are visible) with opening
    // balances chosen so the running balance ends at the live balance.
    const byJournal = new Map<string, Journal>();
    for (const l of rows.ledger ?? []) {
      const j = l.ledger_journals as Row;
      const id = l.journal_id as string;
      const journal =
        byJournal.get(id) ??
        ({
          id,
          seq: n(j?.seq),
          t: ms(j?.posted_at),
          type: j?.type as Journal["type"],
          marketId: (j?.market_id as string) ?? undefined,
          memo: (j?.memo as string) ?? undefined,
          lines: [],
        } as Journal);
      journal.lines.push({ account: l.account as string, amount: n(l.amount) });
      byJournal.set(id, journal);
    }
    s.journal = [...byJournal.values()].sort((x, y) => x.seq - y.seq);
    const sum = (key: string) => s.journal.reduce((t, j) => t + j.lines.filter((l) => l.account === key).reduce((u, l) => u + l.amount, 0), 0);
    s.openingBalances[acct.available(userId)] = s.accounts[userId].available - sum(acct.available(userId));
    s.openingBalances[acct.reserved(userId)] = s.accounts[userId].reserved - sum(acct.reserved(userId));
  }

  const tennis: TennisState = {};
  for (const r of rows.matchStates) tennis[r.market_id as string] = r.state as MatchState;
  return { exchange: s, tennis };
}

/** Settled markets stay listed (under "Finished") for this long after settling. */
export const RECENT_SETTLED_MS = 24 * 3600_000;

/** Fetch everything the mirror needs (public data + the signed-in user's rows). */
export async function fetchMirror(db: SupabaseClient, userId: string | null) {
  const must = <T,>(r: { data: T | null; error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message);
    return r.data as T;
  };
  // Egress matters (Supabase's free plan includes 5 GB a month), so fetch only what the site
  // shows: markets that are open or halted, plus those settled in the last day. Older settled
  // markets stay in the database; each carries a price history, so they add up quickly.
  const since = new Date(Date.now() - RECENT_SETTLED_MS).toISOString();
  const [openMarkets, recentMarkets, levels, traders, trades] = await Promise.all([
    db.from("markets").select("*").neq("status", "SETTLED"),
    db.from("markets").select("*").eq("status", "SETTLED").gt("updated_at", since),
    db.rpc("get_order_books"),
    // Only your own trader profile is readable (guests: none).
    userId ? db.from("traders").select("id, display_name, kind") : Promise.resolve({ data: [], error: null }),
    // Anonymised tape: trader and order ids are filled in only on your own side of a trade.
    db.rpc("get_recent_trades", { p_limit: 300 }),
  ]);
  const markets = [...must<Row[]>(openMarkets), ...must<Row[]>(recentMarkets)];
  const ids = markets.map((m) => m.id as string);
  const [settlements, matchStates] = ids.length
    ? await Promise.all([
        db.from("settlements").select("*").in("market_id", ids),
        db.from("match_states").select("market_id, state, fair_value").in("market_id", ids),
      ])
    : [{ data: [], error: null }, { data: [], error: null }];
  const rows: MirrorRows = {
    markets,
    levels: must(levels),
    traders: must(traders),
    trades: must<Row[]>(trades).filter((t) => ids.includes(t.market_id as string)),
    settlements: must(settlements),
    payouts: [],
    matchStates: must(matchStates),
  };
  if (userId) {
    const [account, positions, open, recent, activity, ledger, payouts] = await Promise.all([
      db.from("accounts").select("*").eq("trader_id", userId).maybeSingle(),
      db.from("positions").select("*").eq("trader_id", userId),
      db.from("orders").select("*").in("status", ["OPEN", "PARTIAL"]),
      db.from("orders").select("*").in("status", ["FILLED", "CANCELLED"]).order("updated_at", { ascending: false }).limit(150),
      db.from("activity").select("*").order("created_at", { ascending: false }).limit(300),
      db.from("ledger_lines").select("journal_id, account, amount, ledger_journals(seq, type, market_id, memo, posted_at)").order("id", { ascending: false }).limit(400),
      db.from("settlement_payouts").select("*"),
    ]);
    rows.account = must(account);
    rows.positions = must(positions);
    rows.orders = [...must<Row[]>(open), ...must<Row[]>(recent)];
    rows.activity = must(activity);
    rows.ledger = must(ledger);
    rows.payouts = must(payouts);
  }
  return buildMirror(rows, userId);
}

export interface CommandOutcome {
  status: "DONE" | "REJECTED" | "FAILED" | "TIMEOUT";
  result: Record<string, unknown> | null;
  error: string | null;
}

/** Call an enqueueing RPC and wait for the engine to process the command. */
export async function submitAndWait(db: SupabaseClient, fn: string, args: Record<string, unknown>, timeoutMs = 10_000): Promise<CommandOutcome> {
  const { data, error } = await db.rpc(fn, args);
  if (error) return { status: "REJECTED", result: null, error: error.message };
  const id = Number(data);
  const started = Date.now();
  let delay = 60;
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, delay));
    delay = Math.min(400, delay * 1.5);
    const r = await db.from("commands").select("status, result, error").eq("id", id).maybeSingle();
    if (r.data && r.data.status !== "PENDING") return r.data as CommandOutcome;
  }
  return { status: "TIMEOUT", result: null, error: "The matching engine hasn't processed this yet. It will apply in order; check Open orders shortly." };
}

/** Subscribe to every table the mirror depends on; RLS filters private rows per user. */
export function subscribeToChanges(db: SupabaseClient, onChange: (table: string) => void, onStatus?: (connected: boolean) => void): () => void {
  // `trades` isn't readable by clients; every trade also updates its `markets` row.
  const tables = ["markets", "match_states", "settlements", "orders", "accounts", "positions", "activity", "commands"];
  const channel = db.channel("exchange-changes");
  for (const table of tables) channel.on("postgres_changes", { event: "*", schema: "public", table }, () => onChange(table));
  channel.subscribe((status) => onStatus?.(status === "SUBSCRIBED"));
  return () => void db.removeChannel(channel);
}
