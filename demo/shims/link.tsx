// Demo-only stand-in for next/link: maps app paths onto plain #hash routes
// (the artifact host only passes simple #names: letters, digits, hyphens).
import type { AnchorHTMLAttributes, ReactNode } from "react";

export function toHash(href: string): string {
  if (href === "/" || href === "") return "#markets";
  if (href.startsWith("/markets/")) return `#${href.slice("/markets/".length)}`;
  if (href.startsWith("/intelligence/")) return `#intel-${href.slice("/intelligence/".length)}`;
  return `#${href.replace(/^\//, "")}`;
}

export default function Link({ href, children, onClick, ...rest }: { href: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={toHash(href)}
      {...rest}
      onClick={(e) => {
        onClick?.(e);
        window.scrollTo(0, 0);
      }}
    >
      {children}
    </a>
  );
}
