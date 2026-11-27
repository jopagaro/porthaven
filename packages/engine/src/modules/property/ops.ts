/**
 * State-changing property operations shared by actions, hooks and auctions.
 * Every money movement goes through ctx.post / ctx.transfer.
 */
import type { Cents } from "../../math/money";
import { addLotBuildSpend, closePosition, openPosition, setLotLevel, setLotMortgaged, setLotOwner, setLotUnderConstruction } from "../../core/tables";
import type { ModuleContext } from "../../core/module";
import { EngineError } from "../../core/errors";
import type { DevLevel, EntityId, GameState, Position, Posting, SeatId } from "../../core/types";
import { charterHolder, mortgageAccrued, mortgageOn, mortgageServiced, mortgageTerms, pastDebtService, positionClaim, pstate, quarterFractionPpm, streetSquare, wardState } from "./calc";
import { LVI_MAX, LVI_MIN } from "./constants";
import type { MortgageTerms } from "./calc";
import { fundMBP } from "../banking/loans";
import { isBlocked as contractsIsBlocked } from "../contracts/queries";
import { deedEncumbrance as contractsDeedEncumbrance } from "../contracts/assets";

/** Is the named module running with real state (stubs and test doubles have empty state)? */
export function modulePresent(state: GameState, name: "banking" | "politics" | "events"): boolean {
  const b = (state.modules as unknown as Record<string, unknown>)[name];
  return !!b && typeof b === "object" && Object.keys(b).length > 0;
}

function bankingPresent(state: GameState): boolean {
  return modulePresent(state, "banking");
}

/**
 * Send another module's published internal action if that module is running. A recoverable
 * rejection is swallowed (it must never abort property's own work, e.g. a quarter-end step).
 */
export function safeDispatch(ctx: ModuleContext, action: Record<string, unknown>): boolean {
  const type = String(action["type"]);
  const name = type.slice(0, type.indexOf("/")) as "banking" | "politics" | "events";
  if (!modulePresent(ctx.state, name)) return false;
  try {
    ctx.dispatch(action as never);
    return true;
  } catch (e) {
    if (e instanceof EngineError && e.code !== "DISPATCH_DEPTH" && e.code !== "INVARIANT_VIOLATION") return false;
    throw e;
  }
}

export function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x));
}

/** Seat cash, never below zero for "what can they pay" purposes. */
// ------------------------------------------------------------------ Contracts (GAME_DESIGN §13)

function contractsPresent(state: Readonly<GameState>): boolean {
  const c = (state.modules as unknown as Record<string, unknown>)["contracts"] as { contracts?: unknown } | undefined;
  return !!c && typeof c === "object" && c.contracts !== undefined;
}

/** A registered no_build / no_bid clause or a court injunction bars `seat` from this act on `sq`. */
export function contractBlocks(state: Readonly<GameState>, seat: SeatId, act: "build" | "sell" | "bid", sq: number): boolean {
  return contractsPresent(state) && contractsIsBlocked(state, seat, act, sq, null);
}

/** The deed is pledged as collateral under a contract (escrow) — a reason string, or null. */
export function contractPledge(state: Readonly<GameState>, sq: number): string | null {
  if (!contractsPresent(state)) return null;
  const r = contractsDeedEncumbrance(state, sq);
  return r !== null && r.startsWith("it is pledged under contract") ? r : null;
}

/** Tell the contracts module about rent collected (rent shares, waivers, garnishment). */
export function reportRent(ctx: ModuleContext, sq: number, payer: EntityId, owner: EntityId, cents: Cents): void {
  if (ctx.hasModule("contracts") && contractsPresent(ctx.state)) ctx.dispatch({ type: "contracts/rentCollected", square: sq, payer, owner, cents });
}

/** Tell the contracts module a seat built / bid on a square (handshake restrict breaches, injunction contempt). */
export function reportPerformed(ctx: ModuleContext, party: SeatId, act: "build" | "sell" | "bid", sq: number): void {
  if (ctx.hasModule("contracts") && contractsPresent(ctx.state)) ctx.dispatch({ type: "contracts/performed", party, act, square: sq, ticker: null });
}

export function payable(state: GameState, e: EntityId): Cents {
  return Math.max(0, state.ledger.cash[e] ?? 0);
}

/** Snapshot every ward's charter holder, to emit charterChanged after an ownership change. */
export function charterSnapshot(state: GameState): (EntityId | null)[] {
  const out: (EntityId | null)[] = [];
  for (let w = 1; w <= 8; w++) out.push(charterHolder(state, w));
  return out;
}

export function emitCharterChanges(state: GameState, ctx: ModuleContext, before: (EntityId | null)[]): void {
  for (let w = 1; w <= 8; w++) {
    const now = charterHolder(state, w);
    const was = before[w - 1] ?? null;
    if (now !== was) ctx.emit({ type: "property/charterChanged", ward: w, from: was, to: now });
  }
}

/** Change a deed holder, emitting deed and charter events. */
export function moveDeed(state: GameState, ctx: ModuleContext, sq: number, to: EntityId | null, price: Cents): void {
  const before = charterSnapshot(state);
  const from = state.lots[sq]!.owner;
  setLotOwner(state, sq, to);
  ctx.emit({ type: "property/deedTransferred", square: sq, from, to, price });
  emitCharterChanges(state, ctx, before);
}

/** Remove all development from a lot without compensation (city reclaims, disasters). */
export function clearDevelopment(state: GameState, sq: number): void {
  const p = pstate(state);
  const i = p.construction.findIndex((c) => c.square === sq);
  if (i >= 0) p.construction.splice(i, 1);
  setLotUnderConstruction(state, sq, false);
  const l = state.lots[sq]!;
  if (l.level !== 0) setLotLevel(state, sq, 0);
  if (l.buildSpend > 0) addLotBuildSpend(state, sq, -l.buildSpend);
}

/** Lower a street by `n` completed levels and reduce build spend by the average spend per level. */
export function dropLevels(state: GameState, sq: number, n: number): void {
  const l = state.lots[sq]!;
  const k = Math.min(n, l.level);
  if (k <= 0) return;
  const per = Math.floor(l.buildSpend / l.level);
  const cut = k === l.level ? l.buildSpend : per * k;
  setLotLevel(state, sq, (l.level - k) as DevLevel);
  if (cut > 0) addLotBuildSpend(state, sq, -cut);
}

export function completeConstruction(state: GameState, ctx: ModuleContext, sq: number): void {
  const p = pstate(state);
  const i = p.construction.findIndex((c) => c.square === sq);
  if (i < 0) return;
  const c = p.construction[i]!;
  p.construction.splice(i, 1);
  setLotLevel(state, sq, c.targetLevel);
  setLotUnderConstruction(state, sq, false);
  ctx.emit({ type: "property/constructionCompleted", owner: state.lots[sq]!.owner, square: sq, level: c.targetLevel });
}

// ------------------------------------------------------------------ Ward indices

export function setLvi(state: GameState, w: number, millis: number): void {
  wardState(state, w).lviMillis = clamp(millis, LVI_MIN, LVI_MAX);
}

export function wardsOf(ref: number | "all"): number[] {
  return ref === "all" ? [1, 2, 3, 4, 5, 6, 7, 8] : [ref];
}

export function recordForeclosure(state: GameState, sq: number): void {
  const s = streetSquare(sq);
  if (!s) return;
  const ws = wardState(state, s.ward);
  ws.foreclosuresThisQuarter += 1;
  ws.foreclosureQuarters.push(state.clock.quarter);
}

// ------------------------------------------------------------------ Mortgages

export function newMortgage(state: GameState, ctx: ModuleContext, debtor: EntityId, sq: number, principal: Cents): string {
  // Opened after this quarter's debt service (later in the quarter-end pipeline): interest starts with the next quarter.
  const late = pastDebtService(state);
  const terms: MortgageTerms = {
    square: sq,
    arrears: 0,
    fees: 0,
    misses: 0,
    accrualStartPpm: late ? 0 : quarterFractionPpm(state),
    deficiency: false,
    servicedQuarter: late ? state.clock.quarter : null,
    accruedCarry: 0,
  };
  const id = openPosition(state, {
    kind: "mortgage",
    module: "property",
    creditor: "MBP",
    debtor,
    principal,
    collateral: { kind: "lot", square: sq },
    seniority: "secured",
    terms: { ...terms },
  });
  // MBP lends from its own cash; if it is short, it refinances from the Exchequer at the base rate
  // (ECONOMY_MATH §2.3). With banking running, that draw is booked on MBP's refinancing line
  // (a liability it services), not handed over as free money.
  const mbp = state.ledger.cash["MBP"] ?? 0;
  if (mbp < principal && bankingPresent(state)) fundMBP(ctx, principal);
  const short = principal - Math.max(0, state.ledger.cash["MBP"] ?? 0);
  const postings: Posting[] = [];
  if (short > 0) postings.push({ from: "EXCHEQUER", to: "MBP", cents: short });
  postings.push({ from: "MBP", to: debtor, cents: principal });
  ctx.post(postings, "property:mortgage", { ref: id });
  setLotMortgaged(state, sq, true);
  return id;
}

/**
 * Reduce a property position by an amount already received, in the ECONOMY_MATH §5.3 order:
 * fees → arrears → current (accrued) interest → principal. Closes it at zero.
 */
export function reducePosition(state: GameState, p: Position, cents: Cents): void {
  let left = cents;
  if (p.kind === "mortgage") {
    const t = mortgageTerms(p);
    const f = Math.min(left, t.fees);
    t.fees -= f;
    left -= f;
    const a = Math.min(left, t.arrears);
    t.arrears -= a;
    left -= a;
    const acc = mortgageAccrued(state, p);
    if (acc > 0) {
      // Crystallise the interest accrued so far: pay what we can, carry the rest, restart accrual from now.
      const i = Math.min(left, acc);
      left -= i;
      t.accruedCarry = acc - i;
      if (!mortgageServiced(state, p)) t.accrualStartPpm = quarterFractionPpm(state);
    }
  }
  const pr = Math.min(left, p.principal);
  p.principal -= pr;
  const t = p.kind === "mortgage" ? mortgageTerms(p) : null;
  if (p.principal === 0 && (!t || (t.arrears === 0 && t.fees === 0 && (t.accruedCarry ?? 0) === 0))) closePosition(state, p.id);
}

/** Pay off the secured mortgage on a lot from `payer` (redemption or sale). Returns the amount paid. */
export function payOffMortgage(state: GameState, ctx: ModuleContext, sq: number, payer: EntityId, reason: string): Cents {
  const p = mortgageOn(state, sq);
  if (!p) return 0;
  const claim = positionClaim(state, p);
  ctx.transfer(payer, p.creditor, claim, reason, { ref: p.id });
  closePosition(state, p.id);
  setLotMortgaged(state, sq, false);
  return claim;
}

/**
 * The collateral is gone: whatever is still owed becomes an unsecured deficiency
 * claim (no further interest). Closes the position if nothing is owed.
 */
export function toDeficiency(state: GameState, p: Position, owed: Cents): void {
  const t = mortgageTerms(p);
  p.principal = owed;
  t.arrears = 0;
  t.fees = 0;
  t.accruedCarry = 0;
  t.deficiency = true;
  p.collateral = null;
  p.seniority = "unsecured";
  if (owed === 0) closePosition(state, p.id);
}

// ------------------------------------------------------------------ Selling buildings back to the city

/** Sell every building (including scaffolding) on a street back to the city at 50% of build cost per level. */
export function sellAllBuildings(state: GameState, ctx: ModuleContext, sq: number, refundBpPerLevel: number): Cents {
  const s = streetSquare(sq);
  if (!s) return 0;
  const lot = state.lots[sq]!;
  const p = pstate(state);
  const building = p.construction.some((c) => c.square === sq) ? 1 : 0;
  const levels = lot.level + building;
  if (levels === 0 || lot.owner === null) return 0;
  const refund = Math.floor((s.buildCost * refundBpPerLevel) / 10000) * levels;
  const owner = lot.owner;
  const ws = wardState(state, s.ward);
  ws.newLevelsThisQuarter -= levels; // net new levels for ΔLVI
  if ((lot.level === 4 || p.construction.some((c) => c.square === sq && c.targetLevel === 4)) && ws.towersBuiltThisQuarter > 0) ws.towersBuiltThisQuarter -= 1;
  clearDevelopment(state, sq);
  ctx.transfer("EXCHEQUER", owner, refund, "property:demolish", { ref: String(sq) });
  ctx.emit({ type: "property/demolished", owner, square: sq, level: 0, refund });
  return refund;
}
