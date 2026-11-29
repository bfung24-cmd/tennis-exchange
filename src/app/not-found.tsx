"use client";
/**
 * 404 page, and the fallback that lets markets added after the build open.
 *
 * The server build renders /markets/<id> and /intelligence/<id> for any id on
 * request. A static export (STATIC_EXPORT=1) only contains pages for the
 * markets known at build time, so a market created later (CREATE_MARKET) has
 * no page there and the host serves out/404.html instead. This page then reads
 * the address in the browser and, for those two routes, renders the market
 * from the exchange data, which comes from Supabase rather than the build.
 */
import Link from "next/link";
import { useSyncExternalStore } from "react";
import { MatchIntelligence } from "@/components/intelligence/match-intelligence";
import { TerminalView } from "@/components/terminal/terminal-view";

type Fallback = { kind: "markets" | "intelligence"; id: string } | null;

function marketRoute(pathname: string): Fallback {
  const m = /^\/(markets|intelligence)\/([^/]+)\/?$/.exec(pathname);
  if (!m) return null;
  try {
    return { kind: m[1] as "markets" | "intelligence", id: decodeURIComponent(m[2]) };
  } catch {
    return null;
  }
}

const noSubscribe = () => () => {};

export default function NotFound() {
  // The real address, read in the browser (on a static host the HTML is 404.html).
  // null while prerendering and hydrating, so the server HTML and first render match.
  const pathname = useSyncExternalStore(noSubscribe, () => window.location.pathname, () => null);
  if (pathname === null) return null;
  const route = marketRoute(pathname);
  if (route?.kind === "markets") return <TerminalView id={route.id} />;
  if (route?.kind === "intelligence") return <MatchIntelligence id={route.id} />;
  return (
    <div className="px-4 py-10 md:px-8">
      <p className="text-sm font-semibold text-ink">Page not found.</p>
      <p className="mt-1 text-xs text-ink-2">
        <Link href="/" className="text-brand">
          Back to all markets
        </Link>
      </p>
    </div>
  );
}
