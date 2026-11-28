/**
 * Reading facts out of the view and the events for the moment cards. Display only: every amount is the engine's
 * (an event, a Docket line, the state); nothing here computes a rule.
 */
import { youAgree } from "../../source/types";
import { BOARD, WARDS, type Action, type DocketItem, type GameEvent, type GameState, type PendingDecision, type SeatId } from "@lien/engine";
import { ANSWER_TYPES } from "@lien/server/browser";
import { florins } from "../../game/money";
import type { SeatView } from "../../source/types";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;
export const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
/** The board's names use straight apostrophes; the cards print curly ones. */
export const nice = (s: unknown) => String(s ?? "").replace(/'/g, "’");
export const fl = (c: number) => florins(c);
export const flp = (c: number) => florins(c, { pence: "always" });

/** Engraved numeral markup (kit v2's .ll-num inner), from cents: ƒ1,126 · ƒ262.62 · −ƒ320. */
export function numHTML(cents: number): string {
  const s = florins(cents);
  const m = s.match(/^(−?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? `<span class="sgn">${m[1]}</span>` : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
}

export const sqName = (sq: unknown) => nice(BOARD[Number(sq)]?.name ?? `square ${String(sq)}`);
export const wardOf = (sq: number) => {
  const s = BOARD[sq];
  return s && s.kind === "street" ? WARDS[s.ward - 1] ?? null : null;
};

/** The rivals' engraved portraits (docs/art/portraits.js) by AI personality (the board uses the same map). */
const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};

export interface Seats {
  me: SeatId | null;
  name(id: unknown): string;
  /** "You" for the player. */
  who(id: unknown): string;
  ink(id: unknown): string;
  portrait(id: unknown): string;
  index(id: unknown): number;
}

export function seatsOf(v: SeatView): Seats {
  const st = stateOf(v);
  const index = (id: unknown) => st.seats.findIndex((s) => s.id === id);
  const name = (id: unknown) => {
    const k = index(id);
    if (k >= 0) return st.seats[k]!.name;
    if (id === "EXCHEQUER") return "the Exchequer";
    if (id === null || id === undefined) return "the city";
    return String(id);
  };
  return {
    me: v.seat,
    index,
    name,
    who: (id) => (id === v.seat ? "You" : name(id)),
    ink: (id) => st.seats[index(id)]?.ink ?? "#857860",
    portrait: (id) => {
      const k = index(id);
      if (k < 0) return "";
      const s = st.seats[k]!;
      return s.kind === "ai" ? PORTRAIT[st.config.seats[k]?.personality ?? ""] ?? "" : "avatar-topper";
    },
  };
}

/** Seat ids inside the engine's plain words ("paid by s1") read as names. */
export function namesIn(text: string | null | undefined, seats: Seats): string {
  return youAgree(String(text ?? "").replace(/\bs\d+\b/g, (id) => (seats.index(id) >= 0 ? seats.who(id) : id)));
}

const stable = (x: unknown): string =>
  x && typeof x === "object"
    ? Array.isArray(x)
      ? `[${x.map(stable).join(",")}]`
      : `{${Object.keys(x as object)
          .sort()
          .map((k) => `${k}:${stable((x as Record<string, unknown>)[k])}`)
          .join(",")}}`
    : JSON.stringify(x);
export const sameAction = (a: unknown, b: unknown) => stable(a) === stable(b);

/** The Docket line for an action (greyed lines included). */
export function lineFor(v: SeatView, a: Action | null | undefined): DocketItem | undefined {
  if (!a) return undefined;
  return v.docket.find((d) => sameAction(d.action, a));
}

/** The actions in view.answers that answer pending decision `p`. */
export function answersOf(v: SeatView, p: PendingDecision): Action[] {
  const want = ANSWER_TYPES[p.kind];
  const data = p.data as Record<string, unknown>;
  // view.answers lists each decision's answers in turn, so two decisions of one kind repeat each other's lines
  const seen = new Set<string>();
  return v.answers.filter((a) => {
    const k = stable(a);
    if (seen.has(k)) return false;
    seen.add(k);
    if (want ? !want.includes(a.type) : !a.type.startsWith(`${p.module}/`)) return false;
    const au = (a as { auction?: unknown }).auction;
    if (au !== undefined) return au === p.id || au === data.auction;
    return true;
  });
}

/** The pending decisions the player must answer now, each with its answers, in the engine's order. */
export function myDecisions(v: SeatView): Array<{ p: PendingDecision; answers: Action[] }> {
  if (!v.seat) return [];
  const st = stateOf(v);
  const out: Array<{ p: PendingDecision; answers: Action[] }> = [];
  for (const p of st.pending) {
    if (!p.seats.includes(v.seat)) continue;
    const answers = answersOf(v, p);
    if (answers.length) out.push({ p, answers });
  }
  // Answers the partition missed (an unknown kind): one plain card for them.
  const used = new Set(out.flatMap((o) => o.answers.map(stable)));
  const rest = v.answers.filter((a) => !used.has(stable(a)));
  if (rest.length) {
    const p = st.pending.find((x) => x.seats.includes(v.seat!)) ?? { id: "answers", module: "property", kind: "answers", seats: [v.seat], data: {}, createdTurn: 0 };
    out.push({ p: p as PendingDecision, answers: rest });
  }
  return out;
}

export const cashOf = (v: SeatView, seat: SeatId | null = v.seat) => (seat ? stateOf(v).ledger.cash[seat] ?? 0 : 0);

/** "Q3 · Year 2" for an absolute quarter. */
export function quarterName(q: number): string {
  return `Q${((q - 1) % 4) + 1} · Year ${Math.floor((q - 1) / 4) + 1}`;
}

/** A ledger reason ("events:housingSubsidy") in plain words ("Housing subsidy"). */
export function reasonWords(reason: string): string {
  const tail = reason.split(":").pop() ?? reason;
  const w = tail.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

export interface Fact {
  text: string;
  /** Cents in (+) or out (−) of the player's cash, when the fact is a payment. */
  cents?: number;
}

/**
 * What a card did to the player, from the events that followed it in the same batch (the journal postings, a
 * move, a condition, the Gaol). Facts only; stops at the next card or the end of the turn.
 */
export function factsAfter(events: GameEvent[], from: number, v: SeatView, seats: Seats): Fact[] {
  const me = v.seat;
  const out: Fact[] = [];
  for (let i = from + 1; i < events.length; i++) {
    const e = events[i] as unknown as Record<string, unknown> & { type: string };
    if (e.type === "events/cardDrawn" || e.type === "events/tipReceived" || e.type === "core/turnEnded") break;
    if (e.type === "core/journal") {
      const entry = e.entry as { reason: string; postings: Array<{ from: string; to: string; cents: number }> } | undefined;
      if (!entry) continue;
      let d = 0;
      for (const p of entry.postings) {
        if (p.to === me) d += p.cents;
        if (p.from === me) d -= p.cents;
      }
      if (d !== 0) out.push({ text: reasonWords(entry.reason), cents: d });
    } else if (e.type === "core/moved" && e.seat === me) out.push({ text: `You go to ${sqName(e.to)}.` });
    else if (e.type === "events/gaolEntered" && e.seat === me) out.push({ text: "You are taken to the Debtors’ Gaol." });
    else if (e.type === "events/conditionAdded" && e.seat === me) {
      const c = e.condition as { kind?: string } | undefined;
      out.push({ text: `Condition: ${reasonWords(String(c?.kind ?? "noted"))}.` });
    } else if (e.type === "events/tenderOpened") out.push({ text: "A Public Works Tender opens to every seat." });
    else if (e.type === "events/requisitioned" && e.seat === me) out.push({ text: `${sqName(e.square)} is requisitioned by the Ministry.` });
    else if (e.type === "events/taxCharged" && e.seat === me) out.push({ text: `${e.tax === "luxuryLevy" ? "Luxury Levy" : "The Assessor"} charges you.` });
    else if (e.type === "macro/baseRateSet" && typeof e.toBp === "number") out.push({ text: `The Exchequer base rate is now ${((e.toBp as number) / 100).toFixed(2)}%.` });
    else if (e.type === "politics/motionTabled") out.push({ text: "A motion is tabled for the council’s next agenda." });
    else if (e.type === "core/pendingAdded") {
      const p = e.pending as PendingDecision;
      if (me && p.seats.includes(me) && p.kind !== "tender") out.push({ text: "A decision waits on you." });
    }
    void seats;
  }
  return out;
}
