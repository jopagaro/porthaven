/**
 * Pure property calculations (read-only on state): rent (ECONOMY_MATH §10.1), tram
 * and utility fees (§2.2, ECONOMY_MATH §10.3), assessed value, land tax, charters,
 * even building, AI valuation (§3.4). Other modules may import these.
 *
 * Exact integer arithmetic: every multiplier is an integer (millis, bp, cents) and
 * products are evaluated with BigInt, then rounded half-even exactly once.
 */
import { formatFlorins, type Cents } from "../../math/money";
import {
  BOARD,
  DEV_LEVELS,
  STREET_SQUARES,
  TRAM_SQUARES,
  UTILITIES,
  square as boardSquare,
  tramFee,
  ward as boardWard,
  type OwnableSquare,
  type UtilityId,
  type WardId,
} from "../../core/board";
import type { DevLevel, EntityId, GameState, Position, SeatId } from "../../core/types";
import { currentRating } from "../banking/credit";
import { CCC_MORTGAGE_EXTRA_BP } from "../banking/constants";
import { SEAT_IDS } from "../../core/types";
import { mayoralty } from "../../core/edition";
import {
  AI_BLOCKS_RIVAL,
  AI_CASH_CAP,
  AI_CASH_SCALE,
  AI_COMPLETES_CHARTER,
  BLIGHT_RENT_MILLIS,
  CRIME_RENT_MILLIS_PER_POINT,
  CYCLE_EFFECTS,
  CYCLE_PHASES,
  DEFAULT_BASE_RATE_BP,
  DEFAULT_LAND_TAX_BP,
  DEFAULT_PHASE,
  GAS_WINTER_MILLIS,
  GENTRIFIED_RENT_MILLIS,
  LIQUIDATION_RESERVE_BP,
  MARCHETTI_UTILITY_MULT,
  MODERN_MORTGAGE_RENT_MILLIS,
  MORTGAGE_SPREAD_BP,
  OUTAGE_RENT_MILLIS,
  PERSONALITY_BID_MULT,
  POLICE_LAND_TAX_BP,
  PPM,
  RENT_CONTROL_MILLIS,
  RENT_POLICY_MILLIS,
  ROYALTY_BP,
  TELEPHONE_TARIFF_STEP,
  USAGE_BASE_X10,
  USAGE_PER_WEIGHT_X10,
  UTILITY_FEE_DICE_MULT,
} from "./constants";
import type { AuctionSubject, CyclePhase, PropertyState, RentPolicy, WardState } from "./state";
import {
  crimeOf as eventsCrimeOf,
  rentPolicyCap as eventsRentPolicyCap,
  rentPolicyLock as eventsRentPolicyLock,
  eventRentMultBp,
  rentPolicyAllowed as eventsRentPolicyAllowed,
  restrictions as eventsRestrictions,
  tramFeesSuspended,
} from "../events/queries";

// ------------------------------------------------------------------ Exact integer helpers

/** round-half-even(num / den) for BigInts (den > 0). */
export function divHalfEven(num: bigint, den: bigint): bigint {
  if (den <= 0n) throw new Error("divHalfEven: denominator must be positive");
  const neg = num < 0n;
  const n = neg ? -num : num;
  let q = n / den;
  const twice = (n % den) * 2n;
  if (twice > den || (twice === den && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** round-half-even(Π factors / den), all integers. Returns a safe integer. */
export function mulDivHalfEven(factors: readonly number[], den: bigint | number): number {
  let p = 1n;
  for (const f of factors) {
    if (!Number.isSafeInteger(f)) throw new Error(`mulDivHalfEven: non-integer factor ${f}`);
    p *= BigInt(f);
  }
  const r = Number(divHalfEven(p, BigInt(den)));
  if (!Number.isSafeInteger(r)) throw new Error("mulDivHalfEven: result out of range");
  return r;
}

/** 1000^k as a BigInt. */
function millisDen(k: number): bigint {
  let d = 1n;
  for (let i = 0; i < k; i++) d *= 1000n;
  return d;
}

// ------------------------------------------------------------------ Module state access

export function pstate(state: Readonly<GameState>): PropertyState {
  return state.modules.property;
}

export function wardState(state: Readonly<GameState>, w: number): WardState {
  const ws = pstate(state).wards[String(w)];
  if (!ws) throw new Error(`no ward ${w}`);
  return ws;
}

// ------------------------------------------------------------------ Inputs from other modules

function readObj(state: Readonly<GameState>, name: "macro" | "politics" | "events" | "banking"): Record<string, unknown> {
  const v = (state.modules as unknown as Record<string, unknown>)[name];
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function arrAt(v: unknown, i: number): number | null {
  return Array.isArray(v) ? num(v[i]) : null;
}

/**
 * The macro cycle phase, from `state.modules.macro.phase` (or `.cyclePhase`),
 * case-insensitive ('overheat' accepted). Defaults to Expansion.
 */
export function cyclePhase(state: Readonly<GameState>): CyclePhase {
  const m = readObj(state, "macro");
  const raw = m["phase"] ?? m["cyclePhase"];
  if (typeof raw === "string") {
    const p = raw.toLowerCase();
    if (p === "overheat") return "overheating";
    if ((CYCLE_PHASES as readonly string[]).includes(p)) return p as CyclePhase;
  }
  return DEFAULT_PHASE;
}

/** The Exchequer base rate in bp p.a., from `state.modules.macro.baseRateBp` (default 400). */
export function baseRateBp(state: Readonly<GameState>): number {
  const m = readObj(state, "macro");
  const v = m["baseRateBp"] ?? m["baseBp"];
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : DEFAULT_BASE_RATE_BP;
}

/**
 * Mortgage rate, bp p.a.: base + 200 bp floating (ECONOMY_MATH §5.1). When the
 * banking module rates the debtor CCC, MBP adds its CCC surcharge (§6.3).
 */
export function mortgageRateBp(state: Readonly<GameState>, debtor: EntityId | null = null): number {
  const ccc = debtor !== null && bankingLive(state) && currentRating(state, debtor) === "CCC" ? CCC_MORTGAGE_EXTRA_BP : 0;
  return baseRateBp(state) + MORTGAGE_SPREAD_BP + ccc;
}

/** The banking module is registered (it owns credit ratings). */
export function bankingLive(state: Readonly<GameState>): boolean {
  const b = readObj(state, "banking");
  return typeof b["credit"] === "object" && b["credit"] !== null;
}

/** Crime 0..10 for a ward (events owns crime; §11.4 starting levels if events publishes none). */
export function crimeOf(state: Readonly<GameState>, w: number): number {
  const c = eventsCrimeOf(state, w);
  return Number.isInteger(c) ? Math.max(0, Math.min(10, c)) : 0;
}

/** Land tax per quarter in bp: politics.landTaxBp + 10 bp × Police Budget level (default 100 = 1.0%). */
export function landTaxRateBp(state: Readonly<GameState>): number {
  const p = readObj(state, "politics");
  const base = num(p["landTaxBp"]);
  if (base === null) return DEFAULT_LAND_TAX_BP;
  const police = num(p["policeLevel"]) ?? 0;
  return Math.max(0, Math.round(base + POLICE_LAND_TAX_BP * police));
}

/** Zoning cap: the §2.3 starting cap plus the council's variances (politics.zoningVariances), at most Tower. */
export function zoningCap(state: Readonly<GameState>, w: number): DevLevel {
  const variances = arrAt(readObj(state, "politics")["zoningVariances"], w - 1) ?? 0;
  return Math.max(0, Math.min(4, boardWard(w as WardId).zoningCap + Math.trunc(variances))) as DevLevel;
}

/** Rent Control in force: politics.rentControlFrom[w] ≤ quarter < politics.rentControlUntil[w]. */
export function isRentControlled(state: Readonly<GameState>, w: number): boolean {
  const p = readObj(state, "politics");
  const from = arrAt(p["rentControlFrom"], w - 1);
  const until = arrAt(p["rentControlUntil"], w - 1);
  if (from === null || until === null) return false;
  return from <= state.clock.quarter && state.clock.quarter < until;
}

function politicsRoundFlag(state: Readonly<GameState>, key: "publicHoliday" | "outageRound"): boolean {
  const v = readObj(state, "politics")[key];
  if (!v || typeof v !== "object") return false;
  const o = v as Record<string, unknown>;
  return o["quarter"] === state.clock.quarter && o["round"] === state.clock.round && state.turn.phase !== "quarterEnd";
}

/** Public Holiday (§9.6): no rent for one round. */
export function isPublicHoliday(state: Readonly<GameState>): boolean {
  return politicsRoundFlag(state, "publicHoliday");
}

/** Utility outage round (§10.3): every ward's rent −30%. */
export function isOutageRound(state: Readonly<GameState>): boolean {
  return politicsRoundFlag(state, "outageRound");
}

/**
 * Edition 3 (docs/MAYORALTY.md §4.3): a chair's deferred upkeep caused an outage in one ward: its
 * rent −30% for a round (politics.race.levers.wardOutage). Absent before edition 3.
 */
export function isWardOutageRound(state: Readonly<GameState>, ward: number | null): boolean {
  const race = readObj(state, "politics")["race"] as Record<string, unknown> | undefined;
  const lv = race && typeof race === "object" ? (race["levers"] as Record<string, unknown> | undefined) : undefined;
  const w = lv && typeof lv === "object" ? (lv["wardOutage"] as Record<string, unknown> | null | undefined) : undefined;
  if (!w || typeof w !== "object" || w["ward"] !== ward) return false;
  return w["quarter"] === state.clock.quarter && w["round"] === state.clock.round && state.turn.phase !== "quarterEnd";
}

function politicsUtility(state: Readonly<GameState>, id: UtilityId): Record<string, unknown> | null {
  const u = readObj(state, "politics")["utilities"];
  if (!u || typeof u !== "object") return null;
  const x = (u as Record<string, unknown>)[id];
  return x && typeof x === "object" ? (x as Record<string, unknown>) : null;
}

/** The political tariff multiplier T in bp (10000 = 1.00): politics.utilities[id].tBp (or nextTBp once in force). */
export function tariffBp(state: Readonly<GameState>, id: UtilityId): number {
  const u = politicsUtility(state, id);
  if (!u) return 10000;
  const next = num(u["nextTBp"]);
  const from = num(u["nextFromQuarter"]);
  if (next !== null && from !== null && state.clock.quarter >= from) return Math.max(0, Math.round(next));
  const t = num(u["tBp"]);
  return t === null ? 10000 : Math.max(0, Math.round(t));
}

/** Franchise-extension usage bonus, bp (politics.utilities[id].usageBonusBp). */
export function usageBonusBp(state: Readonly<GameState>, id: UtilityId): number {
  const v = num(politicsUtility(state, id)?.["usageBonusBp"]);
  return v === null ? 0 : Math.round(v);
}

/** Tram-fee bonus from Tram Extensions, bp (politics.tramFeeBonusBp). */
export function tramFeeBonusBp(state: Readonly<GameState>): number {
  const v = num(readObj(state, "politics")["tramFeeBonusBp"]);
  return v === null ? 0 : Math.round(v);
}

/** The Power Station's holder, once built (politics.utilities.power.built / .offBoardHolder). */
export function powerStationHolder(state: Readonly<GameState>): EntityId | null {
  const u = politicsUtility(state, "power");
  if (!u || u["built"] !== true) return null;
  const h = u["offBoardHolder"];
  return typeof h === "string" ? h : null;
}

/** May the entity collect rent right now? (events: In Hiding seats cannot.) */
export function collectsRent(state: Readonly<GameState>, owner: EntityId): boolean {
  return !isSeatId(owner) || eventsRestrictions(state, owner).collectsRent;
}

/** May the seat develop / sell buildings / bid right now? (events conditions: Gaol, Injured, In Hiding, receivership.) */
export function seatMay(state: Readonly<GameState>, seat: SeatId, what: "canDevelop" | "canSellBuildings" | "canBidAtAuction" | "canBorrowBank"): boolean {
  return eventsRestrictions(state, seat)[what];
}

export function isSeatId(e: EntityId): e is SeatId {
  return (SEAT_IDS as readonly string[]).includes(e);
}

// ------------------------------------------------------------------ Board queries

export function streetSquare(sq: number) {
  const s = boardSquare(sq);
  return s.kind === "street" ? s : null;
}

export function ownable(sq: number): OwnableSquare | null {
  const s = BOARD[sq];
  if (!s) return null;
  return s.kind === "street" || s.kind === "tram" || s.kind === "utility" ? s : null;
}

/** Every entity that owns every street of the ward, or null. */
export function charterHolder(state: Readonly<GameState>, w: number): EntityId | null {
  const streets = boardWard(w as WardId).streets;
  const o = state.lots[streets[0]!]!.owner;
  if (o === null) return null;
  return streets.every((sq) => state.lots[sq]!.owner === o) ? o : null;
}

export function chartersOf(state: Readonly<GameState>, owner: EntityId): number[] {
  const out: number[] = [];
  for (let w = 1; w <= 8; w++) if (charterHolder(state, w) === owner) out.push(w);
  return out;
}

export function chartersSuspended(state: Readonly<GameState>, owner: EntityId | null): boolean {
  if (owner === null) return false;
  const until = pstate(state).charterSuspendedUntil[owner];
  return until !== undefined && until >= state.clock.quarter;
}

export function constructionAt(state: Readonly<GameState>, sq: number) {
  return pstate(state).construction.find((c) => c.square === sq) ?? null;
}

/** Level counting scaffolding as built (used for the even-building rule). */
export function effectiveLevel(state: Readonly<GameState>, sq: number): DevLevel {
  const c = constructionAt(state, sq);
  return c ? c.targetLevel : state.lots[sq]!.level;
}

const POLICY_RANK: Record<RentPolicy, number> = { benevolent: 0, fair: 1, firm: 2, gouging: 3 };

/** The charter holder's own choice (Fair unless the current holder chose one). */
export function ownerPolicy(state: Readonly<GameState>, w: number): RentPolicy {
  const ws = wardState(state, w);
  const holder = charterHolder(state, w);
  return holder !== null && ws.policySetBy === holder ? ws.policy : "fair";
}

/**
 * The rent policy in force: the holder's choice, forced by an events lock (strike
 * conceded), limited by an events cap (Dockers Unionise) and by Rent Control (Fair).
 * Fair while there is no charter or the holder's charters are suspended.
 */
export function policyInForce(state: Readonly<GameState>, w: number): RentPolicy {
  const holder = charterHolder(state, w);
  if (holder === null || chartersSuspended(state, holder)) return "fair";
  let p = eventsRentPolicyLock(state, w) ?? ownerPolicy(state, w);
  const cap = eventsRentPolicyCap(state, w);
  if (cap && POLICY_RANK[p] > POLICY_RANK[cap]) p = cap;
  if (isRentControlled(state, w) && POLICY_RANK[p] > POLICY_RANK.fair) p = "fair";
  return p;
}

/** May the holder choose `p` now? (events lock/cap, Rent Control caps at Fair.) */
export function policyAllowed(state: Readonly<GameState>, w: number, p: RentPolicy): boolean {
  if (!eventsRentPolicyAllowed(state, w, p)) return false;
  return !(isRentControlled(state, w) && POLICY_RANK[p] > POLICY_RANK.fair);
}

export function auctionFor(state: Readonly<GameState>, subject: AuctionSubject) {
  return (
    pstate(state).auctions.find((a) =>
      a.subject.square === subject.square,
    ) ?? null
  );
}

export function inAuction(state: Readonly<GameState>, sq: number): boolean {
  return auctionFor(state, { kind: "lot", square: sq }) !== null;
}

// ------------------------------------------------------------------ Mortgage-rule multiplier

function mortgageMillis(state: Readonly<GameState>, sq: number): number {
  if (!state.lots[sq]!.mortgaged) return 1000;
  return state.config.rules.mortgageRule === "classic" ? 0 : MODERN_MORTGAGE_RENT_MILLIS;
}

/**
 * Temporary multipliers (millis): property's own rent effects, events' strikes and
 * rent modifiers (streets), events' tram walk-outs, politics' Public Holiday (no
 * street rent) and outage round (streets −30%).
 */
function effectMillis(state: Readonly<GameState>, scope: "street" | "trams" | "utilities", ward: number | null, sq: number): number[] {
  const out: number[] = [];
  for (const e of pstate(state).rentEffects) {
    if (e.untilTurn < state.turn.turnNumber) continue;
    if (scope === "street" && (e.scope === "all" || (e.scope === "ward" && e.ward === ward))) out.push(e.multMillis);
    else if (scope === "trams" && e.scope === "trams") out.push(e.multMillis);
    else if (scope === "utilities" && e.scope === "utilities") out.push(e.multMillis);
  }
  if (scope === "street") {
    const ev = eventRentMultBp(state, sq);
    if (ev !== 10000) out.push(mulDivHalfEven([ev], 10));
    if (isPublicHoliday(state)) out.push(0);
    if (isOutageRound(state)) out.push(OUTAGE_RENT_MILLIS);
    else if (isWardOutageRound(state, ward)) out.push(OUTAGE_RENT_MILLIS);
  }
  if (scope === "trams" && tramFeesSuspended(state)) out.push(0);
  return out;
}

// ------------------------------------------------------------------ Rent (ECONOMY_MATH §10.1)

export interface RentQuote {
  cents: Cents;
  /** Each factor of the formula (millis unless noted), for the show-working card. */
  factors: Record<string, number>;
  /** Why no rent is due, if cents is 0. */
  waived: string | null;
}

/** Whole florins from an exact product, with the ƒ1 minimum unless a factor is zero. */
function toFlorins(numFactors: number[], den: bigint): Cents {
  if (numFactors.some((f) => f === 0)) return 0;
  const florins = mulDivHalfEven(numFactors, den * 100n);
  return Math.max(1, florins) * 100;
}

/**
 * rent = roundHalfEven(base × devMult × cycleRentMult × LVI × policyMult × (1 − 0.02 crime) × rentControl), min ƒ1,
 * then (GAME_DESIGN §2.4, §6.1, §10.3, §11.2) × blight/gentrified × mortgage rule × temporary effects.
 */
export function streetRent(state: Readonly<GameState>, sq: number): RentQuote {
  const s = streetSquare(sq);
  if (!s) throw new Error(`square ${sq} is not a street`);
  const lot = state.lots[sq]!;
  const w = s.ward;
  const ws = wardState(state, w);
  const owner = lot.owner;
  const factors: Record<string, number> = {};
  if (owner === null) return { cents: 0, factors, waived: "unowned" };

  const suspended = chartersSuspended(state, owner);
  const chartered = charterHolder(state, w) === owner;
  const devMult = suspended ? 1 : lot.level === 0 && chartered ? 2 : DEV_LEVELS[lot.level]!.rentMult;
  const cycle = CYCLE_EFFECTS[cyclePhase(state)].rentMillis;
  const lvi = ws.lviMillis;
  const policy = RENT_POLICY_MILLIS[policyInForce(state, w)];
  const crime = 1000 - CRIME_RENT_MILLIS_PER_POINT * crimeOf(state, w);
  const rentControl = isRentControlled(state, w) ? RENT_CONTROL_MILLIS : 1000;
  const flag = ws.blighted ? BLIGHT_RENT_MILLIS : ws.gentrified ? GENTRIFIED_RENT_MILLIS : 1000;
  const mortgage = mortgageMillis(state, sq);
  const effects = effectMillis(state, "street", w, sq);

  Object.assign(factors, { baseCents: s.baseRent, devMult, cycle, lvi, policy, crime, rentControl, ward: flag, mortgage });
  effects.forEach((m, i) => (factors[`effect${i + 1}`] = m));

  const millis = [cycle, lvi, policy, crime, rentControl, flag, mortgage, ...effects];
  let cents = toFlorins([s.baseRent, devMult, ...millis], millisDen(millis.length));
  // Edition 3 (MULTIPLAYER_ECONOMY §2 rule 1): no landing costs more than the deed's printed value at its level.
  if (mayoralty(state.config)) {
    const ceiling = rentCeilingCents(state, sq);
    factors["ceilingCents"] = ceiling;
    if (cents > ceiling) cents = ceiling;
  }
  return { cents, factors, waived: cents === 0 ? (mortgage === 0 ? "mortgaged (classic rule)" : "no rent this round") : null };
}

/**
 * Edition 3 rent ceiling: the deed's printed value at its level, the street's price plus its
 * buildings at the printed build cost (no land value, no cycle), so the deed card can print it.
 */
export function rentCeilingCents(state: Readonly<GameState>, sq: number): Cents {
  const s = streetSquare(sq);
  if (!s) return 0;
  return s.price + state.lots[sq]!.level * s.buildCost;
}

/** Edition 3 ward levy (MULTIPLAYER_ECONOMY §2 rule 2): a fifth of every street rent goes to the ward's company. */
export const WARD_LEVY_BP = 2000;
/** The company that serves each ward (ward id → ticker). */
export const WARD_COMPANY: Readonly<Record<number, string>> = { 1: "HSL", 2: "GLC", 3: "PGZ", 4: "FSI", 5: "PWW", 6: "PTC", 7: "MBP", 8: "CHR" };

/**
 * The levy on `rentCents` of street rent paid on `sq`: the ward's company and its share, or null
 * (before edition 3, off the streets, or when the Bourse does not list the company).
 */
export function wardLevyOf(state: Readonly<GameState>, sq: number, rentCents: Cents): { ticker: string; cents: Cents } | null {
  if (!mayoralty(state.config) || rentCents <= 0) return null;
  const s = streetSquare(sq);
  if (!s) return null;
  const ticker = WARD_COMPANY[s.ward];
  const bourse = (state.modules as unknown as Record<string, { companies?: Record<string, unknown> } | undefined>)["bourse"];
  if (!ticker || !bourse?.companies?.[ticker]) return null;
  return { ticker, cents: Math.floor((rentCents * WARD_LEVY_BP) / 10000) };
}

/** Edition 3: the deed's rent line as it stands now (rent, its ceiling, the levy in it), for the deed card. */
export interface DeedRentLine {
  rentCents: Cents;
  /** The deed's printed value at its level: no landing costs more (0 before edition 3). */
  ceilingCents: Cents;
  /** True when the rent is held at the ceiling. */
  atCeiling: boolean;
  levyCents: Cents;
  levyTicker: string | null;
  /** "Rent ƒ120, of it ƒ24 to CHR" — with "(the deed's value at its level)" when held at the ceiling. */
  text: string;
}

/** The rent line for street `sq` in edition 3 (null before edition 3 or off the streets). */
export function deedRentLine(state: Readonly<GameState>, sq: number): DeedRentLine | null {
  if (!mayoralty(state.config) || !streetSquare(sq)) return null;
  const q = streetRent(state, sq);
  const ceilingCents = rentCeilingCents(state, sq);
  const atCeiling = q.cents > 0 && q.cents === ceilingCents;
  const levy = wardLevyOf(state, sq, q.cents);
  const levyCents = levy?.cents ?? 0;
  const head = `Rent ${formatFlorins(q.cents)}${atCeiling ? " (the deed's value at its level)" : ""}`;
  const text = levy && levyCents > 0 ? `${head}, of it ${formatFlorins(levyCents)} to ${levy.ticker}` : head;
  return { rentCents: q.cents, ceilingCents, atCeiling, levyCents, levyTicker: levy?.ticker ?? null, text };
}

/** Number of tram lines held by `holder`. */
export function tramLinesOwned(state: Readonly<GameState>, holder: EntityId): number {
  return TRAM_SQUARES.filter((sq) => state.lots[sq]!.owner === holder).length;
}

/** Tram landing fee (ƒ25/50/100/200 for 1–4 lines) × tram-fee multiplier × mortgage rule × effects. */
export function tramLandingFee(state: Readonly<GameState>, sq: number): RentQuote {
  const lot = state.lots[sq]!;
  if (lot.owner === null) return { cents: 0, factors: {}, waived: "unowned" };
  const lines = tramLinesOwned(state, lot.owner);
  const base = tramFee(lines);
  const mult = mulDivHalfEven([10000 + tramFeeBonusBp(state)], 10);
  const mortgage = mortgageMillis(state, sq);
  const effects = effectMillis(state, "trams", null, sq);
  const millis = [mult, mortgage, ...effects];
  const cents = toFlorins([base, ...millis], millisDen(millis.length));
  return { cents, factors: { baseCents: base, lines, mult, mortgage }, waived: cents === 0 ? "no fee" : null };
}

/** The utility's tariff per usage unit in cents, before the political multiplier T. */
export function baseTariffCents(state: Readonly<GameState>, id: UtilityId): Cents {
  const u = UTILITIES.find((x) => x.id === id)!;
  let t = u.baseTariff;
  if (id === "gasLight" && state.clock.quarterOfYear === 4) t = mulDivHalfEven([t, GAS_WINTER_MILLIS], 1000);
  if (id === "telephone") t += TELEPHONE_TARIFF_STEP * (state.clock.year - 1);
  return t;
}

/** Weighted building count B (§2.3 usage weights) over every completed building in the city. */
export function buildingWeight(state: Readonly<GameState>): number {
  let b = 0;
  for (const sq of STREET_SQUARES) b += DEV_LEVELS[state.lots[sq]!.level]!.usageWeight;
  return b;
}

/** Usage U = (100 + 0.8 B) × (1 + franchise-extension bonus), returned ×10 and rounded half-even. */
export function usageX10(state: Readonly<GameState>, id: UtilityId | null = null): number {
  const base = USAGE_BASE_X10 + USAGE_PER_WEIGHT_X10 * buildingWeight(state);
  const bonus = id === null ? 0 : usageBonusBp(state, id);
  return bonus === 0 ? base : mulDivHalfEven([base, 10000 + bonus], 10000);
}

export function utilitySquareOf(id: UtilityId): number | null {
  return UTILITIES.find((u) => u.id === id)!.square;
}

export function utilityOfSquare(sq: number): UtilityId | null {
  return UTILITIES.find((u) => u.square === sq)?.id ?? null;
}

/** The franchise holder: the lot owner for on-board utilities, the recorded holder for the Power Station. */
export function utilityHolder(state: Readonly<GameState>, id: UtilityId): EntityId | null {
  const sq = utilitySquareOf(id);
  if (sq !== null) return state.lots[sq]!.owner;
  return powerStationHolder(state);
}

/** Landing fee = dice total × 4 × tariff × T (ECONOMY_MATH §10.3) × mortgage rule × effects, whole florins. */
export function utilityLandingFee(state: Readonly<GameState>, sq: number, diceTotal: number): RentQuote {
  const id = utilityOfSquare(sq);
  if (!id) throw new Error(`square ${sq} is not a utility`);
  const lot = state.lots[sq]!;
  if (lot.owner === null) return { cents: 0, factors: {}, waived: "unowned" };
  const tariff = baseTariffCents(state, id);
  const T = tariffBp(state, id);
  const mortgage = mortgageMillis(state, sq);
  const effects = effectMillis(state, "utilities", null, sq);
  const millis = [mortgage, ...effects];
  const cents = toFlorins([diceTotal, UTILITY_FEE_DICE_MULT, tariff, T, ...millis], millisDen(millis.length) * 10000n);
  return { cents, factors: { dice: diceTotal, tariffCents: tariff, tBp: T, mortgage }, waived: cents === 0 ? "no fee" : null };
}

export interface UtilityQuarterQuote {
  usageX10: number;
  /** Usage revenue Rv = tariff × T × U, cents (display). */
  revenue: Cents;
  /** The franchise holder's royalty: 20% of Rv, × the mortgage rule. */
  royalty: Cents;
}

/** Quarterly usage revenue and royalty (ECONOMY_MATH §10.3). Upkeep is politics' (§10.3). */
export function utilityQuarter(state: Readonly<GameState>, id: UtilityId): UtilityQuarterQuote {
  const tariff = baseTariffCents(state, id);
  const T = tariffBp(state, id);
  const u10 = usageX10(state, id);
  const sq = utilitySquareOf(id);
  const mortgage = sq === null ? 1000 : mortgageMillis(state, sq);
  const revenue = mulDivHalfEven([tariff, T, u10], 10000n * 10n);
  const royalty = mulDivHalfEven([tariff, T, u10, ROYALTY_BP, mortgage], 10000n * 10n * 10000n * 1000n);
  return { usageX10: u10, revenue, royalty };
}

// ------------------------------------------------------------------ Assessed value & land tax (§2.4, ECONOMY_MATH §10.3)

/** LVI of the square's ward (1000 for trams and utilities). */
export function lviOf(state: Readonly<GameState>, sq: number): number {
  const s = streetSquare(sq);
  return s ? wardState(state, s.ward).lviMillis : 1000;
}

/** assessed = (list + buildSpend) × LVI, cents. */
export function assessedValue(state: Readonly<GameState>, sq: number): Cents {
  const s = ownable(sq);
  if (!s) return 0;
  return mulDivHalfEven([s.price + state.lots[sq]!.buildSpend, lviOf(state, sq)], 1000);
}

/** Σ assessed value of the entity's deeds. */
export function assessedTotal(state: Readonly<GameState>, owner: EntityId): Cents {
  let t = 0;
  for (const l of state.lots) if (l.owner === owner) t += assessedValue(state, l.square);
  return t;
}

/** Land tax for an owner this quarter: round(Σ (list + spend) × LVI × rate), rounded once. */
export function landTaxDue(state: Readonly<GameState>, owner: EntityId): Cents {
  const bp = landTaxRateBp(state);
  let num = 0n;
  for (const l of state.lots) {
    if (l.owner !== owner) continue;
    const s = ownable(l.square)!;
    num += BigInt(s.price + l.buildSpend) * BigInt(lviOf(state, l.square)) * BigInt(bp);
  }
  return Number(divHalfEven(num, 1000n * 10000n));
}

export function liquidationReserve(state: Readonly<GameState>, sq: number): Cents {
  return mulDivHalfEven([assessedValue(state, sq), LIQUIDATION_RESERVE_BP], 10000);
}

// ------------------------------------------------------------------ Property positions (mortgages, arrears)

export interface MortgageTerms {
  square: number;
  arrears: Cents;
  fees: Cents;
  misses: number;
  /** τ (ppm) at which interest started accruing this quarter. */
  accrualStartPpm: number;
  /** True once the collateral was sold and only an unsecured deficiency is left (no further interest). */
  deficiency: boolean;
  /**
   * The quarter whose interest debt service has already charged (null/absent: not yet). Until the
   * next quarter starts nothing more accrues, so a claim read later in the quarter-end pipeline
   * (foreclosure, receivership, final net worth) does not add a second quarter's interest.
   */
  servicedQuarter?: number | null;
  /** Interest accrued this quarter but not yet due (crystallised when a part payment moved τ0), cents. */
  accruedCarry?: Cents;
}

export function mortgageTerms(p: Position): MortgageTerms {
  return p.terms as unknown as MortgageTerms;
}

export function propertyPositions(state: Readonly<GameState>, kind?: string): Position[] {
  const out: Position[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.module === "property" && p.status === "open" && (kind === undefined || p.kind === kind)) out.push(p);
  }
  return out;
}

/** The open (secured) property mortgage on a lot, if any. */
export function mortgageOn(state: Readonly<GameState>, sq: number): Position | null {
  return (
    propertyPositions(state, "mortgage").find((p) => !mortgageTerms(p).deficiency && p.collateral?.kind === "lot" && p.collateral.square === sq) ??
    null
  );
}

/**
 * Is the lot already security for an open position of any module (its collateral, or a
 * term loan's `terms.pledged` list)? A pledged deed cannot be mortgaged again.
 */
export function lotPledged(state: Readonly<GameState>, sq: number): boolean {
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open") continue;
    if (p.collateral?.kind === "lot" && p.collateral.square === sq) return true;
    const pl = (p.terms as Record<string, unknown>)["pledged"];
    if (Array.isArray(pl) && pl.includes(sq)) return true;
  }
  return false;
}

export function quarterFractionPpm(state: Readonly<GameState>): number {
  const n = Math.max(1, state.seats.filter((s) => s.status === "active").length);
  const per = state.clock.roundsPerQuarter * n;
  const turns = Math.min(state.clock.turnsThisQuarter, per - 1);
  return Math.floor((turns * PPM) / per);
}

/** True once this quarter's interest on the mortgage has been charged at debt service. */
export function mortgageServiced(state: Readonly<GameState>, p: Position): boolean {
  const t = mortgageTerms(p);
  return t.servicedQuarter !== undefined && t.servicedQuarter !== null && t.servicedQuarter >= state.clock.quarter;
}

/** Has the quarter-end pipeline reached (or passed) debt service this quarter? */
export function pastDebtService(state: Readonly<GameState>): boolean {
  return state.turn.phase === "quarterEnd" && (state.clock.quarterStep ?? 0) >= 1;
}

/** Interest accrued and not yet charged: carry + principal × i × (τ − τ0); nothing once serviced this quarter. */
export function mortgageAccrued(state: Readonly<GameState>, p: Position): Cents {
  const t = mortgageTerms(p);
  if (t.deficiency) return 0;
  const carry = t.accruedCarry ?? 0;
  if (mortgageServiced(state, p)) return carry;
  const dt = Math.max(0, quarterFractionPpm(state) - t.accrualStartPpm);
  return carry + mulDivHalfEven([p.principal, mortgageRateBp(state, p.debtor), dt], 40000n * BigInt(PPM));
}

/** Everything owed on a property position right now (principal + arrears + fees + accrued). */
export function positionClaim(state: Readonly<GameState>, p: Position): Cents {
  if (p.kind !== "mortgage") return p.principal;
  const t = mortgageTerms(p);
  return p.principal + t.arrears + t.fees + mortgageAccrued(state, p);
}

export function arrearsOf(state: Readonly<GameState>, debtor: EntityId): Position | null {
  return propertyPositions(state, "landTaxArrears").find((p) => p.debtor === debtor) ?? null;
}

// ------------------------------------------------------------------ AI valuation (§3.4)

export function personalityMult(personality: string | null, subjectIsUtility: boolean): number {
  if (!personality) return 1;
  const words = personality.toLowerCase().split(/[^a-z]+/);
  for (const w of words) {
    const m = PERSONALITY_BID_MULT[w];
    if (m !== undefined) return w === "marchetti" && subjectIsUtility ? m * MARCHETTI_UTILITY_MULT : m;
  }
  return 1;
}

function seatCash(state: Readonly<GameState>, seat: SeatId): Cents {
  return state.ledger.cash[seat] ?? 0;
}

/**
 * AI valuation V = value × LVI × 1.6 (completes its charter) × 1.3 (blocks a rival's charter)
 *   × personalityMult × min(1, cash / (3 × list)),
 * and the AI stops at min(V, 60% of cash). Returns whole florins in cents.
 * `value` is the list price (plus any build spend, for a developed lot in liquidation).
 * Float arithmetic here is + − × ÷ only (deterministic across engines).
 */
export function aiBidLimit(state: Readonly<GameState>, seat: SeatId, subject: AuctionSubject): Cents {
  const cash = seatCash(state, seat);
  if (cash <= 0) return 0;
  const cfg = state.config.seats[SEAT_IDS.indexOf(seat)];
  const s = ownable(subject.square)!;
  const list = s.price;
  const value = s.price + state.lots[subject.square]!.buildSpend;
  const isUtility = s.kind === "utility";
  let lvi = 1;
  let mult = 1;
  if (s.kind === "street") {
    lvi = wardState(state, s.ward).lviMillis / 1000;
    const owners = boardWard(s.ward).streets.filter((x) => x !== subject.square).map((x) => state.lots[x]!.owner);
    const o0 = owners[0] ?? null;
    const allSame = o0 !== null && owners.every((o) => o === o0);
    if (allSame && o0 === seat) mult *= AI_COMPLETES_CHARTER;
    else if (allSame && o0 !== seat) mult *= AI_BLOCKS_RIVAL;
  }
  const pm = personalityMult(cfg?.personality ?? null, isUtility);
  const cashFactor = Math.min(1, cash / (AI_CASH_SCALE * list));
  const v = value * lvi * mult * pm * cashFactor;
  const limit = Math.min(v, AI_CASH_CAP * cash);
  // A tiny tolerance keeps mathematically whole florins (e.g. 60 × 1.3) from flooring a florin short.
  return Math.max(0, Math.floor(limit / 100 + 1e-9)) * 100;
}

// ------------------------------------------------------------------ Counting helpers (cards, levies)

/** Completed buildings by level for an owner: index 1..4 = Terrace..Tower. */
export function levelCounts(state: Readonly<GameState>, owner: EntityId): number[] {
  const out = [0, 0, 0, 0, 0];
  for (const sq of STREET_SQUARES) {
    const l = state.lots[sq]!;
    if (l.owner === owner) out[l.level]! += 1;
  }
  return out;
}

export function towersOwned(state: Readonly<GameState>, owner: EntityId): number {
  return levelCounts(state, owner)[4]!;
}
