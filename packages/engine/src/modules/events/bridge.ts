/**
 * Delivery of events-module effects to the modules that own them.
 *
 * Every effect is first recorded in the outbox (state.effects). If the owning
 * module is present (its state is populated) the effect is also translated into
 * that module's published internal action and dispatched. A delivery the target
 * rejects (EngineError) is recorded on the effect (delivered:false, deliveryError)
 * instead of aborting the card: the outbox entry then stays for the owner to poll.
 *
 * Actions are built as plain objects and cast, so this file does not depend on
 * other modules' type unions at compile time.
 */
import { EngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import type { Action, GameState, JsonObject, ModuleName } from "../../core/types";
import type { Effect } from "./state";

type Loose = Record<string, unknown>;

function modState(st: Readonly<GameState>, name: ModuleName): Loose | null {
  const m = (st.modules as unknown as Record<string, unknown>)[name];
  return m && typeof m === "object" && Object.keys(m).length > 0 ? (m as Loose) : null;
}

/** Whether a module is registered with real state (stubs and test doubles have `{}`). */
export function present(st: Readonly<GameState>, name: ModuleName): boolean {
  return modState(st, name) !== null;
}

/** Property publishes per-ward state (crime, blight, policy) at property.wards['1'..'8']. */
export function propertyWards(st: Readonly<GameState>): Record<string, Loose> | null {
  const w = modState(st, "property")?.wards;
  if (!w || typeof w !== "object") return null;
  const one = (w as Loose)["1"];
  return one && typeof one === "object" ? (w as Record<string, Loose>) : null;
}

/** Property owns the crime numbers when it publishes them (rent reads them there). */
export function propertyCrime(st: Readonly<GameState>, ward: number): number | null {
  const v = propertyWards(st)?.[String(ward)]?.crime;
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

/** Dispatch to another module; returns null on success or the error message. Non-recoverable errors propagate. */
export function tryDispatch(ctx: ModuleContext, action: Loose): string | null {
  const type = String(action.type);
  const prefix = type.slice(0, type.indexOf("/")) as ModuleName;
  if (!present(ctx.state, prefix)) return `${prefix} not present`;
  try {
    ctx.dispatch(action as unknown as Action);
    return null;
  } catch (e) {
    if (e instanceof EngineError && e.code !== "DISPATCH_DEPTH" && e.code !== "INVARIANT_VIOLATION") return e.message;
    throw e;
  }
}

const num = (x: unknown) => (typeof x === "number" ? x : 0);

/** The owner's internal action(s) for an effect, or [] if none is published. */
export function actionsFor(e: Readonly<Effect>): Loose[] {
  const d = e.data as JsonObject;
  const seat = typeof d.seat === "string" ? d.seat : null;
  switch (`${e.target}:${e.kind}`) {
    case "bourse:priceShock":
      return [{ type: "bourse/shock", ticker: d.ticker ?? null, bp: num(d.pctBp), target: "price" }];
    case "bourse:allPriceShock":
      return [{ type: "bourse/shock", ticker: null, bp: num(d.pctBp), target: "price" }];
    case "bourse:earningsSurprise":
      return [{ type: "bourse/shock", ticker: d.ticker ?? null, bp: num(d.pctBp), target: "earnings" }];
    case "bourse:sigma":
      return [{ type: "bourse/sigma", multMilli: num(d.multMilli), quarters: num(d.quarters) }];
    case "bourse:maintenance":
      return [{ type: "bourse/maintenance", bp: num(d.bp), turns: num(d.turns) }];
    case "bourse:wageBill":
      return [{ type: "bourse/fixedCost", ticker: d.ticker, cents: num(d.deltaCents) }];
    case "macro:baseRateShift":
      return d.atQuarter !== undefined && d.atQuarter !== null
        ? [{ type: "macro/scheduleSurprise", deltaBp: num(d.deltaBp), source: e.source, ...(e.privateTo ? { seat: e.privateTo } : {}) }]
        : [{ type: "macro/shiftBase", deltaBp: num(d.deltaBp), source: e.source }];
    case "macro:cycleAdvanceChance":
      return [{ type: "macro/adjustAdvance", deltaBp: num(d.deltaBp), source: e.source, ...(e.privateTo ? { seat: e.privateTo } : {}) }];
    case "politics:mood":
      return [{ type: "politics/adjustMood", delta: num(d.delta), reason: e.source }];
    case "politics:reputation":
      return seat ? [{ type: "politics/adjustReputation", seat, delta: num(d.delta), reason: e.source }] : [];
    case "politics:scandal":
      return seat ? [{ type: "politics/adjustScandal", seat, delta: num(d.delta), reason: e.source }] : [];
    case "politics:commend":
      return seat ? [{ type: "politics/commend", seat }] : [];
    case "politics:tableMotion":
      return d.motion ? [{ type: "politics/tableEventMotion", motion: d.motion }] : [];
    case "politics:exposeCouncillor":
      return [{ type: "politics/exposeCouncillor", councillor: null }];
    case "politics:forceOutage":
      return [{ type: "politics/forceOutage", utility: d.utility }];
    case "contracts:audit":
      return seat
        ? [
            { type: "contracts/audit", party: seat },
            { type: "banking/audit", seat },
            { type: "politics/audit", seat, reason: e.source },
          ]
        : [];
    case "contracts:courtClaim":
    case "contracts:appealRight":
      return [{ type: "contracts/notify", kind: e.kind, party: seat ?? (typeof d.defendant === "string" ? d.defendant : null), data: d }];
    // Property polls its outbox entries itself (property/sync.ts consumes every
    // 'lviShift' by seq, delivered or not) and reads rent-policy locks and caps live
    // through ./queries. Dispatching property/adjustLvi as well applied every LVI
    // card twice (Royal Visit gave +10.25%), so these are left to the poller.
    case "property:lviShift":
    case "property:setRentPolicy":
    case "property:rentPolicyCap":
      return [];
    default:
      return [];
  }
}

/** Deliver an effect now (all of its actions); records the outcome on the effect. */
export function deliver(ctx: ModuleContext, e: Effect): void {
  const actions = actionsFor(e);
  if (actions.length === 0) {
    e.delivered = false;
    e.deliveryError = "no owner action";
    return;
  }
  const errors: string[] = [];
  let any = false;
  for (const a of actions) {
    const err = tryDispatch(ctx, a);
    if (err === null) any = true;
    else errors.push(err);
  }
  e.delivered = any;
  e.deliveryError = errors.length ? errors.join("; ") : null;
}
