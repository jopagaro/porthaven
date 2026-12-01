import { applyAs } from "../../helpers/turn";
import {
  checkInvariants,
  createEngine,
  defineModule,
  post,
  setLotOwner,
  transferShares,
  type Action,
  type Engine,
  type GameEvent,
  type GameState,
  type SeatId,
} from "../../../src/index";
import { bankingModule } from "../../../src/modules/banking";

/** An engine with only the banking module (other modules' state is {} so banking uses its defaults). */
export const bankOnly: Engine = createEngine([bankingModule]);

/** A test double that records nothing but lets tests override macro/property/bourse readings via state. */
export const noop = (name: "macro" | "property" | "bourse" | "politics" | "events" | "contracts") =>
  defineModule({
    name,
    initState: () => ({}) as never,
    handle(_s, a, ctx) {
      ctx.fail("UNKNOWN_ACTION", `${name} double does not handle ${(a as { type: string }).type}`);
    },
  });

export function fresh(opts: { seats?: number; seed?: number; comeback?: boolean; harbourmaster?: boolean; backgrounds?: Array<string | null> } = {}): GameState {
  const n = opts.seats ?? 2;
  // Backgrounds are solo-only (§16.3): with any background, the seats without one are AI rivals.
  const solo = (opts.backgrounds ?? []).some((b) => b !== null);
  const seats = Array.from({ length: n }, (_, i) => {
    const background = (opts.backgrounds?.[i] ?? null) as never;
    return { kind: !solo || background !== null ? ("human" as const) : ("ai" as const), name: `P${i}`, background };
  });
  return bankOnly.newGame({
    seats,
    seatCount: n,
    seed: opts.seed ?? 7,
    rules: { comeback: opts.comeback ?? false, harbourmaster: opts.harbourmaster ?? true },
    rulesVersion: 2, // these tests were written for edition 2
  });
}

/** Set the macro readings banking uses (base rate, phase). */
export function setMacro(s: GameState, baseRateBp: number, phase = "expansion"): void {
  (s.modules as unknown as Record<string, unknown>).macro = { baseRateBp, phase };
}

export function setPrice(s: GameState, ticker: string, cents: number): void {
  const m = s.modules as unknown as Record<string, Record<string, unknown>>;
  const b = (m.bourse ??= {}) as Record<string, Record<string, unknown>>;
  const companies = (b.companies ??= {}) as Record<string, unknown>;
  companies[ticker] = { refE4: cents * 10_000 };
}

export function setLvi(s: GameState, ward: number, millis: number): void {
  const m = s.modules as unknown as Record<string, Record<string, unknown>>;
  const p = (m.property ??= {}) as Record<string, Record<string, number>>;
  (p.lviMillis ??= {})[String(ward)] = millis;
}

/** Move cash between a seat and the Exchequer (positive gives the seat money). */
export function adjustCash(s: GameState, seat: SeatId, cents: number): void {
  if (cents > 0) post(s, { from: "EXCHEQUER", to: seat, cents }, "test:give");
  else if (cents < 0) post(s, { from: seat, to: "EXCHEQUER", cents: -cents }, "test:take", { allowNegative: true });
}

export function setCash(s: GameState, seat: SeatId, cents: number): void {
  adjustCash(s, seat, cents - (s.ledger.cash[seat] ?? 0));
}

export function own(s: GameState, seat: SeatId, squares: number[]): void {
  for (const sq of squares) setLotOwner(s, sq, seat);
}

export function giveShares(s: GameState, seat: SeatId, ticker: string, qty: number): void {
  transferShares(s, "ECONOMY", seat, ticker, qty);
}

export const BIG_ESTATE = [16, 18, 19, 21, 23, 26, 27, 29, 31, 32, 34, 37, 39];

export interface Run {
  state: GameState;
  events: GameEvent[];
}

export function act(engine: Engine, s: GameState, a: Action): Run {
  const r = engine.apply(s, a);
  const errs = checkInvariants(r.state);
  if (errs.length) throw new Error(errs.join("; "));
  return { state: r.state, events: r.events };
}

/** act() with the action's seat on turn for this one action (own-turn rules, GAME_DESIGN §3.7). */
export function actAs(engine: Engine, s: GameState, a: Action): Run {
  const r = applyAs(engine, s, a);
  const errs = checkInvariants(r.state);
  if (errs.length) throw new Error(errs.join("; "));
  return { state: r.state, events: r.events };
}

/** Roll / end turn (answering any banking auction with a pass) until `stop`. Collects events. */
export function playUntil(engine: Engine, s: GameState, stop: (s: GameState) => boolean, budget = 2000): Run {
  const events: GameEvent[] = [];
  for (let i = 0; i < budget && s.status === "playing" && !stop(s); i++) {
    let a: Action | undefined;
    if (s.pending.length > 0) {
      const p = s.pending[0]!;
      const bidder = p.seats.find((x) => !((s.modules.banking.auctions[p.id]?.sealed ?? []) as string[]).includes(x));
      if (!bidder) throw new Error(`stuck on pending ${p.kind}`);
      a = { type: "banking/sealedBid", seat: bidder, auction: p.id, bids: {} };
    } else {
      const legal = engine.legalActions(s, s.turn.active);
      a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    }
    if (!a) throw new Error(`stuck in phase ${s.turn.phase}`);
    const r = act(engine, s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}

/** Play until the end of the current quarter's pipeline (the next quarter has started). */
export function toNextQuarter(engine: Engine, s: GameState): Run {
  const q = s.clock.quarter;
  return playUntil(engine, s, (x) => x.clock.quarter > q && x.turn.phase === "desk");
}

export function ofType<T extends GameEvent["type"]>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e) => e.type === type) as Extract<GameEvent, { type: T }>[];
}
