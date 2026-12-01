/** Helpers for the edition-3 levers, telephone, mood and crises tests. */
import { MODULES, createEngine, makeConfig, type Engine, type GameEvent, type GameState, type SeatId } from "../../../src/index";
import type { ConfigInput } from "../../../src/core/config";
import { makeRuntime, ctxFor } from "../../../src/core/runtime";
import { checkInvariants } from "../../../src/core/invariants";
import { deepClone } from "../../../src/core/clone";
import type { ModuleContext } from "../../../src/core/module";
import type { ModuleName } from "../../../src/core/types";
import { WARDS } from "../../../src/core/board";

export const fullEngine: Engine = createEngine(MODULES);

/** A game with every module, under the given rules edition. */
export function fullGame(input: ConfigInput = {}, rulesVersion = 3): GameState {
  return fullEngine.newGame({ ...makeConfig({ seatCount: 4, seed: 11, ...input }), rulesVersion });
}

/** Run `fn` against a draft of a full-module game with that module's context; invariants must hold afterwards. */
export function withModCtx(s: GameState, module: ModuleName, fn: (draft: GameState, ctx: ModuleContext) => void): { state: GameState; events: GameEvent[] } {
  const draft = deepClone(s);
  const rt = makeRuntime(draft, MODULES);
  fn(draft, ctxFor(rt, module));
  const errs = checkInvariants(draft);
  if (errs.length) throw new Error(errs.join("; "));
  return { state: draft, events: rt.events };
}

/** Make `seat` the chair (more than half the shares) of `ticker`; the rest go to the Exchequer. */
export function makeChair(s: GameState, seat: SeatId, ticker: string): GameState {
  const d = deepClone(s);
  const out = d.shares.outstanding[ticker] ?? 100;
  d.shares.outstanding[ticker] = out;
  for (const e of Object.keys(d.shares.holdings)) {
    const book = d.shares.holdings[e as SeatId]!;
    if (book[ticker] !== undefined) delete book[ticker];
  }
  const mine = Math.floor(out / 2) + 1;
  (d.shares.holdings[seat] ??= {})[ticker] = mine;
  (d.shares.holdings["EXCHEQUER"] ??= {})[ticker] = out - mine;
  return d;
}

/** Give `seat` every street of `ward` (its Ward Charter), with `level` built on each. */
export function charter(s: GameState, seat: SeatId, ward: number, level = 0): GameState {
  const d = deepClone(s);
  for (const sq of WARDS[ward - 1]!.streets) {
    d.lots[sq]!.owner = seat;
    d.lots[sq]!.level = level as 0;
    d.lots[sq]!.buildSpend = level * WARDS[ward - 1]!.buildCost;
  }
  return d;
}

/** Councillors' favour (bonus, in points) toward `seat`, by id. */
export function bonusOf(s: GameState, seat: SeatId): Record<string, number> {
  const out: Record<string, number> = {};
  for (const c of s.modules.politics.councillors) out[c.id] = (c.bonus[seat] ?? 0) / 1000;
  return out;
}

export function moodReasons(events: GameEvent[]): string[] {
  return events.filter((e) => e.type === "politics/moodChanged").map((e) => (e as unknown as { reason: string }).reason);
}

/** Roll and close the books with every module running, declining any pending offer, until stop(). */
export function fullAdvance(s: GameState, stop: (s: GameState) => boolean, budget = 3000): GameState {
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    let a = null as Parameters<typeof fullEngine.apply>[1] | null;
    if (s.pending.length > 0) {
      const p = s.pending[0]!;
      const cands = p.seats.flatMap((seat) => fullEngine.legalActions(s, seat).filter((x) => x.type.startsWith(`${p.module}/`)));
      a = cands.find((x) => /decline|pass|refuse|skip/i.test(x.type)) ?? cands[0] ?? null;
    } else {
      const legal = fullEngine.legalActions(s, s.turn.active);
      a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn") ?? null;
    }
    if (!a) throw new Error(`stuck in ${s.turn.phase}; pending ${JSON.stringify(s.pending)}`);
    s = fullEngine.apply(s, a).state;
  }
  return s;
}
