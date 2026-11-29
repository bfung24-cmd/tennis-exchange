/**
 * Live win-probability model.
 *
 * Classic hierarchical Markov model of tennis: if player A wins a point on
 * serve with probability pA and player B with pB (independent, identically
 * distributed points), the probability of winning a game, tiebreak, set and
 * match from ANY score can be computed exactly by recursion.
 *
 * Simplifications: every set (including the decider) ends in a standard
 * 7-point tiebreak at 6-6, and for future sets we average over who serves first.
 */
import type { MatchState } from "./types";

/** P(server wins the game) from server points a, receiver points b. */
export function gameProb(p: number, a = 0, b = 0): number {
  if (a >= 4 && a - b >= 2) return 1;
  if (b >= 4 && b - a >= 2) return 0;
  const q = 1 - p;
  if (a >= 3 && b >= 3) {
    const deuce = (p * p) / (p * p + q * q);
    if (a === b) return deuce;
    return a > b ? p + q * deuce : p * deuce;
  }
  return p * gameProb(p, a + 1, b) + q * gameProb(p, a, b + 1);
}

/** Server of tiebreak point n (0-based) given who served point 0. */
export function tiebreakServer(n: number, first: 0 | 1): 0 | 1 {
  return Math.floor((n + 1) / 2) % 2 === 0 ? first : ((1 - first) as 0 | 1);
}

export function createModel(pA: number, pB: number, bestOf: 3 | 5) {
  const need = Math.ceil(bestOf / 2);
  const tbMemo = new Map<string, number>();
  const setMemo = new Map<string, number>();
  const matchMemo = new Map<string, number>();

  /** P(A wins tiebreak) from points a-b, given who served the first tiebreak point. */
  function tiebreak(a: number, b: number, first: 0 | 1): number {
    if (a >= 7 && a - b >= 2) return 1;
    if (b >= 7 && b - a >= 2) return 0;
    if (a >= 6 && b >= 6 && a === b) {
      // From here every pair of points has one serve each.
      const x = pA * (1 - pB);
      const y = (1 - pA) * pB;
      return x / (x + y);
    }
    const key = `${a},${b},${first}`;
    const hit = tbMemo.get(key);
    if (hit !== undefined) return hit;
    const server = tiebreakServer(a + b, first);
    const p = server === 0 ? pA : 1 - pB;
    const v = p * tiebreak(a + 1, b, first) + (1 - p) * tiebreak(a, b + 1, first);
    tbMemo.set(key, v);
    return v;
  }

  /** P(A wins set) from games gA-gB with `aServes` serving the next game. */
  function set(gA: number, gB: number, aServes: boolean): number {
    if ((gA >= 6 && gA - gB >= 2) || gA === 7) return 1;
    if ((gB >= 6 && gB - gA >= 2) || gB === 7) return 0;
    if (gA === 6 && gB === 6) return tiebreak(0, 0, aServes ? 0 : 1);
    const key = `${gA},${gB},${aServes}`;
    const hit = setMemo.get(key);
    if (hit !== undefined) return hit;
    const g = aServes ? gameProb(pA) : 1 - gameProb(pB);
    const v = g * set(gA + 1, gB, !aServes) + (1 - g) * set(gA, gB + 1, !aServes);
    setMemo.set(key, v);
    return v;
  }

  /** P(A wins match) at the start of a set with sets sA-sB. */
  function match(sA: number, sB: number): number {
    if (sA === need) return 1;
    if (sB === need) return 0;
    const key = `${sA},${sB}`;
    const hit = matchMemo.get(key);
    if (hit !== undefined) return hit;
    const s = 0.5 * (set(0, 0, true) + set(0, 0, false));
    const v = s * match(sA + 1, sB) + (1 - s) * match(sA, sB + 1);
    matchMemo.set(key, v);
    return v;
  }

  return { tiebreak, set, match };
}

/** Pre-match probability that A wins. */
export function preMatchProb(pA: number, pB: number, bestOf: 3 | 5): number {
  return createModel(pA, pB, bestOf).match(0, 0);
}

/** Probability that player A wins from the current live score (0..1). */
export function liveWinProb(m: MatchState): number {
  if (m.status === "FINISHED") return m.winner === 0 ? 1 : 0;
  const [pA, pB] = m.pServe;
  const model = createModel(pA, pB, m.bestOf);
  if (m.status === "SCHEDULED" || m.sets.length === 0) return model.match(0, 0);

  const cur = m.sets[m.sets.length - 1].games;
  const [a, b] = m.points;
  let pSet: number;
  if (m.tiebreak) {
    pSet = model.tiebreak(a, b, m.tbFirstServer);
  } else {
    const pGameA = m.server === 0 ? gameProb(pA, a, b) : 1 - gameProb(pB, b, a);
    const aServesNext = m.server === 1;
    pSet = pGameA * model.set(cur[0] + 1, cur[1], aServesNext) + (1 - pGameA) * model.set(cur[0], cur[1] + 1, aServesNext);
  }
  const [sA, sB] = m.setsWon;
  return pSet * model.match(sA + 1, sB) + (1 - pSet) * model.match(sA, sB + 1);
}

/**
 * Find the serve-strength gap that makes the pre-match model agree with a
 * target probability (e.g. from Elo ratings): A serves at base+d, B at base-d.
 */
export function calibrateServe(base: number, target: number, bestOf: 3 | 5): [number, number] {
  let lo = -0.15;
  let hi = 0.15;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (preMatchProb(base + mid, base - mid, bestOf) < target) lo = mid;
    else hi = mid;
  }
  const d = (lo + hi) / 2;
  return [base + d, base - d];
}
