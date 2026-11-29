"use client";
import { isRemote } from "@/lib/backend/config";
/** Account views inside the terminal: market position summary and the bottom blotter tabs. */
import Link from "next/link";
import { useMemo, useState } from "react";
import { newest, openOrders, orderHistory, portfolioSummary, userPositions, type ExchangeState, type Market, type Order } from "@/lib/engine";
import { useExchange } from "@/lib/store/exchange-store";
import { notify } from "@/lib/store/toast-store";
import { cn, usd } from "@/lib/format";
import { EmptyState, Metric, Panel, Tabs } from "@/components/ui/primitives";

export function PositionSummary({ state, market: m, className }: { state: ExchangeState; market: Market; className?: string }) {
  const userId = useExchange((s) => s.activeUserId);
  const summary = portfolioSummary(state, userId);
  const pos = useMemo(() => userPositions(state, userId).filter((p) => p.marketId === m.id), [state, userId, m.id]);
  const name = state.users[userId]?.name ?? "";
  return (
    <Panel title={userId === "you" || isRemote ? "Your account" : `Account: ${name}`} className={className}>
      <div className="grid grid-cols-3 gap-2">
        <Metric label="Cash">{usd(summary.available, { compact: true })}</Metric>
        <Metric label="Reserved">{usd(summary.reserved, { compact: true })}</Metric>
        <Metric label="Equity">{usd(summary.equity, { compact: true })}</Metric>
      </div>
      <div className="mt-3 border-t border-line pt-2">
        <div className="mb-1 text-[11px] text-ink-3">Position in this match</div>
        {pos.length === 0 ? (
          <p className="text-xs text-ink-2">None</p>
        ) : (
          pos.map((p) => (
            <div key={p.outcome} className="flex items-baseline justify-between py-0.5 text-xs">
              <span>
                <span className={cn("font-bold", p.outcome === "YES" ? "text-yes" : "text-no")}>{p.outcome}</span>{" "}
                {p.shares.toLocaleString()} at {p.avgPrice.toFixed(1)}¢
              </span>
              <span className={cn("font-semibold", p.unrealized >= 0 ? "text-yes" : "text-no")}>{usd(p.unrealized, { sign: true })}</span>
            </div>
          ))
        )}
      </div>
    </Panel>
  );
}

type Tab = "ORDERS" | "FILLED" | "POSITIONS" | "FILLS";

export function Blotter({ state, market: m, className }: { state: ExchangeState; market: Market; className?: string }) {
  const userId = useExchange((s) => s.activeUserId);
  const cancel = useExchange((s) => s.cancelOrder);
  const cancelAll = useExchange((s) => s.cancelAll);
  const [tab, setTab] = useState<Tab>("ORDERS");
  const [scope, setScope] = useState<"MARKET" | "ALL">("MARKET");

  const orders = useMemo(() => openOrders(state, userId, scope === "MARKET" ? m.id : undefined), [state, userId, scope, m.id]);
  const positions = useMemo(() => userPositions(state, userId), [state, userId]);
  const fills = useMemo(
    () => newest(state.activity, 50, (a) => a.userId === userId && a.kind === "FILL" && (scope === "ALL" || a.marketId === m.id)),
    [state.activity, userId, scope, m.id],
  );
  const history = useMemo(() => orderHistory(state, userId, scope === "MARKET" ? m.id : undefined).slice(0, 50), [state, userId, scope, m.id]);
  const players = (marketId: string) => state.markets[marketId];
  const contract = (marketId: string, o: "YES" | "NO") => {
    const mk = players(marketId);
    return mk ? (o === "YES" ? mk.playerA.shortName : mk.playerB.shortName) : marketId;
  };

  const th = "px-3 py-1.5 text-left text-[11px] font-normal text-ink-3 whitespace-nowrap";
  const td = "px-3 py-1.5 whitespace-nowrap";

  return (
    <Panel
      className={className}
      title={
        <Tabs<Tab>
          label="Account"
          value={tab}
          onChange={setTab}
          options={[
            { value: "ORDERS", label: `Open orders ${orders.length}` },
            { value: "FILLED", label: "Order history" },
            { value: "POSITIONS", label: `Positions ${positions.length}` },
            { value: "FILLS", label: "Fills" },
          ]}
        />
      }
      action={
        <div className="flex items-center gap-3">
          {tab !== "POSITIONS" && (
            <label className="flex items-center gap-1.5 text-[11px] text-ink-2">
              <input type="checkbox" checked={scope === "ALL"} onChange={(e) => setScope(e.target.checked ? "ALL" : "MARKET")} className="accent-brand" />
              All markets
            </label>
          )}
          {tab === "ORDERS" && orders.length > 0 && (
            <button
              onClick={async () => {
                const n = await cancelAll(scope === "MARKET" ? m.id : undefined);
                notify({ ok: true, message: `Cancelled ${n} order${n === 1 ? "" : "s"}.` });
              }}
              className="text-[11px] text-ink-2 hover:text-no"
            >
              Cancel all
            </button>
          )}
        </div>
      }
      bodyClassName="p-0 overflow-x-auto scrollbar-thin"
    >
      {tab === "ORDERS" &&
        (orders.length === 0 ? (
          <EmptyState>No open orders. Limit orders that don&apos;t fill immediately rest here.</EmptyState>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className={th}>Side</th>
                <th className={th}>Contract</th>
                <th className={cn(th, "text-right")}>Price</th>
                <th className={cn(th, "text-right")}>Filled</th>
                <th className={cn(th, "text-right")}>Remaining (edit: total)</th>
                <th className={cn(th, "text-right")}>Reserved</th>
                <th className={th}>Placed</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <OpenOrderRow key={o.id} order={o} contract={contract(o.marketId, o.outcome)} onCancel={() => notify(cancel(o.id))} />
              ))}
            </tbody>
          </table>
        ))}

      {tab === "FILLED" &&
        (history.length === 0 ? (
          <EmptyState>No finished orders yet.</EmptyState>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className={th}>Updated</th>
                <th className={th}>Side</th>
                <th className={th}>Contract</th>
                <th className={cn(th, "text-right")}>Limit</th>
                <th className={cn(th, "text-right")}>Filled</th>
                <th className={cn(th, "text-right")}>Avg fill</th>
                <th className={th}>Status</th>
              </tr>
            </thead>
            <tbody>
              {history.map((o) => (
                <tr key={o.id} className="border-t border-line/60">
                  <td className={cn(td, "text-ink-2")}>{new Date(o.updatedAt).toLocaleTimeString("en-US", { hour12: false })}</td>
                  <td className={cn(td, "font-semibold")}>{o.side === "BUY" ? "Buy" : "Sell"}</td>
                  <td className={td}>
                    <span className={cn("font-bold", o.outcome === "YES" ? "text-yes" : "text-no")}>{o.outcome}</span> {contract(o.marketId, o.outcome)}
                  </td>
                  <td className={cn(td, "text-right")}>{o.price}¢</td>
                  <td className={cn(td, "text-right")}>
                    {o.filled.toLocaleString()} / {o.quantity.toLocaleString()}
                  </td>
                  <td className={cn(td, "text-right")}>{o.filled ? `${(o.filledNotional / o.filled).toFixed(1)}¢` : "–"}</td>
                  <td className={cn(td, o.status === "FILLED" ? "text-yes" : o.status === "CANCELLED" ? "text-ink-2" : "text-ink")}>
                    {o.status === "CANCELLED" && o.filled > 0 ? "Part-filled, rest cancelled" : o.status === "FILLED" ? "Filled" : o.status === "PARTIAL" ? "Part-filled, open" : "Cancelled"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}

      {tab === "POSITIONS" &&
        (positions.length === 0 ? (
          <EmptyState>No positions yet.</EmptyState>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className={th}>Contract</th>
                <th className={th}>Match</th>
                <th className={cn(th, "text-right")}>Shares</th>
                <th className={cn(th, "text-right")}>Avg</th>
                <th className={cn(th, "text-right")}>Mark</th>
                <th className={cn(th, "text-right")}>Value</th>
                <th className={cn(th, "text-right")}>Unrealised</th>
              </tr>
            </thead>
            <tbody>
              {positions.map((p) => {
                const mk = players(p.marketId);
                return (
                  <tr key={p.marketId + p.outcome} className={cn("border-t border-line/60", p.marketId === m.id && "bg-sunk/60")}>
                    <td className={td}>
                      <span className={cn("font-bold", p.outcome === "YES" ? "text-yes" : "text-no")}>{p.outcome}</span> {contract(p.marketId, p.outcome)}
                    </td>
                    <td className={cn(td, "text-ink-2")}>
                      <Link href={`/markets/${p.marketId}`} className="hover:text-ink">
                        {mk?.playerA.shortName} v {mk?.playerB.shortName}
                      </Link>
                    </td>
                    <td className={cn(td, "text-right")}>{p.shares.toLocaleString()}</td>
                    <td className={cn(td, "text-right")}>{p.avgPrice.toFixed(1)}¢</td>
                    <td className={cn(td, "text-right")}>{p.markPrice.toFixed(1)}¢</td>
                    <td className={cn(td, "text-right font-semibold")}>{usd(p.value)}</td>
                    <td className={cn(td, "text-right", p.unrealized >= 0 ? "text-yes" : "text-no")}>{usd(p.unrealized, { sign: true })}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}

      {tab === "FILLS" &&
        (fills.length === 0 ? (
          <EmptyState>No fills yet{scope === "MARKET" ? " in this market" : ""}.</EmptyState>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr>
                <th className={th}>Time</th>
                <th className={th}>Side</th>
                <th className={th}>Contract</th>
                <th className={cn(th, "text-right")}>Shares</th>
                <th className={cn(th, "text-right")}>Price</th>
                <th className={cn(th, "text-right")}>Cash</th>
              </tr>
            </thead>
            <tbody>
              {fills.map((f) => (
                <tr key={f.id} className="border-t border-line/60">
                  <td className={cn(td, "text-ink-2")}>{new Date(f.timestamp).toLocaleTimeString("en-US", { hour12: false })}</td>
                  <td className={cn(td, "font-semibold")}>{f.side === "BUY" ? "Buy" : "Sell"}</td>
                  <td className={td}>
                    <span className={cn("font-bold", f.outcome === "YES" ? "text-yes" : "text-no")}>{f.outcome}</span> {contract(f.marketId!, f.outcome!)}
                  </td>
                  <td className={cn(td, "text-right")}>{f.quantity?.toLocaleString()}</td>
                  <td className={cn(td, "text-right")}>{f.price}¢</td>
                  <td className={cn(td, "text-right", f.cashDelta >= 0 ? "text-yes" : "text-no")}>{usd(f.cashDelta, { sign: true })}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ))}
    </Panel>
  );
}

/** Open order with inline modify (price / total quantity) and cancel. */
function OpenOrderRow({ order: o, contract, onCancel }: { order: Order; contract: string; onCancel: () => void }) {
  const modify = useExchange((s) => s.modifyOrder);
  const [editing, setEditing] = useState(false);
  const [price, setPrice] = useState(o.price);
  const [qty, setQty] = useState(o.quantity);
  const td = "px-3 py-1.5 whitespace-nowrap";
  const input = "w-16 rounded-[5px] border border-line bg-sunk px-1.5 py-0.5 text-right text-xs";
  return (
    <tr className="border-t border-line/60">
      <td className={cn(td, "font-semibold")}>{o.side === "BUY" ? "Buy" : "Sell"}</td>
      <td className={td}>
        <span className={cn("font-bold", o.outcome === "YES" ? "text-yes" : "text-no")}>{o.outcome}</span> {contract}
      </td>
      <td className={cn(td, "text-right")}>
        {editing ? <input aria-label="New limit price in cents" type="number" min={1} max={99} value={price} onChange={(e) => setPrice(Math.round(Number(e.target.value)))} className={input} /> : `${o.price}¢`}
      </td>
      <td className={cn(td, "text-right")}>{o.filled.toLocaleString()}</td>
      <td className={cn(td, "text-right")}>
        {editing ? (
          <input aria-label="New total quantity" type="number" min={o.filled + 1} value={qty} onChange={(e) => setQty(Math.round(Number(e.target.value)))} className={input} />
        ) : (
          (o.quantity - o.filled).toLocaleString()
        )}
      </td>
      <td className={cn(td, "text-right text-ink-2")}>
        {o.side === "BUY" ? usd((o.quantity - o.filled) * o.price) : `${(o.quantity - o.filled).toLocaleString()} contracts`}
      </td>
      <td className={cn(td, "text-ink-2")}>
        {new Date(o.createdAt).toLocaleTimeString("en-US", { hour12: false })}
        {o.revisions > 0 && <span className="ml-1 text-ink-3">edited</span>}
      </td>
      <td className={cn(td, "text-right")}>
        {editing ? (
          <span className="inline-flex gap-1">
            <button
              onClick={async () => {
                const r = await notify(modify(o.id, { price, quantity: qty }));
                if (r.ok) setEditing(false);
              }}
              className="rounded-[5px] bg-brand px-2 py-0.5 text-[11px] font-semibold text-on-brand"
            >
              Save
            </button>
            <button onClick={() => setEditing(false)} className="rounded-[5px] px-2 py-0.5 text-[11px] text-ink-2 hover:text-ink">
              Discard
            </button>
          </span>
        ) : (
          <span className="inline-flex gap-1">
            <button
              onClick={() => {
                setPrice(o.price);
                setQty(o.quantity);
                setEditing(true);
              }}
              className="rounded-[5px] bg-sunk px-2 py-0.5 text-[11px] text-ink-2 hover:text-ink"
            >
              Edit
            </button>
            <button onClick={onCancel} className="rounded-[5px] bg-sunk px-2 py-0.5 text-[11px] text-ink-2 hover:text-no">
              Cancel
            </button>
          </span>
        )}
      </td>
    </tr>
  );
}
