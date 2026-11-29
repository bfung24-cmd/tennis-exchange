"use client";
import { useMemo, useState } from "react";
import { displayPrice, type ExchangeState, type Market } from "@/lib/engine";
import type { MatchState } from "@/lib/tennis/types";
import { lastName } from "@/lib/view";
import { useNow } from "@/lib/hooks/use-now";
import { LineChart, type Series } from "@/components/charts/line-chart";
import { DepthChart } from "@/components/charts/depth-chart";
import { Panel, Segmented, Tabs } from "@/components/ui/primitives";

type View = "PRICE" | "DEPTH";
type Range = "1H" | "6H" | "ALL";
const RANGE_MS: Record<Range, number> = { "1H": 3600_000, "6H": 6 * 3600_000, ALL: Infinity };

export function ChartPanel({ state, market: m, match, className }: { state: ExchangeState; market: Market; match: MatchState; className?: string }) {
  const [view, setView] = useState<View>("PRICE");
  const [range, setRange] = useState<Range>(match.status === "LIVE" ? "1H" : "ALL");
  const [side, setSide] = useState<"A" | "B">("A");
  const now = useNow(1000);
  const nameA = lastName(m.playerA.shortName);
  const nameB = lastName(m.playerB.shortName);
  const current = displayPrice(state, m);

  const series = useMemo<Series[]>(() => {
    const end = m.status === "SETTLED" ? m.resolution!.settledAt : now;
    const start = end - RANGE_MS[range];
    const flip = (p: number) => (side === "A" ? p : 100 - p);
    const price = m.history.filter((h) => h.t >= start).map((h) => ({ t: h.t, p: flip(h.p) }));
    if (m.status === "OPEN") price.push({ t: end, p: Math.round(flip(current)) });
    const out: Series[] = [{ id: "price", label: "Market price", color: "var(--color-brand)", points: price, step: true, area: true }];
    if (match.probHistory.length > 1) {
      const model = match.probHistory.filter((h) => h.t >= start).map((h) => ({ t: h.t, p: flip(h.p) }));
      if (model.length > 1) out.push({ id: "model", label: "Live model", color: "var(--color-gold)", points: model, dashed: true });
    }
    return out;
  }, [m.history, m.status, m.resolution, match.probHistory, range, side, current, now]);

  return (
    <Panel
      className={className}
      title={
        <Tabs<View>
          label="Chart"
          value={view}
          onChange={setView}
          options={[
            { value: "PRICE", label: "Price history" },
            { value: "DEPTH", label: "Market depth" },
          ]}
        />
      }
      action={
        <div className="flex gap-1.5">
          <Segmented
            size="sm"
            label="Contract"
            value={side}
            onChange={setSide}
            options={[
              { value: "A", label: nameA },
              { value: "B", label: nameB },
            ]}
          />
          {view === "PRICE" && (
            <Segmented<Range>
              size="sm"
              label="Range"
              value={range}
              onChange={setRange}
              options={[
                { value: "1H", label: "1h" },
                { value: "6H", label: "6h" },
                { value: "ALL", label: "All" },
              ]}
            />
          )}
        </div>
      }
    >
      {view === "PRICE" ? (
        <LineChart
          series={series}
          height={262}
          fill
          ariaLabel={`${side === "A" ? nameA : nameB} contract price over time`}
        />
      ) : (
        <DepthChart state={state} market={m} outcome={side === "A" ? "YES" : "NO"} playerName={side === "A" ? nameA : nameB} fill />
      )}
    </Panel>
  );
}
