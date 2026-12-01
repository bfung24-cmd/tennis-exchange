/**
 * ITF M25 mapping, checked against rows recorded from the tennis API
 * (tennis-api-atp-wta-itf on RapidAPI, December 2026). No network needed.
 */
import { describe, expect, it } from "vitest";
import { finishedState, isM25, itfMarketId, marketFromFixture, parseResult, roundLabel, scheduledState, shortName, surfaceOf, type ApiFixture, type ApiResult, type ApiTournament } from "./src/itf";

const BARUERI: ApiTournament = {
  id: 22283,
  name: "M25 Barueri",
  tier: "Future",
  court: { name: "Hard" },
  country: { acronym: "BRA", name: "Brazil" },
};

const FIXTURE: ApiFixture = {
  id: 3188659,
  date: "2026-11-30T18:55:00.000Z",
  roundId: 3,
  tournamentId: 22283,
  player1Id: 117918,
  player2Id: 49036,
  player1: { id: 117918, name: "Gabriel Augusto Carvalho", countryAcr: "BRA" },
  player2: { id: 49036, name: "Gabriel Batagin", countryAcr: "BRA" },
};

/** Results list the winner first, with the score from the winner's side. */
const result = (winner: number, loser: number, score: string, type = "completed"): ApiResult => ({
  id: "142718263",
  date: "2026-11-30T20:40:00.000Z",
  roundId: 3,
  tournamentId: 22283,
  player1Id: winner,
  player2Id: loser,
  match_winner: winner,
  result: score,
  result_type: type,
});

describe("ITF M25 feed mapping", () => {
  it("recognises M25 events by name, not M15s, Challengers or women's W25s", () => {
    expect(isM25({ name: "M25 Barueri" })).toBe(true);
    expect(isM25({ name: "M25 Port St. Lucie" })).toBe(true);
    for (const name of ["M15 Monastir", "Temuco Challenger", "W25 Funchal", "Australian Open"]) expect(isM25({ name })).toBe(false);
  });

  it("gives a match the same market id whichever player is listed first", () => {
    expect(itfMarketId(22283, 3, 117918, 49036)).toBe("itf-22283-3-49036-117918");
    expect(itfMarketId(22283, 3, 49036, 117918)).toBe("itf-22283-3-49036-117918");
  });

  it("builds a market from a fixture: players, tournament, start time, watch link", () => {
    const m = marketFromFixture(FIXTURE, BARUERI, "https://example.org/watch");
    expect(m.marketId).toBe("itf-22283-3-49036-117918");
    expect(m.playerA).toEqual({ id: "itf-117918", name: "Gabriel Augusto Carvalho", shortName: "G. Augusto Carvalho", country: "BRA", rank: 0, tour: "ATP" });
    expect(m.playerB.name).toBe("Gabriel Batagin");
    expect(m.match).toMatchObject({
      tournament: "M25 Barueri",
      round: "Qualifying",
      surface: "Hard",
      bestOf: 3,
      court: "Brazil",
      startsAt: Date.parse("2026-11-30T18:55:00.000Z"),
      source: "itf",
      watchUrl: "https://example.org/watch",
    });
    expect(m.fairValue).toBe(50);
  });

  it("labels rounds and surfaces", () => {
    expect([1, 2, 3, 4, 7].map(roundLabel)).toEqual(["Qualifying", "Qualifying", "Qualifying", "Main draw", "Main draw"]);
    expect(["Clay", "Grass", "I.hard", "Hard", undefined].map((c) => surfaceOf(c))).toEqual(["Clay", "Grass", "Indoor hard", "Hard", "Hard"]);
    expect(shortName("Gabriel Batagin")).toBe("G. Batagin");
  });

  it("reads scores from the winner's side and turns them to player A's side", () => {
    expect(parseResult("6-4 3-6 7-6(5)", true).sets.map((s) => s.games)).toEqual([[6, 4], [3, 6], [7, 6]]);
    expect(parseResult("6-4 3-6 7-6(5)", false).sets.map((s) => s.games)).toEqual([[4, 6], [6, 3], [6, 7]]);
    expect(parseResult("3-6 6-1 2-0 ret.", true)).toMatchObject({ retired: true, score: "3-6 6-1 2-0 ret." });
    expect(parseResult("w/o", false)).toMatchObject({ walkover: true, sets: [], score: "W/O" });
    expect(parseResult("6-2 6-7(4) 10-8", true).sets.map((s) => s.games)).toEqual([[6, 2], [6, 7], [10, 8]]); // match tiebreak
  });

  it("finishes a match from its result, whichever player won", () => {
    const start = scheduledState("itf-22283-3-49036-117918", Date.parse(FIXTURE.date));
    expect(start).toMatchObject({ status: "SCHEDULED", source: "feed", bestOf: 3 });

    // Player B (Batagin) won; the API lists him first.
    const bWon = finishedState(start, result(49036, 117918, "6-3 4-6 6-2"), 117918, Date.parse("2026-11-30T21:00:00Z"));
    expect(bWon).toMatchObject({ status: "FINISHED", winner: 1, setsWon: [1, 2], source: "feed" });
    expect(bWon.sets.map((s) => s.games)).toEqual([[3, 6], [6, 4], [2, 6]]);

    const aWon = finishedState(start, result(117918, 49036, "6-1 6-3"), 117918, Date.now());
    expect(aWon).toMatchObject({ winner: 0, setsWon: [2, 0] });
  });
});
