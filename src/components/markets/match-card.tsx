"use client";
/** Match card: tournament, live score, and the two contracts as price buttons. */
import Link from "next/link";
import { TOURNAMENTS } from "@/lib/data/fixtures";
import { pointLabel } from "@/lib/tennis/match";
import type { MarketRow } from "@/lib/view";
import { clockTime, cn, relativeTime, usd } from "@/lib/format";
import { useNow } from "@/lib/hooks/use-now";
import { Change, PlayerMedallion, ServeDot, Sparkline, StatusChip, SurfaceChip, TickValue } from "@/components/ui/primitives";
import { WatchLiveLink } from "@/components/tennis/watch-live";

export function phaseStatus(r: MarketRow) {
  if (r.phase === "LIVE") return "LIVE" as const;
  if (r.phase === "SETTLED") return "SETTLED" as const;
  if (r.phase === "FINISHED") return "FINISHED" as const;
  return r.market.status === "CLOSED" ? ("HALTED" as const) : ("UPCOMING" as const);
}

export function MatchCard({ r, href = `/markets/${r.market.id}` }: { r: MarketRow; href?: string }) {
  const now = useNow(15_000);
  const m = r.market;
  const closed = r.phase === "SETTLED" || r.phase === "FINISHED";
  const t = TOURNAMENTS[m.match.tournament];
  return (
    <article className="flex flex-col rounded-[var(--radius-card)] border border-line bg-surface transition-colors hover:border-line-strong">
      <Link href={href} className="block px-4 pt-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold text-ink">{m.match.tournament}</div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-3 text-[11px] text-ink-3">
              <span>
                {m.match.tour} {m.match.round}
              </span>
              {t && <span>{t.category}</span>}
              <SurfaceChip surface={m.match.surface} />
            </div>
          </div>
          <StatusChip status={phaseStatus(r)} />
        </div>

        <div className="mt-4 space-y-2.5">
          {([0, 1] as const).map((who) => {
            const p = who === 0 ? m.playerA : m.playerB;
            const live = r.match?.status === "LIVE";
            const won = m.resolution ? (m.resolution.winner === "YES") === (who === 0) : r.match?.status === "FINISHED" && r.match.winner === who;
            return (
              <div key={who} className={cn("flex items-center gap-3", closed && !won && "opacity-55")}>
                <PlayerMedallion name={p.name} country={p.country} size={34} tone={who === 0 ? "brand" : "plum"} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-display truncate text-[17px] leading-tight font-medium">{p.name}</span>
                    {live && r.match!.server === who && <ServeDot on />}
                  </div>
                  <div className="text-[11px] text-ink-3">{p.rank > 0 ? `Rank ${p.rank}` : p.country}</div>
                </div>
                {r.match && r.match.status !== "SCHEDULED" && (
                  <div className="flex items-center gap-1 text-[13px]">
                    {r.match.sets.map((s, i) => {
                      const cur = live && i === r.match!.sets.length - 1;
                      return (
                        <span key={i} className={cn("w-4 text-center", cur || s.games[who] > s.games[1 - who] ? "font-bold text-ink" : "text-ink-3")}>
                          {s.games[who]}
                        </span>
                      );
                    })}
                    {live && <span className="ml-1 w-8 rounded-[5px] bg-brand-soft py-0.5 text-center text-xs font-bold text-brand">{pointLabel(r.match!, who)}</span>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </Link>

      <div className="mt-4 grid grid-cols-2 gap-2 px-4">
        <PriceButton href={href} tone="yes" label={`${m.playerA.shortName.split(" ").pop()} YES`} price={r.price} closed={closed} />
        <PriceButton href={href} tone="no" label={`${m.playerB.shortName.split(" ").pop()} NO`} price={100 - r.price} closed={closed} />
      </div>
      {m.match.watchUrl && !closed && (
        <div className="mt-2.5 px-4">
          <WatchLiveLink market={m} className="text-xs" />
        </div>
      )}

      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line px-4 py-2.5 text-[11px] text-ink-3">
        {closed ? (
          <span>{m.resolution?.score ?? "Awaiting settlement"}</span>
        ) : (
          <>
            <span>
              Vol <span className="font-semibold text-ink-2">{usd(r.volume, { compact: true })}</span>
            </span>
            <span>
              Liq <span className="font-semibold text-ink-2">{usd(r.liquidity, { compact: true })}</span>
            </span>
            {r.phase === "UPCOMING" ? <span>{relativeTime(m.match.startsAt, now)}</span> : <Change value={r.change} />}
            <Sparkline points={r.spark} width={64} height={18} />
          </>
        )}
      </div>
    </article>
  );
}

/** A contract's price as a button: sage for YES, muted red for NO. */
export function PriceButton({ href, tone, label, price, closed }: { href: string; tone: "yes" | "no"; label: string; price: number; closed: boolean }) {
  const v = Math.round(price);
  return (
    <Link
      href={href}
      className={cn(
        "flex items-center justify-between rounded-[var(--radius-control)] px-3 py-2 transition-colors",
        tone === "yes" ? "bg-yes-soft text-yes hover:bg-yes hover:text-on-brand" : "bg-no-soft text-no hover:bg-no hover:text-on-brand",
        closed && "pointer-events-none",
      )}
    >
      <span className="truncate text-xs font-semibold">{label}</span>
      <span className="text-[15px] font-bold">
        {closed ? `${v}¢` : <TickValue value={v}>{v}¢</TickValue>}
      </span>
    </Link>
  );
}

export function StartsAt({ r }: { r: MarketRow }) {
  const now = useNow(15_000);
  if (r.phase === "SETTLED") return <span className="text-xs text-ink-3">{r.market.resolution?.score}</span>;
  if (r.phase === "FINISHED") return <span className="text-xs text-ink-2">Awaiting settlement</span>;
  return (
    <span className="text-xs text-ink-2">
      {clockTime(r.market.match.startsAt)}
      <span className="ml-1.5 text-ink-3">{relativeTime(r.market.match.startsAt, now)}</span>
    </span>
  );
}
