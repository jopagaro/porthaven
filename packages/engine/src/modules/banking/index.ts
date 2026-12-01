/**
 * Banking and credit: MBP term loans, mortgages, margin loans, arrears and late fees,
 * credit limits, the credit score and rating (with gating and covenants), the
 * Harbourmaster, and insolvency (foreclosure, receivership, waterfall, rescue).
 *
 * Every loan is a core Position with module "banking"; see ./state.ts for LoanTerms.
 */
import { defineModule, type ModuleContext } from "../../core/module";
import type { GameConfig, GameState, SeatId } from "../../core/types";
import { SEAT_IDS } from "../../core/types";
import { BANKING_ANSWER_ACTIONS, BANKING_OFF_TURN_ACTIONS, type BankingAction } from "./actions";
import { T, bankingPositions, bk, creditFile, hmSeat, newHmSeat, owedNow } from "./common";
import { ASSET_FALL_TRIGGER_BP, OLD_MONEY_START_RATING, START_RATING, TERM_MAX_QUARTERS } from "./constants";
import { computeCreditScore, flowIncome, outlookFor, rerate, termLoanQuote, unpaidJudgments } from "./credit";
import { bankingAvailableActions, bankingDocket } from "./docket";
import {
  audit,
  hireBodyguards,
  hmBorrow,
  hmLadderStep,
  hmLoanOf,
  hmQuarterEnd,
  inHiding,
  offerSmuggling,
  payInKind,
  payPoliceChief,
  refuseFavour,
  reportHarbourmaster,
  smuggle,
  tickConditions,
} from "./harbourmaster";
import { releaseBidder, acceptRescue, shortfallStep, submitBids } from "./insolvency";
import {
  applyCovenants,
  closeLoan,
  marginSell,
  marginStep,
  openMortgage,
  openOrTopUpMargin,
  openTermLoan,
  payLoan,
  resetFloatingRates,
  serviceLoan,
  statementsFor,
} from "./loans";
import type { BankingState, CreditFile, LoanKind } from "./state";
import { assessedValue, bankingNetWorthContribution } from "./valuation";
import { roundHalfEven } from "../../math/money";
import { bankingRefusal, mortgageOn } from "./validate";
import { mayoralty } from "../../core/edition";
import { askTable, bidLoan, dropTableSeat, settleRequestsOf, withdrawRequest } from "./table";

function initialCreditFile(config: GameConfig, i: number): CreditFile {
  return {
    rating: config.seats[i]!.background === "oldMoney" ? OLD_MONEY_START_RATING : START_RATING,
    scoreMilli: 0,
    outlook: "stable",
    lastQuarterEndRating: null,
    assetsAtScore: 0,
    judgmentsSeen: 0,
    judgmentsRecorded: 0,
    missedMarks: [],
    fraudMarks: [],
    interestDueHistory: [],
    incomeHistory: [],
    incomeUnknown: true,
    interestDueThisQuarter: 0,
    bankingIncomeThisQuarter: 0,
  };
}

/** Servicing order within a debtor: secured MBP debt first, the shark last. */
const SERVICE_ORDER: Record<LoanKind, number> = { mortgage: 0, termLoan: 1, marginLoan: 2, deficiency: 3, hmNote: 4, harbourmaster: 5, mbpRefi: 6 };

/**
 * Housekeeping run before banking acts: a mortgaged deed that changed hands makes the
 * principal due (from the seller); pledges on deeds no longer owned are released;
 * a new court judgment or a ≥ 10% fall in assets triggers an immediate re-rating.
 */
function reconcile(ctx: ModuleContext): void {
  const state = ctx.state;
  for (const p of bankingPositions(state, { loan: ["mortgage", "termLoan"] })) {
    const t = T(p);
    if (t.loan === "mortgage" && p.collateral?.kind === "lot" && state.lots[p.collateral.square]!.owner !== p.debtor && t.foreclosure === null) {
      payLoan(ctx, p, owedNow(state, p), p.debtor, { forced: true });
      if (p.status === "open") closeLoan(ctx, p, "repaid");
    } else if (t.loan === "termLoan" && t.pledged.some((sq) => state.lots[sq]!.owner !== p.debtor) && t.foreclosure === null) {
      // Due on sale: the share of the loan the departed deeds secured falls due now, from the
      // seller (as a mortgage does). Otherwise a seat rated B or CCC could pledge, borrow
      // "secured only", sell the deeds and keep an unsecured loan it could never have had.
      const gone = t.pledged.filter((sq) => state.lots[sq]!.owner !== p.debtor);
      const kept = t.pledged.filter((sq) => state.lots[sq]!.owner === p.debtor);
      const goneValue = gone.reduce((a, sq) => a + assessedValue(state, sq), 0);
      const allValue = goneValue + kept.reduce((a, sq) => a + assessedValue(state, sq), 0);
      t.pledged = kept;
      p.collateral = kept.length ? { kind: "lot", square: kept[0]! } : null;
      p.seniority = kept.length ? "secured" : "unsecured";
      if (!bk(state).receiverships[p.debtor]) {
        const owed = owedNow(state, p);
        const due = kept.length === 0 || allValue <= 0 ? owed : Math.min(owed, roundHalfEven((owed * goneValue) / allValue));
        if (due > 0) payLoan(ctx, p, due, p.debtor, { forced: true });
      }
    }
  }
  for (const s of state.seats) {
    if (s.status !== "active" || bk(state).receiverships[s.id]) continue;
    const f = creditFile(state, s.id);
    const j = unpaidJudgments(state, s.id, f);
    if (j > f.judgmentsSeen) {
      rerate(ctx, s.id, "court judgment");
      continue;
    }
    if (f.assetsAtScore > 0) {
      const assets = computeCreditScore(state, s.id).assets;
      if (assets * 10000 <= f.assetsAtScore * (10000 - ASSET_FALL_TRIGGER_BP)) rerate(ctx, s.id, "assets fell 10%");
    }
  }
}

function handle(state: GameState, action: BankingAction, ctx: ModuleContext): void {
  const refusal = bankingRefusal(state, action);
  if (refusal) ctx.fail(refusal.code, refusal.message);
  switch (action.type) {
    case "banking/takeLoan": {
      const quote = termLoanQuote(state, action.seat)!;
      openTermLoan(ctx, action.seat, action.cents, action.quarters, quote, action.pledge ?? []);
      return;
    }
    case "banking/mortgage":
      openMortgage(ctx, action.seat, action.square);
      return;
    case "banking/redeem": {
      const p = mortgageOn(state, action.seat, action.square)!;
      payLoan(ctx, p, owedNow(state, p), action.seat);
      return;
    }
    case "banking/marginBorrow":
      openOrTopUpMargin(ctx, action.seat, action.ticker, action.qty, action.cents);
      return;
    case "banking/marginSell": {
      const p = state.positions[action.position]!;
      marginSell(ctx, p, action.qty, "banking:marginSale", false);
      return;
    }
    case "banking/repay": {
      const p = state.positions[action.position]!;
      payLoan(ctx, p, Math.min(action.cents, owedNow(state, p)), action.seat);
      return;
    }
    case "banking/hmBorrow":
      hmBorrow(ctx, action.seat, action.cents);
      return;
    case "banking/hmSetRollover":
      T(hmLoanOf(state, action.seat)!).autoRollover = action.auto;
      return;
    case "banking/hmPayInKind":
      payInKind(ctx, action.seat, action.asset);
      return;
    case "banking/hmReport":
      reportHarbourmaster(ctx, action.seat);
      return;
    case "banking/hireBodyguards":
      hireBodyguards(ctx, action.seat);
      return;
    case "banking/payPoliceChief":
      payPoliceChief(ctx, action.seat);
      return;
    case "banking/smuggle":
      smuggle(ctx, action.seat);
      return;
    case "banking/refuseFavour":
      refuseFavour(ctx, action.seat);
      return;
    case "banking/sealedBid":
      submitBids(ctx, action.seat, bk(state).auctions[action.auction]!, action.bids);
      return;
    case "banking/offerRescue": {
      const id = ctx.nextId("R");
      bk(state).rescueOffers.push({
        id,
        rescuer: action.seat,
        target: action.target,
        cents: action.cents,
        squares: [...(action.squares ?? [])],
        shares: (action.shares ?? []).map((s) => ({ ticker: s.ticker, qty: s.qty })),
        assumeLoans: [...(action.assumeLoans ?? [])],
        madeTurn: state.turn.turnNumber,
      });
      ctx.emit({ type: "banking/rescueOffered", offer: id, rescuer: action.seat, target: action.target, cents: action.cents });
      return;
    }
    case "banking/acceptRescue":
      acceptRescue(ctx, bk(state).rescueOffers.find((o) => o.id === action.offer)!);
      return;
    case "banking/withdrawRescue":
      bk(state).rescueOffers = bk(state).rescueOffers.filter((o) => o.id !== action.offer);
      return;
    case "banking/askTable":
      askTable(ctx, action.seat, action.cents, action.quarters, action.pledge ?? []);
      return;
    case "banking/bidLoan":
      bidLoan(ctx, action.seat, action.request, action.rateBp);
      return;
    case "banking/withdrawRequest":
      withdrawRequest(ctx, action.seat, action.request);
      return;
    case "banking/audit":
      audit(ctx, action.seat);
      return;
    case "banking/recordJudgment": {
      const f = creditFile(state, action.seat);
      f.judgmentsRecorded = Math.max(0, f.judgmentsRecorded + action.delta);
      rerate(ctx, action.seat, action.delta > 0 ? "court judgment" : "judgment paid");
      return;
    }
    case "banking/setMaintenance": {
      const b = bk(state);
      b.maintenanceBp = action.bp;
      if (action.turns !== undefined) {
        b.maintenanceUntilTurn = state.turn.turnNumber + action.turns;
        b.maintenanceUntilQuarter = null;
      } else {
        b.maintenanceUntilQuarter = state.clock.quarter + action.quarters - 1;
        b.maintenanceUntilTurn = null;
      }
      return;
    }
    case "banking/companyLoan": {
      const quote = termLoanQuote(state, action.company);
      if (!quote) ctx.fail("BANKING_RATING", `${action.company} is rated D`);
      openTermLoan(ctx, action.company, action.cents, Math.min(action.quarters, TERM_MAX_QUARTERS), quote!, []);
      return;
    }
    case "banking/rerate":
      rerate(ctx, action.seat, action.reason);
      return;
  }
}

function quarterEnd(state: GameState, step: string, ctx: ModuleContext): void {
  const b = bk(state);
  if (step === "debtService") {
    reconcile(ctx);
    const list = bankingPositions(state).sort((x, y) => SERVICE_ORDER[T(x).loan] - SERVICE_ORDER[T(y).loan]);
    for (const p of list) {
      if (p.status !== "open") continue;
      if (T(p).loan === "harbourmaster") hmQuarterEnd(ctx, p);
      else serviceLoan(ctx, p);
    }
    return;
  }
  if (step === "creditRatings") {
    resetFloatingRates(ctx);
    for (const s of state.seats) {
      if (s.status !== "active") continue;
      const f = creditFile(state, s.id);
      const income = flowIncome(state, s.id);
      f.incomeUnknown = income === null;
      f.incomeHistory.push((income ?? 0) + f.bankingIncomeThisQuarter);
      f.interestDueHistory.push(f.interestDueThisQuarter);
      while (f.incomeHistory.length > 4) f.incomeHistory.shift();
      while (f.interestDueHistory.length > 4) f.interestDueHistory.shift();
      f.interestDueThisQuarter = 0;
      f.bankingIncomeThisQuarter = 0;
      rerate(ctx, s.id, "quarter-end review", true);
      applyCovenants(ctx, s.id);
    }
    b.principalDefaultedThisQuarter = 0;
    // cityIndices (step 6) has read this quarter's wards; start the next quarter's list afresh
    b.harbourmasterWards = [];
    if (b.maintenanceUntilQuarter !== null && state.clock.quarter >= b.maintenanceUntilQuarter) b.maintenanceUntilQuarter = null;
  }
}

export const bankingModule = defineModule({
  name: "banking",
  internalActions: ["banking/audit", "banking/recordJudgment", "banking/setMaintenance", "banking/companyLoan", "banking/rerate"],
  offTurnActions: BANKING_OFF_TURN_ACTIONS,
  answerActions: BANKING_ANSWER_ACTIONS,
  initState(config): BankingState {
    const credit: BankingState["credit"] = {};
    const seats: BankingState["hm"]["seats"] = {};
    config.seats.forEach((_, i) => {
      const id = SEAT_IDS[i]!;
      credit[id] = initialCreditFile(config, i);
      seats[id] = newHmSeat();
    });
    return {
      credit,
      hm: { seats, vanishedUntilQuarter: null },
      shortfalls: {},
      receiverships: {},
      restarted: [],
      rescueOffers: [],
      auctions: {},
      foreclosures: [],
      maintenanceBp: 3000,
      maintenanceUntilQuarter: null,
      maintenanceUntilTurn: null,
      principalDefaultedThisQuarter: 0,
      principalDefaultedTotal: 0,
      notices: [],
      noticeSeq: 0,
      harbourmasterWards: [],
      lastDefaultQuarter: {},
      jobberSold: {},
    };
  },
  onGameStart(state) {
    for (const s of state.seats) {
      const f = creditFile(state, s.id);
      const sc = computeCreditScore(state, s.id);
      f.scoreMilli = sc.scoreMilli;
      f.assetsAtScore = sc.assets;
      f.judgmentsSeen = sc.judgments;
      f.outlook = outlookFor(f.rating, sc.scoreMilli);
    }
  },
  handle(state, action, ctx) {
    reconcile(ctx);
    handle(state, action, ctx);
  },
  onTurnStart(state, seat, ctx) {
    reconcile(ctx);
    const h = hmSeat(state, seat);
    h.turns += 1;
    if (h.smugglingOfferTurn !== null && h.smugglingOfferTurn < state.turn.turnNumber) h.smugglingOfferTurn = null;
    statementsFor(ctx, seat);
    if (mayoralty(state.config)) settleRequestsOf(ctx, seat);
    if (h.inHidingTurns > 0) ctx.forfeitRoll(seat);
  },
  onLand(state, seat, sq, ctx) {
    offerSmuggling(ctx, seat, sq);
  },
  onCloseOfBusiness(state, seat, step, ctx) {
    switch (step) {
      case "contracts":
        reconcile(ctx);
        return;
      case "margin":
        marginStep(ctx, seat);
        return;
      case "harbourmaster":
        hmLadderStep(ctx, seat);
        return;
      case "conditions":
        tickConditions(state, seat);
        return;
      case "shortfall":
        shortfallStep(ctx);
        return;
    }
  },
  onQuarterEnd: quarterEnd,
  onSeatBankrupt: (state, seat, ctx) => {
    releaseBidder(ctx, seat);
    if (mayoralty(state.config)) dropTableSeat(ctx, seat);
  },
  netWorthContribution: bankingNetWorthContribution,
  availableActions: bankingAvailableActions,
  docketLines: (state, seat) => bankingDocket(state, seat).map((e) => ({ ...e, hint: e.hint ?? e.effect })),
});

// ---------------------------------------------------------------- Public API for other modules

export type { BankingAction, BankingEvent, BankingPlayerAction, BankingInternalAction } from "./actions";
export type { BankingState, CreditFile, LoanTerms, LoanKind, Rating, Auction, AuctionItem, RescueOffer, BankingNotice } from "./state";
export * from "./constants";
export {
  computeCreditScore,
  currentRating,
  effectiveRating,
  ratingRank,
  ratingForScore,
  scoreMilli,
  pdPerQuarterBp,
  ratingSpreadBp,
  termLoanQuote,
  termCapacity,
  hmCapacity,
  bondMarketOpen,
  aiUnsecuredAllowed,
  mortgagesAllowed,
  inReceivership,
  pledgedSquares,
  unpledgedDeeds,
} from "./credit";
export { assessedValue, shareLiquidationValue, shareMarketValue, creditBalanceSheet, liquidationNetWorth, netWorthBreakdown, bankingNetWorthContribution, type BalanceSheet } from "./valuation";
export { applyPaymentOrder, owedTotal, PAYMENT_ORDER, marginRatioBp, maintenanceBp, pledgedShares, nextInstalment, scheduleFor, type Owed } from "./loans";
export { hasBrokenFingers, inHiding, personaNonGrata, hmVanished, hmLoanOf, reportChancePct } from "./harbourmaster";
export { allocateProRata, inShortfall, rescueTargets } from "./insolvency";
export { bidCeilingBp, deedPledged, pledgeValue, requestOf, tableRequest, tableRequests } from "./table";
export { rescueTakenValue } from "./validate";
export { bankingDocket, type BankingDocketEntry } from "./docket";
export { bankingRefusal, type Refusal } from "./validate";
export { owedNow, bankingPositions, T as loanTerms } from "./common";
export { baseRateBp, cyclePhase, creditSpreadMultMilli, lviMillis, refPriceCents, reputationOf } from "./readers";

/** Foreclosures in a ward since (and including) `sinceQuarter` — for LVI (−3% each) and blight (≥ 2 in 4 quarters). */
export function foreclosuresInWard(state: Readonly<GameState>, ward: number, sinceQuarter: number): number {
  return bk(state).foreclosures.filter((f) => f.ward === ward && f.quarter >= sinceQuarter).length;
}

/** Banking's view of whether a seat can act normally (not in receivership or hiding). */
export function seatRestricted(state: Readonly<GameState>, seat: SeatId): "receivership" | "inHiding" | null {
  if (bk(state).receiverships[seat]) return "receivership";
  if (inHiding(state, seat)) return "inHiding";
  return null;
}
