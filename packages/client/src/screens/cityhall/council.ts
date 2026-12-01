/**
 * The council chamber scene (docs/ui/council.html made real): the sitting at the close of the quarter, played from the
 * engine's own council events. The thirteen are the engine's councillors (names, wards, traits, the Mayor), placed in
 * the mock-up's thirteen desks; each motion is read from the order paper (the engine's describeMotion), the public
 * record of declared stances is laid beside it, the division is called in roll-call order with each councillor's real
 * vote (MotionResult.votes), the tally runs, the outcome is stamped, and the clerk's minute lists what the engine did
 * next (the events that followed the vote).
 *
 * FACTS ONLY: no pass odds, no "likely aye", no Bourse odds bar, no "your side won". Gone from the mock-up: the
 * reviewer chip, the fresh draw, the human-element working, and the Bourse wire's priced-in odds.
 */
import type { GameEvent, GameState, SeatId } from "@lien/engine";
import { BOARD, WARDS } from "@lien/engine";
import type { MayorElectionRecord, MotionResult, MotionSpec, Stance, Vote } from "@lien/engine/src/modules/politics/state";
import { mayoralty } from "@lien/engine/src/core/edition";
import { mayorBallot } from "@lien/engine/src/modules/politics/index";
import { florins } from "../../game/money";
import { instantMotion } from "../../game/motion";
import type { PanelDesk } from "../../game/kit";
import { FEMALE, qLabel, readHall, rollCall, stateOf, title, TRAIT_NAME, type CouncillorFact } from "./facts";
import { esc } from "./pages";
import { createChamber } from "./chamber-art.js";
import type { SeatView } from "../../source/types";
import "./council.css";

type Ev = { type: string; [k: string]: unknown };

export interface SittingMotion {
  id: string;
  title: string;
  spec: MotionSpec;
  sponsor: SeatId | null;
  sponsorName: string;
  sponsorInk: string | null;
  votes: Record<string, Vote>;
  yes: number;
  no: number;
  abstain: number;
  passed: boolean;
  vetoed: boolean;
  reason: string;
  declared: Array<{ name: string; ink: string; stance: Stance; me: boolean }>;
  /** What the engine did after the vote, in plain words (its events). */
  minutes: string[];
  /** The player sponsored it, declared on it, or it names the player's holdings. */
  partyTo: boolean;
}

export interface Sitting {
  label: string;
  quarter: number;
  councillors: CouncillorFact[];
  motions: SittingMotion[];
  /** Election night (rules edition 3): the Mayor election at this sitting, or null. */
  election?: ElectionNight | null;
}

/** One ward race at a fourth quarter's sitting (politics/electionResult). */
export interface WardRace {
  councillor: string;
  seat: string;
  incumbent: string;
  won: boolean;
  newName: string;
  /** The incumbent's share of the vote, as the engine returned it (%). */
  sharePct: number;
  /** The seat that named the winning challenger (Ward Charter), when he took the seat. */
  namedBy: string | null;
}

/** Election night (docs/MAYORALTY.md §5.4): the wards, the ballot, the vote, the return. Facts of the event only. */
export interface ElectionNight {
  kind: "regular" | "snap" | "vacancy";
  label: string;
  wards: WardRace[];
  candidates: Array<{ seat: SeatId; name: string; ink: string; me: boolean }>;
  notStanding: Array<{ name: string; reasons: string[] }>;
  council: { id: string | null; name: string };
  seatsToWin: number;
  seats: number;
  bar: number;
  mood: number;
  /** Each sitting councillor's vote, in roll-call order. */
  ballot: Array<{ councillor: string; name: string; seat: string; vote: string; label: string; ink: string | null }>;
  tally: Array<{ name: string; ink: string | null; votes: number; me: boolean }>;
  councilVotes: number;
  winner: SeatId | null;
  winnerName: string | null;
  result: "elected" | "kept";
  /** The clerk's return, in words. */
  returnLine: string;
  /** The thirteen as they sit for the vote (after the ward races). */
  councillors: CouncillorFact[];
}


/** Does the motion touch the player? Facts of the view: sponsor, a declared stance, or the player's holdings named. */
export function isPartyTo(st: GameState, me: SeatId | null, spec: MotionSpec, sponsor: SeatId | null, stances: Partial<Record<string, Stance>>): boolean {
  if (!me) return false;
  if (sponsor === me || stances[me] !== undefined) return true;
  const s = spec as { utility?: string; ward?: number | null; square?: number; target?: string };
  if (s.target === me) return true;
  if (typeof s.square === "number" && st.lots[s.square]?.owner === me) return true;
  if (typeof s.ward === "number" && (WARDS[s.ward - 1]?.streets ?? []).some((sq) => st.lots[sq]?.owner === me)) return true;
  if (s.utility) {
    const u = (st.modules as { politics?: { utilities?: Record<string, { holder?: string | null }> } }).politics?.utilities?.[s.utility];
    if (u?.holder === me) return true;
  }
  return false;
}

/** The clerk's minute for one event that followed a vote, or null to leave it out. */
export function minuteOf(e: Ev, st: GameState, me: SeatId | null): string | null {
  const nm = (id: unknown) => (id === me ? "You" : st.seats.find((s) => s.id === id)?.name ?? (id === "EXCHEQUER" ? "The City" : String(id ?? "The City")));
  const util = (id: unknown) => ({ waterworks: "Porthaven Waterworks", gasLight: "Gas & Light Co.", telephone: "Telephone Exchange", power: "Power Station" })[String(id)] ?? String(id);
  const T = (bp: unknown) => "×" + (Number(bp) / 10000).toFixed(2);
  switch (e.type) {
    case "politics/tariffChanged":
      return `${util(e.utility)} tariff ${T(e.fromBp)} → ${T(e.toBp)} from ${qLabel(Number(e.fromQuarter))}.`;
    case "politics/moodChanged":
      return `Public mood ${Number(e.delta) >= 0 ? "+" : "−"}${Math.abs(Number(e.delta))}, now ${e.mood}.`;
    case "politics/projectBuilt":
      return `Public works: ${florins(Number(e.spendCents))} spent${e.ward ? ` in ${WARDS[Number(e.ward) - 1]?.name ?? "the ward"}` : ""}.`;
    case "politics/compulsoryPurchase":
      return `${BOARD[Number(e.square)]?.name ?? "A street"} bought from ${nm(e.owner)} for ${florins(Number(e.priceCents))}.`;
    case "politics/compulsoryPurchaseStayed":
      return `Compulsory purchase stayed: ${String(e.why)}.`;
    case "politics/municipalised":
      return `${String(e.ticker)} taken into public ownership at ${florins(Number(e.priceCents))} a share.`;
    case "politics/franchiseRevoked":
      return `${util(e.utility)} franchise revoked from ${nm(e.holder)}; compensation ${florins(Number(e.compensationCents))}.`;
    case "politics/revocationStayed":
      return `Revocation stayed: ${String(e.why)}.`;
    case "politics/franchiseRenewed":
      return `${util(e.utility)} franchise renewed to ${nm(e.holder)}.`;
    case "politics/tenderOpened":
      return `${util(e.utility)} franchise put out to tender.`;
    case "politics/investigationOpened":
      return `Investigation opened into ${nm(e.seat)}.`;
    case "politics/investigationClosed":
      return `Investigation of ${nm(e.seat)} closed: ${e.cleared ? "cleared" : "referred for audit"}.`;
    case "politics/audited":
      return `${nm(e.seat)} audited: fined ${florins(Number(e.fineCents))}.`;
    case "politics/censured":
      return `Councillor censured (${e.times === 1 ? "once" : `${e.times} times`}).`;
    case "politics/riot":
      return `Riot${e.ward ? ` in ${WARDS[Number(e.ward) - 1]?.name ?? "the ward"}` : ""}: ${e.buildingsDamaged} buildings damaged.`;
    default:
      return null;
  }
}

/**
 * The sitting in a batch: every politics/vote (in order), with the events that followed each up to the next vote or
 * the next quarter step. `before` is the view applied before the batch (the agenda with its stances still on it).
 */
export function sittingFrom(events: GameEvent[], before: SeatView | null, after: SeatView, me: SeatId | null): Sitting | null {
  const evs = events as unknown as Ev[];
  const idx = evs.map((e, i) => (e.type === "politics/vote" ? i : -1)).filter((i) => i >= 0);
  const election = electionFrom(events, before, after, me);
  if (!idx.length && !election) return null;
  const pre = before ? stateOf(before) : stateOf(after);
  const post = stateOf(after);
  const hall = readHall(before ?? after) ?? readHall(after);
  const agenda = ((pre.modules as { politics?: { agenda?: Array<{ id: string; stances: Partial<Record<string, Stance>> }> } }).politics?.agenda ?? []) as Array<{ id: string; stances: Partial<Record<string, Stance>> }>;
  const motions: SittingMotion[] = idx.map((i, k) => {
    const r = (evs[i]!.result ?? {}) as MotionResult;
    const end = (() => {
      for (let j = i + 1; j < evs.length; j++) if (evs[j]!.type === "politics/vote" || evs[j]!.type === "core/quarterStep" || evs[j]!.type === "core/quarterEnded") return j;
      return evs.length;
    })();
    void k;
    const stances = agenda.find((m) => m.id === r.id)?.stances ?? {};
    const declared = pre.seats
      .filter((s) => stances[s.id] !== undefined)
      .map((s) => ({ name: s.id === me ? "You" : s.name, ink: s.ink, stance: stances[s.id] as Stance, me: s.id === me }));
    const sp = r.sponsor ? pre.seats.find((s) => s.id === r.sponsor) : null;
    return {
      id: r.id,
      title: title(post, r.spec),
      spec: r.spec,
      sponsor: r.sponsor,
      sponsorName: r.sponsor ? (r.sponsor === me ? "You" : sp?.name ?? r.sponsor) : "the City",
      sponsorInk: sp?.ink ?? null,
      votes: r.votes ?? {},
      yes: r.yes,
      no: r.no,
      abstain: r.abstain,
      passed: !!r.passed,
      vetoed: !!r.vetoed,
      reason: String(r.reason ?? ""),
      declared,
      minutes: [
        ...evs.slice(i + 1, end).map((e) => minuteOf(e, post, me)).filter((x): x is string => !!x),
        ...(r.spec?.kind === "noConfidence" && r.passed && !r.vetoed ? ["The Council elects a Mayor at this sitting: 7 votes of 13 to win."] : []),
      ],
      partyTo: isPartyTo(pre, me, r.spec, r.sponsor, stances),
    };
  });
  const q = pre.clock.quarter;
  return { label: `Sitting of Q${pre.clock.quarterOfYear}, Year ${pre.clock.year}`, quarter: q, councillors: hall?.councillors ?? [], motions, election };
}

/**
 * Election night from a batch (rules edition 3): the politics/mayorElection event (not an acclamation), the ward races
 * before it, and the names of the view after it. Never a score: the event's per-seat scores are not read here.
 */
export function electionFrom(events: GameEvent[], before: SeatView | null, after: SeatView, me: SeatId | null): ElectionNight | null {
  const post = stateOf(after);
  if (!mayoralty(post.config)) return null;
  const evs = events as unknown as Ev[];
  const k = evs.findIndex((e) => e.type === "politics/mayorElection" && (e.election as { kind?: string } | undefined)?.kind !== "acclamation");
  if (k < 0) return null;
  const rec = evs[k]!.election as MayorElectionRecord;
  const pre = before ? stateOf(before) : post;
  const nm = (id: unknown) => (id === me && me ? "You" : post.seats.find((s) => s.id === id)?.name ?? String(id));
  const inkOf = (id: unknown) => post.seats.find((s) => s.id === id)?.ink ?? null;
  type C = { id: string; name: string; ward: number | null; vacant?: boolean };
  const preC = ((pre.modules.politics?.councillors ?? []) as C[]);
  const postC = ((post.modules.politics?.councillors ?? []) as C[]);
  const seatOf = (id: string) => {
    const c = postC.find((x) => x.id === id) ?? preC.find((x) => x.id === id);
    return c?.ward ? `Ward ${roman(c.ward)} · ${WARDS[c.ward - 1]?.name ?? ""}` : "At large";
  };
  const wards: WardRace[] = [];
  for (let i = 0; i < k; i++) {
    const e = evs[i]!;
    if (e.type !== "politics/electionResult") continue;
    const id = String(e.councillor);
    const inc = preC.find((x) => x.id === id)?.name ?? String(e.newCouncillor ?? id);
    const nomEv = evs.slice(i + 1, k).find((x) => x.type === "politics/nomineeElected" && x.councillor === id);
    wards.push({ councillor: id, seat: seatOf(id), incumbent: inc, won: !!e.incumbentWon, newName: String(e.newCouncillor ?? inc), sharePct: Math.round(Number(e.incumbentShareBp) / 100), namedBy: nomEv ? nm(nomEv.seat) : null });
  }
  const standing = new Set(Object.keys(rec.votes));
  const candidates = post.seats.filter((s) => standing.has(s.id)).map((s) => ({ seat: s.id, name: nm(s.id), ink: s.ink, me: s.id === me }));
  let notStanding: ElectionNight["notStanding"] = [];
  try {
    notStanding = mayorBallot(pre)
      .filter((b) => !b.standing && !standing.has(b.seat) && b.reasons[0] !== "bankrupt")
      .map((b) => ({ name: nm(b.seat), reasons: b.reasons }));
  } catch {
    notStanding = [];
  }
  const npcName = rec.councilCandidate ? postC.find((c) => c.id === rec.councilCandidate)?.name ?? null : null;
  const councilLabel = npcName ? `the Council’s candidate, ${npcName}` : "the Council’s candidate";
  const order = rollCall(
    postC
      .filter((c) => rec.ballot[c.id] !== undefined)
      .map((c) => ({ ...c, ward: c.ward ?? null, mayor: c.id === rec.councilCandidate })),
  );
  const ballot = order.map((c) => {
    const v = rec.ballot[c.id]!;
    return { councillor: c.id, name: c.name, seat: c.ward ? roman(c.ward) : "AL", vote: String(v), label: v === "council" ? (c.id === rec.councilCandidate ? "himself" : "the Council’s candidate") : nm(v), ink: v === "council" ? null : inkOf(v) };
  });
  const tally = candidates.map((c) => ({ name: c.name, ink: c.ink, votes: rec.votes[c.seat] ?? 0, me: c.me }));
  const seats = Object.keys(rec.ballot).length;
  const winnerName = rec.winner ? nm(rec.winner) : null;
  const at = `Q${rec.quarterOfYear} · Year ${rec.year}`;
  const returnLine = rec.winner
    ? `${winnerName === "You" ? "You have" : `${winnerName} has`} ${rec.votes[rec.winner] ?? 0} votes of ${seats}. ${winnerName === "You" ? "You are" : `${winnerName} is`} Mayor of Porthaven.`
    : `No candidate has ${rec.need} votes of ${seats}. The chair goes to ${councilLabel}.`;
  return {
    kind: rec.kind as ElectionNight["kind"],
    label: `Election of a Mayor · close of ${at}`,
    wards,
    candidates,
    notStanding,
    council: { id: rec.councilCandidate, name: npcName ?? "the Council’s candidate" },
    seatsToWin: rec.need,
    seats,
    bar: rec.bar,
    mood: rec.mood,
    ballot,
    tally,
    councilVotes: rec.councilVotes,
    winner: rec.winner,
    winnerName,
    result: rec.result,
    returnLine,
    councillors: readHall(after)?.councillors ?? [],
  };
}
const ROMAN_W = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const roman = (n: number) => ROMAN_W[n - 1] ?? String(n);

// ------------------------------------------------------------------ the scene

/** The mock-up's thirteen desks (chamber pixels): back tier, front tier, the chair. Roll-call order fills them. */
const SLOTS: Array<{ x: number; row: number }> = [
  { x: 65, row: 0 }, { x: 128, row: 0 }, { x: 191, row: 0 }, { x: 44, row: 1 }, { x: 106, row: 1 }, { x: 168, row: 1 },
  { x: 451, row: 0 }, { x: 514, row: 0 }, { x: 577, row: 0 }, { x: 472, row: 1 }, { x: 534, row: 1 }, { x: 596, row: 1 },
];
const CHAIR = { x: 320, row: 2 };
const CARD_TOP = [432, 627, 440];
const WARD_C = ["#5d6b74", "#8a5a3c", "#6b7a3c", "#4a4a52", "#3c6b6b", "#5a4a7a", "#7a3c4a", "#9a7a2c"];
const TR_K: Record<string, string> = { reformer: "R", machine: "M", populist: "P", developer: "D", corrupt: "C" };

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}
/** A councillor's figure: an art choice, seeded by the councillor's id and name (no rule). */
function lookOf(c: CouncillorFact, mayor: boolean) {
  const h = hash(c.id + "|" + c.name);
  const pick = <T,>(a: T[], k: number) => a[(h >>> k) % a.length]!;
  const female = FEMALE.has(c.name.split(" ")[0] ?? "");
  const skin = pick(["#e2bc98", "#d99a7a", "#e0b48e", "#e6c4a2", "#ecc8a4", "#e4c0a0", "#f0d2b4", "#d2a07a"], 1);
  const coat = mayor ? "#8a2420" : pick(["#2f4a4e", "#5e4026", "#4a2c46", "#24221f", "#4e5a68", "#1f1d1c", "#6a2a36", "#2a3a5a", "#7a2e22", "#3a2a1e", "#55585a", "#8a6a42"], 3);
  const hc = pick(["#7a3a22", "#b9b2a4", "#1e1a18", "#a8a49a", "#c9a24e", "#e8e4dc", "#2a1e1a", "#b4562a", "#5a3a24", "#6a4a2a"], 5);
  const cr = pick(["#e9e1cc", "#a3271f", "#c9a54a", "#2a3f6b", "#2f4f3a", "#d9c9a0"], 7);
  if (female) {
    const hair = mayor ? "bun" : pick(["bun", "down", "hat", "cap"], 9);
    return { sex: "f", hair, hc, skin, coat, cr, specs: (h >>> 13) % 4 === 0 ? 1 : 0, hat: pick(["#3a2030", "#f0ece0", "#2a3a5a"], 11) };
  }
  return { sex: "m", hair: pick(["bald", "slick", "short", "short"], 9), hc, skin, coat, cr, fh: pick(["walrus", "pencil", "beard", "chops", "", ""], 11), specs: (h >>> 15) % 4 === 0 ? 1 : 0 };
}

/** "Dorothea Ashcombe" → "D. Ashcombe" (the name card's width; the hang tag carries the full name). */
const cardName = (n: string) => {
  const w = n.split(" ");
  return w.length > 1 ? `${w[0]!.charAt(0)}. ${w.slice(1).join(" ")}` : n;
};

const VOTE_K: Record<Vote, string> = { yes: "aye", no: "nay", abstain: "abs", absent: "absent" };

const HTML = `<div class="cz-in">
  <div class="ll-layer ll-layer--world" aria-hidden="true"><canvas id="cz-chamber" width="640" height="360"></canvas><div id="cz-lamp"></div><div id="cz-hush"></div><div class="ll-grade"></div></div>
  <div class="ll-layer ll-layer--hud">
    <div id="cz-seats" role="list" aria-label="The thirteen councillors"></div>
    <div class="ll-plate" id="cz-scenePlate"><span class="ll-plate__face">
      <span class="ll-plate__col"><span class="ll-plate__k">Council Chamber</span><span class="ll-plate__v" id="cz-phaseV">Order, order</span></span>
      <span class="ll-plate__sep"></span>
      <button class="ll-sec ll-sec--s" type="button" id="cz-skipBtn" data-tag="Skip ahead" data-tag-d="Jumps to the next step: the motion, then the result." data-tag-key="Esc"><span class="ll-sec__t">Skip</span><span class="ll-keycap">Esc</span></button>
    </span></div>
  </div>
  <div class="ll-layer ll-layer--docs">
    <section class="doc ll-paper ll-paper--manila" id="cz-lobby" aria-labelledby="cz-lobbyH">
      <div class="ll-eyebrow">The public record</div><h3 id="cz-lobbyH">Where the seats stand</h3>
      <ul class="stance" id="cz-stance"></ul>
    </section>
    <section class="doc ll-paper ll-on-paper" data-surface="paper" data-focal id="cz-paper" aria-labelledby="cz-opTitle" aria-live="polite">
      <div class="op__hd"><span class="ll-eyebrow" id="cz-opNo">Order paper</span><span class="ll-fileno" id="cz-opBy"></span></div>
      <h2 id="cz-opTitle"></h2>
      <p id="cz-opText"></p>
      <div id="cz-opReason"></div>
      <div class="div" role="group" aria-label="The division">
        <div class="cnt"><span class="ll-small">Ayes</span><span class="ll-odo" id="cz-cAye" data-value="0" data-prefix=""></span></div>
        <div class="pips"><div class="pips__row" id="cz-pips"></div><div id="cz-divNote"></div></div>
        <div class="cnt"><span class="ll-small">Noes</span><span class="ll-odo" id="cz-cNay" data-value="0" data-prefix=""></span></div>
      </div>
      <div id="cz-elBody" class="el-body"></div>
      <div class="op__ft">
        <div class="ll-small" id="cz-opFoot"></div>
        <div class="acts"><button class="ll-act ll-act--lg" type="button" id="cz-goBtn" data-ll-primary><span class="ll-act__label">Call the division</span><kbd class="ll-keycap">Space</kbd></button></div>
      </div>
    </section>
    <section class="doc ll-paper" id="cz-wire" aria-labelledby="cz-wireH" aria-live="polite">
      <div class="ll-eyebrow" id="cz-wireK">The clerk's minute</div><h3 id="cz-wireH">What the vote did</h3>
      <ul class="mins" id="cz-mins"></ul>
    </section>
  </div>
  <div class="ll-layer ll-layer--overlay" aria-hidden="true"><div id="cz-cutVeil"></div><div id="cz-cutCaption"><span class="k">City Hall · the Council sits</span><span class="v"></span></div></div>
</div>`;

type K = {
  type?: (el: HTMLElement, text: string, o?: Record<string, unknown>) => Promise<void>;
  odometer?: (el: HTMLElement, v: number, o?: Record<string, unknown>) => void;
  sfx?: Record<string, (...a: unknown[]) => void>;
  primary?: (el: HTMLElement | null) => void;
  reduced?: boolean;
};
const W = () =>
  window as unknown as {
    Kit?: K;
    PA?: { build?(el: HTMLElement): HTMLElement; ready?(el: HTMLElement, on?: boolean): void; disable?(el: HTMLElement, why?: string): void; enable?(el: HTMLElement): void };
    LL?: { hydrate?(r: HTMLElement): void; stamps?: { impress(host: HTMLElement, kind: string, o: Record<string, unknown>): unknown }; shake?(el: HTMLElement, tier?: string): void; audio?: { muted?: boolean } };
    PorthavenAudio?: { sfx(name: string, o?: Record<string, unknown>): unknown };
  };

type Phase = "idle" | "arrive" | "read" | "division" | "result" | "election" | "done";

export class ChamberScene {
  readonly el: HTMLElement;
  private art: ReturnType<typeof createChamber> | null = null;
  private phase: Phase = "idle";
  private run = 0;
  private fast = false;
  private wakers = new Set<() => void>();
  private goAction: (() => void) | null = null;
  private finish: (() => void) | null = null;

  constructor(host: HTMLElement, private desk: () => PanelDesk | null) {
    this.el = document.createElement("div");
    this.el.className = "cz";
    this.el.id = "czRoom";
    this.el.hidden = true;
    this.el.setAttribute("data-ll-panel", "");
    this.el.setAttribute("aria-label", "The council chamber");
    this.el.innerHTML = HTML;
    host.appendChild(this.el);
    const go = this.q("#cz-goBtn");
    W().PA?.build?.(go);
    go.addEventListener("ll-commit", () => {
      const f = this.goAction;
      this.goAction = null;
      f?.();
    });
    go.addEventListener("click", (e) => {
      if (!W().PA?.build && this.goAction) {
        e.preventDefault();
        const f = this.goAction;
        this.goAction = null;
        f?.();
      }
    });
    this.q("#cz-skipBtn").addEventListener("ll-commit", () => this.skip());
    if (!W().LL?.hydrate) this.q("#cz-skipBtn").addEventListener("click", () => this.skip());
    W().LL?.hydrate?.(this.q("#cz-scenePlate"));
    addEventListener(
      "keydown",
      (e) => {
        if (this.phase === "idle" || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
        if (e.key !== " " && e.key !== "Enter") return;
        if (e.target === go) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (this.goAction) {
          const f = this.goAction;
          this.goAction = null;
          f();
        } else this.skip();
      },
      true,
    );
  }

  get isOpen(): boolean {
    return this.phase !== "idle";
  }
  get state(): Phase {
    return this.phase;
  }

  private q<T extends HTMLElement = HTMLElement>(s: string): T {
    return this.el.querySelector<T>(s)!;
  }

  private wait(ms: number): Promise<void> {
    if (this.fast || ms <= 0) return Promise.resolve();
    return new Promise((res) => {
      const done = () => {
        clearTimeout(t);
        this.wakers.delete(done);
        res();
      };
      const t = setTimeout(done, ms);
      this.wakers.add(done);
    });
  }

  /** Esc / Skip: hurry the current motion to its result. */
  skip(): void {
    if (this.phase === "arrive" || this.phase === "read" || this.phase === "division" || this.phase === "election") {
      this.fast = true;
      for (const w of [...this.wakers]) w();
      const ty = this.q("#cz-opText") as HTMLElement & { _ty?: number };
      if (ty._ty) clearInterval(ty._ty);
    }
  }

  /** Close at once (a reset, or the game moved on). */
  abort(): void {
    this.run++;
    this.close();
    const f = this.finish;
    this.finish = null;
    f?.();
  }

  private sfx(name: string, ...a: unknown[]) {
    try {
      W().Kit?.sfx?.[name]?.(...a);
    } catch {
      /* sound is a nicety */
    }
  }
  private civic(name: string, o: Record<string, unknown>, fallback?: () => void) {
    const w = W();
    if (w.LL?.audio?.muted) return;
    try {
      if (w.PorthavenAudio && w.PorthavenAudio.sfx(name, o)) return;
    } catch {
      /* fall back */
    }
    fallback?.();
  }

  private setGo(label: string, ready: boolean, why?: string) {
    const go = this.q("#cz-goBtn");
    go.hidden = false;
    const l = go.querySelector(".ll-act__label");
    if (l) l.textContent = label;
    go.setAttribute("aria-label", label + " (Space)");
    go.dataset.tag = label;
    const PA = W().PA;
    if (why) {
      PA?.disable?.(go, why);
      go.dataset.tagWhy = why;
    } else {
      PA?.enable?.(go);
      delete go.dataset.tagWhy;
    }
    PA?.ready?.(go, ready && !why);
    W().Kit?.primary?.(go);
  }

  private buildSeats(cs: CouncillorFact[]) {
    const order = rollCall(cs);
    const mayor = order.find((c) => c.mayor) ?? null;
    const rest = order.filter((c) => c !== mayor);
    const chair = mayor ?? rest.pop() ?? null;
    const placed = [...rest.slice(0, SLOTS.length).map((c, i) => ({ c, slot: SLOTS[i]! })), ...(chair ? [{ c: chair, slot: CHAIR }] : [])];
    const seatList = placed.map(({ c, slot }) => ({ id: c.id, x: slot.x, row: slot.row, mayor: slot === CHAIR, look: lookOf(c, slot === CHAIR) }));
    this.art?.stop();
    this.art = createChamber(this.q<HTMLCanvasElement>("#cz-chamber"), seatList);
    this.art.start();
    const host = this.q("#cz-seats");
    host.innerHTML = placed
      .map(({ c, slot }, i) => {
        const tr = c.traits.map((t) => `<span class="tr tr--${TR_K[t] ?? "M"}">${TRAIT_NAME[t]}</span>`).join("");
        const chairSeat = slot === CHAIR;
        const sur = c.name.split(" ").slice(-1)[0] ?? c.name;
        const rot = chairSeat ? "0deg" : (((i * 37) % 7) - 3) * 0.35 + "deg";
        return `<button type="button" class="nc${chairSeat ? " nc--mayor" : ""}${c.vacant ? " is-vacant" : ""}" id="cz-nc-${esc(c.id)}" role="listitem" style="left:${slot.x * 3}px; top:${CARD_TOP[slot.row]}px; --rot:${rot}; --wc:${c.ward ? WARD_C[c.ward - 1] : "#9a7a2c"}"
          data-tag="${esc((c.mayor ? "Mayor " : "Cllr. ") + c.name + (c.ward ? " · " + (c.wardName ?? "") : " · at large"))}" data-tag-d="${esc(c.traits.map((t) => TRAIT_NAME[t]).join(", "))}." aria-label="${esc(c.name)}">
          ${chairSeat ? `<span class="nc__n">${c.mayor ? "Mayor " : ""}${esc(sur)}</span><span class="nc__t"><span class="nc__w">In the chair</span>${tr}</span>` : `<span class="nc__n">${esc(c.vacant ? "Vacant" : cardName(c.name))}</span><span class="nc__t">${tr}</span>`}</button>`;
      })
      .join("");
    this.q("#cz-pips").innerHTML = placed.map(({ c, slot }) => `<i class="pip${slot === CHAIR ? " pip--mayor" : ""}" id="cz-pip-${esc(c.id)}" title="${esc(c.name)}"></i>`).join("");
    return placed.map((p) => p.c);
  }

  private open() {
    this.el.hidden = false;
    this.el.inert = false;
    this.el.classList.remove("is-leaving");
    const d = this.desk();
    d?.open(this.el, {
      kind: "doc",
      tier: "board",
      instant: true,
      sound: false,
      focus: false as unknown as null,
      label: "The council chamber",
      onClose: (reason: string) => {
        if (this.phase === "idle" || reason === "code") return true;
        this.skip();
        return false;
      },
    });
    this.el.dataset.state = "open";
  }

  private close() {
    this.phase = "idle";
    this.goAction = null;
    this.art?.stop();
    const d = this.desk();
    if (d?.isOpen(this.el)) d.close(this.el, { reason: "code", sound: false });
    // The sitting has risen: nothing of the chamber may take a press while it files away. The desk's closing state turns
    // the panel's own pointer events off, but its documents (the clerk's minute, #cz-wire, sits right over the action
    // key) set theirs back on, and the panel keeps its board-tier z-index until it is hidden. So it is inert at once,
    // its documents are put away, and the whole scene is hidden as soon as the desk has filed it.
    this.el.inert = true;
    this.el.classList.add("is-leaving");
    for (const sel of ["#cz-lobby", "#cz-paper", "#cz-wire"]) this.q(sel).classList.remove("is-on");
    setTimeout(() => {
      if (this.phase === "idle") this.el.hidden = true;
    }, 400);
  }

  /** Play a sitting; resolves when the player leaves the chamber (or at once, with `quick`, after the results). */
  async play(s: Sitting, o: { quick?: boolean } = {}): Promise<void> {
    const r = ++this.run;
    const alive = () => r === this.run;
    this.fast = !!o.quick;
    const done = new Promise<void>((res) => (this.finish = res));
    const order = this.buildSeats(s.councillors);
    this.q(".cz-in").classList.remove("is-division");
    this.q("#cz-paper").classList.remove("is-election");
    const el = s.election ?? null;
    // Animations off: election night draws each phase at once and waits for Space (no waits of its own).
    const still = instantMotion();
    this.q("#cz-cutCaption .v").textContent = s.motions.length || !el ? s.label : el.label;
    this.q("#cz-cutCaption .k").textContent = s.motions.length || !el ? "City Hall · the Council sits" : "City Hall · election night";
    this.q("#cz-skipBtn").hidden = false;
    for (const sel of ["#cz-lobby", "#cz-paper", "#cz-wire"]) this.q(sel).classList.remove("is-on");
    this.open();

    // arrive
    this.phase = "arrive";
    if (still && el && !s.motions.length) this.fast = true;
    this.q("#cz-phaseV").textContent = "Order, order";
    this.q("#cz-cutVeil").classList.remove("is-off");
    this.q("#cz-cutCaption").classList.add("is-on");
    await this.wait(1500);
    if (!alive()) return done;
    this.q("#cz-cutCaption").classList.remove("is-on");
    this.q("#cz-cutVeil").classList.add("is-off");
    await this.wait(900);
    await this.gavel();

    for (let k = 0; k < s.motions.length; k++) {
      if (!alive()) return done;
      this.fast = !!o.quick;
      await this.motion(s, k, order, alive);
      if (!alive()) return done;
      if (k < s.motions.length - 1) {
        this.setGo("Next motion", true);
        const next = new Promise<void>((res) => (this.goAction = res));
        await Promise.race([next, this.wait(o.quick ? 0 : 4200)]);
        this.goAction = null;
      }
    }
    if (!alive()) return done;
    if (el) {
      if (s.motions.length) await this.between(el.wards.length ? "The wards" : "The ballot", still, !!o.quick);
      if (!alive()) return done;
      await this.election(el, alive, still, !!o.quick);
      if (!alive()) return done;
    }
    this.phase = "done";
    this.q("#cz-phaseV").textContent = "The sitting rises";
    this.q("#cz-skipBtn").hidden = true;
    this.setGo("Back to the city", true);
    this.q("#cz-goBtn").focus({ preventScroll: true });
    this.goAction = () => void this.leave(r);
    if (o.quick) this.goAction();
    return done;
  }

  private async leave(r: number) {
    if (r !== this.run) return;
    this.setGo("Back to the city", false, "The sitting is rising.");
    this.q("#cz-cutCaption .k").textContent = "The sitting rises";
    this.q("#cz-cutCaption .v").textContent = "Back to the city";
    this.q("#cz-cutVeil").classList.remove("is-off");
    this.fast = false;
    await this.wait(700);
    this.close();
    const f = this.finish;
    this.finish = null;
    f?.();
  }

  private async gavel() {
    const m = this.art?.seats.find((x: { mayor?: boolean }) => x.mayor) as { gavel: number } | undefined;
    if (!m) return;
    m.gavel = 1;
    await this.wait(170);
    m.gavel = 0.2;
    this.civic("gavel", { count: 1 }, () => this.sfx("gavel"));
    try {
      W().LL?.shake?.(this.q("#cz-chamber"), "small");
    } catch {
      /* a nicety */
    }
    await this.wait(520);
    m.gavel = 0;
  }

  private async motion(s: Sitting, k: number, order: CouncillorFact[], alive: () => boolean) {
    const m = s.motions[k]!;
    const K = W().Kit;
    const paper = this.q("#cz-paper");
    paper.querySelectorAll(".ll-imp, .ll-impress").forEach((x) => x.remove());
    paper.classList.remove("is-struck", "is-counting", "is-election");
    this.q(".cz-in").classList.remove("is-division");
    this.q("#cz-wire").classList.remove("is-on", "is-return");
    this.q("#cz-wireK").textContent = "The clerk's minute";
    this.q("#cz-wireH").textContent = "What the vote did";
    this.q("#cz-mins").innerHTML = "";
    this.q("#cz-opReason").textContent = "";
    this.q("#cz-divNote").innerHTML = `The Mayor votes last.`;
    this.q("#cz-opFoot").textContent = s.motions.length > 1 ? `${s.motions.length} motions heard at this sitting` : "";
    for (const c of order) {
      this.q(`#cz-nc-${CSS.escape(c.id)}`)?.classList.remove("is-now", "has-vote", "v-aye", "v-nay", "v-abs", "v-absent");
      this.q(`#cz-pip-${CSS.escape(c.id)}`)?.setAttribute("class", "pip" + (this.q(`#cz-pip-${CSS.escape(c.id)}`)?.classList.contains("pip--mayor") ? " pip--mayor" : ""));
    }
    for (const seat of this.art?.seats ?? []) {
      (seat as { vote: unknown; raise: number; raiseTo: number | null }).vote = null;
      (seat as { raise: number }).raise = 0;
      (seat as { raiseTo: number | null }).raiseTo = null;
    }
    K?.odometer?.(this.q("#cz-cAye"), 0, { prefix: "" });
    K?.odometer?.(this.q("#cz-cNay"), 0, { prefix: "" });

    // read the motion
    this.phase = "read";
    this.q("#cz-phaseV").textContent = "The motion";
    this.q("#cz-opNo").textContent = `Order paper · motion ${k + 1} of ${s.motions.length}`;
    this.q("#cz-opBy").innerHTML = m.sponsor ? `Tabled by ${esc(m.sponsorName)} <span class="cz-ink" style="--c:${esc(m.sponsorInk ?? "#857860")}"></span>` : "Tabled by the City";
    this.q("#cz-opTitle").textContent = m.title;
    const text = `That the Council resolve: ${m.title}.`;
    const ty = this.q("#cz-opText");
    ty.textContent = "";
    this.setGo("Call the division", false, "The clerk is still reading the motion.");
    paper.classList.add("is-on");
    this.sfx("slide");
    await this.wait(500);
    if (!alive()) return;
    // word by word (few timers: a hidden or throttled page still reads it in a moment)
    const words = text.split(" ");
    for (let i = 1; i <= words.length && !this.fast && alive(); i++) {
      ty.textContent = words.slice(0, i).join(" ");
      await this.wait(110);
    }
    ty.textContent = text;
    // the public record: declared stances
    this.q("#cz-stance").innerHTML = m.declared.length
      ? m.declared
          .map((d) => `<li class="${d.me ? "is-you" : ""}"><span class="cz-ink" style="--c:${esc(d.ink)}"></span><span>${esc(d.name)}</span><span class="sd sd--${d.stance > 0 ? "for" : d.stance < 0 ? "against" : "none"}">${d.stance > 0 ? "For" : d.stance < 0 ? "Against" : "Neutral"}</span></li>`)
          .join("")
      : `<li><span></span><span>No seat declared a stance.</span><span></span></li>`;
    this.q("#cz-lobby").classList.add("is-on");
    this.sfx("paper");
    await this.wait(700);
    if (!alive()) return;

    // the division
    this.phase = "division";
    this.q("#cz-phaseV").textContent = "The division";
    this.setGo("Call the division", false, "The division is being counted.");
    this.q("#cz-goBtn").hidden = true;
    if (Object.keys(m.votes).length) {
      this.civic("alarm-bell", { duration: this.fast ? 0.5 : 1.4, volume: 0.55 }, () => this.sfx("bell", 0.12));
      this.q(".cz-in").classList.add("is-division");
      paper.classList.add("is-counting");
      let ayes = 0,
        noes = 0,
        abs = 0;
      for (const c of order) {
        if (!alive()) return;
        const v = m.votes[c.id] ?? "absent";
        const card = this.q(`#cz-nc-${CSS.escape(c.id)}`);
        const pip = this.q(`#cz-pip-${CSS.escape(c.id)}`);
        const fig = this.art?.byId[c.id] as { vote: unknown; raise: number; raiseTo: number | null; x: number; hy: number; mayor?: boolean } | undefined;
        if (fig?.mayor && !this.fast) {
          this.q("#cz-divNote").innerHTML = `<b>${ayes} to ${noes}.</b> The chair votes.`;
          await this.wait(500);
        }
        if (!this.fast) {
          card?.classList.add("is-now");
          pip?.classList.add("is-now");
          this.hush(fig ?? null);
          await this.wait(fig?.mayor ? 600 : 380);
        }
        const kk = VOTE_K[v];
        if (fig) {
          fig.vote = kk === "absent" ? null : kk;
          fig.raiseTo = kk === "absent" ? null : 1;
          if (this.fast || K?.reduced) fig.raise = 1;
        }
        if (v === "yes") ayes++;
        else if (v === "no") noes++;
        else if (v === "abstain") abs++;
        if (!this.fast) this.clack(v === "yes" ? 1.1 : v === "no" ? 0.85 : 0.7);
        card?.classList.add("v-" + kk, "has-vote");
        pip?.classList.add("v-" + kk);
        if (card) card.dataset.tagV = v === "yes" ? "Voted aye" : v === "no" ? "Voted no" : v === "abstain" ? "Abstained" : "Absent";
        K?.odometer?.(this.q("#cz-cAye"), ayes, { prefix: "" });
        K?.odometer?.(this.q("#cz-cNay"), noes, { prefix: "" });
        if (!this.fast) {
          this.q("#cz-divNote").innerHTML = `<b>${esc(c.name)}</b> ${v === "yes" ? "votes aye" : v === "no" ? "votes no" : v === "abstain" ? "abstains" : "is absent"}${abs ? ` · ${abs} abstained` : ""}`;
          await this.wait(fig?.mayor ? 700 : 420);
          card?.classList.remove("is-now");
          pip?.classList.remove("is-now");
        }
      }
    }
    if (!alive()) return;
    this.hush(null);
    this.el.querySelectorAll(".is-now").forEach((x) => x.classList.remove("is-now"));
    K?.odometer?.(this.q("#cz-cAye"), m.yes, { prefix: "" });
    K?.odometer?.(this.q("#cz-cNay"), m.no, { prefix: "" });
    // the result: the engine's tally and decision
    this.phase = "result";
    const word = m.passed ? "CARRIED" : m.vetoed ? "VETOED" : Object.keys(m.votes).length ? "DEFEATED" : "DROPPED";
    this.q("#cz-phaseV").textContent = m.passed ? "Carried" : m.vetoed ? "Vetoed" : Object.keys(m.votes).length ? "Defeated" : "Dropped";
    this.q("#cz-divNote").innerHTML = `<b>${m.yes} to ${m.no}</b>${m.abstain ? ` · ${m.abstain} abstained` : ""}`;
    this.q("#cz-opReason").textContent = m.reason ? m.reason.charAt(0).toUpperCase() + m.reason.slice(1) + "." : "";
    const fastWas = this.fast;
    this.fast = false;
    await this.wait(fastWas ? 0 : 300);
    if (!fastWas) await this.gavel();
    if (!alive()) return;
    try {
      W().LL?.stamps?.impress(paper, "notice", { word, top: "COUNCIL OF PORTHAVEN", bottom: `SITTING OF ${qLabel(s.quarter).toUpperCase()}`, width: 300, at: { x: 486, y: 118 }, tilt: m.passed ? -4 : -5, ghost: false, sound: !fastWas });
    } catch {
      /* the stamp is a nicety */
    }
    paper.classList.add("is-struck");
    // the clerk's minute
    const mins = m.minutes.length ? m.minutes : [m.passed ? "No further business arose." : "The motion falls."];
    this.q("#cz-mins").innerHTML = mins.map((t) => `<li>${esc(t)}</li>`).join("");
    this.q("#cz-wire").classList.add("is-on");
    this.sfx("slide");
    await this.wait(fastWas ? 0 : 600);
  }

  /** Between two steps: the go key names the next; Space (or the key) moves on. With animations on, it also moves on by itself. */
  private async between(label: string, still: boolean, quick: boolean): Promise<void> {
    if (quick) return;
    if (!still) this.fast = false;
    this.setGo(label, true);
    this.q("#cz-goBtn").focus({ preventScroll: true });
    const next = new Promise<void>((res) => (this.goAction = res));
    await (still ? next : Promise.race([next, this.wait(5200)]));
    this.goAction = null;
  }

  /**
   * Election night (rules edition 3): The wards → The ballot → The vote → The return, on the order paper; the return is
   * the clerk's on the right. With animations off each phase is drawn at once and Space moves to the next.
   */
  private async election(e: ElectionNight, alive: () => boolean, still: boolean, quick: boolean): Promise<void> {
    const paper = this.q("#cz-paper");
    const body = this.q("#cz-elBody");
    const K = W().Kit;
    paper.querySelectorAll(".ll-imp, .ll-impress").forEach((x) => x.remove());
    paper.classList.remove("is-struck", "is-counting");
    paper.classList.add("is-election", "is-on");
    this.q(".cz-in").classList.remove("is-division");
    this.q("#cz-lobby").classList.remove("is-on");
    this.q("#cz-wire").classList.remove("is-on");
    this.q("#cz-opReason").textContent = "";
    this.q("#cz-opFoot").textContent = `Seats to win: ${e.seatsToWin} of ${e.seats}`;
    this.q("#cz-skipBtn").hidden = still;
    const phases = (e.wards.length ? ["wards", "ballot", "vote", "return"] : ["ballot", "vote", "return"]) as Array<"wards" | "ballot" | "vote" | "return">;
    const NAME = { wards: "The wards", ballot: "The ballot", vote: "The vote", return: "The return" } as const;
    const ink = (c: string | null) => `<span class="cz-ink" style="--c:${esc(c ?? "#9a7a2c")}"></span>`;
    for (let i = 0; i < phases.length; i++) {
      if (!alive()) return;
      const ph = phases[i]!;
      this.phase = "election";
      this.fast = quick || still;
      this.q("#cz-phaseV").textContent = NAME[ph];
      this.q("#cz-goBtn").hidden = false;
      if (ph === "wards") {
        this.q("#cz-opNo").textContent = "Order paper · the wards";
        this.q("#cz-opBy").textContent = e.label.replace(/^Election of a Mayor · /, "");
        body.innerHTML = `<h2 class="el-h">The wards</h2><p class="el-sub">Every seat of the thirteen stood at this sitting.</p>
          <ul class="el-list el-list--two">${e.wards
            .map((w) => `<li class="${w.won ? "" : "is-new"}"><b>${esc(w.seat.replace(/ · .*/, "").replace("Ward ", ""))}</b><span>${esc(w.won ? w.incumbent : w.newName)}</span><span class="el-r">${w.won ? `returned · ${w.sharePct}%` : `elected over ${esc(w.incumbent)} (${w.sharePct}%)${w.namedBy ? ` · named by ${esc(w.namedBy)}` : ""}`}</span></li>`)
            .join("")}</ul>`;
        this.sfx("paper");
      } else if (ph === "ballot") {
        if (e.councillors.length) this.buildSeats(e.councillors);
        this.q("#cz-opNo").textContent = "Order paper · election of a Mayor";
        this.q("#cz-opBy").textContent = e.label.replace(/^Election of a Mayor · /, "");
        const rows = [
          `<li>${ink(null)}<span>${esc(e.council.id ? `The Council’s candidate, ${e.council.name}` : "The Council’s candidate")}</span><span class="el-r">votes for himself</span></li>`,
          ...e.candidates.map((c) => `<li class="${c.me ? "is-you" : ""}">${ink(c.ink)}<span>${esc(c.name)}</span><span class="el-r">on the ballot</span></li>`),
          ...e.notStanding.map((c) => `<li class="is-off">${ink(null)}<span>${esc(c.name)}</span><span class="el-r">not on the ballot: ${esc(c.reasons.join("; "))}</span></li>`),
        ];
        body.innerHTML = `<h2 class="el-h">Election of a Mayor</h2>
          <ul class="ll-leaders el-terms"><li><span>Seats to win</span><span class="ll-dots"></span><span>${e.seatsToWin} of ${e.seats}</span></li><li><span>Bar at the mood (${e.mood})</span><span class="ll-dots"></span><span>${e.bar > 0 ? "+" + e.bar : e.bar}</span></li></ul>
          <ul class="el-list">${rows.join("")}</ul>`;
        this.sfx("paper");
      } else if (ph === "vote") {
        this.q("#cz-opNo").textContent = "The division · election of a Mayor";
        body.innerHTML = `<h2 class="el-h">The vote</h2>
          <div class="el-pips" aria-hidden="true">${e.ballot.map((b) => `<i class="pip" id="el-p-${esc(b.councillor)}"></i>`).join("")}</div>
          <ul class="el-list el-list--two">${e.ballot.map((b) => `<li id="el-v-${esc(b.councillor)}"><b>${esc(b.seat)}</b><span>${esc(b.name)}</span><span class="el-r el-to"></span></li>`).join("")}</ul>`;
        this.q(".cz-in").classList.add("is-division");
        if (!this.fast) this.civic("alarm-bell", { duration: 1.2, volume: 0.5 }, () => this.sfx("bell", 0.12));
        for (const b of e.ballot) {
          if (!alive()) return;
          const card = this.q(`#cz-nc-${CSS.escape(b.councillor)}`);
          const fig = this.art?.byId[b.councillor] as { vote: unknown; raise: number; raiseTo: number | null; mayor?: boolean } | undefined;
          if (!this.fast) {
            card?.classList.add("is-now");
            await this.wait(fig?.mayor ? 520 : 340);
          }
          const row = this.el.querySelector<HTMLElement>(`#el-v-${CSS.escape(b.councillor)}`);
          const to = row?.querySelector<HTMLElement>(".el-to");
          if (to) to.innerHTML = `${ink(b.ink)}${esc(b.label)}`;
          row?.classList.add("has-vote");
          const pip = this.el.querySelector<HTMLElement>(`#el-p-${CSS.escape(b.councillor)}`);
          if (pip) {
            pip.classList.add("v-cand");
            pip.style.setProperty("--vc", b.ink ?? "#c9b98a");
          }
          if (card) {
            card.classList.remove("is-now");
            card.classList.add("has-vote", b.vote === "council" ? "v-council" : "v-cand");
            card.style.setProperty("--vc", b.ink ?? "#9a7a2c");
            card.dataset.tagV = b.vote === "council" ? "Votes for the Council’s candidate" : `Votes for ${b.label}`;
          }
          if (fig) {
            fig.vote = b.vote === "council" ? null : "aye";
            fig.raiseTo = b.vote === "council" ? null : 1;
            if (this.fast || K?.reduced) fig.raise = b.vote === "council" ? 0 : 1;
          }
          if (!this.fast) {
            this.clack(b.vote === "council" ? 0.8 : 1.05);
            await this.wait(fig?.mayor ? 520 : 300);
          }
        }
        this.q(".cz-in").classList.remove("is-division");
      } else {
        this.q("#cz-wireK").textContent = "The clerk's return";
        this.q("#cz-wireH").textContent = "The return";
        this.q("#cz-mins").innerHTML = [
          ...e.tally.map((t) => `<li class="${t.me ? "is-you" : ""}">${ink(t.ink)}<span>${esc(t.name)}</span><b>${t.votes}</b></li>`),
          `<li>${ink(null)}<span>${esc(e.council.id ? `The Council’s candidate, ${e.council.name}` : "The Council’s candidate")}</span><b>${e.councilVotes}</b></li>`,
          `<li class="el-ret"><span>${esc(e.returnLine)}</span></li>`,
        ].join("");
        this.q("#cz-wire").classList.add("is-on", "is-return");
        this.q("#cz-opFoot").textContent = e.returnLine;
        if (!this.fast) await this.gavel();
        try {
          W().LL?.stamps?.impress(paper, "notice", { word: e.winner ? "ELECTED" : "NO MAJORITY", top: "COUNCIL OF PORTHAVEN", bottom: "ELECTION OF A MAYOR", width: 300, at: { x: 486, y: 118 }, tilt: -4, ghost: false, sound: !this.fast });
        } catch {
          /* the stamp is a nicety */
        }
        paper.classList.add("is-struck");
      }
      if (i < phases.length - 1) await this.between(NAME[phases[i + 1]!], still, quick);
    }
    this.fast = false;
  }

  private hush(fig: { x: number; hy: number } | null) {
    const h = this.q("#cz-hush");
    if (!fig) return h.classList.remove("is-on");
    h.style.setProperty("--hx", fig.x * 3 + "px");
    h.style.setProperty("--hy", fig.hy * 3 + 60 + "px");
    h.classList.add("is-on");
  }

  private clack(pitch = 1) {
    const AU = (W().Kit as unknown as { audio?: { c?: AudioContext; muted?: boolean; sfx?: AudioNode } })?.audio;
    if (!AU?.c || AU.muted || !AU.sfx) return this.sfx("paper");
    try {
      const c = AU.c, t = c.currentTime + 0.005;
      const o = c.createOscillator(), gg = c.createGain();
      o.type = "triangle";
      o.frequency.setValueAtTime(760 * pitch, t);
      o.frequency.exponentialRampToValueAtTime(300 * pitch, t + 0.06);
      gg.gain.setValueAtTime(0, t);
      gg.gain.linearRampToValueAtTime(0.22, t + 0.003);
      gg.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
      o.connect(gg).connect(AU.sfx);
      o.start(t);
      o.stop(t + 0.12);
    } catch {
      /* a nicety */
    }
    this.sfx("paper");
  }
}
