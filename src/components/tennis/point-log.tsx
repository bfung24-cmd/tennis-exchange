"use client";
import type { Market } from "@/lib/engine";
import type { MatchState, PointKind } from "@/lib/tennis/types";
import { cn } from "@/lib/format";
import { lastName } from "@/lib/view";
import { EmptyState } from "@/components/ui/primitives";

/** How the point was won, phrased from the point winner's side. */
function describe(kind: PointKind, loser: string): string {
  switch (kind) {
    case "ACE":
      return "ace";
    case "SERVICE_WINNER":
      return "service winner";
    case "WINNER":
      return "winner";
    case "DOUBLE_FAULT":
      return `double fault by ${loser}`;
    case "FORCED_ERROR":
      return `forced error by ${loser}`;
    case "UNFORCED_ERROR":
      return `unforced error by ${loser}`;
  }
}

export function PointLog({ market, match, limit = 14 }: { market: Market; match: MatchState; limit?: number }) {
  if (match.log.length === 0) return <EmptyState>Point-by-point appears once the match starts.</EmptyState>;
  const name = (w: 0 | 1) => lastName(w === 0 ? market.playerA.shortName : market.playerB.shortName);
  return (
    <ol className="text-xs">
      {match.log.slice(0, limit).map((e) => {
        const major = e.tag && ["Break", "Match"].includes(e.tag.split(" ")[0]) || e.tag?.startsWith("Set");
        return (
          <li key={e.n} className="grid grid-cols-[2.25rem_1fr_auto] items-baseline gap-2 border-b border-line/50 py-1 last:border-0">
            <span className="text-[11px] text-ink-3">#{e.n}</span>
            <span className="min-w-0 truncate">
              <span className={e.winner === 0 ? "text-yes" : "text-no"}>{name(e.winner)}</span>
              <span className="text-ink-2">
                {e.server === e.winner ? " holds the point: " : " wins on return: "}
                {describe(e.kind, name((1 - e.winner) as 0 | 1))}
              </span>
              {e.tag && (
                <span className={cn("ml-2 rounded-[5px] px-1 py-px text-[10px] font-semibold", major ? "bg-plum-soft text-plum" : "bg-hover text-ink-2")}>
                  {e.tag}
                </span>
              )}
            </span>
            <span className="text-[11px] whitespace-nowrap text-ink-2">{e.score}</span>
          </li>
        );
      })}
    </ol>
  );
}
