"use client";
/**
 * Market lifecycle controls. In production the result would come from an
 * oracle (UMA-style optimistic oracle or a signed results feed); here the
 * simulated match supplies the official result and an admin confirms it.
 */
import { useState } from "react";
import type { Market } from "@/lib/engine";
import { useExchange, type SettleChoice } from "@/lib/store/exchange-store";
import { notify } from "@/lib/store/toast-store";
import { resultString } from "@/lib/tennis/match";
import type { MatchState } from "@/lib/tennis/types";
import { Button, Modal } from "@/components/ui/primitives";
import { isRemote } from "@/lib/backend/config";

export function SettlementControls({ market: m, match }: { market: Market; match: MatchState }) {
  const settle = useExchange((s) => s.settle);
  const setStatus = useExchange((s) => s.setMarketStatus);
  const startNow = useExchange((s) => s.startMatchNow);
  const [pending, setPending] = useState<SettleChoice | null>(null);

  if (m.status === "SETTLED") {
    const w = m.resolution!.winner === "YES" ? m.playerA : m.playerB;
    return (
      <p className="text-xs text-ink-2">
        Settled: {w.name} won {m.resolution!.score}.
      </p>
    );
  }

  const winnerName = match.winner === 0 ? m.playerA.name : m.playerB.name;
  const describe = (c: SettleChoice) =>
    c === "OFFICIAL"
      ? `settle with the official result (${winnerName} won ${resultString(match)})`
      : c === "PLAY_OUT"
        ? "simulate the rest of the match instantly and settle with its result"
        : `override the result and settle with ${c === "YES" ? m.playerA.name : m.playerB.name} as the winner`;

  return (
    <div className="flex flex-wrap gap-1.5">
      <Modal
        open={pending !== null}
        onClose={() => setPending(null)}
        title="Settle this market?"
        footer={
          <>
            <Button variant="quiet" onClick={() => setPending(null)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                if (pending) void notify(settle(m.id, pending));
                setPending(null);
              }}
            >
              Settle market
            </Button>
          </>
        }
      >
        <p className="font-display text-[17px] text-ink">
          {m.playerA.name} v {m.playerB.name}
        </p>
        <p className="mt-2">
          You&apos;re about to {pending ? describe(pending) : ""}. Open orders are cancelled and each winning share pays $1.00. This can&apos;t be
          undone.
        </p>
      </Modal>
      {match.status === "FINISHED" && (
        <Btn primary onClick={() => setPending("OFFICIAL")}>
          Settle: {winnerName} won {resultString(match)}
        </Btn>
      )}
      {/* Starting or fast-forwarding matches is the in-browser simulation's job; with Supabase the simulator service runs them. */}
      {!isRemote && match.status === "SCHEDULED" && <Btn onClick={() => notify(startNow(m.id))}>Start match now</Btn>}
      {!isRemote && match.status !== "FINISHED" && <Btn onClick={() => setPending("PLAY_OUT")}>Play out and settle</Btn>}
      <Btn onClick={() => setPending("YES")}>Override: {m.playerA.shortName}</Btn>
      <Btn onClick={() => setPending("NO")}>Override: {m.playerB.shortName}</Btn>
      {match.status !== "FINISHED" && (
        <Btn onClick={() => notify(setStatus(m.id, m.status === "OPEN" ? "CLOSED" : "OPEN"))}>{m.status === "OPEN" ? "Halt trading" : "Reopen trading"}</Btn>
      )}
    </div>
  );
}

function Btn({ onClick, children, primary }: { onClick: () => void; children: React.ReactNode; primary?: boolean }) {
  return (
    <Button size="sm" variant={primary ? "primary" : "secondary"} onClick={onClick}>
      {children}
    </Button>
  );
}
