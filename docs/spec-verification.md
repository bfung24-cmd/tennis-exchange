# Courtside spec: verification against the code

Checked on 2026-11-29 against commit `6d071fe` (the code from `courtside.zip`).
Every claim in the original spec, which was written from the README, was compared with these files: `supabase/migrations/*`, `src/lib/engine`, `services/engine`, `services/simulator`, `services/shared`, `src/lib/store`, `src/lib/backend`, `.env.example`, `services/Dockerfile`, `next.config.ts` and `package.json`.
The test suite was also run: 46 tests pass with no database. With a local PostgreSQL 16 the count rises to 61, and the remaining 8 need PostgREST or a TLS-enabled server.

Status key: **Wrong** means the spec says something the code contradicts. **Incomplete** means it is true but leaves out something that matters for the deck. **Confirmed** means it matches the code.

## Corrections (Wrong)

| # | Spec section | Spec said | The code says | Where |
|---|---|---|---|---|
| 1 | §2 Tests | 59 tests: 40 with no database, 14 against Postgres, 5 over PostgREST | **69 tests.** 46 need no database: 40 for the engine, tennis model and simulation, plus 6 for the database TLS settings. 15 run against real Postgres, 5 run over PostgREST and 3 check live TLS. In this check, 46 passed with no database and 61 passed with Postgres. The README's quick-start line ("40 tests") is also out of date. | `*.test.ts`, `services/shared/db.test.ts` |
| 2 | §6 Database guarantees | "RLS on every table: users see only their own rows" | RLS is on every table, but **not every table is owner-only**. `markets`, `trades`, `settlements`, `match_states` and trader display names are **public** to anon and authenticated users. `accounts`, `orders`, `positions`, `activity`, `commands`, `ledger_lines` and `settlement_payouts` are owner-only, and `ledger_journals` are visible only when they touch the user's own account. `engine_state` is not readable at all. | `…000002_security_and_rpc.sql` |
| 3 | §5 Safety and Slide 3 | "full audit after every command; a breach rolls back" | After each command the engine runs **cheap checks only**: no negative balances, each journal balances as it is posted, complementary prices sum to $1, and collateral is zero after settlement. A breach throws and nothing is written. The **full `audit()` runs at engine startup** (recovery) and in tests. The SQL `exchange_audit()` runs on demand, from `/admin` and from `engine:verify-replay`. | `src/lib/engine/commands.ts`, `services/engine/src/engine-service.ts` |
| 4 | §6 relationships | `commands → orders` and `trades → ledger_journals` drawn as relationships | Neither is a foreign key. The engine turns commands into orders; `orders.client_order_id` mirrors the command's key. `ledger_journals.trade_id` is a plain column, and "exactly one journal per trade" is enforced by the engine and checked by the audit, not by the schema. | `…000001_exchange_schema.sql` |
| 5 | §7 Railway env vars | Only `DATABASE_URL` | Also **`DATABASE_SSL_CA_FILE` or `DATABASE_SSL_CA`**, which is required: the services refuse to connect to a Supabase host without the CA certificate. Optional: `ENGINE_INSTANCE` for the engine and `SIM_SPEED` for the simulator. The CA certificate is public, not a secret. | `services/shared/db.ts`, `.env.example` |
| 6 | §2 and §7 Vercel | "Static / client-rendered pages" | All page components are client components and there are no API routes, server actions or middleware. The default build, however, turns on `cacheComponents` and `partialPrefetching`, which need the Next.js server runtime on Vercel. Only `STATIC_EXPORT=1` produces a purely static site. | `next.config.ts` |

## Additions (Incomplete)

| # | Topic | What to add |
|---|---|---|
| 7 | Routes | There is also a **`/login`** route (sign in, sign up, magic link). |
| 8 | Admin in Supabase mode | "Start matches" and "play them out" work only in the in-browser demo. With Supabase, the simulator plays the matches and `/admin` can halt or reopen trading, settle, and run the audit. |
| 9 | Simulator | When a match finishes, the simulator also **queues a halt** (`SET_MARKET_STATUS CLOSED`). Settlement stays an admin decision. |
| 10 | Seed | `npm run seed` queues `REGISTER_TRADER`, `DEPOSIT` and **`CREATE_MARKET`** commands, so markets are created through the queue too. `--admin` sets `traders.is_admin` directly. |
| 11 | Funding | Sign-up deposits **$10,000** of test USDC. `request_test_funds` adds **$1,000, at most once per hour**, which is the only rate limit that exists today. |
| 12 | Traders | `traders` also holds **simulated bots**, with `kind` set to `bot` and no auth user. `auth.users → traders` is therefore 0..1 to 1. `accounts` is 1:1 with `traders`. |
| 13 | Positions | One row per **(trader, market, outcome)**. |
| 14 | engine_state | Holds `seq`, `external_faucet`, `last_command_id`, `instance` and `heartbeat_at`. It is a single row, and the heartbeat is written every 5 s. |
| 15 | Market status | `OPEN`, `CLOSED` (halted) or `SETTLED`. |
| 16 | Market orders | The engine only knows GTC and IOC limit orders. A UI **Market** order is sent as an **IOC limit at the worst price** needed to fill, worked out by walking both books. |
| 17 | Realtime | Realtime is published for 9 tables. Any event triggers a debounced full refresh of the browser's mirror, and the browser also refreshes every 8 s in case Realtime is unavailable. Command results are polled with backoff for up to 10 s. |
| 18 | Ledger cap | The "most recent 2,000 journals" cap applies **only to the engine's memory**. Postgres keeps the full ledger, and `exchange_audit()` checks all of it. |
| 19 | Serialization | `SequencedExchange` serializes commands in the in-browser demo and in tests. In production, ordering comes from the service's single loop and the advisory lock. |
| 20 | Extra FKs worth showing | `trades → orders` (taker and maker), `trades → traders`, `markets → settlements` (1:1), `markets → match_states` (1:1), `traders → settlement_payouts`, `traders → activity`, `markets → ledger_journals`. |
| 21 | Repo config | There is **no Railway config** (no `railway.json` or `railway.toml`), no `vercel.json`, and no `supabase/config.toml` (the README has you create it with `npx supabase init`). Railway would build from `services/Dockerfile`. |
| 22 | Demo artifact | `npm run build:demo` writes `dist-demo/index.html`, a single self-contained page. This is the "Courtside: tennis exchange terminal prototype" Claude artifact. |
| 23 | Frontend stack | Versions are Next.js 16.4, React 19.3 and Tailwind CSS 4. State is managed with Zustand and Immer. |

## Findings outside the spec (fixed 2026-11-29)

These were things the code did that the spec and README didn't mention. Both are now fixed.

1. **Trades revealed who traded. Fixed.** The order book was anonymous, but `trades` was publicly readable with `taker_id` and `maker_id`. Trader display names were public too, and they default to the part of the email before the @. Migration `20261129000001_trade_privacy.sql` closes this:
   - Clients can no longer read `trades`. The tape comes from `get_recent_trades()`, which returns trader and order ids only on the caller's own side of each trade and nulls everywhere else.
   - `traders` is readable only for your own profile, and guests can't read it at all.
   - `trades` is removed from the Realtime publication, because clients can't read it anymore. Every trade also updates its `markets` row, so the browser still refreshes.
   - In the browser mirror, hidden ids map to the anonymous "Other traders" pseudo-trader.
   - Tests: the RLS test now checks all of the above, and `src/lib/backend/remote.test.ts` covers the mirror. The PostgREST test was updated too but wasn't run here.
2. **Markets added after the build couldn't open in a static export. Fixed.** The server build (Vercel) already rendered unknown market ids on request: `/markets/<new id>` returned 200 when tested. A static export can only serve pages that existed at build time. The new `src/app/not-found.tsx` is exported as `404.html`, reads the address in the browser, and renders `/markets/<id>` or `/intelligence/<id>` from live data. This was tested in Chromium against a static export with one market's page deleted. Direct loads, client-side navigation from the home page, and normal pages all worked. The host must serve `404.html` for missing paths, and the HTTP status for such a page is 404 even though it renders.

## Confirmed

Product summary and the remaining routes. The two data modes. All RPC names and that they are security definer and enqueue-only. The admin RPCs are admin-only. Auth by email password and magic link, with PKCE. The engine is a single writer behind an advisory lock (key 727001), with LISTEN/NOTIFY plus a 500 ms poll, strict id order, Immer `produceWithPatches` and one transaction per command. A failed write marks the command `FAILED` and leaves memory unchanged; an engine rejection marks it `REJECTED`. Recovery rebuilds the books from open orders in sequence order and audits before accepting commands. Replay is deterministic and follows processing order. The Docker image is built from `services/Dockerfile` (Node 22). The matching rules (TRANSFER, MINT, MERGE, price-time priority across both books, execution at the maker's price, price improvement refunded) are as described. Self-trade prevention cancels the incoming order's remainder (cancel-newest). There is no naked shorting. Modify keeps priority only when size is reduced. Prices are 1–99¢ and payouts $1 / $0. Accounting uses two cash buckets and four ledger account types, with average-cost P&L. The schema has these guarantees: CHECKs, `collateral = pairs × 100`, a deferred balanced-journal trigger, an append-only ledger and trades, and the `(trader_id, client_order_id)` unique index. The public order book is aggregated levels only, with no trader ids. Settlement goes through the queue and pays $1 / $0. The "not built" and "planned" lists match the README's path to production.
