/**
 * Deals and the Post, read out of the view: the parties, what each holds, the contracts (offers to and from you, in
 * force, ended), each party's next obligation, the court cases, and the Docket lines that belong to each.
 *
 * Display only. Every amount is the engine's (the state, a Docket line, or the engine's own reader of the state);
 * every greyed reason is the engine's. Nothing here forecasts, ranks or recommends.
 */
import { youAgree } from "../../source/types";
import { BOARD, DEV_LEVELS, WARDS, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { cannotDeliver, freeBonds, freeShares } from "@lien/engine/src/modules/contracts/assets";
import { OFFER_LIFETIME_QUARTERS } from "@lien/engine/src/modules/contracts";
import { noteValue } from "@lien/engine/src/modules/contracts/validate";
import type { Clause, ClauseAction, Condition, ContractDraft, Penalty, Trigger } from "@lien/engine/src/modules/contracts/dsl";
import { clauseObligor } from "@lien/engine/src/modules/contracts/dsl";
import type { ContractRecord, CourtCase, DueObligation } from "@lien/engine/src/modules/contracts/state";
import { florins } from "../../game/money";
import type { SeatView } from "../../source/types";

/* eslint-disable @typescript-eslint/no-explicit-any */
export type Any = any;

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** The board's names use straight apostrophes; paper prints curly ones. */
export const nice = (s: unknown) => String(s ?? "").replace(/'/g, "’");
export const fl = (c: number) => florins(c);
export const sqName = (sq: unknown) => nice(BOARD[Number(sq)]?.name ?? `square ${String(sq)}`);
/** Quarters are absolute (Q1 Y1 = 1). */
export const quarterName = (n: number) => `Q${((n - 1) % 4) + 1} · Year ${Math.floor((n - 1) / 4) + 1}`;
export const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI"];

/** Engraved numeral markup (kit v2's .ll-num inner), from cents. */
export function numHTML(cents: number): string {
  const s = florins(cents);
  const m = s.match(/^(−?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? `<span class="sgn">${m[1]}</span>` : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
}

/** A rival's cash as the HUD shows it: a range, not the figure (PLAYABLE_PLAN §2: rivals' cash bands). */
export function cashBand(cents: number): string {
  const c = cents / 100;
  if (c < 0) return "in debt";
  if (c < 500) return "under ƒ500";
  if (c < 1000) return "ƒ500–1,000";
  const k = Math.floor(c / 1000);
  return `ƒ${k},000–${k + 1},000`;
}

// ------------------------------------------------------------------ the table

/** The rivals' engraved portraits (docs/art/portraits.js) by AI personality (the board and the cards use the same map). */
const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};

export interface Party {
  id: SeatId;
  name: string;
  /** "You" for the player. */
  who: string;
  ink: string;
  portrait: string;
  kind: "human" | "ai";
  active: boolean;
  me: boolean;
}

export interface Table {
  me: SeatId | null;
  all: Party[];
  of(id: unknown): Party | null;
  name(id: unknown): string;
  /** "You" / "you" for the player, else the name. */
  who(id: unknown, lower?: boolean): string;
  /** Seat ids inside the engine's plain words ("s1 lacks ƒ12") read as names. */
  words(text: string | null | undefined): string;
  /** The other seats still at the table. */
  others(): Party[];
}

export function tableOf(v: SeatView): Table {
  const st = stateOf(v);
  const me = (v.seat ?? null) as SeatId | null;
  const all: Party[] = st.seats.map((s, k) => ({
    id: s.id,
    name: s.name,
    who: s.id === me ? "You" : s.name,
    ink: s.ink,
    portrait: s.kind === "ai" ? PORTRAIT[(st.config.seats[k] as Any)?.personality ?? ""] ?? "" : "avatar-topper",
    kind: s.kind,
    active: s.status === "active",
    me: s.id === me,
  }));
  const of = (id: unknown) => all.find((p) => p.id === id) ?? null;
  const name = (id: unknown) => of(id)?.name ?? (id === "EXCHEQUER" ? "the Exchequer" : id == null ? "the city" : String(id));
  const who = (id: unknown, lower = false) => (id === me ? (lower ? "you" : "You") : name(id));
  return {
    me,
    all,
    of,
    name,
    who,
    words: (text) => youAgree(String(text ?? "").replace(/\bs\d+\b/g, (id) => (of(id) ? who(id, true) : id))),
    others: () => all.filter((p) => !p.me && p.active),
  };
}

// ------------------------------------------------------------------ holdings

export interface DeedHolding {
  sq: number;
  name: string;
  ward: number; // 1-based, 0 for trams and utilities
  kind: "street" | "tram" | "utility";
  level: number;
  mortgaged: boolean;
  price: number;
  /** The engine's reason the deed cannot change hands now (cannotDeliver), or null. */
  off: string | null;
}
export interface ShareHolding {
  ticker: string;
  name: string;
  qty: number;
  /** Shares not pledged or encumbered (the engine's freeShares). */
  free: number;
}
export interface BondHolding {
  bond: string;
  issuer: string;
  units: number;
  free: number;
  faceCents: number;
  couponBp: number;
  maturityQuarter: number;
}
/** A loan note the seat holds as creditor (a player's loan won at the table): edition 3 lets it be sold on at the Notary. */
export interface NoteHolding {
  position: string;
  debtor: SeatId;
  /** What is owed on it now (the engine's noteValue). */
  owed: number;
}

export interface Holdings {
  seat: SeatId;
  cash: number;
  deeds: DeedHolding[];
  shares: ShareHolding[];
  bonds: BondHolding[];
  notes: NoteHolding[];
}

export const levelName = (n: number) => DEV_LEVELS[n]?.name ?? `Level ${n}`;

export function holdingsOf(v: SeatView, seat: SeatId): Holdings {
  const st = stateOf(v);
  const deeds: DeedHolding[] = [];
  for (const lot of st.lots) {
    if (!lot || lot.owner !== seat) continue;
    const b = BOARD[lot.square];
    if (!b || !("price" in b)) continue;
    let off: string | null = null;
    try {
      off = cannotDeliver(st, seat, { kind: "deed", square: lot.square });
    } catch {
      off = null;
    }
    deeds.push({
      sq: lot.square,
      name: nice(b.name),
      ward: b.kind === "street" ? (b as Any).ward : 0,
      kind: b.kind === "street" ? "street" : b.kind === "tram" ? "tram" : "utility",
      level: lot.level,
      mortgaged: lot.mortgaged,
      price: (b as Any).price as number,
      off,
    });
  }
  const bourse = (st.modules as Any).bourse as { order?: string[]; companies?: Record<string, { name?: string }> } | undefined;
  const held = st.shares?.holdings?.[seat] ?? {};
  const order = bourse?.order ?? Object.keys(held);
  const shares: ShareHolding[] = order
    .filter((t) => (held[t] ?? 0) > 0)
    .map((t) => {
      let free = held[t] ?? 0;
      try {
        free = freeShares(st, seat, t);
      } catch {
        /* keep the count */
      }
      return { ticker: t, name: bourse?.companies?.[t]?.name ?? t, qty: held[t] ?? 0, free };
    });
  const bonds: BondHolding[] = [];
  for (const [id, units] of Object.entries(st.bonds?.holdings?.[seat] ?? {})) {
    if (!units) continue;
    const iss = st.bonds.issues[id];
    let free = units;
    try {
      free = freeBonds(st, seat, id);
    } catch {
      /* keep the count */
    }
    bonds.push({ bond: id, issuer: String(iss?.issuer ?? ""), units, free, faceCents: iss?.faceCents ?? 0, couponBp: iss?.couponBp ?? 0, maturityQuarter: iss?.maturityQuarter ?? 0 });
  }
  // loan notes the seat holds (open banking positions it is the creditor of; the Bank's refinancing is not a note)
  const notes: NoteHolding[] = [];
  for (const [id, p] of Object.entries((st.positions ?? {}) as Record<string, Any>)) {
    if (!p || p.module !== "banking" || p.status !== "open" || p.creditor !== seat || p.terms?.loan === "mbpRefi") continue;
    let owed = Number(p.principal) || 0;
    try {
      owed = noteValue(st, id);
    } catch {
      /* keep the principal */
    }
    notes.push({ position: id, debtor: p.debtor as SeatId, owed });
  }
  return { seat, cash: st.ledger.cash[seat] ?? 0, deeds, shares, bonds, notes };
}

export function wardName(w: number): string {
  return WARDS[w - 1]?.name ?? `Ward ${w}`;
}

// ------------------------------------------------------------------ contracts

export function contractsIn(v: SeatView): Record<string, ContractRecord> {
  return ((stateOf(v).modules as Any).contracts?.contracts ?? {}) as Record<string, ContractRecord>;
}
export function casesIn(v: SeatView): Record<string, CourtCase> {
  return ((stateOf(v).modules as Any).contracts?.cases ?? {}) as Record<string, CourtCase>;
}
export function contractOf(v: SeatView, id: string): ContractRecord | null {
  return contractsIn(v)[id] ?? null;
}

const numId = (id: string) => Number(id.replace(/\D/g, "")) || 0;

export type Role = "incoming" | "outgoing" | "active" | "ended";
export function roleOf(c: ContractRecord, me: SeatId | null): Role {
  if (c.status === "offered") return me && !c.signatures.includes(me) ? "incoming" : "outgoing";
  if (c.status === "active") return "active";
  return "ended";
}

/** The Docket lines that act on a contract (sign, decline, withdraw, perform, repay, exercise, the papers, a suit). */
export function linesFor(docket: DocketItem[], contract: string): DocketItem[] {
  return docket.filter((d) => (d.action as Any).contract === contract);
}
export function linesForCase(docket: DocketItem[], kase: string): DocketItem[] {
  return docket.filter((d) => (d.action as Any).case === kase);
}
export const lineOf = (lines: DocketItem[], type: string) => lines.find((d) => d.action.type === type);

export interface DealFiles {
  incoming: ContractRecord[];
  outgoing: ContractRecord[];
  active: ContractRecord[];
  ended: ContractRecord[];
}
/** Every contract the player is party to, by role, newest first. */
export function dealFiles(v: SeatView): DealFiles {
  const me = (v.seat ?? null) as SeatId | null;
  const out: DealFiles = { incoming: [], outgoing: [], active: [], ended: [] };
  for (const c of Object.values(contractsIn(v))) {
    if (!me || !c.draft.parties.includes(me)) continue;
    out[roleOf(c, me)].push(c);
  }
  for (const k of Object.keys(out) as Role[]) out[k].sort((a, b) => numId(b.id) - numId(a.id));
  return out;
}

/** The quarter at whose close an unsigned offer lapses (the engine's OFFER_LIFETIME_QUARTERS). */
export const lapseQuarter = (c: ContractRecord) => c.proposedQuarter + OFFER_LIFETIME_QUARTERS;

export const STATUS_WORD: Record<string, string> = {
  offered: "Offered",
  active: "In force",
  completed: "Completed",
  closed: "Closed after a breach",
  rejected: "Declined",
  withdrawn: "Withdrawn",
  void: "Void",
};

// ------------------------------------------------------------------ the words of a contract (facts)

const RIGHTS: Record<string, string> = { no_build: "build on", no_sell: "sell", no_bid: "bid for" };

export function triggerText(t: Trigger, T: Table): string {
  switch (t.kind) {
    case "immediately":
      return "On signing";
    case "at_quarter":
      return `At the close of ${quarterName(t.n)}`;
    case "every_quarter":
      return t.from === t.to ? `At the close of ${quarterName(t.from)}` : `At the close of each quarter, ${quarterName(t.from)} to ${quarterName(t.to)}`;
    case "on_land":
      return `When ${T.who(t.party, true)} land${t.party === T.me ? "" : "s"} on ${sqName(t.square)}`;
    case "on_event":
      return `On ${t.event.replace(/_/g, " ")}${t.party ? ` (${T.who(t.party, true)})` : ""}`;
    case "if":
      return `When ${conditionText(t.condition, T)}`;
  }
}

export function conditionText(c: Condition, T: Table): string {
  switch (c.kind) {
    case "cash":
      return `${T.who(c.party, true)} hold${c.party === T.me ? "" : "s"} ${c.op} ${fl(c.cents)} cash`;
    case "price":
      return `${c.ticker} is ${c.op} ${fl(c.cents)}`;
    case "owns":
      return `${T.who(c.party, true)} own${c.party === T.me ? "" : "s"} ${sqName(c.square)}`;
    case "rating":
      return `${T.who(c.party, true)} ${c.party === T.me ? "are" : "is"} rated ${c.op} ${c.grade}`;
    case "quarter":
      return `the quarter is ${c.op} ${quarterName(c.n)}`;
    case "in_condition":
      return `${T.who(c.party, true)}: ${c.condition.replace(/_/g, " ")}`;
    case "and":
      return c.all.map((x) => conditionText(x, T)).join(" and ");
    case "or":
      return c.any.map((x) => conditionText(x, T)).join(" or ");
    case "not":
      return `not (${conditionText(c.of, T)})`;
  }
}

const s = (who: string) => (who === "You" || who === "you" ? "" : "s");

/** One clause's obligation in plain words, from the player's side ("You pay Mrs. Vell ƒ200"). */
export function actionText(a: ClauseAction, T: Table, html = true): string {
  const b = (x: string) => (html ? `<b>${esc(x)}</b>` : x);
  const W = (id: unknown) => esc(T.who(id));
  const w = (id: unknown) => esc(T.who(id, true));
  switch (a.kind) {
    case "pay":
      return `${W(a.from)} pay${s(T.who(a.from))} ${w(a.to)} ${b(fl(a.cents))}`;
    case "transfer_deed":
      return `${W(a.from)} hand${s(T.who(a.from))} ${b(sqName(a.square))} to ${w(a.to)}`;
    case "transfer_shares":
      return `${W(a.from)} deliver${s(T.who(a.from))} ${b(`${a.qty} ${a.ticker}`)} to ${w(a.to)}${a.priceCents ? `, for ${b(fl(a.priceCents))} a share` : ""}`;
    case "transfer_note":
      return `${W(a.from)} sell${s(T.who(a.from))} ${w(a.to)} the note ${b(a.position)}${a.priceCents ? ` for ${b(fl(a.priceCents))}` : ""}`;
    case "transfer_bonds":
      return `${W(a.from)} sell${s(T.who(a.from))} ${w(a.to)} ${b(`${a.units} × ${a.bond}`)}${a.priceCents ? `, at ${b(fl(a.priceCents))} a bond` : ""}`;
    case "rent_share":
      return `${W(a.owner)} pass${T.who(a.owner) === "You" ? "" : "es"} ${b(`${a.bp / 100}%`)} of the rent on ${b(sqName(a.square))} to ${w(a.beneficiary)}`;
    case "rent_waiver":
      return `${W(a.owner)} waive${s(T.who(a.owner))} the rent ${w(a.beneficiary)} would pay on ${b(sqName(a.square))}`;
    case "loan":
      return `${W(a.lender)} lend${s(T.who(a.lender))} ${w(a.borrower)} ${b(fl(a.principalCents))} at ${b(`${a.rateBp / 100}% a year`)} over ${a.termQuarters} quarters (${a.schedule.replace("_", "-")})${a.collateral.length ? ", secured" : ""}`;
    case "option":
      return `${W(a.writer)} grant${s(T.who(a.writer))} ${w(a.holder)} ${a.exercise === "american" ? "an American" : "a European"} ${a.right} on ${b(`${a.qty} ${a.ticker}`)} at ${b(fl(a.strikeCents))}, expiring ${esc(quarterName(a.expiryQuarter))}${a.premiumCents ? `; premium ${b(fl(a.premiumCents))}` : ""}`;
    case "restrict": {
      const tg = a.target;
      const what = tg.kind === "square" ? sqName(tg.square) : tg.kind === "ward" ? wardName(tg.ward) : tg.kind === "ticker" ? tg.ticker : "anything";
      return `${W(a.party)} may not ${RIGHTS[a.what] ?? a.what} ${b(what)}`;
    }
    case "vote_with":
      return `${W(a.party)} vote${s(T.who(a.party))} as ${w(a.other)} does on ${a.items === "all" ? "every council motion" : a.items === "support" ? "matters of general support" : `motions ${esc(a.items.join(", "))}`}`;
    case "gentleman":
      return `${W(a.party)} undertake${s(T.who(a.party))}: “${esc(a.text)}”`;
  }
}

export function penaltyText(p: Penalty | null): string {
  if (!p) return "";
  if (p.kind === "liquidated_damages") return `On breach: damages of ${fl(p.cents)}.`;
  if (p.kind === "forfeit") return `On breach: the security pledged${p.collateral.length > 1 ? ` (${p.collateral.length} items)` : ""} is forfeit.`;
  const a = p.asset;
  return `On breach: a lien of ${fl(p.cents)} on ${a.kind === "deed" ? sqName(a.square) : `${a.qty} ${a.ticker}`}.`;
}

export const CLAUSE_STATUS: Record<string, string> = {
  waiting: "",
  standing: "in force",
  open: "open",
  due: "due",
  done: "done",
  breached: "broken",
  lapsed: "lapsed",
};

export interface ClauseRow {
  id: string;
  when: string;
  what: string;
  penalty: string;
  status: string;
  obligor: SeatId;
}
export function clauseRows(c: ContractRecord, T: Table): ClauseRow[] {
  return c.draft.clauses.map((cl: Clause) => ({
    id: cl.id,
    when: triggerText(cl.trigger, T),
    what: actionText(cl.action, T),
    penalty: penaltyText(cl.penalty),
    status: c.status === "offered" ? "" : CLAUSE_STATUS[c.clauseState[cl.id]?.status ?? ""] ?? "",
    obligor: clauseObligor(cl.action),
  }));
}

/** The security pledged under a contract, as facts. */
export function pledgeRows(c: ContractRecord | { draft: ContractDraft; escrow?: ContractRecord["escrow"] }, T: Table): string[] {
  return c.draft.collateral.map((p, i) => {
    const a = p.asset;
    const what = a.kind === "cash" ? fl(a.cents) : a.kind === "deed" ? sqName(a.square) : a.kind === "shares" ? `${a.qty} ${a.ticker}` : `${a.units} units of ${a.bond}`;
    const held = (c as ContractRecord).escrow?.find((e) => e.index === i)?.status;
    return `${esc(what)}, pledged by ${esc(T.who(p.party, true))}${held ? ` (${held})` : ""}`;
  });
}

export function dueText(d: DueObligation, T: Table): string {
  const w = d.what;
  const to = esc(T.who(d.beneficiary, true));
  if (w.kind === "pay") return `pay ${to} <b>${fl(w.cents)}</b>`;
  if (w.kind === "deed") return `hand <b>${sqName(w.square)}</b> to ${to}`;
  return `deliver <b>${w.qty} ${esc(w.ticker)}</b> to ${to}${w.priceCents ? ` for ${fl(w.priceCents * w.qty)}` : ""}`;
}

export interface Obligation {
  party: SeatId;
  /** The obligation in words (HTML). */
  text: string;
  /** "Due now", "At the close of Q3 · Year 1", "Standing", ... */
  when: string;
  due: DueObligation | null;
  /** The player's Docket line that performs it (greyed lines included). */
  line: DocketItem | null;
}

function scheduled(t: Trigger, q: number): number | null {
  if (t.kind === "at_quarter") return t.n;
  if (t.kind === "every_quarter") return t.to < q ? null : Math.max(t.from, q);
  return null;
}

/**
 * Each party's next obligation under a contract in force, as the contract states it: an open handshake obligation
 * (due now), else the earliest scheduled clause it is bound by, else a standing clause, else an open loan.
 */
export function nextObligations(v: SeatView, c: ContractRecord, docket: DocketItem[]): Obligation[] {
  const T = tableOf(v);
  const q = stateOf(v).clock.quarter;
  const out: Obligation[] = [];
  for (const party of c.draft.parties) {
    const due = c.dues.find((d) => d.status === "open" && d.obligor === party);
    if (due) {
      const line = docket.find((d) => d.action.type === "contracts/perform" && (d.action as Any).contract === c.id && (d.action as Any).due === due.id) ?? null;
      out.push({ party, text: dueText(due, T), when: "Due now", due, line });
      continue;
    }
    let best: { n: number; cl: Clause } | null = null;
    let standing: Clause | null = null;
    let loan: Clause | null = null;
    let other: Clause | null = null;
    for (const cl of c.draft.clauses) {
      if (clauseObligor(cl.action) !== party) continue;
      const rt = c.clauseState[cl.id];
      const stt = rt?.status ?? "waiting";
      if (stt === "standing") standing ??= cl;
      else if (stt === "open" && cl.action.kind === "loan") loan ??= cl;
      else if (stt === "waiting" || (stt === "done" && cl.trigger.kind === "every_quarter")) {
        const n = scheduled(cl.trigger, q);
        if (n !== null && (stt === "waiting" || n > (rt?.lastFiredQuarter ?? 0))) {
          if (!best || n < best.n) best = { n, cl };
        } else if (stt === "waiting" && cl.trigger.kind !== "at_quarter" && cl.trigger.kind !== "every_quarter") other ??= cl;
      }
    }
    if (best) out.push({ party, text: actionText(best.cl.action, T), when: `At the close of ${quarterName(best.n)}`, due: null, line: null });
    else if (loan) {
      const pos = c.clauseState[loan.id]?.position;
      const p = pos ? stateOf(v).positions[pos] : null;
      const a = loan.action as Extract<ClauseAction, { kind: "loan" }>;
      const W = T.who(a.borrower);
      const text = `${esc(W)} repay${W === "You" ? "" : "s"} ${esc(T.who(a.lender, true))} ${fl(a.principalCents)} at ${a.rateBp / 100}% a year over ${a.termQuarters} quarters (${a.schedule.replace("_", "-")})${p ? `; balance <b>${fl(p.principal)}</b>` : ""}`;
      out.push({ party, text, when: "Loan instalments at each quarter's close", due: null, line: null });
    } else if (standing) out.push({ party, text: actionText(standing.action, T), when: "Standing", due: null, line: null });
    else if (other) out.push({ party, text: actionText(other.action, T), when: triggerText(other.trigger, T), due: null, line: null });
    else out.push({ party, text: "Nothing outstanding", when: "", due: null, line: null });
  }
  return out;
}

/** The registered / handshake fact a contract carries (the engine's terms, in words). */
export function standingFact(c: { draft: ContractDraft; registrationFeeCents?: number; status?: string }): string {
  if (c.draft.registered) {
    const fee = c.registrationFeeCents ?? 0;
    return `Registered at the Bureau of Deeds: public, escrowed and enforced by the Bureau.${c.status && c.status !== "offered" && fee ? ` Registration fee paid: ${fl(fee)}.` : ""}`;
  }
  return "A handshake: not registered, no fee. Nothing in it is automatic: each payment and transfer is made by its payer, on their own turn.";
}

/** The other party (or parties) of a contract, from the player's side. */
export function counterparties(c: ContractRecord, me: SeatId | null): SeatId[] {
  return c.draft.parties.filter((p) => p !== me);
}

// ------------------------------------------------------------------ court cases

export function casesFor(v: SeatView): CourtCase[] {
  const me = v.seat;
  return Object.values(casesIn(v))
    .filter((k) => k.plaintiff === me || k.defendant === me)
    .sort((a, b) => numId(b.id) - numId(a.id));
}

/** The cases still before the court for this seat, or with a Docket line for it (an appeal after judgment). */
export function liveCases(v: SeatView): CourtCase[] {
  return casesFor(v).filter((k) => k.status === "open" || k.status === "judged" || k.status === "appealed" || linesForCase(v.docket, k.id).length > 0);
}
export const CASE_WORD: Record<string, string> = { open: "before the court", settled: "settled", judged: "judged", dismissed: "dismissed", withdrawn: "withdrawn", appealed: "on appeal", closed: "closed" };

// ------------------------------------------------------------------ the post

export type PostItem = NonNullable<SeatView["post"]>["items"][number];
export function postItems(v: SeatView): PostItem[] {
  return [...(v.post?.items ?? [])].reverse();
}

/** A letter's facts, read from the event it was filed from: the amounts, the parties, the square. */
export function eventFacts(e: Any, T: Table): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const label = (k: string) =>
    k
      .replace(/Cents$/, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/^./, (c) => c.toUpperCase());
  const walk = (o: Any, depth: number) => {
    if (!o || typeof o !== "object" || depth > 2) return;
    for (const [k, val] of Object.entries(o)) {
      if (k === "type" || k === "id" || k === "pending" && depth > 0) continue;
      if (typeof val === "number" && /Cents$/.test(k)) out.push([label(k), fl(val)]);
      else if (k === "square" && typeof val === "number") out.push(["Square", sqName(val)]);
      else if (typeof val === "string" && /^s\d+$/.test(val) && T.of(val)) out.push([label(k), T.who(val)]);
      else if ((k === "hearingQuarter" || k === "quarter" || k === "dueQuarter") && typeof val === "number") out.push([label(k), quarterName(val)]);
      else if (typeof val === "string" && ["name", "detail", "outcome", "kind", "reason", "ticker", "contract", "case"].includes(k)) out.push([label(k), nice(val)]);
      else if (val && typeof val === "object" && !Array.isArray(val)) walk(val, depth + 1);
    }
  };
  walk(e, 0);
  return out.slice(0, 8);
}
