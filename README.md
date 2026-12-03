# Courtside: tennis prediction exchange (MVP)

A peer-to-peer exchange for binary contracts on tennis match winners, built as a trading terminal (Polymarket-style mechanics) rather than a sportsbook.

**Stack:** Next.js + TypeScript + Tailwind on Vercel · Supabase Postgres + Auth + Realtime · a separate long-running matching engine service. Balances are simulated USDC; there is no real money, no wallets and no token.

```bash
npm install
npm run dev            # http://localhost:3000 (in-browser demo until Supabase env vars are set)
npm test               # 56 tests: matching engine, accounting, concurrency, tennis model, simulation, TLS, mirror, ITF mapping
npm run build          # production build (Next.js 16)
npm run build:demo     # also writes dist-demo/index.html, a single-file demo
STATIC_EXPORT=1 npm run build   # fully static site in ./out (the host must serve 404.html for unknown paths)
```

## Sections

| Section | Route | What's there |
|---|---|---|
| **Markets** | `/` | Every match in one table: live scores, YES/NO prices, bid/ask, 24h change, sparkline, volume, liquidity. Filters for status (live / upcoming / finished), tour, tournament, search and sort. |
| **Trading terminal** | `/markets/[id]` | Market bar with live score. Price history (with the live model overlaid) and market depth charts. Interactive order book, Buy/Sell form with Limit (GTC/IOC) and Market orders, trade tape, account summary, and a blotter of open orders, positions and trade history. Compact match data: stats, point by point, head-to-head. |
| **Tennis intelligence** | `/intelligence`, `/intelligence/[id]` | Scores hub. Per match: set-by-set scoreboard, server, break points, full stat sheet (aces, double faults, 1st/2nd serve %, break points, holds, winners, errors), point-by-point log, model-vs-market chart, head-to-head, player profiles and rankings, tournament and conditions. |
| Portfolio | `/portfolio` | Balances, positions with P&L, open orders, activity history. |
| Settlement | `/admin` | Start matches, play out, halt or reopen trading, and settle from the official result or a manual override. |

At load, 3 matches are in play, 2 start within minutes, and the rest are later. The match clock is compressed (a point every 3.5–6.5 s) so whole matches play out in a demo session.

## Architecture

```
┌──────────────────────── Vercel ────────────────────────┐
│ Next.js + TypeScript + Tailwind (static/client pages)  │   No matching here: Vercel only serves the app.
│ supabase-js: Auth session, reads (RLS), RPC submits,   │
│ Realtime subscriptions                                 │
└───────────────┬────────────────────────────────────────┘
                │ HTTPS (PostgREST, Realtime, Auth)
┌───────────────▼──────────────── Supabase ──────────────────────────────────────────┐
│ Auth (auth.users) ─trigger→ traders + REGISTER/DEPOSIT commands                    │
│ RPCs (security definer): place_order · cancel_order · modify_order ·               │
│   cancel_all_orders · request_test_funds · admin_set_market_status ·               │
│   admin_settle_market · get_order_book(s) · get_recent_trades ·                    │
│   admin_exchange_audit                                                             │
│ Tables (RLS): markets, orders, trades, accounts, positions, ledger_journals/lines,  │
│   settlements, settlement_payouts, activity, commands (queue), match_states        │
│ Guards: CHECKs, collateral = $1 × pairs, deferred "journal must balance" trigger,  │
│   append-only ledger and trades, idempotency index on (trader, client_order_id)    │
└───────────────▲───────────────────────────────▲───────────────────────────────────┘
                │ session connection             │ session connection
┌───────────────┴────────────────────┐  ┌───────┴────────────────────────────────────┐
│ Matching engine service (Node)     │  │ Market simulator service (Node, optional)  │
│ advisory lock → single writer      │  │ bots + live tennis feed; submits commands  │
│ LISTEN/poll commands in id order   │  │ like any user; publishes match_states      │
│ execute() on in-memory books       │  └────────────────────────────────────────────┘
│ one transaction per command:       │
│   changed rows + result + seq      │
│ recover from tables on start       │
└────────────────────────────────────┘
```

| Layer | Path | Depends on |
|---|---|---|
| Matching engine (pure TypeScript, deterministic, no I/O) | `src/lib/engine` | nothing |
| Tennis model + simulator | `src/lib/tennis`, `src/lib/sim` | nothing |
| Engine service: queue consumer, Postgres persistence, recovery, replay | `services/engine` | engine, `pg` |
| Simulator service | `services/simulator` | engine (read-only mirror), tennis, `pg` |
| Database schema, RLS, RPCs, audit | `supabase/migrations` | Supabase |
| Frontend data sources: local engine or Supabase mirror | `src/lib/store`, `src/lib/backend` | engine selectors, supabase-js |
| UI | `src/components`, `src/app` | store only |

**Order lifecycle (Supabase mode)**
1. The browser calls `place_order(...)` with the user's JWT. The RPC checks the caller and the order's shape, then inserts a `commands` row. A repeated `client_order_id` returns the existing command, so a submission is never queued twice.
2. A trigger sends `NOTIFY exchange_commands`. The engine service (or its 500 ms poll) picks up pending commands in `id` order.
3. The engine runs `execute(cmd)` on its in-memory books via Immer `produceWithPatches`. The patches identify exactly which orders, accounts, positions, markets and settlements changed. New trades, journals and activity are the entries above the previous sequence number.
4. In **one transaction** the service writes those rows, the command's status and result, and `engine_state.seq`. The deferred trigger checks every ledger journal balances at commit. Only after the commit does the in-memory state advance. If the write fails, the command is marked `FAILED` and memory is unchanged.
5. The browser polls the command row for its result (and toasts it). Realtime events refresh its mirror: public market data plus the user's own rows.

**Why a separate service and not Vercel functions.** Matching needs one long-lived process holding the books in memory, processing commands strictly one after another. Serverless functions are short-lived, run concurrently and lose memory between calls. The service:
- holds a Postgres advisory lock, so a second replica waits as a hot standby
- uses each command's received time as its clock, so it's deterministic and replayable (`npm run engine:verify-replay`). Replay follows the order commands were *processed*, not their ids: ids are assigned at insert, but transactions can commit out of id order
- rebuilds its books from open orders on restart, in original sequence, and audits itself before accepting commands

**Two data sources, one UI.** With no Supabase env vars, the store runs the original in-browser demo: engine, bots and matches in the tab, saved to localStorage. With them, the store builds a mirror of the exchange from what the user is allowed to see. Other traders' orders appear only as aggregated price levels from `get_order_books()`, never as individual orders. The trade tape comes from `get_recent_trades()`, which is anonymous except for the user's own side of a trade, and each user can read only their own trader profile. Components are identical in both modes.

## Setup

### 1. Supabase
1. Create a project. Under **Authentication**, enable Email (password and/or magic link) and set the Site URL to your Vercel domain.
2. Apply the schema: `npx supabase init` (once; it adds `supabase/config.toml`), `npx supabase link --project-ref <ref>`, then `npx supabase db push`, or paste `supabase/migrations/*.sql` in order into the SQL editor. Do **not** run `supabase/tests/local-supabase-shim.sql` on Supabase; it's for local testing only.
3. Copy the project URL and the publishable key (Settings → API Keys), and the **Session pooler** connection string (the **Connect** button) for the services.
4. Download the CA certificate (Database settings → SSL configuration). The services verify the database's certificate and hostname against it and refuse to start without it.

### 2. Matching engine service (persistent host)
```bash
cp .env.example .env    # fill DATABASE_URL and DATABASE_SSL_CA_FILE (or DATABASE_SSL_CA)
npm run engine          # or: docker build -f services/Dockerfile -t courtside-engine . && docker run -e DATABASE_URL=… -e DATABASE_SSL_CA="$(cat prod-ca-2021.crt)" courtside-engine
npm run seed -- --admin you@example.com   # queue bots + markets; after you've signed up, grants you admin
npm run simulator       # optional: bots + live tennis feed (separate process)
npm run feed            # optional: real ITF M25 matches from the tennis API (needs RAPIDAPI_KEY)
```
Run the engine on Fly.io, Railway, Render, ECS or a VM, as one instance (extra instances wait as standbys). Its `DATABASE_URL` needs a role that bypasses RLS (the `postgres` user), over a session connection (direct, or Supavisor session mode on port 5432; not the 6543 transaction pooler). SSL options in `DATABASE_URL` are ignored on purpose: TLS is always verified against the CA you provide.

### 3. Vercel
Import the repo, framework preset Next.js, and set `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Without them the deployment runs the in-browser demo.

Market pages (`/markets/[id]`, `/intelligence/[id]`) are prerendered for the fixture markets, and the server build renders any other market id on request, so markets created later (`CREATE_MARKET`) open normally. A static export (`STATIC_EXPORT=1`) can't render on request: there, an unknown market URL falls back to `404.html`, which reads the address in the browser and shows the market from live data. That needs a host that serves `404.html` for missing paths (most do, including Vercel, Netlify and nginx with `error_page 404`).

### Local development
`npx supabase start` (Docker) gives a local Supabase with Auth and Realtime. Point `.env.local` at it, apply the migrations, then run `npm run engine`, `npm run simulator` and `npm run dev`.

## Database egress (Supabase free plan: 5 GB a month)

- **The simulator is expensive.** Every tick it rebuilds a full mirror of the exchange from Postgres (the last 2,000 trades, every position and open order, every market with its price history). At one tick a second that is roughly 1–2 MB/s, or 50+ GB a day, far beyond the free plan. Run it only for short demos, on a paid plan, or after reworking it to read less; on the production deployment it is switched off (start command `sleep infinity`).
- **The website** refreshes its mirror when Realtime reports a change, at most once every 3 seconds, never in a hidden tab, and polls once a minute only while Realtime is disconnected. It downloads only open markets and those settled in the last 24 hours, with their match states and settlements, plus the latest 300 trades.

## ITF M25 live-data feed (`services/livefeed`)

Real men's ITF World Tennis Tour M25 matches, from the RapidAPI "Tennis API – ATP WTA ITF" (`tennis-api-atp-wta-itf.p.rapidapi.com`). Like the simulator, the feed is a separate process with no special access to the exchange: it queues `CREATE_MARKET` and `SETTLE_MARKET` commands for the engine and publishes each match's state to `match_states`.

- **Markets.** Once a day it loads the men's season calendar (M25 events are named "M25 <city>"). Every 12 hours it reads today's and tomorrow's schedule and queues a market for each new M25 singles match (main draw and qualifying). Market ids are `itf-<tournament>-<round>-<player>-<player>`, so they don't depend on player order.
- **Results and settlement.** Every 4 hours it fetches results for each M25 tournament with matches that have started but have no result, marks them finished, and settles them (`FEED_AUTO_SETTLE=0` leaves settlement to an admin). It also settles simulated matches the simulator has finished. Matches with no result 72 hours after their start are halted.
- **Quota.** The free Basic plan allows 50 requests a day: about 1 for the calendar, 6–8 for schedules and 1 per active tournament per results check. Every request goes through a budget that reads the plan's remaining quota from the response headers and stops 5 short. On this plan there are no live scores: a match shows "under way" after its start and its final score a few hours after it ends. A paid plan only needs shorter intervals (`FEED_RESULTS_EVERY_MINUTES`, `FEED_FIXTURES_EVERY_HOURS`).
- **Watching.** Each ITF market links to the official ITF live page (`ITF_WATCH_URL`). Courtside doesn't re-stream video.
- **Simulator.** Bots provide liquidity on real matches too, starting from 50/50 (no pre-match odds on this plan). The simulator never plays points for a match whose state has `source: "feed"`.

API facts the feed relies on (checked against real responses, December 2026): men's events at every level are under tour type `atp`; schedule rows carry only a tournament id; finished matches leave the schedule and appear in results with different ids; and results always list the **winner first**, with the score from the winner's side (`6-4 7-6(3)`, `3-6 6-1 2-0 ret.`, `w/o`).

## Exchange engine

**Order books.** Each market has a separate central limit order book per contract (`books.YES`, `books.NO`), each with bids and asks sorted by price, then time.

**Matching.** An incoming order trades against the better of two sources and executes at the maker's price:

| Incoming | Same book (TRANSFER) | Other book |
|---|---|---|
| BUY YES @ p | SELL YES asks ≤ p | BUY NO bids ≥ 100−p → **MINT** (the two buyers fund a new pair with $1) |
| SELL YES @ p | BUY YES bids ≥ p | SELL NO asks ≤ 100−p → **MERGE** (a pair is burned, $1 split) |

Price-time priority holds across both books: the better effective price wins, and an exact tie goes to the earlier order. Partial fills rest (GTC) or are cancelled (IOC). Taker price improvement is refunded immediately. Self-trade prevention cancels the incoming order. Selling requires contracts you hold.

**Modification.** Reducing size keeps time priority. Changing the price or increasing size re-queues the order, adjusts the reservation and re-matches it.

**Contracts.** Prices are whole cents from 1 to 99 ($0.01–$0.99). A winning contract settles at $1 and a losing one at $0. YES and NO are complementary: each pair is backed by exactly $1 of market collateral.

**Accounting.**
- Each user has two cash buckets, `available` and `reserved`.
- Placing an order reserves `price × qty` for buys, or the contracts for sells. Cancelling, reducing size, IOC remainders and price improvement release it.
- Every cash movement is a balanced double-entry journal across `user:*:available`, `user:*:reserved`, `market:*:collateral` and `external:faucet`.
- Positions use average cost, giving realized P&L on sales and settlement and unrealized P&L at the displayed price.
- The ledger keeps the most recent 2,000 journals and carries older ones forward as opening balances.

**Safety.**
- Validation runs before any change.
- Duplicate protection: a `clientOrderId` makes resubmission idempotent, and the UI sends one key per intended order, so a double click is ignored.
- After every command the engine checks for negative balances. Any invariant breach throws and the transaction is rolled back.
- `SequencedExchange` serializes concurrent commands.

**Audit** (`audit(state)`): checks that
- journals balance
- balances equal the ledger
- there are no negative balances or holdings
- reservations equal open orders
- each open order is on the book exactly once
- YES supply equals NO supply equals pairs, and collateral equals $1 per pair
- books are in price-time order and not crossed
- each order's filled quantity equals its trades
- each trade has exactly one journal
- cash plus collateral equals the USDC issued

## Tests (`npm test`: 84 tests, 28 of them need Postgres)

```bash
npm test                                                     # engine, tennis, simulation, TLS settings, mirror, ITF mapping: no database needed (56)
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm test          # + schema/RLS/engine service, ITF feed (20)
TEST_DATABASE_URL=… POSTGREST_BIN=/path/to/postgrest npm test                   # + browser data layer over PostgREST (5)
TEST_TLS_DATABASE_URL=… TEST_TLS_CA_FILE=ca.crt TEST_TLS_WRONG_CA_FILE=other.crt npm test  # + live TLS verification (3)
```

- **Engine** (`src/lib/engine/engine.test.ts`):
  - two books and price-time priority, including across books
  - partial fills; MINT, TRANSFER and MERGE; complementarity
  - accounting and P&L; modify and cancel; validation; idempotency; self-trade prevention; IOC
  - concurrency through the sequencer; settlement; rollback
  - a 6,000-command random stress test with full audits
- **Browser mirror** (`src/lib/backend/remote.test.ts`): anonymised trade rows map to the anonymous pseudo-trader; your own side is kept
- **Database + engine service** (`services/engine/engine-service.test.ts`, against real Postgres):
  - migrations, then signup creating and funding the trader through the queue
  - cross-user matching persisted with balanced journals
  - RPC idempotency; rejections at the RPC and in the engine
  - cancel and modify re-reserving collateral in the database
  - RLS: owner-only rows, public book without trader ids, anonymous trade tape, own trader profile only, no direct writes, admin-only RPCs
  - the database refusing unbalanced or edited ledger rows
  - 30 simultaneous submissions never over-filling
  - restart recovery with identical books and priority; single-writer lock
  - admin settlement paying $1/$0
  - rollback when a database write fails
  - the simulator trading only through the queue
  - exact command-log replay
- **ITF M25 feed** (`services/livefeed/itf.test.ts` with recorded API rows; `services/livefeed/feed.test.ts` against real Postgres with a fake API):
  - M25 detection, order-independent market ids, winner-first scores turned to player A's side, retirements and walkovers
  - markets created once through the queue; the simulator never plays real matches; results settle markets; audit clean
- **Browser data layer** (`services/web/frontend-data.test.ts`, PostgREST with JWT-driven RLS):
  - guests can read but not trade
  - a user's order processed by the engine and visible in their mirror
  - another user sees it only as an anonymous level, and each side of a trade sees the other as anonymous
  - ledger running balance; client quote equals engine quote

## Path to production (not built)

1. Operations: alerting on `engine_state.heartbeat_at`, a scheduled `exchange_audit()`, rate limits on the RPCs, and periodic snapshots so recovery doesn't depend on reading every open order.
2. Lower latency if needed: a WebSocket gateway in front of the engine for order entry and book deltas. The queue stays as the durable record.
3. Signed EIP-712 orders matched off-chain and settled by a CTF-style exchange contract on an L2, with USDC collateral and no native token.
4. Wallet connection (wagmi/viem) and embedded wallets.
5. Resolution through an optimistic oracle or signed results feed, with dispute windows.
6. A licensed live-data provider for scores and point-by-point.
7. Legal review: prediction markets on sport are regulated differently in different jurisdictions.
