-- Access control.
--
-- Clients (anon / authenticated) can READ public market data and their OWN
-- private rows, and can WRITE nothing directly: every state change goes
-- through the security-definer RPCs below, which validate the caller and
-- enqueue a command for the matching engine. The engine connects with a
-- privileged role (service role / database owner) that bypasses RLS.

alter table public.traders            enable row level security;
alter table public.accounts           enable row level security;
alter table public.markets            enable row level security;
alter table public.orders             enable row level security;
alter table public.trades             enable row level security;
alter table public.positions          enable row level security;
alter table public.ledger_journals    enable row level security;
alter table public.ledger_lines       enable row level security;
alter table public.settlements        enable row level security;
alter table public.settlement_payouts enable row level security;
alter table public.activity           enable row level security;
alter table public.commands           enable row level security;
alter table public.engine_state       enable row level security;
alter table public.match_states       enable row level security;

-- Start from nothing, then grant exactly what's needed. (Function privileges are
-- reset at the end of this file, after every function has been created.)
revoke all on all tables in schema public from anon, authenticated;

-- Caller's trader id (humans: the auth uid as text).
create function public.current_trader_id() returns text
language sql stable as $$ select auth.uid()::text $$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from public.traders where id = auth.uid()::text), false)
$$;

-- ---------------- Public market data ----------------
grant select on public.markets, public.trades, public.settlements, public.match_states to anon, authenticated;
create policy "markets are public"      on public.markets      for select to anon, authenticated using (true);
create policy "trades are public"       on public.trades       for select to anon, authenticated using (true);
create policy "settlements are public"  on public.settlements  for select to anon, authenticated using (true);
create policy "match feed is public"    on public.match_states for select to anon, authenticated using (true);

-- Trader directory: display names only (no auth link, no admin flag).
grant select (id, display_name, kind, strategy) on public.traders to anon, authenticated;
create policy "trader names are public" on public.traders for select to anon, authenticated using (true);

-- ---------------- Private rows: owner only ----------------
grant select on public.accounts, public.orders, public.positions, public.activity, public.commands,
  public.ledger_lines, public.ledger_journals, public.settlement_payouts to authenticated;

create policy "own account"   on public.accounts  for select to authenticated using (trader_id = public.current_trader_id());
create policy "own orders"    on public.orders    for select to authenticated using (trader_id = public.current_trader_id());
create policy "own positions" on public.positions for select to authenticated using (trader_id = public.current_trader_id());
create policy "own activity"  on public.activity  for select to authenticated using (trader_id = public.current_trader_id());
create policy "own commands"  on public.commands  for select to authenticated using (trader_id = public.current_trader_id());
create policy "own payouts"   on public.settlement_payouts for select to authenticated using (trader_id = public.current_trader_id());
create policy "own ledger lines" on public.ledger_lines for select to authenticated using (trader_id = public.current_trader_id());
create policy "journals touching own account" on public.ledger_journals for select to authenticated using (
  exists (select 1 from public.ledger_lines l where l.journal_id = ledger_journals.id and l.trader_id = public.current_trader_id())
);

-- ---------------- Sign-up: create the trader and fund it through the engine ----------------
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  uid text := new.id::text;
  name text := coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), split_part(coalesce(new.email, 'trader'), '@', 1));
begin
  insert into public.traders (id, auth_user_id, display_name, kind) values (uid, new.id, name, 'human');
  insert into public.commands (trader_id, type, payload)
    values (uid, 'REGISTER_TRADER', jsonb_build_object('userId', uid, 'name', name, 'kind', 'human'));
  insert into public.commands (trader_id, type, payload)
    values (uid, 'DEPOSIT', jsonb_build_object('userId', uid, 'amount', 1000000, 'memo', 'Starting test balance'));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------- Trading RPCs (enqueue only; the engine decides) ----------------
create function public.require_trader() returns text
language plpgsql stable security definer set search_path = public as $$
declare
  tid text := auth.uid()::text;
begin
  if tid is null then raise exception 'Sign in to trade' using errcode = '28000'; end if;
  if not exists (select 1 from public.traders where id = tid) then raise exception 'Trader profile not found' using errcode = '28000'; end if;
  return tid;
end;
$$;

create function public.place_order(
  p_market_id text, p_side text, p_outcome text, p_price int, p_quantity bigint,
  p_tif text default 'GTC', p_client_order_id text default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  tid text := public.require_trader();
  cid bigint;
begin
  -- Shape checks only; balances, market state and matching are the engine's job.
  if p_side not in ('BUY', 'SELL') then raise exception 'side must be BUY or SELL'; end if;
  if p_outcome not in ('YES', 'NO') then raise exception 'outcome must be YES or NO'; end if;
  if p_tif not in ('GTC', 'IOC') then raise exception 'tif must be GTC or IOC'; end if;
  if p_price is null or p_price < 1 or p_price > 99 then raise exception 'price must be 1..99 cents'; end if;
  if p_quantity is null or p_quantity < 1 or p_quantity > 10000000 then raise exception 'quantity must be 1..10,000,000'; end if;
  if p_client_order_id is not null and length(p_client_order_id) > 64 then raise exception 'client_order_id too long'; end if;

  insert into public.commands (trader_id, type, payload, client_order_id)
  values (tid, 'PLACE_ORDER', jsonb_build_object(
      'userId', tid, 'marketId', p_market_id, 'side', p_side, 'outcome', p_outcome,
      'price', p_price, 'quantity', p_quantity, 'tif', p_tif, 'clientOrderId', p_client_order_id),
    p_client_order_id)
  on conflict (trader_id, client_order_id) where client_order_id is not null do nothing
  returning id into cid;

  if cid is null then  -- duplicate submission: return the original command
    select id into cid from public.commands where trader_id = tid and client_order_id = p_client_order_id;
  end if;
  return cid;
end;
$$;

create function public.cancel_order(p_order_id text) returns bigint
language plpgsql security definer set search_path = public as $$
declare tid text := public.require_trader(); cid bigint;
begin
  insert into public.commands (trader_id, type, payload)
  values (tid, 'CANCEL_ORDER', jsonb_build_object('userId', tid, 'orderId', p_order_id)) returning id into cid;
  return cid;
end;
$$;

create function public.modify_order(p_order_id text, p_price int default null, p_quantity bigint default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare tid text := public.require_trader(); cid bigint;
begin
  if p_price is null and p_quantity is null then raise exception 'nothing to change'; end if;
  insert into public.commands (trader_id, type, payload)
  values (tid, 'MODIFY_ORDER', jsonb_strip_nulls(jsonb_build_object('userId', tid, 'orderId', p_order_id, 'price', p_price, 'quantity', p_quantity)))
  returning id into cid;
  return cid;
end;
$$;

create function public.cancel_all_orders(p_market_id text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare tid text := public.require_trader(); cid bigint;
begin
  insert into public.commands (trader_id, type, payload)
  values (tid, 'CANCEL_ALL', jsonb_strip_nulls(jsonb_build_object('userId', tid, 'marketId', p_market_id))) returning id into cid;
  return cid;
end;
$$;

-- Test-funds faucet: $1,000, at most once per hour per trader.
create function public.request_test_funds() returns bigint
language plpgsql security definer set search_path = public as $$
declare tid text := public.require_trader(); cid bigint;
begin
  if exists (
    select 1 from public.commands
    where trader_id = tid and type = 'DEPOSIT' and payload ->> 'memo' = 'Test funds top-up' and created_at > now() - interval '1 hour'
  ) then
    raise exception 'Test funds can be requested once per hour';
  end if;
  insert into public.commands (trader_id, type, payload)
  values (tid, 'DEPOSIT', jsonb_build_object('userId', tid, 'amount', 100000, 'memo', 'Test funds top-up')) returning id into cid;
  return cid;
end;
$$;

-- ---------------- Admin RPCs ----------------
create function public.require_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Administrator role required' using errcode = '42501'; end if;
end;
$$;

create function public.admin_set_market_status(p_market_id text, p_status text) returns bigint
language plpgsql security definer set search_path = public as $$
declare cid bigint;
begin
  perform public.require_admin();
  if p_status not in ('OPEN', 'CLOSED') then raise exception 'status must be OPEN or CLOSED'; end if;
  insert into public.commands (trader_id, type, payload)
  values (auth.uid()::text, 'SET_MARKET_STATUS', jsonb_build_object('marketId', p_market_id, 'status', p_status)) returning id into cid;
  return cid;
end;
$$;

-- Declare the result. p_winner: 'YES' | 'NO', or null to use the official (simulated) result from the match feed.
create function public.admin_settle_market(p_market_id text, p_winner text default null, p_score text default null) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  cid bigint;
  feed jsonb;
  w text := p_winner;
  sc text := p_score;
begin
  perform public.require_admin();
  if w is null then
    select state into feed from public.match_states where market_id = p_market_id;
    if feed is null or feed ->> 'status' <> 'FINISHED' then raise exception 'No official result yet for %', p_market_id; end if;
    w := case when (feed ->> 'winner')::int = 0 then 'YES' else 'NO' end;
    sc := coalesce(sc, feed ->> 'resultScore', '');
  elsif w not in ('YES', 'NO') then
    raise exception 'winner must be YES or NO';
  end if;
  insert into public.commands (trader_id, type, payload)
  values (auth.uid()::text, 'SETTLE_MARKET', jsonb_build_object('marketId', p_market_id, 'winner', w, 'score', coalesce(sc, 'Declared by administrator')))
  returning id into cid;
  return cid;
end;
$$;

-- (grants for these RPCs are at the end of the file)


-- ---------------- Public order book (aggregated levels; never reveals who) ----------------
create function public.get_order_book(p_market_id text)
returns table (outcome text, side text, price smallint, quantity bigint, orders bigint)
language sql stable security definer set search_path = public as $$
  select o.outcome, o.side, o.price, sum(o.quantity - o.filled)::bigint, count(*)::bigint
  from public.orders o
  where o.market_id = p_market_id and o.status in ('OPEN', 'PARTIAL')
  group by o.outcome, o.side, o.price
$$;

-- All books at once (for the markets list and the terminal).
create function public.get_order_books()
returns table (market_id text, outcome text, side text, price smallint, quantity bigint, orders bigint)
language sql stable security definer set search_path = public as $$
  select o.market_id, o.outcome, o.side, o.price, sum(o.quantity - o.filled)::bigint, count(*)::bigint
  from public.orders o
  join public.markets m on m.id = o.market_id and m.status = 'OPEN'
  where o.status in ('OPEN', 'PARTIAL')
  group by o.market_id, o.outcome, o.side, o.price
$$;
-- ---------------- Function privileges ----------------
-- Functions are executable by PUBLIC by default (and Supabase also grants new
-- functions to anon/authenticated), so revoke everything, then allow only the API.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.current_trader_id(),
  public.get_order_book(text),
  public.get_order_books()
to anon, authenticated;

grant execute on function
  public.is_admin(),
  public.place_order(text, text, text, int, bigint, text, text),
  public.cancel_order(text),
  public.modify_order(text, int, bigint),
  public.cancel_all_orders(text),
  public.request_test_funds(),
  public.admin_set_market_status(text, text),
  public.admin_settle_market(text, text, text)
to authenticated;
