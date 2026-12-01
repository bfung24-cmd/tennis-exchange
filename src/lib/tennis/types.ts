/**
 * Tennis domain types. Deliberately independent of the exchange engine:
 * the exchange knows nothing about tennis, and this module knows nothing
 * about order books. lib/sim bridges the two.
 */

/** 0 = player A (the YES side), 1 = player B (the NO side). */
export type Who = 0 | 1;

export interface ServeProfile {
  firstIn: number; // P(first serve in)
  ace: number; // P(ace | first serve in)
  p1: number; // P(win point | first serve in), including aces
  df: number; // P(double fault | second serve attempted)
  p2: number; // P(win point | second serve attempted), including double faults
}

export interface PlayerMatchStats {
  aces: number;
  doubleFaults: number;
  servePoints: number;
  firstServesIn: number;
  firstServePointsWon: number;
  secondServePoints: number;
  secondServePointsWon: number;
  serviceGames: number;
  serviceGamesHeld: number;
  breakPointsFaced: number;
  breakPointsSaved: number;
  breakPointChances: number;
  breakPointsConverted: number;
  totalPointsWon: number;
  winners: number;
  unforcedErrors: number;
}

export type PointKind = "ACE" | "DOUBLE_FAULT" | "SERVICE_WINNER" | "WINNER" | "FORCED_ERROR" | "UNFORCED_ERROR";

export interface PointEvent {
  n: number;
  t: number;
  server: Who;
  winner: Who;
  kind: PointKind;
  /** Short annotation for notable points: "Break", "Set", "Break point saved"… */
  tag?: string;
  /** Score after the point, from player A's perspective, e.g. "6-4 2-1 30-15". */
  score: string;
  breakPoint: boolean;
}

export interface SetScore {
  games: [number, number];
  /** Tiebreak points, if the set went to one. */
  tb?: [number, number];
}

export type MatchStatus = "SCHEDULED" | "LIVE" | "FINISHED";

export interface MatchState {
  marketId: string;
  /**
   * "feed": a real match whose score comes from the live-data feed. The simulator
   * never plays points for it. Absent: a simulated match.
   */
  source?: "feed";
  bestOf: 3 | 5;
  status: MatchStatus;
  startsAt: number;
  startedAt?: number;
  finishedAt?: number;
  /** Completed sets plus the set in progress (last element) once live. */
  sets: SetScore[];
  setsWon: [number, number];
  /** Points in the current game (raw counts; tiebreak counts too). */
  points: [number, number];
  tiebreak: boolean;
  /** Server of the current point. */
  server: Who;
  /** Who served first in the current tiebreak. */
  tbFirstServer: Who;
  winner?: Who;
  serve: [ServeProfile, ServeProfile];
  /** P(win point on own serve) for each player in this match-up; drives the model. */
  pServe: [number, number];
  stats: [PlayerMatchStats, PlayerMatchStats];
  log: PointEvent[]; // newest first, capped
  pointsPlayed: number;
  /** Model win probability for player A, in percent, after each point. */
  probHistory: { t: number; p: number }[];
  nextPointAt: number;
}

export interface PlayerProfile {
  id: string;
  age: number;
  hand: "R" | "L";
  heightCm: number;
  points: number;
  style: "big-server" | "all-court" | "returner";
  season: { won: number; lost: number; hardWon: number; hardLost: number; titles: number };
  form: ("W" | "L")[]; // most recent first
  serveAverages: { acesPerMatch: number; firstServePct: number; firstServeWonPct: number; bpSavedPct: number };
}

export interface HeadToHead {
  aWins: number;
  bWins: number;
  bySurface: Record<string, [number, number]>;
  meetings: { year: number; tournament: string; round: string; surface: string; winner: Who; score: string }[];
}

export interface TournamentInfo {
  name: string;
  category: string;
  location: string;
  surface: string;
  court: string; // surface brand / conditions
  drawSize: number;
  tour: "ATP" | "WTA" | "ATP & WTA";
}
