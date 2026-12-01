/**
 * The Bourse (GAME_DESIGN §5, ECONOMY_MATH §7–8): eight listed companies with a
 * calibrated P&L, P/E from rates, log-space prices with intra-quarter ticks and
 * quarter-end mean reversion, the crowd and rumours, the jobber with exact
 * impact, margin, shorts, IPOs and takeovers, the Bourse Commission, Market Tips
 * and the bond market (city, corporate and player issues).
 */
import { detLn } from "../../math/det";
import { listedCompanies } from "../../core/config";
import { mayoralty } from "../../core/edition";
import { openingPoint } from "../macro/opening";
import { SQUARE_BOURSE, TRAM_SQUARES } from "../../core/board";
import { defineModule, type RngFactory } from "../../core/module";
import type { GameConfig, GameState, SeatId, Ticker } from "../../core/types";
import { roundHalfEven } from "../../math/money";
import { BOURSE_INTERNAL_ACTIONS, BOURSE_OFF_TURN_ACTIONS, type BourseAction } from "./actions";
import type { BourseState } from "./state";
import { COMPANY_PARAMS, LOG } from "./params";
import { calibratedEarnings, peCyclical } from "./company";
import { addCrowdTotal, bourseOf, mustCompany, shiftRefLog, tradingRestriction } from "./market";
import { totalBuildSpend } from "./readers";
import { ensureCitySeries, issueBonds } from "./bonds";
import {
  buyBond,
  injunction,
  inviteWhiteKnight,
  ipo,
  issueBond,
  liquidateSeat,
  municipalise,
  newCompany,
  poisonPill,
  sellBond,
  setPayout,
  squeezeOut,
  tender,
  tenderOffer,
  withdrawTender,
} from "./corporate";
import { E3_OWN_TURN_ORDERS, assertOrderTerms, buy, cover, markShorts, openingBell, repayMargin, report, rumour, runMarginStep, sell, short } from "./trading";
import { chairLoan, repayChairLoan, settleChairClaim } from "./chair";
import { companyStartingCash, e3 } from "./edition3";
import { debtService, drawTip, earningsAndDividends, gazette, stockPrices, syncExternal, tickAll } from "./quarter";
import { eventsDrawsTips, tryDispatch } from "./integration";
import { maintenanceBp } from "./ops";
import { bourseNetWorth } from "./networth";
import { availableBourseActions, bourseDocket } from "./docket";

const ln1p = (bp: number) => detLn(1 + bp / 10000);

/**
 * Edition 3 (M1 rule 5): the cyclical listings are priced for the announced opening phase, so the
 * board opens at fair value: × P/E(opening) ÷ P/E(Expansion at 4%). Utilities list as printed.
 */
export function openingListingCents(config: GameConfig, ticker: Ticker, printed: number): number {
  if (!mayoralty(config) || COMPANY_PARAMS[ticker]?.model === "utility") return printed;
  const o = openingPoint(config);
  const k = peCyclical(o.baseBp, o.phase, true) / peCyclical(400, "expansion", true);
  return Math.max(1, roundHalfEven(printed * k));
}

function initState(config: GameConfig, rng: RngFactory): BourseState {
  const market = rng("market");
  const companies: BourseState["companies"] = {};
  const order: Ticker[] = [];
  for (const lc of listedCompanies(config)) {
    const prm = COMPANY_PARAMS[lc.ticker];
    companies[lc.ticker] = newCompany(lc.ticker, lc.name, prm?.model ?? "cyclical", openingListingCents(config, lc.ticker, lc.listingPrice), market);
    order.push(lc.ticker);
  }
  return {
    order,
    companies,
    counters: { tramLandings: 0, buildSpendSnapshot: 0, publicWorks: 0, scandalStories: 0, bigMovers: 0 },
    sigmaMultMilli: 1000,
    sigmaMultUntilQuarter: 0,
    maintenanceOverrideBp: null,
    maintenanceUntilTurn: 0,
    marginCalls: {},
    offers: {},
    lastOfferPrice: {},
    bondMeta: {},
    tips: {},
    rumours: [],
    trips: {},
    openingBell: {},
    scandal: {},
    reputation: {},
    defaultsSeen: [],
    macroSurprise: null,
    inquiries: [],
    basis: {},
  };
}

function inBp(ctx: { fail: (c: string, m: string) => never }, v: unknown, lo: number, hi: number, what: string): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) ctx.fail("INVALID_ARGUMENT", `${what} must be an integer in ${lo}..${hi}`);
  return v as number;
}

export const bourseModule = defineModule({
  name: "bourse",
  initState,
  internalActions: BOURSE_INTERNAL_ACTIONS,
  offTurnActions: BOURSE_OFF_TURN_ACTIONS,
  // Edition 3 (M1 rule 8): shares are bought, sold, shorted and covered on your own turn only.
  offTurnNarrowed: (state, type) => e3(state) && E3_OWN_TURN_ORDERS.includes(type),

  onGameStart(state, ctx) {
    const b = bourseOf(state);
    for (const t of b.order) {
      ctx.transfer("ECONOMY", t, companyStartingCash(state), "bourse:paidInCapital");
      const e = calibratedEarnings(state, t);
      b.companies[t]!.earningsHist = [e, e, e, e];
      b.companies[t]!.cashSnapshot = state.ledger.cash[t] ?? 0;
    }
    b.counters.buildSpendSnapshot = totalBuildSpend(state);
    ensureCitySeries(state, ctx, false);
  },

  handle(state, action: BourseAction, ctx) {
    const b = bourseOf(state);
    // Conditions (GAME_DESIGN §8.1, §15.1): a seat in Receivership or In Hiding places no
    // orders; it may still pay down a margin loan (a payment).
    const actor = (action as { seat?: unknown }).seat;
    if (
      typeof actor === "string" &&
      action.type !== "bourse/repayMargin" &&
      action.type !== "bourse/repayChairLoan" &&
      !(BOURSE_INTERNAL_ACTIONS as readonly string[]).includes(action.type)
    ) {
      const why = tradingRestriction(state, actor as SeatId);
      if (why) ctx.fail("BOURSE_RESTRICTED", why);
    }
    // Edition 3: an order at the price its slip showed (own-turn trading is the turn rule, below).
    if (action.type === "bourse/buy" || action.type === "bourse/sell" || action.type === "bourse/short" || action.type === "bourse/cover")
      assertOrderTerms(state, ctx, action.ticker, action.priceCents);
    switch (action.type) {
      // ---------------------------------------------------------------- player
      case "bourse/buy":
        return buy(state, ctx, action.seat, action.ticker, action.qty, action.borrow ?? 0);
      case "bourse/sell":
        if (typeof action.ticker !== "string" || !b.companies[action.ticker]) ctx.fail("BOURSE_UNKNOWN_TICKER", `${String(action.ticker)} is not listed`);
        sell(state, ctx, action.seat, action.ticker, action.qty);
        return;
      case "bourse/openingBell":
        return openingBell(state, ctx, action.seat, action.ticker, action.qty);
      case "bourse/repayMargin":
        return repayMargin(state, ctx, action.seat, action.ticker, action.cents);
      case "bourse/short":
        return short(state, ctx, action.seat, action.ticker, action.qty);
      case "bourse/cover":
        if (typeof action.ticker !== "string" || !b.companies[action.ticker]) ctx.fail("BOURSE_UNKNOWN_TICKER", `${String(action.ticker)} is not listed`);
        return cover(state, ctx, action.seat, action.ticker, action.qty);
      case "bourse/rumour":
        return rumour(state, ctx, action.seat, action.ticker, action.direction);
      case "bourse/report":
        return report(state, ctx, action.seat, action.target, action.ticker);
      case "bourse/buyBond":
        return buyBond(state, ctx, action.seat, action.bond, action.units);
      case "bourse/sellBond":
        return sellBond(state, ctx, action.seat, action.bond, action.units);
      case "bourse/issueBond":
        return issueBond(state, ctx, action.seat, action.units, action.quarters, action.issuer);
      case "bourse/ipo":
        return ipo(state, ctx, action.seat, action.ward, action.ticker, action.floatBp);
      case "bourse/tenderOffer":
        return tenderOffer(state, ctx, action.seat, action.ticker, action.priceCents, action.qty);
      case "bourse/tender":
        return tender(state, ctx, action.seat, action.offer, action.qty);
      case "bourse/withdrawTender":
        return withdrawTender(state, ctx, action.seat, action.offer);
      case "bourse/squeezeOut":
        return squeezeOut(state, ctx, action.seat, action.ticker);
      case "bourse/setPayout":
        return setPayout(state, ctx, action.seat, action.ticker, action.payoutBp);
      case "bourse/poisonPill":
        return poisonPill(state, ctx, action.seat, action.ticker);
      case "bourse/injunction":
        return injunction(state, ctx, action.seat, action.offer);
      case "bourse/inviteWhiteKnight":
        return inviteWhiteKnight(state, ctx, action.seat, action.offer);
      case "bourse/chairLoan":
        return chairLoan(state, ctx, action.seat, action.ticker, action.cents);
      case "bourse/repayChairLoan":
        return repayChairLoan(state, ctx, action.seat, action.ticker, action.cents);

      // ---------------------------------------------------------------- internal (other modules)
      case "bourse/shock": {
        const bp = inBp(ctx, action.bp, -9999, 100000, "bp");
        const targets = action.ticker === null ? b.order : [action.ticker];
        for (const t of targets) {
          const c = mustCompany(state, t);
          if (action.target === "price") shiftRefLog(c, ln1p(bp));
          else if (action.target === "quarterEnd") c.pendingShockE9 += roundHalfEven(ln1p(bp) * LOG);
          else if (action.target === "earnings") c.surpriseBp += bp;
          else if (action.target === "crowd") addCrowdTotal(c, ln1p(bp));
          else ctx.fail("INVALID_ARGUMENT", `unknown shock target ${String(action.target)}`);
        }
        ctx.emit({ type: "bourse/policy", ticker: action.ticker ?? "ALL", what: `shock:${action.target}`, value: bp });
        return;
      }
      case "bourse/sigma":
        b.sigmaMultMilli = inBp(ctx, action.multMilli, 1, 10000, "multMilli");
        b.sigmaMultUntilQuarter = state.clock.quarter + Math.max(0, inBp(ctx, action.quarters, 1, 40, "quarters") - 1);
        return;
      case "bourse/maintenance":
        b.maintenanceOverrideBp = inBp(ctx, action.bp, 0, 9900, "bp");
        b.maintenanceUntilTurn = state.turn.turnNumber + inBp(ctx, action.turns, 0, 1000, "turns");
        // Banking's margin loans follow the same card, for the same turns.
        tryDispatch(ctx, { type: "banking/setMaintenance", bp: action.bp, quarters: 1, turns: inBp(ctx, action.turns, 0, 1000, "turns") });
        return;
      case "bourse/fixedCost":
        mustCompany(state, action.ticker).fixedCostAdj += inBp(ctx, action.cents, -10_000_000, 10_000_000, "cents");
        return;
      case "bourse/news":
        if (action.kind === "scandalStory") b.counters.scandalStories += inBp(ctx, action.count, 0, 100, "count");
        return;
      case "bourse/publicWorks":
        b.counters.publicWorks += inBp(ctx, action.cents, 0, 1_000_000_000, "cents");
        return;
      case "bourse/wardLevy": {
        mustCompany(state, action.ticker);
        const levy = (b.counters.levy ??= {});
        levy[action.ticker] = (levy[action.ticker] ?? 0) + inBp(ctx, action.cents, 0, 1_000_000_000, "cents");
        return;
      }
      case "bourse/tariff": {
        const c = mustCompany(state, action.ticker);
        const m = inBp(ctx, action.multMilli, 1, 100000, "multMilli");
        if (m > c.tariffMilli && state.clock.quarter <= c.rateFreezeUntilQuarter) ctx.fail("ILLEGAL_ACTION", `${action.ticker} rates are frozen`);
        c.tariffMilli = m;
        c.expectedTariffMilli = null;
        ctx.emit({ type: "bourse/policy", ticker: action.ticker, what: "tariff", value: m });
        return;
      }
      case "bourse/expectedTariff": {
        const c = mustCompany(state, action.ticker);
        c.expectedTariffMilli = action.multMilli === null ? null : inBp(ctx, action.multMilli, 1, 100000, "multMilli");
        return;
      }
      case "bourse/windfallLevy": {
        const c = mustCompany(state, action.ticker);
        c.windfallLevyBp = inBp(ctx, action.bp, 0, 10000, "bp");
        c.windfallLevyUntilQuarter = state.clock.quarter + inBp(ctx, action.quarters, 1, 40, "quarters") - 1;
        ctx.emit({ type: "bourse/policy", ticker: action.ticker, what: "windfallLevy", value: action.bp });
        return;
      }
      case "bourse/rateFreeze": {
        const c = mustCompany(state, action.ticker);
        c.rateFreezeUntilQuarter = state.clock.quarter + inBp(ctx, action.quarters, 1, 40, "quarters") - 1;
        return;
      }
      case "bourse/franchiseExtension": {
        const c = mustCompany(state, action.ticker);
        c.usageMultMilli = roundHalfEven((c.usageMultMilli * (10000 + inBp(ctx, action.bp, -9000, 100000, "bp"))) / 10000);
        return;
      }
      case "bourse/municipalise":
        return municipalise(state, ctx, action.ticker, action.fairBp);
      case "bourse/drawTip":
        if (!state.seats.some((s) => s.id === action.seat)) ctx.fail("INVALID_ARGUMENT", `no seat ${action.seat}`);
        drawTip(state, ctx, action.seat, action.source === "harbourmaster" ? "harbourmaster" : "card");
        return;
      case "bourse/delayOffer": {
        const o = b.offers[action.offer];
        if (!o) return ctx.fail("BOURSE_NO_OFFER", `no open offer ${action.offer}`);
        o.closesQuarter += 1;
        ctx.emit({ type: "bourse/offerDelayed", offer: o.id, closesQuarter: o.closesQuarter });
        return;
      }
      case "bourse/liquidate":
        return liquidateSeat(state, ctx, action.seat);
      case "bourse/settleClaim":
        return settleChairClaim(state, ctx, action.position, action.paidCents);
      case "bourse/issueCityBonds":
        issueBonds(state, ctx, "EXCHEQUER", inBp(ctx, action.quarters, 4, 16, "quarters"), inBp(ctx, action.units, 1, 1_000_000, "units"));
        return;
      default:
        ctx.fail("UNKNOWN_ACTION", `bourse does not handle ${(action as { type: string }).type}`);
    }
  },

  onLand(state, seat, square, ctx) {
    const b = bourseOf(state);
    if (TRAM_SQUARES.includes(square)) b.counters.tramLandings += 1;
    // The events module owns the Market Tip deck when present (it draws on this square itself).
    if (square === SQUARE_BOURSE && !eventsDrawsTips(state)) drawTip(state, ctx, seat, "bourse");
  },

  onTurnEnd(state, _seat, ctx) {
    syncExternal(state, ctx);
    tickAll(state, ctx);
  },

  onCloseOfBusiness(state, seat, step, ctx) {
    if (step !== "margin") return;
    runMarginStep(state, ctx, seat, maintenanceBp(state) / 10000);
    markShorts(state, ctx, seat);
  },

  onQuarterEnd(state, step, ctx) {
    switch (step) {
      case "debtService":
        return debtService(state, ctx);
      case "earningsDividends":
        return earningsAndDividends(state, ctx);
      case "stockPrices":
        return stockPrices(state, ctx);
      case "gazette":
        return gazette(state);
      default:
        return;
    }
  },

  netWorthContribution(state, entity) {
    return bourseNetWorth(state as GameState, entity);
  },

  availableActions(state, seat) {
    return availableBourseActions(state as GameState, seat);
  },

  docketLines(state, seat) {
    return bourseDocket(state, seat);
  },
});

// ------------------------------------------------------------------ Public API for other modules and the UI

export { refPriceCents, midPriceCents, liquidationValue, replacementCost, quote, bourseOf, companyOf } from "./market";
export { fairValueCents, peCyclical, peUtility, quarterPnl, trailingEps } from "./company";
export { riskFreeCurve, riskFreeYield, issuerYield, expectedRatePath, nextBaseRate } from "./rates";
export { bondFair, dealerUnitPrice, dealerTotal, issueTerms, bondAssets, bondLiabilities } from "./bonds";
export { marginRatio, forcedSaleSize } from "./trading";
export { controllerOf, lendable, maintenanceBp, chairLockedShares } from "./ops";
export { chairLoanOf, chairLoanRoom, chairLocked, chairLoansOutstanding, chairCarryDue } from "./chair";
export * from "./edition3";
export { companySpareCash, netCashPerShare } from "./company";
export { ipoValuation, ipoEligibility, minOfferPrice, sharesToControl, bondIssueCheck, approxLiquidationNetWorth } from "./corporate";
export { bourseDocket, type BourseDocketItem } from "./docket";
export { bourseNetWorth } from "./networth";
export { BOURSE_INTERNAL_ACTIONS } from "./actions";
