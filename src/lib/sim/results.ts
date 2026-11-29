/** Simulated match results: a winner drawn from the model and a plausible scoreline. */
import type { Market, Outcome } from "../engine";
import { randInt, type Rng } from "./random";

function setScore(rng: Rng, winnerTakes: boolean): string {
  const r = rng();
  let w: number, l: number, tb = "";
  if (r < 0.18) {
    w = 7;
    l = 6;
    tb = `(${randInt(rng, 0, 9)})`;
  } else if (r < 0.3) {
    w = 7;
    l = 5;
  } else {
    w = 6;
    l = randInt(rng, 0, 4);
  }
  return winnerTakes ? `${w}-${l}${tb}` : `${l}-${w}${tb}`;
}

/** Scoreline from the winner's perspective, e.g. "6-4 3-6 7-6(5)". */
export function simulateScore(rng: Rng, bestOf: 3 | 5): string {
  const need = bestOf === 5 ? 3 : 2;
  let won = 0;
  let lost = 0;
  const sets: string[] = [];
  while (won < need) {
    const winnerTakes = lost === need - 1 && won < need - 1 ? rng() < 0.6 : rng() < 0.72;
    if (winnerTakes) won++;
    else lost++;
    if (lost === need) {
      // Never let the "winner" lose; flip the last set.
      lost--;
      won++;
      sets.push(setScore(rng, true));
      continue;
    }
    sets.push(setScore(rng, winnerTakes));
  }
  return sets.join(" ");
}

export function simulateResult(rng: Rng, market: Market): { winner: Outcome; score: string } {
  const winner: Outcome = rng() * 100 < market.fairValue ? "YES" : "NO";
  return { winner, score: simulateScore(rng, market.match.bestOf) };
}
