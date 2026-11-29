"use client";
import { useMemo } from "react";
import { newest, type ExchangeState, type Market, type MatchType } from "@/lib/engine";
import { cn } from "@/lib/format";
import { lastName } from "@/lib/view";
import { EmptyState, Panel } from "@/components/ui/primitives";
import { useExchange } from "@/lib/store/exchange-store";

const KIND: Record<MatchType, { label: string; title: string }> = {
  TRANSFER: { label: "Transfer", title: "Existing shares changed hands" },
  MINT: { label: "Mint", title: "A YES buyer and a NO buyer put in $1 together, creating one share of each" },
  MERGE: { label: "Merge", title: "A YES seller and a NO seller returned one share of each and split $1" },
};

const time = (t: number) => new Date(t).toLocaleTimeString("en-US", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" });

export function TradesTape({ state, market: m, className, limit = 24 }: { state: ExchangeState; market: Market; className?: string; limit?: number }) {
  const trades = useMemo(() => newest(state.trades, limit, (t) => t.marketId === m.id), [state.trades, m.id, limit]);
  const users = state.users;
  const me = useExchange((x) => x.activeUserId); // highlight your own fills
  return (
    <Panel title="Recent transactions" className={className} bodyClassName="p-0 overflow-y-auto scrollbar-thin">
      {trades.length === 0 ? (
        <EmptyState>No trades yet.</EmptyState>
      ) : (
        <table className="w-full text-xs">
          <thead className="sticky top-0 bg-surface">
            <tr className="text-[11px] text-ink-3">
              <th className="px-3 py-1.5 text-left font-normal">{lastName(m.playerA.shortName)}</th>
              <th className="py-1.5 text-right font-normal">Shares</th>
              <th className="py-1.5 pl-3 text-left font-normal">Type</th>
              <th className="hidden py-1.5 pl-2 text-left font-normal min-[1800px]:table-cell">Taker</th>
              <th className="px-3 py-1.5 text-right font-normal">Time</th>
            </tr>
          </thead>
          <tbody>
            {trades.map((t) => (
              <tr key={t.id} className={cn(t.takerUserId === me || t.makerUserId === me ? "bg-brand-soft" : "")}>
                <td className={cn("px-3 py-[3px] font-semibold", t.takerIsBid ? "text-yes" : "text-no")}>{t.yesPrice}¢</td>
                <td className="py-[3px] text-right">{t.quantity.toLocaleString()}</td>
                <td className="py-[3px] pl-3 text-ink-2" title={KIND[t.type].title}>
                  {KIND[t.type].label}
                </td>
                <td className="hidden max-w-28 truncate py-[3px] pl-2 text-ink-2 min-[1800px]:table-cell">{users[t.takerUserId]?.name}</td>
                <td className="px-3 py-[3px] text-right whitespace-nowrap text-ink-3">{time(t.timestamp)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}
