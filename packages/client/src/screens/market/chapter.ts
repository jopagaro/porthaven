/**
 * The Book, Chapter III: MARKET (docs/ui/book-market.html, the approved look, made real).
 *
 * A chapter module for the Book shell (src/screens/book): it owns five spreads and draws them into the two page
 * sections the shell gives it. The shell keeps the binding, the tabs, the page turn and the panel desk.
 *
 *   market   Summary (pp. 21–22): what you hold (shares, bonds, shorts, margin loans) as facts; today's quotes.
 *   order    Order slip (pp. 23–24): buy or sell shares in place, priced by the engine's own quote; the fill.
 *   boardroom The Boardroom (pp. 25–26): each company's register and chair, the Chair's desk (dividend, the company's
 *            loan to its Chair), a bid for control at the bidder's price, the Tender / Hold card (with the controlling
 *            holder's defences), the squeeze-out, rumours and reports, its lever with its printed terms; floating a ward.
 *   bonds    Bonds board (pp. 27–28): the issues on the board; buy, sell, issue your own (Docket lines).
 *   margin   Margin & shorts (pp. 29–30): your loans and shorts; the Docket's margin, repay, short and cover lines.
 *
 * THE CLIENT NEVER COMPUTES A RULE. Every button is a Docket line (greyed ones show the engine's reason). The slip
 * sends its side's Docket line with the quantity the player set; the price and commission it shows for that quantity
 * are the engine's quote(), the same function the fill runs. FACTS ONLY: no movers commentary, no mood, no yields,
 * no fair values, no "you'll probably". The mock-up's chart of the next four rolls and its warnings are gone.
 * Off-turn: the Bourse lines stay live on other players' turns; the engine greys what is own-turn only.
 */
import type { DocketItem, SeatId } from "@lien/engine";
import type { ScreenContext } from "../../game/screens";
import type { ProposeResult } from "../../source/types";
import {
  bondHint,
  couponText,
  lineKind,
  linesFor,
  pctOf,
  qtyOf,
  quarterName,
  readMarket,
  sellableOf,
  lendableOf,
  sideOf,
  shownPriceOf,
  PRICE_MOVED,
  slipLine,
  slipPath,
  slipQuote,
  slipTicket,
  templateLine,
  tickerOf,
  bondOf,
  type MarketFacts,
  type SlipKind,
  type SlipQuote,
  type SlipTicket,
} from "./facts";
import { esc, F, F2, fig, hydrate, LL as LLk, num, plainNum, sentence, sfx, stamp } from "./ui";
import { LEVER_TERMS, leverLines, leverOf, readBoardroom, type BoardFact, type BoardroomFacts, type OfferFact } from "./boardroom";
import { dealerTotal } from "@lien/engine/src/modules/bourse/bonds";
import { bidAt, bidMax, bidStep, clampTo, companyLines, defenceLines, FLOATS, ipoAt, ISSUE_TERMS, issueAt, repayAt, rumourLabel, tenderAt } from "./desk";
import type { LeverKind } from "@lien/engine/src/modules/politics/state";

export type MarketPage = "market" | "order" | "boardroom" | "bonds" | "margin";
export const MARKET_PAGES: MarketPage[] = ["market", "order", "boardroom", "bonds", "margin"];
const FOLIO: Record<MarketPage, [number, number]> = { market: [21, 22], order: [23, 24], boardroom: [25, 26], bonds: [27, 28], margin: [29, 30] };

/** What the Book shell gives the chapter. */
export interface ChapterHost {
  /** Turn to one of this chapter's pages (the shell plays the page turn, then calls render). */
  turnTo(page: MarketPage, o?: { focus?: string }): void;
  /** Re-render the current page in place (no turn). */
  rerender(): void;
  /** The current page. */
  page(): MarketPage;
  isOpen(): boolean;
}

/** Arguments the shell may pass on: ctx.open("book", {chapter: "market", page: "order", ticker: "PTC", side: "sell"}). */
export interface MarketArg {
  page?: MarketPage;
  ticker?: string;
  side?: SlipKind;
  qty?: number;
  bond?: string;
}

export interface MarketChapter {
  readonly id: "market";
  readonly pages: MarketPage[];
  readonly first: MarketPage;
  folio(page: MarketPage): [number, number];
  /** Draw a page pair from the applied view. Wires its own controls (they dispatch ll-commit and are handled here). */
  render(page: MarketPage, pgL: HTMLElement, pgR: HTMLElement): void;
  /** The tab's sub-line: a fact. */
  sub(): string;
  /** Where Esc / right-click / ⌫ go from a page (null: close the Book). */
  backOf(page: MarketPage): MarketPage | null;
  /** Apply an opening argument; returns the page to show. */
  select(arg?: MarketArg | string | null): MarketPage;
  /** The page's keyboard shortcuts while the Book is the top panel (return true when handled). */
  key(e: KeyboardEvent): boolean;
  dispose(): void;
}

const qTxt = (n: number) => `${n} share${n === 1 ? "" : "s"}`;

export function createMarketChapter(ctx: ScreenContext, host: ChapterHost): MarketChapter {
  const O = {
    t: "",
    kind: "buy" as SlipKind,
    side: 1 as 1 | -1,
    qty: 10,
    filled: null as null | { qty: number; t: string; avg: number; side: 1 | -1; kind: string; notional: number; commission: number; floor: boolean },
    /** A short or cover as the slip showed it when signed (the engine's ticket): the contract note's collateral and cash lines. */
    note: null as SlipTicket | null,
    slam: false,
    msg: "" as string,
    refused: false,
    /** The engine refused the last signed slip because the price had moved: the slip now shows the new one. */
    moved: false,
    qtySet: false,
  };
  // the Boardroom: the company open on p. 26, the amounts on its Chair's desk, the lever targets picked, the offers held
  let coSel = "";
  let loanAmt = 0;
  let repayAmt = 0;
  const leverPick: Partial<Record<LeverKind, string>> = {};
  /** The player's figures on the Boardroom's, bonds' and margin pages' lines, by key (a bid's price, a float, units…). */
  const figures: Record<string, number> = {};
  const holding = new Set<string>();
  // the bonds board: units on the order (ƒ100 face each)
  let bondQty = 0;
  let bondSellQty = 0;
  let bondFor = "";
  const setKind = (k: SlipKind) => {
    O.kind = k;
    O.side = sideOf(k);
  };
  let bondSel = "";
  let marSel = "";
  let lines: DocketItem[] = [];
  let busy = false;
  let roots: HTMLElement[] = [];
  let last: MarketFacts | null = null;
  const offs: Array<() => void> = [];

  // the fill as the engine reports it: the bourse/trade event for this seat (its price, consideration and commission)
  offs.push(
    ctx.bus.on("batch", ({ batch }) => {
      for (const ev of batch.events as Array<{ type: string; seat?: SeatId; [k: string]: unknown }>) {
        if (ev.type !== "bourse/trade" || ev.seat !== ctx.seat) continue;
        const q = Number(ev.qty);
        O.filled = { qty: Math.abs(q), t: String(ev.ticker), avg: Number(ev.avgPriceCents), side: q > 0 ? 1 : -1, kind: String(ev.kind ?? ""), notional: Number(ev.notional), commission: Number(ev.commission), floor: !!ev.onFloor };
        O.slam = true;
      }
    }),
  );

  function facts(): MarketFacts | null {
    last = readMarket(ctx.view());
    if (last && (!O.t || !last.quotes.some((q) => q.ticker === O.t))) O.t = last.quotes.find((q) => q.held > 0)?.ticker ?? last.quotes[0]?.ticker ?? "";
    if (last && (!marSel || !last.quotes.some((q) => q.ticker === marSel))) marSel = last.margin[0]?.ticker ?? last.shorts[0]?.ticker ?? O.t;
    if (last && (!bondSel || !last.bonds.some((b) => b.id === bondSel))) bondSel = last.bonds.find((b) => b.held > 0)?.id ?? last.bonds[0]?.id ?? "";
    if (last && (!coSel || !last.quotes.some((q) => q.ticker === coSel))) coSel = O.t || last.quotes[0]?.ticker || "";
    // a hundred-share company (edition 3): the slip opens on five shares, not ten
    if (last && last.e3 && !O.qtySet) {
      O.qty = 5;
      O.qtySet = true;
    }
    return last;
  }

  /** A Docket line as a document button (data-mk-line = index into `lines`). */
  function lineBtn(d: DocketItem, label = d.label, cls = "", showCost = true): string {
    const k = lines.push(d) - 1;
    const off = d.available === false;
    const tip = off
      ? `data-tip="${esc(d.label)}" data-tag-why="${esc(sentence(d.reason ?? "Not available now"))}" aria-disabled="true"`
      : `data-tip="${esc(d.label)}" data-tip-d="${esc(lineKind(d) === "buyBond" || lineKind(d) === "sellBond" ? bondHint(d) : d.hint ?? "")}"`;
    const cost = showCost && typeof d.cost === "number" && d.cost > 0 ? `<span class="mk-cost">${esc(F2(d.cost))}</span>` : "";
    return `<span class="mk-line${off ? " is-off" : ""}"><button class="ll-btn ll-btn--sm${cls}" type="button" data-mk-line="${k}" data-sound="none" ${tip}>${esc(label)}</button>${cost}${off ? `<span class="mk-why">${esc(sentence(d.reason ?? ""))}</span>` : ""}</span>`;
  }

  const head = (eyebrow: string, title: string, extra = "", sm = true) =>
    `<div class="ll-book__head${sm ? " is-sm" : ""}"><div><div class="ll-eyebrow">${esc(eyebrow)}</div><h2>${esc(title)}</h2></div>${extra ? `<span class="bm-headx">${extra}</span>` : ""}</div>`;
  const folio = (n: number) => `<span class="ll-book__folio">— ${n} —</span>`;
  const turnL = (to: MarketPage, label: string) => `<button class="bm-turn l" type="button" data-mk-go="${to}" data-sound="paper"><b>‹</b> ${esc(label)}</button>`;
  const turnR = (to: MarketPage, label: string) => `<button class="bm-turn r" type="button" data-mk-go="${to}" data-sound="paper">${esc(label)} <b>›</b></button>`;

  // ------------------------------------------------------------------ I. summary
  function summaryL(f: MarketFacts): string {
    const held = f.quotes.filter((q) => q.held > 0);
    const nSh = held.reduce((s, q) => s + q.held, 0);
    const rows: string[] = [];
    for (const q of held)
      rows.push(
        `<tr class="mk-row" tabindex="0" data-mk-go="order" data-mk-t="${esc(q.ticker)}" aria-label="${esc(q.name)}: ${q.held} shares. Write an order slip"><td><b>${esc(q.ticker)}</b><span>${esc(q.name)}</span></td><td class="n">${q.held} sh</td><td class="n">${esc(F2(q.mid))}</td><td class="n">${esc(F2(q.held * q.mid))}</td><td class="n">${q.paid === null ? "—" : esc(F2(q.paid))}</td></tr>`,
      );
    for (const b of f.bonds.filter((x) => x.held > 0))
      rows.push(`<tr><td><b>${esc(couponText(b.couponBp))}</b><span>${esc(b.issuerName)} · matures ${esc(quarterName(b.maturityQuarter))}</span></td><td class="n">${b.held} bd</td><td class="n">—</td><td class="n">${esc(F(b.held * 10000))} face</td><td class="n">—</td></tr>`);
    for (const s of f.shorts) {
      const mid = f.quotes.find((q) => q.ticker === s.ticker)?.mid ?? 0;
      rows.push(
        `<tr class="mk-shortrow"><td><b>${esc(s.ticker)}</b><span>short</span></td><td class="n">−${s.qty} sh</td><td class="n">${esc(F2(mid))}</td><td class="n">−${esc(F2(s.qty * mid))}</td><td class="n">—</td></tr>` +
          `<tr class="mk-shortrow mk-shortrow--sub"><td colspan="5"><div class="mk-shortline"><span>${s.openedTurn !== null ? `Sold short on turn ${s.openedTurn} · ` : ""}<b>${esc(F2(s.collateral))}</b> held as collateral, returned when you cover</span><button class="ll-btn ll-btn--sm" type="button" id="mkCover-${esc(s.ticker)}" data-mk-go="order" data-mk-t="${esc(s.ticker)}" data-mk-kind="cover" data-mk-qty="${s.qty}" data-tag="Write a cover slip for ${esc(s.ticker)}">Cover…</button></div></td></tr>`,
      );
    }
    for (const m of f.margin)
      rows.push(`<tr><td><b>Margin</b><span>${esc(m.ticker)} loan${m.rateBp !== null ? ` at ${(m.rateBp / 100).toFixed(2)}%` : ""}</span></td><td class="n">${m.pledged} pledged</td><td class="n"></td><td class="n bm-neg">−${esc(F2(m.principal))}</td><td class="n">${m.called ? '<span class="bm-neg">called</span>' : ""}</td></tr>`);
    if (!rows.length) rows.push(`<tr class="is-quiet"><td colspan="5">Your register is empty: no shares, bonds, shorts or margin loans.</td></tr>`);
    const companies = held.length;
    return (
      head("Chapter III · Summary", "Market", "", false) +
      `<div class="ll-figures" id="mkSumFig">` +
      fig("Shares at the quote", num(f.sharesAtQuote, "xl", { id: "mkFigShares" }), nSh ? `${nSh} shares in ${companies} compan${companies === 1 ? "y" : "ies"}` : "none held") +
      (f.shorts.length && !f.bondUnits
        ? ""
        : fig("Bonds held", plainNum(f.bondUnits, "md", "mkFigBonds"), f.bondUnits === 1 ? "unit of ƒ100 face" : "units of ƒ100 face")) +
      (f.shorts.length
        ? fig("Held as collateral", num(f.shorts.reduce((a, x) => a + x.collateral, 0), "md", { pence: true, id: "mkFigColl" }), "for your shorts")
        : "") +
      fig("Cash", num(f.cash, "md", { pence: true, id: "mkFigCash" }), "in hand") +
      `</div>` +
      `<div class="bm-sec"><span class="bm-k">What you hold</span><table class="bb-table bm-hold" id="mkHold" aria-label="What you hold"><thead><tr><th>Holding</th><th class="n">Qty</th><th class="n">Quote</th><th class="n">At the quote</th><th class="n">Paid</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>` +
      `<div class="ll-suggest"><button class="ll-btn ll-btn--sm is-ready" type="button" id="mkSumTrade" data-mk-go="order">Write an order slip</button></div>` +
      folio(FOLIO.market[0])
    );
  }
  function summaryR(f: MarketFacts): string {
    const rows = f.quotes
      .map((q) => {
        const flat = Math.abs(q.chg) < 0.0005;
        return `<div class="ll-crt__row"><span${q.held > 0 ? ' class="inv"' : ""}>${esc(q.ticker)}</span><span class="dim">${esc(q.name.toUpperCase())}</span><span>${(q.mid / 100).toFixed(2)}</span><span class="${flat ? "dim" : q.chg > 0 ? "up" : "dn"}">${flat ? "=" : q.chg > 0 ? "▲" : "▼"}${Math.abs(q.chg * 100).toFixed(1)}%</span></div>`;
      })
      .join("");
    const open = f.margin.length + f.shorts.length;
    const issues = f.bonds.filter((b) => b.status === "active").length;
    const chairs = f.quotes.filter((q) => q.outstanding > 0 && q.held * 2 > q.outstanding).length;
    const offers = Object.keys(f.st.modules.bourse?.offers ?? {}).length;
    return (
      head("Today on the Bourse", "Quotes") +
      `<div class="ll-crt bm-crt" role="img" id="mkQuotes" aria-label="Today's quotes: ${esc(f.quotes.map((q) => `${q.ticker} ${(q.mid / 100).toFixed(2)}`).join(", "))}"><div class="ll-crt__glass"><div class="ll-crt__hd"><span>MID · SINCE Q${f.quarterOfYear} OPENED</span><span>Q${f.quarterOfYear} Y${f.year} · ROUND ${f.round}</span></div>${rows}<div class="bm-crt__ft dim">BASE RATE ${(f.baseBp / 100).toFixed(2)}%${f.floor ? " · YOU ARE ON THE FLOOR" : ""}<span class="cur"></span></div></div></div>` +
      `<div class="bm-sec"><span class="bm-k">In this chapter</span><ul class="ll-index" id="mkIndex">` +
      `<li><button type="button" id="mkIxOrder" data-mk-go="order"><b>Order slip</b><i></i><small>${f.quotes.length} listed · p. 23</small></button></li>` +
      `<li><button type="button" id="mkIxBoard" data-mk-go="boardroom"><b>The Boardroom</b><i></i><small>${chairs ? `you chair ${chairs}` : "you chair none"}${offers ? ` · ${offers} offer${offers === 1 ? "" : "s"} in play` : ""} · p. 25</small></button></li>` +
      `<li><button type="button" id="mkIxBonds" data-mk-go="bonds"><b>Bonds board</b><i></i><small>${issues} issue${issues === 1 ? "" : "s"} · p. 27</small></button></li>` +
      (f.fullExchange || open
        ? `<li><button type="button" id="mkIxMargin" data-mk-go="margin"><b>Margin &amp; shorts</b><i></i><small>${open ? `${open} open` : "none open"} · p. 29</small></button></li>`
        : "") +
      `</ul></div>` +
      `<div class="bm-term"><button class="ll-btn ll-btn--secondary ll-btn--sm" type="button" id="mkOpenTerm" data-mk-term="1" data-icon="bourse">Open the Terminal <span class="ll-keycap">T</span></button></div>` +
      folio(FOLIO.market[1])
    );
  }

  // ------------------------------------------------------------------ II. the order slip
  /** The engine's dry run of the slip's order (ctx.check): its refusal greys "Sign the slip" before anything is sent. */
  const chk = { key: "", res: null as ProposeResult | null, asking: "" };
  function engineVerdict(action: DocketItem["action"]): string {
    const key = JSON.stringify(action) + "@" + (ctx.view()?.version ?? 0);
    if (chk.key === key) return chk.res && !chk.res.ok ? chk.res.message : "";
    if (chk.asking !== key) {
      chk.asking = key;
      void ctx.check(action).then((r) => {
        if (chk.asking !== key) return;
        chk.asking = "";
        chk.key = key;
        chk.res = r;
        // only a refusal changes the slip (until it comes, the slip is as the Docket has it)
        if (r && !r.ok && host.isOpen() && host.page() === "order") rerenderKeepingCaret();
      });
    }
    return "";
  }
  function rerenderKeepingCaret(): void {
    const a = document.activeElement as HTMLInputElement | null;
    const id = a && roots.some((x) => x.contains(a)) ? a.id : "";
    let caret: number | null = null;
    try {
      caret = id === "mkQty" ? a!.selectionStart : null;
    } catch {
      caret = null;
    }
    host.rerender();
    if (caret === null) return;
    const n = document.getElementById("mkQty") as HTMLInputElement | null;
    try {
      n?.setSelectionRange(caret, caret);
    } catch {
      /* number inputs */
    }
  }

  function slipState(f: MarketFacts) {
    const docket = ctx.docket(/^bourse\//);
    const q = f.quotes.find((x) => x.ticker === O.t) ?? f.quotes[0];
    const t = q?.ticker ?? "";
    const kind = O.kind;
    const tpl = t ? slipLine(docket, t, kind) : null;
    const sellMax = t ? sellableOf(docket, t) : 0;
    const have = f.shorts.find((x) => x.ticker === t)?.qty ?? 0;
    const lend = t ? lendableOf(f.st, t) : 0;
    const max = kind === "buy" ? (q?.jobber ?? 0) : kind === "sell" ? sellMax : kind === "short" ? lend : have;
    if (kind === "sell" && sellMax > 0 && O.qty > sellMax) O.qty = sellMax;
    if (O.qty < 1) O.qty = 1;
    if (max > 0 && O.qty > max) O.qty = max;
    const short = kind === "short" || kind === "cover";
    const fill: SlipQuote | null = t && tpl && !short ? slipQuote(f.st, f.seat, t, O.side, O.qty) : null;
    const ticket: SlipTicket | null = t && tpl && short ? slipTicket(f.st, f.seat, t, kind, O.qty) : null;
    const chips = !t
      ? []
      : kind === "short"
        ? [10, 20, 50].filter((n) => n <= lend)
        : kind === "cover"
          ? have > 0
            ? [...[10, 20, 30, 40, 50].filter((n) => n < have).slice(-3), have]
            : []
          : linesFor(docket, t, kind).map(qtyOf).filter((n, i, a) => n > 0 && a.indexOf(n) === i);
    const bell = t ? linesFor(docket, t, "bell") : [];
    // the Docket's own line greyed (not your turn, say): Sign greys at once, before any server check answers
    const refused =
      tpl && tpl.available === false
        ? (tpl.reason ?? "Not available now")
        : tpl && (fill || ticket) && !O.filled && !busy
          ? engineVerdict({ ...(tpl.action as object), qty: O.qty } as DocketItem["action"])
          : "";
    return { docket, q, t, kind, tpl, max, have, lend, sellMax, fill: fill ?? ticket, ticket, chips, bell, refused };
  }

  /** The order keys: Buy, Sell, Short, Cover. A key greyed carries the reason (the Docket's own, where it gives one). */
  function kindKeys(s: ReturnType<typeof slipState>): string {
    const shortLine = s.t ? linesFor(s.docket, s.t, "short")[0] : undefined;
    const why: Record<SlipKind, string> = {
      buy: "",
      sell: s.t && !linesFor(s.docket, s.t, "sell").length ? "You hold none to sell." : "",
      short: !shortLine ? `None of ${s.t} is free to borrow.` : shortLine.available === false ? sentence(shortLine.reason ?? "Not available now") : "",
      cover: s.have > 0 ? "" : `You are not short ${s.t}.`,
    };
    const key = (k: SlipKind, label: string) =>
      `<button class="ll-regkey" type="button" role="radio" id="mkSide${label}" aria-checked="${O.kind === k}" data-mk-side="${k}"${why[k] ? ` aria-disabled="true" data-tag-why="${esc(why[k])}"` : ""}>${label}</button>`;
    // without the Full Exchange there is no short selling: the keys are not on the slip (a cover stays while a short is open)
    const fx = last?.fullExchange !== false;
    return key("buy", "Buy") + key("sell", "Sell") + (fx ? key("short", "Short") : "") + (fx || s.have > 0 ? key("cover", "Cover") : "");
  }

  function orderL(f: MarketFacts): string {
    const s = slipState(f);
    const tks = f.quotes
      .map((q) => `<button type="button" role="radio" class="bm-tk" id="mkTk-${esc(q.ticker)}" aria-checked="${q.ticker === s.t}" tabindex="${q.ticker === s.t ? 0 : -1}" data-mk-t="${esc(q.ticker)}" aria-label="${esc(q.name)}, ${esc(F2(q.mid))}"><b>${esc(q.ticker)}</b><small>${esc(F2(q.mid))}</small>${q.held || f.shorts.some((x) => x.ticker === q.ticker) ? '<span class="bm-dot" aria-hidden="true"></span>' : ""}</button>`)
      .join("");
    const allOf = s.kind === "sell" ? s.max : s.kind === "cover" ? s.have : 0;
    const chipBtns = s.chips.map((n) => `<button class="mk-qchip" type="button" data-mk-qty="${n}" aria-pressed="${n === O.qty}">${allOf && n === allOf ? `All ${n}` : n}</button>`).join("");
    const hint =
      s.kind === "buy"
        ? `the jobber holds ${s.q?.jobber ?? 0}`
        : s.kind === "sell"
          ? s.max
            ? `${s.max} free to sell`
            : `you hold no ${esc(s.t)}`
          : s.kind === "short"
            ? `${s.lend} free to borrow`
            : s.have
              ? `you are short ${s.have}`
              : `you are not short ${esc(s.t)}`;
    const pct = `${(f.commissionBp / 100).toFixed(f.commissionBp % 100 ? 2 : 0)}%`;
    const venue = f.floor
      ? f.e3
        ? `<div class="mk-floor"><span class="mk-badge">On the Bourse square</span><p>You stand on the Bourse square this turn: <b>no commission</b> on this order.</p></div>${tipsHTML(f)}`
        : `<div class="mk-floor"><span class="mk-badge">Floor privilege</span><p>You are on the Bourse floor this turn: <b>no spread and no commission</b> on this order.</p></div>${tipsHTML(f)}`
      : s.fill
        ? f.e3
          ? `<p><b>From your desk.</b> Commission at ${pct} of the order: <b>${esc(F2(s.fill.commission))}</b>. Orders are taken on your own turn.</p>`
          : `<p><b>From your desk.</b> Commission on this order: <b>${esc(F2(s.fill.commission))}</b>.</p>`
        : "";
    const bell = s.bell.length && (s.kind === "buy" || s.kind === "sell") ? `<div class="mk-bell"><span class="bm-k">Opening bell</span>${s.bell.map((d) => lineBtn(d)).join("")}</div>` : "";
    return (
      head("Chapter III · Market", "Order slip", `cash ${esc(F2(f.cash))}`) +
      `<form class="ll-paper ll-paper--onion bm-slip${O.filled ? " is-filled" : ""}" id="mkSlip" autocomplete="off" onsubmit="return false">` +
      `<div class="bm-slip__hd"><span class="ll-d3">Bourse order</span><span class="ll-fileno">${esc(f.quarterLabel)} · round ${f.round}</span></div>` +
      `<div class="bm-field"><span class="bm-field__label" id="mkTkLbl">Company</span><div class="bm-tks" role="radiogroup" aria-labelledby="mkTkLbl" id="mkTks">${tks}</div></div>` +
      `<div class="bm-field"><span class="bm-field__label" id="mkSideLbl">Order</span><div class="ll-regkeys bm-kinds" role="radiogroup" aria-labelledby="mkSideLbl" id="mkSide">${kindKeys(s)}</div></div>` +
      `<div class="bm-field bm-grow"><label for="mkQty">Shares</label><div class="bm-qrow"><span class="bm-step"><button class="ll-ibtn ll-ibtn--s" type="button" id="mkQtyDn" data-mk-step="-1" aria-label="One fewer share" data-tag="One fewer share">−</button><input class="bm-in" id="mkQty" type="number" inputmode="numeric" min="1"${s.max ? ` max="${s.max}"` : ""} value="${O.qty}"><button class="ll-ibtn ll-ibtn--s" type="button" id="mkQtyUp" data-mk-step="1" aria-label="One more share" data-tag="One more share">+</button></span>${chipBtns ? `<span class="mk-qchips" aria-label="Quantities">${chipBtns}</span>` : ""}</div><span class="bm-field__hint" id="mkQtyHint">${hint}</span></div>` +
      `<div class="bm-venue" id="mkVenue">${venue}</div>${bell}` +
      (O.filled ? `<span class="mk-imp" data-mk-imp="FILLED" data-mk-imp-sub="${esc(`${O.filled.qty} ${O.filled.t} @ ${F2(O.filled.avg)}`)}" aria-hidden="true"></span>` : "") +
      `</form>` +
      turnL("market", "Summary") +
      folio(FOLIO.order[0])
    );
  }

  function tipsHTML(f: MarketFacts): string {
    const turn = f.st.turn.turnNumber;
    const now = f.tips.filter((t) => t.drawnTurn === turn);
    if (!now.length) return "";
    return `<div class="mk-tips">${now
      .map(
        (t) =>
          `<button type="button" class="mk-tip" data-mk-tip="${esc(t.id)}" aria-pressed="false" aria-label="A Market Tip. Turn it over."><span class="mk-tip__back">Market Tip</span><span class="mk-tip__face">${esc(t.text)}${t.ticker ? ` <b>${esc(t.ticker)} ${t.direction > 0 ? "▲" : "▼"}</b>` : ""}</span></button>`,
      )
      .join("")}</div>`;
  }

  function orderR(f: MarketFacts): string {
    const s = slipState(f);
    const buy = O.side > 0;
    const fl = s.fill;
    const heldNow = s.q?.held ?? 0;
    let body = "";
    const done = O.filled;
    const sk = done ? done.kind === "short" || done.kind === "cover" : O.kind === "short" || O.kind === "cover";
    if (sk && done) {
      body = ticketBody(f, done.t, O.note, done);
    } else if (sk && !s.tpl) {
      body = `<p class="bm-note">${O.kind === "short" ? `The Bourse offers no short of ${esc(s.t)} now.` : `You are not short ${esc(s.t)}.`}</p>`;
    } else if (sk && !s.ticket) {
      body = `<p class="bm-note">Set a number of shares.</p>`;
    } else if (sk && s.ticket) {
      body = ticketBody(f, s.t, s.ticket, null);
    } else if (done) {
      const b2 = done.side > 0;
      const tot = b2 ? done.notional + done.commission : done.notional - done.commission;
      body =
        `<div class="ll-figures is-2" id="mkFillFig">` +
        fig(b2 ? "You paid" : "You received", num(tot, "xl", { pence: true, cls: b2 ? "" : "ll-num--gain", id: "mkPay" }), `${esc(F2(done.avg))} a share on average`) +
        fig("Mid now", num(f.quotes.find((x) => x.ticker === done.t)?.mid ?? 0, "md", { pence: true, id: "mkAfter" }), esc(done.t)) +
        `</div>` +
        `<ul class="ll-leaders" id="mkFillLeaders">` +
        `<li><span>${qTxt(done.qty)} at ${esc(F2(done.avg))}<small>${b2 ? "bought" : "sold"}</small></span><span class="ll-dots"></span><span>${esc(F2(done.notional))}</span></li>` +
        `<li><span>Commission${done.floor ? "<small>floor privilege</small>" : ""}</span><span class="ll-dots"></span><span>${b2 ? "" : "−"}${esc(F2(done.commission))}</span></li>` +
        `<li class="tot"><span>${b2 ? "Debited" : "Credited"}</span><span class="ll-dots"></span><span>${esc(F2(tot))}</span></li></ul>` +
        `<div class="mk-ba" id="mkBA"><span>Cash now <b>${esc(F2(f.cash))}</b></span><span>${esc(done.t)} held <b>${f.quotes.find((x) => x.ticker === done.t)?.held ?? 0}</b></span></div>`;
    } else if (!s.tpl) {
      body = `<p class="bm-note">${buy ? `The Bourse offers no buy order for ${esc(s.t)} now.` : `You hold no ${esc(s.t)} that you are free to sell.`}</p>`;
    } else if (!fl) {
      body = `<p class="bm-note">Set a number of shares.</p>`;
    } else {
      const pay = Math.abs(fl.cash);
      const path = slipPath(f.st, f.seat, s.t, O.side, O.qty);
      body =
        `<div class="ll-figures is-2" id="mkFillFig">` +
        fig(buy ? "You pay" : "You receive", num(pay, "xl", { pence: true, cls: buy ? "" : "ll-num--gain", id: "mkPay" }), `${esc(F2(fl.avg))} a share on average`) +
        fig("Mid after", num(fl.newMid, "md", { pence: true, id: "mkAfter" }), `${esc(F2(s.q?.mid ?? 0))} now · ${pctOf((s.q?.mid ?? 0) > 0 ? fl.newMid / (s.q?.mid ?? 1) - 1 : 0, 2)}`) +
        `</div>` +
        chartSVG(path, fl.avg, buy) +
        `<ul class="ll-leaders" id="mkFillLeaders">` +
        `<li><span>${qTxt(O.qty)} at ${esc(F2(fl.avg))}<small>average fill</small></span><span class="ll-dots"></span><span>${esc(F2(fl.notional))}</span></li>` +
        `<li><span>Commission${fl.floor ? "<small>floor privilege</small>" : ""}</span><span class="ll-dots"></span><span>${buy ? "" : "−"}${esc(F2(fl.commission))}</span></li>` +
        `<li class="tot"><span>${buy ? "Total" : "Net"}</span><span class="ll-dots"></span><span>${esc(F2(pay))}</span></li>` +
        `</ul>` +
        (s.refused
          ? `<div class="mk-ba" id="mkBA"><span>Cash <b>${esc(F2(f.cash))}</b></span><span>${esc(s.t)} held <b>${heldNow}</b></span></div>`
          : `<div class="mk-ba" id="mkBA"><span>Cash <b>${esc(F2(f.cash))}</b> → <b class="${buy ? "bm-neg" : "bm-pos"}">${esc(F2(f.cash + fl.cash))}</b></span><span>${esc(s.t)} held <b>${heldNow}</b> → <b>${heldNow + O.side * O.qty}</b></span></div>`);
    }
    // edition 3: the order carries the price it was written at; the Bourse refuses it if the price has moved
    const shown = !done && f.e3 ? shownPriceOf(s.tpl) : null;
    if (shown !== null && (s.fill || s.ticket))
      body += `<p class="mk-thr" id="mkShown">Price on the slip: <b>${esc(F2(shown))}</b> a share, the mid as it is written. If the price has moved when you sign, the Bourse refuses the order and the slip shows the new price.</p>`;
    const tplNote = s.tpl && s.tpl.available === false ? `<b>${esc(s.tpl.label)}</b>: ${esc(sentence(s.tpl.reason ?? ""))}` : "";
    const msg = O.msg ? esc(O.msg) : s.refused ? `<b>Sign the slip</b>: ${esc(sentence(s.refused))}` : tplNote;
    const k = s.tpl ? lines.push(s.tpl) - 1 : -1;
    const sign = s.refused
      ? `<button class="ll-btn" type="button" id="mkSign" aria-disabled="true" data-tag="Sign the slip" data-tag-why="${esc(sentence(s.refused))}">Sign the slip</button>`
      : s.tpl
      ? `<button class="ll-btn${O.filled ? "" : " is-ready"}" type="button" id="mkSign" data-mk-sign="${k}" data-sound="none">${O.filled ? "Filled" : "Sign the slip"}</button>`
      : `<button class="ll-btn" type="button" id="mkSign" aria-disabled="true" data-tag-why="${esc(
          { buy: "No buy order is offered now.", sell: "Nothing to sell.", short: "No short is offered now.", cover: "Nothing to cover." }[O.kind],
        )}">Sign the slip</button>`;
    return (
      head(
        O.filled ? "The contract note" : "The fill · exact",
        O.filled
          ? ({ short: "Sold short", cover: "Covered" } as Record<string, string>)[O.filled.kind] ?? (O.filled.side > 0 ? "Bought" : "Sold")
          : { buy: "Buying", sell: "Selling", short: "Selling short", cover: "Covering" }[O.kind],
        esc(O.filled ? O.filled.t : s.t),
      ) +
      body +
      `<div class="ll-preview${O.refused || (s.refused && !O.msg) ? " is-refused" : ""}" id="mkPreview" aria-live="polite">${msg}</div>` +
      `<div class="bm-act">${sign}<span class="bm-sub" id="mkSignSub">${O.filled ? "Change the slip for another order." : "Cannot be undone."}</span></div>` +
      turnR("boardroom", "The Boardroom") +
      folio(FOLIO.order[1])
    );
  }

  /**
   * A short or a cover, in figures: the engine's ticket (shortTicket / coverTicket) before it is signed, and after it as
   * the contract note (the fill as the engine reported it, the collateral and cash lines as the ticket had them).
   */
  function ticketBody(f: MarketFacts, t: string, k: SlipTicket | null, done: NonNullable<typeof O.filled> | null): string {
    const kind = (done?.kind as "short" | "cover" | undefined) ?? k?.kind ?? "cover";
    const qty = done?.qty ?? k?.qty ?? 0;
    const avg = done?.avg ?? k?.avg ?? 0;
    const notional = done?.notional ?? k?.notional ?? 0;
    const commission = done?.commission ?? k?.commission ?? 0;
    const floor = done?.floor ?? k?.floor ?? false;
    const sg = (c: number) => `${c < 0 ? "−" : "+"}${F2(Math.abs(c))}`;
    const li = (a: string, b: string, cls = "") => `<li${cls ? ` class="${cls}"` : ""}><span>${a}</span><span class="ll-dots"></span><span>${b}</span></li>`;
    const sh = kind === "short";
    const held = f.shorts.find((x) => x.ticker === t);
    const figs = sh
      ? fig("Sale proceeds", num(notional - commission, "xl", { pence: true, cls: "ll-num--gain", id: "mkPay" }), `${esc(F2(avg))} a share on average`) +
        (k ? fig("Held as collateral", num(k.leftCollateral, "md", { pence: true, id: "mkColl" }), "150% of the price") : "")
      : fig(done ? "You paid" : "You pay", num(notional + commission, "xl", { pence: true, id: "mkPay" }), `${esc(F2(avg))} a share on average`) +
        (k ? fig("Collateral back", num(k.collateral, "md", { pence: true, cls: "ll-num--gain", id: "mkColl" }), k.leftQty ? `of ${esc(F2(k.collateral + k.leftCollateral))}` : "all of it") : "");
    const rows = k
      ? (sh
          ? li(`${qTxt(qty)} sold short at ${esc(F2(avg))}<small>average fill</small>`, sg(notional)) +
            li(`Commission${floor ? "<small>floor privilege</small>" : ""}`, sg(-commission)) +
            (k.fee > 0 ? li("Short fee to date", sg(-k.fee)) : "") +
            li("Taken as collateral", sg(-k.collateral)) +
            li("Your cash", sg(k.cash), "tot")
          : li(`${qTxt(qty)} bought back at ${esc(F2(avg))}<small>average fill</small>`, sg(-notional)) +
            li(`Commission${floor ? "<small>floor privilege</small>" : ""}`, sg(-commission)) +
            (k.fee > 0 ? li("Short fee to date", sg(-k.fee)) : "") +
            li("Collateral released", sg(k.collateral)) +
            li("Your cash", sg(k.cash), "tot"))
      : li(`${qTxt(qty)} at ${esc(F2(avg))}<small>average fill</small>`, esc(F2(notional))) + li("Commission", esc(F2(commission)));
    const before = held?.qty ?? 0;
    const ba = done
      ? `<div class="mk-ba" id="mkBA"><span>Cash now <b>${esc(F2(f.cash))}</b></span><span>${esc(t)} short <b>${before}</b></span></div>`
      : k
        ? `<div class="mk-ba" id="mkBA"><span>Cash <b>${esc(F2(f.cash))}</b> → <b class="${k.cash < 0 ? "bm-neg" : "bm-pos"}">${esc(F2(f.cash + k.cash))}</b></span><span>${esc(t)} short <b>${before}</b> → <b>${k.leftQty}</b></span></div>`
        : "";
    const thr =
      k && k.leftQty > 0 && k.topUpAbove !== null && k.buyInAbove !== null
        ? `<p class="mk-thr" id="mkThr">${sh ? "The collateral is held by the Bourse, not spent: covering returns it, less what the shares cost to buy back. " : ""}At the end of each of your turns it is reset to 150% of ${esc(t)}’s price: above <b>${esc(F2(k.topUpAbove))}</b> it is topped up from your cash; above <b>${esc(F2(k.buyInAbove))}</b> the Bourse buys shares back for you.</p>`
        : k && k.leftQty === 0
          ? `<p class="mk-thr" id="mkThr">${done ? "The short is closed." : "This closes the short."}</p>`
          : "";
    const chart = done || !k ? "" : chartSVG(slipPath(f.st, f.seat, t, sideOf(kind), qty), avg, !sh);
    return `<div class="ll-figures is-2" id="mkFillFig">${figs}</div>${chart}<ul class="ll-leaders" id="mkFillLeaders">${rows}</ul>${ba}${thr}`;
  }

  /** The price along the order (each point the engine's quote at a fraction of it) and the average fill. */
  function chartSVG(path: number[], avg: number, buy: boolean): string {
    if (path.length < 2) return "";
    const W = 580, H = 132, L = 8, R = 572, T = 18, B = 96;
    const lo = Math.min(...path, avg), hi = Math.max(...path, avg);
    const pad = (hi - lo) * 0.2 || 50;
    const Y = (p: number) => B - ((p - (lo - pad)) / (hi + pad - (lo - pad))) * (B - T);
    const X = (i: number) => L + ((R - L) * i) / (path.length - 1);
    const d = path.map((p, i) => `${i ? "L" : "M"}${X(i).toFixed(1)} ${Y(p).toFixed(1)}`).join(" ");
    const area = `${d} L${X(path.length - 1).toFixed(1)} ${Y(path[0]!).toFixed(1)} L${X(0).toFixed(1)} ${Y(path[0]!).toFixed(1)} Z`;
    const end = path[path.length - 1]!;
    return `<svg class="bm-chart" id="mkChart" viewBox="0 0 ${W} ${H}" role="img" aria-label="The mid along your order: ${esc(F2(path[0]!))} to ${esc(F2(end))}"><defs><pattern id="mkHatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="1.4" height="5" fill="#a3271f" opacity=".55"/></pattern></defs>
      <line x1="${L}" x2="${R}" y1="${Y(path[0]!)}" y2="${Y(path[0]!)}" stroke="#2b2a26" stroke-width="1" stroke-dasharray="2 4" opacity=".7"/>
      <path d="${area}" fill="url(#mkHatch)"/>
      <line x1="${L}" x2="${R}" y1="${Y(avg)}" y2="${Y(avg)}" stroke="#2a3f6b" stroke-width="1.5" stroke-dasharray="6 4"/>
      <path d="${d}" class="ink" stroke-width="2.4"/>
      <circle cx="${X(path.length - 1)}" cy="${Y(end)}" r="5" fill="#a3271f" stroke="#f3e7c6" stroke-width="1.5"/>
      <text x="${L}" y="${Y(path[0]!) + (buy ? 20 : -8)}">mid ${esc(F2(path[0]!))}</text>
      <text x="${R - 160}" y="${Y(avg) + (buy ? 18 : -8)}" class="blue">average ${esc(F2(avg))}</text>
      <text x="${R - 8}" y="${Y(end) + (buy ? -10 : 22)}" text-anchor="end" class="red">${esc(F2(end))}</text>
      <text x="${R}" y="${H - 2}" text-anchor="end">your ${O.qty} shares fill →</text></svg>`;
  }


  // ------------------------------------------------------------------ III½. the Boardroom (pp. 25–26)
  function board(f: MarketFacts): BoardroomFacts | null {
    const b = readBoardroom(f.st, f.seat);
    if (b && !b.companies.some((c) => c.ticker === coSel)) coSel = b.companies[0]?.ticker ?? "";
    return b;
  }

  function boardroomL(f: MarketFacts): string {
    const b = board(f);
    if (!b) return head("Chapter III · Market", "The Boardroom") + `<p class="bm-note">No company is listed.</p>` + folio(FOLIO.boardroom[0]);
    const rows = b.companies
      .map((c) => {
        const lever = !c.levers.length ? "—" : c.leverUsed ? "used this quarter" : "not used this quarter";
        return `<tr tabindex="${c.ticker === coSel ? 0 : -1}" data-mk-co="${esc(c.ticker)}" aria-selected="${c.ticker === coSel}" aria-label="${esc(`${c.name}: open its board papers`)}"><td><b>${esc(c.ticker)}</b><small>${esc(c.name)}</small></td><td class="n">${esc(F2(c.q.mid))}</td><td>${c.chair ? esc(c.chair.who) : "—"}</td><td class="n">${c.q.held || "—"}</td>${b.e3 ? `<td>${esc(lever)}</td>` : ""}</tr>`;
      })
      .join("");
    const shares = b.companies[0]?.outstanding ?? 0;
    const rule = b.e3 && shares
      ? `<p class="bm-note" id="mkBoardRule">Each company has <b>${shares}</b> shares. <b>${b.companies[0]!.chairAt}</b> chair it: the Chair sets its dividend, may borrow from it against his own shares, and pulls its lever once a quarter on his own turn. <b>${b.companies[0]!.blockAt}</b> make a block.</p>`
      : `<p class="bm-note" id="mkBoardRule">A holder of more than half a company's shares is its Chair and sets its dividend.</p>`;
    const offers = b.offers.length
      ? `<div class="bm-sec"><span class="bm-k">Offers in play</span><ul class="ll-leaders mk-offers" id="mkOffers">${b.offers
          .map(
            (o) =>
              `<li><button type="button" class="mk-offerrow" data-mk-co="${esc(o.ticker)}" aria-label="${esc(`${o.ticker}: ${o.bidderName}'s offer. Open its board papers`)}"><span>${esc(o.ticker)} · ${esc(o.bidderName)} · ${o.qty} at ${esc(F2(o.priceCents))}</span></button><span class="ll-dots"></span><span>${o.mine ? "yours" : o.yourTender ? `${o.yourTender} tendered` : "closes " + esc(o.closesName)}</span></li>`,
          )
          .join("")}</ul></div>`
      : "";
    return (
      head("Chapter III · Market", "The Boardroom", `cash ${esc(F2(f.cash))}`) +
      `<div class="mk-scroll"><table class="bb-table bm-board mk-coboard" id="mkCoBoard" aria-label="The companies"><thead><tr><th>Company</th><th class="n">Mid</th><th>Chair</th><th class="n">Yours</th>${b.e3 ? "<th>Lever</th>" : ""}</tr></thead><tbody>${rows}</tbody></table>` +
      rule +
      offers +
      floatWards() +
      `</div>` +
      turnL("order", "Order slip") +
      folio(FOLIO.boardroom[0])
    );
  }

  /** The Tender / Hold card for an offer: the facts of the offer and the holder's two answers. */
  function offerCard(b: BoardroomFacts, o: OfferFact): string {
    const prem = o.refAtOfferCents ? `, ${esc(pctOf(o.priceCents / o.refAtOfferCents - 1, 1))} on the price when it was made (${esc(F2(o.refAtOfferCents))})` : "";
    const facts = `<p class="mk-tender__p"><b>${esc(o.bidderName)}</b> ${o.mine ? "bid" : "bids"} <b>${esc(F2(o.priceCents))}</b> a share for <b>${o.qty} ${esc(o.ticker)}</b>${prem}. ${esc(F(o.escrowCents))} is held in escrow. It closes at the end of ${esc(o.closesName)}${b.e3 ? "; the public tenders in step with the premium, all of its shares at a 20% premium" : ""}.</p>`;
    if (o.mine) return `<div class="mk-tender ll-card" id="mkOffer-${esc(o.id)}">${facts}<p class="mk-tender__st">Your offer.</p></div>`;
    const dk = ctx.docket(/^bourse\/(tender|withdrawTender)$/).filter((d) => (d.action as unknown as { offer?: string }).offer === o.id);
    const tenderL = dk.find((d) => d.action.type === "bourse/tender") ?? null;
    const withdrawL = dk.find((d) => d.action.type === "bourse/withdrawTender") ?? null;
    const held = holding.has(o.id) && !o.yourTender;
    const status = o.yourTender
      ? `You have tendered <b>${o.yourTender}</b>; it is yours to withdraw until the offer closes.`
      : held
        ? `You hold: your ${o.yourFree} ${esc(o.ticker)} stay yours unless you tender before the offer closes.`
        : o.yourFree
          ? `You hold <b>${o.yourFree}</b> ${esc(o.ticker)} free to tender.`
          : `You hold no ${esc(o.ticker)} free to tender.`;
    // the shares to tender: all that are free, or fewer (the stepper)
    let tenderBtn = "";
    if (tenderL) {
      const all = (tenderL.action as unknown as { qty: number }).qty;
      const id = `tq-${o.id}`;
      const n = clampTo(figures[id], 1, all, all);
      figures[id] = n;
      const d = tenderAt(tenderL, n);
      tenderBtn = `${all > 1 && tenderL.available !== false ? stepRow(id, plainNum(n, "md"), n, 1, all, 1, "One share fewer", "One share more") : ""}${lineBtn(d, n === all ? `Tender ${n}` : `Tender ${n} of ${all}`, "", false)}`;
    }
    const holdBtn = o.yourTender && withdrawL
      ? lineBtn(withdrawL, "Hold (withdraw the tender)", " ll-btn--secondary", false)
      : !o.yourTender && o.yourFree
        ? `<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-mk-hold="${esc(o.id)}" aria-pressed="${held}">Hold</button>`
        : "";
    // the controlling holder's defences against the bid (the engine's own lines, greyed ones with its reason)
    const def = defenceLines(ctx.docket(/^bourse\/(poisonPill|injunction|inviteWhiteKnight)$/), o);
    const defence = def.length
      ? `<div class="mk-defend" id="mkDefend-${esc(o.id)}"><span class="bm-k">Your defences</span><div class="mk-lines">${def.map((d) => lineBtn(d) + (d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : "")).join("")}</div></div>`
      : "";
    return `<div class="mk-tender ll-card" id="mkOffer-${esc(o.id)}"><div class="ll-eyebrow">Tender or hold · ${esc(o.ticker)}</div>${facts}<p class="mk-tender__st">${status}</p>${tenderBtn || holdBtn ? `<div class="mk-tender__acts">${tenderBtn}${holdBtn}</div>` : ""}${defence}</div>`;
  }

  /** Bond units on an order: − / the count / +. */
  function unitsStep(id: string, n: number, max: number): string {
    return `<span class="bm-step mk-amt" id="${id}"><button class="ll-ibtn ll-ibtn--s" type="button" data-mk-units="${id}" data-d="-1" aria-label="One bond fewer"${n <= 1 ? ' aria-disabled="true"' : ""}>−</button>${plainNum(n, "md")}<button class="ll-ibtn ll-ibtn--s" type="button" data-mk-units="${id}" data-d="1" aria-label="One bond more"${n >= max ? ' aria-disabled="true"' : ""}>+</button></span>`;
  }

  /** An amount in ƒ10 steps on the Chair's desk: − / the figure / +, and the line it sends with that amount. */
  function amountRow(id: string, value: number, max: number, step: number): string {
    return `<span class="bm-step mk-amt" id="${id}"><button class="ll-ibtn ll-ibtn--s" type="button" data-mk-amt="${id}" data-d="${-step}" aria-label="ƒ${step / 100} less">−</button>${num(value, "md", { cls: "mk-amt__v" })}<button class="ll-ibtn ll-ibtn--s" type="button" data-mk-amt="${id}" data-d="${step}" aria-label="ƒ${step / 100} more"${value >= max ? ' aria-disabled="true"' : ""}>+</button></span>`;
  }

  /** The player's figure on a line (figures[id]) as − / the figure / +, stepping by `step` within [lo, hi]. */
  function stepRow(id: string, shown: string, n: number, lo: number, hi: number, step: number, less: string, more: string): string {
    return `<span class="bm-step mk-amt" id="${esc(id)}"><button class="ll-ibtn ll-ibtn--s" type="button" data-mk-amt="${esc(id)}" data-d="${-step}" data-lo="${lo}" data-hi="${hi}" aria-label="${esc(less)}"${n <= lo ? ' aria-disabled="true"' : ""}>−</button>${shown}<button class="ll-ibtn ll-ibtn--s" type="button" data-mk-amt="${esc(id)}" data-d="${step}" data-lo="${lo}" data-hi="${hi}" aria-label="${esc(more)}"${n >= hi ? ' aria-disabled="true"' : ""}>+</button></span>`;
  }
  /** A choice of figures for a line (figures[id]) as register keys. */
  function setKeys(id: string, values: readonly number[], cur: number, fmt: (v: number) => string, label: string): string {
    return `<div class="ll-regkeys mk-setkeys" role="radiogroup" aria-label="${esc(label)}">${values
      .map((v) => `<button class="ll-regkey" type="button" role="radio" data-mk-set="${esc(id)}" data-v="${v}" aria-checked="${v === cur}">${esc(fmt(v))}</button>`)
      .join("")}</div>`;
  }

  /** The squeeze-out, and the press and the Commission (rumours, reports), on a company's papers. */
  function companyActs(c: BoardFact): string {
    const parts: string[] = [];
    const sq = companyLines(ctx.docket(/^bourse\/squeezeOut$/), c.ticker, ["bourse/squeezeOut"]);
    if (sq.length) parts.push(`<div class="bm-sec" id="mkSqueeze"><span class="bm-k">The squeeze-out</span><div class="mk-lines">${sq.map((d) => lineBtn(d) + (d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : "")).join("")}</div></div>`);
    const press = companyLines(ctx.docket(/^bourse\/(rumour|report)$/), c.ticker, ["bourse/rumour", "bourse/report"]);
    if (press.length) {
      // FACTS ONLY: a rumour's odds are not printed (its cost and its key are)
      const rows = press.map((d) => (d.action.type === "bourse/rumour" ? lineBtn({ ...d, hint: "" }, rumourLabel(d)) : lineBtn(d) + (d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : "")));
      parts.push(`<div class="bm-sec" id="mkPress"><span class="bm-k">The press and the Commission</span><div class="mk-lines">${rows.join("")}</div></div>`);
    }
    return parts.join("");
  }

  /** Floating a ward of yours as a company (Docket IPO lines), with its float. */
  function floatWards(): string {
    const ls = ctx.docket(/^bourse\/ipo$/);
    if (!ls.length) return "";
    const rows = ls.map((d) => {
      const a = d.action as unknown as { ward: number; floatBp: number };
      const id = `ipo-${a.ward}`;
      const fb = FLOATS.includes(figures[id] ?? -1) ? figures[id]! : a.floatBp;
      figures[id] = fb;
      const line = ipoAt(d, fb);
      return `<div class="mk-ipo"><span class="mk-pick1">${esc(d.label.replace(/ \(float [^)]*\)$/, ""))}</span>${d.available !== false ? setKeys(id, FLOATS, fb, (v) => `${v / 100}%`, "Float, of the shares") : ""}<div class="mk-line">${lineBtn(line, `Float ${fb / 100}%`)}</div>${d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : ""}</div>`;
    });
    return `<div class="bm-sec" id="mkIpo"><span class="bm-k">Float a ward</span><p class="bm-note">You hold a ward's whole charter: it may be listed as a company, its streets its assets. The float is the share sold to the public; you keep the rest.</p><div class="mk-lines">${rows.join("")}</div><div class="ll-preview" id="mkIpoPv" aria-live="polite"></div></div>`;
  }

  function chairDesk(f: MarketFacts, c: BoardFact): string {
    const dk = ctx.docket(/^bourse\/(setPayout|chairLoan|repayChairLoan|tenderOffer)$/).filter((d) => tickerOf(d) === c.ticker);
    const parts: string[] = [];
    // the dividend: the payout keys (the one in force is the one the Docket does not offer)
    const pay = dk.filter((d) => d.action.type === "bourse/setPayout");
    if (pay.length || c.isChair) {
      const now = c.q.payoutBp;
      const keys = [0, 4000, 10000]
        .map((bp) => {
          const d = pay.find((x) => (x.action as unknown as { payoutBp: number }).payoutBp === bp);
          if (bp === now) return `<button class="ll-regkey" type="button" role="radio" aria-checked="true" aria-disabled="true" data-tag-why="In force now.">${bp / 100}%</button>`;
          if (!d) return "";
          const k = lines.push(d) - 1;
          const off = d.available === false;
          return `<button class="ll-regkey" type="button" role="radio" aria-checked="false" data-mk-line="${k}" data-sound="none"${off ? ` aria-disabled="true" data-tag-why="${esc(sentence(d.reason ?? ""))}"` : ` data-tip="${esc(d.label)}" data-tip-d="${esc(d.hint ?? "")}"`}>${bp / 100}%</button>`;
        })
        .join("");
      parts.push(`<div class="bm-field"><span class="bm-field__label">Dividend, of the quarter's earnings</span><div class="ll-regkeys mk-payout" role="radiogroup" aria-label="Dividend">${keys}</div><span class="bm-field__hint">${c.q.lastDps ? `Last paid ${esc(F2(c.q.lastDps))} a share` : "None paid last quarter"}; paid at the quarter-end.</span></div>`);
    }
    // the company's loan to its Chair (edition 3)
    if (f.e3) {
      const borrowL = dk.find((d) => d.action.type === "bourse/chairLoan") ?? null;
      const repayL = dk.find((d) => d.action.type === "bourse/repayChairLoan") ?? null;
      const loanBits: string[] = [];
      if (c.loan) loanBits.push(`<p class="bm-note">You owe ${esc(c.ticker)} <b>${esc(F2(c.loan.principal))}</b>${c.loan.rateBp !== null ? ` at ${(c.loan.rateBp / 100).toFixed(2)}% a year` : ""}; <b>${c.securing}</b> of your ${esc(c.ticker)} are held as its security until it is repaid: they may not be sold or tendered.</p>`);
      if (borrowL && c.room && c.room.room > 0) {
        const max = c.room.room;
        if (!(loanAmt >= 1000 && loanAmt <= max)) loanAmt = max;
        const { cost: _c, ...rest } = borrowL;
        const d: DocketItem = { ...rest, action: { ...(borrowL.action as object), cents: loanAmt } as DocketItem["action"], label: `Borrow ${F(loanAmt)} from ${c.ticker}` };
        loanBits.push(`<div class="mk-line mk-chairloan">${amountRow("mkLoanAmt", loanAmt, max, 1000)}${lineBtn(d, `Borrow ${F(loanAmt)}`, "", false)}</div><span class="mk-hint">Up to ${esc(F(max))} now. ${esc(borrowL.hint ?? "")}</span>`);
      } else if (c.isChair && c.room && c.room.reason) loanBits.push(`<p class="bm-note">No loan from ${esc(c.ticker)} now: ${esc(c.room.reason)}.</p>`);
      if (repayL && c.loan) {
        const max = Math.min(c.loan.principal, (repayL.action as unknown as { cents: number }).cents);
        if (!(repayAmt >= 1 && repayAmt <= max)) repayAmt = max;
        const d: DocketItem = { ...repayL, action: { ...(repayL.action as object), cents: repayAmt } as DocketItem["action"], label: `Repay ${F2(repayAmt)} to ${c.ticker}`, cost: repayAmt };
        loanBits.push(`<div class="mk-line mk-chairloan">${amountRow("mkRepayAmt", repayAmt, max, 1000)}${lineBtn(d, `Repay ${F2(repayAmt)}`, " ll-btn--secondary", false)}</div>`);
      }
      if (loanBits.length) parts.push(`<div class="bm-sec"><span class="bm-k">The Chair's loan</span>${loanBits.join("")}</div>`);
    }
    // a bid for control
    const bid = dk.find((d) => d.action.type === "bourse/tenderOffer");
    if (bid) {
      // the price is the bidder's: the Docket's is the least the engine takes; the escrow (price × shares) caps it
      const a = bid.action as unknown as { priceCents: number; qty: number };
      const id = `bid-${c.ticker}`;
      const step = bidStep(f.e3);
      const hi = bidMax(bid, f.cash);
      const p = clampTo(figures[id], a.priceCents, hi, a.priceCents);
      figures[id] = p;
      const d = bidAt(bid, p, c.q.ref);
      parts.push(
        `<div class="bm-sec" id="mkBid"><span class="bm-k">A bid for control</span><div class="mk-line mk-bidrow">${bid.available !== false ? stepRow(id, num(p, "md", { pence: true, cls: "mk-amt__v" }), p, a.priceCents, hi, step, `ƒ${(step / 100).toFixed(2)} less a share`, `ƒ${(step / 100).toFixed(2)} more a share`) : ""}${lineBtn(d)}</div>${bid.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : ""}</div>`,
      );
    }
    return parts.join("");
  }

  function leverCard(f: MarketFacts, c: BoardFact): string {
    if (!c.levers.length) return "";
    const ls = leverLines(ctx.docket(/^politics\/lever$/), f.st, f.seat, c.ticker, c.isChair);
    const last = c.lastLever ? `<p class="mk-hint" id="mkLeverLast">Last pulled: ${esc(LEVER_TERMS[c.lastLever.lever]?.name ?? c.lastLever.lever)}${c.lastLever.what ? ` (${esc(c.lastLever.what)})` : ""}, by ${esc(c.lastLever.who)}, ${esc(quarterName(c.lastLever.quarter))}${c.lastLever.outcome ? `: ${esc(c.lastLever.outcome)}` : ""}.</p>` : "";
    const used = c.leverUsed ? `<p class="bm-note"><b>Used this quarter.</b> The lever is pulled once a quarter.</p>` : "";
    const kinds = c.levers.map((k) => {
      const t = LEVER_TERMS[k];
      const mine = ls.filter((d) => leverOf(d) === k);
      let act = "";
      if (c.isChair && mine.length) {
        const keyOf = (d: DocketItem) => JSON.stringify(d.action);
        const pick = mine.find((d) => keyOf(d) === leverPick[k]) ?? mine.find((d) => d.available !== false) ?? mine[0]!;
        const chooser =
          mine.length > 1
            ? `<select class="mk-pick" data-mk-pick="${k}" aria-label="${esc(t.name)}: on what">${mine.map((d) => `<option value="${esc(keyOf(d))}"${d === pick ? " selected" : ""}>${esc(d.label)}</option>`).join("")}</select>`
            : `<span class="mk-pick1">${esc(pick.label)}</span>`;
        act = `<div class="mk-line">${chooser}${lineBtn(pick, "Pull the lever", "", false)}</div>${pick.available !== false ? `<span class="mk-hint">${esc(sentence(pick.hint ?? t.terms))}</span>` : ""}`;
      } else if (c.isChair) act = `<p class="mk-hint">Not open now${k === "settleStrike" ? ": there is no tenants' strike in the company's ward" : k === "underwrite" ? ": no Infrastructure Bill is on the agenda" : k === "story" ? ": no rival's scandal is public" : k === "endorse" ? ": there is no election of a Mayor at this quarter-end" : ""}.</p>`;
      return `<li class="mk-lever__k"><b>${esc(t.name)}</b><span class="mk-lever__t">${esc(t.terms)}</span>${act}</li>`;
    });
    const who = c.isChair ? "You chair it: the lever is yours, once a quarter, on your own turn. Every pull is public." : c.chair ? `${esc(c.chair.who)} chairs it: the lever is his, once a quarter, on his own turn. Every pull is public.` : "Nobody chairs it: the lever lies idle.";
    return `<div class="bm-sec mk-lever" id="mkLever"><span class="bm-k">${esc(c.ticker)}'s lever</span><p class="bm-note">${who}</p>${used}<ul class="mk-lever__ks">${kinds.join("")}</ul>${last}</div>`;
  }

  function boardroomR(f: MarketFacts): string {
    const b = board(f);
    const c = b?.companies.find((x) => x.ticker === coSel) ?? null;
    if (!b || !c) return head("The board papers", "Boardroom") + folio(FOLIO.boardroom[1]);
    const holders = c.q.holders.length
      ? c.q.holders.map((h) => `${esc(h.who)} ${h.qty}${b.e3 && h.qty >= c.blockAt && h.qty < c.chairAt ? " (a block)" : ""}`).join(" · ")
      : "no seat holds a tenth";
    const facts =
      `<ul class="ll-leaders bk-facts" id="mkCoFacts">` +
      `<li><span>Shares</span><span class="ll-dots"></span><span>${c.outstanding}${b.e3 ? ` · ${c.chairAt} chair it · ${c.blockAt} a block` : ""}</span></li>` +
      `<li><span>Chair</span><span class="ll-dots"></span><span>${c.chair ? `${esc(c.chair.who)} · ${c.chair.qty}` : "none"}</span></li>` +
      `<li><span>The register (a tenth or more)</span><span class="ll-dots"></span><span>${holders}</span></li>` +
      `<li><span>Yours</span><span class="ll-dots"></span><span>${c.q.held}${c.securing ? ` · ${c.securing} held as security` : ""}</span></li>` +
      `<li><span>Mid</span><span class="ll-dots"></span><span>${esc(F2(c.q.mid))}</span></li>` +
      `<li><span>Company cash</span><span class="ll-dots"></span><span>${esc(F(c.cashCents))}</span></li>` +
      `<li><span>Dividend</span><span class="ll-dots"></span><span>${c.q.payoutBp / 100}% of earnings · last ${esc(F2(c.q.lastDps))} a share</span></li></ul>`;
    const offers = c.offers.map((o) => offerCard(b, o)).join("");
    return (
      head(c.name, c.ticker) +
      `<div class="mk-scroll" id="mkBoardPapers">` +
      facts +
      chairDesk(f, c) +
      (offers ? `<div class="bm-sec"><span class="bm-k">Offers for ${esc(c.ticker)}</span>${offers}</div>` : "") +
      companyActs(c) +
      leverCard(f, c) +
      `</div>` +
      `<div class="ll-preview" id="mkBoardPv" aria-live="polite"></div>` +
      turnR("bonds", "Bonds board") +
      folio(FOLIO.boardroom[1])
    );
  }

  // ------------------------------------------------------------------ III. the bonds board
  function bondsL(f: MarketFacts): string {
    const rows = f.bonds
      .map(
        (b) =>
          `<tr tabindex="${b.id === bondSel ? 0 : -1}" data-mk-bond="${esc(b.id)}" aria-selected="${b.id === bondSel}"><td><b>${esc(couponText(b.couponBp))} ${esc(b.issuerName)}</b><small>${esc(b.id)}${b.status === "defaulted" ? " · in default" : ""}</small></td><td class="n">${esc(quarterName(b.maturityQuarter))}</td><td class="n">${b.outstanding}</td><td class="n">${b.dealer}</td><td class="n">${b.held || "—"}</td></tr>`,
      )
      .join("");
    return (
      head("Chapter III · Market", "Bonds board", "face ƒ100 · coupons quarterly") +
      (f.bonds.length
        ? `<table class="bb-table bm-board" id="mkBondBoard" aria-label="Bonds on the board"><thead><tr><th>Issue</th><th class="n">Matures</th><th class="n">Issued</th><th class="n">Dealer</th><th class="n">Yours</th></tr></thead><tbody>${rows}</tbody></table>`
        : `<p class="bm-note">No bonds are on the board.</p>`) +
      turnL("boardroom", "The Boardroom") +
      folio(FOLIO.bonds[0])
    );
  }
  function bondsR(f: MarketFacts): string {
    const docket = ctx.docket(/^bourse\/(buyBond|sellBond|issueBond)$/);
    const b = f.bonds.find((x) => x.id === bondSel);
    let body = "";
    if (b) {
      if (bondFor !== b.id) {
        bondFor = b.id;
        bondQty = 0;
        bondSellQty = 0;
      }
      const ls = docket.filter((d) => bondOf(d) === b.id).map((d) => unitsLine(f, b, d));
      body =
        `<ul class="ll-leaders bk-facts" id="mkBondFacts">` +
        `<li><span>Issuer</span><span class="ll-dots"></span><span>${esc(b.issuerName)}</span></li>` +
        `<li><span>Coupon</span><span class="ll-dots"></span><span>${esc(couponText(b.couponBp))} a year, paid quarterly</span></li>` +
        `<li><span>Issued · matures</span><span class="ll-dots"></span><span>${esc(quarterName(b.issuedQuarter))} · ${esc(quarterName(b.maturityQuarter))}</span></li>` +
        `<li><span>Units issued · with the dealer</span><span class="ll-dots"></span><span>${b.outstanding} · ${b.dealer}</span></li>` +
        `<li><span>Yours</span><span class="ll-dots"></span><span>${b.held ? `${b.held} (${esc(F(b.held * 10000))} face)` : "none"}</span></li></ul>` +
        `<div class="mk-lines" id="mkBondLines">${
          ls.length
            ? ls
                .map((d) => {
                  const u = (d as DocketItem & { _units?: { id: string; n: number; max: number } })._units;
                  return u
                    ? `<div class="mk-line">${unitsStep(u.id, u.n, u.max)}${lineBtn(d)}</div><span class="mk-hint">${esc(d.hint ?? "")}</span>`
                    : lineBtn(d) + `<span class="mk-hint">${esc(bondHint(d))}</span>`;
                })
                .join("")
            : `<p class="bm-note">No order on this issue is offered now.</p>`
        }</div>`;
    }
    const issue = docket.filter((d) => lineKind(d) === "issueBond");
    const own = issue.length ? `<div class="bm-sec"><span class="bm-k">Your own paper</span><div class="mk-lines" id="mkIssueLines">${issue.map((d) => issueRow(f, d)).join("")}</div></div>` : "";
    return head(b ? b.id : "The bond", b ? `${couponText(b.couponBp)} ${b.issuerName}` : "Bonds") + body + own + `<div class="ll-preview" id="mkBondPv" aria-live="polite"></div>` + turnR("margin", "Margin & shorts") + folio(FOLIO.bonds[1]);
  }

  /** An issue of bonds with the units (up to the Docket's) and the term the player set; the engine's terms for them. */
  function issueRow(f: MarketFacts, d: DocketItem): string {
    if (d.available === false) return lineBtn(d);
    const a = d.action as unknown as { units: number; quarters: number; issuer?: string };
    const key = a.issuer ?? "own";
    const uid = `iss-${key}`, nid = `isn-${key}`;
    const units = clampTo(figures[uid], 1, a.units, a.units);
    const n = ISSUE_TERMS.includes(figures[nid] ?? -1) ? figures[nid]! : a.quarters;
    figures[uid] = units;
    figures[nid] = n;
    const line = issueAt(f.st, f.seat, d, units, n);
    return (
      `<div class="mk-issue">${setKeys(nid, ISSUE_TERMS, n, (v) => `${v} qtrs`, "Term, in quarters")}` +
      `<div class="mk-line">${a.units > 1 ? stepRow(uid, plainNum(units, "md"), units, 1, a.units, 1, "One bond fewer", "One bond more") : ""}${lineBtn(line)}</div>` +
      `<span class="mk-hint">${esc(line.hint ?? "")}</span></div>`
    );
  }

  /**
   * A bond order with the units the player set (ƒ100 face each): the Docket's own buy or sell line for the issue, its
   * units changed and its cash the engine's dealer price for that many (dealerTotal, the figure the trade posts).
   */
  function unitsLine(f: MarketFacts, b: MarketFacts["bonds"][number], d: DocketItem): DocketItem {
    const t = d.action.type;
    if (t !== "bourse/buyBond" && t !== "bourse/sellBond") return d;
    const buy = t === "bourse/buyBond";
    const max = buy ? b.dealer : b.held;
    const dflt = (d.action as unknown as { units: number }).units;
    let n = buy ? bondQty : bondSellQty;
    if (!(n >= 1 && n <= max)) n = buy ? (f.e3 && b.issuer === "EXCHEQUER" ? 1 : Math.min(dflt, max)) : Math.min(dflt, max);
    if (buy) bondQty = n;
    else bondSellQty = n;
    let cash = 0;
    try {
      cash = dealerTotal(f.st, b.id, buy ? 1 : -1, n);
    } catch {
      cash = 0;
    }
    const city = f.e3 && b.issuer === "EXCHEQUER";
    const hint = buy
      ? `${n} × ƒ100 face; ${F2(cash)} in all${city ? ", at the posted yield" : ""}.`
      : `${n} × ƒ100 face; you receive ${F2(cash)}${city ? ": the Exchequer buys its bonds back at 2% under their value" : " at the dealer's bid"}.`;
    return {
      ...d,
      action: { ...(d.action as object), units: n } as DocketItem["action"],
      label: `${buy ? "Buy" : "Sell"} ${n} ${b.id} bond${n === 1 ? "" : "s"}`,
      hint,
      ...(buy ? { cost: cash } : {}),
      _units: { id: buy ? "mkBondBuy" : "mkBondSell", n, max },
    } as DocketItem;
  }

  // ------------------------------------------------------------------ IV. margin and shorts
  function chipsRow(f: MarketFacts, id: string): string {
    return `<div class="bm-tks is-row" role="radiogroup" aria-label="Company" id="${id}">${f.quotes
      .map((q) => `<button type="button" role="radio" class="bm-tk" id="${id}-${esc(q.ticker)}" aria-checked="${q.ticker === marSel}" tabindex="${q.ticker === marSel ? 0 : -1}" data-mk-mt="${esc(q.ticker)}" aria-label="${esc(q.name)}"><b>${esc(q.ticker)}</b></button>`)
      .join("")}</div>`;
  }
  function marginL(f: MarketFacts): string {
    const docket = ctx.docket(/^(bourse\/(buy|repayMargin)|banking\/(marginBorrow|marginSell|repay))$/);
    const mine = new Set(f.margin.filter((m) => m.ticker === marSel).map((m) => m.id));
    const posOf = (d: DocketItem) => String((d.action as unknown as { position?: string }).position ?? "");
    const loans = f.margin.length
      ? `<table class="bb-table" id="mkLoans"><thead><tr><th>Loan</th><th class="n">Pledged</th><th class="n">Rate</th><th class="n">Owed</th></tr></thead><tbody>${f.margin
          .map((m) => `<tr><td><b>${esc(m.ticker)}</b>${m.called ? ' <span class="bm-neg">· margin call</span>' : ""}</td><td class="n">${m.pledged} sh</td><td class="n">${m.rateBp !== null ? (m.rateBp / 100).toFixed(2) + "%" : "—"}</td><td class="n bm-neg">${esc(F2(m.principal))}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="bm-note">You have no margin loan.</p>`;
    const ls = [
      ...linesFor(docket, marSel, "margin"),
      ...docket.filter((d) => (lineKind(d) === "repay" && tickerOf(d) === marSel) || ((d.action.type === "banking/marginSell" || d.action.type === "banking/repay") && mine.has(posOf(d)))),
    ];
    const fxOff = !f.fullExchange ? `<p class="bm-note" id="mkFxOff">Buying on margin is played only with the Full Exchange, and the host has it off.</p>` : "";
    return (
      head("Borrow against your shares", "Margin", `cash ${esc(F2(f.cash))}`) +
      fxOff +
      loans +
      `<div class="bm-sec"><span class="bm-k">Company</span>${chipsRow(f, "mkMarTks")}</div>` +
      `<div class="mk-lines" id="mkMarLines">${ls.length ? ls.map((d) => (d.action.type === "bourse/repayMargin" && d.available !== false ? repayRow(d) : lineBtn(d) + (d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : ""))).join("") : `<p class="bm-note">No margin order on ${esc(marSel)} is offered now.</p>`}</div>` +
      `<div class="ll-preview" id="mkMarPv" aria-live="polite"></div>` +
      turnL("bonds", "Bonds board") +
      folio(FOLIO.margin[0])
    );
  }
  /** A margin repayment in ƒ10 steps, pre-filled with all the Docket's line repays. */
  function repayRow(d: DocketItem): string {
    const a = d.action as unknown as { ticker: string; cents: number };
    const id = `rm-${a.ticker}`;
    const lo = Math.min(1000, a.cents);
    const c = clampTo(figures[id], lo, a.cents, a.cents);
    figures[id] = c;
    const line = repayAt(d, c);
    return `<div class="mk-line mk-repay">${a.cents > lo ? stepRow(id, num(c, "md", { pence: true, cls: "mk-amt__v" }), c, lo, a.cents, 1000, "ƒ10 less", "ƒ10 more") : ""}${lineBtn(line, `Repay ${F2(c)}`)}</div><span class="mk-hint">${esc(d.hint ?? "")}</span>`;
  }

  function marginR(f: MarketFacts): string {
    const docket = ctx.docket(/^bourse\/(short|cover)$/);
    const list = f.shorts.length
      ? `<table class="bb-table" id="mkShorts"><thead><tr><th>Short</th><th class="n">Shares</th><th class="n">Mid</th><th class="n">Collateral</th></tr></thead><tbody>${f.shorts
          .map((s) => `<tr><td><b>${esc(s.ticker)}</b></td><td class="n">−${s.qty}</td><td class="n">${esc(F2(f.quotes.find((q) => q.ticker === s.ticker)?.mid ?? 0))}</td><td class="n">${esc(F2(s.collateral))}</td></tr>`)
          .join("")}</tbody></table>`
      : `<p class="bm-note">You have no short position.</p>`;
    const ls = [...linesFor(docket, marSel, "short"), ...linesFor(docket, marSel, "cover")];
    const q = f.quotes.find((x) => x.ticker === marSel);
    const fxOff = !f.fullExchange ? `<p class="bm-note">Short selling is played only with the Full Exchange, and the host has it off.</p>` : "";
    return (
      head("Borrow shares from M.B.P.", "Short selling", q ? `${esc(q.ticker)} ${esc(F2(q.mid))}` : "") +
      fxOff +
      list +
      `<div class="mk-lines" id="mkShoLines" style="margin-top:22px">${ls.length ? ls.map((d) => lineBtn(d) + (d.available !== false ? `<span class="mk-hint">${esc(d.hint ?? "")}</span>` : "")).join("") : `<p class="bm-note">No short order on ${esc(marSel)} is offered now.</p>`}</div>` +
      `<div class="ll-preview" id="mkShoPv" aria-live="polite"></div>` +
      turnR("market", "Summary") +
      folio(FOLIO.margin[1])
    );
  }

  const RENDER: Record<MarketPage, [(f: MarketFacts) => string, (f: MarketFacts) => string]> = {
    market: [summaryL, summaryR],
    order: [orderL, orderR],
    boardroom: [boardroomL, boardroomR],
    bonds: [bondsL, bondsR],
    margin: [marginL, marginR],
  };

  // ------------------------------------------------------------------ acting: a Docket line, in place
  function pvFor(btn: HTMLElement | null): HTMLElement | null {
    const pg = btn?.closest(".pg") ?? roots[1] ?? null;
    return (pg?.querySelector(".ll-preview") as HTMLElement | null) ?? (roots[1]?.querySelector(".ll-preview") as HTMLElement | null) ?? null;
  }

  async function doLine(d: DocketItem, btn: HTMLElement | null, action = d.action): Promise<void> {
    if (busy) return;
    const pv = pvFor(btn);
    if (d.available === false) {
      sfx("denied");
      if (pv) {
        pv.className = "ll-preview is-refused";
        pv.innerHTML = `<b>${esc(d.label)}</b>: ${esc(sentence(d.reason ?? "Not available now"))}`;
      }
      return;
    }
    busy = true;
    btn?.classList.add("is-busy");
    let r;
    try {
      r = await ctx.propose(action);
    } finally {
      busy = false;
      btn?.classList.remove("is-busy");
    }
    if (!r.ok) {
      sfx("denied");
      if (btn?.dataset.mkSign !== undefined) {
        O.moved = r.code === PRICE_MOVED;
        O.msg = sentence(r.message) + (O.moved ? " The slip now shows the price as it stands; sign again to trade at it." : "");
        O.refused = true;
        // the refusal is the room's newer price: the slip is written again from the view as soon as it arrives
        if (O.moved) chk.key = "";
        host.rerender();
        return;
      }
      host.rerender();
      const pv2 = pvFor(roots[0]?.querySelector(`[data-mk-line]`) ?? null);
      const target = (btn && roots.some((x) => x.contains(btn)) ? pvFor(btn) : pv2) ?? pv;
      if (target) {
        target.className = "ll-preview is-refused";
        target.innerHTML = `<b>${esc(d.label)}</b>: ${esc(sentence(r.message))}`;
      }
      return;
    }
    await ctx.queue.idle();
    if (!host.isOpen()) return;
    const kind = lineKind(d);
    host.rerender();
    // the result, in place: a stamp on the document that did it
    if (kind === "buy" || kind === "sell" || kind === "bell" || btn?.dataset.mkSign !== undefined) {
      /* the slip's FILLED impression is part of its render (data-mk-imp), slammed once */
    } else {
      const page = roots.find((x) => x.querySelector(".mk-lines")) ?? roots[1] ?? null;
      const words: Partial<Record<string, [string, string]>> = {
        margin: ["BORROWED", "blue"],
        repay: ["REPAID", "green"],
        short: ["SOLD SHORT", "red"],
        cover: ["COVERED", "green"],
        buyBond: ["BOUGHT", "blue"],
        sellBond: ["SOLD", "blue"],
        issueBond: ["ISSUED", "blue"],
        payout: ["DECLARED", "blue"],
        chairLoan: [d.action.type === "bourse/repayChairLoan" ? "REPAID" : "ADVANCED", d.action.type === "bourse/repayChairLoan" ? "green" : "blue"],
        lever: ["ENTERED", "red"],
        takeover: [d.action.type === "bourse/tender" ? "TENDERED" : d.action.type === "bourse/withdrawTender" ? "HELD" : "LODGED", "blue"],
        rumour: [d.action.type === "bourse/report" ? "REPORTED" : "PLANTED", "red"],
        ipo: ["LISTED", "blue"],
      };
      const w = words[kind];
      const headEl = page?.querySelector<HTMLElement>(".ll-book__head") ?? null;
      if (w) stamp(headEl, w[0], w[1], undefined, { x: 300, y: 50 });
      sfx("stamp");
    }
  }

  function onCommit(e: Event): void {
    const t = e.target as HTMLElement;
    const go = t.closest<HTMLElement>("[data-mk-go]");
    if (go) {
      if (go.dataset.mkT) {
        O.t = go.dataset.mkT;
        O.filled = null;
        O.msg = "";
        O.refused = false;
      }
      if (go.dataset.mkKind) {
        setKind(go.dataset.mkKind as SlipKind);
        if (go.dataset.mkQty) O.qty = Math.max(1, Number(go.dataset.mkQty));
      }
      const page = go.dataset.mkGo as MarketPage;
      if (page === host.page()) host.rerender();
      else host.turnTo(page);
      return;
    }
    if (t.closest("[data-mk-term]")) {
      ctx.open("terminal", { opener: t.closest("button"), ticker: O.t });
      return;
    }
    const step = t.closest<HTMLElement>("[data-mk-step]");
    if (step) {
      O.qty = Math.max(1, O.qty + Number(step.dataset.mkStep));
      O.filled = null;
      O.msg = "";
      O.refused = false;
      sfx("dial");
      host.rerender();
      return;
    }
    const sign = t.closest<HTMLElement>("[data-mk-sign]");
    if (sign) {
      const d = lines[Number(sign.dataset.mkSign)];
      if (!d || O.filled) return;
      O.msg = "";
      O.refused = false;
      O.note = (O.kind === "short" || O.kind === "cover") && last ? slipTicket(last.st, last.seat, O.t, O.kind, O.qty) : null;
      const action = { ...(d.action as object), qty: O.qty } as DocketItem["action"];
      void doLine({ ...d, available: true }, sign, action);
      return;
    }
    const ln = t.closest<HTMLElement>("[data-mk-line]");
    if (ln) {
      const d = lines[Number(ln.dataset.mkLine)];
      if (d) void doLine(d, ln);
    }
  }
  function onRefuse(e: Event): void {
    const t = e.target as HTMLElement;
    const ln = t.closest<HTMLElement>("[data-mk-line]");
    const d = ln ? lines[Number(ln.dataset.mkLine)] : null;
    if (d) void doLine(d, ln);
  }
  function onClick(e: Event): void {
    const t = e.target as HTMLElement;
    // the Boardroom: a company's papers open on p. 26, in place
    const co = t.closest<HTMLElement>("[data-mk-co]");
    if (co) {
      if (coSel !== co.dataset.mkCo) {
        coSel = co.dataset.mkCo!;
        loanAmt = 0;
        repayAmt = 0;
        sfx("tick", 0.8);
        host.rerender();
        (document.querySelector(`[data-mk-co="${CSS.escape(coSel)}"]`) as HTMLElement | null)?.focus({ preventScroll: true });
      }
      return;
    }
    const hold = t.closest<HTMLElement>("[data-mk-hold]");
    if (hold) {
      const id = hold.dataset.mkHold!;
      if (holding.has(id)) holding.delete(id);
      else holding.add(id);
      sfx("paper");
      host.rerender();
      return;
    }
    const amt = t.closest<HTMLElement>("[data-mk-amt]");
    if (amt) {
      if (amt.getAttribute("aria-disabled") === "true") return sfx("denied");
      const d = Number(amt.dataset.d);
      const id = amt.dataset.mkAmt!;
      if (id === "mkLoanAmt") loanAmt = Math.max(1000, loanAmt + d);
      else if (id === "mkRepayAmt") repayAmt = Math.max(1000, repayAmt + d);
      else {
        // the player's figure on a line, within the bounds the row was drawn with
        const lo = Number(amt.dataset.lo), hi = Number(amt.dataset.hi);
        figures[id] = Math.max(lo, Math.min(hi, (figures[id] ?? lo) + d));
      }
      sfx("dial");
      host.rerender();
      return;
    }
    const set = t.closest<HTMLElement>("[data-mk-set]");
    if (set) {
      const id = set.dataset.mkSet!;
      const v = Number(set.dataset.v);
      if (figures[id] !== v) {
        figures[id] = v;
        sfx("click");
        host.rerender();
      }
      return;
    }
    const un = t.closest<HTMLElement>("[data-mk-units]");
    if (un) {
      if (un.getAttribute("aria-disabled") === "true") return sfx("denied");
      const d = Number(un.dataset.d);
      if (un.dataset.mkUnits === "mkBondBuy") bondQty = Math.max(1, bondQty + d);
      else bondSellQty = Math.max(1, bondSellQty + d);
      sfx("dial");
      host.rerender();
      return;
    }
    // a register key that is a Docket line (the dividend keys): kit v2 leaves radios to their own handler
    const rk = t.closest<HTMLElement>("[role=radio][data-mk-line]");
    if (rk) {
      const d = lines[Number(rk.dataset.mkLine)];
      if (d) void doLine(d, rk);
      return;
    }
    const tk = t.closest<HTMLElement>("[data-mk-t][role=radio]");
    if (tk) {
      if (O.t !== tk.dataset.mkT) {
        O.t = tk.dataset.mkT!;
        O.filled = null;
        O.msg = "";
        O.refused = false;
        sfx("tick", 0.8);
        host.rerender();
        document.getElementById("mkTk-" + O.t)?.focus({ preventScroll: true });
      }
      return;
    }
    const sd = t.closest<HTMLElement>("[data-mk-side]");
    if (sd) {
      if (sd.getAttribute("aria-disabled") === "true") return sfx("denied");
      const v = sd.dataset.mkSide as SlipKind;
      if (O.kind !== v) {
        setKind(v);
        O.filled = null;
        O.msg = "";
        O.refused = false;
        if (v === "sell" && last) {
          const n = sellableOf(ctx.docket(/^bourse\/sell$/), O.t);
          if (n) O.qty = Math.min(O.qty, n);
        }
        // Cover starts at the whole short; the chips and the stepper take it down
        if (v === "cover" && last) {
          const have = last.shorts.find((x) => x.ticker === O.t)?.qty ?? 0;
          if (have) O.qty = have;
        }
        sfx("click");
        host.rerender();
      }
      return;
    }
    const qc = t.closest<HTMLElement>("[data-mk-qty]");
    if (qc) {
      O.qty = Number(qc.dataset.mkQty);
      O.filled = null;
      O.msg = "";
      O.refused = false;
      sfx("dial");
      host.rerender();
      return;
    }
    const mt = t.closest<HTMLElement>("[data-mk-mt]");
    if (mt) {
      if (marSel !== mt.dataset.mkMt) {
        marSel = mt.dataset.mkMt!;
        sfx("tick", 0.8);
        host.rerender();
        document.getElementById("mkMarTks-" + marSel)?.focus({ preventScroll: true });
      }
      return;
    }
    const bd = t.closest<HTMLElement>("[data-mk-bond]");
    if (bd) {
      if (bondSel !== bd.dataset.mkBond) {
        bondSel = bd.dataset.mkBond!;
        sfx("tick", 0.8);
        host.rerender();
      }
      return;
    }
    const tip = t.closest<HTMLElement>("[data-mk-tip]");
    if (tip) {
      const on = tip.getAttribute("aria-pressed") !== "true";
      tip.setAttribute("aria-pressed", String(on));
      sfx("paper");
    }
    // a holdings row: Enter / click writes a slip for it
    const row = t.closest<HTMLElement>("tr[data-mk-go]");
    if (row) row.dispatchEvent(new CustomEvent("ll-commit", { bubbles: true }));
  }
  function onChange(e: Event): void {
    const t = e.target as HTMLSelectElement;
    const k = t.dataset?.mkPick as LeverKind | undefined;
    if (!k) return;
    leverPick[k] = t.value;
    sfx("tick", 0.6);
    host.rerender();
    document.querySelector<HTMLElement>(`[data-mk-pick="${k}"]`)?.focus({ preventScroll: true });
  }
  function onInput(e: Event): void {
    const t = e.target as HTMLInputElement;
    if (t.id !== "mkQty") return;
    const v = Math.floor(Number(t.value.replace(/\D/g, "")));
    if (!(v >= 1)) return;
    O.qty = v;
    O.filled = null;
    O.msg = "";
    O.refused = false;
    const caret = t.selectionStart;
    host.rerender();
    const n = document.getElementById("mkQty") as HTMLInputElement | null;
    if (n) {
      n.focus({ preventScroll: true });
      try {
        if (caret !== null) n.setSelectionRange(caret, caret);
      } catch {
        /* number inputs */
      }
    }
  }
  function onKey(e: KeyboardEvent): void {
    const t = e.target as HTMLElement;
    if (t.matches?.("tr[data-mk-go], tr[data-mk-bond], tr[data-mk-co]") && (e.key === "Enter" || e.key === " ")) {
      e.preventDefault();
      t.click();
      return;
    }
    const grp = t.closest?.<HTMLElement>("[role=radiogroup]");
    if (grp && t.matches("[role=radio]")) {
      const d = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key];
      if (!d) return;
      e.preventDefault();
      const items = [...grp.querySelectorAll<HTMLElement>("[role=radio]")].filter((x) => x.getAttribute("aria-disabled") !== "true");
      const k = items.indexOf(t);
      items[(k + d + items.length) % items.length]?.click();
      return;
    }
    if (t.id === "mkQty" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      O.qty = Math.max(1, O.qty + (e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 10 : 1));
      O.filled = null;
      sfx("dial");
      host.rerender();
      document.getElementById("mkQty")?.focus({ preventScroll: true });
    }
  }

  /** Static impressions on the documents ([data-mk-imp]), as the Book's binding draws its own; a fresh fill slams once. */
  function impressions(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>("[data-mk-imp]").forEach((h) => {
      if (h.querySelector(".ll-impress")) return;
      const slam = O.slam;
      O.slam = false;
      try {
        LLk()?.cards?.impress?.(h, { text: h.dataset.mkImp, sub: h.dataset.mkImpSub, color: "blue", shape: "rect", size: 150, tilt: -6, opacity: 0.86, slam, sound: slam });
      } catch {
        /* the impression is a nicety */
      }
    });
  }

  function attach(root: HTMLElement): void {
    const r = root as HTMLElement & { _mkWired?: boolean };
    if (r._mkWired) return;
    r._mkWired = true;
    root.addEventListener("ll-commit", onCommit);
    root.addEventListener("ll-refuse", onRefuse);
    root.addEventListener("click", onClick);
    root.addEventListener("input", onInput);
    root.addEventListener("change", onChange);
    root.addEventListener("keydown", onKey);
  }

  return {
    id: "market",
    pages: MARKET_PAGES,
    first: "market",
    folio: (p) => FOLIO[p],
    render(page, pgL, pgR) {
      const f = facts();
      if (!f) {
        pgL.innerHTML = head("Chapter III", "Market", "", false);
        pgR.innerHTML = "";
        return;
      }
      lines = [];
      roots = [pgL, pgR];
      attach(pgL);
      attach(pgR);
      const fid = document.activeElement && (pgL.contains(document.activeElement) || pgR.contains(document.activeElement)) ? document.activeElement.id : null;
      const [l, r] = RENDER[page] ?? RENDER.market;
      pgL.innerHTML = l(f);
      pgR.innerHTML = r(f);
      pgL.dataset.mkPage = page;
      pgR.dataset.mkPage = page;
      pgL.classList.add("mk-pg");
      pgR.classList.add("mk-pg");
      hydrate(pgL);
      hydrate(pgR);
      impressions(pgL);
      if (fid) document.getElementById(fid)?.focus({ preventScroll: true });
    },
    sub() {
      const f = last ?? readMarket(ctx.view());
      if (!f) return "";
      const n = f.quotes.reduce((s, q) => s + q.held, 0);
      return n ? `${n} share${n === 1 ? "" : "s"}` : f.bondUnits ? `${f.bondUnits} bonds` : "no shares";
    },
    backOf: (p) => (p === "market" ? null : "market"),
    select(arg) {
      if (typeof arg === "string") return (MARKET_PAGES as string[]).includes(arg) ? (arg as MarketPage) : "market";
      if (!arg) return "market";
      if (arg.ticker) {
        O.t = arg.ticker;
        marSel = arg.ticker;
        coSel = arg.ticker;
      }
      if (arg.side) setKind(arg.side);
      if (typeof arg.qty === "number" && arg.qty > 0) O.qty = Math.floor(arg.qty);
      if (arg.bond) bondSel = arg.bond;
      if (arg.ticker || arg.side || arg.qty) {
        O.filled = null;
        O.msg = "";
        O.refused = false;
      }
      return arg.page && (MARKET_PAGES as string[]).includes(arg.page) ? arg.page : arg.ticker || arg.side ? "order" : arg.bond ? "bonds" : "market";
    },
    key(e) {
      if ((e.key === "t" || e.key === "T") && !e.repeat) {
        ctx.open("terminal", { ticker: O.t });
        return true;
      }
      return false;
    },
    dispose() {
      offs.forEach((f) => f());
    },
  };
}

/** Lines the chapter uses, exported for tests. */
export const _internal = { tickerOf };
