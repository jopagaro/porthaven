/**
 * Chapter II's facts, read from the engine's view. Everything here is something the view states (cash, positions, their
 * contracted terms, the bank's credit file, the Harbourmaster's book of you) or the engine's own reader of it
 * (owedNow, nextInstalment, scheduleFor, positionClaim, mortgageAccrued, creditBalanceSheet, unpaidJudgments,
 * reputationOf). Nothing here is a rule, a forecast or advice: the actions and their terms are Docket lines, which the
 * pages show as the engine wrote them.
 *
 * Pure (no DOM): the tests read it straight from a LocalSource game.
 */
import { BOARD, WARDS, type GameState, type Position, type SeatId } from "@lien/engine";
import { bankingPositions, owedNow, T, readHmSeat } from "@lien/engine/src/modules/banking/common";
import { nextInstalment, scheduleFor } from "@lien/engine/src/modules/banking/loans";
import { unpaidJudgments, currentRating } from "@lien/engine/src/modules/banking/credit";
import { creditBalanceSheet } from "@lien/engine/src/modules/banking/valuation";
import { reputationOf } from "@lien/engine/src/modules/banking/readers";
import { bodyguardsActive, hmVanished, policePaid } from "@lien/engine/src/modules/banking/harbourmaster";
import { HM_RUNG_NAMES } from "@lien/engine/src/modules/banking/constants";
import type { CreditFile, LoanKind } from "@lien/engine/src/modules/banking/state";
import { mortgageAccrued, mortgageOn, mortgageRateBp, mortgageTerms, positionClaim } from "@lien/engine/src/modules/property/calc";
import { bidCeilingBp, bidFloorBp, deedPledged, pledgeValue, tableRequests } from "@lien/engine/src/modules/banking/table";
import { assessedValue } from "@lien/engine/src/modules/banking/valuation";
import { TABLE_MIN_CENTS, TABLE_PLEDGE_MAX_X, TABLE_RATE_STEP_BP, TABLE_STEP_CENTS, TABLE_TERMS, USURY_CAP_BP } from "@lien/engine/src/modules/banking/constants";
import { annuityPaymentExact } from "@lien/engine/src/finance/finance";
import { mayoralty } from "@lien/engine/src/core/edition";
import type { SeatView } from "../../source/types";
import { florins as fl } from "../../game/money";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;

/** Quarter n (1-based, absolute) → "Q2 · Y1". Calendar arithmetic only. */
export function quarterLabel(q: number): string {
  const n = Math.max(1, Math.floor(q));
  return `Q${((n - 1) % 4) + 1} · Y${Math.floor((n - 1) / 4) + 1}`;
}

export interface ScheduleRow {
  quarter: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

/** A loan you owe (anything but mortgages and the Harbourmaster's own loan, which have their own pages). */
export interface Loan {
  id: string;
  module: string;
  kind: string;
  /** "MBP term loan", "Margin loan · PTC", "Note held by Baron Ashgrove". */
  title: string;
  lender: string;
  principal: number;
  originalPrincipal: number;
  rateBp: number;
  floating: boolean;
  /** The level payment (term loans), else 0. */
  paymentCents: number;
  periods: number;
  periodsPaid: number;
  /** The first quarter-end after a mid-quarter signing charges the interest to date only. */
  stub: boolean;
  arrears: number;
  fees: number;
  /** Everything owed right now (the engine's owedNow, or the principal for a position banking does not service). */
  owed: number;
  /** The bank's own figure for the next quarter-end (nextInstalment), and its quarter. */
  next: { quarter: number; cents: number } | null;
  /** The schedule as contracted from here (term loans): the engine's scheduleFor on the balance and the instalments left. */
  schedule: ScheduleRow[];
  originQuarter: number;
  missedTotal: number;
  calledDueQuarter: number | null;
  pledged: string[];
  ticker: string | null;
  qty: number;
  /** A banking position: the Docket's banking/repay lines name it. */
  repayable: boolean;
}

export interface MortgageDeed {
  sq: number;
  name: string;
  /** 1-based ward (streets), 0 otherwise. */
  ward: number;
  kind: "street" | "tram" | "utility";
  level: number;
  mortgaged: boolean;
  /** The printed mortgage value on the deed. */
  mortgageValue: number;
  price: number;
  position: string | null;
  principal: number;
  rateBp: number | null;
  accrued: number;
  arrears: number;
  fees: number;
  /** Everything owed on it now (principal + arrears + fees + interest to date). */
  claim: number;
  openedQuarter: number | null;
}

export interface HmLoan {
  id: string;
  principal: number;
  owed: number;
  rateQBp: number;
  dueQuarter: number | null;
  rollovers: number;
  autoRollover: boolean;
  rung: number;
  rungName: string;
  discovered: boolean;
  reported: boolean;
  originQuarter: number;
}

export interface HmFacts {
  /** The Harbourmaster is in this game (the charter's house rule). */
  inGame: boolean;
  vanished: boolean;
  loan: HmLoan | null;
  /** His debt, sold on as a registered note (rung 5). */
  notes: Loan[];
  bodyguards: boolean;
  police: boolean;
  brokenFingersTurns: number;
  inHidingTurns: number;
  pngUntilQuarter: number | null;
  auditedUntilQuarter: number | null;
  favours: number;
  nextLoanExtraQBp: number;
  smugglingOffered: boolean;
}

export interface CreditFacts {
  grade: string;
  lastQuarterEndRating: string | null;
  scoreMilli: number | null;
  missedMarks: number[];
  fraudMarks: number[];
  judgments: number;
  reputation: number;
  interestDueHistory: number[];
  incomeHistory: number[];
  incomeUnknown: boolean;
  /** The balance sheet the bank reads (visible debts only). */
  sheet: { cash: number; deeds: number; shares: number; bonds: number; receivables: number; assets: number; debt: number } | null;
}

/** One payment already contracted: a line on the summary page. */
export interface Contracted {
  /** Absolute quarter at whose close it falls due; null: due now (arrears). */
  quarter: number | null;
  what: string;
  /** The amount, when the contract fixes it (the bank's own figure); null for floating interest-only lines. */
  cents: number | null;
  terms: string;
}

/** A request before the table (edition 3: "Ask the table"). The bids are sealed: only your own rate is shown. */
export interface TableRequestFact {
  id: string;
  seat: SeatId;
  who: string;
  mine: boolean;
  cents: number;
  quarters: number;
  pledge: Array<{ sq: number; name: string }>;
  /** Σ assessed value of the pledge (the engine's pledgeValue). */
  pledgeValue: number;
  /** How many sealed bids it has (a count the asker sees on the Docket). */
  bids: number;
  /** Your own standing bid, a year, bp; null when you have not bid. */
  myBidBp: number | null;
  /** The turn it was asked: it is settled at the start of the asker's next turn. */
  madeTurn: number;
  /** The least and the most a seat may bid on it now (the engine's bidFloorBp / bidCeilingBp). */
  floorBp: number;
  ceilingBp: number;
}

/** A deed of yours that may be pledged to the table (yours, not mortgaged, not pledged, not under construction). */
export interface PledgeableDeed {
  sq: number;
  name: string;
  assessed: number;
}

export interface TableFacts {
  /** Edition 3 (the table exists). */
  open: boolean;
  requests: TableRequestFact[];
  pledgeable: PledgeableDeed[];
  minCents: number;
  stepCents: number;
  terms: readonly number[];
  /** A pledge may be worth at most this many times the sum. */
  pledgeMaxX: number;
  rateStepBp: number;
  usuryCapBp: number;
  /** Notes you hold as the lender (seat-to-seat loans the table made): what each borrower still owes you. */
  lent: Array<{ id: string; borrower: string; principal: number; rateBp: number; paymentCents: number; periods: number; periodsPaid: number; pledged: string[] }>;
}

/** The level instalment on a sum at an annual rate over a term (the engine's own annuity, rounded as its notes are). */
export function instalmentOf(cents: number, rateBp: number, quarters: number): number {
  try {
    return Math.round(annuityPaymentExact(cents, rateBp, quarters));
  } catch {
    return 0;
  }
}

function readTable(st: GameState, me: SeatId): TableFacts {
  const name = (id: string) => (id === me ? "You" : st.seats.find((s) => s.id === id)?.name ?? id);
  const base: TableFacts = {
    open: false,
    requests: [],
    pledgeable: [],
    minCents: TABLE_MIN_CENTS,
    stepCents: TABLE_STEP_CENTS,
    terms: TABLE_TERMS,
    pledgeMaxX: TABLE_PLEDGE_MAX_X,
    rateStepBp: TABLE_RATE_STEP_BP,
    usuryCapBp: USURY_CAP_BP,
    lent: [],
  };
  if (!mayoralty(st.config) || !(st.modules as unknown as { banking?: unknown }).banking) return base;
  base.open = true;
  try {
    const floor = bidFloorBp(st);
    for (const r of tableRequests(st))
      base.requests.push({
        id: r.id,
        seat: r.seat,
        who: name(r.seat),
        mine: r.seat === me,
        cents: r.cents,
        quarters: r.quarters,
        pledge: r.pledge.map((sq) => ({ sq, name: BOARD[sq]?.name ?? `Square ${sq}` })),
        pledgeValue: pledgeValue(st, r.pledge),
        bids: r.bids.length,
        myBidBp: r.bids.find((b) => b.seat === me)?.rateBp ?? null,
        madeTurn: r.madeTurn,
        floorBp: floor,
        ceilingBp: bidCeilingBp(st, r),
      });
    for (const l of st.lots) {
      if (l.owner !== me || l.mortgaged || l.underConstruction) continue;
      const s = BOARD[l.square]!;
      if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") continue;
      if (deedPledged(st, l.square)) continue;
      base.pledgeable.push({ sq: l.square, name: s.name, assessed: assessedValue(st, l.square) });
    }
    for (const p of Object.values(st.positions) as Position[]) {
      if (p.status !== "open" || p.creditor !== me || p.module !== "banking") continue;
      const t = (p.terms ?? {}) as Record<string, unknown>;
      if (!t.tableNote || p.principal <= 0) continue;
      base.lent.push({
        id: p.id,
        borrower: name(p.debtor),
        principal: p.principal,
        rateBp: Number(t.rateBp ?? 0),
        paymentCents: Number(t.paymentCents ?? 0),
        periods: Number(t.periods ?? 0),
        periodsPaid: Number(t.periodsPaid ?? 0),
        pledged: (Array.isArray(t.pledged) ? (t.pledged as number[]) : []).map((sq) => BOARD[sq]?.name ?? `Square ${sq}`),
      });
    }
  } catch {
    /* a partial view: what was read stands */
  }
  return base;
}

export interface MoneyFacts {
  table: TableFacts;
  me: SeatId;
  st: GameState;
  cash: number;
  grade: string;
  quarter: number;
  /** Everything owed now, all creditors. */
  owed: number;
  debts: number;
  loans: Loan[];
  deeds: MortgageDeed[];
  /** Land tax arrears and other property claims (not mortgages). */
  otherClaims: Array<{ id: string; title: string; owed: number }>;
  hm: HmFacts;
  credit: CreditFacts;
  contracted: Contracted[];
}

const MBP = "MBP";

function lenderName(st: GameState, me: SeatId, id: string): string {
  if (id === MBP) return "the Merchant Bank of Porthaven";
  if (id === "HARBOURMASTER") return "the Harbourmaster";
  if (id === me) return "you";
  const s = st.seats.find((x) => x.id === id);
  if (s) return s.name;
  if (/^city|ECONOMY|CITY/i.test(id)) return "the city";
  return id;
}

const sqName = (sq: number) => BOARD[sq]?.name ?? `Square ${sq}`;

function loanTitle(st: GameState, me: SeatId, p: Position, kind: string, ticker: string | null): string {
  switch (kind) {
    case "termLoan":
      return "Term loan";
    case "marginLoan":
      return ticker ? `Margin loan · ${ticker}` : "Margin loan";
    case "deficiency":
      return "Foreclosure deficiency";
    case "hmNote":
      return `The Harbourmaster's note · held by ${lenderName(st, me, p.creditor)}`;
    case "mbpRefi":
      return "Refinancing line";
    default:
      return p.kind ? p.kind.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase()) : "Loan";
  }
}

function bankingLoan(st: GameState, me: SeatId, p: Position): Loan {
  const t = T(p);
  const q = st.clock.quarter;
  let schedule: ScheduleRow[] = [];
  if (t.loan === "termLoan" && p.principal > 0) {
    const left = t.periods - t.periodsPaid;
    if (left >= 1) {
      const first = q + (t.stub ? 1 : 0);
      try {
        schedule = scheduleFor(p.principal, t.rateBp, left).map((r, k) => ({ quarter: first + k, payment: r.payment, interest: r.interest, principal: r.principal, balance: r.balance }));
      } catch {
        schedule = [];
      }
    }
  }
  let next: Loan["next"] = null;
  try {
    const cents = nextInstalment(st, p);
    if (cents > 0) next = { quarter: q, cents };
  } catch {
    next = null;
  }
  return {
    id: p.id,
    module: p.module,
    kind: t.loan,
    title: (p.terms as Record<string, unknown>).tableNote ? `Note to ${lenderName(st, me, p.creditor)}` : loanTitle(st, me, p, t.loan, t.ticker),
    lender: lenderName(st, me, p.creditor),
    principal: p.principal,
    originalPrincipal: t.originalPrincipal || p.principal,
    rateBp: t.rateBp,
    floating: t.floating,
    paymentCents: t.paymentCents,
    periods: t.periods,
    periodsPaid: t.periodsPaid,
    stub: t.stub,
    arrears: t.arrearsPrincipal + t.arrearsInterest,
    fees: t.fees,
    owed: owedNow(st, p),
    next,
    schedule,
    originQuarter: t.originQuarter || p.openedQuarter,
    missedTotal: t.missedTotal,
    calledDueQuarter: t.calledDueQuarter,
    pledged: (t.pledged ?? []).map(sqName),
    ticker: t.ticker,
    qty: t.qty,
    repayable: true,
  };
}

/** A position banking does not service (a contract loan between players): its principal and its creditor only. */
function plainLoan(st: GameState, me: SeatId, p: Position): Loan {
  const terms = (p.terms ?? {}) as Record<string, unknown>;
  const rate = typeof terms.rateBp === "number" ? terms.rateBp : 0;
  return {
    id: p.id,
    module: p.module,
    kind: p.kind,
    title: p.module === "contracts" ? `Loan from ${lenderName(st, me, p.creditor)}` : loanTitle(st, me, p, p.kind, null),
    lender: lenderName(st, me, p.creditor),
    principal: p.principal,
    originalPrincipal: p.principal,
    rateBp: rate,
    floating: false,
    paymentCents: 0,
    periods: 0,
    periodsPaid: 0,
    stub: false,
    arrears: 0,
    fees: 0,
    owed: p.principal,
    next: null,
    schedule: [],
    originQuarter: p.openedQuarter,
    missedTotal: 0,
    calledDueQuarter: null,
    pledged: [],
    ticker: null,
    qty: 0,
    repayable: false,
  };
}

export function readMoney(view: SeatView): MoneyFacts | null {
  const me = view.seat as SeatId | null;
  if (!me) return null;
  const st = stateOf(view);
  if (!st || !st.ledger || !st.positions) return null;
  const q = st.clock.quarter;
  const banking = (st.modules as unknown as { banking?: { credit?: Record<string, CreditFile>; hm?: { seats?: Record<string, unknown> } } }).banking;

  // ---------------------------------------------------------------- loans and the Harbourmaster
  const loans: Loan[] = [];
  const notes: Loan[] = [];
  let hmLoan: HmLoan | null = null;
  const bankingMortgages = new Map<number, Position>();
  if (banking) {
    for (const p of bankingPositions(st, { debtor: me })) {
      const t = T(p);
      const kind: LoanKind = t.loan;
      if (kind === "mbpRefi") continue;
      if (kind === "mortgage") {
        if (p.collateral?.kind === "lot") bankingMortgages.set(p.collateral.square, p);
        continue;
      }
      if (kind === "harbourmaster") {
        hmLoan = {
          id: p.id,
          principal: p.principal,
          owed: owedNow(st, p),
          rateQBp: Math.round(t.rateBp / 4),
          dueQuarter: t.dueQuarter,
          rollovers: t.rollovers,
          autoRollover: t.autoRollover,
          rung: t.rung,
          rungName: HM_RUNG_NAMES[t.rung] ?? "",
          discovered: t.discovered,
          reported: t.reported,
          originQuarter: t.originQuarter || p.openedQuarter,
        };
        continue;
      }
      const l = bankingLoan(st, me, p);
      if (kind === "hmNote") notes.push(l);
      else loans.push(l);
    }
  }
  const otherClaims: MoneyFacts["otherClaims"] = [];
  for (const p of Object.values(st.positions) as Position[]) {
    if (p.debtor !== me || p.status !== "open") continue;
    if (p.module === "banking" || p.module === "bourse") continue;
    if (p.module === "property") {
      if (p.kind === "mortgage") continue; // on the Mortgages page
      if (p.principal <= 0) continue;
      otherClaims.push({ id: p.id, title: p.kind === "landTaxArrears" ? "Land tax arrears" : p.kind.replace(/([a-z])([A-Z])/g, "$1 $2"), owed: positionClaim(st, p) });
      continue;
    }
    if (p.principal > 0 && p.kind !== "short") loans.push(plainLoan(st, me, p));
  }

  // ---------------------------------------------------------------- deeds and their mortgages
  const deeds: MortgageDeed[] = [];
  for (const l of st.lots) {
    if (l.owner !== me) continue;
    const s = BOARD[l.square]!;
    if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") continue;
    const pm = l.mortgaged ? mortgageOn(st, l.square) : null;
    const bm = l.mortgaged && !pm ? bankingMortgages.get(l.square) ?? null : null;
    let d: MortgageDeed = {
      sq: l.square,
      name: s.name,
      ward: s.kind === "street" ? s.ward : 0,
      kind: s.kind,
      level: l.level,
      mortgaged: l.mortgaged,
      mortgageValue: s.mortgageValue,
      price: s.price,
      position: null,
      principal: 0,
      rateBp: null,
      accrued: 0,
      arrears: 0,
      fees: 0,
      claim: 0,
      openedQuarter: null,
    };
    if (pm) {
      const t = mortgageTerms(pm);
      d = { ...d, position: pm.id, principal: pm.principal, rateBp: mortgageRateBp(st, me), accrued: mortgageAccrued(st, pm), arrears: t.arrears, fees: t.fees, claim: positionClaim(st, pm), openedQuarter: pm.openedQuarter };
    } else if (bm) {
      const t = T(bm);
      const owed = owedNow(st, bm);
      d = { ...d, position: bm.id, principal: bm.principal, rateBp: t.rateBp, accrued: Math.max(0, owed - bm.principal - t.arrearsPrincipal - t.arrearsInterest - t.fees), arrears: t.arrearsPrincipal + t.arrearsInterest, fees: t.fees, claim: owed, openedQuarter: bm.openedQuarter };
    }
    deeds.push(d);
  }
  deeds.sort((a, b) => a.sq - b.sq);

  // ---------------------------------------------------------------- the Harbourmaster's book of you
  const hs = banking ? readHmSeat(st, me) : null;
  const hm: HmFacts = {
    inGame: !!st.config?.rules?.harbourmaster,
    vanished: banking ? hmVanished(st) : false,
    loan: hmLoan,
    notes,
    bodyguards: banking ? bodyguardsActive(st, me) : false,
    police: banking ? policePaid(st, me) : false,
    brokenFingersTurns: hs?.brokenFingersTurns ?? 0,
    inHidingTurns: hs?.inHidingTurns ?? 0,
    pngUntilQuarter: hs?.pngUntilQuarter !== null && hs?.pngUntilQuarter !== undefined && hs.pngUntilQuarter >= q ? hs.pngUntilQuarter : null,
    auditedUntilQuarter: hs?.auditedUntilQuarter !== null && hs?.auditedUntilQuarter !== undefined && hs.auditedUntilQuarter >= q ? hs.auditedUntilQuarter : null,
    favours: hs?.favours ?? 0,
    nextLoanExtraQBp: hs?.nextLoanExtraQBp ?? 0,
    smugglingOffered: hs?.smugglingOfferTurn === st.turn.turnNumber,
  };

  // ---------------------------------------------------------------- the credit file
  const f = banking?.credit?.[me];
  let sheet: CreditFacts["sheet"] = null;
  let judgments = 0;
  let reputation = 50;
  let grade = f?.rating ?? "";
  try {
    if (banking) {
      const bs = creditBalanceSheet(st, me);
      sheet = { cash: bs.cash, deeds: bs.deeds, shares: bs.shares, bonds: bs.bonds, receivables: bs.receivables, assets: bs.assets, debt: bs.debt };
      if (f) judgments = unpaidJudgments(st, me, f);
      reputation = reputationOf(st, me);
      grade = currentRating(st, me) || grade;
    }
  } catch {
    /* a redacted or partial view: keep what the file says */
  }
  const credit: CreditFacts = {
    grade,
    lastQuarterEndRating: f?.lastQuarterEndRating ?? null,
    scoreMilli: typeof f?.scoreMilli === "number" ? f.scoreMilli : null,
    missedMarks: [...(f?.missedMarks ?? [])],
    fraudMarks: [...(f?.fraudMarks ?? [])],
    judgments,
    reputation,
    interestDueHistory: [...(f?.interestDueHistory ?? [])],
    incomeHistory: [...(f?.incomeHistory ?? [])],
    incomeUnknown: !!f?.incomeUnknown,
    sheet,
  };

  // ---------------------------------------------------------------- payments already contracted
  const contracted: Contracted[] = [];
  const pct = (bp: number) => `${(bp / 100).toFixed(2)}%`;
  for (const l of loans) {
    if (!l.repayable) {
      contracted.push({ quarter: null, what: l.title, cents: null, terms: "terms in the contract (Chapter IV)" });
      continue;
    }
    if (l.arrears + l.fees > 0) contracted.push({ quarter: null, what: `${l.title} · arrears and fees`, cents: l.arrears + l.fees, terms: "overdue" });
    if (l.calledDueQuarter !== null) contracted.push({ quarter: l.calledDueQuarter, what: `${l.title} · called in`, cents: null, terms: "the whole balance" });
    if (l.kind === "termLoan" && l.next) {
      const k = l.stub ? "interest to date" : `instalment ${l.periodsPaid + 1} of ${l.periods}`;
      contracted.push({ quarter: l.next.quarter, what: `${l.title} · ${k}`, cents: l.next.cents, terms: `${pct(l.rateBp)} p.a. fixed` });
    } else if (l.next) {
      contracted.push({ quarter: l.next.quarter, what: `${l.title} · interest`, cents: l.next.cents, terms: `${pct(l.rateBp)} p.a.${l.floating ? " floating" : ""}` });
    }
  }
  for (const d of deeds) {
    if (!d.mortgaged || !d.position) continue;
    if (d.arrears + d.fees > 0) contracted.push({ quarter: null, what: `Mortgage · ${d.name} · arrears and fees`, cents: d.arrears + d.fees, terms: "overdue" });
    contracted.push({ quarter: q, what: `Mortgage · ${d.name} · interest`, cents: null, terms: `${d.rateBp !== null ? pct(d.rateBp) : "the mortgage rate"} p.a. floating on ${fl(d.principal)}` });
  }
  for (const n of notes) {
    if (n.next) contracted.push({ quarter: n.next.quarter, what: `${n.title} · interest`, cents: n.next.cents, terms: `${pct(n.rateBp)} p.a.` });
  }
  if (hmLoan) {
    contracted.push({
      quarter: hmLoan.rung > 0 ? null : hmLoan.dueQuarter,
      what: "The Harbourmaster",
      cents: null,
      terms: hmLoan.rung > 0 ? `overdue · ${fl(hmLoan.owed)} owed now` : `${fl(hmLoan.owed)} owed now · ${hmLoan.rateQBp / 100}% a quarter, compounding`,
    });
  }
  for (const c of otherClaims) contracted.push({ quarter: null, what: c.title, cents: c.owed, terms: "due now" });
  contracted.sort((a, b) => (a.quarter ?? -1) - (b.quarter ?? -1));

  const owed =
    loans.reduce((a, l) => a + l.owed, 0) +
    notes.reduce((a, l) => a + l.owed, 0) +
    deeds.reduce((a, d) => a + (d.mortgaged ? d.claim : 0), 0) +
    (hmLoan ? hmLoan.owed : 0) +
    otherClaims.reduce((a, c) => a + c.owed, 0);
  const debts = loans.length + notes.length + deeds.filter((d) => d.mortgaged && d.position).length + (hmLoan ? 1 : 0) + otherClaims.length;

  return { me, st, cash: st.ledger.cash[me] ?? 0, grade, quarter: q, owed, debts, loans, deeds, otherClaims, hm, credit, contracted, table: readTable(st, me) };
}

export const wardName = (w: number) => (w ? WARDS[w - 1]?.name ?? "" : "");
