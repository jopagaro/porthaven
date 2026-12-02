/**
 * Chapter V's facts, read from the engine's view. Everything here is something the view states or an engine reader of
 * it computes (a councillor's disposition, the tariff in force, a seat's flags): the client never computes a rule.
 *
 * FACTS ONLY: no pass odds, no "likely to pass", no forecasts, no ranking of motions or councillors. A rival's
 * scandal is shown only once the view carries it (the server seals it below 25); stances are shown only as declared
 * (Motion.stances is public); bribes are the player's own (the view redacts everyone else's).
 */
import { BOARD, WARDS, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { agendaOrder, describeMotion, disposition, mood as moodOf } from "@lien/engine/src/modules/politics/index";
import { baseTariffCents, latestTariffBp, payingHolder, tariffBp, upkeepCents, utilityInfo } from "@lien/engine/src/modules/politics/utilities";
import { UTILITY_IDS, UTILITY_SQUARE } from "@lien/engine/src/modules/politics/util";
import type { Councillor, Motion, MotionResult, MotionSpec, Stance, Trait, Vote } from "@lien/engine/src/modules/politics/state";
import type { UtilityId } from "@lien/engine";
import type { SeatView } from "../../source/types";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
export const roman = (n: number) => ROMAN[n - 1] ?? String(n);

/** The rivals' engraved portraits (docs/art/portraits.js) by AI personality; the player wears the top hat. */
export const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};
export const PLAYER_PORTRAIT = "avatar-topper";

/** First names the engine draws that are women's (an art choice for figures and engravings, not a rule). */
export const FEMALE = new Set(["Beatrix", "Dorothea", "Florence", "Harriet", "Josephine", "Mathilda", "Octavia", "Rosalind", "Temperance", "Winifred"]);

export const TRAIT_NAME: Record<Trait, string> = { reformer: "Reformer", machine: "Machine", populist: "Populist", developer: "Developer", corrupt: "Corrupt" };

export interface SeatFact {
  id: SeatId;
  name: string;
  ink: string;
  me: boolean;
  portrait: string;
  out: boolean;
}

export interface StanceFact {
  seat: SeatId;
  stance: Stance;
}

export interface MotionFact {
  id: string;
  title: string;
  spec: MotionSpec;
  kind: MotionSpec["kind"];
  sponsor: SeatId | null;
  /** Paid at filing (fee plus any queue-jumping bid). */
  bidCents: number;
  tabledQuarter: number;
  /** Declared stances only (the public record), the sponsor's included when declared. */
  declared: StanceFact[];
  /** The player's declared stance, or null when the player has declared none. */
  mine: Stance | null;
  /** The engine's agenda order: heard at the next sitting, or held over. */
  heard: boolean;
  /** Tabled this turn: the order paper publishes it from the next turn (the engine's agenda order). */
  filedThisTurn: boolean;
  /** The player's own bribes on this motion (the view carries only the player's). */
  myBribes: Array<{ councillor: string; side: 1 | -1; cents: number }>;
  editorial: Stance;
}

export interface CouncillorFact {
  id: string;
  name: string;
  traits: Trait[];
  ward: number | null;
  wardName: string | null;
  mayor: boolean;
  vacant: boolean;
  censures: number;
  /** The engine's disposition of this councillor toward the player (−50..+50). */
  disposition: number;
  /** The player holds streets in this councillor's ward. */
  myWard: boolean;
  /** The councillor's recorded votes, newest first. */
  record: Array<{ quarter: number; title: string; vote: Vote; passed: boolean }>;
  challenger: { name: string; traits: Trait[] } | null;
}

export interface UtilityFact {
  id: UtilityId;
  name: string;
  square: number | null;
  operator: string | null;
  built: boolean;
  holder: string | null;
  holderName: string | null;
  mine: boolean;
  /** T in force, bp (10000 = ×1.00). */
  tBp: number;
  /** A passed change and the quarter it takes effect, or null. */
  next: { tBp: number; fromQuarter: number } | null;
  /** Base tariff per unit this quarter, cents. */
  baseCents: number;
  /** The holder's upkeep per quarter, cents (when held by a seat). */
  upkeep: number | null;
  skipUpkeep: boolean;
  skipped: number;
  levyBp: number;
  levyUntil: number;
  freezeUntil: number;
  refileFrom: number;
  municipalised: boolean;
  termStart: number | null;
  outagesThisTerm: number;
  lastOutageQuarter: number | null;
  promisedCapBp: number | null;
  tender: { openedQuarter: number; bids: number } | null;
  /** Motions on the agenda about this utility. */
  motions: string[];
}

export interface StandingFact {
  seat: SeatId;
  reputation: number;
  /** Null when the view seals it (a rival below 25). */
  scandal: number | null;
  flags: Array<{ k: string; v: string }>;
  motionsPassed: number;
}

export interface RivalFact extends SeatFact {
  grade: string;
  standing: StandingFact;
  deeds: Array<{ sq: number; name: string; ward: number | null; level: number; mortgaged: boolean; kind: string }>;
  utilities: string[];
  sponsored: string[];
  stances: Array<{ title: string; stance: Stance }>;
}

export interface EditionFact {
  quarter: number;
  year: number;
  quarterOfYear: number;
  headlines: string[];
  moneySupply: number;
  wardsOnStrike: string[];
  results: ResultFact[];
}

export interface ResultFact {
  quarter: number;
  title: string;
  sponsor: SeatId | null;
  yes: number;
  no: number;
  abstain: number;
  passed: boolean;
  vetoed: boolean;
  reason: string;
}

export interface HallFacts {
  st: GameState;
  me: SeatId | null;
  seats: SeatFact[];
  quarter: number;
  quarterOfYear: number;
  year: number;
  round: number;
  rounds: number;
  mood: number;
  landTaxBp: number;
  mayor: string | null;
  agenda: MotionFact[];
  councillors: CouncillorFact[];
  utilities: UtilityFact[];
  me_: StandingFact | null;
  rivals: RivalFact[];
  editions: EditionFact[];
  results: ResultFact[];
}

type Pol = GameState["modules"]["politics"];

function polOf(st: GameState): Pol | null {
  return (st.modules as { politics?: Pol }).politics ?? null;
}

export function seatFacts(st: GameState, me: SeatId | null): SeatFact[] {
  return st.seats.map((s, k) => ({
    id: s.id,
    name: s.name,
    ink: s.ink,
    me: s.id === me,
    portrait: s.kind === "ai" ? PORTRAIT[st.config.seats[k]?.personality ?? ""] ?? PLAYER_PORTRAIT : PLAYER_PORTRAIT,
    out: s.status !== "active",
  }));
}

export function title(st: GameState, spec: MotionSpec): string {
  try {
    return describeMotion(st, spec);
  } catch {
    return "A motion";
  }
}

function standing(st: GameState, seat: SeatId): StandingFact | null {
  const p = polOf(st);
  const sp = p?.seats?.[seat];
  if (!sp) return null;
  const q = st.clock.quarter;
  const flags: StandingFact["flags"] = [];
  const until = (k: string, u: number) => {
    if (q < u) flags.push({ k, v: `until Q${((u - 1) % 4) + 1} · Year ${Math.floor((u - 1) / 4) + 1}` });
  };
  until("Under investigation", sp.investigatedUntil);
  until("Audited", sp.auditedUntil);
  until("Margin and shorts suspended", sp.marginSuspendedUntil);
  until("Barred from company boards", sp.boardBanUntil);
  until("Ward charters suspended", sp.chartersSuspendedUntil);
  until("Celebrated", sp.celebratedUntil);
  if (sp.frozen) flags.push({ k: "Council influence frozen", v: "in the Gaol" });
  if (sp.noTabling) flags.push({ k: "May not table motions", v: "in force" });
  if (sp.missedPayment) flags.push({ k: "A payment missed", v: "this quarter" });
  const scandal = typeof sp.scandal === "number" ? sp.scandal : null;
  return { seat, reputation: sp.reputation, scandal, flags, motionsPassed: sp.motionsPassed ?? 0 };
}

export function readHall(v: SeatView): HallFacts | null {
  const st = stateOf(v);
  const p = polOf(st);
  if (!p) return null;
  const me = (v.seat as SeatId | null) ?? null;
  const seats = seatFacts(st, me);
  const order = (() => {
    try {
      return agendaOrder(st);
    } catch {
      return { heard: p.agenda, carried: [] as Motion[] };
    }
  })();
  const heard = new Set(order.heard.map((m) => m.id));

  const agenda: MotionFact[] = p.agenda.map((m) => {
    const declared: StanceFact[] = [];
    for (const s of st.seats) {
      const x = m.stances[s.id];
      if (x === undefined || x === null) continue;
      declared.push({ seat: s.id, stance: x });
    }
    const mine = me ? m.stances[me] ?? null : null;
    return {
      id: m.id,
      title: title(st, m.spec),
      spec: m.spec,
      kind: m.spec.kind,
      sponsor: m.sponsor,
      bidCents: m.bidCents,
      tabledQuarter: m.tabledQuarter,
      declared,
      mine: mine === undefined ? null : mine,
      heard: heard.has(m.id),
      filedThisTurn: m.tabledTurn >= (st.turn as { turnNumber: number }).turnNumber,
      myBribes: (m.bribes ?? []).filter((b) => b.seat === me).map((b) => ({ councillor: b.councillor, side: b.side, cents: b.cents })),
      editorial: m.editorial,
    };
  });

  const results: ResultFact[] = [...(p.history ?? [])].reverse().map((r: MotionResult) => ({
    quarter: r.quarter,
    title: title(st, r.spec),
    sponsor: r.sponsor,
    yes: r.yes,
    no: r.no,
    abstain: r.abstain,
    passed: r.passed,
    vetoed: r.vetoed,
    reason: r.reason,
  }));

  const myStreets = new Set<number>();
  if (me) for (const l of st.lots) if (l.owner === me) myStreets.add(l.square);
  const councillors: CouncillorFact[] = p.councillors.map((c: Councillor) => {
    let d = 0;
    try {
      d = me ? disposition(st, c, me) : 0;
    } catch {
      d = 0;
    }
    const ward = c.ward ?? null;
    const record = [...(p.history ?? [])]
      .reverse()
      .filter((r) => r.votes && r.votes[c.id])
      .slice(0, 6)
      .map((r) => ({ quarter: r.quarter, title: title(st, r.spec), vote: r.votes[c.id]!, passed: r.passed && !r.vetoed }));
    const ch = p.challengers?.[c.id];
    return {
      id: c.id,
      name: c.name,
      traits: [...c.traits],
      ward,
      wardName: ward ? WARDS[ward - 1]?.name ?? null : null,
      mayor: p.mayor === c.id,
      vacant: c.vacant,
      censures: c.censures,
      disposition: Math.round(d),
      myWard: ward !== null && (WARDS[ward - 1]?.streets ?? []).some((sq) => myStreets.has(sq)),
      record,
      challenger: ch ? { name: ch.name, traits: [...ch.traits] } : null,
    };
  });

  const nameOf = (id: string | null) => (id === null ? null : id === me ? "You" : st.seats.find((s) => s.id === id)?.name ?? (id === "EXCHEQUER" ? "The City" : id));
  const utilities: UtilityFact[] = UTILITY_IDS.map((id) => {
    const u = p.utilities[id];
    const info = utilityInfo(id);
    let holder: string | null = null;
    try {
      holder = payingHolder(st, id);
    } catch {
      holder = u.holder;
    }
    const safe = <T,>(f: () => T, d: T): T => {
      try {
        return f();
      } catch {
        return d;
      }
    };
    const t = safe(() => tariffBp(st, id), u.tBp);
    const latest = safe(() => latestTariffBp(st, id), t);
    const tender = (p.tenders ?? []).find((x) => x.utility === id);
    return {
      id,
      name: info.name,
      square: UTILITY_SQUARE[id] ?? null,
      operator: info.operator,
      built: u.built,
      holder,
      holderName: nameOf(holder),
      mine: !!me && holder === me,
      tBp: t,
      next: u.nextTBp !== null && u.nextFromQuarter !== null && latest !== t ? { tBp: u.nextTBp, fromQuarter: u.nextFromQuarter } : null,
      baseCents: safe(() => baseTariffCents(st, id), info.baseTariff),
      upkeep: holder && st.seats.some((s) => s.id === holder) ? safe(() => upkeepCents(st, id), null) : null,
      skipUpkeep: u.skipUpkeep,
      skipped: u.skipped,
      levyBp: st.clock.quarter < u.levyUntil ? u.levyBp : 0,
      levyUntil: u.levyUntil,
      freezeUntil: u.freezeUntil,
      refileFrom: u.refileFrom,
      municipalised: u.municipalised,
      termStart: u.termStart,
      outagesThisTerm: u.outagesThisTerm,
      lastOutageQuarter: u.lastOutageQuarter,
      promisedCapBp: u.promisedCapBp,
      tender: tender ? { openedQuarter: tender.openedQuarter, bids: tender.bids?.length ?? 0 } : null,
      motions: agenda.filter((m) => "utility" in m.spec && (m.spec as { utility?: string }).utility === id).map((m) => m.id),
    };
  });

  const credit = (st.modules as { banking?: { credit?: Record<string, { rating?: string }> } }).banking?.credit ?? {};
  const rivals: RivalFact[] = seats
    .filter((s) => !s.me)
    .map((s) => {
      const deeds = st.lots
        .filter((l) => l.owner === s.id)
        .map((l) => {
          const sq = BOARD[l.square]!;
          return { sq: l.square, name: sq.name, ward: "ward" in sq ? (sq as { ward: number }).ward : null, level: l.level, mortgaged: l.mortgaged, kind: sq.kind };
        });
      return {
        ...s,
        grade: credit[s.id]?.rating ?? "",
        standing: standing(st, s.id) ?? { seat: s.id, reputation: 0, scandal: null, flags: [], motionsPassed: 0 },
        deeds,
        utilities: utilities.filter((u) => u.holder === s.id).map((u) => u.name),
        sponsored: agenda.filter((m) => m.sponsor === s.id).map((m) => m.title),
        stances: agenda.flatMap((m) => m.declared.filter((d) => d.seat === s.id).map((d) => ({ title: m.title, stance: d.stance }))),
      };
    });

  const ev = (st.modules as { events?: { editions?: Array<{ quarter: number; year: number; quarterOfYear: number; headlines: string[]; moneySupply: number; wardsOnStrike: number[] }> } }).events;
  const editions: EditionFact[] = [...(ev?.editions ?? [])].reverse().map((e) => ({
    quarter: e.quarter,
    year: e.year,
    quarterOfYear: e.quarterOfYear,
    headlines: [...(e.headlines ?? [])],
    moneySupply: e.moneySupply,
    wardsOnStrike: (e.wardsOnStrike ?? []).map((w) => WARDS[w - 1]?.name ?? `Ward ${w}`),
    results: results.filter((r) => r.quarter === e.quarter),
  }));

  const c = st.clock as { quarter: number; quarterOfYear: number; year: number; round: number; roundsPerQuarter: number };
  return {
    st,
    me,
    seats,
    quarter: c.quarter,
    quarterOfYear: c.quarterOfYear,
    year: c.year,
    round: c.round,
    rounds: c.roundsPerQuarter,
    mood: (() => {
      try {
        return moodOf(st);
      } catch {
        return p.mood;
      }
    })(),
    landTaxBp: p.landTaxBp,
    mayor: p.mayor,
    agenda,
    councillors,
    utilities,
    me_: me ? standing(st, me) : null,
    rivals,
    editions,
    results,
  };
}

// ------------------------------------------------------------------ the Docket, filtered for this chapter

type A = Record<string, unknown> & { type: string };
const act = (d: DocketItem) => d.action as unknown as A;

/** The stance lines for one motion, by stance (+1 support, −1 oppose, 0 neutral). The current stance has no line. */
export function stanceLines(docket: DocketItem[], motion: string): Map<Stance, DocketItem> {
  const out = new Map<Stance, DocketItem>();
  for (const d of docket) {
    const a = act(d);
    if (a.type === "politics/stance" && a.motion === motion) out.set(a.stance as Stance, d);
  }
  return out;
}

/** Docket lines naming a councillor (lobby, donate, campaign, backMayor, bribe). */
export function councillorLines(docket: DocketItem[], councillor: string): DocketItem[] {
  return docket.filter((d) => {
    const a = act(d);
    return /^politics\/(lobby|donate|campaign|backMayor|bribe)$/.test(a.type) && a.councillor === councillor;
  });
}

/**
 * "all", a utility id ("gasLight"), "ward:3", "kind:zoningVariance", "target:s1" (an Investigation of that seat),
 * "square:6" (a Compulsory Purchase of that lot) or "councillor:c4" (a Censure of him). Alternatives join with "|":
 * a rival's dossier opens "target:s1|square:6|square:8".
 */
export type TableFilter = string;

export function matchFilter(spec: MotionSpec, filter: TableFilter): boolean {
  if (!filter || filter === "all") return true;
  if (filter.includes("|")) return filter.split("|").some((f) => matchFilter(spec, f));
  const s = spec as { ward?: number | null; utility?: string; target?: string; square?: number; councillor?: string };
  if (filter.startsWith("ward:")) return s.ward === Number(filter.slice(5));
  if (filter.startsWith("kind:")) return spec.kind === filter.slice(5);
  if (filter.startsWith("target:")) return spec.kind === "investigation" && s.target === filter.slice(7);
  if (filter.startsWith("square:")) return spec.kind === "compulsoryPurchase" && s.square === Number(filter.slice(7));
  if (filter.startsWith("councillor:")) return spec.kind === "censure" && s.councillor === filter.slice(11);
  return s.utility === filter;
}

/** The filter for the motions that name one rival: his Investigation and the Compulsory Purchase of each of his streets. */
export function rivalFilter(rival: string, streets: readonly number[]): TableFilter {
  return [`target:${rival}`, ...streets.map((sq) => `square:${sq}`)].join("|");
}

/** The table lines (one per motion the Docket offers the player). */
export function tableLines(docket: DocketItem[], filter?: (spec: MotionSpec) => boolean): DocketItem[] {
  return docket.filter((d) => {
    const a = act(d);
    return a.type === "politics/table" && (!filter || filter(a.motion as MotionSpec));
  });
}

/** Lines about one utility: upkeep, tender bids, and the table lines whose motion names it. */
export function utilityLines(docket: DocketItem[], utility: UtilityId): DocketItem[] {
  return docket.filter((d) => {
    const a = act(d);
    if ((a.type === "politics/setUpkeep" || a.type === "politics/tenderBid") && a.utility === utility) return true;
    return a.type === "politics/table" && (a.motion as { utility?: string }).utility === utility;
  });
}

export function lineOf(docket: DocketItem[], type: string, pred: (a: A) => boolean = () => true): DocketItem | null {
  return docket.find((d) => act(d).type === type && pred(act(d))) ?? null;
}

/** The kind of motion a table line proposes, for grouping the tabling sheet. */
export const MOTION_GROUP: Record<MotionSpec["kind"], string> = {
  zoningVariance: "Zoning",
  liquorLicense: "Zoning",
  rentControl: "Rents and land",
  landTax: "Rents and land",
  compulsoryPurchase: "Rents and land",
  capitalGains: "Rents and land",
  infrastructure: "Public works",
  rateCase: "Utilities",
  inflationAward: "Utilities",
  rateCut: "Utilities",
  rateFreeze: "Utilities",
  windfallLevy: "Utilities",
  franchiseExtension: "Utilities",
  municipalisation: "Utilities",
  franchiseRenewal: "Utilities",
  franchiseRevocation: "Utilities",
  investigation: "The chamber",
  censure: "The chamber",
  policeBudget: "The chamber",
  publicHoliday: "The chamber",
  noConfidence: "The chamber",
  reliefBill: "Rents and land",
};
export const GROUP_ORDER = ["Zoning", "Rents and land", "Public works", "Utilities", "The chamber"];

/**
 * A Docket hint, kept to the facts. Clauses that explain a formula, state odds or chances, or describe decay are
 * dropped (they belong in the Almanac): "Pass odds now 41%", "+3√(spend/10) disposition", "30% chance he reports you".
 */
export function factHint(hint: string | undefined | null): string {
  if (!hint) return "";
  const parts = hint.split(/;\s+|:\s+|,\s+(?=[a-z0-9])/);
  const keep = parts.filter((p) => !/%|odds|chance|√|×|e\^|decays|disposition|stance ×|vote share|vote point/i.test(p));
  return keep.join("; ").replace(/\s+/g, " ").trim();
}

/** Voters in roll-call order: the ward seats I..VIII, then the at-large seats, the Mayor last. */
export function rollCall<T extends { ward: number | null; mayor: boolean }>(cs: T[]): T[] {
  const ward = cs.filter((c) => c.ward !== null && !c.mayor).sort((a, b) => (a.ward ?? 0) - (b.ward ?? 0));
  const large = cs.filter((c) => c.ward === null && !c.mayor);
  const mayor = cs.filter((c) => c.mayor);
  return [...ward, ...large, ...mayor];
}

export function qLabel(q: number): string {
  return `Q${((q - 1) % 4) + 1} · Year ${Math.floor((q - 1) / 4) + 1}`;
}
