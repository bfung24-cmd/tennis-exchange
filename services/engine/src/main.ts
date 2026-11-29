/**
 * Entry point for the matching engine service.
 *
 *   DATABASE_URL=postgres://… npm run engine
 *
 * Runs as a long-lived process (container on Fly.io / Railway / Render / a VM),
 * never as a Vercel serverless function.
 */
import { createPool } from "../../shared/db";
import { EngineService } from "./engine-service";

const db = createPool();
const engine = new EngineService(db, { instance: process.env.ENGINE_INSTANCE ?? undefined });

const shutdown = async (signal: string) => {
  console.log(JSON.stringify({ msg: "shutting down", signal }));
  await engine.stop();
  await db.end();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

engine.run().catch(async (e) => {
  console.error(JSON.stringify({ msg: "engine crashed", error: String(e?.stack ?? e) }));
  await engine.stop();
  process.exit(1);
});
