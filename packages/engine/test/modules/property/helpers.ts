/**
 * Test harness for the property module: an engine with the real property module and
 * inert stand-ins for every other module (so these tests do not depend on sibling
 * modules that are still being written), plus a "contracts" test double with
 * helper actions (teleport a token, give cash, dispatch an internal action).
 */
import { applyAs } from "../../helpers/turn";
import { expect } from "vitest";
import {
  checkInvariants,
  createEngine,
  defineModule,
  makeConfig,
  type Action,
  type ConfigInput,
  type EngineModule,
  type GameEvent,
  type GameState,
  type ModuleName,
  type SeatId,
} from "../../../src/index";
import { makeRuntime, ctxFor } from "../../../src/core/runtime";
import type { ModuleContext } from "../../../src/core/module";
import { propertyModule } from "../../../src/modules/property";

export type Loose = Record<string, unknown>;

function stub(name: ModuleName, init: () => Loose = () => ({})): EngineModule<ModuleName> {
  return defineModule({
    name,
    initState: () => JSON.parse(JSON.stringify(init())) as never,
    handle: (_s, a, ctx) => ctx.fail("UNKNOWN_ACTION", `stub ${name} got ${(a as { type: string }).type}`),
  }) as unknown as EngineModule<ModuleName>;
}

/** Test double in the contracts slot: teleport / give / dispatch. */
const tools = defineModule({
  name: "contracts",
  initState: () => ({}) as never,
  // Test tools, not player moves: never turn-gated (GAME_DESIGN §3.7).
  answerActions: ["contracts/teleport", "contracts/give", "contracts/take", "contracts/dispatch"],
  handle(_s, action, ctx) {
    const a = action as unknown as Loose;
    switch (a["type"]) {
      case "contracts/teleport":
        ctx.moveTo(a["seat"] as SeatId, a["square"] as number, { collectStipend: false, land: a["land"] !== false });
        return;
      case "contracts/give":
        ctx.transfer("EXCHEQUER", a["to"] as string, a["cents"] as number, "test:give");
        return;
      case "contracts/take":
        ctx.transfer(a["from"] as string, "EXCHEQUER", a["cents"] as number, "test:take", { allowNegative: true });
        return;
      case "contracts/dispatch":
        ctx.dispatch(a["action"] as Action);
        return;
      default:
        ctx.fail("UNKNOWN_ACTION", String(a["type"]));
    }
  },
}) as unknown as EngineModule<ModuleName>;

export interface Doubles {
  macro?: Loose;
  politics?: Loose;
  events?: Loose;
}

export function propertyEngine(d: Doubles = {}) {
  return createEngine([
    stub("macro", () => ({ phase: "expansion", baseRateBp: 400, ...(d.macro ?? {}) })),
    propertyModule as unknown as EngineModule<ModuleName>,
    stub("banking"),
    stub("bourse"),
    tools,
    stub("politics", () => ({ ...(d.politics ?? {}) })),
    stub("events", () => ({ ...(d.events ?? {}) })),
  ]);
}

export const ZERO_CRIME = { crime: [0, 0, 0, 0, 0, 0, 0, 0] };

/**
 * n seats, all human by default (so every decision is explicit). Backgrounds are
 * solo-only (§16.3), so when any is given the seats without one are AI rivals.
 */
export function cfg(n: number, opts: { ai?: number[]; seed?: number; mortgageRule?: "classic" | "modern"; background?: Record<number, string> } & ConfigInput = {}) {
  const bg = opts.background;
  const seats = Array.from({ length: n }, (_, i) => ({
    kind: (opts.ai ?? []).includes(i) || (bg !== undefined && bg[i] === undefined) ? ("ai" as const) : ("human" as const),
    name: `P${i}`,
    background: (opts.background?.[i] ?? null) as never,
  }));
  return makeConfig({ seats, seatCount: n, seed: opts.seed ?? 7, rulesVersion: opts.rulesVersion ?? 2, rules: { mortgageRule: opts.mortgageRule ?? "modern" }, ...(opts.instantVictories ? { instantVictories: opts.instantVictories } : {}) });
}

export type Eng = ReturnType<typeof propertyEngine>;

export function act(eng: Eng, s: GameState, a: unknown): { state: GameState; events: GameEvent[] } {
  const r = eng.apply(s, a as Action);
  expect(checkInvariants(r.state)).toEqual([]);
  return r;
}

/** act() with the action's seat on turn for this one action (own-turn rules, GAME_DESIGN §3.7). */
export function actAs(eng: Eng, s: GameState, a: unknown): { state: GameState; events: GameEvent[] } {
  const r = applyAs(eng, s, a as Action);
  expect(checkInvariants(r.state)).toEqual([]);
  return r;
}

export const teleport = (seat: SeatId, square: number, land = true) => ({ type: "contracts/teleport", seat, square, land });
export const give = (to: string, cents: number) => ({ type: "contracts/give", to, cents });
export const take = (from: string, cents: number) => ({ type: "contracts/take", from, cents });
export const dispatch = (action: unknown) => ({ type: "contracts/dispatch", action });

/** Give a seat deeds directly (test setup; no money moves). */
export function own(s: GameState, seat: string, squares: number[], level = 0): GameState {
  for (const sq of squares) {
    s.lots[sq]!.owner = seat;
    s.lots[sq]!.level = level as 0;
  }
  return s;
}

export function ofType<T extends string>(events: GameEvent[], t: T): Array<Extract<GameEvent, { type: T }>> {
  return events.filter((e) => e.type === t) as never;
}

/** Run a function with a property ModuleContext on a draft (for unit-testing quarter steps directly). */
export function withCtx(eng: Eng, s: GameState, fn: (ctx: ModuleContext) => void): GameEvent[] {
  const rt = makeRuntime(s, eng.modules);
  fn(ctxFor(rt, "property"));
  expect(checkInvariants(s)).toEqual([]);
  return rt.events;
}

export function cash(s: GameState, e: string): number {
  return s.ledger.cash[e] ?? 0;
}

export function pendingOf(s: GameState, kind: string) {
  return s.pending.filter((p) => p.module === "property" && p.kind === kind);
}

export function prop(s: GameState) {
  return s.modules.property;
}

const ANSWERS: Record<string, string[]> = {
  buyOrDecline: ["property/buy", "property/decline"],
  englishAuction: ["property/bid", "property/pass"],
  sealedAuction: ["property/sealedBid"],
};

/**
 * Pick the next action: answer the first pending decision (with `pick` choosing
 * among its answers), otherwise one of the active seat's Docket items. `cautious`
 * answers decline / pass / no bid, so no money moves through auctions.
 */
export function nextAction(eng: Eng, s: GameState, pick: (n: number) => number, cautious = false): Action {
  const pend = s.pending[0];
  if (pend) {
    const seat = pend.seats[0]!;
    const types = ANSWERS[pend.kind] ?? [];
    let opts = eng.docket(s, seat).filter((d) => types.includes(d.action.type));
    if (cautious) {
      const safe = opts.filter((d) => d.action.type === "property/decline" || d.action.type === "property/pass" || (d.action.type === "property/sealedBid" && (d.action as { cents: number }).cents === 0));
      if (safe.length) opts = safe;
    }
    if (!opts.length) throw new Error(`no answer for pending ${pend.kind} (${seat})`);
    return opts[pick(opts.length)]!.action;
  }
  const items = eng.docket(s, s.turn.active);
  const core = items.filter((d) => d.action.type.startsWith("core/"));
  if (cautious || items.length === core.length) return core[pick(core.length)]!.action;
  return items[pick(items.length)]!.action;
}

/** Play until the active seat has changed `turns` times, answering decisions cautiously. */
export function passTurns(eng: Eng, s: GameState, turns: number): GameState {
  const target = s.turn.turnNumber + turns;
  for (let i = 0; i < 10_000 && s.status === "playing" && s.turn.turnNumber < target; i++) s = eng.apply(s, nextAction(eng, s, () => 0, true)).state;
  return s;
}
