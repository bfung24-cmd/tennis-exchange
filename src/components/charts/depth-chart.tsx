"use client";
/**
 * Market depth: cumulative shares available at or better than each price,
 * bids (green) left of the spread and asks (red) right of it.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { depth, quote, type ExchangeState, type Market, type Outcome } from "@/lib/engine";

const MIN_H = 260;
const PAD = { l: 4, r: 4, t: 10, b: 22 };

export function DepthChart({
  state,
  market,
  outcome,
  playerName,
  fill = false,
}: {
  state: ExchangeState;
  market: Market;
  outcome: Outcome;
  playerName: string;
  fill?: boolean;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [boxH, setBoxH] = useState(0);
  const H = fill ? Math.max(MIN_H, boxH) : MIN_H;
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => {
      setW(Math.max(240, Math.floor(e.contentRect.width)));
      setBoxH(Math.floor(e.contentRect.height));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const geo = useMemo(() => {
    // Effective depth for this contract: its own book plus implied orders from the other one.
    const bids = depth(state, market, outcome, "bids", 60);
    const asks = depth(state, market, outcome, "asks", 60);
    if (!bids.length && !asks.length) return null;
    const q = quote(state, market, outcome);
    const last = market.lastPrice === null ? null : outcome === "YES" ? market.lastPrice : 100 - market.lastPrice;
    const mid = q.mid ?? last ?? 50;
    const span = 22;
    const lo = Math.max(0, Math.floor(mid - span));
    const hi = Math.min(100, Math.ceil(mid + span));
    const cum = (ls: typeof bids) => {
      let c = 0;
      return ls.filter((l) => l.price >= lo && l.price <= hi).map((l) => ({ price: l.price, cum: (c += l.quantity) }));
    };
    const cb = cum(bids);
    const ca = cum(asks);
    const maxQ = Math.max(1, cb[cb.length - 1]?.cum ?? 0, ca[ca.length - 1]?.cum ?? 0);
    const iw = w - PAD.l - PAD.r;
    const ih = H - PAD.t - PAD.b;
    const x = (p: number) => PAD.l + ((p - lo) / (hi - lo)) * iw;
    const y = (v: number) => PAD.t + (1 - v / maxQ) * ih;
    // Bids step down to the left from the best bid; asks step up to the right.
    let bd = "";
    if (cb.length) {
      bd = `M${x(cb[0].price)},${y(0)}V${y(cb[0].cum)}`;
      for (let i = 1; i < cb.length; i++) bd += `H${x(cb[i].price)}V${y(cb[i].cum)}`;
      bd += `H${x(lo)}`;
    }
    let ad = "";
    if (ca.length) {
      ad = `M${x(ca[0].price)},${y(0)}V${y(ca[0].cum)}`;
      for (let i = 1; i < ca.length; i++) ad += `H${x(ca[i].price)}V${y(ca[i].cum)}`;
      ad += `H${x(hi)}`;
    }
    const xt: number[] = [];
    for (let v = Math.ceil(lo / 5) * 5; v <= hi; v += 5) xt.push(v);
    return { x, y, bd, ad, lo, hi, iw, cb, ca, maxQ, mid, xt };
  }, [state, market, outcome, w, H]);

  const hoverInfo = useMemo(() => {
    if (!geo || hover === null) return null;
    const p = Math.round(hover);
    if (p <= geo.mid) {
      const lvl = geo.cb.filter((l) => l.price >= p).pop();
      return { p, side: "Bids at or above", qty: lvl?.cum ?? 0 };
    }
    const lvl = geo.ca.filter((l) => l.price <= p).pop();
    return { p, side: "Asks at or below", qty: lvl?.cum ?? 0 };
  }, [geo, hover]);

  return (
    <div ref={wrap} className={`relative w-full min-w-0 overflow-hidden ${fill ? "h-full" : ""}`}>
      {!geo ? (
        <p className="flex items-center justify-center text-xs text-ink-3" style={{ height: H }}>
          The book is empty.
        </p>
      ) : (
        <>
          <svg
            width={w}
            height={H}
            role="img"
            aria-label={`Market depth for ${playerName} shares`}
            className="block touch-none select-none"
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const f = (e.clientX - r.left - PAD.l) / geo.iw;
              setHover(geo.lo + Math.min(1, Math.max(0, f)) * (geo.hi - geo.lo));
            }}
            onPointerLeave={() => setHover(null)}
          >
            {[0.25, 0.5, 0.75, 1].map((f) => (
              <line key={f} x1={PAD.l} x2={w - PAD.r} y1={geo.y(geo.maxQ * f)} y2={geo.y(geo.maxQ * f)} stroke="var(--color-line)" />
            ))}
            <path d={geo.bd + `V${geo.y(0)}Z`} fill="var(--color-yes-fill)" opacity={0.16} />
            <path d={geo.bd} fill="none" stroke="var(--color-yes)" strokeWidth={2} />
            <path d={geo.ad + `V${geo.y(0)}Z`} fill="var(--color-no-fill)" opacity={0.14} />
            <path d={geo.ad} fill="none" stroke="var(--color-no)" strokeWidth={2} />
            <line x1={geo.x(geo.mid)} x2={geo.x(geo.mid)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink-2)" strokeDasharray="2 3" />
            {geo.xt.map((v, i) => (
              <text key={v} x={geo.x(v)} y={H - 6} fontSize={10} fill="var(--color-ink-3)" textAnchor={i === 0 ? "start" : i === geo.xt.length - 1 ? "end" : "middle"}>
                {v}¢
              </text>
            ))}
            <text x={PAD.l + 4} y={PAD.t + 10} fontSize={10} fill="var(--color-ink-3)">
              {geo.maxQ.toLocaleString()} shares
            </text>
            {hover !== null && <line x1={geo.x(hover)} x2={geo.x(hover)} y1={PAD.t} y2={H - PAD.b} stroke="var(--color-ink-2)" />}
          </svg>
          {hoverInfo && (
            <div
              className="pointer-events-none absolute top-2 rounded-[6px] border border-line bg-surface px-2.5 py-1.5 text-[11px] shadow-[var(--shadow-lift)]"
              style={{ left: Math.min(Math.max(geo.x(hover!) + 8, 0), w - 170) }}
            >
              <div className="font-semibold">{hoverInfo.p}¢ {playerName}</div>
              <div className="text-ink-2">
                {hoverInfo.side}: {hoverInfo.qty.toLocaleString()} shares
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
