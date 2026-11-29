"use client";
import { create } from "zustand";

export interface Toast {
  id: number;
  tone: "ok" | "error";
  text: string;
}

interface ToastStore {
  toasts: Toast[];
  push(tone: Toast["tone"], text: string): void;
  dismiss(id: number): void;
}

let n = 0;

export const useToasts = create<ToastStore>((set, get) => ({
  toasts: [],
  push(tone, text) {
    const id = ++n;
    set({ toasts: [...get().toasts.slice(-3), { id, tone, text }] });
    setTimeout(() => get().dismiss(id), tone === "error" ? 6000 : 4000);
  },
  dismiss(id) {
    set({ toasts: get().toasts.filter((t) => t.id !== id) });
  },
}));

type Outcome = { ok: true; message: string } | { ok: false; error: string };

/** Report an action's result (sync or async) as a toast, and pass it through. */
export async function notify<T extends Outcome>(r: T | Promise<T>): Promise<T> {
  const v = await r;
  if (v.ok) useToasts.getState().push("ok", v.message);
  else useToasts.getState().push("error", v.error);
  return v;
}
