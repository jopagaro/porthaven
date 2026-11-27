/**
 * Who must act next: the seats the game is waiting on, and the actions with which a
 * seat can answer a pending decision.
 *
 * Pure (no Node APIs): the browser client imports this through `@lien/server/browser`.
 */
import type { Action, Engine, GameState, PendingDecision, SeatId } from "@lien/engine";

/** The actions with which `seat` can answer pending decision `p` (empty if it has nothing to answer). */
export function answersFor(engine: Engine, state: GameState, p: PendingDecision, seat: SeatId): Action[] {
  if (!p.seats.includes(seat)) return [];
  const legal = engine.legalActions(state, seat).filter((a) => a.type.startsWith(`${p.module}/`));
  const want = ANSWER_TYPES[p.kind];
  if (want) return legal.filter((a) => want.includes(a.type));
  const byId = legal.filter((a) => JSON.stringify(a).includes(`"${p.id}"`));
  if (byId.length) return byId;
  return legal.filter((a) => GENERIC_ANSWER.test(a.type));
}

/** Pending kinds → the action types that answer them. */
export const ANSWER_TYPES: Record<string, string[]> = {
  buyOrDecline: ["property/buy", "property/decline"],
  englishAuction: ["property/bid", "property/pass"],
  sealedAuction: ["property/sealedBid"],
  tender: ["events/tenderBid"],
  assessor: ["events/assessorChoice"],
  foreclosure: ["banking/sealedBid"],
  receivership: ["banking/sealedBid"],
  hmDebtSale: ["banking/sealedBid"],
};
const GENERIC_ANSWER = /\/(bid|pass|decline|buy|sealedBid|tenderBid|choose|choice|answer|respond|vote|accept|reject)$/i;

export interface Needs {
  /** Seats the game is waiting on right now. */
  seats: SeatId[];
  /** "answer": decisions are pending; "turn": the active seat's turn; "none": game over. */
  mode: "answer" | "turn" | "none";
}

export function whoMustAct(engine: Engine, state: GameState): Needs {
  if (state.status !== "playing") return { seats: [], mode: "none" };
  if (state.pending.length > 0) {
    const seats = new Set<SeatId>();
    for (const p of state.pending) for (const s of p.seats) if (answersFor(engine, state, p, s).length > 0) seats.add(s);
    if (seats.size === 0) {
      // Nobody has a recognisable answer: fall back to everyone the decisions name.
      for (const p of state.pending) for (const s of p.seats) seats.add(s);
    }
    return { seats: [...seats], mode: "answer" };
  }
  return { seats: [state.turn.active], mode: "turn" };
}
