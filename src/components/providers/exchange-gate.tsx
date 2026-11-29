"use client";
/**
 * Client-only boundary for the exchange.
 *
 * The exchange lives in the browser (localStorage), so the server can't know
 * its contents. Rather than render a server snapshot that would immediately
 * disagree with the client (hydration mismatch), pages render a skeleton until
 * the persisted state has been loaded, or a fresh one seeded.
 */
import { useEffect, type ReactNode } from "react";
import { useExchange } from "@/lib/store/exchange-store";

export function ExchangeGate({ children }: { children: ReactNode }) {
  const hydrated = useExchange((s) => s.hydrated);
  const loadError = useExchange((s) => s.loadError);

  useEffect(() => {
    const done = () => void useExchange.getState().init();
    const r = useExchange.persist.rehydrate();
    if (r && typeof (r as Promise<void>).then === "function") (r as Promise<void>).then(done, done);
    else done();
  }, []);

  if (!hydrated && loadError) return <LoadFailed message={loadError} />;
  if (!hydrated) return <LoadingCourt />;
  return <>{children}</>;
}

function LoadingCourt() {
  return (
    <div className="px-4 py-8 md:px-8 md:py-10" aria-busy="true" aria-live="polite">
      <p className="text-xs text-ink-2">Opening the books and starting matches…</p>
      <div className="mt-6 grid gap-3">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="h-24 animate-pulse rounded-[var(--radius-card)] border border-line bg-surface motion-reduce:animate-none" />
        ))}
      </div>
    </div>
  );
}

function LoadFailed({ message }: { message: string }) {
  return (
    <div className="px-3 py-10 md:px-5">
      <p className="text-sm font-semibold text-no">Couldn&apos;t load the exchange from Supabase.</p>
      <p className="mt-1 max-w-xl text-xs text-ink-2">{message}</p>
      <p className="mt-3 max-w-xl text-xs text-ink-3">
        Check NEXT_PUBLIC_SUPABASE_URL and the publishable key, and that the migrations in supabase/migrations have been applied.
      </p>
    </div>
  );
}
