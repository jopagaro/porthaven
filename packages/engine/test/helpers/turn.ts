/**
 * Test helper for own-turn actions (GAME_DESIGN §3.7): apply `action` as if its
 * seat were the active seat, then hand the turn back. Unit tests of a module's
 * rules use it so the rule under test, not the turn order, decides the outcome.
 */
import { deepClone, type Action, type ApplyOptions, type ApplyResult, type Engine, type GameState, type SeatId } from "../../src/index";

/** A copy of `s` with `seat` as the active seat (phase unchanged). */
export function onTurnOf(s: GameState, seat: SeatId): GameState {
  const c = deepClone(s);
  c.turn.active = seat;
  return c;
}

/** engine.apply with the action's seat on turn for this one action. */
export function applyAs(engine: Pick<Engine, "apply">, s: GameState, action: Action, opts?: ApplyOptions): ApplyResult {
  const seat = (action as { seat?: SeatId }).seat;
  if (!seat || seat === s.turn.active) return engine.apply(s, action, opts);
  const r = engine.apply(onTurnOf(s, seat), action, opts);
  if (r.state.turn.active === seat) r.state.turn.active = s.turn.active;
  return r;
}
