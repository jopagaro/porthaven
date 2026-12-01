/** Helpers for the edition-3 (Mayoralty) tests. */
import { makeConfig, type Action, type Engine, type GameEvent, type GameState } from "../../../src/index";
import type { ConfigInput } from "../../../src/core/config";
import { pEngine } from "./helpers";

export function game3(input: ConfigInput = {}): GameState {
  return pEngine.newGame({ ...makeConfig({ seatCount: 4, seed: 7, ...input }), rulesVersion: 3 });
}

/**
 * Set the clock forward to a quarter (default 9, the first quarter of Year 3) without playing it:
 * players first stand for Mayor at Q8 and No Confidence is first allowed at Q8 (tests only).
 */
export function late(s: GameState, quarter = 9): GameState {
  s.clock.quarter = quarter;
  s.clock.quarterOfYear = ((quarter - 1) % 4) + 1;
  s.clock.year = Math.floor((quarter - 1) / 4) + 1;
  s.clock.roundsBefore = (quarter - 1) * s.clock.roundsPerQuarter;
  return s;
}

/** Advance (roll / end turn) until stop(), collecting every event on the way. */
export function advanceE(s: GameState, stop: (s: GameState) => boolean, events: GameEvent[], eng: Engine = pEngine, budget = 5000): GameState {
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    const legal = eng.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in ${s.turn.phase}`);
    const r = eng.apply(s, a);
    events.push(...r.events);
    s = r.state;
  }
  return s;
}

export function toNextQuarterE(s: GameState, events: GameEvent[]): GameState {
  const q = s.clock.quarter;
  return advanceE(s, (x) => x.clock.quarter > q, events);
}

export function problem(s: GameState, a: Action): string | null {
  try {
    pEngine.apply(s, a);
    return null;
  } catch (e) {
    return (e as Error).message;
  }
}

