/**
 * The ITF feed end to end against real Postgres and the real engine service,
 * with a fake tennis API: markets are created through the command queue, real
 * matches are left alone by the simulator, and results settle them.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "../../src/lib/engine";
import type { Db } from "../shared/db";
import { withTransaction } from "../shared/db";
import { seedExchange } from "../shared/seed";
import { EngineService } from "../engine/src/engine-service";
import { MarketSimulator } from "../simulator/src/simulator";
import { createRng } from "../../src/lib/sim/random";
import { ItfFeed } from "./src/feed";
import type { ApiFixture, ApiResult, ApiTournament } from "./src/itf";
import type { TennisApi } from "./src/provider";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const ROOT = join(__dirname, "../..");
const DBNAME = "courtside_feed_it";
const NOW = Date.parse("2026-12-01T09:00:00Z");

const t = (id: number, name: string): ApiTournament => ({ id, name, court: { name: "Clay" }, country: { name: "Tunisia" } });
const fx = (id: number, tid: number, round: number, p1: number, p2: number, at: string): ApiFixture => ({
  id,
  date: at,
  roundId: round,
  tournamentId: tid,
  player1Id: p1,
  player2Id: p2,
  player1: { id: p1, name: `Player ${p1}`, countryAcr: "TUN" },
  player2: { id: p2, name: `Player ${p2}`, countryAcr: "FRA" },
});

class FakeApi implements TennisApi {
  remaining = 40;
  calls: string[] = [];
  results: ApiResult[] = [];
  async calendar(year: number) {
    this.calls.push(`calendar ${year}`);
    return [t(22282, "M25 Monastir"), t(22290, "M15 Monastir")];
  }
  async fixtures(date: string) {
    this.calls.push(`fixtures ${date}`);
    if (date !== "2026-12-01") return [];
    return [
      fx(1, 22282, 4, 101, 102, "2026-12-01T08:00:00Z"), // M25, already started
      fx(2, 22282, 4, 103, 104, "2026-12-01T15:00:00Z"), // M25, later today
      fx(3, 22290, 4, 105, 106, "2026-12-01T08:00:00Z"), // M15: ignored
    ];
  }
  async tournamentResults(tid: number) {
    this.calls.push(`results ${tid}`);
    return this.results.filter((r) => r.tournamentId === tid);
  }
}

let db: Db;
let engine: EngineService;
const quiet = () => undefined;

describe.skipIf(!ADMIN_URL)("ITF M25 feed", () => {
  const api = new FakeApi();
  let feed: ItfFeed;

  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${DBNAME} with (force)`);
    // Other test files create their databases at the same time; Postgres refuses a
    // concurrent CREATE DATABASE from the same template, so retry briefly.
    for (let i = 0; ; i++) {
      try {
        await admin.query(`create database ${DBNAME}`);
        break;
      } catch (e) {
        if (i >= 20 || !/being accessed by other users/.test(String(e))) throw e;
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    await admin.end();
    const u = new URL(ADMIN_URL!);
    u.pathname = `/${DBNAME}`;
    db = new pg.Pool({ connectionString: u.toString(), max: 8 });
    await db.query(readFileSync(join(ROOT, "supabase/tests/local-supabase-shim.sql"), "utf8"));
    for (const f of readdirSync(join(ROOT, "supabase/migrations")).sort()) await db.query(readFileSync(join(ROOT, "supabase/migrations", f), "utf8"));
    await withTransaction(db, (tx) => seedExchange(tx, NOW - 3600_000).then(() => undefined));
    engine = new EngineService(db, { log: quiet, pollMs: 50 });
    expect(await engine.acquireLock()).toBe(true);
    await engine.recover();
    await engine.drain();
    feed = new ItfFeed(db, api, { log: quiet, watchUrl: "https://itf.example/live" });
  });

  afterAll(async () => {
    await engine?.stop();
    await db?.end();
  });

  it("creates a market for each M25 match through the command queue, with a scheduled match state", async () => {
    await feed.tick(NOW);
    expect(await engine.drain()).toBe(2);
    await feed.tick(NOW + 60_000); // publishes match states for the new markets; no API calls are due
    const markets = (await db.query("select id, status, match from markets where id like 'itf-%' order by id")).rows;
    expect(markets.map((m) => m.id)).toEqual(["itf-22282-4-101-102", "itf-22282-4-103-104"]);
    expect(markets[0].match).toMatchObject({ tournament: "M25 Monastir", surface: "Clay", source: "itf", watchUrl: "https://itf.example/live" });
    const state = (await db.query("select state, fair_value from match_states where market_id = 'itf-22282-4-101-102'")).rows[0];
    expect(state.state).toMatchObject({ status: "SCHEDULED", source: "feed" });
    expect(Number(state.fair_value)).toBe(50);
    // One calendar request, then today's and tomorrow's schedule; the next tick made no API calls.
    expect(api.calls).toEqual(["calendar 2026", "fixtures 2026-12-01", "fixtures 2026-12-02"]);
  });

  it("doesn't create the same market twice", async () => {
    await feed.refreshFixtures(NOW + 3600_000);
    expect(await engine.drain()).toBe(0);
  });

  it("lets the bots trade real matches without the simulator inventing their points", async () => {
    const sim = new MarketSimulator(db, { speed: 6, rng: createRng(7), log: quiet });
    await sim.init(NOW);
    for (let i = 0; i < 4; i++) {
      await sim.tick(NOW + 120_000 + i * 1000);
      await engine.drain();
    }
    const s = (await db.query("select state from match_states where market_id = 'itf-22282-4-101-102'")).rows[0].state;
    expect(s.status).toBe("SCHEDULED"); // started at 08:00 but never simulated
    expect(s.pointsPlayed).toBe(0);
  });

  it("settles a match from its official result, with the winner listed first", async () => {
    // Player 102 (player B) won; results list the winner first.
    api.results = [
      { id: "9", date: "2026-12-01T09:30:00Z", roundId: 4, tournamentId: 22282, player1Id: 102, player2Id: 101, match_winner: 102, result: "6-4 7-6(3)", result_type: "completed" },
    ];
    await feed.refreshResults(NOW + 2 * 3600_000);
    await engine.drain();
    const m = (await db.query("select status, resolution from markets where id = 'itf-22282-4-101-102'")).rows[0];
    expect(m.status).toBe("SETTLED");
    expect(m.resolution).toMatchObject({ winner: "NO", score: "6-4 7-6(3)" });
    const s = (await db.query("select state from match_states where market_id = 'itf-22282-4-101-102'")).rows[0].state;
    expect(s).toMatchObject({ status: "FINISHED", winner: 1, setsWon: [0, 2] });
    // The later match has no result yet and is still trading.
    expect((await db.query("select status from markets where id = 'itf-22282-4-103-104'")).rows[0].status).toBe("OPEN");
  });

  it("keeps the books balanced", async () => {
    expect((await db.query("select * from exchange_audit() where not ok")).rows).toEqual([]);
    expect(audit(engine.snapshot).problems).toEqual([]);
  });
});
