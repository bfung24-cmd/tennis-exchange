import type { Command } from "../../../src/lib/engine";

/** The CREATE_MARKET command's payload. */
export type MarketInfoInput = Omit<Extract<Command, { type: "CREATE_MARKET" }>, "type">;
