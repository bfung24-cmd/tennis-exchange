/** "Watch live" link for real matches: opens the official ITF site (Courtside doesn't re-stream video). */
import type { Market } from "@/lib/engine";
import { cn } from "@/lib/format";

export function WatchLiveLink({ market: m, className }: { market: Market; className?: string }) {
  if (!m.match.watchUrl) return null;
  return (
    <a
      href={m.match.watchUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("inline-flex items-center gap-1.5 font-semibold underline-offset-4 hover:underline", className)}
      title={`Watch ${m.match.tournament} on the official ITF site (opens in a new tab)`}
    >
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 1.5v9l7-4.5z" fill="currentColor" />
      </svg>
      Watch live on ITF
      <span aria-hidden="true">↗</span>
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  );
}
