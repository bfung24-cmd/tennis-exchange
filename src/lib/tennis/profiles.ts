/**
 * Derived (simulated) player data: serve profiles, season stats, form and
 * head-to-head records. Generated deterministically from ratings and a seed
 * per player/pair, so it is stable across reloads.
 */
import { createRng, type Rng } from "../sim/random";
import { simulateScore } from "../sim/results";
import type { HeadToHead, PlayerProfile, ServeProfile } from "./types";

interface Base {
  id: string;
  tour: "ATP" | "WTA";
  rating: number;
  rank: number;
  style: PlayerProfile["style"];
  age: number;
  hand: "R" | "L";
  heightCm: number;
}

const hash = (s: string) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

/** Baseline serve profile by tour and style (before match-up calibration). */
export function serveProfile(p: Pick<Base, "tour" | "style">): ServeProfile {
  const atp = p.tour === "ATP";
  const base: ServeProfile = atp
    ? { firstIn: 0.63, ace: 0.11, p1: 0.75, df: 0.07, p2: 0.52 }
    : { firstIn: 0.62, ace: 0.05, p1: 0.66, df: 0.08, p2: 0.46 };
  if (p.style === "big-server") return { ...base, firstIn: base.firstIn - 0.03, ace: base.ace * 1.6, p1: base.p1 + 0.04, df: base.df + 0.01 };
  if (p.style === "returner") return { ...base, firstIn: base.firstIn + 0.04, ace: base.ace * 0.6, p1: base.p1 - 0.02, df: base.df - 0.02 };
  return base;
}

export function playerProfile(p: Base): PlayerProfile {
  const rng = createRng(hash(p.id));
  const strength = Math.max(0, Math.min(1, (p.rating - 1880) / 340));
  const played = 48 + Math.floor(rng() * 20);
  const winPct = 0.58 + strength * 0.3 + (rng() - 0.5) * 0.04;
  const won = Math.round(played * winPct);
  const hardPlayed = Math.round(played * (0.55 + rng() * 0.15));
  const hardWon = Math.min(hardPlayed, Math.round(hardPlayed * (winPct + (rng() - 0.5) * 0.06)));
  const sp = serveProfile(p);
  const form = Array.from({ length: 5 }, () => (rng() < winPct ? "W" : "L") as "W" | "L");
  return {
    id: p.id,
    age: p.age,
    hand: p.hand,
    heightCm: p.heightCm,
    style: p.style,
    points: Math.round(11000 / Math.pow(p.rank, 0.62) + rng() * 120),
    season: { won, lost: played - won, hardWon, hardLost: hardPlayed - hardWon, titles: Math.floor(strength * 6 * rng()) },
    form,
    serveAverages: {
      acesPerMatch: +(sp.ace * sp.firstIn * (p.tour === "ATP" ? 95 : 70)).toFixed(1),
      firstServePct: Math.round(sp.firstIn * 100),
      firstServeWonPct: Math.round(sp.p1 * 100),
      bpSavedPct: Math.round(55 + strength * 14 + rng() * 5),
    },
  };
}

const H2H_EVENTS = [
  ["Australian Open", "Hard"],
  ["Indian Wells", "Hard"],
  ["Miami Open", "Hard"],
  ["Roland Garros", "Clay"],
  ["Madrid Open", "Clay"],
  ["Rome", "Clay"],
  ["Wimbledon", "Grass"],
  ["Cincinnati", "Hard"],
  ["US Open", "Hard"],
  ["Shanghai", "Hard"],
  ["Beijing", "Hard"],
] as const;
const ROUNDS = ["R32", "R16", "QF", "SF", "F"];

export function headToHead(a: Base, b: Base, pA: number): HeadToHead {
  const rng: Rng = createRng(hash(`${a.id}|${b.id}`));
  const n = Math.floor(rng() * 7);
  const meetings: HeadToHead["meetings"] = [];
  const bySurface: HeadToHead["bySurface"] = {};
  let year = 2026;
  for (let i = 0; i < n; i++) {
    const [tournament, surface] = H2H_EVENTS[Math.floor(rng() * H2H_EVENTS.length)];
    const winner = rng() < pA ? 0 : 1;
    const slam = ["Australian Open", "Roland Garros", "Wimbledon", "US Open"].includes(tournament);
    const bestOf = slam && a.tour === "ATP" ? 5 : 3;
    meetings.push({
      year,
      tournament,
      round: ROUNDS[Math.floor(rng() * ROUNDS.length)],
      surface,
      winner,
      score: simulateScore(rng, bestOf),
    });
    bySurface[surface] ??= [0, 0];
    bySurface[surface][winner] += 1;
    if (rng() < 0.6) year -= 1;
  }
  const aWins = meetings.filter((m) => m.winner === 0).length;
  return { aWins, bWins: n - aWins, bySurface, meetings };
}
