/** View-model helpers shared by the markets table, terminal and intelligence pages. */
import { liquidity, marketStats, type ExchangeState, type Market } from "./engine";
import type { TennisState } from "./sim/live";
import type { MatchState } from "./tennis/types";

export type Phase = "LIVE" | "UPCOMING" | "FINISHED" | "SETTLED";

export function phaseOf(m: Market, match: MatchState | undefined): Phase {
  if (m.status === "SETTLED") return "SETTLED";
  if (match?.status === "FINISHED") return "FINISHED";
  if (match?.status === "LIVE") return "LIVE";
  return "UPCOMING";
}

export const lastName = (shortName: string) => shortName.split(" ").slice(1).join(" ") || shortName;

/** Ranking for display; real ITF players arrive without one (rank 0). */
export const rankLabel = (rank: number) => (rank > 0 ? `#${rank}` : "Unranked");

/** A real match from the ITF feed has started but its result isn't in yet (scores arrive after the match). */
export const awaitingResult = (match: MatchState | undefined, now: number) =>
  match?.source === "feed" && match.status === "SCHEDULED" && match.startsAt <= now;

export interface MarketRow {
  market: Market;
  match: MatchState | undefined;
  phase: Phase;
  price: number; // YES display price
  bestBid: number | null;
  bestAsk: number | null;
  spread: number | null;
  change: number;
  volume: number; // cents
  liquidity: number; // cents
  openInterest: number; // cents
  spark: number[];
}

export function marketRow(ex: ExchangeState, tennis: TennisState, id: string): MarketRow {
  const m = ex.markets[id];
  const match = tennis[id];
  const s = marketStats(ex, id);
  const hist = m.history;
  const step = Math.max(1, Math.floor(hist.length / 40));
  // Light smoothing so bid/ask bounce doesn't read as volatility.
  const sampled = hist.filter((_, i) => i % step === 0).map((h) => h.p);
  const spark = sampled.map((_, i) => {
    const w = sampled.slice(Math.max(0, i - 2), i + 1);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
  if (m.status !== "SETTLED") spark.push(Math.round(s.price));
  return {
    market: m,
    match,
    phase: phaseOf(m, match),
    price: m.status === "SETTLED" ? (m.resolution?.winner === "YES" ? 100 : 0) : s.price,
    bestBid: s.bestBid,
    bestAsk: s.bestAsk,
    spread: s.spread,
    change: s.change,
    volume: m.notional,
    liquidity: m.status === "OPEN" ? liquidity(ex, id) : 0,
    openInterest: m.pairs * 100,
    spark,
  };
}
