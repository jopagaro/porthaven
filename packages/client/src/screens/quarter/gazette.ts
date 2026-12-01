/**
 * The quarter-end ceremony (docs/ui/gazette.html, the approved look): the press room, the edition spinning in, the
 * clerk's slip with the player's own postings, then Continue (night passes, the new season comes).
 *
 * The edition is built from the quarter's events (edition.ts); this file only draws it. Every number on the page
 * is one the engine posted or printed. The slip states the player's postings and the cash carried; nothing on it
 * looks ahead.
 */
import { florins } from "../../game/money";
import type { PanelDesk } from "../../game/kit";
import { LEVELS, SEASON, pct, roman, type Edition } from "./edition";

/* eslint-disable @typescript-eslint/no-explicit-any */
const W = () => window as any;
const K = () => W().Kit;
const LLx = () => W().LL;
const PA = () => W().PA ?? LLx()?.actions;
const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const calm = () => !!(K()?.reduced || document.documentElement.classList.contains("ll-rm"));
const sfx = (n: string, ...a: unknown[]) => {
  try {
    K()?.sfx?.[n]?.(...a);
  } catch {
    /* sound is a nicety */
  }
};
const pha = (n: string, o?: Record<string, unknown>) => {
  const P = W().PorthavenAudio;
  if (!P || LLx()?.audio?.muted) return null;
  try {
    return P.sfx(n, o);
  } catch {
    return null;
  }
};
const signed = (c: number) => (c < 0 ? "−" : "+") + florins(Math.abs(c), { pence: "always" });

const DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <pattern id="qzH" width="6" height="3.6" patternUnits="userSpaceOnUse"><path d="M0 1.8H6" stroke="#1e1d1a" stroke-width=".6"/></pattern>
  <pattern id="qzD" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#e7e0ca"/><path d="M0 0V4" stroke="#1e1d1a" stroke-width="1.1"/></pattern>
  <pattern id="qzX" width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="4" height="4" fill="#c9c1a8"/><path d="M0 0V4M0 0H4" stroke="#1e1d1a" stroke-width=".9"/></pattern></defs></svg>`;

const ROOM_HTML = `${DEFS}
  <section class="qz-press" id="qzPress" aria-label="The press room">
    <div class="pr-lamp"></div>
    <div class="pr-steps" id="qzSteps"><span>Interest</span><span>Land tax</span><span>Dividends</span><span>The Bourse</span><span>The Council</span><span>The Exchequer</span><span>Ratings</span></div>
    <div class="pr-cut" id="qzCutWire"><div class="pr-wire"><div class="pr-tape"><span id="qzWire"></span></div><div class="pr-head" id="qzHead"><i></i></div></div></div>
    <div class="pr-cut" id="qzCutForme"><div class="pr-forme"><div class="pr-type lead" id="qzLead"></div><div class="pr-type inked" id="qzInk"></div><div class="pr-lines" id="qzLines"></div><div class="pr-roller"></div></div></div>
    <div class="pr-cut" id="qzCutPress"><div class="pr-roll up"></div><div class="pr-web"><div class="pr-run" id="qzRun"></div></div><div class="pr-roll dn"></div></div>
    <div class="pr-cap"><span class="t" id="qzCapT"></span><span class="d" id="qzCapD"></span></div>
    <div class="pr-skip"><span class="ll-kbd">Click</span>or<span class="ll-kbd">Space</span>to skip</div>
  </section>
  <article class="qz-gz" id="qzGz" aria-labelledby="qzHl"></article>
  <aside class="qz-slip ll-paper ll-paper--manila" id="qzSlip" aria-labelledby="qzSlT"></aside>
  <div class="qz-bar" id="qzBar">
    <button class="ll-act ll-act--lg" id="qzCont" type="button" data-sound="clunk"><span class="ll-act__label">Continue</span><kbd class="ll-keycap">Space</kbd></button>
    <div class="gz-hints"><span><span class="ll-kbd">⏎</span>continue</span><span><span class="ll-kbd">M</span>sound</span></div>
  </div>`;

function inkPlinth(lv: number): string {
  const h = [0, 10, 18, 28, 40][Math.max(0, Math.min(4, lv))]!;
  const top = (y: number) => `M31 ${33 - y} L48 ${41 - y} L31 ${49 - y} L14 ${41 - y}Z`;
  const bldg = h
    ? `<path d="M14 ${41 - h} L31 ${49 - h} L31 49 L14 41Z" fill="url(#qzD)" stroke="#1e1d1a" stroke-width="1.1"/><path d="M31 ${49 - h} L48 ${41 - h} L48 41 L31 49Z" fill="url(#qzX)" stroke="#1e1d1a" stroke-width="1.1"/><path d="${top(h)}" fill="#e7e0ca" stroke="#1e1d1a" stroke-width="1.1"/>`
    : "";
  return `<svg viewBox="0 0 62 58" aria-hidden="true"><path d="M31 32 L58 44 L31 56 L4 44Z" fill="#e7e0ca" stroke="#1e1d1a" stroke-width="1.1"/><path d="M4 44 L31 56 L31 58 L4 46Z" fill="#1e1d1a"/><path d="M31 56 L58 44 L58 46 L31 58Z" fill="#1e1d1a" opacity=".7"/>${bldg}</svg>`;
}

const arrow = (bp: number) => (bp > 0 ? "▲" : bp < 0 ? "▼" : "·");
const chg = (bp: number) => `${arrow(bp)} ${Math.abs(bp / 100).toFixed(1)}%`;

export interface PaperNames {
  /** The seat's ink id for an owner (for the permit's swatch), or null. */
  ink(owner: string | null): string | null;
  name(owner: string | null): string;
}

export function editionHTML(e: Edition, names: PaperNames): string {
  const date = `PORTHAVEN, AT THE CLOSE OF QUARTER ${roman(e.quarterOfYear)}, YEAR ${e.year}`;
  // column 1: land values and construction
  const wards = e.wards.length
    ? `<table class="gz-lvi">${e.wards
        .map(
          (w) =>
            `<tr class="gz-tip" tabindex="0" data-tag="${esc(w.name)}" data-tag-v="Land value index ${(w.lviMillis / 1000).toFixed(3)}" data-tag-d="${esc(`${chg(w.deltaBp)} at this close.${w.blighted ? " Blighted." : ""}${w.gentrified ? " Gentrified." : ""}`)}"><td>${esc(w.name)}${w.blighted ? ` <i>blighted</i>` : w.gentrified ? ` <i>gentrified</i>` : ""}</td><td class="n">${(w.lviMillis / 1000).toFixed(2)}</td><td class="c">${chg(w.deltaBp)}</td></tr>`,
        )
        .join("")}</table>`
    : `<p class="gz-also">The Assessor printed no new land values.</p>`;
  const permits = e.permits.slice(0, 3);
  const permitsHTML = permits.length
    ? `<ul class="gz-permits">${permits
        .map((p) => {
          const ink = names.ink(p.owner);
          const lvl = LEVELS[p.level] ?? `level ${p.level}`;
          return `<li tabindex="0" class="gz-tip" data-tag="${esc(p.name)}" data-tag-v="${esc(lvl)}${p.done ? ", finished" : ", begun"}" data-tag-d="${esc(`${names.name(p.owner)}${p.cost !== null ? ` · build cost ${florins(p.cost)}` : ""}`)}">${inkPlinth(p.level)}<span><span class="n">${esc(p.name)}</span><span class="w">${ink ? `<span class="qz-inkflag" style="--c:${esc(ink)}"></span>` : ""}${esc(names.name(p.owner))} · ${esc(lvl)}</span><span class="r">${p.done ? "Finished at the close" : "Work begun"}${p.cost !== null ? ` · <b>${florins(p.cost)}</b>` : ""}</span></span></li>`;
        })
        .join("")}</ul>${e.permits.length > 3 ? `<p class="gz-also">and ${e.permits.length - 3} more on the Ring.</p>` : ""}`
    : `<p class="gz-also">No building began on the Ring this quarter.</p>`;

  // column 2: the city, bankruptcies, the Council, the land sale
  const news = e.news.slice(0, 4);
  const busts = e.bankruptcies.length
    ? `<p class="gz-kick">The Receiver</p><ul class="gz-news">${e.bankruptcies
        .map((b) => `<li><b>${esc(b.mine ? "You" : b.name)}</b> ${b.mine ? "are" : "is"} declared bankrupt${b.writtenOff ? `; ${florins(b.writtenOff)} written off` : ""}.</li>`)
        .join("")}</ul>`
    : "";
  const newsHTML = news.length ? `<ul class="gz-news">${news.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : `<p class="gz-also">A quiet quarter in the wards.</p>`;
  const votes = e.votes.slice(0, 4);
  const votesHTML = votes.length
    ? `<ul class="gz-votes">${votes
        .map((v) => {
          const tally = "y".repeat(v.yes) + "n".repeat(v.no) + "a".repeat(v.abstain);
          const word = v.vetoed ? "VETOED" : v.passed ? "CARRIED" : "DEFEATED";
          return `<li tabindex="0" class="gz-tip" data-tag="${esc(v.title)}" data-tag-v="${word} ${v.yes}–${v.no}${v.abstain ? `, ${v.abstain} abstaining` : ""}" data-tag-d="${esc(v.sponsor ? `Tabled by ${v.sponsor}.` : "Tabled by the Council.")}"><div class="top"><span class="m">${esc(v.title)}</span><span class="v${v.passed ? "" : " no"}">${word} ${v.yes}–${v.no}</span></div><div class="bot"><span class="gz-tally" aria-hidden="true">${[...tally].map((c) => `<i class="${c}"></i>`).join("")}</span><span class="e">${esc(v.sponsor ? `Tabled by ${v.sponsor}` : "Tabled by the Council")}</span></div></li>`;
        })
        .join("")}</ul>`
    : `<p class="gz-also">No motion came to a vote.</p>`;
  // rules edition 3: the vote for Mayor, and the mood ledger in the engine's words
  const city = e.city;
  const electionHTML = city?.election ? `<p class="gz-elect">${esc(city.election.tally)}</p>` : "";
  const sgn = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "0");
  const moodHTML =
    city && city.mood.length
      ? `<p class="gz-kick gz-kick--gap">The mood of the city</p><ul class="ll-leaders gz-mood">${city.mood
          .slice(0, 4)
          .map((m) => `<li><span>${esc(m.label)}</span><span class="ll-dots"></span><span class="${m.delta < 0 ? "dn" : "up"}">${sgn(m.delta)}</span></li>`)
          .join("")}${city.mood.length > 4 ? `<li><span>${city.mood.length - 4} more</span><span class="ll-dots"></span><span>${sgn(city.mood.slice(4).reduce((a, m) => a + m.delta, 0))}</span></li>` : ""}${city.moodTo !== null ? `<li class="tot"><span>Public mood at the close</span><span class="ll-dots"></span><span>${city.moodTo} of 100</span></li>` : ""}</ul>`
      : "";
  const sales = e.sales.length
    ? `<p class="gz-kick">Government land sale</p><ul class="gz-sales">${e.sales
        .map((s) => {
          const r = s.result === null ? "bids still sealed" : s.result === "unsold" ? `no bid at the reserve; kept by ${esc(s.holder)}` : `sold to <b>${esc(s.result.buyer)}</b> for ${florins(s.result.price)}`;
          return `<li><span class="n">${esc(s.name)}</span><span class="d">Reserve ${florins(s.reserve)} · ${r}</span></li>`;
        })
        .join("")}</ul>`
    : "";

  // column 3: the Bourse and the Exchequer
  const movers = e.movers.length
    ? `<ul class="gz-movers">${e.movers
        .map((m) => {
          const sub = m.held
            ? `<span class="fist" aria-hidden="true">☞</span>You hold ${m.held}`
            : m.dps
              ? `Div. ${florins(m.dps, { pence: "always" })} a share`
              : m.eps !== null
                ? `Earnings ${florins(Math.round(m.eps), { pence: "always" })} a share`
                : "";
          const d = [m.eps !== null ? `Earnings per share ${florins(Math.round(m.eps), { pence: "always" })}` : "", m.earnings !== null ? `earnings ${florins(m.earnings)}` : "", m.dps ? `dividend ${florins(m.dps, { pence: "always" })} a share` : ""].filter(Boolean).join(" · ");
          return `<li class="${m.held ? "is-you" : ""}" tabindex="0" data-tag="${esc(m.ticker)} · ${esc(m.name)}" data-tag-v="${florins(m.refCents, { pence: "always" })} ${chg(m.changeBp)}" data-tag-d="${esc(d || "Reported at the close.")}"><span class="t">${esc(m.ticker)}</span><span class="nm">${esc(m.name)}</span><span class="px">${florins(m.refCents, { pence: "always" }).replace("ƒ", "ƒ")}</span><span class="sub">${sub}</span><span class="ch">${chg(m.changeBp)}</span></li>`;
        })
        .join("")}</ul>`
    : `<p class="gz-also">The Bourse posted no new prices.</p>`;
  const rate = e.rate
    ? `<div class="row"><span class="rate gz-tip" tabindex="0" data-tag="Base rate" data-tag-v="${pct(e.rate.toBp)}" data-tag-d="Set by the Exchequer at this close.">${pct(e.rate.toBp)}</span><span class="was">was ${pct(e.rate.fromBp)} <span aria-hidden="true">${arrow(e.rate.toBp - e.rate.fromBp)}</span></span></div>`
    : "";
  const minutes = e.minutes ? `<p>“${esc(e.minutes)}”</p>` : "";

  return `<header>
      <div class="gz-ears"><div class="gz-ear"><b>THE SEASON</b>${esc(cap(SEASON[e.quarterOfYear - 1] ?? ""))} in Porthaven.</div><div class="gz-est">· ESTABLISHED MDCCCXCVI ·<div class="ll-orn">❦</div></div><div class="gz-ear"><b>QUARTER-END EDITION</b>Price one quarter-florin. Late city.</div></div>
      <div class="gz-mast" role="presentation">The Porthaven Gazette</div>
      <div class="gz-date"><span>VOL. ${roman(e.year)} · No. ${e.quarterOfYear}</span><span>${date}</span><span>FOUR PAGES</span></div>
      <h2 class="gz-hl" id="qzHl">${esc(e.headline)}</h2>
      <p class="gz-deck">${esc(e.deck)}</p>
    </header>
    <div class="gz-cols">
      <section class="gz-col" aria-label="Land values and construction">
        <p class="gz-kick">Land values · the Assessor</p>${wards}
        <p class="gz-kick gz-kick--gap">Construction</p>${permitsHTML}
      </section>
      <section class="gz-col" aria-label="The city and the Council">
        ${busts}<p class="gz-kick">The city</p>${newsHTML}
        <div class="gz-council"><p class="gz-kick">The Council sits</p>${votesHTML}${electionHTML}</div>
        ${moodHTML}
        ${sales}
      </section>
      <section class="gz-col" aria-label="The Bourse and the Exchequer">
        <p class="gz-kick">The Bourse · at the close</p>${movers}
        ${rate || minutes ? `<div class="gz-min"><div class="row"><span class="lab">The Exchequer minutes</span></div>${rate}${minutes}</div>` : ""}
      </section>
    </div>
    <footer class="gz-foot"><span>Notices, the Docket and the shipping list: page 4</span><span>Printed at the Gazette Building, Quay Street</span></footer>`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function slipHTML(e: Edition, nextQ: number): string {
  const s = e.slip;
  const q = `Q${e.quarterOfYear}`;
  const nq = `Q${((nextQ - 1) % 4) + 1}`;
  if (!s) return "";
  const lines = s.lines.length
    ? s.lines
        .map(
          (l, i) =>
            `<li id="qzL${i}" tabindex="0" data-tag="${esc(l.label)}" data-tag-v="${signed(l.cents)}" data-tag-d="Posted at the close of ${q}."><span>${esc(l.label)}${l.sub ? `<small>${esc(l.sub)}</small>` : ""}</span><span class="ll-dots"></span><span class="${l.cents > 0 ? "in" : "out"}">${signed(l.cents)}</span></li>`,
        )
        .join("")
    : `<li class="memo is-on"><span>Nothing was posted to your account at the close.</span></li>`;
  const grade = s.grade
    ? `<div class="sl-rate"><span class="ll-rating ll-rating--sm" data-grade="${esc(s.grade)}">${esc(s.grade)}</span><span>Rating <b>${esc(s.grade)}</b>${s.gradeFrom ? `, was ${esc(s.gradeFrom)}` : ", unchanged"}</span></div>`
    : "";
  return `<span class="ll-clip" aria-hidden="true"></span>
    <span class="ll-eyebrow">From the clerk’s desk · ${q}</span>
    <h2 class="sl-title" id="qzSlT">Your Quarter</h2>
    <p class="sl-sum">Cash before the close <b>${florins(s.before, { pence: "always" })}</b>.</p>
    <ul class="ll-leaders sl-led" id="qzLedger">${lines}</ul>
    <div class="sl-carry">
      <span class="ll-eyebrow">Cash carried into ${nq}</span>
      <div id="qzSlipCash" tabindex="0" data-tag="Cash carried into ${nq}" data-tag-v="${florins(s.carried, { pence: "always" })}"></div>
      ${grade}
    </div>`;
}

export interface PlayOptions {
  /** Skip the press room and post the slip at once (the player is skipping, or the motion is calm). */
  quick: boolean;
  /** The quarter that opens next (for Continue's label and the night card). */
  nextQuarter: number;
  /** Close by itself after this many ms (spectating a game the player is out of). */
  autoCloseMs?: number;
  names: PaperNames;
}

/**
 * The ceremony, mounted once in the quarter screen's element. play() resolves when the player continues (or abort()
 * is called: a load or a new game supersedes the quarter).
 */
export class GazetteRoom {
  readonly el: HTMLElement;
  readonly night: HTMLElement;
  private run = 0;
  private phase: "idle" | "press" | "read" | "turning" = "idle";
  private skipPress: (() => void) | null = null;
  private fastPost = false;
  private finish: (() => void) | null = null;

  constructor(
    private host: HTMLElement,
    private desk: () => PanelDesk | null,
  ) {
    this.el = document.createElement("div");
    this.el.className = "qz-room";
    this.el.id = "qzRoom";
    this.el.setAttribute("aria-label", "The quarter-end Gazette");
    this.el.setAttribute("data-ll-panel", "");
    this.el.hidden = true;
    this.el.innerHTML = ROOM_HTML;
    host.appendChild(this.el);
    this.night = document.createElement("div");
    this.night.className = "qz-night";
    this.night.setAttribute("aria-hidden", "true");
    this.night.innerHTML = `<div class="nt"><b></b><span></span></div>`;
    host.appendChild(this.night);
    const cont = this.q("#qzCont");
    PA()?.build?.(cont);
    cont.addEventListener("ll-commit", () => void this.continue());
    this.q("#qzPress").addEventListener("click", () => this.skip());
    this.q("#qzSlip").addEventListener("click", () => {
      this.fastPost = true;
    });
    // Space or Enter: skip the press room, then continue (the Game lets Space through while the Gazette holds the queue)
    addEventListener("keydown", (e) => {
      if (this.phase === "idle" || (e.key !== " " && e.key !== "Enter") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.target === cont || e.repeat) return;
      if (this.phase === "press") {
        e.preventDefault();
        this.skip();
      } else if (this.phase === "read" && document.activeElement !== cont) {
        e.preventDefault();
        void this.continue();
      }
    });
    this.q("#qzLines").innerHTML = Array.from({ length: 4 }, () => `<div>${"<i></i>".repeat(6)}</div>`).join("");
  }

  get isOpen(): boolean {
    return this.phase !== "idle";
  }

  private q<T extends HTMLElement = HTMLElement>(sel: string): T {
    return this.el.querySelector<T>(sel)!;
  }

  /** Esc: skip the press room or the posting; once the paper is read, Esc continues. */
  escape(): void {
    if (this.phase === "press") this.skip();
    else if (this.phase === "read") void this.continue();
  }

  private skip(): void {
    this.fastPost = true;
    const f = this.skipPress;
    this.skipPress = null;
    f?.();
  }

  abort(): void {
    this.run++;
    this.close(true);
    const f = this.finish;
    this.finish = null;
    f?.();
  }

  async play(e: Edition, o: PlayOptions): Promise<void> {
    const r = ++this.run;
    const alive = () => r === this.run;
    this.fastPost = o.quick;
    const reduced = calm();
    const gz = this.q("#qzGz");
    const slip = this.q("#qzSlip");
    const bar = this.q("#qzBar");
    const cont = this.q("#qzCont");
    gz.innerHTML = editionHTML(e, o.names);
    slip.innerHTML = slipHTML(e, o.nextQuarter);
    slip.hidden = !e.slip;
    LLx()?.hydrate?.(gz);
    LLx()?.hydrate?.(slip);
    gz.className = "qz-gz";
    slip.classList.remove("is-shown", "is-in");
    bar.classList.remove("is-on");
    const label = cont.querySelector(".ll-act__label");
    if (label) label.textContent = `Continue to Q${((o.nextQuarter - 1) % 4) + 1}`;
    cont.setAttribute("data-tag", label?.textContent ?? "Continue");
    cont.setAttribute("data-tag-d", "Close the edition and turn to the new quarter.");
    PA()?.disable?.(cont, "The clerk is still posting the quarter.");
    const done = new Promise<void>((res) => (this.finish = res));

    this.el.hidden = false;
    this.desk()?.open(this.el, {
      kind: "doc",
      instant: true,
      sound: false,
      focus: false as unknown as null,
      label: "The Gazette",
      onClose: (reason: string) => {
        if (this.phase === "idle" || reason === "code") return true;
        this.escape();
        return false;
      },
    });
    this.el.dataset.state = "open";

    // 1 · the press room
    this.phase = "press";
    if (!o.quick && !reduced) await this.montage(e, alive);
    if (!alive()) return done;
    this.q("#qzPress").classList.remove("is-on");

    // 2 · the edition spins in, 3 · the slip
    this.phase = "read";
    void gz.offsetWidth;
    gz.classList.add("is-shown", reduced || o.quick ? "fade" : "spin");
    if (!reduced && !o.quick) {
      sfx("whoosh");
      setTimeout(() => alive() && sfx("paper"), 820);
    }
    await sleep(reduced || o.quick ? 200 : 1050);
    if (!alive()) return done;
    gz.classList.remove("spin", "fade");
    if (e.slip) {
      slip.classList.add("is-shown");
      void slip.offsetWidth;
      if (!reduced) slip.classList.add("is-in");
      sfx("paper");
    }
    bar.classList.add("is-on");
    PA()?.enable?.(cont);
    PA()?.guard?.(cont);
    cont.focus({ preventScroll: true });
    // the key's hang tag (opened by keyboard focus) would sit over the Exchequer's column: it waits for a hover
    try { LLx()?.tag?.hide?.(); } catch { /* none */ }
    await sleep(reduced ? 100 : 400);
    if (!alive()) return done;
    if (e.slip) await this.settle(e, alive);
    if (!alive()) return done;
    PA()?.ready?.(cont);
    if (o.autoCloseMs) setTimeout(() => alive() && this.phase === "read" && void this.continue(), o.autoCloseMs);
    return done;
  }

  private async montage(e: Edition, alive: () => boolean): Promise<void> {
    const p = this.q("#qzPress");
    const steps = [...p.querySelectorAll<HTMLElement>("#qzSteps span")];
    p.classList.add("is-on");
    p.querySelectorAll(".pr-cut").forEach((c) => c.classList.remove("is-on", "is-roll", "is-run"));
    steps.forEach((s) => s.classList.remove("is-lit"));
    const cut = (id: string) => p.querySelectorAll(".pr-cut").forEach((c) => c.classList.toggle("is-on", c.id === id));
    const cap = (t: string, d: string) => {
      this.q("#qzCapT").textContent = t;
      this.q("#qzCapD").textContent = d;
    };
    let lit = 0;
    const litT = setInterval(() => {
      if (lit < steps.length) steps[lit++]!.classList.add("is-lit");
    }, 900);
    const end = () => {
      clearInterval(litT);
      steps.forEach((s) => s.classList.add("is-lit"));
    };
    let skipped = false;
    const sk = new Promise<void>((res) => (this.skipPress = () => ((skipped = true), res())));
    const step = (ms: number) => Promise.race([sleep(ms), sk]);
    const stop = () => !alive() || skipped;
    const qn = roman(e.quarterOfYear);
    const wire = `PORTHAVEN WIRE · Q${e.quarterOfYear} CLOSES · ${e.rate ? `BASE RATE ${pct(e.rate.toBp)}` : "THE GAZETTE GOES TO PRESS"} ·`;
    const short = e.headline.split(/[;:]/)[0]!.slice(0, 26).toUpperCase();
    this.q("#qzLead").textContent = this.q("#qzInk").textContent = short;
    const fs = `${Math.round(128 * Math.min(1, 15 / Math.max(1, short.length)))}px`;
    this.q("#qzLead").style.fontSize = this.q("#qzInk").style.fontSize = fs;
    this.q("#qzHead").dataset.no = `GAZETTE WIRE · No. ${e.quarterOfYear}`;
    const pg = `<div class="pr-pg"><div class="pr-pg-ear"><span>VOL. ${roman(e.year)} · No. ${e.quarterOfYear}</span><span>CLOSE OF QUARTER ${qn}</span></div><div class="pr-pg-mast">The Porthaven Gazette</div><div class="pr-pg-hl">${esc(e.headline)}</div><div class="pr-pg-cols"><i></i><span><b></b><i style="display:block;height:60%;margin-top:14px"></i></span><i></i></div></div>`;
    this.q("#qzRun").innerHTML = pg.repeat(6);

    cut("qzCutWire");
    cap("11.48 p.m. · The wire room", "The Exchequer’s figure comes down the line");
    this.q("#qzHead").classList.add("is-tick");
    const wireEl = this.q("#qzWire");
    await Promise.race([K()?.type ? K().type(wireEl, wire, { speed: 40, keepCaret: true }) : ((wireEl.textContent = wire), Promise.resolve()), sk]);
    this.q("#qzHead").classList.remove("is-tick");
    if (stop()) return end();
    sfx("ding");
    await step(1100); // the designer: slow enough to read (2026-11-27)
    if (stop()) return end();
    cut("qzCutForme");
    cap("11.53 p.m. · The composing room", "The compositors set the late edition");
    await step(1200);
    if (stop()) return end();
    this.q("#qzCutForme").classList.add("is-roll");
    sfx("slide");
    await step(1700);
    if (stop()) return end();
    sfx("clunk");
    await step(600);
    if (stop()) return end();
    cut("qzCutPress");
    cap("11.58 p.m. · The press hall", "The presses roll");
    this.q("#qzCutPress").classList.add("is-run");
    if (!pha("printing-press", { duration: 2.2 })) {
      sfx("press");
      setTimeout(() => alive() && !skipped && sfx("press"), 780);
    }
    await step(2800);
    end();
  }

  private async settle(e: Edition, alive: () => boolean): Promise<void> {
    const s = e.slip!;
    const odo = this.q("#qzSlipCash");
    const k = K();
    const reduced = calm();
    let cash = s.before;
    const show = (v: number) => k?.odometer?.(odo, v / 100, { decimals: 2 });
    odo.innerHTML = "";
    (odo as unknown as { _odo: unknown })._odo = null;
    (odo as unknown as { _odoS: unknown })._odoS = null;
    odo.dataset.value = String(s.before / 100);
    show(s.before);
    const gap = (ms: number) => (this.fastPost ? Promise.resolve() : sleep(reduced ? Math.max(200, ms) : ms));
    for (let i = 0; i < s.lines.length; i++) {
      if (!alive()) return;
      const li = this.q(`#qzL${i}`);
      li.classList.add("is-on");
      const l = s.lines[i]!;
      cash += l.cents;
      if (this.fastPost) {
        show(cash);
        continue;
      }
      sfx("tick", 0.8);
      await gap(160);
      if (k?.cash) await k.cash(odo, cash / 100, { from: li, onPaper: true, decimals: 2 });
      else show(cash);
      await gap(220);
    }
    this.el.querySelectorAll("#qzLedger li").forEach((li) => li.classList.add("is-on"));
    show(s.carried);
    await gap(380);
    if (!alive()) return;
    const L = LLx();
    try {
      const at = k.toStage(odo);
      const s0 = k.toStage(this.q("#qzSlip"));
      L?.cards?.impress?.(this.q("#qzSlip"), {
        text: "SETTLED",
        sub: `CLOSE OF Q${e.quarterOfYear}`,
        color: "blue",
        shape: "rect",
        at: { x: 316, y: at.y - s0.top + (at.h ?? 60) / 2 + 46 },
        tilt: -9,
        size: 140,
        sound: !pha("stamp", { delay: 0.05 }),
      });
    } catch {
      /* the stamp is a flourish */
    }
  }

  /** Continue: the paper is filed, the slip flies to the cash plate, night passes. Resolves play(). */
  async continue(): Promise<void> {
    if (this.phase !== "read") return;
    this.phase = "turning";
    this.fastPost = true;
    const r = this.run;
    const cont = this.q("#qzCont");
    PA()?.ready?.(cont, false);
    PA()?.disable?.(cont, "Turning to the new quarter.");
    LLx()?.tag?.hide?.();
    this.q("#qzBar").classList.remove("is-on");
    const gz = this.q("#qzGz");
    const sl = this.q("#qzSlip");
    if (!calm()) {
      const k = K();
      try {
        const a = k.toStage(gz);
        const book = document.querySelector(".ll-door--book") ?? document.querySelector("#doorsHost");
        const plate = document.querySelector("#youPlate");
        const bk = book ? k.toStage(book) : { x: 120, y: 1020 };
        const pl = plate ? k.toStage(plate) : { x: 200, y: 100 };
        const s = k.toStage(sl);
        sfx("whoosh");
        gz.animate([{ transform: "rotate(-.5deg)", opacity: 1 }, { transform: `translate(${bk.x - a.x}px,${bk.y - a.y}px) scale(.05) rotate(-14deg)`, opacity: 0.3 }], { duration: 640, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" });
        if (!sl.hidden) sl.animate([{ transform: "rotate(1.1deg)", opacity: 1 }, { transform: `translate(${pl.x - s.x}px,${pl.y - s.y}px) scale(.12) rotate(-8deg)`, opacity: 0.3 }], { duration: 600, delay: 90, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" });
      } catch {
        /* the flight is a flourish */
      }
      await sleep(560);
    }
    if (r !== this.run) return;
    this.nightOn();
    sfx("bell", 0.07);
    await sleep(calm() ? 200 : 520);
    if (r !== this.run) return;
    this.close(false);
    const f = this.finish;
    this.finish = null;
    f?.();
  }

  /** The night card over the city while the new quarter is applied. */
  setNight(title: string, sub: string): void {
    this.night.querySelector("b")!.textContent = title;
    this.night.querySelector("span")!.textContent = sub;
  }
  nightOn(): void {
    this.night.classList.add("is-on");
  }
  nightOff(): void {
    this.night.classList.remove("is-on");
  }

  private close(instant: boolean): void {
    this.phase = "idle";
    this.skipPress = null;
    const gz = this.q("#qzGz");
    const sl = this.q("#qzSlip");
    gz.getAnimations().forEach((a) => a.cancel());
    sl.getAnimations().forEach((a) => a.cancel());
    gz.className = "qz-gz";
    sl.classList.remove("is-shown", "is-in");
    this.q("#qzPress").classList.remove("is-on");
    this.q("#qzBar").classList.remove("is-on");
    const d = this.desk();
    if (d?.isOpen(this.el)) d.close(this.el, { reason: "code", sound: false });
    if (instant) this.nightOff();
    setTimeout(() => {
      if (this.phase === "idle") this.el.hidden = true;
    }, 300);
  }
}
