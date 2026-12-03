"use client";
/**
 * App state: a Zustand store exposing one interface over two data sources.
 *
 *  - local (no Supabase configured): the engine, bots and matches run in this
 *    tab; Immer turns the engine's mutations into immutable snapshots; state
 *    persists to localStorage. This is the original demo, unchanged.
 *  - supabase: `state` is a read-only mirror built from Postgres (public data +
 *    the user's own rows) and kept fresh by Realtime; actions call RPCs that
 *    enqueue commands for the matching engine service and wait for the result.
 *
 * Components only call store actions, so they work the same in both modes.
 * Every action returns a Promise<ActionResult>.
 */
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";
import {
  execute,
  marketableLimit,
  pruneOrders,
  type Command,
  type ExchangeState,
  type Outcome,
  type PlaceOrderResult,
  type Result,
  type SettlementRecord,
  type Side,
  type TimeInForce,
} from "../engine";
import { HUMAN_ID, createWorld } from "../data/seed";
import { simStep } from "../sim/bots";
import { advanceMatches, fastForward, liveMarketIds, type TennisState } from "../sim/live";
import { createRng } from "../sim/random";
import { resultString, startMatch } from "../tennis/match";
import { GUEST, isRemote } from "../backend/config";
import { fetchMirror, submitAndWait, subscribeToChanges, type CommandOutcome } from "../backend/remote";
import { supabase } from "../backend/supabase-client";

export interface OrderTicket {
  marketId: string;
  side: Side;
  outcome: Outcome;
  /** LIMIT rests (GTC) or cancels the rest (IOC); MARKET sweeps the book now. */
  type: "LIMIT" | "MARKET";
  price: number; // ignored for MARKET
  quantity: number;
  tif?: TimeInForce;
  /** Idempotency key: resubmitting the same key never executes twice. */
  clientOrderId?: string;
}

/** How to resolve a market: the official simulated result, play the match out now, or an explicit winner. */
export type SettleChoice = "OFFICIAL" | "PLAY_OUT" | Outcome;

export type ActionResult =
  | { ok: true; status: string; filled: number; avgPrice: number | null; message: string }
  | { ok: false; error: string };

export interface Session {
  userId: string;
  email: string | null;
}

interface Store {
  mode: "local" | "supabase";
  /** Signed-in Supabase user (supabase mode only). */
  session: Session | null;
  isAdmin: boolean;
  loadError: string | null;
  state: ExchangeState | null;
  tennis: TennisState | null;
  /** Last market opened in the terminal (for the Terminal nav item). */
  lastMarketId: string | null;
  activeUserId: string;
  simRunning: boolean;
  simSpeed: number; // simulated bot actions per second
  hydrated: boolean;

  init(): Promise<void>;
  refresh(): Promise<void>;
  signOut(): Promise<void>;
  setActiveUser(id: string): void;
  setLastMarket(id: string): void;
  placeOrder(t: OrderTicket): Promise<ActionResult>;
  cancelOrder(orderId: string): Promise<ActionResult>;
  modifyOrder(orderId: string, change: { price?: number; quantity?: number }): Promise<ActionResult>;
  cancelAll(marketId?: string): Promise<number>;
  setMarketStatus(marketId: string, status: "OPEN" | "CLOSED"): Promise<ActionResult>;
  startMatchNow(marketId: string): Promise<ActionResult>;
  settle(marketId: string, choice: SettleChoice): Promise<ActionResult>;
  topUp(cents: number): Promise<ActionResult>;
  setSimRunning(on: boolean): void;
  setSimSpeed(n: number): void;
  simTick(steps: number): void;
  reset(): void;
}

// Non-reproducible RNG for live simulation (seed changes every load).
const liveRng = createRng((Date.now() ^ 0x5eed) >>> 0);

const ok = (status: string, message: string): ActionResult => ({ ok: true, status, filled: 0, avgPrice: null, message });
const fail = (error: string): ActionResult => ({ ok: false, error });

/** Debounce writes: the simulator changes state every second; disk doesn't need to. */
function debouncedStorage(delay = 2000): StateStorage {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: { name: string; value: string } | null = null;
  const flush = () => {
    if (!pending) return;
    try {
      localStorage.setItem(pending.name, pending.value);
    } catch {
      // Quota exceeded or storage disabled: the demo keeps working in memory.
    }
    pending = null;
  };
  if (typeof window !== "undefined") window.addEventListener("beforeunload", flush);
  return {
    getItem: (name) => {
      try {
        return localStorage.getItem(name);
      } catch {
        return null;
      }
    },
    setItem: (name, value) => {
      pending = { name, value };
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    removeItem: (name) => {
      try {
        localStorage.removeItem(name);
      } catch {}
    },
  };
}

let tickCount = 0;

/** Toast text for an order outcome (same wording in both modes). */
function describePlacement(
  t: OrderTicket,
  o: { status: string; filled: number; avg: number | null; price: number; tif?: TimeInForce; duplicate?: boolean },
): ActionResult {
  if (o.duplicate) return { ok: true, status: o.status, filled: o.filled, avgPrice: null, message: "Duplicate submission ignored: this order was already placed." };
  const verb = t.side === "BUY" ? "Bought" : "Sold";
  let message: string;
  if (o.status === "FILLED") message = `${verb} ${o.filled} ${t.outcome} at ${o.avg!.toFixed(1)}¢ average.`;
  else if (o.status === "CANCELLED" && o.filled === 0)
    message = o.tif === "IOC" ? "Nothing filled at your price, so the order was cancelled." : "Order cancelled: it would have traded against one of your own orders.";
  else if (o.filled > 0)
    message = `${verb} ${o.filled} of ${t.quantity} ${t.outcome}. The remaining ${t.quantity - o.filled} ${o.status === "CANCELLED" ? "were cancelled" : `rest on the book at ${o.price}¢`}.`;
  else message = `Order placed: ${t.side.toLowerCase()} ${t.quantity} ${t.outcome} at ${o.price}¢.`;
  return { ok: true, status: o.status, filled: o.filled, avgPrice: o.avg, message };
}

/* ---------------- Supabase mode helpers ---------------- */

const LOCAL_ONLY = "That's part of the in-browser simulation. With Supabase, the simulator service runs the matches.";

/** Map a processed command to an ActionResult, then refresh the mirror. */
async function remoteCommand(fn: string, args: Record<string, unknown>, onDone: (o: CommandOutcome) => ActionResult): Promise<ActionResult> {
  const o = await submitAndWait(supabase(), fn, args);
  void useExchange.getState().refresh();
  if (o.status === "DONE") return onDone(o);
  if (o.status === "TIMEOUT") return fail(o.error!);
  return fail(o.error ?? "The engine rejected this request.");
}

let refreshTimer: ReturnType<typeof setTimeout> | null = null;
let refreshing: Promise<void> | null = null;
let remoteStarted = false;
let realtimeConnected = false;
let staleWhileHidden = false;

/**
 * Refresh the mirror after a change, at most once every few seconds. Each refresh
 * downloads the listed markets, so this (and skipping hidden tabs) is what keeps the
 * site inside Supabase's egress quota while trading is busy.
 */
function scheduleRefresh(delay = 3000) {
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    staleWhileHidden = true; // catch up when the tab is shown again
    return;
  }
  if (refreshTimer) return;
  refreshTimer = setTimeout(() => {
    refreshTimer = null;
    void useExchange.getState().refresh();
  }, delay);
}

/**
 * Run one engine command inside an Immer transaction. If the engine throws
 * (an invariant breach), Immer discards the whole change: nothing is applied.
 * Results are snapshotted inside the transaction because drafts are revoked after it.
 */
function runCommand<T>(set: (fn: (s: Store) => void) => void, build: (s: Store) => Command | Result<never>): Result<T> {
  let out: Result<T> = { ok: false, error: "Exchange not ready." };
  try {
    set((s) => {
      if (!s.state) return;
      const cmd = build(s);
      if ("ok" in cmd) {
        out = cmd;
        return;
      }
      out = JSON.parse(JSON.stringify(execute<T>(s.state, cmd, Date.now())));
    });
  } catch (e) {
    out = { ok: false, error: `Rejected by engine safety check: ${(e as Error).message}` };
  }
  return out;
}

export const useExchange = create<Store>()(
  persist(
    immer((set, get) => ({
      mode: isRemote ? "supabase" : "local",
      session: null,
      isAdmin: false,
      loadError: null,
      state: null,
      tennis: null,
      lastMarketId: null,
      activeUserId: isRemote ? GUEST : HUMAN_ID,
      simRunning: true,
      simSpeed: 3,
      hydrated: false,

      async init() {
        if (isRemote) {
          if (remoteStarted) return;
          remoteStarted = true;
          const db = supabase();
          const applySession = async (session: { user: { id: string; email?: string | null } } | null) => {
            const isAdmin = session ? Boolean((await db.rpc("is_admin")).data) : false;
            set((s) => {
              s.session = session ? { userId: session.user.id, email: session.user.email ?? null } : null;
              s.activeUserId = session?.user.id ?? GUEST;
              s.isAdmin = isAdmin;
            });
          };
          await applySession((await db.auth.getSession()).data.session);
          db.auth.onAuthStateChange((_event, session) => {
            void applySession(session).then(() => get().refresh());
          });
          await get().refresh();
          subscribeToChanges(
            db,
            () => scheduleRefresh(),
            (connected) => (realtimeConnected = connected),
          );
          // Safety net only while Realtime is down: poll once a minute, and never in a hidden tab.
          setInterval(() => {
            if (!realtimeConnected && document.visibilityState === "visible") void get().refresh();
          }, 60_000);
          document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "visible" && staleWhileHidden) {
              staleWhileHidden = false;
              void get().refresh();
            }
          });
          set((s) => {
            s.hydrated = true;
          });
          return;
        }
        set((s) => {
          if (!s.state || !s.tennis) {
            const w = createWorld(Date.now());
            s.state = w.exchange;
            s.tennis = w.tennis;
          }
          s.hydrated = true;
        });
        // Catch up matches that progressed while the tab was closed.
        get().simTick(0);
      },

      async refresh() {
        if (!isRemote) return;
        if (refreshing) return refreshing;
        refreshing = (async () => {
          try {
            const session = get().session;
            const { exchange, tennis } = await fetchMirror(supabase(), session?.userId ?? null);
            set((s) => {
              s.state = exchange;
              s.tennis = tennis;
              s.loadError = null;
            });
          } catch (e) {
            set((s) => {
              s.loadError = (e as Error).message;
            });
          } finally {
            refreshing = null;
          }
        })();
        return refreshing;
      },

      async signOut() {
        if (isRemote) await supabase().auth.signOut();
      },

      setActiveUser(id) {
        set((s) => {
          s.activeUserId = id;
        });
      },

      setLastMarket(id) {
        if (get().lastMarketId !== id)
          set((s) => {
            s.lastMarketId = id;
          });
      },

      async placeOrder(t) {
        if (isRemote) {
          if (!get().session) return fail("Sign in to trade.");
          let price = t.price;
          let tif = t.tif ?? "GTC";
          if (t.type === "MARKET") {
            const ml = get().state && marketableLimit(get().state!, t.marketId, get().activeUserId, t.side, t.outcome, t.quantity);
            if (!ml) return fail("There are no orders on the other side of the book to fill against right now.");
            price = ml.limit;
            tif = "IOC";
          }
          return remoteCommand(
            "place_order",
            { p_market_id: t.marketId, p_side: t.side, p_outcome: t.outcome, p_price: price, p_quantity: t.quantity, p_tif: tif, p_client_order_id: t.clientOrderId ?? null },
            (o) => {
              const r = o.result as { status: string; filled: number; avgPrice: number | null; duplicate: boolean };
              return describePlacement(t, { status: r.status, filled: r.filled, avg: r.avgPrice, price, tif, duplicate: r.duplicate });
            },
          );
        }
        let price = t.price;
        let tif = t.tif;
        const r = runCommand<PlaceOrderResult>(set, (s) => {
          if (t.type === "MARKET") {
            const ml = marketableLimit(s.state!, t.marketId, s.activeUserId, t.side, t.outcome, t.quantity);
            if (!ml) return { ok: false, error: "There are no orders on the other side of the book to fill against right now." };
            price = ml.limit;
            tif = "IOC";
          }
          return {
            type: "PLACE_ORDER",
            userId: s.activeUserId,
            marketId: t.marketId,
            side: t.side,
            outcome: t.outcome,
            price,
            quantity: t.quantity,
            tif,
            clientOrderId: t.clientOrderId,
          };
        });
        if (!r.ok) return r;
        const { order, trades, duplicate } = r.value;
        const avg = order.filled ? trades.reduce((x, tr) => x + tr.takerPrice * tr.quantity, 0) / order.filled : null;
        return describePlacement(t, { status: order.status, filled: order.filled, avg, price, tif, duplicate });
      },

      async cancelOrder(orderId) {
        if (isRemote) return remoteCommand("cancel_order", { p_order_id: orderId }, () => ok("CANCELLED", "Order cancelled. Reserved funds released."));
        const r = runCommand(set, (s) => ({ type: "CANCEL_ORDER", userId: s.activeUserId, orderId }));
        return r.ok ? ok("CANCELLED", "Order cancelled. Reserved funds released.") : fail(r.error);
      },

      async modifyOrder(orderId, change) {
        if (isRemote)
          return remoteCommand("modify_order", { p_order_id: orderId, p_price: change.price ?? null, p_quantity: change.quantity ?? null }, (o) => {
            const r = o.result as { keptPriority: boolean; trades: number };
            return ok("MODIFIED", `Order updated${r.keptPriority ? ", queue position kept" : ", moved to the back of the queue at its price"}.${r.trades ? " It traded immediately." : ""}`);
          });
        const r = runCommand<{ keptPriority: boolean; trades: unknown[] }>(set, (s) => ({ type: "MODIFY_ORDER", userId: s.activeUserId, orderId, ...change }));
        if (!r.ok) return fail(r.error);
        const fills = r.value.trades.length ? ` It traded immediately (${r.value.trades.length} fill${r.value.trades.length > 1 ? "s" : ""}).` : "";
        return ok("MODIFIED", `Order updated${r.value.keptPriority ? ", queue position kept" : ", moved to the back of the queue at its price"}.${fills}`);
      },

      async cancelAll(marketId) {
        if (isRemote) {
          const o = await submitAndWait(supabase(), "cancel_all_orders", { p_market_id: marketId ?? null });
          void get().refresh();
          return o.status === "DONE" ? Number(o.result ?? 0) : 0;
        }
        const r = runCommand<number>(set, (s) => ({ type: "CANCEL_ALL", userId: s.activeUserId, marketId }));
        return r.ok ? r.value : 0;
      },

      async setMarketStatus(marketId, status) {
        if (isRemote)
          return remoteCommand("admin_set_market_status", { p_market_id: marketId, p_status: status }, () =>
            ok(status, status === "CLOSED" ? "Trading halted. Open orders were cancelled and funds released." : "Trading reopened."),
          );
        const r = runCommand(set, (s) => {
          if (status === "OPEN" && s.tennis?.[marketId]?.status === "FINISHED")
            return { ok: false, error: "The match has finished. Settle it instead of reopening trading." };
          return { type: "SET_MARKET_STATUS", marketId, status };
        });
        return r.ok ? ok(status, status === "CLOSED" ? "Trading halted. Open orders were cancelled and funds released." : "Trading reopened.") : fail(r.error);
      },

      async startMatchNow(marketId) {
        if (isRemote) return fail(LOCAL_ONLY);
        let out: ActionResult = fail("Match not found.");
        set((s) => {
          const m = s.tennis?.[marketId];
          if (!m || !s.state) return;
          if (m.status !== "SCHEDULED") {
            out = fail("This match has already started.");
            return;
          }
          const now = Date.now();
          m.startsAt = now;
          s.state.markets[marketId].match.startsAt = now;
          startMatch(m, now);
          out = ok("LIVE", "Match started. The market is now in play.");
        });
        return out;
      },

      async settle(marketId, choice) {
        if (isRemote) {
          if (choice === "PLAY_OUT") return fail(LOCAL_ONLY);
          const args = choice === "OFFICIAL" ? { p_market_id: marketId } : { p_market_id: marketId, p_winner: choice, p_score: "Declared by administrator" };
          return remoteCommand("admin_settle_market", args, (o) => {
            const r = o.result as { totalPayout: number; holders: number; score: string };
            return ok("SETTLED", `Settled (${r.score}). Paid $${(r.totalPayout / 100).toLocaleString()} to ${r.holders} holders.`);
          });
        }
        let winnerName = "";
        const r = runCommand<SettlementRecord>(set, (s) => {
          const m = s.state!.markets[marketId];
          const match = s.tennis?.[marketId];
          if (!m || !match) return { ok: false, error: "Market not found." };
          const now = Date.now();
          if (choice === "PLAY_OUT") fastForward(s.state!, match, liveRng, now);
          if (choice === "OFFICIAL" && match.status !== "FINISHED") return { ok: false, error: "There is no official result yet: the match hasn't finished." };
          let winner: Outcome;
          let score: string;
          if (choice === "YES" || choice === "NO") {
            winner = choice;
            // A manual override ends the simulated match where it stands.
            if (match.status !== "FINISHED") {
              match.status = "FINISHED";
              match.winner = choice === "YES" ? 0 : 1;
              match.finishedAt = now;
            }
            score = match.sets.length ? `${resultString(match)} (manual)` : "Settled manually";
          } else {
            winner = match.winner === 0 ? "YES" : "NO";
            score = resultString(match);
          }
          winnerName = winner === "YES" ? m.playerA.name : m.playerB.name;
          return { type: "SETTLE_MARKET", marketId, winner, score };
        });
        if (!r.ok) return fail(r.error);
        return ok("SETTLED", `Settled: ${winnerName} won ${r.value.score}. Paid $${(r.value.totalPayout / 100).toLocaleString()} to ${r.value.payouts.filter((p) => p.payout > 0).length} holders.`);
      },

      async topUp(cents) {
        if (isRemote) return remoteCommand("request_test_funds", {}, () => ok("DEPOSIT", "Added $1,000.00 of test funds."));
        const r = runCommand(set, (s) => ({ type: "DEPOSIT", userId: s.activeUserId, amount: cents, memo: "Test funds top-up" }));
        return r.ok ? ok("DEPOSIT", `Added $${(cents / 100).toLocaleString()} of test funds.`) : fail(r.error);
      },

      setSimRunning(on) {
        set((s) => {
          s.simRunning = on;
        });
      },

      setSimSpeed(n) {
        set((s) => {
          s.simSpeed = n;
        });
      },

      simTick(steps) {
        if (isRemote || !get().state || !get().tennis) return;
        set((s) => {
          const now = Date.now();
          advanceMatches(s.state!, s.tennis!, liveRng, now);
          const live = new Set(liveMarketIds(s.tennis!));
          for (let i = 0; i < steps; i++) simStep(s.state!, liveRng, now, { live });
          if (++tickCount % 20 === 0) pruneOrders(s.state!);
        });
      },

      reset() {
        if (isRemote) return;
        set((s) => {
          const w = createWorld(Date.now(), (Date.now() & 0xffff) + 1);
          s.state = w.exchange;
          s.tennis = w.tennis;
          s.activeUserId = HUMAN_ID;
          s.lastMarketId = null;
        });
      },
    })),
    {
      name: isRemote ? "courtside-supabase" : "courtside-exchange",
      version: 4,
      storage: createJSONStorage(() => debouncedStorage()),
      // In Supabase mode the database is the record: keep only UI preferences locally.
      partialize: (s) =>
        isRemote
          ? ({ lastMarketId: s.lastMarketId } as Partial<Store>)
          : {
        state: s.state,
        tennis: s.tennis,
        lastMarketId: s.lastMarketId,
        activeUserId: s.activeUserId,
        simRunning: s.simRunning,
        simSpeed: s.simSpeed,
      },
      skipHydration: true,
      // Any schema change: start fresh rather than migrate in a prototype.
      migrate: () => ({ state: null, tennis: null }) as unknown as Store,
    },
  ),
);

/** Use inside <ExchangeGate>, where state is guaranteed to exist. */
export function useExchangeState(): ExchangeState {
  const s = useExchange((x) => x.state);
  if (!s) throw new Error("Exchange state accessed before initialisation");
  return s;
}

export function useTennisState(): TennisState {
  const t = useExchange((x) => x.tennis);
  if (!t) throw new Error("Tennis state accessed before initialisation");
  return t;
}
