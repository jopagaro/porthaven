/**
 * Chapter IV of the Book, Deals (docs/ui/book-deals.html, the approved look, made real), as pages the Book shell
 * (src/screens/book) binds:
 *
 *   "deals"       the summary. Left: the counts (offers awaiting you, contracts in force, your offers out), the first
 *                 offer awaiting you as a card (Accept / Counter / Decline, in place), and the index. Right: what waits
 *                 on you (offers, obligations due from you, with Perform) and what is in force, each with its next
 *                 obligation.
 *   "dealsFile"   the register. Left: the contracts, filtered (offers / in force / ended). Right: the selected one as
 *                 an instrument: what changes hands, the clauses, the security, registered or handshake, each party's
 *                 next obligation, and its Docket lines.
 *
 * "Propose a deal" and "Counter" open the deal sheet over the Book (ctx.open("deals", ...)); everything else acts on
 * the page and its result comes back on the page. Facts and offer terms only: nothing here forecasts or advises.
 *
 * The shell calls html(page, side) to fill each page, attach(spread, host) once, and back(page) on Esc.
 */
import type { DocketItem } from "@lien/engine";
import type { ContractRecord } from "@lien/engine/src/modules/contracts/state";
import type { ScreenContext } from "../../game/screens";
import type { SeatView } from "../../source/types";
import { por } from "./art";
import { LL, repaintPortraits, sfx, sleep, stampOn, reduced } from "./kitx";
import { CASE_WORD, contractOf, dealFiles, esc, fl, lapseQuarter, linesForCase, liveCases, lineOf, linesFor, nextObligations, quarterName, STATUS_WORD, tableOf, type Table } from "./model";
import { factHTML, Lines, obligationsHTML, otherLinesHTML, termsHTML } from "./render";
import { createSuitSheet, type SuitSheet } from "./court";
import "./deals.css";

export const DEALS_PAGES = ["deals", "dealsFile"] as const;
export type DealsPage = (typeof DEALS_PAGES)[number];
type Filter = "offers" | "force" | "ended";

export interface DealsChapterHost {
  /** Turn the Book to a page (the shell's page turn). */
  turnTo(page: DealsPage | string): void;
  /** Re-render the current spread in place. */
  rerender(): void;
  /** The Book's panel element (the deal sheet opens over it). */
  bookEl?: HTMLElement | null;
}

export interface DealsChapter {
  readonly pages: readonly DealsPage[];
  html(page: DealsPage, side: "L" | "R"): string;
  attach(spread: HTMLElement, host: DealsChapterHost): void;
  /** Where Esc / ⌫ go from a page (null: the shell's default, close). */
  back(page: string): DealsPage | null;
  /** Show a contract on the register page. */
  select(contract: string | null): void;
  /** The tab's sub-line: a fact. */
  sub(): string;
  /** For scripted checks. */
  debug(): unknown;
}

const WORDS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const word = (n: number) => WORDS[n] ?? String(n);
const plural = (n: number, one: string, many = one + "s") => `${word(n)} ${n === 1 ? one : many}`;
const cap = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
const folio = (n: number) => `<span class="ll-book__folio">— ${n} —</span>`;
const backBtn = (id: string) =>
  `<button class="ll-back" type="button" id="${id}" data-go="deals" aria-label="Back to the summary" data-tip="Back to the summary" data-tip-d="Esc, right-click or ⌫ does the same.">` +
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H6M11 6.5L5.5 12l5.5 5.5"/></svg>Back<span class="ll-keycap ll-keycap--inset">⌫</span></button>`;

export function createDealsChapter(ctx: ScreenContext): DealsChapter {
  let sel: string | null = null;
  let filter: Filter = "offers";
  let lines: Lines | null = null;
  let host: DealsChapterHost | null = null;
  let spreadEl: HTMLElement | null = null;
  let busy = false;
  let note = "";
  /** "File a suit": a sheet over the Book (court.ts), made once the Book's panel is known. */
  let suit: SuitSheet | null = null;

  const v = () => ctx.view();

  function ensureSel(V: SeatView) {
    const f = dealFiles(V);
    const list = filter === "offers" ? [...f.incoming, ...f.outgoing] : filter === "force" ? f.active : f.ended;
    if (sel && contractOf(V, sel)) {
      const c = contractOf(V, sel)!;
      const want: Filter = c.status === "offered" ? "offers" : c.status === "active" ? "force" : "ended";
      if (want !== filter) filter = want;
      return;
    }
    sel = list[0]?.id ?? f.incoming[0]?.id ?? f.active[0]?.id ?? f.outgoing[0]?.id ?? f.ended[0]?.id ?? null;
    if (sel) ensureSel(V);
  }

  // ------------------------------------------------------------------ the summary
  function offerCard(V: SeatView, c: ContractRecord, T: Table, L: Lines): string {
    const p = T.of(c.proposer);
    const cl = linesFor(V.docket, c.id);
    const sign = lineOf(cl, "contracts/sign");
    const rej = lineOf(cl, "contracts/reject");
    return `<article class="offer" style="--ink-c:${esc(p?.ink ?? "")}" aria-label="${esc(`Offer from ${T.name(c.proposer)}`)}">
      <div class="offer__hd">${por(p?.kind === "ai" ? p.portrait : "", "dl-por", 50)}<div class="offer__from"><small>Offer · ${c.draft.registered ? "registered" : "handshake"}</small><b>${esc(T.name(c.proposer))}</b></div>
        <div class="offer__lapse">Lapses at the close of<b>${esc(quarterName(lapseQuarter(c)))}</b></div></div>
      ${termsHTML(c, V, T)}
      ${sign ? `<div class="ll-preview${sign.available === false ? " is-refused" : ""}">${sign.available === false ? esc(T.words(sign.reason ?? "")) + "." : `If you sign: ${esc(T.words(sign.hint ?? ""))}.`}</div>` : ""}
      <div class="offer__acts">${sign ? L.btn(sign, "Accept") : ""}<button class="ll-btn ll-btn--secondary" type="button" data-dl-act="counter" data-dl-c="${esc(c.id)}">Counter…</button>${rej ? L.btn(rej, "Decline", " ll-btn--secondary") : ""}</div>
    </article>`;
  }

  function summaryL(V: SeatView): string {
    const T = tableOf(V);
    const L = (lines = new Lines(T));
    const f = dealFiles(V);
    const dues = f.active.filter((c) => c.dues.some((d) => d.status === "open" && d.obligor === T.me));
    const fig = (k: string, n: number, sub: string, id: string) =>
      `<div class="ll-figure"><span class="ll-figure__k">${esc(k)}</span><span class="ll-num ll-num--xl" id="${id}" tabindex="0" data-tip="${esc(k)}" data-tip-v="${n}">${n}</span><span class="ll-figure__sub">${esc(sub)}</span></div>`;
    const sentence = [
      f.incoming.length ? `${cap(plural(f.incoming.length, "offer"))} ${f.incoming.length === 1 ? "awaits" : "await"} your answer.` : "No offer awaits your answer.",
      f.active.length ? `You are party to <b>${plural(f.active.length, "contract")}</b> in force.` : "You are party to no contract in force.",
      dues.length ? `${cap(plural(dues.length, "obligation"))} ${dues.length === 1 ? "is" : "are"} due from you.` : "",
    ]
      .filter(Boolean)
      .join(" ");
    const first = f.incoming[0];
    return `<div class="dl-ch"><div class="ll-book__head"><div class="ll-eyebrow">Chapter IV · Summary</div><h2 id="dlChT">Deals</h2></div>
      <div class="ll-figures sum-fig">${fig("Awaiting you", f.incoming.length, f.incoming.length === 1 ? "offer" : "offers", "dlFigIn")}${fig("In force", f.active.length, f.active.length === 1 ? "contract" : "contracts", "dlFigForce")}${fig("Your offers out", f.outgoing.length, "awaiting signature", "dlFigOut")}</div>
      <ul class="ll-index"><li><button type="button" data-dl-act="compose" id="dlIxCompose"><b>Propose a deal</b><i></i><small>the deal sheet</small></button></li><li><button type="button" data-go="dealsFile" id="dlIxFile"><b>The register</b><i></i><small>p. 33</small></button></li>${T.others().length ? `<li><button type="button" data-dl-act="sue" id="dlIxSue"><b>File a suit</b><i></i><small>the Court of Chancery</small></button></li>` : ""}</ul>
      ${first ? offerCard(V, first, T, L) : `<p class="ll-sentence">${sentence}</p>`}
      ${folio(31)}</div>`;
  }

  function row(id: string, ink: string, title: string, sub: string, tag: string, tc: string, attrs: string): string {
    return `<li><button class="row" type="button" id="${id}" ${attrs}><span class="ink" style="--ink-c:${esc(ink)}"></span><span class="row__tx"><b>${title}</b><small>${sub}</small></span><span class="tagl ${tc}">${esc(tag)}</span></button></li>`;
  }

  function summaryR(V: SeatView): string {
    const T = tableOf(V);
    const L = lines ?? (lines = new Lines(T));
    const f = dealFiles(V);
    const waiting: string[] = [];
    for (const c of f.incoming)
      waiting.push(row(`dlRw-${c.id}`, T.of(c.proposer)?.ink ?? "", esc(c.draft.title || c.id), `from ${esc(T.name(c.proposer))} · lapses at the close of ${esc(quarterName(lapseQuarter(c)))}`, "your answer", "red", `data-dl-open="${esc(c.id)}"`));
    // an ended contract the player can still act on (a suit or the papers for a breach)
    for (const c of f.ended) {
      if (!linesFor(V.docket, c.id).some((d) => d.available !== false)) continue;
      const b = c.breaches.find((x) => x.victim === T.me && !x.published);
      const other = b?.party ?? c.draft.parties.find((p) => p !== T.me);
      waiting.push(row(`dlRw-${c.id}`, T.of(other)?.ink ?? "", esc(c.draft.title || c.id), `${b ? `broken by ${esc(T.name(b.party))} · ` : ""}${esc(STATUS_WORD[c.status]?.toLowerCase() ?? c.status)}`, "your move", "red", `data-dl-open="${esc(c.id)}"`));
    }
    const dueRows: string[] = [];
    for (const c of f.active) {
      for (const o of nextObligations(V, c, V.docket)) {
        if (o.party !== T.me || !o.due) continue;
        dueRows.push(`<li class="dl-obl-row"><ul class="dl-obl"><li><span>${esc(c.draft.title || c.id)}</span><span>${o.text}<small class="is-due">Due now</small></span><span>${o.line ? L.btn(o.line, "Perform") : ""}</span></li></ul></li>`);
      }
    }
    const force = f.active.map((c) => {
      const others = c.draft.parties.filter((p) => p !== T.me);
      const mine = nextObligations(V, c, V.docket).find((o) => o.party === T.me);
      const sub = `with ${esc(others.map((p) => T.name(p)).join(", "))} · ${mine && mine.text !== "Nothing outstanding" ? `from you: ${mine.text.replace(/<[^>]+>/g, "").replace(/^You /, "")}${mine.when ? `, ${esc(mine.when.toLowerCase())}` : ""}` : "nothing outstanding from you"}`;
      return row(`dlRw-${c.id}`, T.of(others[0])?.ink ?? "", esc(c.draft.title || c.id), sub, c.draft.registered ? "registered" : "handshake", c.draft.registered ? "blue" : "faint", `data-dl-open="${esc(c.id)}"`);
    });
    const out = f.outgoing.map((c) => {
      const others = c.draft.parties.filter((p) => p !== T.me);
      return row(`dlRw-${c.id}`, T.of(others[0])?.ink ?? "", esc(c.draft.title || c.id), `to ${esc(others.map((p) => T.name(p)).join(", "))} · lapses at the close of ${esc(quarterName(lapseQuarter(c)))}`, "sent", "faint", `data-dl-open="${esc(c.id)}"`);
    });
    const court = liveCases(V).map((k) => {
      const mine = k.plaintiff === T.me;
      const other = mine ? k.defendant : k.plaintiff;
      const open = linesForCase(V.docket, k.id).some((d) => d.available !== false);
      return row(`dlCase-${k.id}`, T.of(other)?.ink ?? "", `Case ${esc(k.id)} · ${mine ? `your suit against ${esc(T.name(other))}` : `${esc(T.name(other))}'s suit against you`}`, `claim ${fl(k.claimCents)} · ${k.status === "open" ? `hearing at the close of ${esc(quarterName(k.hearingQuarter))}` : esc(CASE_WORD[k.status] ?? k.status)}`, open ? "your move" : CASE_WORD[k.status] ?? k.status, open ? "red" : "faint", `data-dl-case="${esc(k.id)}"`);
    });
    return `<div class="dl-ch"><div class="ll-book__head"><div class="ll-eyebrow">On your desk</div><h2 class="sm">Waiting on you</h2></div>
      ${waiting.length || dueRows.length ? `<ul class="rows">${waiting.join("")}</ul>${dueRows.length ? `<ul class="rows">${dueRows.join("")}</ul>` : ""}` : `<p class="dl-none">Nothing waits on you.</p>`}
      <div class="dl-k">In force</div>${force.length ? `<ul class="rows">${force.join("")}</ul>` : `<p class="dl-none">No contract in force.</p>`}
      ${out.length ? `<div class="dl-k">Your offers out</div><ul class="rows">${out.join("")}</ul>` : ""}
      ${court.length ? `<div class="dl-k">In court</div><ul class="rows">${court.join("")}</ul>` : ""}
      ${folio(32)}</div>`;
  }

  // ------------------------------------------------------------------ the register
  function fileL(V: SeatView): string {
    const T = tableOf(V);
    ensureSel(V);
    const f = dealFiles(V);
    const list = filter === "offers" ? [...f.incoming, ...f.outgoing] : filter === "force" ? f.active : f.ended;
    const seg = `<div class="ll-regkeys flt" role="radiogroup" aria-label="Show" id="dlFlt">${(
      [
        ["offers", `Offers · ${f.incoming.length + f.outgoing.length}`],
        ["force", `In force · ${f.active.length}`],
        ["ended", `Ended · ${f.ended.length}`],
      ] as const
    )
      .map(([val, l]) => `<button type="button" role="radio" data-value="${val}" aria-checked="${filter === val}">${l}</button>`)
      .join("")}</div>`;
    const cards = list
      .map((c) => {
        const others = c.draft.parties.filter((p) => p !== T.me);
        const st = c.status === "offered" ? (c.proposer === T.me ? "your offer" : "for your signature") : STATUS_WORD[c.status]?.toLowerCase() ?? c.status;
        return `<button class="icard" type="button" role="option" aria-selected="${sel === c.id}" data-dl-sel="${esc(c.id)}" id="dlIc-${esc(c.id)}"><span class="icard__no">${esc(c.id)}</span><span class="icard__tx"><b>${esc(c.draft.title || c.id)}</b><small>${esc(others.map((p) => T.name(p)).join(", "))} · ${c.draft.registered ? "registered" : "handshake"} · ${esc(st)}</small></span><span class="ink" style="--ink-c:${esc(T.of(others[0])?.ink ?? "")}"></span></button>`;
      })
      .join("");
    return `<div class="dl-ch" style="display:flex;flex-direction:column;height:100%"><div class="ll-book__head"><div class="ll-eyebrow">Chapter IV · Deals</div><h2 class="sm" id="dlChFile">The register</h2>${backBtn("dlBack")}</div>
      ${seg}<div class="cards" role="listbox" aria-label="Contracts">${cards || `<p class="dl-none">${filter === "offers" ? "No offer is open." : filter === "force" ? "No contract in force." : "No contract has ended."}</p>`}</div>
      ${folio(33)}</div>`;
  }

  function fileR(V: SeatView): string {
    const T = tableOf(V);
    const L = (lines = new Lines(T));
    ensureSel(V);
    const c = sel ? contractOf(V, sel) : null;
    if (!c) return `<div class="dl-ch"><div class="ll-book__head"><div class="ll-eyebrow">The instrument</div><h2 class="sm">Nothing selected</h2></div><p class="dl-none">Choose a contract on the left.</p>${folio(34)}</div>`;
    const cl = linesFor(V.docket, c.id);
    const others = c.draft.parties.filter((p) => p !== T.me);
    const incoming = c.status === "offered" && T.me && !c.signatures.includes(T.me);
    const sign = lineOf(cl, "contracts/sign");
    const rej = lineOf(cl, "contracts/reject");
    let acts = "";
    if (incoming) {
      acts = `${sign ? `<div class="ll-preview${sign.available === false ? " is-refused" : ""}">${sign.available === false ? esc(T.words(sign.reason ?? "")) + "." : `If you sign: ${esc(T.words(sign.hint ?? ""))}.`}</div>` : ""}
        <div class="dl-lines">${sign ? L.btn(sign, "Accept") : ""}<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-dl-act="counter" data-dl-c="${esc(c.id)}">Counter…</button>${rej ? L.btn(rej, "Decline", " ll-btn--secondary") : ""}</div>`;
    } else if (c.status === "active") acts = `<div class="ll-eyebrow" style="margin-top:14px">Next obligations</div>${obligationsHTML(V, c, V.docket, L, T)}${otherLinesHTML(cl, L, ["contracts/perform"])}`;
    else acts = otherLinesHTML(cl, L);
    const rec =
      c.status === "offered"
        ? `${c.proposer === T.me ? "Your offer to" : "An offer from"} ${esc(c.proposer === T.me ? others.map((p) => T.name(p)).join(", ") : T.name(c.proposer))}, ${esc(quarterName(c.proposedQuarter))}; it lapses unsigned at the close of ${esc(quarterName(lapseQuarter(c)))}`
        : `Between you and ${esc(others.map((p) => T.name(p)).join(", "))} · ${esc(STATUS_WORD[c.status] ?? c.status)}${c.signedQuarter ? ` · signed ${esc(quarterName(c.signedQuarter))}` : ""}`;
    return `<div class="dl-ch" style="display:flex;flex-direction:column;height:100%"><div class="ll-book__head"><div class="ll-eyebrow">The instrument</div><h2 class="sm">${esc(c.draft.title || c.id)}</h2></div>
      <div class="inst"><div class="inst__face ll-scroll" id="dlInst" tabindex="0"><div class="inst__lh"><span>${c.draft.registered ? "Bureau of Deeds · Porthaven" : "Not registered · a handshake"}</span><b>No. ${esc(c.id)}</b></div>
        <p class="rec">${rec}.</p>${termsHTML(c, V, T)}${factHTML(c)}${c.faceValueCents ? `<p class="dl-fact">Face value ${fl(c.faceValueCents)}.</p>` : ""}${acts}
        <p class="dl-err" role="alert">${esc(note)}</p></div></div>
      ${folio(34)}</div>`;
  }

  // ------------------------------------------------------------------ acting, in place
  async function act(d: DocketItem, btn: HTMLElement | null) {
    const V = v();
    if (!V || busy) return;
    const T = tableOf(V);
    if (d.available === false) {
      sfx("denied");
      try {
        LL()?.tag?.show?.(btn, true);
      } catch {
        /* no tag */
      }
      return;
    }
    busy = true;
    note = "";
    let r;
    try {
      r = await ctx.propose(d.action);
    } finally {
      busy = false;
    }
    if (!r.ok) {
      note = T.words(r.message);
      sfx("denied");
      host?.rerender();
      return;
    }
    const S: Record<string, [string, string]> = {
      "contracts/sign": ["SIGNED", "green"],
      "contracts/reject": ["VOID", "black"],
      "contracts/withdraw": ["WITHDRAWN", "black"],
      "contracts/perform": ["PAID", "green"],
      "contracts/repayLoan": ["REPAID", "green"],
    };
    const s = S[d.action.type];
    const at = { x: Math.min(420, (btn?.offsetLeft ?? 200) + 40), y: Math.max(60, (btn?.offsetTop ?? 120) - 30) };
    const where = btn?.closest(".offer") ? ".offer" : btn?.closest(".inst__face") ? ".inst__face" : null;
    await ctx.queue.idle();
    host?.rerender();
    const target = where && spreadEl ? spreadEl.querySelector<HTMLElement>(where) : null;
    if (s && target) stampOn(target, { text: s[0], color: s[1], size: "sm", at });
    await sleep(reduced() ? 150 : 700);
    host?.rerender();
  }

  function onCommit(e: Event) {
    const t = e.target as HTMLElement;
    if (!spreadEl || !spreadEl.contains(t) || !t.closest(".dl-ch")) return;
    const a = t.closest<HTMLElement>("[data-dl-act]");
    if (a) {
      if (a.dataset.dlAct === "compose") ctx.open("deals", { opener: a, parent: host?.bookEl ?? null });
      else if (a.dataset.dlAct === "counter") ctx.open("deals", { counter: a.dataset.dlC, opener: a, parent: host?.bookEl ?? null });
      else if (a.dataset.dlAct === "sue") openSuit(null, a);
      return;
    }
    const kc = t.closest<HTMLElement>("[data-dl-case]");
    if (kc) {
      ctx.open("letters", { letter: `k:${kc.dataset.dlCase}`, opener: kc });
      return;
    }
    const o = t.closest<HTMLElement>("[data-dl-open]");
    if (o) {
      sel = o.dataset.dlOpen!;
      host?.turnTo("dealsFile");
      return;
    }
    const s = t.closest<HTMLElement>("[data-dl-sel]");
    if (s) {
      if (sel !== s.dataset.dlSel) {
        sel = s.dataset.dlSel!;
        note = "";
        sfx("paper");
        host?.rerender();
        document.getElementById(`dlIc-${sel}`)?.focus({ preventScroll: true });
      }
      return;
    }
    const ln = t.closest<HTMLElement>("[data-dl-line]");
    if (ln && lines) {
      const d = lines.at(Number(ln.dataset.dlLine));
      // a suit opens its sheet pre-filled from the line (the breach, the claim, a clerk): counsel and claim can change
      if (d && d.action.type === "contracts/fileSuit" && d.available !== false && openSuit(d, ln)) return;
      if (d) void act(d, ln);
    }
  }

  function openSuit(line: DocketItem | null, opener: HTMLElement): boolean {
    if (!suit && host?.bookEl && ctx.desk) suit = createSuitSheet(ctx, host.bookEl);
    if (!suit) return false;
    try {
      LL()?.tag?.hide?.();
    } catch {
      /* no tag */
    }
    sfx("paper");
    const ok = suit.open(line);
    if (ok) suit.sheet.onClosed = () => (host?.rerender(), opener.isConnected && opener.focus({ preventScroll: true }));
    return ok;
  }

  return {
    pages: DEALS_PAGES,
    html(page, side) {
      const V = v();
      if (!V) return "";
      // an open suit sheet re-reads the new view with the page (the Book re-renders on every view)
      if (side === "L" && suit?.isOpen) suit.refresh();
      try {
        if (page === "deals") return side === "L" ? summaryL(V) : summaryR(V);
        return side === "L" ? fileL(V) : fileR(V);
      } catch (e) {
        console.error("[deals] chapter page", e);
        return "";
      }
    },
    attach(spread, h) {
      host = h;
      spreadEl = spread;
      spread.addEventListener("ll-commit", onCommit);
      // the engraved portraits on these pages are painted once the page is on screen (a hidden canvas stays blank)
      try {
        new MutationObserver(() => {
          if (spread.querySelector(".dl-ch [data-por]")) (repaintPortraits(spread, 450), repaintPortraits(spread, 1200));
        }).observe(spread, { childList: true, subtree: false });
        for (const pg of Array.from(spread.children)) new MutationObserver(() => pg.querySelector(".dl-ch [data-por]") && (repaintPortraits(pg, 450), repaintPortraits(pg, 1200))).observe(pg, { childList: true });
      } catch {
        /* no observer: portraits paint on the next render */
      }
      spread.addEventListener("ll-refuse", (e) => {
        const t = e.target as HTMLElement;
        if (!t.closest(".dl-ch")) return;
        sfx("denied");
        try {
          LL()?.tag?.show?.(t, true);
        } catch {
          /* no tag */
        }
      });
      spread.addEventListener("ll-change", (e) => {
        const d = (e as CustomEvent).detail as { value?: string; el?: HTMLElement };
        if (d?.el?.id !== "dlFlt") return;
        filter = d.value as Filter;
        const V = v();
        if (V) {
          const f = dealFiles(V);
          const list = filter === "offers" ? [...f.incoming, ...f.outgoing] : filter === "force" ? f.active : f.ended;
          sel = list[0]?.id ?? null;
        }
        note = "";
        host?.rerender();
      });
    },
    back: (page) => (page === "dealsFile" ? "deals" : null),
    select(id) {
      sel = id;
      note = "";
    },
    sub() {
      const V = v();
      if (!V) return "";
      const f = dealFiles(V);
      return f.incoming.length ? `${f.incoming.length} for you` : f.active.length ? `${f.active.length} in force` : "none open";
    },
    debug: () => ({ sel, filter, suit: suit ? { open: suit.isOpen, draft: { ...suit.draft } } : null, lines: lines?.list.map((d) => ({ type: d.action.type, label: d.label, available: d.available !== false, reason: d.reason ?? null })) ?? [] }),
  };
}

/** Re-exported for the shell's page numbers (folios 31–34). */
export const DEALS_FOLIO: Record<DealsPage, [number, number]> = { deals: [31, 32], dealsFile: [33, 34] };
