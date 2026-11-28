/**
 * Sim-only AI behaviour variants for the balance proposals. Each wraps the engine the
 * AI driver sees (like pressure.ts restrictedEngine); the engine and the AI package are
 * untouched, and no rule changes for anyone else.
 *
 * - `noCharterGifts`: AI seats will not sign a contract that hands another seat the last
 *   street of a ward (the deal that completes that seat's Ward Charter). Measures
 *   proposal P1 of the balance report: how much of Baron Ashgrove's lead comes from the
 *   other rivals selling him charters he never sells back.
 * - `ashgroveFlatBids`: Baron Ashgrove bids at auction like everyone else (the engine's
 *   §3.4 bidder and his own limit use ×1.0 instead of ×1.3). Measures proposal P2.
 * - `ashgroveSells`: Baron Ashgrove trades deeds like the others (sellsDeeds true, no
 *   deedPremium), so he can be bought out of a ward and swaps. Measured proposal P3 (since
 *   applied in the AI as a ×2 deedPremium; this variant now removes the premium).
 * - `ashgroveBoth`: both of the above.
 */
import { EngineError, WARDS, type Action, type DocketItem, type Engine, type GameState, type SeatId } from "@lien/engine";
import { cs } from "../../ai/src/engine";
import type { Personality } from "../../ai/src/index";

export const VARIANT_IDS = ["none", "noCharterGifts", "ashgroveFlatBids", "ashgroveSells", "ashgroveBoth"] as const;
export type VariantId = (typeof VARIANT_IDS)[number];

/** True when `seat` signing `contract` would hand another seat the last street of a ward. */
export function giftsCharter(state: Readonly<GameState>, seat: SeatId, contract: string): boolean {
  const c = state.modules.contracts ? cs(state).contracts[contract] : undefined;
  if (!c) return false;
  for (const cl of c.draft.clauses) {
    const a = cl.action;
    if (a.kind !== "transfer_deed" || a.from !== seat || a.to === seat) continue;
    const w = WARDS.find((x) => x.streets.includes(a.square));
    if (w && w.streets.every((sq) => sq === a.square || state.lots[sq]!.owner === a.to)) return true;
  }
  return false;
}

function banned(state: Readonly<GameState>, a: Action, ai: readonly SeatId[]): boolean {
  if (a.type !== "contracts/sign") return false;
  const s = (a as { seat: SeatId }).seat;
  return ai.includes(s) && giftsCharter(state, s, (a as { contract: string }).contract);
}

/** The personality a seat plays under a variant (only Baron Ashgrove's changes). */
export function variantPersonality(p: Personality, id: VariantId): Personality {
  if (p.id !== "ashgrove") return p;
  const flat = id === "ashgroveFlatBids" || id === "ashgroveBoth";
  const sells = id === "ashgroveSells" || id === "ashgroveBoth";
  // configPersonality null: the engine's own auction bidder then uses ×1.0 for this seat.
  return { ...p, ...(flat ? { bidMult: 1, configPersonality: null } : {}), ...(sells ? { sellsDeeds: true, deedPremium: 1 } : {}) };
}

export function variantEngine(base: Engine, id: VariantId, aiSeats: readonly SeatId[]): Engine {
  if (id !== "noCharterGifts") return base;
  const keep = (state: GameState, d: DocketItem) => !banned(state, d.action, aiSeats);
  return {
    ...base,
    docket: (state, seat) => base.docket(state, seat).filter((d) => keep(state, d)),
    fullDocket: (state, seat) => base.fullDocket(state, seat).filter((d) => keep(state, d)),
    legalActions: (state, seat) => base.legalActions(state, seat).filter((a) => !banned(state, a, aiSeats)),
    apply: (state, action, opts) => {
      if (banned(state, action, aiSeats)) throw new EngineError("ILLEGAL_ACTION", "sim variant: this AI does not sell a rival the last street of a ward");
      return base.apply(state, action, opts);
    },
  };
}
