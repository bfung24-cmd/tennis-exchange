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
});
