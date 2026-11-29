/** Formatting helpers. All money in the engine is integer cents. */

export const usd = (cents: number, opts: { sign?: boolean; compact?: boolean } = {}) => {
  const v = cents / 100;
  const abs = Math.abs(v);
  let body: string;
  if (opts.compact && abs >= 1000) body = `$${new Intl.NumberFormat("en-US", { notation: "compact", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(abs)}`;
  else if (opts.compact) body = `$${Math.round(abs).toLocaleString("en-US")}`;
  else body = `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (v < 0) return `−${body}`;
  return opts.sign && v > 0 ? `+${body}` : body;
};

export const cents = (c: number | null | undefined, digits = 0) =>
  c === null || c === undefined ? "–" : `${c.toFixed(digits)}¢`;

export const pct = (c: number) => `${Math.round(c)}%`;

export const shares = (n: number) => n.toLocaleString("en-US");

export function relativeTime(t: number, now = Date.now()): string {
  const d = t - now;
  const abs = Math.abs(d);
  const m = Math.round(abs / 60_000);
  const h = Math.floor(abs / 3600_000);
  const str = m < 1 ? "now" : m < 60 ? `${m}m` : h < 48 ? `${h}h ${Math.floor((abs % 3600_000) / 60_000)}m` : `${Math.round(h / 24)}d`;
  if (str === "now") return "just now";
  return d > 0 ? `in ${str}` : `${str} ago`;
}

export const clockTime = (t: number) =>
  new Date(t).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

export const dayLabel = (t: number) =>
  new Date(t).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" });

export const cn = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");
