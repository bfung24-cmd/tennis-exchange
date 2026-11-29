/**
 * Matching engine and accounting tests.
 *
 * Every test drives the engine through its public command interface and ends
 * with a full audit (ledger reconciliation, reservations, supply, collateral,
 * book ordering, trade/journal coverage, money conservation).
 */
import { beforeEach, describe, expect, it } from "vitest";
import {
  SequencedExchange,
  addMarket,
  applyCommand,
  audit,
  execute,
  createExchangeState,
  createMarket,
  depth,
  marketableLimit,
  orderHistory,
  portfolioSummary,
  quote,
  userLedger,
  userPositions,
  type Command,
  type ExchangeState,
  type Order,
  type PlaceOrderResult,
  type Result,
  type SettlementRecord,
  type Trade,
} from "./index";

const NOW = 1_800_000_000_000;
const USERS = ["alice", "bob", "carol", "dave"];
const START = 100_000; // $1,000.00 each

let s: ExchangeState;

function fresh(): ExchangeState {
  let st = createExchangeState();
  const player = (id: string) => ({ id, name: id, shortName: id, country: "XXX", rank: 1, tour: "ATP" as const });
  const match = { tour: "ATP" as const, tournament: "Test Open", round: "F", surface: "Hard" as const, bestOf: 3 as const, court: "1", startsAt: NOW };
  addMarket(st, createMarket("m1", player("A"), player("B"), match));
  addMarket(st, createMarket("m2", player("C"), player("D"), match));
  for (const u of USERS) st.users[u] = { id: u, name: u, kind: "human" };
  for (const u of USERS) st = applyCommand(st, { type: "DEPOSIT", userId: u, amount: START }, NOW).state;
  return st;
}

/** Run a command atomically and keep the new state. */
function run<T = unknown>(cmd: Command): Result<T> {
  const r = applyCommand<T>(s, cmd, NOW);
  s = r.state;
  return r.result;
}

type P = Omit<Extract<Command, { type: "PLACE_ORDER" }>, "type" | "marketId"> & { marketId?: string };
const place = (o: P) => run<PlaceOrderResult>({ type: "PLACE_ORDER", marketId: "m1", ...o });
const ok = <T,>(r: Result<T>): T => {
  if (!r.ok) throw new Error(`Expected success, got: ${r.error}`);
  return r.value;
};
const orderOf = (r: Result<PlaceOrderResult>) => ok(r).order;
const tradesOf = (r: Result<PlaceOrderResult>) => ok(r).trades;
const cash = (u: string) => s.accounts[u];
const holding = (u: string, o: "YES" | "NO", m = "m1") => s.positions[`${u}:${m}`]?.[o] ?? { shares: 0, reserved: 0, cost: 0, realized: 0 };
const book = (o: "YES" | "NO", side: "bids" | "asks", m = "m1") => s.markets[m].books[o][side].map((id) => s.orders[id]);

function expectClean() {
  const a = audit(s);
  expect(a.problems).toEqual([]);
  expect(a.totals.issued).toBe(USERS.length * START);
}

/** Give `u` YES (or NO) contracts at 50¢ by minting against `v`. */
function seedPosition(u: string, v: string, qty: number, outcome: "YES" | "NO" = "YES") {
  const otherOutcome = outcome === "YES" ? "NO" : "YES";
  place({ userId: u, side: "BUY", outcome, price: 50, quantity: qty });
  place({ userId: v, side: "BUY", outcome: otherOutcome, price: 50, quantity: qty });
}

beforeEach(() => {
  s = fresh();
});

/* -------------------------------------------------------------------------- */

describe("central limit order books", () => {
  it("keeps separate YES and NO books, each sorted by price then time", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 5 });
    place({ userId: "bob", side: "BUY", outcome: "YES", price: 42, quantity: 5 });
    place({ userId: "carol", side: "BUY", outcome: "YES", price: 40, quantity: 5 });
    place({ userId: "dave", side: "BUY", outcome: "NO", price: 30, quantity: 7 });

    expect(book("YES", "bids").map((o) => [o.userId, o.price])).toEqual([
      ["bob", 42],
      ["alice", 40],
      ["carol", 40],
    ]);
    expect(book("NO", "bids").map((o) => [o.userId, o.price])).toEqual([["dave", 30]]);
    expect(book("YES", "asks")).toEqual([]);
    // The NO bid at 30¢ is an implied YES ask at 70¢.
    expect(quote(s, s.markets.m1, "YES")).toMatchObject({ bestBid: 42, bestAsk: 70, spread: 28 });
    expect(quote(s, s.markets.m1, "NO")).toMatchObject({ bestBid: 30, bestAsk: 58 });
    expect(depth(s, s.markets.m1, "YES", "asks", 5)).toEqual([{ price: 70, quantity: 7, orders: 1, implied: 7 }]);
    expect(depth(s, s.markets.m1, "YES", "asks", 5, { implied: false })).toEqual([]);
    expectClean();
  });

  it("matches the best price first, then the earliest order at that price", () => {
    seedPosition("alice", "dave", 30);
    seedPosition("bob", "dave", 30);
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 60, quantity: 10 });
    place({ userId: "bob", side: "SELL", outcome: "YES", price: 58, quantity: 10 });
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 58, quantity: 10 });
    const fills = tradesOf(place({ userId: "carol", side: "BUY", outcome: "YES", price: 60, quantity: 25 })).map((t) => [t.makerUserId, t.makerPrice, t.quantity]);
    expect(fills).toEqual([
      ["bob", 58, 10],
      ["alice", 58, 10],
      ["alice", 60, 5],
    ]);
    expectClean();
  });

  it("applies price-time priority across the YES and NO books", () => {
    seedPosition("alice", "dave", 10);
    // dave's NO bid at 45 arrives first (implied YES ask 55); alice's direct YES ask at 55 arrives second.
    place({ userId: "dave", side: "BUY", outcome: "NO", price: 45, quantity: 4 });
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 55, quantity: 4 });
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 48, quantity: 4 }); // implied YES ask 52: better price
    const t = tradesOf(place({ userId: "carol", side: "BUY", outcome: "YES", price: 55, quantity: 10 }));
    expect(t.map((x) => [x.makerUserId, x.type, x.takerPrice, x.quantity])).toEqual([
      ["bob", "MINT", 52, 4], // best price
      ["dave", "MINT", 55, 4], // same price as alice, but earlier
      ["alice", "TRANSFER", 55, 2],
    ]);
    expectClean();
  });

  it("supports partial fills on both taker and maker", () => {
    place({ userId: "alice", side: "BUY", outcome: "NO", price: 40, quantity: 10 }); // implied YES ask 60
    const r = ok(place({ userId: "bob", side: "BUY", outcome: "YES", price: 60, quantity: 4 }));
    expect(r.order.status).toBe("FILLED");
    const maker = s.orders[book("NO", "bids")[0].id];
    expect([maker.status, maker.filled, maker.quantity]).toEqual(["PARTIAL", 4, 10]);

    const big = ok(place({ userId: "carol", side: "BUY", outcome: "YES", price: 60, quantity: 20 }));
    expect([big.order.status, big.order.filled]).toEqual(["PARTIAL", 6]);
    expect(book("YES", "bids").map((o) => [o.userId, o.quantity - o.filled])).toEqual([["carol", 14]]);
    expect(s.orders[maker.id].status).toBe("FILLED");
    expectClean();
  });

  it("executes at the maker's price and refunds the taker's price improvement", () => {
    place({ userId: "alice", side: "BUY", outcome: "NO", price: 45, quantity: 10 }); // implied YES ask 55
    const r = ok(place({ userId: "bob", side: "BUY", outcome: "YES", price: 70, quantity: 10 }));
    expect(r.trades[0]).toMatchObject({ takerPrice: 55, makerPrice: 45, yesPrice: 55 });
    expect(cash("bob")).toEqual({ available: START - 550, reserved: 0 });
    expect(r.order.filledNotional / r.order.filled).toBe(55);
    expectClean();
  });
});

describe("contract mechanics", () => {
  it("MINT: a YES buyer and a NO buyer fund a new pair with exactly $1", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 62, quantity: 10 });
    const t = tradesOf(place({ userId: "bob", side: "BUY", outcome: "NO", price: 38, quantity: 10 }));
    expect(t[0].type).toBe("MINT");
    expect(holding("alice", "YES").shares).toBe(10);
    expect(holding("bob", "NO").shares).toBe(10);
    expect(s.markets.m1).toMatchObject({ pairs: 10, collateral: 1000 });
    expectClean();
  });

  it("TRANSFER: existing contracts change hands, no collateral moves", () => {
    seedPosition("alice", "bob", 10);
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 65, quantity: 4 });
    const t = tradesOf(place({ userId: "carol", side: "BUY", outcome: "YES", price: 65, quantity: 4 }));
    expect(t[0].type).toBe("TRANSFER");
    expect(s.markets.m1.collateral).toBe(1000);
    expect(holding("alice", "YES")).toMatchObject({ shares: 6, realized: 4 * 15 });
    expect(holding("carol", "YES").shares).toBe(4);
    expectClean();
  });

  it("MERGE: a YES seller and a NO seller burn a pair and split the $1", () => {
    seedPosition("alice", "bob", 10);
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 52, quantity: 10 });
    const t = tradesOf(place({ userId: "bob", side: "SELL", outcome: "NO", price: 48, quantity: 10 }));
    expect(t[0].type).toBe("MERGE");
    expect(s.markets.m1).toMatchObject({ pairs: 0, collateral: 0 });
    expect(cash("alice").available).toBe(START - 500 + 520);
    expect(cash("bob").available).toBe(START - 500 + 480);
    expectClean();
  });

  it("YES and NO are complementary: buying NO at 30¢ pays off exactly like being short YES from 70¢", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 70, quantity: 10 });
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 30, quantity: 10 });
    for (const winner of ["YES", "NO"] as const) {
      const snapshot = s;
      run({ type: "SETTLE_MARKET", marketId: "m1", winner, score: "" });
      const pnlBob = cash("bob").available - START;
      const pnlAlice = cash("alice").available - START;
      // The two sides are zero-sum.
      expect(pnlAlice + pnlBob).toBe(0);
      expect(pnlBob).toBe(winner === "NO" ? 700 : -300);
      expectClean();
      s = snapshot;
    }
  });

  it("only accepts whole-cent prices from $0.01 to $0.99", () => {
    for (const price of [0, 100, -5, 1.5, NaN]) {
      const r = place({ userId: "alice", side: "BUY", outcome: "YES", price, quantity: 1 });
      expect(r.ok).toBe(false);
    }
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 1, quantity: 1 }).ok).toBe(true);
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 99, quantity: 1 }).ok).toBe(true);
    expectClean();
  });
});

describe("accounting", () => {
  it("reserves collateral on submit and releases only the unfilled remainder on cancel", () => {
    const o = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 }));
    expect(cash("alice")).toEqual({ available: START - 400, reserved: 400 });
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 60, quantity: 4 }); // fills 4 of alice's
    expect(cash("alice")).toEqual({ available: START - 400, reserved: 240 });
    ok(run({ type: "CANCEL_ORDER", userId: "alice", orderId: o.id }));
    expect(cash("alice")).toEqual({ available: START - 160, reserved: 0 });
    expect(s.orders[o.id]).toMatchObject({ status: "CANCELLED", filled: 4 });
    expectClean();
  });

  it("reserves contracts for sell orders and releases them on cancel", () => {
    seedPosition("alice", "bob", 10);
    const o = orderOf(place({ userId: "alice", side: "SELL", outcome: "YES", price: 70, quantity: 6 }));
    expect(holding("alice", "YES")).toMatchObject({ shares: 10, reserved: 6 });
    expect(place({ userId: "alice", side: "SELL", outcome: "YES", price: 72, quantity: 5 }).ok).toBe(false);
    ok(run({ type: "CANCEL_ORDER", userId: "alice", orderId: o.id }));
    expect(holding("alice", "YES").reserved).toBe(0);
    expectClean();
  });

  it("tracks realised and unrealised P&L", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 });
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 60, quantity: 10 }); // alice long 10 @ 40
    place({ userId: "alice", side: "SELL", outcome: "YES", price: 55, quantity: 4 });
    place({ userId: "carol", side: "BUY", outcome: "YES", price: 55, quantity: 4 }); // sells 4 @ 55
    expect(holding("alice", "YES")).toMatchObject({ shares: 6, cost: 240, realized: 60 });
    // Make a tight market at 49/51 so the mark is 50.
    place({ userId: "dave", side: "BUY", outcome: "YES", price: 49, quantity: 1 });
    place({ userId: "dave", side: "BUY", outcome: "NO", price: 49, quantity: 1 });
    const [p] = userPositions(s, "alice");
    expect(p).toMatchObject({ shares: 6, avgPrice: 40, markPrice: 50, value: 300, unrealized: 60, realized: 60 });
    const sum = portfolioSummary(s, "alice");
    expect(sum.realized).toBe(60);
    expect(sum.equity).toBe(cash("alice").available + cash("alice").reserved + 300);
    expectClean();
  });

  it("writes a balanced double-entry journal for every cash movement", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 }); // RESERVE
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 70, quantity: 10 }); // RESERVE + TRADE (mint at 60 for bob, refund 10/share)
    const types = s.journal.map((j) => j.type);
    expect(types).toEqual(["DEPOSIT", "DEPOSIT", "DEPOSIT", "DEPOSIT", "RESERVE", "RESERVE", "TRADE"]);
    const trade = s.journal[6];
    expect(trade.lines).toEqual(
      expect.arrayContaining([
        { account: "user:bob:reserved", amount: -700 },
        { account: "user:bob:available", amount: 100 },
        { account: "user:alice:reserved", amount: -400 },
        { account: "market:m1:collateral", amount: 1000 },
      ]),
    );
    for (const j of s.journal) expect(j.lines.reduce((x, l) => x + l.amount, 0)).toBe(0);
    // Running balance in the user ledger ends at the live balance.
    const rows = userLedger(s, "bob");
    expect(rows[0].available).toBe(cash("bob").available);
    expect(rows[0].reserved).toBe(cash("bob").reserved);
    expectClean();
  });

  it("keeps filled and cancelled orders in order history with average price", () => {
    const o = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 60, quantity: 10 }));
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 45, quantity: 3 }); // fills 3 at 60 (alice is maker)
    run({ type: "CANCEL_ORDER", userId: "alice", orderId: o.id });
    const [h] = orderHistory(s, "alice");
    expect(h).toMatchObject({ id: o.id, status: "CANCELLED", filled: 3, filledNotional: 180 });
  });
});

describe("order modification", () => {
  it("reducing size keeps time priority and releases the excess reservation", () => {
    const a = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 }));
    place({ userId: "bob", side: "BUY", outcome: "YES", price: 40, quantity: 10 });
    ok(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, quantity: 6 }));
    expect(book("YES", "bids").map((o) => o.userId)).toEqual(["alice", "bob"]);
    expect(cash("alice")).toEqual({ available: START - 240, reserved: 240 });
    expectClean();
  });

  it("changing price or increasing size loses time priority", () => {
    const a = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 }));
    place({ userId: "bob", side: "BUY", outcome: "YES", price: 40, quantity: 10 });
    ok(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, quantity: 12 }));
    expect(book("YES", "bids").map((o) => o.userId)).toEqual(["bob", "alice"]);
    expect(cash("alice").reserved).toBe(480);
    ok(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, price: 41 }));
    expect(book("YES", "bids").map((o) => [o.userId, o.price])).toEqual([
      ["alice", 41],
      ["bob", 40],
    ]);
    expect(cash("alice").reserved).toBe(492);
    expectClean();
  });

  it("re-matches when the new price crosses the book", () => {
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 45, quantity: 5 }); // implied YES ask 55
    const a = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 50, quantity: 8 }));
    const r = ok(run<{ trades: Trade[]; order: Order }>({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, price: 56 }));
    expect(r.trades.map((t) => [t.takerPrice, t.quantity])).toEqual([[55, 5]]);
    expect(s.orders[a.id]).toMatchObject({ status: "PARTIAL", filled: 5, price: 56 });
    // 3 left reserved at 56; the 5 filled at 55 got 1¢ each back.
    expect(cash("alice")).toEqual({ available: START - 275 - 168, reserved: 168 });
    expectClean();
  });

  it("rejects invalid modifications without changing anything", () => {
    const a = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 50, quantity: 10 }));
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 50, quantity: 4 });
    const before = s;
    expect(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, quantity: 4 }).ok).toBe(false); // ≤ filled
    expect(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, quantity: 999_999 }).ok).toBe(false); // too expensive
    expect(run({ type: "MODIFY_ORDER", userId: "bob", orderId: a.id, price: 51 }).ok).toBe(false); // not owner
    expect(run({ type: "MODIFY_ORDER", userId: "alice", orderId: a.id, price: 100 }).ok).toBe(false);
    expect(s.orders).toEqual(before.orders);
    expect(s.accounts).toEqual(before.accounts);
    expectClean();
  });
});

describe("validation and safety", () => {
  it("prevents spending more than the available balance", () => {
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 50, quantity: 2001 }).ok).toBe(false);
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 50, quantity: 2000 }).ok).toBe(true); // exactly $1,000
    expect(cash("alice")).toEqual({ available: 0, reserved: START });
    expect(place({ userId: "alice", side: "BUY", outcome: "NO", price: 1, quantity: 1 }).ok).toBe(false);
    expectClean();
  });

  it("rejects selling contracts you don't own (no naked shorts)", () => {
    expect(place({ userId: "alice", side: "SELL", outcome: "YES", price: 50, quantity: 1 }).ok).toBe(false);
    expectClean();
  });

  it("rejects orders on halted or settled markets and cancels resting orders on halt", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 10 });
    ok(run({ type: "SET_MARKET_STATUS", marketId: "m1", status: "CLOSED" }));
    expect(cash("alice")).toEqual({ available: START, reserved: 0 });
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 1 }).ok).toBe(false);
    ok(run({ type: "SET_MARKET_STATUS", marketId: "m1", status: "OPEN" }));
    expect(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 1 }).ok).toBe(true);
    expectClean();
  });

  it("never executes the same client order id twice", () => {
    const first = ok(place({ userId: "alice", side: "BUY", outcome: "YES", price: 60, quantity: 10, clientOrderId: "click-1" }));
    const balance = { ...cash("alice") };
    const again = ok(place({ userId: "alice", side: "BUY", outcome: "YES", price: 60, quantity: 10, clientOrderId: "click-1" }));
    expect(again.duplicate).toBe(true);
    expect(again.order.id).toBe(first.order.id);
    expect(cash("alice")).toEqual(balance);
    expect(book("YES", "bids").length).toBe(1);
    // Another user may reuse the same client id.
    expect(ok(place({ userId: "bob", side: "BUY", outcome: "YES", price: 60, quantity: 1, clientOrderId: "click-1" })).duplicate).toBe(false);
    expectClean();
  });

  it("cannot cancel twice, cancel someone else's order, or cancel a filled order", () => {
    const o = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 5 }));
    expect(run({ type: "CANCEL_ORDER", userId: "bob", orderId: o.id }).ok).toBe(false);
    expect(run({ type: "CANCEL_ORDER", userId: "alice", orderId: o.id }).ok).toBe(true);
    expect(run({ type: "CANCEL_ORDER", userId: "alice", orderId: o.id }).ok).toBe(false);
    const f = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 40, quantity: 5 }));
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 60, quantity: 5 });
    expect(s.orders[f.id].status).toBe("FILLED");
    expect(run({ type: "CANCEL_ORDER", userId: "alice", orderId: f.id }).ok).toBe(false);
    expectClean();
  });

  it("prevents self-trades by cancelling the incoming order", () => {
    place({ userId: "alice", side: "BUY", outcome: "NO", price: 50, quantity: 5 }); // implied YES ask 50
    const r = ok(place({ userId: "alice", side: "BUY", outcome: "YES", price: 55, quantity: 5 }));
    expect(r.order.status).toBe("CANCELLED");
    expect(r.trades).toEqual([]);
    expect(cash("alice").reserved).toBe(250);
    expectClean();
  });

  it("IOC orders fill what they can and never rest", () => {
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 45, quantity: 3 });
    const r = ok(place({ userId: "alice", side: "BUY", outcome: "YES", price: 55, quantity: 10, tif: "IOC" }));
    expect([r.order.status, r.order.filled]).toEqual(["CANCELLED", 3]);
    expect(book("YES", "bids")).toEqual([]);
    expect(cash("alice").reserved).toBe(0);
    expectClean();
  });

  it("market-order pricing walks both books to the worst price needed", () => {
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 45, quantity: 10 }); // YES 55
    seedPosition("carol", "dave", 10);
    place({ userId: "carol", side: "SELL", outcome: "YES", price: 60, quantity: 10 });
    expect(marketableLimit(s, "m1", "alice", "BUY", "YES", 5)).toMatchObject({ limit: 55, fillable: 5 });
    expect(marketableLimit(s, "m1", "alice", "BUY", "YES", 15)).toMatchObject({ limit: 60, fillable: 15, notional: 550 + 300 });
    expect(marketableLimit(s, "m1", "alice", "BUY", "YES", 50)).toMatchObject({ limit: 60, fillable: 20 });
    expect(marketableLimit(s, "m1", "alice", "SELL", "YES", 5)).toBeNull();
  });

  it("rolls back the whole command if an engine invariant fails mid-way", () => {
    const o = orderOf(place({ userId: "alice", side: "BUY", outcome: "NO", price: 45, quantity: 5 }));
    // Corrupt the state on purpose: a FILLED order left on the book.
    s = JSON.parse(JSON.stringify(s));
    s.orders[o.id].status = "FILLED";
    const before = s;
    const r = run({ type: "PLACE_ORDER", userId: "bob", marketId: "m1", side: "BUY", outcome: "YES", price: 60, quantity: 5 });
    expect(r.ok).toBe(false);
    expect(s).toBe(before); // nothing changed, not even the reservation
  });
});

describe("simultaneous orders through the sequencer", () => {
  it("serialises a race for limited liquidity: fills follow arrival order and never exceed supply", async () => {
    place({ userId: "dave", side: "BUY", outcome: "NO", price: 40, quantity: 10 }); // 10 YES available at 60
    const ex = new SequencedExchange(s, () => NOW);
    const results = await Promise.all(
      ["alice", "bob", "carol"].map((u) =>
        ex.submit<PlaceOrderResult>({ type: "PLACE_ORDER", userId: u, marketId: "m1", side: "BUY", outcome: "YES", price: 60, quantity: 6 }),
      ),
    );
    const filled = results.map((r) => (r.ok ? r.value.order.filled : -1));
    expect(filled).toEqual([6, 4, 0]);
    s = ex.getState();
    expect(s.markets.m1.pairs).toBe(10);
    expect(book("YES", "bids").map((o) => [o.userId, o.quantity - o.filled])).toEqual([
      ["bob", 2],
      ["carol", 6],
    ]);
    expectClean();
  });

  it("rejects a simultaneous double-spend of the same balance", async () => {
    const ex = new SequencedExchange(s, () => NOW);
    const [a, b] = await Promise.all([
      ex.submit({ type: "PLACE_ORDER", userId: "alice", marketId: "m1", side: "BUY", outcome: "YES", price: 70, quantity: 1000 }),
      ex.submit({ type: "PLACE_ORDER", userId: "alice", marketId: "m2", side: "BUY", outcome: "YES", price: 70, quantity: 1000 }),
    ]);
    expect([a.ok, b.ok]).toEqual([true, false]);
    s = ex.getState();
    expect(cash("alice")).toEqual({ available: START - 70_000, reserved: 70_000 });
    expectClean();
  });

  it("a cancel racing a fill can never execute the same contracts twice", async () => {
    const maker = orderOf(place({ userId: "alice", side: "BUY", outcome: "YES", price: 50, quantity: 10 }));
    const ex = new SequencedExchange(s, () => NOW);
    const [fill1, cancel, fill2] = await Promise.all([
      ex.submit<PlaceOrderResult>({ type: "PLACE_ORDER", userId: "bob", marketId: "m1", side: "BUY", outcome: "NO", price: 50, quantity: 6 }),
      ex.submit({ type: "CANCEL_ORDER", userId: "alice", orderId: maker.id }),
      ex.submit<PlaceOrderResult>({ type: "PLACE_ORDER", userId: "carol", marketId: "m1", side: "BUY", outcome: "NO", price: 50, quantity: 6 }),
    ]);
    expect(fill1.ok && fill1.value.order.filled).toBe(6);
    expect(cancel.ok).toBe(true);
    expect(fill2.ok && fill2.value.order.filled).toBe(0); // nothing left: rests instead
    s = ex.getState();
    expect(s.orders[maker.id]).toMatchObject({ status: "CANCELLED", filled: 6 });
    expectClean();
  });

  it("executes concurrent duplicate submissions exactly once", async () => {
    place({ userId: "dave", side: "BUY", outcome: "NO", price: 40, quantity: 100 });
    const ex = new SequencedExchange(s, () => NOW);
    const cmd: Command = { type: "PLACE_ORDER", userId: "alice", marketId: "m1", side: "BUY", outcome: "YES", price: 60, quantity: 10, clientOrderId: "dbl" };
    const rs = await Promise.all([ex.submit<PlaceOrderResult>(cmd), ex.submit<PlaceOrderResult>(cmd), ex.submit<PlaceOrderResult>(cmd)]);
    expect(rs.map((r) => r.ok && r.value.duplicate)).toEqual([false, true, true]);
    s = ex.getState();
    expect(holding("alice", "YES").shares).toBe(10);
    expect(s.trades.length).toBe(1);
    expectClean();
  });
});

describe("settlement", () => {
  it("pays $1 per winning contract, $0 per losing contract, and records every payout", () => {
    place({ userId: "alice", side: "BUY", outcome: "YES", price: 62, quantity: 10 });
    place({ userId: "bob", side: "BUY", outcome: "NO", price: 38, quantity: 10 });
    place({ userId: "carol", side: "BUY", outcome: "YES", price: 20, quantity: 10 }); // resting, refunded
    seedPosition("dave", "alice", 5, "NO"); // dave NO 5 @50, alice YES 5 more @50

    const rec = ok(run<SettlementRecord>({ type: "SETTLE_MARKET", marketId: "m1", winner: "YES", score: "6-4 6-4" }));
    expect(rec.totalPayout).toBe(1500);
    expect(rec.cancelledOrders).toBe(1);
    expect(rec.payouts.find((p) => p.userId === "alice")).toEqual({ userId: "alice", winningShares: 15, losingShares: 0, payout: 1500, pnl: 1500 - 620 - 250 });
    expect(rec.payouts.find((p) => p.userId === "bob")).toEqual({ userId: "bob", winningShares: 0, losingShares: 10, payout: 0, pnl: -380 });
    expect(cash("alice").available).toBe(START - 620 - 250 + 1500);
    expect(cash("bob").available).toBe(START - 380);
    expect(cash("carol")).toEqual({ available: START, reserved: 0 });
    expect(holding("bob", "NO")).toMatchObject({ shares: 0, realized: -380 });
    expect(s.markets.m1).toMatchObject({ status: "SETTLED", collateral: 0, pairs: 0 });
    expect(s.settlements.m1.winner).toBe("YES");
    expect(s.journal.filter((j) => j.type === "SETTLEMENT").length).toBe(1); // only winners receive cash
    expect(run({ type: "SETTLE_MARKET", marketId: "m1", winner: "NO", score: "" }).ok).toBe(false);
    expectClean();
  });
});

describe("randomised stress test", () => {
  it("keeps every accounting invariant across thousands of random commands", () => {
    // Drive the engine directly on a mutable state, as a matching server would
    // (applyCommand's copy-on-write is exercised by the other tests).
    s = JSON.parse(JSON.stringify(s));
    const fast = <T,>(cmd: Command): Result<T> => execute<T>(s, cmd, NOW);
    const place = (o: P) => fast<PlaceOrderResult>({ type: "PLACE_ORDER", marketId: "m1", ...o });
    const run = fast;
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
    let rejected = 0;
    for (let i = 0; i < 6000; i++) {
      const userId = pick(USERS);
      const marketId = pick(["m1", "m2"]);
      const roll = rnd();
      let r: Result<unknown>;
      if (roll < 0.75) {
        r = place({
          userId,
          marketId,
          side: rnd() < 0.55 ? "BUY" : "SELL",
          outcome: rnd() < 0.5 ? "YES" : "NO",
          price: 1 + Math.floor(rnd() * 99),
          quantity: 1 + Math.floor(rnd() * 40),
          tif: rnd() < 0.15 ? "IOC" : "GTC",
          clientOrderId: rnd() < 0.05 ? `c${Math.floor(rnd() * 50)}` : undefined,
        });
      } else {
        const mine = Object.values(s.orders).filter((o) => o.userId === userId && (o.status === "OPEN" || o.status === "PARTIAL"));
        if (!mine.length) continue;
        const o = pick(mine);
        r =
          roll < 0.88
            ? run({ type: "CANCEL_ORDER", userId, orderId: o.id })
            : run({ type: "MODIFY_ORDER", userId, orderId: o.id, price: 1 + Math.floor(rnd() * 99), quantity: o.filled + 1 + Math.floor(rnd() * 30) });
      }
      if (!r.ok) rejected++;
      if (i % 500 === 0) expectClean();
    }
    expectClean();
    expect(s.trades.length).toBeGreaterThan(500);
    expect(rejected).toBeGreaterThan(0);
    run({ type: "SETTLE_MARKET", marketId: "m1", winner: "YES", score: "" });
    run({ type: "SETTLE_MARKET", marketId: "m2", winner: "NO", score: "" });
    expectClean();
    for (const u of USERS) expect(cash(u).reserved).toBe(0);
    const total = USERS.reduce((x, u) => x + cash(u).available, 0);
    expect(total).toBe(USERS.length * START); // all collateral returned to users
  }, 30_000);
});
