/**
 * The end of the game (docs/ui/pause-end.html): I. the final Gazette, II. the Final Account (the standings, with
 * each magnate's final net worth as the engine reported it, for the record), III. the Honours List. Then the main
 * menu, or a new game with the same charter and a new seed.
 *
 * The winner and the reason are the engine's (state.result); the net worths are result.netWorth. Everything else
 * is read from the final state: cash, deeds, buildings, shares and grades. Nothing is computed by a rule here: the
 * standings order the engine's net worths (the winner first), and the honours name who holds the most of a fact.
 */
import { BOARD, type GameState, type SeatId } from "@lien/engine";
import { midPriceCents } from "@lien/engine/src/modules/bourse/market";
import { florins } from "../../game/money";
import type { PanelDesk } from "../../game/kit";
import { ENGRAVING_DEFS, engraving } from "./engraving";
import { LEVELS, roman } from "./edition";
import { mayoralty } from "@lien/engine/src/core/edition";
import { routeLine, winningElection } from "../cityhall/mayoralty";

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = () => window as any;
const K = () => W().Kit;
const LLx = () => W().LL;
const PA = () => W().PA ?? LLx()?.actions;
const later = (fn: () => void, ms: number) => setTimeout(fn, ms);
const calm = () => !!(K()?.reduced || document.documentElement.classList.contains("ll-rm"));
const h = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sfx = (n: string, ...a: unknown[]) => {
  try {
    K()?.sfx?.[n]?.(...a);
  } catch {
    /* sound is a nicety */
  }
};
const GRADES = ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"];

/** The engraved portraits (docs/art/portraits.js) by AI personality; the player wears the top hat. */
const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};

export interface Standing {
  seat: SeatId;
  name: string;
  ink: string;
  portrait: string;
  mine: boolean;
  out: boolean;
  win: boolean;
  netWorth: number | null;
  cash: number;
  deeds: Array<{ square: number; name: string; level: number; mortgaged: boolean }>;
  levels: number;
  shares: Array<{ ticker: string; qty: number }>;
  grade: string;
  finish: string;
}

/** The standings, from the final state: the winner, then the solvent by the engine's net worth, then the bankrupt (the last to fall first). */
export function standings(st: GameState, me: SeatId | null, fallen: SeatId[]): Standing[] {
  const res = st.result;
  const credit = (st.modules.banking?.credit ?? {}) as Record<string, { rating?: string }>;
  const rows: Standing[] = st.seats.map((s, k) => {
    const cfg = st.config.seats[k];
    const deeds = st.lots
      .filter((l) => l.owner === s.id)
      .map((l) => ({ square: l.square, name: BOARD[l.square]?.name ?? `Square ${l.square}`, level: l.level, mortgaged: l.mortgaged }));
    const holdings = st.shares.holdings[s.id] ?? {};
    return {
      seat: s.id,
      name: s.name,
      ink: s.ink,
      portrait: s.kind === "ai" ? PORTRAIT[cfg?.personality ?? ""] ?? "avatar-topper" : "avatar-topper",
      mine: s.id === me,
      out: s.status === "bankrupt",
      win: res?.winner === s.id,
      netWorth: res?.netWorth?.[s.id] ?? null,
      cash: st.ledger.cash[s.id] ?? 0,
      deeds,
      levels: deeds.reduce((a, d) => a + d.level, 0),
      shares: Object.entries(holdings)
        .filter(([, q]) => q > 0)
        .map(([ticker, qty]) => ({ ticker, qty })),
      grade: credit[s.id]?.rating ?? "",
      finish: "",
    };
  });
  const fallIdx = (s: Standing) => {
    const i = fallen.indexOf(s.seat);
    return i < 0 ? -1 : i;
  };
  rows.sort((a, b) => {
    if (a.win !== b.win) return a.win ? -1 : 1;
    if (a.out !== b.out) return a.out ? 1 : -1;
    if (a.out && b.out && fallIdx(a) !== fallIdx(b)) return fallIdx(b) - fallIdx(a);
    return (b.netWorth ?? 0) - (a.netWorth ?? 0);
  });
  const reason = res?.reason ?? "";
  const ord = ["", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];
  if (mayoralty(st.config)) {
    // Rules edition 3: two ways to win, Mayor or the last solvent player; the others are not ranked by their money.
    const rec = winningElection(st);
    const v = rec?.winner ? rec.votes[rec.winner] ?? 0 : 0;
    const n = rec ? Object.keys(rec.ballot).length : 13;
    const how = !rec
      ? "Won: the last solvent player"
      : rec.kind === "acclamation"
        ? "Mayor of Porthaven · by acclamation"
        : rec.kind === "snap"
          ? `Mayor of Porthaven · elected ${v}–${n - v} after No Confidence`
          : rec.kind === "vacancy"
            ? `Mayor of Porthaven · elected ${v}–${n - v} to the vacant chair`
            : `Mayor of Porthaven · elected ${v}–${n - v}`;
    rows.forEach((r) => {
      r.finish = r.win ? how : r.out ? "Bankrupt" : `Solvent at the close${r.grade ? ` · rated ${r.grade}` : ""}`;
    });
    return rows;
  }
  rows.forEach((r, i) => {
    if (r.win) r.finish = /^Monopolist/.test(reason) ? "Won as Monopolist" : /^Mayor/.test(reason) ? "Won as Mayor of Porthaven" : "Won: the last magnate standing";
    else if (r.out) r.finish = "Bankrupt";
    else r.finish = `${ord[i] ?? `No. ${i + 1}`}${r.grade ? ` · rated ${r.grade}` : ""}`;
  });
  return rows;
}

export interface Honour {
  from: string;
  title: string;
  icon: string;
  seat: SeatId;
  fig: string;
  cite: string;
}

/** Honours: who holds the most of a fact at the close (no ties broken; a tie names no one). */
export function honours(rows: Standing[], fallen: SeatId[]): Honour[] {
  const out: Honour[] = [];
  const best = (f: (r: Standing) => number, pool = rows.filter((r) => !r.out)) => {
    let top: Standing | null = null;
    let tie = false;
    for (const r of pool) {
      const v = f(r);
      if (v <= 0) continue;
      if (!top || v > f(top)) {
        top = r;
        tie = false;
      } else if (v === f(top)) tie = true;
    }
    return tie ? null : top;
  };
  const you = (r: Standing) => (r.mine ? "You hold" : `${r.name} holds`);
  const estate = best((r) => r.deeds.length);
  if (estate) out.push({ from: "From the Bureau of Deeds", title: "The Largest Estate", icon: "book", seat: estate.seat, fig: `${estate.deeds.length} deeds`, cite: `${you(estate)} ${estate.deeds.length} deeds on the Ring at the close.` });
  const roof = best((r) => r.levels);
  if (roof) {
    const towers = roof.deeds.filter((d) => d.level === 4).length;
    out.push({ from: "From the Builders’ Guild", title: "The Tallest Roofline", icon: "column", seat: roof.seat, fig: `${roof.levels} levels`, cite: `${roof.levels} levels of building standing${towers ? `, ${towers} of them ${towers === 1 ? "a Tower" : "Towers"}` : ""}.` });
  }
  const grade = best((r) => (r.grade ? GRADES.length - GRADES.indexOf(r.grade) : 0));
  if (grade) out.push({ from: "From the Merchant Bank", title: "The Steady Hand", icon: "anchor", seat: grade.seat, fig: grade.grade, cite: `Rated ${grade.grade} by the Merchant Bank at the close, the best grade at the table.` });
  const shares = best((r) => r.shares.reduce((a, s) => a + s.qty, 0));
  if (shares) {
    const n = shares.shares.reduce((a, s) => a + s.qty, 0);
    out.push({ from: "From the Bourse", title: "The Largest Holding", icon: "bourse", seat: shares.seat, fig: `${n} shares`, cite: `${n} shares in ${shares.shares.length} ${shares.shares.length === 1 ? "company" : "companies"} on the register at the close.` });
  }
  const cash = best((r) => r.cash);
  if (cash) out.push({ from: "From the Strongroom", title: "The Fullest Strongbox", icon: "tax", seat: cash.seat, fig: florins(cash.cash), cite: `${florins(cash.cash, { pence: "always" })} in cash at the close.` });
  const first = fallen[0] ? rows.find((r) => r.seat === fallen[0]) : null;
  if (first) out.push({ from: "From the Receiver", title: "First to Fall", icon: "gaol", seat: first.seat, fig: "Bankrupt", cite: `The first estate at this table to go to the Receiver.` });
  return out.slice(0, 6);
}

function rosette(ink: string, icon: string): string {
  let pts = "";
  for (let k = 0; k < 32; k++) {
    const a = (k / 32) * Math.PI * 2,
      r = k % 2 ? 25 : 28.5;
    pts += `${(31 + Math.cos(a) * r).toFixed(1)},${(31 + Math.sin(a) * r).toFixed(1)} `;
  }
  const glyph = String(K()?.icon?.(icon) ?? "").replace(/^<svg[^>]*>|<\/svg>$/g, "");
  return `<svg class="rib" viewBox="0 0 62 86" aria-hidden="true"><path d="M20 42 L10 84 L19 77 L27 85 L31 48Z" fill="${ink}" stroke="#1a120b" stroke-width=".8"/><path d="M42 42 L52 84 L43 77 L35 85 L31 48Z" fill="${ink}" stroke="#1a120b" stroke-width=".8" opacity=".86"/>
    <polygon points="${pts}" fill="${ink}" stroke="#1a120b" stroke-width=".8"/><circle cx="31" cy="31" r="19" fill="url(#qzBrass)" stroke="#3d2b0e" stroke-width="1"/><circle cx="31" cy="31" r="15.5" fill="none" stroke="#3d2b0e" stroke-width=".6" opacity=".7"/>
    <g transform="translate(19 19)" fill="none" stroke="#2a1c0a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`;
}

const STEPS = [
  { name: "I · The Gazette", back: "Main menu", next: "The final account" },
  { name: "II · The final account", back: "Back", next: "The honours" },
  { name: "III · The honours", back: "Main menu", next: "Play again" },
];

export interface EndActions {
  toTitle(): void;
  playAgain(): void;
  /** The last step's forward button (default "Play again"; a LAN table: "A new table" for its host, "Back to the title" for a guest). */
  againLabel?: string;
}

export class EndOfGame {
  readonly root: HTMLElement;
  private step = 0;
  private open_ = false;
  private st: GameState | null = null;
  private me: SeatId | null = null;
  private rows: Standing[] = [];
  private fallen: SeatId[] = [];
  private sel: SeatId | null = null;

  constructor(
    host: HTMLElement,
    private desk: () => PanelDesk | null,
    private actions: EndActions,
  ) {
    this.root = document.createElement("div");
    this.root.className = "qz-end";
    this.root.id = "qzEnd";
    this.root.setAttribute("data-ll-panel", "");
    this.root.setAttribute("aria-label", "The end of the game");
    this.root.hidden = true;
    this.root.innerHTML = `${ENGRAVING_DEFS}
      <article class="qz-doc qz-final" id="qzFinal" aria-labelledby="qzFinalHead"></article>
      <section class="qz-doc ll-paper qz-account" id="qzAccount" aria-labelledby="qzFaTitle">
        <div class="fa">
          <div class="fa-l"><div class="ll-eyebrow" id="qzFaEb"></div><h2 class="ll-d2" id="qzFaTitle">The Final Account</h2>
            <p class="fa-lede" id="qzFaLede"></p>
            <div class="standings" id="qzStandings" role="listbox" aria-label="Standings" aria-orientation="vertical"></div></div>
          <div class="fa-r" id="qzBreakdown" aria-live="polite"></div>
        </div>
      </section>
      <section class="qz-doc ll-paper qz-honours" id="qzHonours" aria-labelledby="qzHonTitle">
        <header class="hon-head"><div class="ll-eyebrow">Awarded at the close of the game · printed in the Gazette</div><h2 class="ll-d2" id="qzHonTitle">The Honours List</h2><div class="ll-orn" aria-hidden="true">❧</div></header>
        <div class="hon-grid" id="qzHonGrid"></div>
      </section>
      <div class="qz-endbar" id="qzEndBar" role="group" aria-label="The end of the game">
        <div class="steps" aria-hidden="true"><i></i><i></i><i></i><span id="qzStepName"></span></div>
        <button class="ll-sec ll-sec--l" type="button" id="qzEndBack"><span class="ll-sec__t">Main menu</span></button>
        <button class="ll-act ll-act--lg" type="button" id="qzEndNext" data-ll-primary><span class="ll-act__label">The final account</span><kbd class="ll-keycap">⏎</kbd></button>
      </div>`;
    host.appendChild(this.root);
    const next = this.q("#qzEndNext");
    PA()?.build?.(next);
    LLx()?.buttons?.init?.(this.root);
    next.addEventListener("ll-commit", () => {
      if (this.step < 2) this.show(this.step + 1);
      else this.actions.playAgain();
    });
    this.q("#qzEndBack").addEventListener("ll-commit", () => {
      if (this.step === 1) this.show(0);
      else this.actions.toTitle();
    });
  }

  get isOpen(): boolean {
    return this.open_;
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.root.querySelector<T>(sel)!;
  }

  /** Open at step I with the final state. `fallen`: the seats in the order they went bankrupt, as far as this session saw. */
  enter(st: GameState, me: SeatId | null, fallen: SeatId[]): void {
    this.st = st;
    this.me = me;
    this.fallen = fallen;
    this.rows = standings(st, me, fallen);
    this.sel = this.rows[0]?.seat ?? null;
    this.q("#qzAccount").dataset.built = "";
    this.q("#qzHonours").dataset.dealt = "";
    this.root.hidden = false;
    const d = this.desk();
    if (d && !d.isOpen(this.root)) {
      (d as unknown as { closeAll?: (r: string) => void }).closeAll?.("code");
      d.open(this.root, {
        kind: "doc",
        instant: true,
        sound: false,
        focus: false as unknown as null,
        label: "The end of the game",
        onClose: (reason: string) => {
          if (reason === "code") return true;
          if (this.step > 0) this.show(this.step - 1);
          return false;
        },
      });
    }
    this.root.dataset.state = "open";
    this.open_ = true;
    this.show(0, true);
  }

  close(): void {
    this.open_ = false;
    const d = this.desk();
    if (d?.isOpen(this.root)) d.close(this.root, { reason: "code", sound: false });
    this.root.hidden = true;
  }

  private show(i: number, first = false): void {
    this.step = i;
    const docs = ["#qzFinal", "#qzAccount", "#qzHonours"];
    docs.forEach((s, k) => this.q(s).classList.toggle("is-open", k === i));
    this.root.querySelectorAll(".steps i").forEach((d, k) => d.classList.toggle("on", k === i));
    this.q("#qzStepName").textContent = STEPS[i]!.name;
    this.q("#qzEndBack .ll-sec__t").textContent = STEPS[i]!.back;
    const next = this.q("#qzEndNext");
    const lab = next.querySelector(".ll-act__label");
    const nextLabel = i === 2 && this.actions.againLabel ? this.actions.againLabel : STEPS[i]!.next;
    if (lab) lab.textContent = nextLabel;
    next.setAttribute("aria-label", nextLabel);
    next.dataset.tag = nextLabel;
    PA()?.ready?.(next, true);
    this.q("#qzEndBar").classList.add("is-on");
    const reduced = calm();
    if (i === 0) {
      const el = this.q("#qzFinal");
      el.innerHTML = this.gazetteHTML();
      el.classList.remove("spin");
      void el.offsetWidth;
      if (first && !reduced) {
        el.classList.add("spin");
        sfx("whoosh");
        later(() => {
          const P = W().PorthavenAudio;
          if (!(P && !LLx()?.audio?.muted && P.sfx("printing-press", { duration: 1.1, volume: 0.8 }))) sfx("press");
        }, 380);
        later(() => sfx("bell", 0.07), 1100);
      } else sfx("paper");
    } else if (i === 1) {
      sfx("paper");
      const el = this.q("#qzAccount");
      if (!el.dataset.built) {
        this.buildStandings();
        el.dataset.built = "1";
        later(() => this.countUp(), reduced ? 0 : 380);
      }
    } else {
      sfx("paper");
      const el = this.q("#qzHonours");
      this.buildHonours(!el.dataset.dealt);
      el.dataset.dealt = "1";
    }
    later(() => { next.focus({ preventScroll: true }); try { (window as unknown as { LL?: { tag?: { hide?: () => void } } }).LL?.tag?.hide?.(); } catch { /* none */ } }, first ? (reduced ? 0 : 1000) : 60);
  }

  private nameOf(r: Standing): string {
    return r.mine ? `${r.name} (you)` : r.name;
  }

  private gazetteHTML(): string {
    const st = this.st!;
    const res = st.result;
    const win = this.rows.find((r) => r.win) ?? null;
    const c = st.clock;
    const ed3 = mayoralty(st.config);
    const rec = ed3 ? winningElection(st) : null;
    const head = win ? (rec ? (win.mine ? "YOU ARE MAYOR OF PORTHAVEN" : `${win.name.toUpperCase()}, MAYOR OF PORTHAVEN`) : win.mine ? "THE NEW OWNER OF PORTHAVEN" : `${win.name.toUpperCase()} TAKES PORTHAVEN`) : "NO MAGNATE LEFT STANDING";
    const how = ed3
      ? rec
        ? "as Mayor of Porthaven"
        : "as the last solvent player"
      : /^Monopolist/.test(res?.reason ?? "")
        ? "as Monopolist"
        : /^Mayor/.test(res?.reason ?? "")
          ? "as Mayor of Porthaven"
          : "as the last magnate standing";
    // edition 3: the deck line names the route ("Elected 7–6 at the close of Q4 · Year 3", "after a Motion of No Confidence", "by acclamation")
    const route = rec ? routeLine(rec) : null;
    const sub = win ? `${win.mine ? "You win" : `${win.name} wins`} ${how}${route ? `: ${route.charAt(0).toLowerCase()}${route.slice(1)}` : ""}` : "The Receiver closes the last estate";
    const rows = this.rows
      .map((r, k) => `<tr class="${r.out ? "bk" : ""}"><td>${r.out ? "—" : ed3 ? (r.win ? "★" : "·") : roman(k + 1)} · ${h(r.mine ? "You" : r.name)}</td><td>${r.out ? "Bankrupt" : r.netWorth !== null ? florins(r.netWorth) : ""}</td></tr>`)
      .join("");
    const others = this.rows
      .filter((r) => !r.win)
      .map((r) => `<li><b>${h(r.mine ? "You" : r.name)}</b>${r.out ? " went to the Receiver" : `: ${r.deeds.length} ${r.deeds.length === 1 ? "deed" : "deeds"}${r.grade ? `, rated ${h(r.grade)}` : ""}`}.</li>`)
      .join("");
    const b = st.modules.bourse;
    const close = (b?.order ?? []).slice(0, 6).map((t: string) => {
      let px = 0;
      try {
        px = midPriceCents(st, t);
      } catch {
        px = 0;
      }
      return `<tr><td>${h(t)} · ${h(b.companies[t]?.name ?? t)}</td><td>${florins(px, { pence: "always" })}</td></tr>`;
    });
    const quarters = c.quarter;
    return `<div class="gz-ears"><div class="ear">THE SEASON<br>Flags out along the Ring</div><div class="mid">· FINAL EDITION ·</div><div class="ear">PRICE<br>ONE QUARTER-FLORIN</div></div>
      <h1 class="gz-mast">The Porthaven Gazette</h1>
      <div class="gz-date"><span>VOL. ${roman(c.year)} · No. ${c.quarterOfYear}</span><span>PORTHAVEN, QUARTER ${roman(c.quarterOfYear)} · YEAR ${c.year}</span></div>
      <h2 class="gz-hl" id="qzFinalHead">${h(head)}</h2>
      <div class="gz-sub">${h(sub)}</div>
      <div class="gz-by">From the Bureau of Deeds, by the Gazette's Harbour Desk</div>
      <div class="gz-cols">
        <div class="gz-col"><h5>How It Ended</h5>
          <p class="dc">${h(res?.reason ? res.reason.charAt(0).toUpperCase() + res.reason.slice(1) : "The game is over")}. ${win ? `${h(win.mine ? "You hold" : `${win.name} holds`)} ${win.deeds.length} ${win.deeds.length === 1 ? "deed" : "deeds"} and ${florins(win.cash)} in cash at the close.` : ""}</p>
          <p>The table played ${quarters} ${quarters === 1 ? "quarter" : "quarters"}, to Quarter ${roman(c.quarterOfYear)} of Year ${c.year}.</p></div>
        <div class="gz-col">${engraving(win?.ink ?? "#a3271f")}<div class="cap">${h(win ? `${win.mine ? "Your" : `${win.name}’s`} flags over the Ring.` : "The Ring at the close.")} <i>Engraved for the Gazette.</i></div>
          <h5>The Final Account</h5><table class="gz-tab fin">${rows}</table></div>
        <div class="gz-col"><h5>How the Others Fared</h5><ul>${others}</ul>
          <h5>On the Bourse Today</h5><table class="gz-tab">${close.join("")}</table></div>
      </div>`;
  }

  private buildStandings(): void {
    const st = this.st!;
    const c = st.clock;
    const win = this.rows.find((r) => r.win);
    this.q("#qzFaEb").textContent = `The Bureau of Deeds · final account · Q${c.quarterOfYear} · Year ${c.year}`;
    this.q("#qzFaLede").textContent = win ? `${st.result?.reason ? st.result.reason.charAt(0).toUpperCase() + st.result.reason.slice(1) : ""}. Net worth is the Receiver’s final count, kept for the record.` : "No magnate was left solvent. Net worth is the Receiver’s final count, kept for the record.";
    const box = this.q("#qzStandings");
    let rank = 0;
    const ed3 = mayoralty(st.config);
    box.innerHTML = this.rows
      .map((r) => {
        ++rank;
        const rk = r.out ? "—" : ed3 ? (r.win ? "★" : "·") : roman(rank);
        return `<button class="st${r.win ? " is-win" : ""}${r.out ? " is-out" : ""}" type="button" role="option" data-id="${r.seat}" aria-selected="${r.seat === this.sel}" tabindex="${r.seat === this.sel ? 0 : -1}"
          aria-label="${r.out ? "Out" : ed3 ? h(r.finish) : `Rank ${rank}`}: ${h(r.name)}, ${r.out ? "bankrupt" : r.netWorth !== null ? `net worth ${florins(r.netWorth)}` : ""}">
          <span class="rk" aria-hidden="true">${rk}</span><span class="por" data-por="${h(r.portrait)}"></span>
          <span class="nm"><b><span class="nmt" title="${h(this.nameOf(r))}">${h(this.nameOf(r))}</span> <span class="qz-inkflag" style="--c:${h(r.ink)}"></span></b><small>${h(r.finish)}</small></span>
          <span class="val" data-tag="Net worth" data-tag-v="${r.netWorth !== null ? florins(r.netWorth, { pence: "always" }) : "—"}" data-tag-d="The Receiver’s final count, for the record.">
            ${r.out ? `<span class="st-imp"></span>` : `<span class="ll-num" data-to="${r.netWorth ?? 0}">${florins(0)}</span><small>net worth</small>`}</span></button>`;
      })
      .join("");
    const L = LLx();
    box.querySelectorAll<HTMLElement>(".st-imp").forEach((s) => {
      try {
        L?.stamps?.impress?.(s, "bankrupt", { static: true, width: 170, tilt: -6, ghost: false, slam: false, label: "Bankrupt" });
      } catch {
        s.textContent = "BANKRUPT";
      }
    });
    box.querySelectorAll<HTMLElement>(".st").forEach((b) => {
      const go = () => this.select(b.dataset.id as SeatId, true);
      if (L?.press) L.press(b, { sound: null, onCommit: go });
      else b.addEventListener("click", go);
    });
    box.addEventListener("keydown", (e) => {
      const dir = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
      if (!dir) return;
      e.preventDefault();
      const ids = this.rows.map((r) => r.seat);
      const i = ids.indexOf(this.sel!);
      this.select(ids[(i + dir + ids.length) % ids.length]!, true, true);
    });
    portraits(box);
    this.renderBreakdown();
  }

  private select(id: SeatId, sound: boolean, focus = false): void {
    if (id === this.sel && !focus) return;
    this.sel = id;
    this.root.querySelectorAll<HTMLElement>(".st").forEach((b) => {
      const on = b.dataset.id === id;
      b.setAttribute("aria-selected", String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus({ preventScroll: true });
    });
    if (sound) sfx("paper");
    this.renderBreakdown();
  }

  private countUp(): void {
    const els = [...this.root.querySelectorAll<HTMLElement>("#qzStandings .ll-num[data-to]")];
    const t0 = performance.now();
    const dur = calm() ? 0 : 900;
    let lastTick = -1;
    const step = (now: number) => {
      const k = dur ? Math.min(1, (now - t0) / dur) : 1;
      const e = 1 - Math.pow(1 - k, 3);
      els.forEach((el) => {
        const to = Number(el.dataset.to);
        el.textContent = florins(k >= 1 ? to : Math.round((to * e) / 100) * 100);
      });
      if (k < 1) {
        if (Math.floor(now / 70) !== lastTick) {
          lastTick = Math.floor(now / 70);
          sfx("tick", 0.5);
        }
        requestAnimationFrame(step);
      } else {
        const pg = this.root.querySelector<HTMLElement>(".fa-l");
        const c = this.st!.clock;
        if (pg && !pg.querySelector(".fa-final")) {
          try {
            const s = LLx()?.stamps?.impress?.(pg, "filed", { word: "FINAL", top: "BUREAU OF DEEDS", bottom: `Q${c.quarterOfYear} · YEAR ${c.year}`, width: 190, at: { x: 610, y: 828 }, tilt: -6, ghost: false, sound: true });
            s?.classList?.add("fa-final");
            s?.setAttribute?.("aria-hidden", "true");
          } catch {
            /* the stamp is a flourish */
          }
        }
      }
    };
    requestAnimationFrame(step);
  }

  /** The selected magnate: at most three big facts (net worth, cash, deeds held), then what they held. */
  private renderBreakdown(): void {
    const box = this.q("#qzBreakdown");
    const r = this.rows.find((x) => x.seat === this.sel);
    if (!r) {
      box.innerHTML = "";
      return;
    }
    const who = `<div class="bd-who"><span class="por" data-por="${h(r.portrait)}"></span><div><div class="ll-eyebrow">${r.out ? "The Receiver’s account" : "At the close"}</div><h3>${h(this.nameOf(r))} <span class="qz-inkflag" style="--c:${h(r.ink)}"></span></h3></div></div>`;
    const big = (label: string, v: string, cls = "") => `<div class="bd-big"><span class="ll-small">${label}</span><span class="ll-num${cls}">${v}</span></div>`;
    const facts = r.out
      ? `<div class="bd-facts">${big("Net worth", r.netWorth !== null ? florins(r.netWorth) : "nil")}</div><p class="bd-recv">The estate went to the Receiver, who sold what it held and paid the creditors in order. The seat left the table.</p>`
      : `<div class="bd-facts">${big("Net worth", r.netWorth !== null ? florins(r.netWorth) : "—", r.netWorth !== null && r.netWorth < 0 ? " ll-num--owe" : "")}${big("Cash in hand", florins(r.cash))}${big("Deeds held", String(r.deeds.length))}</div>`;
    const deeds = r.deeds.length
      ? `<div class="bd-sec">Deeds</div><div class="bd-cols${r.deeds.length > 18 ? " is-three" : r.deeds.length > 9 ? " is-two" : ""}">${r.deeds
          .map((d) => `<div class="bd-row"><span></span><span>${h(d.name)}<span class="ct">${[BOARD[d.square]?.kind === "street" ? LEVELS[d.level] ?? "" : "", d.mortgaged ? "mortgaged" : ""].filter(Boolean).join(" · ")}</span></span></div>`)
          .join("")}</div>`
      : "";
    const shares = r.shares.length
      ? `<div class="bd-sec">Shares</div>${r.shares.map((s) => `<div class="bd-row"><span></span><span>${h(s.ticker)}</span><span class="dots"></span><span class="v">${s.qty} shares</span></div>`).join("")}`
      : "";
    box.innerHTML = `<div class="bd-top">${who}</div>${facts}<div class="bd-list ll-scroll">${deeds}${shares}${!deeds && !shares && !r.out ? `<p class="bd-recv">Nothing held but cash.</p>` : ""}</div>`;
    portraits(box);
  }

  private buildHonours(deal: boolean): void {
    const g = this.q("#qzHonGrid");
    const list = honours(this.rows, this.fallen);
    const rot = [-0.5, 0.4, -0.3, 0.3, -0.4, 0.5];
    const reduced = calm();
    g.innerHTML = list
      .map((a, k) => {
        const p = this.rows.find((r) => r.seat === a.seat)!;
        return `<article class="hon${deal && !reduced ? " deal" : ""}" style="--rot:${rot[k]}deg; --d:${(k * 0.09).toFixed(2)}s" aria-labelledby="qzHon-${k}">
          <span class="k">${h(a.from)}</span>${rosette(p.ink, a.icon)}<h3 id="qzHon-${k}">${h(a.title)}</h3>
          <p>${h(a.cite)}</p>
          <div class="who"><span class="por" data-por="${h(p.portrait)}"></span><b>${h(p.mine ? "You" : p.name)} <span class="qz-inkflag" style="--c:${h(p.ink)}"></span></b><span class="fig">${h(a.fig)}</span></div></article>`;
      })
      .join("");
    portraits(g);
    if (deal && !reduced) list.forEach((_, k) => later(() => sfx("paper"), 120 + k * 90));
  }
}

/** Engraved portraits (docs/art/portraits.js) into every [data-por] under `root`. */
export function portraits(root: HTMLElement): void {
  const P = W().PorthavenPortraits;
  if (!P) return;
  root.querySelectorAll<HTMLElement>("[data-por]").forEach((el) => {
    const id = el.dataset.por!;
    if ((el as unknown as { _por?: string })._por === id) return;
    (el as unknown as { _por?: string })._por = id;
    const w = Math.round(parseFloat(getComputedStyle(el).width)) || 56;
    try {
      const cv = P.render(id, w, { frame: "oval", ink: "#2a1f16", dpr: Math.max(2, devicePixelRatio || 1) });
      cv.setAttribute("aria-hidden", "true");
      el.innerHTML = "";
      el.appendChild(cv);
    } catch {
      /* the frame stays empty */
    }
  });
}
