"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useExchange } from "@/lib/store/exchange-store";
import { displayPrice, portfolioSummary } from "@/lib/engine";
import { pointLabel } from "@/lib/tennis/match";
import { cn, usd } from "@/lib/format";
import { lastName } from "@/lib/view";
import { ServeDot, TennisBall } from "@/components/ui/primitives";
import { isRemote } from "@/lib/backend/config";

export function AppShell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const lastMarketId = useExchange((s) => s.lastMarketId);
  const tennis = useExchange((s) => s.tennis);
  const firstLive = tennis ? Object.values(tennis).find((m) => m.status === "LIVE")?.marketId : undefined;
  const terminalHref = `/markets/${lastMarketId ?? firstLive ?? "ao-ms-sinner-shelton"}`;

  const nav = [
    { href: "/", label: "Markets", active: path === "/" },
    { href: terminalHref, label: "Trade", active: path.startsWith("/markets/") },
    { href: "/intelligence", label: "Intelligence", active: path.startsWith("/intelligence") },
    { href: "/portfolio", label: "Portfolio", active: path.startsWith("/portfolio") },
    { href: "/admin", label: "Settlement", active: path.startsWith("/admin") },
  ];

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40">
        <div className="bg-brand-deep text-on-brand">
          <div className="mx-auto flex h-[60px] max-w-[1600px] items-center gap-8 px-4 md:px-6">
            <Link href="/" className="flex items-center gap-2" aria-label="Courtside markets">
              <TennisBall size={15} />
              <span className="font-display text-[23px] leading-none font-medium tracking-tight">Courtside</span>
            </Link>
            <nav className="hidden h-full items-stretch gap-6 md:flex" aria-label="Main">
              {nav.map((n) => (
                <Link
                  key={n.label}
                  href={n.href}
                  aria-current={n.active ? "page" : undefined}
                  className={cn(
                    "flex items-center border-b-2 pt-0.5 text-[13px] font-medium transition-colors",
                    n.active ? "border-gold text-on-brand" : "border-transparent text-on-brand/65 hover:text-on-brand",
                  )}
                >
                  {n.label}
                </Link>
              ))}
            </nav>
            <div className="ml-auto flex items-center gap-3">
              {isRemote ? (
                <SupabaseAccount />
              ) : (
                <>
                  <SimToggle />
                  <AccountSwitcher />
                </>
              )}
            </div>
          </div>
        </div>
        <LiveTicker />
      </header>

      <main className="mx-auto w-full max-w-[1600px] flex-1 pb-24 md:pb-10">{children}</main>

      <footer className="mx-auto hidden w-full max-w-[1600px] px-6 pb-8 text-xs text-ink-3 md:block">
        Courtside. Contracts settle at $1.00 per winning share in {isRemote ? "test" : "simulated"} USDC. No real money moves.
      </footer>

      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-line bg-surface/95 backdrop-blur md:hidden" aria-label="Main">
        {nav.map((n) => (
          <Link
            key={n.label}
            href={n.href}
            aria-current={n.active ? "page" : undefined}
            className={cn("border-t-2 py-3 text-center text-[11px] font-semibold", n.active ? "border-brand text-brand" : "border-transparent text-ink-3")}
          >
            {n.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

/** Strip of in-play matches: score and price at a glance. */
function LiveTicker() {
  const ex = useExchange((s) => s.state);
  const tennis = useExchange((s) => s.tennis);
  if (!ex || !tennis) return null;
  const live = Object.values(tennis).filter((m) => m.status === "LIVE" && ex.markets[m.marketId]);
  if (live.length === 0) return null;
  return (
    <div className="border-b border-line bg-surface/95 backdrop-blur">
      <div className="scrollbar-thin mx-auto flex h-10 max-w-[1600px] items-center gap-7 overflow-x-auto px-4 text-xs whitespace-nowrap md:px-6">
        <span className="flex items-center gap-1.5 font-semibold text-plum">
          <TennisBall size={10} className="live-pulse" />
          In play
        </span>
        {live.map((match) => {
          const m = ex.markets[match.marketId];
          const p = Math.round(displayPrice(ex, m));
          const cur = match.sets[match.sets.length - 1]?.games ?? [0, 0];
          return (
            <Link key={m.id} href={`/markets/${m.id}`} className="flex items-center gap-2.5 text-ink-2 hover:text-ink">
              <span className="flex items-center gap-1.5">
                <ServeDot on={match.server === 0} />
                <span className="font-semibold text-ink">{lastName(m.playerA.shortName)}</span>
              </span>
              <span className="flex items-center overflow-hidden rounded-full bg-sunk text-[11px] font-semibold text-ink" aria-label="Sets, games, points">
                <span className="px-2 py-0.5">{match.setsWon[0]}-{match.setsWon[1]}</span>
                <span className="border-l border-line px-2 py-0.5">{cur[0]}-{cur[1]}</span>
                <span className="border-l border-line px-2 py-0.5 text-brand">
                  {pointLabel(match, 0)}-{pointLabel(match, 1)}
                </span>
              </span>
              <span className="flex items-center gap-1.5">
                <span className="font-semibold text-ink">{lastName(m.playerB.shortName)}</span>
                <ServeDot on={match.server === 1} />
              </span>
              <span className="font-semibold text-yes">{p}¢</span>
            </Link>
          );
        })}
      </div>
    </div>
  );
}

function SimToggle() {
  const running = useExchange((s) => s.simRunning);
  const set = useExchange((s) => s.setSimRunning);
  return (
    <button
      onClick={() => set(!running)}
      className="flex items-center gap-2 rounded-full border border-white/20 px-3 py-1.5 text-xs text-on-brand/80 hover:text-on-brand"
      aria-pressed={running}
      title={running ? "Matches and simulated traders are running. Click to pause." : "Simulation paused. Click to resume."}
    >
      <span className={cn("size-1.5 rounded-full", running ? "live-pulse bg-ball" : "bg-on-brand/40")} />
      <span className="hidden sm:inline">{running ? "Simulation on" : "Simulation paused"}</span>
    </button>
  );
}

function Balances({ equity, cash }: { equity: number; cash: number }) {
  return (
    <>
      <div className="hidden text-right leading-tight lg:block">
        <div className="text-[10px] text-on-brand/60">Equity</div>
        <div className="text-[13px] font-semibold">{usd(equity)}</div>
      </div>
      <div className="hidden text-right leading-tight sm:block">
        <div className="text-[10px] text-on-brand/60">Cash</div>
        <div className="text-[13px] font-semibold">{usd(cash)}</div>
      </div>
    </>
  );
}

function AccountSwitcher() {
  const state = useExchange((s) => s.state);
  const active = useExchange((s) => s.activeUserId);
  const setActive = useExchange((s) => s.setActiveUser);
  if (!state) return null;
  const summary = portfolioSummary(state, active);
  const users = Object.values(state.users);
  return (
    <div className="flex items-center gap-4">
      <Balances equity={summary.equity} cash={summary.available} />
      <label>
        <span className="sr-only">Trading as</span>
        <select
          value={active}
          onChange={(e) => setActive(e.target.value)}
          className="max-w-36 cursor-pointer rounded-[var(--radius-control)] border border-white/20 bg-white/10 px-2.5 py-1.5 text-xs font-medium text-on-brand [&>optgroup]:text-ink [&>optgroup>option]:text-ink"
        >
          <optgroup label="Your accounts">
            {users.filter((u) => u.kind === "human").map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </optgroup>
          <optgroup label="Trade as a simulated trader">
            {users.filter((u) => u.kind === "bot").map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
    </div>
  );
}

/** Supabase mode: balances for the signed-in user, or a sign-in link. */
function SupabaseAccount() {
  const session = useExchange((s) => s.session);
  const state = useExchange((s) => s.state);
  const signOut = useExchange((s) => s.signOut);
  if (!session) {
    return (
      <Link href="/login" className="rounded-[var(--radius-control)] bg-on-brand px-3.5 py-1.5 text-[13px] font-semibold text-brand-deep hover:bg-white">
        Sign in
      </Link>
    );
  }
  const summary = state ? portfolioSummary(state, session.userId) : null;
  return (
    <div className="flex items-center gap-4">
      {summary && <Balances equity={summary.equity} cash={summary.available} />}
      <span className="hidden max-w-40 truncate text-xs text-on-brand/70 md:inline">{session.email}</span>
      <button onClick={() => void signOut()} className="rounded-[var(--radius-control)] border border-white/20 px-2.5 py-1.5 text-xs text-on-brand/80 hover:text-on-brand">
        Sign out
      </button>
    </div>
  );
}
