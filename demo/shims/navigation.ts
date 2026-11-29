// Demo-only stand-in for next/navigation, driven by location.hash.
import { useSyncExternalStore } from "react";
import { toHash } from "./link";

export function hashToPath(hash: string): string {
  const h = hash.replace(/^#/, "");
  if (!h || h === "markets") return "/";
  if (h === "portfolio" || h === "admin" || h === "intelligence") return `/${h}`;
  if (h.startsWith("intel-")) return `/intelligence/${h.slice("intel-".length)}`;
  return `/markets/${h}`;
}

const subscribe = (cb: () => void) => {
  window.addEventListener("hashchange", cb);
  return () => window.removeEventListener("hashchange", cb);
};

export function usePathname(): string {
  return useSyncExternalStore(subscribe, () => hashToPath(window.location.hash), () => "/");
}

export function useRouter() {
  return {
    push(href: string) {
      window.location.hash = toHash(href);
      window.scrollTo(0, 0);
    },
  };
}
