-- Realtime streams for the frontend (RLS still applies to each subscriber).
alter publication supabase_realtime add table
  public.markets, public.trades, public.orders, public.accounts, public.positions,
  public.commands, public.match_states, public.settlements, public.activity;

-- ---------------------------------------------------------------------------
-- Database-side reconciliation. Mirrors the engine's in-memory audit, but over
-- the FULL ledger history. Run by the engine at startup and by operators.
-- ---------------------------------------------------------------------------
create function public.exchange_audit()
returns table (check_name text, ok boolean, problems bigint, detail text)
language sql stable security definer set search_path = public as $$
  with
  balances as (
    select 'user:' || trader_id || ':available' as account, available as balance from accounts
    union all select 'user:' || trader_id || ':reserved', reserved from accounts
    union all select 'market:' || id || ':collateral', collateral from markets
    union all select 'external:faucet', external_faucet from engine_state
  ),
  ledger as (select account, sum(amount) as total from ledger_lines group by account),
  balance_mismatch as (
    select coalesce(b.account, l.account) as account, coalesce(b.balance, 0) as balance, coalesce(l.total, 0) as ledger
    from balances b full join ledger l using (account)
    where coalesce(b.balance, 0) <> coalesce(l.total, 0)
  ),
  unbalanced as (select journal_id from ledger_lines group by journal_id having sum(amount) <> 0),
  open_orders as (select * from orders where status in ('OPEN', 'PARTIAL')),
  cash_res as (
    select a.trader_id, a.reserved, coalesce(sum(o.price * (o.quantity - o.filled)), 0) as needed
    from accounts a left join open_orders o on o.trader_id = a.trader_id and o.side = 'BUY'
    group by a.trader_id, a.reserved having a.reserved <> coalesce(sum(o.price * (o.quantity - o.filled)), 0)
  ),
  share_res as (
    select p.trader_id, p.market_id, p.outcome, p.reserved,
      coalesce((select sum(o.quantity - o.filled) from open_orders o
        where o.trader_id = p.trader_id and o.market_id = p.market_id and o.outcome = p.outcome and o.side = 'SELL'), 0) as needed
    from positions p
  ),
  supply as (
    select m.id, m.pairs,
      coalesce(sum(p.shares) filter (where p.outcome = 'YES'), 0) as yes,
      coalesce(sum(p.shares) filter (where p.outcome = 'NO'), 0) as no
    from markets m left join positions p on p.market_id = m.id group by m.id, m.pairs
  ),
  fills as (
    select o.id, o.filled, coalesce(t.q, 0) as traded
    from orders o left join (
      select order_id, sum(quantity) as q from (
        select taker_order_id as order_id, quantity from trades union all select maker_order_id, quantity from trades
      ) x group by order_id
    ) t on t.order_id = o.id
  ),
  trade_journals as (
    select t.id, count(j.id) as n from trades t left join ledger_journals j on j.trade_id = t.id group by t.id
  ),
  money as (
    select (select coalesce(sum(available + reserved), 0) from accounts) + (select coalesce(sum(collateral), 0) from markets) as held,
           -(select external_faucet from engine_state) as issued
  )
  select 'Every journal balances to zero', count(*) = 0, count(*), string_agg(journal_id, ', ') from unbalanced
  union all
  select 'Balances equal the full ledger', count(*) = 0, count(*), string_agg(account || ' ' || balance || '≠' || ledger, ', ') from balance_mismatch
  union all
  select 'Reserved cash equals open buy orders', count(*) = 0, count(*), string_agg(trader_id, ', ') from cash_res
  union all
  select 'Reserved contracts equal open sell orders', count(*) filter (where reserved <> needed) = 0, count(*) filter (where reserved <> needed),
    string_agg(trader_id || '/' || market_id || '/' || outcome, ', ') filter (where reserved <> needed) from share_res
  union all
  select 'YES supply = NO supply = pairs', count(*) filter (where yes <> pairs or no <> pairs) = 0, count(*) filter (where yes <> pairs or no <> pairs),
    string_agg(id, ', ') filter (where yes <> pairs or no <> pairs) from supply
  union all
  select 'Order fills equal their trades', count(*) filter (where filled <> traded) = 0, count(*) filter (where filled <> traded),
    string_agg(id, ', ') filter (where filled <> traded) from fills
  union all
  select 'Every trade has exactly one journal', count(*) filter (where n <> 1) = 0, count(*) filter (where n <> 1),
    string_agg(id, ', ') filter (where n <> 1) from trade_journals
  union all
  select 'Cash + collateral = USDC issued', held = issued, case when held = issued then 0 else 1 end, held || ' vs ' || issued from money
$$;

-- Admins may run the audit from the app.
create function public.admin_exchange_audit()
returns table (check_name text, ok boolean, problems bigint, detail text)
language plpgsql security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query select * from public.exchange_audit();
end;
$$;

revoke execute on function public.exchange_audit(), public.admin_exchange_audit() from public, anon, authenticated;
grant execute on function public.admin_exchange_audit() to authenticated;
