/**
 * Adapters: read data that other modules own. Each adapter takes, in order:
 *   1. an override set via the internal action 'events/setInputs' (state.modules.events.inputs),
 *   2. the owning module's state, at the documented field name (read defensively),
 *   3. a default.
 * Field names expected from other modules (all optional):
 *   macro.phase                 'recovery'|'expansion'|'boom'|'overheating'|'contraction'|'bust'
 *   macro.baseRateBp            number
 *   politics.mood               number 0..100
 *   politics.policeLevel        −1|0|1 (Police Budget; crime delta = −policeLevel)
 *   politics.utilities[id].skippedLast / property.utilities[id].skippedQuarters  (upkeep skipped)
 *   politics.seats[seat].hiddenFlows, contracts.undeclaredFlows[seat]  (hidden handshake money)
 *   property.wards['1'..'8'].{blighted, gentrified, policy, policySetBy}
 *   banking.harbourmasterWards  number[]
 */
import { LISTED_COMPANIES } from "../../core/config";
import { WARDS, isOwnable, square } from "../../core/board";
import type { Cents } from "../../math/money";
import type { EntityId, GameState, ModuleName, SeatId } from "../../core/types";
import { CYCLE_PHASES, DEFAULT_BASE_RATE_BP, DEFAULT_MOOD, RENT_POLICIES, type CyclePhase, type RentPolicy } from "./constants";
import type { CityInputs, EventsState } from "./state";

type R = Readonly<GameState>;
type Loose = Record<string, unknown>;

function mod(state: R, name: ModuleName): Loose {
  const m = (state.modules as unknown as Record<string, unknown>)[name];
  return m && typeof m === "object" ? (m as Loose) : {};
}

function inputs(state: R): Partial<CityInputs> {
  const ev = mod(state, "events") as Partial<EventsState>;
  return ev.inputs ?? {};
}

function isNum(x: unknown): x is number {
  return typeof x === "number" && Number.isFinite(x);
}

/** A ward list given either as number[] or as Record<ward, boolean>. */
function wardList(x: unknown): number[] | null {
  if (Array.isArray(x)) return x.filter((w): w is number => isNum(w) && w >= 1 && w <= 8);
  if (x && typeof x === "object") {
    const out: number[] = [];
    for (const k of Object.keys(x)) if ((x as Loose)[k]) out.push(Number(k));
    return out.filter((w) => Number.isInteger(w) && w >= 1 && w <= 8).sort((a, b) => a - b);
  }
  return null;
}

export function cyclePhase(state: R): CyclePhase {
  const o = inputs(state).cyclePhase;
  if (o) return o;
  const p = mod(state, "macro").phase;
  return typeof p === "string" && (CYCLE_PHASES as readonly string[]).includes(p) ? (p as CyclePhase) : "expansion";
}

export function baseRateBp(state: R): number {
  const o = inputs(state).baseRateBp;
  if (isNum(o)) return o;
  const b = mod(state, "macro").baseRateBp;
  return isNum(b) ? b : DEFAULT_BASE_RATE_BP;
}

export function publicMood(state: R): number {
  const o = inputs(state).mood;
  if (isNum(o)) return o;
  const m = mod(state, "politics").mood;
  return isNum(m) ? m : DEFAULT_MOOD;
}

export function policeBudgetCrimeDelta(state: R): number {
  const o = inputs(state).policeBudgetCrimeDelta;
  const pol = mod(state, "politics");
  const v = isNum(o) ? o : isNum(pol.policeLevel) ? -pol.policeLevel : pol.policeBudgetCrimeDelta;
  return isNum(v) ? Math.max(-1, Math.min(1, Math.trunc(v))) : 0;
}

/** property.wards['1'..'8'] if published. */
function propertyWards(state: R): Record<string, Loose> | null {
  const w = mod(state, "property").wards;
  return w && typeof w === "object" && (w as Loose)["1"] && typeof (w as Loose)["1"] === "object" ? (w as Record<string, Loose>) : null;
}

function wardFlag(state: R, flag: string): number[] | null {
  const w = propertyWards(state);
  if (!w) return null;
  const out: number[] = [];
  for (let i = 1; i <= 8; i++) if (w[String(i)]?.[flag] === true) out.push(i);
  return out;
}

export function blightedWards(state: R): number[] {
  const o = inputs(state).blightedWards;
  if (o) return [...o];
  const p = mod(state, "property");
  return wardFlag(state, "blighted") ?? wardList(p.blightedWards) ?? wardList(p.blighted) ?? [];
}

export function gentrifiedWards(state: R): number[] {
  const o = inputs(state).gentrifiedWards;
  if (o) return [...o];
  const p = mod(state, "property");
  return wardFlag(state, "gentrified") ?? wardList(p.gentrifiedWards) ?? wardList(p.gentrified) ?? [];
}

/** Was the utility's upkeep skipped at the last quarter end? (Typhoid Scare, gas main explosion.) */
export function upkeepSkippedLastQuarter(state: R, utility: string): boolean {
  const own = (mod(state, "events") as Partial<EventsState>).upkeepSkipped?.[utility];
  if (own !== undefined && own >= state.clock.quarter - 1) return true;
  const pu = (mod(state, "politics").utilities as Loose | undefined)?.[utility] as Loose | undefined;
  if (pu && pu.skippedLast === true) return true;
  const prop = (mod(state, "property").utilities as Loose | undefined)?.[utility] as Loose | undefined;
  return !!prop && isNum(prop.skippedQuarters) && prop.skippedQuarters > 0;
}

export function harbourmasterWards(state: R): number[] {
  const o = inputs(state).harbourmasterWards;
  if (o) return [...o];
  return wardList(mod(state, "banking").harbourmasterWards) ?? [];
}

/** The ward's rent policy as set by its owner (before any lock/cap from events). */
export function ownerRentPolicy(state: R, ward: number): RentPolicy {
  const key = String(ward);
  const o = inputs(state).rentPolicy?.[key];
  if (o) return o;
  const ws = propertyWards(state)?.[key];
  if (ws) {
    const v = ws.policy;
    const holder = charterOwner(state, ward);
    const setBy = ws.policySetBy;
    if (typeof v === "string" && (RENT_POLICIES as readonly string[]).includes(v) && (setBy === undefined || setBy === holder)) return v as RentPolicy;
    return "fair";
  }
  const rp = mod(state, "property").rentPolicy;
  if (rp && typeof rp === "object") {
    const v = (rp as Loose)[key];
    if (typeof v === "string" && (RENT_POLICIES as readonly string[]).includes(v)) return v as RentPolicy;
  }
  return "fair";
}

export function undeclaredFlows(state: R, seat: SeatId): Cents {
  let total = 0;
  const u = mod(state, "contracts").undeclaredFlows;
  if (u && typeof u === "object") {
    const v = (u as Loose)[seat];
    if (isNum(v) && Number.isSafeInteger(v) && v > 0) total += v;
  }
  const ps = (mod(state, "politics").seats as Loose | undefined)?.[seat] as Loose | undefined;
  if (ps && isNum(ps.hiddenFlows) && Number.isSafeInteger(ps.hiddenFlows) && ps.hiddenFlows > 0) total = Math.max(total, ps.hiddenFlows);
  return total;
}

// ------------------------------------------------------------------ Derived from the shared tables

/** The charter holder of a ward: the one entity holding every street in it, or null. */
export function charterOwner(state: R, ward: number): EntityId | null {
  const w = WARDS[ward - 1];
  if (!w) return null;
  let owner: EntityId | null = null;
  for (const sq of w.streets) {
    const o = state.lots[sq]?.owner ?? null;
    if (o === null) return null;
    if (owner === null) owner = o;
    else if (owner !== o) return null;
  }
  return owner;
}

export function isChartered(state: R, ward: number): boolean {
  return charterOwner(state, ward) !== null;
}

export function towersInWard(state: R, ward: number): number {
  const w = WARDS[ward - 1];
  if (!w) return 0;
  return w.streets.filter((sq) => state.lots[sq]?.level === 4).length;
}

export function towersOwnedBy(state: R, entity: EntityId): number {
  return state.lots.filter((l) => l.owner === entity && l.level === 4).length;
}

/** Ward id (1..8) of a street square, or null. */
export function wardOf(sq: number): number | null {
  const s = square(sq);
  return s.kind === "street" ? s.ward : null;
}

/** "Controlling" a company: holding more than half its outstanding shares. */
export function controls(state: R, entity: EntityId, ticker: string): boolean {
  const out = state.shares.outstanding[ticker] ?? 0;
  const held = state.shares.holdings[entity]?.[ticker] ?? 0;
  return out > 0 && held * 2 > out;
}

/** Listed tickers in a stable order: the eight founding companies, then any IPOs alphabetically. */
export function listedTickers(state: R): string[] {
  const founders = LISTED_COMPANIES.map((c) => c.ticker).filter((t) => state.shares.outstanding[t] !== undefined);
  const others = Object.keys(state.shares.outstanding)
    .filter((t) => !founders.includes(t))
    .sort();
  return [...founders, ...others];
}

/** Whether any seat holds a short position in `ticker` (negative holding, or an open 'short' position). */
export function anySeatShort(state: R, ticker: string): boolean {
  for (const s of state.seats) {
    if ((state.shares.holdings[s.id]?.[ticker] ?? 0) < 0) return true;
  }
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open" || p.kind !== "short") continue;
    const t = p.terms.ticker;
    const isSeat = state.seats.some((s) => s.id === p.debtor);
    if (isSeat && (t === ticker || (p.collateral?.kind === "shares" && p.collateral.ticker === ticker))) return true;
  }
  return false;
}

/** Lots that are the collateral of an open position (encumbered: cannot be requisitioned). */
export function encumberedSquares(state: R): Set<number> {
  const out = new Set<number>();
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status === "open" && p.collateral?.kind === "lot") out.add(p.collateral.square);
  }
  return out;
}

export function isOwnableSquare(sq: number): boolean {
  return isOwnable(square(sq));
}

/** A ward's Land Value Index in millis (property.wards[w].lviMillis), 1000 if unpublished. */
export function wardLviMillis(state: R, ward: number): number {
  const v = propertyWards(state)?.[String(ward)]?.lviMillis;
  return isNum(v) && v > 0 ? v : 1000;
}

/**
 * A share's reference price P_ref in cents (bourse.companies[t].refE4, 1e-4 cents),
 * else its listing price, else 0. Used only by the net-worth estimate.
 */
export function shareRefCents(state: R, ticker: string): number {
  const c = (mod(state, "bourse").companies as Loose | undefined)?.[ticker] as Loose | undefined;
  if (c && isNum(c.refE4) && c.refE4 > 0) return c.refE4 / 10000;
  if (c && isNum(c.listingPriceCents)) return c.listingPriceCents;
  return LISTED_COMPANIES.find((x) => x.ticker === ticker)?.listingPrice ?? 0;
}

/**
 * Edition 3 (politics' telephone, docs/MAYORALTY.md §2.8): points a rival's stirring adds to the
 * ward's strike chance at this quarter-end, bp (politics.race.dark.stirred[ward] = quarter).
 */
export function stirredStrikeBp(state: R, ward: number): number {
  const race = mod(state, "politics").race as Loose | undefined;
  const dark = race && typeof race === "object" ? (race.dark as Loose | undefined) : undefined;
  const stirred = dark && typeof dark === "object" ? (dark.stirred as Loose | undefined) : undefined;
  return stirred && stirred[String(ward)] === state.clock.quarter ? 4000 : 0;
}
