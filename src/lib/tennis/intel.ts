/** Static (simulated) intelligence for a market: player profiles, head-to-head, tournament. */
import { PLAYERS, TOURNAMENTS, eloProb } from "../data/fixtures";
import type { Market } from "../engine";
import { headToHead, playerProfile } from "./profiles";
import type { HeadToHead, PlayerProfile, TournamentInfo } from "./types";

export interface MatchIntel {
  a: PlayerProfile;
  b: PlayerProfile;
  h2h: HeadToHead;
  tournament: TournamentInfo | undefined;
}

const cache = new Map<string, MatchIntel>();

/** Simulated profiles exist only for the demo fixtures; real (ITF feed) players get none. */
export function matchIntel(m: Market): MatchIntel | null {
  const hit = cache.get(m.id);
  if (hit) return hit;
  const pa = PLAYERS[m.playerA.id];
  const pb = PLAYERS[m.playerB.id];
  if (!pa || !pb) return null;
  const v: MatchIntel = {
    a: playerProfile(pa),
    b: playerProfile(pb),
    h2h: headToHead(pa, pb, eloProb(pa.rating, pb.rating)),
    tournament: TOURNAMENTS[m.match.tournament],
  };
  cache.set(m.id, v);
  return v;
}
