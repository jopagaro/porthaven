/**
 * Contract execution (GAME_DESIGN §13.1 steps 2–5): activation and escrow,
 * trigger evaluation, clause execution, breach detection, automatic remedies,
 * handshake watching, rent redirection, vote and restriction monitoring,
 * expiry and completion.
 *
 * Registered contracts are executed by the engine. Handshake deals are only
 * watched: when a handshake clause falls due, its obligor must perform it with
 * `contracts/perform` before the end of their next turn, or the deal is broken
 * (Reputation −10).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { square, wardOfSquare } from "../../core/board";
import { cashOf } from "../../core/ledger";
import type { ModuleContext } from "../../core/module";
import { openPosition, sharesOf, transferBonds, transferShares } from "../../core/tables";
import type { GameState, JsonObject, Position, SeatId } from "../../core/types";
import {
  assetValue,
  cannotDeliver,
  collectDebt,
  contractsPositions,
  cs,
  deedEncumbrance,
  forfeit,
  freeBonds,
  freeShares,
  openJudgmentDebt,
  pct,
  pledge,
  release,
  returnSurplus,
  seizeCollateral,
} from "./assets";
import {
  clauseBeneficiary,
  clauseGoverning,
  clauseObligor,
  STANDING_KINDS,
  type Clause,
  type ClauseAction,
  type Condition,
  type RestrictKind,
  type RestrictTarget,
} from "./dsl";
import { COND_RECEIVERSHIP, getHost, ratingQuality } from "./host";
import type { BreachRecord, ClauseRuntime, ContractRecord, ContractsState, DueObligation } from "./state";
import { openAutoCase } from "./court";
import { openLoan, openOption } from "./loans";
import { clauseValue, giftTaxDue, noteValue } from "./validate";
import { bookPerformance, openDealBook, settleDealBook } from "./edition3";
import { mayoralty } from "../../core/edition";
import { moveDeed, sendToGaol } from "./bridge";

type Rd = Readonly<GameState>;

/** Reputation changes (GAME_DESIGN §12.1). */
export const REP_REGISTERED_FULFILLED = 2;
export const REP_HANDSHAKE_BROKEN = -10;
export const REP_MISSED_PAYMENT = -3;
export const REP_JUDGED_BREACH = -15;
export const REP_FRIVOLOUS = -5;
export const SCANDAL_FRIVOLOUS = 5;
/** Fixer credential: 5 handshake deals honoured → handshakes count as registered for Reputation gains. */
export const FIXER_HANDSHAKES = 5;
export { GIFT_BAND_BP, GIFT_TAX_BP } from "./validate";

export function C(state: Rd): ContractsState {
  return cs(state);
}

export function getContract(ctx: ModuleContext, id: string): ContractRecord {
  const c = C(ctx.state).contracts[id];
  if (!c) ctx.fail("CONTRACTS_NO_CONTRACT", `no contract ${id}`);
  return c;
}

export function clauseOf(c: ContractRecord, id: string): Clause | null {
  return c.draft.clauses.find((x) => x.id === id) ?? null;
}

export function activeContracts(state: Rd): ContractRecord[] {
  const out: ContractRecord[] = [];
  const all = C(state).contracts;
  for (const id of Object.keys(all)) if (all[id]!.status === "active") out.push(all[id]!);
  return out;
}

function stats(ctx: ModuleContext, seat: SeatId) {
  const s = C(ctx.state).stats;
  return (s[seat] ??= { casesWon: 0, casesLost: 0, frivolous: 0, breaches: 0, handshakesHonoured: 0, handshakesBroken: 0, contractsFulfilled: 0 });
}
export { stats as seatStats };

export function adjustRep(ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  if (delta === 0) return;
  const st = C(ctx.state);
  st.reputation[seat] = (st.reputation[seat] ?? 0) + delta;
  st.repLog.push({ seat, delta, reason, quarter: ctx.state.clock.quarter });
  ctx.emit({ type: "contracts/reputation", seat, delta, reason });
}

export function adjustScandal(ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  if (delta === 0) return;
  const st = C(ctx.state);
  st.scandal[seat] = (st.scandal[seat] ?? 0) + delta;
  ctx.emit({ type: "contracts/scandal", seat, delta, reason });
}

export function newRuntime(): ClauseRuntime {
  return { status: "waiting", fired: 0, lastFiredQuarter: null, condPrev: false, position: null, votes: {} };
}

function isStanding(a: ClauseAction): boolean {
  return (STANDING_KINDS as readonly string[]).includes(a.kind);
}

export function inReceivership(state: Rd, seat: string): boolean {
  return getHost().hasCondition(state, seat as SeatId, COND_RECEIVERSHIP);
}

/** A contract is frozen while any party is in receivership (§15.1). */
export function frozen(state: Rd, c: ContractRecord): boolean {
  return c.draft.parties.some((p) => inReceivership(state, p));
}

// ------------------------------------------------------------------ Activation

/** Last signature: validate (caller), charge the fee, escrow collateral, fire `immediately` clauses. */
export function activate(ctx: ModuleContext, c: ContractRecord, fee: Cents): void {
  const st = ctx.state;
  c.status = "active";
  c.signedQuarter = st.clock.quarter;
  c.signedTurn = st.turn.turnNumber;
  c.registrationFeeCents = fee;
  if (fee > 0) ctx.transfer(c.proposer, "EXCHEQUER", fee, "contracts:registrationFee", { ref: c.id });
  if (c.draft.registered) {
    c.escrow = c.draft.collateral.map((p, index) => ({ index, party: p.party, asset: p.asset, status: "held" as const }));
    for (const e of c.escrow) {
      e.status = "returned";
      pledge(ctx, c, e);
    }
    C(st).notices.push({ kind: "registered", ref: c.id, quarter: st.clock.quarter, text: noticeText(c) });
  }
  ctx.emit({ type: "contracts/activated", contract: c.id, registered: c.draft.registered, feeCents: fee, faceValueCents: c.faceValueCents });
  // Edition 3: what is performed is valued on both sides and taxed as a gift outside ±25% (§4 hole 1):
  // the clauses that run at signing now, the rest as they run.
  openDealBook(st, c);
  for (const cl of c.draft.clauses) if (cl.trigger.kind === "immediately") fireClause(ctx, c, cl, "immediately", true);
  settleDealBook(ctx, c, "*");
  maybeFinish(ctx, c, true);
}

function noticeText(c: ContractRecord): string {
  const kinds = c.draft.clauses.map((x) => x.action.kind.replace("_", " ")).join(", ");
  return `${c.draft.title || "Contract"} (${c.id}) between ${c.draft.parties.join(", ")}: ${kinds}; face ƒ${(c.faceValueCents / 100).toFixed(2)}${
    c.draft.expiryQuarter ? `, expires Q${c.draft.expiryQuarter}` : ""
  }.`;
}

// ------------------------------------------------------------------ Triggers

function compare(a: number, op: string, b: number): boolean {
  switch (op) {
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    default:
      return a === b;
  }
}

/** Evaluate a condition. Prices use P_ref (ECONOMY_MATH §8.7). */
export function evalCondition(state: Rd, c: Condition): boolean {
  const host = getHost();
  switch (c.kind) {
    case "cash":
      return compare(state.ledger.cash[c.party] ?? 0, c.op, c.cents);
    case "price":
      return compare(host.refPrice(state, c.ticker), c.op, c.cents);
    case "owns":
      return state.lots[c.square]?.owner === c.party;
    case "rating":
      return compare(ratingQuality(host.rating(state, c.party)), c.op, ratingQuality(c.grade));
    case "quarter":
      return compare(state.clock.quarter, c.op, c.n);
    case "in_condition":
      return host.hasCondition(state, c.party, c.condition);
    case "and":
      return c.all.every((x) => evalCondition(state, x));
    case "or":
      return c.any.some((x) => evalCondition(state, x));
    case "not":
      return !evalCondition(state, c.of);
  }
}

function canFire(cl: Clause, rt: ClauseRuntime): boolean {
  return rt.status === "waiting";
}

/** Fire every waiting clause, in every active contract, that `pred` selects. */
export function fireWhere(ctx: ModuleContext, label: string, pred: (c: ContractRecord, cl: Clause, rt: ClauseRuntime) => boolean): void {
  const st = C(ctx.state);
  if (st.firing > 8) return;
  st.firing += 1;
  try {
    for (const c of activeContracts(ctx.state)) {
      if (c.standingEnded || frozen(ctx.state, c)) continue;
      for (const cl of c.draft.clauses) {
        const rt = c.clauseState[cl.id]!;
        if (c.status !== "active") break;
        if (!canFire(cl, rt)) continue;
        if (pred(c, cl, rt)) fireClause(ctx, c, cl, label, false);
      }
      maybeFinish(ctx, c);
    }
  } finally {
    st.firing -= 1;
  }
}

/** Quarter triggers (at_quarter, every_quarter) in the debt-service step. */
export function fireQuarterTriggers(ctx: ModuleContext): void {
  const q = ctx.state.clock.quarter;
  fireWhere(ctx, `quarter ${q}`, (_c, cl, rt) => {
    const t = cl.trigger;
    if (t.kind === "at_quarter") return t.n === q;
    if (t.kind === "every_quarter") return t.from <= q && q <= t.to && rt.lastFiredQuarter !== q;
    return false;
  });
}

/** `if` triggers: at each close of business and after the quarterly price update. */
export function fireConditionTriggers(ctx: ModuleContext): void {
  fireWhere(ctx, "condition", (_c, cl, rt) => {
    if (cl.trigger.kind !== "if") return false;
    const now = evalCondition(ctx.state, cl.trigger.condition);
    const prev = rt.condPrev;
    rt.condPrev = now;
    if (!now) return false;
    return cl.repeat && rt.fired > 0 ? !prev : true;
  });
  // Keep condPrev fresh for clauses that are not waiting (repeat edge detection).
  for (const c of activeContracts(ctx.state))
    for (const cl of c.draft.clauses)
      if (cl.trigger.kind === "if" && c.clauseState[cl.id]!.status !== "waiting") c.clauseState[cl.id]!.condPrev = evalCondition(ctx.state, cl.trigger.condition);
}

export function fireLandTriggers(ctx: ModuleContext, seat: SeatId, sq: number): void {
  fireWhere(ctx, `landed on ${sq}`, (_c, cl) => cl.trigger.kind === "on_land" && cl.trigger.party === seat && cl.trigger.square === sq);
}

export function fireEventTriggers(ctx: ModuleContext, kind: string, party: SeatId | null): void {
  fireWhere(
    ctx,
    `event ${kind}`,
    (_c, cl) => cl.trigger.kind === "on_event" && cl.trigger.event === kind && (cl.trigger.party === null || cl.trigger.party === party),
  );
}

// ------------------------------------------------------------------ Firing & execution

function afterFire(cl: Clause, rt: ClauseRuntime, q: number, outcome: "done" | "breached"): void {
  const t = cl.trigger;
  const again = t.kind === "every_quarter" ? q < t.to : cl.repeat && (t.kind === "on_land" || t.kind === "on_event" || t.kind === "if");
  rt.status = again ? "waiting" : outcome;
}

export function fireClause(ctx: ModuleContext, c: ContractRecord, cl: Clause, label: string, atSigning: boolean): void {
  const st = ctx.state;
  const q = st.clock.quarter;
  const rt = c.clauseState[cl.id]!;
  rt.fired += 1;
  rt.lastFiredQuarter = q;
  ctx.emit({ type: "contracts/clauseFired", contract: c.id, clause: cl.id, trigger: label });
  const a = cl.action;

  if (isStanding(a)) {
    rt.status = "standing";
    if (a.kind === "rent_share" || a.kind === "rent_waiver")
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `in force on ${square(a.square).name}` });
    return;
  }

  if (!c.draft.registered) {
    // Handshake: the engine never forces it; it watches for performance.
    const what = dueWhat(a);
    if (!what) {
      rt.status = "done";
      return;
    }
    addDue(ctx, c, cl, clauseObligor(a), clauseBeneficiary(a), what);
    afterFire(cl, rt, q, "done");
    if (rt.status === "done") rt.status = "due";
    return;
  }

  const ok = executeRegistered(ctx, c, cl, atSigning);
  // Edition 3: value what was performed (the signing settles its clauses together).
  if (ok) bookPerformance(ctx, c, cl.id, a, !atSigning);
  if (a.kind === "loan" || a.kind === "option") {
    if (ok) rt.status = "open";
    else rt.status = "breached";
    return;
  }
  afterFire(cl, rt, q, ok ? "done" : "breached");
}

function dueWhat(a: ClauseAction): DueObligation["what"] | null {
  switch (a.kind) {
    case "pay":
      return { kind: "pay", cents: a.cents };
    case "transfer_deed":
      return { kind: "deed", square: a.square };
    case "transfer_shares":
      return { kind: "shares", ticker: a.ticker, qty: a.qty, priceCents: a.priceCents };
    default:
      return null;
  }
}

export function addDue(ctx: ModuleContext, c: ContractRecord, cl: Clause, obligor: SeatId, beneficiary: SeatId, what: DueObligation["what"]): DueObligation {
  const due: DueObligation = {
    id: `${c.id}-d${c.dues.length + 1}`,
    clause: cl.id,
    obligor,
    beneficiary,
    what,
    createdTurn: ctx.state.turn.turnNumber,
    status: "open",
  };
  c.dues.push(due);
  ctx.emit({ type: "contracts/obligationDue", contract: c.id, due });
  return due;
}

/** Execute a registered clause. Returns false on breach. At signing, failure is an invalid contract (throws). */
function executeRegistered(ctx: ModuleContext, c: ContractRecord, cl: Clause, atSigning: boolean): boolean {
  const st = ctx.state;
  const a = cl.action;
  const breach = (party: SeatId, victim: SeatId, kind: BreachRecord["kind"], loss: Cents, why: string): false => {
    if (atSigning) ctx.fail("CONTRACTS_CANNOT_PERFORM", `clause ${cl.id} cannot be performed at signing: ${why}`);
    recordBreach(ctx, c, cl, party, victim, kind, loss, false);
    return false;
  };
  switch (a.kind) {
    case "pay": {
      if (cashOf(st, a.from) < a.cents) return breach(a.from, a.to, "nonpayment", a.cents, `${a.from} cannot pay`);
      ctx.transfer(a.from, a.to, a.cents, "contracts:pay", { ref: `${c.id}/${cl.id}` });
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `${a.from} paid ${a.to} ${a.cents}¢` });
      return true;
    }
    case "transfer_deed": {
      const lot = st.lots[a.square]!;
      const value = assetValue(st, { kind: "deed", square: a.square });
      if (lot.owner !== a.from) return breach(a.from, a.to, "nondelivery", value, `${a.from} no longer owns ${square(a.square).name}`);
      const why = deedEncumbrance(st, a.square, c.id);
      if (why) return breach(a.from, a.to, "nondelivery", value, why);
      for (const e of c.escrow)
        if (e.status === "held" && e.asset.kind === "deed" && e.asset.square === a.square) e.status = "returned";
      moveDeed(ctx, a.square, a.to);
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `${square(a.square).name} → ${a.to}` });
      return true;
    }
    case "transfer_shares": {
      const px = getHost().refPrice(st, a.ticker);
      if (freeShares(st, a.from, a.ticker, c.id) < a.qty) return breach(a.from, a.to, "nondelivery", px * a.qty, `${a.from} lacks ${a.qty} free ${a.ticker}`);
      const consideration = a.priceCents * a.qty;
      if (cashOf(st, a.to) < consideration) return breach(a.to, a.from, "nonpayment", consideration, `${a.to} cannot pay for the shares`);
      transferShares(st, a.from, a.to, a.ticker, a.qty);
      consumeSharePledges(c, a.from, a.ticker, sharesOf(st, a.from, a.ticker));
      if (consideration > 0) ctx.transfer(a.to, a.from, consideration, "contracts:shareConsideration", { ref: `${c.id}/${cl.id}` });
      if (!mayoralty(st.config)) giftTax(ctx, c, cl.id, a.from, a.to, a.qty, a.priceCents, px);
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `${a.qty} ${a.ticker} ${a.from} → ${a.to} at ${a.priceCents}¢` });
      return true;
    }
    case "transfer_note": {
      const p = st.positions[a.position];
      const value = noteValue(st, a.position);
      if (!p || p.status !== "open" || p.creditor !== a.from) return breach(a.from, a.to, "nondelivery", value, `${a.from} no longer holds ${a.position}`);
      if (p.debtor === a.to) return breach(a.from, a.to, "nondelivery", value, `${a.to} owes ${a.position}`);
      if (cashOf(st, a.to) < a.priceCents) return breach(a.to, a.from, "nonpayment", a.priceCents, `${a.to} cannot pay for the note`);
      if (a.priceCents > 0) ctx.transfer(a.to, a.from, a.priceCents, "contracts:noteSale", { ref: `${c.id}/${cl.id}` });
      p.creditor = a.to;
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `note ${a.position} ${a.from} → ${a.to} for ${a.priceCents}¢` });
      return true;
    }
    case "transfer_bonds": {
      const value = (st.bonds.issues[a.bond]?.faceCents ?? 0) * a.units;
      if (freeBonds(st, a.from, a.bond, c.id) < a.units) return breach(a.from, a.to, "nondelivery", value, `${a.from} lacks ${a.units} free units of ${a.bond}`);
      const consideration = a.priceCents * a.units;
      if (cashOf(st, a.to) < consideration) return breach(a.to, a.from, "nonpayment", consideration, `${a.to} cannot pay for the bonds`);
      transferBonds(st, a.from, a.to, a.bond, a.units);
      if (consideration > 0) ctx.transfer(a.to, a.from, consideration, "contracts:bondSale", { ref: `${c.id}/${cl.id}` });
      ctx.emit({ type: "contracts/clauseExecuted", contract: c.id, clause: cl.id, kind: a.kind, detail: `${a.units} × ${a.bond} ${a.from} → ${a.to} at ${a.priceCents}¢` });
      return true;
    }
    case "option": {
      if (cashOf(st, a.holder) < a.premiumCents) return breach(a.holder, a.writer, "nonpayment", a.premiumCents, `${a.holder} cannot pay the premium`);
      openOption(ctx, c, cl, a);
      return true;
    }
    case "loan": {
      if (cashOf(st, a.lender) < a.principalCents) return breach(a.lender, a.borrower, "nonpayment", a.principalCents, `${a.lender} cannot advance the loan`);
      openLoan(ctx, c, cl, a);
      return true;
    }
    default:
      return true;
  }
}

/** After shares leave `from`, its pledges of that ticker in this contract cannot exceed what it still holds. */
export function consumeSharePledges(c: ContractRecord, from: SeatId, ticker: string, remaining: number): void {
  let pledged = 0;
  for (const e of c.escrow) if (e.status === "held" && e.party === from && e.asset.kind === "shares" && e.asset.ticker === ticker) pledged += e.asset.qty;
  for (const e of c.escrow) {
    if (pledged <= remaining) break;
    if (e.status === "held" && e.party === from && e.asset.kind === "shares" && e.asset.ticker === ticker) {
      e.status = "returned";
      pledged -= e.asset.qty;
    }
  }
}

/**
 * Anti-gift rule (GAME_DESIGN §5.3): a contract share transfer at a price more
 * than ±25% from P_ref pays 50% of the difference to the Exchequer. The side the
 * mispricing favours pays (the buyer when cheap, the seller when dear).
 */
export function giftTax(ctx: ModuleContext, c: ContractRecord, clause: string, from: SeatId, to: SeatId, qty: number, price: Cents, pRef: Cents): Cents {
  const g = giftTaxDue(pRef, qty, price);
  if (g.cents <= 0) return 0;
  const market = pRef * qty;
  const paid = price * qty;
  const tax = g.cents;
  const payer = g.payer === "to" ? to : from;
  ctx.transfer(payer, "EXCHEQUER", tax, "contracts:giftTax", { ref: `${c.id}/${clause}`, allowNegative: true });
  ctx.emit({ type: "contracts/giftTax", contract: c.id, clause, payer, cents: tax, marketCents: market, priceCents: paid });
  return tax;
}

// ------------------------------------------------------------------ Breach & remedies

export function recordBreach(
  ctx: ModuleContext,
  c: ContractRecord,
  cl: Clause | null,
  party: SeatId,
  victim: SeatId,
  kind: BreachRecord["kind"],
  loss: Cents,
  ambiguous: boolean,
  opts: { applyPenalty?: boolean } = {},
): BreachRecord {
  const st = ctx.state;
  const b: BreachRecord = {
    id: `${c.id}-b${c.breaches.length + 1}`,
    clause: cl ? cl.id : null,
    party,
    victim,
    kind,
    quarter: st.clock.quarter,
    turn: st.turn.turnNumber,
    lossCents: loss,
    recoveredCents: 0,
    ldApplied: false,
    ambiguous,
    published: false,
    caseId: null,
  };
  c.breaches.push(b);
  stats(ctx, party).breaches += 1;
  ctx.emit({ type: "contracts/breach", contract: c.id, breach: b });
  if (!c.draft.registered) {
    stats(ctx, party).handshakesBroken += 1;
    adjustRep(ctx, party, REP_HANDSHAKE_BROKEN, `broke a handshake deal (${c.id})`);
    ctx.emit({ type: "contracts/handshakeBroken", contract: c.id, due: null, seat: party });
  } else if (ambiguous) {
    openAutoCase(ctx, c, b);
  } else if (opts.applyPenalty !== false) {
    applyPenalty(ctx, c, cl, b);
  }
  return b;
}

/** Automatic remedies: forfeit collateral, liquidated damages, lien (§13.1 step 5). */
export function applyPenalty(ctx: ModuleContext, c: ContractRecord, cl: Clause | null, b: BreachRecord): void {
  const pen = cl?.penalty;
  if (!pen) return;
  const st = ctx.state;
  let recovered = 0;
  switch (pen.kind) {
    case "forfeit":
      for (const i of pen.collateral) {
        const e = c.escrow[i];
        if (e && e.party === b.party && e.status === "held") recovered += forfeit(ctx, c, e, b.victim);
      }
      break;
    case "liquidated_damages": {
      const pay = Math.min(pen.cents, Math.max(0, cashOf(st, b.party)));
      if (pay > 0) ctx.transfer(b.party, b.victim, pay, "contracts:liquidatedDamages", { ref: `${c.id}/${b.clause}` });
      if (pen.cents > pay) openJudgmentDebt(ctx, b.victim, b.party, pen.cents - pay, { contract: c.id, case: null, reason: "liquidated damages" });
      b.ldApplied = true;
      recovered += pen.cents;
      break;
    }
    case "lien": {
      const a = pen.asset;
      const has =
        a.kind === "deed" ? st.lots[a.square]?.owner === b.party && !st.lots[a.square]!.mortgaged : sharesOf(st, b.party, a.ticker) >= a.qty;
      if (has) {
        openLienPosition(ctx, b.victim, b.party, pen.cents, a.kind === "deed" ? { kind: "lot", square: a.square } : { kind: "shares", ticker: a.ticker, qty: a.qty }, {
          contract: c.id,
          clause: b.clause,
          kind: "lien",
        });
      } else openJudgmentDebt(ctx, b.victim, b.party, pen.cents, { contract: c.id, case: null, reason: "lien (asset gone)" });
      recovered += pen.cents;
      break;
    }
  }
  b.recoveredCents += recovered;
  ctx.emit({ type: "contracts/penalty", contract: c.id, clause: b.clause, party: b.party, kind: pen.kind, cents: recovered });
}

export function openLienPosition(
  ctx: ModuleContext,
  creditor: SeatId,
  debtor: SeatId,
  cents: Cents,
  collateral: { kind: "lot"; square: number } | { kind: "shares"; ticker: string; qty: number },
  info: { contract: string | null; clause: string | null; kind: "lien" | "court_lien"; case?: string },
): string {
  // A court lien only encumbers the asset until judgment; it is not itself a debt.
  const terms: JsonObject = { contract: info.contract, clause: info.clause, case: info.case ?? null, claimCents: cents };
  return openPosition(ctx.state, {
    kind: info.kind,
    module: "contracts",
    creditor,
    debtor,
    principal: info.kind === "lien" ? cents : 0,
    collateral,
    seniority: info.kind === "lien" ? "secured" : "unsecured",
    terms,
  });
}

/**
 * Liens unpaid for a full quarter foreclose (ECONOMY_MATH §12.2): the lienholder
 * receives the asset up to what is still owed. Shares are taken only as far as
 * the debt needs; a deed passes whole and the lienholder pays back the surplus
 * over the debt; any shortfall stays owed as a judgment debt.
 */
export function foreclosePenaltyLiens(ctx: ModuleContext): void {
  const st = ctx.state;
  const q = st.clock.quarter;
  for (const p of contractsPositions(st, "lien")) {
    if (p.openedQuarter >= q) continue;
    const col = p.collateral!;
    const owed = p.principal;
    const creditor = p.creditor as SeatId;
    const debtor = p.debtor as SeatId;
    const contract = (p.terms["contract"] as string | null) ?? null;
    let applied = 0;
    if (col.kind === "lot") {
      const lot = st.lots[col.square]!;
      if (lot.owner === debtor && deedEncumbrance(st, col.square, null, p.id) === null) {
        const value = getHost().assessedValue(st, col.square);
        p.status = "closed";
        moveDeed(ctx, col.square, creditor);
        applied = Math.min(value, owed);
        returnSurplus(ctx, creditor, debtor, value - applied, p.id);
      }
    } else if (col.kind === "shares") {
      const px = getHost().refPrice(st, col.ticker);
      const free = Math.min(sharesOf(st, debtor, col.ticker), freeShares(st, debtor, col.ticker, null, p.id));
      const n = Math.min(col.qty, free, px > 0 ? Math.ceil(owed / px) : col.qty);
      if (n > 0) {
        p.status = "closed";
        transferShares(st, debtor, creditor, col.ticker, n);
        applied = Math.min(n * px, owed);
        returnSurplus(ctx, creditor, debtor, n * px - applied, p.id);
      }
    }
    p.principal = 0;
    p.status = "closed";
    const deficiency = owed - applied;
    if (deficiency > 0) openJudgmentDebt(ctx, creditor, debtor, deficiency, { contract, case: null, reason: "lien unsatisfied" });
    ctx.emit({ type: "contracts/foreclosed", contract: contract ?? "", clause: (p.terms["clause"] as string) ?? "", position: p.id, recoveredCents: applied, deficiencyCents: deficiency });
  }
}

/** Collect judgment debts, liens and loan deficiencies from a debtor's cash (at their close of business). */
export function collectDebtsOf(ctx: ModuleContext, seat: SeatId): void {
  // In receivership the Receiver distributes by the §15.1 waterfall; collecting here would jump the queue.
  if (inReceivership(ctx.state, seat)) return;
  for (const p of contractsPositions(ctx.state)) {
    if (p.debtor !== seat) continue;
    if (p.kind === "judgment" || p.kind === "lien") collectDebt(ctx, p);
  }
}

// ------------------------------------------------------------------ Handshake dues

/** A handshake money flow: hidden from the books until an audit (GAME_DESIGN §4.2). */
export function recordFlow(ctx: ModuleContext, contract: string, payer: SeatId, payee: SeatId, cents: Cents): void {
  const st = C(ctx.state);
  st.handshakeFlows.push({ contract, payer, payee, cents, quarter: ctx.state.clock.quarter, audited: false });
  st.undeclaredFlows[payer] = (st.undeclaredFlows[payer] ?? 0) + cents;
  st.undeclaredFlows[payee] = (st.undeclaredFlows[payee] ?? 0) + cents;
}

export function performDue(ctx: ModuleContext, c: ContractRecord, due: DueObligation): void {
  const st = ctx.state;
  if (due.status !== "open") ctx.fail("CONTRACTS_NOT_DUE", `obligation ${due.id} is ${due.status}`);
  const w = due.what;
  switch (w.kind) {
    case "pay":
      if (cashOf(st, due.obligor) < w.cents) ctx.fail("INSUFFICIENT_FUNDS", `${due.obligor} cannot pay ${w.cents}¢`);
      ctx.transfer(due.obligor, due.beneficiary, w.cents, "contracts:handshakePay", { ref: c.id });
      recordFlow(ctx, c.id, due.obligor, due.beneficiary, w.cents);
      break;
    case "deed": {
      const why = cannotDeliver(st, due.obligor, { kind: "deed", square: w.square });
      if (why) ctx.fail("CONTRACTS_CANNOT_PERFORM", why);
      moveDeed(ctx, w.square, due.beneficiary);
      break;
    }
    case "shares": {
      const why = cannotDeliver(st, due.obligor, { kind: "shares", ticker: w.ticker, qty: w.qty });
      if (why) ctx.fail("CONTRACTS_CANNOT_PERFORM", why);
      const consideration = w.priceCents * w.qty;
      if (cashOf(st, due.beneficiary) < consideration) ctx.fail("INSUFFICIENT_FUNDS", `${due.beneficiary} cannot pay for the shares`);
      transferShares(st, due.obligor, due.beneficiary, w.ticker, w.qty);
      if (consideration > 0) {
        ctx.transfer(due.beneficiary, due.obligor, consideration, "contracts:handshakePay", { ref: c.id });
        recordFlow(ctx, c.id, due.beneficiary, due.obligor, consideration);
      }
      if (!mayoralty(st.config)) giftTax(ctx, c, due.clause, due.obligor, due.beneficiary, w.qty, w.priceCents, getHost().refPrice(st, w.ticker));
      break;
    }
  }
  // Edition 3: a handshake's performance is valued when it is performed.
  bookPerformance(
    ctx,
    c,
    due.clause,
    w.kind === "pay"
      ? { kind: "pay", from: due.obligor, to: due.beneficiary, cents: w.cents }
      : w.kind === "deed"
        ? { kind: "transfer_deed", from: due.obligor, to: due.beneficiary, square: w.square }
        : { kind: "transfer_shares", from: due.obligor, to: due.beneficiary, ticker: w.ticker, qty: w.qty, priceCents: w.priceCents },
  );
  due.status = "performed";
  const rt = c.clauseState[due.clause];
  if (rt && rt.status === "due") rt.status = "done";
  ctx.emit({ type: "contracts/obligationPerformed", contract: c.id, due: due.id });
  maybeFinish(ctx, c);
}

/** At the obligor's close of business: handshake obligations created before this turn and still open are broken. */
export function checkDues(ctx: ModuleContext, seat: SeatId): void {
  const st = ctx.state;
  for (const c of activeContracts(st)) {
    for (const due of c.dues) {
      if (due.status !== "open" || due.obligor !== seat || due.createdTurn >= st.turn.turnNumber) continue;
      due.status = "broken";
      const rt = c.clauseState[due.clause];
      if (rt && rt.status === "due") rt.status = "breached";
      const cl = clauseOf(c, due.clause);
      const loss = due.what.kind === "pay" ? due.what.cents : due.what.kind === "deed" ? assetValue(st, { kind: "deed", square: due.what.square }) : getHost().refPrice(st, due.what.ticker) * due.what.qty;
      recordBreach(ctx, c, cl, seat, due.beneficiary, "handshake", loss, false);
    }
    maybeFinish(ctx, c);
  }
}

// ------------------------------------------------------------------ Rent, votes, restrictions

/** Property has just posted rent payer → owner on `sq`: apply waivers, rent shares and garnishments. */
export function onRentCollected(ctx: ModuleContext, sq: number, payer: string, owner: string, cents: Cents): void {
  const st = ctx.state;
  if (cents <= 0) return;
  let remaining = cents;
  const isSeat = (x: string) => st.seats.some((s) => s.id === x);
  if (isSeat(owner)) {
    for (const c of activeContracts(st)) {
      if (frozen(st, c)) continue;
      for (const cl of c.draft.clauses) {
        const a = cl.action;
        if (c.clauseState[cl.id]!.status !== "standing") continue;
        if (a.kind === "rent_waiver" && a.owner === owner && a.beneficiary === payer && a.square === sq && remaining > 0) {
          if (c.draft.registered) {
            ctx.transfer(owner, payer, remaining, "contracts:rentWaiver", { ref: c.id, allowNegative: true });
            ctx.emit({ type: "contracts/rentRedirected", square: sq, from: owner, to: payer, cents: remaining, reason: "rent waiver" });
            bookPerformance(ctx, c, cl.id, { kind: "pay", from: a.owner, to: a.beneficiary, cents: remaining });
            remaining = 0;
          } else addDue(ctx, c, cl, a.owner, a.beneficiary, { kind: "pay", cents: remaining });
        }
      }
    }
    for (const c of activeContracts(st)) {
      if (frozen(st, c)) continue;
      for (const cl of c.draft.clauses) {
        const a = cl.action;
        if (c.clauseState[cl.id]!.status !== "standing" || a.kind !== "rent_share" || a.owner !== owner || a.square !== sq) continue;
        const amt = Math.min(remaining, pct(cents, a.bp));
        if (amt <= 0) continue;
        if (c.draft.registered) {
          ctx.transfer(owner, a.beneficiary, amt, "contracts:rentShare", { ref: c.id, allowNegative: true });
          ctx.emit({ type: "contracts/rentRedirected", square: sq, from: owner, to: a.beneficiary, cents: amt, reason: "rent share" });
          // Edition 3: each rent passed on is valued in the deal's book (a rent share is not a free transfer).
          bookPerformance(ctx, c, cl.id, { kind: "pay", from: a.owner, to: a.beneficiary, cents: amt });
          remaining -= amt;
        } else addDue(ctx, c, cl, a.owner, a.beneficiary, { kind: "pay", cents: amt });
      }
    }
  }
  // Garnishment orders (§14.5): X% of the defendant's rent until the judgment is paid.
  for (const p of contractsPositions(st, "judgment")) {
    if (p.debtor !== owner || remaining <= 0) continue;
    const bp = Number(p.terms["garnishBp"] ?? 0);
    if (bp <= 0) continue;
    const amt = Math.min(remaining, pct(cents, bp), p.principal);
    if (amt <= 0) continue;
    ctx.transfer(owner, p.creditor, amt, "contracts:garnishment", { ref: p.id, allowNegative: true });
    p.principal -= amt;
    if (p.principal === 0) p.status = "closed";
    remaining -= amt;
    ctx.emit({ type: "contracts/rentRedirected", square: sq, from: owner, to: p.creditor, cents: amt, reason: "garnishment" });
  }
}

export function restrictMatches(what: RestrictKind, target: RestrictTarget, act: "build" | "sell" | "bid", sq: number | null, ticker: string | null): boolean {
  if ((what === "no_build" && act !== "build") || (what === "no_sell" && act !== "sell") || (what === "no_bid" && act !== "bid")) return false;
  switch (target.kind) {
    case "any":
      return true;
    case "square":
      return sq === target.square;
    case "ward":
      return sq !== null && wardOfSquare(sq)?.id === target.ward;
    case "ticker":
      return ticker === target.ticker;
  }
}

/** A module reports that `party` built / sold / bid. Breaches restrict clauses; violating an injunction is contempt. */
export function onPerformed(ctx: ModuleContext, party: SeatId, act: "build" | "sell" | "bid", sq: number | null, ticker: string | null): void {
  const st = ctx.state;
  for (const c of activeContracts(st)) {
    for (const cl of c.draft.clauses) {
      const a = cl.action;
      if (a.kind !== "restrict" || a.party !== party || c.clauseState[cl.id]!.status !== "standing") continue;
      if (!restrictMatches(a.what, a.target, act, sq, ticker)) continue;
      const ambiguous = clauseGoverning(cl, c.draft.governing) === "ambiguous";
      recordBreach(ctx, c, cl, party, a.beneficiary, "restrict", 0, ambiguous);
    }
  }
  for (const inj of C(st).injunctions) {
    if (inj.party !== party || inj.untilQuarter < st.clock.quarter) continue;
    if (!restrictMatches(inj.what, inj.target, act, sq, ticker)) continue;
    const handled = sendToGaol(ctx, party, "contempt");
    C(st).contempt.push({ seat: party, caseId: inj.caseId, quarter: st.clock.quarter, turn: st.turn.turnNumber, handled });
    ctx.emit({ type: "contracts/contempt", seat: party, case: inj.caseId });
  }
}

/** Politics reports a council vote. vote_with: when both votes on an item are in and differ, `party` has breached. */
export function onVoteCast(ctx: ModuleContext, party: SeatId, item: string, vote: string): void {
  for (const c of activeContracts(ctx.state)) {
    for (const cl of c.draft.clauses) {
      const a = cl.action;
      const rt = c.clauseState[cl.id]!;
      if (a.kind !== "vote_with" || rt.status !== "standing") continue;
      if (a.party !== party && a.other !== party) continue;
      if (Array.isArray(a.items) && !a.items.includes(item)) continue;
      const v = (rt.votes[item] ??= { party: null, other: null });
      if (a.party === party) v.party = vote;
      else v.other = vote;
      if (v.party !== null && v.other !== null && v.party !== v.other) {
        const ambiguous = clauseGoverning(cl, c.draft.governing) === "ambiguous";
        recordBreach(ctx, c, cl, a.party, a.other, "vote", 0, ambiguous);
        v.party = `${v.party}*`; // mark as adjudicated so a repeated report cannot breach twice
      }
    }
  }
}

// ------------------------------------------------------------------ Expiry, completion, bankruptcy

function openPositionsOf(state: Rd, c: ContractRecord): Position[] {
  return contractsPositions(state).filter((p) => (p.kind === "contract_loan" || p.kind === "option") && p.terms["contract"] === c.id);
}

/** End the contract if nothing remains to happen. `atSigning`: called from activate. */
export function maybeFinish(ctx: ModuleContext, c: ContractRecord, atSigning = false): void {
  if (c.status !== "active") return;
  const st = ctx.state;
  for (const cl of c.draft.clauses) {
    const s = c.clauseState[cl.id]!.status;
    if (s === "waiting" || s === "open" || s === "due") return;
    if (s === "standing" && !c.standingEnded) return;
  }
  if (c.dues.some((d) => d.status === "open")) return;
  if (openPositionsOf(st, c).length) return;
  finish(ctx, c, atSigning);
}

/** Did `seat` perform something under the contract (an obligation it was bound by, or advancing a loan / paying a premium)? */
function performedBy(c: ContractRecord, seat: SeatId): boolean {
  for (const cl of c.draft.clauses) {
    const rt = c.clauseState[cl.id]!;
    if (rt.fired === 0) continue;
    const a = cl.action;
    if (clauseObligor(a) === seat) return true;
    if (a.kind === "loan" && a.lender === seat) return true;
    if (a.kind === "option" && a.holder === seat && a.premiumCents > 0) return true;
    if (a.kind === "transfer_shares" && a.to === seat && a.priceCents > 0) return true;
  }
  return c.dues.some((d) => d.obligor === seat && d.status === "performed");
}

/**
 * Reputation +2 for a contract fulfilled on time (§12.1). Anti-farming: nothing is
 * earned for a contract that completed in the act of signing (a swap, not a promise
 * kept), only a party that performed earns it, and at most one award per seat per
 * quarter, so trivial self-dealing contracts cannot pump Reputation (which moves court
 * odds, loan spreads and the Pillar fee waiver).
 */
function awardFulfilled(ctx: ModuleContext, seat: SeatId, reason: string): void {
  const st = C(ctx.state);
  const q = ctx.state.clock.quarter;
  const last = (st.repAwardQuarter ??= {});
  if (last[seat] === q) return;
  last[seat] = q;
  adjustRep(ctx, seat, REP_REGISTERED_FULFILLED, reason);
}

function finish(ctx: ModuleContext, c: ContractRecord, atSigning: boolean): void {
  const st = ctx.state;
  for (const e of c.escrow) release(ctx, c, e);
  c.status = c.breaches.length ? "closed" : "completed";
  c.endedQuarter = st.clock.quarter;
  const executed = c.draft.clauses.some((cl) => c.clauseState[cl.id]!.fired > 0);
  if (executed && !atSigning) {
    for (const p of c.draft.parties) {
      if (c.breaches.some((b) => b.party === p) || !performedBy(c, p)) continue;
      const s = stats(ctx, p);
      if (c.draft.registered) {
        s.contractsFulfilled += 1;
        awardFulfilled(ctx, p, `fulfilled registered contract ${c.id} on time`);
      } else {
        s.handshakesHonoured += 1;
        if (s.handshakesHonoured > FIXER_HANDSHAKES) awardFulfilled(ctx, p, `honoured handshake ${c.id} (Fixer)`);
      }
    }
  }
  ctx.emit({ type: "contracts/ended", contract: c.id, status: c.status });
}

/** Expiry at quarter end: standing clauses lapse, unfired clauses lapse, escrow returns once nothing is open. */
export function expireContracts(ctx: ModuleContext): void {
  const q = ctx.state.clock.quarter;
  for (const c of activeContracts(ctx.state)) {
    if (c.draft.expiryQuarter === null || c.draft.expiryQuarter > q) continue;
    c.standingEnded = true;
    for (const cl of c.draft.clauses) {
      const rt = c.clauseState[cl.id]!;
      if (rt.status === "waiting") rt.status = "lapsed";
      else if (rt.status === "standing") rt.status = "done";
    }
    maybeFinish(ctx, c);
  }
  // Injunctions lapse too.
  const st = C(ctx.state);
  st.injunctions = st.injunctions.filter((i) => i.untilQuarter > q);
}

/** A party went bankrupt: fire on_event(bankrupt), then void its contracts (§15). */
export function handleBankruptcies(ctx: ModuleContext): void {
  const st = ctx.state;
  const cst = C(st);
  for (const s of st.seats) {
    if (s.status !== "bankrupt" || cst.bankruptHandled.includes(s.id)) continue;
    cst.bankruptHandled.push(s.id);
    fireEventTriggers(ctx, "bankrupt", s.id);
    for (const id of Object.keys(cst.contracts)) {
      const c = cst.contracts[id]!;
      if (!c.draft.parties.includes(s.id)) continue;
      if (c.status === "offered") {
        c.status = "void";
        ctx.emit({ type: "contracts/ended", contract: c.id, status: "void" });
      } else if (c.status === "active") voidContract(ctx, c, s.id);
    }
    for (const c of Object.values(cst.cases)) {
      if (c.status === "open" && (c.plaintiff === s.id || c.defendant === s.id)) c.hearingQuarter = Math.min(c.hearingQuarter, st.clock.quarter);
    }
  }
}

function counterpartyOf(c: ContractRecord, seat: SeatId): SeatId {
  for (const cl of c.draft.clauses) if (clauseObligor(cl.action) === seat && clauseBeneficiary(cl.action) !== seat) return clauseBeneficiary(cl.action);
  return c.draft.parties.find((p) => p !== seat)!;
}

/**
 * What `seat` still owed under a contract when it was voided: unperformed one-shot
 * obligations it is bound by (each remaining occurrence) plus breach losses not yet
 * recovered. Its pledges secure only this much (§12.1: secured claims "up to the claim").
 */
function outstandingObligations(state: Rd, c: ContractRecord, seat: SeatId): Cents {
  const q = state.clock.quarter;
  let v = 0;
  for (const cl of c.draft.clauses) {
    const a = cl.action;
    const rt = c.clauseState[cl.id]!;
    if (a.kind === "loan" || a.kind === "option" || isStanding(a) || clauseObligor(a) !== seat) continue;
    if (rt.status !== "waiting" && rt.status !== "due") continue;
    const t = cl.trigger;
    const left = t.kind === "every_quarter" ? Math.max(0, t.to - Math.max(t.from, q) + 1 - (rt.lastFiredQuarter === q ? 1 : 0)) : 1;
    v += clauseValue(state, a) * left;
  }
  for (const b of c.breaches) if (b.party === seat) v += Math.max(0, b.lossCents - b.recoveredCents);
  return v;
}

function voidContract(ctx: ModuleContext, c: ContractRecord, bankrupt: SeatId): void {
  const st = ctx.state;
  for (const p of openPositionsOf(st, c)) {
    if (p.kind === "contract_loan" && p.debtor === bankrupt) {
      const idx = (p.terms["collateral"] as number[]) ?? [];
      let recovered = 0;
      for (const i of idx) {
        const e = c.escrow[i];
        if (e && e.status === "held") recovered += seizeCollateral(ctx, c, e, p.creditor as SeatId, p.principal - recovered);
      }
      const deficiency = Math.max(0, p.principal - recovered);
      p.principal = deficiency;
      p.status = "defaulted";
      ctx.emit({ type: "contracts/foreclosed", contract: c.id, clause: String(p.terms["clause"]), position: p.id, recoveredCents: recovered, deficiencyCents: deficiency });
    } else if (p.kind === "option" && p.debtor === bankrupt) {
      p.status = "defaulted";
    } else if (p.kind === "option") {
      p.status = "closed";
    }
    // A bankrupt lender's loan stays a claim of its estate: the borrower keeps paying.
  }
  let claim = outstandingObligations(st, c, bankrupt);
  const to = counterpartyOf(c, bankrupt);
  for (const e of c.escrow) {
    if (e.status !== "held") continue;
    if (e.party === bankrupt) claim -= seizeCollateral(ctx, c, e, to, claim);
    else release(ctx, c, e);
  }
  for (const d of c.dues) if (d.status === "open") d.status = "broken";
  c.status = "void";
  c.endedQuarter = st.clock.quarter;
  ctx.emit({ type: "contracts/ended", contract: c.id, status: "void" });
}

export { collectDebt };
