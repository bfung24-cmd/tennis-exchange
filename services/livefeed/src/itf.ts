/**
 * ITF M25 matches from the tennis data API, mapped onto Courtside markets.
 *
 * Pure functions only (no network, no database), so they are unit tested
 * against recorded API responses.
 *
 * Facts about the API that this relies on (checked against real responses):
 *  - Men's matches at every level, ITF included, are under tour type "atp".
 *  - Fixtures rows carry only a tournamentId; the season calendar names the
 *    tournament ("M25 Barueri") and its surface.
 *  - Fixtures list matches that haven't been played. Finished matches move to
 *    the results endpoints, with different match ids.
 *  - In results, the WINNER is always player1 and the score is written from
 *    the winner's side ("6-1 6-3", "3-6 6-1 2-0 ret.", "w/o").
 * Fixtures and results are joined on tournament, round and the two players,
 * regardless of which player is listed first.
 */
import type { MarketInfoInput } from "./types";
import type { MatchState, SetScore, ServeProfile } from "../../../src/lib/tennis/types";
import { createMatch } from "../../../src/lib/tennis/match";

export const DEFAULT_WATCH_URL = "https://www.world.tennis/en/world-tennis-tour-live/";

export interface ApiPlayer {
  id: number;
  name: string;
  countryAcr?: string | null;
}

export interface ApiFixture {
  id: number;
  date: string;
  roundId: number;
  tournamentId: number;
  player1Id: number;
  player2Id: number;
  player1: ApiPlayer;
  player2: ApiPlayer;
}

export interface ApiResult {
  id: string;
  date: string;
  roundId: number;
  tournamentId: number;
  player1Id: number;
  player2Id: number;
  match_winner: number;
  result: string | null;
  result_type: string | null;
}

export interface ApiTournament {
  id: number;
  name: string;
  tier?: string | null;
  court?: { name?: string | null } | null;
  country?: { name?: string | null; acronym?: string | null } | null;
}

/** Men's $25,000 ITF World Tennis Tour events are named "M25 <city>". */
export const isM25 = (t: Pick<ApiTournament, "name">) => /^M25\b/i.test(t.name.trim());

/** Stable market id for a match, independent of player order. */
export function itfMarketId(tournamentId: number, roundId: number, a: number, b: number): string {
  const [lo, hi] = a < b ? [a, b] : [b, a];
  return `itf-${tournamentId}-${roundId}-${lo}-${hi}`;
}

export function roundLabel(roundId: number): string {
  return roundId >= 1 && roundId <= 3 ? "Qualifying" : "Main draw";
}

export function surfaceOf(court: string | null | undefined): MarketInfoInput["match"]["surface"] {
  const c = (court ?? "").toLowerCase();
  if (c.includes("clay")) return "Clay";
  if (c.includes("grass")) return "Grass";
  if (c.includes("i.") || c.includes("indoor") || c.includes("carpet")) return "Indoor hard";
  return "Hard";
}

/** "Gabriel Augusto Carvalho" -> "G. Augusto Carvalho" (the UI shows the part after the initial as the surname). */
export function shortName(full: string): string {
  const parts = full.trim().split(/\s+/);
  return parts.length < 2 ? full.trim() : `${parts[0][0]}. ${parts.slice(1).join(" ")}`;
}

/** CREATE_MARKET payload for an M25 fixture. Player A (YES) is the API's player1. */
export function marketFromFixture(f: ApiFixture, t: ApiTournament, watchUrl = DEFAULT_WATCH_URL): MarketInfoInput {
  const player = (p: ApiPlayer) => ({
    id: `itf-${p.id}`,
    name: p.name,
    shortName: shortName(p.name),
    country: p.countryAcr ?? "",
    rank: 0, // not provided by the fixtures feed; the UI shows "unranked"
    tour: "ATP" as const,
  });
  return {
    marketId: itfMarketId(f.tournamentId, f.roundId, f.player1Id, f.player2Id),
    playerA: player(f.player1),
    playerB: player(f.player2),
    match: {
      tour: "ATP",
      tournament: t.name,
      round: roundLabel(f.roundId),
      surface: surfaceOf(t.court?.name),
      bestOf: 3,
      court: t.country?.name ?? "",
      startsAt: Date.parse(f.date),
      source: "itf",
      watchUrl,
    },
    // No pre-match odds on this plan: start every market at 50/50.
    fairValue: 50,
  };
}

const NEUTRAL_SERVE: ServeProfile = { firstIn: 0.6, ace: 0.06, p1: 0.7, df: 0.07, p2: 0.5 };

/** Match state published for a real match before its result is known. */
export function scheduledState(marketId: string, startsAt: number): MatchState {
  const m = createMatch({ marketId, bestOf: 3, startsAt, serve: [NEUTRAL_SERVE, NEUTRAL_SERVE], firstServer: 0 });
  return { ...m, source: "feed" };
}

export interface ParsedResult {
  /** Sets from player A's side (the market's YES player). */
  sets: SetScore[];
  /** Score as reported, from the winner's side (the convention used for settlement). */
  score: string;
  retired: boolean;
  walkover: boolean;
}

/** Parse "6-4 3-6 7-6(5)", "3-6 6-1 2-0 ret.", "w/o" into sets from player A's side. */
export function parseResult(result: string | null, winnerIsA: boolean): ParsedResult {
  const raw = (result ?? "").trim();
  const walkover = /^w\/?o\b/i.test(raw);
  const retired = /\bret\b/i.test(raw);
  const sets: SetScore[] = [];
  for (const tok of raw.split(/\s+/)) {
    const m = /^(\d+)-(\d+)(?:\((\d+)\))?$/.exec(tok);
    if (!m) continue;
    const w = Number(m[1]);
    const l = Number(m[2]);
    sets.push({ games: winnerIsA ? [w, l] : [l, w] });
  }
  return { sets, score: walkover ? "W/O" : raw || "Result confirmed", retired, walkover };
}

/** The finished state for a match, from its official result. */
export function finishedState(prev: MatchState, r: ApiResult, playerAId: number, now: number): MatchState {
  const winnerIsA = r.match_winner === playerAId;
  const p = parseResult(r.result, winnerIsA);
  const setsWon: [number, number] = [0, 0];
  for (const s of p.sets) if (s.games[0] !== s.games[1]) setsWon[s.games[0] > s.games[1] ? 0 : 1]++;
  return {
    ...prev,
    status: "FINISHED",
    startedAt: prev.startedAt ?? Math.min(prev.startsAt, now),
    finishedAt: Date.parse(r.date) || now,
    sets: p.sets,
    setsWon,
    points: [0, 0],
    tiebreak: false,
    winner: winnerIsA ? 0 : 1,
    probHistory: [...prev.probHistory, { t: now, p: winnerIsA ? 100 : 0 }],
    source: "feed",
  };
}
