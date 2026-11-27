/**
 * AI randomness. The AI only ever draws from the "ai" stream, and never
 * advances the engine's own copy of it (an AI decision is not an action until
 * it is applied). Each decision forks the "ai" stream from the game seed and a
 * decision key (seat, turn, journal sequence, step within the turn), so a
 * decision is a pure function of (state, seat, brain, memo): the same seed and
 * the same actions replay the same AI choices.
 */
import { createRng, hashString, nextFloat, type GameState, type RngState, type SeatId } from "./engine";
import type { SeatMemo } from "./types";

export const AI_STREAM = "ai";

export function decisionKey(state: Readonly<GameState>, seat: SeatId, memo: SeatMemo): string {
  return `${seat}|t${state.turn.turnNumber}|j${state.ledger.seq}|d${memo.deskActions}|p${memo.pendingSide}|f${memo.failed.length}|n${state.pending.length}`;
}

export function decisionRng(state: Readonly<GameState>, seat: SeatId, memo: SeatMemo): RngState {
  return createRng((state.config.seed ^ hashString(decisionKey(state, seat, memo))) >>> 0, AI_STREAM);
}

/** A stream that stays fixed for a whole quarter (e.g. a seat's noisy phase belief must not flicker turn to turn). */
export function quarterRng(state: Readonly<GameState>, seat: SeatId, salt: string): RngState {
  return createRng((state.config.seed ^ hashString(`${salt}|${seat}|q${state.clock.quarter}`)) >>> 0, AI_STREAM);
}

export function chance(rng: RngState, bp: number): boolean {
  return bp > 0 && nextFloat(rng) * 10000 < bp;
}
