"use client";
/** Set-by-set tennis scoreboard. Used in tables (compact) and in the terminal/intelligence (full). */
import type { Market } from "@/lib/engine";
import { isBreakPoint, pointLabel, pressure } from "@/lib/tennis/match";
import type { MatchState, Who } from "@/lib/tennis/types";
import { cn, relativeTime } from "@/lib/format";
import { Flag, LiveBadge, ServeDot } from "@/components/ui/primitives";
import { useNow } from "@/lib/hooks/use-now";

export function MatchStatusLine({ match, market }: { match: MatchState; market: Market }) {
  const now = useNow(10_000);
  if (market.status === "SETTLED") return <span className="text-[11px] font-semibold text-ink-2">Final</span>;
  if (match.status === "FINISHED") return <span className="text-[11px] font-semibold text-ink-2">Finished, awaiting settlement</span>;
  if (match.status === "LIVE") {
    const bp = isBreakPoint(match);
    const pr = pressure(match);
    const who = (w: Who) => (w === 0 ? market.playerA.shortName : market.playerB.shortName);
    return (
      <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <LiveBadge label={match.tiebreak ? "Live, tiebreak" : `Live, set ${match.sets.length}`} />
        {pr ? (
          <span className="rounded-[5px] bg-plum-soft px-1.5 py-0.5 text-[11px] font-semibold text-plum">
            {pr.kind}: {who(pr.who)}
          </span>
        ) : bp ? (
          <span className="rounded-[5px] bg-plum-soft px-1.5 py-0.5 text-[11px] font-semibold text-plum">
            Break point: {who((1 - match.server) as Who)}
          </span>
        ) : null}
      </span>
    );
  }
  return <span className="text-[11px] text-ink-2">Starts {relativeTime(match.startsAt, now)}</span>;
}

export function Scoreboard({
  market,
  match,
  size = "md",
  showRank = true,
}: {
  market: Market;
  match: MatchState;
  size?: "sm" | "md" | "lg";
  showRank?: boolean;
}) {
  const live = match.status === "LIVE";
  const done = match.status === "FINISHED";
  const maxSets = match.bestOf;
  const cols = Array.from({ length: maxSets }, (_, i) => match.sets[i]);
  const rows: { who: Who; p: Market["playerA"] }[] = [
    { who: 0, p: market.playerA },
    { who: 1, p: market.playerB },
  ];
  const nameCls = size === "lg" ? "text-base" : size === "md" ? "text-[13px]" : "text-xs";
  const cell = size === "lg" ? "w-7 text-base" : size === "md" ? "w-6 text-[13px]" : "w-5 text-xs";

  return (
    <table className="w-full border-collapse">
      <tbody>
        {rows.map(({ who, p }) => {
          const won = done && match.winner === who;
          const lost = done && match.winner !== who;
          return (
            <tr key={who} className={cn(lost && "text-ink-2")}>
              <td className="w-3 pr-1.5 align-middle">
                <ServeDot on={live && match.server === who} />
              </td>
              {size !== "sm" && (
                <td className="w-8 align-middle">
                  <Flag code={p.country} />
                </td>
              )}
              <td className={cn("width-semi max-w-0 truncate py-0.5 pr-2 font-semibold", size !== "sm" && "font-display font-medium", nameCls)}>
                {size === "sm" ? p.shortName : p.name}
                {showRank && p.rank > 0 && <span className="ml-1.5 text-[11px] font-normal text-ink-3">{p.rank}</span>}
                {won && <span className="ml-1.5 text-[11px] font-semibold text-yes">Won</span>}
              </td>
              {cols.map((s, i) => {
                const g = s?.games[who];
                const current = live && i === match.sets.length - 1;
                const wonSet = s && !current && s.games[who] > s.games[1 - who];
                return (
                  <td
                    key={i}
                    className={cn(
                      "text-center align-middle",
                      cell,
                      s === undefined && "text-line-strong",
                      wonSet ? "font-bold text-ink" : "text-ink-2",
                      current && "font-bold text-ink",
                    )}
                  >
                    {g ?? (match.status === "SCHEDULED" ? "" : "")}
                    {s?.tb && !current && s.games[who] < s.games[1 - who] && (
                      <sup className="ml-px text-[9px] text-ink-3">{s.tb[who]}</sup>
                    )}
                  </td>
                );
              })}
              {live && (
                <td className={cn("rounded-[5px] bg-brand-soft text-center align-middle font-bold text-brand-deep", size === "sm" ? "w-7 text-xs" : "w-9")}>
                  {pointLabel(match, who)}
                </td>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
