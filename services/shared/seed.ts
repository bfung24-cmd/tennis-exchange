/**
 * Seed a fresh database through the engine's command queue (never by writing
 * exchange tables directly): register the simulated traders, fund them, and
 * create one market per fixture. The engine must be running (or run it after).
 *
 *   DATABASE_URL=… npm run seed
 *   DATABASE_URL=… npm run seed -- --admin you@example.com   # also grant admin
 */
import { FIXTURES, PLAYERS, eloProb } from "../../src/lib/data/fixtures";
import { USERS } from "../../src/lib/data/seed";
import { createPool, withTransaction, type Tx } from "./db";

async function enqueue(tx: Tx, traderId: string | null, type: string, payload: Record<string, unknown>) {
  await tx.query("insert into commands (trader_id, type, payload) values ($1, $2, $3)", [traderId, type, JSON.stringify({ ...payload })]);
}

export async function seedExchange(tx: Tx, now = Date.now()): Promise<{ markets: number; bots: number }> {
  const existing = new Set((await tx.query("select id from markets")).rows.map((r) => r.id));
  const registered = new Set((await tx.query("select id from traders")).rows.map((r) => r.id));
  let bots = 0;
  for (const u of USERS.filter((x) => x.kind === "bot")) {
    if (registered.has(u.id)) continue;
    await enqueue(tx, u.id, "REGISTER_TRADER", { userId: u.id, name: u.name, kind: "bot", strategy: u.strategy });
    await enqueue(tx, u.id, "DEPOSIT", { userId: u.id, amount: u.startingCash, memo: "Starting test balance" });
    bots++;
  }
  let markets = 0;
  for (const f of FIXTURES) {
    if (existing.has(f.id) || f.startsInMin < -60) continue; // skip historical fixtures
    const a = PLAYERS[f.a];
    const b = PLAYERS[f.b];
    const player = ({ id, name, shortName, country, rank, tour }: typeof a) => ({ id, name, shortName, country, rank, tour });
    await enqueue(tx, null, "CREATE_MARKET", {
      marketId: f.id,
      playerA: player(a),
      playerB: player(b),
      match: { ...f.match, tour: a.tour, startsAt: now + Math.max(f.startsInMin, 2) * 60_000 },
      fairValue: Math.round(eloProb(a.rating, b.rating) * 100),
    });
    markets++;
  }
  return { markets, bots };
}

if (process.argv[1]?.endsWith("seed.ts")) {
  const db = createPool();
  const adminIdx = process.argv.indexOf("--admin");
  withTransaction(db, async (tx) => {
    const r = await seedExchange(tx);
    console.log(`Queued ${r.bots} simulated traders and ${r.markets} markets.`);
    if (adminIdx > 0) {
      const email = process.argv[adminIdx + 1];
      const u = await tx.query("update traders set is_admin = true where auth_user_id = (select id from auth.users where email = $1) returning id", [email]);
      console.log(u.rowCount ? `Granted admin to ${email}.` : `No signed-up user with email ${email} (sign up first, then rerun).`);
    }
  })
    .then(() => db.end())
    .catch(async (e) => {
      console.error(e);
      await db.end();
      process.exit(1);
    });
}
