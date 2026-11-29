import { TerminalView } from "@/components/terminal/terminal-view";
import { MARKET_IDS } from "@/lib/data/fixtures";

// Every market is known at build time (mock fixtures), so each page is prerendered.
export function generateStaticParams() {
  return MARKET_IDS.map((id) => ({ id }));
}

export default async function TerminalPage({ params }: PageProps<"/markets/[id]">) {
  const { id } = await params;
  return <TerminalView id={id} />;
}
