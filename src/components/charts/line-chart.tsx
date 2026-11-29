"use client";
/**
 * Time-series chart, hand-rolled SVG. One shared y-axis (percent / cents),
 * step or linear series, recessive grid, crosshair + tooltip, legend for 2+ series.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { clockTime } from "@/lib/format";

export interface Series {
  id: string;
  label: string;
  color: string;
  points: { t: number; p: number }[];
  step?: boolean;
  dashed?: boolean;
  area?: boolean;
}

const PAD = { l: 4, r: 40, t: 10, b: 22 };

export function LineChart({
  series,
  height: heightProp = 260,
  fill = false,
  yMin,
  yMax,
  unit = "¢",
  ariaLabel,
}: {
  series: Series[];
  height?: number;
  /** Grow to the container's height (min `height`). */
  fill?: boolean;
  yMin?: number;
  yMax?: number;
  unit?: string;
  ariaLabel: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  const [boxH, setBoxH] = useState(0);
  const [hoverT, setHoverT] = useState<number | null>(null);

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
  const legendH = series.length > 1 ? 22 : 0;
  const height = fill ? Math.max(heightProp, boxH - legendH) : heightProp;

  const geo = useMemo(() => {
    const all = series.flatMap((s) => s.points);
    if (all.length < 2) return null;
    const t0 = Math.min(...all.map((p) => p.t));
    const t1 = Math.max(...all.map((p) => p.t));
    let lo = yMin ?? Math.min(...all.map((p) => p.p));
    let hi = yMax ?? Math.max(...all.map((p) => p.p));
    if (yMin === undefined || yMax === undefined) {
      const span = Math.max(16, hi - lo + 6);
      const mid = (hi + lo) / 2;
      lo = Math.max(0, Math.floor((mid - span / 2) / 5) * 5);
      hi = Math.min(100, Math.ceil((mid + span / 2) / 5) * 5);
    }
    const iw = w - PAD.l - PAD.r;
    const ih = height - PAD.t - PAD.b;
    const x = (t: number) => PAD.l + ((t - t0) / Math.max(1, t1 - t0)) * iw;
    const y = (p: number) => PAD.t + (1 - (p - lo) / Math.max(1, hi - lo)) * ih;
    const paths = series.map((s) => {
      if (s.points.length === 0) return { s, d: "", area: "" };
      let d = `M${x(s.points[0].t)},${y(s.points[0].p)}`;
      for (let i = 1; i < s.points.length; i++) {
        const pt = s.points[i];
        d += s.step ? `H${x(pt.t)}V${y(pt.p)}` : `L${x(pt.t)},${y(pt.p)}`;
      }
      const last = s.points[s.points.length - 1];
      const area = s.area ? `${d}V${y(lo)}H${x(s.points[0].t)}Z` : "";
      return { s, d, area, last };
    });
    const step = hi - lo > 50 ? 25 : hi - lo > 24 ? 10 : 5;
    const ticks: number[] = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
    const times = [0, 0.25, 0.5, 0.75, 1].map((f) => t0 + f * (t1 - t0));
    return { x, y, paths, ticks, times, t0, t1, iw };
  }, [series, w, height, yMin, yMax]);

  const at = (s: Series, t: number) => {
    let v: { t: number; p: number } | null = null;
    for (const p of s.points) {
      if (p.t <= t) v = p;
      else break;
    }
    return v;
  };

  return (
    <div ref={wrap} className={`relative w-full min-w-0 overflow-hidden ${fill ? "h-full" : ""}`}>
      {series.length > 1 && (
        <div className="flex h-[22px] flex-wrap gap-4 text-[11px] text-ink-2">
          {series.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1.5">
              <svg width="14" height="6" aria-hidden>
                <line x1="0" x2="14" y1="3" y2="3" stroke={s.color} strokeWidth="2" strokeDasharray={s.dashed ? "3 2" : undefined} />
              </svg>
              {s.label}
            </span>
          ))}
        </div>
      )}
      {!geo ? (
        <p className="flex items-center justify-center text-xs text-ink-3" style={{ height }}>
          Not enough data yet.
        </p>
      ) : (
        <>
          <svg
            width={w}
            height={height}
            role="img"
            aria-label={ariaLabel}
            className="block touch-none select-none"
            onPointerMove={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const f = (e.clientX - r.left - PAD.l) / geo.iw;
              setHoverT(geo.t0 + Math.min(1, Math.max(0, f)) * (geo.t1 - geo.t0));
            }}
            onPointerLeave={() => setHoverT(null)}
          >
            {geo.ticks.map((v) => (
              <g key={v}>
                <line x1={PAD.l} x2={w - PAD.r} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--color-line)" />
                <text x={w - PAD.r + 6} y={geo.y(v) + 3.5} fontSize={10} fill="var(--color-ink-3)">
                  {v}
                  {unit}
                </text>
              </g>
            ))}
            {geo.times.map((t, i) => (
              <text
                key={i}
                x={geo.x(t)}
                y={height - 6}
                fontSize={10}
                fill="var(--color-ink-3)"
                textAnchor={i === 0 ? "start" : i === geo.times.length - 1 ? "end" : "middle"}
                className={i % 2 ? "hidden sm:inline" : undefined}
              >
                {clockTime(t)}
              </text>
            ))}
            {geo.paths.map(({ s, area }) => area && <path key={`${s.id}a`} d={area} fill={s.color} opacity={0.06} />)}
            {geo.paths.map(({ s, d }) => (
              <path
                key={s.id}
                d={d}
                fill="none"
                stroke={s.color}
                strokeWidth={s.dashed ? 1.5 : 2}
                strokeDasharray={s.dashed ? "4 3" : undefined}
                strokeLinejoin="round"
              />
            ))}
            {/* Last-value tags on the right axis */}
            {geo.paths.map(
              ({ s, last }) =>
                last && (
                  <g key={`${s.id}l`}>
                    <rect x={w - PAD.r + 2} y={geo.y(last.p) - 8} width={PAD.r - 4} height={16} rx={4} fill={s.color} />
                    <text x={w - PAD.r + 6} y={geo.y(last.p) + 3.5} fontSize={10} fontWeight={700} fill={s.color.includes("gold") ? "var(--color-ink)" : "var(--color-surface)"}>
                      {Math.round(last.p)}
                      {unit}
                    </text>
                  </g>
                ),
            )}
            {hoverT !== null && (
              <g>
                <line x1={geo.x(hoverT)} x2={geo.x(hoverT)} y1={PAD.t} y2={height - PAD.b} stroke="var(--color-ink-2)" strokeDasharray="2 3" />
                {series.map((s) => {
                  const v = at(s, hoverT);
                  return v ? <circle key={s.id} cx={geo.x(hoverT)} cy={geo.y(v.p)} r={4} fill={s.color} stroke="var(--color-surface)" strokeWidth={2} /> : null;
                })}
              </g>
            )}
          </svg>
          {hoverT !== null && (
            <div
              className="pointer-events-none absolute rounded-[6px] border border-line bg-surface px-2.5 py-1.5 text-[11px] shadow-[var(--shadow-lift)]"
              style={{ left: Math.min(Math.max(geo.x(hoverT) + 8, 0), w - 150), top: series.length > 1 ? 22 : 4 }}
            >
              <div className="text-ink-3">{clockTime(hoverT)}</div>
              {series.map((s) => {
                const v = at(s, hoverT);
                return (
                  <div key={s.id} className="flex justify-between gap-3">
                    <span className="text-ink-2">{s.label}</span>
                    <span className="font-semibold">{v ? `${v.p.toFixed(s.step ? 0 : 1)}${unit}` : "–"}</span>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
