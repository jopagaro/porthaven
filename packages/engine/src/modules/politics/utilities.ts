/**
 * Utilities politics (GAME_DESIGN §10.2–10.5; ECONOMY_MATH §8.11, §10.3): the tariff
 * multiplier T, usage, royalty, upkeep and outages, tenders, municipalisation, and the
 * regulated operating-company model used for fair value and T_expected.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { nextFloat } from "../../math/rng";
import { DEV_LEVELS, UTILITIES, UTILITY_PRICE, type UtilityId } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import { setLotOwner, shareholders, transferShares, isListed } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import { readBaseRateBp, readPhase } from "./bridge";
import {
  CLASS_ACTION_CAP,
  CLASS_ACTION_PER_BUILDING,
  CORPORATE_TAX_BP,
  FRANCHISE_COMPENSATION_BP,
  GAS_WINTER_TARIFF_BP,
  INFLATION_AWARD_BP,
  MOOD_OUTAGE,
  MOOD_PER_10PCT_RISE,
  OUTAGE_CHANCE_PER_SKIP,
  OUTAGE_GAS_WINTER,
  OUTAGE_SCANDAL,
  POLITICS_STREAM,
  REGULATED,
  ROYALTY_BP,
  T_ONE_BP,
  TELEPHONE_MARCH_OF_PROGRESS,
  UPKEEP_BP,
  UPKEEP_MIN,
  USAGE_BASE,
  USAGE_PER_B,
  UTIL_ERP,
  UTIL_G,
  UTIL_PE_FLOOR,
} from "./constants";
import { blocDisposition, pPass } from "./council";
import { addScandal } from "./reputation";
import type { Motion } from "./state";
import { franchiseHolder, isSeat, nextRound, pol, polR, UTILITY_IDS, UTILITY_SQUARE, type RO } from "./util";
import { notice, present, safeDispatch, sendEffect } from "./outbound";
export { newUtilityPolitics } from "./util";

type S = Readonly<GameState>;

export const CITY = "EXCHEQUER";

export function utilityInfo(id: UtilityId) {
  return UTILITIES.find((u) => u.id === id)!;
}

export function isUtilityId(x: unknown): x is UtilityId {
  return typeof x === "string" && (UTILITY_IDS as readonly string[]).includes(x);
}

/** The holder who pays upkeep and earns the royalty: a real account holder, not the city. */
export function payingHolder(state: S, id: UtilityId): string | null {
  const h = franchiseHolder(state, id);
  if (!h || h === CITY) return null;
  return state.ledger.cash[h] !== undefined ? h : null;
}

// ------------------------------------------------------------------ Tariffs

/** The political tariff multiplier T in force, bp (10000 = 1.00). */
export function tariffBp(state: S, id: UtilityId): number {
  const u = polR(state).utilities[id];
  if (u.nextTBp !== null && u.nextFromQuarter !== null && state.clock.quarter >= u.nextFromQuarter) return u.nextTBp;
  return u.tBp;
}

/** T after every change already voted (including one taking effect next quarter). */
export function latestTariffBp(state: S, id: UtilityId): number {
  const u = polR(state).utilities[id];
  return u.nextTBp ?? u.tBp;
}

/** Base tariff per usage unit (T = 1), cents: Telephone +ƒ0.25 a year; Gas ×1.5 in Q4. Float cents. */
export function baseTariffCents(state: S, id: UtilityId, quarterOfYear = state.clock.quarterOfYear): number {
  let c = utilityInfo(id).baseTariff;
  if (id === "telephone") c += TELEPHONE_MARCH_OF_PROGRESS * (state.clock.year - 1);
  if (id === "gasLight" && quarterOfYear === 4) c = (c * GAS_WINTER_TARIFF_BP) / 10000;
  return c;
}

/** Tariff per unit = base × T (float cents). */
export function tariffCents(state: S, id: UtilityId, quarterOfYear = state.clock.quarterOfYear): number {
  return (baseTariffCents(state, id, quarterOfYear) * tariffBp(state, id)) / T_ONE_BP;
}

/** The city's weighted building count B (Terrace 1, Tenement 2, Block 4, Tower 6). */
export function weightedBuildings(state: S): number {
  let b = 0;
  for (const l of state.lots) b += DEV_LEVELS[l.level]!.usageWeight;
  return b;
}

/** Usage U = (100 + 0.8 B) × (1 + franchise extensions). */
export function usageUnits(state: S, id: UtilityId): number {
  const u = polR(state).utilities[id];
  return ((USAGE_BASE + USAGE_PER_B * weightedBuildings(state)) * (10000 + u.usageBonusBp)) / 10000;
}

/** Usage revenue Rv = tariff × T × U per quarter, cents (0 if the utility is not built). */
export function usageRevenueCents(state: S, id: UtilityId): Cents {
  if (!polR(state).utilities[id].built) return 0;
  return roundHalfEven(tariffCents(state, id) * usageUnits(state, id));
}

/** Franchise holder's royalty = 20% of Rv. */
export function royaltyCents(state: S, id: UtilityId): Cents {
  return roundHalfEven((usageRevenueCents(state, id) * ROYALTY_BP) / 10000);
}

/**
 * The royalty the holder actually receives: the property ledger's last royalty when the
 * property module publishes it (it pays the royalty, mortgage rule included), else 20% of Rv.
 */
export function holderRoyaltyCents(state: S, id: UtilityId): Cents {
  const prop = state.modules.property as unknown as Record<string, unknown> | undefined;
  const us = prop && typeof prop === "object" ? (prop["utilities"] as Record<string, unknown> | undefined) : undefined;
  const u = us && typeof us === "object" ? (us[id] as Record<string, unknown> | undefined) : undefined;
  const r = u && typeof u === "object" ? u["lastRoyalty"] : undefined;
  if (typeof r === "number" && Number.isSafeInteger(r) && r >= 0) return r;
  return royaltyCents(state, id);
}

/** Upkeep = 25% of the holder's royalty, minimum ƒ10. */
export function upkeepCents(state: S, id: UtilityId): Cents {
  return Math.max(UPKEEP_MIN, roundHalfEven((holderRoyaltyCents(state, id) * UPKEEP_BP) / 10000));
}

/**
 * Landing fee = dice total × 4 × tariff × T (ECONOMY_MATH §10.3), × (1 + 0.5 × other
 * utilities owned by the same holder) per GAME_DESIGN §10.1.
 */
export function landingFeeCents(state: S, id: UtilityId, diceTotal: number, otherUtilitiesOwned = 0): Cents {
  return roundHalfEven(diceTotal * 4 * tariffCents(state, id) * (1 + 0.5 * otherUtilitiesOwned));
}

/** Windfall levy in force on a utility's operator, bp. */
export function windfallLevyBp(state: S, id: UtilityId): number {
  const u = polR(state).utilities[id];
  return state.clock.quarter < u.levyUntil ? u.levyBp : 0;
}

export function rateFrozen(state: S, id: UtilityId): boolean {
  return state.clock.quarter < polR(state).utilities[id].freezeUntil;
}

/** Outage chance at the next utilities step: 15% × consecutive skipped quarters (+5% for Gas in Q4). */
export function outageChance(state: S, id: UtilityId, quarterOfYear?: number): number {
  const u = polR(state).utilities[id];
  if (u.skipped <= 0) return 0;
  const qoy = quarterOfYear ?? state.clock.quarterOfYear;
  return Math.min(1, OUTAGE_CHANCE_PER_SKIP * u.skipped + (id === "gasLight" && qoy === 4 ? OUTAGE_GAS_WINTER : 0));
}

// ------------------------------------------------------------------ Regulated operating companies (§8.11)

export function regulatedFor(tickerOrUtility: string) {
  return REGULATED.find((r) => r.ticker === tickerOrUtility || r.utility === tickerOrUtility) ?? null;
}

/** demandUtil(phase) ∈ [0.97, 1.03]: people heat homes in a bust. */
export function demandUtil(phase: string): number {
  switch (phase) {
    case "bust":
      return 1.03;
    case "contraction":
      return 1.02;
    case "recovery":
      return 1.01;
    case "boom":
      return 0.98;
    case "overheating":
      return 0.97;
    default:
      return 1.0;
  }
}

export interface UtilityModelInput {
  tBp: number;
  /** City weighted building count. */
  B: number;
  usageBonusBp: number;
  levyBp: number;
  demand: number;
  winter: boolean;
}

/** Quarterly earnings E (florins) of a regulated operator (ECONOMY_MATH §8.11). */
export function regulatedEarningsFlorins(ticker: string, x: UtilityModelInput): number {
  const r = regulatedFor(ticker);
  if (!r) return 0;
  const U = ((USAGE_BASE + USAGE_PER_B * x.B) * (10000 + x.usageBonusBp)) / 10000;
  const isGas = r.utility === "gasLight";
  let revenue = (x.tBp / T_ONE_BP) * r.k * U * x.demand;
  let costs = r.F + r.v * r.k * U;
  if (isGas && x.winter) {
    revenue *= 1.5;
    costs *= 1.2;
  }
  const ebt = revenue - costs;
  // Corporate tax (20% × max(0, EBT), ECONOMY_MATH §8.1) and the windfall levy fall on
  // profits only: a loss is not shrunk by a tax credit.
  if (ebt <= 0) return ebt;
  return ebt * (1 - CORPORATE_TAX_BP / 10000 - x.levyBp / 10000);
}

/** PE_util = 1 / max(4%, b + 3.5% − 1%). */
export function utilityPE(baseRateBp: number): number {
  return 1 / Math.max(UTIL_PE_FLOOR, baseRateBp / 10000 + UTIL_ERP - UTIL_G);
}

/**
 * Fair value per share (florins) = max(ƒ1, 4 × EPS × PE_util), using the calibrated
 * ordinary-quarter EPS (the calibration that makes PWW ƒ60 and GLC ƒ55 at the start).
 */
export function regulatedFairValueFlorins(ticker: string, x: Omit<UtilityModelInput, "winter">, baseRateBp: number, shares = 500): number {
  const e = regulatedEarningsFlorins(ticker, { ...x, winter: false });
  return Math.max(1, ((4 * e) / shares) * utilityPE(baseRateBp));
}

/** Fair value per share of a regulated operator in the current state, cents (at T in force, or a given T). */
export function utilityFairValueCents(state: S, ticker: string, tBpOverride?: number): Cents {
  const r = regulatedFor(ticker);
  if (!r) return 0;
  const u = polR(state).utilities[r.utility];
  const fv = regulatedFairValueFlorins(
    r.ticker,
    {
      tBp: tBpOverride ?? tariffBp(state, r.utility),
      B: weightedBuildings(state),
      usageBonusBp: u.usageBonusBp,
      levyBp: windfallLevyBp(state, r.utility),
      demand: demandUtil(readPhase(state)),
    },
    readBaseRateBp(state),
    state.shares.outstanding[r.ticker] ?? 500,
  );
  return roundHalfEven(fv * 100);
}

/** Change in T (as a fraction) a motion would make if passed, or 0. */
export function tariffDelta(m: RO<Motion>, id: UtilityId): number {
  const s = m.spec;
  if (!("utility" in s) || s.utility !== id) return 0;
  switch (s.kind) {
    case "rateCase":
      return s.changeBp / 10000;
    case "inflationAward":
      return INFLATION_AWARD_BP / 10000;
    case "rateCut":
      return -s.cutBp / 10000;
    default:
      return 0;
  }
}

/** T_expected = T × Π over pending motions (1 + Δ_m × P_pass(m)) (ECONOMY_MATH §8.11), as a multiplier (float). */
export function expectedTariff(state: S, id: UtilityId): number {
  let t = latestTariffBp(state, id) / T_ONE_BP;
  for (const m of polR(state).agenda) {
    const d = tariffDelta(m, id);
    if (d !== 0) t *= 1 + d * pPass(state, m);
  }
  return t;
}

export function isMunicipalised(state: S, ticker: string): boolean {
  const r = regulatedFor(ticker);
  return r ? polR(state).utilities[r.utility].municipalised : false;
}

// ------------------------------------------------------------------ Mutations

/** Track changes of hands: a new holder starts a new franchise term. */
export function syncHolders(state: GameState): void {
  for (const id of UTILITY_IDS) {
    const u = pol(state).utilities[id];
    const h = franchiseHolder(state, id);
    if (h === u.holder) continue;
    u.holder = h;
    u.termStart = h && h !== CITY ? state.clock.quarter : null;
    u.outagesThisTerm = 0;
    u.rateRiseBpThisTerm = 0;
    u.promisedCapBp = null;
    u.compBasisCents = null;
    u.skipped = 0;
    u.skippedLast = false;
    u.skipUpkeep = false;
  }
}

/** Set T (taking effect from next quarter), with mood, record and cap-breach effects. */
export function changeTariff(state: GameState, ctx: ModuleContext, id: UtilityId, newBp: number, reason: string): void {
  const u = pol(state).utilities[id];
  const from = latestTariffBp(state, id);
  const to = Math.max(1000, roundHalfEven(newBp));
  if (to === from) return;
  const fromQuarter = state.turn.phase === "quarterEnd" ? state.clock.quarter + 1 : state.clock.quarter + 1;
  u.nextTBp = to;
  u.nextFromQuarter = fromQuarter;
  ctx.emit({ type: "politics/tariffChanged", utility: id, fromBp: from, toBp: to, fromQuarter });
  const r = regulatedFor(id);
  if (r) {
    const multMilli = roundHalfEven(to / 10);
    sendEffect(state, ctx, "tariff", { ticker: r.ticker, multMilli }, [{ type: "bourse/tariff", ticker: r.ticker, multMilli }]);
    pol(state).expectedPushed[r.ticker] = null;
  }
  if (to > from) {
    const riseBp = roundHalfEven(((to - from) * 10000) / from);
    u.rateRiseBpThisTerm += riseBp;
    moodChange(state, ctx, roundHalfEven((MOOD_PER_10PCT_RISE * riseBp) / 1000), `${reason}: rate rise`);
    const h = franchiseHolder(state, id);
    if (u.promisedCapBp !== null && to > u.promisedCapBp && h)
      ctx.emit({ type: "politics/tariffCapBreached", utility: id, holder: h, capBp: u.promisedCapBp, newBp: to });
  }
}

/** Apply scheduled tariff changes that are now in force. */
export function materialiseTariffs(state: GameState): void {
  for (const id of UTILITY_IDS) {
    const u = pol(state).utilities[id];
    if (u.nextTBp !== null && u.nextFromQuarter !== null && state.clock.quarter >= u.nextFromQuarter) {
      u.tBp = u.nextTBp;
      u.nextTBp = null;
      u.nextFromQuarter = null;
    }
  }
}

export function moodChange(state: GameState, ctx: ModuleContext, delta: number, reason: string): void {
  if (!Number.isFinite(delta) || delta === 0) return;
  const p = pol(state);
  const before = p.mood;
  p.mood = Math.max(0, Math.min(100, before + Math.trunc(delta)));
  if (p.mood !== before) ctx.emit({ type: "politics/moodChanged", mood: p.mood, delta: p.mood - before, reason });
}

/** An outage (§10.3). */
export function outage(state: GameState, ctx: ModuleContext, id: UtilityId): void {
  const u = pol(state).utilities[id];
  const holder = payingHolder(state, id);
  u.outagesThisTerm += 1;
  u.lastOutageQuarter = state.clock.quarter;
  pol(state).outageRound = nextRound(state);
  moodChange(state, ctx, MOOD_OUTAGE, `${utilityInfo(id).name} outage`);
  const op = utilityInfo(id).operator;
  if (op) sendEffect(state, ctx, "priceShock", { ticker: op, pctBp: -1000 }, [{ type: "bourse/shock", ticker: op, bp: -1000, target: "price" }]);
  sendEffect(state, ctx, "outage", { utility: id }, [{ type: "events/reportOutage", ward: null, utility: id }]);
  let classAction = 0;
  if (holder) {
    let buildings = 0;
    for (const l of state.lots) if (l.level > 0) buildings++;
    classAction = Math.min(CLASS_ACTION_CAP, buildings * CLASS_ACTION_PER_BUILDING);
    if (classAction > 0) {
      ctx.transfer(holder, "ECONOMY", classAction, "politics:classAction", { allowNegative: true, ref: id });
      notice(state, ctx, "classAction", { seat: holder, cents: classAction }, true);
    }
    if (isSeat(holder)) addScandal(state, ctx, holder, OUTAGE_SCANDAL, `${utilityInfo(id).name} outage`);
  }
  if (id === "waterworks" && u.skipped >= 2)
    notice(state, ctx, "typhoidScare", { utility: id }, false);
  ctx.emit({ type: "politics/outage", utility: id, holder, classActionCents: classAction });
}

/** Property's own upkeep book for a utility, when the property module runs it (payUpkeep / skippedQuarters). */
export function propertyUpkeep(state: S, id: UtilityId): { payUpkeep: boolean; skippedQuarters: number | null } | null {
  const p = state.modules.property as unknown as Record<string, unknown> | undefined;
  const us = p && typeof p === "object" ? (p["utilities"] as Record<string, unknown> | undefined) : undefined;
  const u = us && typeof us === "object" ? (us[id] as Record<string, unknown> | undefined) : undefined;
  if (!u || typeof u !== "object" || typeof u["payUpkeep"] !== "boolean") return null;
  const sk = u["skippedQuarters"];
  return { payUpkeep: u["payUpkeep"] as boolean, skippedQuarters: typeof sk === "number" && Number.isInteger(sk) ? sk : null };
}

/**
 * The §3.6 step 3 work for politics: the outage roll (on the skips so far), then this
 * quarter's upkeep. When the property module runs upkeep (it pays before politics in
 * registry order), politics only mirrors its skip count; otherwise politics charges it.
 */
export function runUtilitiesStep(state: GameState, ctx: ModuleContext): void {
  syncHolders(state);
  const rng = ctx.rng(POLITICS_STREAM);
  for (const id of UTILITY_IDS) {
    const u = pol(state).utilities[id];
    if (!u.built) continue;
    const holder = payingHolder(state, id);
    if (!holder) {
      u.skipped = 0;
      u.skippedLast = false;
      continue;
    }
    const chance = outageChance(state, id, state.clock.quarterOfYear);
    if (chance > 0 && nextFloat(rng) < chance) outage(state, ctx, id);

    const cost = upkeepCents(state, id);
    const prop = propertyUpkeep(state, id);
    let paid: boolean;
    let charged = 0;
    if (prop) {
      paid = prop.skippedQuarters !== null ? prop.skippedQuarters === 0 : prop.payUpkeep;
      u.skipped = prop.skippedQuarters ?? (paid ? 0 : u.skipped + 1);
    } else {
      paid = !u.skipUpkeep && (state.ledger.cash[holder] ?? 0) >= cost;
      if (paid) {
        ctx.transfer(holder, "ECONOMY", cost, "politics:utilityUpkeep", { ref: id });
        charged = cost;
      }
      u.skipped = paid ? 0 : u.skipped + 1;
    }
    u.skippedLast = !paid;
    if (!paid) sendEffect(state, ctx, "upkeepSkipped", { utility: id }, [{ type: "events/reportUpkeepSkipped", utility: id }]);
    ctx.emit({ type: "politics/upkeep", utility: id, holder, cents: charged, paid });
  }
}

/** Revoke a franchise: compensate the holder at 60% of list and open a tender. */
export function revokeFranchise(state: GameState, ctx: ModuleContext, id: UtilityId, why: string): void {
  const sq = UTILITY_SQUARE[id];
  const holder = franchiseHolder(state, id);
  if (sq !== null) {
    const lot = state.lots[sq]!;
    const collateral = Object.values(state.positions).some(
      (p) => p.status === "open" && p.collateral?.kind === "lot" && p.collateral.square === sq,
    );
    if (lot.mortgaged || collateral) {
      // The franchise continues for another term rather than coming back every quarter.
      pol(state).utilities[id].termStart = state.clock.quarter + 1;
      ctx.emit({ type: "politics/revocationStayed", utility: id, why: "the franchise is pledged as security" });
      return;
    }
  }
  let comp = 0;
  if (holder && holder !== CITY && state.ledger.cash[holder] !== undefined) {
    // 60% of list price, but never more than 60% of what a tender winner paid for the
    // term (a franchise won for ƒ0 and then revoked must not create money).
    const u = pol(state).utilities[id];
    const basis = Math.min(UTILITY_PRICE, u.compBasisCents ?? (sq !== null ? UTILITY_PRICE : 0));
    comp = roundHalfEven((basis * FRANCHISE_COMPENSATION_BP) / 10000);
    ctx.transfer(CITY, holder, comp, "politics:franchiseCompensation", { ref: id });
  }
  ctx.emit({ type: "politics/franchiseRevoked", utility: id, holder, compensationCents: comp });
  openTender(state, ctx, id, holder, why);
}

export function openTender(state: GameState, ctx: ModuleContext, id: UtilityId, outgoing: string | null, _why: string): void {
  const p = pol(state);
  const sq = UTILITY_SQUARE[id];
  if (sq !== null) setLotOwner(state, sq, CITY);
  else p.utilities[id].offBoardHolder = CITY;
  syncHolders(state);
  if (!p.tenders.some((t) => t.utility === id)) p.tenders.push({ utility: id, openedQuarter: state.clock.quarter, outgoing, bids: [] });
  ctx.emit({ type: "politics/tenderOpened", utility: id });
}

/** Tender score = fee/100 − 3 × (promisedTariff − currentTariff) + the majority bloc's disposition. */
export function tenderScore(state: S, id: UtilityId, seat: SeatId, feeCents: Cents, promisedTBp: number): number {
  const base = baseTariffCents(state, id, 1) / 100; // florins per unit, ordinary quarter
  const diff = (base * (promisedTBp - latestTariffBp(state, id))) / T_ONE_BP;
  return feeCents / 100 / 100 - 3 * diff + blocDisposition(state, seat);
}

/** Close tenders opened in an earlier quarter. */
export function closeTenders(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const keep = [];
  for (const t of p.tenders) {
    if (t.openedQuarter >= state.clock.quarter) {
      keep.push(t);
      continue;
    }
    let best: (typeof t.bids)[number] | null = null;
    let bestScore = -Infinity;
    for (const b of t.bids) {
      if (!state.seats.some((s) => s.id === b.seat && s.status === "active")) continue;
      const sc = tenderScore(state, t.utility, b.seat, b.feeCents, b.promisedTBp);
      if (sc > bestScore || (sc === bestScore && best && b.feeCents > best.feeCents)) (best = b), (bestScore = sc);
    }
    for (const b of t.bids) {
      if (b === best) ctx.transfer("ESCROW", CITY, b.feeCents, "politics:tenderFee", { ref: t.utility });
      else ctx.transfer("ESCROW", b.seat, b.feeCents, "politics:tenderRefund", { ref: t.utility });
    }
    const sq = UTILITY_SQUARE[t.utility];
    const u = p.utilities[t.utility];
    if (best) {
      if (sq !== null) setLotOwner(state, sq, best.seat);
      else u.offBoardHolder = best.seat;
      syncHolders(state);
      u.promisedCapBp = best.promisedTBp;
      u.compBasisCents = best.feeCents;
      ctx.emit({ type: "politics/tenderAwarded", utility: t.utility, winner: best.seat, feeCents: best.feeCents, promisedTBp: best.promisedTBp });
    } else {
      // No bids: a board franchise returns to the city's sale list; the Power Station stays city-run and re-tenders.
      if (sq !== null) setLotOwner(state, sq, null);
      syncHolders(state);
      ctx.emit({ type: "politics/tenderAwarded", utility: t.utility, winner: null, feeCents: 0, promisedTBp: null });
      if (sq === null) keep.push({ utility: t.utility, openedQuarter: state.clock.quarter, outgoing: t.outgoing, bids: [] });
    }
  }
  p.tenders = keep;
}

/** Municipalisation: the city buys every share at priceBp of fair value, in cash. */
export function municipalise(state: GameState, ctx: ModuleContext, id: UtilityId, priceBp: number): boolean {
  const r = regulatedFor(id);
  if (!r || !isListed(state, r.ticker)) return false;
  const u = pol(state).utilities[id];
  if (u.municipalised) return false;
  // The bourse runs the buy-out itself when present (it also unwinds margin, shorts and bids).
  if (present(state, "bourse")) {
    const ok = safeDispatch(ctx, { type: "bourse/municipalise", ticker: r.ticker, fairBp: priceBp });
    notice(state, ctx, "municipalise", { ticker: r.ticker, fairBp: priceBp }, ok);
    if (ok) {
      u.municipalised = true;
      ctx.emit({ type: "politics/municipalised", utility: id, ticker: r.ticker, priceCents: 0, shares: state.shares.outstanding[r.ticker] ?? 0 });
      return true;
    }
  }
  const price = roundHalfEven((utilityFairValueCents(state, r.ticker) * priceBp) / 10000);
  let bought = 0;
  const holders = shareholders(state, r.ticker);
  for (const h of holders) {
    if (h.entity === CITY || h.qty <= 0) continue;
    transferShares(state, h.entity, CITY, r.ticker, h.qty);
    ctx.transfer(CITY, h.entity, price * h.qty, "politics:municipalisation", { ref: r.ticker });
    bought += h.qty;
  }
  // Short sellers must deliver: they buy the shares back from the city at the same price.
  for (const h of holders) {
    if (h.entity === CITY || h.qty >= 0) continue;
    transferShares(state, CITY, h.entity, r.ticker, -h.qty);
    ctx.transfer(h.entity, CITY, price * -h.qty, "politics:municipalisationCover", { allowNegative: true, ref: r.ticker });
  }
  u.municipalised = true;
  ctx.emit({ type: "politics/municipalised", utility: id, ticker: r.ticker, priceCents: price, shares: bought });
  return true;
}
