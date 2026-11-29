"use client";
/** Side-by-side match statistics with proportion bars. */
import type { MatchState, PlayerMatchStats } from "@/lib/tennis/types";
import { cn } from "@/lib/format";

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

interface StatDef {
  label: string;
  value: (s: PlayerMatchStats) => number;
  text: (s: PlayerMatchStats) => string;
  /** Lower is better (e.g. double faults). */
  invert?: boolean;
}

export const STAT_DEFS: StatDef[] = [
  { label: "Aces", value: (s) => s.aces, text: (s) => String(s.aces) },
  { label: "Double faults", value: (s) => s.doubleFaults, text: (s) => String(s.doubleFaults), invert: true },
  { label: "1st serve in", value: (s) => pct(s.firstServesIn, s.servePoints), text: (s) => `${pct(s.firstServesIn, s.servePoints)}%` },
  { label: "1st serve points won", value: (s) => pct(s.firstServePointsWon, s.firstServesIn), text: (s) => `${pct(s.firstServePointsWon, s.firstServesIn)}%` },
  { label: "2nd serve points won", value: (s) => pct(s.secondServePointsWon, s.secondServePoints), text: (s) => `${pct(s.secondServePointsWon, s.secondServePoints)}%` },
  { label: "Break points won", value: (s) => s.breakPointsConverted, text: (s) => `${s.breakPointsConverted}/${s.breakPointChances}` },
  { label: "Break points saved", value: (s) => pct(s.breakPointsSaved, s.breakPointsFaced), text: (s) => `${s.breakPointsSaved}/${s.breakPointsFaced}` },
  { label: "Service games held", value: (s) => pct(s.serviceGamesHeld, s.serviceGames), text: (s) => `${s.serviceGamesHeld}/${s.serviceGames}` },
  { label: "Winners", value: (s) => s.winners, text: (s) => String(s.winners) },
  { label: "Unforced errors", value: (s) => s.unforcedErrors, text: (s) => String(s.unforcedErrors), invert: true },
  { label: "Total points won", value: (s) => s.totalPointsWon, text: (s) => String(s.totalPointsWon) },
];

export function MatchStats({ match, defs = STAT_DEFS, compact = false }: { match: MatchState; defs?: StatDef[]; compact?: boolean }) {
  const [a, b] = match.stats;
  return (
    <div className={cn(compact ? "space-y-1.5" : "space-y-2.5")}>
      {defs.map((d) => {
        const va = d.value(a);
        const vb = d.value(b);
        const total = va + vb;
        const fa = total ? va / total : 0.5;
        const aBetter = d.invert ? va < vb : va > vb;
        const bBetter = d.invert ? vb < va : vb > va;
        return (
          <div key={d.label}>
            <div className="flex items-baseline justify-between text-xs">
              <span className={cn("font-semibold", aBetter ? "text-ink" : "text-ink-2")}>{d.text(a)}</span>
              <span className="text-[11px] text-ink-3">{d.label}</span>
              <span className={cn("font-semibold", bBetter ? "text-ink" : "text-ink-2")}>{d.text(b)}</span>
            </div>
            {!compact && (
              <div className="mt-1.5 flex h-1.5 gap-1" aria-hidden>
                <div className="flex flex-1 justify-end overflow-hidden rounded-l-sm bg-sunk">
                  <div className={cn("h-full", aBetter ? "bg-yes-fill" : "bg-line-strong")} style={{ width: `${fa * 100}%` }} />
                </div>
                <div className="flex-1 overflow-hidden rounded-r-sm bg-sunk">
                  <div className={cn("h-full", bBetter ? "bg-no-fill" : "bg-line-strong")} style={{ width: `${(1 - fa) * 100}%` }} />
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
