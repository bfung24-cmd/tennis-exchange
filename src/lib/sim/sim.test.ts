import { describe, expect, it } from "vitest";
import { createWorld } from "../data/seed";
import { advanceMatches, liveMarketIds } from "./live";
import { audit, quote, restingIds } from "../engine";
import { simStep } from "./bots";
import { createRng } from "./random";
import { simulateScore } from "./results";

const NOW = 1_800_000_000_000;

describe("seed + simulator", () => {
  it("produces live books, real trades and consistent collateral", () => {
    const start = performance.now();
    const { exchange: s, tennis } = createWorld(NOW);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(4000);

    expect(audit(s).problems).toEqual([]);
    expect(s.trades.length).toBeGreaterThan(500);

    const settled = Object.values(s.markets).filter((m) => m.status === "SETTLED");
    expect(settled.map((m) => m.id)).toEqual(["adl-ws-mboko-muchova"]);

    for (const m of Object.values(s.markets)) {
      let yes = 0;
      let no = 0;
      for (const p of Object.values(s.positions)) if (p.marketId === m.id) {
        yes += p.YES.shares;
        no += p.NO.shares;
      }
      expect(yes).toBe(m.pairs);
      expect(no).toBe(m.pairs);
      expect(m.collateral).toBe(m.pairs * 100);
      if (m.status === "OPEN" && restingIds(m).length) {
        const q = quote(s, m);
        expect(q.bestBid).not.toBeNull();
        expect(q.bestAsk).not.toBeNull();
        expect(q.bestBid!).toBeLessThan(q.bestAsk!);
      }
    }

    const rng = createRng(7);
    expect(liveMarketIds(tennis).sort()).toEqual(["ao-ms-sinner-shelton", "ao-ws-sabalenka-andreeva", "bris-ms-mensik-fonseca"]);
    for (let i = 0; i < 4000; i++) {
      advanceMatches(s, tennis, rng, NOW + i * 1000);
      simStep(s, rng, NOW + i * 1000, { live: new Set(liveMarketIds(tennis)) });
    }
    // Over ~67 minutes the live matches finish and their markets halt.
    expect(tennis["bris-ms-mensik-fonseca"].status).toBe("FINISHED");
    expect(s.markets["bris-ms-mensik-fonseca"].status).toBe("CLOSED");
    expect(restingIds(s.markets["bris-ms-mensik-fonseca"]).length).toBe(0);
    // The full reconciliation holds after an hour of live trading.
    expect(audit(s).problems).toEqual([]);
  });

  it("generates valid scorelines", () => {
    const rng = createRng(1);
    for (let i = 0; i < 200; i++) {
      const bo = i % 2 ? 3 : 5;
      const sets = simulateScore(rng, bo).split(" ");
      const won = sets.filter((x) => +x[0] > +x[2]).length;
      expect(won).toBe(bo === 5 ? 3 : 2);
      expect(sets.length - won).toBeLessThan(won);
    }
  });
});
