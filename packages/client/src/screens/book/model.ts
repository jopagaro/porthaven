/**
 * The Book's facts, read from the engine's view. Everything here is something the view states (deeds, levels,
 * mortgages, construction, policies, balances, holdings, contracts, the agenda) or the engine's own reader of it
 * (assessed value, printed rent, a mortgage's claim, a quote). Nothing here is a rule, a forecast or advice:
 * the actions and their terms are Docket lines, which the pages show as the engine wrote them.
 */
import { BOARD, DEV_LEVELS, printedRent, TRAM_FEES, WARDS, type DocketItem, type GameState, type Position, type SeatId } from "@lien/engine";
import { assessedTotal, assessedValue, charterHolder, chartersSuspended, constructionAt, deedRentLine, mortgageOn, positionClaim, rentCeilingCents, zoningCap } from "@lien/engine/src/modules/property/calc";
import { mayoralty } from "@lien/engine/src/core/edition";
import { midPriceCents } from "@lien/engine/src/modules/bourse/market";
import { casesOf, contractsOf, offersFor } from "@lien/engine/src/modules/contracts/queries";
import { describeMotion } from "@lien/engine/src/modules/politics/docket";
import type { SeatView } from "../../source/types";
import { matchFilter, tableLines } from "../cityhall/facts";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;
export const LEVELS = DEV_LEVELS.map((l) => l.name);
export const levelName = (n: number) => LEVELS[n] ?? `Level ${n}`;

export interface Deed {
  sq: number;
  name: string;
  kind: "street" | "tram" | "utility";
  /** 1-based ward id (streets), 0 otherwise. */
  ward: number;
  level: number;
  mortgaged: boolean;
  /** Scaffolding up: the level it reaches and the cash already paid. */
  build: { target: number; cost: number } | null;
  price: number;
  mortgageValue: number;
  buildSpend: number;
  assessed: number;
  /** Everything owed on its mortgage now (principal + arrears + fees + accrued), when mortgaged. */
  claim: number | null;
  principal: number | null;
  /** The printed rent ladder (streets: Lot, Charter, Terrace … Tower; trams: by lines held). */
  ladder: Array<{ key: string; label: string; cents: number; now: boolean; overCap: boolean; capped?: number }>;
  /** Edition 3: the deed's rent line now (the engine's deedRentLine: the rent, held at the deed's value, and the ward levy in it), or null. */
  rentLine: { text: string; atCeiling: boolean; levyCents: number; levyTicker: string | null } | null;
  /** Fire & Casualty held on it. */
  insured: boolean;
}

export interface WardHolding {
  ward: number;
  name: string;
  streets: number[];
  held: number;
  charter: boolean;
  suspended: boolean;
  cap: number;
}

export interface Debt {
  id: string;
  label: string;
  creditor: string;
  principal: number;
  claim: number;
}

export interface BookFacts {
  me: SeatId;
  st: GameState;
  cash: number;
  grade: string;
  deeds: Deed[];
  wards: WardHolding[];
  assessedTotal: number;
  mortgaged: Deed[];
  building: Deed[];
  debts: Debt[];
  owed: number;
  holdings: Array<{ ticker: string; name: string; qty: number; mid: number }>;
  sharesHeld: number;
  bondsHeld: number;
  offers: number;
  inForce: Array<{ id: string; title: string; parties: string[] }>;
  cases: number;
  agenda: Array<{ id: string; title: string; sponsor: string }>;
  reputation: number | null;
  mayor: string | null;
  policies: Array<{ id: string; kind: string; where: string; premium: number }>;
}

const DEBT_LABEL: Record<string, string> = {
  mortgage: "Mortgage",
  termLoan: "Term loan",
  marginLoan: "Margin loan",
  hmDebt: "The Harbourmaster",
  harbourmaster: "The Harbourmaster",
  mbpRefi: "M.B.P. refinance",
  mbpRefinance: "M.B.P. refinance",
  landTaxArrears: "Land tax arrears",
  judgment: "Court judgment",
  lien: "Lien",
  companyLoan: "Company loan",
};
const POLICY_LABEL: Record<string, string> = {
  fire: "Fire & Casualty",
  rentGuarantee: "Rent Guarantee",
  mutualAid: "Mutual Aid",
  directorsOfficers: "Directors & Officers",
};

export function seatName(st: GameState, me: SeatId, id: string | null | undefined): string {
  if (!id) return "the city";
  if (id === me) return "you";
  const s = st.seats.find((x) => x.id === id);
  if (s) return s.name;
  if (id === "bank" || id === "city" || /^city/.test(id)) return "the city";
  if (/mbp|bank/i.test(id)) return "the Merchant Bank";
  if (/harbour|hm/i.test(id)) return "the Harbourmaster";
  return id;
}

function ladderOf(st: GameState, me: SeatId, sq: number, level: number, mortgaged: boolean, chartered: boolean, ward: number): Deed["ladder"] {
  const s = BOARD[sq]!;
  if (s.kind === "street") {
    const cap = zoningCap(st, ward);
    const rows: Deed["ladder"] = [
      { key: "lot", label: "Lot", cents: printedRent(sq, 0, false), now: !mortgaged && level === 0 && !chartered, overCap: false },
      { key: "charter", label: "Charter", cents: printedRent(sq, 0, true), now: !mortgaged && level === 0 && chartered, overCap: false },
    ];
    for (let l = 1; l <= 4; l++) rows.push({ key: "l" + l, label: levelName(l), cents: printedRent(sq, l as 1 | 2 | 3 | 4, chartered), now: !mortgaged && level === l, overCap: l > cap });
    // edition 3: no landing costs more than the deed's printed value at its level (the engine's rentCeilingCents)
    if (mayoralty(st.config))
      for (const r of rows) {
        const l = r.key === "lot" || r.key === "charter" ? 0 : Number(r.key.slice(1));
        const ceiling = ceilingAt(st, sq, l);
        if (ceiling > 0 && r.cents > ceiling) r.capped = ceiling;
      }
    return rows;
  }
  if (s.kind === "tram") {
    const lines = st.lots.filter((l) => l.owner === me && BOARD[l.square]?.kind === "tram").length;
    return TRAM_FEES.map((c, i) => ({ key: "t" + i, label: `${i + 1} line${i ? "s" : ""}`, cents: c, now: !mortgaged && lines === i + 1, overCap: false }));
  }
  return [];
}

/** The engine's rent ceiling for a street as if it stood at `level` (the deed's printed value at that level). */
export function ceilingAt(st: GameState, sq: number, level: number): number {
  const lots = st.lots.map((l) => (l.square === sq ? { ...l, level } : l));
  try {
    return rentCeilingCents({ ...st, lots } as GameState, sq);
  } catch {
    return 0;
  }
}

/** The deed's rent line (edition 3), from the engine's deedRentLine, or null. */
export function rentLineOf(st: GameState, sq: number): Deed["rentLine"] {
  try {
    const r = deedRentLine(st, sq);
    return r ? { text: r.text, atCeiling: r.atCeiling, levyCents: r.levyCents, levyTicker: r.levyTicker } : null;
  } catch {
    return null;
  }
}

export function readFacts(view: SeatView): BookFacts | null {
  const me = view.seat;
  if (!me) return null;
  const st = stateOf(view);
  const ev = (st.modules as unknown as { events?: { policies?: Array<{ id: string; kind: string; seat: string; square: number | null; ward: number | null; premium: number }> } }).events;
  const myPolicies = (ev?.policies ?? []).filter((p) => p.seat === me);
  const deeds: Deed[] = [];
  for (const l of st.lots) {
    if (l.owner !== me) continue;
    const s = BOARD[l.square]!;
    if (s.kind !== "street" && s.kind !== "tram" && s.kind !== "utility") continue;
    const ward = s.kind === "street" ? s.ward : 0;
    const chartered = ward ? charterHolder(st, ward) === me : false;
    const c = constructionAt(st, l.square);
    const m = l.mortgaged ? mortgageOn(st, l.square) : null;
    deeds.push({
      sq: l.square,
      name: s.name,
      kind: s.kind,
      ward,
      level: l.level,
      mortgaged: l.mortgaged,
      build: c ? { target: c.targetLevel, cost: c.cost } : null,
      price: s.price,
      mortgageValue: s.mortgageValue,
      buildSpend: l.buildSpend,
      assessed: assessedValue(st, l.square),
      claim: m ? positionClaim(st, m) : null,
      principal: m ? m.principal : null,
      ladder: ladderOf(st, me, l.square, l.level, l.mortgaged, chartered, ward),
      rentLine: s.kind === "street" ? rentLineOf(st, l.square) : null,
      insured: myPolicies.some((p) => p.kind === "fire" && p.square === l.square),
    });
  }
  deeds.sort((a, b) => a.sq - b.sq);
  const wards: WardHolding[] = [];
  for (const w of WARDS) {
    const held = w.streets.filter((sq) => st.lots[sq]?.owner === me).length;
    if (!held) continue;
    wards.push({ ward: w.id, name: w.name, streets: [...w.streets], held, charter: charterHolder(st, w.id) === me, suspended: chartersSuspended(st, me), cap: zoningCap(st, w.id) });
  }
  const debts: Debt[] = [];
  for (const p of Object.values(st.positions) as Position[]) {
    if (p.debtor !== me || p.status !== "open" || p.principal <= 0) continue;
    if (p.kind === "short" || p.kind === "court_lien" || p.kind === "margin") continue;
    const sq = p.collateral?.kind === "lot" ? p.collateral.square : null;
    const label = (DEBT_LABEL[p.kind] ?? p.kind) + (sq !== null && p.kind === "mortgage" ? ` · ${BOARD[sq]!.name}` : "");
    debts.push({ id: p.id, label, creditor: seatName(st, me, p.creditor), principal: p.principal, claim: p.module === "property" ? positionClaim(st, p) : p.principal });
  }
  const held = st.shares.holdings[me] ?? {};
  const bourse = (st.modules as unknown as { bourse?: { order?: string[]; companies?: Record<string, { name: string }> } }).bourse;
  const holdings = (bourse?.order ?? Object.keys(held))
    .filter((t) => (held[t] ?? 0) > 0)
    .map((t) => {
      let mid = 0;
      try {
        mid = midPriceCents(st, t);
      } catch {
        mid = 0;
      }
      return { ticker: t, name: bourse?.companies?.[t]?.name ?? t, qty: held[t] ?? 0, mid };
    });
  let bondsHeld = 0;
  const bonds = st.bonds as unknown as { holdings?: Record<string, Record<string, number>> };
  for (const n of Object.values(bonds?.holdings?.[me] ?? {})) bondsHeld += Number(n) || 0;
  let offers = 0;
  let inForce: BookFacts["inForce"] = [];
  let cases = 0;
  try {
    offers = offersFor(st, me).length;
    inForce = contractsOf(st, me, "active").map((c) => ({ id: c.id, title: c.draft.title || "Contract", parties: c.draft.parties.filter((x) => x !== me).map((x) => seatName(st, me, x)) }));
    cases = casesOf(st, me).filter((k) => k.status === "open" || k.status === "appealed").length;
  } catch {
    /* the contracts module may be absent from a redacted view */
  }
  const pol = (st.modules as unknown as { politics?: { agenda?: Array<{ id: string; spec: unknown; sponsor: string | null }>; councillors?: Array<{ id: string; name: string }>; mayor?: string | null; seats?: Record<string, { reputation?: number }> } }).politics;
  const agenda = (pol?.agenda ?? []).map((m) => {
    let title = "A motion";
    try {
      title = describeMotion(st, m.spec as never);
    } catch {
      /* keep the plain title */
    }
    return { id: m.id, title, sponsor: m.sponsor ? seatName(st, me, m.sponsor) : "the city" };
  });
  const mayorC = pol?.mayor ? pol.councillors?.find((c) => c.id === pol.mayor) : null;
  const rep = pol?.seats?.[me]?.reputation;
  const credit = (st.modules as unknown as { banking?: { credit?: Record<string, { rating?: string }> } }).banking?.credit ?? {};
  return {
    me,
    st,
    cash: st.ledger.cash[me] ?? 0,
    grade: credit[me]?.rating ?? "",
    deeds,
    wards,
    assessedTotal: assessedTotal(st, me),
    mortgaged: deeds.filter((d) => d.mortgaged),
    building: deeds.filter((d) => d.build),
    debts,
    owed: debts.reduce((a, d) => a + d.principal, 0),
    holdings,
    sharesHeld: holdings.reduce((a, h) => a + h.qty, 0),
    bondsHeld,
    offers,
    inForce,
    cases,
    agenda,
    reputation: typeof rep === "number" ? rep : null,
    mayor: mayorC ? mayorC.name : null,
    policies: myPolicies.map((p) => ({
      id: p.id,
      kind: POLICY_LABEL[p.kind] ?? p.kind,
      where: p.square !== null ? BOARD[p.square]!.name : p.ward !== null ? WARDS[p.ward - 1]!.name : "your seat",
      premium: p.premium,
    })),
  };
}

// ------------------------------------------------------------------ the Docket lines each page shows

export type Line = DocketItem;
const A = (d: DocketItem) => d.action as unknown as Record<string, unknown>;

/** The Docket lines about one deed: build, demolish, mortgage, redeem, its Fire & Casualty cover. */
export function deedLines(docket: DocketItem[], sq: number, policies: Array<{ id: string; square: number | null }>): DocketItem[] {
  const order = ["property/build", "property/demolish", "property/mortgage", "property/redeem", "events/buyInsurance", "events/cancelInsurance"];
  const pol = new Set(policies.filter((p) => p.square === sq).map((p) => p.id));
  return docket
    .filter((d) => {
      const a = A(d);
      if (/^property\/(build|demolish|mortgage|redeem)$/.test(String(a.type))) return a.square === sq;
      if (a.type === "events/buyInsurance") return a.policy === "fire" && a.target === sq;
      if (a.type === "events/cancelInsurance") return pol.has(String(a.policyId));
      return false;
    })
    .sort((x, y) => order.indexOf(String(A(x).type)) - order.indexOf(String(A(y).type)));
}

/** The Docket's motions for one ward (City Hall's "ward:<n>" filter): what the deed page's key opens the sheet on. */
export const wardMotionLines = (docket: DocketItem[], ward: number) => tableLines(docket, (s) => matchFilter(s, `ward:${ward}`));
export const buildLines = (docket: DocketItem[]) => docket.filter((d) => A(d).type === "property/build");
export const insuranceLines = (docket: DocketItem[]) => docket.filter((d) => /^events\/(buyInsurance|cancelInsurance)$/.test(String(A(d).type)));
export const actionSquare = (d: DocketItem): number | null => (typeof A(d).square === "number" ? (A(d).square as number) : null);

/** A short button word for a line (the full label and the engine's terms go in the preview line). */
export function verb(d: DocketItem): string {
  const t = String(A(d).type);
  if (t === "property/build") return "Build";
  if (t === "property/demolish") return "Demolish";
  if (t === "property/mortgage") return "Mortgage";
  if (t === "property/redeem") return "Redeem";
  if (t === "events/buyInsurance") return "Insure";
  if (t === "events/cancelInsurance") return "Cancel cover";
  return d.label;
}

/** The raw policies of the seat (for matching cancel lines to deeds and wards). */
export function rawPolicies(view: SeatView): Array<{ id: string; kind: string; square: number | null; ward: number | null }> {
  const st = stateOf(view);
  const ev = (st.modules as unknown as { events?: { policies?: Array<{ id: string; kind: string; seat: string; square: number | null; ward: number | null }> } }).events;
  return (ev?.policies ?? []).filter((p) => p.seat === view.seat);
}
