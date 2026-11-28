/**
 * The Court of Chancery (GAME_DESIGN §14): filing, liens, counsel, docket and
 * duration, the odds for exact and ambiguous claims, settlement and the
 * offer-to-settle rule, remedies, appeals, counter-suits and frivolous suits,
 * and landing on the Court square (30).
 *
 * All draws use the 'court' RNG stream. Probabilities are integer basis points.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { nextInt } from "../../math/rng";
import { square } from "../../core/board";
import { cashOf } from "../../core/ledger";
import type { ModuleContext } from "../../core/module";
import { sharesOf, transferShares } from "../../core/tables";
import { dispatchAudit, moveDeed, sendToGaol } from "./bridge";
import type { GameState, SeatId } from "../../core/types";
import { contractsPositions, cs, openJudgmentDebt } from "./assets";
import { clauseGoverning, type Clause, type RestrictTarget } from "./dsl";
import {
  adjustRep,
  adjustScandal,
  clauseOf,
  fireEventTriggers,
  openLienPosition,
  REP_FRIVOLOUS,
  REP_JUDGED_BREACH,
  SCANDAL_FRIVOLOUS,
  seatStats,
} from "./exec";
import { getHost } from "./host";
import {
  APPEAL_BASE_BP,
  APPEAL_FEE_MULT,
  BACKLOG_MAX,
  BACKLOG_PER_CASES,
  clampBp,
  COUNSEL,
  COUNSEL_TIERS,
  counselMod,
  DAMAGES_CAP_MULT,
  DEFAULT_GARNISH_BP,
  EVIDENCE_MAX_BP,
  EXACT_DAMAGES_PER_TIER_BP,
  FILING_FEE_AMBIGUOUS,
  FILING_FEE_EXACT,
  FRIVOLOUS_EVIDENCE_BP,
  FRIVOLOUS_EXTRA,
  JUDGES,
  MAX_INJUNCTION_QUARTERS,
  P_MAX_BP,
  P_MIN_BP,
  REMEDY_KINDS,
  type CounselTier,
  type JudgeBrief,
  type JudgeRuling,
  type Remedy,
} from "./judge";
import type { BreachRecord, CaseOutcome, ContractRecord, CourtCase } from "./state";
import { stakeValue } from "./validate";

type Rd = Readonly<GameState>;

/** Claims without a contract are capped (they are pure disputes). */
export const MAX_GENERAL_CLAIM: Cents = 200_000;
/** Jury duty pays ƒ50 (§14.7). */
export const JURY_DUTY_PAY: Cents = 5_000;
/** Audit (§4.2): undeclared handshake flows fined 25%, scandal +5; over ƒ1,000 is audit fraud. */
export const AUDIT_FINE_BP = 2500;
export const AUDIT_SCANDAL = 5;
export const AUDIT_FRAUD_CENTS: Cents = 100_000;

// ------------------------------------------------------------------ Helpers

export function isBarrister(state: Rd, seat: SeatId): boolean {
  return state.seats.find((s) => s.id === seat)?.background === "barrister";
}

/** The Barrister background pays half filing and counsel fees. */
export function feeFor(state: Rd, seat: SeatId, cents: Cents): Cents {
  return isBarrister(state, seat) ? roundHalfEven(cents / 2) : cents;
}

export function filingFee(kind: "exact" | "ambiguous"): Cents {
  return kind === "exact" ? FILING_FEE_EXACT : FILING_FEE_AMBIGUOUS;
}

export function openCaseCount(state: Rd): number {
  let n = 0;
  for (const c of Object.values(cs(state).cases)) if (c.status === "open" || c.status === "appealed") n += 1;
  return n;
}

/** Docket backlog: 1 quarter per 3 open cases city-wide, 0–2 (§14.3). */
export function docketBacklog(state: Rd): number {
  return Math.min(BACKLOG_MAX, Math.floor(openCaseCount(state) / BACKLOG_PER_CASES));
}

/**
 * The damages cap (§13.5, §14.3): 2× the contract's face value plus the collateral
 * the defendant pledged (its own stake). Collateral pledged by anyone else cannot
 * inflate what the defendant can be made to pay.
 */
export function damagesCap(state: Rd, c: ContractRecord | null, defendant: SeatId | null): Cents {
  return c ? DAMAGES_CAP_MULT * stakeValue(state, c.draft, defendant) : MAX_GENERAL_CLAIM;
}

function getCase(ctx: ModuleContext, id: string): CourtCase {
  const k = cs(ctx.state).cases[id];
  if (!k) ctx.fail("CONTRACTS_NO_CASE", `no case ${id}`);
  return k;
}

function sideOf(k: CourtCase, seat: SeatId): "plaintiff" | "defendant" | null {
  return k.plaintiff === seat ? "plaintiff" : k.defendant === seat ? "defendant" : null;
}

function claimKind(c: ContractRecord | null, cl: Clause | null): "exact" | "ambiguous" {
  if (!c) return "ambiguous";
  if (cl) return clauseGoverning(cl, c.draft.governing);
  return c.draft.governing;
}

/** Breaches by the defendant this case is about: not already before (or decided by) another case. */
function breachesFor(k: { id?: string; contract: string | null; clause: string | null; defendant: SeatId }, state: Rd): BreachRecord[] {
  if (!k.contract) return [];
  const c = cs(state).contracts[k.contract];
  if (!c) return [];
  return c.breaches.filter((b) => b.party === k.defendant && (k.clause === null || b.clause === k.clause) && (b.caseId === null || b.caseId === (k.id ?? "")));
}

function payCounsel(ctx: ModuleContext, seat: SeatId, cents: Cents, ref: string): void {
  if (cents > 0) ctx.transfer(seat, "ECONOMY", cents, "contracts:counsel", { ref });
}

// ------------------------------------------------------------------ Filing

export interface FileInput {
  plaintiff: SeatId;
  defendant: SeatId;
  contract: string | null;
  clause: string | null;
  claimCents: Cents;
  counsel: CounselTier;
}

/** Validate a filing; returns issues (empty = may file). Pure, for the Docket too. */
export function filingIssues(state: Rd, f: FileInput): string[] {
  const out: string[] = [];
  const st = cs(state);
  const d = state.seats.find((s) => s.id === f.defendant);
  if (!d) return [`no seat ${f.defendant}`];
  if (d.status !== "active") out.push(`${f.defendant} is bankrupt`);
  if (f.defendant === f.plaintiff) out.push("you cannot sue yourself");
  if (!Number.isSafeInteger(f.claimCents) || f.claimCents <= 0) out.push("the claim must be positive integer cents");
  if (!COUNSEL_TIERS.includes(f.counsel)) out.push(`counsel must be one of ${COUNSEL_TIERS.join(", ")}`);
  let c: ContractRecord | null = null;
  let cl: Clause | null = null;
  if (f.contract !== null) {
    c = st.contracts[f.contract] ?? null;
    if (!c) return [...out, `no contract ${f.contract}`];
    if (!c.draft.registered) out.push("handshake deals cannot be enforced in court (go to the papers instead)");
    if (c.status === "offered" || c.status === "rejected" || c.status === "withdrawn") out.push(`contract ${c.id} never took effect`);
    if (!c.draft.parties.includes(f.plaintiff) || !c.draft.parties.includes(f.defendant)) out.push("both sides must be parties to the contract");
    if (f.clause !== null) {
      cl = clauseOf(c, f.clause);
      if (!cl) out.push(`no clause ${f.clause} in ${c.id}`);
    }
  } else if (f.clause !== null) out.push("a clause needs a contract");
  const cap = damagesCap(state, c, f.defendant);
  if (f.claimCents > Math.max(cap, FILING_FEE_EXACT)) out.push(`the claim exceeds the cap of ƒ${(cap / 100).toFixed(2)}`);
  for (const k of Object.values(st.cases))
    if ((k.status === "open" || k.status === "appealed") && k.plaintiff === f.plaintiff && k.defendant === f.defendant && k.contract === f.contract && k.clause === f.clause)
      out.push(`case ${k.id} is already before the court`);
  if (out.length === 0) {
    const cost = filingCost(state, f, claimKind(c, cl));
    if ((state.ledger.cash[f.plaintiff] ?? 0) < cost) out.push(`filing costs ƒ${(cost / 100).toFixed(2)}`);
  }
  return out;
}

function freeFilingIndex(state: Rd, plaintiff: SeatId, defendant: SeatId): number {
  return cs(state).freeFilings.findIndex((v) => v.seat === plaintiff && v.against === defendant && v.untilQuarter >= state.clock.quarter);
}

export function filingCost(state: Rd, f: FileInput, kind: "exact" | "ambiguous"): Cents {
  const waived = freeFilingIndex(state, f.plaintiff, f.defendant) >= 0;
  return (waived ? 0 : feeFor(state, f.plaintiff, filingFee(kind))) + feeFor(state, f.plaintiff, COUNSEL[f.counsel].feeCents);
}

function newCase(
  ctx: ModuleContext,
  f: FileInput,
  kind: "exact" | "ambiguous",
  hearingQuarter: number,
  automatic: boolean,
  feeWaived: boolean,
): CourtCase {
  const st = ctx.state;
  const judge = JUDGES[nextInt(ctx.rng("court"), 0, JUDGES.length - 1)]!;
  const id = ctx.nextId("CASE");
  const k: CourtCase = {
    id,
    contract: f.contract,
    clause: f.clause,
    plaintiff: f.plaintiff,
    defendant: f.defendant,
    kind,
    claimCents: f.claimCents,
    filedQuarter: st.clock.quarter,
    filedTurn: st.turn.turnNumber,
    hearingQuarter,
    judge: { ...judge },
    counsel: { plaintiff: f.counsel, defendant: "none" },
    fees: { plaintiff: 0, defendant: 0 },
    filingFeeCents: 0,
    courtBondCents: 0,
    lienPosition: null,
    status: "open",
    ruling: null,
    outcome: null,
    offers: [],
    appeal: null,
    counterOf: null,
    counterCase: null,
    feeWaived,
    automatic,
  };
  cs(st).cases[id] = k;
  for (const b of breachesFor(k, st)) if (b.caseId === null) b.caseId = id;
  return k;
}

/** contracts/fileSuit (§14.1). */
export function fileSuit(ctx: ModuleContext, f: FileInput): CourtCase {
  const st = ctx.state;
  const issues = filingIssues(st, f);
  if (issues.length) ctx.fail("CONTRACTS_CANNOT_FILE", issues.join("; "), { issues });
  const c = f.contract ? cs(st).contracts[f.contract]! : null;
  const cl = c && f.clause ? clauseOf(c, f.clause) : null;
  const kind = claimKind(c, cl);
  const vi = freeFilingIndex(st, f.plaintiff, f.defendant);
  const waived = vi >= 0;
  if (waived) cs(st).freeFilings.splice(vi, 1);
  const hearing = kind === "exact" ? st.clock.quarter : st.clock.quarter + 1 + docketBacklog(st);
  const k = newCase(ctx, f, kind, hearing, false, waived);
  const fee = waived ? 0 : feeFor(st, f.plaintiff, filingFee(kind));
  k.filingFeeCents = fee;
  if (fee > 0) ctx.transfer(f.plaintiff, "EXCHEQUER", fee, "contracts:courtFee", { ref: k.id });
  const counsel = feeFor(st, f.plaintiff, COUNSEL[f.counsel].feeCents);
  payCounsel(ctx, f.plaintiff, counsel, k.id);
  k.fees.plaintiff = fee + counsel;
  placeLien(ctx, k, cl);
  ctx.emit({ type: "contracts/suitFiled", case: k.id, plaintiff: k.plaintiff, defendant: k.defendant, kind, claimCents: k.claimCents, hearingQuarter: k.hearingQuarter });
  return k;
}

/** Filing places a lien on the disputed asset, or escrows cash equal to the claim (§14.1). */
function placeLien(ctx: ModuleContext, k: CourtCase, cl: Clause | null): void {
  const st = ctx.state;
  const a = cl?.action;
  if (a && a.kind === "transfer_deed" && a.from === k.defendant && st.lots[a.square]!.owner === k.defendant) {
    k.lienPosition = openLienPosition(ctx, k.plaintiff, k.defendant, k.claimCents, { kind: "lot", square: a.square }, { contract: k.contract, clause: k.clause, kind: "court_lien", case: k.id });
    return;
  }
  if (a && a.kind === "transfer_shares" && a.from === k.defendant && sharesOf(st, k.defendant, a.ticker) >= a.qty) {
    k.lienPosition = openLienPosition(ctx, k.plaintiff, k.defendant, k.claimCents, { kind: "shares", ticker: a.ticker, qty: a.qty }, { contract: k.contract, clause: k.clause, kind: "court_lien", case: k.id });
    return;
  }
  const bond = Math.min(k.claimCents, Math.max(0, cashOf(st, k.defendant)));
  if (bond > 0) {
    ctx.transfer(k.defendant, "ESCROW", bond, "contracts:courtBond", { ref: k.id });
    k.courtBondCents = bond;
  }
}

function releaseLiens(ctx: ModuleContext, k: CourtCase): void {
  if (k.courtBondCents > 0) {
    ctx.transfer("ESCROW", k.defendant, k.courtBondCents, "contracts:courtBondRelease", { ref: k.id });
    k.courtBondCents = 0;
  }
  if (k.lienPosition) {
    const p = ctx.state.positions[k.lienPosition];
    if (p && p.status === "open") {
      p.status = "closed";
      p.principal = 0;
    }
  }
}

/** An ambiguous breach (restrict / vote_with / gentleman) opens a case automatically. No fee, no lien. */
export function openAutoCase(ctx: ModuleContext, c: ContractRecord, b: BreachRecord): CourtCase {
  const st = ctx.state;
  for (const k of Object.values(cs(st).cases)) {
    if (k.status === "open" && k.contract === c.id && k.clause === b.clause && k.defendant === b.party && k.plaintiff === b.victim) {
      b.caseId = k.id;
      return k;
    }
  }
  const cap = damagesCap(st, c, b.party);
  const claim = Math.max(1, Math.min(cap, Math.max(b.lossCents, c.faceValueCents)));
  const k = newCase(
    ctx,
    { plaintiff: b.victim, defendant: b.party, contract: c.id, clause: b.clause, claimCents: claim, counsel: "none" },
    "ambiguous",
    st.clock.quarter + 1 + docketBacklog(st),
    true,
    true,
  );
  k.counsel.plaintiff = "none";
  ctx.emit({ type: "contracts/suitFiled", case: k.id, plaintiff: k.plaintiff, defendant: k.defendant, kind: "ambiguous", claimCents: claim, hearingQuarter: k.hearingQuarter });
  return k;
}

// ------------------------------------------------------------------ Counsel, settlement, withdrawal

export const TIER_RANK: Record<CounselTier, number> = { none: 0, clerk: 1, solicitor: 2, barrister: 3, silk: 4 };

export function counselUpgradeCost(state: Rd, k: CourtCase, seat: SeatId, tier: CounselTier): Cents {
  const side = sideOf(k, seat)!;
  return feeFor(state, seat, Math.max(0, COUNSEL[tier].feeCents - COUNSEL[k.counsel[side]].feeCents));
}

export function hireCounsel(ctx: ModuleContext, seat: SeatId, caseId: string, tier: CounselTier): void {
  const k = getCase(ctx, caseId);
  const side = sideOf(k, seat);
  if (!side) ctx.fail("ILLEGAL_ACTION", `${seat} is not a party to ${caseId}`);
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  if (!COUNSEL_TIERS.includes(tier)) ctx.fail("INVALID_ARGUMENT", `unknown counsel ${tier}`);
  if (TIER_RANK[tier] <= TIER_RANK[k.counsel[side]]) ctx.fail("ILLEGAL_ACTION", `already represented by ${COUNSEL[k.counsel[side]].name}`);
  const cost = counselUpgradeCost(ctx.state, k, seat, tier);
  if (cashOf(ctx.state, seat) < cost) ctx.fail("INSUFFICIENT_FUNDS", `counsel costs ${cost}¢`);
  payCounsel(ctx, seat, cost, k.id);
  k.fees[side] += cost;
  k.counsel[side] = tier;
  ctx.emit({ type: "contracts/counselHired", case: k.id, seat, tier, feeCents: cost });
}

export function offerSettlement(ctx: ModuleContext, seat: SeatId, caseId: string, cents: Cents): void {
  const k = getCase(ctx, caseId);
  const side = sideOf(k, seat);
  if (!side) ctx.fail("ILLEGAL_ACTION", `${seat} is not a party to ${caseId}`);
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  if (!Number.isSafeInteger(cents) || cents < 0) ctx.fail("INVALID_ARGUMENT", "the offer must be non-negative integer cents");
  // A defendant's offer must be payable (court bond + cash), or it could bait the offer-to-settle rule.
  if (side === "defendant" && cents > k.courtBondCents + Math.max(0, cashOf(ctx.state, seat)))
    ctx.fail("INSUFFICIENT_FUNDS", `${seat} cannot pay ƒ${(cents / 100).toFixed(2)}`);
  for (const o of k.offers) if (o.from === seat && o.status === "open") o.status = "lapsed";
  const id = `${k.id}-o${k.offers.length + 1}`;
  k.offers.push({ id, from: seat, cents, status: "open" });
  ctx.emit({ type: "contracts/settlementOffered", case: k.id, offer: id, from: seat, cents });
}

/** Cash a settlement / damages payment: from the court bond first, then the defendant's cash. Returns paid. */
function payFromDefendant(ctx: ModuleContext, k: CourtCase, cents: Cents, reason: string, allowShort: boolean): Cents {
  const fromBond = Math.min(cents, k.courtBondCents);
  if (fromBond > 0) {
    ctx.transfer("ESCROW", k.plaintiff, fromBond, reason, { ref: k.id });
    k.courtBondCents -= fromBond;
  }
  const rest = cents - fromBond;
  const cash = Math.max(0, cashOf(ctx.state, k.defendant));
  if (!allowShort && rest > cash) ctx.fail("INSUFFICIENT_FUNDS", `${k.defendant} cannot pay ƒ${(rest / 100).toFixed(2)}`);
  const fromCash = Math.min(rest, cash);
  if (fromCash > 0) ctx.transfer(k.defendant, k.plaintiff, fromCash, reason, { ref: k.id });
  return fromBond + fromCash;
}

export function answerSettlement(ctx: ModuleContext, seat: SeatId, caseId: string, offerId: string, accept: boolean): void {
  const k = getCase(ctx, caseId);
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  const o = k.offers.find((x) => x.id === offerId);
  if (!o || o.status !== "open") ctx.fail("INVALID_ARGUMENT", `no open offer ${offerId}`);
  const side = sideOf(k, seat);
  if (!side || o.from === seat) ctx.fail("ILLEGAL_ACTION", `${seat} cannot answer this offer`);
  if (!accept) {
    o.status = "rejected";
    ctx.emit({ type: "contracts/settlementAnswered", case: k.id, offer: o.id, accepted: false });
    return;
  }
  payFromDefendant(ctx, k, o.cents, "contracts:settlement", false);
  o.status = "accepted";
  closeAsSettled(ctx, k);
  if (k.counterCase) {
    const kc = cs(ctx.state).cases[k.counterCase];
    if (kc && kc.status === "open") closeAsSettled(ctx, kc);
  }
  if (k.counterOf) {
    const kc = cs(ctx.state).cases[k.counterOf];
    if (kc && kc.status === "open") closeAsSettled(ctx, kc);
  }
  ctx.emit({ type: "contracts/settlementAnswered", case: k.id, offer: o.id, accepted: true });
}

function closeAsSettled(ctx: ModuleContext, k: CourtCase): void {
  releaseLiens(ctx, k);
  k.status = "settled";
  for (const o of k.offers) if (o.status === "open") o.status = "lapsed";
}

export function withdrawSuit(ctx: ModuleContext, seat: SeatId, caseId: string): void {
  const k = getCase(ctx, caseId);
  if (k.plaintiff !== seat) ctx.fail("ILLEGAL_ACTION", "only the plaintiff may withdraw");
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  releaseLiens(ctx, k);
  k.status = "withdrawn";
  // The breaches were never adjudicated: they may be sued on again.
  if (k.contract) for (const b of cs(ctx.state).contracts[k.contract]?.breaches ?? []) if (b.caseId === k.id) b.caseId = null;
  for (const o of k.offers) if (o.status === "open") o.status = "lapsed";
  ctx.emit({ type: "contracts/suitWithdrawn", case: k.id });
}

// ------------------------------------------------------------------ Rulings (Judge hook)

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function sanitizeTarget(t: unknown): RestrictTarget | null {
  if (!isObj(t)) return null;
  if (t["kind"] === "any") return { kind: "any" };
  if (t["kind"] === "square" && Number.isInteger(t["square"]) && (t["square"] as number) >= 0 && (t["square"] as number) < 40) return { kind: "square", square: t["square"] as number };
  if (t["kind"] === "ward" && Number.isInteger(t["ward"]) && (t["ward"] as number) >= 1 && (t["ward"] as number) <= 8) return { kind: "ward", ward: t["ward"] as number };
  if (t["kind"] === "ticker" && typeof t["ticker"] === "string" && /^[A-Z]{2,5}$/.test(t["ticker"])) return { kind: "ticker", ticker: t["ticker"] };
  return null;
}

/** Validate and cap an untrusted ruling: evidence ±0.30, damages ≤ 2× face, remedies from the fixed list. */
export function sanitizeRuling(state: Rd, k: CourtCase, r: unknown): JudgeRuling | null {
  if (!isObj(r)) return null;
  const c = k.contract ? cs(state).contracts[k.contract] ?? null : null;
  const cap = damagesCap(state, c, k.defendant);
  const ev = typeof r["evidenceBp"] === "number" && Number.isFinite(r["evidenceBp"]) ? clampBp(r["evidenceBp"], -EVIDENCE_MAX_BP, EVIDENCE_MAX_BP) : null;
  const dmg = typeof r["damagesCents"] === "number" && Number.isFinite(r["damagesCents"]) ? Math.max(0, Math.min(cap, Math.round(r["damagesCents"]))) : null;
  if (ev === null || dmg === null || typeof r["liable"] !== "boolean") return null;
  const remedies: Remedy[] = [];
  if (Array.isArray(r["remedies"]))
    for (const x of r["remedies"].slice(0, 4)) {
      if (!isObj(x) || !(REMEDY_KINDS as readonly unknown[]).includes(x["kind"])) continue;
      if (x["kind"] === "damages" || x["kind"] === "specific_performance") remedies.push({ kind: x["kind"] });
      else if (x["kind"] === "garnishment" && Number.isInteger(x["bp"]) && (x["bp"] as number) >= 1 && (x["bp"] as number) <= 10000)
        remedies.push({ kind: "garnishment", bp: x["bp"] as number });
      else if (x["kind"] === "injunction" && ["no_build", "no_sell", "no_bid"].includes(x["what"] as string)) {
        const t = sanitizeTarget(x["target"]);
        const qn = Number.isInteger(x["quarters"]) ? Math.max(1, Math.min(MAX_INJUNCTION_QUARTERS, x["quarters"] as number)) : 0;
        if (t && qn) remedies.push({ kind: "injunction", what: x["what"] as "no_build", target: t, quarters: qn });
      }
    }
  const reasoning = typeof r["reasoning"] === "string" ? r["reasoning"].slice(0, 2000) : "";
  return { liable: r["liable"], evidenceBp: ev, damagesCents: dmg, remedies, reasoning };
}

export function submitRuling(ctx: ModuleContext, caseId: string, ruling: unknown): void {
  const k = getCase(ctx, caseId);
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  if (k.kind !== "ambiguous") ctx.fail("ILLEGAL_ACTION", "exact claims are decided from the action log");
  const r = sanitizeRuling(ctx.state, k, ruling);
  if (!r) ctx.fail("INVALID_ARGUMENT", "malformed ruling");
  k.ruling = r;
  ctx.emit({ type: "contracts/rulingSubmitted", case: k.id });
}

/** What the LLM Judge is shown (data only). */
export function buildJudgeBrief(state: Rd, caseId: string, submissions: { plaintiff: string; defendant: string } = { plaintiff: "", defendant: "" }): JudgeBrief | null {
  const k = cs(state).cases[caseId];
  if (!k) return null;
  const c = k.contract ? cs(state).contracts[k.contract] ?? null : null;
  const st = cs(state).stats;
  const conduct = (s: SeatId) => ({ breaches: st[s]?.breaches ?? 0, casesLost: st[s]?.casesLost ?? 0, frivolous: st[s]?.frivolous ?? 0 });
  const evidence = c
    ? c.breaches
        .filter((b) => k.clause === null || b.clause === k.clause)
        .map((b) => ({ quarter: b.quarter, turn: b.turn, party: b.party, kind: b.kind, lossCents: b.lossCents, clause: b.clause }))
    : [];
  return {
    caseId,
    kind: k.kind,
    plaintiff: k.plaintiff,
    defendant: k.defendant,
    claimCents: k.claimCents,
    faceValueCents: c ? c.faceValueCents : 0,
    damagesCapCents: damagesCap(state, c, k.defendant),
    contract: c ? JSON.parse(JSON.stringify(c.draft)) : null,
    clause: c && k.clause ? JSON.parse(JSON.stringify(clauseOf(c, k.clause))) : null,
    evidence,
    priorConduct: { [k.plaintiff]: conduct(k.plaintiff), [k.defendant]: conduct(k.defendant) },
    submissions: { plaintiff: String(submissions.plaintiff).slice(0, 2000), defendant: String(submissions.defendant).slice(0, 2000) },
    allowedRemedies: REMEDY_KINDS,
  };
}

/**
 * The offline rule table (§14.3): whether a relevant event happened, the timing,
 * and prior conduct, giving evidenceScore in ±0.30. Gentleman's clauses have no
 * machine evidence and start neutral.
 */
export function fallbackRuling(state: Rd, caseId: string): JudgeRuling {
  const k = cs(state).cases[caseId]!;
  const c = k.contract ? cs(state).contracts[k.contract] ?? null : null;
  const cl = c && k.clause ? clauseOf(c, k.clause) : null;
  const bs = breachesFor(k, state);
  const gentleman = cl?.action.kind === "gentleman";
  let ev = gentleman ? 0 : bs.length ? 2000 : -2500;
  const reasons: string[] = [];
  if (bs.length) {
    reasons.push(`${bs.length} recorded breach(es) by the defendant`);
    const last = bs[bs.length - 1]!;
    if (last.quarter >= k.filedQuarter - 1) {
      ev += 500;
      reasons.push("the suit was filed promptly");
    }
  } else reasons.push(gentleman ? "a gentleman's clause: no machine evidence either way" : "no relevant event in the record");
  const st = cs(state).stats;
  const otherBreaches = Math.max(0, (st[k.defendant]?.breaches ?? 0) - bs.length);
  if (otherBreaches) {
    ev += Math.min(1000, 500 * otherBreaches);
    reasons.push("the defendant has prior breaches");
  }
  const friv = st[k.plaintiff]?.frivolous ?? 0;
  if (friv) {
    ev -= Math.min(1000, 500 * friv);
    reasons.push("the plaintiff has brought frivolous suits before");
  }
  ev = clampBp(ev, -EVIDENCE_MAX_BP, EVIDENCE_MAX_BP);
  const cap = damagesCap(state, c, k.defendant);
  const remedies: Remedy[] = [{ kind: "damages" }];
  const a = cl?.action;
  if (a?.kind === "restrict") remedies.push({ kind: "injunction", what: a.what, target: a.target, quarters: 4 });
  if (a?.kind === "transfer_deed" || a?.kind === "transfer_shares") remedies.push({ kind: "specific_performance" });
  return { liable: ev > 0, evidenceBp: ev, damagesCents: Math.min(k.claimCents, cap), remedies, reasoning: reasons.join("; ") };
}

// ------------------------------------------------------------------ Judgment

/**
 * Exact claims: damages = unapplied liquidated damages, else actual loss not yet
 * recovered; ±10% per counsel tier. Breaches of a loan clause carry no damages: the
 * unpaid amount stays owed on the loan itself (arrears, foreclosure deficiency), and
 * awarding it again would let the lender collect twice.
 */
export function exactDamages(state: Rd, k: Pick<CourtCase, "contract" | "clause" | "defendant" | "counsel" | "claimCents"> & { id?: string }): Cents {
  const c = k.contract ? cs(state).contracts[k.contract] ?? null : null;
  let d = 0;
  for (const b of breachesFor(k, state)) {
    const cl = c && b.clause ? clauseOf(c, b.clause) : null;
    if (cl?.action.kind === "loan") continue;
    if (cl?.penalty?.kind === "liquidated_damages" && !b.ldApplied) d += cl.penalty.cents;
    else d += Math.max(0, b.lossCents - b.recoveredCents);
  }
  const diff = COUNSEL[k.counsel.plaintiff].modBp - COUNSEL[k.counsel.defendant].modBp;
  const mult = 10000 + (diff / 1000) * EXACT_DAMAGES_PER_TIER_BP;
  return Math.max(0, Math.min(k.claimCents, roundHalfEven((d * mult) / 10000)));
}

export function plaintiffWinBp(state: Rd, k: CourtCase, evidenceBp: number): number {
  const host = getHost();
  const pc = counselMod(k.counsel.plaintiff, isBarrister(state, k.plaintiff));
  const dc = counselMod(k.counsel.defendant, isBarrister(state, k.defendant));
  const rep = (host.reputation(state, k.plaintiff) - host.reputation(state, k.defendant)) * 50; // (repP − repD)/200 in bp
  return clampBp(5000 + evidenceBp + (pc - dc) + rep + k.judge.temperamentBp, P_MIN_BP, P_MAX_BP);
}

/** Hear every case due this quarter, then any appeals (gazette step). */
export function hearCases(ctx: ModuleContext): void {
  const st = ctx.state;
  const q = st.clock.quarter;
  for (const k of Object.values(cs(st).cases)) if (k.status === "open" && k.hearingQuarter <= q) judgeCase(ctx, k);
  for (const k of Object.values(cs(st).cases)) if (k.status === "appealed" && k.appeal && k.appeal.hearingQuarter <= q) decideAppeal(ctx, k);
  for (const k of Object.values(cs(st).cases))
    if ((k.status === "judged" || k.status === "dismissed") && k.outcome && q > k.outcome.quarter + 1) k.status = "closed";
}

export function judgeCase(ctx: ModuleContext, k: CourtCase): void {
  const st = ctx.state;
  const c = k.contract ? cs(st).contracts[k.contract] ?? null : null;
  const cl = c && k.clause ? clauseOf(c, k.clause) : null;
  let outcome: CaseOutcome;
  if (k.kind === "exact") {
    const has = breachesFor(k, st).length > 0;
    const remedies: Remedy[] = [{ kind: "damages" }];
    if (cl && (cl.action.kind === "transfer_deed" || cl.action.kind === "transfer_shares")) remedies.unshift({ kind: "specific_performance" });
    outcome = {
      plaintiffWins: has,
      pBp: has ? 10000 : 0,
      roll: null,
      evidenceBp: has ? EVIDENCE_MAX_BP : -EVIDENCE_MAX_BP,
      damagesCents: has ? exactDamages(st, k) : 0,
      paidCents: 0,
      remedies: has ? remedies : [],
      frivolous: !has,
      awardCents: 0,
      delivered: null,
      quarter: st.clock.quarter,
      source: "exact",
      reasoning: has ? "the action log shows the breach" : "the action log shows no breach",
    };
  } else {
    const r = k.ruling ?? fallbackRuling(st, k.id);
    const pBp = plaintiffWinBp(st, k, r.evidenceBp);
    const roll = nextInt(ctx.rng("court"), 0, 9999);
    const win = roll < pBp;
    outcome = {
      plaintiffWins: win,
      pBp,
      roll,
      evidenceBp: r.evidenceBp,
      damagesCents: win ? Math.min(r.damagesCents, damagesCap(st, c, k.defendant)) : 0,
      paidCents: 0,
      remedies: win ? r.remedies : [],
      frivolous: !win && r.evidenceBp < FRIVOLOUS_EVIDENCE_BP,
      awardCents: 0,
      delivered: null,
      quarter: st.clock.quarter,
      source: k.ruling ? "judge" : "fallback",
      reasoning: r.reasoning,
    };
  }
  k.outcome = outcome;
  // Everything this hearing looked at is now adjudicated (incl. breaches recorded after filing).
  for (const b of breachesFor(k, st)) b.caseId = k.id;
  for (const o of k.offers) if (o.status === "open") o.status = "lapsed";
  if (outcome.plaintiffWins) {
    applyWin(ctx, k, c, cl, outcome, !k.ruling);
    k.status = "judged";
  } else {
    k.status = "dismissed";
    seatStats(ctx, k.plaintiff).casesLost += 1;
    if (outcome.frivolous) penalizeFrivolous(ctx, k);
  }
  // Offer-to-settle rule (§14.4): rejecting more than you then win (cash + specific performance) costs the defendant's fees.
  const best = Math.max(0, ...k.offers.filter((o) => o.from === k.defendant && o.status === "rejected").map((o) => o.cents));
  if (best > 0 && best > outcome.awardCents && k.fees.defendant > 0)
    ctx.transfer(k.plaintiff, k.defendant, k.fees.defendant, "contracts:offerToSettle", { ref: k.id, allowNegative: true });
  releaseLiens(ctx, k);
  cs(st).notices.push({
    kind: "judgment",
    ref: k.id,
    quarter: st.clock.quarter,
    text: `${k.plaintiff} v ${k.defendant} (${k.id}): ${outcome.plaintiffWins ? `judgment for the plaintiff, ƒ${(outcome.damagesCents / 100).toFixed(2)}` : outcome.frivolous ? "dismissed as frivolous" : "dismissed"}.`,
  });
  ctx.emit({ type: "contracts/judgment", case: k.id, outcome });
  fireEventTriggers(ctx, "judgment", outcome.plaintiffWins ? k.defendant : k.plaintiff);
}

function penalizeFrivolous(ctx: ModuleContext, k: CourtCase): void {
  ctx.transfer(k.plaintiff, k.defendant, k.fees.defendant + FRIVOLOUS_EXTRA, "contracts:frivolousSuit", { ref: k.id, allowNegative: true });
  adjustScandal(ctx, k.plaintiff, SCANDAL_FRIVOLOUS, `frivolous suit ${k.id}`);
  adjustRep(ctx, k.plaintiff, REP_FRIVOLOUS, `frivolous suit ${k.id}`);
  seatStats(ctx, k.plaintiff).frivolous += 1;
}

function applyWin(ctx: ModuleContext, k: CourtCase, c: ContractRecord | null, cl: Clause | null, o: CaseOutcome, fallback: boolean): void {
  const st = ctx.state;
  let damages = o.damagesCents;
  let delivered = 0;
  for (const r of o.remedies) {
    if (r.kind === "specific_performance" && cl) {
      const a = cl.action;
      if (a.kind === "transfer_deed" && a.to === k.plaintiff) {
        const lot = st.lots[a.square]!;
        if (lot.owner === k.defendant && !lot.mortgaged) {
          if (k.lienPosition) st.positions[k.lienPosition]!.status = "closed";
          moveDeed(ctx, a.square, k.plaintiff);
          const v = getHost().assessedValue(st, a.square);
          delivered += v;
          o.delivered = { kind: "deed", square: a.square };
          damages = Math.max(0, damages - v);
          ctx.emit({ type: "contracts/clauseExecuted", contract: c!.id, clause: cl.id, kind: "specific_performance", detail: `${square(a.square).name} → ${k.plaintiff}` });
        }
      }
      if (a.kind === "transfer_shares" && a.to === k.plaintiff) {
        const price = a.priceCents * a.qty;
        if (sharesOf(st, k.defendant, a.ticker) >= a.qty && cashOf(st, k.plaintiff) >= price) {
          transferShares(st, k.defendant, k.plaintiff, a.ticker, a.qty);
          if (price > 0) ctx.transfer(k.plaintiff, k.defendant, price, "contracts:shareConsideration", { ref: k.id });
          const v = Math.max(0, getHost().refPrice(st, a.ticker) * a.qty - price);
          delivered += v;
          o.delivered = { kind: "shares", ticker: a.ticker, qty: a.qty, priceCents: a.priceCents };
          damages = Math.max(0, damages - v);
          ctx.emit({ type: "contracts/clauseExecuted", contract: c!.id, clause: cl.id, kind: "specific_performance", detail: `${a.qty} ${a.ticker} → ${k.plaintiff}` });
        }
      }
    }
    if (r.kind === "injunction") {
      const until = st.clock.quarter + r.quarters;
      cs(st).injunctions.push({ id: `${k.id}-inj${cs(st).injunctions.length + 1}`, party: k.defendant, beneficiary: k.plaintiff, what: r.what, target: r.target, untilQuarter: until, caseId: k.id });
      ctx.emit({ type: "contracts/injunction", case: k.id, party: k.defendant, what: r.what, untilQuarter: until });
    }
  }
  o.damagesCents = damages;
  o.awardCents = damages + delivered;
  const paid = payFromDefendant(ctx, k, damages, "contracts:damages", true);
  o.paidCents = paid;
  const unpaid = damages - paid;
  if (unpaid > 0) {
    let garnish = 0;
    for (const r of o.remedies) if (r.kind === "garnishment") garnish = r.bp;
    if (!garnish && fallback) garnish = DEFAULT_GARNISH_BP;
    openJudgmentDebt(ctx, k.plaintiff, k.defendant, unpaid, { contract: k.contract, case: k.id, reason: "court judgment", garnishBp: garnish });
  }
  if (c) {
    let left = damages;
    for (const b of breachesFor(k, st)) {
      const add = Math.min(left, Math.max(0, b.lossCents - b.recoveredCents));
      b.recoveredCents += add;
      left -= add;
      const cl2 = b.clause ? clauseOf(c, b.clause) : null;
      if (cl2?.penalty?.kind === "liquidated_damages") b.ldApplied = true;
    }
  }
  adjustRep(ctx, k.defendant, REP_JUDGED_BREACH, `breach judged against you (${k.id})`);
  seatStats(ctx, k.plaintiff).casesWon += 1;
  seatStats(ctx, k.defendant).casesLost += 1;
}

// ------------------------------------------------------------------ Appeals & counter-suits

export function appealIssues(state: Rd, seat: SeatId, k: CourtCase | undefined, tier: CounselTier): string[] {
  if (!k) return ["no such case"];
  if (k.status !== "judged" && k.status !== "dismissed") return [`case ${k.id} is ${k.status}`];
  if (k.appeal) return ["one appeal per case"];
  if (!k.outcome || state.clock.quarter > k.outcome.quarter + 1) return ["the time to appeal has passed"];
  const loser = k.outcome.plaintiffWins ? k.defendant : k.plaintiff;
  if (seat !== loser) return ["only the losing side may appeal"];
  // An exact claim is read off the action log (§14.3): a dismissal for want of any breach is not a matter of odds.
  if (k.kind === "exact" && !k.outcome.plaintiffWins) return ["the action log shows no breach: there is nothing to appeal"];
  if (!COUNSEL_TIERS.includes(tier)) return [`counsel must be one of ${COUNSEL_TIERS.join(", ")}`];
  const cost = appealCost(state, k, seat, tier);
  if ((state.ledger.cash[seat] ?? 0) < cost) return [`the appeal costs ƒ${(cost / 100).toFixed(2)}`];
  return [];
}

export function appealCost(state: Rd, k: CourtCase, seat: SeatId, tier: CounselTier): Cents {
  const side = sideOf(k, seat)!;
  const fee = feeFor(state, seat, APPEAL_FEE_MULT * filingFee(k.kind));
  const counsel = TIER_RANK[tier] > TIER_RANK[k.counsel[side]] ? counselUpgradeCost(state, k, seat, tier) : 0;
  return fee + counsel;
}

export function appeal(ctx: ModuleContext, seat: SeatId, caseId: string, tier: CounselTier): void {
  const st = ctx.state;
  const k = cs(st).cases[caseId];
  const issues = appealIssues(st, seat, k, tier);
  if (issues.length) ctx.fail("CONTRACTS_CANNOT_APPEAL", issues.join("; "));
  const kk = k!;
  const side = sideOf(kk, seat)!;
  const fee = feeFor(st, seat, APPEAL_FEE_MULT * filingFee(kk.kind));
  ctx.transfer(seat, "EXCHEQUER", fee, "contracts:courtFee", { ref: kk.id });
  if (TIER_RANK[tier] > TIER_RANK[kk.counsel[side]]) {
    const cost = counselUpgradeCost(st, kk, seat, tier);
    payCounsel(ctx, seat, cost, kk.id);
    kk.fees[side] += cost;
    kk.counsel[side] = tier;
  }
  kk.fees[side] += fee;
  kk.appeal = { by: seat, feeCents: fee, counsel: kk.counsel[side], hearingQuarter: st.clock.quarter + 1, status: "pending", pBp: null, roll: null };
  kk.status = "appealed";
  ctx.emit({ type: "contracts/appealFiled", case: kk.id, by: seat, hearingQuarter: kk.appeal.hearingQuarter });
}

/** Appeal: reverses with probability 25% + counsel difference (§14.6). */
export function decideAppeal(ctx: ModuleContext, k: CourtCase): void {
  const st = ctx.state;
  const ap = k.appeal!;
  const o = k.outcome!;
  const appellant = ap.by;
  const respondent = appellant === k.plaintiff ? k.defendant : k.plaintiff;
  const sideA = sideOf(k, appellant)!;
  const sideR = sideOf(k, respondent)!;
  const pBp = clampBp(
    APPEAL_BASE_BP + counselMod(k.counsel[sideA], isBarrister(st, appellant)) - counselMod(k.counsel[sideR], isBarrister(st, respondent)),
    0,
    10000,
  );
  const roll = nextInt(ctx.rng("court"), 0, 9999);
  const reversed = roll < pBp;
  ap.pBp = pBp;
  ap.roll = roll;
  ap.status = reversed ? "reversed" : "upheld";
  if (reversed) {
    if (o.plaintiffWins) reversePlaintiffWin(ctx, k);
    else {
      const c = k.contract ? cs(st).contracts[k.contract] ?? null : null;
      const cl = c && k.clause ? clauseOf(c, k.clause) : null;
      o.plaintiffWins = true;
      o.damagesCents = k.kind === "exact" ? exactDamages(st, k) : Math.min((k.ruling ?? fallbackRuling(st, k.id)).damagesCents, damagesCap(st, c, k.defendant));
      o.remedies = [{ kind: "damages" }];
      seatStats(ctx, k.plaintiff).casesLost -= 1;
      applyWin(ctx, k, c, cl, o, true);
    }
  }
  k.status = "closed";
  ctx.emit({ type: "contracts/appealDecided", case: k.id, reversed, pBp, roll });
}

/**
 * A judgment for the plaintiff is reversed on appeal: everything the plaintiff
 * collected on it comes back (the damages paid at judgment, plus anything later
 * collected on the judgment debt by close-of-business collection or garnishment),
 * whatever specific performance delivered is returned, the judgment debt and the
 * injunctions are cancelled, and the Reputation hit is restored.
 */
export function reversePlaintiffWin(ctx: ModuleContext, k: CourtCase): void {
  const st = ctx.state;
  const o = k.outcome!;
  let owedBack = o.paidCents;
  for (const p of contractsPositions(st, "judgment"))
    if (p.terms["case"] === k.id && p.creditor === k.plaintiff && p.debtor === k.defendant) {
      const original = typeof p.terms["originalCents"] === "number" ? (p.terms["originalCents"] as number) : p.principal;
      owedBack += Math.max(0, original - p.principal);
      p.principal = 0;
      p.status = "closed";
    }
  const d = o.delivered;
  if (d && d.kind === "deed") {
    const lot = st.lots[d.square]!;
    if (lot.owner === k.plaintiff && !lot.mortgaged) moveDeed(ctx, d.square, k.defendant);
    else owedBack += getHost().assessedValue(st, d.square);
  } else if (d && d.kind === "shares") {
    const back = Math.min(d.qty, sharesOf(st, k.plaintiff, d.ticker));
    if (back > 0) transferShares(st, k.plaintiff, k.defendant, d.ticker, back);
    // The defendant returns the consideration for the shares it gets back; missing shares are owed at P_ref.
    const px = getHost().refPrice(st, d.ticker);
    owedBack += (d.qty - back) * px - back * d.priceCents;
  }
  if (owedBack < 0) {
    const pay = Math.min(-owedBack, Math.max(0, cashOf(st, k.defendant)));
    if (pay > 0) ctx.transfer(k.defendant, k.plaintiff, pay, "contracts:appealRefund", { ref: k.id });
    if (-owedBack > pay) openJudgmentDebt(ctx, k.plaintiff, k.defendant, -owedBack - pay, { contract: k.contract, case: k.id, reason: "appeal refund" });
  } else if (owedBack > 0) {
    const refund = Math.min(owedBack, Math.max(0, cashOf(st, k.plaintiff)));
    if (refund > 0) ctx.transfer(k.plaintiff, k.defendant, refund, "contracts:appealRefund", { ref: k.id });
    if (owedBack > refund) openJudgmentDebt(ctx, k.defendant, k.plaintiff, owedBack - refund, { contract: k.contract, case: k.id, reason: "appeal refund" });
  }
  cs(st).injunctions = cs(st).injunctions.filter((i) => i.caseId !== k.id);
  adjustRep(ctx, k.defendant, -REP_JUDGED_BREACH, `judgment reversed on appeal (${k.id})`);
  seatStats(ctx, k.plaintiff).casesWon -= 1;
  seatStats(ctx, k.defendant).casesLost -= 1;
  o.plaintiffWins = false;
  o.damagesCents = 0;
  o.paidCents = 0;
  o.awardCents = 0;
  o.delivered = null;
}

export function counterSue(ctx: ModuleContext, seat: SeatId, caseId: string, claim: Cents, tier: CounselTier): CourtCase {
  const st = ctx.state;
  const k = getCase(ctx, caseId);
  if (k.defendant !== seat) ctx.fail("ILLEGAL_ACTION", "only the defendant may counter-sue");
  if (k.status !== "open") ctx.fail("CONTRACTS_CASE_CLOSED", `case ${caseId} is ${k.status}`);
  if (k.counterCase || k.counterOf) ctx.fail("ILLEGAL_ACTION", "this case already has a counter-suit");
  if (!COUNSEL_TIERS.includes(tier)) ctx.fail("INVALID_ARGUMENT", `unknown counsel ${tier}`);
  if (!Number.isSafeInteger(claim) || claim <= 0) ctx.fail("INVALID_ARGUMENT", "the claim must be positive integer cents");
  const c = k.contract ? cs(st).contracts[k.contract] ?? null : null;
  const cap = damagesCap(st, c, k.plaintiff);
  if (claim > Math.max(cap, FILING_FEE_EXACT)) ctx.fail("INVALID_ARGUMENT", `the claim exceeds the cap of ${cap}¢`);
  const fee = feeFor(st, seat, filingFee(k.kind));
  const counsel = feeFor(st, seat, COUNSEL[tier].feeCents);
  if (cashOf(st, seat) < fee + counsel) ctx.fail("INSUFFICIENT_FUNDS", `the counter-suit costs ${fee + counsel}¢`);
  const kc = newCase(ctx, { plaintiff: seat, defendant: k.plaintiff, contract: k.contract, clause: null, claimCents: claim, counsel: tier }, k.kind, k.hearingQuarter, false, false);
  kc.counterOf = k.id;
  k.counterCase = kc.id;
  kc.counsel.defendant = k.counsel.plaintiff;
  ctx.transfer(seat, "EXCHEQUER", fee, "contracts:courtFee", { ref: kc.id });
  payCounsel(ctx, seat, counsel, kc.id);
  kc.filingFeeCents = fee;
  kc.fees.plaintiff = fee + counsel;
  if (TIER_RANK[tier] > TIER_RANK[k.counsel.defendant]) k.counsel.defendant = tier; // the same counsel argues both
  ctx.emit({ type: "contracts/suitFiled", case: kc.id, plaintiff: kc.plaintiff, defendant: kc.defendant, kind: kc.kind, claimCents: claim, hearingQuarter: kc.hearingQuarter });
  return kc;
}

// ------------------------------------------------------------------ Court square & audits

/**
 * The contracts part of an Audit (§4.2): handshake money flows are marked as
 * found. `undeclaredFlows` is cleared at the next hook, after the politics audit
 * (which reads it to compute the fine) has run in the same action.
 */
export function markAudited(ctx: ModuleContext, seat: SeatId): Cents {
  const st = cs(ctx.state);
  let total = 0;
  for (const f of st.handshakeFlows) {
    if (f.audited || (f.payer !== seat && f.payee !== seat)) continue;
    f.audited = true;
    total += f.cents;
  }
  if (!st.auditClearPending.includes(seat)) st.auditClearPending.push(seat);
  return total;
}

export function flushAuditClears(state: GameState): void {
  const st = cs(state);
  if (!st.auditClearPending.length) return;
  for (const s of st.auditClearPending) st.undeclaredFlows[s] = 0;
  st.auditClearPending = [];
}

/** An audit the contracts module starts itself (Court square 1–2). */
export function auditHandshakes(ctx: ModuleContext, seat: SeatId, reason: string): void {
  const st = ctx.state;
  const { fined } = dispatchAudit(ctx, seat, reason);
  const total = markAudited(ctx, seat);
  let fine = 0;
  if (!fined) {
    // No politics module to fine: undeclared flows are fined at 25%, scandal +5.
    fine = roundHalfEven((total * AUDIT_FINE_BP) / 10000);
    if (fine > 0) {
      ctx.transfer(seat, "EXCHEQUER", fine, "contracts:auditFine", { allowNegative: true });
      adjustScandal(ctx, seat, AUDIT_SCANDAL, "undeclared handshake flows");
    }
  }
  if (total > AUDIT_FRAUD_CENTS) {
    cs(st).auditFraud.push({ seat, cents: total, quarter: st.clock.quarter });
    sendToGaol(ctx, seat, "auditFraud");
  }
  ctx.emit({ type: "contracts/audited", seat, flowsCents: total, fineCents: fine });
}

/** Landing on the Court of Chancery (§14.7): roll 1d6. */
export function courtSquare(ctx: ModuleContext, seat: SeatId): void {
  const st = ctx.state;
  const roll = nextInt(ctx.rng("court"), 1, 6);
  if (roll <= 2) {
    auditHandshakes(ctx, seat, "court of chancery");
    ctx.emit({ type: "contracts/courtSquare", seat, roll, outcome: "audit", detail: "the Assessor audits your books" });
    fireEventTriggers(ctx, "audit", seat);
  } else if (roll <= 4) {
    // The richest seat with an open dispute against you may file a claim fee-free.
    const disputants = new Set<SeatId>();
    for (const c of Object.values(cs(st).contracts))
      for (const b of c.breaches) if (b.party === seat && b.caseId === null && c.draft.registered) disputants.add(b.victim);
    for (const k of Object.values(cs(st).cases)) if (k.status === "open" && k.defendant === seat) disputants.add(k.plaintiff);
    let best: SeatId | null = null;
    for (const s of st.seats) {
      if (!disputants.has(s.id) || s.status !== "active" || s.id === seat) continue;
      if (best === null || (st.ledger.cash[s.id] ?? 0) > (st.ledger.cash[best] ?? 0)) best = s.id;
    }
    if (best) cs(st).freeFilings.push({ seat: best, against: seat, untilQuarter: st.clock.quarter + 1 });
    ctx.emit({ type: "contracts/courtSquare", seat, roll, outcome: "summons", detail: best ? `${best} may file against you fee-free` : "no one has a dispute with you" });
  } else if (roll === 5) {
    ctx.transfer("EXCHEQUER", seat, JURY_DUTY_PAY, "contracts:juryDuty");
    cs(st).juryDuty[seat] = { pending: true, turn: null };
    ctx.emit({ type: "contracts/courtSquare", seat, roll, outcome: "juryDuty", detail: "skip your next desk phase; collect ƒ50" });
  } else {
    let pick: CourtCase | null = null;
    for (const k of Object.values(cs(st).cases))
      if (k.status === "open" && k.plaintiff === seat && k.hearingQuarter > st.clock.quarter && (!pick || k.hearingQuarter < pick.hearingQuarter)) pick = k;
    if (pick) pick.hearingQuarter = st.clock.quarter;
    ctx.emit({ type: "contracts/courtSquare", seat, roll, outcome: "clerksFavour", detail: pick ? `case ${pick.id} jumps the docket` : "you have no case waiting" });
  }
}

export { TIER_RANK as COUNSEL_RANK };
