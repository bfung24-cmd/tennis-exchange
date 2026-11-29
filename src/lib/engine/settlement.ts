/**
 * Market lifecycle: halt / reopen trading, and settlement.
 *
 * Settlement pays $1 per winning contract out of the market's collateral and
 * expires losing contracts at $0. Because YES and NO are only created in pairs
 * (each backed by $1), collateral always covers the payout exactly; the
 * engine refuses to settle if it would not.
 */
import { PAYOUT, restingIds } from "./book";
import { EngineInvariantError, acct, logActivity, post, removeShares } from "./ledger";
import { cancelOrder } from "./matching";
import type { ExchangeState, Outcome, Result, SettlementPayout, SettlementRecord } from "./types";

function cancelBook(state: ExchangeState, marketId: string, now: number, note: string): number {
  const m = state.markets[marketId];
  let n = 0;
  for (const id of restingIds(m)) if (cancelOrder(state, id, null, now, note).ok) n++;
  return n;
}

export function setMarketStatus(state: ExchangeState, marketId: string, status: "OPEN" | "CLOSED", now: number): Result<{ cancelled: number }> {
  const m = state.markets[marketId];
  if (!m) return { ok: false, error: "Market not found." };
  if (m.status === "SETTLED") return { ok: false, error: "Market is already settled." };
  if (m.status === status) return { ok: false, error: `Market is already ${status === "OPEN" ? "open" : "halted"}.` };
  const cancelled = status === "CLOSED" ? cancelBook(state, marketId, now, "Cancelled: trading halted") : 0;
  m.status = status;
  return { ok: true, value: { cancelled } };
}

export function settleMarket(state: ExchangeState, marketId: string, winner: Outcome, score: string, now: number): Result<SettlementRecord> {
  const m = state.markets[marketId];
  if (!m) return { ok: false, error: "Market not found." };
  if (m.status === "SETTLED") return { ok: false, error: "Market is already settled." };
  if (winner !== "YES" && winner !== "NO") return { ok: false, error: "Winner must be YES or NO." };

  const cancelledOrders = cancelBook(state, marketId, now, "Cancelled: market settled");
  const loser: Outcome = winner === "YES" ? "NO" : "YES";
  const payouts: SettlementPayout[] = [];

  for (const p of Object.values(state.positions)) {
    if (p.marketId !== marketId) continue;
    const win = p[winner];
    const lose = p[loser];
    if (win.shares === 0 && lose.shares === 0) continue;
    if (win.reserved || lose.reserved) throw new EngineInvariantError("Reserved contracts remain after cancelling the book");
    const payout = win.shares * PAYOUT;
    const pnl = payout - win.cost - lose.cost;
    const entry: SettlementPayout = { userId: p.userId, winningShares: win.shares, losingShares: lose.shares, payout, pnl };
    if (win.shares) removeShares(win, win.shares, PAYOUT); // winners settle at $1
    if (lose.shares) removeShares(lose, lose.shares, 0); // losers settle at $0
    post(state, { t: now, type: "SETTLEMENT", marketId, memo: `${entry.winningShares} winning × $1, ${entry.losingShares} losing × $0` }, [
      { account: acct.collateral(marketId), amount: -payout },
      { account: acct.available(p.userId), amount: payout },
    ]);
    logActivity(state, {
      userId: p.userId,
      kind: "SETTLEMENT",
      marketId,
      outcome: winner,
      quantity: entry.winningShares,
      cashDelta: payout,
      note: `${entry.winningShares} winning at $1.00, ${entry.losingShares} losing at $0.00. P&L ${pnl >= 0 ? "+" : "−"}$${(Math.abs(pnl) / 100).toFixed(2)}`,
      timestamp: now,
    });
    payouts.push(entry);
  }

  if (m.collateral !== 0) throw new EngineInvariantError(`Collateral mismatch on ${marketId}: ${m.collateral} left after payout`);
  m.pairs = 0;
  m.status = "SETTLED";
  m.resolution = { winner, score, settledAt: now };
  const record: SettlementRecord = {
    marketId,
    winner,
    score,
    settledAt: now,
    cancelledOrders,
    totalPayout: payouts.reduce((s, x) => s + x.payout, 0),
    payouts: payouts.sort((a, b) => b.payout - a.payout),
  };
  state.settlements[marketId] = record;
  return { ok: true, value: record };
}
