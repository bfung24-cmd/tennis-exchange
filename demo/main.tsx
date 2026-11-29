// Single-file demo entry: same components and engine as the Next.js app, hash-routed.
import { createRoot } from "react-dom/client";
import { AppShell } from "@/components/layout/app-shell";
import { ExchangeGate } from "@/components/providers/exchange-gate";
import { SimulationDriver } from "@/components/providers/simulation-driver";
import { Toaster } from "@/components/providers/toaster";
import { MarketsBoard } from "@/components/markets/markets-board";
import { TerminalView } from "@/components/terminal/terminal-view";
import { IntelligenceHub } from "@/components/intelligence/intelligence-hub";
import { MatchIntelligence } from "@/components/intelligence/match-intelligence";
import { PortfolioView } from "@/components/portfolio/portfolio-view";
import { AdminView } from "@/components/admin/admin-view";
import { usePathname } from "next/navigation";

function Router() {
  const path = usePathname();
  if (path === "/portfolio") return <PortfolioView />;
  if (path === "/admin") return <AdminView />;
  if (path === "/intelligence") return <IntelligenceHub />;
  if (path.startsWith("/intelligence/")) {
    const id = path.slice("/intelligence/".length);
    return <MatchIntelligence key={id} id={id} />;
  }
  if (path.startsWith("/markets/")) {
    const id = path.slice("/markets/".length);
    return <TerminalView key={id} id={id} />;
  }
  return <MarketsBoard />;
}

createRoot(document.getElementById("root")!).render(
  <>
    <AppShell>
      <ExchangeGate>
        <Router />
      </ExchangeGate>
    </AppShell>
    <SimulationDriver />
    <Toaster />
  </>,
);
