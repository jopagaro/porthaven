/**
 * The @lien/ai driver (controller.ts) with two sim-only seams for the strategy tournament:
 * a `pre` hook that may make one move before the planner decides (own desk only), and a
 * `veto` that forbids a planner choice for the rest of the turn. With no hooks it behaves
 * as createAiDriver.
 */
import { isEngineError, type Action, type Engine, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { actionKey, decide, fallbackAction, newMemo, type Brain, type Decision, type SeatMemo } from "../../ai/src/index";
import type { HookMem, Hooks } from "./mp-strat-archetypes";

const ANSWER_TYPES = ["property/buy", "property/decline", "property/bid", "property/pass", "property/sealedBid", "banking/sealedBid", "events/assessorChoice", "events/tenderBid"];
const MAX_REFUSALS = 6;
const MAX_TURN_ACTIONS = 60;
const MAX_HOOK_PER_TURN = 8;
const MAX_VETO = 12;

export interface HookStep {
  state: GameState;
  events: GameEvent[];
  seat: SeatId;
  action: Action;
  decision: Decision | null;
  hook: boolean;
}

export function createHookDriver(engine: Engine, brains: Partial<Record<SeatId, Brain>>, hooks: Partial<Record<SeatId, Hooks>>) {
  const memos: Partial<Record<SeatId, SeatMemo>> = {};
  const mems: Partial<Record<SeatId, HookMem>> = {};
  const turnActions: Partial<Record<SeatId, { turn: number; n: number; hook: number; veto: number }>> = {};

  function actor(state: Readonly<GameState>): SeatId | null {
    if (state.status !== "playing") return null;
    if (state.pending.length > 0) {
      const p = state.pending[0]!;
      const g = state as GameState;
      const answering = p.seats.filter((s) => engine.docket(g, s).some((d) => ANSWER_TYPES.includes(d.action.type)));
      const pool = answering.length ? answering : p.seats;
      return pool.find((s) => brains[s]) ?? null;
    }
    return brains[state.turn.active] ? state.turn.active : null;
  }

  function step(state: GameState): HookStep | null {
    const seat = actor(state);
    if (!seat) return null;
    const brain = brains[seat]!;
    const turn = state.turn.turnNumber;
    let memo = memos[seat];
    if (!memo || memo.turn !== turn) memos[seat] = memo = newMemo(turn);
    const ta = turnActions[seat]?.turn === turn ? turnActions[seat]! : (turnActions[seat] = { turn, n: 0, hook: 0, veto: 0 });
    const h = hooks[seat] ?? {};
    const mem = (mems[seat] ??= {});
    // 1. The hook, on the seat's own desk with nothing pending on it.
    const ownDesk = state.turn.active === seat && (state.turn.phase === "desk" || state.turn.phase === "resolve") && !state.pending.some((p) => p.seats.includes(seat));
    const tryHook = (phase: "pre" | "post"): HookStep | null => {
      if (!h.move || !ownDesk || ta.hook >= MAX_HOOK_PER_TURN || ta.n >= MAX_TURN_ACTIONS || (state.ledger.cash[seat] ?? 0) < 0) return null;
      let a: Action | null = null;
      try {
        a = h.move({ phase, engine, state, seat, brain, memo, mem });
      } catch {
        a = null;
      }
      if (!a || memo.failed.includes(actionKey(a))) return null;
      ta.hook += 1;
      try {
        const r = engine.apply(state, a, { checkInvariants: false });
        ta.n += 1;
        mem.hookActions = (mem.hookActions ?? 0) + 1;
        return { state: r.state, events: r.events, seat, action: a, decision: null, hook: true };
      } catch (e) {
        if (!isEngineError(e)) throw e;
        memo.failed.push(actionKey(a));
        return null;
      }
    };
    const pre = tryHook("pre");
    if (pre) return pre;
    // 2. The planner (as controller.ts), with the veto.
    let refusals = 0;
    for (;;) {
      let decision: Decision | null = null;
      let action: Action | null = null;
      if (refusals < MAX_REFUSALS && ta.n < MAX_TURN_ACTIONS) {
        decision = decide(engine, state, seat, brain, memo);
        action = decision?.action ?? null;
        if (decision?.kind === "core") {
          const post = tryHook("post");
          if (post) return post;
        }
        if (decision && h.veto && ta.veto < MAX_VETO && h.veto(decision)) {
          ta.veto += 1;
          memo.failed.push(actionKey(decision.action));
          continue;
        }
      }
      if (!action) action = fallbackAction(engine, state, seat, memo.failed);
      if (!action) action = fallbackAction(engine, state, seat);
      if (!action) throw new Error(`AI ${seat} has no legal action (phase ${state.turn.phase})`);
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
        const before = state.pending.find((p) => p.seats.includes(seat));
        if (before && r.state.pending.some((p) => p.id === before.id && p.seats.includes(seat)) && (kind === "pending" || kind === "fallback")) memo.failed.push(key);
        return { state: r.state, events: r.events, seat, action, decision, hook: false };
      } catch (e) {
        if (!isEngineError(e)) throw e;
        refusals += 1;
        memo.failed.push(actionKey(action));
        if (refusals > MAX_REFUSALS + 4) throw new Error(`AI ${seat} stuck: ${e.message}`);
      }
    }
  }

  return { engine, memos, mems, actor, step };
}
