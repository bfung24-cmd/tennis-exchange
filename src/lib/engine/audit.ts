/**
 * Full reconciliation of the exchange. Returns every violated invariant (empty = clean).
 * Run by the tests after every scenario and continuously in the Settlement screen.
 */
import { PAYOUT, quote, remaining, restingIds } from "./book";
import { acct, balanceOf } from "./ledger";
import type { ExchangeState } from "./types";

export interface AuditReport {
  ok: boolean;
  problems: string[];
  checks: { name: string; ok: boolean }[];
  totals: { userCash: number; reserved: number; collateral: number; issued: number; journals: number; trades: number };
}

export function audit(state: ExchangeState): AuditReport {
  const problems: string[] = [];
  const checks: { name: string; ok: boolean }[] = [];
  const check = (name: string, fn: () => void) => {
    const before = problems.length;
    fn();
    checks.push({ name, ok: problems.length === before });
  };

  check("Every journal balances to zero", () => {
    for (const j of state.journal) {
      const s = j.lines.reduce((x, l) => x + l.amount, 0);
      if (s !== 0) problems.push(`Journal ${j.id} (${j.type}) sums to ${s}`);
    }
  });

  check("Balances equal opening balance + journal lines", () => {
    const sums: Record<string, number> = { ...state.openingBalances };
    for (const j of state.journal) for (const l of j.lines) sums[l.account] = (sums[l.account] ?? 0) + l.amount;
    const keys = new Set<string>(Object.keys(sums));
    for (const u of Object.keys(state.accounts)) {
      keys.add(acct.available(u));
      keys.add(acct.reserved(u));
    }
    for (const mId of Object.keys(state.markets)) keys.add(acct.collateral(mId));
    keys.add(acct.faucet);
    for (const k of keys) {
      const ledger = sums[k] ?? 0;
      const live = balanceOf(state, k);
      if (ledger !== live) problems.push(`${k}: balance ${live} but ledger says ${ledger}`);
    }
  });

  check("No negative balances or holdings", () => {
    for (const [u, a] of Object.entries(state.accounts)) {
      if (a.available < 0) problems.push(`${u} available is negative (${a.available})`);
      if (a.reserved < 0) problems.push(`${u} reserved is negative (${a.reserved})`);
    }
    for (const p of Object.values(state.positions))
      for (const o of ["YES", "NO"] as const) {
        const h = p[o];
        if (h.shares < 0 || h.reserved < 0 || h.reserved > h.shares) problems.push(`${p.userId}:${p.marketId} ${o} holding invalid (${h.shares} owned, ${h.reserved} reserved)`);
      }
  });

  check("Reservations equal open orders", () => {
    const cash: Record<string, number> = {};
    const shares: Record<string, number> = {};
    for (const m of Object.values(state.markets))
      for (const id of restingIds(m)) {
        const o = state.orders[id];
        if (!o) {
          problems.push(`Book of ${m.id} references missing order ${id}`);
          continue;
        }
        if (o.status !== "OPEN" && o.status !== "PARTIAL") problems.push(`Order ${id} rests on the book with status ${o.status}`);
        if (remaining(o) <= 0) problems.push(`Order ${id} rests with nothing remaining`);
        if (o.side === "BUY") cash[o.userId] = (cash[o.userId] ?? 0) + o.price * remaining(o);
        else {
          const k = `${o.userId}:${o.marketId}:${o.outcome}`;
          shares[k] = (shares[k] ?? 0) + remaining(o);
        }
      }
    for (const [u, a] of Object.entries(state.accounts))
      if ((cash[u] ?? 0) !== a.reserved) problems.push(`${u}: reserved cash ${a.reserved} but open buy orders need ${cash[u] ?? 0}`);
    for (const p of Object.values(state.positions))
      for (const o of ["YES", "NO"] as const) {
        const need = shares[`${p.userId}:${p.marketId}:${o}`] ?? 0;
        if (need !== p[o].reserved) problems.push(`${p.userId}:${p.marketId}: reserved ${o} ${p[o].reserved} but open sell orders need ${need}`);
      }
    // Every open order must be on the book exactly once.
    const onBook = new Map<string, number>();
    for (const m of Object.values(state.markets)) for (const id of restingIds(m)) onBook.set(id, (onBook.get(id) ?? 0) + 1);
    for (const o of Object.values(state.orders)) {
      const n = onBook.get(o.id) ?? 0;
      if ((o.status === "OPEN" || o.status === "PARTIAL") && n !== 1) problems.push(`Open order ${o.id} appears ${n} times on the books`);
    }
  });

  check("YES supply = NO supply = pairs; collateral = $1 per pair", () => {
    const yes: Record<string, number> = {};
    const no: Record<string, number> = {};
    for (const p of Object.values(state.positions)) {
      yes[p.marketId] = (yes[p.marketId] ?? 0) + p.YES.shares;
      no[p.marketId] = (no[p.marketId] ?? 0) + p.NO.shares;
    }
    for (const m of Object.values(state.markets)) {
      if ((yes[m.id] ?? 0) !== m.pairs || (no[m.id] ?? 0) !== m.pairs)
        problems.push(`${m.id}: YES supply ${yes[m.id] ?? 0}, NO supply ${no[m.id] ?? 0}, pairs ${m.pairs}`);
      if (m.collateral !== m.pairs * PAYOUT) problems.push(`${m.id}: collateral ${m.collateral} ≠ ${m.pairs} pairs × $1`);
    }
  });

  check("Books sorted by price-time and not crossed", () => {
    for (const m of Object.values(state.markets)) {
      for (const outcome of ["YES", "NO"] as const)
        for (const side of ["bids", "asks"] as const) {
          const list = m.books[outcome][side].map((id) => state.orders[id]).filter(Boolean);
          for (let i = 1; i < list.length; i++) {
            const a = list[i - 1];
            const b = list[i];
            const priceOk = side === "bids" ? a.price >= b.price : a.price <= b.price;
            const timeOk = a.price !== b.price || a.seq < b.seq;
            if (!priceOk || !timeOk) problems.push(`${m.id} ${outcome} ${side} out of priority order at ${a.id}/${b.id}`);
          }
        }
      const q = quote(state, m);
      if (q.bestBid !== null && q.bestAsk !== null && q.bestBid >= q.bestAsk)
        problems.push(`${m.id}: crossed book (bid ${q.bestBid} ≥ ask ${q.bestAsk})`);
      if (m.status !== "OPEN" && restingIds(m).length) problems.push(`${m.id} is ${m.status} but has resting orders`);
    }
  });

  check("Orders: fills within size; filled = sum of their trades", () => {
    // While the trade tape has never been trimmed every order can be checked; after
    // that, only orders created after the oldest retained trade.
    const complete = state.tradesTrimmed === 0;
    const oldest = state.trades.length ? state.trades[0].timestamp : 0;
    const traded: Record<string, number> = {};
    for (const t of state.trades) {
      traded[t.takerOrderId] = (traded[t.takerOrderId] ?? 0) + t.quantity;
      traded[t.makerOrderId] = (traded[t.makerOrderId] ?? 0) + t.quantity;
    }
    for (const o of Object.values(state.orders)) {
      if (o.filled < 0 || o.filled > o.quantity) problems.push(`Order ${o.id} filled ${o.filled} of ${o.quantity}`);
      if (o.status === "FILLED" && o.filled !== o.quantity) problems.push(`Order ${o.id} marked FILLED at ${o.filled}/${o.quantity}`);
      // Only checkable while every trade of the order is still retained.
      if ((complete || o.createdAt > oldest) && (traded[o.id] ?? 0) !== o.filled) problems.push(`Order ${o.id} filled ${o.filled} but trades total ${traded[o.id] ?? 0}`);
    }
  });

  check("Every trade has exactly one ledger journal", () => {
    const firstJournalSeq = state.journal.length ? state.journal[0].seq : Infinity;
    const count: Record<string, number> = {};
    for (const j of state.journal) if (j.tradeId) count[j.tradeId] = (count[j.tradeId] ?? 0) + 1;
    for (const t of state.trades) {
      if (t.seq < firstJournalSeq) continue; // journal already compacted
      if ((count[t.id] ?? 0) !== 1) problems.push(`Trade ${t.id} has ${count[t.id] ?? 0} journals`);
    }
    const ids = new Set(state.trades.map((t) => t.id));
    if (ids.size !== state.trades.length) problems.push("Duplicate trade ids");
  });

  check("Money is conserved (cash + collateral = USDC issued)", () => {
    const userCash = Object.values(state.accounts).reduce((s, a) => s + a.available + a.reserved, 0);
    const collateral = Object.values(state.markets).reduce((s, m) => s + m.collateral, 0);
    if (userCash + collateral !== -state.externalFaucet)
      problems.push(`Cash ${userCash} + collateral ${collateral} ≠ issued ${-state.externalFaucet}`);
  });

  const userCash = Object.values(state.accounts).reduce((s, a) => s + a.available, 0);
  const reserved = Object.values(state.accounts).reduce((s, a) => s + a.reserved, 0);
  const collateral = Object.values(state.markets).reduce((s, m) => s + m.collateral, 0);
  return {
    ok: problems.length === 0,
    problems,
    checks,
    totals: { userCash, reserved, collateral, issued: -state.externalFaucet, journals: state.journal.length, trades: state.trades.length },
  };
}
