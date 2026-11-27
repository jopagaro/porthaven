/**
 * Talking to other modules. Politics never writes another module's state; it sends
 * their published internal actions through ctx.dispatch, but only when that module
 * is running (its state is populated), and a rejection never aborts politics' own
 * work (a quarter-end hook that threw would stall the game). Every one-off effect is
 * also recorded as a Notice (delivered = whether a dispatch succeeded), so a consumer
 * that polls instead of handling the action can catch up from the notice log.
 */
import { EngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import type { Action, GameState, ModuleName } from "../../core/types";
import type { Notice } from "./state";
import { pol } from "./util";

type Loose = Record<string, unknown>;

/** Whether a module is registered with real state (stubs and test doubles have `{}`). */
export function present(state: Readonly<GameState>, name: ModuleName): boolean {
  const m = (state.modules as unknown as Record<string, unknown>)[name];
  return !!m && typeof m === "object" && Object.keys(m).length > 0;
}

/** Dispatch if the owner is present; returns true on success. Recoverable rejections are swallowed. */
export function safeDispatch(ctx: ModuleContext, action: Loose): boolean {
  const type = String(action["type"]);
  const prefix = type.slice(0, type.indexOf("/")) as ModuleName;
  if (!present(ctx.state, prefix)) return false;
  try {
    ctx.dispatch(action as unknown as Action);
    return true;
  } catch (e) {
    if (e instanceof EngineError && e.code !== "DISPATCH_DEPTH" && e.code !== "INVARIANT_VIOLATION") return false;
    throw e;
  }
}

/** Record a notice (and say whether some module already applied it). */
export function notice(state: GameState, ctx: ModuleContext, kind: Notice["kind"], data: Notice["data"], delivered: boolean): void {
  const p = pol(state);
  p.noticeSeq += 1;
  p.notices.push({ seq: p.noticeSeq, quarter: state.clock.quarter, turn: state.turn.turnNumber, kind, data, delivered });
  if (p.notices.length > 100) p.notices.splice(0, p.notices.length - 100);
  ctx.emit({ type: "politics/notice", kind, seq: p.noticeSeq });
}

/** Dispatch each action (if its owner is present) and log the notice. */
export function sendEffect(state: GameState, ctx: ModuleContext, kind: Notice["kind"], data: Notice["data"], actions: Loose[]): void {
  let delivered = false;
  for (const a of actions) delivered = safeDispatch(ctx, a) || delivered;
  notice(state, ctx, kind, data, delivered);
}
