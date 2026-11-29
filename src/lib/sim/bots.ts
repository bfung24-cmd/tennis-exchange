/**
 * Simulated traders.
 *
 * Bots submit Commands through the engine's single entry point (`execute`),
 * exactly like a human: same validation, reservations, matching and ledger.
 *
 *  - market-maker: quotes a ladder on both sides around fair value, skewed by inventory
 *  - taker: crosses the spread with IOC orders when the price looks wrong (plus noise)
 *  - contrarian: rests passive GTC orders away from the mid, refreshing them occasionally
 *
 * A bid on YES can be posted as BUY YES, or as SELL NO when the bot holds NO
 * (which frees collateral). Likewise for asks. The two-book engine matches either.
 */
import { execute, quote, restingIds, type Command, type ExchangeState, type Market, type Outcome, type Side, type User } from "../engine";
import { gaussian, pick, randInt, type Rng } from "./random";

const clampPrice = (p: number) => Math.min(99, Math.max(1, Math.round(p)));

/** The cheapest valid order that gives YES exposure (wantYes) or NO exposure at YES-price `yesPx`. */
function exposureOrder(state: ExchangeState, user: User, m: Market, wantYes: boolean, yesPx: number, qty: number) {
  const sellOutcome: Outcome = wantYes ? "NO" : "YES";
  const h = state.positions[`${user.id}:${m.id}`]?.[sellOutcome];
  const free = h ? h.shares - h.reserved : 0;
  if (free >= qty) {
    return { side: "SELL" as Side, outcome: sellOutcome, price: clampPrice(sellOutcome === "YES" ? yesPx : 100 - yesPx), quantity: qty };
  }
  const buyOutcome: Outcome = wantYes ? "YES" : "NO";
  return { side: "BUY" as Side, outcome: buyOutcome, price: clampPrice(buyOutcome === "YES" ? yesPx : 100 - yesPx), quantity: qty };
}

/**
 * Where bot commands go. In the in-browser demo they execute immediately on
 * the local engine; in the simulator service they are enqueued in Postgres
 * for the matching engine, like any user's orders.
 */
export type Submit = (cmd: Command) => void;
let submitCmd: Submit = () => {
  throw new Error("simStep must be called with a submit function");
};

function submit(_state: ExchangeState, bot: User, m: Market, o: ReturnType<typeof exposureOrder>, _now: number, tif: "GTC" | "IOC" = "GTC") {
  submitCmd({ type: "PLACE_ORDER", userId: bot.id, marketId: m.id, ...o, tif });
}

function inventory(state: ExchangeState, userId: string, marketId: string): number {
  const p = state.positions[`${userId}:${marketId}`];
  return p ? p.YES.shares - p.NO.shares : 0;
}

function cancelMine(state: ExchangeState, userId: string, m: Market, now: number, olderThan?: number) {
  for (const id of restingIds(m)) {
    const o = state.orders[id];
    if (o.userId !== userId) continue;
    if (olderThan !== undefined && now - o.createdAt < olderThan) continue;
    submitCmd({ type: "CANCEL_ORDER", userId, orderId: id });
  }
}

function marketMaker(state: ExchangeState, rng: Rng, bot: User, m: Market, now: number) {
  cancelMine(state, bot.id, m, now);
  const skew = Math.max(-3, Math.min(3, -inventory(state, bot.id, m.id) / 400));
  const mid = m.fairValue + skew;
  const half = 0.5 + rng() * 1.5;
  for (let level = 0; level < 3; level++) {
    const bidPx = clampPrice(Math.floor(mid - half) - level * randInt(rng, 1, 2));
    const askPx = clampPrice(Math.ceil(mid + half) + level * randInt(rng, 1, 2));
    if (bidPx >= askPx) continue;
    const size = randInt(rng, 40, 220) * (level + 1);
    submit(state, bot, m, exposureOrder(state, bot, m, true, bidPx, size), now);
    submit(state, bot, m, exposureOrder(state, bot, m, false, askPx, size), now);
  }
}

function taker(state: ExchangeState, rng: Rng, bot: User, m: Market, now: number) {
  const q = quote(state, m);
  if (q.bestBid === null || q.bestAsk === null) return;
  const mid = (q.bestBid + q.bestAsk) / 2;
  const wantYes = m.fairValue - mid + gaussian(rng) * 3 > 0;
  const qty = randInt(rng, 5, 90);
  const px = wantYes ? q.bestAsk + randInt(rng, 0, 2) : q.bestBid - randInt(rng, 0, 2);
  submit(state, bot, m, exposureOrder(state, bot, m, wantYes, clampPrice(px), qty), now, "IOC");
}

function contrarian(state: ExchangeState, rng: Rng, bot: User, m: Market, now: number) {
  cancelMine(state, bot.id, m, now, 20 * 60_000);
  const mine = restingIds(m).filter((id) => state.orders[id].userId === bot.id).length;
  if (mine >= 6) return;
  const wantYes = rng() < 0.5;
  const dist = randInt(rng, 3, 9);
  const px = clampPrice(wantYes ? m.fairValue - dist : m.fairValue + dist);
  submit(state, bot, m, exposureOrder(state, bot, m, wantYes, px, randInt(rng, 20, 300)), now);
}

const STRATEGIES = { "market-maker": marketMaker, taker, contrarian } as const;

export interface SimOptions {
  /** Markets currently in play: they get more bot attention and track the live model. */
  live?: ReadonlySet<string>;
  /** Where to send commands. Default: execute directly on `state` (in-browser demo). */
  submit?: Submit;
}

/** Run one simulated action. Returns the market touched (if any). */
export function simStep(state: ExchangeState, rng: Rng, now: number, opts: SimOptions = {}): string | null {
  submitCmd = opts.submit ?? ((cmd) => void execute(state, cmd, now));
  const open = state.marketOrder.filter((id) => state.markets[id].status === "OPEN");
  if (open.length === 0) return null;
  const weighted = open.flatMap((id) => (opts.live?.has(id) ? [id, id, id, id] : [id]));
  const m = state.markets[pick(rng, weighted)];

  // Pre-match: slow mean-reverting random walk. In-play: the tennis model sets
  // fair value after each point; bots add a little disagreement noise.
  if (opts.live?.has(m.id)) {
    m.fairValue = Math.min(98, Math.max(2, m.anchorValue + gaussian(rng) * 1.2));
  } else {
    const revert = 0.04 * (m.anchorValue - m.fairValue);
    m.fairValue = Math.min(96, Math.max(4, m.fairValue + revert + gaussian(rng) * 0.5));
  }

  const bots = Object.values(state.users).filter((u) => u.kind === "bot");
  const r = rng();
  const strategy = r < 0.45 ? "market-maker" : r < 0.85 ? "taker" : "contrarian";
  const candidates = bots.filter((b) => b.strategy === strategy);
  if (candidates.length === 0) return null;
  const bot = pick(rng, candidates);

  // Keep simulated traders funded so the demo never stalls (recorded as deposits).
  if ((state.accounts[bot.id]?.available ?? 0) < 300_000)
    submitCmd({ type: "DEPOSIT", userId: bot.id, amount: 2_500_000, memo: "Simulated top-up" });

  STRATEGIES[strategy](state, rng, bot, m, now);

  // If a side of the book is empty, a market maker refills it (local mode only:
  // a remote submitter can't see the effect of its own commands until the next tick).
  const q = quote(state, m);
  if (!opts.submit && (q.bestBid === null || q.bestAsk === null)) {
    const mm = bots.find((b) => b.strategy === "market-maker");
    if (mm) marketMaker(state, rng, mm, m, now);
  }
  return m.id;
}
