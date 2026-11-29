"use client";
/**
 * Courtside component library. Every page builds from these, so the visual
 * identity lives here and in globals.css (tokens), not in page code.
 */
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/format";

/* ---------------------------------------------------------------- Card */

/** Ivory card with an optional header row. The workhorse container. */
export function Panel({
  title,
  action,
  children,
  className,
  bodyClassName,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <section className={cn("flex min-w-0 flex-col rounded-[var(--radius-card)] border border-line bg-surface", className)}>
      {(title || action) && (
        <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b border-line px-4">
          {title && <h2 className="truncate text-[13px] font-semibold text-ink">{title}</h2>}
          {action}
        </header>
      )}
      <div className={cn("min-h-0 flex-1 p-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** Page heading: serif title, optional supporting line and right-hand slot. */
export function PageHeader({ title, children, aside }: { title: ReactNode; children?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-[34px] leading-[1.05] font-medium text-ink md:text-[40px]">{title}</h1>
        {children && <p className="mt-2 max-w-2xl text-sm text-ink-2">{children}</p>}
      </div>
      {aside}
    </div>
  );
}

/* ---------------------------------------------------------------- Buttons */

type Variant = "primary" | "secondary" | "quiet" | "yes" | "no" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-brand text-on-brand hover:bg-brand-hover",
  secondary: "border border-line-strong bg-surface text-ink hover:bg-sunk",
  quiet: "text-ink-2 hover:bg-sunk hover:text-ink",
  yes: "bg-yes-fill text-on-brand hover:bg-yes",
  no: "bg-no-fill text-on-brand hover:bg-no",
  danger: "border border-no/40 bg-surface text-no hover:bg-no-soft",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      {...rest}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-40",
        size === "sm" ? "h-7 px-2.5 text-xs" : size === "lg" ? "h-11 px-5 text-sm" : "h-9 px-3.5 text-[13px]",
        VARIANT[variant],
        className,
      )}
    />
  );
}

/** Same look as Button, for links. */
export function buttonClass(variant: Variant = "secondary", size: "sm" | "md" | "lg" = "md") {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-[var(--radius-control)] font-semibold whitespace-nowrap transition-colors",
    size === "sm" ? "h-7 px-2.5 text-xs" : size === "lg" ? "h-11 px-5 text-sm" : "h-9 px-3.5 text-[13px]",
    VARIANT[variant],
  );
}

/* ---------------------------------------------------------------- Selection controls */

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className={cn("inline-flex rounded-[var(--radius-control)] bg-sunk p-0.5", className)}>
      {options.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "rounded-[6px] font-medium whitespace-nowrap transition-colors",
            size === "sm" ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-[13px]",
            value === o.value ? "bg-surface text-brand shadow-[0_1px_2px_rgb(35_38_43/0.08)]" : "text-ink-2 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Underlined tabs for card headers. */
export function Tabs<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
  label: string;
}) {
  return (
    <div role="tablist" aria-label={label} className="flex h-full items-stretch gap-5">
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "-mb-px border-b-2 text-[13px] font-semibold whitespace-nowrap transition-colors",
            value === o.value ? "border-brand text-brand" : "border-transparent text-ink-3 hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- Data display */

/** Flashes sage/red briefly when the value moves. */
export function TickValue({ value, children, className }: { value: number | null; children: ReactNode; className?: string }) {
  const prev = useRef(value);
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  const [key, setKey] = useState(0);
  useEffect(() => {
    if (value !== null && prev.current !== null && value !== prev.current) {
      setDir(value > prev.current ? "up" : "down");
      setKey((k) => k + 1);
    }
    prev.current = value;
  }, [value]);
  return (
    <span key={key} className={cn("rounded-[5px]", dir === "up" && "tick-up", dir === "down" && "tick-down", className)}>
      {children}
    </span>
  );
}

export function Change({ value, unit = "¢" }: { value: number; unit?: string }) {
  const v = Math.round(value);
  if (v === 0) return <span className="text-ink-3">0{unit}</span>;
  return (
    <span className={v > 0 ? "text-yes" : "text-no"}>
      {v > 0 ? "+" : "−"}
      {Math.abs(v)}
      {unit}
    </span>
  );
}

export function Flag({ code }: { code: string }) {
  return <span className="inline-block w-8 shrink-0 text-[10px] font-semibold tracking-wide text-ink-3">{code}</span>;
}

export function Metric({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0", className)}>
      <div className="truncate text-[11px] text-ink-3">{label}</div>
      <div className="truncate text-[15px] font-semibold text-ink">{children}</div>
    </div>
  );
}

export function EmptyState({ children }: { children: ReactNode }) {
  return <p className="py-8 text-center text-[13px] text-ink-3">{children}</p>;
}

/** Tiny inline trend line for tables and cards. */
export function Sparkline({ points, width = 84, height = 24 }: { points: number[]; width?: number; height?: number }) {
  if (points.length < 2) return <span className="inline-block" style={{ width, height }} />;
  const lo = Math.min(...points);
  const hi = Math.max(...points);
  const span = Math.max(4, hi - lo);
  const mid = (hi + lo) / 2;
  const y = (v: number) => height - 2 - ((v - (mid - span / 2)) / span) * (height - 4);
  const x = (i: number) => (i / (points.length - 1)) * width;
  const d = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const up = points[points.length - 1] >= points[0];
  return (
    <svg width={width} height={height} aria-hidden className="block">
      <path d={d} fill="none" stroke={up ? "var(--color-yes)" : "var(--color-no)"} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/* ---------------------------------------------------------------- Tennis marks */

/** The tennis-ball mark: a felt disc with the seam. Used for the server and for live status. */
export function TennisBall({ size = 10, className, title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={cn("shrink-0", className)} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <circle cx="10" cy="10" r="9.25" fill="var(--color-ball)" stroke="rgb(35 38 43 / 0.25)" strokeWidth="0.75" />
      <path d="M2.2 6.2c3.4 1.1 5.2 4.6 4 8.4M17.8 13.8c-3.4-1.1-5.2-4.6-4-8.4" fill="none" stroke="#fffcf6" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

/** Marks the player currently serving. Keeps its space when off so rows don't shift. */
export function ServeDot({ on, className }: { on: boolean; className?: string }) {
  return on ? <TennisBall size={9} className={className} title="Serving" /> : <span className={cn("inline-block size-[9px] shrink-0", className)} />;
}

export function LiveBadge({ label = "Live" }: { label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-plum">
      <TennisBall size={10} className="live-pulse" />
      {label}
    </span>
  );
}

type Status = "LIVE" | "UPCOMING" | "FINISHED" | "SETTLED" | "HALTED";
const STATUS: Record<Status, { label: string; cls: string }> = {
  LIVE: { label: "Live", cls: "bg-plum-soft text-plum" },
  UPCOMING: { label: "Upcoming", cls: "bg-sunk text-ink-2" },
  FINISHED: { label: "Awaiting settlement", cls: "bg-gold-soft text-ink" },
  SETTLED: { label: "Settled", cls: "bg-brand-soft text-brand" },
  HALTED: { label: "Halted", cls: "bg-no-soft text-no" },
};
export function StatusChip({ status, label }: { status: Status; label?: string }) {
  const s = STATUS[status];
  return (
    <span className={cn("inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-[11px] font-semibold", s.cls)}>
      {status === "LIVE" && <TennisBall size={9} className="live-pulse" />}
      {label ?? s.label}
    </span>
  );
}

const SURFACE: Record<string, string> = { Grass: "bg-grass", Clay: "bg-clay", Hard: "bg-hard", "Indoor hard": "bg-hard" };
/** Court surface: a small swatch in the surface's colour and its name. */
export function SurfaceChip({ surface }: { surface: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-ink-2">
      <span className={cn("inline-block h-2.5 w-3.5 rounded-[5px]", SURFACE[surface] ?? "bg-ink-3")} aria-hidden />
      {surface}
    </span>
  );
}

/** Tournament mark: Grand Slams in plum, tour events in green. */
export function TournamentBadge({ name, category }: { name: string; category?: string }) {
  const slam = category === "Grand Slam";
  return (
    <span className="inline-flex items-center gap-2">
      <span
        aria-hidden
        className={cn(
          "font-display inline-flex size-6 items-center justify-center rounded-full text-[11px] font-semibold text-on-brand",
          slam ? "bg-plum" : "bg-brand",
        )}
      >
        {name
          .split(" ")
          .filter((w) => /^[A-Z]/.test(w))
          .slice(0, 2)
          .map((w) => w[0])
          .join("")}
      </span>
      <span className="leading-tight">
        <span className="block text-[13px] font-semibold text-ink">{name}</span>
        {category && <span className="block text-[11px] text-ink-3">{category}</span>}
      </span>
    </span>
  );
}

/**
 * Player medallion: monogram in a ring, with the country code. Stands in for a
 * licensed portrait; pass `src` when one is available.
 */
export function PlayerMedallion({
  name,
  country,
  size = 40,
  tone = "brand",
  src,
}: {
  name: string;
  country?: string;
  size?: number;
  tone?: "brand" | "plum" | "light";
  src?: string;
}) {
  const initials = name
    .split(" ")
    .filter(Boolean)
    .map((p) => p[0])
    .slice(0, 2)
    .join("");
  const ring = tone === "plum" ? "ring-plum/30 bg-plum-soft text-plum" : tone === "light" ? "ring-white/30 bg-white/10 text-on-brand" : "ring-brand/25 bg-brand-soft text-brand";
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={name} className="size-full rounded-full object-cover" />
      ) : (
        <span className={cn("font-display flex size-full items-center justify-center rounded-full ring-1", ring)} style={{ fontSize: size * 0.38 }} aria-hidden>
          {initials}
        </span>
      )}
      {country && (
        <span className="absolute -right-1 -bottom-1 rounded-full border border-line bg-surface px-1 text-[8.5px] font-bold tracking-wide text-ink-2">
          {country}
        </span>
      )}
    </span>
  );
}

/* ---------------------------------------------------------------- Modal */

/** Centered dialog with focus on open, Escape to close and a dimmed backdrop. */
export function Modal({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    if (!open) return;
    const prev = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close.current();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      prev?.focus?.();
    };
  }, [open]);
  if (!open || typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-brand-deep/40 p-3 backdrop-blur-[2px] sm:items-center" onMouseDown={onClose}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        onMouseDown={(e) => e.stopPropagation()}
        className="modal-in w-full max-w-md rounded-[var(--radius-card)] border border-line bg-surface shadow-[var(--shadow-modal)] outline-none"
      >
        <div className="border-b border-line px-5 py-4">
          <h2 className="font-display text-xl font-medium">{title}</h2>
        </div>
        <div className="px-5 py-4 text-sm text-ink-2">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line bg-sunk/50 px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
