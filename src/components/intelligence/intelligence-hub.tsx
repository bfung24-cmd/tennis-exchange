"use client";
/** Scores hub: every match with its live scoreboard and key numbers. */
import Link from "next/link";
import { useMemo, useState } from "react";
import { useExchangeState, useTennisState } from "@/lib/store/exchange-store";
import { liveWinProb } from "@/lib/tennis/model";
import { marketRow, type Phase } from "@/lib/view";
import { MatchStatusLine, Scoreboard } from "@/components/tennis/scoreboard";
import { PageHeader, Segmented, StatusChip, SurfaceChip, TournamentBadge } from "@/components/ui/primitives";
import { phaseStatus } from "@/components/markets/match-card";
import { TOURNAMENTS } from "@/lib/data/fixtures";

type Filter = "ALL" | "LIVE" | "UPCOMING" | "FINISHED";

export function IntelligenceHub() {
  const ex = useExchangeState();
  const tennis = useTennisState();
  const [filter, setFilter] = useState<Filter>("ALL");
  const rows = useMemo(() => ex.marketOrder.map((id) => marketRow(ex, tennis, id)), [ex, tennis]);
  const order: Phase[] = ["LIVE", "UPCOMING", "FINISHED", "SETTLED"];
  const shown = rows
    .filter((r) => filter === "ALL" || (filter === "FINISHED" ? r.phase === "FINISHED" || r.phase === "SETTLED" : r.phase === filter))
    .sort((a, b) => order.indexOf(a.phase) - order.indexOf(b.phase) || a.market.match.startsAt - b.market.match.startsAt);

  return (
    <div className="px-4 py-8 md:px-8 md:py-10">
      <PageHeader
        title="Intelligence"
        aside={
        <Segmented<Filter>
          label="Matches"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "ALL", label: "All" },
            { value: "LIVE", label: "Live" },
            { value: "UPCOMING", label: "Upcoming" },
            { value: "FINISHED", label: "Finished" },
          ]}
        />
        }
      >
        Live scores, serve and return statistics, head-to-heads and the model behind fair value. Simulated data.
      </PageHeader>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((r) => {
          const m = r.market;
          const match = r.match!;
          const p = liveWinProb(match) * 100;
          const st = match.stats;
          return (
            <Link
              key={m.id}
              href={`/intelligence/${m.id}`}
              className="block rounded-[var(--radius-card)] border border-line bg-surface transition-[border-color,box-shadow] hover:border-line-strong hover:shadow-[var(--shadow-lift)]"
            >
              <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
                <TournamentBadge name={m.match.tournament} category={TOURNAMENTS[m.match.tournament]?.category} />
                <StatusChip status={phaseStatus(r)} />
              </div>
              <div className="px-4 pt-3 pb-4">
              <div className="mb-2 flex items-center justify-between text-[11px] text-ink-2">
                <span>
                  {m.match.tour} {m.match.round}
                </span>
                <SurfaceChip surface={m.match.surface} />
              </div>
              <Scoreboard market={m} match={match} size="md" />
              <div className="mt-2">
                <MatchStatusLine market={m} match={match} />
              </div>
              <div className="mt-4 grid grid-cols-4 gap-2 border-t border-line pt-3 text-[11px]">
                <Mini label="Model" value={`${p.toFixed(0)}%`} />
                <Mini label="Market" value={`${Math.round(r.price)}¢`} />
                <Mini label="Aces" value={match.status === "SCHEDULED" ? "–" : `${st[0].aces}-${st[1].aces}`} />
                <Mini label="Breaks" value={match.status === "SCHEDULED" ? "–" : `${st[0].breakPointsConverted}-${st[1].breakPointsConverted}`} />
              </div>
              </div>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function Mini({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-ink-3">{label}</div>
      <div className="mt-0.5 text-[13px] font-semibold">{value}</div>
    </div>
  );
}
