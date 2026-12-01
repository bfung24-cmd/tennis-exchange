/** "Watch live" link for real matches: opens the official ITF site (Courtside doesn't re-stream video). */
import type { Market } from "@/lib/engine";
import { cn } from "@/lib/format";

const PLAY = (
  <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M3 1.5v9l7-4.5z" fill="currentColor" />
  </svg>
);

/**
 * `variant`:
 *  - "inline": a text link (tables, cards, pages)
 *  - "button": a pill button for the dark match header on the trading page
 */
export function WatchLiveLink({ market: m, variant = "inline", className }: { market: Market; variant?: "inline" | "button"; className?: string }) {
  if (!m.match.watchUrl) return null;
  return (
    <a
      href={m.match.watchUrl}
      target="_blank"
      rel="noopener noreferrer"
      // Rows and cards are clickable links to the market; keep this click to itself.
      onClick={(e) => e.stopPropagation()}
      className={cn(
        "inline-flex items-center gap-1.5 font-semibold whitespace-nowrap",
        variant === "button"
          ? "rounded-full bg-on-brand px-3 py-1.5 text-[12px] text-brand-deep hover:bg-white"
          : "text-plum underline-offset-4 hover:underline",
        className,
      )}
      title={`Watch ${m.match.tournament} live on the official ITF site (opens in a new tab)`}
    >
      {PLAY}
      Watch live on ITF
      <span aria-hidden="true">↗</span>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
