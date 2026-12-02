/**
 * The Book's pages, as HTML, from the facts (model.ts) and the Docket. The markup and classes are docs/ui/book-estate.html's
 * (the approved look); the words are facts and the engine's own terms. No page forecasts, ranks or recommends: the
 * mock-up's "best next build", "likely in Q3" and the other chapters' suggestions are gone, and so are links that would
 * send the player to another section to act.
 */
import { BOARD, WARDS, type DocketItem } from "@lien/engine";
import { florins } from "../../game/money";
import { back, esc } from "./binding.js";
import { actionSquare, wardMotionLines, buildLines, deedLines, insuranceLines, levelName, verb, type BookFacts, type Deed } from "./model";
import { effectiveRentPolicy } from "@lien/engine/src/modules/events/queries";
import { MONEY_PAGES, type MoneyPageId } from "../book-money/pages";
import { MARKET_PAGES, type MarketPage } from "../market/chapter";
import { DEALS_PAGES, type DealsPage } from "../deals/chapter";
import { HALL_PAGES, type HallPage } from "../cityhall/pages";

/** Chapter I's own pages; the other chapters' pages are their modules' (book-money, market, deals, cityhall). */
export type EstatePage = "summary" | "deeds" | "build" | "insure";
export type PageId = EstatePage | MoneyPageId | MarketPage | DealsPage | HallPage;
export const ESTATE_PAGES: EstatePage[] = ["summary", "deeds", "build", "insure"];
export const PAGES: PageId[] = [...ESTATE_PAGES, ...MONEY_PAGES, ...MARKET_PAGES, ...DEALS_PAGES, ...HALL_PAGES];
export const CHAPTER = Object.fromEntries([
  ...ESTATE_PAGES.map((p) => [p, "estate"]),
  ...MONEY_PAGES.map((p) => [p, "money"]),
  ...MARKET_PAGES.map((p) => [p, "market"]),
  ...DEALS_PAGES.map((p) => [p, "deals"]),
  ...HALL_PAGES.map((p) => [p, "hall"]),
]) as Record<PageId, string>;
export const FIRST: Record<string, PageId> = { estate: "summary", money: "money", market: "market", deals: "deals", hall: "hall" };
export const isEstate = (p: string): p is EstatePage => (ESTATE_PAGES as string[]).includes(p);
const FOLIO: Record<EstatePage, [number, number]> = { summary: [1, 2], deeds: [3, 4], build: [5, 6], insure: [7, 8] };
export const CHAPTERS = [
  { id: "estate", rn: "I", name: "Estate" },
  { id: "money", rn: "II", name: "Money" },
  { id: "market", rn: "III", name: "Market" },
  { id: "deals", rn: "IV", name: "Deals" },
  { id: "hall", rn: "V", name: "City Hall" },
];
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const plural = (n: number, one: string, many = one + "s") => `${word(n)} ${n === 1 ? one : many}`;

/** Everything a page needs to draw itself. `lines` collects the Docket lines the page put on buttons (data-line = index). */
export interface PageCtx {
  f: BookFacts;
  docket: DocketItem[];
  sel: number | null;
  lines: DocketItem[];
  policies: Array<{ id: string; kind: string; square: number | null; ward: number | null }>;
  quarterLabel: string;
}

const F = (c: number) => florins(c);
/** Engraved numerals from cents: <span class="cur">ƒ</span>1,126<span class="dec">.50</span>. */
export function NUM(c: number): string {
  const s = florins(c);
  const m = s.match(/^(−?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? '<span class="sgn">−</span>' : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
}
const folio = (n: number) => `<span class="ll-book__folio">— ${n} —</span>`;
const wardAttr = (d: { ward: number }) => (d.ward ? `data-ward="${d.ward - 1}"` : 'style="--ward:#857860"');
const band = (d: Deed) => (d.kind === "street" ? ROMAN[d.ward - 1] : d.kind === "tram" ? "T" : "U");

export function stateLine(d: Deed): string {
  if (d.mortgaged) return "Mortgaged";
  if (d.build) return `${levelName(d.level)} → ${levelName(d.build.target)} under way`;
  if (d.kind === "tram") return "Tram line";
  if (d.kind === "utility") return "Utility franchise";
  return levelName(d.level);
}
const pips = (d: Deed) =>
  d.kind !== "street"
    ? ""
    : `<span class="pips" aria-hidden="true">${[1, 2, 3, 4].map((k) => `<i class="${k <= d.level ? "on" : d.build && k === d.build.target ? "q" : ""}"></i>`).join("")}</span>`;
/** The printed rent for a landing at the deed's level now (the ladder's marked step), or null. */
const rentNow = (d: Deed) => d.ladder.find((r) => r.now)?.cents ?? null;

/** A Docket line as a document button: available lines commit; greyed ones refuse with the engine's reason in the hang tag. */
function lineBtn(P: PageCtx, d: DocketItem, label: string, cls = ""): string {
  const k = P.lines.push(d) - 1;
  const off = d.available === false;
  const tip = off ? `data-tip="${esc(d.label)}" data-tag-why="${esc(d.reason ?? "Not available now")}" aria-disabled="true"` : `data-tip="${esc(d.label)}" data-tip-d="${esc(d.hint ?? "")}"`;
  const a = d.action as unknown as Record<string, unknown>;
  // a policy's kind is in the id: a ward's Rent Guarantee and a street's fire cover can share a number
  const id = ("ln-" + [a.type, ...(a.type === "events/buyInsurance" && a.policy !== undefined && a.target != null ? [a.policy] : []), a.square ?? a.target ?? a.policyId ?? a.policy ?? ""].join("-") + (a.ward !== undefined ? `-w${a.ward}` : "")).replace(/[^a-zA-Z0-9-]/g, "_");
  return `<button class="ll-btn ll-btn--sm${cls}" type="button" id="${id}" data-line="${k}" data-sound="none" ${tip}>${esc(label)}</button>`;
}
/** The preview line for a Docket line: its label and the engine's terms (or, greyed, its reason). */
export function previewHTML(d: DocketItem | null): { html: string; refused: boolean } {
  if (!d) return { html: "", refused: false };
  if (d.available === false) return { html: `<b>${esc(d.label)}</b>. ${esc(d.reason ?? "Not available now")}.`, refused: true };
  const cost = typeof d.cost === "number" && d.cost > 0 ? ` <span class="ll-owe">−${esc(F(d.cost))} now</span>.` : "";
  return { html: `<b>${esc(d.label)}</b>.${cost} ${esc(d.hint ?? "")}`, refused: false };
}
const btnText = (d: DocketItem) => (typeof d.cost === "number" && d.cost > 0 && d.available !== false ? `${verb(d)} · ${F(d.cost)}` : verb(d));

// ------------------------------------------------------------------ Chapter I · Summary

function summaryL(P: PageCtx): string {
  const f = P.f;
  const n = f.deeds.length;
  const streets = f.deeds.filter((d) => d.kind === "street").length;
  const trams = f.deeds.filter((d) => d.kind === "tram").length;
  const utils = f.deeds.filter((d) => d.kind === "utility").length;
  const extra = [trams ? plural(trams, "tram line") : "", utils ? plural(utils, "utility", "utilities") : ""].filter(Boolean);
  const sentence = !n
    ? "You hold <b>no deeds</b> yet."
    : `You hold <b>${plural(n, "deed")}</b>: ${streets ? `${plural(streets, "street")} in ${plural(f.wards.length, "ward")}` : "no streets"}${extra.length ? ` and ${extra.join(" and ")}` : ""}.`;
  const charters = f.wards.filter((w) => w.charter);
  const wardRows = f.wards
    .map((w) => `<li><span>${esc(w.name)}</span><span class="ll-dots"></span><span>${w.held} of ${w.streets.length}${w.charter ? (w.suspended ? " · charter suspended" : " · charter") : ""}</span></li>`)
    .join("");
  return `<div class="ll-book__head"><div class="ll-eyebrow">Chapter I · Summary</div><h2 id="hSum">Estate</h2></div>
    <p class="ll-sentence">${sentence}${charters.length ? ` You hold the charter of <b>${charters.map((w) => esc(w.name)).join("</b> and <b>")}</b>.` : ""}</p>
    <div class="ll-figures sum-fig">
      <div class="ll-figure"><span class="ll-figure__k">Deeds held</span><span class="ll-num ll-num--xl" id="figDeeds" tabindex="0" data-tip="Deeds held" data-tip-v="${n}">${n}</span>
        <span class="ll-figure__sub">${f.mortgaged.length ? `${word(f.mortgaged.length)} mortgaged` : "none mortgaged"}</span></div>
      <div class="ll-figure"><span class="ll-figure__k">Assessed value</span><span class="ll-num ll-num--md" id="figValue" tabindex="0" data-tip="Assessed value" data-tip-v="${esc(F(f.assessedTotal))}" data-tip-d="The city's assessment of your deeds, on which land tax is charged.">${NUM(f.assessedTotal)}</span>
        <span class="ll-figure__sub">the city's assessment</span></div>
      <div class="ll-figure"><span class="ll-figure__k">Under construction</span><span class="ll-num ll-num--md" id="figBuild" tabindex="0">${f.building.length}</span>
        <span class="ll-figure__sub">${f.building.length ? `${F(f.building.reduce((a, d) => a + (d.build?.cost ?? 0), 0))} paid` : "nothing under way"}</span></div>
    </div>
    <div class="best ll-card is-quiet bk-charters">
      <div class="best__k">Ward charters</div>
      ${wardRows ? `<ul class="ll-leaders wards">${wardRows}</ul>` : `<p class="note">You hold no street in any ward.</p>`}
    </div>
    ${folio(FOLIO.summary[0])}`;
}

function miniBtn(P: PageCtx, sq: number, s: number): string {
  const f = P.f;
  const d = f.deeds.find((x) => x.sq === sq);
  const lot = f.st.lots[sq];
  const name = BOARD[sq]!.name;
  if (!d) {
    const owner = lot?.owner ? f.st.seats.find((x) => x.id === lot.owner)?.name ?? "another holder" : null;
    const sub = owner ? `Held by ${owner}` : `Unowned · ${F((BOARD[sq] as { price?: number }).price ?? 0)}`;
    return `<button class="mini is-ghost" type="button" id="mini${sq}" data-act="ghost" data-tip="${esc(name)}" data-tip-d="${esc(sub)}" aria-label="${esc(`${name}: ${sub}`)}">
      <img data-mini="${sq}" data-s="${s}" alt=""><span class="mini__nm">${esc(name)}</span><span class="mini__lv">${esc(sub)}</span></button>`;
  }
  const r = rentNow(d);
  const sub = d.mortgaged ? "Mortgaged" : `${stateLine(d)}${r !== null ? ` · ${F(r)}` : ""}`;
  const tip = `${name}: ${d.mortgaged ? "mortgaged" : stateLine(d).toLowerCase()}${r !== null && !d.mortgaged ? `, printed rent ${F(r)} a landing` : ""}. Open its deed.`;
  return `<button class="mini${d.mortgaged ? " is-mort" : ""}" type="button" id="mini${sq}" data-act="open" data-sq="${sq}" data-tip="${esc(name)}" data-tip-d="${esc(tip)}" aria-label="${esc(tip)}">
    <img data-mini="${sq}" data-s="${s}" alt="">${d.mortgaged ? `<span class="bb-imp" data-imp="MORTGAGED" data-imp-size="${Math.round(128 * s / 1.1)}" data-imp-tilt="-9" aria-hidden="true"></span>` : ""}${d.build ? `<span class="tick" aria-hidden="true">✎</span>` : ""}
    <span class="mini__nm">${esc(name)}</span><span class="mini__lv">${esc(sub)}</span></button>`;
}

const POLICY_X: Record<string, string> = { benevolent: "×0.80", fair: "×1.00", firm: "×1.20", gouging: "×1.50" };
const capWord = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
/** A chartered ward's rent policy: the one in force (the engine's reader), the one set for next quarter, and the
 *  Docket's other policies as keys. */
export function rentPolicyRow(P: Pick<PageCtx, "f" | "docket" | "lines">, ward: number): string {
  const lines = P.docket.filter((d) => d.action.type === "property/setRentPolicy" && (d.action as unknown as { ward: number }).ward === ward);
  if (!lines.length) return "";
  const pol = (d: DocketItem) => String((d.action as unknown as { policy: string }).policy);
  let now: string | null = null;
  let next: string | null = null;
  try {
    now = effectiveRentPolicy(P.f.st, ward);
    const ws = (P.f.st.modules.property as unknown as { wards?: Record<string, { nextPolicy?: { policy: string } | null }> }).wards?.[String(ward)];
    next = ws?.nextPolicy?.policy ?? null;
  } catch {
    now = null;
  }
  const fact = now ? `Rent policy: <b>${esc(capWord(now))}</b> ${POLICY_X[now] ?? ""}${next && next !== now ? ` · <b>${esc(capWord(next))}</b> from next quarter` : ""}` : "Rent policy";
  return `<div class="shelf__pol"><span class="shelf__polnow">${fact}</span>${lines.map((d) => lineBtn(P as PageCtx, d, `${capWord(pol(d))} ${POLICY_X[pol(d)] ?? ""}`)).join("")}</div>`;
}

function summaryR(P: PageCtx): string {
  const f = P.f;
  const others = f.deeds.filter((d) => d.kind !== "street");
  const nw = f.wards.length + (others.length ? 1 : 0);
  const s = nw <= 1 ? 1.05 : nw === 2 ? 0.82 : nw <= 4 ? 0.72 : 0.6;
  const shelf = (w: BookFacts["wards"][number]) => {
    const status = w.charter ? `<span class="shelf__st ok">${w.held} of ${w.streets.length} · Charter</span>` : `<span class="shelf__st">${w.held} of ${w.streets.length}${nw > 2 ? "" : " streets"}</span>`;
    return `<div class="shelf" data-ward="${w.ward - 1}"><div class="shelf__hd"><span class="wchip" aria-hidden="true">${ROMAN[w.ward - 1]}</span><b>${esc(w.name)}</b><i></i>${status}</div>
      <div class="shelf__row">${w.streets.map((sq) => miniBtn(P, sq, s)).join("")}</div>${w.charter ? rentPolicyRow(P, w.ward) : ""}</div>`;
  };
  const othersH = others.length
    ? `<div class="shelf bk-others"><div class="shelf__hd"><span class="wchip" aria-hidden="true" style="--ward:#857860">T</span><b>Trams &amp; utilities</b><i></i><span class="shelf__st">${others.length} held</span></div>
      <div class="bk-chips">${others.map((d) => `<button type="button" class="bk-chip${d.mortgaged ? " is-mort" : ""}" data-act="open" data-sq="${d.sq}" data-tip="${esc(d.name)}" data-tip-d="${esc(stateLine(d))}. Open its deed."><b>${esc(d.name)}</b><small>${esc(stateLine(d))}</small></button>`).join("")}</div></div>`
    : "";
  const empty = !f.deeds.length
    ? `<div class="empty">${CRANE}<p>No deeds in your name.</p><small>Deeds you buy or win at auction are filed here.</small></div>`
    : "";
  const ins = insuranceLines(P.docket).length > 0 || f.policies.length > 0;
  const nb = f.building.length;
  return `<div class="ll-book__head"><div class="ll-eyebrow">Holdings by ward</div><h2 class="sm">On the Ring</h2></div>
    <div class="bk-shelves${nw > 2 ? " is-dense" : ""}">${f.wards.map(shelf).join("")}${othersH}${empty}</div>
    <div class="sum-ix"><div class="lbl">In this chapter</div><ul class="ll-index">
      <li><button type="button" id="ixDeeds" data-go="deeds" data-sound="none"><b>Deeds</b><i></i><small>${f.deeds.length ? plural(f.deeds.length, "deed") : "none yet"} · p. 3</small></button></li>
      <li><button type="button" id="ixBuild" data-go="build" data-sound="none"><b>Construction</b><i></i><small>${nb ? `${word(nb)} under way` : "nothing under way"} · p. 5</small></button></li>
      ${ins ? `<li><button type="button" id="ixIns" data-go="insure" data-sound="none"><b>Insurance</b><i></i><small>${f.policies.length ? `${plural(f.policies.length, "policy", "policies")} held` : "no policies held"} · p. 7</small></button></li>` : ""}
    </ul></div>
    ${folio(FOLIO.summary[1])}`;
}

// ------------------------------------------------------------------ Chapter I · Deeds

function deedsL(P: PageCtx): string {
  const f = P.f;
  const card = (d: Deed) => {
    const sel = P.sel === d.sq;
    const r = rentNow(d);
    return `<button class="deed ll-card ll-card--press${d.mortgaged ? " is-mort" : ""}" type="button" role="option" id="deed${d.sq}" data-act="sel" data-sq="${d.sq}" aria-selected="${sel}" tabindex="${sel ? 0 : -1}">
      <span class="deed__band" ${wardAttr(d)} aria-hidden="true">${band(d)}</span>
      <span class="deed__tx"><b>${esc(d.name)}</b><small>${d.ward ? esc(WARDS[d.ward - 1]!.name) + " · " : ""}${esc(stateLine(d))}${pips(d)}</small></span>
      <span class="deed__rent">${r !== null && !d.mortgaged ? `<span class="ll-num ll-num--sm">${NUM(r)}</span><small>printed, a landing</small>` : d.mortgaged ? `<small class="ll-owe">mortgaged</small>` : ""}</span></button>`;
  };
  return `<div class="ll-book__head"><div class="ll-eyebrow">Chapter I · Deeds</div><h2 class="sm" id="hDeeds">Your deeds</h2>${back("bkBackSum")}</div>
    ${f.deeds.length ? `<div class="deeds${f.deeds.length > 5 ? " is-many" : ""}" role="listbox" aria-label="Your deeds" id="deedList">${f.deeds.map(card).join("")}</div>` : `<div class="empty">${CRANE}<p>No deeds in your name.</p></div>`}
    ${folio(FOLIO.deeds[0])}`;
}

/** The deal sheet for this deed, opened over the Book (Chapter IV's composer; its Send is the engine's to judge). */
const offerBtn = (d: Deed) =>
  `<button class="ll-btn ll-btn--secondary" type="button" id="ln-offer-${d.sq}" data-act="offer" data-sq="${d.sq}" data-tip="Make an offer" data-tip-d="Opens the deal sheet with ${esc(d.name)} on your side of the table.">Make an offer…</button>`;
/** The council's motions for the deed's ward (a zoning variance, a liquor licence, tram infrastructure…): a key that
 *  opens the tabling sheet over this page, filtered to them; offered only when the Docket offers at least one, greyed
 *  with the engine's reason when none can be tabled now. */
export function wardMotionKey(docket: DocketItem[], ward: number): string {
  const lines = wardMotionLines(docket, ward);
  if (!lines.length) return "";
  const open = lines.some((d) => d.available !== false);
  const why = open ? "" : lines[0]!.reason ?? "Not available now";
  const label = "Table a motion on this ward";
  const short = "Ward motions…";
  return `<button class="ll-btn ll-btn--secondary" type="button" id="ln-table-ward-${ward}" data-act="table" data-ward="${ward}" data-sound="none" data-tip="${esc(label)}"${open ? ` data-tip-d="${esc(`${lines.length} motion${lines.length === 1 ? "" : "s"} for ${WARDS[ward - 1]?.name ?? "this ward"} on the Docket`)}"` : ` aria-disabled="true" data-tag-why="${esc(why)}"`} aria-label="${esc(label)}">${esc(short)}</button>`;
}
function deedsR(P: PageCtx): string {
  const f = P.f;
  const d = f.deeds.find((x) => x.sq === P.sel) ?? f.deeds[0];
  if (!d) return `<div class="ll-book__head"><div class="ll-eyebrow">The deed</div><h2 class="sm">Nothing filed</h2></div>${folio(FOLIO.deeds[1])}`;
  const w = d.ward ? f.wards.find((x) => x.ward === d.ward) : null;
  const head = d.kind === "street" ? `No. ${d.sq} · ${WARDS[d.ward - 1]!.name} · ${w ? (w.charter ? "Charter held" : `${w.held} of ${w.streets.length} held`) : ""}` : `No. ${d.sq} · ${d.kind === "tram" ? "Tram line" : "Utility"}`;
  const ladder = d.ladder.length
    ? `<ol class="ladder${d.mortgaged ? " is-mort" : ""}${d.ladder.length === 4 ? " is-four" : ""}" aria-label="Printed rent, a landing">${d.ladder
        .map((r, k) => {
          const firstOver = r.overCap && !d.ladder[k - 1]?.overCap;
          // the pencilled note is written once, under the first rung it applies to (it runs wider than a rung)
          const firstCapped = r.capped !== undefined && d.ladder[k - 1]?.capped === undefined;
          const note = firstCapped ? "capped at the deed's value" : r.capped === undefined && firstOver ? "needs variance" : "";
          const endCls = k >= d.ladder.length - 2 ? ' class="is-end"' : "";
          return `<li class="${[r.now ? "is-now" : "", d.build && r.key === "l" + d.build.target ? "is-next" : "", r.overCap ? "is-cap" : ""].join(" ").trim()}"><span>${esc(r.label)}</span><b>${esc(F(r.capped ?? r.cents))}</b>${note ? `<em${endCls}>${note}</em>` : ""}</li>`;
        })
        .join("")}</ol>`
    : "";
  const lines = deedLines(P.docket, d.sq, P.policies);
  const acts = lines.map((l) => lineBtn(P, l, btnText(l), /mortgage|demolish|cancelInsurance/.test(String((l.action as { type: string }).type)) ? " ll-btn--secondary" : "")).join("");
  const first = lines.find((l) => l.available !== false) ?? lines[0] ?? null;
  const pv = previewHTML(first);
  const bld = d.build ? `${levelName(d.level)} → ${levelName(d.build.target)} under way · ${F(d.build.cost)} paid` : d.level ? `${levelName(d.level)} · ${F(d.buildSpend)} spent` : d.kind === "street" ? "none" : "—";
  return `<div class="dd-band" ${wardAttr(d)}><small>${esc(head)}</small><b id="hDeed">${esc(d.name)}</b></div>
    <div class="dd-mid">
      ${d.kind === "street" ? `<div class="mini${d.mortgaged ? " is-mort" : ""}" aria-hidden="true"><img data-mini="${d.sq}" data-s="2" alt=""></div>` : `<div class="bk-glyph" aria-hidden="true">${band(d)}</div>`}
      <ul class="ll-leaders dd-facts">
        <li><span>List price</span><span class="ll-dots"></span><span>${esc(F(d.price))}</span></li>
        ${d.kind === "street" ? `<li><span>Buildings</span><span class="ll-dots"></span><span>${esc(bld)}</span></li>` : ""}
        <li><span>Assessed</span><span class="ll-dots"></span><span>${esc(F(d.assessed))}</span></li>
        ${d.mortgaged ? `<li><span>Owed on its mortgage</span><span class="ll-dots"></span><span class="ll-owe">${esc(F(d.claim ?? 0))}</span></li>` : `<li><span>Mortgage value</span><span class="ll-dots"></span><span>${esc(F(d.mortgageValue))}</span></li>`}
        ${d.kind === "street" ? `<li><span>Fire &amp; Casualty</span><span class="ll-dots"></span><span>${d.insured ? "insured" : "not insured"}</span></li>` : ""}
      </ul>
      ${d.mortgaged ? `<span class="bb-imp" id="mortStamp" data-imp="MORTGAGED" data-imp-size="150" data-imp-tilt="-7"></span>` : ""}
    </div>
    ${ladder}
    ${d.rentLine && !d.mortgaged ? `<p class="dd-rentline" id="ddRentLine">${esc(d.rentLine.text)}${d.rentLine.levyTicker ? `<small>A fifth of every rent here goes to ${esc(d.rentLine.levyTicker)}, the company that serves the ward.</small>` : ""}</p>` : ""}
    <div class="dd-acts${lines.length > 2 ? " is-wrap" : ""}" role="group" aria-label="Actions on ${esc(d.name)}">${acts}${offerBtn(d)}${d.kind === "street" && d.ward ? wardMotionKey(P.docket, d.ward) : ""}</div>
    ${lines.length ? `<div class="dd-pv"><div class="ll-preview${pv.refused ? " is-refused" : ""}" id="pvDeed" aria-live="polite">${pv.html}</div></div>` : ""}
    ${folio(FOLIO.deeds[1])}`;
}

// ------------------------------------------------------------------ Chapter I · Construction

const CRANE = `<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M30 110V22M38 110V22M30 22h8M30 34l8 10M38 34l-8 10M30 54l8 10M38 54l-8 10M30 74l8 10M38 74l-8 10M30 94l8 10M38 94l-8 10"/><path d="M18 22h92M34 10v12M34 10l-16 12M34 10l70 12M96 22v26"/><rect x="88" y="48" width="16" height="12"/><path d="M14 110h92"/><rect x="56" y="86" width="30" height="24"/><path d="M56 98h30M66 86v24M76 86v24"/></svg>`;

function buildL(P: PageCtx): string {
  const q = P.f.building;
  const rows = q
    .map(
      (d) => `<div class="q-row ll-card">
      <div class="mini" aria-hidden="true"><img data-mini="${d.sq}" data-s="1" alt=""></div>
      <div><b>${esc(d.name)}</b><small>${esc(levelName(d.level))} → ${esc(levelName(d.build!.target))} · ${esc(F(d.build!.cost))} paid</small><span class="pencil">completes at the start of your next turn</span></div></div>`,
    )
    .join("");
  const paid = q.reduce((a, d) => a + (d.build?.cost ?? 0), 0);
  return `<div class="ll-book__head"><div class="ll-eyebrow">Chapter I · Construction</div><h2 class="sm" id="hBuild">Under way</h2>${back("bkBackSum")}</div>
    ${
      q.length
        ? `<div class="bk-qrows">${rows}</div><ul class="ll-leaders q-foot"><li><span>Paid for work under way</span><span class="ll-dots"></span><span class="ll-owe">${esc(F(paid))}</span></li><li><span>Cash in hand</span><span class="ll-dots"></span><span>${esc(F(P.f.cash))}</span></li></ul>`
        : `<div class="empty">${CRANE}<p>Nothing under construction.</p><small>Work you order from the Docket is listed here while the scaffolding stands.</small></div>`
    }
    ${folio(FOLIO.build[0])}`;
}

function buildR(P: PageCtx): string {
  const all = buildLines(P.docket);
  const lines = [...all.filter((l) => l.available !== false), ...all.filter((l) => l.available === false)];
  const row = (l: DocketItem) => {
    const sq = actionSquare(l);
    const name = sq !== null ? BOARD[sq]!.name : l.label;
    const off = l.available === false;
    return `<li class="${off ? "is-off" : ""}"><div><b>${esc(name)}</b><small>${esc(l.label)}${l.hint && !off ? ` · ${esc(l.hint)}` : ""}</small>${off ? `<span class="pencil">${esc(l.reason ?? "")}</span>` : ""}</div>
      ${lineBtn(P, l, btnText(l))}</li>`;
  };
  const zoning = P.f.wards
    .filter((w) => w.charter)
    .map((w) => `<li><span>${esc(w.name)}</span><span class="ll-dots"></span><span>zoned to a ${esc(levelName(w.cap))}</span></li>`)
    .join("");
  return `<div class="ll-book__head"><div class="ll-eyebrow">On the Docket</div><h2 class="sm">Build lines</h2></div>
    ${lines.length ? `<ul class="opts${lines.length > 5 ? " is-many" : ""}">${lines.map(row).join("")}</ul>` : `<p class="note">The Docket has no build line for you now.</p>`}
    ${zoning ? `<div class="zoning"><div class="lbl">Zoning</div><ul class="ll-leaders">${zoning}</ul></div>` : ""}
    ${folio(FOLIO.build[1])}`;
}

// ------------------------------------------------------------------ Chapter I · Insurance

function policyRows(P: PageCtx, kinds: string[]): string {
  const lines = insuranceLines(P.docket);
  const a = (l: DocketItem) => l.action as unknown as Record<string, unknown>;
  const rows: string[] = [];
  for (const p of P.policies.filter((x) => kinds.includes(x.kind))) {
    const held = P.f.policies.find((x) => x.id === p.id);
    const cancel = lines.find((l) => a(l).type === "events/cancelInsurance" && a(l).policyId === p.id);
    rows.push(`<li><div><b>${esc(held?.kind ?? p.kind)} · ${esc(held?.where ?? "")}</b><small>Held · last premium ${esc(F(held?.premium ?? 0))}${cancel?.hint ? ` · ${esc(cancel.available === false ? "" : cancel.hint)}` : ""}</small>${cancel && cancel.available === false ? `<span class="pencil">${esc(cancel.reason ?? "")}</span>` : ""}</div>
      ${cancel ? lineBtn(P, cancel, "Cancel cover", " ll-btn--secondary") : ""}</li>`);
  }
  const buys = lines.filter((x) => a(x).type === "events/buyInsurance" && kinds.includes(String(a(x).policy)));
  for (const l of [...buys.filter((x) => x.available !== false), ...buys.filter((x) => x.available === false)]) {
    const off = l.available === false;
    rows.push(`<li class="${off ? "is-off" : ""}"><div><b>${esc(l.label.replace(/^Insure:?\s*/, ""))}</b><small>${esc(off ? "" : l.hint ?? "")}</small>${off ? `<span class="pencil">${esc(l.reason ?? "")}</span>` : ""}</div>
      ${lineBtn(P, l, typeof l.cost === "number" && !off ? `Insure · ${F(l.cost)}` : "Insure")}</li>`);
  }
  return rows.join("");
}

function insureL(P: PageCtx): string {
  const rows = policyRows(P, ["fire", "rentGuarantee"]);
  return `<div class="ll-book__head"><div class="ll-eyebrow">Chapter I · Insurance</div><h2 class="sm" id="hIns">Your property</h2>${back("bkBackSum")}</div>
    ${rows ? `<ul class="opts is-many">${rows}</ul>` : `<p class="note">No property cover on the Docket for you now.</p>`}
    ${folio(FOLIO.insure[0])}`;
}
function insureR(P: PageCtx): string {
  const rows = policyRows(P, ["mutualAid", "directorsOfficers"]);
  return `<div class="ll-book__head"><div class="ll-eyebrow">Cover for you</div><h2 class="sm">Your seat</h2></div>
    ${rows ? `<ul class="opts">${rows}</ul>` : `<p class="note">No personal cover on the Docket for you now.</p>`}
    <p class="note" style="margin-top:auto">Premiums are charged at each quarter's close.</p>
    ${folio(FOLIO.insure[1])}`;
}

const RENDER: Record<EstatePage, [(P: PageCtx) => string, (P: PageCtx) => string]> = {
  summary: [summaryL, summaryR],
  deeds: [deedsL, deedsR],
  build: [buildL, buildR],
  insure: [insureL, insureR],
};
export const pageHTML = (id: EstatePage, side: "L" | "R", P: PageCtx) => RENDER[id][side === "L" ? 0 : 1](P);

/** The sub-line under Chapter I's tab: a fact (the other chapters' modules give their own). */
export function estateSub(f: BookFacts): string {
  return f.deeds.length ? `${f.deeds.length} deed${f.deeds.length === 1 ? "" : "s"}` : "no deeds";
}
