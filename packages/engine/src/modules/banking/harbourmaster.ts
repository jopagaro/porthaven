/**
 * The Harbourmaster (GAME_DESIGN §7; ECONOMY_MATH §5.5): instant off-books loans at
 * 25%/quarter, bullet due at the end of the next quarter, rollover at +5 points
 * (cap 40%), the five-rung escalation ladder, counter-play and side jobs.
 */
import { nextInt } from "../../math/rng";
import { roundHalfEven, type Cents } from "../../math/money";
import { square } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import { mayoralty } from "../../core/edition";
import { addLotBuildSpend, setLotLevel, transferShares } from "../../core/tables";
import type { DevLevel, GameState, Position, SeatId } from "../../core/types";
import { QUARTER_END, T, accrueTo, addCondition, bankingPositions, bk, bpOf, creditFile, hmSeat, notice, owedNow, readHmSeat, resetAccrualPeriod, scandalHit, tauNow, tryDispatch } from "./common";
import { wardOfSquare } from "../../core/board";
import {
  HM_ARSON_LEVELS,
  HM_BODYGUARDS,
  HM_BROKEN_FINGERS_TURNS,
  HM_DOCTOR_BILL,
  HM_FAVOUR_REFUSAL_QBP,
  HM_FENCE_BP,
  HM_HARBOUR_RAT_RATE_QBP,
  HM_IN_HIDING_TURNS,
  HM_NOTE_RATE_QBP,
  HM_UNSOLD_DUE_QUARTERS,
  HM_UNSOLD_PREMIUM_BP,
  HM_PAY_IN_KIND_BP,
  HM_PNG_QUARTERS,
  HM_POLICE,
  HM_POLICE_SCANDAL,
  HM_RATE_CAP_QBP,
  HM_RATE_QBP,
  HM_REPORT_BASE_PCT,
  HM_REPORT_POCKET_PCT,
  HM_REPORT_POLICE_PCT,
  HM_REPORT_REFORMER_PCT,
  HM_REPORT_SCANDAL,
  HM_REPOSSESS_CAP_BP,
  HM_ROLLOVER_STEP_QBP,
  HM_RUNG1_FEE_BP,
  HM_RUNG_NAMES,
  HM_SMUGGLE_CAUGHT_SCANDAL,
  HM_SMUGGLE_FINE,
  HM_SMUGGLE_PAY_MAX,
  HM_SMUGGLE_PAY_MIN,
  E3_HM_SMUGGLE_PAY_MAX,
  E3_HM_SMUGGLE_PAY_MIN,
  HM_SMUGGLE_SEIZED_SCANDAL,
  HM_SMUGGLE_SQUARES,
  HM_VANISH_QUARTERS,
} from "./constants";
import { inReceivership, rerate } from "./credit";
import { openAuction, returnLotToCity } from "./insolvency";
import { closeLoan, openLoan, pledgedShares } from "./loans";
import { councillorInHmPocket, inHidingElsewhere, reformerMayor, tradeFactorMilli } from "./readers";
import { assessedValue, shareMarketValue } from "./valuation";
import { pledgedSquares } from "./credit";
import { refPriceCents } from "./readers";

export const HM = "HARBOURMASTER";
export const HM_STREAM = "harbourmaster";

// ---------------------------------------------------------------- Queries

export function hmLoanOf(state: Readonly<GameState>, seat: SeatId): Position | null {
  return bankingPositions(state, { debtor: seat, loan: "harbourmaster" })[0] ?? null;
}

export function inHiding(state: Readonly<GameState>, seat: SeatId): boolean {
  return readHmSeat(state, seat).inHidingTurns > 0 || inHidingElsewhere(state, seat);
}

export function hasBrokenFingers(state: Readonly<GameState>, seat: SeatId): boolean {
  return readHmSeat(state, seat).brokenFingersTurns > 0;
}

export function personaNonGrata(state: Readonly<GameState>, seat: SeatId): boolean {
  const q = readHmSeat(state, seat).pngUntilQuarter;
  return q !== null && state.clock.quarter <= q;
}

export function hmVanished(state: Readonly<GameState>): boolean {
  const q = bk(state).hm.vanishedUntilQuarter;
  return q !== null && state.clock.quarter <= q;
}

export function bodyguardsActive(state: Readonly<GameState>, seat: SeatId): boolean {
  return readHmSeat(state, seat).bodyguardsQuarter === state.clock.quarter;
}

export function policePaid(state: Readonly<GameState>, seat: SeatId): boolean {
  return readHmSeat(state, seat).policeQuarter === state.clock.quarter;
}

/** Why the Harbourmaster won't lend right now, or null if he will. */
export function hmRefusal(state: Readonly<GameState>, seat: SeatId): string | null {
  if (!state.config.rules.harbourmaster) return "The Harbourmaster is not in this game";
  if (hmVanished(state)) return "He has vanished after a police raid";
  if (personaNonGrata(state, seat)) return "Persona non grata with the Harbourmaster";
  if (inHiding(state, seat)) return "In Hiding: payments by telephone only";
  const aud = readHmSeat(state, seat).auditedUntilQuarter;
  if (aud !== null && state.clock.quarter <= aud) return "Audited: no new Harbourmaster loans";
  if (inReceivership(state, seat)) return "In receivership";
  const p = hmLoanOf(state, seat);
  if (p && T(p).rung > 0) return "He wants his money first";
  return null;
}

/** Rate per quarter in bp for a new loan: 25% (Harbour Rat 15%), +10 points after a refused favour. */
export function hmNewRateQBp(state: Readonly<GameState>, seat: SeatId): number {
  const bg = state.seats.find((s) => s.id === seat)?.background;
  const base = bg === "harbourRat" ? HM_HARBOUR_RAT_RATE_QBP : HM_RATE_QBP;
  return base + readHmSeat(state, seat).nextLoanExtraQBp;
}

// ---------------------------------------------------------------- Borrowing

export function hmBorrow(ctx: ModuleContext, seat: SeatId, cents: Cents): Position {
  const state = ctx.state;
  const h = hmSeat(state, seat);
  let p = hmLoanOf(state, seat);
  if (p) {
    accrueTo(p, tauNow(state));
    p.principal += cents;
  } else {
    const qbp = hmNewRateQBp(state, seat);
    h.nextLoanExtraQBp = 0;
    p = openLoan(ctx, {
      loan: "harbourmaster",
      creditor: HM,
      debtor: seat,
      principal: cents,
      seniority: "subordinated",
      terms: { rateBp: qbp * 4, dueQuarter: state.clock.quarter + 1, discovered: false, autoRollover: true },
    });
  }
  ctx.transfer(HM, seat, cents, "banking:harbourmasterLoan", { ref: p.id });
  ctx.emit({ type: "banking/hmLoan", seat, position: p.id, cents, rateQBp: T(p).rateBp / 4 });
  return p;
}

// ---------------------------------------------------------------- Quarter-end (debtService)

/**
 * At each quarter-end the balance accrues interest at the quarterly rate. On the due
 * date the seat rolls over (pays the interest; rate +5 points, cap 40%) if it can and
 * wants to; otherwise the payment is missed, the interest is capitalised and the
 * ladder starts at rung 1. Not yet due, or already overdue: the interest capitalises.
 */
export function hmQuarterEnd(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  const t = T(p);
  const seat = p.debtor as SeatId;
  accrueTo(p, QUARTER_END);
  const interest = t.accrued;
  resetAccrualPeriod(p);
  if (t.discovered) creditFile(state, seat).interestDueThisQuarter += interest;
  const q = state.clock.quarter;
  if (t.rung > 0 || t.dueQuarter === null || q < t.dueQuarter) {
    p.principal += interest;
    return;
  }
  const cash = state.ledger.cash[seat] ?? 0;
  if (!t.autoRollover && cash >= p.principal + interest) {
    // not rolling over: the bullet is collected in full when the seat can pay it (GAME_DESIGN §7.1)
    p.principal += interest;
    ctx.transfer(seat, HM, p.principal, "banking:harbourmasterRepayment", { ref: p.id });
    p.principal = 0;
    closeLoan(ctx, p, "repaid");
    return;
  }
  if (t.autoRollover && cash >= interest) {
    ctx.transfer(seat, HM, interest, "banking:harbourmasterRollover", { ref: p.id });
    t.rollovers += 1;
    t.rateBp = Math.min(HM_RATE_CAP_QBP, t.rateBp / 4 + HM_ROLLOVER_STEP_QBP) * 4;
    t.dueQuarter = q + 1;
    ctx.emit({ type: "banking/hmRollover", seat, position: p.id, interest, rateQBp: t.rateBp / 4 });
    return;
  }
  p.principal += interest;
  climb(ctx, p, 1);
}

// ---------------------------------------------------------------- The ladder (§7.2)

/** Close-of-business "harbourmaster" step: each further turn unpaid climbs one rung (every 2 with the police paid). */
export function hmLadderStep(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  const p = hmLoanOf(state, seat);
  if (!p) return;
  const t = T(p);
  if (t.rung < 1 || t.rung >= 5) return;
  if (inReceivership(state, seat)) return; // the estate is frozen: the Receiver deals with him
  const need = policePaid(state, seat) ? 2 : 1;
  if (hmSeat(state, seat).turns - t.rungTurn >= need) climb(ctx, p, t.rung + 1);
}

function climb(ctx: ModuleContext, p: Position, rung: number): void {
  const t = T(p);
  t.rung = rung;
  t.rungTurn = hmSeat(ctx.state, p.debtor as SeatId).turns;
  applyRung(ctx, p, rung);
}

function rungEvent(ctx: ModuleContext, p: Position, rung: number, detail: string): void {
  ctx.emit({ type: "banking/hmRung", seat: p.debtor as SeatId, position: p.id, rung, name: HM_RUNG_NAMES[rung] ?? "", detail });
}

/** Bodyguards block one Visit or Arson per quarter. */
function bodyguardsBlock(state: GameState, seat: SeatId): boolean {
  const h = hmSeat(state, seat);
  const q = state.clock.quarter;
  if (h.bodyguardsQuarter !== q || h.bodyguardBlockUsedQuarter === q) return false;
  h.bodyguardBlockUsedQuarter = q;
  return true;
}

export function applyRung(ctx: ModuleContext, p: Position, rung: number): void {
  const state = ctx.state;
  const seat = p.debtor as SeatId;
  const h = hmSeat(state, seat);
  switch (rung) {
    case 1: {
      recordWard(ctx, seat, null);
      accrueTo(p, tauNow(state));
      const fee = bpOf(owedNow(state, p), HM_RUNG1_FEE_BP);
      p.principal += fee;
      rungEvent(ctx, p, 1, `"Mr. H. trusts this is an oversight." Late fee ƒ${fee / 100}.`);
      return;
    }
    case 2: {
      if (bodyguardsBlock(state, seat)) return rungEvent(ctx, p, 2, "A scuffle in the street: your bodyguards saw them off.");
      ctx.transfer(seat, "ECONOMY", HM_DOCTOR_BILL, "banking:doctorsBill", { ref: p.id, allowNegative: true });
      h.brokenFingersTurns = HM_BROKEN_FINGERS_TURNS;
      h.brokenFingersSetTurn = h.turns;
      addCondition(ctx, seat, "brokenFingers", HM_BROKEN_FINGERS_TURNS);
      recordWard(ctx, seat, null);
      return rungEvent(ctx, p, 2, "Roughed up: ƒ50 doctor's bill and Broken Fingers for 2 turns.");
    }
    case 3:
      return repossess(ctx, p);
    case 4:
      return arson(ctx, p, "Arson");
    case 5: {
      h.inHidingTurns = HM_IN_HIDING_TURNS;
      h.inHidingSetTurn = h.turns;
      h.pngUntilQuarter = state.clock.quarter + HM_PNG_QUARTERS;
      addCondition(ctx, seat, "inHiding", HM_IN_HIDING_TURNS);
      addCondition(ctx, seat, "personaNonGrata", HM_PNG_QUARTERS);
      recordWard(ctx, seat, null);
      rungEvent(ctx, p, 5, "You flee: In Hiding for 2 turns. Your debt is put up for sale.");
      startHmDebtSale(ctx, p);
      return;
    }
  }
}

/** Rung 3: the largest stock holding, else the best undeveloped deed, else furnishings. Debt −50% of value taken. */
function repossess(ctx: ModuleContext, p: Position): void {
  const state = ctx.state;
  const seat = p.debtor as SeatId;
  accrueTo(p, tauNow(state));
  const balance = owedNow(state, p);
  const cap = bpOf(balance, HM_REPOSSESS_CAP_BP);
  let taken = 0;
  let detail = "";

  // (a) the largest stock holding (by market value), up to 150% of the balance
  const book = state.shares.holdings[seat] ?? {};
  let best: { ticker: string; qty: number; value: number } | null = null;
  for (const ticker of Object.keys(book).sort()) {
    const free = (book[ticker] ?? 0) - pledgedShares(state, seat, ticker);
    if (free <= 0) continue;
    const value = shareMarketValue(state, ticker, free);
    if (!best || value > best.value) best = { ticker, qty: free, value };
  }
  if (best) {
    const price = refPriceCents(state, best.ticker);
    const qty = price > 0 ? Math.min(best.qty, Math.floor(cap / price)) : 0;
    if (qty > 0) {
      recordWard(ctx, seat, null);
      transferShares(state, seat, "ECONOMY", best.ticker, qty);
      taken = shareMarketValue(state, best.ticker, qty);
      detail = `${qty} ${best.ticker} shares taken`;
    }
  }
  // (b) the best undeveloped deed worth up to 150% of the balance
  if (taken === 0) {
    const pledged = pledgedSquares(state);
    let bestSq: { sq: number; value: number } | null = null;
    for (const lot of state.lots) {
      if (lot.owner !== seat || lot.level !== 0 || lot.mortgaged || lot.underConstruction || pledged.has(lot.square)) continue;
      const value = assessedValue(state, lot.square);
      if (value > cap) continue;
      if (!bestSq || value > bestSq.value) bestSq = { sq: lot.square, value };
    }
    if (bestSq) {
      recordWard(ctx, seat, bestSq.sq);
      returnLotToCity(state, bestSq.sq);
      taken = bestSq.value;
      detail = `the deed to ${square(bestSq.sq).name} taken`;
    }
  }
  // (c) furnishings: the best building drops one level
  if (taken === 0) {
    const lot = bestBuilding(state, seat);
    if (lot !== null) {
      recordWard(ctx, seat, lot);
      taken = dropLevels(state, lot, 1);
      detail = `furnishings taken from ${square(lot).name} (one level lost)`;
    }
  }
  if (taken === 0) return rungEvent(ctx, p, 3, "The collectors found nothing worth taking.");
  const credit = Math.min(bpOf(taken, HM_FENCE_BP), p.principal);
  p.principal -= credit;
  rungEvent(ctx, p, 3, `${detail}; debt reduced by ƒ${credit / 100} (fence prices).`);
  if (owedNow(state, p) === 0) closeLoan(ctx, p, "repaid");
}

/** The most valuable developed street of a seat (highest level, then assessed value, then lowest square). */
function bestBuilding(state: GameState, seat: SeatId): number | null {
  let best: { sq: number; level: number; value: number } | null = null;
  for (const lot of state.lots) {
    if (lot.owner !== seat || lot.level <= 0) continue;
    const value = assessedValue(state, lot.square);
    if (!best || lot.level > best.level || (lot.level === best.level && value > best.value)) best = { sq: lot.square, level: lot.level, value };
  }
  return best ? best.sq : null;
}

/** Drop a street `levels` levels (min Lot), reducing build spend; returns the build cost of the levels lost. */
function dropLevels(state: GameState, sq: number, levels: number): Cents {
  const lot = state.lots[sq]!;
  const s = square(sq);
  if (s.kind !== "street") return 0;
  const lost = Math.min(levels, lot.level);
  if (lost <= 0) return 0;
  setLotLevel(state, sq, (lot.level - lost) as DevLevel);
  const cost = lost * s.buildCost;
  addLotBuildSpend(state, sq, -Math.min(cost, lot.buildSpend));
  return cost;
}

function arson(ctx: ModuleContext, p: Position, label: string): void {
  const state = ctx.state;
  const seat = p.debtor as SeatId;
  if (bodyguardsBlock(state, seat)) return rungEvent(ctx, p, 4, "Your bodyguards stopped a fire before it started.");
  const sq = bestBuilding(state, seat);
  if (sq === null) return rungEvent(ctx, p, 4, `${label}: there was nothing to burn.`);
  recordWard(ctx, seat, sq);
  const before = state.lots[sq]!.level;
  const rebuild = dropLevels(state, sq, HM_ARSON_LEVELS);
  const levelsLost = before - state.lots[sq]!.level;
  // the insurance dilemma: by default the seat stays quiet and the fire policy pays 80% of rebuild
  if (!tryDispatch(ctx, { type: "events/insuranceClaim", seat, square: sq, levelsLost, cause: "arson", complained: false }))
    notice(ctx, { seat, kind: "arson", delta: rebuild, reason: "regrettable electrical fault", square: sq });
  rungEvent(ctx, p, 4, `A regrettable electrical fault at ${square(sq).name}: two levels lost (rebuild ƒ${rebuild / 100}).`);
}

/** Rung 5: the debt goes to a sealed first-price auction among the other seats. */
function startHmDebtSale(ctx: ModuleContext, p: Position): void {
  openAuction(ctx, "hmDebtSale", p.debtor as SeatId, p.id, [{ id: "debt", kind: "hmDebt", position: p.id, reserve: 1 }]);
}

/** The winning bidder buys the debt: it becomes a registered 15%/quarter note, court-enforceable, on the books. */
export function sellHmDebt(ctx: ModuleContext, p: Position, buyer: SeatId | null, price: Cents): void {
  const state = ctx.state;
  const seat = p.debtor as SeatId;
  if (buyer === null) {
    // No buyer: he keeps it, but it stops growing. A registered note for what was owed + 15%,
    // no interest, payable in one sum at any time and due 4 quarters on (§7.2).
    accrueTo(p, tauNow(state));
    const owed = owedNow(state, p);
    closeLoan(ctx, p, "sold");
    const note = openLoan(ctx, {
      loan: "hmNote",
      creditor: HM,
      debtor: seat,
      principal: owed + bpOf(owed, HM_UNSOLD_PREMIUM_BP),
      seniority: "unsecured",
      terms: { rateBp: 0, discovered: true, calledDueQuarter: state.clock.quarter + HM_UNSOLD_DUE_QUARTERS },
    });
    ctx.emit({ type: "banking/hmDebtSold", seat, buyer: null, price: 0, position: note.id });
    return;
  }
  accrueTo(p, tauNow(state));
  const face = owedNow(state, p);
  ctx.transfer(buyer, HM, price, "banking:harbourmasterDebtSale", { ref: p.id });
  closeLoan(ctx, p, "sold");
  const note = openLoan(ctx, {
    loan: "hmNote",
    creditor: buyer,
    debtor: seat,
    principal: face,
    seniority: "unsecured",
    terms: { rateBp: HM_NOTE_RATE_QBP * 4, discovered: true },
  });
  ctx.emit({ type: "banking/hmDebtSold", seat, buyer, price, position: note.id });
}

// ---------------------------------------------------------------- Counter-play (§7.3)

export function hireBodyguards(ctx: ModuleContext, seat: SeatId): void {
  ctx.transfer(seat, "ECONOMY", HM_BODYGUARDS, "banking:bodyguards");
  hmSeat(ctx.state, seat).bodyguardsQuarter = ctx.state.clock.quarter;
}

export function payPoliceChief(ctx: ModuleContext, seat: SeatId): void {
  ctx.transfer(seat, "ECONOMY", HM_POLICE, "banking:policePayoff");
  hmSeat(ctx.state, seat).policeQuarter = ctx.state.clock.quarter;
  // Edition 3 (docs/MAYORALTY.md §2.8): the certain scandal +3 gives way to the telephone's
  // exposure roll (15%, kept secret until the quarter-end Gazette) and the Chief's shield.
  if (mayoralty(ctx.state.config)) tryDispatch(ctx, { type: "politics/policePayoffMade", seat, cents: HM_POLICE });
  else scandalHit(ctx, seat, HM_POLICE_SCANDAL, "police payoff");
  tryDispatch(ctx, { type: "events/policePayoff", seat, throughQuarter: ctx.state.clock.quarter });
}

export function reportChancePct(state: Readonly<GameState>, seat: SeatId): number {
  let c = HM_REPORT_BASE_PCT;
  if (policePaid(state, seat)) c += HM_REPORT_POLICE_PCT;
  if (reformerMayor(state)) c += HM_REPORT_REFORMER_PCT;
  if (councillorInHmPocket(state)) c += HM_REPORT_POCKET_PCT;
  return Math.max(0, Math.min(100, c));
}

/** Report him: success erases the debt (he vanishes 4 quarters, scandal +10); failure jumps to Arson. */
export function reportHarbourmaster(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  const p = hmLoanOf(state, seat)!;
  const chance = reportChancePct(state, seat);
  T(p).reported = true; // one report per loan: no re-rolling until the debt is erased
  const roll = nextInt(ctx.rng(HM_STREAM), 1, 100);
  const success = roll <= chance;
  ctx.emit({ type: "banking/hmReported", seat, success, chancePct: chance });
  if (success) {
    closeLoan(ctx, p, "erased");
    bk(state).hm.vanishedUntilQuarter = state.clock.quarter + HM_VANISH_QUARTERS;
    scandalHit(ctx, seat, HM_REPORT_SCANDAL, "consorting with criminals");
  } else {
    hmSeat(state, seat).reportFailed = true;
    climb(ctx, p, 4);
  }
}

/** Value a pay-in-kind asset at 100% (deed: assessed; shares: P_ref). */
export function payInKindValue(state: Readonly<GameState>, asset: { kind: "lot"; square: number } | { kind: "shares"; ticker: string; qty: number }): Cents {
  return asset.kind === "lot" ? assessedValue(state, asset.square) : shareMarketValue(state, asset.ticker, asset.qty);
}

export function payInKindAccepted(state: Readonly<GameState>, seat: SeatId, value: Cents): boolean {
  const p = hmLoanOf(state, seat);
  return !!p && bpOf(value, HM_PAY_IN_KIND_BP) >= owedNow(state, p);
}

export function payInKind(ctx: ModuleContext, seat: SeatId, asset: { kind: "lot"; square: number } | { kind: "shares"; ticker: string; qty: number }): void {
  const state = ctx.state;
  const p = hmLoanOf(state, seat)!;
  const value = payInKindValue(state, asset);
  const balance = owedNow(state, p);
  if (asset.kind === "lot") returnLotToCity(state, asset.square);
  else transferShares(state, seat, "ECONOMY", asset.ticker, asset.qty);
  closeLoan(ctx, p, "repaid");
  ctx.emit({ type: "banking/hmPaidInKind", seat, valueCents: value, balance });
}

// ---------------------------------------------------------------- Side jobs (§7.4)

export function offerSmuggling(ctx: ModuleContext, seat: SeatId, sq: number): void {
  const state = ctx.state;
  if (!HM_SMUGGLE_SQUARES.includes(sq) || state.turn.active !== seat) return;
  if (hmVanished(state) || personaNonGrata(state, seat) || !state.config.rules.harbourmaster) return;
  hmSeat(state, seat).smugglingOfferTurn = state.turn.turnNumber;
}

export function smugglingOffered(state: Readonly<GameState>, seat: SeatId): boolean {
  return state.turn.active === seat && readHmSeat(state, seat).smugglingOfferTurn === state.turn.turnNumber && !hmVanished(state) && !personaNonGrata(state, seat);
}

/** Run a crate: 70% paid ƒ150–400 × trade factor; 20% seized (ƒ200 fine, scandal +8); 10% caught (Gaol, scandal +15). */
export function smuggle(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  const h = hmSeat(state, seat);
  h.smugglingOfferTurn = null;
  h.favours += 1;
  const rat = state.seats.find((s) => s.id === seat)?.background === "harbourRat";
  const rng = ctx.rng(HM_STREAM);
  const r = nextInt(rng, 1, 100);
  if (r <= 70) {
    const e3 = mayoralty(state.config);
    const florins = nextInt(rng, e3 ? E3_HM_SMUGGLE_PAY_MIN : HM_SMUGGLE_PAY_MIN, e3 ? E3_HM_SMUGGLE_PAY_MAX : HM_SMUGGLE_PAY_MAX);
    const cents = roundHalfEven((florins * tradeFactorMilli(state)) / 1000) * 100;
    ctx.transfer(HM, seat, cents, "banking:smuggling");
    ctx.emit({ type: "banking/smuggling", seat, outcome: "paid", cents });
  } else if (r <= (rat ? 95 : 90)) {
    ctx.transfer(seat, "EXCHEQUER", HM_SMUGGLE_FINE, "banking:customsFine", { allowNegative: true });
    scandalHit(ctx, seat, HM_SMUGGLE_SEIZED_SCANDAL, "smuggling bust");
    ctx.emit({ type: "banking/smuggling", seat, outcome: "seized", cents: HM_SMUGGLE_FINE });
  } else {
    scandalHit(ctx, seat, HM_SMUGGLE_CAUGHT_SCANDAL, "caught red-handed");
    if (!tryDispatch(ctx, { type: "events/sendToGaol", seat, offence: "smuggling" })) {
      notice(ctx, { seat, kind: "gaol", delta: 1, reason: "smuggling" });
      ctx.moveTo(seat, 10, { collectStipend: false, land: false });
    }
    ctx.emit({ type: "banking/smuggling", seat, outcome: "caught", cents: 0 });
  }
}

export function refuseFavour(ctx: ModuleContext, seat: SeatId): void {
  const h = hmSeat(ctx.state, seat);
  h.favours -= 1;
  h.nextLoanExtraQBp += HM_FAVOUR_REFUSAL_QBP;
}

// ---------------------------------------------------------------- Audits and conditions

/** An audit reveals Harbourmaster debt: it joins the score at once with a fraud mark (−10). */
export function audit(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  let found = 0;
  for (const p of bankingPositions(state, { debtor: seat, loan: "harbourmaster" })) {
    if (!T(p).discovered) {
      T(p).discovered = true;
      found += owedNow(state, p);
    }
  }
  const h = hmSeat(state, seat);
  h.auditedUntilQuarter = state.clock.quarter + 1;
  addCondition(ctx, seat, "audited", 1);
  if (found > 0) creditFile(state, seat).fraudMarks.push(state.clock.quarter);
  ctx.emit({ type: "banking/audited", seat, discoveredCents: found });
  rerate(ctx, seat, "audit");
}

/** Close-of-business "conditions": Broken Fingers and In Hiding tick down (not on the turn they were set). */
export function tickConditions(state: GameState, seat: SeatId): void {
  const h = hmSeat(state, seat);
  if (h.brokenFingersTurns > 0 && h.brokenFingersSetTurn < h.turns) h.brokenFingersTurns -= 1;
  if (h.inHidingTurns > 0 && h.inHidingSetTurn < h.turns) h.inHidingTurns -= 1;
}


/** Crime +1 next cityIndices in the ward where a rung bit (the lot targeted, else the seat's own square). */
function recordWard(ctx: ModuleContext, seat: SeatId, sq: number | null): void {
  const state = ctx.state;
  const at = sq ?? state.seats.find((s) => s.id === seat)?.position ?? 0;
  const w = wardOfSquare(at);
  const wards = bk(state).harbourmasterWards;
  if (w && !wards.includes(w.id)) wards.push(w.id);
}
