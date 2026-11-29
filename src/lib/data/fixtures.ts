/**
 * Mock fixtures and player data. All figures are SIMULATED for the prototype:
 * rankings, ratings and profile details are illustrative, not live data.
 */
import type { MatchInfo, Player } from "../engine/types";
import type { PlayerProfile, TournamentInfo } from "../tennis/types";

export type Style = PlayerProfile["style"];

export interface MockPlayer extends Player {
  rating: number; // Elo-style strength on hard courts
  age: number;
  hand: "R" | "L";
  heightCm: number;
  style: Style;
}

const p = (
  id: string,
  name: string,
  shortName: string,
  country: string,
  rank: number,
  tour: "ATP" | "WTA",
  rating: number,
  age: number,
  hand: "R" | "L",
  heightCm: number,
  style: Style,
): MockPlayer => ({ id, name, shortName, country, rank, tour, rating, age, hand, heightCm, style });

export const PLAYERS: Record<string, MockPlayer> = Object.fromEntries(
  [
    p("sinner", "Jannik Sinner", "J. Sinner", "ITA", 1, "ATP", 2210, 25, "R", 191, "all-court"),
    p("alcaraz", "Carlos Alcaraz", "C. Alcaraz", "ESP", 2, "ATP", 2200, 23, "R", 183, "all-court"),
    p("zverev", "Alexander Zverev", "A. Zverev", "GER", 3, "ATP", 2030, 29, "R", 198, "big-server"),
    p("djokovic", "Novak Djokovic", "N. Djokovic", "SRB", 5, "ATP", 2090, 39, "R", 188, "returner"),
    p("fritz", "Taylor Fritz", "T. Fritz", "USA", 6, "ATP", 1990, 29, "R", 196, "big-server"),
    p("draper", "Jack Draper", "J. Draper", "GBR", 7, "ATP", 1985, 24, "L", 193, "big-server"),
    p("deminaur", "Alex de Minaur", "A. de Minaur", "AUS", 8, "ATP", 1960, 27, "R", 183, "returner"),
    p("shelton", "Ben Shelton", "B. Shelton", "USA", 9, "ATP", 1975, 24, "L", 193, "big-server"),
    p("mensik", "Jakub Menšík", "J. Menšík", "CZE", 14, "ATP", 1940, 21, "R", 193, "big-server"),
    p("fonseca", "João Fonseca", "J. Fonseca", "BRA", 18, "ATP", 1925, 20, "R", 185, "all-court"),
    p("rune", "Holger Rune", "H. Rune", "DEN", 12, "ATP", 1930, 23, "R", 188, "all-court"),
    p("medvedev", "Daniil Medvedev", "D. Medvedev", "RUS", 15, "ATP", 1935, 30, "R", 198, "returner"),
    p("sabalenka", "Aryna Sabalenka", "A. Sabalenka", "BLR", 1, "WTA", 2160, 28, "R", 182, "big-server"),
    p("swiatek", "Iga Świątek", "I. Świątek", "POL", 2, "WTA", 2120, 25, "R", 176, "returner"),
    p("gauff", "Coco Gauff", "C. Gauff", "USA", 3, "WTA", 2060, 22, "R", 175, "returner"),
    p("anisimova", "Amanda Anisimova", "A. Anisimova", "USA", 4, "WTA", 2030, 25, "R", 180, "all-court"),
    p("pegula", "Jessica Pegula", "J. Pegula", "USA", 5, "WTA", 2000, 32, "R", 170, "returner"),
    p("rybakina", "Elena Rybakina", "E. Rybakina", "KAZ", 6, "WTA", 2045, 27, "R", 184, "big-server"),
    p("andreeva", "Mirra Andreeva", "M. Andreeva", "RUS", 7, "WTA", 2040, 19, "R", 171, "all-court"),
    p("paolini", "Jasmine Paolini", "J. Paolini", "ITA", 8, "WTA", 1975, 30, "R", 163, "returner"),
    p("keys", "Madison Keys", "M. Keys", "USA", 9, "WTA", 1960, 31, "R", 178, "big-server"),
    p("zheng", "Qinwen Zheng", "Q. Zheng", "CHN", 11, "WTA", 1950, 24, "R", 178, "all-court"),
    p("muchova", "Karolína Muchová", "K. Muchová", "CZE", 13, "WTA", 1955, 30, "R", 180, "all-court"),
    p("mboko", "Victoria Mboko", "V. Mboko", "CAN", 19, "WTA", 1930, 20, "R", 178, "big-server"),
  ].map((pl) => [pl.id, pl]),
);

export const TOURNAMENTS: Record<string, TournamentInfo> = {
  "Australian Open": {
    name: "Australian Open",
    category: "Grand Slam",
    location: "Melbourne, Australia",
    surface: "Hard",
    court: "Outdoor acrylic, medium-fast",
    drawSize: 128,
    tour: "ATP & WTA",
  },
  "Brisbane International": {
    name: "Brisbane International",
    category: "ATP 250",
    location: "Brisbane, Australia",
    surface: "Hard",
    court: "Outdoor acrylic, fast",
    drawSize: 32,
    tour: "ATP & WTA",
  },
  "Adelaide International": {
    name: "Adelaide International",
    category: "WTA 500",
    location: "Adelaide, Australia",
    surface: "Hard",
    court: "Outdoor acrylic, medium",
    drawSize: 32,
    tour: "ATP & WTA",
  },
};

export interface Fixture {
  id: string;
  a: string;
  b: string;
  match: Omit<MatchInfo, "startsAt" | "tour">;
  /** Minutes from seed time. Negative = already started (live) or finished. */
  startsInMin: number;
}

const AO = { tournament: "Australian Open", surface: "Hard" as const };
const BRIS = { tournament: "Brisbane International", surface: "Hard" as const, bestOf: 3 as const };
const ADL = { tournament: "Adelaide International", surface: "Hard" as const, bestOf: 3 as const };

export const FIXTURES: Fixture[] = [
  // In play at load
  { id: "ao-ms-sinner-shelton", a: "sinner", b: "shelton", match: { ...AO, bestOf: 5, round: "Quarterfinal", court: "Rod Laver Arena" }, startsInMin: -14 },
  { id: "ao-ws-sabalenka-andreeva", a: "sabalenka", b: "andreeva", match: { ...AO, bestOf: 3, round: "Quarterfinal", court: "Margaret Court Arena" }, startsInMin: -9 },
  { id: "bris-ms-mensik-fonseca", a: "mensik", b: "fonseca", match: { ...BRIS, round: "Semifinal", court: "Pat Rafter Arena" }, startsInMin: -5 },
  // Starting within minutes
  { id: "ao-ws-swiatek-anisimova", a: "swiatek", b: "anisimova", match: { ...AO, bestOf: 3, round: "Quarterfinal", court: "John Cain Arena" }, startsInMin: 4 },
  { id: "adl-ws-keys-zheng", a: "keys", b: "zheng", match: { ...ADL, round: "Semifinal", court: "Memorial Drive" }, startsInMin: 11 },
  // Later
  { id: "ao-ms-alcaraz-draper", a: "alcaraz", b: "draper", match: { ...AO, bestOf: 5, round: "Quarterfinal", court: "Rod Laver Arena" }, startsInMin: 180 },
  { id: "bris-ms-rune-medvedev", a: "rune", b: "medvedev", match: { ...BRIS, round: "Semifinal", court: "Pat Rafter Arena" }, startsInMin: 300 },
  { id: "ao-ws-gauff-paolini", a: "gauff", b: "paolini", match: { ...AO, bestOf: 3, round: "Quarterfinal", court: "Rod Laver Arena" }, startsInMin: 1500 },
  { id: "ao-ms-djokovic-zverev", a: "djokovic", b: "zverev", match: { ...AO, bestOf: 5, round: "Quarterfinal", court: "Rod Laver Arena" }, startsInMin: 1590 },
  { id: "ao-ws-rybakina-pegula", a: "rybakina", b: "pegula", match: { ...AO, bestOf: 3, round: "Quarterfinal", court: "Margaret Court Arena" }, startsInMin: 1680 },
  { id: "ao-ms-fritz-deminaur", a: "fritz", b: "deminaur", match: { ...AO, bestOf: 5, round: "Quarterfinal", court: "Margaret Court Arena" }, startsInMin: 1740 },
  // Already played
  { id: "adl-ws-mboko-muchova", a: "mboko", b: "muchova", match: { ...ADL, round: "Semifinal", court: "Memorial Drive" }, startsInMin: -360 },
];

export const MARKET_IDS = FIXTURES.map((f) => f.id);

/** Elo expected score for A. */
export function eloProb(a: number, b: number): number {
  return 1 / (1 + 10 ** ((b - a) / 400));
}
