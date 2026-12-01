"use client";
/** Full tennis intelligence for one match. */
import Link from "next/link";
import { useMemo } from "react";
import { displayPrice } from "@/lib/engine";
import { useExchangeState, useTennisState } from "@/lib/store/exchange-store";
import { matchIntel } from "@/lib/tennis/intel";
import { liveWinProb } from "@/lib/tennis/model";
import { isBreakPoint } from "@/lib/tennis/match";
import type { MatchState, PlayerProfile } from "@/lib/tennis/types";
import type { Market, Player } from "@/lib/engine";
import { cn, usd } from "@/lib/format";
import { lastName, rankLabel } from "@/lib/view";
import { WatchLiveLink } from "@/components/tennis/watch-live";
import { useNow } from "@/lib/hooks/use-now";
import { LineChart } from "@/components/charts/line-chart";
import { MatchStats } from "@/components/tennis/match-stats";
import { PointLog } from "@/components/tennis/point-log";
import { MatchStatusLine, Scoreboard } from "@/components/tennis/scoreboard";
import { buttonClass, Metric, Panel, PlayerMedallion, SurfaceChip, TournamentBadge } from "@/components/ui/primitives";

export function MatchIntelligence({ id }: { id: string }) {
  const ex = useExchangeState();
  const tennis = useTennisState();
  const m = ex.markets[id];
  const match = tennis[id];
  if (!m || !match) {
    return (
      <div className="px-4 py-16 text-center text-ink-2">
        Match not found. <Link href="/intelligence" className="text-brand">All matches</Link>
      </div>
    );
  }
  return <Detail market={m} match={match} price={displayPrice(ex, m)} />;
}

function Detail({ market: m, match, price }: { market: Market; match: MatchState; price: number }) {
  const intel = matchIntel(m);
  const real = match.source === "feed";
  const now = useNow(1000);
  const model = liveWinProb(match) * 100;
  const a = lastName(m.playerA.shortName);
  const b = lastName(m.playerB.shortName);

  const series = useMemo(() => {
    const start = match.startedAt ?? now - 6 * 3600_000;
    const mkt = m.history.filter((h) => h.t >= start - 60_000).map((h) => ({ t: h.t, p: h.p }));
    if (m.status === "OPEN") mkt.push({ t: now, p: Math.round(price) });
    return [
      { id: "model", label: `Model: ${a} win probability`, color: "var(--color-gold)", points: match.probHistory, dashed: true },
      { id: "market", label: `Market: ${a} YES price`, color: "var(--color-brand)", points: mkt, step: true },
    ];
  }, [m.history, m.status, match.probHistory, match.startedAt, now, price, a]);

  const duration = match.startedAt ? Math.round(((match.finishedAt ?? now) - match.startedAt) / 60_000) : null;
  const bp = isBreakPoint(match);

  return (
    <div className="space-y-4 px-3 py-6 md:px-6 md:py-8">
      <div className="text-xs text-ink-2">
        <Link href="/intelligence" className="hover:text-brand">
          Intelligence
        </Link>
        <span className="px-1.5 text-ink-3">/</span>
        <span className="text-ink">
          {m.playerA.shortName} v {m.playerB.shortName}
        </span>
      </div>
      <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="space-y-3">
          <h1 className="font-display text-[30px] leading-tight font-medium md:text-[40px]">
            {m.playerA.name} <span className="text-ink-3">v</span> {m.playerB.name}
          </h1>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-ink-2">
            <TournamentBadge name={m.match.tournament} category={intel?.tournament?.category ?? (real ? "ITF World Tennis Tour" : undefined)} />
            <span>
              {m.match.tour} {m.match.round}, {m.match.court}
            </span>
            <SurfaceChip surface={m.match.surface} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <WatchLiveLink market={m} className="text-sm text-plum" />
          <Link href={`/markets/${m.id}`} className={buttonClass("primary", "md")}>
            Trade this match
          </Link>
        </div>
      </header>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Panel title="Live score">
          <Scoreboard market={m} match={match} size="lg" />
          <div className="mt-2">
            <MatchStatusLine market={m} match={match} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3 sm:grid-cols-4">
            <Metric label="Serving">{match.status === "LIVE" ? (match.server === 0 ? m.playerA.shortName : m.playerB.shortName) : "–"}</Metric>
            <Metric label="Break point">
              <span className={cn(bp && "text-plum")}>{match.status !== "LIVE" ? "–" : bp ? "Yes" : "No"}</span>
            </Metric>
            <Metric label="Points played">{match.pointsPlayed}</Metric>
            <Metric label="Duration">{duration === null ? "–" : `${duration} min`}</Metric>
          </div>
          <p className="mt-3 text-[11px] text-ink-3">
            {real
              ? "Real ITF match. On the current data plan the final score is posted a few hours after the match, not point by point."
              : "Match clock is compressed for the demo: a point every few seconds."}
          </p>
        </Panel>

        <Panel
          title="Win probability: model vs market"
          action={
            <span className="text-[11px] text-ink-2">
              Model {model.toFixed(1)}%, market {Math.round(price)}¢, edge{" "}
              <span className={cn("font-semibold", model - price > 0 ? "text-yes" : "text-no")}>
                {model - price > 0 ? "+" : "−"}
                {Math.abs(model - price).toFixed(1)}
              </span>
            </span>
          }
        >
          <LineChart series={series} height={220} yMin={0} yMax={100} unit="%" ariaLabel={`Model win probability and market price for ${a} over the match`} />
          <p className="mt-1 text-[11px] text-ink-3">
            The model is a Markov chain over points, games, sets and tiebreaks, using each player&apos;s serve-point win rate. It
            recalculates after every point; simulated traders use it as fair value.
          </p>
        </Panel>
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        <Panel title="Match statistics">
          {real ? (
            <p className="text-xs text-ink-2">Match statistics aren&apos;t available for ITF matches on the current data plan.</p>
          ) : match.status === "SCHEDULED" ? (
            <p className="text-xs text-ink-2">Statistics start with the first point.</p>
          ) : (
            <>
              <div className="mb-2 flex justify-between text-[11px] font-semibold">
                <span className="text-yes">{a}</span>
                <span className="text-no">{b}</span>
              </div>
              <MatchStats match={match} />
            </>
          )}
        </Panel>
        <Panel title="Point by point" bodyClassName="max-h-[460px] overflow-y-auto scrollbar-thin">
          <PointLog market={m} match={match} limit={40} />
        </Panel>
        {!intel ? (
          <Panel title="Head-to-head">
            <p className="text-xs text-ink-2">Head-to-head records aren&apos;t available for ITF matches on the current data plan.</p>
          </Panel>
        ) : (
        <Panel title="Head-to-head">
          <div className="flex items-center justify-between">
            <div className="text-center">
              <div className="font-display text-[34px] leading-none font-medium">{intel.h2h.aWins}</div>
              <div className="text-[11px] text-yes">{a}</div>
            </div>
            <div className="text-[11px] text-ink-3">{intel.h2h.meetings.length} meetings</div>
            <div className="text-center">
              <div className="font-display text-[34px] leading-none font-medium">{intel.h2h.bWins}</div>
              <div className="text-[11px] text-no">{b}</div>
            </div>
          </div>
          {Object.keys(intel.h2h.bySurface).length > 0 && (
            <div className="mt-3 flex flex-wrap gap-3 text-[11px] text-ink-2">
              {Object.entries(intel.h2h.bySurface).map(([s, [x, y]]) => (
                <span key={s}>
                  {s} {x}-{y}
                </span>
              ))}
            </div>
          )}
          {intel.h2h.meetings.length === 0 ? (
            <p className="mt-4 text-xs text-ink-2">First career meeting.</p>
          ) : (
            <table className="mt-3 w-full text-xs">
              <thead>
                <tr className="text-[11px] text-ink-3">
                  <th className="pb-1 text-left font-normal">Year</th>
                  <th className="pb-1 text-left font-normal">Event</th>
                  <th className="pb-1 text-left font-normal">Winner</th>
                  <th className="pb-1 text-right font-normal">Score</th>
                </tr>
              </thead>
              <tbody>
                {intel.h2h.meetings.map((x, i) => (
                  <tr key={i} className="border-t border-line/60">
                    <td className="py-1 text-ink-2">{x.year}</td>
                    <td className="py-1">
                      {x.tournament} <span className="text-ink-3">{x.round}</span>
                    </td>
                    <td className={cn("py-1 font-semibold", x.winner === 0 ? "text-yes" : "text-no")}>{x.winner === 0 ? a : b}</td>
                    <td className="py-1 text-right text-ink-2">{x.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
        )}
      </div>

      <div className="grid gap-3 lg:grid-cols-3">
        {intel ? (
          <>
            <PlayerCard player={m.playerA} profile={intel.a} tone="yes" />
            <PlayerCard player={m.playerB} profile={intel.b} tone="no" />
          </>
        ) : (
          <>
            <BasicPlayerCard player={m.playerA} tone="yes" />
            <BasicPlayerCard player={m.playerB} tone="no" />
          </>
        )}
        <Panel title="Tournament and conditions">
          {!intel?.tournament && (
            <dl className="grid grid-cols-2 gap-3">
              <Metric label="Tournament">{m.match.tournament}</Metric>
              <Metric label="Category">{real ? "ITF World Tennis Tour" : "–"}</Metric>
              <Metric label="Location">{m.match.court || "–"}</Metric>
              <Metric label="Surface">{m.match.surface}</Metric>
              <Metric label="Round">{m.match.round}</Metric>
              <Metric label="Format">Best of {m.match.bestOf}</Metric>
              <Metric label="Market volume">{usd(m.notional, { compact: true })}</Metric>
            </dl>
          )}
          {intel?.tournament && (
            <dl className="grid grid-cols-2 gap-3">
              <Metric label="Tournament">{intel.tournament.name}</Metric>
              <Metric label="Category">{intel.tournament.category}</Metric>
              <Metric label="Location">{intel.tournament.location}</Metric>
              <Metric label="Draw size">{intel.tournament.drawSize}</Metric>
              <Metric label="Surface">{intel.tournament.surface}</Metric>
              <Metric label="Conditions">{intel.tournament.court}</Metric>
              <Metric label="Round">{m.match.round}</Metric>
              <Metric label="Court">{m.match.court}</Metric>
              <Metric label="Format">Best of {m.match.bestOf}, tiebreak at 6-6</Metric>
              <Metric label="Market volume">{usd(m.notional, { compact: true })}</Metric>
            </dl>
          )}
        </Panel>
      </div>
    </div>
  );
}

/** Player card for real ITF players: only what the data feed provides. */
function BasicPlayerCard({ player, tone }: { player: Player; tone: "yes" | "no" }) {
  return (
    <Panel
      title={
        <span className="flex items-center gap-2.5">
          <PlayerMedallion name={player.name} country={player.country} size={30} tone={tone === "yes" ? "brand" : "plum"} />
          <span className="font-display text-[16px] font-medium">{player.name}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", tone === "yes" ? "bg-yes-soft text-yes" : "bg-no-soft text-no")}>{tone === "yes" ? "YES" : "NO"}</span>
        </span>
      }
    >
      <dl className="grid grid-cols-2 gap-3">
        <Metric label="Country">{player.country || "–"}</Metric>
        <Metric label="Ranking">{rankLabel(player.rank)}</Metric>
      </dl>
      <p className="mt-3 text-[11px] text-ink-3">Player profiles aren&apos;t available for ITF matches on the current data plan.</p>
    </Panel>
  );
}

function PlayerCard({ player, profile, tone }: { player: Player; profile: PlayerProfile; tone: "yes" | "no" }) {
  const s = profile.season;
  return (
    <Panel
      title={
        <span className="flex items-center gap-2.5">
          <PlayerMedallion name={player.name} country={player.country} size={30} tone={tone === "yes" ? "brand" : "plum"} />
          <span className="font-display text-[16px] font-medium">{player.name}</span>
          <span className={cn("rounded-full px-2 py-0.5 text-[10px] font-bold", tone === "yes" ? "bg-yes-soft text-yes" : "bg-no-soft text-no")}>{tone === "yes" ? "YES" : "NO"}</span>
        </span>
      }
    >
      <dl className="grid grid-cols-3 gap-3">
        <Metric label="Ranking">{rankLabel(player.rank)}</Metric>
        <Metric label="Points">{profile.points.toLocaleString()}</Metric>
        <Metric label="Age">{profile.age}</Metric>
        <Metric label="Plays">{profile.hand === "L" ? "Left-handed" : "Right-handed"}</Metric>
        <Metric label="Height">{profile.heightCm} cm</Metric>
        <Metric label="Style">{profile.style === "big-server" ? "Big server" : profile.style === "returner" ? "Returner" : "All-court"}</Metric>
        <Metric label="Season W-L">
          {s.won}-{s.lost}
        </Metric>
        <Metric label="Hard W-L">
          {s.hardWon}-{s.hardLost}
        </Metric>
        <Metric label="Titles">{s.titles}</Metric>
        <Metric label="Aces / match">{profile.serveAverages.acesPerMatch}</Metric>
        <Metric label="1st serve in">{profile.serveAverages.firstServePct}%</Metric>
        <Metric label="BP saved">{profile.serveAverages.bpSavedPct}%</Metric>
      </dl>
      <div className="mt-3 flex items-center gap-2 border-t border-line pt-2">
        <span className="text-[11px] text-ink-3">Last 5</span>
        {profile.form.map((f, i) => (
          <span
            key={i}
            className={cn("inline-flex size-5 items-center justify-center rounded-[5px] text-[11px] font-bold", f === "W" ? "bg-yes-soft text-yes" : "bg-no-soft text-no")}
          >
            {f}
          </span>
        ))}
      </div>
    </Panel>
  );
}
