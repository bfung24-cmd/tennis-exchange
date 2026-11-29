"use client";
/**
 * Order entry. Polymarket-style: Buy/Sell, Market/Limit, pick a contract
 * (YES = player A wins, NO = player B wins), size, and a live preview of how
 * much fills now and at what average.
 */
import { useMemo, useRef } from "react";
import {
  marketableLimit,
  previewFill,
  quote,
  validateOrder,
  type ExchangeState,
  type Market,
  type Outcome,
  type Side,
  type TimeInForce,
} from "@/lib/engine";
import Link from "next/link";
import { GUEST } from "@/lib/backend/config";
import { useExchange } from "@/lib/store/exchange-store";
import { notify } from "@/lib/store/toast-store";
import { cn, usd } from "@/lib/format";
import { Panel, Segmented, Tabs } from "@/components/ui/primitives";

export interface TicketState {
  side: Side;
  outcome: Outcome;
  type: "LIMIT" | "MARKET";
  price: number;
  quantity: number;
  tif: TimeInForce;
}

export function OrderForm({
  state,
  market: m,
  ticket,
  onChange,
  className,
}: {
  state: ExchangeState;
  market: Market;
  ticket: TicketState;
  onChange: (t: TicketState) => void;
  className?: string;
}) {
  const userId = useExchange((s) => s.activeUserId);
  const place = useExchange((s) => s.placeOrder);
  const q = quote(state, m);
  const acct = state.accounts[userId] ?? { available: 0, locked: 0 };
  const pos = state.positions[`${userId}:${m.id}`];
  const free = (o: Outcome) => (pos ? pos[o].shares - pos[o].reserved : 0);
  // One idempotency key per intended order: a double click can't place it twice.
  const clientKey = useRef(newKey());
  const held = free(ticket.outcome);

  /** Best price to trade each contract right now (ask for buys, bid for sells). */
  const touch = (o: Outcome, side: Side): number | null => {
    const yes = side === "BUY" ? (o === "YES" ? q.bestAsk : q.bestBid) : o === "YES" ? q.bestBid : q.bestAsk;
    return yes === null ? null : o === "YES" ? yes : 100 - yes;
  };

  const ml = useMemo(
    () => (ticket.type === "MARKET" && ticket.quantity > 0 ? marketableLimit(state, m.id, userId, ticket.side, ticket.outcome, ticket.quantity) : null),
    [state, m.id, userId, ticket],
  );
  const effectiveLimit = ticket.type === "MARKET" ? (ml?.limit ?? 0) : ticket.price;
  const preview = useMemo(
    () => previewFill(state, m.id, userId, ticket.side, ticket.outcome, effectiveLimit, ticket.quantity),
    [state, m.id, userId, ticket, effectiveLimit],
  );

  const error = (() => {
    if (m.status !== "OPEN") return null;
    if (ticket.quantity < 1) return "Enter a number of shares.";
    if (ticket.type === "MARKET") {
      if (!ml) return "No orders on the other side of the book right now.";
      if (ticket.side === "SELL" && held < ticket.quantity) return `You have ${held.toLocaleString()} shares available to sell.`;
      if (ticket.side === "BUY" && acct.available < preview.notional) return "Not enough available cash.";
      return null;
    }
    return validateOrder(state, { userId, marketId: m.id, side: ticket.side, outcome: ticket.outcome, price: ticket.price, quantity: ticket.quantity });
  })();

  const player = ticket.outcome === "YES" ? m.playerA : m.playerB;
  const set = (patch: Partial<TicketState>) => {
    clientKey.current = newKey(); // a changed ticket is a new order
    onChange({ ...ticket, ...patch });
  };
  const pickOutcome = (o: Outcome) => set({ outcome: o, price: touch(o, ticket.side) ?? ticket.price });
  const pickSide = (s: Side) => set({ side: s, price: touch(ticket.outcome, s) ?? ticket.price });

  const cost = ticket.type === "MARKET" ? preview.notional : ticket.price * ticket.quantity;
  const payout = ticket.quantity * 100;

  function submit() {
    const r = place({
      marketId: m.id,
      side: ticket.side,
      outcome: ticket.outcome,
      type: ticket.type,
      price: ticket.price,
      quantity: ticket.quantity,
      tif: ticket.tif,
      clientOrderId: clientKey.current,
    });
    notify(r);
    // Keep the same key briefly so an accidental double click is recognised as a
    // duplicate by the engine; after that the same ticket can be sent again on purpose.
    const sent = clientKey.current;
    setTimeout(() => {
      if (clientKey.current === sent) clientKey.current = newKey();
    }, 1500);
  }

  if (m.status !== "OPEN") {
    return (
      <Panel title="Place order" className={className}>
        <p className="text-xs text-ink-2">
          {m.status === "SETTLED"
            ? "This market has settled. Winning shares paid $1.00 each."
            : "Trading is halted. Finished matches are settled from the Settlement screen; halted markets can be reopened there."}
        </p>
      </Panel>
    );
  }

  return (
    <Panel
      className={className}
      title={
        <Tabs<Side>
          label="Side"
          value={ticket.side}
          onChange={pickSide}
          options={[
            { value: "BUY", label: "Buy" },
            { value: "SELL", label: "Sell" },
          ]}
        />
      }
      action={
        <Segmented<"LIMIT" | "MARKET">
          size="sm"
          label="Order type"
          value={ticket.type}
          onChange={(v) => set({ type: v })}
          options={[
            { value: "LIMIT", label: "Limit" },
            { value: "MARKET", label: "Market" },
          ]}
        />
      }
    >
      <div className="grid grid-cols-2 gap-1.5">
        {(["YES", "NO"] as const).map((o) => {
          const p = o === "YES" ? m.playerA : m.playerB;
          const px = touch(o, ticket.side);
          const active = ticket.outcome === o;
          return (
            <button
              key={o}
              onClick={() => pickOutcome(o)}
              aria-pressed={active}
              className={cn(
                "rounded-[var(--radius-control)] border px-3 py-2.5 text-left transition-colors",
                o === "YES"
                  ? active
                    ? "border-yes-fill bg-yes-fill text-on-brand"
                    : "border-yes/25 bg-yes-soft text-yes hover:border-yes/50"
                  : active
                    ? "border-no-fill bg-no-fill text-on-brand"
                    : "border-no/25 bg-no-soft text-no hover:border-no/50",
              )}
            >
              <span className="flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold">{o}</span>
                <span className="text-base font-bold">{px === null ? "–" : `${px}¢`}</span>
              </span>
              <span className={cn("width-semi block truncate text-[11px]", active ? "text-on-brand/85" : "text-ink-2")}>{p.shortName} wins</span>
            </button>
          );
        })}
      </div>

      <div className="mt-3 space-y-2.5">
        {ticket.type === "LIMIT" && (
          <Field label="Limit price" hint={ticket.side === "BUY" ? "Max you pay per share" : "Min you accept per share"}>
            <div className="flex h-9 items-center rounded-[var(--radius-control)] border border-line bg-surface focus-within:border-brand">
              <Step label="Lower price by 1 cent" onClick={() => set({ price: Math.max(1, ticket.price - 1) })}>
                −
              </Step>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={99}
                value={ticket.price}
                onChange={(e) => set({ price: Math.round(Number(e.target.value)) || 0 })}
                onKeyDown={(e) => e.key === "Enter" && !error && submit()}
                className="w-full bg-transparent text-center text-sm font-semibold"
                aria-label="Limit price in cents"
              />
              <span className="pr-1 text-xs text-ink-2">¢</span>
              <Step label="Raise price by 1 cent" onClick={() => set({ price: Math.min(99, ticket.price + 1) })}>
                +
              </Step>
            </div>
          </Field>
        )}

        <Field label="Shares" hint={ticket.side === "SELL" ? `${held.toLocaleString()} available` : `${usd(acct.available)} cash`}>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={ticket.quantity || ""}
            onChange={(e) => set({ quantity: Math.max(0, Math.round(Number(e.target.value)) || 0) })}
            onKeyDown={(e) => e.key === "Enter" && !error && submit()}
            className="h-9 w-full rounded-[var(--radius-control)] border border-line bg-surface px-2.5 focus:border-brand text-sm font-semibold"
            aria-label="Number of shares"
          />
          <div className="mt-1.5 grid grid-cols-4 gap-1">
            {[10, 100, 500].map((n) => (
              <QuickButton key={n} onClick={() => set({ quantity: ticket.quantity + n })}>
                +{n}
              </QuickButton>
            ))}
            <QuickButton
              onClick={() =>
                set({ quantity: ticket.side === "SELL" ? held : Math.floor(acct.available / Math.max(1, ticket.type === "MARKET" ? (touch(ticket.outcome, "BUY") ?? 99) : ticket.price)) })
              }
            >
              Max
            </QuickButton>
          </div>
        </Field>

        {ticket.type === "LIMIT" && (
          <Field label="Time in force">
            <Segmented<TimeInForce>
              size="sm"
              label="Time in force"
              value={ticket.tif}
              onChange={(v) => set({ tif: v })}
              options={[
                { value: "GTC", label: "Good till cancelled" },
                { value: "IOC", label: "Fill now or cancel" },
              ]}
            />
          </Field>
        )}
      </div>

      <dl className="mt-3 space-y-1 border-t border-line pt-2.5 text-xs">
        <Row label="Fills now" value={preview.filled ? `${preview.filled.toLocaleString()} at ${preview.avg!.toFixed(1)}¢` : ticket.type === "LIMIT" && ticket.tif === "GTC" ? "0, rests on book" : "0"} />
        {ticket.side === "BUY" ? (
          <>
            <Row label={ticket.type === "MARKET" ? "Est. cost" : "Max cost"} value={usd(cost)} />
            <Row label={`Payout if ${player.shortName} wins`} value={usd(payout)} />
            <Row
              label="Return"
              value={<span className="text-yes">{usd(payout - cost, { sign: true })} ({cost ? Math.round(((payout - cost) / cost) * 100) : 0}%)</span>}
            />
          </>
        ) : (
          <>
            <Row label={ticket.type === "MARKET" ? "Est. proceeds" : "Min proceeds"} value={usd(cost)} />
            <Row label="Avg cost of holding" value={pos && pos[ticket.outcome].shares ? `${(pos[ticket.outcome].cost / pos[ticket.outcome].shares).toFixed(1)}¢` : "–"} />
          </>
        )}
      </dl>

      {error && ticket.quantity > 0 && userId !== GUEST && <p className="mt-2 text-xs text-no">{error}</p>}

      {userId === GUEST ? (
        <Link href="/login" className="mt-3 flex h-11 w-full items-center justify-center rounded-[var(--radius-control)] bg-brand text-sm font-semibold text-on-brand hover:bg-brand-hover">
          Sign in to trade
        </Link>
      ) : (
      <button
        onClick={submit}
        disabled={!!error}
        className={cn(
          "mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius-control)] bg-brand text-sm font-semibold text-on-brand transition-colors hover:bg-brand-hover disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-ink-2",
        )}
      >
        <span className={cn("h-2 w-2 rounded-full", ticket.outcome === "YES" ? "bg-yes-fill" : "bg-no-fill")} aria-hidden />
        {ticket.side === "BUY" ? "Buy" : "Sell"} {ticket.quantity.toLocaleString()} {ticket.outcome}
        {ticket.type === "LIMIT" ? ` at ${ticket.price}¢` : " at market"}
      </button>
      )}
      <p className="mt-1.5 text-center text-[11px] text-ink-3">Simulated USDC. No real money moves.</p>
    </Panel>
  );
}

function newKey(): string {
  return `ui-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-2 text-[11px]">
        <span className="font-medium text-ink-2">{label}</span>
        {hint && <span className="text-ink-3">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Step({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} aria-label={label} className="h-full px-3 text-base text-ink-2 hover:text-ink">
      {children}
    </button>
  );
}

function QuickButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="rounded-[6px] border border-line bg-surface py-1 text-[11px] font-medium text-ink-2 hover:border-brand/40 hover:text-brand">
      {children}
    </button>
  );
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-right font-semibold">{value}</dd>
    </div>
  );
}
