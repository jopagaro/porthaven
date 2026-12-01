import { applyAs } from "../../helpers/turn";
import {
  MODULES,
  checkInvariants,
  createEngine,
  deepClone,
  defineModule,
  makeConfig,
  type Action,
  type Engine,
  type EngineModule,
  type GameState,
  type ModuleName,
  type SeatId,
} from "../../../src/index";
import { bourseOf } from "../../../src/modules/bourse";
import type { BourseState, CompanyState } from "../../../src/modules/bourse/state";
import { PX } from "../../../src/modules/bourse/params";

/** A no-op module with empty state (how a not-yet-present module looks to the bourse). */
export function stub(name: ModuleName): EngineModule<ModuleName> {
  return defineModule({
    name,
    initState: () => ({}) as never,
    handle: (_s, a, ctx) => ctx.fail("UNKNOWN_ACTION", `stub ${name} does not handle ${(a as { type: string }).type}`),
  }) as EngineModule<ModuleName>;
}

/** The bourse with the real macro module and every other module stubbed (the bourse's own fallbacks run). */
export const bEngine: Engine = createEngine(MODULES.map((m) => (m.name === "bourse" || m.name === "macro" ? m : stub(m.name))));

/** The full engine with every real module. */
export const fullEngine: Engine = createEngine(MODULES);

export function start(seed = 7, seatCount = 4, engine: Engine = bEngine): GameState {
  return engine.newGame(makeConfig({ seatCount, seed, rulesVersion: 2, seats: Array.from({ length: seatCount }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) }));
}

export function apply(s: GameState, a: Action, engine: Engine = bEngine): GameState {
  return engine.apply(s, a).state;
}

/** apply() with the action's seat on turn for this one action (own-turn rules, GAME_DESIGN §3.7). */
export function applyOnTurn(s: GameState, a: Action, engine: Engine = bEngine): GameState {
  return applyAs(engine, s, a).state;
}

/** Clone and mutate a state for a test set-up (callers keep invariants M/S/B intact). */
export function tweak(s: GameState, f: (d: GameState) => void): GameState {
  const d = deepClone(s);
  f(d);
  return d;
}

export function bourse(s: GameState): BourseState {
  return bourseOf(s);
}

export function co(s: GameState, t: string): CompanyState {
  return bourseOf(s).companies[t]!;
}

export function setRef(s: GameState, t: string, cents: number): GameState {
  return tweak(s, (d) => {
    const c = bourseOf(d).companies[t]!;
    c.refE4 = Math.round(cents * PX);
    c.tempE9 = 0;
  });
}

/** Put the active seat on the Bourse square after its roll (floor privilege). */
export function onFloor(s: GameState): GameState {
  return tweak(s, (d) => {
    const i = d.seats.findIndex((x) => x.id === d.turn.active);
    d.seats[i]!.position = 20;
    d.turn.rolled = true;
    d.turn.mayRollAgain = false;
    d.turn.phase = "resolve";
  });
}

export function setQuarter(s: GameState, q: number): GameState {
  return tweak(s, (d) => {
    d.clock.quarter = q;
    d.clock.quarterOfYear = ((q - 1) % 4) + 1;
    d.clock.year = Math.floor((q - 1) / 4) + 1;
  });
}

/** Finish the active seat's turn (roll until rolling is over, then end the turn). */
export function endTurn(s: GameState, engine: Engine = bEngine): GameState {
  let g = 0;
  while (s.status === "playing" && g++ < 50) {
    const seat = s.turn.active;
    const legal = engine.legalActions(s, seat);
    const roll = legal.find((a) => a.type === "core/roll");
    if (roll) {
      s = engine.apply(s, roll).state;
      continue;
    }
    const end = legal.find((a) => a.type === "core/endTurn");
    if (end) return engine.apply(s, end).state;
    throw new Error(`stuck in ${s.turn.phase}`);
  }
  return s;
}

/** Play whole turns until the quarter number changes. */
export function nextQuarter(s: GameState, engine: Engine = bEngine): GameState {
  const q = s.clock.quarter;
  let g = 0;
  while (s.status === "playing" && s.clock.quarter === q && g++ < 500) s = endTurn(s, engine);
  return s;
}

export function cash(s: GameState, e: string): number {
  return s.ledger.cash[e] ?? 0;
}

export function shares(s: GameState, e: string, t: string): number {
  return s.shares.holdings[e]?.[t] ?? 0;
}

export function expectClean(s: GameState): void {
  const errs = checkInvariants(s);
  if (errs.length) throw new Error(errs.join("; "));
}

export function giveCash(s: GameState, seat: SeatId, cents: number): GameState {
  return tweak(s, (d) => {
    d.ledger.cash[seat] = (d.ledger.cash[seat] ?? 0) + cents;
    d.ledger.cash.EXCHEQUER = (d.ledger.cash.EXCHEQUER ?? 0) - cents;
  });
}
