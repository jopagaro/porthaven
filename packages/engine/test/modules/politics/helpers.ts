import { createEngine, makeConfig, type Action, type Engine, type GameState, type SeatId } from "../../../src/index";
import { politicsModule } from "../../../src/modules/politics";
import type { ConfigInput } from "../../../src/core/config";

/** An engine with only the politics module (other modules' state is {}), so tests are isolated. */
export const pEngine: Engine = createEngine([politicsModule]);

export function game(input: ConfigInput = {}): GameState {
  return pEngine.newGame(makeConfig({ seatCount: 4, seed: 7, rulesVersion: 2, ...input })); // edition 2 unless a test names another
}

/** Roll / end turn for the active seat until stop() (or the budget runs out). */
export function advance(s: GameState, stop: (s: GameState) => boolean, budget = 5000, eng: Engine = pEngine): GameState {
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    const legal = eng.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in ${s.turn.phase}; pending ${JSON.stringify(s.pending)}`);
    s = eng.apply(s, a).state;
  }
  return s;
}

/** Play until the next council sitting has happened (quarter advanced). */
export function toNextQuarter(s: GameState, eng: Engine = pEngine): GameState {
  const q = s.clock.quarter;
  return advance(s, (x) => x.clock.quarter > q, 5000, eng);
}

/** Advance until it's `seat`'s desk. */
export function toDesk(s: GameState, seat: SeatId, eng: Engine = pEngine): GameState {
  return advance(s, (x) => x.turn.active === seat && x.turn.phase === "desk", 5000, eng);
}

export function act(s: GameState, a: Action, eng: Engine = pEngine): GameState {
  return eng.apply(s, a).state;
}

export function pol(s: GameState) {
  return s.modules.politics;
}

import { makeRuntime, ctxFor } from "../../../src/core/runtime";
import { checkInvariants } from "../../../src/core/invariants";
import { deepClone } from "../../../src/core/clone";
import { transfer } from "../../../src/core/ledger";
import type { ModuleContext } from "../../../src/core/module";
import type { GameEvent } from "../../../src/index";

/** Run `fn` against a draft with a real politics ModuleContext; invariants must hold afterwards. */
export function withCtx(s: GameState, fn: (draft: GameState, ctx: ModuleContext) => void): { state: GameState; events: GameEvent[] } {
  const draft = deepClone(s);
  const rt = makeRuntime(draft, [politicsModule]);
  fn(draft, ctxFor(rt, "politics"));
  const errs = checkInvariants(draft);
  if (errs.length) throw new Error(errs.join("; "));
  return { state: draft, events: rt.events };
}

/** Give a seat extra cash from the Exchequer (keeps invariant M). */
export function fund(s: GameState, seat: SeatId, cents: number): GameState {
  const d = deepClone(s);
  transfer(d, "EXCHEQUER", seat, cents, "test:fund");
  return d;
}

/** Set a lot's owner directly (tests only). */
export function own(s: GameState, square: number, owner: string | null, level = 0): GameState {
  const d = deepClone(s);
  d.lots[square]!.owner = owner;
  d.lots[square]!.level = level as 0;
  return d;
}

/** Force a councillor's traits (tests only). */
export function setTraits(s: GameState, id: string, traits: string[]): GameState {
  const d = deepClone(s);
  d.modules.politics.councillors.find((c) => c.id === id)!.traits = traits as never;
  return d;
}
