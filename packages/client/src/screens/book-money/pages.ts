/**
 * Chapter II's pages, as HTML, from the facts (facts.ts) and the Docket. The look is docs/ui/book-money.html's (the
 * approved mock-up); the words are facts and the engine's own terms. FACTS ONLY: no forecast ("you'll probably
 * collect"), no "nothing needs you this turn", no suggested action, no rating what-ifs, no compounding projection, no
 * "what each grade allows" table. How a system works is the Almanac's: the page names the term and links it.
 *
 * Buttons: data-mgo="<page>" turns a page inside the chapter; data-msheet="<kind>" opens an action sheet over the
 * page (pre-filled with data-mline, the index of the Docket line in P.lines, or data-pos / data-sq); data-msel-*
 * selects a loan or a deed on a list page. A greyed Docket line is a greyed button (aria-disabled) whose hang tag
 * gives the engine's reason.
 */
import type { DocketItem } from "@lien/engine";
import { florins } from "../../game/money";
import { mbBack, mbCover, mbInside, LEDGER_SVG } from "./art";
import { quarterLabel, wardName, type Loan, type MoneyFacts, type MortgageDeed } from "./facts";
import { availableFirst, borrowLines, hmBorrowLines, hmKindLines, hmOneLines, mortgageLines, repayLines } from "./lines";
import { esc } from "./kitx";

export type MoneyPageId = "money" | "loans" | "credit" | "mortgages" | "harbour";
export const MONEY_PAGES: MoneyPageId[] = ["money", "loans", "credit", "mortgages", "harbour"];
export const MONEY_FOLIO: Record<MoneyPageId, [number, number]> = { money: [11, 12], loans: [13, 14], credit: [15, 16], mortgages: [17, 18], harbour: [19, 20] };

/** Everything a page needs. `lines` collects the Docket lines the page put on buttons (data-mline = index). */
export interface MoneyPageCtx {
  f: MoneyFacts;
  docket: DocketItem[];
  lines: DocketItem[];
  selLoan: string | null;
  selDeed: number | null;
  hmOpen: boolean;
  /** Edition 3: the player's own calls on the telephone (board/telephone-model myCalls), and whether it is in this game. */
  calls?: Array<{ when: string; who: string; what: string; cents: number; printed: string | null }>;
  telephone?: boolean;
}

const F = (c: number) => florins(c);
const F2 = (c: number) => florins(c, { pence: "always" });
const pct = (bp: number) => `${(bp / 100).toFixed(2)}%`;
const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const plural = (n: number, one: string, many = one + "s") => `${word(n)} ${n === 1 ? one : many}`;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

/** Engraved numerals from cents: <span class="cur">ƒ</span>1,126<span class="dec">.50</span>. */
export function NUM(c: number, o: { pence?: "auto" | "always" } = {}): string {
  const s = florins(c, { pence: o.pence ?? "auto" });
  const m = s.match(/^(−?)ƒ([\d,]+)(?:\.(\d+))?$/);
  if (!m) return esc(s);
  return `${m[1] ? '<span class="sgn">−</span>' : ""}<span class="cur">ƒ</span>${m[2]}${m[3] ? `<span class="dec">.${m[3]}</span>` : ""}`;
}
const folio = (n: number) => `<span class="ll-book__folio">— ${n} —</span>`;
const Q = (q: number | null) => (q === null ? "Now" : `Close of ${quarterLabel(q)}`);

/** The chapter's Back plate: back to the Money summary (Esc, right-click and ⌫ do the same). */
const BACK = `<button class="ll-back" type="button" id="bkmBack" data-mgo="money" aria-label="Back to the Money summary" data-tip="Back to the summary" data-tip-d="Esc, right-click or ⌫ does the same.">
  <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6M11 6.5L5.5 12l5.5 5.5"/></svg>Back<span class="ll-keycap ll-keycap--inset">⌫</span></button>`;
const cashChip = (P: MoneyPageCtx) =>
  `<div class="bkm-chip"><span class="k">Cash</span><span class="ll-num" data-cashv data-tip="Cash in hand" data-tip-v="${esc(F2(P.f.cash))}" tabindex="-1">${NUM(P.f.cash)}</span></div>`;
const headDetail = (P: MoneyPageCtx, eyebrow: string, title: string, id: string) =>
  `<div class="ll-book__head bkm-head bkm-head--detail"><div><div class="ll-eyebrow">${esc(eyebrow)}</div><h2 id="${id}" tabindex="-1"${title.length > 14 ? ' class="is-long"' : ""}>${esc(title)}</h2></div>${cashChip(P)}${BACK}</div>`;
const headRight = (eyebrow: string, title: string, id: string) =>
  `<div class="ll-book__head bkm-head bkm-head--detail"><div><div class="ll-eyebrow">${esc(eyebrow)}</div><h2 id="${id}" tabindex="-1" class="sm">${esc(title)}</h2></div></div>`;
/** An Almanac reference: the term, with the chapter and section it is explained in. */
export const almanac = (term: string, chapter: string, section: string) =>
  `<button type="button" class="bkm-alm" data-malm="${esc(section)}" data-alm-ch="${esc(chapter)}" data-tag="${esc(section)}" data-tag-d="${esc(`The Almanac, Chapter ${chapter}: ${section}.`)}">${esc(term)}<span class="bkm-alm__ch" aria-hidden="true">Almanac ${esc(chapter)}</span></button>`;

/** A Docket line as a document button: available lines open their sheet; greyed ones refuse, and the hang tag gives the reason. */
function lineBtn(P: MoneyPageCtx, d: DocketItem, text: string, sheet: string, cls = "", extra = ""): string {
  const k = P.lines.push(d) - 1;
  const off = d.available === false;
  const tip = off
    ? `data-tip="${esc(d.label)}" data-tag-why="${esc(d.reason ?? "Not available now")}" aria-disabled="true"`
    : `data-tip="${esc(d.label)}" data-tip-d="${esc(d.hint ?? "")}"`;
  return `<button class="ll-btn ll-btn--sm${cls}" type="button" data-mline="${k}" data-msheet="${sheet}" data-sound="none" ${tip} ${extra}>${esc(text)}</button>`;
}
/** The engine's label and terms for a line (or, greyed, its reason): the preview line. */
export function previewHTML(d: DocketItem | null): { html: string; refused: boolean } {
  if (!d) return { html: "", refused: false };
  if (d.available === false) return { html: `<b>${esc(d.label)}</b>. ${esc(d.reason ?? "Not available now")}.`, refused: true };
  const cost = typeof d.cost === "number" && d.cost > 0 ? ` <span class="ll-owe">−${esc(F(d.cost))} now</span>.` : "";
  return { html: `<b>${esc(d.label)}</b>.${cost} ${esc(d.hint ?? "")}`, refused: false };
}
const empty = (p: string, small = "") => `<div class="bkm-empty">${LEDGER_SVG}<p>${p}</p>${small ? `<small>${small}</small>` : ""}</div>`;

// ------------------------------------------------------------------ p. 11–12 · Summary

function summaryL(P: MoneyPageCtx): string {
  const f = P.f;
  const g = f.grade || "—";
  return `<div class="ll-book__head bkm-head"><div><div class="ll-eyebrow">Chapter II · Summary</div><h2 id="bkmHSum" tabindex="-1">Money</h2></div></div>
    <div class="bkm-cashfig">
      <span class="ll-figure__k">Cash in hand</span>
      <span class="ll-num ll-num--xl bkm-big" id="bkmCash" data-cashv tabindex="0" data-tip="Cash in hand" data-tip-v="${esc(F2(f.cash))}">${NUM(f.cash)}</span>
      <span class="bkm-cashsub">${esc(quarterLabel(f.quarter))}</span>
    </div>
    <div class="ll-figures bkm-figs2">
      <div class="ll-figure"><span class="ll-figure__k">Owed now</span><span class="ll-num ll-num--md${f.owed ? " ll-num--owe" : ""}" id="bkmOwed" tabindex="0" data-tip="Owed now" data-tip-v="${esc(F2(f.owed))}" data-tip-d="Every debt in your name, with its interest to date, arrears and fees.">${NUM(f.owed)}</span>
        <span class="ll-figure__sub">${f.debts ? `on ${plural(f.debts, "debt")}` : "nothing owed"}</span></div>
      <div class="ll-figure"><span class="ll-figure__k">Credit</span><span class="ll-rating ll-rating--lg" id="bkmGrade" data-grade="${esc(g)}" role="img" aria-label="Credit rating ${esc(g)}" tabindex="0" data-tip="Credit rating" data-tip-v="${esc(g)}" data-tip-d="As the Merchant Bank rates you.">${esc(g)}</span>
        <span class="ll-figure__sub">the bank's grade</span></div>
    </div>
    <p class="ll-sentence bkm-sentence">${f.debts ? `You owe <b>${esc(F(f.owed))}</b> on ${plural(f.debts, "debt")}.` : "You owe <b>nothing</b>."}</p>
    ${assessorNote(P)}
    ${folio(MONEY_FOLIO.money[0])}`;
}

/** The standing instruction to the Assessor (Square 4), with the other two instructions as keys. */
function assessorNote(P: MoneyPageCtx): string {
  const lines = P.docket.filter((d) => d.action.type === "events/setAssessorPreference");
  if (!lines.length) return "";
  const prefs = (P.f.st.modules as { events?: { seats?: Record<string, { assessorPreference?: string }> } }).events?.seats;
  const cur = prefs?.[P.f.me]?.assessorPreference ?? "ask";
  const NOW: Record<string, string> = { ask: "ask me each time", flat: "always pay the flat ƒ150", percent: "always pay 8% of net worth" };
  const KEY: Record<string, string> = { ask: "Ask me each time", flat: "Always the flat ƒ150", percent: "Always 8% of net worth" };
  const keys = lines.map((d) => lineBtn(P, d, KEY[String((d.action as { preference?: string }).preference)] ?? d.label, "one")).join(" ");
  return `<div class="bkm-assessor"><p class="bkm-note">Income tax at the Assessor (Square 4): <b>${esc(NOW[cur] ?? cur)}</b></p><div class="bkm-assessor__keys">${keys}</div></div>`;
}

function summaryR(P: MoneyPageCtx): string {
  const f = P.f;
  const arrearsLine = P.docket.find((d) => d.action.type === "property/payArrears") ?? null;
  const rows = f.contracted
    .map((c) => {
      const pay = c.quarter === null && c.what === "Land tax arrears" && arrearsLine ? ` ${lineBtn(P, arrearsLine, "Pay", "one", " bkm-rowkey")}` : "";
      return `<tr${c.quarter === null ? ' class="is-now"' : ""}><td>${esc(Q(c.quarter))}</td><td>${esc(c.what)}<small>${esc(c.terms)}${pay}</small></td><td class="n">${c.cents === null ? "—" : esc(F2(c.cents))}</td></tr>`;
    })
    .join("");
  const nLoans = f.loans.length + f.hm.notes.length;
  const nMort = f.deeds.filter((d) => d.mortgaged).length;
  const showHm = f.hm.inGame || !!f.hm.loan || f.hm.notes.length > 0;
  const ix: Array<[string, string, string, number]> = [
    ["loans", "Loans", nLoans ? `${plural(nLoans, "loan")} · ${F(f.loans.reduce((a, l) => a + l.owed, 0) + f.hm.notes.reduce((a, l) => a + l.owed, 0))}` : "none", MONEY_FOLIO.loans[0]],
    ["credit", "Credit file", f.grade ? `rated ${f.grade}` : "no file", MONEY_FOLIO.credit[0]],
    ["mortgages", "Mortgages", f.deeds.length ? `${word(nMort)} of ${plural(f.deeds.length, "deed")}` : "no deeds", MONEY_FOLIO.mortgages[0]],
  ];
  const hmLine = f.hm.loan ? `You owe him ${F(f.hm.loan.owed)}.` : f.hm.notes.length ? `His note on you is held by another.` : f.hm.vanished ? "He has not been seen since the raid." : "A telephone number, pencilled inside.";
  return `<div class="ll-book__head bkm-head"><div><div class="ll-eyebrow">Already contracted</div><h2 class="sm" id="bkmHDue" tabindex="-1">Payments due</h2></div></div>
    ${rows ? `<div class="bkm-due-box" tabindex="0" aria-label="Payments due"><table class="bb-table bkm-tbl bkm-due${f.contracted.length > 6 ? " is-long" : ""}"><thead><tr><th>Due</th><th>What</th><th class="n">Amount</th></tr></thead><tbody>${rows}</tbody></table></div>` : `<p class="note bkm-none">No payment is contracted in your name.</p>`}
    <div class="bkm-sec">In this chapter</div>
    <ul class="ll-index bkm-index">${ix.map(([id, t, s, p]) => `<li><button type="button" id="bkmIx-${id}" data-mgo="${id}"><b>${esc(t)}</b><i></i><small>${esc(s)} · p. ${p}</small><span class="bkm-arrow" aria-hidden="true"></span></button></li>`).join("")}</ul>
    ${showHm ? `<button class="bkm-pocket" type="button" id="bkmIx-harbour" data-mgo="harbour" aria-label="The Harbourmaster. ${esc(hmLine)}">
      <span class="mb-mini">${mbCover(true)}</span>
      <span class="tx"><b>The Harbourmaster</b><span>${esc(hmLine)}</span></span>
      <span class="bkm-arrow" aria-hidden="true"></span></button>` : ""}
    ${folio(MONEY_FOLIO.money[1])}`;
}

// ------------------------------------------------------------------ p. 13–14 · Loans

/** A loan between players (Chapter IV's contract): the Docket's line that repays it in full, found by its position. */
export function contractRepayLine(P: Pick<MoneyPageCtx, "docket" | "f">, position: string): DocketItem | null {
  const cs = (P.f.st.modules as { contracts?: { contracts?: Record<string, { clauseState?: Record<string, { position?: string | null }> }> } }).contracts?.contracts ?? {};
  return (
    P.docket.find((d) => {
      const a = d.action as { type: string; contract?: string; clause?: string };
      return a.type === "contracts/repayLoan" && !!a.contract && !!a.clause && cs[a.contract]?.clauseState?.[a.clause]?.position === position;
    }) ?? null
  );
}

function loanCard(P: MoneyPageCtx, l: Loan, selected: boolean, selectable: boolean): string {
  const rep = repayLines(P.docket, l.id);
  const full = rep.find((d) => (d.action as { cents?: number }).cents === l.owed) ?? rep[0] ?? null;
  const viaContract = full || l.module !== "contracts" ? null : contractRepayLine(P, l.id);
  const terms: string[] = [];
  terms.push(`<dt>Signed</dt><dd>${esc(quarterLabel(l.originQuarter))} · ${esc(F(l.originalPrincipal))}</dd>`);
  if (l.rateBp) terms.push(`<dt>Rate</dt><dd>${esc(pct(l.rateBp))} a year${l.floating ? ", floating" : ", fixed"}</dd>`);
  if (l.kind === "termLoan") terms.push(`<dt>Repaid</dt><dd>${esc(`${l.periods} level payments of ${F2(l.paymentCents)}`)} · ${esc(`${l.periodsPaid} made`)}</dd>`);
  if (l.ticker) terms.push(`<dt>Pledged</dt><dd>${esc(`${l.qty} ${l.ticker} shares`)}</dd>`);
  if (l.pledged.length) terms.push(`<dt>Secured on</dt><dd>${esc(l.pledged.join(", "))}</dd>`);
  if (l.missedTotal) terms.push(`<dt>Missed</dt><dd class="bkm-red">${esc(plural(l.missedTotal, "payment"))}</dd>`);
  const head = `${l.lender.replace(/^the /, "The ")} · ${l.id}`;
  const inner = `<div class="ll-eyebrow">${esc(head)}</div>
      <h3>${esc(l.title)}</h3>
      <dl class="bkm-terms">${terms.join("")}</dl>
      <div class="bkm-figrow">
        <div class="bkm-fig"><span class="ll-figure__k">Still owed</span><span class="ll-num ll-num--sm">${NUM(l.principal, { pence: "always" })}</span></div>
        <div class="bkm-fig"><span class="ll-figure__k">Owed now</span><span class="ll-num ll-num--sm ll-num--owe" data-tip="Owed now" data-tip-d="Principal, interest to date, arrears and fees.">${NUM(l.owed, { pence: "always" })}</span></div>
      </div>`;
  const btn = full
    ? lineBtn(P, full, full.available === false ? "Repay" : `Repay · ${F(full.cost ?? l.owed)}`, "repay", "", `data-pos="${esc(l.id)}"`)
    : viaContract
      ? lineBtn(P, viaContract, viaContract.available === false || !viaContract.cost ? "Repay" : `Repay · ${F(viaContract.cost)}`, "one", "", `data-pos="${esc(l.id)}"`)
      : "";
  if (!selectable)
    return `<div class="bkm-doc ll-card">${inner}${btn ? `<div class="bkm-docact">${btn}</div>` : ""}</div>`;
  return `<div class="bkm-doc ll-card bkm-doc--sel${selected ? " is-sel" : ""}"><button type="button" class="bkm-docsel" data-msel-loan="${esc(l.id)}" aria-pressed="${selected}" aria-label="${esc(l.title)}: show its schedule"></button>${inner}${btn ? `<div class="bkm-docact">${btn}</div>` : ""}</div>`;
}

function loansL(P: MoneyPageCtx): string {
  const f = P.f;
  const all = [...f.loans, ...f.hm.notes];
  const borrow = availableFirst(borrowLines(P.docket));
  const first = borrow[0] ?? null;
  const many = all.length > 1;
  const cards = all.length
    ? `<div class="bkm-docs${all.length > 2 ? " is-many" : ""}">${all.map((l) => loanCard(P, l, l.id === P.selLoan, many)).join("")}</div>`
    : empty("No loan stands in your name.", "Loans you sign with the bank are filed here.");
  const bank = first
    ? `<div class="bkm-foot"><div class="bkm-sec">The Merchant Bank</div>
       <div class="bkm-borrow"><p class="bkm-note">${first.available === false ? `${esc(first.label)}: <span class="bkm-red">${esc(first.reason ?? "not available now")}</span>.` : esc(first.hint ?? first.label)}</p>${lineBtn(P, first, "Borrow…", "borrow", " ll-btn--secondary")}</div></div>`
    : "";
  return `${headDetail(P, "Chapter II · Loans", "Loans", "bkmHLoans")}
    ${cards}
    ${bank}
    ${tableBlock(P)}
    ${folio(MONEY_FOLIO.loans[0])}`;
}

/**
 * Edition 3, "Ask the table": your request (or the button that writes one), the others' requests with a Bid button
 * each, and the notes you hold as lender. Every button opens its sheet pre-filled from the Docket's own line.
 */
function tableBlock(P: MoneyPageCtx): string {
  const T = P.f.table;
  if (!T.open) return "";
  const dk = P.docket;
  const type = (d: DocketItem) => String((d.action as { type: string }).type);
  const rows: string[] = [];
  const mine = T.requests.find((r) => r.mine);
  if (mine) {
    const w = dk.find((d) => type(d) === "banking/withdrawRequest");
    rows.push(
      `<li><span>You ask ${esc(F(mine.cents))} over ${mine.quarters} quarters${mine.pledge.length ? `, secured on ${esc(mine.pledge.map((x) => x.name).join(", "))}` : ", unsecured"}<small>${esc(plural(mine.bids, "sealed bid"))} so far · settled at the start of your next turn: the lowest rate lends, else the bank within its limit</small></span>${w ? lineBtn(P, w, "Withdraw", "one", " ll-btn--secondary") : ""}</li>`,
    );
  } else {
    const ask = availableFirst(dk.filter((d) => type(d) === "banking/askTable"))[0];
    if (ask) rows.push(`<li><span>Name a sum, a term and any pledge; the others bid a rate, sealed<small>${esc(ask.available === false ? ask.reason ?? "" : `From ${F(T.minCents)}, in ${F(T.stepCents)} steps; ${T.terms.join(" or ")} quarters; a pledge worth at most ${T.pledgeMaxX}× the sum`)}</small></span>${lineBtn(P, ask, "Ask the table…", "ask")}</li>`);
  }
  for (const r of T.requests.filter((x) => !x.mine)) {
    const bid = availableFirst(dk.filter((d) => type(d) === "banking/bidLoan" && (d.action as { request?: string }).request === r.id))[0];
    const sec = r.pledge.length ? `secured on ${r.pledge.map((x) => x.name).join(", ")} (assessed ${F(r.pledgeValue)})` : "unsecured";
    rows.push(
      `<li><span>${esc(r.who)} asks ${esc(F(r.cents))} over ${r.quarters} quarters<small>${esc(sec)} · bids from ${esc(pct(r.floorBp))} to ${esc(pct(r.ceilingBp))} a year · settled at the start of ${esc(r.who)}'s next turn${r.myBidBp !== null ? ` · your sealed bid ${pct(r.myBidBp)}` : ""}</small></span>${bid ? lineBtn(P, bid, r.myBidBp !== null ? "Bid again…" : "Bid…", "bid", "", `data-req="${esc(r.id)}"`) : ""}</li>`,
    );
  }
  for (const n of T.lent)
    rows.push(`<li><span>Lent to ${esc(n.borrower)}: ${esc(F2(n.principal))} still owed<small>${esc(`${n.periodsPaid} of ${n.periods} instalments of ${F2(n.paymentCents)} paid · ${pct(n.rateBp)} a year, fixed`)}${n.pledged.length ? ` · secured on ${esc(n.pledged.join(", "))}` : ""}</small></span></li>`);
  if (!rows.length) return "";
  return `<div class="bkm-foot bkm-table"><div class="bkm-sec">The table</div><ul class="bkm-rows" id="bkmTable">${rows.join("")}</ul></div>`;
}

function loansR(P: MoneyPageCtx): string {
  const f = P.f;
  const all = [...f.loans, ...f.hm.notes];
  const l = all.find((x) => x.id === P.selLoan) ?? all[0] ?? null;
  if (!l) {
    const lines = availableFirst(borrowLines(P.docket));
    const rows = lines
      .map((d) => {
        const off = d.available === false;
        return `<li class="${off ? "is-off" : ""}"><span>${esc(d.label)}<small>${esc(off ? d.reason ?? "" : d.hint ?? "")}</small></span>${lineBtn(P, d, "Borrow", "borrow")}</li>`;
      })
      .join("");
    return `${headRight("The Merchant Bank of Porthaven", "The bank's terms", "bkmHTerms")}
      ${rows ? `<ul class="bkm-rows bkm-offers">${rows}</ul>` : `<p class="note">The Docket has no loan from the bank for you now.</p>`}
      <p class="bkm-note bkm-alm-row">${almanac("Term loans", "VI", "Merchant Bank term loans")}</p>
      ${folio(MONEY_FOLIO.loans[1])}`;
  }
  const next = l.next ? `<div class="bkm-next"><span class="ll-figure__k">Next, ${esc(Q(l.next.quarter).toLowerCase())}</span><span class="ll-num ll-num--md ll-num--owe" data-tip="The bank's figure" data-tip-d="What falls due at the quarter's close on the terms as they stand.">${NUM(-l.next.cents, { pence: "always" })}</span><span class="ll-figure__sub">${esc(l.stub ? "interest to date (signed mid-quarter)" : l.kind === "termLoan" ? `instalment ${l.periodsPaid + 1} of ${l.periods}` : "interest")}</span></div>` : "";
  let table = "";
  if (l.schedule.length) {
    const rows = l.schedule
      .map((r, k) => `<tr${k === 0 && !l.stub ? ' class="is-next"' : ""}><td>${esc(quarterLabel(r.quarter))}</td><td class="n">${esc(F2(r.payment))}</td><td class="n">${esc(F2(r.interest))}</td><td class="n">${esc(F2(r.principal))}</td><td class="n">${esc(F2(r.balance))}</td></tr>`)
      .join("");
    const tp = l.schedule.reduce((a, r) => a + r.payment, 0);
    const ti = l.schedule.reduce((a, r) => a + r.interest, 0);
    table = `<table class="bb-table bkm-tbl${l.schedule.length > 8 ? " is-long" : ""}"><thead><tr><th>Close of</th><th class="n">Payment</th><th class="n">Interest</th><th class="n">Principal</th><th class="n">Balance</th></tr></thead>
      <tbody>${rows}</tbody><tfoot><tr><td>Total</td><td class="n">${esc(F2(tp))}</td><td class="n">${esc(F2(ti))}</td><td class="n">${esc(F2(l.principal))}</td><td></td></tr></tfoot></table>
      <p class="bkm-note bkm-tblnote">As contracted: ${esc(pct(l.rateBp))} a year on the balance, each quarter rounded to the cent; the last payment takes up the rounding.</p>`;
  } else if (l.kind !== "termLoan") {
    table = `<p class="bkm-p">${l.repayable ? `Interest only, charged at each quarter's close. The principal stands until it is repaid.` : `Its terms are in the contract, filed in Chapter IV.`}</p>`;
  }
  const arrears = l.arrears + l.fees > 0 ? `<p class="bkm-p bkm-red">Overdue now: ${esc(F2(l.arrears))} in arrears and ${esc(F2(l.fees))} in fees.</p>` : "";
  return `${headRight(l.title, "Schedule", "bkmHSched")}
    ${next}${arrears}${table}
    <p class="bkm-note bkm-alm-row">${almanac("Statements and missed payments", "VI", "Statements and missed payments")}</p>
    ${folio(MONEY_FOLIO.loans[1])}`;
}

// ------------------------------------------------------------------ p. 15–16 · Credit file

function creditL(P: MoneyPageCtx): string {
  const c = P.f.credit;
  const g = c.grade || "—";
  const marks = (qs: number[]) => (qs.length ? qs.map(quarterLabel).join(", ") : "none");
  return `${headDetail(P, "Chapter II · Credit file", "Credit file", "bkmHCredit")}
    <div class="bkm-seal"><span class="ll-rating ll-rating--lg" data-grade="${esc(g)}" role="img" aria-label="Credit rating ${esc(g)}">${esc(g)}</span>
      <div><b>Rated ${esc(g)}</b><span>by the Merchant Bank of Porthaven</span></div></div>
    <div class="bkm-sec">On file</div>
    <ul class="ll-leaders bkm-facts">
      <li><span>Score on file</span><span class="ll-dots"></span><span>${c.scoreMilli === null ? "—" : esc((c.scoreMilli / 1000).toFixed(1))} of 100</span></li>
      <li><span>Missed payments recorded</span><span class="ll-dots"></span><span${c.missedMarks.length ? ' class="bkm-red"' : ""}>${esc(marks(c.missedMarks))}</span></li>
      <li><span>Fraud marks</span><span class="ll-dots"></span><span${c.fraudMarks.length ? ' class="bkm-red"' : ""}>${esc(marks(c.fraudMarks))}</span></li>
      <li><span>Unpaid court judgments</span><span class="ll-dots"></span><span${c.judgments ? ' class="bkm-red"' : ""}>${c.judgments ? esc(String(c.judgments)) : "none"}</span></li>
      <li><span>Reputation</span><span class="ll-dots"></span><span>${esc(String(Math.round(c.reputation)))} of 100</span></li>
    </ul>
    <p class="bkm-note bkm-alm-row">How a grade is set: ${almanac("Your credit rating", "V", "Your credit rating")}</p>
    ${folio(MONEY_FOLIO.credit[0])}`;
}

function creditR(P: MoneyPageCtx): string {
  const c = P.f.credit;
  const s = c.sheet;
  const sheet = s
    ? `<ul class="ll-leaders bkm-facts bkm-bal">
      <li><span>Cash</span><span class="ll-dots"></span><span>${esc(F2(s.cash))}</span></li>
      <li><span>Deeds</span><span class="ll-dots"></span><span>${esc(F2(s.deeds))}</span></li>
      <li><span>Shares</span><span class="ll-dots"></span><span>${esc(F2(s.shares))}</span></li>
      <li><span>Bonds</span><span class="ll-dots"></span><span>${esc(F2(s.bonds))}</span></li>
      ${s.receivables ? `<li><span>Owed to you</span><span class="ll-dots"></span><span>${esc(F2(s.receivables))}</span></li>` : ""}
      <li class="tot"><span>Assets</span><span class="ll-dots"></span><span>${esc(F2(s.assets))}</span></li>
      <li class="tot"><span>Debts on its books</span><span class="ll-dots"></span><span class="ll-owe">${esc(F2(s.debt))}</span></li></ul>`
    : `<p class="note">The bank holds no balance sheet for you.</p>`;
  const n = Math.max(c.interestDueHistory.length, c.incomeHistory.length);
  const q = P.f.quarter;
  let hist = `<p class="note">No quarter has closed on your file yet.</p>`;
  if (n > 0) {
    const rows: string[] = [];
    for (let k = 0; k < n; k++) {
      const qq = q - n + k;
      const inc = c.incomeUnknown ? "—" : F2(c.incomeHistory[k] ?? 0);
      rows.push(`<tr><td>${esc(quarterLabel(Math.max(1, qq)))}</td><td class="n">${esc(F2(c.interestDueHistory[k] ?? 0))}</td><td class="n">${esc(inc)}</td></tr>`);
    }
    hist = `<table class="bb-table bkm-tbl"><thead><tr><th>Quarter</th><th class="n">Interest due</th><th class="n">Income</th></tr></thead><tbody>${rows.join("")}</tbody></table>`;
  }
  return `${headRight("What the bank reads", "Your balance sheet", "bkmHSheet")}
    ${sheet}
    <div class="bkm-sec">The last four quarters</div>
    ${hist}
    ${folio(MONEY_FOLIO.credit[1])}`;
}

// ------------------------------------------------------------------ p. 17–18 · Mortgages

const wardAttr = (d: { ward: number }) => (d.ward ? `data-ward="${d.ward - 1}"` : 'style="--ward:#857860"');
const LEVELS = ["Lot", "Terrace", "Tenement", "Block", "Tower"];

function deedSub(d: MortgageDeed): string {
  const where = d.kind === "street" ? `${wardName(d.ward)} · ${LEVELS[d.level] ?? "Lot"}` : d.kind === "tram" ? "Tram line" : "Utility";
  return where;
}

function mortgagesL(P: MoneyPageCtx): string {
  const f = P.f;
  const m = f.deeds.filter((d) => d.mortgaged);
  const owed = m.reduce((a, d) => a + d.claim, 0);
  const list = f.deeds
    .map(
      (d) => `<li><button class="bkm-deed${d.mortgaged ? " is-mort" : ""}" type="button" id="bkmDeed${d.sq}" data-msel-deed="${d.sq}" ${wardAttr(d)} aria-pressed="${d.sq === P.selDeed}">
      <span class="band"></span>
      <span class="nm"><b>${esc(d.name)}${d.mortgaged ? `<span class="mtag">MORTGAGED</span>` : ""}</b><span>${esc(deedSub(d))}</span></span>
      <span class="amt">${d.mortgaged ? `owed now<b>${esc(F(d.claim))}</b>` : `mortgage value<b>${esc(F(d.mortgageValue))}</b>`}</span>
      <span class="tick" aria-hidden="true">✓</span></button></li>`,
    )
    .join("");
  return `${headDetail(P, "Chapter II · Mortgages", "Mortgages", "bkmHMort")}
    <p class="bkm-p">${f.deeds.length ? (m.length ? `${m.length === f.deeds.length ? (m.length === 1 ? "Your one deed is" : `All ${word(m.length)} of your deeds are`) : `${cap(word(m.length))} of your ${plural(f.deeds.length, "deed")} ${m.length === 1 ? "is" : "are"}`} mortgaged; ${esc(F(owed))} owed on ${m.length === 1 ? "it" : "them"}.` : `None of your ${plural(f.deeds.length, "deed")} is mortgaged.`) : "You hold no deeds."}</p>
    ${f.deeds.length ? `<ul class="bkm-deeds${f.deeds.length > 5 ? " is-many" : ""}" aria-label="Your deeds">${list}</ul>` : empty("No deeds in your name.")}
    ${folio(MONEY_FOLIO.mortgages[0])}`;
}

function mortgagesR(P: MoneyPageCtx): string {
  const f = P.f;
  const d = f.deeds.find((x) => x.sq === P.selDeed) ?? f.deeds[0] ?? null;
  if (!d) return `${headRight("The deed", "Nothing filed", "bkmHDeed")}<p class="bkm-note bkm-alm-row">${almanac("Mortgages", "VI", "Mortgages")}</p>${folio(MONEY_FOLIO.mortgages[1])}`;
  const lines = availableFirst(mortgageLines(P.docket, d.sq));
  const first = lines[0] ?? null;
  const pv = previewHTML(first);
  const facts = d.mortgaged
    ? `<li><span>Principal</span><span class="ll-dots"></span><span>${esc(F2(d.principal))}</span></li>
       <li><span>Rate</span><span class="ll-dots"></span><span>${d.rateBp !== null ? `${esc(pct(d.rateBp))} a year, floating` : "—"}</span></li>
       <li><span>Interest to date</span><span class="ll-dots"></span><span>${esc(F2(d.accrued))}</span></li>
       ${d.arrears ? `<li><span>Arrears</span><span class="ll-dots"></span><span class="bkm-red">${esc(F2(d.arrears))}</span></li>` : ""}
       ${d.fees ? `<li><span>Fees</span><span class="ll-dots"></span><span class="bkm-red">${esc(F2(d.fees))}</span></li>` : ""}
       <li class="tot"><span>Owed now</span><span class="ll-dots"></span><span class="ll-owe">${esc(F2(d.claim))}</span></li>
       ${d.openedQuarter ? `<li><span>Mortgaged since</span><span class="ll-dots"></span><span>${esc(quarterLabel(d.openedQuarter))}</span></li>` : ""}`
    : `<li><span>Printed mortgage value</span><span class="ll-dots"></span><span>${esc(F(d.mortgageValue))}</span></li>
       <li><span>List price</span><span class="ll-dots"></span><span>${esc(F(d.price))}</span></li>`;
  const acts = lines
    .map((l) => {
      const t = String((l.action as { type: string }).type);
      const redeem = /redeem$/.test(t);
      return lineBtn(P, l, l.available === false ? (redeem ? "Redeem" : "Mortgage") : redeem ? `Redeem · ${F(l.cost ?? d.claim)}` : `Mortgage · +${F(d.mortgageValue)}`, "mortgage", redeem ? "" : " ll-btn--secondary", `data-sq="${d.sq}"`);
    })
    .join("");
  return `<div class="bkm-band" ${wardAttr(d)}><small>No. ${d.sq} · ${esc(deedSub(d))}</small><b id="bkmHDeed">${esc(d.name)}</b></div>
    <div class="bkm-deedmid">
      <ul class="ll-leaders bkm-facts">${facts}</ul>
      ${d.mortgaged ? `<span class="bkm-imp" data-imp="MORTGAGED" data-imp-size="150" data-imp-tilt="-7"></span>` : ""}
    </div>
    ${lines.length ? `<div class="bkm-acts">${acts}</div><div class="ll-preview${pv.refused ? " is-refused" : ""}" id="bkmPvDeed" aria-live="polite">${pv.html}</div>` : `<p class="note">No Docket line for this deed now.</p>`}
    <p class="bkm-note bkm-alm-row">${almanac("Mortgages", "VI", "Mortgages")} · ${almanac("Mortgaged property", "IV", "Mortgaged property")}</p>
    ${folio(MONEY_FOLIO.mortgages[1])}`;
}

// ------------------------------------------------------------------ p. 19–20 · The Harbourmaster

function hmStatus(P: MoneyPageCtx): string[] {
  const hm = P.f.hm;
  const status: string[] = [];
  if (hm.vanished) status.push("He has vanished after a police raid.");
  if (hm.bodyguards) status.push("Bodyguards hired this quarter.");
  if (hm.police) status.push("The police chief is paid this quarter.");
  if (hm.brokenFingersTurns) status.push(`Broken fingers: ${plural(hm.brokenFingersTurns, "turn")} left.`);
  if (hm.inHidingTurns) status.push(`In hiding: ${plural(hm.inHidingTurns, "turn")} left.`);
  if (hm.pngUntilQuarter !== null) status.push(`Persona non grata to him until the close of ${quarterLabel(hm.pngUntilQuarter)}.`);
  if (hm.auditedUntilQuarter !== null) status.push(`Audited until the close of ${quarterLabel(hm.auditedUntilQuarter)}.`);
  if (hm.favours) status.push(`You owe him ${plural(hm.favours, "favour")}.`);
  if (hm.nextLoanExtraQBp) status.push(`His next loan to you: ${hm.nextLoanExtraQBp / 100} points dearer.`);
  return status;
}

/** Left: the matchbook (his note pencilled inside), what you owe him, and where you stand with him. */
function harbourL(P: MoneyPageCtx): string {
  const hm = P.f.hm;
  const L = hm.loan;
  const owedTally = L ? `<span class="tally">${esc(F(L.owed))} owed</span>` : "";
  const struck = L ? 2 + Math.min(10, L.rollovers) : 2;
  const owe = L
    ? `<div class="hm-scrap ll-paper ll-paper--onion">
        <div class="hm-owe"><div><span class="ll-figure__k">You owe him, now</span>
          <span class="ll-num ll-num--owe" id="bkmHmOwed" data-tip="Owed to the Harbourmaster" data-tip-v="${esc(F2(L.owed))}">${NUM(L.owed)}</span></div>
          <span class="hm-rate"><b>${esc(String(L.rateQBp / 100))}%</b> a quarter,<br>compounding</span></div>
        <ul class="ll-leaders bkm-facts">
          <li><span>Borrowed</span><span class="ll-dots"></span><span>${esc(quarterLabel(L.originQuarter))}</span></li>
          <li><span>Due</span><span class="ll-dots"></span><span>${L.rung > 0 ? `<span class="bkm-red">overdue · ${esc(L.rungName)}</span>` : L.dueQuarter !== null ? `close of ${esc(quarterLabel(L.dueQuarter))}` : "—"}</span></li>
          <li><span>When due</span><span class="ll-dots"></span><span>${L.autoRollover ? "rolls over: you pay the interest" : "the whole balance is collected"}</span></li>
          ${L.rollovers ? `<li><span>Rolled over</span><span class="ll-dots"></span><span>${esc(plural(L.rollovers, "time"))}</span></li>` : ""}
          <li><span>On the bank's file</span><span class="ll-dots"></span><span>${L.discovered ? `<span class="bkm-red">found by an audit</span>` : "no"}</span></li>
        </ul></div>`
    : `<p class="bkm-p bkm-center">${hm.notes.length ? "Your debt to him has been sold on as a registered note." : !hm.inGame ? "The Harbourmaster is not in this game." : "You owe him nothing."}</p>`;
  const status = hmStatus(P);
  return `${headDetail(P, "Chapter II · Off the books", "The Harbourmaster", "bkmHHarb")}
    <div class="hm-stage${P.hmOpen ? " is-open" : ""}${L ? " has-owe" : ""}">
      <button class="hm-book${P.hmOpen ? " is-open" : ""}" type="button" id="bkmHmBook" data-mact="hm-open" aria-expanded="${P.hmOpen}" aria-label="${P.hmOpen ? "Close the matchbook" : "Open the matchbook"}">
        <span class="hm-in">${mbInside(struck)}</span>
        <span class="hm-cover hm-cover--f">${mbCover()}</span><span class="hm-cover hm-cover--b">${mbBack()}<span class="hm-note">Ask for H.<br>PH-0013${owedTally}</span></span>
      </button>
    </div>
    <p class="hm-cap">${P.hmOpen ? "A name pencilled inside, and a number. The telephone is on your desk." : "A matchbook from the Anchor &amp; Chain, Wharf Steps."}</p>
    ${owe}
    ${status.length ? `<ul class="bkm-status">${status.map((s) => `<li>${esc(s)}</li>`).join("")}</ul>` : ""}
    ${folio(MONEY_FOLIO.harbour[0])}`;
}

/** Right: his notes sold on, and every Docket line with him (the telephone). */
function harbourR(P: MoneyPageCtx): string {
  const hm = P.f.hm;
  const L = hm.loan;
  const notes = hm.notes
    .map((n) => `<li><span>${esc(n.title)}<small>${esc(pct(n.rateBp))} a year · interest at each quarter's close</small></span><span class="n">${esc(F2(n.owed))}</span></li>`)
    .join("");
  const ring = availableFirst(hmBorrowLines(P.docket));
  const rep = L ? availableFirst(repayLines(P.docket, L.id)) : [];
  const kind = availableFirst(hmKindLines(P.docket));
  const one = hmOneLines(P.docket);
  const rows: string[] = [];
  const row = (d: DocketItem, text: string, sheet: string, cls = "", extra = "") => {
    const off = d.available === false;
    rows.push(`<li class="${off ? "is-off" : ""}"><span>${esc(d.label)}<small>${esc(off ? d.reason ?? "" : d.hint ?? "")}</small></span>${lineBtn(P, d, text, sheet, cls, extra)}</li>`);
  };
  if (ring.length) {
    const r0 = ring[0]!;
    const sizes = ring.filter((d) => d.available !== false).map((d) => F((d.action as { cents: number }).cents));
    const off = r0.available === false;
    rows.push(`<li class="${off ? "is-off" : ""}"><span>Ring the Harbourmaster<small>${esc(off ? r0.reason ?? "" : `${sizes.join(" · ")}. ${r0.hint ?? ""}`)}</small></span>${lineBtn(P, r0, "Ring…", "hmBorrow", " ll-btn--danger")}</li>`);
  }
  if (rep.length) row(rep[0]!, rep[0]!.available === false ? "Repay" : `Repay · ${F(rep[0]!.cost ?? 0)}`, "repay", "", `data-pos="${esc(L!.id)}"`);
  if (kind.length) row(kind[0]!, "Settle…", "hmKind", " ll-btn--secondary");
  for (const d of one) {
    const t = String((d.action as { type: string }).type);
    const text = t === "banking/hmSetRollover" ? "Change" : t === "banking/hmReport" ? "Report…" : t === "banking/refuseFavour" ? "Refuse" : t === "banking/smuggle" ? "Run it" : typeof d.cost === "number" && d.cost > 0 && d.available !== false ? `Pay · ${F(d.cost)}` : "Pay";
    row(d, text, "hmOne", t === "banking/hmReport" ? " ll-btn--danger" : "");
  }
  return `${headRight("His terms, in red ink", "On the telephone", "bkmHTermsH")}
    ${notes ? `<ul class="bkm-rows">${notes}</ul>` : ""}
    ${rows.length ? `<ul class="bkm-rows bkm-offers${rows.length > 5 ? " is-many" : ""}">${rows.join("")}</ul>` : `<p class="note">The Docket has no line with him now.</p>`}
    ${callsBlock(P)}
    <p class="bkm-note bkm-alm-row">${almanac("His terms", "VI", "His terms")} · ${almanac("If you do not pay", "VI", "If you do not pay")} · ${almanac("Defending yourself", "VI", "Defending yourself")}</p>
    ${folio(MONEY_FOLIO.harbour[1])}`;
}

/**
 * Edition 3, "Your calls": the player's own calls on the telephone (paid, on his Day Book only), and the telephone
 * itself, which opens in place (board/telephone.ts reads data-telephone). A call shows as printed only once the
 * Gazette has printed it.
 */
function callsBlock(P: MoneyPageCtx): string {
  if (!P.telephone) return "";
  const rows = (P.calls ?? []).map((c) => `<li><span>${esc(c.what)}<small>${esc(`${c.when} · ${c.who}${c.printed ? ` · ${c.printed}` : ""}`)}</small></span><span class="n">${esc(F(c.cents))}</span></li>`);
  return `<div class="bkm-foot bkm-calls"><div class="bkm-sec">Your calls</div>${rows.length ? `<ul class="bkm-rows" id="bkmCalls">${rows.join("")}</ul>` : `<p class="note">No call made.</p>`}
    <button class="ll-btn ll-btn--sm ll-btn--danger" type="button" id="bkmPhone" data-telephone="tool=arson" data-tip="The telephone" data-tip-d="H., the Mission and the Chief. Off the books.">The telephone…</button></div>`;
}

const RENDER: Record<MoneyPageId, [(P: MoneyPageCtx) => string, (P: MoneyPageCtx) => string]> = {
  money: [summaryL, summaryR],
  loans: [loansL, loansR],
  credit: [creditL, creditR],
  mortgages: [mortgagesL, mortgagesR],
  harbour: [harbourL, harbourR],
};

/** One half of a spread, wrapped so the chapter's CSS is scoped to it. */
export const moneyPageHTML = (id: MoneyPageId, side: "L" | "R", P: MoneyPageCtx) => `<div class="bkm" style="display:contents">${RENDER[id][side === "L" ? 0 : 1](P)}</div>`;

/** The sub-line under the chapter's tab: a fact. */
export const moneyTabSub = (f: MoneyFacts) => (f.owed ? `${F(f.owed)} owed` : "nothing owed");

export { ROMAN };
