"use client";
/** Drives the bot traders on a timer while the simulation is switched on. */
import { useEffect } from "react";
import { isRemote } from "@/lib/backend/config";
import { useExchange } from "@/lib/store/exchange-store";

const TICK_MS = 1000;

export function SimulationDriver() {
  const running = useExchange((s) => s.simRunning);
  const speed = useExchange((s) => s.simSpeed);
  const hydrated = useExchange((s) => s.hydrated);

  useEffect(() => {
    // With Supabase, matches and bots run in the simulator service, not the browser.
    if (isRemote || !running || !hydrated) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible") useExchange.getState().simTick(speed);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [running, speed, hydrated]);

  return null;
}
