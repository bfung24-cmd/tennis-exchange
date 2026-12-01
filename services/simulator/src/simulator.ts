/**
 * Market simulator service (optional; for demos and testing).
 *
 * - Plays the simulated tennis matches point by point and publishes them to
 *   `match_states` (the frontend's live score / stats feed).
 * - Runs the simulated traders. It has NO special access to the exchange: it
 *   reads the same tables and submits Commands into the same queue as users,
 *   so every bot order goes through validation, matching and the ledger.
 * - When a match finishes it asks the engine to halt trading; settlement is
 *   still an administrator's decision.
 *
 * It is a separate process from the matching engine on purpose: switching it
 * off leaves a clean exchange for real users.
 *
 * Real matches from the ITF live feed (match_states.state.source = "feed") are
 * left to the feed: the bots provide liquidity on them, but the simulator never
 * plays their points or overwrites their score.
 */
import { FIXTURES } from "../../../src/lib/data/fixtures";
import { createFixtureMatch } from "../../../src/lib/data/seed";
import type { Command } from "../../../src/lib/engine";
import { simStep } from "../../../src/lib/sim/bots";
import { advanceMatches, liveMarketIds, syncFairValue, type TennisState } from "../../../src/lib/sim/live";
import { createRng, type Rng } from "../../../src/lib/sim/random";
import { resultString } from "../../../src/lib/tennis/match";
import { liveWinProb } from "../../../src/lib/tennis/model";
import type { MatchState } from "../../../src/lib/tennis/types";
import { insertMany, withTransaction, type Db } from "../../shared/db";
import { loadSnapshot } from "../../engine/src/snapshot";

export interface SimulatorOptions {
  /** Bot actions per tick. */
  speed?: number;
  tickMs?: number;
  /**
   * Skip a tick when this many commands are already waiting for the engine.
   * Keep it small: people's orders queue behind the bots' (at a few commands a
   * second, 25 is a few seconds' wait; 200 would be close to a minute).
   */
  maxBacklog?: number;
  rng?: Rng;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

export class MarketSimulator {
  private tennis: TennisState = {};
  private fair: Record<string, number> = {};
  private published: Record<string, number> = {};
  private running = false;
  private readonly rng: Rng;
  private readonly o: Required<Omit<SimulatorOptions, "rng">>;

  constructor(
    private readonly db: Db,
    opts: SimulatorOptions = {},
  ) {
    this.rng = opts.rng ?? createRng((Date.now() ^ 0x51a7) >>> 0);
    this.o = {
      speed: opts.speed ?? 3,
      tickMs: opts.tickMs ?? 1000,
      maxBacklog: opts.maxBacklog ?? 25,
      log: opts.log ?? ((msg, extra) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }))),
    };
  }

  /** Load published match states; create matches for markets that don't have one yet. */
  async init(now = Date.now()): Promise<void> {
    for (const r of (await this.db.query("select market_id, state, fair_value from match_states")).rows) {
      if (r.fair_value !== null) this.fair[r.market_id] = Number(r.fair_value);
      // Real matches belong to the live-data feed: the bots trade them, but no points are simulated.
      if ((r.state as MatchState).source === "feed") continue;
      this.tennis[r.market_id] = r.state as MatchState;
      this.published[r.market_id] = (r.state as MatchState).pointsPlayed;
    }
    const markets = (await this.db.query("select id, match from markets where status <> 'SETTLED'")).rows;
    for (const m of markets) {
      if (this.tennis[m.id]) continue;
      const f = FIXTURES.find((x) => x.id === m.id);
      if (!f) continue; // markets without a simulated fixture just get bots, no live feed
      this.tennis[m.id] = createFixtureMatch(f, Number(m.match.startsAt ?? now), this.rng);
      this.published[m.id] = -1;
    }
  }

  /** One tick: advance matches, publish the feed, let bots decide, enqueue their commands. */
  async tick(now = Date.now()): Promise<{ commands: number; skipped: boolean }> {
    const backlog = Number((await this.db.query("select count(*) from commands where status = 'PENDING'")).rows[0].count);
    // A read-only mirror of the exchange, built the same way the engine recovers.
    const mirror = await loadSnapshot(this.db);
    const commands: { traderId: string | null; cmd: Command }[] = [];
    const halted: string[] = [];

    // Tennis: play points up to now; model probability becomes fair value.
    for (const id of Object.keys(this.tennis)) if (!mirror.markets[id]) delete this.tennis[id];
    advanceMatches(mirror, this.tennis, this.rng, now, (marketId) => halted.push(marketId));
    for (const m of Object.values(this.tennis)) syncFairValue(mirror, m);
    for (const id of halted)
      if (mirror.markets[id]?.status === "OPEN") commands.push({ traderId: null, cmd: { type: "SET_MARKET_STATUS", marketId: id, status: "CLOSED" } });

    // Bots: fair value persists between ticks (the mirror is rebuilt each time).
    let skipped = false;
    if (backlog < this.o.maxBacklog) {
      for (const m of Object.values(mirror.markets)) {
        m.anchorValue = this.tennis[m.id] ? liveWinProb(this.tennis[m.id]) * 100 : (this.fair[m.id] ?? 50);
        m.fairValue = this.fair[m.id] ?? m.anchorValue;
      }
      const live = new Set(liveMarketIds(this.tennis));
      const submit = (cmd: Command) => commands.push({ traderId: "userId" in cmd ? cmd.userId : null, cmd });
      for (let i = 0; i < this.o.speed; i++) simStep(mirror, this.rng, now, { live, submit });
      for (const m of Object.values(mirror.markets)) this.fair[m.id] = m.fairValue;
    } else {
      skipped = true;
    }

    await withTransaction(this.db, async (tx) => {
      await insertMany(
        tx,
        "commands",
        ["trader_id", "type", "payload"],
        commands.map(({ traderId, cmd }) => {
          const { type, ...payload } = cmd;
          return [traderId, type, JSON.stringify(payload)];
        }),
      );
      // Publish changed matches (trimmed history keeps rows small).
      for (const [id, m] of Object.entries(this.tennis)) {
        if (this.published[id] === m.pointsPlayed && m.status !== "FINISHED") continue;
        const state = {
          ...m,
          probHistory: m.probHistory.slice(-300),
          log: m.log.slice(0, 40),
          ...(m.status === "FINISHED" ? { resultScore: resultString(m) } : {}),
        };
        await tx.query(
          `insert into match_states (market_id, state, fair_value, updated_at) values ($1, $2, $3, now())
           on conflict (market_id) do update set state = excluded.state, fair_value = excluded.fair_value, updated_at = now()`,
          [id, JSON.stringify(state), this.fair[id] ?? null],
        );
        this.published[id] = m.pointsPlayed;
      }
    });
    return { commands: commands.length, skipped };
  }

  async run(): Promise<void> {
    this.running = true;
    await this.init();
    this.o.log("simulator started", { matches: Object.keys(this.tennis).length });
    while (this.running) {
      const started = Date.now();
      try {
        const r = await this.tick();
        if (r.skipped) this.o.log("engine backlog high; bots paused this tick");
      } catch (e) {
        this.o.log("simulator tick failed", { error: String(e) });
      }
      await new Promise((r) => setTimeout(r, Math.max(50, this.o.tickMs - (Date.now() - started))));
    }
  }

  stop(): void {
    this.running = false;
  }
}
