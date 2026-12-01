/**
 * Entry point for the ITF M25 live-data feed.
 *
 *   DATABASE_URL=… DATABASE_SSL_CA=… RAPIDAPI_KEY=… npm run feed
 *
 * Optional settings (defaults fit the API's free Basic plan, 50 requests a day):
 *   FEED_RESULTS_EVERY_MINUTES   how often to check results          (240)
 *   FEED_FIXTURES_EVERY_HOURS    how often to check the schedule     (12)
 *   FEED_AUTO_SETTLE             settle from official results, 0/1   (1)
 *   FEED_API_RESERVE             daily requests to leave unused      (5)
 *   ITF_WATCH_URL                where "Watch live" links point     (ITF World Tennis Tour live page)
 */
import { createPool } from "../../shared/db";
import { ItfFeed } from "./feed";
import { RapidTennisApi } from "./provider";

const key = process.env.RAPIDAPI_KEY;
if (!key) {
  console.error(JSON.stringify({ msg: "RAPIDAPI_KEY is not set: add your RapidAPI key to this service's variables." }));
  process.exit(1);
}
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);
const log = (msg: string, extra?: object) => console.log(JSON.stringify({ t: new Date().toISOString(), msg, ...extra }));

const db = createPool();
const api = new RapidTennisApi(key, { reserve: num(process.env.FEED_API_RESERVE, 5), log });
const feed = new ItfFeed(db, api, {
  resultsEveryMs: num(process.env.FEED_RESULTS_EVERY_MINUTES, 240) * 60_000,
  fixturesEveryMs: num(process.env.FEED_FIXTURES_EVERY_HOURS, 12) * 3600_000,
  autoSettle: process.env.FEED_AUTO_SETTLE !== "0",
  watchUrl: process.env.ITF_WATCH_URL || undefined,
  log,
});

let running = true;
const stop = async () => {
  running = false;
  await db.end();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

(async () => {
  log("itf feed started");
  while (running) {
    try {
      await feed.tick();
    } catch (e) {
      log("itf feed tick failed", { error: String((e as Error)?.stack ?? e) });
    }
    await new Promise((r) => setTimeout(r, 5 * 60_000)); // database-only work every 5 minutes; API calls are paced inside
  }
})();
