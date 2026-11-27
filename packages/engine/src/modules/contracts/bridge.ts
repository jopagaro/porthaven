/**
 * Outbound calls to the modules that own an effect (deeds → property, Gaol and
 * conditions → events, audits → politics / banking).
 *
 * Each call is made with ctx.dispatch. If the owning module does not handle the
 * action (UNKNOWN_ACTION: a stub, a test double, or an older version), the
 * contracts module falls back to doing the minimum itself through the core
 * tables, so the contract still executes deterministically.
 */
import { isEngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import { setLotOwner } from "../../core/tables";
import type { Action, EntityId, SeatId } from "../../core/types";

export function tryDispatch(ctx: ModuleContext, action: { type: string } & Record<string, unknown>): boolean {
  try {
    ctx.dispatch(action as unknown as Action);
    return true;
  } catch (e) {
    // UNKNOWN_ACTION: the owner does not implement it. Any other EngineError: the owner
    // refused (handlers validate before mutating). Either way, fall back rather than
    // abort a quarter pipeline.
    if (isEngineError(e)) return false;
    throw e;
  }
}

/** Transfer a deed through the property module (charters, assessed values), else directly. */
export function moveDeed(ctx: ModuleContext, square: number, to: EntityId): void {
  const ok = tryDispatch(ctx, { type: "property/transferDeed", square, to });
  if (!ok || ctx.state.lots[square]!.owner !== to) setLotOwner(ctx.state, square, to);
}

/** Contempt of court → Debtors' Gaol (GAME_DESIGN §8.2), via the events module. */
export function sendToGaol(ctx: ModuleContext, seat: SeatId, offence: "contempt" | "auditFraud"): boolean {
  return tryDispatch(ctx, { type: "events/sendToGaol", seat, offence });
}

/** The non-contract parts of an Audit (§4.2): the Audited condition, banking's off-book check, politics' fine. */
export function dispatchAudit(ctx: ModuleContext, seat: SeatId, reason: string): { fined: boolean } {
  tryDispatch(ctx, { type: "events/addCondition", seat, condition: "audited", source: reason });
  tryDispatch(ctx, { type: "banking/audit", seat });
  const fined = tryDispatch(ctx, { type: "politics/audit", seat, reason });
  return { fined };
}
