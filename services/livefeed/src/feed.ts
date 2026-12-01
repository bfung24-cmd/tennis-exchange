/**
 * ITF M25 live-data feed.
 *
 * Turns real men's M25 matches into Courtside markets and settles them from
 * the official results. Like the simulator, it has no special access to the
 * exchange: markets are created and settled by queuing commands for the
 * matching engine. It writes one table directly, `match_states`, which is the
 * public score feed the frontend reads.
 *
 * Each tick (every few minutes), in order:
 *  1. Settle every match the feed knows has FINISHED (real or simulated).   (database only)
 *  2. Publish a scheduled match state for new ITF markets.                  (database only)
 *  3. Once a day: the season calendar, to know which tournaments are M25.   (1 request)
 *  4. Every few hours: today's and tomorrow's schedule; queue new markets.  (a few requests)
 *  5. Every few hours: results for each M25 tournament with matches that
 *     have started but have no result yet.                                  (1 request per tournament)
 * Steps 3-5 go through the API budget (see provider.ts). On the free plan
 * (50 requests a day) results therefore arrive a few hours after a match.
 */
import type { MatchState } from "../../../src/lib/tennis/types";
import { insertMany, withTransaction, type Db } from "../../shared/db";
import { DEFAULT_WATCH_URL, finishedState, isM25, itfMarketId, marketFromFixture, parseResult, scheduledState, type ApiResult, type ApiTournament } from "./itf";
import { BudgetExhausted, type TennisApi } from "./provider";

export interface FeedOptions {
  watchUrl?: string;
  calendarEveryMs?: number;
  fixturesEveryMs?: number;
  resultsEveryMs?: number;
  /** Settle finished matches automatically (default true). Off: halt trading and leave settlement to an admin. */
  autoSettle?: boolean;
  /** Close trading on a match with no result this long after its start (cancelled, postponed, missing data). */
  staleAfterMs?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

const HOUR = 3600_000;
const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export class ItfFeed {
  private m25 = new Map<number, ApiTournament>();
  private calendarAt = 0;
  private fixturesAt = 0;
  private resultsAt = 0;
  private readonly o: Required<FeedOptions>;

  constructor(
    private readonly db: Db,
    private readonly api: TennisApi,
    opts: FeedOptions = {},
  ) {
    this.o = {
      watchUrl: opts.watchUrl ?? DEFAULT_WATCH_URL,
      calendarEveryMs: opts.calendarEveryMs ?? 24 * HOUR,
      fixturesEveryMs: opts.fixturesEveryMs ?? 12 * HOUR,
      resultsEveryMs: opts.resultsEveryMs ?? 4 * HOUR,
      autoSettle: opts.autoSettle ?? true,
      staleAfterMs: opts.staleAfterMs ?? 72 * HOUR,
      log: opts.log ?? ((msg, extra) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }))),
    };
  }

  async tick(now = Date.now()): Promise<void> {
    await this.settleFinished();
    await this.publishScheduled();
    try {
      if (now - this.calendarAt >= this.o.calendarEveryMs) await this.refreshCalendar(now);
      if (now - this.fixturesAt >= this.o.fixturesEveryMs) await this.refreshFixtures(now);
      if (now - this.resultsAt >= this.o.resultsEveryMs) await this.refreshResults(now);
    } catch (e) {
      if (e instanceof BudgetExhausted) this.o.log(e.message);
      else throw e;
    }
    await this.closeStale(now);
  }

  /** Which tournaments are M25 (from the season calendar). */
  async refreshCalendar(now: number): Promise<void> {
    const years = [...new Set([new Date(now).getUTCFullYear(), new Date(now + 24 * HOUR).getUTCFullYear()])];
    const next = new Map<number, ApiTournament>();
    for (const y of years) for (const t of await this.api.calendar(y)) if (isM25(t)) next.set(t.id, t);
    this.m25 = next;
    this.calendarAt = now;
    this.o.log("itf calendar loaded", { m25Tournaments: next.size });
  }

  /** Queue a market for every M25 match scheduled today or tomorrow that doesn't have one yet. */
  async refreshFixtures(now: number): Promise<void> {
    const known = await this.knownMarketIds();
    const queue: { cmd: Record<string, unknown> }[] = [];
    for (const date of [day(now), day(now + 24 * HOUR)]) {
      for (const f of await this.api.fixtures(date)) {
        const t = this.m25.get(f.tournamentId);
        if (!t || !f.player1 || !f.player2) continue;
        const info = marketFromFixture(f, t, this.o.watchUrl);
        if (known.has(info.marketId)) continue;
        known.add(info.marketId);
        queue.push({ cmd: { ...info } });
      }
    }
    if (queue.length) {
      await withTransaction(this.db, (tx) =>
        insertMany(tx, "commands", ["trader_id", "type", "payload"], queue.map((q) => [null, "CREATE_MARKET", JSON.stringify(q.cmd)])),
      );
    }
    this.fixturesAt = now;
    this.o.log("itf fixtures checked", { newMarkets: queue.length });
  }

  /** Fetch results for M25 tournaments with started, unresolved matches, and finish those matches. */
  async refreshResults(now: number): Promise<void> {
    const pending = (
      await this.db.query<{ id: string; player_a: { id: string }; state: MatchState; status: string }>(
        `select m.id, m.player_a, m.status, s.state from markets m join match_states s on s.market_id = m.id
         where m.match->>'source' = 'itf' and m.status <> 'SETTLED' and s.state->>'status' <> 'FINISHED'
           and (m.match->>'startsAt')::bigint <= $1`,
        [now],
      )
    ).rows;
    const byTournament = new Map<number, typeof pending>();
    for (const p of pending) {
      const tid = Number(p.id.split("-")[1]);
      byTournament.set(tid, [...(byTournament.get(tid) ?? []), p]);
    }
    let finished = 0;
    for (const [tid, markets] of byTournament) {
      const results = new Map<string, ApiResult>();
      for (const r of await this.api.tournamentResults(tid)) results.set(itfMarketId(r.tournamentId, r.roundId, r.player1Id, r.player2Id), r);
      for (const m of markets) {
        const r = results.get(m.id);
        if (!r) continue;
        const playerA = Number(m.player_a.id.replace(/^itf-/, ""));
        const state = finishedState(m.state, r, playerA, now);
        const { score } = parseResult(r.result, r.match_winner === playerA);
        await withTransaction(this.db, async (tx) => {
          await this.saveState(tx, m.id, { ...state, resultScore: score }, state.winner === 0 ? 100 : 0);
          if (!this.o.autoSettle && m.status === "OPEN") await this.queue(tx, "SET_MARKET_STATUS", { marketId: m.id, status: "CLOSED" });
        });
        finished++;
      }
    }
    this.resultsAt = now;
    this.o.log("itf results checked", { tournaments: byTournament.size, finished });
    if (finished) await this.settleFinished();
  }

  /** Settle every finished match that isn't settled yet: real ones, and simulated ones the simulator finished. */
  async settleFinished(): Promise<number> {
    if (!this.o.autoSettle) return 0;
    const rows = (
      await this.db.query<{ id: string; state: MatchState & { resultScore?: string } }>(
        `select m.id, s.state from markets m join match_states s on s.market_id = m.id
         where m.status <> 'SETTLED' and s.state->>'status' = 'FINISHED' and s.state->>'winner' is not null
           and not exists (select 1 from commands c where c.type = 'SETTLE_MARKET' and c.status = 'PENDING' and c.payload->>'marketId' = m.id)`,
      )
    ).rows;
    if (!rows.length) return 0;
    await withTransaction(this.db, async (tx) => {
      for (const r of rows) {
        await this.queue(tx, "SETTLE_MARKET", { marketId: r.id, winner: r.state.winner === 0 ? "YES" : "NO", score: r.state.resultScore ?? "Official result" });
      }
    });
    this.o.log("settlements queued", { markets: rows.map((r) => r.id) });
    return rows.length;
  }

  /** Publish a scheduled match state for ITF markets the engine has created. */
  private async publishScheduled(): Promise<void> {
    const rows = (
      await this.db.query<{ id: string; starts: string }>(
        `select m.id, m.match->>'startsAt' as starts from markets m left join match_states s on s.market_id = m.id
         where m.match->>'source' = 'itf' and s.market_id is null`,
      )
    ).rows;
    if (!rows.length) return;
    await withTransaction(this.db, async (tx) => {
      for (const r of rows) await this.saveState(tx, r.id, scheduledState(r.id, Number(r.starts)), 50);
    });
  }

  /** Halt trading on matches with no result long after their start (postponed, cancelled, or missing from the feed). */
  private async closeStale(now: number): Promise<void> {
    const rows = (
      await this.db.query<{ id: string }>(
        `select m.id from markets m join match_states s on s.market_id = m.id
         where m.match->>'source' = 'itf' and m.status = 'OPEN' and s.state->>'status' <> 'FINISHED'
           and (m.match->>'startsAt')::bigint < $1`,
        [now - this.o.staleAfterMs],
      )
    ).rows;
    if (!rows.length) return;
    await withTransaction(this.db, async (tx) => {
      for (const r of rows) await this.queue(tx, "SET_MARKET_STATUS", { marketId: r.id, status: "CLOSED" });
    });
    this.o.log("stale itf markets halted", { markets: rows.map((r) => r.id) });
  }

  private async knownMarketIds(): Promise<Set<string>> {
    const ids = new Set((await this.db.query<{ id: string }>("select id from markets where id like 'itf-%'")).rows.map((r) => r.id));
    const pending = await this.db.query<{ id: string }>("select payload->>'marketId' as id from commands where type = 'CREATE_MARKET' and status = 'PENDING'");
    for (const r of pending.rows) ids.add(r.id);
    return ids;
  }

  private async queue(tx: Pick<Db, "query">, type: string, payload: Record<string, unknown>) {
    await tx.query("insert into commands (trader_id, type, payload) values (null, $1, $2)", [type, JSON.stringify(payload)]);
  }

  private async saveState(tx: Pick<Db, "query">, marketId: string, state: MatchState & { resultScore?: string }, fair: number) {
    await tx.query(
      `insert into match_states (market_id, state, fair_value, updated_at) values ($1, $2, $3, now())
       on conflict (market_id) do update set state = excluded.state, fair_value = excluded.fair_value, updated_at = now()`,
      [marketId, JSON.stringify(state), fair],
    );
  }
}
