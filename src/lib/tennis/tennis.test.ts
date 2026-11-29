import { describe, expect, it } from "vitest";
import { createRng } from "../sim/random";
import { calibrateServe, gameProb, liveWinProb, preMatchProb } from "./model";
import { createMatch, playPoint, resultString, startMatch, tuneServe } from "./match";
import { serveProfile } from "./profiles";

describe("win-probability model", () => {
  it("matches known values", () => {
    expect(gameProb(0.5)).toBeCloseTo(0.5, 10);
    // Textbook: a 60% server holds ~73.6% of games.
    expect(gameProb(0.6)).toBeCloseTo(0.7357, 3);
    expect(preMatchProb(0.62, 0.62, 3)).toBeCloseTo(0.5, 10);
    expect(preMatchProb(0.65, 0.6, 5)).toBeGreaterThan(preMatchProb(0.65, 0.6, 3));
  });

  it("calibrates serve strengths to a target pre-match probability", () => {
    const [a, b] = calibrateServe(0.64, 0.8, 5);
    expect(preMatchProb(a, b, 5)).toBeCloseTo(0.8, 3);
  });
});

function newMatch(bestOf: 3 | 5, seed: number) {
  const base = serveProfile({ tour: "ATP", style: "all-court" });
  const [pa, pb] = calibrateServe(0.64, 0.6, bestOf);
  const m = createMatch({ marketId: "x", bestOf, startsAt: 0, serve: [tuneServe(base, pa), tuneServe(base, pb)], firstServer: 0 });
  startMatch(m, 0);
  return { m, rng: createRng(seed) };
}

describe("match simulator", () => {
  it("plays complete, rule-valid matches and the model converges", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const bestOf = seed % 2 ? 3 : 5;
      const { m, rng } = newMatch(bestOf, seed);
      let t = 0;
      while (m.status === "LIVE" && t < 1e7) {
        const before = liveWinProb(m);
        expect(before).toBeGreaterThanOrEqual(0);
        expect(before).toBeLessThanOrEqual(1);
        playPoint(m, rng, (t += 1000));
      }
      expect(m.status).toBe("FINISHED");
      const need = Math.ceil(bestOf / 2);
      expect(m.setsWon[m.winner!]).toBe(need);
      for (const s of m.sets) {
        const [a, b] = s.games;
        const hi = Math.max(a, b);
        const lo = Math.min(a, b);
        expect(hi === 6 && lo <= 4 || hi === 7 && (lo === 5 || lo === 6)).toBe(true);
        if (hi === 7 && lo === 6) expect(s.tb).toBeDefined();
      }
      expect(liveWinProb(m)).toBe(m.winner === 0 ? 1 : 0);
      // Stats are internally consistent.
      for (const st of m.stats) {
        expect(st.firstServesIn + st.secondServePoints).toBe(st.servePoints);
        expect(st.breakPointsSaved).toBeLessThanOrEqual(st.breakPointsFaced);
        expect(st.serviceGamesHeld).toBeLessThanOrEqual(st.serviceGames);
      }
      expect(m.stats[0].breakPointsConverted).toBe(m.stats[1].breakPointsFaced - m.stats[1].breakPointsSaved);
      expect(m.stats[0].totalPointsWon + m.stats[1].totalPointsWon).toBe(m.pointsPlayed);
      expect(resultString(m).split(" ").length).toBe(m.sets.length);
    }
  });

  it("long-run win rate agrees with the model", () => {
    let wins = 0;
    const N = 400;
    for (let seed = 0; seed < N; seed++) {
      const { m, rng } = newMatch(3, 1000 + seed);
      let t = 0;
      while (m.status === "LIVE") playPoint(m, rng, (t += 1000));
      if (m.winner === 0) wins++;
    }
    expect(wins / N).toBeGreaterThan(0.53);
    expect(wins / N).toBeLessThan(0.67);
  }, 30_000);
});
