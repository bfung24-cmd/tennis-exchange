/**
 * The browser mirror's handling of the anonymised trade tape (no database needed).
 * get_recent_trades() returns null trader and order ids for everyone but the caller.
 */
import { describe, expect, it } from "vitest";
import { buildMirror } from "./remote";
import { BOOK_OWNER } from "./config";

const ME = "11111111-0000-4000-8000-000000000001";

const trade = (over: Record<string, unknown>) => ({
  id: "trd_1", seq: 1, market_id: "m1", type: "MINT", quantity: 4,
  taker_order_id: null, maker_order_id: null, taker_id: null, maker_id: null,
  taker_side: "BUY", taker_outcome: "NO", maker_side: "BUY", maker_outcome: "YES",
  taker_price: 40, maker_price: 60, yes_price: 60, taker_is_bid: false, executed_at: "2026-11-29T00:00:00Z",
  ...over,
});

const rows = (trades: Record<string, unknown>[], traders: Record<string, unknown>[] = []) => ({
  markets: [], levels: [], traders, trades, settlements: [], payouts: [], matchStates: [],
});

describe("anonymous trade tape in the mirror", () => {
  it("maps other traders' hidden ids to the anonymous pseudo-trader", () => {
    const { exchange } = buildMirror(rows([trade({})]), null);
    expect(exchange.trades[0]).toMatchObject({ takerUserId: BOOK_OWNER, makerUserId: BOOK_OWNER, takerOrderId: "", makerOrderId: "" });
    expect(exchange.users[exchange.trades[0].takerUserId].name).toBe("Other traders");
  });

  it("keeps the caller's own side of a trade", () => {
    const { exchange } = buildMirror(
      rows([trade({ taker_id: ME, taker_order_id: "ord_9" })], [{ id: ME, display_name: "me", kind: "human" }]),
      ME,
    );
    expect(exchange.trades[0]).toMatchObject({ takerUserId: ME, takerOrderId: "ord_9", makerUserId: BOOK_OWNER });
    expect(Object.keys(exchange.users).sort()).toEqual([BOOK_OWNER, ME].sort());
  });

  it("leaves out settled demo markets, but keeps real ITF ones and any the viewer traded", () => {
    const market = (id: string, status: string, source?: string) => ({
      id, status, player_a: { id: "a", name: "A", shortName: "A. A", country: "", rank: 1, tour: "ATP" }, player_b: { id: "b", name: "B", shortName: "B. B", country: "", rank: 1, tour: "ATP" },
      match: { tour: "ATP", tournament: "T", round: "R", surface: "Hard", bestOf: 3, court: "", startsAt: 0, ...(source ? { source } : {}) },
      collateral: 0, pairs: 0, last_price: null, volume: 0, notional: 0, history: [], resolution: null,
    });
    const base = {
      markets: [market("ao-ms-sinner-shelton", "SETTLED"), market("ao-ws-gauff-paolini", "SETTLED"), market("itf-1-4-2-3", "SETTLED", "itf"), market("itf-1-4-5-6", "OPEN", "itf")],
      levels: [], traders: [],
      trades: [trade({ id: "t1", market_id: "ao-ms-sinner-shelton" }), trade({ id: "t2", market_id: "itf-1-4-5-6" })],
      settlements: [{ market_id: "ao-ms-sinner-shelton", winner: "YES", score: "6-1 6-1", settled_at: "2026-12-01T00:00:00Z", cancelled_orders: 0, total_payout: 0 }],
      payouts: [], matchStates: [],
    };
    const guest = buildMirror(base, null).exchange;
    expect(guest.marketOrder.sort()).toEqual(["itf-1-4-2-3", "itf-1-4-5-6"]);
    expect(guest.trades.map((t) => t.id)).toEqual(["t2"]);
    expect(guest.settlements).toEqual({});

    const trader = buildMirror({ ...base, positions: [{ market_id: "ao-ws-gauff-paolini", outcome: "YES", shares: 5, reserved: 0, cost: 250, realized: 0 }] }, ME).exchange;
    expect(trader.marketOrder.sort()).toEqual(["ao-ws-gauff-paolini", "itf-1-4-2-3", "itf-1-4-5-6"]);
  });
});
