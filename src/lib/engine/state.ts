/** Constructors for an empty exchange and for markets. */
import { emptyBooks } from "./book";
import type { ExchangeState, Market, MatchInfo, Player } from "./types";

export function createExchangeState(): ExchangeState {
  return {
    users: {},
    accounts: {},
    positions: {},
    markets: {},
    marketOrder: [],
    orders: {},
    clientOrderIndex: {},
    trades: [],
    tradesTrimmed: 0,
    journal: [],
    openingBalances: {},
    externalFaucet: 0,
    settlements: {},
    activity: [],
    commandLog: [],
    seq: 0,
  };
}

export function createMarket(id: string, playerA: Player, playerB: Player, match: MatchInfo, fair = 50): Market {
  return {
    id,
    playerA,
    playerB,
    match,
    status: "OPEN",
    books: emptyBooks(),
    collateral: 0,
    pairs: 0,
    lastPrice: null,
    volume: 0,
    notional: 0,
    history: [],
    fairValue: fair,
    anchorValue: fair,
  };
}

export function addMarket(state: ExchangeState, m: Market): void {
  state.markets[m.id] = m;
  state.marketOrder.push(m.id);
}
