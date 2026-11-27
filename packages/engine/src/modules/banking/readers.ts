/**
 * Read-only views of data that other modules own (base rate, phase, LVI, share
 * prices, reputation, Gaol, the mayor). Those modules are written separately, so
 * banking reads a small set of documented field names and falls back to the
 * game-start values when a field is absent. See the module summary for the field
 * names each owner should expose.
 */
import { LISTED_COMPANIES } from "../../core/config";
import { roundHalfEven } from "../../math/money";
import { square, wardOfSquare } from "../../core/board";
import type { GameState, SeatId } from "../../core/types";
import {
  CYCLE_PHASES,
  CYCLE_SPREAD_MULT_MILLI,
  DEFAULT_BASE_RATE_BP,
  DEFAULT_PHASE,
  HARBOUR_RAT_START_REPUTATION,
  START_REPUTATION,
  type CyclePhase,
} from "./constants";

type Loose = Record<string, unknown>;

function moduleState(state: Readonly<GameState>, name: string): Loose {
  const m = (state.modules as unknown as Record<string, unknown>)[name];
  return m && typeof m === "object" ? (m as Loose) : {};
}

function obj(v: unknown): Loose | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Loose) : null;
}

function finite(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function firstNumber(o: Loose | null, keys: readonly string[]): number | null {
  if (!o) return null;
  for (const k of keys) {
    const v = finite(o[k]);
    if (v !== null) return v;
  }
  return null;
}

/** Look up a per-key value in a record (or an array indexed from `arrayBase`). */
function lookup(container: unknown, key: string | number, arrayBase = 0): unknown {
  if (Array.isArray(container)) return typeof key === "number" ? container[key - arrayBase] : undefined;
  const o = obj(container);
  return o ? o[String(key)] : undefined;
}

// ---------------------------------------------------------------- Macro

/** The Exchequer base rate in bp. Reads macro.baseRateBp | macro.baseBp; default 400 (game start). */
export function baseRateBp(state: Readonly<GameState>): number {
  const m = moduleState(state, "macro");
  const v = firstNumber(m, ["baseRateBp", "baseBp"]);
  if (v !== null) return Math.max(0, Math.round(v));
  return DEFAULT_BASE_RATE_BP;
}

/** The macro phase. Reads macro.phase (any case); default Expansion. */
export function cyclePhase(state: Readonly<GameState>): CyclePhase {
  const m = moduleState(state, "macro");
  const raw = typeof m.phase === "string" ? m.phase : typeof obj(m.cycle)?.phase === "string" ? (obj(m.cycle)!.phase as string) : null;
  if (raw) {
    const p = raw.toLowerCase() as CyclePhase;
    if ((CYCLE_PHASES as readonly string[]).includes(p)) return p;
  }
  return DEFAULT_PHASE;
}

/** Credit spread × in millis. Reads macro.creditSpreadMultMilli, else the phase table. */
export function creditSpreadMultMilli(state: Readonly<GameState>): number {
  const m = moduleState(state, "macro");
  const v = firstNumber(m, ["creditSpreadMultMilli"]);
  if (v !== null && v > 0) return Math.round(v);
  return CYCLE_SPREAD_MULT_MILLI[cyclePhase(state)];
}

/** The cycle trade factor (smuggling pay), millis. Reads macro.tradeFactorMilli; default 1000. */
export function tradeFactorMilli(state: Readonly<GameState>): number {
  const v = firstNumber(moduleState(state, "macro"), ["tradeFactorMilli"]);
  return v !== null && v > 0 ? Math.round(v) : 1000;
}

// ---------------------------------------------------------------- Property

/**
 * LVI of the ward containing `sq`, in millis (1.000 = 1000). Reads
 * property.lviMillis[ward] | property.lvi[ward] | property.wards[ward].lviMillis (record keyed by ward id
 * 1..8, or an array indexed 0..7). Non-street squares and missing data: 1000.
 */
export function lviMillis(state: Readonly<GameState>, sq: number): number {
  const w = wardOfSquare(sq);
  if (!w) return 1000;
  const p = moduleState(state, "property");
  const direct = finite(lookup(p.lviMillis, w.id, 1)) ?? finite(lookup(p.lvi, w.id, 1));
  if (direct !== null && direct > 0) return Math.round(direct);
  const wardObj = obj(lookup(p.wards, w.id, 1));
  const nested = firstNumber(wardObj, ["lviMillis"]);
  if (nested !== null && nested > 0) return Math.round(nested);
  return 1000;
}

// ---------------------------------------------------------------- Bourse

/**
 * Reference price P_ref of a ticker in cents per share (ECONOMY_MATH §8.4).
 * Reads bourse.companies[t].refE4 (P_ref × 10⁴ cents) | .refPriceCents | .pRefCents, or
 * bourse.refPriceCents[t]; default the listing price (or 0 for an unknown ticker).
 */
export function refPriceCents(state: Readonly<GameState>, ticker: string): number {
  const b = moduleState(state, "bourse");
  const c = obj(lookup(b.companies, ticker));
  const e4 = firstNumber(c, ["refE4"]);
  if (e4 !== null && e4 > 0) return roundHalfEven(e4 / 10_000);
  const v = firstNumber(c, ["refPriceCents", "pRefCents"]);
  if (v !== null && v >= 0) return v;
  const flat = finite(lookup(b.refPriceCents, ticker));
  if (flat !== null && flat >= 0) return flat;
  const listed = LISTED_COMPANIES.find((x) => x.ticker === ticker);
  return listed ? listed.listingPrice : 0;
}

/** The Bourse has municipalised the ticker (bourse.companies[t].municipalised): its shares no longer trade. */
export function bourseMunicipal(state: Readonly<GameState>, ticker: string): boolean {
  return obj(lookup(moduleState(state, "bourse").companies, ticker))?.municipalised === true;
}

// ---------------------------------------------------------------- Reputation, conditions, politics

/**
 * Reputation 0..100, owned by politics. Reads politics.seats[seat].reputation (or
 * events'); default 50 (Harbour Rat 40). contracts/bourse `reputation` maps are deltas, not levels.
 */
export function reputationOf(state: Readonly<GameState>, seat: SeatId): number {
  for (const name of ["politics", "events"]) {
    const m = moduleState(state, name);
    const v = finite(lookup(m.reputation, seat)) ?? firstNumber(obj(lookup(m.seats, seat)), ["reputation"]);
    if (v !== null) return Math.max(0, Math.min(100, v));
  }
  const s = state.seats.find((x) => x.id === seat);
  return s?.background === "harbourRat" ? HARBOUR_RAT_START_REPUTATION : START_REPUTATION;
}

function hasCondition(state: Readonly<GameState>, seat: SeatId, pattern: RegExp): boolean {
  const e = moduleState(state, "events");
  const list = lookup(e.conditions, seat);
  if (Array.isArray(list)) {
    for (const c of list) {
      if (typeof c === "string" && pattern.test(c)) return true;
      const co = obj(c);
      if (co) for (const k of ["kind", "id", "type", "name"]) if (typeof co[k] === "string" && pattern.test(co[k] as string)) return true;
    }
  }
  return false;
}

/** In the Debtors' Gaol: events.conditions[seat] contains a gaol condition, or events.inGaol[seat]. */
export function inGaol(state: Readonly<GameState>, seat: SeatId): boolean {
  const e = moduleState(state, "events");
  if (lookup(e.inGaol, seat) === true) return true;
  return hasCondition(state, seat, /gaol/i);
}

/** In Hiding imposed by another module (banking tracks its own rung-5 hiding separately). */
export function inHidingElsewhere(state: Readonly<GameState>, seat: SeatId): boolean {
  return hasCondition(state, seat, /hiding/i);
}

/** A Reformer mayor sits: politics.mayorFaction | politics.mayor.faction === "reformer". */
export function reformerMayor(state: Readonly<GameState>): boolean {
  const p = moduleState(state, "politics");
  const f = typeof p.mayorFaction === "string" ? p.mayorFaction : typeof obj(p.mayor)?.faction === "string" ? (obj(p.mayor)!.faction as string) : "";
  return f.toLowerCase() === "reformer";
}

/** A councillor in the Harbourmaster's pocket: politics.harbourmasterPocket === true. */
export function councillorInHmPocket(state: Readonly<GameState>): boolean {
  return moduleState(state, "politics").harbourmasterPocket === true;
}

/** Board list price of an ownable square. */
export function listPrice(sq: number): number {
  const s = square(sq);
  return s.kind === "street" || s.kind === "tram" || s.kind === "utility" ? s.price : 0;
}
