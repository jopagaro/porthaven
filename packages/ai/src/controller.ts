/**
 * The AI driver: who acts next, what they choose, and applying it.
 *
 * The engine is the referee. The driver asks `decide` for an action, applies
 * it, and if the engine refuses it (a sized variant the Docket did not list
 * exactly, say) remembers the refusal for the rest of the turn and asks again.
 * After a few refusals it falls back to the plainest legal move, so a game can
 * never stall on the AI.
 */
import { isEngineError, type Action, type Engine, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { actionKey, decide, newMemo } from "./planner";
import type { Brain, Decision, SeatMemo } from "./types";

export interface StepResult {
  state: GameState;
  events: GameEvent[];
  seat: SeatId;
  action: Action;
  decision: Decision | null;
  /** Engine refusals before this action applied. */
  refusals: number;
}

export interface AiDriver {
  readonly engine: Engine;
  /** Memo per seat (resets each turn). */
  readonly memos: Partial<Record<SeatId, SeatMemo>>;
  /** The seat that must act next, or null if it is a seat with no brain (a human). */
  actor(state: Readonly<GameState>): SeatId | null;
  /** Decide and apply one action. Null when the game is over or a human must act. */
  step(state: GameState): StepResult | null;
}

const MAX_REFUSALS = 6;
/** Actions that answer a pending decision (as opposed to desk actions that happen to share the module). */
export const ANSWER_TYPES: readonly string[] = [
  "property/buy",
  "property/decline",
  "property/bid",
  "property/pass",
  "property/sealedBid",
  "banking/sealedBid",
  "events/assessorChoice",
  "events/tenderBid",
];
/** Hard cap on actions one seat takes in one turn (roll, buy, desk work...). */
const MAX_TURN_ACTIONS = 60;

function memoFor(memos: Partial<Record<SeatId, SeatMemo>>, seat: SeatId, turn: number): SeatMemo {
  let m = memos[seat];
  if (!m || m.turn !== turn) {
    m = newMemo(turn);
    memos[seat] = m;
  }
  return m;
}

/** The plainest legal move for a seat: answer the pending decision cheaply, else roll, else end the turn. */
export function fallbackAction(engine: Engine, state: GameState, seat: SeatId, avoid: readonly string[] = []): Action | null {
  const legal = engine.docket(state, seat).filter((d) => !avoid.includes(actionKey(d.action)));
  const pend = state.pending.find((p) => p.seats.includes(seat));
  if (pend) {
    const mine = legal.filter((d) => ANSWER_TYPES.includes(d.action.type));
    const safe = mine.find((d) => /pass|decline|no bid|reject|abstain/i.test(d.label)) ?? [...mine].sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0))[0];
    if (safe) return safe.action;
    return null;
  }
  return (legal.find((d) => d.action.type === "core/roll") ?? legal.find((d) => d.action.type === "core/endTurn"))?.action ?? null;
}

export function createAiDriver(engine: Engine, brains: Partial<Record<SeatId, Brain>>): AiDriver {
  const memos: Partial<Record<SeatId, SeatMemo>> = {};
  const turnActions: Partial<Record<SeatId, { turn: number; n: number }>> = {};

  function actor(state: Readonly<GameState>): SeatId | null {
    if (state.status !== "playing") return null;
    if (state.pending.length > 0) {
      const p = state.pending[0]!;
      // A seat listed on the decision that still has an answer to give (some decisions keep
      // every invited seat listed until the last one has answered).
      const g = state as GameState;
      const answering = p.seats.filter((s) => engine.docket(g, s).some((d) => ANSWER_TYPES.includes(d.action.type)));
      const pool = answering.length ? answering : p.seats;
      return pool.find((s) => brains[s]) ?? null;
    }
    return brains[state.turn.active] ? state.turn.active : null;
  }

  function step(state: GameState): StepResult | null {
    const seat = actor(state);
    if (!seat) return null;
    const brain = brains[seat]!;
    const turn = state.turn.turnNumber;
    const memo = memoFor(memos, seat, turn);
    const ta = turnActions[seat]?.turn === turn ? turnActions[seat]! : (turnActions[seat] = { turn, n: 0 });
    let refusals = 0;
    for (;;) {
      let decision: Decision | null = null;
      let action: Action | null = null;
      if (refusals < MAX_REFUSALS && ta.n < MAX_TURN_ACTIONS) {
        decision = decide(engine, state, seat, brain, memo);
        action = decision?.action ?? null;
      }
      if (!action) action = fallbackAction(engine, state, seat, memo.failed);
      if (!action) action = fallbackAction(engine, state, seat);
      if (!action) throw new Error(`AI ${seat} has no legal action (phase ${state.turn.phase}, pending ${state.pending.map((p) => p.kind).join(",")})`);
      try {
        const r = engine.apply(state, action, { checkInvariants: false });
        ta.n += 1;
        const kind = decision?.kind;
        const key = actionKey(action);
        if (decision && kind !== "pending" && kind !== "core" && kind !== "fallback") {
          memo.done.push(key);
          if (kind !== "emergency") memo.deskActions += 1;
          if (action.type === "contracts/propose") memo.done.push("propose");
          if (action.type === "contracts/fileSuit" && (action as { contract: string | null }).contract === null) memo.done.push("nuisance");
          if (kind === "finance" || action.type === "banking/takeLoan" || action.type === "property/mortgage" || action.type === "banking/hmBorrow" || action.type === "bourse/issueBond") memo.borrowed = true;
          if (kind === "treasury") memo.repaid = true;
        }
        if (decision && state.pending.some((p) => p.seats.includes(seat)) && kind !== "pending") memo.pendingSide += 1;
        // An answer that leaves the same decision pending on this seat must not be repeated.
        const before = state.pending.find((p) => p.seats.includes(seat));
        if (before && r.state.pending.some((p) => p.id === before.id && p.seats.includes(seat)) && (kind === "pending" || kind === "fallback")) memo.failed.push(key);
        return { state: r.state, events: r.events, seat, action, decision, refusals };
      } catch (e) {
        if (!isEngineError(e)) throw e;
        refusals += 1;
        memo.failed.push(actionKey(action));
        if (refusals > MAX_REFUSALS + 4) throw new Error(`AI ${seat} stuck: ${e.message}`);
      }
    }
  }

  return { engine, memos, actor, step };
}

/** Play a game to the end with AI brains in every listed seat. Returns the final state and the action log. */
export function playOut(engine: Engine, start: GameState, brains: Partial<Record<SeatId, Brain>>, opts: { maxActions?: number; onStep?: (r: StepResult) => void } = {}): { state: GameState; actions: Action[] } {
  const driver = createAiDriver(engine, brains);
  let s = start;
  const actions: Action[] = [];
  const max = opts.maxActions ?? 100_000;
  for (let i = 0; i < max && s.status === "playing"; i++) {
    const r = driver.step(s);
    if (!r) break;
    actions.push(r.action);
    s = r.state;
    opts.onStep?.(r);
  }
  return { state: s, actions };
}
