"use client";
/**
 * Trading terminal for one match market.
 *
 * Desktop (xl):           ┌ market bar ────────────────────────────────┐
 *                         │ chart        │ order book │ order form    │
 *                         │ match data   │ trades     │ account       │
 *                         │ blotter (open orders / positions / fills) │
 * Tablet (md–lg): two columns. Mobile: one column with a section switcher.
 */
import Link from "next/link";
import { useEffect, useState } from "react";
import { displayPrice, quote, type Outcome, type Side } from "@/lib/engine";
import { useExchange, useExchangeState, useTennisState } from "@/lib/store/exchange-store";
import { cn } from "@/lib/format";
import { Segmented } from "@/components/ui/primitives";
import { Blotter, PositionSummary } from "./account-panels";
import { ChartPanel } from "./chart-panel";
import { LiveMatchPanel } from "./live-match-panel";
import { MarketBar } from "./market-bar";
import { OrderBook } from "./order-book";
import { OrderForm, type TicketState } from "./order-form";
import { TradesTape } from "./trades-tape";

type MobileTab = "TRADE" | "BOOK" | "CHART" | "MATCH";

export function TerminalView({ id }: { id: string }) {
  const ex = useExchangeState();
  const tennis = useTennisState();
  const activeUserId = useExchange((s) => s.activeUserId);
  const setLastMarket = useExchange((s) => s.setLastMarket);
  const m = ex.markets[id];
  const match = tennis[id];

  useEffect(() => {
    if (m) setLastMarket(id);
  }, [id, m, setLastMarket]);

  const [ticket, setTicket] = useState<TicketState>(() => {
    const q = m ? quote(ex, m) : null;
    return {
      side: "BUY",
      outcome: "YES",
      type: "LIMIT",
      price: q?.bestAsk ?? (m ? Math.round(displayPrice(ex, m)) : 50),
      quantity: 100,
      tif: "GTC",
    };
  });
  const [bookView, setBookView] = useState<Outcome>("YES");
  const [mobileTab, setMobileTab] = useState<MobileTab>("TRADE");

  if (!m || !match) {
    return (
      <div className="px-4 py-16 text-center">
        <p className="text-ink-2">This market doesn&apos;t exist.</p>
        <Link href="/" className="mt-3 inline-block text-brand">
          Back to markets
        </Link>
      </div>
    );
  }

  const onPick = (outcome: Outcome, side: Side, price: number, quantity?: number) => {
    setTicket((t) => ({ ...t, outcome, side, price, type: "LIMIT", quantity: quantity ?? t.quantity }));
    setMobileTab("TRADE");
  };


  return (
    <div className="space-y-3 px-3 py-4 md:px-5 md:py-5">
      <MarketBar ex={ex} tennis={tennis} market={m} match={match} />

      <div className="md:hidden">
        <Segmented<MobileTab>
          label="Terminal section"
          value={mobileTab}
          onChange={setMobileTab}
          className="flex w-full [&>button]:flex-1"
          options={[
            { value: "TRADE", label: "Trade" },
            { value: "BOOK", label: "Book" },
            { value: "CHART", label: "Chart" },
            { value: "MATCH", label: "Match" },
          ]}
        />
      </div>

      <div
        className={cn(
          "grid grid-cols-1 gap-3",
          "[grid-template-areas:'form''account''book''tape''chart''match''blotter']",
          "md:grid-cols-[minmax(0,1fr)_320px] md:[grid-template-areas:'chart_form''book_form''book_account''tape_match''blotter_blotter']",
          "xl:grid-cols-[minmax(0,1fr)_300px_320px] xl:[grid-template-areas:'chart_book_form''match_tape_account''blotter_blotter_blotter']",
        )}
      >
        <Area current={mobileTab} area="chart" tab="CHART">
          <ChartPanel state={ex} market={m} match={match} />
        </Area>
        <Area current={mobileTab} area="book" tab="BOOK">
          <OrderBook state={ex} market={m} view={bookView} onViewChange={setBookView} activeUserId={activeUserId} onPick={onPick} />
        </Area>
        <Area current={mobileTab} area="form" tab="TRADE">
          <OrderForm state={ex} market={m} ticket={ticket} onChange={setTicket} />
        </Area>
        <Area current={mobileTab} area="match" tab="MATCH">
          <LiveMatchPanel market={m} match={match} />
        </Area>
        <Area current={mobileTab} area="tape" tab="BOOK">
          <TradesTape state={ex} market={m} className="max-h-[380px]" />
        </Area>
        <Area current={mobileTab} area="account" tab="TRADE">
          <PositionSummary state={ex} market={m} />
        </Area>
        <Area current={mobileTab} area="blotter">
          <Blotter state={ex} market={m} className="min-h-[180px]" />
        </Area>
      </div>
    </div>
  );
}

/** Each tile sits in a wrapper that owns its grid area and its visibility on mobile. */
function Area({ area, tab, current, children }: { area: string; tab?: MobileTab; current: MobileTab; children: React.ReactNode }) {
  return (
    <div className={cn("min-w-0 [&>section]:h-full", tab && current !== tab && "hidden md:block")} style={{ gridArea: area }}>
      {children}
    </div>
  );
}
