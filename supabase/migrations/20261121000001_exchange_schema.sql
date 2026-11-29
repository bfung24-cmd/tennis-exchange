-- Courtside exchange: persistent schema.
--
-- The matching engine service is the ONLY writer of the exchange tables
-- (traders, accounts, markets, orders, trades, positions, ledger, settlements).
-- Clients submit intents into `commands` through RPCs (see the security migration);
-- the engine consumes them in id order and writes results back atomically.
--
-- Money: integer cents of simulated USDC (bigint). Prices: whole cents 1..99.

-- ---------------------------------------------------------------------------
-- Traders (humans linked to Supabase Auth, and simulated bots)
-- ---------------------------------------------------------------------------
create table public.traders (
  id            text primary key,                    -- engine user id: auth uid for humans, slug for bots
  auth_user_id  uuid unique references auth.users (id) on delete set null,
  display_name  text not null,
  kind          text not null check (kind in ('human', 'bot')),
  strategy      text check (strategy in ('market-maker', 'taker', 'contrarian')),
  is_admin      boolean not null default false,
  created_at    timestamptz not null default now()
);

-- Cash: two buckets per trader. Never negative (also enforced by the engine).
create table public.accounts (
  trader_id   text primary key references public.traders (id),
  available   bigint not null default 0 check (available >= 0),
  reserved    bigint not null default 0 check (reserved >= 0),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Markets
-- ---------------------------------------------------------------------------
create table public.markets (
  id          text primary key,
  player_a    jsonb not null,
  player_b    jsonb not null,
  match       jsonb not null,               -- tour, tournament, round, surface, bestOf, court, startsAt
  status      text not null default 'OPEN' check (status in ('OPEN', 'CLOSED', 'SETTLED')),
  collateral  bigint not null default 0 check (collateral >= 0),
  pairs       bigint not null default 0 check (pairs >= 0),
  last_price  smallint check (last_price between 1 and 99),
  volume      bigint not null default 0 check (volume >= 0),
  notional    bigint not null default 0 check (notional >= 0),
  history     jsonb not null default '[]',  -- bounded recent price points [{t, p}]
  resolution  jsonb,                        -- {winner, score, settledAt}
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Every outstanding YES+NO pair is backed by exactly $1.
  constraint collateral_backs_pairs check (collateral = pairs * 100)
);

-- ---------------------------------------------------------------------------
-- Orders (the books are rebuilt from OPEN/PARTIAL rows, ordered by price then seq)
-- ---------------------------------------------------------------------------
create table public.orders (
  id               text primary key,
  seq              bigint not null,                  -- time priority
  client_order_id  text,
  market_id        text not null references public.markets (id),
  trader_id        text not null references public.traders (id),
  side             text not null check (side in ('BUY', 'SELL')),
  outcome          text not null check (outcome in ('YES', 'NO')),
  price            smallint not null check (price between 1 and 99),
  quantity         bigint not null check (quantity > 0),
  filled           bigint not null default 0 check (filled >= 0),
  filled_notional  bigint not null default 0 check (filled_notional >= 0),
  tif              text not null check (tif in ('GTC', 'IOC')),
  status           text not null check (status in ('OPEN', 'PARTIAL', 'FILLED', 'CANCELLED')),
  revisions        int not null default 0,
  created_at       timestamptz not null,
  updated_at       timestamptz not null,
  constraint filled_within_quantity check (filled <= quantity),
  constraint filled_status check ((status = 'FILLED') = (filled = quantity) or status = 'CANCELLED')
);
create index orders_open_book on public.orders (market_id, outcome, side, price, seq) where status in ('OPEN', 'PARTIAL');
create index orders_trader on public.orders (trader_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Trades
-- ---------------------------------------------------------------------------
create table public.trades (
  id              text primary key,
  seq             bigint not null unique,
  market_id       text not null references public.markets (id),
  type            text not null check (type in ('TRANSFER', 'MINT', 'MERGE')),
  quantity        bigint not null check (quantity > 0),
  taker_order_id  text not null references public.orders (id),
  maker_order_id  text not null references public.orders (id),
  taker_id        text not null references public.traders (id),
  maker_id        text not null references public.traders (id),
  taker_side      text not null,
  taker_outcome   text not null,
  maker_side      text not null,
  maker_outcome   text not null,
  taker_price     smallint not null check (taker_price between 1 and 99),
  maker_price     smallint not null check (maker_price between 1 and 99),
  yes_price       smallint not null check (yes_price between 1 and 99),
  taker_is_bid    boolean not null,
  executed_at     timestamptz not null,
  constraint no_self_trade check (taker_id <> maker_id),
  -- Complementary contracts always sum to $1; same-contract trades share one price.
  constraint price_consistency check (
    (type = 'TRANSFER' and taker_price = maker_price) or (type <> 'TRANSFER' and taker_price + maker_price = 100)
  )
);
create index trades_market_time on public.trades (market_id, seq desc);

-- ---------------------------------------------------------------------------
-- Positions (one row per trader, market and contract)
-- ---------------------------------------------------------------------------
create table public.positions (
  trader_id  text not null references public.traders (id),
  market_id  text not null references public.markets (id),
  outcome    text not null check (outcome in ('YES', 'NO')),
  shares     bigint not null default 0 check (shares >= 0),
  reserved   bigint not null default 0 check (reserved >= 0),
  cost       bigint not null default 0,
  realized   bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (trader_id, market_id, outcome),
  constraint reserved_within_shares check (reserved <= shares)
);

-- ---------------------------------------------------------------------------
-- Double-entry ledger
-- account keys: user:<id>:available | user:<id>:reserved | market:<id>:collateral | external:faucet
-- ---------------------------------------------------------------------------
create table public.ledger_journals (
  id         text primary key,
  seq        bigint not null unique,
  type       text not null check (type in ('DEPOSIT', 'RESERVE', 'RELEASE', 'TRADE', 'SETTLEMENT')),
  market_id  text references public.markets (id),
  order_id   text,
  trade_id   text,
  memo       text,
  posted_at  timestamptz not null
);

create table public.ledger_lines (
  id          bigint generated always as identity primary key,
  journal_id  text not null references public.ledger_journals (id),
  account     text not null,
  amount      bigint not null check (amount <> 0),
  -- Owner of a user:* account (for row-level security); null for market/external accounts.
  trader_id   text generated always as (case when account like 'user:%' then split_part(account, ':', 2) end) stored
);
create index ledger_lines_journal on public.ledger_lines (journal_id);
create index ledger_lines_trader on public.ledger_lines (trader_id, journal_id);

-- A journal must balance: checked at COMMIT, after all its lines are inserted.
create function public.assert_journal_balanced() returns trigger
language plpgsql as $$
declare
  total bigint;
begin
  select coalesce(sum(amount), 0) into total from public.ledger_lines where journal_id = new.journal_id;
  if total <> 0 then
    raise exception 'Unbalanced ledger journal %: lines sum to %', new.journal_id, total using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger ledger_journal_balanced
  after insert or update on public.ledger_lines
  deferrable initially deferred
  for each row execute function public.assert_journal_balanced();

-- The ledger is append-only.
create function public.forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end;
$$;
create trigger ledger_lines_append_only before update or delete on public.ledger_lines
  for each row execute function public.forbid_mutation();
create trigger ledger_journals_append_only before update or delete on public.ledger_journals
  for each row execute function public.forbid_mutation();
create trigger trades_append_only before update or delete on public.trades
  for each row execute function public.forbid_mutation();

-- ---------------------------------------------------------------------------
-- Settlement records
-- ---------------------------------------------------------------------------
create table public.settlements (
  market_id         text primary key references public.markets (id),
  winner            text not null check (winner in ('YES', 'NO')),
  score             text not null,
  settled_at        timestamptz not null,
  cancelled_orders  int not null,
  total_payout      bigint not null check (total_payout >= 0)
);

create table public.settlement_payouts (
  market_id       text not null references public.settlements (market_id),
  trader_id       text not null references public.traders (id),
  winning_shares  bigint not null,
  losing_shares   bigint not null,
  payout          bigint not null check (payout >= 0),
  pnl             bigint not null,
  primary key (market_id, trader_id),
  constraint payout_is_one_dollar_per_winning_share check (payout = winning_shares * 100)
);

-- ---------------------------------------------------------------------------
-- Human-readable account activity (the ledger is the source of truth for cash)
-- ---------------------------------------------------------------------------
create table public.activity (
  id          text primary key,
  trader_id   text not null references public.traders (id),
  kind        text not null check (kind in ('DEPOSIT', 'ORDER', 'FILL', 'CANCEL', 'MODIFY', 'SETTLEMENT')),
  market_id   text,
  order_id    text,
  side        text,
  outcome     text,
  price       smallint,
  quantity    bigint,
  cash_delta  bigint not null,
  note        text,
  created_at  timestamptz not null
);
create index activity_trader on public.activity (trader_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Command queue: the only way to change exchange state.
-- ---------------------------------------------------------------------------
create table public.commands (
  id               bigint generated always as identity primary key,  -- processing order
  trader_id        text,                                               -- null for system/admin commands
  type             text not null check (type in (
                     'PLACE_ORDER', 'CANCEL_ORDER', 'MODIFY_ORDER', 'CANCEL_ALL', 'DEPOSIT',
                     'SET_MARKET_STATUS', 'SETTLE_MARKET', 'REGISTER_TRADER', 'CREATE_MARKET')),
  payload          jsonb not null,
  client_order_id  text,
  status           text not null default 'PENDING' check (status in ('PENDING', 'DONE', 'REJECTED', 'FAILED')),
  result           jsonb,
  error            text,
  engine_seq       bigint,
  created_at       timestamptz not null default clock_timestamp(),
  processed_at     timestamptz
);
-- Idempotency: one command per (trader, client order id).
create unique index commands_idempotency on public.commands (trader_id, client_order_id) where client_order_id is not null;
create index commands_pending on public.commands (id) where status = 'PENDING';
create index commands_trader on public.commands (trader_id, id desc);

-- Wake the engine when a command arrives (it also polls, in case NOTIFY is unavailable).
create function public.notify_command() returns trigger
language plpgsql as $$
begin
  perform pg_notify('exchange_commands', new.id::text);
  return null;
end;
$$;
create trigger commands_notify after insert on public.commands
  for each row execute function public.notify_command();

-- ---------------------------------------------------------------------------
-- Engine bookkeeping (single row) and the live tennis feed
-- ---------------------------------------------------------------------------
create table public.engine_state (
  id                    boolean primary key default true check (id),
  seq                   bigint not null default 0,
  external_faucet       bigint not null default 0,      -- negative of all simulated USDC issued
  last_command_id       bigint not null default 0,
  instance              text,
  heartbeat_at          timestamptz
);
insert into public.engine_state (id) values (true);

create table public.match_states (
  market_id   text primary key references public.markets (id),
  state       jsonb not null,             -- tennis MatchState (score, server, stats, log, probHistory…)
  fair_value  numeric,                    -- model probability (YES, cents) used by the simulator
  updated_at  timestamptz not null default now()
);
