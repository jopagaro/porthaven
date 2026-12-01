/**
 * The contracts module: the Notary's Desk (GAME_DESIGN §13) and the Court of
 * Chancery (§14). See ./dsl.ts for the contract language, ./exec.ts for
 * execution and breach, ./loans.ts for loans and options, ./court.ts for the
 * court, ./queries.ts for what other modules may ask, and ./docket.ts for the
 * Docket lines.
 */
import { SQUARE_COURT } from "../../core/board";
import { deepClone } from "../../core/clone";
import { defineModule, type ModuleContext } from "../../core/module";
import { getPosition } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import type { ContractsAction } from "./actions";
import { INTERNAL_ACTIONS, OFF_TURN_ACTIONS } from "./actions";
import { unwindGifts } from "./edition3";
import { cs } from "./assets";
import {
  answerSettlement,
  appeal,
  counterSue,
  flushAuditClears,
  markAudited,
  courtSquare,
  fileSuit,
  hearCases,
  hireCounsel,
  offerSettlement,
  submitRuling,
  withdrawSuit,
} from "./court";
import { availableActions, contractsDocket } from "./docket";
import type { ContractDraft } from "./dsl";
import {
  activate,
  checkDues,
  collectDebtsOf,
  expireContracts,
  fireConditionTriggers,
  fireEventTriggers,
  fireLandTriggers,
  fireQuarterTriggers,
  foreclosePenaltyLiens,
  getContract,
  handleBankruptcies,
  newRuntime,
  onPerformed,
  onRentCollected,
  onVoteCast,
  performDue,
} from "./exec";
import { COND_BROKEN_FINGERS, getHost, signingBar } from "./host";
import { cureArrears, expireOptions, intrinsicPerShare, loanDebtService, optionTerms, repayLoan, settleOption, settleReceiverPayment } from "./loans";
import { contractsNetWorth } from "./networth";
import { onJuryDuty } from "./queries";
import type { ContractRecord, ContractsState } from "./state";
import { draftIssues, draftShapeIssues, faceValue, registrationFee } from "./validate";

/** Anti-spam: a seat may have at most this many open offers. */
export const MAX_OPEN_OFFERS = 16;
/** Unsigned offers lapse at the end of the quarter after they were made. */
export const OFFER_LIFETIME_QUARTERS = 1;

function initialState(): ContractsState {
  return {
    contracts: {},
    cases: {},
    injunctions: [],
    reputation: {},
    scandal: {},
    repLog: [],
    handshakeFlows: [],
    undeclaredFlows: {},
    auditClearPending: [],
    freeFilings: [],
    juryDuty: {},
    contempt: [],
    auditFraud: [],
    notices: [],
    stats: {},
    repAwardQuarter: {},
    bankruptHandled: [],
    firing: 0,
  };
}

function deskCheck(ctx: ModuleContext, seat: SeatId): void {
  if (onJuryDuty(ctx.state, seat)) ctx.fail("CONTRACTS_JURY_DUTY", `${seat} is on jury duty and has no desk phase this turn`);
}

function propose(ctx: ModuleContext, seat: SeatId, raw: unknown): ContractRecord {
  const st = ctx.state;
  const shape = draftShapeIssues(raw);
  if (shape.length) ctx.fail("CONTRACTS_INVALID", shape.join("; "), { issues: shape });
  const draft = deepClone(raw as ContractDraft);
  const issues = draftIssues(st, draft, seat, false);
  if (issues.length) ctx.fail("CONTRACTS_INVALID", issues.join("; "), { issues });
  const open = Object.values(cs(st).contracts).filter((c) => c.status === "offered" && c.proposer === seat).length;
  if (open >= MAX_OPEN_OFFERS) ctx.fail("CONTRACTS_TOO_MANY_OFFERS", `at most ${MAX_OPEN_OFFERS} open offers`);
  const id = ctx.nextId("CT");
  const rec: ContractRecord = {
    id,
    draft,
    proposer: seat,
    status: "offered",
    signatures: [seat],
    proposedTurn: st.turn.turnNumber,
    proposedQuarter: st.clock.quarter,
    signedQuarter: null,
    signedTurn: null,
    faceValueCents: faceValue(st, draft),
    registrationFeeCents: 0,
    escrow: [],
    clauseState: Object.fromEntries(draft.clauses.map((c) => [c.id, newRuntime()])),
    breaches: [],
    dues: [],
    standingEnded: false,
    visibility: draft.registered ? "public" : "private",
    endedQuarter: null,
  };
  cs(st).contracts[id] = rec;
  ctx.emit({ type: "contracts/proposed", contract: id, proposer: seat, parties: [...draft.parties], registered: draft.registered });
  return rec;
}

function sign(ctx: ModuleContext, seat: SeatId, id: string): void {
  const st = ctx.state;
  const c = getContract(ctx, id);
  if (c.status !== "offered") ctx.fail("CONTRACTS_NOT_OFFERED", `contract ${id} is ${c.status}`);
  if (!c.draft.parties.includes(seat)) ctx.fail("ILLEGAL_ACTION", `${seat} is not a party to ${id}`);
  if (c.signatures.includes(seat)) ctx.fail("ILLEGAL_ACTION", `${seat} has already signed ${id}`);
  if (getHost().hasCondition(st, seat, COND_BROKEN_FINGERS)) ctx.fail("CONTRACTS_BROKEN_FINGERS", `${seat} has Broken Fingers and cannot sign`);
  const bar = signingBar(st, seat);
  if (bar) ctx.fail("CONTRACTS_RESTRICTED", `${seat} cannot sign: ${bar}`);
  c.signatures.push(seat);
  ctx.emit({ type: "contracts/signed", contract: id, seat });
  if (c.signatures.length < c.draft.parties.length) return;
  const issues = draftIssues(st, c.draft, c.proposer, true, c.id);
  if (issues.length) ctx.fail("CONTRACTS_CANNOT_PERFORM", issues.join("; "), { issues });
  c.faceValueCents = faceValue(st, c.draft);
  activate(ctx, c, registrationFee(st, c.draft, c.proposer));
}

function goToPapers(ctx: ModuleContext, seat: SeatId, id: string, breachId: string): void {
  const st = ctx.state;
  const c = getContract(ctx, id);
  const b = c.breaches.find((x) => x.id === breachId);
  if (!b) ctx.fail("INVALID_ARGUMENT", `no breach ${breachId}`);
  if (c.draft.registered) ctx.fail("ILLEGAL_ACTION", "registered contracts are already public; sue instead");
  if (b.victim !== seat) ctx.fail("ILLEGAL_ACTION", "only the wronged party can go to the papers");
  if (b.published) ctx.fail("ILLEGAL_ACTION", "already published");
  // The PGZ controller (more than 50%) may refuse to print a story about itself.
  const out = st.shares.outstanding["PGZ"] ?? 0;
  const controller = Object.keys(st.shares.holdings).find((e) => (st.shares.holdings[e]!["PGZ"] ?? 0) * 2 > out) ?? null;
  const printed = controller !== b.party;
  b.published = true;
  if (printed) {
    c.visibility = "public";
    cs(st).notices.push({ kind: "breach", ref: c.id, quarter: st.clock.quarter, text: `${b.party} broke a handshake deal with ${b.victim} (${c.draft.title || c.id}).` });
  }
  ctx.emit({ type: "contracts/published", contract: c.id, breach: b.id, printed });
}

function lapseOffers(ctx: ModuleContext): void {
  const q = ctx.state.clock.quarter;
  for (const c of Object.values(cs(ctx.state).contracts)) {
    if (c.status === "offered" && c.proposedQuarter + OFFER_LIFETIME_QUARTERS <= q) {
      c.status = "withdrawn";
      ctx.emit({ type: "contracts/withdrawn", contract: c.id, seat: c.proposer });
    }
  }
}

export const contractsModule = defineModule({
  name: "contracts",
  initState(): ContractsState {
    return initialState();
  },
  internalActions: INTERNAL_ACTIONS,
  offTurnActions: OFF_TURN_ACTIONS,

  handle(state: GameState, action: ContractsAction, ctx: ModuleContext) {
    switch (action.type) {
      case "contracts/propose":
        deskCheck(ctx, action.seat);
        propose(ctx, action.seat, action.draft);
        return;
      case "contracts/sign":
        deskCheck(ctx, action.seat);
        sign(ctx, action.seat, action.contract);
        return;
      case "contracts/reject": {
        const c = getContract(ctx, action.contract);
        if (c.status !== "offered") ctx.fail("CONTRACTS_NOT_OFFERED", `contract ${c.id} is ${c.status}`);
        if (!c.draft.parties.includes(action.seat) || c.proposer === action.seat) ctx.fail("ILLEGAL_ACTION", `${action.seat} cannot reject ${c.id}`);
        c.status = "rejected";
        ctx.emit({ type: "contracts/rejected", contract: c.id, seat: action.seat });
        return;
      }
      case "contracts/withdraw": {
        const c = getContract(ctx, action.contract);
        if (c.status !== "offered") ctx.fail("CONTRACTS_NOT_OFFERED", `contract ${c.id} is ${c.status}`);
        if (c.proposer !== action.seat) ctx.fail("ILLEGAL_ACTION", "only the proposer may withdraw an offer");
        c.status = "withdrawn";
        ctx.emit({ type: "contracts/withdrawn", contract: c.id, seat: action.seat });
        return;
      }
      case "contracts/perform": {
        deskCheck(ctx, action.seat);
        const c = getContract(ctx, action.contract);
        const due = c.dues.find((d) => d.id === action.due);
        if (!due) ctx.fail("INVALID_ARGUMENT", `no obligation ${action.due}`);
        if (due.obligor !== action.seat) ctx.fail("ILLEGAL_ACTION", `${action.seat} does not owe ${due.id}`);
        performDue(ctx, c, due);
        return;
      }
      case "contracts/repayLoan": {
        deskCheck(ctx, action.seat);
        repayLoan(ctx, getContract(ctx, action.contract), action.clause, action.seat);
        return;
      }
      case "contracts/exercise": {
        deskCheck(ctx, action.seat);
        const c = getContract(ctx, action.contract);
        const rt = c.clauseState[action.clause];
        if (!rt || !rt.position) ctx.fail("CONTRACTS_NO_OPTION", `clause ${action.clause} has no open option`);
        const p = getPosition(state, rt.position);
        if (p.kind !== "option" || p.status !== "open") ctx.fail("CONTRACTS_NO_OPTION", `option ${p.id} is not open`);
        if (p.creditor !== action.seat) ctx.fail("ILLEGAL_ACTION", `${action.seat} does not hold ${p.id}`);
        const ot = optionTerms(p);
        if (ot.exercise !== "american") ctx.fail("ILLEGAL_ACTION", "a European option is exercised only at expiry");
        // Exercising out of the money would only destroy the holder's option.
        if (intrinsicPerShare(ot, getHost().refPrice(state, ot.ticker)) <= 0) ctx.fail("CONTRACTS_OUT_OF_THE_MONEY", `option ${p.id} is out of the money at P_ref`);
        settleOption(ctx, p, true);
        return;
      }
      case "contracts/goToPapers":
        goToPapers(ctx, action.seat, action.contract, action.breach);
        return;
      case "contracts/fileSuit":
        deskCheck(ctx, action.seat);
        fileSuit(ctx, { plaintiff: action.seat, defendant: action.defendant, contract: action.contract, clause: action.clause, claimCents: action.claimCents, counsel: action.counsel });
        return;
      case "contracts/hireCounsel":
        deskCheck(ctx, action.seat);
        hireCounsel(ctx, action.seat, action.case, action.tier);
        return;
      case "contracts/offerSettlement":
        offerSettlement(ctx, action.seat, action.case, action.cents);
        return;
      case "contracts/answerSettlement":
        answerSettlement(ctx, action.seat, action.case, action.offer, action.accept);
        return;
      case "contracts/withdrawSuit":
        withdrawSuit(ctx, action.seat, action.case);
        return;
      case "contracts/appeal":
        deskCheck(ctx, action.seat);
        appeal(ctx, action.seat, action.case, action.counsel);
        return;
      case "contracts/counterSue":
        deskCheck(ctx, action.seat);
        counterSue(ctx, action.seat, action.case, action.claimCents, action.counsel);
        return;
      case "contracts/submitRuling":
        submitRuling(ctx, action.case, action.ruling);
        return;
      case "contracts/rentCollected":
        onRentCollected(ctx, action.square, action.payer, action.owner, action.cents);
        return;
      case "contracts/notify":
        fireEventTriggers(ctx, action.kind, action.party);
        return;
      case "contracts/performed":
        onPerformed(ctx, action.party, action.act, action.square, action.ticker);
        return;
      case "contracts/voteCast":
        onVoteCast(ctx, action.party, action.item, action.vote);
        return;
      case "contracts/settleClaim": {
        const p = ctx.state.positions[action.position];
        if (!p || p.module !== "contracts") ctx.fail("INVALID_ARGUMENT", `no contracts position ${action.position}`);
        const applied = settleReceiverPayment(p, Math.max(0, Math.floor(action.paidCents)));
        ctx.emit({ type: "contracts/claimSettled", position: p.id, cents: applied, remaining: p.principal });
        return;
      }
      case "contracts/unwindGifts":
        unwindGifts(ctx, action.seat);
        return;
      case "contracts/audit": {
        const total = markAudited(ctx, action.party);
        ctx.emit({ type: "contracts/audited", seat: action.party, flowsCents: total, fineCents: 0 });
        return;
      }
      default:
        ctx.fail("UNKNOWN_ACTION", `contracts does not handle ${(action as { type: string }).type}`);
    }
  },

  onTurnStart(_state, seat, ctx) {
    flushAuditClears(ctx.state);
    const j = cs(ctx.state).juryDuty[seat];
    if (j && j.pending) {
      j.pending = false;
      j.turn = ctx.state.turn.turnNumber;
    }
  },

  onThreeDoubles(_state, seat, ctx) {
    fireEventTriggers(ctx, "three_doubles", seat);
  },

  onLand(_state, seat, sq, ctx) {
    fireLandTriggers(ctx, seat, sq);
    if (sq === SQUARE_COURT) {
      courtSquare(ctx, seat);
      fireEventTriggers(ctx, "court_square", seat);
    }
  },

  onCloseOfBusiness(_state, seat, step, ctx) {
    flushAuditClears(ctx.state);
    if (step !== "contracts") return;
    handleBankruptcies(ctx);
    fireConditionTriggers(ctx);
    checkDues(ctx, seat);
    cureArrears(ctx, seat);
    collectDebtsOf(ctx, seat);
  },

  onTurnEnd(_state, _seat, ctx) {
    flushAuditClears(ctx.state);
    handleBankruptcies(ctx);
  },

  onQuarterEnd(_state, step, ctx) {
    flushAuditClears(ctx.state);
    switch (step) {
      case "debtService":
        handleBankruptcies(ctx);
        fireQuarterTriggers(ctx);
        loanDebtService(ctx);
        return;
      case "stockPrices":
        fireConditionTriggers(ctx);
        expireOptions(ctx);
        return;
      case "gazette":
        fireEventTriggers(ctx, "quarter_end", null);
        hearCases(ctx);
        foreclosePenaltyLiens(ctx);
        expireContracts(ctx);
        lapseOffers(ctx);
        return;
      default:
        return;
    }
  },

  netWorthContribution(state, entity) {
    return contractsNetWorth(state, entity);
  },

  availableActions(state, seat) {
    return availableActions(state, seat);
  },

  docketLines(state, seat) {
    return contractsDocket(state, seat).map((l) => ({ action: l.action, label: l.label, group: l.group, cost: l.cost, hint: l.effect, available: l.available, reason: l.reason }));
  },
});

// ------------------------------------------------------------------ Public API

export type { ContractsAction, ContractsEvent } from "./actions";
export { INTERNAL_ACTIONS } from "./actions";
export * from "./dsl";
export type * from "./state";
export * from "./judge";
export { CONTRACT_DRAFT_SCHEMA, JUDGE_RULING_SCHEMA, NOTARY_TOOLS } from "./schema";
export { configureContractsHost, resetContractsHost, defaultHost, type ContractsHost } from "./host";
export { draftShapeIssues, draftIssues, reviewDraft, faceValue, stakeValue, registrationFee } from "./validate";
export { buildJudgeBrief, fallbackRuling, sanitizeRuling, plaintiffWinBp, docketBacklog, filingIssues } from "./court";
export { contractsDocket, type DocketLine } from "./docket";
export { contractsNetWorth } from "./networth";
export { optionFairValueCents, SIGMA_PHASE_BP } from "./loans";
export { evalCondition, GIFT_BAND_BP, GIFT_TAX_BP } from "./exec";
export * from "./queries";
