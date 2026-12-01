/**
 * The banking part of the in-game Docket. `bankingDocket` lists candidate actions
 * with a label, an effect line and, when unavailable, the reason; the module's
 * availableActions() returns only the available ones (they apply without error,
 * because both use bankingRefusal).
 */
import { effectiveAnnual, formatFlorins, type Cents } from "../../math/money";
import { square } from "../../core/board";
import type { DocketItem } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { BANKING_ANSWER_ACTIONS, BANKING_OFF_TURN_ACTIONS, type BankingAction } from "./actions";
import { greyByTurn } from "../../core/turnRules";
import { T, bankingPositions, bk, owedNow } from "./common";
import { HM_BODYGUARDS, HM_POLICE } from "./constants";
import { hmCapacity, mortgageSpreadBp, effectiveRating, termCapacity, termLoanQuote, unpledgedDeeds } from "./credit";
import { hmLoanOf, hmNewRateQBp, reportChancePct } from "./harbourmaster";
import { rescueTargets } from "./insolvency";
import { lockedShares, marginHeadroom, nextInstalment, sharesToRestoreWithImpact } from "./loans";
import { fullExchangeOn } from "../../core/config";
import { annuityPaymentExact } from "../../finance/finance";
import { roundHalfEven } from "../../math/money";
import { baseRateBp } from "./readers";
import { assessedValue, shareMarketValue } from "./valuation";
import { bankingRefusal, propertyModuleLive } from "./validate";
import { mayoralty } from "../../core/edition";
import { bidCeilingBp, bidFloorBp, deedPledged, pledgeValue, requestOf, tableRequests } from "./table";
import { TABLE_MIN_CENTS, TABLE_PLEDGE_MAX_X, TABLE_RATE_STEP_BP, TABLE_STEP_CENTS, TABLE_TERMS } from "./constants";

export interface BankingDocketEntry extends DocketItem {
  action: BankingAction;
  /** One-line cost / effect for the Docket. */
  effect: string;
  available: boolean;
  /** Why it is unavailable (null when available). */
  reason: string | null;
}

const ƒ = (c: Cents) => formatFlorins(c);
const pct = (bp: number) => `${(bp / 100).toFixed(2)}%`;

function entry(state: Readonly<GameState>, action: BankingAction, label: string, group: string, effect: string, cost?: Cents): BankingDocketEntry {
  const refusal = bankingRefusal(state, action);
  const e: BankingDocketEntry = { action, label, group, effect, hint: effect, available: refusal === null, reason: refusal ? refusal.message : null };
  if (cost !== undefined) e.cost = cost;
  return e;
}

const CREDIT_LINES: readonly string[] = ["banking/takeLoan", "banking/mortgage", "banking/marginBorrow", "banking/hmBorrow"];

/** What banking's reconcile (run before any banking action) will take from `seat` on due-on-sale (mirrors index.ts). */
function reconcileDue(state: Readonly<GameState>, seat: SeatId): Cents {
  let due = 0;
  for (const p of bankingPositions(state, { debtor: seat, loan: ["mortgage", "termLoan"] })) {
    const t = T(p);
    if (t.foreclosure !== null) continue;
    if (t.loan === "mortgage") {
      if (p.collateral?.kind === "lot" && state.lots[p.collateral.square]!.owner !== seat) due += owedNow(state, p);
    } else if (!bk(state).receiverships[seat] && t.pledged.some((sq) => state.lots[sq]!.owner !== seat)) {
      const gone = t.pledged.filter((sq) => state.lots[sq]!.owner !== seat);
      const kept = t.pledged.filter((sq) => state.lots[sq]!.owner === seat);
      const goneValue = gone.reduce((a, sq) => a + assessedValue(state, sq), 0);
      const allValue = goneValue + kept.reduce((a, sq) => a + assessedValue(state, sq), 0);
      const owed = owedNow(state, p);
      due += kept.length === 0 || allValue <= 0 ? owed : Math.min(owed, roundHalfEven((owed * goneValue) / allValue));
    }
  }
  return due;
}

function floorTo(c: Cents, step: Cents): Cents {
  return Math.floor(c / step) * step;
}

export function bankingDocket(state: Readonly<GameState>, seat: SeatId): BankingDocketEntry[] {
  return greyByTurn({ name: "banking", offTurnActions: BANKING_OFF_TURN_ACTIONS, answerActions: BANKING_ANSWER_ACTIONS }, state, rawBankingDocket(state, seat));
}

function rawBankingDocket(state: Readonly<GameState>, seat: SeatId): BankingDocketEntry[] {
  if (state.status !== "playing" || state.seats.find((s) => s.id === seat)?.status !== "active") return [];
  const out: BankingDocketEntry[] = [];
  const cash = state.ledger.cash[seat] ?? 0;
  const b = bk(state);

  // ---- MBP term loans
  const quote = termLoanQuote(state, seat);
  const free = unpledgedDeeds(state, seat);
  const cap = termCapacity(state, seat, free);
  const pledge = cap.securedOnly ? free : [];
  const amounts = [...new Set([floorTo(cap.capacity, 1000), floorTo(Math.floor(cap.capacity / 2), 1000)])].filter((x) => x > 0);
  if (amounts.length === 0) {
    out.push(entry(state, { type: "banking/takeLoan", seat, cents: 100_00, quarters: 8, pledge }, "Borrow from MBP", "Loans", `Limit ${ƒ(cap.capacity)} (rated ${cap.rating})`));
  }
  for (const cents of amounts) {
    for (const quarters of cents === amounts[0] ? [4, 8, 12] : [8]) {
      const rate = quote?.rateBp ?? 0;
      const pay = roundHalfEven(annuityPaymentExact(cents, rate, quarters));
      out.push(
        entry(
          state,
          { type: "banking/takeLoan", seat, cents, quarters, pledge },
          `Borrow ${ƒ(cents)} from MBP over ${quarters} quarters`,
          "Loans",
          `+${ƒ(cents)} now; ${quarters} payments of ${ƒ(pay)} at ${pct(rate)} p.a. fixed (${(effectiveAnnual(rate) * 100).toFixed(2)}% effective)${pledge.length ? "; secured on your deeds" : ""}`,
        ),
      );
    }
  }

  if (mayoralty(state.config)) out.push(...tableLines(state, seat, cap.capacity));

  // ---- Mortgages and redemption (banking's own lines only run without the property module, which then owns deed
  // mortgages: listing them too would put a second, always-greyed "Mortgage X" and a duplicate "Redeem X" beside its)
  const mortRate = baseRateBp(state) + mortgageSpreadBp(state, seat, effectiveRating(state, seat));
  const ownMortgages = !propertyModuleLive(state);
  for (const lot of ownMortgages ? state.lots : []) {
    if (lot.owner !== seat) continue;
    const s = square(lot.square);
    if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") continue;
    if (!lot.mortgaged) {
      out.push(
        entry(state, { type: "banking/mortgage", seat, square: lot.square }, `Mortgage ${s.name}`, "Loans", `+${ƒ(s.mortgageValue)} now; interest-only at base + ${pct(mortRate - baseRateBp(state))} (${pct(mortRate)} p.a., floating)`),
      );
    }
  }
  for (const p of ownMortgages ? bankingPositions(state, { debtor: seat, loan: "mortgage" }) : []) {
    if (p.collateral?.kind !== "lot") continue;
    const owed = owedNow(state, p);
    out.push(entry(state, { type: "banking/redeem", seat, square: p.collateral.square }, `Redeem ${square(p.collateral.square).name}`, "Loans", `Pay ${ƒ(owed)} (principal + accrued)`, owed));
  }

  // ---- Repayments
  for (const p of bankingPositions(state, { debtor: seat })) {
    const t = T(p);
    if (t.loan === "mbpRefi" || t.loan === "mortgage") continue;
    const owed = owedNow(state, p);
    const name = t.loan === "harbourmaster" ? "the Harbourmaster" : t.loan === "hmNote" ? `${p.creditor}'s note` : t.loan === "marginLoan" ? `margin loan (${t.ticker})` : t.loan === "deficiency" ? "foreclosure deficiency" : "MBP term loan";
    out.push(entry(state, { type: "banking/repay", seat, position: p.id, cents: owed }, `Repay ${name} in full`, t.loan === "harbourmaster" ? "Harbourmaster" : "Loans", `Pay ${ƒ(owed)}; next instalment would be ${ƒ(t.loan === "harbourmaster" ? owed : nextInstalment(state, p))}`, owed));
    if (cash > 0 && cash < owed)
      out.push(entry(state, { type: "banking/repay", seat, position: p.id, cents: cash }, `Pay ${ƒ(cash)} toward ${name}`, t.loan === "harbourmaster" ? "Harbourmaster" : "Loans", "Applied to fees, arrears, interest, then principal", cash));
  }

  // ---- Margin
  const book = state.shares.holdings[seat] ?? {};
  for (const ticker of fullExchangeOn(state.config) ? Object.keys(book).sort() : []) {
    const qty = (book[ticker] ?? 0) - lockedShares(state, seat, ticker);
    if (qty <= 0) continue;
    const room = floorTo(marginHeadroom(state, seat, ticker, qty), 100);
    if (room <= 0) continue;
    out.push(entry(state, { type: "banking/marginBorrow", seat, ticker, qty, cents: room }, `Borrow ${ƒ(room)} on margin against ${qty} ${ticker}`, "Margin", `Floating at base + 3%; called if equity falls below 30% of ${ƒ(shareMarketValue(state, ticker, qty))}`));
  }
  for (const p of bankingPositions(state, { debtor: seat, loan: "marginLoan" })) {
    const t = T(p);
    const qty = t.callTurn !== null ? sharesToRestoreWithImpact(state, p) : 0;
    if (qty > 0) out.push(entry(state, { type: "banking/marginSell", seat, position: p.id, qty }, `Meet the margin call: sell ${qty} ${t.ticker}`, "Margin", "Restores 50% equity before the forced sale"));
  }

  // ---- The Harbourmaster
  if (state.config.rules.harbourmaster) {
    const hmCap = hmCapacity(state, seat);
    const qbp = hmNewRateQBp(state, seat);
    const sizes = [...new Set([25_000, 50_000, 100_000, floorTo(hmCap, 1000)])].filter((x) => x > 0 && x <= Math.max(hmCap, 25_000)).sort((x, y) => x - y);
    for (const cents of sizes)
      out.push(entry(state, { type: "banking/hmBorrow", seat, cents }, `Ring the Harbourmaster for ${ƒ(cents)}`, "Harbourmaster", `Cash now, no questions; ${qbp / 100}% a quarter compounding (${(effectiveAnnual(qbp * 4) * 100).toFixed(2)}% effective); due end of next quarter`));
    const hm = hmLoanOf(state, seat);
    if (hm) {
      const t = T(hm);
      out.push(entry(state, { type: "banking/hmSetRollover", seat, auto: !t.autoRollover }, t.autoRollover ? "Stop rolling the shark loan over" : "Roll the shark loan over when due", "Harbourmaster", t.autoRollover ? "At the due date the whole balance is collected; if you can't pay it, the ladder starts" : "Pay interest only at the due date; the rate rises 5 points"));
      out.push(entry(state, { type: "banking/hmReport", seat }, "Report the Harbourmaster to the police", "Harbourmaster", `${reportChancePct(state, seat)}% chance the debt is erased (scandal +10); failure means Arson, and the police will not listen twice`));
      out.push(entry(state, { type: "banking/hireBodyguards", seat }, "Hire bodyguards this quarter", "Harbourmaster", "Blocks one Visit or Arson", HM_BODYGUARDS));
      out.push(entry(state, { type: "banking/payPoliceChief", seat }, "Pay off the police chief this quarter", "Harbourmaster", mayoralty(state.config) ? "Escalation every 2 turns; report odds +20%; break-ins on your lots halved; the first Investigation vote against you this quarter fails. Chance it comes out: 15%; if it does, the Gazette names you at the quarter-end: scandal +15 and an Investigation" : "Escalation every 2 turns; report odds +20%; scandal +3", HM_POLICE));
      for (const sq of free) {
        if (state.lots[sq]!.underConstruction) continue;
        const v = assessedValue(state, sq);
        out.push(entry(state, { type: "banking/hmPayInKind", seat, asset: { kind: "lot", square: sq } }, `Settle with the deed to ${square(sq).name}`, "Harbourmaster", `Taken at 60% of ${ƒ(v)}`));
      }
      for (const ticker of Object.keys(book).sort()) {
        const qty = (book[ticker] ?? 0) - lockedShares(state, seat, ticker);
        if (qty > 0) out.push(entry(state, { type: "banking/hmPayInKind", seat, asset: { kind: "shares", ticker, qty } }, `Settle with ${qty} ${ticker} shares`, "Harbourmaster", `Taken at 60% of ${ƒ(shareMarketValue(state, ticker, qty))}`));
      }
    }
    if (b.hm.seats[seat]?.smugglingOfferTurn === state.turn.turnNumber)
      out.push(entry(state, { type: "banking/smuggle", seat }, "Run a crate for the Harbourmaster", "Harbourmaster", "70%: paid ƒ150–400. 20%: ƒ200 fine. 10%: Gaol. Adds a favour."));
    if ((b.hm.seats[seat]?.favours ?? 0) > 0)
      out.push(entry(state, { type: "banking/refuseFavour", seat }, "Refuse the Harbourmaster's favour", "Harbourmaster", "Your next shark loan costs 10 points more"));
  }

  // ---- Auctions
  for (const id of Object.keys(b.auctions)) {
    const a = b.auctions[id]!;
    if (!a.bidders.includes(seat) || a.sealed.includes(seat)) continue;
    out.push(entry(state, { type: "banking/sealedBid", seat, auction: id, bids: {} }, `Pass on the ${a.purpose} auction of ${a.seat}'s assets`, "Auctions", "Seal an empty bid"));
    if (a.items.length === 1) {
      const it = a.items[0]!;
      const base = Math.max(it.reserve, 100);
      for (const mult of [100, 125, 150]) {
        const cents = roundHalfEven((base * mult) / 100);
        out.push(entry(state, { type: "banking/sealedBid", seat, auction: id, bids: { [it.id]: cents } }, `Bid ${ƒ(cents)} for ${describeItem(it)}`, "Auctions", a.purpose === "hmDebtSale" ? "First-price sealed bid for the debt" : `Second-price sealed bid (reserve ${ƒ(it.reserve)})`, cents));
      }
    } else {
      const bids: Record<string, Cents> = {};
      for (const it of a.items) if (it.reserve > 0 && it.reserve <= cash) bids[it.id] = it.reserve;
      if (Object.keys(bids).length > 0)
        out.push(entry(state, { type: "banking/sealedBid", seat, auction: id, bids }, `Bid the reserve on ${Object.keys(bids).length} of ${a.seat}'s lots`, "Auctions", "Second-price sealed bids; you pay the second-highest bid"));
    }
  }

  // ---- Rescue
  for (const o of b.rescueOffers) {
    if (o.target === seat)
      out.push(entry(state, { type: "banking/acceptRescue", seat, offer: o.id }, `Accept ${o.rescuer}'s rescue`, "Rescue", `+${ƒ(o.cents)}; you transfer ${o.squares.length} deeds and ${o.shares.length} share blocks; ${o.assumeLoans.length} loans assumed`));
    if (o.rescuer === seat) out.push(entry(state, { type: "banking/withdrawRescue", seat, offer: o.id }, `Withdraw your rescue of ${o.target}`, "Rescue", "Cancel the offer"));
  }
  for (const target of rescueTargets(state)) {
    if (target === seat) continue;
    const deficit = Math.max(0, -(state.ledger.cash[target] ?? 0));
    const squares = state.lots.filter((l) => l.owner === target).map((l) => l.square);
    out.push(
      entry(state, { type: "banking/offerRescue", seat, target, cents: deficit, squares }, `Offer to rescue ${target}: cover ${ƒ(deficit)} for their ${squares.length} deeds`, "Rescue", "White knight: Reputation +5 if accepted; mortgages travel with the deeds"),
    );
  }
  // Housekeeping runs before every banking action (index.ts reconcile): a mortgaged or pledged
  // deed that has changed hands makes its loan (or the departed share) due from this seat first,
  // and may re-rate it. A line that needs that cash, or new credit sized on the old figures,
  // could be refused, so it is shown greyed with the reason until the payment has been taken.
  const due = reconcileDue(state, seat);
  if (due > 0)
    for (const e of out)
      if (e.available && (((e.cost ?? 0) > 0 && (e.cost ?? 0) > cash - due) || CREDIT_LINES.includes(e.action.type))) {
        e.available = false;
        e.reason = `${ƒ(due)} falls due first: a mortgaged or pledged deed changed hands`;
      }
  return out;
}

function describeItem(it: { kind: string; square?: number; ticker?: string; qty?: number; bond?: string; units?: number }): string {
  if (it.kind === "lot") return square(it.square!).name;
  if (it.kind === "shares") return `${it.qty} ${it.ticker}`;
  if (it.kind === "bonds") return `${it.units} × ${it.bond}`;
  return "the Harbourmaster's debt";
}

/** Edition 3: "Ask the table" — post a request, bid on others', withdraw your own (facts and terms only). */
function tableLines(state: Readonly<GameState>, seat: SeatId, bankLimit: Cents): BankingDocketEntry[] {
  const out: BankingDocketEntry[] = [];
  const mine = requestOf(state, seat);
  if (mine) {
    out.push(
      entry(
        state,
        { type: "banking/withdrawRequest", seat, request: mine.id },
        `Withdraw your request for ${ƒ(mine.cents)}`,
        "Loans",
        `${mine.bids.length} sealed bid${mine.bids.length === 1 ? "" : "s"} so far; settled at the start of your next turn`,
      ),
    );
  } else {
    const free = unpledgedDeeds(state, seat).filter((sq) => !deedPledged(state, sq) && !state.lots[sq]!.underConstruction);
    const sums = [...new Set([50_000, 100_000, floorTo(bankLimit, TABLE_STEP_CENTS)])].filter((c) => c >= TABLE_MIN_CENTS).sort((a, b) => a - b);
    for (const cents of sums) {
      // The smallest set of the seat's free deeds, largest first, that stays within twice the sum.
      const pledge: number[] = [];
      let v = 0;
      for (const sq of [...free].sort((a, b) => assessedValue(state, b) - assessedValue(state, a) || a - b)) {
        const x = assessedValue(state, sq);
        if (v >= cents) break;
        if (v + x <= TABLE_PLEDGE_MAX_X * cents) {
          pledge.push(sq);
          v += x;
        }
      }
      for (const quarters of TABLE_TERMS) {
        out.push(
          entry(
            state,
            { type: "banking/askTable", seat, cents, quarters, pledge },
            `Ask the table for ${ƒ(cents)} over ${quarters} quarters`,
            "Loans",
            `Bids are sealed; the lowest rate wins at the start of your next turn, else MBP lends within its limit (${ƒ(bankLimit)})${pledge.length ? `; pledge ${pledge.map((sq) => square(sq).name).join(", ")} (assessed ${ƒ(v)})` : "; unsecured"}`,
          ),
        );
      }
    }
  }
  for (const r of tableRequests(state)) {
    if (r.seat === seat) continue;
    const ceiling = bidCeilingBp(state, r);
    const asker = state.seats.find((s) => s.id === r.seat)?.name ?? r.seat;
    const security = r.pledge.length ? `secured on ${r.pledge.map((sq) => square(sq).name).join(", ")} (assessed ${ƒ(pledgeValue(state, r.pledge))})` : "unsecured";
    const floor = bidFloorBp(state);
    const rates = [...new Set([ceiling, ceiling - 200, ceiling - 400].map((x) => Math.floor(x / TABLE_RATE_STEP_BP) * TABLE_RATE_STEP_BP).filter((x) => x >= floor))];
    for (const rateBp of rates) {
      const pay = roundHalfEven(annuityPaymentExact(r.cents, rateBp, r.quarters));
      out.push(
        entry(
          state,
          { type: "banking/bidLoan", seat, request: r.id, rateBp },
          `Bid to lend ${asker} ${ƒ(r.cents)} at ${pct(rateBp)} a year`,
          "Loans",
          `${r.quarters} payments of ${ƒ(pay)}; ${security}; the lowest sealed bid wins`,
        ),
      );
    }
  }
  return out;
}

export function bankingAvailableActions(state: Readonly<GameState>, seat: SeatId): DocketItem[] {
  return bankingDocket(state, seat)
    .filter((e) => e.available)
    .map((e) => {
      const d: DocketItem = { action: e.action, label: e.label, group: e.group, hint: e.effect };
      if (e.cost !== undefined) d.cost = e.cost;
      return d;
    });
}
