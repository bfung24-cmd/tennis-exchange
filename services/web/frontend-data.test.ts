/**
 * The browser data layer against a real PostgREST + Postgres (Supabase's REST
 * stack): supabase-js queries and RPCs, row-level security driven by JWTs,
 * and the matching engine service processing the commands in the background.
 *
 *   TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres POSTGREST_BIN=/path/to/postgrest npm test
 *
 * Skipped unless both are set.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { audit, quote, userLedger } from "../../src/lib/engine";
import { buildMirror, fetchMirror, submitAndWait } from "../../src/lib/backend/remote";
import { withTransaction } from "../shared/db";
import { seedExchange } from "../shared/seed";
import { EngineService } from "../engine/src/engine-service";

const ADMIN_URL = process.env.TEST_DATABASE_URL;
const POSTGREST = process.env.POSTGREST_BIN;
const ROOT = join(__dirname, "../..");
const DBNAME = "courtside_web";
const SECRET = "test-jwt-secret-that-is-at-least-32-characters-long";
const ALICE = "aaaaaaaa-1111-4000-8000-000000000001";
const BOB = "bbbbbbbb-1111-4000-8000-000000000002";
const MKT = "ao-ws-gauff-paolini";

const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims: Record<string, unknown>) {
  const head = b64({ alg: "HS256", typ: "JWT" });
  const body = b64({ exp: Math.floor(Date.now() / 1000) + 3600, ...claims });
  const sig = createHmac("sha256", SECRET).update(`${head}.${body}`).digest("base64url");
  return `${head}.${body}.${sig}`;
}
const ANON_KEY = jwt({ role: "anon" });

let db: pg.Pool;
let engine: EngineService;
let rest: ChildProcess;
let proxy: http.Server;
let baseUrl: string;
let pump: ReturnType<typeof setInterval>;

function clientFor(uid: string | null): SupabaseClient {
  return createClient(baseUrl, ANON_KEY, uid ? { accessToken: async () => jwt({ role: "authenticated", sub: uid }) } : {});
}

function urlFor(dbname: string) {
  const u = new URL(ADMIN_URL!);
  u.pathname = `/${dbname}`;
  return u;
}

describe.skipIf(!ADMIN_URL || !POSTGREST)("browser data layer over PostgREST + RLS", () => {
  beforeAll(async () => {
    const admin = new pg.Client({ connectionString: ADMIN_URL });
    await admin.connect();
    await admin.query(`drop database if exists ${DBNAME} with (force)`);
    await admin.query(`create database ${DBNAME}`);
    await admin.end();
    db = new pg.Pool({ connectionString: urlFor(DBNAME).toString(), max: 8 });
    await db.query(readFileSync(join(ROOT, "supabase/tests/local-supabase-shim.sql"), "utf8"));
    for (const f of readdirSync(join(ROOT, "supabase/migrations")).sort()) await db.query(readFileSync(join(ROOT, "supabase/migrations", f), "utf8"));
    // PostgREST logs in as `authenticator` and switches to anon/authenticated per request (as on Supabase).
    await db.query(`do $$ begin if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit; end if; end $$`);
    await db.query("grant anon, authenticated to authenticator");

    await db.query("insert into auth.users (id, email) values ($1, 'alice@example.com'), ($2, 'bob@example.com')", [ALICE, BOB]);
    await withTransaction(db, (tx) => seedExchange(tx).then(() => undefined));
    engine = new EngineService(db, { log: () => undefined });
    expect(await engine.acquireLock()).toBe(true);
    await engine.recover();
    await engine.drain();
    let draining = false;
    pump = setInterval(() => {
      if (draining) return;
      draining = true;
      engine.drain().finally(() => (draining = false));
    }, 30);

    // PostgREST, plus a tiny proxy so supabase-js's /rest/v1 prefix resolves.
    const port = 30000 + Math.floor(Math.random() * 20000);
    const dbUri = urlFor(DBNAME);
    dbUri.username = "authenticator";
    rest = spawn(POSTGREST!, [], {
      env: {
        ...process.env,
        PGRST_DB_URI: dbUri.toString(),
        PGRST_DB_SCHEMAS: "public",
        PGRST_DB_ANON_ROLE: "anon",
        PGRST_JWT_SECRET: SECRET,
        PGRST_SERVER_PORT: String(port),
        PGRST_DB_CHANNEL_ENABLED: "false",
      },
      stdio: "ignore",
    });
    proxy = http.createServer((req, res) => {
      const path = (req.url ?? "").replace(/^\/rest\/v1/, "") || "/";
      const up = http.request({ host: "127.0.0.1", port, path, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (r) => {
        res.writeHead(r.statusCode ?? 502, r.headers);
        r.pipe(res);
      });
      up.on("error", () => (res.writeHead(502), res.end()));
      req.pipe(up);
    });
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    for (let i = 0; i < 100; i++) {
      const ok = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok).catch(() => false);
      if (ok) break;
      await new Promise((r) => setTimeout(r, 100));
    }
  }, 60_000);

  afterAll(async () => {
    clearInterval(pump);
    rest?.kill();
    proxy?.close();
    await engine?.stop();
    await db?.end();
  });

  it("guests can read markets and the public book, but cannot trade", async () => {
    const guest = clientFor(null);
    const { exchange, tennis } = await fetchMirror(guest, null);
    expect(exchange.marketOrder).toHaveLength(11);
    expect(Object.keys(tennis)).toHaveLength(0); // no simulator running
    const r = await submitAndWait(guest, "place_order", { p_market_id: MKT, p_side: "BUY", p_outcome: "YES", p_price: 50, p_quantity: 1 });
    expect(r.status).toBe("REJECTED");
    expect(r.error).toMatch(/permission denied/);
  });

  it("a signed-in user's order goes through the engine and shows up in their mirror", async () => {
    const alice = clientFor(ALICE);
    const r = await submitAndWait(alice, "place_order", {
      p_market_id: MKT, p_side: "BUY", p_outcome: "YES", p_price: 60, p_quantity: 10, p_tif: "GTC", p_client_order_id: "web-1",
    });
    expect(r).toMatchObject({ status: "DONE", result: { status: "OPEN", filled: 0 } });
    const { exchange } = await fetchMirror(alice, ALICE);
    expect(exchange.accounts[ALICE]).toEqual({ available: 1_000_000 - 600, reserved: 600 });
    const bids = exchange.markets[MKT].books.YES.bids.map((id) => exchange.orders[id]);
    expect(bids.map((o) => [o.userId, o.price, o.quantity])).toEqual([[ALICE, 60, 10]]); // real order, not double-counted
    // Same client order id again: same command, still one order.
    const again = await submitAndWait(alice, "place_order", {
      p_market_id: MKT, p_side: "BUY", p_outcome: "YES", p_price: 60, p_quantity: 10, p_tif: "GTC", p_client_order_id: "web-1",
    });
    expect(again.status).toBe("DONE");
    expect((await db.query("select count(*)::int as n from orders where trader_id = $1", [ALICE])).rows[0].n).toBe(1);
  });

  it("another user trades against it; each mirror shows only its owner's private rows", async () => {
    const bob = clientFor(BOB);
    const r = await submitAndWait(bob, "place_order", { p_market_id: MKT, p_side: "BUY", p_outcome: "NO", p_price: 45, p_quantity: 4, p_tif: "IOC" });
    expect(r).toMatchObject({ status: "DONE", result: { status: "FILLED", filled: 4, avgPrice: 40 } });

    const bm = (await fetchMirror(bob, BOB)).exchange;
    expect(bm.positions[`${BOB}:${MKT}`].NO.shares).toBe(4);
    expect(Object.values(bm.orders).filter((o) => o.userId === ALICE)).toEqual([]); // RLS: none of Alice's orders
    // Alice's remaining 6 appear to Bob only as an anonymous level.
    const level = bm.markets[MKT].books.YES.bids.map((id) => bm.orders[id])[0];
    expect([level.userId, level.price, level.quantity]).toEqual(["~book", 60, 6]);
    // Bob sees his own side of the trade; Alice, the counterparty, stays anonymous.
    expect(bm.trades.find((t) => t.marketId === MKT)).toMatchObject({ type: "MINT", quantity: 4, takerUserId: BOB, makerUserId: "~book" });
    expect(Object.values(bm.users).map((u) => u.id).sort()).toEqual(["~book", BOB].sort()); // no trader directory

    const am = (await fetchMirror(clientFor(ALICE), ALICE)).exchange;
    expect(am.trades.find((t) => t.marketId === MKT)).toMatchObject({ takerUserId: "~book", makerUserId: ALICE });
    const own = Object.values(am.orders).find((o) => o.userId === ALICE)!;
    expect([own.status, own.filled]).toEqual(["PARTIAL", 4]);
    // The ledger view ends at the live balance.
    const rows = userLedger(am, ALICE);
    expect(rows[0].available).toBe(am.accounts[ALICE].available);
    expect(rows[0].reserved).toBe(am.accounts[ALICE].reserved);
    expect(am.activity.some((a) => a.kind === "FILL")).toBe(true);
  });

  it("the client's quote equals the engine's", async () => {
    const { exchange } = await fetchMirror(clientFor(BOB), BOB);
    for (const id of exchange.marketOrder) {
      expect(quote(exchange, exchange.markets[id])).toEqual(quote(engine.snapshot, engine.snapshot.markets[id]));
    }
    expect(audit(engine.snapshot).problems).toEqual([]);
    expect((await db.query("select bool_and(ok) as ok from exchange_audit()")).rows[0].ok).toBe(true);
  });

  it("buildMirror tolerates an empty database", () => {
    const { exchange } = buildMirror({ markets: [], levels: [], traders: [], trades: [], settlements: [], payouts: [], matchStates: [] }, null);
    expect(exchange.marketOrder).toEqual([]);
  });
});
