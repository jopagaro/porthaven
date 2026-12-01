/**
 * Contract validation (GAME_DESIGN §13.1 step 1): the JSON shape (drafts come from
 * players, AIs and the LLM Notary, so they are untrusted), the rules of the DSL,
 * and "both parties can perform at signing; no impossible terms".
 *
 * Also face value and the Bureau of Deeds registration fee (§13.2).
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { BOARD_SIZE, isOwnable, square, WARDS } from "../../core/board";
import { isListed } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import { SEAT_IDS } from "../../core/types";
import { assetValue, cannotDeliver, cs, deedEncumbrance, freeBonds, freeShares } from "./assets";
import {
  clauseObligor,
  clauseSeats,
  ONE_SHOT_KINDS,
  RATING_GRADES,
  STANDING_KINDS,
  type AssetRef,
  type Clause,
  type ClauseAction,
  type Condition,
  type ContractDraft,
  type Penalty,
  type Trigger,
} from "./dsl";
import { optionFairValueCents } from "./loans";
import { COND_BROKEN_FINGERS, COND_IN_GAOL, COND_UNDER_INVESTIGATION, getHost, signingBar } from "./host";
import { mayoralty } from "../../core/edition";
import { isMultiplayer } from "../../core/config";
import { owedNow } from "../banking/common";
import { USURY_CAP_BP } from "../banking/constants";
import { wholeDealTax } from "./edition3";

type Rd = Readonly<GameState>;

export const MAX_PARTIES = 8;
export const MAX_CLAUSES = 32;
export const MAX_COLLATERAL = 16;
export const MAX_CONDITION_NODES = 32;
export const MAX_RATE_BP = 40_000;
export const MAX_TERM_QUARTERS = 40;
/**
 * The longest a contract may run (GAME_DESIGN §13.3): its expiry, scheduled
 * triggers and option expiries lie at most this many quarters after the current
 * one. A design constant: there is no game length to bound it.
 */
export const MAX_CONTRACT_TERM_QUARTERS = 40;
export const MAX_TEXT = 500;
export const MAX_QTY = 1_000_000;

/** Registration fee: ƒ10 + 1% of face value, min ƒ10, max ƒ250 (§13.2). */
export const REG_FEE_BASE: Cents = 1_000;
export const REG_FEE_MIN: Cents = 1_000;
export const REG_FEE_MAX: Cents = 25_000;
export const REG_FEE_BP = 100;
/** Pillar of the Community (Reputation above 85): registration fee waived (§12.1). */
export const PILLAR_REP = 85;
/** Notorious (below 20): 100% collateral on registered contracts (§12.1). */
export const NOTORIOUS_REP = 20;
/** The Paranoid vice: cannot sign contracts longer than 4 quarters (§16.3). */
export const PARANOID_MAX_QUARTERS = 4;

// ------------------------------------------------------------------ Shape (untrusted JSON)

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isInt = (v: unknown, lo: number, hi: number): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= lo && v <= hi;
const isStr = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const isSeat = (v: unknown): v is SeatId => typeof v === "string" && (SEAT_IDS as readonly string[]).includes(v);
const isTicker = (v: unknown): v is string => typeof v === "string" && /^[A-Z]{2,5}$/.test(v);
const MAXC = Number.MAX_SAFE_INTEGER;
const OPS = ["<", "<=", ">", ">=", "=="];

function keysExactly(o: Record<string, unknown>, keys: string[], path: string, out: string[]): void {
  for (const k of keys) if (!(k in o)) out.push(`${path}.${k} is missing`);
  for (const k of Object.keys(o)) if (!keys.includes(k)) out.push(`${path}.${k} is not allowed`);
}

function shapeAsset(a: unknown, path: string, out: string[]): void {
  if (!isObj(a)) return void out.push(`${path} must be an asset object`);
  switch (a["kind"]) {
    case "cash":
      keysExactly(a, ["kind", "cents"], path, out);
      if (!isInt(a["cents"], 1, MAXC)) out.push(`${path}.cents must be positive integer cents`);
      return;
    case "deed":
      keysExactly(a, ["kind", "square"], path, out);
      if (!isInt(a["square"], 0, BOARD_SIZE - 1)) out.push(`${path}.square must be 0..39`);
      return;
    case "shares":
      keysExactly(a, ["kind", "ticker", "qty"], path, out);
      if (!isTicker(a["ticker"])) out.push(`${path}.ticker must be a ticker`);
      if (!isInt(a["qty"], 1, MAX_QTY)) out.push(`${path}.qty must be a positive integer`);
      return;
    case "bonds":
      keysExactly(a, ["kind", "bond", "units"], path, out);
      if (!isStr(a["bond"], 32) || (a["bond"] as string).length === 0) out.push(`${path}.bond must be a bond id`);
      if (!isInt(a["units"], 1, MAX_QTY)) out.push(`${path}.units must be a positive integer`);
      return;
    default:
      out.push(`${path}.kind must be cash | deed | shares | bonds`);
  }
}

function shapeCondition(c: unknown, path: string, out: string[], budget: { n: number }, depth: number): void {
  if (--budget.n < 0) return void out.push(`${path}: condition too large`);
  if (depth > 6) return void out.push(`${path}: condition nested too deeply`);
  if (!isObj(c)) return void out.push(`${path} must be a condition object`);
  const op = () => {
    if (!OPS.includes(c["op"] as string)) out.push(`${path}.op must be one of ${OPS.join(" ")}`);
  };
  switch (c["kind"]) {
    case "cash":
      keysExactly(c, ["kind", "party", "op", "cents"], path, out);
      if (!isSeat(c["party"])) out.push(`${path}.party must be a seat`);
      op();
      if (!isInt(c["cents"], -MAXC, MAXC)) out.push(`${path}.cents must be integer cents`);
      return;
    case "price":
      keysExactly(c, ["kind", "ticker", "op", "cents"], path, out);
      if (!isTicker(c["ticker"])) out.push(`${path}.ticker must be a ticker`);
      op();
      if (!isInt(c["cents"], 0, MAXC)) out.push(`${path}.cents must be non-negative integer cents`);
      return;
    case "owns":
      keysExactly(c, ["kind", "party", "square"], path, out);
      if (!isSeat(c["party"])) out.push(`${path}.party must be a seat`);
      if (!isInt(c["square"], 0, BOARD_SIZE - 1)) out.push(`${path}.square must be 0..39`);
      return;
    case "rating":
      keysExactly(c, ["kind", "party", "op", "grade"], path, out);
      if (!isSeat(c["party"])) out.push(`${path}.party must be a seat`);
      op();
      if (!(RATING_GRADES as readonly string[]).includes(c["grade"] as string)) out.push(`${path}.grade must be a rating grade`);
      return;
    case "quarter":
      keysExactly(c, ["kind", "op", "n"], path, out);
      op();
      if (!isInt(c["n"], 1, 1000)) out.push(`${path}.n must be a quarter number`);
      return;
    case "in_condition":
      keysExactly(c, ["kind", "party", "condition"], path, out);
      if (!isSeat(c["party"])) out.push(`${path}.party must be a seat`);
      if (!isStr(c["condition"], 40) || !(c["condition"] as string).length) out.push(`${path}.condition must be a condition id`);
      return;
    case "and":
    case "or": {
      const key = c["kind"] === "and" ? "all" : "any";
      keysExactly(c, ["kind", key], path, out);
      const xs = c[key];
      if (!Array.isArray(xs) || xs.length < 1 || xs.length > 8) return void out.push(`${path}.${key} must list 1..8 conditions`);
      xs.forEach((x, i) => shapeCondition(x, `${path}.${key}[${i}]`, out, budget, depth + 1));
      return;
    }
    case "not":
      keysExactly(c, ["kind", "of"], path, out);
      shapeCondition(c["of"], `${path}.of`, out, budget, depth + 1);
      return;
    default:
      out.push(`${path}.kind is not a condition kind`);
  }
}

function shapeTrigger(t: unknown, path: string, out: string[]): void {
  if (!isObj(t)) return void out.push(`${path} must be a trigger object`);
  switch (t["kind"]) {
    case "immediately":
      keysExactly(t, ["kind"], path, out);
      return;
    case "at_quarter":
      keysExactly(t, ["kind", "n"], path, out);
      if (!isInt(t["n"], 1, 1000)) out.push(`${path}.n must be a quarter number`);
      return;
    case "every_quarter":
      keysExactly(t, ["kind", "from", "to"], path, out);
      if (!isInt(t["from"], 1, 1000) || !isInt(t["to"], 1, 1000)) out.push(`${path}.from/to must be quarter numbers`);
      else if ((t["to"] as number) < (t["from"] as number)) out.push(`${path}: to is before from`);
      return;
    case "on_land":
      keysExactly(t, ["kind", "party", "square"], path, out);
      if (!isSeat(t["party"])) out.push(`${path}.party must be a seat`);
      if (!isInt(t["square"], 0, BOARD_SIZE - 1)) out.push(`${path}.square must be 0..39`);
      return;
    case "on_event":
      keysExactly(t, ["kind", "event", "party"], path, out);
      if (!isStr(t["event"], 40) || !/^[a-z][a-z0-9_]*$/.test(t["event"] as string)) out.push(`${path}.event must be a snake_case event kind`);
      if (t["party"] !== null && !isSeat(t["party"])) out.push(`${path}.party must be a seat or null`);
      return;
    case "if":
      keysExactly(t, ["kind", "condition"], path, out);
      shapeCondition(t["condition"], `${path}.condition`, out, { n: MAX_CONDITION_NODES }, 0);
      return;
    default:
      out.push(`${path}.kind is not a trigger kind`);
  }
}

function shapeRestrictTarget(t: unknown, path: string, out: string[]): void {
  if (!isObj(t)) return void out.push(`${path} must be a target object`);
  switch (t["kind"]) {
    case "square":
      keysExactly(t, ["kind", "square"], path, out);
      if (!isInt(t["square"], 0, BOARD_SIZE - 1)) out.push(`${path}.square must be 0..39`);
      return;
    case "ward":
      keysExactly(t, ["kind", "ward"], path, out);
      if (!isInt(t["ward"], 1, 8)) out.push(`${path}.ward must be 1..8`);
      return;
    case "ticker":
      keysExactly(t, ["kind", "ticker"], path, out);
      if (!isTicker(t["ticker"])) out.push(`${path}.ticker must be a ticker`);
      return;
    case "any":
      keysExactly(t, ["kind"], path, out);
      return;
    default:
      out.push(`${path}.kind must be square | ward | ticker | any`);
  }
}

function shapeAction(a: unknown, path: string, out: string[]): void {
  if (!isObj(a)) return void out.push(`${path} must be an action object`);
  const seat = (k: string) => {
    if (!isSeat(a[k])) out.push(`${path}.${k} must be a seat`);
  };
  const sq = (k: string) => {
    if (!isInt(a[k], 0, BOARD_SIZE - 1)) out.push(`${path}.${k} must be 0..39`);
  };
  const cents = (k: string, min: number) => {
    if (!isInt(a[k], min, MAXC)) out.push(`${path}.${k} must be ${min > 0 ? "positive" : "non-negative"} integer cents`);
  };
  switch (a["kind"]) {
    case "pay":
      keysExactly(a, ["kind", "from", "to", "cents"], path, out);
      seat("from"), seat("to"), cents("cents", 1);
      return;
    case "transfer_deed":
      keysExactly(a, ["kind", "from", "to", "square"], path, out);
      seat("from"), seat("to"), sq("square");
      return;
    case "transfer_shares":
      keysExactly(a, ["kind", "from", "to", "ticker", "qty", "priceCents"], path, out);
      seat("from"), seat("to"), cents("priceCents", 0);
      if (!isTicker(a["ticker"])) out.push(`${path}.ticker must be a ticker`);
      if (!isInt(a["qty"], 1, MAX_QTY)) out.push(`${path}.qty must be a positive integer`);
      return;
    case "transfer_note":
      keysExactly(a, ["kind", "from", "to", "position", "priceCents"], path, out);
      seat("from"), seat("to"), cents("priceCents", 0);
      if (!isStr(a["position"], 32) || !(a["position"] as string)) out.push(`${path}.position must be a position id`);
      return;
    case "transfer_bonds":
      keysExactly(a, ["kind", "from", "to", "bond", "units", "priceCents"], path, out);
      seat("from"), seat("to"), cents("priceCents", 0);
      if (!isStr(a["bond"], 32) || !(a["bond"] as string)) out.push(`${path}.bond must be a bond id`);
      if (!isInt(a["units"], 1, MAX_QTY)) out.push(`${path}.units must be a positive integer`);
      return;
    case "rent_share":
      keysExactly(a, ["kind", "owner", "beneficiary", "square", "bp"], path, out);
      seat("owner"), seat("beneficiary"), sq("square");
      if (!isInt(a["bp"], 1, 10000)) out.push(`${path}.bp must be 1..10000`);
      return;
    case "rent_waiver":
      keysExactly(a, ["kind", "owner", "beneficiary", "square"], path, out);
      seat("owner"), seat("beneficiary"), sq("square");
      return;
    case "option":
      keysExactly(
        a,
        ["kind", "holder", "writer", "ticker", "qty", "strikeCents", "expiryQuarter", "right", "settlement", "exercise", "premiumCents"],
        path,
        out,
      );
      seat("holder"), seat("writer"), cents("strikeCents", 1), cents("premiumCents", 0);
      if (!isTicker(a["ticker"])) out.push(`${path}.ticker must be a ticker`);
      if (!isInt(a["qty"], 1, MAX_QTY)) out.push(`${path}.qty must be a positive integer`);
      if (!isInt(a["expiryQuarter"], 1, 1000)) out.push(`${path}.expiryQuarter must be a quarter number`);
      if (a["right"] !== "call" && a["right"] !== "put") out.push(`${path}.right must be call | put`);
      if (a["settlement"] !== "physical" && a["settlement"] !== "cash") out.push(`${path}.settlement must be physical | cash`);
      if (a["exercise"] !== "european" && a["exercise"] !== "american") out.push(`${path}.exercise must be european | american`);
      return;
    case "loan":
      keysExactly(a, ["kind", "lender", "borrower", "principalCents", "rateBp", "termQuarters", "schedule", "collateral"], path, out);
      seat("lender"), seat("borrower"), cents("principalCents", 1);
      if (!isInt(a["rateBp"], 0, MAX_RATE_BP)) out.push(`${path}.rateBp must be 0..${MAX_RATE_BP}`);
      if (!isInt(a["termQuarters"], 1, MAX_TERM_QUARTERS)) out.push(`${path}.termQuarters must be 1..${MAX_TERM_QUARTERS}`);
      if (!["annuity", "interest_only", "bullet"].includes(a["schedule"] as string)) out.push(`${path}.schedule must be annuity | interest_only | bullet`);
      if (!Array.isArray(a["collateral"]) || !(a["collateral"] as unknown[]).every((x) => isInt(x, 0, MAX_COLLATERAL - 1)))
        out.push(`${path}.collateral must list collateral indices`);
      return;
    case "restrict":
      keysExactly(a, ["kind", "party", "beneficiary", "what", "target"], path, out);
      seat("party"), seat("beneficiary");
      if (!["no_build", "no_sell", "no_bid"].includes(a["what"] as string)) out.push(`${path}.what must be no_build | no_sell | no_bid`);
      shapeRestrictTarget(a["target"], `${path}.target`, out);
      return;
    case "vote_with": {
      keysExactly(a, ["kind", "party", "other", "items"], path, out);
      seat("party"), seat("other");
      const it = a["items"];
      if (!(it === "all" || it === "support" || (Array.isArray(it) && it.length >= 1 && it.length <= 16 && it.every((x) => isStr(x, 32) && x.length > 0))))
        out.push(`${path}.items must be "all", "support" or 1..16 item ids`);
      return;
    }
    case "gentleman":
      keysExactly(a, ["kind", "party", "beneficiary", "text"], path, out);
      seat("party"), seat("beneficiary");
      if (!isStr(a["text"], MAX_TEXT) || !(a["text"] as string).trim()) out.push(`${path}.text must be 1..${MAX_TEXT} characters`);
      return;
    default:
      out.push(`${path}.kind is not a clause action`);
  }
}

function shapePenalty(p: unknown, path: string, out: string[]): void {
  if (p === null) return;
  if (!isObj(p)) return void out.push(`${path} must be a penalty object or null`);
  switch (p["kind"]) {
    case "liquidated_damages":
      keysExactly(p, ["kind", "cents"], path, out);
      if (!isInt(p["cents"], 1, MAXC)) out.push(`${path}.cents must be positive integer cents`);
      return;
    case "forfeit":
      keysExactly(p, ["kind", "collateral"], path, out);
      if (!Array.isArray(p["collateral"]) || !(p["collateral"] as unknown[]).length || !(p["collateral"] as unknown[]).every((x) => isInt(x, 0, MAX_COLLATERAL - 1)))
        out.push(`${path}.collateral must list collateral indices`);
      return;
    case "lien": {
      keysExactly(p, ["kind", "asset", "cents"], path, out);
      if (!isInt(p["cents"], 1, MAXC)) out.push(`${path}.cents must be positive integer cents`);
      const a = p["asset"];
      if (!isObj(a) || (a["kind"] !== "deed" && a["kind"] !== "shares")) out.push(`${path}.asset must be a deed or shares`);
      else shapeAsset(a, `${path}.asset`, out);
      return;
    }
    default:
      out.push(`${path}.kind must be liquidated_damages | forfeit | lien`);
  }
}

/** Structural validation of an untrusted draft. Returns human-readable issues (empty = well-formed). */
export function draftShapeIssues(d: unknown): string[] {
  const out: string[] = [];
  if (!isObj(d)) return ["the draft must be an object"];
  keysExactly(d, ["title", "parties", "clauses", "collateral", "registered", "expiryQuarter", "governing"], "draft", out);
  if (!isStr(d["title"], 120)) out.push("draft.title must be a string of at most 120 characters");
  const parties = d["parties"];
  if (!Array.isArray(parties) || parties.length < 2 || parties.length > MAX_PARTIES || !parties.every(isSeat))
    out.push(`draft.parties must list 2..${MAX_PARTIES} seats`);
  else if (new Set(parties).size !== parties.length) out.push("draft.parties must be distinct");
  if (typeof d["registered"] !== "boolean") out.push("draft.registered must be a boolean");
  if (d["expiryQuarter"] !== null && !isInt(d["expiryQuarter"], 1, 1000)) out.push("draft.expiryQuarter must be a quarter number or null");
  if (d["governing"] !== "exact" && d["governing"] !== "ambiguous") out.push("draft.governing must be exact | ambiguous");
  const col = d["collateral"];
  if (!Array.isArray(col) || col.length > MAX_COLLATERAL) out.push(`draft.collateral must be a list of at most ${MAX_COLLATERAL}`);
  else
    col.forEach((c, i) => {
      const p = `draft.collateral[${i}]`;
      if (!isObj(c)) return void out.push(`${p} must be an object`);
      keysExactly(c, ["party", "asset"], p, out);
      if (!isSeat(c["party"])) out.push(`${p}.party must be a seat`);
      shapeAsset(c["asset"], `${p}.asset`, out);
    });
  const clauses = d["clauses"];
  if (!Array.isArray(clauses) || clauses.length < 1 || clauses.length > MAX_CLAUSES) out.push(`draft.clauses must list 1..${MAX_CLAUSES} clauses`);
  else {
    const ids = new Set<string>();
    clauses.forEach((c, i) => {
      const p = `draft.clauses[${i}]`;
      if (!isObj(c)) return void out.push(`${p} must be an object`);
      keysExactly(c, ["id", "trigger", "action", "penalty", "repeat", "governing"], p, out);
      // Clause ids key plain-object records (clauseState): refuse anything Object.prototype answers to
      // ("__proto__" would set the record's prototype and silently drop the clause on the next clone).
      if (typeof c["id"] !== "string" || !/^[A-Za-z0-9_-]{1,16}$/.test(c["id"]) || c["id"] in Object.prototype)
        out.push(`${p}.id must be 1..16 letters, digits, - or _ (and not a reserved name)`);
      else if (ids.has(c["id"])) out.push(`${p}.id "${c["id"]}" is duplicated`);
      else ids.add(c["id"]);
      shapeTrigger(c["trigger"], `${p}.trigger`, out);
      shapeAction(c["action"], `${p}.action`, out);
      shapePenalty(c["penalty"], `${p}.penalty`, out);
      if (typeof c["repeat"] !== "boolean") out.push(`${p}.repeat must be a boolean`);
      if (c["governing"] !== null && c["governing"] !== "exact" && c["governing"] !== "ambiguous") out.push(`${p}.governing must be exact | ambiguous | null`);
    });
  }
  return out;
}

// ------------------------------------------------------------------ Anti-gift rule

/** Anti-gift rule (GAME_DESIGN §5.3): a contract share transfer more than ±25% from P_ref is taxed 50% of the difference. */
export const GIFT_BAND_BP = 2500;
export const GIFT_TAX_BP = 5000;

/** The gift tax on a contract share transfer, and which side the mispricing favours (the buyer when cheap, the seller when dear). */
export function giftTaxDue(pRef: Cents, qty: number, price: Cents): { cents: Cents; payer: "from" | "to" } {
  const market = pRef * qty;
  const paid = price * qty;
  const payer = paid < market ? "to" : "from";
  if (pRef <= 0) return { cents: 0, payer };
  const diff = Math.abs(market - paid);
  if (diff * 10000 <= market * GIFT_BAND_BP) return { cents: 0, payer };
  return { cents: roundHalfEven((diff * GIFT_TAX_BP) / 10000), payer };
}

// ------------------------------------------------------------------ Face value & fee

/** How many times a one-shot clause can fire (for face value). */
export function clauseOccurrences(c: Clause): number {
  return c.trigger.kind === "every_quarter" ? c.trigger.to - c.trigger.from + 1 : 1;
}

/** Face value of one clause's obligation (cents). */
export function clauseValue(state: Rd, a: ClauseAction): Cents {
  const host = getHost();
  switch (a.kind) {
    case "pay":
      return a.cents;
    case "transfer_deed":
      return host.assessedValue(state, a.square);
    case "transfer_shares":
      return Math.max(a.priceCents, isListed(state as GameState, a.ticker) ? host.refPrice(state, a.ticker) : 0) * a.qty;
    case "transfer_note":
      return Math.max(a.priceCents, noteValue(state, a.position));
    case "transfer_bonds":
      return Math.max(a.priceCents, state.bonds.issues[a.bond]?.faceCents ?? 0) * a.units;
    case "option":
      return a.strikeCents * a.qty + a.premiumCents;
    case "loan":
      return a.principalCents;
    default:
      return 0;
  }
}

export function faceValue(state: Rd, d: ContractDraft): Cents {
  let v = 0;
  for (const c of d.clauses) v += clauseValue(state, c.action) * clauseOccurrences(c);
  return v;
}

/** Face value plus pledged collateral (only `party`'s pledges when given): the base of the 2× damages cap. */
export function stakeValue(state: Rd, d: ContractDraft, party: SeatId | null = null): Cents {
  let v = faceValue(state, d);
  for (const p of d.collateral) if (party === null || p.party === party) v += assetValue(state, p.asset);
  return v;
}

export function registrationFee(state: Rd, d: ContractDraft, proposer: SeatId): Cents {
  if (!d.registered) return 0;
  if (getHost().reputation(state, proposer) > PILLAR_REP) return 0;
  const fee = REG_FEE_BASE + roundHalfEven((faceValue(state, d) * REG_FEE_BP) / 10000);
  return Math.max(REG_FEE_MIN, Math.min(REG_FEE_MAX, fee));
}

// ------------------------------------------------------------------ Semantics

function conditionSeatsAndRefs(c: Condition, seats: Set<SeatId>, tickers: Set<string>, squares: Set<number>): void {
  switch (c.kind) {
    case "cash":
    case "rating":
    case "in_condition":
      seats.add(c.party);
      return;
    case "owns":
      seats.add(c.party);
      squares.add(c.square);
      return;
    case "price":
      tickers.add(c.ticker);
      return;
    case "quarter":
      return;
    case "and":
      c.all.forEach((x) => conditionSeatsAndRefs(x, seats, tickers, squares));
      return;
    case "or":
      c.any.forEach((x) => conditionSeatsAndRefs(x, seats, tickers, squares));
      return;
    case "not":
      conditionSeatsAndRefs(c.of, seats, tickers, squares);
      return;
  }
}

/** The quarter a trigger is known to fire in, if it is scheduled. */
function scheduledQuarter(t: Trigger, now: number): number | null {
  if (t.kind === "immediately") return now;
  if (t.kind === "at_quarter") return t.n;
  if (t.kind === "every_quarter") return t.to;
  return null;
}

/** Obligations of `party` in face-value terms (for the Notorious 100% collateral rule). */
export function partyObligationValue(state: Rd, d: ContractDraft, party: SeatId): Cents {
  let v = 0;
  for (const c of d.clauses) {
    const a = c.action;
    if (a.kind === "option" ? a.writer === party : clauseObligor(a) === party) v += clauseValue(state, a) * clauseOccurrences(c);
  }
  return v;
}

/**
 * State-dependent validation. `atSigning` adds the "can perform now" checks
 * (ownership, free holdings and cash for everything that executes immediately,
 * plus collateral and the registration fee).
 */
export function draftIssues(state: Rd, d: ContractDraft, proposer: SeatId, atSigning: boolean, contractId: string | null = null): string[] {
  const out: string[] = [];
  const q = state.clock.quarter;
  const L = q + MAX_CONTRACT_TERM_QUARTERS;
  const parties = new Set(d.parties);
  const host = getHost();

  if (!parties.has(proposer)) out.push(`the proposer ${proposer} must be a party`);
  for (const p of d.parties) {
    const s = state.seats.find((x) => x.id === p);
    if (!s) out.push(`${p} is not seated in this game`);
    else if (s.status !== "active") out.push(`${p} is bankrupt`);
  }
  if (d.expiryQuarter !== null && (d.expiryQuarter < q || d.expiryQuarter > L)) out.push(`expiryQuarter must be between Q${q} and Q${L}`);

  // Edition 3 (MULTIPLAYER_ECONOMY §2 rules 11–13, §4 hole 5).
  const e3 = mayoralty(state.config);
  for (const c of d.clauses) {
    const a = c.action;
    if (!e3 && (a.kind === "transfer_note" || a.kind === "transfer_bonds")) out.push(`clause ${c.id}: selling notes and bonds at the Notary is a rule of the third edition`);
    if (!e3) continue;
    if (a.kind === "loan" && a.rateBp > USURY_CAP_BP) out.push(`clause ${c.id}: no player charges more than 6% a quarter (24.00% a year)`);
    if (a.kind === "loan" && a.schedule !== "annuity") out.push(`clause ${c.id}: every loan is repaid in equal quarterly instalments (annuity)`);
    if (isMultiplayer(state.config.seats)) {
      if (a.kind === "rent_waiver") out.push(`clause ${c.id}: rent waivers between players are not allowed at a multiplayer table`);
      if (a.kind === "restrict" && a.what === "no_bid") out.push(`clause ${c.id}: no-bid clauses between players are not allowed at a multiplayer table`);
    }
  }

  // Handshakes: no escrow, no enforcement.
  if (!d.registered) {
    if (d.collateral.length) out.push("handshake deals cannot escrow collateral (register the contract instead)");
    for (const c of d.clauses) {
      if (c.action.kind === "gentleman") out.push(`clause ${c.id}: gentleman's clauses are allowed only in registered contracts`);
      if (c.action.kind === "loan" || c.action.kind === "option") out.push(`clause ${c.id}: loans and options must be registered`);
      if (c.action.kind === "transfer_note" || c.action.kind === "transfer_bonds") out.push(`clause ${c.id}: notes and bonds change hands only under a registered contract`);
      if (c.penalty) out.push(`clause ${c.id}: penalties are enforced only in registered contracts`);
    }
  }

  // Collateral.
  d.collateral.forEach((p, i) => {
    if (!parties.has(p.party)) out.push(`collateral[${i}]: ${p.party} is not a party`);
    const a = p.asset;
    if (a.kind === "deed" && !isOwnable(square(a.square))) out.push(`collateral[${i}]: square ${a.square} is not a deed`);
    if (a.kind === "shares" && !isListed(state as GameState, a.ticker)) out.push(`collateral[${i}]: ${a.ticker} is not listed`);
    if (a.kind === "bonds" && !state.bonds.issues[a.bond]) out.push(`collateral[${i}]: no bond ${a.bond}`);
  });
  const pledgedDeeds = d.collateral.filter((p) => p.asset.kind === "deed").map((p) => (p.asset as { square: number }).square);
  if (new Set(pledgedDeeds).size !== pledgedDeeds.length) out.push("the same deed is pledged twice");

  const rentBp: Record<number, number> = {};
  for (const c of d.clauses) {
    const at = `clause ${c.id}`;
    const seats = new Set<SeatId>(clauseSeats(c));
    const tickers = new Set<string>();
    const squares = new Set<number>();
    const t = c.trigger;
    const a = c.action;
    if (t.kind === "if") conditionSeatsAndRefs(t.condition, seats, tickers, squares);
    for (const s of seats) if (!parties.has(s)) out.push(`${at}: ${s} is not a party`);

    // Triggers.
    if (t.kind === "at_quarter" && (t.n < q || t.n > L)) out.push(`${at}: at_quarter(${t.n}) must be between Q${q} and Q${L}`);
    if (t.kind === "every_quarter" && (t.from < q || t.to > L)) out.push(`${at}: every_quarter must lie between Q${q} and Q${L}`);
    const sq = scheduledQuarter(t, q);
    if (d.expiryQuarter !== null && sq !== null && sq > d.expiryQuarter) out.push(`${at}: fires after the contract expires`);
    const oneShotOnly = a.kind === "loan" || a.kind === "option" || (STANDING_KINDS as readonly string[]).includes(a.kind);
    if (oneShotOnly && t.kind === "every_quarter") out.push(`${at}: a ${a.kind} clause cannot fire every quarter`);
    if (oneShotOnly && c.repeat) out.push(`${at}: a ${a.kind} clause cannot repeat`);

    // Actions.
    switch (a.kind) {
      case "pay":
        if (a.from === a.to) out.push(`${at}: pay from and to the same party`);
        break;
      case "transfer_deed":
        if (a.from === a.to) out.push(`${at}: transfer to the same party`);
        squares.add(a.square);
        if (!isOwnable(square(a.square))) out.push(`${at}: square ${a.square} (${square(a.square).name}) is not a deed`);
        break;
      case "transfer_shares":
        if (a.from === a.to) out.push(`${at}: transfer to the same party`);
        tickers.add(a.ticker);
        break;
      case "transfer_note": {
        if (a.from === a.to) out.push(`${at}: transfer to the same party`);
        const p = state.positions[a.position];
        if (!p || p.module !== "banking" || p.status !== "open" || (p.terms as { loan?: string }).loan === "mbpRefi") out.push(`${at}: ${a.position} is not an open note`);
        else if (p.debtor === a.to) out.push(`${at}: ${a.to} owes ${a.position}: repay it instead`);
        else if (p.creditor !== a.from && t.kind === "immediately") out.push(`${at}: ${a.from} does not hold ${a.position}`);
        break;
      }
      case "transfer_bonds": {
        if (a.from === a.to) out.push(`${at}: transfer to the same party`);
        const b = state.bonds.issues[a.bond];
        if (!b || b.status !== "active") out.push(`${at}: ${a.bond} is not an active bond`);
        else if (b.issuer === a.to) out.push(`${at}: ${a.to} issued ${a.bond}`);
        break;
      }
      case "rent_share":
      case "rent_waiver":
        if (a.owner === a.beneficiary) out.push(`${at}: owner and beneficiary are the same`);
        if (!isOwnable(square(a.square))) out.push(`${at}: square ${a.square} earns no rent`);
        else if (t.kind === "immediately" && state.lots[a.square]!.owner !== a.owner)
          out.push(`${at}: ${a.owner} does not own ${square(a.square).name}`);
        if (a.kind === "rent_share") rentBp[a.square] = (rentBp[a.square] ?? 0) + a.bp;
        break;
      case "option":
        if (a.holder === a.writer) out.push(`${at}: holder and writer are the same`);
        tickers.add(a.ticker);
        if (a.expiryQuarter < q || a.expiryQuarter > L) out.push(`${at}: option expiry must be between Q${q} and Q${L}`);
        if (d.expiryQuarter !== null && a.expiryQuarter > d.expiryQuarter) out.push(`${at}: option expires after the contract`);
        if (sq !== null && a.expiryQuarter < sq) out.push(`${at}: option expires before it is granted`);
        if (isListed(state as GameState, a.ticker) && a.qty > (state.shares.outstanding[a.ticker] ?? 0)) out.push(`${at}: more shares than exist`);
        break;
      case "loan": {
        if (a.lender === a.borrower) out.push(`${at}: lender and borrower are the same`);
        const seen = new Set<number>();
        for (const i of a.collateral) {
          const p = d.collateral[i];
          if (!p) out.push(`${at}: no collateral[${i}]`);
          else if (p.party !== a.borrower) out.push(`${at}: collateral[${i}] is not pledged by the borrower`);
          if (seen.has(i)) out.push(`${at}: collateral[${i}] listed twice`);
          seen.add(i);
        }
        if (sq !== null && d.expiryQuarter !== null && sq + a.termQuarters > d.expiryQuarter)
          out.push(`${at}: the loan matures after the contract expires`);
        break;
      }
      case "restrict": {
        if (a.party === a.beneficiary) out.push(`${at}: party and beneficiary are the same`);
        const tg = a.target;
        if (tg.kind === "square") {
          if (!isOwnable(square(tg.square))) out.push(`${at}: square ${tg.square} is not a deed`);
          if (a.what === "no_build" && square(tg.square).kind !== "street") out.push(`${at}: only streets can be built on`);
        }
        if (tg.kind === "ward" && !WARDS.some((w) => w.id === tg.ward)) out.push(`${at}: no ward ${tg.ward}`);
        if (tg.kind === "ticker") {
          if (a.what !== "no_sell") out.push(`${at}: a ticker can only be restricted with no_sell`);
          tickers.add(tg.ticker);
        }
        break;
      }
      case "vote_with":
        if (a.party === a.other) out.push(`${at}: party and other are the same`);
        break;
      case "gentleman":
        if (a.party === a.beneficiary) out.push(`${at}: party and beneficiary are the same`);
        break;
    }
    for (const tk of tickers) if (!isListed(state as GameState, tk)) out.push(`${at}: ${tk} is not listed`);
    for (const s of squares) if (s < 0 || s >= BOARD_SIZE) out.push(`${at}: no square ${s}`);
    if (c.governing !== null && !(a.kind === "restrict" || a.kind === "vote_with")) {
      if (c.governing === "ambiguous" && (ONE_SHOT_KINDS as readonly string[]).includes(a.kind))
        out.push(`${at}: a ${a.kind} clause is always exact`);
    }

    // Penalty.
    const pen: Penalty | null = c.penalty;
    if (pen) {
      if (pen.kind === "forfeit")
        for (const i of pen.collateral) {
          const p = d.collateral[i];
          if (!p) out.push(`${at}: penalty forfeits missing collateral[${i}]`);
        }
      if (pen.kind === "lien") {
        if (pen.asset.kind === "deed" && !isOwnable(square(pen.asset.square))) out.push(`${at}: lien on a square that is not a deed`);
        if (pen.asset.kind === "shares" && !isListed(state as GameState, pen.asset.ticker)) out.push(`${at}: lien on unlisted ${pen.asset.ticker}`);
      }
    }
  }
  for (const k of Object.keys(rentBp)) if (rentBp[Number(k)]! > 10000) out.push(`rent shares on square ${k} exceed 100%`);

  // Conditions on the parties.
  for (const p of d.parties) {
    const s = state.config.seats[Number(p.slice(1))];
    if (s?.vices.includes("paranoid")) {
      const horizon = d.expiryQuarter === null ? Infinity : d.expiryQuarter - q;
      if (horizon > PARANOID_MAX_QUARTERS) out.push(`${p} is Paranoid: contracts may run at most ${PARANOID_MAX_QUARTERS} quarters (set an expiry)`);
    }
  }
  const signer = atSigning ? null : proposer;
  if (signer && host.hasCondition(state, signer, COND_BROKEN_FINGERS)) out.push(`${signer} has Broken Fingers and cannot draft contracts`);
  else if (signer) {
    const bar = signingBar(state, signer);
    if (bar) out.push(`${signer} cannot draft contracts (${bar})`);
  }
  // §8.2: in the Debtors' Gaol you may accept, but not draft, contracts.
  if (signer && host.hasCondition(state, signer, COND_IN_GAOL)) out.push(`${signer} is in the Debtors' Gaol and may accept, but not draft, contracts`);
  if (d.registered)
    for (const p of d.parties)
      if (host.hasCondition(state, p, COND_UNDER_INVESTIGATION)) out.push(`${p} is Under Investigation and cannot register contracts`);

  // Notorious parties must post 100% collateral on registered contracts.
  if (d.registered)
    for (const p of d.parties) {
      if (host.reputation(state, p) >= NOTORIOUS_REP) continue;
      const need = partyObligationValue(state, d, p);
      let have = 0;
      for (const c of d.collateral) if (c.party === p) have += assetValue(state, c.asset);
      if (have < need) out.push(`${p} is Notorious: registered obligations of ƒ${(need / 100).toFixed(2)} need 100% collateral`);
    }

  if (atSigning && out.length === 0) out.push(...performabilityIssues(state, d, proposer, contractId));
  return out;
}

/** "Both parties can perform at signing" (aggregated over everything that executes now). */
function performabilityIssues(state: Rd, d: ContractDraft, proposer: SeatId, contractId: string | null): string[] {
  const out: string[] = [];
  const cash: Record<string, number> = {};
  const shares: Record<string, number> = {};
  const bonds: Record<string, number> = {};
  const deeds = new Set<number>();
  const need = (k: Record<string, number>, key: string, n: number) => (k[key] = (k[key] ?? 0) + n);

  need(cash, proposer, registrationFee(state, d, proposer));
  // Edition 3: the whole-deal gift tax is paid at signing.
  const tax = wholeDealTax(state, d);
  for (const p of Object.keys(tax)) need(cash, p, tax[p]!);
  d.collateral.forEach((p, i) => {
    const a = p.asset;
    if (a.kind === "cash") need(cash, p.party, a.cents);
    else if (a.kind === "shares") need(shares, `${p.party}|${a.ticker}`, a.qty);
    else if (a.kind === "bonds") need(bonds, `${p.party}|${a.bond}`, a.units);
    else {
      const why = cannotDeliver(state, p.party, a, contractId);
      if (why) out.push(`collateral[${i}]: ${why}`);
      deeds.add(a.square);
    }
  });

  for (const c of d.clauses) {
    const a = c.action;
    // Ownership must hold at signing for every transfer the contract promises.
    if (a.kind === "transfer_deed") {
      if (state.lots[a.square]!.owner !== a.from) out.push(`clause ${c.id}: ${a.from} does not own ${square(a.square).name}`);
      if (c.trigger.kind === "immediately") {
        const why = deedEncumbrance(state, a.square, contractId);
        if (why && !deeds.has(a.square)) out.push(`clause ${c.id}: ${square(a.square).name}: ${why}`);
        if (deeds.has(a.square) && !d.collateral.some((p) => p.asset.kind === "deed" && p.asset.square === a.square && p.party === a.from))
          out.push(`clause ${c.id}: ${square(a.square).name} is pledged by someone else`);
      }
    }
    if (a.kind === "transfer_shares") {
      need(shares, `${a.from}|${a.ticker}`, a.qty);
      if (c.trigger.kind === "immediately") {
        need(cash, a.to, a.priceCents * a.qty);
        // The anti-gift tax (§5.3) is part of performing it: count it too (edition 3 taxes the whole deal instead).
        const g = giftTaxDue(isListed(state as GameState, a.ticker) ? getHost().refPrice(state, a.ticker) : 0, a.qty, a.priceCents);
        if (g.cents > 0 && !mayoralty(state.config)) need(cash, g.payer === "to" ? a.to : a.from, g.cents);
      }
    }
    if (a.kind === "transfer_bonds") need(bonds, `${a.from}|${a.bond}`, a.units);
    if (c.trigger.kind !== "immediately") continue;
    if (a.kind === "transfer_note") need(cash, a.to, a.priceCents);
    if (a.kind === "transfer_bonds") need(cash, a.to, a.priceCents * a.units);
    if (a.kind === "pay") need(cash, a.from, a.cents);
    if (a.kind === "loan") need(cash, a.lender, a.principalCents);
    if (a.kind === "option") need(cash, a.holder, a.premiumCents);
  }
  for (const s of Object.keys(cash)) {
    const have = state.ledger.cash[s] ?? 0;
    // (the other party reads this too: it names what is due, never the payer's balance)
    if (cash[s]! > 0 && have < cash[s]!) out.push(`${s} has less than the ƒ${(cash[s]! / 100).toFixed(2)} due at signing`);
  }
  for (const k of Object.keys(shares)) {
    const [s, t] = k.split("|") as [SeatId, string];
    const have = freeShares(state, s, t, contractId);
    if (have < shares[k]!) out.push(`${s} has ${have} free ${t} shares; the contract needs ${shares[k]}`);
  }
  for (const k of Object.keys(bonds)) {
    const [s, b] = k.split("|") as [SeatId, string];
    const have = freeBonds(state, s, b, contractId);
    if (have < bonds[k]!) out.push(`${s} has ${have} free units of ${b}; the contract needs ${bonds[k]}`);
  }
  return out;
}

/** Notary-style review: non-blocking warnings (§13.5 "counsel's opinion"). */
export function reviewDraft(state: Rd, d: ContractDraft): string[] {
  const out: string[] = [];
  const hasStanding = d.clauses.some((c) => (STANDING_KINDS as readonly string[]).includes(c.action.kind));
  if (d.expiryQuarter === null && hasStanding) out.push("No expiry: the standing clauses (rent, restrictions, votes) would bind forever.");
  for (const c of d.clauses) {
    if (d.registered && !c.penalty && (ONE_SHOT_KINDS as readonly string[]).includes(c.action.kind) && c.action.kind !== "loan" && c.action.kind !== "option")
      out.push(`Clause ${c.id} has no penalty: a breach can only be recovered in court.`);
    if (c.repeat && (c.trigger.kind === "on_land" || c.trigger.kind === "on_event") && d.expiryQuarter === null)
      out.push(`Clause ${c.id} repeats with no expiry: the obligation is unbounded.`);
    if (c.action.kind === "loan" && c.action.collateral.length === 0) out.push(`Clause ${c.id}: the loan is unsecured.`);
    if (c.action.kind === "transfer_shares" && c.action.priceCents === 0) out.push(`Clause ${c.id} gives shares away: the gift tax applies.`);
    if (c.action.kind === "option" && isListed(state as GameState, c.action.ticker)) {
      const fv = optionFairValueCents(state, c.action) * c.action.qty;
      out.push(`Clause ${c.id}: Black–Scholes fair value ≈ ƒ${(fv / 100).toFixed(2)} against a premium of ƒ${(c.action.premiumCents / 100).toFixed(2)}.`);
    }
  }
  for (const p of d.parties) {
    const owed = partyObligationValue(state, d, p);
    let gets = 0;
    for (const c of d.clauses) if (c.action.kind !== "option" && c.action.kind !== "loan" && (c.action as { to?: string }).to === p) gets += clauseValue(state, c.action) * clauseOccurrences(c);
    if (owed > 0 && gets === 0 && !d.clauses.some((c) => ["rent_share", "rent_waiver", "vote_with", "restrict", "gentleman", "loan", "option"].includes(c.action.kind)))
      out.push(`${p} gives ƒ${(owed / 100).toFixed(2)} and receives nothing the engine can see.`);
  }
  return out;
}

/** What a note is worth to its holder: everything the debtor owes on it now. */
export function noteValue(state: Rd, position: string): Cents {
  const p = state.positions[position];
  if (!p || p.status !== "open") return 0;
  return p.module === "banking" ? owedNow(state, p) : p.principal;
}

export function assetCheck(state: Rd, party: SeatId, a: AssetRef): string | null {
  return cannotDeliver(state, party, a);
}

export { cs };
