/** "Watch live" button for real matches: opens the official ITF site (Courtside doesn't re-stream video). */
import type { Market } from "@/lib/engine";
import { cn } from "@/lib/format";

/**
 * `variant`:
 *  - "pill":  compact solid button (markets table)
 *  - "block": full-width solid button (match cards)
 *  - "large": bigger solid button (match intelligence header)
 *  - "hero":  light button for the dark match header on the trading page
 */
type Variant = "pill" | "block" | "large" | "hero";

const STYLES: Record<Variant, string> = {
  pill: "rounded-full bg-plum px-3 py-1.5 text-[12px] text-white hover:bg-plum/85",
  block: "w-full justify-center rounded-[var(--radius-control)] bg-plum px-3 py-2.5 text-[13px] text-white hover:bg-plum/85",
  large: "rounded-[var(--radius-control)] bg-plum px-4 py-2.5 text-sm text-white hover:bg-plum/85",
  hero: "rounded-full bg-on-brand px-4 py-2 text-sm text-plum shadow-md ring-2 ring-white/40 hover:bg-white",
};

export function WatchLiveLink({ market: m, variant = "pill", className }: { market: Market; variant?: Variant; className?: string }) {
  if (!m.match.watchUrl) return null;
  const onDark = variant === "hero";
  return (
    <a
      href={m.match.watchUrl}
      target="_blank"
      rel="noopener noreferrer"
      // Rows and cards are clickable links to the market; keep this click to itself.
      onClick={(e) => e.stopPropagation()}
      className={cn("inline-flex items-center gap-2 font-bold whitespace-nowrap transition-colors", STYLES[variant], className)}
      title={`Watch ${m.match.tournament} live on the official ITF site (opens in a new tab)`}
    >
      <span className="relative flex size-2.5" aria-hidden="true">
        <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-75 motion-reduce:animate-none", onDark ? "bg-plum" : "bg-white")} />
        <span className={cn("relative inline-flex size-2.5 rounded-full", onDark ? "bg-plum" : "bg-white")} />
      </span>
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 1.5v9l7-4.5z" fill="currentColor" />
      </svg>
      Watch live on ITF
      <span aria-hidden="true">↗</span>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
