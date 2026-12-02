"use client";
/** Exchange home: live match cards, then every market in one filterable table. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { useExchangeState, useTennisState } from "@/lib/store/exchange-store";
import { marketRow, type MarketRow, type Phase } from "@/lib/view";
import { clockTime, cn, relativeTime, usd } from "@/lib/format";
import { Change, Flag, LiveBadge, PageHeader, Segmented, ServeDot, Sparkline, SurfaceChip, TennisBall, TickValue } from "@/components/ui/primitives";
import { MatchCard } from "./match-card";
import { WatchLiveLink } from "@/components/tennis/watch-live";
import { pointLabel } from "@/lib/tennis/match";
import { useNow } from "@/lib/hooks/use-now";

type StatusFilter = "ALL" | "LIVE" | "UPCOMING" | "SETTLED";
type TourFilter = "ALL" | "ATP" | "WTA";
type Sort = "START" | "VOLUME" | "LIQUIDITY";

const PHASE_ORDER: Record<Phase, number> = { LIVE: 0, UPCOMING: 1, FINISHED: 2, SETTLED: 3 };
const PHASE_TITLE: Record<Phase, string> = { LIVE: "In play", UPCOMING: "Upcoming", FINISHED: "Finished, awaiting settlement", SETTLED: "Settled" };

export function MarketsBoard() {
  const ex = useExchangeState();
  const tennis = useTennisState();
  const [status, setStatus] = useState<StatusFilter>("ALL");
  const [tour, setTour] = useState<TourFilter>("ALL");
  const [tournament, setTournament] = useState("ALL");
  const [sort, setSort] = useState<Sort>("START");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => ex.marketOrder.map((id) => marketRow(ex, tennis, id)), [ex, tennis]);
  const tournaments = useMemo(() => [...new Set(rows.map((r) => r.market.match.tournament))], [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => (tour === "ALL" ? true : r.market.match.tour === tour))
      .filter((r) => (tournament === "ALL" ? true : r.market.match.tournament === tournament))
      .filter((r) => {
        if (status === "ALL") return true;
        if (status === "SETTLED") return r.phase === "SETTLED" || r.phase === "FINISHED";
        return r.phase === status;
      })
      .filter((r) =>
        !q ? true : [r.market.playerA.name, r.market.playerB.name, r.market.match.tournament].some((s) => s.toLowerCase().includes(q)),
      )
      .sort((a, b) => {
        if (PHASE_ORDER[a.phase] !== PHASE_ORDER[b.phase]) return PHASE_ORDER[a.phase] - PHASE_ORDER[b.phase];
        if (sort === "VOLUME") return b.volume - a.volume;
        if (sort === "LIQUIDITY") return b.liquidity - a.liquidity;
        return a.market.match.startsAt - b.market.match.startsAt;
      });
  }, [rows, tour, tournament, status, query, sort]);

  const groups = useMemo(() => {
    const g = new Map<Phase, MarketRow[]>();
    for (const r of filtered) {
      if (!g.has(r.phase)) g.set(r.phase, []);
      g.get(r.phase)!.push(r);
    }
    return [...g.entries()];
  }, [filtered]);

  const totals = useMemo(() => {
    const open = rows.filter((r) => r.market.status !== "SETTLED");
    return {
      live: rows.filter((r) => r.phase === "LIVE").length,
      volume: rows.reduce((s, r) => s + r.volume, 0),
      oi: open.reduce((s, r) => s + r.openInterest, 0),
      liquidity: open.reduce((s, r) => s + r.liquidity, 0),
    };
  }, [rows]);

  const liveRows = rows.filter((r) => r.phase === "LIVE");
  const showFeatured = status === "ALL" && !query && tournament === "ALL" && tour === "ALL" && liveRows.length > 0;

  return (
    <div className="px-4 py-8 md:px-6 md:py-10">
      <PageHeader
        title="Markets"
        aside={
          <dl className="grid grid-cols-2 gap-x-8 gap-y-3 sm:flex sm:flex-wrap">
            <Summary label="In play" value={String(totals.live)} accent={totals.live > 0} />
            <Summary label="Volume" value={usd(totals.volume, { compact: true })} />
            <Summary label="Open interest" value={usd(totals.oi, { compact: true })} />
            <Summary label="Liquidity" value={usd(totals.liquidity, { compact: true })} />
          </dl>
        }
      >
        Back a player by buying their contract. Every winning share settles at $1.00.
      </PageHeader>

      {showFeatured && (
        <section className="mt-10" aria-labelledby="in-play">
          <div className="mb-4 flex items-baseline justify-between">
            <h2 id="in-play" className="font-display flex items-center gap-2 text-2xl font-medium">
              <TennisBall size={14} className="live-pulse" />
              In play
            </h2>
            <span className="text-xs text-ink-3">Prices move with every point</span>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {liveRows.map((r) => (
              <MatchCard key={r.market.id} r={r} />
            ))}
          </div>
        </section>
      )}

      <section className="mt-10" aria-label="All markets">
        <div className="flex flex-wrap items-center gap-2.5 rounded-[var(--radius-card)] border border-line bg-surface p-2.5">
          <Segmented<StatusFilter>
            label="Status"
            value={status}
            onChange={setStatus}
            options={[
              { value: "ALL", label: "All" },
              { value: "LIVE", label: `Live ${totals.live}` },
              { value: "UPCOMING", label: "Upcoming" },
              { value: "SETTLED", label: "Finished" },
            ]}
          />
          <Segmented<TourFilter>
            label="Tour"
            value={tour}
            onChange={setTour}
            options={[
              { value: "ALL", label: "ATP & WTA" },
              { value: "ATP", label: "ATP" },
              { value: "WTA", label: "WTA" },
            ]}
          />
          <select value={tournament} onChange={(e) => setTournament(e.target.value)} aria-label="Tournament" className={SELECT}>
            <option value="ALL">All tournaments</option>
            {tournaments.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by" className={SELECT}>
            <option value="START">Sort by start time</option>
            <option value="VOLUME">Sort by volume</option>
            <option value="LIQUIDITY">Sort by liquidity</option>
          </select>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search player or tournament"
            aria-label="Search player or tournament"
            className="h-9 w-full rounded-[var(--radius-control)] border border-line bg-canvas px-3 text-[13px] placeholder:text-ink-3 sm:ml-auto sm:w-64"
          />
        </div>

        {filtered.length === 0 ? (
          <p className="py-16 text-center text-sm text-ink-2">No markets match these filters. Clear the search or choose another tournament.</p>
        ) : (
          <>
            {/* Desktop / tablet table */}
            <div className="mt-4 hidden overflow-x-auto rounded-[var(--radius-card)] border border-line bg-surface md:block">
              <table className="w-full min-w-[1000px] border-collapse text-left">
                <thead>
                  <tr className="border-b border-line text-[11px] text-ink-3">
                    <th className="py-3 pl-5 font-medium">Match</th>
                    <th className="py-3 font-medium">Score</th>
                    <th className="py-3 font-medium">Event</th>
                    <th className="py-3 pr-4 text-right font-medium">Contracts</th>
                    <th className="py-3 pr-4 text-right font-medium">Bid / ask</th>
                    <th className="py-3 pr-4 text-right font-medium">24h</th>
                    <th className="py-3 pr-4 font-medium">Trend</th>
                    <th className="py-3 pr-4 text-right font-medium">Volume</th>
                    <th className="py-3 pr-5 text-right font-medium">Liquidity</th>
                  </tr>
                </thead>
                {groups.map(([phase, rs]) => (
                  <tbody key={phase}>
                    <tr>
                      <td colSpan={9} className="bg-sunk/60 py-2 pl-5 text-xs font-semibold text-ink-2">
                        {phase === "LIVE" ? <LiveBadge label={PHASE_TITLE[phase]} /> : PHASE_TITLE[phase]}
                        <span className="ml-2 font-normal text-ink-3">{rs.length}</span>
                      </td>
                    </tr>
                    {rs.map((r) => (
                      <MarketTableRow key={r.market.id} r={r} />
                    ))}
                  </tbody>
                ))}
              </table>
            </div>

            {/* Mobile: match cards */}
            <div className="mt-4 space-y-6 md:hidden">
              {groups.filter(([phase]) => !(showFeatured && phase === "LIVE")).map(([phase, rs]) => (
                <section key={phase}>
                  <h2 className="mb-2 text-xs font-semibold text-ink-2">{phase === "LIVE" ? <LiveBadge label={PHASE_TITLE[phase]} /> : PHASE_TITLE[phase]}</h2>
                  <div className="space-y-3">
                    {rs.map((r) => (
                      <MatchCard key={r.market.id} r={r} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </>
        )}
      </section>
    </div>
  );
}

const SELECT = "h-9 rounded-[var(--radius-control)] border border-line bg-canvas px-2.5 text-[13px] text-ink";

function Summary({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className="border-l-2 border-gold/60 pl-3">
      <dt className="text-[11px] text-ink-3">{label}</dt>
      <dd className={cn("text-lg font-semibold", accent && "text-plum")}>{value}</dd>
    </div>
  );
}

function PlayerCell({ r, who }: { r: MarketRow; who: 0 | 1 }) {
  const p = who === 0 ? r.market.playerA : r.market.playerB;
  const live = r.match?.status === "LIVE";
  const won = r.market.resolution ? (r.market.resolution.winner === "YES") === (who === 0) : r.match?.status === "FINISHED" && r.match.winner === who;
  const lost = (r.phase === "SETTLED" || r.phase === "FINISHED") && !won;
  return (
    <div className={cn("flex items-center gap-2", lost && "text-ink-3")}>
      <ServeDot on={!!live && r.match!.server === who} />
      <Flag code={p.country} />
      <span className="font-display truncate text-[16px] font-medium">{p.name}</span>
      <span className="text-[11px] text-ink-3">{p.rank > 0 ? p.rank : ""}</span>
      {won && <span className="rounded-full bg-brand-soft px-1.5 text-[10px] font-semibold text-brand">Won</span>}
    </div>
  );
}

function ScoreCell({ r, who }: { r: MarketRow; who: 0 | 1 }) {
  const m = r.match;
  if (!m || m.status === "SCHEDULED") return <div className="h-5" />;
  const live = m.status === "LIVE";
  return (
    <div className="flex h-5 items-center gap-0.5 text-xs">
      {m.sets.map((s, i) => {
        const cur = live && i === m.sets.length - 1;
        const won = s.games[who] > s.games[1 - who];
        return (
          <span key={i} className={cn("w-4 text-center", cur || (!cur && won) ? "font-bold text-ink" : "text-ink-2")}>
            {s.games[who]}
          </span>
        );
      })}
      {live && <span className="ml-1 w-8 rounded-[5px] bg-brand-soft text-center font-bold text-brand">{pointLabel(m, who)}</span>}
    </div>
  );
}

function StartCell({ r }: { r: MarketRow }) {
  const now = useNow(15_000);
  if (r.phase === "LIVE") return null;
  if (r.phase === "SETTLED") return <span className="text-[11px] text-ink-3">{r.market.resolution?.score}</span>;
  if (r.phase === "FINISHED") return <span className="text-[11px] text-ink-2">Awaiting settlement</span>;
  return (
    <span className="text-[11px] text-ink-2">
      {clockTime(r.market.match.startsAt)}
      <span className="ml-1.5 text-ink-3">{relativeTime(r.market.match.startsAt, now)}</span>
    </span>
  );
}

function MarketTableRow({ r }: { r: MarketRow }) {
  const router = useRouter();
  const href = `/markets/${r.market.id}`;
  const m = r.market;
  const closed = r.phase === "SETTLED" || r.phase === "FINISHED";
  return (
    <tr
      onClick={() => router.push(href)}
      className="cursor-pointer border-t border-line/70 align-middle transition-colors hover:bg-canvas"
    >
      <td className="py-3 pl-5">
        <Link href={href} className="block space-y-0.5 focus-visible:outline-offset-4" onClick={(e) => e.stopPropagation()}>
          <PlayerCell r={r} who={0} />
          <PlayerCell r={r} who={1} />
        </Link>
      </td>
      <td className="py-3">
        {r.match && r.match.status !== "SCHEDULED" && (
          <>
            <ScoreCell r={r} who={0} />
            <ScoreCell r={r} who={1} />
          </>
        )}
        <StartCell r={r} />
      </td>
      <td className="py-3 text-xs">
        <div className="font-semibold text-ink">{m.match.tournament}</div>
        <div className="mt-0.5 flex items-center gap-3 text-[11px] text-ink-3">
          <span>
            {m.match.tour} {m.match.round}
          </span>
          <SurfaceChip surface={m.match.surface} />
        </div>
        {!closed && <WatchLiveLink market={m} variant="pill" className="mt-2" />}
      </td>
      <td className="py-3 pr-4 text-right">
        <div className="ml-auto inline-flex flex-col gap-1">
          <PriceLine value={r.price} closed={closed} tone="yes" />
          <PriceLine value={100 - r.price} closed={closed} tone="no" />
        </div>
      </td>
      <td className="py-3 pr-4 text-right text-xs text-ink-2">
        {closed ? (
          "–"
        ) : (
          <>
            <div>
              {r.bestBid ?? "–"} / {r.bestAsk ?? "–"}
            </div>
            <div className="text-ink-3">{r.bestAsk !== null && r.bestBid !== null ? `${100 - r.bestAsk} / ${100 - r.bestBid}` : "–"}</div>
          </>
        )}
      </td>
      <td className="py-3 pr-4 text-right text-xs font-semibold">{closed ? <span className="text-ink-3">–</span> : <Change value={r.change} />}</td>
      <td className="py-3 pr-4">
        <Sparkline points={r.spark} />
      </td>
      <td className="py-3 pr-4 text-right text-[13px] font-semibold">{usd(r.volume, { compact: true })}</td>
      <td className="py-3 pr-5 text-right text-[13px] text-ink-2">{closed ? "–" : usd(r.liquidity, { compact: true })}</td>
    </tr>
  );
}

function PriceLine({ value, closed, tone }: { value: number; closed: boolean; tone: "yes" | "no" }) {
  const v = Math.round(value);
  return (
    <div
      className={cn(
        "flex w-[92px] items-center justify-between rounded-[6px] px-2 py-0.5 text-[13px] font-bold",
        tone === "yes" ? "bg-yes-soft text-yes" : "bg-no-soft text-no",
      )}
    >
      <span className="text-[10px] font-semibold">{tone === "yes" ? "YES" : "NO"}</span>
      {closed ? <span>{v}¢</span> : <TickValue value={v} className="px-0.5">{v}¢</TickValue>}
    </div>
  );
}
