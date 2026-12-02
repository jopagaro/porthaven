/**
 * The Boardroom's facts (Book Chapter III, pp. 25–26): each company's register, its chair, the Chair's desk (the
 * dividend and the company's loan to its Chair), its lever, and the takeover offers in play. Display only: every
 * figure is the view's or the engine's own reader of it (chairOf, chairLoanRoom, chairLoanOf, leverUsed, the offers).
 *
 * FACTS ONLY: who holds what, who chairs, what a lever does (its printed terms), what an offer says. No valuation of an
 * offer, no "should tender", no odds beyond a lever's fixed printed chance.
 */
import { WARDS, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { BLOCK_BP, e3 as e3Of, fullExchange as fullExchangeOf } from "@lien/engine/src/modules/bourse/edition3";
import { chairLoanOf, chairLoanRoom, chairLocked } from "@lien/engine/src/modules/bourse/chair";
import { controllerOf } from "@lien/engine/src/modules/bourse/ops";
import { refCents } from "@lien/engine/src/modules/bourse/market";
import { freeShares } from "@lien/engine/src/modules/bourse/corporate";
import { LEVER_OF, leverUsed } from "@lien/engine/src/modules/politics/levers";
import type { LeverKind, LeverRecord } from "@lien/engine/src/modules/politics/state";
import { describeMotion } from "@lien/engine/src/modules/politics/docket";
import { quarterName, quoteOf, type Quote } from "./facts";

type Any = Record<string, unknown>;

/** The printed terms of each lever (docs/MAYORALTY.md §2.7 as changed by §4.3): what the chair's Docket line says. */
export const LEVER_TERMS: Readonly<Record<LeverKind, { name: string; terms: string }>> = {
  endorse: { name: "Endorse its chair", terms: "+5 with one at-large councillor of the chair's choosing at this quarter-end's election of a Mayor; only a chair who held the Gazette when the quarter began, and only for himself." },
  slant: { name: "Slant a motion", terms: "The Gazette's editorial: ±2 with every councillor on one motion this sitting; never on a Motion of No Confidence." },
  story: { name: "Print a story", terms: "A rival whose scandal is public: his Reputation −5; one story on a man every 4 quarters." },
  deferUpkeep: { name: "Defer upkeep in a ward", terms: "Chance of an outage there at the quarter-end: 30%. If it comes: mood −5, that ward's rents −30% for a round, its strike chance +25 points, the chair's Reputation −3." },
  freeFares: { name: "Free fares", terms: "The trams take no fares this quarter; mood +2; Populist councillors +5 toward the chair." },
  lockOut: { name: "Lock out the men", terms: "Chance they strike: 50%; a struck company earns nothing that quarter; mood −3; Developer councillors +3 toward the chair." },
  settleStrike: { name: "Settle the tenants' strike", terms: "ƒ100 of the company's cash; the strike in its ward ends now; mood +3; the chair's Reputation +2; Populist councillors +5 toward him." },
  underwrite: { name: "Underwrite an Infrastructure Bill", terms: "+2 with every Machine and Developer councillor on the bill. If it carries: the bank earns 2% of the spend next quarter, and Machine councillors +5 toward the chair." },
  crownClub: { name: "Host the Crown Club", terms: "One at-large councillor +7 toward the chair at this quarter-end's election of a Mayor." },
};

export interface OfferFact {
  id: string;
  ticker: string;
  bidder: SeatId;
  bidderName: string;
  /** You made it. */
  mine: boolean;
  priceCents: number;
  /** Shares sought. */
  qty: number;
  escrowCents: number;
  /** It closes at this quarter's end. */
  closesQuarter: number;
  closesName: string;
  /** The price when the offer was made (edition 3), cents, or null. */
  refAtOfferCents: number | null;
  /** Your shares tendered to it (0 when none). */
  yourTender: number;
  /** Your shares free to tender (not pledged, not locked). */
  yourFree: number;
}

export interface BoardFact {
  ticker: string;
  name: string;
  q: Quote;
  outstanding: number;
  /** Shares that make a chair (more than half). */
  chairAt: number;
  /** Shares that make a block (a quarter, edition 3). */
  blockAt: number;
  chair: { seat: SeatId; who: string; qty: number } | null;
  isChair: boolean;
  /** Your shares held as the Chair's loan's security (the engine's chairLocked). */
  securing: number;
  /** The company's cash, cents (its ledger account). */
  cashCents: number;
  /** Its lever(s) (edition 3), in the engine's order; empty otherwise. */
  levers: LeverKind[];
  leverUsed: boolean;
  /** The last lever pulled on this company (public), or null. */
  lastLever: (LeverRecord & { who: string; what: string }) | null;
  /** The Chair's loan you owe it (edition 3), or null. */
  loan: { id: string; principal: number; rateBp: number | null } | null;
  /** What you may borrow from it now, as its Chair (edition 3), or null. */
  room: { room: number; halfSpare: number; shares: number; reason: string } | null;
  offers: OfferFact[];
}

export interface BoardroomFacts {
  e3: boolean;
  fullExchange: boolean;
  quarter: number;
  myTurn: boolean;
  companies: BoardFact[];
  offers: OfferFact[];
}

function nameOf(st: GameState, id: string, me: SeatId): string {
  if (id === me) return "You";
  return st.seats.find((s) => s.id === id)?.name ?? id;
}

function leverWhat(st: GameState, rec: LeverRecord): string {
  const t = rec.target;
  if (t === null || t === undefined) return "";
  switch (rec.lever) {
    case "deferUpkeep":
      return typeof t === "number" ? wardName(t) : String(t);
    case "story":
      return st.seats.find((s) => s.id === t)?.name ?? String(t);
    case "crownClub": {
      const c = (st.modules.politics as unknown as { councillors?: Array<{ id: string; name: string }> }).councillors?.find((x) => x.id === t);
      return c?.name ?? String(t);
    }
    case "slant":
    case "underwrite": {
      const m = (st.modules.politics as unknown as { agenda?: Array<{ id: string; spec: unknown }> }).agenda?.find((x) => x.id === t);
      if (!m) return String(t);
      try {
        return describeMotion(st, m.spec as never);
      } catch {
        return String(t);
      }
    }
    default:
      return String(t);
  }
}

function wardName(w: number): string {
  return WARDS[w - 1]?.name ?? `Ward ${w}`;
}

export function offerFacts(st: GameState, me: SeatId): OfferFact[] {
  const b = st.modules.bourse;
  const out: OfferFact[] = [];
  for (const o of Object.values(b?.offers ?? {})) {
    let free = 0;
    try {
      free = o.bidder === me ? 0 : freeShares(st, me, o.ticker);
    } catch {
      free = 0;
    }
    out.push({
      id: o.id,
      ticker: o.ticker,
      bidder: o.bidder,
      bidderName: nameOf(st, o.bidder, me),
      mine: o.bidder === me,
      priceCents: o.priceCents,
      qty: o.qty,
      escrowCents: o.escrowCents,
      closesQuarter: o.closesQuarter,
      closesName: quarterName(o.closesQuarter),
      refAtOfferCents: typeof o.refAtOfferCents === "number" ? Math.round(o.refAtOfferCents) : null,
      yourTender: o.tenders[me] ?? 0,
      yourFree: free,
    });
  }
  return out.sort((a, z) => a.closesQuarter - z.closesQuarter || a.ticker.localeCompare(z.ticker) || a.id.localeCompare(z.id));
}

export function readBoardroom(st: GameState, me: SeatId): BoardroomFacts | null {
  const b = st.modules.bourse;
  if (!b?.companies) return null;
  const ed3 = e3Of(st);
  const offers = offerFacts(st, me);
  const log = ((st.modules.politics as unknown as { race?: { levers?: { log?: LeverRecord[] } } })?.race?.levers?.log ?? []) as LeverRecord[];
  const companies: BoardFact[] = [];
  for (const t of b.order ?? []) {
    const c = b.companies[t];
    if (!c) continue;
    const q = quoteOf(st, t, me);
    const outstanding = st.shares.outstanding[t] ?? 0;
    let chairSeat: SeatId | null = null;
    try {
      chairSeat = controllerOf(st, t);
    } catch {
      chairSeat = null;
    }
    const chairQty = chairSeat ? st.shares.holdings[chairSeat]?.[t] ?? 0 : 0;
    const levers = ed3 && !c.municipalised ? [...(LEVER_OF[t] ?? [])] : [];
    let used = false;
    try {
      used = levers.length > 0 && leverUsed(st, t);
    } catch {
      used = false;
    }
    const last = [...log].reverse().find((r) => r.ticker === t) ?? null;
    let loan: BoardFact["loan"] = null;
    let room: BoardFact["room"] = null;
    let securing = 0;
    if (ed3) {
      try {
        const p = chairLoanOf(st, me, t);
        if (p && p.principal > 0) loan = { id: p.id, principal: p.principal, rateBp: typeof (p.terms as Any).rateBp === "number" ? ((p.terms as Any).rateBp as number) : null };
        securing = chairLocked(st, me, t);
        if (chairSeat === me) {
          const r = chairLoanRoom(st, me, t);
          room = { room: r.room, halfSpare: r.halfSpare, shares: r.shares, reason: r.reason };
        }
      } catch {
        /* the Chair's loan is edition 3's; nothing to show */
      }
    }
    companies.push({
      ticker: t,
      name: c.name,
      q,
      outstanding,
      chairAt: Math.floor(outstanding / 2) + 1,
      blockAt: Math.ceil((outstanding * BLOCK_BP) / 10000),
      chair: chairSeat ? { seat: chairSeat, who: nameOf(st, chairSeat, me), qty: chairQty } : null,
      isChair: chairSeat === me,
      securing,
      cashCents: st.ledger.cash[t] ?? 0,
      levers,
      leverUsed: used,
      lastLever: last ? { ...last, who: nameOf(st, last.seat, me), what: leverWhat(st, last) } : null,
      loan,
      room,
      offers: offers.filter((o) => o.ticker === t),
    });
  }
  return { e3: ed3, fullExchange: fullExchangeOf(st), quarter: st.clock.quarter, myTurn: st.turn.active === me, companies, offers };
}

/** The motions a Gazette slant may be pulled on (the agenda, less a Motion of No Confidence), with their names. */
export function slantMotions(st: GameState): Array<{ id: string; name: string }> {
  const agenda = (st.modules.politics as unknown as { agenda?: Array<{ id: string; spec: { kind: string } }> }).agenda ?? [];
  return agenda
    .filter((m) => m.spec.kind !== "noConfidence")
    .map((m) => {
      let name = m.id;
      try {
        name = describeMotion(st, m.spec as never);
      } catch {
        /* the id stands in */
      }
      return { id: m.id, name };
    });
}

/**
 * The lever lines for a company: the chair's own Docket lines for it (politics/lever with this ticker), plus the
 * Gazette's slant, which the Docket does not list, as an action the engine judges when it is sent (one per motion and
 * direction, the motion's name in the label).
 */
export function leverLines(docket: DocketItem[], st: GameState, me: SeatId, ticker: string, isChair: boolean): DocketItem[] {
  const out = docket.filter((d) => d.action.type === "politics/lever" && (d.action as unknown as { ticker?: string }).ticker === ticker);
  if (isChair && ticker === "PGZ" && e3Of(st))
    for (const m of slantMotions(st))
      for (const s of [1, -1] as const)
        out.push({
          action: { type: "politics/lever", seat: me, ticker, lever: "slant", motion: m.id, slant: s } as unknown as DocketItem["action"],
          label: `The Gazette ${s > 0 ? "backs" : "opposes"}: ${m.name}`,
          group: "Levers",
          hint: `${s > 0 ? "+2" : "−2"} with every councillor on it at this sitting; the Gazette's one use this quarter`,
        });
  return out;
}

/** The lever a line pulls. */
export const leverOf = (d: DocketItem): LeverKind | null => ((d.action as unknown as { lever?: LeverKind }).lever ?? null);
