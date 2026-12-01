/**
 * Test harness for the contracts module: the real contracts module with every
 * other module replaced by a minimal double, so these tests do not depend on
 * the other modules' (independently developed) behaviour.
 *
 * - bourse double: state { pRef: { TICKER: cents } } (P_ref read by the host probe).
 * - property double: internal action "property/testRent" posts rent payer → owner and
 *   dispatches contracts/rentCollected, as the real property module is asked to.
 * - other doubles: no state, no hooks, every action UNKNOWN_ACTION (exercises fallbacks).
 */
import { applyAs } from "../../helpers/turn";
import { expect } from "vitest";
import {
  checkInvariants,
  createEngine,
  defineModule,
  deepClone,
  post,
  setLotOwner,
  transferShares,
  type Action,
  type Engine,
  type EngineModule,
  type GameEvent,
  type GameState,
  type ModuleName,
  type SeatId,
} from "../../../src/index";
import { makeRuntime, ctxFor } from "../../../src/core/runtime";
import type { ModuleContext } from "../../../src/core/module";
import { contractsModule, resetContractsHost, type ContractDraft, type Clause, type ContractsState } from "../../../src/modules/contracts";

export type TestRent = { type: "property/testRent"; payer: SeatId; owner: SeatId; square: number; cents: number };

function stub(name: ModuleName, extra: Partial<EngineModule<ModuleName>> = {}): EngineModule<ModuleName> {
  return defineModule({
    name,
    initState: () => ({}) as never,
    handle(_s, a, ctx) {
      ctx.fail("UNKNOWN_ACTION", `${name} double does not handle ${(a as { type: string }).type}`);
    },
    ...extra,
  }) as EngineModule<ModuleName>;
}

export const bourseDouble = stub("bourse", {
  initState: () => ({ pRef: { PTC: 5000, PWW: 6000, GLC: 5500, FSI: 4500, HSL: 5000, MBP: 7000, PGZ: 4000, CHR: 8000 } }) as never,
});

export const propertyDouble = stub("property", {
  internalActions: [],
  handle(state, a, ctx) {
    const act = a as unknown as TestRent;
    if (act.type !== "property/testRent") ctx.fail("UNKNOWN_ACTION", `property double does not handle ${act.type}`);
    ctx.transfer(act.payer, act.owner, act.cents, "property:rent", { allowNegative: true });
    ctx.dispatch({ type: "contracts/rentCollected", square: act.square, payer: act.payer, owner: act.owner, cents: act.cents });
    void state;
  },
});

/** events double: "events/relay" dispatches `inner` (lets tests send contracts' internal actions). */
export const eventsRelay = stub("events", {
  handle(_s, a, ctx) {
    const act = a as unknown as { type: string; inner: Action };
    if (act.type !== "events/relay") ctx.fail("UNKNOWN_ACTION", `events double does not handle ${act.type}`);
    ctx.dispatch(act.inner);
  },
});

export function relay(inner: Action): Action {
  return { type: "events/relay", inner } as unknown as Action;
}

export function contractsEngine(overrides: EngineModule<ModuleName>[] = []): Engine {
  const by = new Map(overrides.map((m) => [m.name, m]));
  const base: EngineModule<ModuleName>[] = [
    stub("macro"),
    propertyDouble,
    stub("banking"),
    bourseDouble,
    contractsModule as EngineModule<ModuleName>,
    stub("politics"),
    eventsRelay,
  ];
  return createEngine(base.map((m) => by.get(m.name) ?? m));
}

export const E = contractsEngine();

/** Seed 3: no token lands on the Court square (30) in the first four quarters with two seats. */
export function fresh(seats = 2, seed = 3): GameState {
  resetContractsHost();
  return E.newGame({ seatCount: seats, seed, rulesVersion: 2 }); // these tests were written for edition 2
}

/** Mutate a fresh (not yet frozen) state: give a seat cash from the Exchequer. */
export function give(s: GameState, seat: SeatId, cents: number): void {
  post(s, { from: "EXCHEQUER", to: seat, cents }, "test:give");
}
export function take(s: GameState, seat: SeatId, cents: number): void {
  post(s, { from: seat, to: "EXCHEQUER", cents }, "test:take", { allowNegative: true });
}
export function setCash(s: GameState, seat: SeatId, cents: number): void {
  const now = s.ledger.cash[seat]!;
  if (cents > now) give(s, seat, cents - now);
  else if (cents < now) take(s, seat, now - cents);
}
export function giveDeed(s: GameState, sq: number, seat: SeatId): void {
  setLotOwner(s, sq, seat);
}
export function giveShares(s: GameState, seat: SeatId, ticker: string, qty: number): void {
  transferShares(s, "ECONOMY", seat, ticker, qty);
}
export function setPrice(s: GameState, ticker: string, cents: number): GameState {
  const c = deepClone(s);
  (c.modules.bourse as unknown as { pRef: Record<string, number> }).pRef[ticker] = cents;
  return c;
}

export function cst(s: GameState): ContractsState {
  return s.modules.contracts;
}

/**
 * Apply and check invariants plus the contracts-specific ones. The action's seat is put on
 * turn for it (own-turn actions such as the Court, GAME_DESIGN §3.7); the turn rule itself is
 * tested in turnRules.test.ts.
 */
export function act(s: GameState, a: Action | TestRent, engine: Engine = E): { state: GameState; events: GameEvent[] } {
  const r = applyAs(engine, s, a as Action);
  expect(checkInvariants(r.state)).toEqual([]);
  expect(contractInvariants(r.state)).toEqual([]);
  return r;
}

export function ofType<T extends GameEvent["type"]>(evs: GameEvent[], t: T): Extract<GameEvent, { type: T }>[] {
  return evs.filter((e): e is Extract<GameEvent, { type: T }> => e.type === t);
}

/** Contracts invariants: escrow cash matches the books; no negative holdings or principals. */
export function contractInvariants(s: GameState): string[] {
  const errs: string[] = [];
  const c = cst(s);
  let held = 0;
  for (const k of Object.values(c.contracts)) for (const e of k.escrow) if (e.status === "held" && e.asset.kind === "cash") held += e.asset.cents;
  for (const k of Object.values(c.cases)) held += k.courtBondCents;
  if ((s.ledger.cash["ESCROW"] ?? 0) !== held) errs.push(`ESCROW cash ${s.ledger.cash["ESCROW"]} ≠ tracked ${held}`);
  for (const e of Object.keys(s.shares.holdings))
    for (const t of Object.keys(s.shares.holdings[e]!)) if (s.shares.holdings[e]![t]! < 0) errs.push(`negative holding ${e}/${t}`);
  for (const e of Object.keys(s.bonds.holdings))
    for (const b of Object.keys(s.bonds.holdings[e]!)) if (s.bonds.holdings[e]![b]! < 0) errs.push(`negative bonds ${e}/${b}`);
  for (const p of Object.values(s.positions)) if (p.principal < 0) errs.push(`negative principal ${p.id}`);
  return errs;
}

/** Advance (rolling / ending turns) until the end-of-quarter pipeline of the current quarter has run. */
export function toNextQuarter(s: GameState, engine: Engine = E): GameState {
  const q = s.clock.quarter;
  return playTo(s, (x) => x.clock.quarter > q, engine);
}

export function playTo(s: GameState, stop: (s: GameState) => boolean, engine: Engine = E, budget = 5000): GameState {
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    const legal = engine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in ${s.turn.phase}; pending ${JSON.stringify(s.pending)}`);
    s = act(s, a, engine).state;
  }
  return s;
}

/** End the active seat's turn (rolling first if needed). */
export function finishTurn(s: GameState, engine: Engine = E): GameState {
  const seat = s.turn.active;
  const n = s.turn.turnNumber;
  return playTo(s, (x) => x.turn.turnNumber !== n || x.turn.active !== seat, engine);
}

/** A ModuleContext on a draft, for calling module internals directly in unit tests. */
export function draftCtx(s: GameState, engine: Engine = E): { state: GameState; ctx: ModuleContext; events: GameEvent[] } {
  const d = deepClone(s);
  const rt = makeRuntime(d, engine.modules);
  return { state: d, ctx: ctxFor(rt, "contracts"), events: rt.events };
}

// ------------------------------------------------------------------ Draft builders

export function draft(parties: SeatId[], clauses: Clause[], over: Partial<ContractDraft> = {}): ContractDraft {
  return { title: "Test", parties, clauses, collateral: [], registered: true, expiryQuarter: null, governing: "exact", ...over };
}

export function clause(id: string, action: Clause["action"], over: Partial<Clause> = {}): Clause {
  return { id, trigger: { kind: "immediately" }, action, penalty: null, repeat: false, governing: null, ...over };
}

/** Propose with `proposer` and have every other party sign. Returns the contract id. */
export function signAll(s: GameState, d: ContractDraft, proposer: SeatId = d.parties[0]!, engine: Engine = E): { state: GameState; id: string; events: GameEvent[] } {
  let r = act(s, { type: "contracts/propose", seat: proposer, draft: d }, engine);
  const id = ofType(r.events, "contracts/proposed")[0]!.contract;
  const events = [...r.events];
  for (const p of d.parties) {
    if (p === proposer) continue;
    r = act(r.state, { type: "contracts/sign", seat: p, contract: id }, engine);
    events.push(...r.events);
  }
  return { state: r.state, id, events };
}

export function expectFail(fn: () => unknown, code: string): void {
  try {
    fn();
  } catch (e) {
    expect((e as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

/** Advance through the end of the current quarter, collecting every event. */
export function runQuarter(s: GameState, engine: Engine = E): { state: GameState; events: GameEvent[] } {
  const q = s.clock.quarter;
  const events: GameEvent[] = [];
  for (let i = 0; i < 5000 && s.status === "playing" && s.clock.quarter === q; i++) {
    const legal = engine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in ${s.turn.phase}`);
    const r = act(s, a, engine);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}
