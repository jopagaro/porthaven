/**
 * Chapter V's pages, as HTML, from the facts (facts.ts) and the Docket. The markup and classes are
 * docs/ui/book-cityhall.html's (the approved look), scoped under .hc; the words are facts and the engine's own terms.
 *
 * Gone from the mock-up, by the designer's information rule: the pass odds and the thirteen "lean" pips, "Against you"
 * / "In your favour" tags, "See the swing votes", the municipalisation risk meter, "What 52 does for you now", the
 * threshold explanations, "closest in the chamber", every "if granted" projection and royalty estimate, and the
 * trait explanations (the trait names link to the Almanac instead).
 */
import type { DocketItem } from "@lien/engine";
import { florins } from "../../game/money";
import {
  FEMALE,
  councillorLines,
  factHint,
  matchFilter,
  rivalFilter,
  qLabel,
  roman,
  rollCall,
  stanceLines,
  tableLines,
  TRAIT_NAME,
  utilityLines,
  type CouncillorFact,
  type HallFacts,
  type MotionFact,
  type RivalFact,
  type SeatFact,
  type UtilityFact,
} from "./facts";
import type { Stance, Trait } from "@lien/engine/src/modules/politics/state";
import { clubLines, endorseLines, noConfidenceLine, shortCllr, type MayorFacts } from "./mayoralty";

export type HallPage = "hall" | "hall-council" | "hall-utils" | "hall-scandal" | "hall-rivals" | "hall-gazette" | "hall-mayor";
/** The Mayoralty spread (pp. 53–54) is offered only in an edition-3 game (HallCtx.m); older games never reach it. */
export const HALL_PAGES: HallPage[] = ["hall", "hall-council", "hall-utils", "hall-scandal", "hall-rivals", "hall-gazette", "hall-mayor"];
export const HALL_FOLIO: Record<HallPage, [number, number]> = {
  hall: [41, 42],
  "hall-council": [43, 44],
  "hall-utils": [45, 46],
  "hall-scandal": [47, 48],
  "hall-rivals": [49, 50],
  "hall-gazette": [51, 52],
  "hall-mayor": [53, 54],
};

export interface HallSel {
  c: string | null;
  u: string | null;
  r: string | null;
  g: number;
}

/** Everything a page needs. `lines` collects the Docket lines the page put on controls (data-h-line = index). */
export interface HallCtx {
  f: HallFacts;
  docket: DocketItem[];
  lines: DocketItem[];
  sel: HallSel;
  /** Reputation and scandal changes seen this session (from the engine's events), newest first. */
  log: Array<{ q: string; kind: "rep" | "scandal"; delta: number; reason: string; to: number }>;
  /** The Mayoralty's facts (edition 3), or null/absent in older editions. */
  m?: MayorFacts | null;
}

export const esc = (s: unknown) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const F = (c: number) => florins(c);
const sg = (v: number) => (v > 0 ? "+" + v : v < 0 ? "−" + Math.abs(v) : "0");
const T = (bp: number) => "×" + (bp / 10000).toFixed(2);
const folio = (n: number) => `<span class="ll-book__folio">— ${n} —</span>`;
const WARD_INK = ["#5d6b74", "#8a5a3c", "#6b7a3c", "#4a4a52", "#3c6b6b", "#5a4a7a", "#7a3c4a", "#9a7a2c"];

/** An Almanac term: the hang tag names the chapter; it never explains the system on the page. */
export const term = (text: string, anchor: string, chapter: string) =>
  `<span class="hc-term" tabindex="0" data-almanac="${esc(anchor)}" data-tag="${esc(text)}" data-tag-d="Almanac, ${esc(chapter)}.">${esc(text)}</span>`;
const traitTerm = (t: Trait) => term(TRAIT_NAME[t], "council-disposition", "Chapter X: The City Council");

export function backBtn(id: string): string {
  return `<button class="ll-back" type="button" id="${id}" data-h-go="hall" aria-label="Back to the City Hall summary" data-tip="Back to the summary" data-tip-d="Esc, right-click or ⌫ does the same.">` +
    `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6M11 6.5L5.5 12l5.5 5.5"/></svg>Back<span class="ll-keycap ll-keycap--inset">⌫</span></button>`;
}

function seatOf(f: HallFacts, id: string | null): SeatFact | null {
  return id ? f.seats.find((s) => s.id === id) ?? null : null;
}
function who(f: HallFacts, id: string | null): string {
  const s = seatOf(f, id);
  if (!s) return id === null ? "the City" : esc(id);
  return `<span class="who"><span class="hc-ink" style="--c:${esc(s.ink)}"></span>${s.me ? "You" : esc(s.name)}</span>`;
}
export function seatChip(c: CouncillorFact): string {
  if (c.mayor) return `<span class="seat mayor" title="The Mayor">${c.ward ? "M·" + roman(c.ward) : "M"}</span>`;
  if (c.ward) return `<span class="seat" style="--ward:${WARD_INK[c.ward - 1]}">${roman(c.ward)}</span>`;
  return `<span class="seat al">AL</span>`;
}
export const seatLabel = (c: CouncillorFact) => (c.ward ? `Ward ${roman(c.ward)} · ${c.wardName ?? ""}${c.mayor ? " · the Mayor" : ""}` : c.mayor ? "At large · the Mayor" : "At large");
export const shortName = (c: CouncillorFact) => (c.mayor ? "Mayor " : "Cllr. ") + (c.name.split(" ").slice(-1)[0] ?? c.name);
const dCls = (d: number) => (d > 0 ? "pos" : d < 0 ? "neg" : "nil");
function dbar(d: number, lg = false): string {
  const w = (Math.min(50, Math.abs(d)) / 50) * 50;
  return `<span class="dbar${lg ? " dbar--lg" : ""}" aria-hidden="true"><i class="${d >= 0 ? "p" : "m"}" style="left:${d >= 0 ? 50 : 50 - w}%; width:${w}%"></i></span>`;
}
const STANCE_WORD: Record<number, string> = { 1: "For", [-1]: "Against", 0: "Neutral" };
const VOTE_WORD: Record<string, string> = { yes: "Aye", no: "No", abstain: "Abstained", absent: "Absent" };

// ------------------------------------------------------------------ Docket controls

/** A Docket line as a brass button: available lines commit; greyed ones refuse with the engine's reason. */
export function lineBtn(P: HallCtx, d: DocketItem, text: string, cls = "ll-btn ll-btn--sm", id?: string): string {
  const k = P.lines.push(d) - 1;
  const off = d.available === false;
  const tip = off
    ? `data-tip="${esc(d.label)}" data-tag-why="${esc(d.reason ?? "Not available now")}" aria-disabled="true"`
    : `data-tip="${esc(d.label)}" data-tip-d="${esc(factHint(d.hint))}"`;
  const cost = typeof d.cost === "number" && d.cost > 0 && !off ? ` · ${F(d.cost)}` : "";
  return `<button class="${cls}" type="button"${id ? ` id="${esc(id)}"` : ""} data-h-line="${k}" data-sound="none" ${tip}>${esc(text)}${cost}</button>`;
}

/** The player's stance on a motion: three registry keys, each the Docket's stance line (the current one has none). */
export function stanceSeg(P: HallCtx, m: MotionFact, id: string): string {
  const lines = stanceLines(P.docket, m.id);
  if (!lines.size) return "";
  // the stance in force is the one the Docket offers no line for (the engine's, default stances included)
  const missing = ([1, -1, 0] as Stance[]).filter((s) => !lines.has(s));
  const cur: Stance = missing.length === 1 ? missing[0]! : m.mine ?? 0;
  const all = [...lines.values()];
  const blocked = all.length > 0 && all.every((d) => d.available === false);
  const why = blocked ? all[0]!.reason ?? "Not available now" : "";
  const key = (v: Stance, t: string) => {
    const d = lines.get(v);
    const k = d ? P.lines.push(d) - 1 : -1;
    const off = d && d.available === false;
    return `<button class="ll-regkey" type="button" role="radio" id="${id}-${v < 0 ? "no" : v > 0 ? "yes" : "nil"}" data-value="${v}" aria-checked="${cur === v}"${k >= 0 ? ` data-h-line="${k}"` : ""}${off ? ` aria-disabled="true" data-tag-why="${esc(d!.reason ?? "")}"` : ""}>${t}</button>`;
  };
  return `<div class="stance"><span>You</span><div class="ll-regkeys" role="radiogroup" aria-label="Your stance on ${esc(m.title)}" data-h-stance="${esc(m.id)}" id="${id}"${blocked ? ` aria-disabled="true" data-tip="Your stance" data-tag-why="${esc(why)}"` : ""}>${key(-1, "Oppose")}${key(0, "Neutral")}${key(1, "Support")}</div></div>${editorialSeg(P, m, id)}`;
}

/** The Gazette's editorial on a motion: shown to the Gazette's (PGZ) controlling holder only. */
function editorialSeg(P: HallCtx, m: MotionFact, id: string): string {
  const lines = P.docket.filter((d) => d.action.type === "politics/editorial" && (d.action as unknown as { motion: string }).motion === m.id);
  if (!lines.some((d) => d.available !== false)) return "";
  const btn = (d: DocketItem) => {
    const slant = (d.action as unknown as { slant: number }).slant;
    return lineBtn(P, d, slant > 0 ? "Editorial for" : "Editorial against", "ll-btn ll-btn--sm ll-btn--secondary", `${id}-ed${slant > 0 ? "yes" : "no"}`);
  };
  return `<div class="stance stance--ed"><span>The Gazette</span>${lines.map(btn).join("")}</div>`;
}

/** The "Table a motion" key: opens the tabling sheet (pre-filtered by `filter`), present only when the Docket offers a table line. */
function tableKey(P: HallCtx, filter: string, label = "Table a motion", id = "actTable"): string {
  const lines = tableLines(P.docket, filter === "all" ? undefined : (s) => matchFilter(s, filter));
  if (!lines.length) return "";
  const open = lines.some((d) => d.available !== false);
  const why = open ? "" : lines[0]!.reason ?? "Not available now";
  return `<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" id="${id}" data-h-act="table" data-h-filter="${esc(filter)}" data-sound="none" data-tip="${esc(label)}"${open ? ` data-tip-d="${lines.length} motions on the Docket"` : ` aria-disabled="true" data-tag-why="${esc(why)}"`}>${esc(label)}</button>`;
}

// ------------------------------------------------------------------ summary (pp. 41–42)

function motionCard(P: HallCtx, m: MotionFact, no: number): string {
  const f = P.f;
  const declared = m.declared.length
    ? `<ul class="mo__st">${m.declared.map((d) => `<li>${who(f, d.seat)}<span class="sd sd--${d.stance > 0 ? "for" : d.stance < 0 ? "against" : "none"}">${STANCE_WORD[d.stance]}</span></li>`).join("")}</ul>`
    : `<p class="mo__fx">No stance declared yet.</p>`;
  const mine = m.myBribes.length ? `<p class="mo__fx">Your telephone calls: ${m.myBribes.map((b) => `${esc(f.councillors.find((c) => c.id === b.councillor)?.name ?? b.councillor)} ${F(b.cents)} ${b.side > 0 ? "for" : "against"}`).join(" · ")}</p>` : "";
  // edition 3: the council's own motion in answer to a crisis; any player may adopt it, here on its card (the crisis
  // card that also offers it lasts only while the crisis does: a strike's Rent Control is heard after the strike ends)
  const adopt = P.docket.find((d) => d.action.type === "politics/adopt" && (d.action as unknown as { motion: string }).motion === m.id);
  return `<article class="mo ll-card" id="mo-${esc(m.id)}">
    <div class="mo__hd"><span class="no">No. ${no}</span><span>${m.sponsor ? `tabled by ${who(f, m.sponsor)}` : "tabled by the City"}${m.bidCents ? ` · paid ${F(m.bidCents)}` : ""}</span><span class="tag ${m.heard || m.filedThisTurn ? "is-quiet" : "is-held"}">${m.heard ? "On the next sitting" : m.filedThisTurn ? "Filed this turn" : "Held over"}</span></div>
    <h3 class="mo__t">${esc(m.title)}</h3>
    ${m.kind === "noConfidence" ? ncTerms(P) : ""}${declared}${mine}
    <div class="mo__ft">${stanceSeg(P, m, "st-" + m.id)}${adopt ? lineBtn(P, adopt, "Adopt", "ll-btn ll-btn--sm ll-btn--secondary", "adopt-" + m.id) : ""}</div>
  </article>`;
}

/** The No Confidence motion's terms, as the rules state them (edition 3): no forecast, no count. */
function ncTerms(P: HallCtx): string {
  const n = P.m?.next.seatsToWin ?? 7;
  const seats = P.m?.seats ?? 13;
  return `<p class="mo__fx mo__fx--nc">Heard first at the sitting; a tie fails; the Gazette may not slant it.</p>
    <p class="mo__fx mo__fx--nc">If it carries, the Council elects a Mayor at this quarter-end: <b>${n} of ${seats}</b> votes to win.</p>`;
}

function summaryL(P: HallCtx): string {
  const f = P.f;
  const list = f.agenda.length
    ? `<div class="mo-list">${f.agenda.map((m, k) => motionCard(P, m, k + 1)).join("")}</div>`
    : `<p class="ll-sentence">No motion is on the order paper.</p>`;
  return `<div class="ll-book__head"><div class="ll-eyebrow">Chapter V · Summary</div><h2>City Hall</h2>
      <span class="hd-meta"><b>The Council sits</b>at the close of ${qLabel(f.quarter)}</span></div>
    <div class="hc-scroll">${list}</div>
    <div class="sum-acts">${tableKey(P, "all")}<span class="hc-round">Round ${f.round} of ${f.rounds}</span></div>
    <div class="ll-preview" id="pvHall" aria-live="polite"></div>
    ${folio(HALL_FOLIO.hall[0])}`;
}

function chamberSVG(f: HallFacts): string {
  const W = 600, H = 290, cx = 300, cy = 254, R = 222, r = 26;
  const order = rollCall(f.councillors);
  const mayor = order.find((c) => c.mayor) ?? null;
  const arc = order.filter((c) => c !== mayor);
  const mix = (a: string, b: string, t: number) => {
    const A = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16)), B = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16));
    return "#" + A.map((x, i) => Math.round(x + (B[i]! - x) * t).toString(16).padStart(2, "0")).join("");
  };
  const fillOf = (d: number) => (d >= 0 ? mix("#f3eedf", "#2f6b3f", Math.min(1, d / 40)) : mix("#f3eedf", "#a3271f", Math.min(1, -d / 40)));
  const inkOf = (d: number) => (Math.abs(d) >= 22 ? "#fbf6e6" : "#2b2a26");
  const seat = (c: CouncillorFact, x: number, y: number, rr: number, lab: string, la: number) => {
    const d = c.disposition;
    const lx = x + Math.cos(la) * (rr + 20), ly = y - Math.sin(la) * (rr + 20);
    // the flag stands clear of the label (VIII is three times as wide as I)
    const half = lab ? lab.length * 5.5 + 4 : 6;
    const fx = lx + (Math.cos(la) < -0.2 ? -(half + 15) : half), fy = ly + 8;
    const flag = c.myWard ? `<path d="M${fx.toFixed(1)} ${fy.toFixed(1)} v-18 l13 4.5 l-13 4.5" fill="#a3271f" stroke="#2b2a26" stroke-width="1.2" stroke-linejoin="round"/>` : "";
    return `<g class="st" tabindex="0" role="button" data-h-act="selC" data-h-c="${esc(c.id)}" aria-label="${esc(c.name)}, ${esc(seatLabel(c))}, disposition ${sg(d)}"
      data-tip="${esc(c.name)}" data-tip-v="${sg(d)}" data-tip-d="${esc(seatLabel(c))}. ${esc(c.traits.map((t) => TRAIT_NAME[t]).join(", "))}.">
      <circle class="d" cx="${x}" cy="${y}" r="${rr}" fill="${c.vacant ? "#d8ceb2" : fillOf(d)}"/>
      <circle class="ring" cx="${x}" cy="${y}" r="${rr}" fill="none" stroke="#2b2a26" stroke-width="1.6"${c.vacant ? ' stroke-dasharray="3 3"' : ""}/>
      <text class="dv" x="${x}" y="${y + 6.5}" text-anchor="middle" fill="${inkOf(d)}">${c.vacant ? "—" : sg(d)}</text>
      ${lab ? `<text class="wl" x="${lx.toFixed(1)}" y="${(ly + 6).toFixed(1)}" text-anchor="middle">${lab}</text>` : ""}${flag}</g>`;
  };
  let s = `<svg viewBox="0 0 ${W} ${H}" role="group" aria-label="The council chamber: each councillor's disposition toward you">`;
  s += `<path d="M${cx - R + 44} ${cy} A${R - 44} ${R - 44} 0 0 1 ${cx + R - 44} ${cy}" fill="none" stroke="rgba(107,74,43,.22)" stroke-width="1" stroke-dasharray="2 5"/>`;
  arc.forEach((c, k) => {
    const a = Math.PI - ((k + 0.5) * Math.PI) / arc.length, x = cx + Math.cos(a) * R, y = cy - Math.sin(a) * R;
    s += seat(c, +x.toFixed(1), +y.toFixed(1), r, c.ward ? roman(c.ward) : "AL", a);
  });
  s += `<rect x="${cx - 92}" y="${cy - 4}" width="184" height="10" rx="2" fill="rgba(107,74,43,.2)"/>`;
  if (mayor) s += seat(mayor, cx, cy - 48, 31, "", 0);
  s += `<text class="ctr" x="${cx}" y="${cy + 26}" text-anchor="middle">${mayor ? "the Mayor" : "the chair is vacant"}</text>`;
  s += `<text class="ctr" x="${cx}" y="${cy - 146}" text-anchor="middle">Public mood</text><text class="ctr-b" x="${cx}" y="${cy - 110}" text-anchor="middle">${f.mood} of 100</text>`;
  return s + `</svg>`;
}

function summaryR(P: HallCtx): string {
  const f = P.f;
  const held = f.utilities.filter((u) => u.mine).length;
  const scandal = f.me_?.scandal;
  const ix: Array<[string, string, string]> = [
    ["hall-council", "Council", `${f.councillors.filter((c) => !c.vacant).length} seats · mood ${f.mood}`],
    ["hall-utils", "Utilities and rate cases", held ? `${held} held by you` : `${f.utilities.filter((u) => u.built).length} franchises`],
    ["hall-scandal", "Scandal and reputation", `Reputation ${f.me_?.reputation ?? "—"} · Scandal ${scandal ?? "—"}`],
    ["hall-rivals", "Rivals' dossiers", `${f.rivals.filter((r) => !r.out).length} rivals`],
    ["hall-gazette", "The Gazette archive", f.editions.length ? `${f.editions.length} edition${f.editions.length === 1 ? "" : "s"}` : "no edition yet"],
  ];
  if (P.m) ix.push(["hall-mayor", "The Mayoralty", `${P.m.mayor ? `Mayor ${P.m.mayor.name.split(" ").slice(-1)[0]}` : "The chair is vacant"} · election at the close of ${qLabel(P.m.next.quarter)}`]);
  return `<div class="ll-book__head"><div class="ll-eyebrow">Your standing with the thirteen</div><h2 class="sm">The chamber</h2></div>
    <div class="chamber" id="chamber">${chamberSVG(f)}</div>
    <div class="ch-key" aria-hidden="true"><span><i style="background:#2f6b3f"></i>Disposition +</span><span><i style="background:#f3eedf"></i>0</span><span><i style="background:#a3271f"></i>Disposition −</span><span><svg width="12" height="16" viewBox="0 0 12 16"><path d="M1 15 V1 l10 4 l-10 4" fill="#a3271f" stroke="#2b2a26" stroke-width="1.2"/></svg>Your land</span></div>
    <p class="ch-cap">${term("Disposition", "council-disposition", "Chapter X: Disposition")} toward you, from −50 to +50.</p>
    <div class="sum-ix${P.m ? " sum-ix--six" : ""}"><ul class="ll-index">${ix.map(([id, t, s]) => `<li><button type="button" id="ix-${id}" data-h-go="${id}"><b>${t}</b><i></i><small>${esc(s)} · p. ${HALL_FOLIO[id as HallPage][0]}</small></button></li>`).join("")}</ul></div>
    ${folio(HALL_FOLIO.hall[1])}`;
}

// ------------------------------------------------------------------ council (pp. 43–44)

function councilL(P: HallCtx): string {
  const f = P.f;
  const sel = P.sel.c;
  const row = (c: CouncillorFact) => {
    const d = c.disposition;
    return `<button class="row cr" type="button" role="option" id="cr-${esc(c.id)}" data-h-act="selC" data-h-c="${esc(c.id)}" aria-selected="${sel === c.id}" tabindex="${sel === c.id ? 0 : -1}"
      data-tip="${esc(c.name)}" data-tip-v="${c.vacant ? "Seat vacant" : sg(d)}" data-tip-d="${esc(seatLabel(c))}.">
      ${seatChip(c)}<span class="cr__nm"><b>${esc(c.vacant ? "Vacant seat" : c.name)}</b><small>${esc(c.traits.map((t) => TRAIT_NAME[t]).join(", "))}</small></span>${dbar(c.vacant ? 0 : d)}<span class="cr__v ${dCls(d)}">${c.vacant ? "—" : sg(d)}</span></button>`;
  };
  const order = rollCall(f.councillors);
  const ward = order.filter((c) => c.ward !== null).sort((a, b) => (a.ward ?? 0) - (b.ward ?? 0));
  const large = order.filter((c) => c.ward === null).sort((a, b) => Number(b.mayor) - Number(a.mayor));
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · Council</div><h2 class="sm">The thirteen</h2>
      <span class="hd-meta" data-tip="Public mood" data-tip-v="${f.mood} of 100"><b>Mood ${f.mood}</b>of 100</span></div>
    <div class="cl" role="listbox" aria-label="Councillors" id="clList">
      <div class="cl__grp">Ward seats · disposition toward you</div>${ward.map(row).join("")}
      <div class="cl__grp mt">At large</div>${large.map(row).join("")}
    </div>
    ${folio(HALL_FOLIO["hall-council"][0])}`;
}

export function councillorPortrait(c: CouncillorFact): string {
  if (c.mayor) return "mayor";
  // portraits.js engraves one woman among its councillors (the Reformer plate), as book-cityhall.html maps them
  if (FEMALE.has(c.name.split(" ")[0] ?? "")) return "councillor-reformer";
  const t = c.traits[0];
  return t ? `councillor-${t}` : "pemberton";
}

function councilR(P: HallCtx): string {
  const f = P.f;
  const c = f.councillors.find((x) => x.id === P.sel.c) ?? rollCall(f.councillors)[0];
  if (!c) return `<div class="ll-book__head"><h2 class="sm">The council</h2>${backBtn("backCouncil")}</div>${folio(HALL_FOLIO["hall-council"][1])}`;
  const lines = councillorLines(P.docket, c.id);
  const of = (re: RegExp) => lines.filter((d) => re.test((d.action as { type: string }).type));
  const lobby = of(/lobby$/), donate = of(/donate$/), camp = of(/campaign$/), mayor = of(/backMayor$/), bribe = of(/bribe$/);
  const motionTitle = (id: unknown) => f.agenda.find((m) => m.id === id)?.title ?? "a motion";
  const acts = [
    ...lobby.map((d) => lineBtn(P, d, "Lobby", "ll-btn", "actLobby")),
    ...donate.map((d) => lineBtn(P, d, "Donate", "ll-btn ll-btn--secondary", "actDonate")),
  ].join("");
  const more = [
    ...camp.map((d) => lineBtn(P, d, (d.action as { side?: string }).side === "challenger" ? `Campaign for ${c.challenger?.name ?? "the challenger"}` : "Campaign for the seat", "ll-btn ll-btn--sm ll-btn--secondary")),
    ...mayor.map((d) => lineBtn(P, d, "Back for Mayor", "ll-btn ll-btn--sm ll-btn--secondary")),
    ...bribe.map((d) => lineBtn(P, d, `Telephone (${(d.action as { side: number }).side > 0 ? "for" : "against"}: ${motionTitle((d.action as { motion: string }).motion)})`, "ll-btn ll-btn--sm ll-btn--danger")),
    // a Censure of him, when the Docket offers one: the tabling sheet opens on it
    tableKey(P, `councillor:${c.id}`, "Table a Censure", "actTableC"),
  ].join("");
  const rec = c.record.length
    ? `<div class="cv" id="cvList">${c.record.map((r) => `<div class="cvr"><b>${esc(r.title)}<small>${qLabel(r.quarter)}</small></b><span class="${r.vote === "yes" ? "pos" : r.vote === "no" ? "neg" : "nil"}">${VOTE_WORD[r.vote] ?? r.vote}</span><span class="${r.passed ? "pos" : "neg"}">${r.passed ? "Carried" : "Lost"}</span></div>`).join("")}</div>`
    : `<p class="note">No recorded vote yet.</p>`;
  return `<div class="ll-book__head"><div class="ll-eyebrow">${esc(seatLabel(c))}</div><h2 class="sm">${esc(c.vacant ? "Vacant seat" : c.name)}</h2>${backBtn("backCouncil")}</div>
    <div class="cf"><div class="cf__por" data-por="${esc(councillorPortrait(c))}"></div>
      <div><ul class="traits">${c.traits.map((t) => `<li><b>${traitTerm(t)}</b></li>`).join("")}${c.censures ? `<li>Censured ${c.censures === 1 ? "once" : `${c.censures} times`}</li>` : ""}${c.challenger ? `<li>Challenged by ${esc(c.challenger.name)} (${esc(c.challenger.traits.map((t) => TRAIT_NAME[t]).join(", "))})</li>` : ""}</ul></div></div>
    <div class="cf-disp"><div><span class="k">${term("Disposition", "council-disposition", "Chapter X: Disposition")} toward you</span><span class="big ${dCls(c.disposition)}" id="cfDisp" tabindex="0" data-tip="${esc(shortName(c))}'s disposition toward you" data-tip-v="${sg(c.disposition)}">${c.vacant ? "—" : sg(c.disposition)}</span></div>
      <div>${dbar(c.disposition, true)}<div class="word"><span>−50</span><span>0</span><span>+50</span></div></div></div>
    ${acts ? `<div class="cf-acts cf-acts--top">${acts}</div>` : ""}
    <div class="hc-scroll cf-scroll" id="cfScroll">
    ${more ? `<div class="cf-more">${more}</div>` : ""}
    <div class="lbl mt">Recorded votes</div>
    ${rec}
    </div>
    <div class="ll-preview" id="pvCf" aria-live="polite"></div>
    ${folio(HALL_FOLIO["hall-council"][1])}`;
}

// ------------------------------------------------------------------ utilities (pp. 45–46)

const ICON: Record<string, string> = {
  waterworks: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 C9 8 6 11 6 14.5 a6 6 0 0 0 12 0 C18 11 15 8 12 3Z"/></svg>`,
  gasLight: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-6 1 1 2 2 3 2 0-2 0-4 0-6Z"/></svg>`,
  telephone: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z"/></svg>`,
  power: `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 L5 13 H11 L10 22 L19 10 H13 Z"/></svg>`,
};

function utilsL(P: HallCtx): string {
  const f = P.f;
  const row = (u: UtilityFact) => {
    const sel = P.sel.u === u.id;
    const holder = !u.built ? "Not built" : u.municipalised ? "Municipalised" : u.holder ? `Held by ${who(f, u.holder)}${u.square !== null ? ` · sq. ${u.square}` : ""}` : `Unowned${u.square !== null ? ` · sq. ${u.square}` : ""}`;
    const st = u.next ? `<small class="is-pending">${T(u.next.tBp)} from ${qLabel(u.next.fromQuarter)}</small>` : u.motions.length ? `<small class="is-pending">${u.motions.length === 1 ? "A motion" : `${u.motions.length} motions`} on the order paper</small>` : `<small>${u.tender ? "Tender open" : "No motion"}</small>`;
    return `<button class="row ur${u.built ? "" : " is-off"}" type="button" role="option" id="ur-${u.id}" data-h-act="selU" data-h-u="${u.id}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}">
      <span class="ur__ic">${ICON[u.id] ?? ""}</span><span class="ur__nm"><b>${esc(u.name)}</b><small>${holder}</small></span>
      <span class="ur__r"><span class="t"><i>T</i>${u.built ? (u.tBp / 10000).toFixed(2) : "—"}</span>${st}</span></button>`;
  };
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · Utilities and rate cases</div><h2 class="sm">The franchises</h2></div>
    <p class="note hc-lead">Each tariff is its base rate × <b>T</b>, the council's ${term("tariff multiplier", "util-ratecase", "Chapter IV: Rate cases")}.</p>
    <div class="ul" role="listbox" aria-label="Franchises" id="ulList">${f.utilities.map(row).join("")}</div>
    <ul class="ll-leaders uf-lead hc-mt"><li><span>Land tax</span><span class="ll-dots"></span><span>${(f.landTaxBp / 100).toFixed(2)}% a quarter</span></li></ul>
    ${folio(HALL_FOLIO["hall-utils"][0])}`;
}

function utilsR(P: HallCtx): string {
  const f = P.f;
  const u = f.utilities.find((x) => x.id === P.sel.u) ?? f.utilities[0]!;
  const q = f.quarter;
  const rows: Array<[string, string]> = [];
  rows.push(["Base tariff", `${F(u.baseCents)} a unit this quarter`]);
  rows.push(["Holder", u.holderName ?? (u.municipalised ? "The City" : "Unowned")]);
  if (u.upkeep !== null) rows.push(["Upkeep", `${F(u.upkeep)} a quarter${u.skipUpkeep ? " · to be skipped" : ""}`]);
  if (u.skipped) rows.push(["Upkeep skipped", `${u.skipped} quarter${u.skipped === 1 ? "" : "s"} running`]);
  if (u.levyBp) rows.push(["Windfall levy", `${(u.levyBp / 100).toFixed(0)}% until ${qLabel(u.levyUntil)}`]);
  if (q < u.freezeUntil) rows.push(["Rate freeze", `until ${qLabel(u.freezeUntil)}`]);
  if (u.mine && q < u.refileFrom) rows.push(["Next rate case", `from ${qLabel(u.refileFrom)}`]);
  if (u.termStart !== null) rows.push(["Franchise term", `from ${qLabel(u.termStart)}`]);
  if (u.promisedCapBp !== null) rows.push(["Promised tariff cap", T(u.promisedCapBp)]);
  rows.push(["Outages this term", String(u.outagesThisTerm)]);
  if (u.tender) rows.push(["Tender", `open since ${qLabel(u.tender.openedQuarter)} · ${u.tender.bids} sealed bid${u.tender.bids === 1 ? "" : "s"}`]);
  const onPaper = f.agenda.filter((m) => u.motions.includes(m.id));
  const lines = utilityLines(P.docket, u.id).filter((d) => (d.action as { type: string }).type !== "politics/table");
  const acts = lines.map((d) => lineBtn(P, d, d.label, "ll-btn ll-btn--sm")).join("");
  const table = tableKey(P, u.id, "Table a motion on it", "actTableU");
  return `<div class="ll-book__head"><div class="ll-eyebrow">Franchise file${u.square !== null ? " · square " + u.square : ""}</div><h2 class="sm">${esc(u.name)}</h2>${backBtn("backUtils")}</div>
    ${u.built
      ? `<div class="tfig"><div><span class="k">Tariff multiplier in force</span><span class="v" tabindex="0" data-tip="T, in force" data-tip-v="${T(u.tBp)}">${(u.tBp / 10000).toFixed(2)}</span></div>
         ${u.next ? `<span class="arr">→</span><div><span class="k">From ${qLabel(u.next.fromQuarter)}</span><span class="v is-if">${(u.next.tBp / 10000).toFixed(2)}</span></div>` : ""}</div>`
      : `<p class="ll-sentence">Not built.</p>`}
    <ul class="ll-leaders uf-lead">${rows.map(([k, v]) => `<li><span>${esc(k)}</span><span class="ll-dots"></span><span>${esc(v)}</span></li>`).join("")}</ul>
    ${onPaper.length ? `<div class="lbl mt">On the order paper</div>${onPaper.map((m) => `<div class="pet ll-card"><div class="mo__hd"><span>${m.sponsor ? `tabled by ${who(f, m.sponsor)}` : "tabled by the City"}</span></div><h4>${esc(m.title)}</h4><div class="mo__ft">${stanceSeg(P, m, "stu-" + m.id)}</div></div>`).join("")}` : ""}
    ${acts || table ? `<div class="cf-more hc-mt">${acts}${table}</div>` : ""}
    <div class="ll-preview" id="pvU" aria-live="polite"></div>
    ${folio(HALL_FOLIO["hall-utils"][1])}`;
}

// ------------------------------------------------------------------ scandal and reputation (pp. 47–48)

function gauge(v: number, cls: string): string {
  return `<div class="track" aria-hidden="true"><span class="fill${cls}" style="width:${Math.max(0, Math.min(100, v))}%"></span></div>
    <div class="scale" aria-hidden="true"><span style="left:0%">0</span><span style="left:50%">50</span><span style="left:100%">100</span></div>`;
}

function scandalL(P: HallCtx): string {
  const s = P.f.me_;
  const r = s?.reputation ?? 0;
  const flags = s?.flags ?? [];
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · Scandal and reputation</div><h2 class="sm">Reputation</h2></div>
    <div class="gauge"><div class="gauge__top"><span class="v" tabindex="0" id="repV" data-tip="Reputation" data-tip-v="${r} of 100" data-tip-d="Public: every seat sees it.">${r}</span><span class="of">of 100 · public</span></div>${gauge(r, "")}</div>
    <p class="note hc-mt">${term("Reputation", "council-reputation", "Chapter X: Reputation")} is public. Motions you tabled that carried: <b>${s?.motionsPassed ?? 0}</b>.</p>
    <div class="lbl mt">On your file</div>
    ${flags.length ? `<ul class="ll-leaders rep-now">${flags.map((x) => `<li><span>${esc(x.k)}</span><span class="ll-dots"></span><span>${esc(x.v)}</span></li>`).join("")}</ul>` : `<p class="note">Nothing on your file.</p>`}
    ${folio(HALL_FOLIO["hall-scandal"][0])}`;
}

function scandalR(P: HallCtx): string {
  const s = P.f.me_;
  const v = s?.scandal ?? 0;
  const rows = P.log.slice(0, 8);
  return `<div class="ll-book__head"><div class="ll-eyebrow">Private · sealed from rivals below 25</div><h2 class="sm">Scandal</h2></div>
    <div class="gauge"><div class="gauge__top"><span class="v" tabindex="0" id="scV" data-tip="Scandal" data-tip-v="${v} of 100">${v}</span><span class="of">of 100</span></div>${gauge(v, " sc")}</div>
    <p class="note hc-mt">${term("Scandal", "council-scandal", "Chapter X: Scandal")} is yours alone until it reaches 25.</p>
    <div class="hist"><div class="lbl mt">Changes on record</div>
      ${rows.length ? `<table class="bb-table"><tbody>${rows.map((x) => `<tr><td>${esc(x.q)}</td><td>${x.kind === "rep" ? "Reputation" : "Scandal"}: ${esc(x.reason)}</td><td class="n ${(x.kind === "rep" ? x.delta > 0 : x.delta < 0) ? "pos" : "neg"}">${sg(x.delta)}</td><td class="n">${x.to}</td></tr>`).join("")}</tbody></table>` : `<p class="note">No change on record yet.</p>`}</div>
    ${P.docket.some((d) => d.action.type === "politics/dark") ? `<p class="hc-mt"><button class="ll-btn ll-btn--sm ll-btn--danger" type="button" id="hcPhone" data-telephone="tool=police" data-tip="The telephone" data-tip-d="H., the Mission and the Chief. Off the books.">The telephone…</button></p>` : ""}
    ${folio(HALL_FOLIO["hall-scandal"][1])}`;
}

// ------------------------------------------------------------------ rivals (pp. 49–50)

function rivalsL(P: HallCtx): string {
  const f = P.f;
  const card = (r: RivalFact) => {
    const sel = P.sel.r === r.id;
    const sc = r.standing.scandal;
    return `<button class="ll-card ll-card--press rvc" type="button" role="option" id="rv-${esc(r.id)}" data-h-act="selR" data-h-r="${esc(r.id)}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}">
      <span class="rvc__por" data-por="${esc(r.portrait)}"></span>
      <span class="rvc__tx"><b>${esc(r.name)}</b><small><span class="hc-ink" style="--c:${esc(r.ink)}"></span>${r.out ? "Bankrupt" : `Rep. ${r.standing.reputation}`}${sc !== null ? ` · Scandal ${sc}` : ""} · ${r.deeds.length} deed${r.deeds.length === 1 ? "" : "s"}</small>
        <em>${rivalNow(P, r.id) || (r.sponsored.length ? `Tabled: ${esc(r.sponsored.join("; "))}` : r.stances.length ? `${r.stances.length} stance${r.stances.length === 1 ? "" : "s"} declared` : "Nothing on the order paper")}</em></span>
      ${r.grade ? `<span class="ll-rating" data-grade="${esc(r.grade)}">${esc(r.grade)}</span>` : ""}</button>`;
  };
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · Rivals' dossiers</div><h2 class="sm">Your rivals</h2></div>
    <div class="rv-list" role="listbox" aria-label="Rivals" id="rvList">${f.rivals.map(card).join("")}</div>
    <p class="note hc-foot">What the city has on record.</p>
    ${folio(HALL_FOLIO["hall-rivals"][0])}`;
}

/** What the rival is in now, when the Docket offers you a line for it (the Infirmary, a shortfall). */
function rivalNow(P: HallCtx, rival: string): string {
  const ls = rivalLines(P, rival);
  const t = new Set(ls.map((d) => d.action.type));
  const out: string[] = [];
  if (t.has("events/sendFlowers")) out.push("In the Infirmary");
  if (t.has("banking/offerRescue") || t.has("banking/withdrawRescue")) out.push("Short of cash");
  return out.join(" · ");
}

const LEVEL = ["Lot", "Terrace", "Tenement", "Block", "Tower"];
function rivalsR(P: HallCtx, offer: boolean): string {
  const f = P.f;
  const r = f.rivals.find((x) => x.id === P.sel.r) ?? f.rivals[0];
  if (!r) return `<div class="ll-book__head"><h2 class="sm">No rivals</h2>${backBtn("backRivals")}</div>${folio(HALL_FOLIO["hall-rivals"][1])}`;
  const sc = r.standing.scandal;
  const hl = r.deeds
    .map((d) => `<li><span>${d.kind === "street" && d.ward ? `<span class="seat" style="--ward:${WARD_INK[d.ward - 1]}">${roman(d.ward)}</span>` : `<span class="seat al">${d.kind === "tram" ? "T" : "U"}</span>`}${esc(d.name)}</span><span class="ll-dots"></span><span>${d.kind === "street" ? LEVEL[d.level] ?? "Lot" : d.kind === "tram" ? "Tram line" : "Utility"}${d.mortgaged ? " · mortgaged" : ""}</span></li>`)
    .join("");
  const paper = [...r.sponsored.map((t) => `Tabled: ${esc(t)}`), ...r.stances.map((s) => `${STANCE_WORD[s.stance]}: ${esc(s.title)}`)];
  return `<div class="ll-book__head"><div class="ll-eyebrow">Dossier</div><h2 class="sm">${esc(r.name)} <span class="hc-ink hc-ink--lg" style="--c:${esc(r.ink)}"></span></h2>${backBtn("backRivals")}</div>
    <div class="rd-figs"><div><span class="k">Reputation</span><span class="v" tabindex="0" data-tip="Reputation" data-tip-v="${r.standing.reputation}">${r.standing.reputation}</span></div>
      <div><span class="k">Scandal</span><span class="v${sc !== null ? " neg" : " nil"}" tabindex="0" data-tip="Scandal" data-tip-v="${sc !== null ? sc + " · public" : "Sealed"}">${sc !== null ? sc : "—"}<small>${sc !== null ? "public" : "sealed"}</small></span></div>
      <div><span class="k">Credit</span>${r.grade ? `<span class="ll-rating" data-grade="${esc(r.grade)}">${esc(r.grade)}</span>` : `<span class="v nil">—</span>`}</div></div>
    <div class="lbl mt">Holdings<small>${r.deeds.length} deed${r.deeds.length === 1 ? "" : "s"}${r.utilities.length ? ` · ${esc(r.utilities.join(", "))}` : ""}</small></div>
    ${hl ? `<ul class="ll-leaders hold">${hl}</ul>` : `<p class="note">No deeds.</p>`}
    <div class="lbl mt">On the order paper</div>
    ${paper.length ? `<ul class="ll-leaders hold">${paper.map((t) => `<li><span>${t}</span></li>`).join("")}</ul>` : `<p class="note">Nothing tabled, no stance declared.</p>`}
    ${r.standing.flags.length ? `<div class="lbl mt">On file</div><ul class="ll-leaders hold">${r.standing.flags.map((x) => `<li><span>${esc(x.k)}</span><span class="ll-dots"></span><span>${esc(x.v)}</span></li>`).join("")}</ul>` : ""}
    ${(() => {
      if (r.out) return "";
      const offerKeys = offer
        ? `<button class="ll-btn ll-btn--secondary" type="button" id="actOffer" data-h-act="offer" data-h-r="${esc(r.id)}" data-tip="Make an offer" data-tip-d="The deal sheet opens here.">Make an offer</button>${rivalLines(P, r.id)
            .map((d) => lineBtn(P, d, RIVAL_KEY[d.action.type] ?? d.label, "ll-btn ll-btn--secondary", `act-${d.action.type.replace(/\W/g, "_")}`))
            .join("")}`
        : "";
      // the motions that name him (his Investigation, the Compulsory Purchase of his streets): the sheet opens on them
      const table = tableKey(P, rivalFilter(r.id, r.deeds.filter((d) => d.kind === "street").map((d) => d.sq)), `Table a motion on ${r.name}`, "actTableR");
      return offerKeys || table ? `<div class="rd-acts">${offerKeys}${table}</div>` : "";
    })()}
    ${folio(HALL_FOLIO["hall-rivals"][1])}`;
}

const RIVAL_KEY: Record<string, string> = { "events/sendFlowers": "Send flowers", "banking/offerRescue": "Offer a rescue", "banking/withdrawRescue": "Withdraw your rescue" };
/** Docket lines aimed at one rival: flowers in the Infirmary, a rescue in shortfall (offer or withdraw). */
export function rivalLines(P: Pick<HallCtx, "docket">, rival: string): DocketItem[] {
  return P.docket.filter((d) => {
    const a = d.action as unknown as { type: string; to?: string; target?: string };
    if (a.type === "events/sendFlowers") return a.to === rival;
    if (a.type === "banking/offerRescue") return a.target === rival;
    if (a.type === "banking/withdrawRescue") return d.label.endsWith(" " + rival);
    return false;
  });
}

// ------------------------------------------------------------------ the Gazette archive (pp. 51–52)

function gazetteL(P: HallCtx): string {
  const f = P.f;
  const eds = f.editions;
  const list = eds.length
    ? `<div class="eds" role="listbox" aria-label="Editions" id="edList">${eds
        .map((e, k) => `<button class="row ed" type="button" role="option" id="ed-${k}" data-h-act="selG" data-h-g="${k}" aria-selected="${P.sel.g === k}" tabindex="${P.sel.g === k ? 0 : -1}">
      <span class="ed__d"><b>Q${e.quarterOfYear} · Y${e.year}</b>Close</span><span class="ed__h"><b>${esc(e.headlines[0] ?? "The quarter closes")}</b><small>${esc(e.headlines.slice(1, 3).join(" · ") || `${e.results.length} council vote${e.results.length === 1 ? "" : "s"}`)}</small></span></button>`)
        .join("")}</div>`
    : `<p class="note">No edition has been printed yet: the first comes at the close of the quarter.</p>`;
  const res = f.results.slice(0, 6);
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · The Gazette archive</div><h2 class="sm">Back numbers</h2></div>
    <div class="hc-scroll">${list}</div>
    <div class="results"><div class="lbl mt">Council results</div>
      ${res.length ? `<table class="bb-table"><thead><tr><th>Q</th><th>Business</th><th class="n">Votes</th><th class="n">Result</th></tr></thead><tbody>
      ${res.map((r) => `<tr><td>${qLabel(r.quarter).replace(" · Year ", "·Y")}</td><td>${esc(r.title)}</td><td class="n">${r.yes}–${r.no}${r.abstain ? "–" + r.abstain : ""}</td><td class="n ${r.passed ? "pass" : "fail"}">${r.passed ? "Carried" : r.vetoed ? "Vetoed" : "Lost"}</td></tr>`).join("")}</tbody></table>` : `<p class="note">The council has not yet sat.</p>`}</div>
    ${folio(HALL_FOLIO["hall-gazette"][0])}`;
}

function gazetteR(P: HallCtx): string {
  const e = P.f.editions[P.sel.g] ?? P.f.editions[0];
  if (!e) return `<div class="ll-book__head"><div class="ll-eyebrow">The edition</div><h2 class="sm">No edition yet</h2>${backBtn("backGazette")}</div>${folio(HALL_FOLIO["hall-gazette"][1])}`;
  const [lead, ...rest] = e.headlines;
  return `<div class="ll-book__head hc-nb"><div class="ll-eyebrow">Q${e.quarterOfYear} · Year ${e.year}</div><h2 class="sm">The edition</h2>${backBtn("backGazette")}</div>
    <article class="news" aria-label="The Porthaven Gazette, Q${e.quarterOfYear}, Year ${e.year}">
      <div class="news__mast"><b>The Porthaven Gazette</b><small><span>Q${e.quarterOfYear} · Year ${e.year}</span><span>Close of Quarter</span><span>One Penny</span></small></div>
      <h3 class="news__h">${esc(lead ?? "The Quarter Closes")}</h3>
      <div class="news__cols">${e.results.length ? `<div class="news__box"><div><b>The Council</b></div>${e.results.map((r) => `<div><span>${esc(r.title)}</span><span>${r.passed ? "Carried" : r.vetoed ? "Vetoed" : "Lost"} ${r.yes}–${r.no}</span></div>`).join("")}</div>` : ""}
        ${rest.map((h) => `<p>${esc(h)}</p>`).join("")}${e.wardsOnStrike.length ? `<p>On strike: ${esc(e.wardsOnStrike.join(", "))}.</p>` : ""}</div>
      <div class="news__foot">Money in the city ${F(e.moneySupply)}</div></article>
    ${folio(HALL_FOLIO["hall-gazette"][1])}`;
}

// ------------------------------------------------------------------ the Mayoralty (pp. 53–54, edition 3)

function mayorL(P: HallCtx, m: MayorFacts): string {
  const f = P.f;
  const mc = m.mayor;
  const nc = noConfidenceLine(P.docket);
  const ncState = m.nc ? "on the order paper, heard first at this sitting" : nc ? (nc.available !== false ? `may be tabled now${typeof nc.cost === "number" ? ` · ${F(nc.cost)}` : ""}` : nc.reason ?? "not available now") : "not on the Docket";
  const lead: Array<[string, string]> = [
    ["Next Mayor election", m.next.label + (m.next.snap ? " (after a Motion of No Confidence)" : "")],
    ["No Confidence", ncState],
    ["Public mood", `${m.mood} of 100`],
  ];
  const tag = (x: FigureFactLike) => `${x.endorsement ? `<span class="mf-tag" title="The Gazette's endorsement">Gazette</span>` : ""}${x.club ? `<span class="mf-tag" title="The Crown Club">Club</span>` : ""}`;
  const rows = m.figures
    .map(
      (x) => `<tr id="mf-${esc(x.c.id)}"><td>${seatChip(x.c)}</td><td><b>${esc(shortCllr(x.c))}</b><small>${esc(x.c.traits.map((t) => TRAIT_NAME[t]).join(", "))}</small></td>
        <td class="n ${dCls(x.disposition)}">${sg(x.disposition)}</td><td class="n ${dCls(x.score)}">${sg(x.score)}${tag(x)}</td></tr>`,
    )
    .join("");
  const ncCard = m.nc ? `<div class="mf-nc">${motionCard(P, m.nc, f.agenda.indexOf(m.nc) + 1)}</div>` : "";
  return `<div class="ll-book__head"><div class="ll-eyebrow">City Hall · The Mayoralty</div><h2 class="sm">${mc ? `Mayor ${esc(mc.name)}` : "The chair is vacant"}</h2>
      <span class="hd-meta">${mc ? `<b>${esc(mc.ward ? `Ward ${roman(mc.ward)} · ${mc.wardName ?? ""}` : "At large")}</b>${esc(mc.traits.map((t) => TRAIT_NAME[t]).join(", "))}` : "<b>The Council</b>names its candidate at the sitting"}</span></div>
    ${mc && m.electedAt ? `<p class="note mf-at">Elected at ${esc(m.electedAt)}.</p>` : ""}
    <ul class="ll-leaders uf-lead mf-lead">${lead.map(([k, v]) => `<li><span>${esc(k)}</span><span class="ll-dots"></span><span>${esc(v)}</span></li>`).join("")}</ul>
    <div class="lbl mt">Your figures with the thirteen<small>${term("Disposition", "council-disposition", "Chapter X: Disposition")} · ${term("Election score", "council-mayor", "Chapter X: The Mayor")}</small></div>
    <div class="hc-scroll mf-scroll">${rows ? `<table class="bb-table mf-t" aria-label="Your figures with the thirteen"><thead><tr><th></th><th>Councillor</th><th class="n">Disp.</th><th class="n">Election</th></tr></thead><tbody>${rows}</tbody></table>` : `<p class="note">No sitting councillor.</p>`}${ncCard}</div>
    <ul class="ll-leaders uf-lead mf-foot"><li><span>At +30 or more toward you</span><span class="ll-dots"></span><span>${m.atThirty} of ${m.seats}</span></li></ul>
    ${folio(HALL_FOLIO["hall-mayor"][0])}`;
}
type FigureFactLike = { endorsement: number; club: number };

function mayorR(P: HallCtx, m: MayorFacts): string {
  const f = P.f;
  const mc = m.mayor;
  const sur = (n: string) => n.split(" ").slice(-1)[0] ?? n;
  const line = (left: string, right: string, key = "", cls = "") => `<li class="mb-row${cls}"><span class="mb-who">${left}</span><span class="ll-dots"></span><span class="mb-v">${right}</span>${key}</li>`;
  const ballot = [
    line("The Council’s candidate", mc ? `named at the sitting · Mayor ${esc(sur(mc.name))} in the chair` : "named at the sitting", "", " mb-row--council"),
    ...m.ballot.map((b) =>
      line(
        who(f, b.seat.id),
        b.standing ? `Reputation ${b.reputation}${b.endorsed ? " · endorsed by the Gazette" : ""}` : `not on the ballot: ${esc(b.reasons.join("; "))}`,
        "",
        b.standing ? "" : " is-off",
      ),
    ),
  ].join("");
  const endorsedBy = m.endorsed ? (m.endorsed === f.me ? "You" : f.seats.find((s) => s.id === m.endorsed)?.name ?? m.endorsed) : "none this quarter";
  const clubC = m.club ? f.councillors.find((c) => c.id === m.club!.councillor) : null;
  const club = m.club ? `${m.club.seat === f.me ? "You" : esc(f.seats.find((s) => s.id === m.club!.seat)?.name ?? m.club.seat)}, ${esc(clubC ? shortCllr(clubC) : m.club.councillor)}` : "none this quarter";
  const terms: Array<[string, string]> = [
    ["Seats to win", `${m.next.seatsToWin} of ${m.seats}`],
    [`Bar at today’s mood (${m.mood})`, sg(m.bar)],
    ["The Gazette’s endorsement", esc(endorsedBy)],
    ["The Crown Club", club],
  ];
  const nc = noConfidenceLine(P.docket);
  const keys: string[] = [];
  if (nc) keys.push(lineBtn(P, nc, "Table a Motion of No Confidence", "ll-btn ll-btn--sm", "actNoConf"));
  for (const c of m.charters) {
    const label = `Name a challenger · Ward ${roman(c.ward)}`;
    keys.push(
      `<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" id="actNominate${c.ward}" data-h-act="nominate" data-h-ward="${c.ward}" data-sound="none" data-tip="${esc(label)}"${c.problem ? ` aria-disabled="true" data-tag-why="${esc(c.problem)}"` : ` data-tip-d="${esc(`${c.name}${c.challenger ? ` · ${c.challenger.name}` : ""}`)}"`}>${esc(label)}</button>`,
    );
  }
  // the Gazette's endorsement and the Crown Club each reach one at-large councillor of the chair's choosing
  const pickKeys = (ls: DocketItem[], label: string, id: string) =>
    ls.length
      ? `<div class="mb-club" id="${id}"><span class="lbl">${esc(label)}</span><div class="mb-club__keys">${ls
          .map((d) => {
            const c = f.councillors.find((x) => x.id === (d.action as unknown as { councillor: string }).councillor);
            return lineBtn(P, d, c ? shortCllr(c) : d.label, "ll-btn ll-btn--sm ll-btn--secondary");
          })
          .join("")}</div></div>`
      : "";
  const endorseKeys = pickKeys(endorseLines(P.docket), "The Gazette endorses you to", "actEndorse");
  const cl = clubLines(P.docket);
  const clubKeys = cl.length
    ? `<div class="mb-club"><span class="lbl">Host the Crown Club</span><div class="mb-club__keys">${cl
        .map((d) => {
          const c = f.councillors.find((x) => x.id === (d.action as unknown as { councillor: string }).councillor);
          return lineBtn(P, d, c ? shortCllr(c) : d.label, "ll-btn ll-btn--sm ll-btn--secondary");
        })
        .join("")}</div></div>`
    : "";
  return `<div class="ll-book__head"><div class="ll-eyebrow">Election of a Mayor · ${esc(m.next.label)}</div><h2 class="sm">The ballot</h2>${backBtn("backMayor")}</div>
    <div class="hc-scroll mb-scroll" id="mbScroll">
    <ul class="ll-leaders mb-list">${ballot}</ul>
    <ul class="ll-leaders uf-lead mb-terms">${terms.map(([k, v]) => `<li><span>${esc(k)}</span><span class="ll-dots"></span><span>${v}</span></li>`).join("")}</ul>
    ${keys.length ? `<div class="cf-more hc-mt mb-keys">${keys.join("")}</div>` : ""}
    ${endorseKeys}
    ${clubKeys}
    </div>
    <div class="ll-preview" id="pvMayor" aria-live="polite"></div>
    ${folio(HALL_FOLIO["hall-mayor"][1])}`;
}

/** One page's HTML. `opts.offer`: the rivals' dossier may offer "Make an offer" (the moments screen's slip). */
export function hallHTML(page: HallPage, side: "L" | "R", P: HallCtx, opts: { offer?: boolean } = {}): string {
  const body = (() => {
    switch (page) {
      case "hall":
        return side === "L" ? summaryL(P) : summaryR(P);
      case "hall-council":
        return side === "L" ? councilL(P) : councilR(P);
      case "hall-utils":
        return side === "L" ? utilsL(P) : utilsR(P);
      case "hall-scandal":
        return side === "L" ? scandalL(P) : scandalR(P);
      case "hall-rivals":
        return side === "L" ? rivalsL(P) : rivalsR(P, opts.offer !== false);
      case "hall-gazette":
        return side === "L" ? gazetteL(P) : gazetteR(P);
      case "hall-mayor":
        if (!P.m) return side === "L" ? summaryL(P) : summaryR(P);
        return side === "L" ? mayorL(P, P.m) : mayorR(P, P.m);
    }
  })();
  return `<div class="hc hc--${page}">${body}</div>`;
}

/** The chapter tab's sub line: facts only. */
export function hallTabSub(f: HallFacts): string {
  const n = f.agenda.length;
  return n ? `${n} motion${n === 1 ? "" : "s"} tabled` : `Mood ${f.mood}`;
}
