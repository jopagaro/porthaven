/**
 * Crisis cards (rules edition 3, docs/MAYORALTY.md §4.2 and §5.3): what each card says, read from the view.
 *
 * A strike, a fire or arson, a riot, an outage, an Investigation, a naming in the Gazette, a Motion of No Confidence
 * or the men out at a company that touches the player opens one card, with up to three answers (the player's own
 * Docket lines, each with its exact terms) and the key that closes it: "Let it run" when the rules act at a deadline
 * if nobody answers, "Close" otherwise. On the player's turn a card sits on its ward or lot (the street card); off
 * the turn, or when it has no place on the board, the Post files it under "Needs your answer".
 *
 * The engine's crisisCards() names the strikes, the disasters, the crime waves, the outages and the Investigations;
 * this file adds the cards it has no reader for (named in the Gazette, the No Confidence notice, the men out) from
 * public facts, and turns each Docket line into a key and its term sentences. A term sentence is the line's own hint,
 * cut into sentences; a pass-odds figure or a formula is dropped (a forecast), a fixed rule chance stays.
 */
import { WARDS, mayoralty, type DocketItem, type GameState, type SeatId } from "@lien/engine";
import { chairOf, crisisCards, describeMotion, exposuresOf, leversState, type CrisisCard } from "@lien/engine/src/modules/politics";
import { DARK_SCANDAL } from "@lien/engine/src/modules/politics/constants";
import { rentPolicyCap } from "@lien/engine/src/modules/events/queries";
import { florins } from "../../game/money";
import type { SeatView } from "../../source/types";
import { PHONE, phoneCall, quarterName, sentence, sqName, wardName, type DarkTool } from "./telephone-model";

const fl = (c: number) => florins(c);
const nice = (s: string) => s.replace(/'/g, "’");
const stateOf = (v: SeatView) => v.state as unknown as GameState;
type A = Record<string, unknown>;
const act = (d: DocketItem) => d.action as unknown as A;

export type CrisisKind = CrisisCard["kind"] | "fire" | "riot" | "noConfidence" | "struck" | "unionised";

export interface CrisisAnswer {
  line: DocketItem;
  /** The key's words: "Concede", "Hire strikebreakers · ƒ150", "Adopt · ƒ50". */
  key: string;
  /** Its exact terms, as sentences. */
  terms: string[];
  /** A telephone line: the key opens the telephone sheet, pre-selected, instead of sending it. */
  phone: { tool: DarkTool; target: number | null } | null;
}

export interface CrisisView {
  id: string;
  kind: CrisisKind;
  title: string;
  /** "Ward III · Old Market" */
  eyebrow: string;
  facts: string[];
  /** "Before the Council sits at the close of Q3 · Year 2", or null. */
  deadline: string | null;
  /** What the rules do then, if nobody answers. */
  atDeadline: string;
  answers: CrisisAnswer[];
  /** The closing key: "Let it run" when the rules act at a deadline, "Close" otherwise. */
  close: "Let it run" | "Close";
  ward: number | null;
  square: number | null;
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const eyebrowOf = (ward: number | null, square: number | null) =>
  ward ? `Ward ${ROMAN[ward - 1] ?? ward} · ${wardName(ward)}${square !== null ? ` · ${sqName(square)}` : ""}` : square !== null ? sqName(square) : "City Hall";

/** A forecast or a formula in a hint (pass odds, pull × disposition): never printed. A fixed rule chance stays. */
const FORECAST = /odds|pull with|disposition|×|e\^|vote share|vote point|decays/i;

/** A hint as term sentences: "50% chance the strike ends; scandal +5, mood −3" → ["Chance the strike ends: 50%.", "Scandal +5, mood −3."] */
export function termSentences(hint: string | null | undefined, drop?: RegExp): string[] {
  if (!hint) return [];
  return hint
    .split(/;\s+|\.\s+(?=[A-Z])/)
    .map((p) => p.trim().replace(/\.$/, ""))
    .filter((p) => p && !FORECAST.test(p) && !(drop && drop.test(p)))
    .map((p) => p.replace(/^(\d+)% chance (.+)$/i, "Chance $2: $1%"))
    .map((p) => sentence(p));
}

/** A Docket line as a card's answer: its key and its terms. */
export function answerOf(v: SeatView, d: DocketItem): CrisisAnswer {
  const a = act(d);
  const cost = typeof d.cost === "number" && d.cost > 0 ? d.cost : 0;
  const withCost = (k: string) => (cost ? `${k} · ${fl(cost)}` : k);
  switch (a.type) {
    case "events/concedeStrike":
      return { line: d, key: "Concede", terms: termSentences(d.hint), phone: null };
    case "events/hireStrikebreakers":
      return { line: d, key: withCost("Hire strikebreakers"), terms: termSentences(d.hint), phone: null };
    case "politics/lever": {
      if (a.lever === "settleStrike") {
        const m = /^(ƒ[\d,]+) from ([A-Z]{3})/.exec(d.hint ?? "");
        return { line: d, key: m ? `Settle · ${m[1]} from ${m[2]}` : "Settle", terms: termSentences(d.hint, /^ƒ[\d,]+ from/), phone: null };
      }
      return { line: d, key: nice(d.label), terms: termSentences(d.hint), phone: null };
    }
    case "politics/adopt":
      return { line: d, key: `Adopt · ${fl(cost)}`, terms: termSentences(d.hint, /^filing fee/i), phone: null };
    case "politics/dark": {
      const tool = a.tool as DarkTool;
      const c = phoneCall(v, tool, { tool, square: tool === "arson" ? (a.target as number) : null, ward: tool === "strike" ? (a.target as number) : null });
      return { line: d, key: `${PHONE[tool].ask} · ${fl(c.cost)}`, terms: [...c.terms, c.chance], phone: { tool, target: (a.target as number | null) ?? null } };
    }
    case "politics/stance":
      return { line: d, key: a.stance === 1 ? "Support it" : a.stance === -1 ? "Oppose it" : "Stay neutral", terms: termSentences(d.hint), phone: null };
    case "politics/table":
      return { line: d, key: withCost("Table it"), terms: [sentence(nice(d.label.replace(/^Table:\s*/, ""))), ...termSentences(d.hint, /^filing fee/i)], phone: null };
    case "property/build":
      return { line: d, key: withCost("Rebuild"), terms: [sentence(nice(d.label)), ...termSentences(d.hint)], phone: null };
    case "events/buyInsurance":
      return { line: d, key: withCost("Insure"), terms: [sentence(nice(d.label)), ...termSentences(d.hint)], phone: null };
    case "politics/setUpkeep":
    case "property/setUpkeep":
      return { line: d, key: a.skip ? "Skip upkeep" : "Resume upkeep", terms: termSentences(d.hint), phone: null };
    default:
      return { line: d, key: withCost(nice(d.label)), terms: termSentences(d.hint), phone: null };
  }
}

function deadlineText(d: CrisisCard["deadline"]): string | null {
  if (!d) return null;
  return d.at === "sitting" ? `Before the Council sits at the close of ${quarterName(d.quarter)}` : `By the close of ${quarterName(d.quarter)}`;
}

const titleFor = (c: CrisisCard, st: GameState): { kind: CrisisKind; title: string } => {
  if (c.kind !== "disaster" || c.title === "The Relief Bill") return { kind: c.kind, title: nice(c.title) };
  // a loss card names its cause: a fire, a riot, a flood
  const crises = (st.modules as unknown as { politics?: { race?: { crises?: { losses?: Array<{ quarter: number; square: number; cause: string }> } } } }).politics?.race?.crises;
  const q = Number(c.id.split(":")[1]);
  const causes = new Set((crises?.losses ?? []).filter((l) => l.quarter === q && (c.square === null || l.square === c.square)).map((l) => l.cause));
  const only = causes.size === 1 ? [...causes][0]! : null;
  const where = c.square !== null ? sqName(c.square) : c.ward ? wardName(c.ward) : "your lots";
  if (only === "riot") return { kind: "riot", title: `Riot at ${where}` };
  if (only === "fire" || only === "explosion") return { kind: "fire", title: `Fire at ${where}` };
  if (only === "flood") return { kind: "disaster", title: `Flood at ${where}` };
  return { kind: c.kind, title: nice(c.title) };
};

function fromEngine(v: SeatView, c: CrisisCard): CrisisView {
  const st = stateOf(v);
  const t = titleFor(c, st);
  const facts = c.facts.map(nice);
  let atDeadline = nice(c.atDeadline);
  if (c.title === "The Relief Bill") {
    // the bill's own wording (§4.2): who pays, who recovers it, and what each outcome does
    atDeadline = "The Council votes on the Relief Bill at the sitting. Carried: mood +3, and Populist and Machine councillors +5 toward its sponsor. Refused: mood −2.";
  }
  return {
    id: c.id,
    kind: t.kind,
    title: t.title,
    eyebrow: eyebrowOf(c.ward, c.square),
    facts,
    deadline: deadlineText(c.deadline),
    atDeadline,
    answers: c.lines.slice(0, 3).map((d) => answerOf(v, d)),
    close: c.deadline || c.motion ? "Let it run" : "Close",
    ward: c.ward,
    square: c.square,
  };
}

/** The cards the engine has no reader for, from public facts. */
function extraCards(v: SeatView, have: CrisisView[]): CrisisView[] {
  const st = stateOf(v);
  const me = v.seat as SeatId;
  const q = st.clock.quarter;
  const out: CrisisView[] = [];
  const pol = (st.modules as unknown as { politics?: { agenda?: Array<{ id: string; sponsor: string | null; spec: { kind: string }; tabledQuarter: number }>; race?: { snapDue?: boolean } } }).politics;
  const stanceLines = (motion: string) =>
    v.docket
      .filter((d) => d.action.type === "politics/stance" && act(d).motion === motion);

  // Named in the Gazette (the public record), when no Investigation card carries it already
  if (!have.some((c) => c.kind === "exposure")) {
    let printed: Array<{ tool: DarkTool; target: number | null; quarter: number; motion: string | null }> = [];
    try {
      printed = exposuresOf(st, me) as typeof printed;
    } catch {
      printed = [];
    }
    const fresh = printed.filter((e) => e.quarter >= q - 1);
    if (fresh.length) {
      const what = (e: (typeof fresh)[number]) =>
        e.tool === "arson" ? `a hired fire${e.target !== null ? ` at ${sqName(e.target)}` : ""}` : e.tool === "strike" ? `stirring the tenants${e.target !== null ? ` of ${wardName(e.target)}` : ""}` : "paying off the police chief";
      const police = v.docket.filter((d) => d.action.type === "politics/dark" && act(d).tool === "police");
      out.push({
        id: `gazette:${fresh.map((e) => `${e.tool}${e.quarter}`).join(",")}`,
        kind: "exposure",
        title: "Named in the Gazette",
        eyebrow: "The Porthaven Gazette",
        // "and an Investigation" only when the printing tabled one or found one pending (none while one has just closed).
        facts: fresh.map((e) => `The Gazette named you for ${what(e)} (${quarterName(e.quarter)}): scandal +${DARK_SCANDAL[e.tool]}${e.motion ? ", and an Investigation" : ""}.`),
        deadline: null,
        atDeadline: "",
        answers: police.slice(0, 1).map((d) => answerOf(v, d)),
        close: "Close",
        ward: null,
        square: null,
      });
    }
  }

  // A Motion of No Confidence before the Council
  for (const m of pol?.agenda ?? []) {
    if (m.spec.kind !== "noConfidence") continue;
    const by = m.sponsor ? (m.sponsor === me ? "you" : nice(st.seats.find((s) => s.id === m.sponsor)?.name ?? m.sponsor)) : "the Council";
    out.push({
      id: `noConfidence:${m.id}`,
      kind: "noConfidence",
      title: nice(describeMotion(st, m.spec as never)),
      eyebrow: "City Hall · the chamber",
      facts: [
        `Tabled by ${by}, ${quarterName(m.tabledQuarter)}.`,
        "It is heard first at the sitting. A tie fails; the Mayor has no casting vote and no veto.",
        "If it carries, the Council elects a Mayor at that sitting: 7 votes of 13 to win.",
      ],
      deadline: `Before the Council sits at the close of ${quarterName(q)}`,
      atDeadline: "The Council votes on the motion at the sitting.",
      answers: stanceLines(m.id).slice(0, 3).map((d) => answerOf(v, d)),
      close: "Let it run",
      ward: null,
      square: null,
    });
  }

  // The men out at a company the player chairs (a lock-out that ended in a strike)
  const struck = (leversState(st) as { struck?: Record<string, number> } | null)?.struck ?? {};
  for (const [ticker, sq] of Object.entries(struck)) {
    if (sq !== q || chairOf(st, ticker) !== me) continue;
    out.push({
      id: `struck:${ticker}:${q}`,
      kind: "struck",
      title: `The men are out at ${ticker}`,
      eyebrow: `${ticker} · the works gate`,
      facts: [`The men at ${ticker} struck after the lock-out.`, `A struck company earns nothing this quarter.`],
      deadline: `Until the close of ${quarterName(q)}`,
      atDeadline: "",
      answers: [],
      close: "Close",
      ward: null,
      square: null,
    });
  }

  // Unionised workers: a ward whose rent policy is held down, where the player holds deeds
  for (const w of WARDS) {
    let cap: string | null = null;
    try {
      cap = rentPolicyCap(st, w.id);
    } catch {
      cap = null;
    }
    if (!cap || !w.streets.some((sq) => st.lots[sq]?.owner === me)) continue;
    out.push({
      id: `unionised:${w.id}:${cap}`,
      kind: "unionised",
      title: `The men of ${wardName(w.id)} have unionised`,
      eyebrow: eyebrowOf(w.id, null),
      facts: [`Rent policy in ${wardName(w.id)} is held at ${cap[0]!.toUpperCase()}${cap.slice(1)} or below while it lasts.`],
      deadline: null,
      atDeadline: "",
      answers: [],
      close: "Close",
      ward: w.id,
      square: null,
    });
  }
  return out;
}

/** Every crisis card that touches the player now (edition 3 only). */
export function crisisViews(v: SeatView | null): CrisisView[] {
  if (!v || !v.seat) return [];
  const st = stateOf(v);
  if (!mayoralty(st.config) || st.status !== "playing") return [];
  let cards: CrisisCard[] = [];
  try {
    cards = crisisCards(st, v.seat as SeatId, v.docket);
  } catch (e) {
    console.error("[crises] the engine's cards", e);
    cards = [];
  }
  const base = cards.map((c) => fromEngine(v, c));
  let extra: CrisisView[] = [];
  try {
    extra = extraCards(v, base);
  } catch (e) {
    console.error("[crises] the extra cards", e);
  }
  return [...base, ...extra];
}

/** The board marker a card sits on (a strike, fire, riot, arson or outage in its ward), or null. */
export function cardForEvent(cards: readonly CrisisView[], ev: { type: string; sq: number; ward: number }): CrisisView | null {
  const ward = ev.ward + 1;
  const pick = (k: CrisisKind[]) => cards.find((c) => k.includes(c.kind) && (c.square === ev.sq || c.ward === ward)) ?? null;
  if (ev.type === "strike") return cards.find((c) => c.kind === "strike" && c.ward === ward) ?? null;
  if (ev.type === "outage") return cards.find((c) => c.kind === "outage" && c.ward === ward) ?? null;
  if (ev.type === "fire" || ev.type === "arson" || ev.type === "riot") return pick(["disaster", "fire", "riot"]);
  return null;
}

/** Whose turn it is not: the player's cards wait in the Post. */
export function offTurn(v: SeatView | null): boolean {
  if (!v || !v.seat) return true;
  return stateOf(v).turn.active !== v.seat;
}

/**
 * The cards the Post files under "Needs your answer": every card off the player's turn; on it, the cards the board
 * cannot show (no marker of theirs is on the map). `onBoard` holds the ids the board is showing on a marker now.
 */
export function postCards(v: SeatView | null, onBoard: ReadonlySet<string>): CrisisView[] {
  const cards = crisisViews(v);
  return offTurn(v) ? cards : cards.filter((c) => !onBoard.has(c.id));
}

/** The ids of the cards the board is showing on a marker now (the board writes it at each view; the Post reads it). */
export const boardCards = new Set<string>();
