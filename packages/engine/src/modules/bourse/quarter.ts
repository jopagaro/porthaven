/**
 * Quarter-end steps owned by the bourse (GAME_DESIGN §3.6):
 *   1 debtService        bond coupons/maturities/defaults, margin interest, short fees, MBP refinancing
 *   4 earningsDividends  company P&L (§8.1–8.2, §8.11) and dividends (§8.6)
 *   5 stockPrices        tender offers close, recalls, mean reversion + news + ex-dividend (§8.4)
 *  11 gazette            housekeeping
 * plus the per-roll ticks and Market Tips (GAME_DESIGN §5.6, §17.3).
 */
import { detLn } from "../../math/det";
import { roundHalfEven } from "../../math/money";
import { nextFloat, nextInt } from "../../math/rng";
import type { ModuleContext } from "../../core/module";
import { positionsOf, shareholders } from "../../core/tables";
import type { EntityId, GameState, SeatId } from "../../core/types";
import {
  BIG_MOVER_LOG,
  COMPANY_RESERVE,
  DIVIDEND_CASH_BUFFER,
  HARBOURMASTER_CRASH_BP,
  HARBOURMASTER_CRASH_CHANCE,
  LOG,
  MINORITY_OPPRESSION_REP,
  RECALL_CHANCE,
  SHORT_FEE_PER_QUARTER,
  TIP_DECK,
  TIP_PGZ_BONUS,
  TIP_TRUE,
  TIP_TRUE_HARBOURMASTER,
  TIP_TRUE_SPECULATOR,
} from "./params";
import { macroView, totalBuildSpend } from "./readers";
import { bourseOf, mustCompany, outstanding, quarterEndUpdate, refCents, tickCompany } from "./market";
import { billEarningsMult, corporateTax, fairValueCents, mbpLinked, pnlInputs, quarterPnl, utilityPolicy } from "./company";
import { cureDefaults, ensureCitySeries, serviceBonds } from "./bonds";
import { addReputation, controllerOf, fundCompany, fundMbp, pgzControlledBy, shortQty } from "./ops";
import { inReceivership, politicsMunicipalised, tryDispatch } from "./integration";
import { cover } from "./trading";
import { closeOffer } from "./corporate";
import type { TipState } from "./state";

// ------------------------------------------------------------------ 1. Debt service

export function debtService(state: GameState, ctx: ModuleContext): void {
  syncExternal(state, ctx);
  cureDefaults(state, ctx);
  serviceBonds(state, ctx, (issuer, need) => {
    if (bourseOf(state).companies[issuer]) return fundCompany(state, ctx, issuer, need, true);
    return false;
  });
  const base = macroView(state).baseBp;
  const mbp = bourseOf(state).companies.MBP;
  for (const p of Object.values(state.positions)) {
    if (p.module !== "bourse" || p.status !== "open") continue;
    if (p.kind === "margin" && p.principal > 0) {
      const spread = typeof p.terms.spreadBp === "number" ? p.terms.spreadBp : 300;
      const interest = roundHalfEven((p.principal * (base + spread)) / 40000);
      ctx.transfer(p.debtor, "MBP", interest, "bourse:marginInterest", { allowNegative: true, ref: p.id });
    } else if (p.kind === "short") {
      const fee = roundHalfEven(SHORT_FEE_PER_QUARTER * refCents(mustCompany(state, String(p.terms.ticker))) * Number(p.terms.qty));
      ctx.transfer(p.debtor, "MBP", fee, "bourse:shortFee", { allowNegative: true, ref: p.id });
      if (mbp) mbp.feesThisQuarter += fee;
    }
  }
  // MBP pays the base rate on its Exchequer refinancing, then repays it from surplus cash.
  const refi = positionsOf(state, "MBP", "debtor", { module: "bourse", kind: "mbpRefinance" })[0];
  if (refi && refi.principal > 0) {
    const interest = roundHalfEven((refi.principal * base) / 40000);
    ctx.transfer("MBP", "EXCHEQUER", interest, "bourse:mbpRefinanceInterest", { allowNegative: true, ref: refi.id });
    const cash = state.ledger.cash.MBP ?? 0;
    if (cash < 0) fundMbp(state, ctx, 0);
    const surplus = (state.ledger.cash.MBP ?? 0) - COMPANY_RESERVE;
    const repay = Math.min(refi.principal, Math.max(0, surplus));
    if (repay > 0) {
      ctx.transfer("MBP", "EXCHEQUER", repay, "bourse:mbpRefinanceRepay", { ref: refi.id });
      refi.principal -= repay;
    }
  }
  ensureCitySeries(state, ctx, true);
}

// ------------------------------------------------------------------ 4. Earnings and dividends

export function earningsAndDividends(state: GameState, ctx: ModuleContext): void {
  const b = bourseOf(state);
  const x = pnlInputs(state);
  const earnings: Record<string, number> = {};
  const linked = mbpLinked(state);
  for (const t of b.order) {
    const c = b.companies[t]!;
    const p = quarterPnl(state, t, x);
    const ebt = p.ebt + Math.abs(p.ebt) * (c.surpriseBp / 10000 + (billEarningsMult(state, t) - 1));
    const surprise = ebt - p.ebt;
    const posts: Array<{ from: EntityId; to: EntityId; cents: number }> = [];
    const rev = roundHalfEven(p.revenueCash);
    if (rev > 0) posts.push({ from: "ECONOMY", to: t, cents: rev });
    const costs = roundHalfEven(p.costs);
    if (costs > 0) posts.push({ from: t, to: "ECONOMY", cents: costs });
    const interest = roundHalfEven(p.interest);
    if (interest > 0 && t !== "MBP") posts.push({ from: t, to: "MBP", cents: interest });
    const s = roundHalfEven(surprise);
    if (s > 0) posts.push({ from: "ECONOMY", to: t, cents: s });
    if (s < 0) posts.push({ from: t, to: "ECONOMY", cents: -s });
    if (posts.length) ctx.post(posts, "bourse:operations", { allowNegative: true, ref: t });
    const ebtCents = roundHalfEven(ebt);
    const tx = corporateTax(ebtCents, c.lossCarryForward);
    const levy = c.model === "utility" ? roundHalfEven((utilityPolicy(state, c).levyBp * Math.max(0, ebtCents)) / 10000) : 0;
    ctx.post({ from: t, to: "EXCHEQUER", cents: tx.tax + levy }, "bourse:corporateTax", { allowNegative: true, ref: t });
    c.lossCarryForward = tx.lossCF;
    const E = ebtCents - tx.tax - levy;
    if ((state.ledger.cash[t] ?? 0) < 0) fundCompany(state, ctx, t, 0);
    c.earningsHist.push(E);
    while (c.earningsHist.length > 4) c.earningsHist.shift();
    c.lastRevenue = roundHalfEven(p.revenueCash + p.revenueNoncash);
    c.lastEbt = ebtCents;
    c.surpriseBp = 0;
    earnings[t] = E;
    const fair = fairValueCents(state, t);
    ctx.emit({
      type: "bourse/earnings",
      ticker: t,
      revenue: c.lastRevenue,
      ebt: ebtCents,
      tax: tx.tax + levy,
      earnings: E,
      eps: E / Math.max(1, outstanding(state, t)),
      fairCents: roundHalfEven(fair),
    });
  }
  const mbp = b.companies.MBP;
  if (mbp) {
    b.defaultsSeen.push(...linked.newDefaults);
    mbp.feesThisQuarter = 0;
  }
  // Dividends (§8.6): D = payout × max(0, E), keeping cash ≥ D + ƒ500; DPS = floor(D / shares).
  for (const t of b.order) {
    const c = b.companies[t]!;
    const E = earnings[t] ?? 0;
    let D = roundHalfEven((c.payoutBp * Math.max(0, E)) / 10000);
    const cash = state.ledger.cash[t] ?? 0;
    if (cash < D + DIVIDEND_CASH_BUFFER) D = Math.max(0, cash - DIVIDEND_CASH_BUFFER);
    const n = outstanding(state, t);
    const dps = n > 0 ? Math.floor(D / n) : 0;
    c.lastDpsCents = dps;
    if (dps > 0) {
      const holders = shareholders(state, t).filter((h) => h.entity !== t);
      ctx.post(
        holders.map((h) => ({ from: t, to: h.entity, cents: dps * h.qty })),
        "bourse:dividend",
        { ref: t },
      );
      // Short sellers pay the dividend on the borrowed shares to the lender (the public).
      for (const p of Object.values(state.positions))
        if (p.module === "bourse" && p.kind === "short" && p.status === "open" && p.terms.ticker === t)
          ctx.transfer(p.debtor, "ECONOMY", dps * Number(p.terms.qty), "bourse:shortDividend", { allowNegative: true, ref: p.id });
      ctx.emit({ type: "bourse/dividend", ticker: t, dps, total: dps * holders.reduce((a, h) => a + h.qty, 0) });
    }
    // Minority oppression: a controlling holder paying 0% while others hold shares.
    const ctl = controllerOf(state, t);
    if (ctl && c.payoutBp === 0 && E > 0 && shareholders(state, t).some((h) => h.entity !== ctl))
      addReputation(state, ctx, ctl, MINORITY_OPPRESSION_REP, `minority oppression at ${t}`);
    // Company loans are repaid from cash above the ƒ1,000 reserve.
    if (t !== "MBP") {
      const loan = positionsOf(state, t, "debtor", { module: "bourse", kind: "companyLoan" })[0];
      if (loan && loan.principal > 0) {
        const repay = Math.min(loan.principal, Math.max(0, (state.ledger.cash[t] ?? 0) - COMPANY_RESERVE));
        if (repay > 0) {
          ctx.transfer(t, "MBP", repay, "bourse:companyLoanRepay", { ref: loan.id });
          loan.principal -= repay;
        }
      }
    }
    c.cashSnapshot = state.ledger.cash[t] ?? 0;
    c.nonOperating = 0;
  }
  b.counters.tramLandings = 0;
  b.counters.publicWorks = 0;
  b.counters.scandalStories = 0;
  b.counters.buildSpendSnapshot = totalBuildSpend(state);
}

// ------------------------------------------------------------------ 5. Stock prices

export function stockPrices(state: GameState, ctx: ModuleContext): void {
  const b = bourseOf(state);
  const q = state.clock.quarter;
  for (const o of Object.values(b.offers)) if (o.closesQuarter <= q) closeOffer(state, ctx, o);
  // Recalls: while a takeover is in play, each short on the target has a 10% chance per quarter of a buy-in.
  const rng = ctx.rng("bourse");
  for (const o of Object.values(b.offers))
    for (const p of Object.values(state.positions)) {
      if (p.module !== "bourse" || p.kind !== "short" || p.status !== "open" || p.terms.ticker !== o.ticker) continue;
      if (nextFloat(rng) < RECALL_CHANCE) {
        const qty = Number(p.terms.qty);
        cover(state, ctx, p.debtor as SeatId, o.ticker, qty, "buyIn");
        ctx.emit({ type: "bourse/shortRecalled", seat: p.debtor as SeatId, ticker: o.ticker, qty });
      }
    }
  b.counters.bigMovers = 0;
  for (const t of b.order) {
    const c = b.companies[t]!;
    const fair = fairValueCents(state, t);
    let shock = c.pendingShockE9 / LOG;
    c.pendingShockE9 = 0;
    c.scheduledShocks = c.scheduledShocks.filter((s) => {
      if (s.quarter > q) return true;
      shock += s.e9 / LOG;
      return false;
    });
    const before = c.quarterOpenE4;
    quarterEndUpdate(c, fair, shock);
    const move = detLn(c.refE4 / Math.max(1, before));
    if (Math.abs(move) >= BIG_MOVER_LOG) b.counters.bigMovers += 1;
    c.quarterOpenE4 = c.refE4;
    ctx.emit({ type: "bourse/priceUpdate", ticker: t, refCents: roundHalfEven(refCents(c)), fairCents: roundHalfEven(fair), changeBp: roundHalfEven(move * 10000) });
  }
}

// ------------------------------------------------------------------ 11. Gazette housekeeping

export function gazette(state: GameState): void {
  const b = bourseOf(state);
  const q = state.clock.quarter;
  for (const s of Object.keys(b.tips) as SeatId[]) {
    const list = b.tips[s]!.filter((t) => q - t.drawnQuarter < 4);
    if (list.length) b.tips[s] = list;
    else delete b.tips[s];
  }
  b.rumours = b.rumours.filter((r) => state.turn.turnNumber - r.turn <= 32);
  if (b.inquiries.length > 20) b.inquiries.splice(0, b.inquiries.length - 20);
  if (b.macroSurprise && b.macroSurprise.quarter < q) b.macroSurprise = null;
}

// ------------------------------------------------------------------ Ticks (one per turn ≈ one per roll)

export function tickAll(state: GameState, ctx: ModuleContext): void {
  const b = bourseOf(state);
  const rng = ctx.rng("market");
  for (const t of b.order) {
    const c = b.companies[t]!;
    if (c.municipalised) continue;
    tickCompany(state, c, rng);
  }
}

// ------------------------------------------------------------------ Market Tips (GAME_DESIGN §5.6, §17.3)

export function tipTruth(state: Readonly<GameState>, seat: SeatId, source: TipState["source"]): number {
  const s = state.seats.find((x) => x.id === seat);
  let p = source === "harbourmaster" ? TIP_TRUE_HARBOURMASTER : s?.background === "speculator" ? TIP_TRUE_SPECULATOR : TIP_TRUE;
  if (pgzControlledBy(state, seat)) p += TIP_PGZ_BONUS;
  return p;
}

export function drawTip(state: GameState, ctx: ModuleContext, seat: SeatId, source: TipState["source"]): TipState {
  const b = bourseOf(state);
  const rng = ctx.rng("bourse");
  const card = TIP_DECK[nextInt(rng, 0, TIP_DECK.length - 1)]!;
  const founders = b.order.filter((t) => !b.companies[t]!.municipalised && b.companies[t]!.model !== "ipo");
  const ticker = card.ticker ?? (card.effect === "macro" || founders.length === 0 ? null : founders[nextInt(rng, 0, founders.length - 1)]!);
  const genuine = nextFloat(rng) < tipTruth(state, seat, source);
  let direction: 1 | -1 = card.bp < 0 ? -1 : 1;
  if (card.effect === "macro") direction = nextInt(rng, 0, 1) === 1 ? 1 : -1;
  let revealsShort: boolean | null = null;
  const q = state.clock.quarter;
  if (card.effect === "shortInfo" && ticker) {
    const actual = Object.values(state.positions).some(
      (p) => p.module === "bourse" && p.kind === "short" && p.status === "open" && p.terms.ticker === ticker && p.debtor !== seat,
    );
    revealsShort = genuine ? actual : !actual;
  }
  if (genuine && ticker) {
    const c = b.companies[ticker];
    if (c) {
      if (card.effect === "earnings") c.surpriseBp += card.bp;
      if (card.effect === "takeover") c.scheduledShocks.push({ quarter: q, e9: roundHalfEven(detLn(1 + card.bp / 10000) * LOG) });
      if (card.effect === "harbourmaster") {
        c.scheduledShocks.push({ quarter: q, e9: roundHalfEven(detLn(1 + card.bp / 10000) * LOG) });
        if (nextFloat(rng) < HARBOURMASTER_CRASH_CHANCE)
          c.scheduledShocks.push({ quarter: q + 1, e9: roundHalfEven(detLn(1 + HARBOURMASTER_CRASH_BP / 10000) * LOG) });
      }
    }
  }
  if (genuine && card.effect === "macro") {
    b.macroSurprise = { quarter: q + 1, bp: direction * card.bp };
    tryDispatch(ctx, { type: "macro/scheduleSurprise", deltaBp: direction * card.bp, source: "bourse:tip", seat });
  }
  const tip: TipState = {
    id: ctx.nextId("TIP"),
    card: card.id,
    text: card.text.replace("{T}", ticker ?? ""),
    ticker,
    direction,
    genuine,
    source,
    drawnTurn: state.turn.turnNumber,
    drawnQuarter: q,
    revealsShort,
  };
  (b.tips[seat] ??= []).push(tip);
  ctx.emit({ type: "bourse/tip", seat, tip: tip.id, text: tip.text, ticker, direction });
  return tip;
}


// ------------------------------------------------------------------ Keeping up with other modules

/**
 * Politics municipalises a utility by moving the shares itself: mark the company
 * and buy in any bourse shorts on it. A seat in receivership or bankrupt has its
 * shorts bought in from escrow (the surplus collateral goes back to the seat for
 * the receiver).
 */
export function syncExternal(state: GameState, ctx: ModuleContext): void {
  const b = bourseOf(state);
  for (const t of b.order) {
    const c = b.companies[t]!;
    if (c.municipalised || !politicsMunicipalised(state, t)) continue;
    for (const p of Object.values(state.positions))
      if (p.module === "bourse" && p.kind === "short" && p.status === "open" && p.terms.ticker === t)
        cover(state, ctx, p.debtor as SeatId, t, shortQty(p), "buyIn");
    for (const o of Object.values(b.offers))
      if (o.ticker === t) {
        if (o.escrowCents > 0) ctx.transfer("ESCROW", o.bidder, o.escrowCents, "bourse:offerRefund", { ref: o.id });
        delete b.offers[o.id];
      }
    c.municipalised = true;
    ctx.emit({ type: "bourse/municipalised", ticker: t, priceCents: roundHalfEven(refCents(c)) });
  }
  for (const p of Object.values(state.positions)) {
    if (p.module !== "bourse" || p.kind !== "short" || p.status !== "open") continue;
    const seat = p.debtor as SeatId;
    const st = state.seats.find((s) => s.id === seat);
    if (st && (st.status === "bankrupt" || inReceivership(state, seat))) cover(state, ctx, seat, String(p.terms.ticker), shortQty(p), "buyIn");
  }
}
