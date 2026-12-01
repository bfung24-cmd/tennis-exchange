"use client";
/**
 * Match header for the trading screen: a grass-court band with the players,
 * the live score and both contract prices, over an ivory strip of market stats.
 */
import Link from "next/link";
import { TOURNAMENTS } from "@/lib/data/fixtures";
import type { ExchangeState, Market } from "@/lib/engine";
import type { TennisState } from "@/lib/sim/live";
import { isBreakPoint, pointLabel, pressure } from "@/lib/tennis/match";
import type { MatchState, Who } from "@/lib/tennis/types";
import { cn, relativeTime, usd } from "@/lib/format";
import { useNow } from "@/lib/hooks/use-now";
import { awaitingResult, lastName, marketRow } from "@/lib/view";
import { WatchLiveLink } from "@/components/tennis/watch-live";
import { Change, Metric, PlayerMedallion, SurfaceChip, TennisBall, TickValue } from "@/components/ui/primitives";

export function MarketBar({ ex, tennis, market: m, match }: { ex: ExchangeState; tennis: TennisState; market: Market; match: MatchState }) {
  const r = marketRow(ex, tennis, m.id);
  const closed = m.status !== "OPEN";
  const t = TOURNAMENTS[m.match.tournament];
  const yes = Math.round(r.price);

  return (
    <section className="overflow-hidden rounded-[var(--radius-card)] border border-brand-deep/20 bg-surface">
      <div className="court-stripes text-on-brand">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-white/10 px-5 py-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span className="font-display text-[15px] font-medium">{m.match.tournament}</span>
            {t && <span className="text-on-brand/70">{t.category}</span>}
            <span className="text-on-brand/70">
              {m.match.tour} {m.match.round}
            </span>
            <span className="text-on-brand/70">{m.match.court}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <BandStatus market={m} match={match} />
            {m.status !== "SETTLED" && match.status !== "FINISHED" && <WatchLiveLink market={m} variant="button" />}
          </div>
        </div>

        <div className="grid gap-5 px-5 py-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
          <div className="space-y-3">
            {([0, 1] as const).map((who) => (
              <PlayerLine key={who} market={m} match={match} who={who} />
            ))}
          </div>
          <div className="grid grid-cols-2 gap-2 lg:w-[300px]">
            <BandPrice label={`${lastName(m.playerA.shortName)} YES`} value={closed && m.resolution ? (m.resolution.winner === "YES" ? 100 : 0) : yes} tone="yes" />
            <BandPrice label={`${lastName(m.playerB.shortName)} NO`} value={closed && m.resolution ? (m.resolution.winner === "NO" ? 100 : 0) : 100 - yes} tone="no" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-x-6 gap-y-3 px-5 py-3.5 sm:grid-cols-3 lg:grid-cols-[repeat(6,auto)_1fr]">
        <Metric label="Bid / ask (YES)">{closed ? "–" : `${r.bestBid ?? "–"}¢ / ${r.bestAsk ?? "–"}¢`}</Metric>
        <Metric label="Spread">{r.spread === null || closed ? "–" : `${r.spread}¢`}</Metric>
        <Metric label="24h change">{closed ? "–" : <Change value={r.change} />}</Metric>
        <Metric label="Volume">{usd(r.volume, { compact: true })}</Metric>
        <Metric label="Liquidity">
          <span className={cn(closed && "text-ink-3")}>{closed ? "–" : usd(r.liquidity, { compact: true })}</span>
        </Metric>
        <Metric label="Conditions">
          <span className="flex items-center gap-3 text-[13px] font-medium">
            <SurfaceChip surface={m.match.surface} />
            <span className="text-ink-2">Best of {m.match.bestOf}</span>
          </span>
        </Metric>
        <div className="col-span-2 flex flex-wrap items-end gap-x-5 gap-y-2 sm:col-span-3 lg:col-span-1 lg:justify-end">
          <Link href={`/intelligence/${m.id}`} className="text-[13px] font-semibold text-brand underline-offset-4 hover:underline">
            Match intelligence
          </Link>
        </div>
      </div>
    </section>
  );
}

function PlayerLine({ market: m, match, who }: { market: Market; match: MatchState; who: Who }) {
  const p = who === 0 ? m.playerA : m.playerB;
  const live = match.status === "LIVE";
  const done = match.status === "FINISHED" || m.status === "SETTLED";
  const winner = m.resolution ? (m.resolution.winner === "YES" ? 0 : 1) : match.winner;
  const lost = done && winner !== undefined && winner !== who;
  return (
    <div className={cn("flex items-center gap-3", lost && "opacity-55")}>
      <PlayerMedallion name={p.name} country={p.country} size={42} tone="light" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="font-display truncate text-[24px] leading-tight font-medium md:text-[28px]">{p.name}</span>
          {live && match.server === who && <TennisBall size={12} title="Serving" />}
          {done && winner === who && <span className="rounded-full bg-gold px-2 py-0.5 text-[10px] font-bold text-brand-deep">Winner</span>}
        </div>
        <div className="text-xs text-on-brand/65">{p.rank > 0 ? `World rank ${p.rank}` : p.country}</div>
      </div>
      {match.status !== "SCHEDULED" && (
        <div className="flex items-center gap-1.5">
          {match.sets.map((s, i) => {
            const cur = live && i === match.sets.length - 1;
            const wonSet = s.games[who] > s.games[1 - who];
            return (
              <span key={i} className={cn("w-6 text-center text-lg", cur || wonSet ? "font-bold" : "text-on-brand/55")}>
                {s.games[who]}
                {s.tb && !cur && s.games[who] < s.games[1 - who] && <sup className="text-[10px] text-on-brand/60">{s.tb[who]}</sup>}
              </span>
            );
          })}
          {live && (
            <span className="ml-1 w-11 rounded-[6px] bg-on-brand py-1 text-center text-base font-bold text-brand-deep">{pointLabel(match, who)}</span>
          )}
        </div>
      )}
    </div>
  );
}

function BandStatus({ market: m, match }: { market: Market; match: MatchState }) {
  const now = useNow(10_000);
  if (m.status === "SETTLED") return <span className="font-semibold text-on-brand/80">Final, settled</span>;
  if (match.status === "FINISHED") return <span className="font-semibold text-gold-soft">Finished, awaiting settlement</span>;
  if (m.status === "CLOSED") return <span className="font-semibold text-no-soft">Trading halted</span>;
  if (match.status === "LIVE") {
    const pr = pressure(match);
    const bp = isBreakPoint(match);
    const who = (w: Who) => lastName(w === 0 ? m.playerA.shortName : m.playerB.shortName);
    return (
      <span className="flex items-center gap-3">
        <span className="flex items-center gap-1.5 font-semibold">
          <TennisBall size={10} className="live-pulse" />
          {match.tiebreak ? "Live, tiebreak" : `Live, set ${match.sets.length}`}
        </span>
        {(pr || bp) && (
          <span className="rounded-full bg-gold px-2 py-0.5 text-[11px] font-bold text-brand-deep">
            {pr ? `${pr.kind}: ${who(pr.who)}` : `Break point: ${who((1 - match.server) as Who)}`}
          </span>
        )}
      </span>
    );
  }
  if (awaitingResult(match, now)) return <span className="text-on-brand/80">Under way, result posted after the match</span>;
  return <span className="text-on-brand/80">Starts {relativeTime(match.startsAt, now)}</span>;
}

function BandPrice({ label, value, tone }: { label: string; value: number; tone: "yes" | "no" }) {
  return (
    <div className="rounded-[var(--radius-control)] bg-surface px-3.5 py-2.5 text-ink">
      <div className="truncate text-[11px] font-semibold text-ink-2">{label}</div>
      <div className={cn("text-[26px] leading-tight font-bold", tone === "yes" ? "text-yes" : "text-no")}>
        <TickValue value={value}>{value}¢</TickValue>
      </div>
    </div>
  );
}
