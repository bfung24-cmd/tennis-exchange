/**
 * Bridge between the tennis simulation and the exchange.
 *
 * - Starts matches at their scheduled time and plays points in real time.
 * - After every point, the live win-probability model becomes the market's
 *   fair value, so simulated traders re-price the book as the match unfolds.
 * - When a match finishes, trading is halted and the market waits for
 *   settlement (manual, using the official result or an override).
 */
import { execute, type ExchangeState } from "../engine";
import { liveWinProb } from "../tennis/model";
import { playPoint, startMatch } from "../tennis/match";
import type { MatchState, PointEvent } from "../tennis/types";
import type { Rng } from "./random";

export type TennisState = Record<string, MatchState>;

export function syncFairValue(ex: ExchangeState, m: MatchState): void {
  const market = ex.markets[m.marketId];
  if (!market) return;
  const p = Math.min(98, Math.max(2, liveWinProb(m) * 100));
  market.anchorValue = p;
  market.fairValue = p;
}

/** Advance every match to `now`. Returns notable events (breaks, sets, match). */
export function advanceMatches(
  ex: ExchangeState,
  tennis: TennisState,
  rng: Rng,
  now: number,
  /** Called when a match ends. Default: halt trading on the local engine. */
  onFinished: (marketId: string, at: number) => void = (id, at) => void execute(ex, { type: "SET_MARKET_STATUS", marketId: id, status: "CLOSED" }, at),
): PointEvent[] {
  const notable: PointEvent[] = [];
  for (const m of Object.values(tennis)) {
    const market = ex.markets[m.marketId];
    if (!market || market.status === "SETTLED") continue;
    if (m.status === "SCHEDULED" && m.startsAt <= now) {
      startMatch(m, m.startsAt);
      syncFairValue(ex, m);
    }
    let guard = 0;
    while (m.status === "LIVE" && m.nextPointAt <= now && guard++ < 2000) {
      const ev = playPoint(m, rng, m.nextPointAt);
      syncFairValue(ex, m);
      if (ev.tag && ev.tag !== "Ace" && ev.tag !== "Double fault") notable.push(ev);
      if ((m.status as MatchState["status"]) === "FINISHED") {
        // Halt trading: open orders are cancelled and escrow released.
        onFinished(m.marketId, m.finishedAt ?? now);
      }
    }
  }
  return notable;
}

/** Play the rest of a match instantly (admin "simulate to the end"). */
export function fastForward(ex: ExchangeState, m: MatchState, rng: Rng, now: number): void {
  if (m.status === "SCHEDULED") startMatch(m, now);
  let t = Math.max(now, m.nextPointAt);
  while (m.status === "LIVE") {
    playPoint(m, rng, t);
    t += 1000;
  }
  syncFairValue(ex, m);
}

export function liveMarketIds(tennis: TennisState): string[] {
  return Object.values(tennis)
    .filter((m) => m.status === "LIVE")
    .map((m) => m.marketId);
}
