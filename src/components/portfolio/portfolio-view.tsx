"use client";
import { isRemote } from "@/lib/backend/config";
import Link from "next/link";
import { useMemo, useState } from "react";
import { newest, openOrders, portfolioSummary, userLedger, userPositions, type Activity, type ExchangeState, type JournalType } from "@/lib/engine";
import { useExchange, useExchangeState } from "@/lib/store/exchange-store";
import { notify } from "@/lib/store/toast-store";
import { cn, usd } from "@/lib/format";
import { Button, buttonClass, EmptyState, PageHeader, Segmented } from "@/components/ui/primitives";

type Tab = "positions" | "orders" | "history" | "ledger";

export function PortfolioView() {
  const state = useExchangeState();
  const userId = useExchange((s) => s.activeUserId);
  const topUp = useExchange((s) => s.topUp);
  const user = state.users[userId];
  const [tab, setTab] = useState<Tab>("positions");

  const summary = portfolioSummary(state, userId);
  const positions = useMemo(() => userPositions(state, userId), [state, userId]);
  const orders = useMemo(() => openOrders(state, userId), [state, userId]);
  const history = useMemo(() => newest(state.activity, 200, (a) => a.userId === userId), [state.activity, userId]);

  if (!user) {
    return (
      <div className="px-3 py-20 text-center md:px-5">
        <h1 className="font-display text-3xl font-medium">Your portfolio</h1>
        <p className="mt-2 text-sm text-ink-2">Sign in to see your balances, positions and ledger.</p>
        <Link href="/login" className={buttonClass("primary", "md") + " mt-5"}>
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="px-3 py-8 md:px-6 md:py-10">
      <PageHeader
        title={user.kind === "human" && (user.id === "you" || isRemote) ? "Portfolio" : user.name}
        aside={
          <Button onClick={() => void notify(topUp(100_000))}>Add $1,000 test funds</Button>
        }
      >
        {user.kind === "bot" ? "You're acting as a simulated trader. Switch accounts in the top bar." : "Balances are simulated USDC for testing."}
      </PageHeader>

      <dl className="mt-8 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] border border-line bg-line md:grid-cols-3 lg:grid-cols-6">
        <Stat label="Total value" value={usd(summary.equity)} strong />
        <Stat label="Available cash" value={usd(summary.available)} />
        <Stat label="Reserved for open orders" value={usd(summary.reserved)} />
        <Stat label="Positions at market" value={usd(summary.positionsValue)} />
        <Stat label="Unrealised P&L" value={usd(summary.unrealized, { sign: true })} tone={summary.unrealized} />
        <Stat label="Realised P&L" value={usd(summary.realized, { sign: true })} tone={summary.realized} />
      </dl>

      <div className="mt-8 flex items-center justify-between overflow-x-auto scrollbar-thin">
        <Segmented<Tab>
          label="Portfolio section"
          value={tab}
          onChange={setTab}
          options={[
            { value: "positions", label: `Positions ${positions.length}` },
            { value: "orders", label: `Open orders ${orders.length}` },
            { value: "history", label: "Activity" },
            { value: "ledger", label: "Cash ledger" },
          ]}
        />
      </div>

      <div className="mt-3 overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface">
        {tab === "positions" && <PositionsTable state={state} positions={positions} />}
        {tab === "orders" && <OrdersTable state={state} orders={orders} />}
        {tab === "history" &&
          (user.kind === "bot" ? (
            <EmptyState>Simulated traders&apos; fills are recorded in each market&apos;s trade tape rather than an account history.</EmptyState>
          ) : (
            <HistoryTable state={state} history={history} />
          ))}
        {tab === "ledger" && <LedgerTable state={state} userId={userId} />}
      </div>
    </div>
  );
}

function Stat({ label, value, strong, tone }: { label: string; value: string; strong?: boolean; tone?: number }) {
  return (
    <div className={cn("px-4 py-4", strong ? "bg-brand-soft/60" : "bg-surface")}>
      <dt className="text-[11px] font-medium text-ink-3">{label}</dt>
      <dd
        className={cn(
          "mt-1",
          strong ? "font-display text-[26px] leading-tight font-medium text-brand-deep" : "text-[17px] font-semibold",
          tone !== undefined && tone > 0 && "text-yes",
          tone !== undefined && tone < 0 && "text-no",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function matchName(state: ExchangeState, marketId: string, outcome?: "YES" | "NO") {
  const m = state.markets[marketId];
  if (!m) return { player: "", match: marketId };
  return {
    player: outcome === "NO" ? m.playerB.shortName : m.playerA.shortName,
    match: `${m.playerA.shortName} v ${m.playerB.shortName}`,
  };
}

const th = "px-3 py-2 text-left text-[11px] font-normal text-ink-3 whitespace-nowrap";
const td = "px-3 py-2 text-xs whitespace-nowrap";

function PositionsTable({ state, positions }: { state: ExchangeState; positions: ReturnType<typeof userPositions> }) {
  if (positions.length === 0)
    return (
      <EmptyState>
        No positions yet. <Link href="/" className="text-brand">Pick a match</Link> and buy shares in a player.
      </EmptyState>
    );
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <th className={th}>Player</th>
          <th className={th}>Match</th>
          <th className={cn(th, "text-right")}>Shares</th>
          <th className={cn(th, "text-right")}>Avg price</th>
          <th className={cn(th, "text-right")}>Market price</th>
          <th className={cn(th, "text-right")}>Value</th>
          <th className={cn(th, "text-right")}>Unrealised</th>
        </tr>
      </thead>
      <tbody>
        {positions.map((p) => {
          const n = matchName(state, p.marketId, p.outcome);
          return (
            <tr key={`${p.marketId}${p.outcome}`} className="border-t border-line/60">
              <td className={td}>
                <Link href={`/markets/${p.marketId}`} className="font-semibold hover:text-brand">
                  <span className={p.outcome === "YES" ? "text-yes" : "text-no"}>{p.outcome}</span> {n.player}
                </Link>
              </td>
              <td className={cn(td, "text-ink-2")}>{n.match}</td>
              <td className={cn(td, "text-right")}>
                {p.shares.toLocaleString()}
                {p.reserved > 0 && <span className="block text-xs text-ink-3">{p.reserved.toLocaleString()} listed</span>}
              </td>
              <td className={cn(td, "text-right")}>{p.avgPrice.toFixed(1)}¢</td>
              <td className={cn(td, "text-right")}>{p.markPrice.toFixed(1)}¢</td>
              <td className={cn(td, "text-right font-semibold")}>{usd(p.value)}</td>
              <td className={cn(td, "text-right", p.unrealized >= 0 ? "text-yes" : "text-no")}>{usd(p.unrealized, { sign: true })}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function OrdersTable({ state, orders }: { state: ExchangeState; orders: ReturnType<typeof openOrders> }) {
  const cancel = useExchange((s) => s.cancelOrder);
  if (orders.length === 0) return <EmptyState>No open orders. Orders that don&apos;t fill right away wait here.</EmptyState>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <th className={th}>Order</th>
          <th className={th}>Match</th>
          <th className={cn(th, "text-right")}>Limit</th>
          <th className={cn(th, "text-right")}>Filled</th>
          <th className={cn(th, "text-right")}>Held</th>
          <th className={th}></th>
        </tr>
      </thead>
      <tbody>
        {orders.map((o) => {
          const n = matchName(state, o.marketId, o.outcome);
          const left = o.quantity - o.filled;
          return (
            <tr key={o.id} className="border-t border-line/60">
              <td className={td}>
                <span className="font-semibold">{o.side === "BUY" ? "Buy" : "Sell"}</span>{" "}
                <span className={o.outcome === "YES" ? "text-yes" : "text-no"}>{o.outcome}</span> {n.player}
              </td>
              <td className={cn(td, "text-ink-2")}>
                <Link href={`/markets/${o.marketId}`} className="hover:text-ink">
                  {n.match}
                </Link>
              </td>
              <td className={cn(td, "text-right")}>{o.price}¢</td>
              <td className={cn(td, "text-right")}>
                {o.filled.toLocaleString()} / {o.quantity.toLocaleString()}
              </td>
              <td className={cn(td, "text-right text-ink-2")}>
                {o.side === "BUY" ? usd(left * o.price) : `${left.toLocaleString()} shares`}
              </td>
              <td className={cn(td, "text-right")}>
                <button onClick={() => notify(cancel(o.id))} className="rounded-md bg-sunk px-2.5 py-1 text-xs text-ink-2 hover:text-ink">
                  Cancel
                </button>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const KIND: Record<Activity["kind"], string> = {
  DEPOSIT: "Deposit",
  ORDER: "Order placed",
  FILL: "Filled",
  CANCEL: "Cancelled",
  MODIFY: "Modified",
  SETTLEMENT: "Settlement",
};

function HistoryTable({ state, history }: { state: ExchangeState; history: Activity[] }) {
  if (history.length === 0) return <EmptyState>Nothing yet.</EmptyState>;
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <th className={th}>Time</th>
          <th className={th}>Type</th>
          <th className={th}>Detail</th>
          <th className={cn(th, "text-right")}>Cash</th>
        </tr>
      </thead>
      <tbody>
        {history.map((a) => {
          const n = a.marketId ? matchName(state, a.marketId, a.outcome) : null;
          let detail = a.note ?? "";
          if (a.kind === "ORDER" || a.kind === "FILL" || a.kind === "CANCEL")
            detail = `${a.side === "BUY" ? "Buy" : "Sell"} ${a.quantity?.toLocaleString()} ${n?.player} at ${a.price}¢`;
          if (a.kind === "SETTLEMENT") detail = `${n?.match}: ${n?.player} won. ${a.note ?? ""}`;
          return (
            <tr key={a.id} className="border-t border-line/60">
              <td className={cn(td, "text-ink-3")}>
                {new Date(a.timestamp).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
              </td>
              <td className={cn(td, "font-medium")}>{KIND[a.kind]}</td>
              <td className={cn(td, "text-ink-2")}>{detail}</td>
              <td className={cn(td, "text-right", a.cashDelta > 0 ? "text-yes" : a.cashDelta < 0 ? "text-no" : "text-ink-3")}>
                {a.cashDelta === 0 ? "–" : usd(a.cashDelta, { sign: true })}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

const JOURNAL: Record<JournalType, string> = {
  DEPOSIT: "Deposit",
  RESERVE: "Reserve",
  RELEASE: "Release",
  TRADE: "Trade",
  SETTLEMENT: "Settlement",
};

/** Double-entry view of this user's cash: every journal line, with running balances. */
function LedgerTable({ state, userId }: { state: ExchangeState; userId: string }) {
  const rows = useMemo(() => userLedger(state, userId, 200), [state, userId]);
  if (rows.length === 0) return <EmptyState>No ledger entries.</EmptyState>;
  const amt = (v: number) => (v === 0 ? <span className="text-ink-3">–</span> : <span className={v > 0 ? "text-yes" : "text-no"}>{usd(v, { sign: true })}</span>);
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <th className={th}>Journal</th>
          <th className={th}>Time</th>
          <th className={th}>Type</th>
          <th className={th}>Memo</th>
          <th className={cn(th, "text-right")}>Available Δ</th>
          <th className={cn(th, "text-right")}>Reserved Δ</th>
          <th className={cn(th, "text-right")}>Available</th>
          <th className={cn(th, "text-right")}>Reserved</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.journal.id} className="border-t border-line/60">
            <td className={cn(td, "text-ink-3")}>{r.journal.id}</td>
            <td className={cn(td, "text-ink-3")}>{new Date(r.journal.t).toLocaleTimeString("en-US", { hour12: false })}</td>
            <td className={cn(td, "font-medium")}>{JOURNAL[r.journal.type]}</td>
            <td className={cn(td, "max-w-64 truncate text-ink-2")}>
              {r.journal.memo}
              {r.journal.marketId && <span className="ml-1 text-ink-3">{state.markets[r.journal.marketId]?.playerA.shortName.split(" ").pop()} v {state.markets[r.journal.marketId]?.playerB.shortName.split(" ").pop()}</span>}
            </td>
            <td className={cn(td, "text-right")}>{amt(r.dAvailable)}</td>
            <td className={cn(td, "text-right")}>{amt(r.dReserved)}</td>
            <td className={cn(td, "text-right font-semibold")}>{usd(r.available)}</td>
            <td className={cn(td, "text-right text-ink-2")}>{usd(r.reserved)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
