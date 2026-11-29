/** Entry point: DATABASE_URL=… SIM_SPEED=3 npm run simulator */
import { createPool } from "../../shared/db";
import { MarketSimulator } from "./simulator";

const db = createPool();
const sim = new MarketSimulator(db, { speed: Number(process.env.SIM_SPEED ?? 3) });
const shutdown = async () => {
  sim.stop();
  await db.end();
  process.exit(0);
};
process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
sim.run().catch((e) => {
  console.error(e);
  process.exit(1);
});
