# Courtside: Architecture, Tech Stack, Database Design and Deck Spec

Source: the Courtside code in bfung24-cmd/tennis-exchange (commit 6d071fe).
Verified against the code on 2026-11-29. Every correction is listed, with file references, in docs/spec-verification.md.

---------------------------------------------------------------------
## 1. Product summary
---------------------------------------------------------------------

- Courtside is a peer-to-peer exchange for binary YES/NO contracts on who wins a tennis match. It is built like a trading terminal (Polymarket-style mechanics), not a sportsbook.
- Stage: MVP. Balances are simulated USDC. There is no real money, no wallets, no smart contracts and no token.
- Sections and routes:
  - Markets `/`: every match in one table, with live scores, YES/NO prices, bid/ask, 24h change, sparkline, volume and liquidity. Filters for status, tour, tournament, search and sort.
  - Trading terminal `/markets/[id]` (prerendered for the fixture markets; any other market id renders on request, or through the 404.html fallback in a static export): price history with the live model overlaid, a depth chart, an interactive order book, a Buy/Sell form (Limit GTC/IOC and Market), trade tape, account summary, and a blotter of open orders, positions and trade history. Also compact match stats, point-by-point and head-to-head.
  - Tennis intelligence `/intelligence` and `/intelligence/[id]`: scores hub, set-by-set scoreboard, server, break points, full stat sheet, point-by-point log, model-vs-market chart, head-to-head, player profiles and rankings, tournament and conditions.
  - Portfolio `/portfolio`: balances, positions with P&L, open orders and activity.
  - Settlement / admin `/admin`: halt or reopen trading, settle from the official result or a manual override, and run the exchange audit. Starting matches and playing them out are in-browser demo only; with Supabase, the simulator plays the matches.
  - Sign in `/login`: email and password sign-up and sign-in, or a magic link.

---------------------------------------------------------------------
## 2. Tech stack
---------------------------------------------------------------------

Frontend (hosted on Vercel, runs in the browser)
- Next.js 16.4, React 19.3, TypeScript, Tailwind CSS 4, with Zustand and Immer for state
- Every page is a client component. There are NO Next.js API routes, server actions or middleware, and no matching on Vercel. The default build uses Next.js partial prerendering (`cacheComponents`), so Vercel runs the Next.js server runtime for page shells only. `STATIC_EXPORT=1` gives a purely static site; its host must serve 404.html for unknown paths so markets created after the build still open.
- supabase-js handles the Auth session (PKCE), reads through RLS, RPC submits and Realtime subscriptions.
- A Realtime event triggers a debounced full refresh of the browser's mirror. There is also an 8 s safety refresh.
- Two data modes, same UI components:
  - Demo mode (no Supabase env vars): the engine, bots and matches all run in the browser tab, saved to localStorage.
  - Supabase mode: the store builds a mirror of the exchange from what the user is allowed to see. Other traders' orders appear only as aggregated price levels from get_order_books().

Application API (hosted on Supabase)
- Supabase Auth (email password and/or magic link), issuing a JWT
- PostgREST exposes Postgres RPC functions (security definer). These are the API endpoints:
  - place_order, cancel_order, modify_order, cancel_all_orders (enqueue a command and return its id)
  - request_test_funds ($1,000, at most once per hour)
  - admin_set_market_status, admin_settle_market, admin_exchange_audit (admin only)
  - get_order_book, get_order_books (aggregated price levels, public)
  - get_recent_trades (public trade tape; trader and order ids only on the caller's own side)
  - is_admin
- Supabase Realtime sends row-change events to browsers for 8 tables: markets, orders, accounts, positions, commands, match_states, settlements and activity. (trades is not readable by clients; each trade also updates its markets row.) RLS applies to each subscriber.

Exchange engine (hosted on Railway, a persistent Node service)
- Pure TypeScript core, deterministic, no I/O: src/lib/engine
- Service wrapper (queue consumer, Postgres persistence, recovery, replay): services/engine. Uses the `pg` driver.
- Single writer, enforced by a Postgres advisory lock. Extra replicas wait as hot standbys.
- Consumes the commands queue with LISTEN/NOTIFY plus a 500 ms poll, strictly in command id order.
- Applies changes to in-memory books with Immer produceWithPatches.
- One Postgres transaction per command.
- On restart, rebuilds the books from open orders in their original sequence and runs the full audit before accepting commands.
- Writes a heartbeat (engine_state.heartbeat_at) every 5 s.
- Deterministic replay: npm run engine:verify-replay replays the command log in processing order, compares the result with the tables and runs exchange_audit().
- Docker image (Node 22) built from services/Dockerfile

Market simulator (optional demo tooling, a separate Node process, same Docker image)
- services/simulator, using src/lib/tennis and src/lib/sim
- Runs bots plus a live tennis feed. Submits commands like any user and publishes match_states. When a match finishes it queues a trading halt; settlement stays an admin decision.

Seed script (one-off): npm run seed queues REGISTER_TRADER, DEPOSIT and CREATE_MARKET commands. With --admin it grants admin to a signed-up user.

Database: Supabase PostgreSQL, with schema, RLS, RPCs and audit in supabase/migrations

Tests (71 in total)
- 48 need no database: 40 for the engine, tennis model and simulation (including a 6,000-command random stress test with full audits), 6 for the database TLS settings and 2 for the browser mirror's anonymous trade tape
- 15 run against real Postgres: schema, RLS and the engine service
- 5 test the browser data layer over PostgREST with JWT-driven RLS
- 3 check TLS against a live server
- Verified 2026-11-29: 48/48 pass with no database, and 63/63 pass with PostgreSQL 16. The PostgREST and live-TLS tests were not run.

Commands
- npm run dev, npm test, npm run build, npm run build:demo, STATIC_EXPORT=1 npm run build
- npm run engine, npm run seed -- --admin you@example.com, npm run simulator, npm run engine:verify-replay
- npm run build:demo also writes dist-demo/index.html, a single self-contained demo page (this is the published "Courtside: tennis exchange terminal prototype" artifact)

---------------------------------------------------------------------
## 3. Architecture and communication
---------------------------------------------------------------------

Hosts and boundaries
- Vercel: serves the Next.js app only (page shells and the client bundle).
- Supabase: Auth, the PostgREST RPC API, Realtime and PostgreSQL.
- Railway: the matching engine service, plus the optional market simulator.

Connections
- Browser → Vercel: HTTPS, to load the app bundle.
- Browser → Supabase: HTTPS (PostgREST, Auth, Realtime) with the user's JWT. Reads are filtered by RLS.
- Supabase Realtime → Browser: live updates.
- Railway engine ↔ Supabase Postgres: a direct session connection (direct, or Supavisor session mode on port 5432; NOT the 6543 transaction pooler), using the postgres role, which bypasses RLS. TLS is always verified against Supabase's CA certificate, and SSL options in the URL are ignored.
- Simulator → Postgres: a session connection. It reads the tables, and writes commands and match_states.

Why the engine is not on Vercel: matching needs one long-lived process that keeps the books in memory and processes commands strictly one after another. Serverless functions are short-lived, run concurrently and lose memory between calls.

---------------------------------------------------------------------
## 4. Order lifecycle (Supabase mode)
---------------------------------------------------------------------

1. Browser: the user submits Buy/Sell YES or NO, as a Limit order (GTC or IOC) or a Market order. A Market order is sent as an IOC limit at the worst price needed to fill, worked out by walking both books. The UI sends one client_order_id per intended order.
2. Supabase RPC place_order(): checks the caller (JWT) and the order's shape, then inserts a row into commands. A repeated (trader, client_order_id) returns the existing command, so a submission is never queued twice.
3. Postgres: a trigger sends NOTIFY exchange_commands. The engine also polls every 500 ms.
4. Railway engine: execute(cmd) runs on the in-memory books, in command id order. The patches identify exactly which orders, accounts, positions, markets and settlements changed.
5. Postgres commit: one transaction writes the changed rows, new trades, journals and activity, the command's status (DONE, or REJECTED if the engine refused it) and result, and engine_state.seq. A deferred trigger checks at commit that every ledger journal balances. In-memory state advances only after the commit. If the write fails or an engine safety check throws, the command is marked FAILED and memory is unchanged.
6. Browser: polls the command row with backoff (up to 10 s) for its result and shows a toast. Realtime events refresh the public market data and the user's own rows.

Settlement takes the same path: admin_settle_market enqueues a command, and the engine pays $1 to winning contracts and $0 to losing ones.

---------------------------------------------------------------------
## 5. Exchange engine rules
---------------------------------------------------------------------

Order books
- Each market has a separate central limit order book per contract (books.YES and books.NO), with bids and asks sorted by price, then time.

Matching: an incoming order trades against the better of two sources, at the maker's price.
- BUY YES @ p
  - Same book (TRANSFER): matches SELL YES asks ≤ p.
  - Other book (MINT): matches BUY NO bids ≥ 100−p. The two buyers fund a new pair with $1.
- SELL YES @ p
  - Same book (TRANSFER): matches BUY YES bids ≥ p.
  - Other book (MERGE): matches SELL NO asks ≤ 100−p. A pair is burned and the $1 is split.
- Price-time priority holds across both books. The better effective price wins, and an exact tie goes to the earlier order.
- Partial fills: a GTC remainder rests on the book; an IOC remainder is cancelled.
- Taker price improvement is refunded immediately.
- Self-trade prevention (cancel-newest): the incoming order never fills against the same user's resting order; its remainder is cancelled instead.
- Order types in the engine are GTC and IOC limit orders only. "Market" is a UI order type (see section 4).
- Selling requires holding the contracts.
- Modify: reducing size keeps time priority. Changing the price or increasing size re-queues the order, adjusts the reservation and re-matches it.
- Prices are whole cents from 1 to 99. A winning contract pays $1 and a losing one $0. YES + NO = $1, and every pair is backed by exactly $1 of collateral.

Accounting
- Each user has two cash buckets: available and reserved.
- A buy reserves price × qty; a sell reserves the contracts. Cancelling, reducing size, an IOC remainder and price improvement release the reservation.
- Every cash movement is a balanced double-entry journal across user:*:available, user:*:reserved, market:*:collateral and external:faucet.
- Positions use average cost, giving realized P&L on sales and settlement and unrealized P&L at the displayed price.
- The engine's in-memory ledger keeps the most recent 2,000 journals and carries older ones forward as opening balances. Postgres keeps the full ledger.
- Funding: sign-up deposits $10,000 of test USDC; request_test_funds adds $1,000 (once per hour).

Safety
- Validation runs before any change.
- clientOrderId makes resubmission idempotent.
- After every command the engine runs cheap checks: no negative balances, each journal balances as it is posted, complementary prices sum to $1, and collateral is zero after settlement. Any breach throws, nothing is written and the command is marked FAILED.
- Ordering: in production, the single engine loop behind the advisory lock. In the in-browser demo and tests, SequencedExchange serializes concurrent commands.

The full audit(state) runs at engine startup and in the tests. exchange_audit() in SQL runs the same checks over the full ledger, on demand from /admin and from engine:verify-replay. It checks that:
- journals balance
- balances equal the ledger
- there are no negative balances or holdings
- reservations equal open orders
- each open order is on the book exactly once
- YES supply = NO supply = pairs, and collateral = $1 × pairs
- books are in price-time order and not crossed
- each order's filled quantity equals its trades
- each trade has exactly one journal
- cash + collateral = USDC issued

---------------------------------------------------------------------
## 6. Database design (Supabase PostgreSQL)
---------------------------------------------------------------------

14 tables in the public schema, plus auth.users. Money is integer cents of simulated USDC (bigint). Solid relationships below are foreign keys; "(logical)" means the link is kept by the engine and checked by the audit, not by an FK.

USERS & BALANCES
- auth.users: Supabase Auth identities
- traders: humans and simulated bots (kind = human | bot; strategy for bots; is_admin). A sign-up trigger creates the human trader and queues REGISTER_TRADER and DEPOSIT ($10,000) commands.
- accounts: cash balances (available / reserved), one row per trader
- Relationships: auth.users → traders (0..1 : 1, traders.auth_user_id; bots have none); traders → accounts (1:1)

MARKETS
- markets: the match (players, tour, tournament, start), status OPEN | CLOSED | SETTLED, collateral, pairs, last price, volume, price history
- match_states: live score / tennis feed state and model fair value, one row per market
- settlements: the result per market (winner, score, total payout)
- settlement_payouts: the $1 / $0 payout per holder
- Relationships: markets → match_states (1:1); markets → settlements (1:1); settlements → settlement_payouts (1:n)

TRADING
- commands: the queue of every user and admin action (the durable record); status PENDING | DONE | REJECTED | FAILED
- orders: open and historical orders, with filled quantity and seq (time priority)
- trades: fills (append-only), type TRANSFER | MINT | MERGE
- positions: holdings per trader, market and outcome (YES / NO), at average cost
- Relationships: commands → orders (logical: the engine applies commands); orders → trades (1:n, as taker and as maker)

LEDGER & AUDIT
- ledger_journals: one per cash event (DEPOSIT, RESERVE, RELEASE, TRADE, SETTLEMENT); must balance
- ledger_lines: signed amounts per account (user:*:available, user:*:reserved, market:*:collateral, external:faucet)
- activity: user-facing history
- engine_state: a single row holding seq, external_faucet, last_command_id, instance and heartbeat_at
- Relationship: ledger_journals → ledger_lines (1:n)

Cross-group relationships
- traders → orders, positions, trades, activity and settlement_payouts (FK); traders → commands (logical)
- markets → orders, trades, positions and ledger_journals (FK)
- trades → ledger_journals (logical, exactly 1:1 via ledger_journals.trade_id, checked by the audit)

Database guarantees
- RLS is on every table. What each role can read:
  - Public (anon and authenticated): markets, settlements and match_states, plus the anonymous trade tape through get_recent_trades()
  - traders: a signed-in user sees only their own profile; guests see none
  - trades: not readable directly (only through get_recent_trades)
  - Owner only: accounts, orders, positions, activity, commands, ledger_lines and settlement_payouts
  - ledger_journals: visible only when they touch the user's own account
  - engine_state: not readable by clients
- The public order book is exposed only as aggregated price levels (get_order_book / get_order_books), and the public trade tape only through get_recent_trades(), which nulls trader and order ids except on the caller's own side. No one can see who placed an order or who traded.
- No direct writes from browsers: all table privileges are revoked, and changes go only through enqueue-only RPCs. Admin RPCs are admin-only.
- CHECK constraints, including collateral = $1 × pairs, prices 1–99, filled ≤ quantity, no self-trade, complementary prices summing to 100, and payout = $1 × winning shares.
- A deferred "journal must balance" constraint trigger.
- Ledger (journals and lines) and trades are append-only (update and delete triggers raise errors).
- Idempotency unique index on (trader_id, client_order_id).

---------------------------------------------------------------------
## 7. Infrastructure and secrets
---------------------------------------------------------------------

Vercel (frontend hosting)
- Runs: the Next.js 16 production build (client pages; page shells prerendered). No API routes, no server actions, no matching.
- Env vars: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY (the legacy NEXT_PUBLIC_SUPABASE_ANON_KEY also works). These are public keys. Without them, the deploy runs the in-browser demo.
- Repo config: none (no vercel.json); the default Next.js preset is used.

Railway (persistent services)
- Runs: the matching engine (Node 22, Docker, services/Dockerfile) as one instance; extra replicas wait on the advisory lock. Also the optional market simulator, from the same image with `npm run simulator`.
- Env vars:
  - DATABASE_URL: a secret. The postgres role, which bypasses RLS, over a session connection on port 5432.
  - DATABASE_SSL_CA_FILE or DATABASE_SSL_CA: required. Supabase's CA certificate (public, not a secret). The services refuse to connect to Supabase without it.
  - ENGINE_INSTANCE (optional, engine) and SIM_SPEED (optional, simulator).
- Repo config: none. There is no railway.json or railway.toml in the repo, so point Railway at services/Dockerfile. The README lists Fly.io, Railway, Render, ECS or a VM; the user has chosen Railway.

Supabase (managed database and API)
- Runs: PostgreSQL, RLS, RPC functions, Auth and Realtime.
- Config: Site URL = the Vercel domain. There is no supabase/config.toml in the repo, so run `npx supabase init` once, then `npx supabase link` and `npx supabase db push` to apply the 4 migrations. Do NOT run supabase/tests/local-supabase-shim.sql on Supabase.

Local development
- npx supabase start (Docker), .env.local for Next.js, .env for the services (see .env.example).

Not built (path to production)
- Alerting on engine_state.heartbeat_at
- A scheduled exchange_audit()
- Rate limits on the RPCs (only request_test_funds is limited today, to once per hour)
- Periodic engine snapshots
- A WebSocket gateway for order entry and book deltas

---------------------------------------------------------------------
## 8. Future blockchain layer (NOT BUILT)
---------------------------------------------------------------------

Today (built)
- Test funds come from request_test_funds (the external:faucet ledger account).
- Collateral is held in Postgres market collateral accounts.
- Settlement is done by admin RPC.
- There are no wallets, deposits, contracts or token.

Planned
- Wallet connection (wagmi/viem) or embedded wallets
- Signed EIP-712 orders, still matched off-chain by the existing engine
- A CTF-style exchange contract on an L2. It holds USDC collateral, mints and burns YES/NO pairs, and pays $1 / $0.
- USDC deposits and withdrawals between wallets and the contract
- Resolution through an optimistic oracle or a signed results feed, with a dispute window

Native token: an open question only. The current plan is USDC-only with no native token.

Before real money
- Legal review per jurisdiction
- A licensed live-data provider
- Production monitoring and audits

Carries over to the blockchain version: the matching engine, the order book rules, the $1-per-pair collateral model and the double-entry ledger.

---------------------------------------------------------------------
## 9. Deck design system
---------------------------------------------------------------------

- File: Courtside-System-Architecture.pptx, built with pptxgenjs.
- Layout: LAYOUT_WIDE (13.333 × 7.5 in), built as a structured deck (theme + layouts + sections), with speaker notes on every slide.
- Fonts: headings Cambria, body Calibri.

Theme colors
- dk1 1E2A23 (ink)
- dk2 0E4D33 (forest)
- lt1 FFFFFF
- lt2 FAF7EF (ivory, the content slide background)
- accent1 0E4D33 (forest)
- accent2 4E2A84 (purple)
- accent3 B8923A (gold)
- accent4 7D857F (grey)
- accent5 EEE7F7 (lavender)
- accent6 E3EFE7 (mint)

Layouts
- TITLE_DARK: forest background. Title 54pt bold white, left-aligned at x0.8 y2.3. Subtitle 20pt mint.
- CONTENT: ivory background. Title 30pt bold forest, left-aligned at x0.5 y0.3 w12.33 h0.7. Footer "Courtside · System architecture" 9pt grey bottom-left; slide number bottom-right.

Component styles (rounded rectangles)
- Implemented: mint fill, 1pt solid forest border, forest bold header.
- Implemented exchange core: solid forest fill, white text.
- Hosting boundary (container): white fill, 1pt forest border, small caps label at the top-left (e.g. "VERCEL  host").
- Optional / demo tooling: white fill, dashed grey border.
- Planned, not built: lavender fill, dashed purple border, purple text.

Arrow styles
- API request (HTTPS): solid forest, 1.75pt
- Database read / write: solid ink, 1.75pt
- Async (notify / realtime): dashed forest, 1.5pt
- Planned flow: dashed purple, 1.5pt

Motif: icons (react-icons Fa*, no brand logos) in filled circles; gold numbered step dots.

---------------------------------------------------------------------
## 10. Slide-by-slide spec
---------------------------------------------------------------------

### SLIDE 1: Title (TITLE_DARK)
- Title: "Courtside"
- Subtitle: "System architecture of a peer-to-peer tennis prediction exchange", then a second line in gold: "MVP · November 2026"
- Bottom-left footnote (12pt mint): "Next.js on Vercel · Supabase Postgres · Matching engine on Railway" / "Simulated USDC balances. No wallets, smart contracts or token yet."
- Right side: a top-down tennis court in white lines (x9.2 y0.9 w3.3 h5.7), with a gold net line across the middle and a small yellow-green ball.

### SLIDE 2: "System architecture: browser, three hosts, one exchange"

Row 1 (y1.2, h1.5)
- Container "PRESENTATION LAYER — runs in the trader's browser" (x0.5 w6.9), holding three implemented boxes:
  - "Next.js 16 · React" — TypeScript · Tailwind CSS / static / client pages
  - "Pages" — Markets · Trading terminal / Intelligence · Portfolio · Admin · Login
  - "supabase-js client" — Auth session · RLS reads / RPC submits · Realtime
- Container "VERCEL — host" (x8.1 w2.35), holding "Next.js build — Serves the app only. No matching on Vercel."
- API arrow from Vercel ← to the presentation layer, labelled "HTTPS app bundle".

Row 2 (y3.4, h2.4)
- Container "SUPABASE" (x0.5 w6.9). Top row:
  - "Supabase Auth" (email / magic link · JWT)
  - "RPC API (PostgREST)" (place / cancel / modify order; request_test_funds · admin_settle_market)
  - "Realtime" (row change events)
- Below them, full width: "PostgreSQL" (markets · orders · trades · accounts · positions · ledger · settlements · commands / RLS on every table · append-only ledger and trades)
- Short DB arrows: Auth → Postgres and RPC → Postgres. Dashed async arrow: Postgres → Realtime.
- Arrows between rows:
  - Browser → Auth: API arrow, "sign in · JWT"
  - Browser → RPC API: API arrow, "RPC calls + reads (HTTPS, JWT, RLS)"
  - Realtime → Browser: dashed async arrow, "live updates"
- Container "RAILWAY — persistent host" (x8.1 w2.35):
  - Optional box "Market simulator — optional · bots + tennis feed"
  - Core box "Matching engine — Node · single writer / in-memory order books"
- Postgres → Engine: dashed async arrow, "commands". Engine → Postgres: DB arrow, "1 txn / cmd".

Row 3 (y6.05)
- Planned container "FUTURE BLOCKCHAIN LAYER — planned · not built" (x0.5 w9.95), with dashed chips: Wallet connection | USDC deposits / withdrawals | L2 exchange contract | On-chain collateral & settlement | Oracle resolution.
- Dashed purple arrow from the Railway container down into the band.

Legend panel on the right (x10.75 w2.08, full height)
- Components: Implemented, Implemented: exchange core, Optional / demo tooling, Planned, not built, Hosting boundary
- Arrows: API request (HTTPS), Database read / write, Async: notify / realtime, Planned flow
- Note: "Matching and settlement execute on Railway; Vercel only serves the UI."

### SLIDE 3: "How an order travels: submit, queue, match, commit, confirm"
- Top: six step cards across the slide (each w1.88 h1.75, y1.25). Each has a gold number dot, a host tag, a bold title and a short description:
  1. BROWSER — Submit order
  2. SUPABASE RPC — place_order()
  3. POSTGRES — Queue + notify
  4. RAILWAY ENGINE — Match (forest fill)
  5. POSTGRES — Commit atomically
  6. BROWSER — Confirm + refresh
  - Arrows between the cards. Text as in section 4.
- Bottom: three cards (y3.25 h3.65, w4.0 each), each with an icon circle:
  - "Matching engine" (gear icon), six bullets:
    - CLOB per contract, YES and NO books
    - price-time priority across both books
    - fills at the maker's price; taker improvement refunded
    - partial fills: GTC rests, IOC cancels
    - cancel / modify (cutting size keeps priority)
    - self-trade prevention; sells need contracts held
  - "Three ways a trade executes" (link icon): three rows, each a mint chip plus a rule:
    - TRANSFER — BUY YES @ p meets SELL YES ≤ p — existing contracts change hands
    - MINT — BUY YES @ p meets BUY NO ≥ 100 − p — two buyers fund a new pair with $1
    - MERGE — SELL YES @ p meets SELL NO ≤ 100 − p — a pair is burned, $1 is split
    - Footnote: "Prices are whole cents 1–99. A winning contract pays $1, a losing one $0."
  - "Collateral and accounting" (lock icon), six bullets:
    - buys reserve price × qty, sells reserve contracts
    - releases on cancel / size cut / IOC remainder / price improvement
    - $1 collateral per YES/NO pair
    - balanced double-entry journals
    - average-cost positions, realized and unrealized P&L
    - safety checks after every command; a breach rolls back (full audit at startup)

### SLIDE 4: "Data layer: Supabase Postgres as the system of record"
- Top-left forest info card: "Supabase PostgreSQL" (gold database icon). "Schema, RLS policies and RPCs live in supabase/migrations. Browsers read through RLS; only the engine writes exchange state."
- Top container MARKETS: markets | match_states | settlements → settlement_payouts
- Bottom-left container USERS & BALANCES, stacked: auth.users → traders → accounts
- Bottom-middle container TRADING, 2×2: commands → orders (dashed, "engine applies"); orders ↓ trades ("1 order → n trades"); positions ("per outcome"). Italic note: "Browsers only call RPCs; they cannot insert into these tables."
- Bottom-right container LEDGER & AUDIT: ledger_journals ↓ ledger_lines; activity | engine_state
- Cross arrows: MARKETS ↓ TRADING ("market"), USERS → TRADING ("trader"), trades → ledger_journals (dashed, "1 : 1, audited")
- Legend line under the diagram: "Solid arrow = foreign key · dashed arrow = enforced by the engine and the audit"
- USERS & BALANCES: label auth.users → traders "0..1 : 1 (bots have no login)"; traders → accounts "1 : 1"
- MARKETS: show match_states and settlements as 1 : 1 with markets
- Bottom strip of forest chips: RLS: market data public, private rows owner-only | Public book + trade tape: anonymous | Append-only ledger + trades | Deferred trigger: journals balance | Idempotency: (trader, client_order_id) | Collateral = $1 × pairs

### SLIDE 5: "Infrastructure: what runs where, and which secrets it holds"
- Three host cards (w3.95, h4.55), each with an icon circle, a name, a role, RUNS bullets, CONFIG / SECRETS chips in Courier New, and an italic note:
  - Vercel (cloud icon), as in section 7
  - Railway (server icon), as in section 7. SECRETS chip: DATABASE_URL. CONFIG chips: DATABASE_SSL_CA (required), ENGINE_INSTANCE, SIM_SPEED
  - Supabase (database icon), as in section 7
- Connections line: "Browser → Supabase over HTTPS (PostgREST, Auth, Realtime) · Railway → Supabase over a direct Postgres session connection · Browser → Vercel for the app bundle"
- "Not built yet:" dashed purple chips: Heartbeat alerting | Scheduled exchange audit | RPC rate limits | Engine snapshots | WebSocket order gateway

### SLIDE 6: "Future blockchain layer: match off-chain, settle on-chain"
- Left forest card "TODAY · BUILT — Off-chain exchange with simulated USDC":
  - Bullets: test funds via request_test_funds (external:faucet); collateral in Postgres market collateral accounts; settlement by admin RPC; no wallets, deposits, smart contracts or token
  - Italic: "Carries over: matching engine, order book rules, $1-per-pair collateral model, double-entry ledger."
- Right side "PLANNED · NOT BUILT" diagram:
  - Trader wallet (planned) → [EIP-712 signed order] → Matching engine (core, existing) → [matched trades] → tall "L2 exchange contract, CTF-style" (planned). Its bullets: holds USDC collateral; mints / burns YES-NO pairs; pays $1 / $0.
  - Resolution oracle (planned; optimistic oracle or signed results feed, dispute window) → [resolves] → contract
  - Elbow arrow, two-headed: wallet ↓ then → contract, labelled "USDC deposits and withdrawals"
- Bottom:
  - Optional-style box "Native token: open question — Mentioned as a possibility, but the current plan is USDC-only collateral with no native token."
  - White box "Before real money — Legal review per jurisdiction · licensed live-data provider · production monitoring and audits"

---------------------------------------------------------------------
## 11. Accuracy rules for any revision
---------------------------------------------------------------------

- Don't show Next.js API routes or matching on Vercel unless the code has them.
- The API endpoints are Supabase RPCs.
- Matching, trade execution and settlement execution happen in the engine service.
- Anything in sections 7 ("Not built") and 8 ("Planned") must stay styled as planned (dashed purple).
- Label the simulator as optional.
- Don't show a native token as planned.
- Don't say "users see only their own rows" or "full audit after every command": market data is public, and the per-command checks are the cheap ones.
- Draw logical links (commands → orders, trades → ledger_journals) as dashed, not as foreign keys.
- QA: after building, run the pptx skill's validate.py, render to images and check for overflow or overlap.
