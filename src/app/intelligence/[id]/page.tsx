import { MatchIntelligence } from "@/components/intelligence/match-intelligence";
import { MARKET_IDS } from "@/lib/data/fixtures";

export function generateStaticParams() {
  return MARKET_IDS.map((id) => ({ id }));
}

export default async function MatchIntelligencePage({ params }: PageProps<"/intelligence/[id]">) {
  const { id } = await params;
  return <MatchIntelligence id={id} />;
}
