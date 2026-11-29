"use client";
/**
 * Order book for one contract. The engine keeps separate YES and NO books;
 * this view shows the selected contract's own orders, plus (optionally)
 * "implied" liquidity from the other book: a NO bid at 40¢ is tradable as a
 * YES ask at 60¢ (the two buyers mint a pair). Clicking a level loads it into
 * the order form.
 */
import { useMemo, useState } from "react";
import { depth, quote, restingIds, type ExchangeState, type Level, type Market, type Outcome, type Side } from "@/lib/engine";
import { cn, usd } from "@/lib/format";
import { Panel, Segmented } from "@/components/ui/primitives";
import { lastName } from "@/lib/view";

const LEVELS = 9;

export function OrderBook({
  state,
  market: m,
  view,
  onViewChange,
  activeUserId,
  onPick,
  className,
}: {
  state: ExchangeState;
  market: Market;
  view: Outcome;
  onViewChange: (o: Outcome) => void;
  activeUserId: string;
  onPick: (outcome: Outcome, side: Side, price: number, quantity?: number) => void;
  className?: string;
}) {
  const [implied, setImplied] = useState(true);
  const { asks, bids, spread, last, mine, native } = useMemo(() => {
    const q = quote(state, m, view);
    const mineMap = new Map<number, number>();
    for (const id of restingIds(m)) {
      const o = state.orders[id];
      if (o.userId !== activeUserId) continue;
      if (o.outcome !== view && !implied) continue;
      const p = o.outcome === view ? o.price : 100 - o.price;
      mineMap.set(p, (mineMap.get(p) ?? 0) + o.quantity - o.filled);
    }
    return {
      bids: depth(state, m, view, "bids", LEVELS, { implied }),
      asks: depth(state, m, view, "asks", LEVELS, { implied }),
      spread: implied ? q.spread : null,
      last: m.lastPrice === null ? null : view === "YES" ? m.lastPrice : 100 - m.lastPrice,
      mine: mineMap,
      native: { bids: m.books[view].bids.length, asks: m.books[view].asks.length },
    };
  }, [state, m, view, activeUserId, implied]);

  const cum = (ls: Level[]) => {
    let c = 0;
    return ls.map((l) => ({ ...l, cum: (c += l.quantity) }));
  };
  const askRows = cum(asks).reverse();
  const bidRows = cum(bids);
  const maxCum = Math.max(1, askRows[0]?.cum ?? 0, bidRows[bidRows.length - 1]?.cum ?? 0);
  const name = lastName(view === "YES" ? m.playerA.shortName : m.playerB.shortName);

  return (
    <Panel
      className={className}
      title="Order book"
      action={
        <Segmented<Outcome>
          size="sm"
          label="Book"
          value={view}
          onChange={onViewChange}
          options={[
            { value: "YES", label: `YES ${lastName(m.playerA.shortName)}` },
            { value: "NO", label: `NO ${lastName(m.playerB.shortName)}` },
          ]}
        />
      }
      bodyClassName="p-0"
    >
      <div className="flex items-center justify-between border-b border-line/60 px-3 py-1.5 text-[11px] text-ink-3">
        <span>
          {view} book: {native.bids} bids, {native.asks} asks
        </span>
        <label className="flex items-center gap-1.5" title="Include orders from the other contract's book that can trade against this one">
          <input type="checkbox" checked={implied} onChange={(e) => setImplied(e.target.checked)} className="accent-brand" />
          Implied from {view === "YES" ? "NO" : "YES"}
        </label>
      </div>
      <div className="grid grid-cols-[1fr_1fr_1fr] px-3 py-1.5 text-[11px] font-medium text-ink-3">
        <span title={`Price of ${name} contracts`}>Price</span>
        <span className="text-right">Contracts</span>
        <span className="text-right">Total</span>
      </div>
      {m.status !== "OPEN" ? (
        <p className="px-3 py-10 text-center text-xs text-ink-3">Trading is closed for this market.</p>
      ) : (
        <div className="text-xs">
          <div className="flex min-h-[198px] flex-col justify-end">
            {askRows.length === 0 && <p className="px-3 py-2 text-[11px] text-ink-3">No asks</p>}
            {askRows.map((l) => (
              <BookRow
                key={`a${l.price}`}
                level={l}
                tone="ask"
                width={l.cum / maxCum}
                mine={mine.get(l.price)}
                onClick={() => onPick(view, "BUY", l.price, l.cum)}
                label={`Buy ${name} at ${l.price} cents, up to ${l.cum} contracts`}
              />
            ))}
          </div>
          <div className="flex items-center justify-between border-y border-brand/15 bg-brand-soft/70 px-3 py-2 text-[11px]">
            <span className="font-display text-[15px] font-semibold text-brand-deep">Last {last === null ? "–" : `${last}¢`}</span>
            <span className="text-ink-2">Spread {spread === null ? "–" : `${spread}¢`}</span>
          </div>
          <div className="min-h-[198px]">
            {bidRows.map((l) => (
              <BookRow
                key={`b${l.price}`}
                level={l}
                tone="bid"
                width={l.cum / maxCum}
                mine={mine.get(l.price)}
                onClick={() => onPick(view, "SELL", l.price, l.cum)}
                label={`Sell ${name} at ${l.price} cents, up to ${l.cum} contracts`}
              />
            ))}
            {bidRows.length === 0 && <p className="px-3 py-2 text-[11px] text-ink-3">No bids</p>}
          </div>
        </div>
      )}
    </Panel>
  );
}

function BookRow({
  level,
  tone,
  width,
  mine,
  onClick,
  label,
}: {
  level: Level & { cum: number };
  tone: "bid" | "ask";
  width: number;
  mine?: number;
  onClick: () => void;
  label: string;
}) {
  const allImplied = level.implied === level.quantity;
  const title = [
    level.implied ? `${level.implied.toLocaleString()} implied from the other book` : null,
    mine ? `Your orders here: ${mine.toLocaleString()}` : null,
  ]
    .filter(Boolean)
    .join(". ");
  return (
    <button
      onClick={onClick}
      aria-label={label}
      title={title || undefined}
      className="group relative grid h-[23px] w-full grid-cols-[1fr_1fr_1fr] items-center px-3 text-left hover:bg-hover"
    >
      <span aria-hidden className={cn("absolute inset-y-px right-0 rounded-l-[3px] transition-[width] duration-300", tone === "bid" ? "bg-yes-fill/20" : "bg-no-fill/18")} style={{ width: `${Math.max(1.5, width * 100)}%` }} />
      <span className={cn("relative font-semibold", tone === "bid" ? "text-yes" : "text-no", allImplied && "opacity-70")}>
        {level.price}¢{mine ? <span className="ml-1.5 inline-block size-1.5 rounded-full bg-brand align-middle" /> : null}
      </span>
      <span className="relative text-right">
        {level.quantity.toLocaleString()}
        {level.implied > 0 && <span className="ml-1 text-[9px] text-ink-3">{allImplied ? "imp" : "+imp"}</span>}
      </span>
      <span className="relative text-right text-ink-2">{usd(level.price * level.quantity, { compact: true })}</span>
    </button>
  );
}
