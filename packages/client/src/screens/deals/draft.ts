/**
 * The deal composer's working sheet and the contract draft it makes (the contracts module's DSL, dsl.ts).
 *
 * The composer only lays the terms out; the engine judges them. Every check, fee and tax on the sheet is the engine's
 * own function applied to the view's state (draftIssues, registrationFee, giftTaxDue), and the engine judges the
 * proposal again when it is sent.
 */
import type { SeatId } from "@lien/engine";
import type { AssetRef, Clause, ClauseAction, CollateralPledge, ContractDraft, Governing, LoanSchedule, Penalty, RestrictKind, Trigger } from "@lien/engine/src/modules/contracts/dsl";
import { clauseObligor } from "@lien/engine/src/modules/contracts/dsl";
import { getHost } from "@lien/engine/src/modules/contracts/host";
import { OFFER_LIFETIME_QUARTERS } from "@lien/engine/src/modules/contracts";
import type { ContractRecord } from "@lien/engine/src/modules/contracts/state";
import { draftIssues, giftTaxDue, registrationFee } from "@lien/engine/src/modules/contracts/validate";
import { wholeDealTax } from "@lien/engine/src/modules/contracts/edition3";
import { mayoralty } from "@lien/engine/src/core/edition";
import type { SeatView } from "../../source/types";
import { lapseQuarter, sqName, stateOf, tableOf, type Table } from "./model";

/** Something handed over on signing. */
export type Item =
  | { k: "cash"; cents: number }
  | { k: "deed"; sq: number }
  /** `price`: what the receiver pays per share at execution (0 = none). */
  | { k: "shares"; ticker: string; qty: number; price: number }
  /** Edition 3 (sold on at the Notary): bonds, `price` a bond; a loan note, `price` for the whole note. */
  | { k: "bonds"; bond: string; units: number; price: number }
  | { k: "note"; position: string; price: number };

/** The simple terms the composer offers (each one clause). */
export type Term =
  | { k: "pay"; from: SeatId; to: SeatId; cents: number; when: "at" | "every"; n: number; to_n: number }
  | { k: "rent_share"; owner: SeatId; beneficiary: SeatId; square: number; bp: number }
  | { k: "rent_waiver"; owner: SeatId; beneficiary: SeatId; square: number }
  | { k: "loan"; lender: SeatId; borrower: SeatId; principal: number; rateBp: number; term: number; schedule: LoanSchedule }
  | { k: "restrict"; party: SeatId; beneficiary: SeatId; what: RestrictKind; on: "square" | "ward" | "ticker"; square: number; ward: number; ticker: string }
  | { k: "vote_with"; party: SeatId; other: SeatId }
  /** A clause the composer cannot edit (kept from a countered offer as it was). */
  | { k: "raw"; clause: Clause };

export type TermKind = Term["k"];

export interface Pledge {
  party: SeatId;
  asset: AssetRef;
}

export interface Sheet {
  me: SeatId;
  other: SeatId;
  /** From you to them, on signing. */
  give: Item[];
  /** From them to you, on signing. */
  get: Item[];
  terms: Term[];
  pledges: Pledge[];
  registered: boolean;
  /** The quarter at whose close the contract lapses; null = open-ended. */
  expiry: number | null;
  /** The offer this answers (a counter declines it first). */
  counter: string | null;
  title: string;
  /** The contract's default reading of judgement terms; absent = "exact" (a sheet drafted by the Notary keeps its own). */
  governing?: Governing;
}

export function blankSheet(me: SeatId, other: SeatId): Sheet {
  return { me, other, give: [], get: [], terms: [], pledges: [], registered: true, expiry: null, counter: null, title: "" };
}

const clause = (id: string, trigger: Trigger, action: ClauseAction, penalty: Penalty | null = null): Clause => ({ id, trigger, action, penalty, repeat: false, governing: null });

function itemAction(it: Item, from: SeatId, to: SeatId): ClauseAction | null {
  if (it.k === "cash") return it.cents > 0 ? { kind: "pay", from, to, cents: it.cents } : null;
  if (it.k === "deed") return { kind: "transfer_deed", from, to, square: it.sq };
  if (it.k === "bonds") return it.units > 0 ? { kind: "transfer_bonds", from, to, bond: it.bond, units: it.units, priceCents: it.price } : null;
  if (it.k === "note") return { kind: "transfer_note", from, to, position: it.position, priceCents: it.price };
  return it.qty > 0 ? { kind: "transfer_shares", from, to, ticker: it.ticker, qty: it.qty, priceCents: it.price } : null;
}

function termClause(t: Term, id: string): Clause | null {
  switch (t.k) {
    case "pay":
      if (t.cents <= 0) return null;
      return clause(id, t.when === "at" ? { kind: "at_quarter", n: t.n } : { kind: "every_quarter", from: t.n, to: Math.max(t.n, t.to_n) }, { kind: "pay", from: t.from, to: t.to, cents: t.cents });
    case "rent_share":
      return clause(id, { kind: "immediately" }, { kind: "rent_share", owner: t.owner, beneficiary: t.beneficiary, square: t.square, bp: t.bp });
    case "rent_waiver":
      return clause(id, { kind: "immediately" }, { kind: "rent_waiver", owner: t.owner, beneficiary: t.beneficiary, square: t.square });
    case "loan":
      return clause(id, { kind: "immediately" }, { kind: "loan", lender: t.lender, borrower: t.borrower, principalCents: t.principal, rateBp: t.rateBp, termQuarters: t.term, schedule: t.schedule, collateral: [] });
    case "restrict":
      return clause(id, { kind: "immediately" }, {
        kind: "restrict",
        party: t.party,
        beneficiary: t.beneficiary,
        what: t.what,
        target: t.on === "square" ? { kind: "square", square: t.square } : t.on === "ward" ? { kind: "ward", ward: t.ward } : { kind: "ticker", ticker: t.ticker },
      });
    case "vote_with":
      return clause(id, { kind: "immediately" }, { kind: "vote_with", party: t.party, other: t.other, items: "all" });
    case "raw":
      return { ...(JSON.parse(JSON.stringify(t.clause)) as Clause), id };
  }
}

/** Map from the draft's clause ids to the sheet's rows ("give:0", "term:2"), so the engine's words can name the row. */
export type ClauseMap = Record<string, string>;

/** The sheet as the contract the engine will judge. */
export function toDraft(sh: Sheet, T?: Table): { draft: ContractDraft; map: ClauseMap } {
  const clauses: Clause[] = [];
  const map: ClauseMap = {};
  let n = 0;
  const next = () => `c${++n}`;
  sh.give.forEach((it, i) => {
    const a = itemAction(it, sh.me, sh.other);
    if (!a) return;
    const id = next();
    map[id] = `give:${i}`;
    clauses.push(clause(id, { kind: "immediately" }, a));
  });
  sh.get.forEach((it, i) => {
    const a = itemAction(it, sh.other, sh.me);
    if (!a) return;
    const id = next();
    map[id] = `get:${i}`;
    clauses.push(clause(id, { kind: "immediately" }, a));
  });
  const kept = new Set<string>();
  sh.terms.forEach((t, i) => {
    const id = next();
    const c = termClause(t, id);
    if (!c) return;
    map[id] = `term:${i}`;
    if (t.k === "raw") kept.add(id);
    clauses.push(c);
  });
  const collateral: CollateralPledge[] = sh.pledges.map((p) => ({ party: p.party, asset: p.asset }));
  // Security: a borrower's pledges secure the loan; any other pledge is forfeit if its party breaks a clause it is bound by.
  for (const c of clauses) {
    // a clause the sheet cannot edit stays exactly as it was written
    if (c.penalty || c.action.kind === "gentleman" || kept.has(c.id)) continue;
    const ob = clauseObligor(c.action);
    const idx = collateral.map((p, i) => (p.party === ob ? i : -1)).filter((i) => i >= 0);
    if (!idx.length) continue;
    if (c.action.kind === "loan") c.action.collateral = idx;
    else if (c.action.kind === "pay" || c.action.kind === "transfer_deed" || c.action.kind === "transfer_shares") c.penalty = { kind: "forfeit", collateral: idx };
  }
  const title = sh.title.trim() || autoTitle(sh, T);
  return { draft: { title, parties: [sh.me, sh.other], clauses, collateral, registered: sh.registered, expiryQuarter: sh.expiry, governing: sh.governing ?? "exact" }, map };
}

function autoTitle(sh: Sheet, T?: Table): string {
  const deeds = [...sh.give, ...sh.get].filter((i): i is Extract<Item, { k: "deed" }> => i.k === "deed");
  if (deeds.length === 1) return `Sale of ${sqName(deeds[0]!.sq)}`;
  if (deeds.length > 1) return `Exchange of ${deeds.length} deeds`;
  const loan = sh.terms.find((t) => t.k === "loan");
  if (loan) return "A loan";
  const shares = [...sh.give, ...sh.get].find((i) => i.k === "shares");
  if (shares && shares.k === "shares") return `Sale of ${shares.ticker} shares`;
  return T ? `A deal with ${T.name(sh.other)}` : "A deal";
}

export function isEmpty(sh: Sheet): boolean {
  return !sh.give.length && !sh.get.length && !sh.terms.length;
}

export interface Preview {
  draft: ContractDraft;
  map: ClauseMap;
  /** The engine's registration fee for this draft, paid by the proposer when it takes effect. */
  fee: number | null;
  /** The engine's first objection, in names instead of seat ids, or null. */
  issue: string | null;
  issues: string[];
  /** The gift tax at signing, by sheet row: before edition 3 on each share line (the engine's giftTaxDue at P_ref);
   *  from edition 3 on the whole deal (row "deal", the engine's wholeDealTax), one line for each party that owes it. */
  giftTax: Array<{ row: string; cents: number; payer: SeatId }>;
  /** The quarter at whose close it lapses if unsigned. */
  lapse: number;
}

/** The engine's judgement of the sheet as it stands. */
export function preview(v: SeatView, sh: Sheet, rowName: (row: string) => string = (r) => r): Preview {
  const st = stateOf(v);
  const T = tableOf(v);
  const { draft, map } = toDraft(sh, T);
  let fee: number | null = null;
  try {
    fee = registrationFee(st, draft, sh.me);
  } catch {
    fee = null;
  }
  let issues: string[] = [];
  try {
    issues = draftIssues(st, draft, sh.me, false);
  } catch (e) {
    issues = [e instanceof Error ? e.message : String(e)];
  }
  const word = (s: string) => T.words(s.replace(/\bclause (c\d+)/g, (_m, id: string) => (map[id] ? rowName(map[id]!) : `clause ${id}`)).replace(/collateral\[(\d+)\]/g, (_m, i: string) => `security ${Number(i) + 1}`));
  const giftTax: Preview["giftTax"] = [];
  if (mayoralty(st.config)) {
    // edition 3 taxes the whole deal (what each side gives and receives at signing), not each share line
    try {
      const tax = wholeDealTax(st, draft);
      for (const p of Object.keys(tax)) if (tax[p]! > 0) giftTax.push({ row: "deal", cents: tax[p]!, payer: p as SeatId });
    } catch {
      /* no valuation: no tax shown */
    }
  } else for (const c of draft.clauses) {
    const a = c.action;
    if (a.kind !== "transfer_shares") continue;
    try {
      const g = giftTaxDue(getHost().refPrice(st, a.ticker), a.qty, a.priceCents);
      if (g.cents > 0) giftTax.push({ row: map[c.id] ?? c.id, cents: g.cents, payer: g.payer === "to" ? a.to : a.from });
    } catch {
      /* no price: no tax shown */
    }
  }
  const issue = isEmpty(sh) ? "Put something on the table first." : issues.length ? word(issues[0]!) : null;
  return { draft, map, fee, issue, issues: issues.map(word), giftTax, lapse: st.clock.quarter + OFFER_LIFETIME_QUARTERS };
}

/** A received offer laid out on the sheet from the player's side (to counter it: change the terms and send them back). */
export function sheetFrom(c: ContractRecord, me: SeatId): Sheet {
  const other = c.draft.parties.find((p) => p !== me) ?? c.proposer;
  const sh = blankSheet(me, other);
  sh.registered = c.draft.registered;
  sh.expiry = c.draft.expiryQuarter;
  sh.counter = c.status === "offered" && c.proposer !== me ? c.id : null;
  sh.title = c.draft.title;
  for (const cl of c.draft.clauses) {
    const a = cl.action;
    const t = cl.trigger;
    const now = t.kind === "immediately" && !cl.penalty;
    if (now && a.kind === "pay") (a.from === me ? sh.give : sh.get).push({ k: "cash", cents: a.cents });
    else if (now && a.kind === "transfer_deed") (a.from === me ? sh.give : sh.get).push({ k: "deed", sq: a.square });
    else if (now && a.kind === "transfer_shares") (a.from === me ? sh.give : sh.get).push({ k: "shares", ticker: a.ticker, qty: a.qty, price: a.priceCents });
    else if (now && a.kind === "transfer_bonds") (a.from === me ? sh.give : sh.get).push({ k: "bonds", bond: a.bond, units: a.units, price: a.priceCents });
    else if (now && a.kind === "transfer_note") (a.from === me ? sh.give : sh.get).push({ k: "note", position: a.position, price: a.priceCents });
    else if (a.kind === "pay" && (t.kind === "at_quarter" || t.kind === "every_quarter") && !cl.penalty)
      sh.terms.push({ k: "pay", from: a.from, to: a.to, cents: a.cents, when: t.kind === "at_quarter" ? "at" : "every", n: t.kind === "at_quarter" ? t.n : t.from, to_n: t.kind === "at_quarter" ? t.n : t.to });
    else if (t.kind === "immediately" && a.kind === "rent_share") sh.terms.push({ k: "rent_share", owner: a.owner, beneficiary: a.beneficiary, square: a.square, bp: a.bp });
    else if (t.kind === "immediately" && a.kind === "rent_waiver") sh.terms.push({ k: "rent_waiver", owner: a.owner, beneficiary: a.beneficiary, square: a.square });
    else if (t.kind === "immediately" && a.kind === "loan") sh.terms.push({ k: "loan", lender: a.lender, borrower: a.borrower, principal: a.principalCents, rateBp: a.rateBp, term: a.termQuarters, schedule: a.schedule });
    else if (t.kind === "immediately" && a.kind === "vote_with" && a.items === "all") sh.terms.push({ k: "vote_with", party: a.party, other: a.other });
    else if (t.kind === "immediately" && a.kind === "restrict" && a.target.kind !== "any")
      sh.terms.push({
        k: "restrict",
        party: a.party,
        beneficiary: a.beneficiary,
        what: a.what,
        on: a.target.kind,
        square: a.target.kind === "square" ? a.target.square : 1,
        ward: a.target.kind === "ward" ? a.target.ward : 1,
        ticker: a.target.kind === "ticker" ? a.target.ticker : "",
      });
    else sh.terms.push({ k: "raw", clause: cl });
  }
  sh.pledges = c.draft.collateral.map((p) => ({ party: p.party, asset: p.asset }));
  return sh;
}

/** The lapse quarter of an existing offer (re-exported for the Post and the Book). */
export { lapseQuarter };

/**
 * A contract the Notary drafted, laid out on the real sheet from the player's side, so it can be changed as usual and
 * sent by tube. Whatever changes hands on signing goes to the trays (your side's to "You give", theirs to "… gives");
 * later payments, rent shares and waivers, loans, restrictions and votes become the sheet's terms; the pledges its
 * security. A clause the sheet's own controls cannot write exactly as drafted (another trigger, a penalty or a security
 * the sheet would not give it, a repeat, its own governing) is kept as written, as a fixed clause.
 *
 * The sheet holds two parties: `me`, and the draft's other party. (A draft among more is refused before this, in words.)
 */
export function sheetFromDraft(d: ContractDraft, me: SeatId): Sheet {
  const other = d.parties.find((p) => p !== me) ?? me;
  const sh = blankSheet(me, other);
  sh.registered = d.registered;
  sh.expiry = d.expiryQuarter;
  sh.title = d.title;
  if (d.governing !== "exact") sh.governing = d.governing;
  sh.pledges = d.collateral.map((p) => ({ party: p.party, asset: JSON.parse(JSON.stringify(p.asset)) as AssetRef }));
  const pair = (a: SeatId, b: SeatId) => (a === me && b === other) || (a === other && b === me);
  // the security toDraft gives a clause bound on `ob`: every pledge of that party
  const pledgesOf = (ob: SeatId) => d.collateral.map((p, i) => (p.party === ob ? i : -1)).filter((i) => i >= 0);
  const same = (x: number[], y: number[]) => x.length === y.length && x.every((v, i) => v === y[i]);
  /** The penalty the sheet would write for a payment or transfer bound on `ob` (none, or the forfeit of their pledges). */
  const sheetPenaltyIs = (p: Penalty | null, ob: SeatId) => {
    const idx = pledgesOf(ob);
    if (!idx.length) return p === null;
    return p !== null && p.kind === "forfeit" && same(p.collateral, idx);
  };
  for (const cl of d.clauses) {
    const a = cl.action;
    const t = cl.trigger;
    const plain = !cl.repeat && cl.governing === null;
    const now = plain && t.kind === "immediately";
    const raw = () => sh.terms.push({ k: "raw", clause: JSON.parse(JSON.stringify(cl)) as Clause });
    if (now && a.kind === "pay" && pair(a.from, a.to) && a.cents > 0 && sheetPenaltyIs(cl.penalty, a.from)) (a.from === me ? sh.give : sh.get).push({ k: "cash", cents: a.cents });
    else if (now && a.kind === "transfer_deed" && pair(a.from, a.to) && sheetPenaltyIs(cl.penalty, a.from)) (a.from === me ? sh.give : sh.get).push({ k: "deed", sq: a.square });
    else if (now && a.kind === "transfer_shares" && pair(a.from, a.to) && a.qty > 0 && sheetPenaltyIs(cl.penalty, a.from))
      (a.from === me ? sh.give : sh.get).push({ k: "shares", ticker: a.ticker, qty: a.qty, price: a.priceCents });
    else if (plain && a.kind === "pay" && pair(a.from, a.to) && a.cents > 0 && (t.kind === "at_quarter" || (t.kind === "every_quarter" && t.to >= t.from)) && sheetPenaltyIs(cl.penalty, a.from))
      sh.terms.push({ k: "pay", from: a.from, to: a.to, cents: a.cents, when: t.kind === "at_quarter" ? "at" : "every", n: t.kind === "at_quarter" ? t.n : t.from, to_n: t.kind === "at_quarter" ? t.n : t.to });
    else if (now && !cl.penalty && a.kind === "rent_share" && pair(a.owner, a.beneficiary)) sh.terms.push({ k: "rent_share", owner: a.owner, beneficiary: a.beneficiary, square: a.square, bp: a.bp });
    else if (now && !cl.penalty && a.kind === "rent_waiver" && pair(a.owner, a.beneficiary)) sh.terms.push({ k: "rent_waiver", owner: a.owner, beneficiary: a.beneficiary, square: a.square });
    else if (now && !cl.penalty && a.kind === "loan" && pair(a.lender, a.borrower) && same(a.collateral, pledgesOf(a.borrower)))
      sh.terms.push({ k: "loan", lender: a.lender, borrower: a.borrower, principal: a.principalCents, rateBp: a.rateBp, term: a.termQuarters, schedule: a.schedule });
    else if (now && !cl.penalty && a.kind === "restrict" && pair(a.party, a.beneficiary) && a.target.kind !== "any")
      sh.terms.push({
        k: "restrict",
        party: a.party,
        beneficiary: a.beneficiary,
        what: a.what,
        on: a.target.kind,
        square: a.target.kind === "square" ? a.target.square : 1,
        ward: a.target.kind === "ward" ? a.target.ward : 1,
        ticker: a.target.kind === "ticker" ? a.target.ticker : "",
      });
    else if (now && !cl.penalty && a.kind === "vote_with" && a.items === "all" && pair(a.party, a.other)) sh.terms.push({ k: "vote_with", party: a.party, other: a.other });
    else raw();
  }
  return sh;
}
