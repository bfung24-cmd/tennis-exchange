-- Trader privacy.
--
-- Before this migration, the `trades` table was publicly readable with
-- `taker_id` and `maker_id`, and every trader's display name was public
-- (by default, the part of their email before the @). Together they showed
-- which named account was on each side of every trade.
--
-- Now:
--  - Clients can no longer read `trades` directly. The public trade tape comes
--    from get_recent_trades(), which shows trader ids and order ids only on the
--    caller's own side of a trade, and nulls everywhere else.
--  - A signed-in user can read only their own `traders` row; guests can read none.
-- The engine, simulator and seed connect as a privileged role and are unaffected.

-- ---------------- Trades: no direct client access ----------------
drop policy "trades are public" on public.trades;
revoke select on public.trades from anon, authenticated;

-- Realtime would deliver nothing now; the markets row changes on every trade anyway.
alter publication supabase_realtime drop table public.trades;

-- Recent trades, newest first, anonymised except for the caller's own side.
create function public.get_recent_trades(p_limit int default 600)
returns table (
  id text, seq bigint, market_id text, type text, quantity bigint,
  taker_order_id text, maker_order_id text, taker_id text, maker_id text,
  taker_side text, taker_outcome text, maker_side text, maker_outcome text,
  taker_price smallint, maker_price smallint, yes_price smallint,
  taker_is_bid boolean, executed_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select
    t.id, t.seq, t.market_id, t.type, t.quantity,
    case when t.taker_id = me.id then t.taker_order_id end,
    case when t.maker_id = me.id then t.maker_order_id end,
    case when t.taker_id = me.id then t.taker_id end,
    case when t.maker_id = me.id then t.maker_id end,
    t.taker_side, t.taker_outcome, t.maker_side, t.maker_outcome,
    t.taker_price, t.maker_price, t.yes_price, t.taker_is_bid, t.executed_at
  from public.trades t
  cross join (select auth.uid()::text as id) me
  order by t.seq desc
  limit least(greatest(coalesce(p_limit, 600), 1), 1000)
$$;
revoke execute on function public.get_recent_trades(int) from public, anon, authenticated;
grant execute on function public.get_recent_trades(int) to anon, authenticated;

-- ---------------- Traders: own profile only ----------------
drop policy "trader names are public" on public.traders;
revoke select (id, display_name, kind, strategy) on public.traders from anon;
create policy "own trader profile" on public.traders for select to authenticated using (id = public.current_trader_id());
