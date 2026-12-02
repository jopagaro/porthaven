/**
 * The Post (docs/ui/post-deals.html made real): the drawer of letters behind the Post door, and the letter you open
 * from it, read in place beside the drawer.
 *
 *   Needs your answer   offers for your signature (the rivals' unprompted ones included), obligations due from you,
 *                       settlement offers in your cases
 *   Waiting on others   your own offers, until they are signed, declined, withdrawn or lapse
 *   In force            the contracts you are party to, each party's next obligation
 *   For your file       every letter the server filed for you (statements, notices, summons, tips, decisions)
 *
 * An offer is answered on the letter: hold ACCEPTED to sign, Decline, or Counter (the deal sheet opens over the letter
 * with these terms laid out; sending declines the offer first, then proposes yours). An obligation due from you has
 * its Perform key on the contract. Every key is a Docket line: greyed ones keep the engine's reason; refusals come
 * back on the letter in the engine's words. Deals work on other players' turns (the Docket says which lines do).
 *
 * Registered as the "letters" screen: ctx.open("letters", {opener?, letter?: "c:<contract>" | "k:<case>" | "p:<n>"}).
 */
import type { DocketItem, SeatId } from "@lien/engine";
import type { ContractRecord, CourtCase } from "@lien/engine/src/modules/contracts/state";
import { registerScreen, type ScreenContext } from "../../../game/screens";
import type { SeatView } from "../../../source/types";
import { CLOSE, ENVELOPE, holdHTML, por, postmark, wax } from "../art";
import { $, $$, hydrate, LL, pha, pressAll, reduced, repaintPortraits, sfx, sleep, stampOn } from "../kitx";
import {
  CASE_WORD,
  liveCases,
  casesFor,
  contractOf,
  dealFiles,
  esc,
  eventFacts,
  fl,
  lapseQuarter,
  lineOf,
  linesFor,
  linesForCase,
  postItems,
  quarterName,
  roleOf,
  sqName,
  STATUS_WORD,
  stateOf,
  tableOf,
  type Any,
  type PostItem,
  type Table,
} from "../model";
import { factHTML, Lines, obligationsHTML, otherLinesHTML, termsHTML, verbOf } from "../render";
import "../deals.css";
import { boardCards, postCards, type CrisisView } from "../../board/crises";
import { letterLine, letterRowsHTML } from "../../board/crisis-card";
import { mayoralty } from "@lien/engine/src/core/edition";
import { wholeDealTax } from "@lien/engine/src/modules/contracts/edition3";
import { SUM_FIELD as AMOUNT, caseLineWithSum, rescueLetterLines, sumKey } from "../suits";

interface Env {
  id: string;
  kind: keyof typeof ENVELOPE;
  k: string;
  from: string;
  sum: string;
  fig: string;
  figK: string;
  unread: boolean;
}

export function createPost(ctx: ScreenContext) {
  const drawer = document.createElement("section");
  drawer.className = "dl-root dl-post";
  drawer.id = "dlPost";
  drawer.setAttribute("data-ll-panel", "");
  drawer.setAttribute("aria-labelledby", "dlPostT");
  drawer.hidden = true;
  let readerLater: ReturnType<typeof setTimeout> | undefined;
  const reader = document.createElement("section");
  reader.className = "dl-root dl-reader";
  reader.id = "dlReader";
  reader.setAttribute("data-ll-panel", "");
  reader.setAttribute("aria-label", "Letter");
  reader.hidden = true;
  ctx.mount.appendChild(drawer);
  ctx.mount.appendChild(reader);

  let isOpen = false;
  let reading: string | null = null;
  let readerOpen = false;
  let busy = false;
  let lines = new Lines(tableOf({ state: { seats: [], config: { seats: [] } } } as unknown as SeatView));
  let note = "";
  /** Sums the player wrote beside a case's keys ("<action type>:<case>" → cents), kept across redraws. */
  const amounts = new Map<string, number>();
  /** The engine's dry run of a written sum ("<key>:<cents>" → its refusal, "" when it would be taken). */
  const verdicts = new Map<string, string>();
  /** Crisis cards the player let run (edition 3): out of "Needs your answer", kept in the file while they last. */
  const letRun = new Set<string>();
  /** Crisis cards opened in the Post (no longer marked new). */
  const readCx = new Set<string>();
  const newIds = new Set<string>();
  let seen = new Set<string>();

  const view = () => ctx.view();

  // ------------------------------------------------------------------ the envelopes, from the view
  function envelopes(v: SeatView): { need: Env[]; waiting: Env[]; force: Env[]; court: Env[]; file: Env[] } {
    const T = tableOf(v);
    const files = dealFiles(v);
    const docket = v.docket;
    const items = postItems(v);
    const unreadFor = (contract: string) => items.some((i) => !i.read && (i.event as Any)?.contract === contract);
    const who = (c: ContractRecord) => c.draft.parties.filter((p) => p !== T.me).map((p) => T.name(p)).join(", ");
    const env = (c: ContractRecord, kind: Env["kind"], sum: string, fig = "", figK = ""): Env => ({
      id: `c:${c.id}`,
      kind,
      k: kind === "offer" ? (c.draft.registered ? "Offer · registered" : "Offer · handshake") : ENVELOPE[kind]!.k,
      from: kind === "outgoing" ? `To ${who(c)}` : who(c),
      sum,
      fig,
      figK,
      unread: unreadFor(c.id),
    });
    const need: Env[] = [];
    const force: Env[] = [];
    for (const c of files.incoming) need.push(env(c, "offer", c.draft.title || c.id, quarterName(lapseQuarter(c)).replace(" · Year ", " · Y"), "lapses at its close"));
    for (const c of files.active) {
      const myDue = c.dues.find((d) => d.status === "open" && d.obligor === T.me);
      if (myDue) {
        const w = myDue.what;
        need.push(env(c, "due", c.draft.title || c.id, w.kind === "pay" ? fl(w.cents) : w.kind === "deed" ? "a deed" : `${w.qty} ${w.ticker}`, "due from you"));
      } else force.push(env(c, "contract", c.draft.title || c.id, c.draft.registered ? "Registered" : "Handshake", ""));
    }
    // an ended contract the player can still act on (a suit or the papers for a breach): it waits on the player
    for (const c of files.ended) {
      if (!linesFor(docket, c.id).some((d) => d.available !== false)) continue;
      const b = c.breaches.find((x) => x.victim === T.me && !x.published);
      need.push(env(c, "ended", `${c.draft.title || c.id}${b ? ` · broken by ${T.name(b.party)}` : ""}`, STATUS_WORD[c.status] ?? c.status, ""));
    }
    const court: Env[] = [];
    for (const k of liveCases(v)) {
      const ans = linesForCase(docket, k.id).filter((d) => d.action.type === "contracts/answerSettlement");
      const mine = k.plaintiff === T.me;
      if (k.status === "open" && ans.length) {
        const o = k.offers.find((x) => x.status === "open" && x.from !== T.me);
        need.push({ id: `k:${k.id}`, kind: "court", k: "Settlement offer", from: T.name(o?.from), sum: `Case ${k.id}: ${mine ? "your suit" : "a suit against you"}`, fig: o ? fl(o.cents) : "", figK: "offered", unread: false });
      } else
        court.push({ id: `k:${k.id}`, kind: "court", k: mine ? "Your suit" : "Summons", from: mine ? `v. ${T.name(k.defendant)}` : `${T.name(k.plaintiff)} v. you`, sum: `Case ${k.id} · ${CASE_WORD[k.status] ?? k.status}`, fig: fl(k.claimCents), figK: "claimed", unread: false });
    }
    // edition 3: crisis cards, off the player's turn (or with no place on the board), until answered or let run
    const crises = postCards(v, boardCards);
    const crisisEnv = (c: CrisisView): Env => ({ id: `x:${c.id}`, kind: "crisis", k: c.close === "Let it run" ? "Needs an answer" : "Notice", from: c.title, sum: c.deadline ?? c.eyebrow, fig: "", figK: "", unread: !letRun.has(c.id) && !readCx.has(c.id) });
    for (const c of crises) if (!letRun.has(c.id)) need.push(crisisEnv(c));
    const waiting = files.outgoing.map((c) => env(c, "outgoing", c.draft.title || c.id, quarterName(lapseQuarter(c)).replace(" · Year ", " · Y"), "lapses at its close"));
    const file: Env[] = items.map((i) => {
      const e = i.event as Any;
      const kind = (ENVELOPE[i.kind] ? i.kind : "notice") as Env["kind"];
      const sq = typeof e?.square === "number" ? e.square : e?.pending?.data?.square;
      return {
        id: `p:${i.n}`,
        kind,
        k: ENVELOPE[kind]!.k,
        from: T.words(i.title),
        sum: `${typeof sq === "number" ? `${sqName(sq)} · ` : ""}${quarterName(i.quarter)} · turn ${i.turn}`,
        fig: "",
        figK: "",
        unread: !i.read,
      };
    });
    for (const c of crises) if (letRun.has(c.id)) file.unshift({ ...crisisEnv(c), k: "Let run" });
    return { need, waiting, force, court, file };
  }

  function envHTML(m: Env, k: number): string {
    const E = ENVELOPE[m.kind]!;
    return `<button type="button" class="dl-env ${E.pm}${m.unread ? "" : " is-read"}${newIds.has(m.id) ? " is-new" : ""}" data-env="${esc(m.id)}" style="--r:${k % 2 ? 0.35 : -0.3}deg"${reading === m.id ? ' aria-current="true"' : ""}
        aria-label="${esc(`${m.k}: ${m.from}. ${m.sum}${m.unread ? ", unread" : ""}`)}">
      ${m.unread ? `<span class="dl-new">NEW</span>` : ""}<span class="dl-env__pm">${wax(E.wax, E.icon)}</span>
      <span class="dl-env__tx"><span class="dl-env__k">${esc(m.k)}</span><span class="dl-env__from">${esc(m.from)}</span><span class="dl-env__sum">${esc(m.sum)}</span></span>
      <span class="dl-env__fig">${esc(m.fig)}${m.figK ? `<small>${esc(m.figK)}</small>` : ""}</span></button>`;
  }

  function renderDrawer() {
    const v = view();
    if (!v) return;
    const g = envelopes(v);
    const grp = (title: string, list: Env[], empty: string | null) =>
      list.length || empty !== null ? `<div class="dl-grp">${esc(title)} <b>${list.length || ""}</b></div>${list.length ? `<div class="dl-stack">${list.map(envHTML).join("")}</div>` : `<p class="dl-empty">${esc(empty ?? "")}</p>`}` : "";
    const unread = v.post?.unread ?? 0;
    drawer.innerHTML = `<div class="dl-post__hd"><div><h2 class="ll-d2 ll-gilt" id="dlPostT">The Post</h2><span class="dl-post__sub">${esc(quarterName(stateOf(v).clock.quarter))}${unread ? ` · ${unread} new` : ""}</span></div>
        <button class="ll-ibtn ll-ibtn--s ll-ibtn--knob" type="button" id="dlPostClose" aria-label="Close the Post" data-tag="Close the Post" data-tag-key="Esc">${CLOSE}</button></div>
      <div class="dl-post__well ll-scroll" id="dlWell">
        ${grp("Needs your answer", g.need, "Nothing waits on you.")}
        ${grp("Waiting on others", g.waiting, null)}
        ${grp("In force", g.force, null)}
        ${grp("In court", g.court, null)}
        ${grp("For your file", g.file, "The drawer is empty. Letters arrive by tube.")}
      </div>
      <div class="dl-post__ft"><span>[ ] the next letter</span><span>Esc closes</span></div>
      <button class="dl-pull" type="button" id="dlPull" aria-label="Push the drawer shut" data-tag="Push the drawer shut"></button>`;
    hydrate(drawer);
    newIds.clear();
  }

  // ------------------------------------------------------------------ the letters
  function head(kind: Env["kind"], title: string, eyebrow: string, fileno: string, porId = ""): string {
    const E = ENVELOPE[kind]!;
    return `<header class="dl-lh ${E.pm}${porId ? " has-por" : ""}"><span class="dl-lh__pm">${postmark(E.word, E.icon)}</span>${porId ? por(porId, "dl-por", 56) : ""}<div><span class="ll-eyebrow">${eyebrow}</span><h2 class="ll-d2" id="dlRdT">${title}</h2></div><span class="ll-fileno">${fileno}</span></header>`;
  }
  const closeKnob = `<button class="ll-ibtn ll-ibtn--s ll-ibtn--knob dl-letter__close" type="button" id="dlRdClose" aria-label="Put the letter back" data-tag="Put the letter back" data-tag-key="Esc">${CLOSE}</button>`;
  const secBtn = (id: string, text: string, d: DocketItem | null, T: Table) => {
    const off = d && d.available === false ? T.words(d.reason ?? "Not available now") : null;
    const k = d ? lines.list.push(d) - 1 : -1;
    return `<button class="ll-sec ll-sec--m" type="button" id="${id}"${k >= 0 ? ` data-dl-line="${k}"` : ""}${off ? ` aria-disabled="true" data-tag="${esc(text)}" data-tag-why="${esc(off)}"` : d ? ` data-tag="${esc(T.words(d.label))}" data-tag-d="${esc(T.words(d.hint ?? ""))}"` : ""}><span class="ll-sec__t">${esc(text)}</span></button>`;
  };

  function contractLetter(v: SeatView, c: ContractRecord): string {
    const T = tableOf(v);
    const docket = v.docket;
    const L = lines;
    const role = roleOf(c, T.me);
    const others = c.draft.parties.filter((p) => p !== T.me);
    const otherName = others.map((p) => T.name(p)).join(", ");
    const p0 = T.of(others[0]);
    const cl = linesFor(docket, c.id);
    const sign = lineOf(cl, "contracts/sign") ?? null;
    const rej = lineOf(cl, "contracts/reject") ?? null;
    const kind: Env["kind"] = role === "incoming" ? "offer" : role === "outgoing" ? "outgoing" : role === "active" ? (c.dues.some((d) => d.status === "open" && d.obligor === T.me) ? "due" : "contract") : "ended";
    const eyebrow =
      role === "incoming"
        ? `Notice of offer · ${c.draft.registered ? "for registration at the Bureau of Deeds" : "a handshake"}`
        : role === "outgoing"
          ? "Your offer · awaiting signature"
          : role === "active"
            ? `${c.draft.registered ? "Registered contract" : "Handshake"} · in force`
            : `${STATUS_WORD[c.status] ?? c.status}`;
    const title = role === "incoming" ? `${esc(T.name(c.proposer))}’s offer` : esc(c.draft.title || c.id);
    const fileno = `File ${esc(c.id)}<br>${esc(quarterName(c.proposedQuarter))}`;
    const lead =
      role === "incoming"
        ? `<p class="dl-lead"><b>${esc(c.draft.title || "A contract")}</b>, proposed by ${esc(T.name(c.proposer))}.</p>`
        : role === "outgoing"
          ? `<p class="dl-lead">Sent to <b>${esc(otherName)}</b>. Unsigned, it lapses at the close of ${esc(quarterName(lapseQuarter(c)))}.</p>`
          : role === "active"
            ? `<p class="dl-lead">Between you and <b>${esc(otherName)}</b>, in force since ${esc(quarterName(c.signedQuarter ?? c.proposedQuarter))}.</p>`
            : `<p class="dl-lead">Between you and <b>${esc(otherName)}</b>. ${esc(STATUS_WORD[c.status] ?? c.status)}${c.endedQuarter ? `, ${esc(quarterName(c.endedQuarter))}` : ""}.</p>`;
    let acts = "";
    if (role === "incoming") {
      // edition 3: the whole-deal gift tax signing would charge (the engine's own function), named with its payer
      let tax = "";
      if (mayoralty(stateOf(v).config)) {
        try {
          const t = wholeDealTax(stateOf(v), c.draft);
          tax = Object.keys(t)
            .filter((p) => t[p]! > 0)
            .map((p) => ` Gift tax at signing: ${fl(t[p]!)}, paid by ${p === T.me ? "you" : T.name(p)}.`)
            .join("");
        } catch {
          tax = "";
        }
      }
      const pv = sign ? `<div class="ll-preview${sign.available === false ? " is-refused" : ""}">${sign.available === false ? `${esc(T.words(sign.reason ?? ""))}.` : `If you sign: ${esc(T.words(sign.hint ?? ""))}.${esc(tax)}`}</div>` : "";
      let holdBtn = "";
      if (sign) {
        const k = L.list.push(sign) - 1;
        holdBtn = holdHTML("dlAccept", "ACCEPTED", "green", "Hold to accept", sign.available === false ? T.words(sign.reason ?? "Not available now") : null).replace('<button type="button"', `<button type="button" data-dl-hold="${k}"`);
      }
      acts = `${pv}<div class="dl-answer" role="group" aria-label="Your answer"><div class="dl-answer__alt">${secBtn("dlCounter", "Counter", null, T)}${rej ? secBtn("dlDecline", "Decline", rej, T) : ""}</div>${holdBtn}</div>
        <p class="dl-err" role="alert">${esc(note)}</p>`;
    } else if (role === "outgoing") {
      acts = `${otherLinesHTML(cl, L)}<p class="dl-err" role="alert">${esc(note)}</p>`;
    } else if (role === "active") {
      acts = `<div class="ll-eyebrow" style="margin-top:18px">Next obligations</div>${obligationsHTML(v, c, docket, L, T)}${otherLinesHTML(cl, L, ["contracts/perform"])}<p class="dl-err" role="alert">${esc(note)}</p>`;
    } else acts = `${otherLinesHTML(cl, L)}<p class="dl-err" role="alert">${esc(note)}</p>`;
    const foot = role === "incoming" ? `<span>${c.draft.registered ? "Registration fee paid by the proposer" : "A handshake: no fee"}</span><span>Lapses at the close of ${esc(quarterName(lapseQuarter(c)))}</span>` : `<span>${esc(c.id)}</span><span>${esc(quarterName(stateOf(v).clock.quarter))}</span>`;
    return `<article class="ll-paper dl-letter${role === "active" ? " is-cert" : ""}" data-surface="paper" aria-labelledby="dlRdT">${closeKnob}
      ${head(kind, title, eyebrow, fileno, p0?.kind === "ai" ? p0.portrait : "")}
      <div class="dl-body ll-scroll">${lead}${termsHTML(c, v, T)}${factHTML(c)}${acts}<div class="dl-foot">${foot}</div></div></article>`;
  }

  function caseLetter(v: SeatView, k: CourtCase): string {
    const T = tableOf(v);
    const L = lines;
    const cl = linesForCase(v.docket, k.id);
    const mine = k.plaintiff === T.me;
    const rows: Array<[string, string]> = [
      ["Plaintiff", T.who(k.plaintiff)],
      ["Defendant", T.who(k.defendant)],
      ["Claim", fl(k.claimCents)],
      ["Contract", k.contract ? `${k.contract}${k.clause ? ` / ${k.clause}` : ""}` : "none"],
      ["Hearing", `at the close of ${quarterName(k.hearingQuarter)}`],
      ["Judge", k.judge?.name ?? ""],
      ["Counsel", `${k.counsel.plaintiff} for the plaintiff; ${k.counsel.defendant} for the defence`],
      ["Status", k.status],
    ];
    const offers = k.offers.filter((o) => o.status === "open").map((o) => `<li><span>Settlement offered by ${esc(T.who(o.from, true))}</span><i class="ll-dots"></i><span>${fl(o.cents)}</span></li>`).join("");
    return `<article class="ll-paper dl-letter" data-surface="paper" aria-labelledby="dlRdT">${closeKnob}
      ${head("court", mine ? "Your suit" : "Summons", `Court of Chancery · case ${esc(k.id)}`, `Case ${esc(k.id)}<br>${esc(quarterName(k.filedQuarter))}`)}
      <div class="dl-body ll-scroll"><ul class="ll-leaders">${rows.map(([a, b]) => `<li><span>${esc(a)}</span><i class="ll-dots"></i><span>${esc(b)}</span></li>`).join("")}${offers}</ul>
        ${cl.length ? `<div class="dl-lines">${cl.map((d0) => withAmount(d0, T)).map((d) => amountHTML(d) + L.btn(d, verbOf(d), d.action.type === "contracts/answerSettlement" && (d.action as Any).accept ? "" : " ll-btn--secondary")).join("")}</div>` : ""}
        <p class="dl-err" role="alert">${esc(note)}</p><div class="dl-foot"><span>Filed ${esc(quarterName(k.filedQuarter))}</span><span>${esc(quarterName(stateOf(v).clock.quarter))}</span></div></div></article>`;
  }

  /**
   * A settlement offer and a counter-suit name a sum: the Docket's line brings the engine's figure (half the claim; the
   * plaintiff's claim), and the player may write another beside the key. The engine judges the sum when it is sent.
   */
  function amountHTML(d: DocketItem): string {
    const field = AMOUNT[d.action.type];
    if (!field) return "";
    const key = sumKey(d);
    const cents = amounts.get(key) ?? Number((d.action as Any)[field]);
    const label = d.action.type === "contracts/offerSettlement" ? "Settlement offered, in florins" : d.action.type === "banking/offerRescue" ? "The rescue's sum, in florins" : "Counter-claim, in florins";
    return `<span class="dl-amt dl-amt--case"><span>ƒ</span><input class="dl-in" inputmode="numeric" data-dl-amt="${esc(key)}" id="dlAmt-${esc(d.action.type.split("/")[1]!)}" value="${Math.round(cents / 100)}" aria-label="${esc(label)}"></span>`;
  }

  /** A Docket line with the sum the player wrote beside it (greyed with the engine's reason once it has judged it). */
  function withAmount(d: DocketItem, T: Table): DocketItem {
    if (!AMOUNT[d.action.type]) return d;
    const key = sumKey(d);
    const cents = amounts.get(key);
    const why = cents === undefined ? undefined : verdicts.get(`${key}:${cents}`);
    return caseLineWithSum(d, cents, why ? T.words(why) : why);
  }

  /** The player wrote a sum: the key beside it takes it, and the engine's dry run greys it (with its reason) or not. */
  function amountTyped(inp: HTMLInputElement): void {
    const key = inp.dataset.dlAmt!;
    const t = inp.value.trim();
    const n = Math.round(Number(t));
    if (t === "" || !Number.isFinite(n) || n < 0) amounts.delete(key);
    else amounts.set(key, n * 100);
    rekey(inp, key);
  }
  function rekey(inp: HTMLInputElement, key: string): void {
    const v = view();
    const btn = inp.closest(".dl-amt")?.nextElementSibling as HTMLElement | null;
    if (!v || !btn || btn.dataset.dlLine === undefined) return;
    const type = key.slice(0, key.lastIndexOf(":"));
    const base = v.docket.find((d) => AMOUNT[d.action.type] && sumKey(d) === key);
    if (!base) return;
    const T = tableOf(v);
    const d = withAmount(base, T);
    lines.list[Number(btn.dataset.dlLine)] = d;
    if (d.available === false) {
      btn.setAttribute("aria-disabled", "true");
      btn.setAttribute("data-tag-why", T.words(d.reason ?? "Not available now"));
    } else {
      btn.removeAttribute("aria-disabled");
      btn.removeAttribute("data-tag-why");
    }
    btn.setAttribute("data-tip", T.words(d.label));
    const field = AMOUNT[type]!;
    const cents = (d.action as Any)[field] as number;
    const vk = `${key}:${cents}`;
    if (d === base || verdicts.has(vk)) return;
    void ctx
      .check(d.action)
      .then((r) => {
        verdicts.set(vk, r && !r.ok ? r.message : "");
        if (amounts.get(key) === cents && inp.isConnected) rekey(inp, key);
      })
      .catch(() => undefined);
  }

  /** The Docket lines a letter is about, with the word for each key: a tender offer, a franchise tender, a strike. */
  function letterLines(v: SeatView, e: Any): Array<[DocketItem, string]> {
    const dk = v.docket;
    const A = (d: DocketItem) => d.action as Any;
    if (e?.type === "bourse/tenderOffer") {
      const VERB: Record<string, string> = { "bourse/tender": "Tender shares", "bourse/withdrawTender": "Hold: withdraw the tender", "bourse/injunction": "Seek an injunction", "bourse/inviteWhiteKnight": "Invite a white knight", "bourse/poisonPill": "Poison pill" };
      return dk
        .filter((d) => (A(d).offer === e.offer && VERB[d.action.type]) || (d.action.type === "bourse/poisonPill" && A(d).ticker === e.ticker))
        .map((d) => [d, d.action.type === "bourse/tender" ? `Tender ${A(d).qty} shares` : VERB[d.action.type]!] as [DocketItem, string]);
    }
    if (e?.type === "politics/tenderOpened")
      return dk.filter((d) => d.action.type === "politics/tenderBid" && A(d).utility === e.utility).map((d) => [d, d.label.replace(/^Tender for [^:]*: /, "Bid ")] as [DocketItem, string]);
    if (e?.type === "events/strikeStarted")
      return dk
        .filter((d) => (d.action.type === "events/concedeStrike" || d.action.type === "events/hireStrikebreakers") && A(d).ward === e.ward)
        .map((d) => [d, d.action.type === "events/concedeStrike" ? "Concede to the strikers" : "Hire strikebreakers"] as [DocketItem, string]);
    if (e?.type === "banking/shortfall" && e.seat !== v.seat)
      return dk
        .filter((d) => (d.action.type === "banking/offerRescue" && A(d).target === e.seat) || (d.action.type === "banking/withdrawRescue" && d.label.endsWith(" " + e.seat)))
        .map((d) => [d, d.action.type === "banking/offerRescue" ? "Offer a rescue" : "Withdraw your rescue"] as [DocketItem, string]);
    if (e?.type === "banking/rescueOffered") return rescueLetterLines(dk, String(e.offer));
    if (e?.type === "events/infirmaryAdmitted" && e.seat !== v.seat)
      return dk.filter((d) => d.action.type === "events/sendFlowers" && A(d).to === e.seat).map((d) => [d, "Send flowers"] as [DocketItem, string]);
    // rules edition 3: a Motion of No Confidence, answered on the letter (the stance in force has no key)
    if (e?.type === "politics/motionTabled" && (e.spec as Any)?.kind === "noConfidence") {
      const WORD: Record<string, string> = { "-1": "Oppose", "0": "Neutral", "1": "Support" };
      return dk
        .filter((d) => d.action.type === "politics/stance" && A(d).motion === e.motion)
        .sort((a, b) => Number(A(a).stance) - Number(A(b).stance))
        .map((d) => [d, WORD[String(A(d).stance)] ?? d.label] as [DocketItem, string]);
    }
    return [];
  }

  function postLetter(v: SeatView, i: PostItem): string {
    const T = tableOf(v);
    const e = i.event as Any;
    const facts = eventFacts(e, T);
    const contract = typeof e?.contract === "string" && contractOf(v, e.contract) ? e.contract : null;
    const kase = typeof e?.case === "string" && casesFor(v).some((k) => k.id === e.case) ? (e.case as string) : null;
    const kind = (ENVELOPE[i.kind] ? i.kind : "notice") as Env["kind"];
    return `<article class="ll-paper dl-letter" data-surface="paper" aria-labelledby="dlRdT">${closeKnob}
      ${head(kind, esc(T.words(i.title)), esc(ENVELOPE[kind]!.k), `No. ${i.n}<br>${esc(quarterName(i.quarter))} · turn ${i.turn}`)}
      <div class="dl-body ll-scroll">${facts.length ? `<ul class="ll-leaders">${facts.map(([a, b]) => `<li><span>${esc(a)}</span><i class="ll-dots"></i><span>${esc(b)}</span></li>`).join("")}</ul>` : `<p class="dl-lead">${esc(T.words(i.title))}.</p>`}
        ${contract || kase ? `<div class="dl-lines">${kase ? `<button class="ll-btn ll-btn--sm" type="button" data-dl-goto="k:${esc(kase)}">The case, ${esc(kase)}</button>` : ""}${contract ? `<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-dl-goto="c:${esc(contract)}">The contract, ${esc(contract)}</button>` : ""}</div>` : ""}
        ${(() => {
          const ls = letterLines(v, e);
          const T = tableOf(v);
          // a rescue offered to you: its terms, as the Docket states them, above the key
          const acc = ls.find(([d]) => d.action.type === "banking/acceptRescue")?.[0];
          const pv = acc ? `<div class="ll-preview${acc.available === false ? " is-refused" : ""}">${esc(T.words(acc.label))}: ${esc(T.words(acc.available === false ? acc.reason ?? "" : acc.hint ?? ""))}.</div>` : "";
          return ls.length ? `${pv}<div class="dl-lines">${ls.map(([d0, verb]) => { const d = withAmount(d0, T); return amountHTML(d) + lines.btn(d, verb, " ll-btn--secondary"); }).join("")}</div>` : "";
        })()}
        <div class="dl-foot"><span>Filed ${esc(quarterName(i.quarter))}, turn ${i.turn}</span><span>${i.read ? "Read" : "New"}</span></div></div></article>`;
  }

  /** A crisis card as a letter (edition 3): its facts, its answers beside their terms, its deadline, its closing key. */
  function crisisLetter(v: SeatView, c: CrisisView): string {
    const T = tableOf(v);
    const L = lines;
    const rows = letterRowsHTML(c, (a, n) => L.btn(letterLine(a), a.key, n ? " ll-btn--secondary" : ""));
    const due = c.deadline ? `<p class="cx-at"><b>${esc(c.deadline)}.</b>${c.atDeadline ? ` ${esc(c.atDeadline)}` : ""}</p>` : c.atDeadline ? `<p class="cx-at">${esc(c.atDeadline)}</p>` : "";
    return `<article class="ll-paper dl-letter" data-surface="paper" aria-labelledby="dlRdT">${closeKnob}
      ${head("crisis", esc(c.title), esc(c.eyebrow), `${esc(quarterName(stateOf(v).clock.quarter))}`)}
      <div class="dl-body ll-scroll">${c.facts.map((f) => `<p class="dl-lead">${esc(T.words(f))}</p>`).join("")}
        ${rows}${due}
        <div class="dl-lines"><button class="ll-sec ll-sec--m" type="button" id="dlLetRun" data-cx="${esc(c.id)}"><span class="ll-sec__t">${esc(c.close)}</span></button></div>
        <p class="dl-err" role="alert">${esc(note)}</p>
        <div class="dl-foot"><span>City Hall</span><span>${esc(quarterName(stateOf(v).clock.quarter))}</span></div></div></article>`;
  }

  function renderReader() {
    const v = view();
    if (!v || !reading) return;
    lines = new Lines(tableOf(v));
    const [kind, id] = [reading.slice(0, 1), reading.slice(2)];
    let html = "";
    if (kind === "c") {
      const c = contractOf(v, id);
      html = c ? contractLetter(v, c) : "";
    } else if (kind === "k") {
      const k = casesFor(v).find((x) => x.id === id);
      html = k ? caseLetter(v, k) : "";
    } else if (kind === "x") {
      const c = postCards(v, boardCards).find((x) => x.id === id);
      html = c ? crisisLetter(v, c) : "";
    } else {
      const it = postItems(v).find((x) => String(x.n) === id);
      html = it ? postLetter(v, it) : "";
    }
    if (!html) {
      closeReader();
      return;
    }
    const fid = document.activeElement && reader.contains(document.activeElement) ? document.activeElement.id : null;
    reader.innerHTML = html;
    hydrate(reader);
    pressAll(reader);
    wireHold();
    repaintPortraits(reader, 60);
    if (fid) document.getElementById(fid)?.focus({ preventScroll: true });
  }

  function wireHold() {
    const b = $<HTMLElement>("[data-dl-hold]", reader);
    const S = LL()?.stamps;
    if (!b || !S?.hold) return;
    let done = false;
    S.hold(b, {
      onComplete: () => {
        if (done) return;
        done = true;
        b.classList.add("is-strike");
        const d = lines.at(Number(b.dataset.dlHold));
        if (d) void act(d, b, { text: "ACCEPTED", color: "green" });
      },
    });
  }

  // ------------------------------------------------------------------ acting, in place
  const STAMP: Record<string, { text: string; color: string; sub?: string }> = {
    "contracts/sign": { text: "ACCEPTED", color: "green" },
    "contracts/reject": { text: "VOID", color: "black", sub: "DECLINED BY YOU" },
    "contracts/withdraw": { text: "WITHDRAWN", color: "black" },
    "contracts/perform": { text: "PAID", color: "green" },
    "contracts/repayLoan": { text: "REPAID", color: "green" },
    "contracts/goToPapers": { text: "PRINTED", color: "red" },
    // edition 3: a crisis card's answers
    "events/concedeStrike": { text: "CONCEDED", color: "black" },
    "events/hireStrikebreakers": { text: "FILED", color: "green" },
    "politics/adopt": { text: "ADOPTED", color: "green" },
    "politics/stance": { text: "DECLARED", color: "green" },
    "politics/lever": { text: "FILED", color: "green" },
    "politics/table": { text: "TABLED", color: "green" },
  };
  async function act(d: DocketItem, btn: HTMLElement | null, stamp?: { text: string; color: string }) {
    const v = view();
    if (!v || busy) return;
    const T = tableOf(v);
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
    btn?.classList.add("is-busy");
    let r;
    try {
      r = await ctx.propose(d.action);
    } catch (e) {
      r = { ok: false as const, code: "ERROR", message: e instanceof Error ? e.message : String(e) };
    } finally {
      btn?.classList.remove("is-busy");
    }
    if (!r.ok) {
      busy = false;
      note = T.words(r.message);
      sfx("denied");
      renderReader();
      return;
    }
    if (AMOUNT[d.action.type]) amounts.delete(sumKey(d));
    const s = stamp ?? STAMP[d.action.type];
    const pos = btn && reader.contains(btn) ? { x: Math.min(820, btn.offsetLeft + 60), y: Math.max(140, btn.offsetTop - 30) } : { x: 640, y: 200 };
    await ctx.queue.idle();
    if (readerOpen) renderReader();
    const sheet = $(".dl-letter", reader);
    if (s && sheet) stampOn(sheet, { text: s.text, sub: (s as { sub?: string }).sub ?? `BY YOU · ${quarterName(stateOf(view() ?? v).clock.quarter).toUpperCase()}`, color: s.color, at: pos });
    await sleep(reduced() ? 150 : 850);
    busy = false; // the stamp stays on the letter until the next view redraws it
    if (isOpen) renderDrawer();
  }

  // ------------------------------------------------------------------ events
  drawer.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-env]");
    if (b) openLetter(b.dataset.env!);
  });
  drawer.addEventListener("ll-commit", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#dlPostClose")) close();
  });
  drawer.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("#dlPull")) close();
  });
  reader.addEventListener("ll-commit", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest("#dlRdClose")) return closeReader();
    if (t.closest("#dlCounter")) return counter();
    const lr = t.closest<HTMLElement>("#dlLetRun");
    if (lr) {
      // "Let it run": the card leaves "Needs your answer" (it stays in the file while the crisis lasts); "Close" only closes
      if (lr.textContent?.trim() === "Let it run" && lr.dataset.cx) letRun.add(lr.dataset.cx);
      closeReader();
      if (isOpen) renderDrawer();
      return;
    }
    const go = t.closest<HTMLElement>("[data-dl-goto]");
    if (go) return openLetter(go.dataset.dlGoto!);
    const ln = t.closest<HTMLElement>("[data-dl-line]");
    if (ln) {
      const d = lines.at(Number(ln.dataset.dlLine));
      if (d) void act(d, ln);
    }
  });
  reader.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t?.dataset?.dlAmt) amountTyped(t);
  });
  // digits typed into a sum stay in it (the board's keys are not pressed by them)
  reader.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t?.dataset?.dlAmt !== undefined && e.key !== "Escape") e.stopPropagation();
  });
  reader.addEventListener("ll-refuse", (e) => {
    sfx("denied");
    try {
      LL()?.tag?.show?.(e.target as HTMLElement, true);
    } catch {
      /* no tag */
    }
  });

  function counter() {
    const id = reading?.startsWith("c:") ? reading.slice(2) : null;
    if (!id) return;
    sfx("paper");
    ctx.open("deals", { counter: id, parent: reader, opener: $("#dlCounter", reader) });
  }

  // keys while the Post is the top panel: [ and ] step through the letters
  addEventListener(
    "keydown",
    (e) => {
      if (!isOpen || e.metaKey || e.ctrlKey || e.altKey) return;
      const top = ctx.desk?.top() as { el?: HTMLElement } | null;
      if (!top || (top.el !== drawer && top.el !== reader)) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT")) return;
      if (e.key !== "[" && e.key !== "]") return;
      e.preventDefault();
      const ids = $$<HTMLElement>("[data-env]", drawer).map((b) => b.dataset.env!);
      if (!ids.length) return;
      const i = reading ? ids.indexOf(reading) : -1;
      const j = i < 0 ? (e.key === "]" ? 0 : ids.length - 1) : (i + (e.key === "]" ? 1 : -1) + ids.length) % ids.length;
      openLetter(ids[j]!);
    },
    true,
  );

  // a letter arriving while the drawer is open drops in with the tube's sound
  ctx.animators.on("contracts/proposed", (ev) => {
    const e = ev as unknown as { contract: string; proposer: SeatId; parties: SeatId[] };
    const me = ctx.seat;
    if (!me || e.proposer === me || !e.parties.includes(me)) return;
    newIds.add(`c:${e.contract}`);
    if (isOpen && !pha("tube")) sfx("whoosh");
  });

  function markRead(v: SeatView | null, upTo?: number) {
    const items = v?.post?.items ?? [];
    const last = upTo ?? items[items.length - 1]?.n;
    if (last && (v?.post?.unread ?? 0) > 0) void ctx.source.markRead(last).catch(() => undefined);
  }

  function openLetter(id: string) {
    const v = view();
    if (!v) return;
    reading = id;
    note = "";
    renderReader();
    if (!reading) return;
    $$<HTMLElement>("[data-env]", drawer).forEach((b) => b.toggleAttribute("aria-current", b.dataset.env === id));
    sfx("paper");
    if (id.startsWith("p:")) markRead(v, Number(id.slice(2)));
    if (id.startsWith("x:")) readCx.add(id.slice(2));
    if (!readerOpen) {
      readerOpen = true;
      reader.hidden = false;
      ctx.desk?.open(reader, {
        kind: "letter",
        parent: drawer,
        opener: $(`[data-env="${CSS.escape(id)}"]`, drawer),
        onClose: () => {
          readerOpen = false;
          reading = null;
          $$<HTMLElement>("[data-env]", drawer).forEach((b) => b.removeAttribute("aria-current"));
        },
      });
    }
    repaintPortraits(reader);
  }
  function closeReader() {
    if (readerOpen) ctx.desk?.close(reader, { reason: "x" });
  }

  function open(arg?: unknown) {
    const a = (arg ?? {}) as { opener?: HTMLElement | null; letter?: string };
    const v = view();
    if (!v) return;
    if (!isOpen) {
      renderDrawer();
      isOpen = true;
      drawer.hidden = false;
      const top = ctx.desk?.top() as { el?: HTMLElement } | null;
      ctx.desk?.open(drawer, {
        kind: "drawer",
        opener: a.opener ?? null,
        ...(top?.el && top.el !== drawer ? { parent: top.el } : {}),
        onClose: () => {
          isOpen = false;
          a.opener?.setAttribute("aria-expanded", "false");
        },
      });
      a.opener?.setAttribute("aria-expanded", "true");
      markRead(v);
    }
    if (a.letter) openLetter(a.letter);
  }
  function close() {
    if (isOpen) ctx.desk?.close(drawer, { reason: "x" });
  }

  return {
    onView(v: SeatView) {
      // which envelopes are new since the last view (they drop in)
      const ids = new Set([...envelopesIds(v)]);
      for (const id of ids) if (!seen.has(id) && seen.size) newIds.add(id);
      seen = ids;
      if (isOpen) renderDrawer();
      if (readerOpen && !busy) refreshReader();
    },
    open,
    close,
    isOpen: () => isOpen,
    debug: () => ({ reading, envelopes: view() ? envelopes(view()!) : null, lines: lines.list.map((d) => ({ type: d.action.type, label: d.label, available: d.available !== false, reason: d.reason ?? null })) }),
    openLetter,
    act: (k: number) => {
      const d = lines.at(k);
      return d ? act(d, null) : Promise.resolve();
    },
  };

  /** Re-draw the open letter, but never under a held stamp (other players' actions bring views at any moment). */
  function refreshReader(): void {
    clearTimeout(readerLater);
    if (reader.querySelector(".is-holding, .is-armed, .is-strike, .is-return")) {
      readerLater = setTimeout(() => readerOpen && !busy && refreshReader(), 250);
      return;
    }
    renderReader();
  }

  function envelopesIds(v: SeatView): string[] {
    const g = envelopes(v);
    return [...g.need, ...g.waiting, ...g.force, ...g.court].map((e) => e.id);
  }
}

registerScreen({
  id: "letters",
  title: "The Post (letters, offers, contracts in force)",
  order: 460,
  init(ctx) {
    if (!ctx.desk) return {};
    try {
      const post = createPost(ctx);
      (window as unknown as { __letters?: unknown }).__letters = post;
      return post;
    } catch (e) {
      console.error("[letters] failed to start", e);
      return {};
    }
  },
});
