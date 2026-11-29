"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { isRemote } from "@/lib/backend/config";
import { supabase } from "@/lib/backend/supabase-client";
import { useExchange, useExchangeState, useTennisState } from "@/lib/store/exchange-store";
import { notify } from "@/lib/store/toast-store";
import { audit, totalMoney } from "@/lib/engine";
import { usd } from "@/lib/format";
import { marketRow, type Phase } from "@/lib/view";
import { MatchStatusLine } from "@/components/tennis/scoreboard";
import { scoreString } from "@/lib/tennis/match";
import { Button, Metric, Modal, PageHeader, Panel, Segmented, StatusChip, SurfaceChip } from "@/components/ui/primitives";
import { phaseStatus } from "@/components/markets/match-card";
import { SettlementControls } from "./settlement-controls";

const ORDER: Phase[] = ["FINISHED", "LIVE", "UPCOMING", "SETTLED"];

export function AdminView() {
  const ex = useExchangeState();
  const tennis = useTennisState();
  const running = useExchange((s) => s.simRunning);
  const setRunning = useExchange((s) => s.setSimRunning);
  const speed = useExchange((s) => s.simSpeed);
  const setSpeed = useExchange((s) => s.setSimSpeed);
  const reset = useExchange((s) => s.reset);
  const [confirmReset, setConfirmReset] = useState(false);

  const rows = ex.marketOrder
    .map((id) => marketRow(ex, tennis, id))
    .sort((a, b) => ORDER.indexOf(a.phase) - ORDER.indexOf(b.phase) || a.market.match.startsAt - b.market.match.startsAt);
  const collateral = rows.reduce((s, r) => s + r.market.collateral, 0);
  const isAdmin = useExchange((s) => s.isAdmin);
  const localReport = useMemo(() => (isRemote ? null : audit(ex)), [ex]);
  const remoteReport = useRemoteAudit(isRemote && isAdmin);
  const report = isRemote ? remoteReport : localReport;
  const canControl = !isRemote || isAdmin;
  const [showAudit, setShowAudit] = useState(false);
  const settled = Object.values(ex.settlements).sort((a, b) => b.settledAt - a.settledAt);
  const awaiting = rows.filter((r) => r.phase === "FINISHED").length;

  return (
    <div className="space-y-4 px-3 py-8 md:px-6 md:py-10">
      <PageHeader title="Settlement">
        Finished matches halt trading automatically and wait here for settlement. Settling cancels open orders and pays $1.00 per winning
        share from the market&apos;s collateral.
      </PageHeader>

      {isRemote && !isAdmin && (
        <p className="rounded-[var(--radius-card)] border border-line bg-surface px-3 py-2.5 text-xs text-ink-2">
          Settlement and halts need an administrator account. Ask an admin to grant your account the role (see the README: seed with --admin).
        </p>
      )}
      <div className="grid gap-3 pt-2 lg:grid-cols-3">
        {!isRemote && (
        <Panel title="Simulation">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setRunning(!running)}>
              {running ? "Pause simulation" : "Resume simulation"}
            </Button>
            <Segmented
              size="sm"
              label="Bot activity"
              value={String(speed)}
              onChange={(v) => setSpeed(Number(v))}
              options={[
                { value: "1", label: "Quiet" },
                { value: "3", label: "Normal" },
                { value: "10", label: "Busy" },
              ]}
            />
          </div>
          <p className="mt-2 text-[11px] text-ink-3">
            5 simulated traders: two market makers, two takers, one passive contrarian. In-play markets get four times the attention.
          </p>
        </Panel>
        )}
        <Panel title="Exchange totals">
          <div className="grid grid-cols-3 gap-3">
            <Metric label="Awaiting settlement">
              <span className={awaiting ? "text-plum" : undefined}>{awaiting}</span>
            </Metric>
            <Metric label="Collateral held">{usd(collateral, { compact: true })}</Metric>
            {!isRemote && <Metric label="Cash + collateral">{usd(totalMoney(ex), { compact: true })}</Metric>}
          </div>
        </Panel>
        {!isRemote && (
        <Panel title="Start over">
          <p className="text-xs text-ink-2">Re-seed matches, markets, balances and orders.</p>
          <Button size="sm" variant="danger" className="mt-3" onClick={() => setConfirmReset(true)}>
            Reset demo
          </Button>
          <Modal
            open={confirmReset}
            onClose={() => setConfirmReset(false)}
            title="Reset the demo?"
            footer={
              <>
                <Button variant="quiet" onClick={() => setConfirmReset(false)}>
                  Keep my data
                </Button>
                <Button
                  variant="no"
                  onClick={() => {
                    reset();
                    setConfirmReset(false);
                    notify({ ok: true, message: "Demo reset with fresh markets." });
                  }}
                >
                  Reset everything
                </Button>
              </>
            }
          >
            Matches, markets, balances, orders and history are replaced with a fresh seed. Your trades in this browser are lost.
          </Modal>
        </Panel>
        )}
      </div>

      <Panel
        title="Engine audit"
        action={
          <button onClick={() => setShowAudit(!showAudit)} className="text-xs font-semibold text-brand hover:underline">
            {showAudit ? "Hide checks" : "Show checks"}
          </button>
        }
      >
        {!report ? (
          <p className="text-xs text-ink-2">{isRemote && !isAdmin ? "Visible to administrators." : "Running audit…"}</p>
        ) : (
        <>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <span className={report.ok ? "font-semibold text-yes" : "font-semibold text-no"}>
            {report.ok ? `All ${report.checks.length} checks pass` : `${report.problems.length} problem${report.problems.length === 1 ? "" : "s"} found`}
          </span>
          {isRemote && <span className="text-[11px] text-ink-3">Run in Postgres over the full ledger</span>}
          {report.totals && (
            <>
              <Metric label="Available cash">{usd(report.totals.userCash, { compact: true })}</Metric>
              <Metric label="Reserved">{usd(report.totals.reserved, { compact: true })}</Metric>
              <Metric label="Collateral">{usd(report.totals.collateral, { compact: true })}</Metric>
              <Metric label="USDC issued">{usd(report.totals.issued, { compact: true })}</Metric>
              <Metric label="Journals retained">{report.totals.journals.toLocaleString()}</Metric>
              <Metric label="Commands processed">{ex.commandLog.length ? ex.commandLog[ex.commandLog.length - 1].seq.toLocaleString() : 0}</Metric>
            </>
          )}
        </div>
        {showAudit && (
          <ul className="mt-3 grid gap-1 border-t border-line pt-2 text-xs sm:grid-cols-2">
            {report.checks.map((c) => (
              <li key={c.name} className="flex items-center gap-2">
                <span className={c.ok ? "text-yes" : "text-no"}>{c.ok ? "Pass" : "Fail"}</span>
                <span className="text-ink-2">{c.name}</span>
              </li>
            ))}
            {report.problems.slice(0, 20).map((p, i) => (
              <li key={i} className="text-no sm:col-span-2">
                {p}
              </li>
            ))}
          </ul>
        )}
        </>
        )}
      </Panel>

      <Panel title="Markets" bodyClassName="p-0">
        {rows.map((r) => (
          <div key={r.market.id} className="grid gap-3 border-b border-line px-4 py-3.5 last:border-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] lg:items-center">
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <Link href={`/markets/${r.market.id}`} className="font-display truncate text-[17px] font-medium hover:text-brand">
                  {r.market.playerA.name} v {r.market.playerB.name}
                </Link>
                <StatusChip status={phaseStatus(r)} />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-ink-3">
                <SurfaceChip surface={r.market.match.surface} />
                <span>
                  {r.market.match.tournament}, {r.market.match.round}
                </span>
                {r.match && r.match.status !== "SCHEDULED" && <span className="text-ink-2">{scoreString(r.match)}</span>}
                {r.market.status === "CLOSED" && r.phase !== "FINISHED" && <span className="text-no">Halted</span>}
                <span>Collateral {usd(r.market.collateral, { compact: true })}</span>
              </div>
              {r.match && (
                <div className="mt-0.5">
                  <MatchStatusLine market={r.market} match={r.match} />
                </div>
              )}
            </div>
            {r.match && canControl && <SettlementControls market={r.market} match={r.match} />}
          </div>
        ))}
      </Panel>

      {settled.length > 0 && (
        <Panel title="Settlement records" bodyClassName="p-0 overflow-x-auto">
          {settled.map((rec) => {
            const m = ex.markets[rec.marketId];
            return (
              <div key={rec.marketId} className="border-b border-line px-4 py-3.5 last:border-0">
                <div className="flex flex-wrap items-baseline gap-x-4 text-xs">
                  <span className="font-display text-[15px] font-medium">
                    {m.playerA.name} v {m.playerB.name}
                  </span>
                  <span className="text-ink-2">
                    Winner {rec.winner === "YES" ? m.playerA.shortName : m.playerB.shortName} (YES pays {rec.winner === "YES" ? "$1" : "$0"}, NO pays{" "}
                    {rec.winner === "NO" ? "$1" : "$0"}), {rec.score}
                  </span>
                  <span className="text-ink-3">
                    {new Date(rec.settledAt).toLocaleString()}, {rec.cancelledOrders} orders cancelled, {usd(rec.totalPayout)} paid
                  </span>
                </div>
                <table className="mt-1.5 text-xs">
                  <thead>
                    <tr className="text-[11px] text-ink-3">
                      <th className="pr-6 text-left font-normal">Holder</th>
                      <th className="pr-6 text-right font-normal">Winning × $1</th>
                      <th className="pr-6 text-right font-normal">Losing × $0</th>
                      <th className="pr-6 text-right font-normal">Payout</th>
                      <th className="text-right font-normal">P&amp;L</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rec.payouts.map((p) => (
                      <tr key={p.userId}>
                        <td className="pr-6">{ex.users[p.userId]?.name ?? p.userId}</td>
                        <td className="pr-6 text-right">{p.winningShares.toLocaleString()}</td>
                        <td className="pr-6 text-right">{p.losingShares.toLocaleString()}</td>
                        <td className="pr-6 text-right font-semibold">{usd(p.payout)}</td>
                        <td className={p.pnl >= 0 ? "text-right text-yes" : "text-right text-no"}>{usd(p.pnl, { sign: true })}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </Panel>
      )}
    </div>
  );
}

interface AuditView {
  ok: boolean;
  problems: string[];
  checks: { name: string; ok: boolean }[];
  totals?: { userCash: number; reserved: number; collateral: number; issued: number; journals: number };
}

/** Supabase mode: the reconciliation runs in Postgres (exchange_audit) over the full ledger. */
function useRemoteAudit(enabled: boolean): AuditView | null {
  const [report, setReport] = useState<AuditView | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = async () => {
      const { data, error } = await supabase().rpc("admin_exchange_audit");
      if (!alive) return;
      if (error) {
        setReport({ ok: false, problems: [error.message], checks: [] });
        return;
      }
      const rows = data as { check_name: string; ok: boolean; detail: string | null }[];
      setReport({
        ok: rows.every((r) => r.ok),
        checks: rows.map((r) => ({ name: r.check_name, ok: r.ok })),
        problems: rows.filter((r) => !r.ok).map((r) => `${r.check_name}: ${r.detail ?? ""}`),
      });
    };
    void load();
    const t = setInterval(load, 15_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [enabled]);
  return report;
}
