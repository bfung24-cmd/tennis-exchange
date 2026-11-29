"use client";
/** Compact tennis intelligence inside the terminal. */
import Link from "next/link";
import { useState } from "react";
import type { Market } from "@/lib/engine";
import type { MatchState } from "@/lib/tennis/types";
import { matchIntel } from "@/lib/tennis/intel";
import { liveWinProb } from "@/lib/tennis/model";
import { lastName } from "@/lib/view";
import { MatchStats, STAT_DEFS } from "@/components/tennis/match-stats";
import { PointLog } from "@/components/tennis/point-log";
import { Panel, Tabs } from "@/components/ui/primitives";

type Tab = "STATS" | "POINTS" | "H2H";
const KEY_STATS = STAT_DEFS.filter((d) =>
  ["Aces", "Double faults", "1st serve in", "1st serve points won", "Break points won", "Total points won"].includes(d.label),
);

export function LiveMatchPanel({ market: m, match, className }: { market: Market; match: MatchState; className?: string }) {
  const [tab, setTab] = useState<Tab>(match.status === "SCHEDULED" ? "H2H" : "STATS");
  const intel = matchIntel(m);
  const a = lastName(m.playerA.shortName);
  const b = lastName(m.playerB.shortName);
  const model = liveWinProb(match) * 100;

  return (
    <Panel
      className={className}
      title={
        <Tabs<Tab>
          label="Match data"
          value={tab}
          onChange={setTab}
          options={[
            { value: "STATS", label: "Match stats" },
            { value: "POINTS", label: "Point by point" },
            { value: "H2H", label: "Head-to-head" },
          ]}
        />
      }
      action={
        <Link href={`/intelligence/${m.id}`} className="text-xs font-semibold text-brand hover:underline">
          Full intelligence
        </Link>
      }
    >
      <div className="mb-2 flex items-center justify-between text-[11px]">
        <span className="font-semibold text-yes">{a}</span>
        <span className="text-ink-3">
          Model win probability {model.toFixed(0)}% / {(100 - model).toFixed(0)}%
        </span>
        <span className="font-semibold text-no">{b}</span>
      </div>
      <div className="mb-3 flex h-1.5 overflow-hidden rounded-full" aria-hidden>
        <div className="bg-yes-fill" style={{ width: `${model}%` }} />
        <div className="ml-0.5 flex-1 bg-no-fill" />
      </div>

      {tab === "STATS" &&
        (match.status === "SCHEDULED" ? (
          <p className="text-xs text-ink-2">Live stats begin with the first point.</p>
        ) : (
          <>
            <MatchStats match={match} defs={KEY_STATS} compact />
            <div className="mt-3 border-t border-line pt-2">
              <div className="mb-1 text-[11px] text-ink-3">Latest points</div>
              <PointLog market={m} match={match} limit={5} />
            </div>
          </>
        ))}
      {tab === "POINTS" && <PointLog market={m} match={match} limit={8} />}
      {tab === "H2H" && (
        <div className="space-y-2 text-xs">
          <div className="flex items-baseline justify-between">
            <span className="font-display text-2xl font-medium">{intel.h2h.aWins}</span>
            <span className="text-[11px] text-ink-3">Head-to-head wins</span>
            <span className="font-display text-2xl font-medium">{intel.h2h.bWins}</span>
          </div>
          {[
            ["Ranking", `#${m.playerA.rank}`, `#${m.playerB.rank}`],
            ["Ranking points", intel.a.points.toLocaleString(), intel.b.points.toLocaleString()],
            ["Season W-L", `${intel.a.season.won}-${intel.a.season.lost}`, `${intel.b.season.won}-${intel.b.season.lost}`],
            ["Hard court W-L", `${intel.a.season.hardWon}-${intel.a.season.hardLost}`, `${intel.b.season.hardWon}-${intel.b.season.hardLost}`],
            ["Last 5", intel.a.form.join(" "), intel.b.form.join(" ")],
          ].map(([label, x, y]) => (
            <div key={label} className="flex justify-between">
              <span className="font-semibold">{x}</span>
              <span className="text-[11px] text-ink-3">{label}</span>
              <span className="font-semibold">{y}</span>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
