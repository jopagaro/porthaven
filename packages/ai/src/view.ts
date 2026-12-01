/**
 * A seat's view of the table, computed once per decision: its own books
 * (cash, debts, obligations, leverage), the public picture (net worth of every
 * seat, the leader, prices, ratings) and its belief about the cycle.
 * Everything here is information the seat is entitled to.
 */
import { expectedRentMult, seatPhaseBelief } from "./belief";
import {
  BOARD,
  TRAM_SQUARES,
  WARDS,
  assessedValue,
  charterHolder,
  currentRating,
  mayoralty,
  printedRent,
  rentCeilingCents,
  refPriceCents,
  tramFee,
  type DevLevel,
  type Engine,
  type GameState,
  type Position,
  type Rating,
  type SeatId,
} from "./engine";
import type { Brain } from "./types";

/** One of the seat's debts, with an annual rate for ranking repayments. */
export interface Debt {
  position: Position | null;
  /** "bond" for bonds the seat issued (position null). */
  kind: string;
  module: string;
  /** What is owed now (principal + arrears), cents. */
  owed: number;
  rateBp: number;
  /** Scheduled cash due next quarter (interest + instalment), cents. */
  dueNextQuarter: number;
}

export interface SeatView {
  seat: SeatId;
  /** Active (solvent) seats. */
  n: number;
  quarter: number;
  /** Planning horizon in quarters (set by difficulty; the game has no time limit). */
  horizon: number;
  cash: number;
  netWorth: number;
  debts: Debt[];
  debt: number;
  /** Gross assets = net worth + debt (liquidation basis). */
  assets: number;
  /** debt ÷ assets, 0..1 (1 when assets ≤ 0 and there is debt). */
  leverage: number;
  /** Scheduled payments over the next quarter: interest, instalments, coupons, land tax. */
  obligations: number;
  /** Cash the seat wants to keep on hand. */
  buffer: number;
  /** cash − buffer (may be negative). */
  freeCash: number;
  belief: number[];
  rentMult: number;
  /** Landings by rivals on a given square per quarter. */
  landingRate: number;
  rating: Rating;
  reputation: number;
  scandal: number;
  baseBp: number;
  landTaxBp: number;
  /** Market value (at P_ref) of the seat's shares. */
  equity: number;
  netWorthBySeat: Partial<Record<SeatId, number>>;
  /** The richest other seat, if richer than this one. */
  leader: SeatId | null;
  /** The richest seat overall. */
  top: SeatId | null;
  worstRivalRent: number;
}

const RATING_ORDER: Rating[] = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"];
export function ratingRank(r: Rating): number {
  return RATING_ORDER.indexOf(r);
}

export function lviOf(state: Readonly<GameState>, sq: number): number {
  const s = BOARD[sq];
  if (!s || s.kind !== "street") return 1;
  const w = state.modules.property?.wards?.[String(s.ward)];
  return w ? w.lviMillis / 1000 : 1;
}

/**
 * Rent a landing pays on `sq` for `owner`, under a hypothetical level / charter
 * (defaults: as it stands), at the believed rent multiplier. Florin cents.
 */
export function rentOf(state: Readonly<GameState>, sq: number, owner: SeatId, rentMult: number, opts: { level?: DevLevel; chartered?: boolean; extraTrams?: number } = {}): number {
  const s = BOARD[sq]!;
  const lot = state.lots[sq]!;
  if (s.kind === "street") {
    const chartered = opts.chartered ?? charterHolder(state, s.ward) === owner;
    const level = opts.level ?? lot.level;
    let r = printedRent(sq, level, chartered) * lviOf(state, sq) * rentMult;
    if (lot.mortgaged && opts.level === undefined) r *= 0.5;
    // Edition 3: no rent above the deed's printed value at its level (street price + its buildings).
    if (mayoralty(state.config)) r = Math.min(r, rentCeilingCents(state, sq) + (level - lot.level) * s.buildCost);
    return r;
  }
  if (s.kind === "tram") {
    const lines = TRAM_SQUARES.filter((t) => state.lots[t]!.owner === owner).length + (opts.extraTrams ?? 0);
    return tramFee(Math.max(1, Math.min(4, lines)));
  }
  if (s.kind === "utility") return 2800; // ≈ dice 7 × 4 × ƒ1 tariff (landing fee); royalty counted separately
  return 0;
}

function seatCash(state: Readonly<GameState>, seat: SeatId): number {
  return state.ledger.cash[seat] ?? 0;
}

function annualRate(state: Readonly<GameState>, p: Position, baseBp: number): number {
  const t = p.terms as Record<string, unknown>;
  if (typeof t["rateBp"] === "number") return t["rateBp"] as number;
  if (p.module === "property" && p.kind === "mortgage") return baseBp + 200;
  if (p.module === "bourse" && p.kind === "margin") return baseBp + 300;
  if (p.kind === "landTaxArrears") return 2000;
  return baseBp + 500;
}

export function seatDebts(state: Readonly<GameState>, seat: SeatId, baseBp: number): Debt[] {
  const out: Debt[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.debtor !== seat || p.status !== "open") continue;
    if (p.module === "bourse" && p.kind === "short") continue;
    if (p.kind === "option") continue;
    const t = p.terms as Record<string, unknown>;
    const rate = annualRate(state, p, baseBp);
    let owed = p.principal;
    if (p.module === "banking") owed += Number(t["arrearsPrincipal"] ?? 0) + Number(t["arrearsInterest"] ?? 0) + Number(t["fees"] ?? 0);
    let due = (owed * rate) / 40000;
    if (p.module === "banking" && t["loan"] === "termLoan") due = Math.max(due, Number(t["paymentCents"] ?? 0));
    if (p.module === "banking" && t["loan"] === "harbourmaster" && t["dueQuarter"] === state.clock.quarter) due = owed * 1.25;
    if (p.module === "contracts" && p.kind === "contract_loan") {
      const apay = Number(t["apay"] ?? 0);
      due = Math.max(due, apay);
    }
    out.push({ position: p, kind: p.module === "banking" ? String(t["loan"] ?? p.kind) : p.kind, module: p.module, owed, rateBp: rate, dueNextQuarter: due });
  }
  for (const id of Object.keys(state.bonds.issues)) {
    const b = state.bonds.issues[id]!;
    if (b.issuer !== seat || b.status !== "active") continue;
    const face = b.faceCents * b.unitsOutstanding;
    out.push({ position: null, kind: "bond", module: b.module, owed: face, rateBp: b.couponBp, dueNextQuarter: (face * b.couponBp) / 40000 + (b.maturityQuarter <= state.clock.quarter + 1 ? face : 0) });
  }
  return out;
}

export function landTaxBpOf(state: Readonly<GameState>): number {
  const p = state.modules.politics as { landTaxBp?: number } | undefined;
  return p?.landTaxBp ?? 100;
}

/**
 * `vstate` is the table as the seat may see it (mask.ts); the other seats' net worth is read from
 * it (without their undiscovered Harbourmaster loans or private handshakes; under edition 3 their
 * cash only as its band).
 */
export function buildView(engine: Engine, state: Readonly<GameState>, seat: SeatId, brain: Brain, vstate: Readonly<GameState> = state): SeatView {
  const pers = brain.personality;
  const active = state.seats.filter((s) => s.status === "active");
  const n = active.length;
  const quarter = state.clock.quarter;
  const horizon = Math.max(1, brain.difficulty.horizonQuarters);
  const cash = seatCash(state, seat);
  const g = state as GameState;
  const netWorthBySeat: Partial<Record<SeatId, number>> = {};
  const others = vstate as GameState;
  for (const s of active) netWorthBySeat[s.id] = engine.netWorth(s.id === seat ? g : others, s.id);
  const netWorth = netWorthBySeat[seat] ?? engine.netWorth(g, seat);
  const baseBp = state.modules.macro?.baseBp ?? 400;
  const debts = seatDebts(state, seat, baseBp);
  const debt = debts.reduce((a, d) => a + d.owed, 0);
  const assets = netWorth + debt;
  const leverage = debt <= 0 ? 0 : assets <= 0 ? 1 : Math.min(1, debt / assets);
  const belief = seatPhaseBelief(state, seat, brain.difficulty);
  const rentMult = expectedRentMult(belief);
  const landTaxBp = landTaxBpOf(state);
  let landTax = 0;
  for (const l of state.lots) if (l.owner === seat) landTax += (assessedValue(state, l.square) * landTaxBp) / 10000;
  const obligations = debts.reduce((a, d) => a + d.dueNextQuarter, 0) + landTax;

  let worst = 0;
  for (const l of state.lots) {
    if (!l.owner || l.owner === seat || l.owner === "EXCHEQUER") continue;
    if (!state.seats.some((s) => s.id === l.owner)) continue;
    const r = rentOf(state, l.square, l.owner as SeatId, rentMult);
    if (r > worst) worst = r;
  }
  const buffer = Math.max(5000, obligations * pers.bufferQuarters + (worst * pers.rentReserveBp) / 10000);

  let equity = 0;
  const book = state.shares.holdings[seat] ?? {};
  for (const t of Object.keys(book)) if ((book[t] ?? 0) > 0) equity += (book[t] ?? 0) * refPriceCents(state, t);

  let leader: SeatId | null = null;
  let top: SeatId | null = null;
  for (const s of active) {
    const v = netWorthBySeat[s.id]!;
    if (top === null || v > netWorthBySeat[top]!) top = s.id;
    if (s.id !== seat && v > netWorth && (leader === null || v > netWorthBySeat[leader]!)) leader = s.id;
  }
  const pol = state.modules.politics as { seats?: Record<string, { reputation: number; scandal: number }> } | undefined;
  const sp = pol?.seats?.[seat];
  let rating: Rating = "BBB";
  try {
    if (state.modules.banking?.credit) rating = currentRating(state, seat);
  } catch {
    rating = "BBB";
  }
  return {
    seat,
    n,
    quarter,
    horizon,
    cash,
    netWorth,
    debts,
    debt,
    assets,
    leverage,
    obligations,
    buffer,
    freeCash: cash - buffer,
    belief,
    rentMult,
    landingRate: (0.4 * Math.max(1, n - 1)) / Math.max(1, n),
    rating,
    reputation: sp?.reputation ?? 50,
    scandal: sp?.scandal ?? 0,
    baseBp,
    landTaxBp,
    equity,
    netWorthBySeat,
    leader,
    top,
    worstRivalRent: worst,
  };
}

/** Streets of each ward the seat owns, and who blocks it. */
export function wardProgress(state: Readonly<GameState>, seat: SeatId, ward: number): { mine: number; total: number; others: Set<string>; unowned: number } {
  const w = WARDS[ward - 1]!;
  let mine = 0;
  let unowned = 0;
  const others = new Set<string>();
  for (const sq of w.streets) {
    const o = state.lots[sq]!.owner;
    if (o === seat) mine += 1;
    else if (o === null) unowned += 1;
    else others.add(o);
  }
  return { mine, total: w.streets.length, others, unowned };
}
