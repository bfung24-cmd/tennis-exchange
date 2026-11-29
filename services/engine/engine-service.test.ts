/**
 * Integration tests: Supabase schema + RLS + RPCs + the engine service, against
 * a real Postgres. Set TEST_DATABASE_URL to a server where the test may create
 * and drop the `courtside_it` database, e.g.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test
 *
 * Skipped when TEST_DATABASE_URL is not set.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit } from "../../src/lib/engine";
import { withTransaction, type Db } from "../shared/db";
import { seedExchange } from "../shared/seed";
import { EngineService } from "./src/engine-service";
import { verifyReplay } from "./src/replay";
import { MarketSimulator } from "../simulator/src/simulator";
import { createRng } from "../../src/lib/sim/random";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const ROOT = join(__dirname, "../..");
const DBNAME = "courtside_it";

const ALICE = "aaaaaaaa-0000-4000-8000-000000000001";
const BOB = "bbbbbbbb-0000-4000-8000-000000000002";
const CAROL = "cccccccc-0000-4000-8000-000000000003";
const ADMIN = "dddddddd-0000-4000-8000-000000000004";
const MKT = "ao-ms-alcaraz-draper";

let db: Db;
let engine: EngineService;
const quiet = { log: () => undefined, pollMs: 50 };

function urlFor(dbname: string) {
  const u = new URL(ADMIN_URL!);
  u.pathname = `/${dbname}`;
  return u.toString();
}

/** Run SQL as an authenticated Supabase user (role + JWT subject), like PostgREST does. */
async function asUser<T = Record<string, unknown>>(uid: string | null, sql: string, params: unknown[] = []): Promise<T[]> {
  const c = await db.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${uid ? "authenticated" : "anon"}`);
    if (uid) await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid]);
    const r = await c.query(sql, params);
    await c.query("commit");
    return r.rows as T[];
  } catch (e) {
    await c.query("rollback");
    throw e;
  } finally {
    c.release();
  }
}

const rpc = async (uid: string, fn: string, args: unknown[]) =>
  Number((await asUser<{ id: string }>(uid, `select ${fn}(${args.map((_, i) => `$${i + 1}`).join(",")}) as id`, args))[0].id);

async function command(id: number) {
  return (await db.query("select status, result, error from commands where id = $1", [id])).rows[0];
}

async function dbAudit() {
  return (await db.query("select * from exchange_audit()")).rows as { check_name: string; ok: boolean; detail: string }[];
}

async function expectAuditClean() {
  const rows = await dbAudit();
  expect(rows.filter((r) => !r.ok)).toEqual([]);
  expect(audit(engine.snapshot).problems).toEqual([]);
}

async function startEngine() {
  engine = new EngineService(db, quiet);
  expect(await engine.acquireLock()).toBe(true);
  await engine.recover();
}

describe.skipIf(!ADMIN_URL)("Supabase persistence + engine service", () => {
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${DBNAME} with (force)`);
    await admin.query(`create database ${DBNAME}`);
    await admin.end();

    db = new pg.Pool({ connectionString: urlFor(DBNAME), max: 12 });
    await db.query(readFileSync(join(ROOT, "supabase/tests/local-supabase-shim.sql"), "utf8"));
    for (const f of readdirSync(join(ROOT, "supabase/migrations")).sort()) {
      await db.query(readFileSync(join(ROOT, "supabase/migrations", f), "utf8"));
    }
    // Sign-ups (Supabase Auth inserts into auth.users; our trigger does the rest)
    for (const [id, email] of [
      [ALICE, "alice@example.com"],
      [BOB, "bob@example.com"],
      [CAROL, "carol@example.com"],
      [ADMIN, "admin@example.com"],
    ])
      await db.query("insert into auth.users (id, email) values ($1, $2)", [id, email]);
    await db.query("update traders set is_admin = true where id = $1", [ADMIN]);
    await withTransaction(db, (tx) => seedExchange(tx, Date.parse("2026-11-21T12:00:00Z")).then(() => undefined));
    await startEngine();
  });

  afterAll(async () => {
    await engine?.stop();
    await db?.end();
  });

  it("registers and funds new users and creates markets, all through the command queue", async () => {
    const n = await engine.drain();
    expect(n).toBeGreaterThan(20);
    const acct = (await db.query("select available, reserved from accounts where trader_id = $1", [ALICE])).rows[0];
    expect(acct).toEqual({ available: "1000000", reserved: "0" });
    expect(Number((await db.query("select count(*) from markets")).rows[0].count)).toBe(11);
    expect(engine.snapshot.markets[MKT].status).toBe("OPEN");
    expect((await db.query("select count(*)::int as n from commands where status <> 'DONE'")).rows[0].n).toBe(0);
    await expectAuditClean();
  });

  it("matches orders from different users and persists trades, positions and a balanced ledger", async () => {
    const a = await rpc(ALICE, "place_order", [MKT, "BUY", "YES", 60, 10, "GTC", "a-1"]);
    const b = await rpc(BOB, "place_order", [MKT, "BUY", "NO", 45, 10, "GTC", "b-1"]); // crosses: NO 45 ≥ 100 − 60
    await engine.drain();
    expect((await command(a)).status).toBe("DONE");
    const r = (await command(b)).result;
    expect(r).toMatchObject({ status: "FILLED", filled: 10, avgPrice: 40 }); // maker price 60 → NO pays 40
    const t = (await db.query("select * from trades where market_id = $1", [MKT])).rows;
    expect(t).toHaveLength(1);
    expect(t[0]).toMatchObject({ type: "MINT", quantity: "10", taker_price: 40, maker_price: 60, yes_price: 60 });
    const pos = (await db.query("select trader_id, outcome, shares from positions where market_id = $1 and shares > 0 order by trader_id", [MKT])).rows;
    expect(pos).toEqual([
      { trader_id: ALICE, outcome: "YES", shares: "10" },
      { trader_id: BOB, outcome: "NO", shares: "10" },
    ]);
    expect((await db.query("select collateral, pairs from markets where id = $1", [MKT])).rows[0]).toEqual({ collateral: "1000", pairs: "10" });
    // Bob reserved 450, paid 400, got 50 back: one TRADE journal holds all of it.
    const lines = (await db.query("select account, amount from ledger_lines l join ledger_journals j on j.id = l.journal_id where j.trade_id = $1 order by account", [t[0].id])).rows;
    expect(lines.reduce((s, l) => s + Number(l.amount), 0)).toBe(0);
    expect(lines).toContainEqual({ account: `market:${MKT}:collateral`, amount: "1000" });
    await expectAuditClean();
  });

  it("is idempotent: the same client order id is one command and one order", async () => {
    const x = await rpc(CAROL, "place_order", [MKT, "BUY", "YES", 20, 5, "GTC", "dup"]);
    const y = await rpc(CAROL, "place_order", [MKT, "BUY", "YES", 20, 5, "GTC", "dup"]);
    expect(y).toBe(x);
    await engine.drain();
    expect((await db.query("select count(*)::int as n from orders where trader_id = $1 and client_order_id = 'dup'", [CAROL])).rows[0].n).toBe(1);
  });

  it("rejects invalid intents at the RPC and the engine, with nothing written", async () => {
    await expect(rpc(ALICE, "place_order", [MKT, "BUY", "YES", 0, 5])).rejects.toThrow(/price/);
    const id = await rpc(ALICE, "place_order", [MKT, "BUY", "YES", 90, 100000]); // $90,000 > balance
    const sell = await rpc(ALICE, "place_order", [MKT, "SELL", "NO", 50, 1]); // holds no NO
    await engine.drain();
    expect(await command(id)).toMatchObject({ status: "REJECTED", error: expect.stringMatching(/Insufficient/) });
    expect((await command(sell)).status).toBe("REJECTED");
    expect((await db.query("select count(*)::int as n from orders where trader_id = $1 and price = 90", [ALICE])).rows[0].n).toBe(0);
    await expectAuditClean();
  });

  it("supports cancel and modify, releasing and re-reserving collateral in the database", async () => {
    const id = await rpc(BOB, "place_order", [MKT, "BUY", "YES", 30, 20, "GTC", "b-rest"]);
    await engine.drain();
    const orderId = (await command(id)).result.orderId;
    const reserved = async () => Number((await db.query("select reserved from accounts where trader_id = $1", [BOB])).rows[0].reserved);
    expect(await reserved()).toBe(600);
    const m = await rpc(BOB, "modify_order", [orderId, 32, 10]);
    await engine.drain();
    expect((await command(m)).result).toMatchObject({ keptPriority: false });
    expect(await reserved()).toBe(320);
    const c = await rpc(BOB, "cancel_order", [orderId]);
    await engine.drain();
    expect((await command(c)).status).toBe("DONE");
    expect(await reserved()).toBe(0);
    expect((await db.query("select status, quantity, price from orders where id = $1", [orderId])).rows[0]).toEqual({ status: "CANCELLED", quantity: "10", price: 32 });
    await expectAuditClean();
  });

  it("enforces row-level security: own rows only, public market data, anonymous trade tape, no direct writes", async () => {
    const mine = await asUser(BOB, "select distinct trader_id from orders");
    expect(mine).toEqual([{ trader_id: BOB }]);
    expect(await asUser(BOB, "select * from accounts")).toHaveLength(1);
    expect((await asUser(BOB, "select distinct trader_id from ledger_lines")).map((r) => r.trader_id)).toEqual([BOB]);
    expect(await asUser(BOB, "select * from commands where trader_id <> $1", [BOB])).toEqual([]);
    // Public data
    expect((await asUser(null, "select count(*)::int as n from markets"))[0].n).toBe(11);
    // Trade tape: public, but anonymous except for your own side of a trade.
    const tape = await asUser(null, "select * from get_recent_trades()");
    expect(tape.length).toBeGreaterThan(0);
    expect(tape.every((t) => t.taker_id === null && t.maker_id === null && t.taker_order_id === null && t.maker_order_id === null)).toBe(true);
    const bobTape = await asUser(BOB, "select * from get_recent_trades()");
    const bobIds = new Set(bobTape.flatMap((t) => [t.taker_id, t.maker_id]).filter((x) => x !== null));
    expect([...bobIds]).toEqual([BOB]); // Bob traded earlier in this suite, and sees only himself
    // Trader profiles: own row only; guests see none.
    expect(await asUser(BOB, "select id, display_name from traders")).toEqual([{ id: BOB, display_name: expect.any(String) }]);
    const book = await asUser(null, "select * from get_order_book($1)", [MKT]);
    expect(book.length).toBeGreaterThan(0);
    expect(Object.keys(book[0]).sort()).toEqual(["orders", "outcome", "price", "quantity", "side"]); // no trader ids
    // Forbidden
    await expect(asUser(null, "select * from orders")).rejects.toThrow(/permission denied/);
    await expect(asUser(null, "select * from trades")).rejects.toThrow(/permission denied/);
    await expect(asUser(BOB, "select taker_id from trades")).rejects.toThrow(/permission denied/);
    await expect(asUser(null, "select display_name from traders")).rejects.toThrow(/permission denied/);
    await expect(asUser(BOB, "update accounts set available = 1")).rejects.toThrow(/permission denied/);
    await expect(asUser(BOB, "insert into commands (trader_id, type, payload) values ($1, 'DEPOSIT', '{}')", [BOB])).rejects.toThrow(/permission denied/);
    await expect(asUser(BOB, "select is_admin from traders")).rejects.toThrow(/permission denied/);
    await expect(asUser(null, "select place_order('x','BUY','YES',1,1)")).rejects.toThrow(/permission denied/);
  });

  it("the database rejects an unbalanced ledger journal and edits to the ledger", async () => {
    await expect(
      withTransaction(db, async (tx) => {
        await tx.query("insert into ledger_journals (id, seq, type, posted_at) values ('bad', -1, 'DEPOSIT', now())");
        await tx.query("insert into ledger_lines (journal_id, account, amount) values ('bad', 'external:faucet', -100)");
      }),
    ).rejects.toThrow(/Unbalanced ledger journal/);
    await expect(db.query("delete from ledger_lines where id = (select min(id) from ledger_lines)")).rejects.toThrow(/append-only/);
  });

  it("serialises many simultaneous submissions from different users", async () => {
    // 10 asks of 5 at 55¢ from Alice (she holds YES), then 30 concurrent buyers wanting 5 each.
    const seedYes = await rpc(ALICE, "place_order", [MKT, "BUY", "YES", 70, 40, "GTC", "a-more"]);
    const seedNo = await rpc(CAROL, "place_order", [MKT, "BUY", "NO", 30, 40, "GTC", "c-more"]);
    await engine.drain();
    expect([(await command(seedYes)).status, (await command(seedNo)).status]).toEqual(["DONE", "DONE"]);
    await rpc(ALICE, "place_order", [MKT, "SELL", "YES", 55, 50, "GTC", "a-ask"]);
    await engine.drain();
    const buyers = [BOB, CAROL];
    const ids = await Promise.all(
      Array.from({ length: 30 }, (_, i) => rpc(buyers[i % 2], "place_order", [MKT, "BUY", "YES", 55, 5, "IOC", `race-${i}`])),
    );
    await engine.drain();
    const results = await Promise.all(ids.map(command));
    const filled = results.reduce((s, r) => s + (r.result?.filled ?? 0), 0);
    expect(filled).toBe(50); // exactly the liquidity: never over-filled
    expect(results.every((r) => r.status === "DONE")).toBe(true);
    await expectAuditClean();
  });

  it("recovers after a restart with identical books and price-time priority", async () => {
    const restingBefore = engine.snapshot.markets[MKT].books;
    await engine.stop();
    await startEngine();
    expect(engine.snapshot.markets[MKT].books).toEqual(restingBefore);
    // A new order still trades with the earliest resting order at the best price.
    const best = engine.snapshot.orders[engine.snapshot.markets[MKT].books.YES.bids[0]];
    // A seller who holds free YES contracts and isn't the resting order's owner.
    const seller = [ALICE, BOB, CAROL].find((u) => {
      const h = engine.snapshot.positions[`${u}:${MKT}`]?.YES;
      return u !== best.userId && h && h.shares - h.reserved > 0;
    })!;
    const id = await rpc(seller, "place_order", [MKT, "SELL", "YES", best.price, 1, "IOC", "after-restart"]);
    await engine.drain();
    const tr = (await command(id)).result.trades[0];
    const maker = (await db.query("select maker_order_id from trades where id = $1", [tr.id])).rows[0].maker_order_id;
    expect(maker).toBe(best.id);
    await expectAuditClean();
  });

  it("allows only one engine instance to write at a time", async () => {
    const second = new EngineService(db, quiet);
    expect(await second.acquireLock()).toBe(false);
  });

  it("only administrators can settle; settlement pays $1 / $0 and is recorded", async () => {
    await expect(rpc(BOB, "admin_settle_market", [MKT, "YES", "6-4 6-4 6-4"])).rejects.toThrow(/Administrator/);
    const cash = async (id: string) => Number((await db.query("select available + reserved as c from accounts where trader_id = $1", [id])).rows[0].c);
    const aliceYes = Number((await db.query("select shares from positions where trader_id = $1 and market_id = $2 and outcome = 'YES'", [ALICE, MKT])).rows[0].shares);
    const before = await cash(ALICE);
    const id = await rpc(ADMIN, "admin_settle_market", [MKT, "YES", "6-4 6-4 6-4"]);
    await engine.drain();
    expect((await command(id)).status).toBe("DONE");
    expect(await cash(ALICE)).toBe(before + aliceYes * 100);
    const m = (await db.query("select status, collateral, pairs from markets where id = $1", [MKT])).rows[0];
    expect(m).toEqual({ status: "SETTLED", collateral: "0", pairs: "0" });
    const payouts = (await db.query("select trader_id, winning_shares, losing_shares, payout from settlement_payouts where market_id = $1", [MKT])).rows;
    // Bob held NO from the first trade (loses, $0) and YES bought in the race (wins, $1 each).
    const bob = payouts.find((p) => p.trader_id === BOB)!;
    expect(bob.losing_shares).toBe("10");
    expect(Number(bob.payout)).toBe(Number(bob.winning_shares) * 100);
    expect((await db.query("select count(*)::int as n from orders where market_id = $1 and status in ('OPEN','PARTIAL')", [MKT])).rows[0].n).toBe(0);
    await expectAuditClean();
  });

  it("rolls back a command whose database write fails, leaving memory and tables consistent", async () => {
    const market = "ao-ms-djokovic-zverev";
    // Simulate a storage failure: a trigger that rejects trades on one market.
    await db.query(`create function fail_trade() returns trigger language plpgsql as $$ begin raise exception 'disk on fire'; end $$`);
    await db.query(`create trigger fail_trade before insert on trades for each row when (new.market_id = '${market}') execute function fail_trade()`);
    await rpc(BOB, "place_order", [market, "BUY", "YES", 50, 5, "GTC", "f-1"]);
    await engine.drain();
    const seqBefore = engine.snapshot.seq;
    const id = await rpc(CAROL, "place_order", [market, "BUY", "NO", 50, 5, "GTC", "f-2"]);
    await engine.drain();
    expect(await command(id)).toMatchObject({ status: "FAILED", error: expect.stringMatching(/disk on fire/) });
    expect(engine.snapshot.seq).toBe(seqBefore); // memory did not advance
    await db.query("drop trigger fail_trade on trades");
    await expectAuditClean();
    // The engine carries on normally.
    const ok = await rpc(CAROL, "place_order", [market, "BUY", "NO", 50, 5, "GTC", "f-3"]);
    await engine.drain();
    expect((await command(ok)).result).toMatchObject({ filled: 5 });
    await expectAuditClean();
  });

  it("replays correctly when commands commit out of id order", async () => {
    const OOO = "bris-ms-rune-medvedev";
    expect((await db.query("select count(*) from orders where market_id = $1", [OOO])).rows[0].count).toBe("0");
    // Bob's order gets the lower id but his transaction stays open…
    const slow = await db.connect();
    let bobId: number;
    try {
      await slow.query("begin");
      await slow.query("set local role authenticated");
      await slow.query("select set_config('request.jwt.claim.sub', $1, true)", [BOB]);
      bobId = Number((await slow.query("select place_order($1,'BUY','NO',50,10,'GTC','ooo-bob') as id", [OOO])).rows[0].id);
      // …while Carol's later order commits first and is processed first.
      const carolId = await rpc(CAROL, "place_order", [OOO, "BUY", "YES", 60, 10, "GTC", "ooo-carol"]);
      expect(bobId).toBeLessThan(carolId);
      await engine.drain();
      expect((await command(carolId)).result).toMatchObject({ status: "OPEN" });
      await slow.query("commit");
    } finally {
      slow.release();
    }
    await engine.drain();
    // Bob is the taker against Carol's resting 60¢ YES bid, so he pays 40¢ for NO.
    // Replaying by id would instead make Carol the taker at Bob's 50¢.
    expect((await command(bobId)).result).toMatchObject({ status: "FILLED", avgPrice: 40 });
    expect((await verifyReplay(db)).differences).toEqual([]);
    await expectAuditClean();
  });

  it("simulator: bots and live matches trade only through the command queue", async () => {
    const t0 = Date.parse("2026-11-21T12:00:00Z");
    const sim = new MarketSimulator(db, { rng: createRng(99), log: () => undefined, speed: 3 });
    await sim.init(t0);
    const tradesBefore = Number((await db.query("select count(*) from trades")).rows[0].count);
    let submitted = 0;
    for (let i = 0; i < 150; i++) {
      submitted += (await sim.tick(t0 + i * 2000)).commands;
      await engine.drain();
    }
    expect(submitted).toBeGreaterThan(300);
    const tradesAfter = Number((await db.query("select count(*) from trades")).rows[0].count);
    expect(tradesAfter - tradesBefore).toBeGreaterThan(50);
    const live = (await db.query("select count(*)::int as n from match_states where state->>'status' in ('LIVE','FINISHED')")).rows[0].n;
    expect(live).toBeGreaterThanOrEqual(2);
    // Bots got no back door: every one of their changes came from a processed command.
    expect((await db.query("select count(*)::int as n from commands where status = 'PENDING'")).rows[0].n).toBe(0);
    await expectAuditClean();
  }, 120_000);

  it("is deterministic: replaying the command log reproduces the database exactly", async () => {
    const r = await verifyReplay(db);
    expect(r.differences).toEqual([]);
  });
});
