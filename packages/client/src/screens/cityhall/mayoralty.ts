/**
 * The Mayoralty (rules edition 3, docs/MAYORALTY.md §2 and §5.1): the facts of City Hall's spread pp. 53–54, the
 * nominee sheet, and the plain words election night and the final Gazette print. Older editions have no Mayoralty:
 * `readMayoralty` returns null and every screen shows what it showed before.
 *
 * FACTS ONLY. The player sees his own election scores and no one else's (a rival's score carries his sealed scandal and
 * secret bribes). There is no count of the votes a player "would" get, no mark on the councillors at or above the bar,
 * no ranking of candidates: the ballot lists who stands and why the others do not, the bar the rules set at today's
 * mood, and the seats to win (7 of 13, at every election). Every key is a Docket line or an engine action whose refusal
 * comes back in the engine's words.
 */
import type { DocketItem, GameState, SeatId } from "@lien/engine";
import { WARDS } from "@lien/engine";
import { mayoralty } from "@lien/engine/src/core/edition";
import { electionScores, mayorBallot, mayorVoteBar, mayoraltyRace, nextMayorElection, nominateProblem, wardCharterHolder } from "@lien/engine/src/modules/politics/index";
import { CONTROL_DISPOSITION, ENDORSEMENT_POINTS, NOMINEE_BONUS } from "@lien/engine/src/modules/politics/constants";
import type { MayorElectionRecord, Trait } from "@lien/engine/src/modules/politics/state";
import { florins } from "../../game/money";
import type { PanelDesk } from "../../game/kit";
import { qLabel, roman, rollCall, stateOf, tableLines, TRAIT_NAME, type CouncillorFact, type HallFacts, type MotionFact, type SeatFact } from "./facts";
import type { SeatView } from "../../source/types";

const TRAITS: Trait[] = ["reformer", "machine", "populist", "developer", "corrupt"];
const COUNCIL_SEATS = 13;

export interface FigureFact {
  c: CouncillorFact;
  /** Today's disposition toward the player. */
  disposition: number;
  /** The score the vote reads: the ward term as at the quarter's start, the Gazette's endorsement and the Crown Club. */
  score: number;
  endorsement: number;
  club: number;
}

export interface BallotFact {
  seat: SeatFact;
  standing: boolean;
  reasons: string[];
  reputation: number;
  endorsed: boolean;
}

export interface CharterFact {
  ward: number;
  name: string;
  /** The ward's sitting councillor. */
  councillor: CouncillorFact | null;
  challenger: { name: string; traits: Trait[] } | null;
  /** Traits already named for this election, or null. */
  named: Trait[] | null;
  /** Why the challenger may not be named now (the engine's words), or null. */
  problem: string | null;
}

export interface MayorFacts {
  mayor: CouncillorFact | null;
  /** "the close of Q4 · Year 2": the election that seated him, when the record holds it. */
  electedAt: string | null;
  next: { quarter: number; label: string; snap: boolean; seatsToWin: number };
  seats: number;
  mood: number;
  bar: number;
  /** The player's own figures with every sitting councillor, in roll-call order. */
  figures: FigureFact[];
  /** Councillors at +30 or more toward the player (the acclamation figure, a disposition fact). */
  atThirty: number;
  ballot: BallotFact[];
  /** The Gazette's endorsement at this quarter's election. */
  endorsed: SeatId | null;
  /** The Crown Club this quarter. */
  club: { seat: SeatId; councillor: string } | null;
  charters: CharterFact[];
  /** A Motion of No Confidence on the order paper. */
  nc: MotionFact | null;
  /** The last elections, newest first. */
  elections: MayorElectionRecord[];
}

const surname = (n: string) => n.split(" ").slice(-1)[0] ?? n;

/** The Mayoralty's facts for the player (edition 3), or null in older editions. */
export function readMayoralty(v: SeatView, f: HallFacts): MayorFacts | null {
  const st = stateOf(v);
  if (!mayoralty(st.config)) return null;
  const r = mayoraltyRace(st);
  const me = f.me;
  const q = st.clock.quarter;
  const mayor = f.councillors.find((c) => c.mayor && !c.vacant) ?? null;
  const rec = [...(r?.elections ?? [])].reverse();
  const seated = mayor ? rec.find((e) => e.kind !== "acclamation" && e.result === "kept" && e.councilCandidate === mayor.id) : undefined;
  const nx = nextMayorElection(st);
  const byId = new Map(f.councillors.map((c) => [c.id, c]));
  const figures: FigureFact[] = [];
  if (me) {
    let lines: ReturnType<typeof electionScores> = [];
    try {
      lines = electionScores(st, me);
    } catch {
      lines = [];
    }
    for (const c of rollCall(f.councillors)) {
      const l = lines.find((x) => x.councillor === c.id);
      if (!l || c.vacant) continue;
      figures.push({ c, disposition: Math.round(l.disposition), score: Math.round(l.score), endorsement: l.endorsement, club: l.club });
    }
  }
  const ballot: BallotFact[] = mayorBallot(st).map((b) => {
    const s = f.seats.find((x) => x.id === b.seat)!;
    const sp = (st.modules.politics?.seats ?? {})[b.seat] as { reputation?: number } | undefined;
    return { seat: s, standing: b.standing, reasons: b.reasons, reputation: sp?.reputation ?? 0, endorsed: !!r?.endorse && r.endorse.seat === b.seat && r.endorse.quarter === q };
  });
  // the player's own first, then the others in seat order; the bankrupt last
  ballot.sort((a, b) => Number(b.seat.me) - Number(a.seat.me) || Number(a.seat.out) - Number(b.seat.out));
  const charters: CharterFact[] = [];
  if (me)
    for (const w of WARDS) {
      if (wardCharterHolder(st, w.id) !== me) continue;
      const c = f.councillors.find((x) => x.ward === w.id && !x.vacant) ?? null;
      const named = c ? r?.nominees?.[c.id]?.traits ?? null : null;
      const p = nominateProblem(st, me, w.id, ["reformer"]);
      charters.push({ ward: w.id, name: w.name, councillor: c, challenger: c?.challenger ?? null, named: named ? [...named] : null, problem: p ? p.msg : null });
    }
  return {
    mayor,
    electedAt: seated ? `the close of Q${seated.quarterOfYear} · Year ${seated.year}` : null,
    next: { quarter: nx.quarter, label: nx.quarter === q ? "the close of this quarter" : `the close of ${qLabel(nx.quarter)}`, snap: nx.kind === "snap", seatsToWin: nx.seatsToWin },
    seats: COUNCIL_SEATS,
    mood: f.mood,
    bar: mayorVoteBar(f.mood),
    figures,
    atThirty: f.councillors.filter((c) => !c.vacant && c.disposition >= CONTROL_DISPOSITION).length,
    ballot,
    endorsed: r?.endorse && r.endorse.quarter === q ? r.endorse.seat : null,
    club: r?.club && r.club.quarter === q ? { seat: r.club.seat, councillor: r.club.councillor } : null,
    charters,
    nc: f.agenda.find((m) => m.kind === "noConfidence") ?? null,
    elections: rec,
  };
}

// ------------------------------------------------------------------ the Docket lines the spread puts on its keys

type A = Record<string, unknown> & { type: string };
const act = (d: DocketItem) => d.action as unknown as A;

/** The Docket's "Table: Motion of No Confidence" line, or null. */
export function noConfidenceLine(docket: DocketItem[]): DocketItem | null {
  return tableLines(docket, (s) => s.kind === "noConfidence")[0] ?? null;
}
/** The Gazette chair's endorsement lines: one per at-large councillor it may reach. */
export function endorseLines(docket: DocketItem[]): DocketItem[] {
  return docket.filter((d) => act(d).type === "politics/lever" && act(d).lever === "endorse");
}
/** The first endorsement line, or null (whether the Gazette may endorse at all). */
export function endorseLine(docket: DocketItem[]): DocketItem | null {
  return endorseLines(docket)[0] ?? null;
}
/** Crown Heights Realty's chair: one line per at-large councillor. */
export function clubLines(docket: DocketItem[]): DocketItem[] {
  return docket.filter((d) => act(d).type === "politics/lever" && act(d).lever === "crownClub");
}

/** "Cllr. Vane" / "Mayor Pemberton". */
export const shortCllr = (c: { name: string; mayor: boolean }) => `${c.mayor ? "Mayor" : "Cllr."} ${surname(c.name)}`;

// ------------------------------------------------------------------ the nominee sheet (Name a challenger · Ward N)

export interface NomineeHost {
  desk: PanelDesk | null;
  mount: HTMLElement;
  parent: HTMLElement | null;
  opener: HTMLElement | null;
  view(): SeatView | null;
  /** The engine's dry run of the action: its refusal in the player's words, or null when it would be accepted. */
  check(action: unknown): Promise<string | null>;
  /** Propose it; resolves with the refusal message, or null when it was accepted. */
  act(action: unknown): Promise<string | null>;
  hydrate(root: HTMLElement): void;
  sfx(name: string, ...a: unknown[]): void;
}

const esc = (s: unknown) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** The sheet's HTML for a ward (pure, for tests): the seat, the challenger, the five traits (one or two chosen). */
export function nomineeHTML(st: GameState, ward: number, chosen: Trait[], incumbent: CouncillorFact | null, challenger: { name: string; traits: Trait[] } | null, nextLabel: string): string {
  const w = WARDS[ward - 1];
  const keys = TRAITS.map((t) => {
    const on = chosen.includes(t);
    const full = !on && chosen.length >= 2;
    return `<button class="ll-regkey" type="button" role="checkbox" data-h-trait="${t}" aria-checked="${on}"${full ? ` aria-disabled="true" data-tag-why="Two traits at most"` : ""}>${TRAIT_NAME[t]}</button>`;
  }).join("");
  void st;
  return `<div class="ll-doc ll-paper" data-surface="paper"><div class="ll-doc__sheet">
      <div class="ll-doc__head"><span class="ll-doc__kind">Ward Charter · Ward ${roman(ward)}</span><span class="ll-doc__no">${esc(w?.name ?? "")}</span></div>
      <h3 class="hs-h">Name a challenger</h3>
      <p class="hs-sub">${incumbent ? `${esc(incumbent.name)} holds the seat (${esc(incumbent.traits.map((t) => TRAIT_NAME[t]).join(", "))}).` : "The seat is vacant."} The challenger${challenger ? `, ${esc(challenger.name)},` : ""} stands at the ward's race at ${esc(nextLabel)} with the traits you name: one or two. Once named, they stand for this election. If he takes the seat, he sits at +${NOMINEE_BONUS} toward you.</p>
      <div class="ll-regkeys hn-traits" role="group" aria-label="The challenger's traits">${keys}</div>
      <div class="ll-preview" aria-live="polite"></div>
      <div class="hs-ft"><button class="ll-btn ll-btn--sm" type="button" data-h-name${chosen.length ? "" : ` aria-disabled="true" data-tag-why="Name one or two traits"`}>Name him</button><button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-h-close data-sound="click">Close</button></div>
    </div></div>`;
}

export class NomineeSheet {
  private el: HTMLElement | null = null;
  private ward = 0;
  private chosen: Trait[] = [];
  private busy = false;
  constructor(private host: NomineeHost) {}

  get isOpen(): boolean {
    return !!this.el;
  }

  open(ward: number): void {
    this.close();
    const v = this.host.view();
    if (!v || !v.seat) return;
    this.ward = ward;
    const p = (stateOf(v).modules.politics ?? {}) as { councillors?: Array<{ id: string; ward: number | null; vacant: boolean; traits: Trait[] }>; challengers?: Record<string, { traits: Trait[] }> };
    const c = p.councillors?.find((x) => x.ward === ward && !x.vacant);
    this.chosen = c ? [...(p.challengers?.[c.id]?.traits ?? [])].slice(0, 2) : [];
    const el = document.createElement("div");
    el.className = "hc-sheet hc-sheet--nominee";
    el.setAttribute("data-ll-panel", "");
    el.setAttribute("aria-label", `Name a challenger, Ward ${roman(ward)}`);
    this.host.mount.appendChild(el);
    this.el = el;
    this.render();
    const onPress = (t: HTMLElement) => {
      const tr = t.closest<HTMLElement>("[data-h-trait]");
      if (tr && el.contains(tr)) return this.toggle(tr.dataset.hTrait as Trait);
      const nm = t.closest<HTMLElement>("[data-h-name]");
      if (nm && el.contains(nm)) return void this.commit(nm);
      if (t.closest("[data-h-close]")) this.close("x");
    };
    const W = window as unknown as { LL?: { hydrate?: unknown } };
    if (W.LL?.hydrate) {
      el.addEventListener("ll-commit", (e) => {
        if (!(e.target as HTMLElement).closest("[data-h-trait]")) onPress(e.target as HTMLElement);
      });
      // the trait keys sit in a registry (.ll-regkeys): the Book's press leaves its keys alone and the kit's group
      // takes only radios, so these checkboxes send no ll-commit; they answer their own click (and Enter / Space)
      el.addEventListener("click", (e) => {
        const tr = (e.target as HTMLElement).closest<HTMLElement>("[data-h-trait]");
        if (!tr || !el.contains(tr)) return;
        if (tr.getAttribute("aria-disabled") === "true") {
          this.say(tr.dataset.tagWhy ?? "Two traits at most", true);
          return;
        }
        this.toggle(tr.dataset.hTrait as Trait);
      });
    } else el.addEventListener("click", (e) => onPress(e.target as HTMLElement));
    el.addEventListener("ll-refuse", (e) => {
      const why = (e.target as HTMLElement).closest<HTMLElement>("[data-tag-why]")?.dataset.tagWhy;
      if (why) this.say(why, true);
    });
    if (this.host.desk) {
      this.host.desk.open(el, {
        kind: "doc",
        ...(this.host.parent ? { parent: this.host.parent } : {}),
        opener: this.host.opener,
        label: "Name a challenger",
        focus: el.querySelector<HTMLElement>("[data-h-trait]"),
        onClose: () => true,
      });
    } else el.dataset.state = "open";
  }

  close(reason = "code"): void {
    const el = this.el;
    if (!el) return;
    this.el = null;
    if (this.host.desk?.isOpen(el)) this.host.desk.close(el, { reason });
    setTimeout(() => el.remove(), 500);
  }

  private render(): void {
    const v = this.host.view();
    if (!this.el || !v) return;
    const st = stateOf(v);
    const p = (st.modules.politics ?? {}) as { councillors?: Array<{ id: string; name: string; ward: number | null; vacant: boolean; traits: Trait[]; censures: number }>; challengers?: Record<string, { name: string; traits: Trait[] }>; mayor?: string | null };
    const c = p.councillors?.find((x) => x.ward === this.ward && !x.vacant) ?? null;
    const inc = c ? ({ id: c.id, name: c.name, traits: c.traits, ward: c.ward, mayor: p.mayor === c.id } as unknown as CouncillorFact) : null;
    const ch = c ? p.challengers?.[c.id] ?? null : null;
    const nx = nextMayorElection(st);
    const label = nx.quarter === st.clock.quarter ? "the close of this quarter" : `the close of ${qLabel(nx.quarter)}`;
    const fid = document.activeElement && this.el.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.hTrait : undefined;
    this.el.innerHTML = nomineeHTML(st, this.ward, this.chosen, inc, ch ? { name: ch.name, traits: ch.traits } : null, label);
    this.host.hydrate(this.el);
    // the kit makes every .ll-regkeys a radiogroup; these keys are checkboxes (one or two traits)
    this.el.querySelector(".hn-traits")?.setAttribute("role", "group");
    if (fid) this.el.querySelector<HTMLElement>(`[data-h-trait="${fid}"]`)?.focus({ preventScroll: true });
  }

  private toggle(t: Trait): void {
    if (this.chosen.includes(t)) this.chosen = this.chosen.filter((x) => x !== t);
    else if (this.chosen.length < 2) this.chosen = [...this.chosen, t];
    else return this.say("Two traits at most", true);
    this.host.sfx("click");
    this.render();
  }

  private say(text: string, refused = false): void {
    const pv = this.el?.querySelector<HTMLElement>(".ll-preview");
    if (!pv) return;
    pv.className = "ll-preview" + (refused ? " is-refused" : "");
    pv.textContent = text;
  }

  /** The action the sheet sends. */
  action(seat: SeatId): { type: "politics/nominate"; seat: SeatId; ward: number; traits: Trait[] } {
    return { type: "politics/nominate", seat, ward: this.ward, traits: [...this.chosen] };
  }

  private async commit(btn: HTMLElement): Promise<void> {
    const v = this.host.view();
    if (!v?.seat || this.busy) return;
    if (!this.chosen.length) return this.say("Name one or two traits", true);
    const a = this.action(v.seat as SeatId);
    this.busy = true;
    btn.classList.add("is-busy");
    const pre = await this.host.check(a);
    const why = pre ?? (await this.host.act(a));
    this.busy = false;
    btn.classList.remove("is-busy");
    if (why) {
      this.host.sfx("denied");
      this.say(why, true);
      return;
    }
    this.close("commit");
  }
}

// ------------------------------------------------------------------ election night and the route, in plain words

/** A seat's name for a ballot line ("You", "Mr Brask") or the council's candidate. */
export function ballotName(st: GameState, me: SeatId | null, b: string, npc: string | null): string {
  if (b === "council") {
    const c = (st.modules.politics?.councillors ?? []).find((x: { id: string }) => x.id === npc) as { name?: string } | undefined;
    return c?.name ? `the Council's candidate, ${c.name}` : "the Council's candidate";
  }
  if (b === me && me) return "You";
  return st.seats.find((s) => s.id === b)?.name ?? b;
}

/** The deck line naming how the Mayor was made (the final Gazette): "Elected 7–6 at the close of Q4 · Year 3". */
export function routeLine(rec: MayorElectionRecord | null): string | null {
  if (!rec || !rec.winner) return null;
  const v = rec.votes[rec.winner] ?? 0;
  const n = Object.keys(rec.ballot).length || COUNCIL_SEATS;
  const at = `at the close of Q${rec.quarterOfYear} · Year ${rec.year}`;
  if (rec.kind === "acclamation") return `By acclamation ${at}: ${v} councillors at +${CONTROL_DISPOSITION} or more two quarter-ends running`;
  if (rec.kind === "snap") return `Elected ${v}–${n - v} ${at}, after a Motion of No Confidence`;
  if (rec.kind === "vacancy") return `Elected ${v}–${n - v} to the vacant chair ${at}`;
  return `Elected ${v}–${n - v} ${at}`;
}

/** The election that ended the game (the last record naming the winner), from the final state. */
export function winningElection(st: GameState): MayorElectionRecord | null {
  if (!mayoralty(st.config)) return null;
  const w = st.result?.winner;
  const els = mayoraltyRace(st)?.elections ?? [];
  for (let i = els.length - 1; i >= 0; i--) if (els[i]!.winner && els[i]!.winner === w) return els[i]!;
  return null;
}

/** The endorsement's figure, for the spread's terms line. */
export const ENDORSEMENT = ENDORSEMENT_POINTS;
export const FEE = (d: DocketItem | null) => (d && typeof d.cost === "number" ? florins(d.cost) : "");
