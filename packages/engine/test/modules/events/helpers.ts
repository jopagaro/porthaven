import {
  checkInvariants,
  createEngine,
  deepClone,
  defineModule,
  post,
  setLotLevel,
  setLotOwner,
  type Action,
  type DevLevel,
  type Engine,
  type EntityId,
  type GameState,
  type SeatId,
} from "../../../src/index";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import type { ModuleContext } from "../../../src/core/module";
import { eventsModule } from "../../../src/modules/events";
import type { EventsAction } from "../../../src/modules/events/actions";
import type { EventsState } from "../../../src/modules/events/state";

/**
 * A test double in the macro slot that lets a test send events' internal actions
 * (ctx.dispatch) and move tokens, through the real reducer.
 */
export const driver = defineModule({
  name: "macro",
  initState: () => ({}) as never,
  // Test drivers, not player moves: never turn-gated (GAME_DESIGN §3.7).
  answerActions: ["macro/dispatch", "macro/moveTo"],
  handle(_state, action, ctx) {
    const a = action as unknown as { type: string; inner?: Action; seat?: SeatId; square?: number; stipend?: boolean };
    if (a.type === "macro/dispatch") ctx.dispatch(a.inner!);
    else if (a.type === "macro/moveTo") ctx.moveTo(a.seat!, a.square!, { collectStipend: a.stipend ?? false, land: true });
    else ctx.fail("UNKNOWN_ACTION", a.type);
  },
});

/** Events module plus the driver; every other module absent. */
export const E: Engine = createEngine([driver, eventsModule]);

export function game(seed = 7, seats = 4, extra: Record<string, unknown> = {}): GameState {
  return E.newGame({ seed, seatCount: seats, rulesVersion: 2, ...extra }); // edition 2 unless a test names another
}

export function ev(s: GameState): EventsState {
  return s.modules.events;
}

/** Apply an events internal action through the driver. */
export function internal(s: GameState, inner: EventsAction): { state: GameState; events: ReturnType<Engine["apply"]>["events"] } {
  return E.apply(s, { type: "macro/dispatch", inner } as unknown as Action);
}

/** Move a seat's token to a square (landing hooks run). */
export function land(s: GameState, seat: SeatId, square: number, stipend = false) {
  return E.apply(s, { type: "macro/moveTo", seat, square, stipend } as unknown as Action);
}

/** Mutate a clone of the state directly (setting up a scenario); money only via balanced postings. */
export function setup(s: GameState, f: (d: GameState) => void): GameState {
  const d = deepClone(s);
  f(d);
  const errs = checkInvariants(d);
  if (errs.length) throw new Error(errs.join("; "));
  return d;
}

export function give(d: GameState, seat: EntityId, cents: number): void {
  if (cents > 0) post(d, { from: "EXCHEQUER", to: seat, cents }, "test:give");
  else if (cents < 0) post(d, { from: seat, to: "EXCHEQUER", cents: -cents }, "test:take", { allowNegative: true });
}

export function own(d: GameState, seat: EntityId, square: number, level: DevLevel = 0): void {
  setLotOwner(d, square, seat);
  setLotLevel(d, square, level);
}

/** Put a card on top of a deck. */
export function stack(d: GameState, deck: "gazette" | "memo" | "tip", n: number): void {
  const k = ev(d).decks[deck];
  k.draw = [n, ...k.draw.filter((x) => x !== n)];
  k.discard = k.discard.filter((x) => x !== n);
}

/** Run logic directly against a draft with a real module context; invariants checked after. */
export function withCtx<T>(s: GameState, f: (d: GameState, ctx: ModuleContext) => T): { state: GameState; out: T; events: unknown[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, E.modules);
  const out = f(d, ctxFor(rt, "events"));
  const errs = checkInvariants(d);
  if (errs.length) throw new Error(errs.join("; "));
  return { state: d, out, events: rt.events };
}

export const cash = (s: GameState, id: EntityId) => s.ledger.cash[id] ?? 0;

/** Answer any pending decision with the first docket line of the waiting seat; else roll / end turn. */
export function stepAny(s: GameState, pickIndex = 0): GameState {
  if (s.pending.length > 0) {
    const p = s.pending[0]!;
    for (const seat of p.seats) {
      const items = E.docket(s, seat).filter((i) => i.action.type.startsWith(`${p.module}/`));
      if (items.length) return E.apply(s, items[Math.min(pickIndex, items.length - 1)]!.action).state;
    }
    throw new Error(`no answer for pending ${p.module}/${p.kind}`);
  }
  const legal = E.legalActions(s, s.turn.active);
  const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
  if (!a) throw new Error(`stuck in ${s.turn.phase}`);
  return E.apply(s, a).state;
}

export function playUntil(s: GameState, stop: (s: GameState) => boolean, budget = 5000): GameState {
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) s = stepAny(s);
  return s;
}

/** End the current turn and play until it is `seat`'s desk again. */
export function nextTurnOf(s: GameState, seat: SeatId): GameState {
  const start = s.turn.turnNumber;
  return playUntil(s, (x) => x.turn.turnNumber > start && x.turn.active === seat && (x.turn.phase === "desk" || x.turn.phase === "resolve") && x.pending.length === 0);
}

export function quarterEnded(s: GameState): GameState {
  const q = s.clock.quarter;
  return playUntil(s, (x) => x.clock.quarter > q);
}

export type { GameState, SeatId };
