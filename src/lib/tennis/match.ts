/**
 * Point-by-point match simulator.
 *
 * Each point: first serve in/out, ace, second serve, double fault, then the
 * rally outcome. Scoring follows standard rules (deuce/advantage, 6-6
 * tiebreak to 7 with serve rotation, best of 3 or 5). Stats are accumulated
 * the way broadcast stat sheets count them.
 */
import type { Rng } from "../sim/random";
import { liveWinProb, tiebreakServer } from "./model";
import type { MatchState, PlayerMatchStats, PointEvent, PointKind, ServeProfile, Who } from "./types";

const MAX_LOG = 80;
const MAX_PROB_HISTORY = 700;

/** Real-time seconds between points (demo-compressed: real tennis is ~40s). */
export const POINT_GAP_MS: [number, number] = [3500, 6500];
const CHANGEOVER_MS = 4000;

const emptyStats = (): PlayerMatchStats => ({
  aces: 0,
  doubleFaults: 0,
  servePoints: 0,
  firstServesIn: 0,
  firstServePointsWon: 0,
  secondServePoints: 0,
  secondServePointsWon: 0,
  serviceGames: 0,
  serviceGamesHeld: 0,
  breakPointsFaced: 0,
  breakPointsSaved: 0,
  breakPointChances: 0,
  breakPointsConverted: 0,
  totalPointsWon: 0,
  winners: 0,
  unforcedErrors: 0,
});

export const servePointProb = (s: ServeProfile) => s.firstIn * s.p1 + (1 - s.firstIn) * s.p2;

/** Shift a serve profile so that its overall serve-point win rate equals `target`. */
export function tuneServe(s: ServeProfile, target: number): ServeProfile {
  const d = target - servePointProb(s);
  const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
  return { ...s, p1: clamp(s.p1 + d, s.ace + 0.05, 0.92), p2: clamp(s.p2 + d, 0.25, 0.8) };
}

export function createMatch(opts: {
  marketId: string;
  bestOf: 3 | 5;
  startsAt: number;
  serve: [ServeProfile, ServeProfile];
  firstServer: Who;
}): MatchState {
  const serve = opts.serve;
  return {
    marketId: opts.marketId,
    bestOf: opts.bestOf,
    status: "SCHEDULED",
    startsAt: opts.startsAt,
    sets: [],
    setsWon: [0, 0],
    points: [0, 0],
    tiebreak: false,
    server: opts.firstServer,
    tbFirstServer: opts.firstServer,
    serve,
    pServe: [servePointProb(serve[0]), servePointProb(serve[1])],
    stats: [emptyStats(), emptyStats()],
    log: [],
    pointsPlayed: 0,
    probHistory: [],
    nextPointAt: opts.startsAt,
  };
}

export function startMatch(m: MatchState, t: number): void {
  if (m.status !== "SCHEDULED") return;
  m.status = "LIVE";
  m.startedAt = t;
  m.sets = [{ games: [0, 0] }];
  m.nextPointAt = t + 2000;
  m.probHistory.push({ t, p: liveWinProb(m) * 100 });
}

const POINT_NAMES = ["0", "15", "30", "40"];

/** Point score label for one player ("0", "15", "30", "40", "AD", or tiebreak count). */
export function pointLabel(m: MatchState, who: Who): string {
  const me = m.points[who];
  const them = m.points[1 - who];
  if (m.tiebreak) return String(me);
  if (me >= 3 && them >= 3) return me > them ? "AD" : "40";
  return POINT_NAMES[Math.min(me, 3)];
}

export function scoreString(m: MatchState, perspective: Who = 0): string {
  const o = (1 - perspective) as Who;
  const sets = m.sets
    .map((s) => `${s.games[perspective]}-${s.games[o]}${s.tb ? `(${Math.min(s.tb[0], s.tb[1])})` : ""}`)
    .join(" ");
  if (m.status !== "LIVE") return sets;
  return `${sets} ${pointLabel(m, perspective)}-${pointLabel(m, o)}`;
}

/** True when the receiver is one point from breaking serve. */
export function isBreakPoint(m: MatchState): boolean {
  if (m.status !== "LIVE" || m.tiebreak) return false;
  const s = m.server;
  const r = 1 - s;
  const rp = m.points[r];
  const sp = m.points[s];
  return rp >= 3 && rp > sp;
}

/** Set point / match point for `who` on the next point (informational). */
export function pressure(m: MatchState): { who: Who; kind: "Match point" | "Set point" } | null {
  if (m.status !== "LIVE") return null;
  for (const who of [0, 1] as Who[]) {
    // Cheap clone of just the scoring fields (no log / history).
    const clone: MatchState = {
      ...m,
      sets: m.sets.map((x) => ({ games: [...x.games] as [number, number], tb: x.tb })),
      setsWon: [...m.setsWon] as [number, number],
      points: [...m.points] as [number, number],
      stats: [{ ...m.stats[0] }, { ...m.stats[1] }],
    };
    applyPointWinner(clone, who, 0);
    const setsBefore = m.setsWon[who];
    if (clone.status === "FINISHED") return { who, kind: "Match point" };
    if (clone.setsWon[who] > setsBefore) return { who, kind: "Set point" };
  }
  return null;
}

/** Score bookkeeping for a point won by `w`. Returns tags for notable moments. */
function applyPointWinner(m: MatchState, w: Who, t: number): string | undefined {
  const s = m.server;
  const l = (1 - w) as Who;
  const set = m.sets[m.sets.length - 1];
  m.points[w] += 1;
  m.pointsPlayed += 1;

  let gameOver = false;
  if (m.tiebreak) {
    if (m.points[w] >= 7 && m.points[w] - m.points[l] >= 2) gameOver = true;
  } else if (m.points[w] >= 4 && m.points[w] - m.points[l] >= 2) {
    gameOver = true;
  }

  if (!gameOver) {
    if (m.tiebreak) m.server = tiebreakServer(m.points[0] + m.points[1], m.tbFirstServer);
    return undefined;
  }

  let tag: string | undefined;
  if (!m.tiebreak) {
    m.stats[s].serviceGames += 1;
    if (w === s) m.stats[s].serviceGamesHeld += 1;
    else tag = "Break";
  } else {
    set.tb = [m.points[0], m.points[1]];
  }
  set.games[w] += 1;
  const wasTiebreak = m.tiebreak;
  m.points = [0, 0];
  m.tiebreak = false;

  const g = set.games;
  const setOver = (g[w] >= 6 && g[w] - g[l] >= 2) || g[w] === 7;
  if (setOver) {
    m.setsWon[w] += 1;
    tag = m.setsWon[w] === Math.ceil(m.bestOf / 2) ? "Match" : `Set ${m.sets.length}`;
    if (m.setsWon[w] === Math.ceil(m.bestOf / 2)) {
      m.status = "FINISHED";
      m.winner = w;
      m.finishedAt = t;
      return tag;
    }
    m.sets.push({ games: [0, 0] });
  }

  // Next server: alternate after each game; after a tiebreak, the player who
  // received first in the tiebreak serves first in the new set.
  m.server = wasTiebreak ? ((1 - m.tbFirstServer) as Who) : ((1 - s) as Who);

  const cur = m.sets[m.sets.length - 1].games;
  if (cur[0] === 6 && cur[1] === 6) {
    m.tiebreak = true;
    m.tbFirstServer = m.server;
  }
  return tag;
}

/** Play one point at time t. Mutates the match and returns the event. */
export function playPoint(m: MatchState, rng: Rng, t: number): PointEvent {
  const s = m.server;
  const r = (1 - s) as Who;
  const sv = m.serve[s];
  const st = m.stats;
  const bp = isBreakPoint(m);
  if (bp) {
    st[s].breakPointsFaced += 1;
    st[r].breakPointChances += 1;
  }

  st[s].servePoints += 1;
  let winner: Who;
  let kind: PointKind;
  if (rng() < sv.firstIn) {
    st[s].firstServesIn += 1;
    if (rng() < sv.ace) {
      winner = s;
      kind = "ACE";
      st[s].aces += 1;
    } else {
      winner = rng() < (sv.p1 - sv.ace) / (1 - sv.ace) ? s : r;
      kind = "WINNER";
    }
    if (winner === s) st[s].firstServePointsWon += 1;
  } else {
    st[s].secondServePoints += 1;
    if (rng() < sv.df) {
      winner = r;
      kind = "DOUBLE_FAULT";
      st[s].doubleFaults += 1;
    } else {
      winner = rng() < sv.p2 / (1 - sv.df) ? s : r;
      kind = "WINNER";
    }
    if (winner === s) st[s].secondServePointsWon += 1;
  }

  // How the rally ended (for flavour stats).
  if (kind === "WINNER") {
    const x = rng();
    if (winner === s && x < 0.18) kind = "SERVICE_WINNER";
    else if (x < 0.5) kind = "WINNER";
    else if (x < 0.72) kind = "FORCED_ERROR";
    else kind = "UNFORCED_ERROR";
  }
  if (kind === "WINNER" || kind === "SERVICE_WINNER" || kind === "ACE") st[winner].winners += 1;
  if (kind === "UNFORCED_ERROR" || kind === "DOUBLE_FAULT") st[(1 - winner) as Who].unforcedErrors += 1;
  st[winner].totalPointsWon += 1;

  let tag: string | undefined;
  if (bp) {
    if (winner === s) {
      st[s].breakPointsSaved += 1;
      tag = "Break point saved";
    } else {
      st[r].breakPointsConverted += 1;
    }
  }
  const scoreTag = applyPointWinner(m, winner, t);
  if (scoreTag) tag = scoreTag;
  if (!tag && kind === "ACE") tag = "Ace";
  if (!tag && kind === "DOUBLE_FAULT") tag = "Double fault";

  const ev: PointEvent = { n: m.pointsPlayed, t, server: s, winner, kind, tag, score: scoreString(m), breakPoint: bp };
  m.log.unshift(ev);
  if (m.log.length > MAX_LOG) m.log.length = MAX_LOG;
  m.probHistory.push({ t, p: liveWinProb(m) * 100 });
  if (m.probHistory.length > MAX_PROB_HISTORY) m.probHistory.splice(0, m.probHistory.length - MAX_PROB_HISTORY);

  const gameEnded = m.points[0] === 0 && m.points[1] === 0;
  const gap = POINT_GAP_MS[0] + rng() * (POINT_GAP_MS[1] - POINT_GAP_MS[0]);
  m.nextPointAt = t + gap + (gameEnded ? CHANGEOVER_MS : 0);
  return ev;
}

/** Final score from the winner's perspective, e.g. "6-4 3-6 7-6(5)". */
export function resultString(m: MatchState): string {
  return scoreString(m, m.winner ?? 0);
}
