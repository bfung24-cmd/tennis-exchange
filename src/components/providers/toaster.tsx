"use client";
import { useToasts } from "@/lib/store/toast-store";
import { cn } from "@/lib/format";

export function Toaster() {
  const toasts = useToasts((s) => s.toasts);
  const dismiss = useToasts((s) => s.dismiss);
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6 md:items-end md:px-6"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          onClick={() => dismiss(t.id)}
          className={cn(
            "pointer-events-auto w-full max-w-sm rounded-[var(--radius-control)] border border-l-4 bg-surface px-4 py-3 text-left text-sm text-ink shadow-[var(--shadow-modal)]",
            t.tone === "ok" ? "border-line border-l-yes-fill" : "border-line border-l-no-fill",
          )}
        >
          <span className={cn("mr-2 inline-block size-2 rounded-full align-middle", t.tone === "ok" ? "bg-yes-fill" : "bg-no-fill")} />
          {t.text}
        </button>
      ))}
    </div>
  );
}
