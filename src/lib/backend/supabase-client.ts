"use client";
/**
 * Browser Supabase client. Everything the app reads is protected by row-level
 * security, so no server-side code (and no Vercel functions) is involved:
 * the session lives in the browser and every query runs as the signed-in user.
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { SUPABASE_KEY, SUPABASE_URL } from "./config";

let client: SupabaseClient | null = null;

export function supabase(): SupabaseClient {
  if (!client) {
    client = createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" },
      realtime: { params: { eventsPerSecond: 20 } },
    });
  }
  return client;
}
