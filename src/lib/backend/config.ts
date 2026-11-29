/**
 * Which data source the app uses.
 *
 *  - "supabase": NEXT_PUBLIC_SUPABASE_URL and a publishable (anon) key are set.
 *    Data comes from Postgres, orders go to the matching engine service via
 *    the command queue, users sign in with Supabase Auth.
 *  - "local": no Supabase configured. The original in-browser demo: the
 *    engine, bots and matches run in this tab and persist to localStorage.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "";

export type BackendMode = "supabase" | "local";
export const BACKEND_MODE: BackendMode = SUPABASE_URL && SUPABASE_KEY ? "supabase" : "local";
export const isRemote = BACKEND_MODE === "supabase";

/** Pseudo-trader that owns aggregated book levels in the client's mirror (other people's orders). */
export const BOOK_OWNER = "~book";
export const GUEST = "~guest";
