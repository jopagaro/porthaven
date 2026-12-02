/**
 * The deal sheet (docs/ui/post-deals.html's Notary sheet and docs/ui/book-deals.html's composer, made real): both
 * parties' holdings side by side, the deal in the middle. Drag (or press) a holding across to put it on the table:
 * from your side to give it, from theirs to ask for it. Terms beyond what changes hands on signing are added as
 * clauses the contracts module runs: a later payment, a rent share or waiver, a loan, a restriction, a vote.
 *
 * It opens over whatever the player is looking at (the board, the Book, a letter), pre-filled from where it was
 * opened, and the result comes back on the sheet: SENT, or the engine's refusal in its own words.
 *
 * The typewriter (typewriter.ts) sits at the top of the middle column: the player types the deal in plain words, the
 * Notary drafts it onto this same sheet, and the player changes it and sends it as usual. Nothing is sent by it.
 *
 * THE CLIENT NEVER COMPUTES A RULE: the fee, the gift tax and every objection are the engine's own functions on the
 * view's state (draft.ts); the engine judges the proposal again when it arrives.
 */
import { BOARD, WARDS, type Action, type SeatId } from "@lien/engine";
import { MAX_CONTRACT_TERM_QUARTERS } from "@lien/engine/src/modules/contracts/validate";
import { isMultiplayer } from "@lien/engine/src/core/config";
import { mayoralty } from "@lien/engine/src/core/edition";
import { annuityPaymentExact } from "@lien/engine/src/finance/finance";
import { USURY_CAP_BP } from "@lien/engine/src/modules/banking/constants";
import type { ScreenContext } from "../../game/screens";
import type { SeatView } from "../../source/types";
import { CLOSE, por, SWAP, swatch, wardAttr, XSVG } from "./art";
import { blankSheet, isEmpty, preview, sheetFrom, sheetFromDraft, type Item, type Pledge, type Sheet, type Term, type TermKind } from "./draft";
import { NOTARY_TEXT_MAX, notaryFor, type NotaryClient } from "./notary";
import { blankTw, draftOutcome, draftWhy, opinionBox, stripHTML, type TwState } from "./typewriter";
import { $, $$, hydrate, LL, pha, pressAll, reduced, repaintPortraits, sfx, sleep, stampOn } from "./kitx";
import { actionText, cashBand, contractOf, esc, fl, holdingsOf, levelName, quarterName, ROMAN, sqName, stateOf, tableOf, triggerText, wardName, type Any, type Holdings, type Table } from "./model";

/** What other screens may pass: ctx.open("deals", arg). */
export interface DealsArg {
  /** The counterparty (default: the first rival at the table). */
  to?: SeatId | null;
  /** Items to lay on the table at once. */
  give?: Item[];
  get?: Item[];
  /** A deed the sheet was opened about: it goes on the side of whoever holds it. */
  square?: number | null;
  /** Counter this offer: the sheet opens with its terms; sending declines it first. */
  counter?: string | null;
  opener?: HTMLElement | null;
  /** The panel to open over (default: whatever panel is on top). */
  parent?: HTMLElement | null;
}

const TERM_NAME: Record<TermKind, string> = {
  pay: "A later payment",
  rent_share: "A rent share",
  rent_waiver: "A rent waiver",
  loan: "A loan",
  restrict: "A restriction",
  vote_with: "A vote",
  raw: "A clause",
};
const ADD_LABEL: Record<string, string> = { pay: "+ Later payment", rent_share: "+ Rent share", rent_waiver: "+ Rent waiver", loan: "+ Loan", restrict: "+ Restriction", vote_with: "+ Vote" };
const ADDABLE: TermKind[] = ["pay", "rent_share", "rent_waiver", "loan", "restrict", "vote_with"];

export interface Composer {
  open(arg?: DealsArg): void;
  close(reason?: string): void;
  isOpen(): boolean;
  onView(v: SeatView): void;
  /** For scripted checks: the sheet and its preview. */
  debug(): unknown;
}

export function createComposer(ctx: ScreenContext): Composer {
  const el = document.createElement("section");
  el.className = "dl-root dl-sheet";
  el.id = "dlSheet";
  el.setAttribute("data-ll-panel", "");
  el.setAttribute("aria-labelledby", "dlT");
  el.hidden = true;
  ctx.mount.appendChild(el);

  let sh: Sheet | null = null;
  let open = false;
  let busy = false;
  let fresh: string | null = null; // the chip that just landed (its drop animation)
  let err = "";
  let refused: { key: string; why: string } | null = null;
  // the typewriter: its strip, the Notary it asks (chosen at each open), and a counter that drops stale answers
  let tw: TwState = blankTw();
  let nc: NotaryClient | null = null;
  let twGen = 0;
  const refusalKey = (v: SeatView, draft: unknown) => `${v.version}|${JSON.stringify(draft)}`;

  const view = () => ctx.view();
  const T = (): Table => tableOf(view()!);

  // ------------------------------------------------------------------ building the sheet
  function holds(v: SeatView, seat: SeatId): Holdings {
    return holdingsOf(v, seat);
  }
  function itemIn(list: Item[], it: Item): boolean {
    return list.some(
      (x) =>
        x.k === it.k &&
        (x.k === "cash" ||
          (x.k === "deed" && it.k === "deed" && x.sq === it.sq) ||
          (x.k === "shares" && it.k === "shares" && x.ticker === it.ticker) ||
          (x.k === "bonds" && it.k === "bonds" && x.bond === it.bond) ||
          (x.k === "note" && it.k === "note" && x.position === it.position)),
    );
  }

  function start(arg: DealsArg): Sheet | null {
    const v = view();
    const me = v?.seat as SeatId | null;
    if (!v || !me) return null;
    const t = tableOf(v);
    if (arg.counter) {
      const c = contractOf(v, arg.counter);
      if (c) return sheetFrom(c, me);
    }
    const sq = typeof arg.square === "number" ? arg.square : null;
    const owner = sq !== null ? (stateOf(v).lots[sq]?.owner as SeatId | null) : null;
    const other = (arg.to && arg.to !== me ? arg.to : owner && owner !== me ? owner : t.others()[0]?.id) as SeatId | undefined;
    if (!other) return null;
    const s = blankSheet(me, other);
    if (arg.give) s.give.push(...arg.give);
    if (arg.get) s.get.push(...arg.get);
    if (sq !== null && owner === other && !itemIn(s.get, { k: "deed", sq })) s.get.push({ k: "deed", sq });
    if (sq !== null && owner === me && !itemIn(s.give, { k: "deed", sq })) s.give.push({ k: "deed", sq });
    return s;
  }

  // ------------------------------------------------------------------ markup
  const deedSub = (d: Holdings["deeds"][number]) =>
    d.kind === "street" ? `${esc(wardName(d.ward))} · ${esc(levelName(d.level))}${d.mortgaged ? " · mortgaged" : ""}` : d.kind === "tram" ? "Tram line" : "Utility";

  function pfHTML(v: SeatView, side: "give" | "get"): string {
    const t = tableOf(v);
    const seat = side === "give" ? sh!.me : sh!.other;
    const H = holds(v, seat);
    const list = side === "give" ? sh!.give : sh!.get;
    const mine = side === "give";
    const pledged = (a: Any) => sh!.pledges.some((p) => p.party === seat && JSON.stringify(p.asset) === JSON.stringify(a));
    const item = (attrs: string, ic: string, t1: string, sub: string, val: string, opts: { in?: boolean; off?: string | null; pledge?: string | null; ward?: string } = {}) =>
      `<div class="dl-item${opts.in ? " is-in" : ""}${opts.off ? " is-off" : ""}" role="button" tabindex="${opts.in ? -1 : 0}" ${opts.ward ?? ""} data-add="${side}" ${attrs}
          aria-label="${esc(`${t1}: ${mine ? "give it" : "ask for it"}`)}"${opts.off ? ` aria-disabled="true" data-tag-why="${esc(t.words(opts.off))}"` : ""}>
        ${ic}<span class="dl-item__t"><b>${esc(t1)}</b><small>${opts.off ? esc(t.words(opts.off)) : sub}</small></span><span class="dl-item__v">${val}</span>
        ${opts.pledge ? `<button type="button" class="dl-pledge" data-pledge='${esc(opts.pledge)}' data-party="${seat}" data-sound="none" data-tip="Pledge as security" data-tip-d="Escrowed at signing (registered contracts only).">Pledge</button>` : ""}</div>`;
    const parts: string[] = [];
    const cashIn = list.some((x) => x.k === "cash");
    parts.push(item(`data-kind="cash"`, `<span class="dl-coin">ƒ</span>`, "Cash", mine ? "in hand" : "a range", mine ? fl(H.cash) : esc(cashBand(H.cash)), { in: cashIn }));
    parts.push(`<div class="dl-pf__k">Deeds</div>`);
    if (!H.deeds.length) parts.push(`<p class="dl-pf__none">No deeds.</p>`);
    for (const d of H.deeds) {
      const inDeal = list.some((x) => x.k === "deed" && x.sq === d.sq);
      const asset = { kind: "deed", square: d.sq };
      parts.push(
        item(`data-kind="deed" data-sq="${d.sq}"`, swatch(d.sq), d.name, deedSub(d), `${fl(d.price)}<small>list</small>`, {
          in: inDeal || pledged(asset),
          off: d.off,
          pledge: JSON.stringify(asset),
          ward: wardAttr(d.sq),
        }),
      );
    }
    if (H.shares.length) parts.push(`<div class="dl-pf__k">Shares</div>`);
    for (const s of H.shares) {
      const inDeal = list.some((x) => x.k === "shares" && x.ticker === s.ticker);
      parts.push(
        item(`data-kind="shares" data-ticker="${esc(s.ticker)}"`, `<span class="dl-share">${esc(s.ticker)}</span>`, `${s.qty} ${s.ticker}`, `${esc(s.name)}${s.free < s.qty ? ` · ${s.free} free` : ""}`, "", {
          in: inDeal,
          off: s.free <= 0 ? `${s.ticker}: none free` : null,
          pledge: JSON.stringify({ kind: "shares", ticker: s.ticker, qty: s.free }),
        }),
      );
    }
    // edition 3 sells bonds and loan notes on at the Notary; before it a bond is security only
    const e3 = mayoralty(stateOf(v).config);
    if (H.bonds.length) parts.push(`<div class="dl-pf__k">${e3 ? "Bonds" : "Bonds · security only"}</div>`);
    for (const b of H.bonds) {
      const asset = { kind: "bonds", bond: b.bond, units: b.free };
      parts.push(
        item(`data-kind="bonds" data-bond="${esc(b.bond)}"`, `<span class="dl-bond">B</span>`, `${b.units} × ${b.bond}`, `${fl(b.faceCents)} face · ${b.couponBp / 100}% · matures ${esc(quarterName(b.maturityQuarter))}`, "", {
          in: pledged(asset) || list.some((x) => x.k === "bonds" && x.bond === b.bond),
          off: b.free <= 0 ? `${b.bond}: none free` : null,
          pledge: JSON.stringify(asset),
        }),
      );
    }
    if (e3 && H.notes.length) parts.push(`<div class="dl-pf__k">Loan notes</div>`);
    for (const n of e3 ? H.notes : []) {
      parts.push(
        item(`data-kind="note" data-pos="${esc(n.position)}"`, `<span class="dl-bond">N</span>`, `Note ${n.position}`, `owed by ${esc(t.who(n.debtor, true))}`, `${fl(n.owed)}<small>owed</small>`, {
          in: list.some((x) => x.k === "note" && x.position === n.position),
        }),
      );
    }
    const p = t.of(seat);
    return `<div class="dl-pf dl-pf--${mine ? "mine" : "theirs"}" data-side="${side}">
      <div class="dl-pf__hd">${mine ? "" : por(p?.portrait ?? "", "dl-por", 36)}<h3>${mine ? "You hold" : esc(p?.name ?? "")}</h3><small>${mine ? fl(H.cash) : esc(cashBand(H.cash))}</small></div>
      <div class="dl-pf__list ll-scroll">${parts.join("")}</div></div>`;
  }

  function chipHTML(it: Item, side: "give" | "get", k: number, v: SeatView): string {
    const key = `${side}:${k}`;
    const x = `<button type="button" class="dl-x" data-rm="${key}" aria-label="Take it off the table" data-sound="none">${XSVG}</button>`;
    const cls = `dl-chip${fresh === key ? " is-new" : ""}`;
    if (it.k === "cash")
      return `<div class="${cls}" data-row="${key}"><span class="dl-coin">ƒ</span><span class="dl-chip__t"><b>Cash</b><small>${side === "give" ? "you pay" : "they pay"}</small></span>
        <span class="dl-amt"><button type="button" class="dl-step" data-step="${key}:-10" aria-label="Ten florins less" data-sound="none">−</button><input class="dl-in" inputmode="numeric" data-amt="${key}" value="${Math.round(it.cents / 100)}" aria-label="Amount in florins"><button type="button" class="dl-step" data-step="${key}:10" aria-label="Ten florins more" data-sound="none">+</button></span>${x}</div>`;
    if (it.k === "deed") {
      const lot = stateOf(v).lots[it.sq];
      const b = BOARD[it.sq] as { price?: number; kind: string } | undefined;
      const sub = b?.kind === "street" ? `${levelName(lot?.level ?? 0)}${lot?.mortgaged ? " · mortgaged" : ""}` : b?.kind === "tram" ? "Tram line" : "Utility";
      return `<div class="${cls}" data-row="${key}" ${wardAttr(it.sq)}>${swatch(it.sq)}<span class="dl-chip__t"><b>${esc(sqName(it.sq))}</b><small>${esc(sub)}</small></span><span class="dl-chip__v">${fl(b?.price ?? 0)}<small class="dl-soft" style="display:block;font-size:14px">list</small></span>${x}</div>`;
    }
    if (it.k === "bonds")
      return `<div class="${cls}" data-row="${key}"><span class="dl-bond">B</span><span class="dl-chip__t"><b>${esc(it.bond)} bonds</b>
        <span class="dl-sub">paid at ƒ<input class="dl-in" inputmode="numeric" data-price="${key}" value="${(it.price / 100).toFixed(2).replace(/\.00$/, "")}" aria-label="Price per bond in florins"> a bond</span></span>
      <span class="dl-amt"><button type="button" class="dl-step" data-step="${key}:-1" aria-label="One bond less" data-sound="none">−</button><input class="dl-in dl-qty" inputmode="numeric" data-qty="${key}" value="${it.units}" aria-label="Number of bonds"><button type="button" class="dl-step" data-step="${key}:1" aria-label="One bond more" data-sound="none">+</button></span>${x}</div>`;
    if (it.k === "note")
      return `<div class="${cls}" data-row="${key}"><span class="dl-bond">N</span><span class="dl-chip__t"><b>Note ${esc(it.position)}</b>
        <span class="dl-sub">paid ƒ<input class="dl-in" inputmode="numeric" data-price="${key}" value="${(it.price / 100).toFixed(2).replace(/\.00$/, "")}" aria-label="Price for the note in florins"></span></span><span></span>${x}</div>`;
    return `<div class="${cls}" data-row="${key}"><span class="dl-share">${esc(it.ticker)}</span><span class="dl-chip__t"><b>${esc(it.ticker)} shares</b>
        <span class="dl-sub">paid at ƒ<input class="dl-in" inputmode="numeric" data-price="${key}" value="${it.price ? (it.price / 100).toFixed(2).replace(/\.00$/, "") : "0"}" aria-label="Price per share in florins"> a share</span></span>
      <span class="dl-amt"><button type="button" class="dl-step" data-step="${key}:-1" aria-label="One share less" data-sound="none">−</button><input class="dl-in dl-qty" inputmode="numeric" data-qty="${key}" value="${it.qty}" aria-label="Number of shares"><button type="button" class="dl-step" data-step="${key}:1" aria-label="One share more" data-sound="none">+</button></span>${x}</div>`;
  }

  function trayHTML(side: "give" | "get", v: SeatView): string {
    const t = tableOf(v);
    const list = side === "give" ? sh!.give : sh!.get;
    const k = side === "give" ? "You give" : `${esc(t.name(sh!.other))} gives`;
    const hint = side === "give" ? "Drag from your side to give it." : "Drag from their side to ask for it.";
    return `<div class="dl-tray" data-side="${side}" aria-label="${k}"><div class="dl-tray__k"><span>${k}</span><span>on signing</span></div>
      ${list.length ? `<div class="dl-tray__list ll-scroll">${list.map((it, i) => chipHTML(it, side, i, v)).join("")}</div>` : `<div class="dl-tray__hint">${hint}</div>`}</div>`;
  }

  const quarters = (v: SeatView) => {
    const q = stateOf(v).clock.quarter;
    return Array.from({ length: MAX_CONTRACT_TERM_QUARTERS + 1 }, (_, i) => q + i);
  };
  const qOpts = (v: SeatView, sel: number) => quarters(v).map((n) => `<option value="${n}"${n === sel ? " selected" : ""}>${esc(quarterName(n))}</option>`).join("");
  const partyOpts = (t: Table, sel: SeatId) => [sh!.me, sh!.other].map((id) => `<option value="${id}"${id === sel ? " selected" : ""}>${esc(t.who(id))}</option>`).join("");
  const deedOpts = (v: SeatView, owner: SeatId, sel: number) => {
    const ds = holds(v, owner).deeds;
    if (!ds.length) return `<option value="">no deeds</option>`;
    return ds.map((d) => `<option value="${d.sq}"${d.sq === sel ? " selected" : ""}>${esc(d.name)}</option>`).join("");
  };
  const sel = (key: string, field: string, opts: string, label: string) => `<select class="dl-sel" data-term="${key}" data-f="${field}" aria-label="${esc(label)}">${opts}</select>`;
  const num = (key: string, field: string, value: string, label: string, short = false) =>
    `<input class="dl-in${short ? " is-short" : ""}" inputmode="decimal" data-term="${key}" data-f="${field}" value="${esc(value)}" aria-label="${esc(label)}">`;

  /** Edition 3 at a table of several people: rent waivers and no-bid clauses are refused (the engine's rule), so the sheet does not offer them. */
  const refusedAtTable = (v: SeatView) => {
    const c = stateOf(v).config;
    return mayoralty(c) && isMultiplayer(c.seats);
  };

  function termHTML(tm: Term, i: number, v: SeatView): string {
    const t = tableOf(v);
    const key = String(i);
    const other = (id: SeatId) => (id === sh!.me ? sh!.other : sh!.me);
    let row = "";
    switch (tm.k) {
      case "pay":
        row = `${sel(key, "from", partyOpts(t, tm.from), "Who pays")} <span>pay${tm.from === sh!.me ? "" : "s"} ${esc(t.who(other(tm.from), true))}</span> ƒ${num(key, "cents", String(tm.cents / 100), "Amount in florins")}
          ${sel(key, "when", `<option value="at"${tm.when === "at" ? " selected" : ""}>at the close of</option><option value="every"${tm.when === "every" ? " selected" : ""}>at each close from</option>`, "When")}
          ${sel(key, "n", qOpts(v, tm.n), "Quarter")}${tm.when === "every" ? ` <span>to</span> ${sel(key, "to_n", qOpts(v, tm.to_n), "Last quarter")}` : ""}`;
        break;
      case "rent_share":
        row = `${sel(key, "owner", partyOpts(t, tm.owner), "Owner")} <span>pass${tm.owner === sh!.me ? "" : "es"}</span> ${num(key, "bp", String(tm.bp / 100), "Share of the rent, per cent", true)}% <span>of the rent on</span> ${sel(key, "square", deedOpts(v, tm.owner, tm.square), "Deed")} <span>to ${esc(t.who(other(tm.owner), true))}</span>`;
        break;
      case "rent_waiver":
        row = `${sel(key, "owner", partyOpts(t, tm.owner), "Owner")} <span>waive${tm.owner === sh!.me ? "" : "s"} the rent ${esc(t.who(other(tm.owner), true))} would pay on</span> ${sel(key, "square", deedOpts(v, tm.owner, tm.square), "Deed")}`;
        break;
      case "loan": {
        // edition 3: every loan is repaid in equal quarterly instalments, at no more than 6% a quarter (the engine's rule)
        const e3 = mayoralty(stateOf(v).config);
        let pay = "";
        if (e3 && tm.principal > 0 && tm.term > 0) {
          try {
            pay = ` <span class="dl-soft">${tm.term} payment${tm.term === 1 ? "" : "s"} of ${esc(fl(Math.round(annuityPaymentExact(tm.principal, tm.rateBp, tm.term))))}, one at each quarter's close; no player charges more than ${(USURY_CAP_BP / 100).toFixed(2)}% a year.</span>`;
          } catch {
            pay = "";
          }
        }
        row = `${sel(key, "lender", partyOpts(t, tm.lender), "Lender")} <span>lend${tm.lender === sh!.me ? "" : "s"} ${esc(t.who(other(tm.lender), true))}</span> ƒ${num(key, "principal", String(tm.principal / 100), "Principal in florins")}
          <span>at</span> ${num(key, "rateBp", String(tm.rateBp / 100), "Rate, per cent a year", true)}% <span>a year over</span> ${num(key, "term", String(tm.term), "Term in quarters", true)} <span>quarters,</span>
          ${e3 ? `<span>in equal quarterly instalments.</span>${pay}` : sel(key, "schedule", ["annuity", "interest_only", "bullet"].map((s) => `<option value="${s}"${s === tm.schedule ? " selected" : ""}>${s.replace("_", "-")}</option>`).join(""), "Schedule")}`;
        break;
      }
      case "restrict": {
        const target = tm.on === "square" ? `sq:${tm.square}` : tm.on === "ward" ? `w:${tm.ward}` : `t:${tm.ticker}`;
        const tickers = Object.keys(stateOf(v).shares?.outstanding ?? {});
        const tOpts =
          `<optgroup label="Wards">${WARDS.map((w) => `<option value="w:${w.id}"${target === `w:${w.id}` ? " selected" : ""}>${esc(w.name)}</option>`).join("")}</optgroup>` +
          `<optgroup label="Deeds">${BOARD.filter((b) => "price" in b).map((b) => `<option value="sq:${b.index}"${target === `sq:${b.index}` ? " selected" : ""}>${esc(sqName(b.index))}</option>`).join("")}</optgroup>` +
          (tickers.length ? `<optgroup label="Shares">${tickers.map((x) => `<option value="t:${esc(x)}"${target === `t:${x}` ? " selected" : ""}>${esc(x)}</option>`).join("")}</optgroup>` : "");
        row = `${sel(key, "party", partyOpts(t, tm.party), "Who is bound")} <span>may not</span> ${sel(key, "what", [["no_build", "build on"], ["no_sell", "sell"], ["no_bid", "bid for"]].filter(([a]) => a !== "no_bid" || !refusedAtTable(v)).map(([a, b]) => `<option value="${a}"${a === tm.what ? " selected" : ""}>${b}</option>`).join(""), "What")} ${sel(key, "target", tOpts, "Where")}`;
        break;
      }
      case "vote_with":
        row = `${sel(key, "party", partyOpts(t, tm.party), "Who votes")} <span>vote${tm.party === sh!.me ? "" : "s"} as ${esc(t.who(other(tm.party), true))} does on every council motion</span>`;
        break;
      case "raw":
        row = `<span>${esc(triggerText(tm.clause.trigger, t))}: ${actionText(tm.clause.action, t)}.</span>`;
        break;
    }
    return `<div class="dl-term" data-row="term:${i}"><span class="dl-term__n">${ROMAN[i] ?? i + 1}.</span><div><div class="dl-term__k">${esc(TERM_NAME[tm.k])}</div><div class="dl-term__row">${row}</div></div>
      <button type="button" class="dl-x" data-rm="term:${i}" aria-label="Strike this term" data-sound="none">${XSVG}</button></div>`;
  }

  function termsHTML(v: SeatView): string {
    const t = tableOf(v);
    const sec = sh!.pledges.length
      ? `<div class="dl-sec" aria-label="Security">${sh!.pledges
          .map((p, i) => {
            const a = p.asset;
            const what = a.kind === "cash" ? fl(a.cents) : a.kind === "deed" ? sqName(a.square) : a.kind === "shares" ? `${a.qty} ${a.ticker}` : `${a.units} × ${a.bond}`;
            return `<span class="dl-sec__p">Security: ${esc(what)}, pledged by ${esc(t.who(p.party, true))}<button type="button" class="dl-x" data-rm="pledge:${i}" aria-label="Withdraw the pledge" data-sound="none">${XSVG}</button></span>`;
          })
          .join("")}</div>`
      : "";
    return `<div class="dl-terms"><div class="dl-terms__hd"><span class="ll-eyebrow">Further terms</span>${ADDABLE.filter((k) => k !== "rent_waiver" || !refusedAtTable(v)).map((k) => `<button type="button" class="ll-btn ll-btn--secondary ll-btn--sm" data-addterm="${k}" data-sound="none" data-tip="Add a term" data-tip-d="${esc(TERM_NAME[k])}">${esc(ADD_LABEL[k])}</button>`).join("")}</div>
      ${sh!.terms.length ? `<div class="dl-terms__list ll-scroll">${sh!.terms.map((tm, i) => termHTML(tm, i, v)).join("")}</div>` : `<p class="dl-terms__none">Nothing beyond what changes hands on signing.</p>`}${sec}</div>`;
  }

  function footHTML(v: SeatView): string {
    const q = stateOf(v).clock.quarter;
    const exp = `<option value=""${sh!.expiry === null ? " selected" : ""}>Open-ended</option>` + quarters(v).map((n) => `<option value="${n}"${n === sh!.expiry ? " selected" : ""}>Lapses at the close of ${esc(quarterName(n))}</option>`).join("");
    void q;
    return `<div class="dl-nt__ft">
      <div class="dl-reg"><div class="ll-regkeys" role="radiogroup" aria-label="Registered or a handshake" id="dlReg">
          <button type="button" role="radio" data-value="reg" aria-checked="${sh!.registered}">Registered</button><button type="button" role="radio" data-value="hand" aria-checked="${!sh!.registered}">Handshake</button></div>
        <div class="dl-reg__row"><select class="dl-sel" id="dlExpiry" aria-label="When the contract lapses">${exp}</select></div></div>
      <div class="ll-preview" id="dlPv" aria-live="polite"></div>
      <div class="dl-nt__btns"><button class="ll-btn" type="button" id="dlSend" data-sound="none">Send by tube</button><button class="ll-btn ll-btn--secondary" type="button" id="dlCancel">Cancel</button><p class="dl-err" role="alert" id="dlErr"></p></div></div>`;
  }

  function render() {
    const v = view();
    if (!v || !sh) return;
    const t = tableOf(v);
    const fid = document.activeElement && el.contains(document.activeElement) ? (document.activeElement as HTMLElement) : null;
    const caret = fid instanceof HTMLTextAreaElement ? [fid.selectionStart, fid.selectionEnd] : null;
    const fkey = fid ? fid.dataset.amt ?? fid.dataset.qty ?? fid.dataset.price ?? (fid.dataset.term ? `${fid.dataset.term}/${fid.dataset.f}` : fid.id) : null;
    const counter = sh.counter ? contractOf(v, sh.counter) : null;
    const others = t.others();
    const cps = others
      .map((p) => `<button class="dl-cp" type="button" role="radio" aria-checked="${p.id === sh!.other}" data-cp="${p.id}" style="--ink-c:${esc(p.ink)}">${por(p.portrait, "dl-por", 36)}<b>${esc(p.name)}</b></button>`)
      .join("");
    // the trays give way while a draft is shown, or while the notes box sits above terms already on the sheet
    el.classList.toggle("nt-drafted", tw.mode === "compact" || (tw.box !== null && sh.terms.length > 0));
    el.innerHTML = `<div class="dl-nt ll-paper" data-surface="paper">
      <button class="ll-ibtn ll-ibtn--s ll-ibtn--knob dl-nt__close" type="button" id="dlClose" aria-label="Put the sheet away" data-tag="Put the sheet away" data-tag-key="Esc">${CLOSE}</button>
      <header class="dl-nt__hd"><div><span class="ll-eyebrow">${counter ? `A counter-offer · to ${esc(t.name(counter.proposer))}’s “${esc(counter.draft.title || counter.id)}”` : "A deal · the Bureau of Deeds"}</span><h2 class="ll-d2" id="dlT">With ${esc(t.name(sh.other))}</h2></div>
        <div class="dl-cps" role="radiogroup" aria-label="Deal with">${cps}</div>
        <span class="ll-fileno">${esc(quarterName(stateOf(v).clock.quarter))}<br>Your cash ${fl(holds(v, sh.me).cash)}</span></header>
      <div class="dl-nt__grid">${pfHTML(v, "give")}
        <div class="dl-mid">${stripHTML(tw)}<div class="dl-trays">${trayHTML("give", v)}<div class="dl-mid__x">${SWAP}</div>${trayHTML("get", v)}</div>${termsHTML(v)}</div>
        ${pfHTML(v, "get")}</div>
      ${footHTML(v)}</div>`;
    hydrate(el);
    pressAll(el);
    wire();
    refresh();
    fresh = null;
    if (fkey) {
      const back = $$<HTMLElement>("input, select, button", el).find((x) => (x.dataset.amt ?? x.dataset.qty ?? x.dataset.price ?? (x.dataset.term ? `${x.dataset.term}/${x.dataset.f}` : x.id)) === fkey);
      back?.focus({ preventScroll: true });
      if (caret && back instanceof HTMLTextAreaElement) back.setSelectionRange(caret[0]!, caret[1]!);
    }
  }

  /** A row of the sheet in words ("term I (a loan)", "the cash", "Wharf Row"). */
  function rowName(row: string): string {
    const [kind, k] = row.split(":");
    const i = Number(k);
    if (kind === "term") return `term ${ROMAN[i] ?? i + 1} (${(TERM_NAME[sh!.terms[i]?.k ?? "raw"] ?? "a term").toLowerCase()})`;
    const it = (kind === "give" ? sh!.give : sh!.get)[i];
    if (!it) return "a line";
    return it.k === "cash" ? "the cash" : it.k === "deed" ? sqName(it.sq) : it.k === "bonds" ? `the ${it.bond} bonds` : it.k === "note" ? `note ${it.position}` : `the ${it.ticker} shares`;
  }

  /** The preview, the fee and the Send key, from the engine's judgement of the sheet as it stands. */
  function refresh() {
    const v = view();
    if (!v || !sh) return;
    const t = tableOf(v);
    const P = preview(v, sh, rowName);
    const pv = $("#dlPv", el)!;
    const send = $<HTMLButtonElement>("#dlSend", el)!;
    const words = (items: Item[]) =>
      items
        .map((it) =>
          it.k === "cash"
            ? fl(it.cents)
            : it.k === "deed"
              ? sqName(it.sq)
              : it.k === "bonds"
                ? `${it.units} × ${it.bond}${it.price ? ` at ${fl(it.price)} a bond` : ""}`
                : it.k === "note"
                  ? `note ${it.position}${it.price ? ` for ${fl(it.price)}` : ""}`
                  : `${it.qty} ${it.ticker}${it.price ? ` at ${fl(it.price)} a share` : ""}`,
        )
        .filter(Boolean);
    const give = words(sh.give);
    const get = words(sh.get);
    const bits: string[] = [];
    if (give.length || get.length) bits.push(`On signing: ${give.length ? `you hand over <b>${give.map(esc).join(", ")}</b>` : "you hand over nothing"}; ${get.length ? `you receive <b>${get.map(esc).join(", ")}</b>` : "you receive nothing"}.`);
    if (sh.registered) bits.push(P.fee !== null ? (P.fee > 0 ? `Registration fee <b>${fl(P.fee)}</b>, paid by you when it takes effect.` : "No registration fee.") : "Registered at the Bureau of Deeds.");
    else bits.push("A handshake: no fee. Nothing in it is automatic: each payment and transfer is made by its payer, on their own turn.");
    for (const g of P.giftTax) bits.push(`Gift tax at signing on ${g.row === "deal" ? "the deal" : esc(rowName(g.row))}: <b>${fl(g.cents)}</b>, paid by ${esc(t.who(g.payer, true))}.`);
    bits.push(`Unsigned, it lapses at the close of ${esc(quarterName(P.lapse))}.`);
    if (sh.counter) {
      const c = contractOf(v, sh.counter);
      if (c && c.status === "offered") bits.push(`Sending declines ${esc(t.name(c.proposer))}’s offer first.`);
    }
    if (P.issue) {
      pv.className = "ll-preview is-refused";
      pv.innerHTML = `<b>Not yet:</b> ${esc(P.issue.replace(/[.\s]+$/, ""))}.`;
    } else {
      pv.className = "ll-preview";
      pv.innerHTML = bits.join(" ");
    }
    // the engine refused this very sheet at this very moment of the game (on jury duty, say): Send stays greyed with the
    // engine's words until the sheet or the game changes, instead of offering a press it will refuse again
    const refusedNow = refused && refused.key === refusalKey(v, P.draft) ? refused.why : null;
    const off = P.issue ?? refusedNow ?? (busy ? "Sending…" : null);
    if (off) {
      send.setAttribute("aria-disabled", "true");
      send.dataset.tagWhy = off;
      send.classList.remove("is-ready");
    } else {
      send.removeAttribute("aria-disabled");
      delete send.dataset.tagWhy;
      send.classList.add("is-ready");
    }
    $("#dlErr", el)!.textContent = err;
  }

  // ------------------------------------------------------------------ editing
  function add(side: "give" | "get", it: Item) {
    const list = side === "give" ? sh!.give : sh!.get;
    if (itemIn(list, it)) return;
    list.push(it);
    const key = `${side}:${list.length - 1}`;
    fresh = key;
    err = "";
    sfx("paper");
    render();
    reveal(key);
  }

  /** A row just put on the sheet, scrolled into sight within its list (the trays and the clause list scroll). */
  function reveal(row: string) {
    const r = el.querySelector<HTMLElement>(`[data-row="${row}"]`);
    const box = r?.closest<HTMLElement>(".ll-scroll");
    if (!r || !box) return;
    // only the list itself scrolls (scrollIntoView would also move the stage)
    const a = r.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const k = b.height ? box.clientHeight / b.height : 1; // the stage is scaled: screen pixels → the list's own
    if (a.bottom > b.bottom) box.scrollTop += (a.bottom - b.bottom) * k + 4;
    else if (a.top < b.top) box.scrollTop -= (b.top - a.top) * k + 4;
  }

  function addFrom(elx: HTMLElement) {
    const v = view();
    if (!v || !sh || elx.classList.contains("is-in")) return;
    if (elx.getAttribute("aria-disabled") === "true") {
      sfx("denied");
      try {
        LL()?.tag?.show?.(elx, true);
      } catch {
        /* no tag */
      }
      return;
    }
    const side = elx.dataset.add as "give" | "get";
    const seat = side === "give" ? sh.me : sh.other;
    const kind = elx.dataset.kind;
    if (kind === "cash") add(side, { k: "cash", cents: 10000 });
    else if (kind === "deed") add(side, { k: "deed", sq: Number(elx.dataset.sq) });
    else if (kind === "shares") {
      const h = holds(v, seat).shares.find((s) => s.ticker === elx.dataset.ticker);
      add(side, { k: "shares", ticker: elx.dataset.ticker!, qty: Math.max(1, Math.min(h?.free ?? 1, 5)), price: 0 });
    } else if (kind === "bonds") {
      const b = holds(v, seat).bonds.find((x) => x.bond === elx.dataset.bond);
      // edition 3: on the table to be sold (at face, to start); before it, pledged as security (its Pledge key does that too)
      if (b && mayoralty(stateOf(v).config)) add(side, { k: "bonds", bond: b.bond, units: Math.max(1, b.free), price: b.faceCents });
      else if (b) pledge({ party: seat, asset: { kind: "bonds", bond: b.bond, units: b.free } });
    } else if (kind === "note") {
      const n = holds(v, seat).notes.find((x) => x.position === elx.dataset.pos);
      if (n) add(side, { k: "note", position: n.position, price: n.owed });
    }
  }

  function pledge(p: Pledge) {
    if (sh!.pledges.some((x) => x.party === p.party && JSON.stringify(x.asset) === JSON.stringify(p.asset))) return;
    sh!.pledges.push(p);
    sfx("paper");
    render();
  }

  function newTerm(k: TermKind): Term | null {
    const v = view()!;
    const q = stateOf(v).clock.quarter;
    const me = sh!.me;
    const other = sh!.other;
    const myDeed = holds(v, me).deeds[0]?.sq;
    const theirDeed = holds(v, other).deeds[0]?.sq;
    switch (k) {
      case "pay":
        return { k: "pay", from: other, to: me, cents: 10000, when: "at", n: q + 1, to_n: q + 4 };
      case "rent_share":
        return myDeed !== undefined || theirDeed === undefined ? { k: "rent_share", owner: me, beneficiary: other, square: myDeed ?? 1, bp: 2500 } : { k: "rent_share", owner: other, beneficiary: me, square: theirDeed, bp: 2500 };
      case "rent_waiver":
        return myDeed !== undefined || theirDeed === undefined ? { k: "rent_waiver", owner: me, beneficiary: other, square: myDeed ?? 1 } : { k: "rent_waiver", owner: other, beneficiary: me, square: theirDeed };
      case "loan":
        return { k: "loan", lender: me, borrower: other, principal: 50000, rateBp: 800, term: 4, schedule: "annuity" };
      case "restrict":
        return { k: "restrict", party: other, beneficiary: me, what: "no_build", on: "ward", square: theirDeed ?? 1, ward: 1, ticker: "" };
      case "vote_with":
        return { k: "vote_with", party: other, other: me };
      default:
        return null;
    }
  }

  const other2 = (id: SeatId) => (id === sh!.me ? sh!.other : sh!.me);
  const florinsIn = (s: string) => Math.max(0, Math.round(Number(String(s).replace(/[^\d.]/g, "")) * 100) || 0);

  function setTermField(i: number, f: string, val: string, structural: boolean) {
    const tm = sh!.terms[i];
    if (!tm) return;
    const v = view()!;
    const T2 = tm as Any;
    switch (f) {
      case "cents":
      case "principal":
        T2[f] = florinsIn(val);
        break;
      case "bp":
      case "rateBp":
        T2[f] = Math.max(0, Math.round(Number(val) * 100) || 0);
        break;
      case "term":
        T2.term = Math.max(0, Math.round(Number(val)) || 0);
        break;
      case "n":
      case "to_n":
        T2[f] = Number(val);
        break;
      case "square":
        T2.square = Number(val);
        break;
      case "from":
        T2.from = val;
        T2.to = other2(val as SeatId);
        break;
      case "owner": {
        T2.owner = val;
        T2.beneficiary = other2(val as SeatId);
        const d = holds(v, val as SeatId).deeds[0];
        if (d) T2.square = d.sq;
        break;
      }
      case "lender":
        T2.lender = val;
        T2.borrower = other2(val as SeatId);
        break;
      case "party":
        T2.party = val;
        if (tm.k === "restrict") T2.beneficiary = other2(val as SeatId);
        if (tm.k === "vote_with") T2.other = other2(val as SeatId);
        break;
      case "target": {
        const [kind, x] = val.split(":");
        if (kind === "sq") (T2.on = "square"), (T2.square = Number(x));
        else if (kind === "w") (T2.on = "ward"), (T2.ward = Number(x));
        else (T2.on = "ticker"), (T2.ticker = x);
        break;
      }
      default:
        T2[f] = val;
    }
    err = "";
    if (structural) render();
    else refresh();
  }

  function setRow(key: string, field: "amt" | "qty" | "price", raw: string, structural = false) {
    const [side, k] = key.split(":");
    const it = (side === "give" ? sh!.give : sh!.get)[Number(k)];
    if (!it) return;
    if (field === "amt" && it.k === "cash") it.cents = florinsIn(raw);
    if (field === "qty" && it.k === "shares") it.qty = Math.max(0, Math.round(Number(raw)) || 0);
    if (field === "qty" && it.k === "bonds") it.units = Math.max(0, Math.round(Number(raw)) || 0);
    if (field === "price" && (it.k === "shares" || it.k === "bonds" || it.k === "note")) it.price = florinsIn(raw);
    err = "";
    if (structural) render();
    else refresh();
  }

  function remove(key: string) {
    const [kind, k] = key.split(":");
    const i = Number(k);
    if (kind === "give") sh!.give.splice(i, 1);
    else if (kind === "get") sh!.get.splice(i, 1);
    else if (kind === "term") sh!.terms.splice(i, 1);
    else if (kind === "pledge") sh!.pledges.splice(i, 1);
    err = "";
    sfx("paper");
    render();
  }

  // ------------------------------------------------------------------ drag (pointer) and press (click / keys)
  let drag: { from: HTMLElement; ghost: HTMLElement | null; x0: number; y0: number; dx: number; dy: number; k: number; over: HTMLElement | null } | null = null;
  function scale(): number {
    const r = el.getBoundingClientRect();
    return r.width / (el.offsetWidth || r.width) || 1;
  }
  function onDown(e: PointerEvent) {
    const it = (e.target as HTMLElement).closest<HTMLElement>(".dl-item");
    if (!it || (e.target as HTMLElement).closest(".dl-pledge") || e.button !== 0) return;
    const r = it.getBoundingClientRect();
    drag = { from: it, ghost: null, x0: e.clientX, y0: e.clientY, dx: e.clientX - r.left, dy: e.clientY - r.top, k: scale(), over: null };
    try {
      it.setPointerCapture?.(e.pointerId);
    } catch {
      /* a synthetic pointer */
    }
  }
  function onMove(e: PointerEvent) {
    if (!drag) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < 6) return;
      if (drag.from.classList.contains("is-in") || drag.from.getAttribute("aria-disabled") === "true") return;
      const g = drag.from.cloneNode(true) as HTMLElement;
      g.classList.add("is-ghost");
      g.removeAttribute("id");
      el.appendChild(g);
      drag.ghost = g;
      sfx("paper");
    }
    const R = el.getBoundingClientRect();
    drag.ghost.style.left = `${(e.clientX - R.left - drag.dx) / drag.k}px`;
    drag.ghost.style.top = `${(e.clientY - R.top - drag.dy) / drag.k}px`;
    const under = document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as HTMLElement).classList?.contains("dl-tray")) as HTMLElement | undefined;
    const ok = under && under.dataset.side === drag.from.dataset.add ? under : null;
    if (ok !== drag.over) {
      drag.over?.classList.remove("is-target");
      ok?.classList.add("is-target");
      drag.over = ok;
    }
  }
  function onUp() {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.over?.classList.remove("is-target");
    if (d.ghost) {
      d.ghost.remove();
      if (d.over) addFrom(d.from);
      return;
    }
    addFrom(d.from); // a press: put it on the table
  }

  function wire() {
    el.querySelectorAll<HTMLElement>(".dl-item").forEach((it) => {
      it.addEventListener("pointerdown", onDown);
      it.addEventListener("pointermove", onMove);
      it.addEventListener("pointerup", onUp);
      it.addEventListener("pointercancel", () => {
        drag?.ghost?.remove();
        drag?.over?.classList.remove("is-target");
        drag = null;
      });
      it.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          e.stopPropagation();
          addFrom(it);
        }
      });
    });
    el.querySelectorAll<HTMLButtonElement>(".dl-pledge").forEach((b) =>
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        try {
          pledge({ party: b.dataset.party as SeatId, asset: JSON.parse(b.dataset.pledge!) });
        } catch {
          /* bad markup */
        }
      }),
    );
    el.querySelectorAll<HTMLButtonElement>(".dl-pledge").forEach((b) => b.addEventListener("pointerdown", (e) => e.stopPropagation()));
  }

  // delegated: steppers, removals, term buttons, inputs, selects, counterparties, the keys
  el.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    if (t.closest(".ll-btn")) return; // paper keys commit with ll-commit
    const step = t.closest<HTMLElement>("[data-step]");
    if (step) {
      const [side, k, d] = step.dataset.step!.split(":");
      const it = (side === "give" ? sh!.give : sh!.get)[Number(k)];
      if (it?.k === "cash") it.cents = Math.max(0, it.cents + Number(d) * 100);
      if (it?.k === "shares") it.qty = Math.max(0, it.qty + Number(d));
      if (it?.k === "bonds") it.units = Math.max(0, it.units + Number(d));
      sfx("tick", 0.8);
      render();
      return;
    }
    const rm = t.closest<HTMLElement>("[data-rm]");
    if (rm) return remove(rm.dataset.rm!);
    const cp = t.closest<HTMLElement>("[data-cp]");
    if (cp && cp.dataset.cp !== sh!.other) {
      const was = sh!.other;
      const now = cp.dataset.cp as SeatId;
      sh!.other = now;
      sh!.get = [];
      sh!.counter = null;
      const swap = (id: SeatId) => (id === was ? now : id);
      sh!.terms = sh!.terms
        .filter((x) => x.k !== "raw")
        .map((x) => {
          const y = { ...x } as Any;
          for (const f of ["from", "to", "owner", "beneficiary", "lender", "borrower", "party", "other"]) if (y[f]) y[f] = swap(y[f]);
          return y as Term;
        });
      sh!.pledges = sh!.pledges.filter((p) => p.party !== was);
      sfx("tick");
      render();
    }
  });
  el.addEventListener("input", (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === "ntText") {
      tw.text = t.value.slice(0, NOTARY_TEXT_MAX);
      const key = $<HTMLElement>("#ntDraft", el);
      const why = draftWhy(tw);
      if (key && why) {
        key.setAttribute("aria-disabled", "true");
        key.dataset.tagWhy = why;
      } else if (key) {
        key.removeAttribute("aria-disabled");
        delete key.dataset.tagWhy;
      }
      return;
    }
    if (t.dataset.amt) setRow(t.dataset.amt, "amt", t.value);
    else if (t.dataset.qty) setRow(t.dataset.qty, "qty", t.value);
    else if (t.dataset.price) setRow(t.dataset.price, "price", t.value);
    else if (t.dataset.term && t.tagName === "INPUT") setTermField(Number(t.dataset.term), t.dataset.f!, t.value, false);
  });
  el.addEventListener("change", (e) => {
    const t = e.target as HTMLInputElement | HTMLSelectElement;
    if (t.id === "dlExpiry") {
      sh!.expiry = t.value ? Number(t.value) : null;
      refresh();
    } else if (t.dataset.term && t.tagName === "SELECT") setTermField(Number(t.dataset.term), t.dataset.f!, t.value, true);
  });
  el.addEventListener("ll-change", (e) => {
    const d = (e as CustomEvent).detail as { value?: string; el?: HTMLElement };
    if (d?.el?.id !== "dlReg") return;
    sh!.registered = d.value === "reg";
    err = "";
    refresh();
  });
  // typing in a blank is typing, not a game key
  el.addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "ntText" && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
      // Cmd/Ctrl+Enter drafts (a plain Enter is a new line on the paper)
      e.preventDefault();
      e.stopPropagation();
      void draftIt();
      return;
    }
    if ((t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA") && e.key !== "Escape") e.stopPropagation();
  });
  el.addEventListener("ll-commit", (e) => {
    const t = e.target as HTMLElement;
    const at = t.closest<HTMLElement>("[data-addterm]");
    if (at && sh) {
      const tm = newTerm(at.dataset.addterm as TermKind);
      if (tm) {
        sh.terms.push(tm);
        render();
        // the clause list scrolls: the new clause is brought into sight, so the press shows what it added
        reveal(`term:${sh.terms.length - 1}`);
      }
      return;
    }
    if (t.closest("#dlClose") || t.id === "dlCancel") close("x");
    else if (t.id === "dlSend") void send();
    else if (t.id === "ntDraft") void draftIt();
    else if (t.id === "ntRead") void readIt();
    else if (t.id === "ntAgain") typeAgain();
    else if (t.id === "ntClear") {
      tw.text = "";
      tw.box = null;
      render();
      $<HTMLTextAreaElement>("#ntText", el)?.focus({ preventScroll: true });
    }
  });
  el.addEventListener("ll-refuse", (e) => {
    const t = e.target as HTMLElement;
    if (t.id === "dlSend" || t.id === "ntDraft" || t.id === "ntRead") {
      sfx("denied");
      try {
        LL()?.tag?.show?.(t, true);
      } catch {
        /* no tag */
      }
    }
  });
  // kit .ll-btn keys built by hydrate commit with ll-commit; plain buttons above use click

  // ------------------------------------------------------------------ the typewriter
  /** Draft it: the words go to the Notary; a drafted contract replaces what is on the sheet. Nothing is sent. */
  async function draftIt() {
    if (!sh || !nc || tw.busy || draftWhy(tw)) return;
    const text = tw.text.trim().slice(0, NOTARY_TEXT_MAX);
    const gen = ++twGen;
    tw.busy = "draft";
    render();
    const answer = await nc.draft(text, [sh.other]);
    if (gen !== twGen || !open || !sh) return;
    tw.busy = null;
    const v = view();
    if (!v) return;
    const out = draftOutcome(answer, tableOf(v), sh.me, nc.where);
    tw.box = out.box;
    if (out.kind === "sheet") {
      const next = sheetFromDraft(out.draft, sh.me);
      // a counter-offer stays one while it is still with the same party (sending declines theirs first)
      next.counter = next.other === sh.other ? sh.counter : null;
      sh = next;
      err = "";
      tw.mode = "compact";
      tw.drafted = text;
      sfx("paper");
    }
    render();
  }

  /** Read it over: facts about the sheet's terms as they stand now, the player's changes included. */
  async function readIt() {
    const v = view();
    if (!v || !sh || !nc || tw.busy) return;
    const P = preview(v, sh, rowName);
    if (isEmpty(sh)) {
      tw.box = { kind: "fact", title: "Read over", items: ["The sheet has nothing on it."], foot: "" };
      render();
      return;
    }
    const gen = ++twGen;
    tw.busy = "review";
    render();
    const answer = await nc.review(P.draft, tw.drafted);
    if (gen !== twGen || !open || !sh) return;
    tw.busy = null;
    const T2 = tableOf(view() ?? v);
    tw.box = opinionBox(answer, T2, (id) => (P.map[id] ? rowName(P.map[id]!).replace(/^./, (c) => c.toUpperCase()) : null), nc.where);
    render();
  }

  /** Type again: the full paper, the words kept; the sheet keeps what is on it until the next draft. */
  function typeAgain() {
    twGen++;
    tw.mode = "full";
    tw.busy = null;
    tw.box = null;
    render();
    const ta = $<HTMLTextAreaElement>("#ntText", el);
    if (ta) {
      ta.focus({ preventScroll: true });
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  // ------------------------------------------------------------------ sending
  async function send() {
    const v = view();
    if (!v || !sh || busy) return;
    const btn = $("#dlSend", el);
    const P = preview(v, sh);
    if (!P.issue && refused && refused.key === refusalKey(v, P.draft)) {
      sfx("denied");
      return;
    }
    if (P.issue) {
      sfx("denied");
      try {
        LL()?.tag?.show?.(btn, true);
      } catch {
        /* no tag */
      }
      return;
    }
    busy = true;
    el.classList.add("is-sending");
    err = "";
    refresh();
    // the sheet as it was sent: the quarter's close (or a card) may put the sheet away while the answers are filed,
    // and the counter still goes out on the terms the player wrote
    const S0 = sh;
    try {
      if (S0.counter) {
        const rej = ctx.docket((d) => d.action.type === "contracts/reject" && (d.action as Any).contract === S0.counter)[0];
        // the screen may lag the table: an offer already answered (declined, signed, lapsed) needs no declining first
        const latest = ctx.source.view ? contractOf(ctx.source.view, S0.counter) : null;
        const stillOffered = !latest || latest.status === "offered";
        if (rej && rej.available !== false && stillOffered) {
          const r0 = await ctx.propose(rej.action);
          if (!r0.ok && r0.code !== "CONTRACTS_NOT_OFFERED") {
            err = tableOf(v).words(r0.message);
            sfx("denied");
            return;
          }
        }
        S0.counter = null;
      }
      const action = { type: "contracts/propose", seat: S0.me, draft: P.draft } as unknown as Action;
      const r = await ctx.propose(action);
      if (!r.ok) {
        err = tableOf(view() ?? v).words(r.message);
        refused = { key: refusalKey(view() ?? v, P.draft), why: err };
        sfx("denied");
        return;
      }
      if (!pha("tube")) sfx("whoosh");
      stampOn($(".dl-nt", el), { text: "SENT", sub: "BY TUBE", color: "blue", at: { x: 1180, y: 160 } });
      await sleep(reduced() ? 200 : 900);
      close("commit");
    } finally {
      busy = false;
      el.classList.remove("is-sending");
      if (open) refresh();
    }
  }

  // ------------------------------------------------------------------ opening and closing
  function close(reason = "code") {
    if (!open) return;
    if (ctx.desk) ctx.desk.close(el, { reason });
    else finish();
  }
  function finish() {
    open = false;
    twGen++;
    sh = null;
    err = "";
    el.hidden = true;
  }

  return {
    open(arg: DealsArg = {}) {
      const s = start(arg);
      if (!s) return;
      sh = s;
      err = "";
      // a fresh typewriter on every opening (a rival's chip, the Book, a letter, a counter-offer)
      twGen++;
      nc = notaryFor(ctx.source, () => view());
      tw = blankTw(nc.kind === "off" ? nc.where : null);
      // the typewriter is offered only where the Notary is ready (a key OpenAI accepts); otherwise the
      // sheet is exactly as it was without it
      tw.hidden = true;
      {
        const gen = twGen;
        const client = nc;
        void client.ready().then(
          (on) => {
            if (gen !== twGen || !open || !on) return;
            tw.hidden = false;
            render();
          },
          () => {},
        );
      }
      render();
      if (open) return;
      open = true;
      el.hidden = false;
      const top = ctx.desk?.top() as { el?: HTMLElement } | null;
      const parent = arg.parent ?? (top?.el && top.el !== el ? top.el : null);
      if (ctx.desk) {
        ctx.desk.open(el, {
          kind: "doc",
          opener: arg.opener ?? null,
          ...(parent ? { parent } : {}),
          focus: el.querySelector<HTMLElement>(".dl-item:not(.is-in)") ?? null,
          onClose: () => finish(),
        });
      } else el.dataset.state = "open";
      repaintPortraits(el);
    },
    close,
    isOpen: () => open,
    onView() {
      if (open && !busy) render();
    },
    debug: () => {
      const v = view();
      return v && sh ? { sheet: JSON.parse(JSON.stringify(sh)), preview: preview(v, sh), empty: isEmpty(sh), typewriter: { ...tw, notary: nc?.kind ?? null } } : null;
    },
  };
}
