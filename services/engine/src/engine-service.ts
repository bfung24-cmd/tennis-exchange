/**
 * The matching engine as a persistent, single-writer service.
 *
 *   commands table ──(NOTIFY + polling)──► EngineService ──► execute() in memory
 *                                               │
 *                       one transaction: changed rows + command result + engine_state
 *
 * Guarantees
 *  - Single writer: a Postgres advisory lock; a second instance waits as a standby.
 *  - Strict ordering: commands are applied in `commands.id` order, one at a time.
 *  - Deterministic: each command's clock is its `created_at`, so replaying the
 *    command log reproduces the same orders, trades and balances.
 *  - Atomic: the in-memory state only advances after its changes have committed.
 *    If the engine rejects a command its state is untouched; if the write fails
 *    the new state is discarded and the command is marked FAILED.
 *  - Recovery: on start, the state is rebuilt from the tables and audited
 *    before any command is accepted.
 */
import { enablePatches, produce, produceWithPatches, type Patch } from "immer";
import pg from "pg";
import { audit, execute, pruneOrders, type Command, type ExchangeState, type PlaceOrderResult, type Result } from "../../../src/lib/engine";
import { withTransaction, type Db } from "../../shared/db";
import { writeChanges } from "./changeset";
import { loadSnapshot } from "./snapshot";

enablePatches();

export const ENGINE_LOCK_KEY = 727_001;

export interface EngineOptions {
  instance?: string;
  pollMs?: number;
  batchSize?: number;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
}

interface CommandRow {
  id: string;
  trader_id: string | null;
  type: Command["type"];
  payload: Record<string, unknown>;
  created_at: Date;
}

export class EngineService {
  private state: ExchangeState | null = null;
  private lockClient: pg.PoolClient | null = null;
  private running = false;
  private wake: (() => void) | null = null;
  private lastNow = 0;
  private processedSinceStart = 0;
  private readonly opts: Required<EngineOptions>;

  constructor(
    private readonly db: Db,
    opts: EngineOptions = {},
  ) {
    this.opts = {
      instance: opts.instance ?? `engine-${process.pid}`,
      pollMs: opts.pollMs ?? 500,
      batchSize: opts.batchSize ?? 200,
      log: opts.log ?? ((msg, extra) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }))),
    };
  }

  /** In-memory state (read-only use: tests, health checks). */
  get snapshot(): ExchangeState {
    if (!this.state) throw new Error("Engine not started");
    return this.state;
  }

  get processed(): number {
    return this.processedSinceStart;
  }

  /** Try to become the single writer. Returns false if another instance holds the lock. */
  async acquireLock(): Promise<boolean> {
    const client = await this.db.connect();
    const { rows } = await client.query("select pg_try_advisory_lock($1) as ok", [ENGINE_LOCK_KEY]);
    if (!rows[0].ok) {
      client.release();
      return false;
    }
    this.lockClient = client;
    return true;
  }

  /** Load state from Postgres and verify it before accepting commands. */
  async recover(): Promise<void> {
    if (!this.lockClient) throw new Error("Acquire the engine lock before recovering");
    const s = await loadSnapshot(this.lockClient);
    const report = audit(s);
    if (!report.ok) throw new Error(`Refusing to start: recovered state fails audit:\n${report.problems.slice(0, 20).join("\n")}`);
    this.state = s;
    this.opts.log("engine recovered", {
      markets: Object.keys(s.markets).length,
      openOrders: Object.keys(s.orders).length,
      traders: Object.keys(s.users).length,
      seq: s.seq,
    });
  }

  /** Process every pending command once (used by the loop and by tests). Returns how many were handled. */
  async drain(): Promise<number> {
    if (!this.state) throw new Error("Engine not started");
    let handled = 0;
    while (true) {
      const { rows } = await this.db.query<CommandRow>(
        "select id, trader_id, type, payload, created_at from commands where status = 'PENDING' order by id limit $1",
        [this.opts.batchSize],
      );
      if (rows.length === 0) return handled;
      for (const row of rows) {
        await this.apply(row);
        handled++;
      }
    }
  }

  private async apply(row: CommandRow): Promise<void> {
    const before = this.state!;
    const cmd = { ...row.payload, type: row.type } as Command;
    // Deterministic clock: the time the command was received, never going backwards.
    const now = Math.max(this.lastNow, row.created_at.getTime());

    let after: ExchangeState;
    let patches: Patch[];
    let result: Result<unknown>;
    try {
      [after, patches] = produceWithPatches(before, (draft) => {
        result = JSON.parse(JSON.stringify(execute(draft, cmd, now)));
      });
    } catch (e) {
      // Invariant breach inside the engine: nothing changed in memory.
      await this.finish(row.id, "FAILED", null, `Engine safety check: ${(e as Error).message}`, before.seq);
      this.opts.log("command failed in engine", { id: row.id, type: row.type, error: (e as Error).message });
      return;
    }

    const status = result!.ok ? "DONE" : "REJECTED";
    try {
      await withTransaction(this.db, async (tx) => {
        await writeChanges(tx, before, after, patches);
        await tx.query("update commands set status = $2, result = $3, error = $4, engine_seq = $5, processed_at = now() where id = $1", [
          row.id,
          status,
          result!.ok ? JSON.stringify(summarise(cmd, result!.value)) : null,
          result!.ok ? null : result!.error,
          after.seq,
        ]);
        await tx.query("update engine_state set seq = $1, external_faucet = $2, last_command_id = $3", [after.seq, after.externalFaucet, row.id]);
      });
    } catch (e) {
      // Persisting failed (e.g. a database constraint): keep the old state, record the failure.
      await this.finish(row.id, "FAILED", null, `Persistence failed: ${(e as Error).message}`, before.seq);
      this.opts.log("command failed to persist", { id: row.id, type: row.type, error: (e as Error).message });
      return;
    }

    this.state = after;
    this.lastNow = now;
    this.processedSinceStart++;
    if (this.processedSinceStart % 1000 === 0) this.state = produce(this.state, (d) => void pruneOrders(d));
  }

  private async finish(id: string, status: string, result: unknown, error: string | null, seq: number) {
    await this.db.query("update commands set status = $2, result = $3, error = $4, engine_seq = $5, processed_at = now() where id = $1", [
      id,
      status,
      result === null ? null : JSON.stringify(result),
      error,
      seq,
    ]);
  }

  /** Run until stop(): wait for the lock, recover, then process commands as they arrive. */
  async run(): Promise<void> {
    this.running = true;
    while (this.running && !(await this.acquireLock())) {
      this.opts.log("standby: another engine instance holds the lock");
      await sleep(2000);
    }
    if (!this.running) return;
    await this.recover();

    // Wake immediately on new commands; polling covers poolers that drop NOTIFY.
    await this.lockClient!.query("listen exchange_commands");
    this.lockClient!.on("notification", () => this.wake?.());
    const heartbeat = setInterval(() => {
      this.db.query("update engine_state set instance = $1, heartbeat_at = now()", [this.opts.instance]).catch(() => undefined);
    }, 5000);

    try {
      while (this.running) {
        const n = await this.drain();
        if (n === 0) await new Promise<void>((resolve) => ((this.wake = resolve), setTimeout(resolve, this.opts.pollMs)));
        this.wake = null;
      }
    } finally {
      clearInterval(heartbeat);
    }
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    if (this.lockClient) {
      await this.lockClient.query("select pg_advisory_unlock($1)", [ENGINE_LOCK_KEY]).catch(() => undefined);
      this.lockClient.release();
      this.lockClient = null;
    }
  }
}

/** Compact, client-facing result stored on the command row. */
function summarise(cmd: Command, value: unknown): unknown {
  if (cmd.type === "PLACE_ORDER") {
    const v = value as PlaceOrderResult;
    const filled = v.order.filled;
    return {
      orderId: v.order.id,
      status: v.order.status,
      filled,
      quantity: v.order.quantity,
      price: v.order.price,
      avgPrice: filled ? v.order.filledNotional / filled : null,
      duplicate: v.duplicate,
      trades: v.trades.map((t) => ({ id: t.id, price: t.takerPrice, quantity: t.quantity, type: t.type })),
    };
  }
  if (cmd.type === "MODIFY_ORDER") {
    const v = value as { order: { id: string; status: string }; trades: unknown[]; keptPriority: boolean };
    return { orderId: v.order.id, status: v.order.status, keptPriority: v.keptPriority, trades: v.trades.length };
  }
  if (cmd.type === "CANCEL_ORDER") return { orderId: (value as { id: string }).id };
  if (cmd.type === "SETTLE_MARKET") {
    const v = value as { totalPayout: number; payouts: unknown[]; score: string; winner: string };
    return { totalPayout: v.totalPayout, holders: v.payouts.length, score: v.score, winner: v.winner };
  }
  return value;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
