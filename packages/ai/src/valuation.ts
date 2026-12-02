/**
 * Valuations the AI uses to score actions, in cents (florin-equivalents):
 * deeds and buildings (ECONOMY_MATH §10.2 expected yields), the §3.4 auction
 * valuation, shares (ECONOMY_MATH §8.3 P/E from rates, under the AI's own
 * phase belief) and council motions.
 */
import { expectation } from "./belief";
import {
  BOARD,
  TRAM_SQUARES,
  WARDS,
  assessedValue,
  charterHolder,
  companyOf,
  franchiseHolder,
  mayoralty,
  netCashPerShare,
  peCyclical,
  WARD_LEVY_BP,
  peUtility,
  phaseParams,
  refPriceCents,
  trailingEps,
  type GameState,
  type MotionSpec,
  type SeatId,
} from "./engine";
import type { Personality } from "./types";
import { lviOf, rentOf, wardProgress, type SeatView } from "./view";

/** The share of a street's rent its landlord keeps (edition 3: the ward levy goes to the ward's company). */
export function landlordShare(state: Readonly<GameState>, sq: number): number {
  return mayoralty(state.config) && BOARD[sq]!.kind === "street" ? 1 - WARD_LEVY_BP / 10000 : 1;
}

/** Expected rent income per quarter for `owner` on `sq` (hypothetical charter / extra tram), net of the ward levy. */
export function incomePerQuarter(state: Readonly<GameState>, v: SeatView, sq: number, owner: SeatId, opts: { chartered?: boolean; extraTrams?: number } = {}): number {
  const s = BOARD[sq]!;
  if (s.kind === "utility") return 2800 * v.landingRate + 4000; // landing fees + ≈ƒ40 royalty net of upkeep
  return rentOf(state, sq, owner, v.rentMult, opts) * v.landingRate * landlordShare(state, sq);
}

/** Value of the option to develop a ward (≈30% of its list prices, scaled by the time left to use it). */
export function buildOptionValue(ward: number, horizon: number): number {
  const w = WARDS[ward - 1]!;
  const list = w.streets.reduce((a, sq) => a + (BOARD[sq] as { price: number }).price, 0);
  return 0.3 * list * Math.min(1, horizon / 6);
}

/** Builds per quarter a new charter holder adds beyond what its cash pays for at once (as a share of the ward's streets). */
const BUILD_PACE = 1;

/**
 * The extra rent a ward pays `owner` once it holds the whole ward (the charter) and develops it:
 * Σ over the horizon and the ward's streets of (expected rent per landing − what the owner's own
 * lots there earn per landing now), in cents per unit landing rate. Multiply by a landing rate
 * to get money: one rival's rate (`landingRate ÷ (n − 1)`) for what that rival pays,
 * `landingRate` for what the holder collects from the table.
 *
 * Development model: the holder builds evenly towards the ward's zoning cap. It starts with as
 * many builds as `ownerCash` (after the deal) pays for and adds BUILD_PACE × streets builds a
 * quarter from income and credit. Rent is counted at the middle of each quarter.
 */
export function charterRentGain(state: Readonly<GameState>, v: SeatView, ward: number, owner: SeatId, ownerCash: number): number {
  const w = WARDS[ward - 1]!;
  const streets = w.streets;
  const S = streets.length;
  const cap = zoningCapOf(state, ward);
  const start = streets.reduce((a, sq) => a + Math.min(cap, state.lots[sq]!.level), 0);
  const max = S * cap;
  // What the owner's own lots in the ward already pay it now.
  const now = streets.reduce((a, sq) => a + (state.lots[sq]!.owner === owner ? rentOf(state, sq, owner, v.rentMult) : 0), 0);
  const order = [...streets].sort((a, b) => (BOARD[b] as { baseRent: number }).baseRent - (BOARD[a] as { baseRent: number }).baseRent || a - b);
  const builds0 = Math.floor(Math.max(0, ownerCash) / w.buildCost);
  let gain = 0;
  for (let q = 0; q < v.horizon; q++) {
    const k = Math.min(max, start + builds0 + Math.floor(BUILD_PACE * S * (q + 0.5)));
    const base = Math.floor(k / S);
    const extra = k - base * S;
    let rent = 0;
    // Even building: the `extra` dearest streets carry one level more.
    order.forEach((sq, i) => (rent += rentOf(state, sq, owner, v.rentMult, { level: Math.min(4, base + (i < extra ? 1 : 0)) as 0, chartered: true })));
    gain += rent - now;
  }
  return Math.max(0, gain);
}

export interface DeedScore {
  nw: number;
  charter: number;
  block: number;
  completes: boolean;
}

/** What acquiring `sq` is worth to `seat`, split by feature (cents over the horizon). */
export function deedValue(state: Readonly<GameState>, v: SeatView, seat: SeatId, sq: number, price: number): DeedScore {
  const s = BOARD[sq]!;
  const H = v.horizon;
  let charter = 0;
  let block = 0;
  let completes = false;
  let income: number;
  if (s.kind === "street") {
    const p = wardProgress(state, seat, s.ward);
    completes = p.mine + 1 === p.total;
    income = incomePerQuarter(state, v, sq, seat, { chartered: completes });
    if (completes) {
      // The charter doubles the rent of the lots already held and opens building.
      for (const o of WARDS[s.ward - 1]!.streets) if (o !== sq && state.lots[o]!.owner === seat) charter += rentOf(state, o, seat, v.rentMult, { chartered: true, level: 0 }) * 0.5 * v.landingRate * H;
      charter += buildOptionValue(s.ward, H);
    } else if (p.others.size === 0) {
      const k = (p.mine + 1) / p.total;
      charter += buildOptionValue(s.ward, H) * k * k * 0.5;
    }
    // Blocking: every other street of the ward belongs to one rival.
    if (p.mine === 0 && p.unowned === 1 && p.others.size === 1) {
      const rival = [...p.others][0]!;
      const isLeader = rival === v.leader || rival === v.top;
      block += buildOptionValue(s.ward, H) * (isLeader ? 1 : 0.5);
    }
  } else if (s.kind === "tram") {
    const mine = TRAM_SQUARES.filter((t) => state.lots[t]!.owner === seat).length;
    income = incomePerQuarter(state, v, sq, seat, { extraTrams: 1 });
    // Each extra line doubles the fee on the lines already held.
    income += mine * (rentOf(state, sq, seat, v.rentMult, { extraTrams: 1 }) / 2) * v.landingRate;
  } else income = incomePerQuarter(state, v, sq, seat);
  const lvi = lviOf(state, sq);
  const nw = income * H + price * (lvi - 1) - ((price * lvi * v.landTaxBp) / 10000) * H;
  return { nw, charter, block, completes };
}

/**
 * The §3.4 valuation: V = list × LVI × 1.6 (completes a charter) × 1.3 (blocks a
 * rival's charter) × personalityMult × min(1, cash ÷ (3 × list)); the AI stops at
 * min(V, 60% of cash). `value` replaces list for developed lots (list + build spend).
 */
export function auctionLimit(state: Readonly<GameState>, seat: SeatId, sq: number, p: Personality, cash: number): number {
  if (cash <= 0) return 0;
  const s = BOARD[sq]!;
  if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") return 0;
  const list = s.price;
  const value = list + state.lots[sq]!.buildSpend;
  let mult = 1;
  let lvi = 1;
  if (s.kind === "street") {
    lvi = lviOf(state, sq);
    const owners = WARDS[s.ward - 1]!.streets.filter((x) => x !== sq).map((x) => state.lots[x]!.owner);
    const o0 = owners[0] ?? null;
    const allSame = o0 !== null && owners.every((o) => o === o0);
    if (allSame && o0 === seat) mult *= 1.6;
    else if (allSame && o0 !== seat) mult *= 1.3;
  }
  const pm = p.bidMult * (s.kind === "utility" ? p.utilityBidMult : 1);
  const V = value * lvi * mult * pm * Math.min(1, cash / (3 * list));
  return Math.max(0, Math.floor(Math.min(V, 0.6 * cash) / 100)) * 100;
}

// ------------------------------------------------------------------ Shares

export interface StockView {
  ticker: string;
  ref: number;
  /** Fair value under the seat's phase belief (ECONOMY_MATH §8.3: P/E from rates). */
  fair: number;
  /** fair ÷ ref − 1. */
  gap: number;
  /** P_ref change since the quarter opened. */
  momentum: number;
  utility: boolean;
}

export function stockView(state: Readonly<GameState>, v: SeatView, ticker: string): StockView | null {
  const c = companyOf(state, ticker);
  if (!c || c.municipalised) return null;
  const ref = refPriceCents(state, ticker);
  if (ref <= 0) return null;
  const eps = trailingEps(state, c);
  const utility = c.model === "utility";
  // Edition 3: the cyclical P/E is held in its 7–16 band and the company's spare cash counts.
  const e3 = mayoralty(state.config);
  const pe = utility ? peUtility(v.baseBp) : expectation(v.belief, (ph) => peCyclical(v.baseBp, ph, e3));
  const fair = Math.max(e3 ? 35 : 100, 4 * eps * pe + (e3 ? netCashPerShare(state, ticker) : 0));
  const gap = Math.max(-0.6, Math.min(1.5, fair / ref - 1));
  const open = c.quarterOpenE4 / 1e4;
  const momentum = open > 0 ? ref / open - 1 : 0;
  return { ticker, ref, fair, gap, momentum, utility };
}

/** Per-quarter equity volatility under the belief (for the risk feature). */
export function equitySigma(v: SeatView): number {
  return expectation(v.belief, (ph) => phaseParams(ph).sigmaBp / 10000);
}

// ------------------------------------------------------------------ Council motions

export function lotsInWard(state: Readonly<GameState>, seat: SeatId, ward: number): number[] {
  return WARDS[ward - 1]!.streets.filter((sq) => state.lots[sq]!.owner === seat);
}

/** The ward's zoning cap now (board cap + variances carried, at most a Tower). */
export function zoningCapOf(state: Readonly<GameState>, ward: number): number {
  const zv = (state.modules.politics as { zoningVariances?: number[] } | undefined)?.zoningVariances?.[ward - 1] ?? 0;
  return Math.min(4, WARDS[ward - 1]!.zoningCap + zv);
}

/**
 * What one more zoning level is worth to the ward's charter holder: the extra rent of building
 * every street one level higher over the horizon. Small while the ward is still below its cap
 * (the variance does not bind yet); nothing once it is already zoned for Towers.
 */
function varianceGain(state: Readonly<GameState>, v: SeatView, seat: SeatId, ward: number): number {
  const cap = zoningCapOf(state, ward);
  if (cap >= 4) return 0;
  const streets = WARDS[ward - 1]!.streets;
  const minLevel = Math.min(...streets.map((sq) => state.lots[sq]!.level));
  if (minLevel < cap) return 3000;
  const H = Math.max(0, v.horizon - 0.5);
  let gain = 0;
  for (const sq of streets) {
    const lvl = state.lots[sq]!.level;
    const before = rentOf(state, sq, seat, v.rentMult, { level: lvl as 0, chartered: true });
    const after = rentOf(state, sq, seat, v.rentMult, { level: Math.min(4, lvl + 1) as 0, chartered: true });
    gain += (after - before) * v.landingRate * H;
  }
  return gain;
}

/** A motion's direct value to `seat` over the horizon (cents; positive = good for that seat). */
export function motionSelfImpact(state: Readonly<GameState>, v: SeatView, seat: SeatId, spec: MotionSpec): number {
  const H = v.horizon;
  const holds = (t: string | null) => (t ? (state.shares.holdings[seat]?.[t] ?? 0) * refPriceCents(state, t) : 0);
  const operatorOf = (u: string): string | null => (u === "waterworks" ? "PWW" : u === "gasLight" ? "GLC" : null);
  const holder = (u: string) => franchiseHolder(state, u as never) === seat;
  switch (spec.kind) {
    case "zoningVariance":
      return charterHolder(state, spec.ward) === seat ? varianceGain(state, v, seat, spec.ward) : 0;
    case "landTax": {
      let assessed = 0;
      for (const l of state.lots) if (l.owner === seat) assessed += assessedValue(state, l.square);
      return (-(spec.rateBp - v.landTaxBp) / 10000) * assessed * H;
    }
    case "rateCase":
    case "inflationAward": {
      const bp = spec.kind === "rateCase" ? spec.changeBp : 250;
      return (holder(spec.utility) ? (bp / 10000) * 6000 * H : 0) + holds(operatorOf(spec.utility)) * (bp / 10000) * 0.6;
    }
    case "rateCut":
      return -((holder(spec.utility) ? (spec.cutBp / 10000) * 6000 * H : 0) + holds(operatorOf(spec.utility)) * (spec.cutBp / 10000) * 0.6);
    case "rateFreeze":
      return -((holder(spec.utility) ? 1500 : 0) + holds(operatorOf(spec.utility)) * 0.03);
    case "windfallLevy":
      return -holds(operatorOf(spec.utility)) * (spec.levyBp / 10000) * 0.3;
    case "municipalisation":
      return -((holder(spec.utility) ? 30000 : 0) + holds(operatorOf(spec.utility)) * (1 - spec.priceBp / 10000));
    case "franchiseExtension":
      return (holder(spec.utility) ? 1500 * H : 0) + holds(operatorOf(spec.utility)) * 0.1;
    case "franchiseRenewal":
      return holder(spec.utility) ? 30000 : 0;
    case "franchiseRevocation":
      return holder(spec.utility) ? -50000 : 0;
    case "infrastructure":
      return spec.ward ? lotsInWard(state, seat, spec.ward).length * 5000 : 0;
    case "rentControl": {
      let r = 0;
      for (const sq of lotsInWard(state, seat, spec.ward)) r += incomePerQuarter(state, v, sq, seat);
      return -0.25 * r * H;
    }
    case "compulsoryPurchase": {
      if (state.lots[spec.square]?.owner !== seat) return 0;
      return -(assessedValue(state, spec.square) * 0.3 + incomePerQuarter(state, v, spec.square, seat) * H);
    }
    case "investigation":
      return spec.target === seat ? -40000 : 0;
    case "capitalGains":
      return -0.05 * (seat === v.seat ? v.equity : 0);
    case "liquorLicense":
      return lotsInWard(state, seat, spec.ward).length * 4000;
    case "policeBudget": {
      const n = state.lots.filter((l) => l.owner === seat).length;
      return spec.direction * n * 300;
    }
    default:
      return 0;
  }
}

/** Value of a motion to `v.seat`: its own stake, plus `blockLeader` × the harm it does the leader. */
export function motionValue(state: Readonly<GameState>, v: SeatView, spec: MotionSpec, blockLeader: number): number {
  let val = motionSelfImpact(state, v, v.seat, spec);
  const leader = v.leader;
  if (leader && blockLeader > 0) val -= blockLeader * motionSelfImpact(state, v, leader, spec);
  return val;
}
