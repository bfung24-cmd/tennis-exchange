import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { AppShell } from "@/components/layout/app-shell";
import { ExchangeGate } from "@/components/providers/exchange-gate";
import { SimulationDriver } from "@/components/providers/simulation-driver";
import { Toaster } from "@/components/providers/toaster";
import "./globals.css";

// Self-hosted variable font (weight + width axes): no external requests at build or runtime.
const archivo = localFont({
  src: "./fonts/archivo.woff2",
  variable: "--font-archivo",
  weight: "100 900",
  display: "swap",
  declarations: [{ prop: "font-stretch", value: "62% 125%" }],
});

// Editorial serif for titles and player names (optical-size + weight axes).
const newsreader = localFont({
  src: [
    { path: "./fonts/newsreader.woff2", style: "normal" },
    { path: "./fonts/newsreader-italic.woff2", style: "italic" },
  ],
  variable: "--font-newsreader",
  weight: "200 800",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Courtside: the tennis exchange",
  description: "Peer-to-peer binary markets on tennis match outcomes. Prototype with simulated funds.",
};

export const viewport: Viewport = {
  themeColor: "#14321f",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${archivo.variable} ${newsreader.variable} h-full`}>
      <body className="min-h-full">
        <AppShell>
          <ExchangeGate>{children}</ExchangeGate>
        </AppShell>
        <SimulationDriver />
        <Toaster />
      </body>
    </html>
  );
}
