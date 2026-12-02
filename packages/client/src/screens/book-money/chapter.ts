/**
 * Book Chapter II, Money, as a chapter module the Book shell calls (src/screens/book). The shell keeps the binding,
 * the tabs, the page turn and the keys; this module draws the chapter's pages into the spread, handles their controls,
 * and opens every action as a sheet over the page (sheet.ts).
 *
 *   const money = createMoneyChapter({ ctx, book, turnTo, current });
 *   money.pages                 the page ids, in order: money (the summary), loans, credit, mortgages, harbour
 *   money.owns(id)              true for those ids
 *   money.fill(sec, id, side)   draw one half of a spread (innerHTML + kit v2 hydrate); call it from the turn's apply
 *   money.back(id)              where Esc / right-click / ⌫ go from a page (a detail page → "money"; null on the summary)
 *   money.resolve(arg)          a page for ctx.open("book", arg): "loans", {page, square, position, sheet}
 *   money.onView()              the view changed: an open sheet re-reads it (the shell re-renders the pages)
 *   money.tabSub()              the line under the chapter's tab (a fact)
 *   money.closeSheet()          close an open sheet (true if one was open)
 *
 * THE CLIENT NEVER COMPUTES A RULE: every button is a Docket line, every figure the view's or the engine's reader.
 */
import type { DocketItem } from "@lien/engine";
import type { ScreenContext } from "../../game/screens";
import { instantMs } from "../../game/motion";
import { registeredScreens } from "../../game/screens";
import { instalmentOf, quarterLabel, readMoney, type MoneyFacts } from "./facts";
import { A, availableFirst, borrowLines, hmBorrowLines, hmKindLines, mortgageLines, repayLines } from "./lines";
import { esc, hydrate, LL, sfx } from "./kitx";
import { MONEY_FOLIO, MONEY_PAGES, moneyPageHTML, moneyTabSub, previewHTML, type MoneyPageCtx, type MoneyPageId } from "./pages";
import { ActionSheet, type SheetSpec } from "./sheet";
import { florins } from "../../game/money";
import { hasTelephone, myCalls } from "../board/telephone-model";
import { seenCalls } from "../board/telephone";

export type { MoneyPageId } from "./pages";

export interface MoneyHost {
  ctx: Pick<ScreenContext, "view" | "docket" | "propose" | "desk" | "queue" | "open" | "bus" | "stage"> & Partial<Pick<ScreenContext, "check">>;
  /** The shell's Book (binding.js makeBook): its panel element, the spread and the two pages. */
  book: { el: HTMLElement; spread: HTMLElement; pgL: HTMLElement; pgR: HTMLElement; isOpen(): boolean };
  /** The shell's page turn (it keeps the direction, the leaves, the tab and the focus). */
  turnTo(page: MoneyPageId, o?: { keyboard?: boolean; focus?: string }): void;
  /** The shell's current page id. */
  current(): string;
}

export interface MoneyChapter {
  readonly pages: readonly MoneyPageId[];
  readonly first: MoneyPageId;
  readonly folio: Record<MoneyPageId, [number, number]>;
  owns(id: string): id is MoneyPageId;
  fill(sec: HTMLElement, id: MoneyPageId, side: "L" | "R"): void;
  back(id: string): MoneyPageId | null;
  resolve(arg: unknown): MoneyPageId | null;
  onView(): void;
  tabSub(): string;
  closeSheet(): boolean;
  /** For scripted checks. */
  readonly debug: Record<string, unknown>;
  dispose(): void;
}

const F = (c: number) => florins(c);
const F2 = (c: number) => florins(c, { pence: "always" });
const li = (k: string, v: string, cls = "") => `<li${cls ? ` class="${cls}"` : ""}><span>${esc(k)}</span><span class="ll-dots"></span><span>${v}</span></li>`;
const cashLi = (c: number) => `<li><span>Cash in hand</span><span class="ll-dots"></span><span data-shcash>${esc(F2(c))}</span></li>`;

export function createMoneyChapter(host: MoneyHost): MoneyChapter {
  const { ctx, book } = host;
  let selLoan: string | null = null;
  let selDeed: number | null = null;
  let hmOpen = false;
  const linesOf = new WeakMap<HTMLElement, DocketItem[]>();
  const offs: Array<() => void> = [];

  const facts = (): MoneyFacts | null => {
    const v = ctx.view();
    return v ? readMoney(v) : null;
  };
  const owns = (id: string): id is MoneyPageId => (MONEY_PAGES as string[]).includes(id);

  // ------------------------------------------------------------------ the sheet
  const mount = book.el.parentElement ?? ctx.stage;
  const sheet = new ActionSheet({
    mount,
    parent: book.el,
    desk: ctx.desk as never,
    propose: (a) => ctx.propose(a),
    ...(ctx.check ? { check: (a: DocketItem["action"]) => ctx.check!(a) } : {}),
    idle: () => ctx.queue.idle(),
    cash: () => facts()?.cash ?? 0,
  });
  sheet.onClosed = () => {
    // focus back on the page the sheet was opened from
    if (book.isOpen()) refresh();
  };

  function loanOf(f: MoneyFacts, pos: string) {
    return [...f.loans, ...f.hm.notes].find((l) => l.id === pos) ?? null;
  }


  // ------------------------------------------------------------------ edition 3: asking the table, bidding on a request
  const ask = { cents: 0, quarters: 4, pledge: [] as number[] };
  let bidRate = 0;
  const pctOf = (bp: number) => `${(bp / 100).toFixed(2)}%`;
  const stepper = (field: string, text: string, canDown: boolean, canUp: boolean, label: string) =>
    `<span class="bkm-fstep"><button class="ll-ibtn ll-ibtn--s" type="button" data-mfield="${field}" data-v="-1" aria-label="${esc(label)} down"${canDown ? "" : ' aria-disabled="true"'}>−</button><span class="ll-num ll-num--md">${esc(text)}</span><button class="ll-ibtn ll-ibtn--s" type="button" data-mfield="${field}" data-v="1" aria-label="${esc(label)} up"${canUp ? "" : ' aria-disabled="true"'}>+</button></span>`;
  const row = (label: string, html: string) => `<div class="bkm-formrow"><span class="bkm-field__label">${esc(label)}</span>${html}</div>`;

  function askSpec(line: DocketItem): SheetSpec {
    const a = A(line);
    ask.cents = Number(a.cents) || 0;
    ask.quarters = Number(a.quarters) || 4;
    ask.pledge = Array.isArray(a.pledge) ? [...(a.pledge as number[])] : [];
    const tpl = line;
    return {
      id: "askTable",
      eyebrow: "The table · a loan between players",
      title: "Ask the table",
      ref: "SEALED BIDS",
      facts: () => {
        const g = facts();
        if (!g) return "";
        const pv = g.table.pledgeable.filter((d) => ask.pledge.includes(d.sq)).reduce((x, d) => x + d.assessed, 0);
        return (
          cashLi(g.cash) +
          li("Instalments", `${ask.quarters} equal payments, one at each quarter's close`) +
          li("Pledged", ask.pledge.length ? `${esc(F(pv))} assessed, of at most ${esc(F(g.table.pledgeMaxX * ask.cents))}` : "nothing: unsecured") +
          li("The bids", "sealed; the lowest rate lends at the start of your next turn") +
          li("With no bid", "the bank lends at its own rate, within its limit")
        );
      },
      fields: () => {
        const g = facts();
        if (!g) return "";
        const T = g.table;
        const pl = T.pledgeable
          .map((d) => `<button class="ll-btn ll-btn--sm ll-btn--secondary" type="button" data-mfield="pledge" data-v="${d.sq}" aria-pressed="${ask.pledge.includes(d.sq)}">${esc(d.name)} · ${esc(F(d.assessed))}</button>`)
          .join("");
        const terms = T.terms.map((q) => `<button class="ll-regkey" type="button" role="radio" data-mfield="term" data-v="${q}" aria-checked="${q === ask.quarters}">${q} quarters</button>`).join("");
        return (
          row("Sum", stepper("sum", F(ask.cents), ask.cents - T.stepCents >= T.minCents, true, "The sum")) +
          row("Term", `<div class="ll-regkeys bkm-seg" role="radiogroup" aria-label="Term">${terms}</div>`) +
          row("Pledge", pl ? `<div class="bkm-pledges">${pl}</div>` : `<span class="bkm-note">No free deed to pledge: the request is unsecured.</span>`)
        );
      },
      onField: (el) => {
        const g = facts();
        if (!g) return false;
        const v = Number(el.dataset.v);
        switch (el.dataset.mfield) {
          case "sum":
            ask.cents = Math.max(g.table.minCents, ask.cents + v * g.table.stepCents);
            return true;
          case "term":
            ask.quarters = v;
            return true;
          case "pledge":
            ask.pledge = ask.pledge.includes(v) ? ask.pledge.filter((x) => x !== v) : [...ask.pledge, v].sort((x, y) => x - y);
            return true;
        }
        return false;
      },
      check: true,
      lines: () => {
        const cur = ctx.docket().find((d) => String(A(d).type) === "banking/askTable") ?? tpl;
        const action = { ...(cur.action as object), cents: ask.cents, quarters: ask.quarters, pledge: [...ask.pledge] } as DocketItem["action"];
        return [{ ...cur, action, label: `Ask the table for ${F(ask.cents)} over ${ask.quarters} quarters`, hint: "Bids are sealed; the lowest rate wins at the start of your next turn" }];
      },
      start: null,
      stamp: (d) => ({ kind: "filed", verb: "POST", amount: d.available === false ? "" : F(Number(A(d).cents)) }),
      caption: "The notice goes up",
      doneText: (d) => `Posted: ${F(Number(A(d).cents))} over ${A(d).quarters} quarters, before the table until the start of your next turn`,
    };
  }

  function bidSpec(line: DocketItem): SheetSpec | null {
    const id = String(A(line).request ?? "");
    const f = facts();
    const r = f?.table.requests.find((x) => x.id === id);
    if (!f || !r) return null;
    bidRate = r.myBidBp ?? (Number(A(line).rateBp) || r.ceilingBp);
    return {
      id: "bid:" + id,
      eyebrow: `The table · ${r.who}'s request`,
      title: `Bid to lend ${F(r.cents)}`,
      ref: id,
      facts: () => {
        const g = facts();
        const q = g?.table.requests.find((x) => x.id === id);
        if (!g || !q) return g ? cashLi(g.cash) + li("The request", "settled or withdrawn") : "";
        const pay = instalmentOf(q.cents, bidRate, q.quarters);
        return (
          cashLi(g.cash) +
          li("The sum", `${esc(F(q.cents))} over ${q.quarters} quarters`) +
          li("Security", q.pledge.length ? `${esc(q.pledge.map((x) => x.name).join(", "))} · assessed ${esc(F(q.pledgeValue))}` : "none: unsecured") +
          li(`At ${pctOf(bidRate)} a year`, `${q.quarters} payments of ${esc(F2(pay))} to you`) +
          li("Bids", `sealed, from ${pctOf(q.floorBp)} to ${pctOf(q.ceilingBp)}; the lowest lends`) +
          li("Settled", `at the start of ${esc(q.who)}'s next turn`) +
          (q.myBidBp !== null ? li("Your standing bid", pctOf(q.myBidBp)) : "")
        );
      },
      fields: () => {
        const g = facts();
        const q = g?.table.requests.find((x) => x.id === id);
        if (!g || !q) return "";
        return row("Rate, a year", stepper("rate", pctOf(bidRate), bidRate - g.table.rateStepBp >= q.floorBp, bidRate + g.table.rateStepBp <= q.ceilingBp, "The rate"));
      },
      onField: (el) => {
        const g = facts();
        const q = g?.table.requests.find((x) => x.id === id);
        if (!g || !q || el.dataset.mfield !== "rate") return false;
        bidRate = Math.min(q.ceilingBp, Math.max(q.floorBp, bidRate + Number(el.dataset.v) * g.table.rateStepBp));
        return true;
      },
      check: true,
      lines: () => {
        const cur = ctx.docket().find((d) => String(A(d).type) === "banking/bidLoan" && A(d).request === id);
        if (!cur) return [];
        const action = { ...(cur.action as object), rateBp: bidRate } as DocketItem["action"];
        return [{ ...cur, action, label: `Bid ${pctOf(bidRate)} a year to lend ${r.who === "You" ? "" : r.who + " "}${F(r.cents)}`, hint: "Sealed; the lowest bid lends at the start of the asker's next turn" }];
      },
      start: null,
      stamp: (d) => ({ kind: "filed", verb: "BID", amount: d.available === false ? "" : pctOf(Number(A(d).rateBp)) }),
      caption: "Sealed in an envelope",
      doneText: (d) => `Sealed: your bid of ${pctOf(Number(A(d).rateBp))} a year`,
    };
  }

  function specFor(kind: string, line: DocketItem | null, o: { pos?: string; sq?: number } = {}): SheetSpec | null {
    const f = facts();
    if (!f) return null;
    const type = line ? String(A(line).type) : "";
    if (kind === "ask" && line) return askSpec(line);
    if (kind === "bid" && line) return bidSpec(line);
    if (kind === "borrow") {
      return {
        id: "borrow",
        eyebrow: "The Merchant Bank of Porthaven",
        title: "A term loan",
        ref: "MBP · TERM",
        facts: () => {
          const g = facts();
          if (!g) return "";
          const owedBank = g.loans.filter((l) => /Merchant Bank/.test(l.lender)).reduce((a, l) => a + l.owed, 0);
          return cashLi(g.cash) + li("Owed to the bank now", esc(F2(owedBank))) + li("Your grade", `<span class="ll-rating ll-rating--sm" data-grade="${esc(g.grade || "—")}">${esc(g.grade || "—")}</span>`);
        },
        lines: () => borrowLines(ctx.docket()),
        axes: [
          { label: "Amount", key: (d) => String(A(d).cents), text: (d) => F(Number(A(d).cents)) },
          { label: "Term", key: (d) => String(A(d).quarters), text: (d) => `${A(d).quarters} qtrs` },
        ],
        start: line,
        stamp: (d) => ({ kind: "signed", verb: "SIGN", amount: d.available === false ? "" : F(Number(A(d).cents)) }),
        caption: "The bank's stamp",
        doneText: (d) => `Signed: ${F(Number(A(d).cents))} from the bank over ${A(d).quarters} quarters`,
      };
    }
    if (kind === "repay") {
      const pos = o.pos ?? String(line ? A(line).position : "");
      const isHm = f.hm.loan?.id === pos;
      const title = isHm ? "Pay the Harbourmaster" : `Repay · ${loanOf(f, pos)?.title ?? "the loan"}`;
      return {
        id: "repay:" + pos,
        eyebrow: isHm ? "The Harbourmaster · by telephone" : `${loanOf(f, pos)?.lender.replace(/^the /, "The ") ?? "The lender"} · ${pos}`,
        title,
        ref: pos,
        facts: () => {
          const g = facts();
          if (!g) return "";
          if (isHm) {
            const L = g.hm.loan;
            return cashLi(g.cash) + (L ? li("Owed to him now", `<span class="ll-owe">${esc(F2(L.owed))}</span>`) + li("Due", L.dueQuarter !== null ? `close of ${esc(quarterLabel(L.dueQuarter))}` : "—") : li("Owed to him now", "nothing"));
          }
          const l = loanOf(g, pos);
          if (!l) return cashLi(g.cash) + li("Owed on it now", "nothing: repaid");
          return (
            cashLi(g.cash) +
            li("Still owed", esc(F2(l.principal))) +
            li("Owed now", `<span class="ll-owe">${esc(F2(l.owed))}</span>`) +
            (l.next ? li(`Due at the close of ${quarterLabel(l.next.quarter)}`, esc(F2(l.next.cents))) : "")
          );
        },
        lines: () => repayLines(ctx.docket(), pos),
        axes: [
          {
            label: "Pay",
            key: (d) => String(A(d).cents),
            text: (d) => (/in full/.test(d.label) ? `In full · ${F(Number(A(d).cents))}` : `${F(Number(A(d).cents))} toward it`),
          },
        ],
        start: line,
        stamp: (d) => ({ kind: "paid", verb: "PAY", amount: d.available === false ? "" : F(Number(A(d).cents)) }),
        caption: isHm ? "His receipt" : "The bank's receipt",
        doneText: (d) => `Paid ${F(Number(A(d).cents))}`,
      };
    }
    if (kind === "mortgage") {
      const sq = o.sq ?? Number(line ? A(line).square : NaN);
      return {
        id: "mortgage:" + sq,
        eyebrow: "The Merchant Bank · mortgages",
        title: line && /redeem$/.test(type) ? `Redeem ${f.deeds.find((d) => d.sq === sq)?.name ?? "the deed"}` : `Mortgage ${f.deeds.find((d) => d.sq === sq)?.name ?? "the deed"}`,
        ref: `DEED No. ${sq}`,
        facts: () => {
          const g = facts();
          const d = g?.deeds.find((x) => x.sq === sq);
          if (!g || !d) return g ? cashLi(g.cash) : "";
          return (
            cashLi(g.cash) +
            (d.mortgaged
              ? li("Owed on its mortgage", `<span class="ll-owe">${esc(F2(d.claim))}</span>`) + li("Rate", d.rateBp !== null ? `${(d.rateBp / 100).toFixed(2)}% a year, floating` : "—")
              : li("Printed mortgage value", esc(F(d.mortgageValue))) + li("Mortgaged", "no"))
          );
        },
        lines: () => mortgageLines(ctx.docket(), sq),
        axes: [{ label: "", key: (d) => String(A(d).type), text: (d) => (/redeem$/.test(String(A(d).type)) ? "Redeem" : "Mortgage") }],
        start: line,
        stamp: (d) => (/redeem$/.test(String(A(d).type)) ? { kind: "paid", verb: "REDEEM", amount: d.cost ? F(d.cost) : "" } : { kind: "lien", verb: "MORTGAGE" }),
        caption: "The registry's stamp",
        doneText: (d) => (/redeem$/.test(String(A(d).type)) ? "Redeemed: the deed is clear" : "Mortgaged: the lien is registered"),
      };
    }
    if (kind === "hmBorrow") {
      return {
        id: "hmBorrow",
        eyebrow: "The Harbourmaster · by telephone",
        title: "Ring the Harbourmaster",
        ref: "PH-0013",
        facts: () => {
          const g = facts();
          if (!g) return "";
          return cashLi(g.cash) + li("Owed to him now", g.hm.loan ? `<span class="ll-owe">${esc(F2(g.hm.loan.owed))}</span>` : "nothing");
        },
        lines: () => hmBorrowLines(ctx.docket()),
        axes: [{ label: "How much", key: (d) => String(A(d).cents), text: (d) => F(Number(A(d).cents)) }],
        start: line,
        stamp: (d) => ({ kind: "accepted", verb: "TAKE", amount: d.available === false ? "" : F(Number(A(d).cents)), danger: true }),
        caption: "No paperwork",
        doneText: (d) => `Taken: ${F(Number(A(d).cents))} from the Harbourmaster`,
      };
    }
    if (kind === "hmKind") {
      return {
        id: "hmKind",
        eyebrow: "The Harbourmaster · by telephone",
        title: "Settle in kind",
        ref: "PH-0013",
        facts: () => {
          const g = facts();
          if (!g) return "";
          return cashLi(g.cash) + li("Owed to him now", g.hm.loan ? `<span class="ll-owe">${esc(F2(g.hm.loan.owed))}</span>` : "nothing");
        },
        lines: () => availableFirst(hmKindLines(ctx.docket())),
        axes: [{ label: "With", key: (d) => JSON.stringify(A(d).asset), text: (d) => d.label.replace(/^Settle with (the deed to )?/, "") }],
        start: line,
        stamp: () => ({ kind: "paid", verb: "SETTLE", danger: true }),
        caption: "His receipt",
        doneText: (d) => d.label.replace(/^Settle/, "Settled"),
      };
    }
    if ((kind === "hmOne" || kind === "one") && line) {
      const key = JSON.stringify(line.action);
      const t = type;
      const ST: Record<string, { kind: string; verb: string; danger?: boolean }> = {
        "banking/hmSetRollover": { kind: "filed", verb: "FILE" },
        "banking/hireBodyguards": { kind: "paid", verb: "PAY" },
        "banking/payPoliceChief": { kind: "paid", verb: "PAY", danger: true },
        "banking/hmReport": { kind: "filed", verb: "REPORT", danger: true },
        "banking/smuggle": { kind: "accepted", verb: "RUN IT", danger: true },
        "banking/refuseFavour": { kind: "denied", verb: "REFUSE" },
        "property/payArrears": { kind: "paid", verb: "PAY" },
        "events/setAssessorPreference": { kind: "filed", verb: "FILE" },
        "banking/withdrawRequest": { kind: "filed", verb: "WITHDRAW" },
        "contracts/repayLoan": { kind: "paid", verb: "REPAY" },
      };
      const EYE: Record<string, string> = {
        "property/payArrears": "The Treasury · land tax",
        "events/setAssessorPreference": "The Assessor’s Office · Square 4",
        "banking/withdrawRequest": "The table · your request",
        "contracts/repayLoan": "A loan between players · its contract",
      };
      return {
        id: kind + ":" + t,
        eyebrow: kind === "one" ? EYE[t] ?? "The Treasury" : "The Harbourmaster",
        title: line.label,
        facts: () => {
          const g = facts();
          if (!g) return "";
          if (kind === "one") return cashLi(g.cash);
          return cashLi(g.cash) + li("Owed to him now", g.hm.loan ? `<span class="ll-owe">${esc(F2(g.hm.loan.owed))}</span>` : "nothing");
        },
        lines: () => {
          const dk = ctx.docket();
          return dk.filter((d) => JSON.stringify(d.action) === key || String(A(d).type) === t).slice(0, 1);
        },
        start: line,
        stamp: (d) => ({ ...(ST[t] ?? { kind: "approved", verb: "STAMP" }), amount: d.cost && d.available !== false ? F(d.cost) : "" }),
        caption: t === "banking/hmReport" ? "The desk sergeant" : t === "property/payArrears" ? "The Treasury's stamp" : t === "banking/withdrawRequest" ? "The notice comes down" : t === "contracts/repayLoan" ? "The lender's receipt" : "The stamp lands here",
        doneText: (d) => d.label,
      };
    }
    return null;
  }

  function openSheet(kind: string, line: DocketItem | null, o: { pos?: string; sq?: number } = {}): boolean {
    const spec = specFor(kind, line, o);
    if (!spec) return false;
    LL()?.tag?.hide?.();
    sheet.open(spec);
    return true;
  }

  // ------------------------------------------------------------------ drawing
  function pageCtx(): MoneyPageCtx | null {
    const f = facts();
    if (!f) return null;
    const all = [...f.loans, ...f.hm.notes];
    if (!all.some((l) => l.id === selLoan)) selLoan = all[0]?.id ?? null;
    if (!f.deeds.some((d) => d.sq === selDeed)) selDeed = f.deeds.find((d) => d.mortgaged)?.sq ?? f.deeds[0]?.sq ?? null;
    const v = ctx.view();
    return { f, docket: ctx.docket(), lines: [], selLoan, selDeed, hmOpen, calls: myCalls(v, seenCalls), telephone: hasTelephone(v) };
  }

  function fill(sec: HTMLElement, id: MoneyPageId, side: "L" | "R"): void {
    const P = pageCtx();
    if (!P) {
      sec.innerHTML = "";
      return;
    }
    sec.innerHTML = moneyPageHTML(id, side, P);
    linesOf.set(sec, P.lines);
    hydrate(sec);
  }

  /** Re-draw the open spread in place (a selection, an open sheet closing): no page turn. */
  function refresh(): void {
    const cur = host.current();
    if (!owns(cur) || !book.isOpen()) return;
    const fid = document.activeElement && book.el.contains(document.activeElement) ? document.activeElement.id : null;
    fill(book.pgL, cur, "L");
    fill(book.pgR, cur, "R");
    if (fid) document.getElementById(fid)?.focus({ preventScroll: true });
  }

  const lineAt = (btn: HTMLElement): DocketItem | null => {
    const sec = btn.closest<HTMLElement>(".pg") ?? (btn.closest("#" + book.pgL.id) ? book.pgL : book.pgR);
    const ls = linesOf.get(sec) ?? linesOf.get(book.pgL) ?? [];
    return ls[Number(btn.dataset.mline)] ?? null;
  };

  function almanac(el: HTMLElement): void {
    const section = el.dataset.malm ?? "";
    const chapter = el.dataset.almCh ?? "";
    el.dispatchEvent(new CustomEvent("ll-almanac", { bubbles: true, detail: { chapter, section } }));
    if (registeredScreens().some((m) => m.id === "almanac")) ctx.open("almanac", { chapter, section });
    else {
      try {
        LL()?.tag?.show?.(el, true);
      } catch {
        /* the hang tag names the chapter */
      }
    }
  }

  // ------------------------------------------------------------------ controls on the pages
  const onCommit = (e: Event) => {
    const t = e.target as HTMLElement;
    if (!owns(host.current())) return;
    const kb = ((e as CustomEvent).detail && (e as CustomEvent).detail.via !== "press") || false;
    const go = t.closest<HTMLElement>("[data-mgo]");
    if (go && book.spread.contains(go)) {
      host.turnTo(go.dataset.mgo as MoneyPageId, { keyboard: kb || document.activeElement === go });
      return;
    }
    const sh = t.closest<HTMLElement>("[data-msheet]");
    if (sh && book.spread.contains(sh)) {
      const line = lineAt(sh);
      if (!line || line.available === false) {
        sfx("denied");
        return;
      }
      const o: { pos?: string; sq?: number } = {};
      if (sh.dataset.pos) o.pos = sh.dataset.pos;
      if (sh.dataset.sq) o.sq = Number(sh.dataset.sq);
      openSheet(sh.dataset.msheet!, line, o);
      return;
    }
    const sl = t.closest<HTMLElement>("[data-msel-loan]");
    if (sl && book.spread.contains(sl)) {
      if (selLoan !== sl.dataset.mselLoan) {
        selLoan = sl.dataset.mselLoan ?? null;
        sfx("tick", 0.7);
        refresh();
      }
      return;
    }
    const sd = t.closest<HTMLElement>("[data-msel-deed]");
    if (sd && book.spread.contains(sd)) {
      const sq = Number(sd.dataset.mselDeed);
      if (selDeed !== sq) {
        selDeed = sq;
        sfx("tick", 0.7);
        refresh();
        document.getElementById("bkmDeed" + sq)?.focus({ preventScroll: true });
      }
      return;
    }
    const act = t.closest<HTMLElement>("[data-mact]");
    if (act && act.dataset.mact === "hm-open") {
      hmOpen = !hmOpen;
      act.classList.toggle("is-open", hmOpen);
      act.closest(".hm-stage")?.classList.toggle("is-open", hmOpen);
      act.setAttribute("aria-expanded", String(hmOpen));
      act.setAttribute("aria-label", hmOpen ? "Close the matchbook" : "Open the matchbook");
      const cap = book.spread.querySelector(".hm-cap");
      if (cap) cap.textContent = hmOpen ? "A name pencilled inside, and a number. The telephone is on your desk." : "A matchbook from the Anchor & Chain, Wharf Steps.";
      sfx(hmOpen ? "paper" : "flutter");
      return;
    }
    const alm = t.closest<HTMLElement>("[data-malm]");
    if (alm && book.spread.contains(alm)) almanac(alm);
  };
  book.spread.addEventListener("ll-commit", onCommit);
  offs.push(() => book.spread.removeEventListener("ll-commit", onCommit));
  // hover or focus a deed's line: its preview (the engine's label and terms, or its reason) takes the box
  const onHover = (e: Event) => {
    const b = (e.target as HTMLElement | null)?.closest?.<HTMLElement>("[data-msheet=mortgage]");
    const box = book.spread.querySelector<HTMLElement>("#bkmPvDeed");
    if (!b || !box) return;
    const p = previewHTML(lineAt(b));
    box.className = "ll-preview" + (p.refused ? " is-refused" : "");
    box.innerHTML = p.html;
  };
  book.spread.addEventListener("pointerover", onHover);
  book.spread.addEventListener("focusin", onHover);
  offs.push(() => {
    book.spread.removeEventListener("pointerover", onHover);
    book.spread.removeEventListener("focusin", onHover);
  });
  // a plain click (no kit v2 press cycle on it) still works
  const onClick = (e: Event) => {
    if ((window as unknown as { LL?: { press?: unknown } }).LL?.press) return;
    onCommit(e);
  };
  book.spread.addEventListener("click", onClick);
  offs.push(() => book.spread.removeEventListener("click", onClick));

  // ------------------------------------------------------------------ the result, from the events
  // The engine's events for the player's own money actions: while a sheet is open the cash line on it moves with them.
  const MINE = /^(banking\/(loanOpened|paymentMade|loanClosed|hmLoan|hmPaidInKind|hmReported|smuggling)|property\/(mortgaged|redeemed))$/;
  try {
    const off = (ctx as unknown as ScreenContext).animators?.on?.(
      (ev) => MINE.test(ev.type) && sheet.isOpen,
      async (ev, a) => {
        if (a.rival || a.instant) return;
        if (ev.type === "banking/hmReported") sfx((ev as unknown as { success: boolean }).success ? "bell" : "thud");
        await a.wait(240);
      },
    );
    if (off) offs.push(off);
  } catch {
    /* the sheet still shows the result from the view */
  }

  // ------------------------------------------------------------------ the chapter API
  function resolve(arg: unknown): MoneyPageId | null {
    if (typeof arg === "string") return owns(arg) ? arg : arg === "money" ? "money" : null;
    if (arg && typeof arg === "object") {
      const o = arg as { page?: string; chapter?: string; square?: number; position?: string; sheet?: string };
      if (typeof o.square === "number") selDeed = o.square;
      if (typeof o.position === "string") selLoan = o.position;
      const page = o.page && owns(o.page) ? o.page : o.chapter === "money" ? "money" : null;
      if (o.sheet) setTimeout(() => openByName(o.sheet!, o), instantMs(420)); // after the page turn
      return page;
    }
    return null;
  }
  function openByName(name: string, o: { square?: number; position?: string } = {}): void {
    const dk = ctx.docket();
    if (name === "borrow") openSheet("borrow", availableFirst(borrowLines(dk))[0] ?? null);
    else if (name === "repay" && o.position) openSheet("repay", availableFirst(repayLines(dk, o.position))[0] ?? null, { pos: o.position });
    else if (name === "mortgage" && typeof o.square === "number") openSheet("mortgage", availableFirst(mortgageLines(dk, o.square))[0] ?? null, { sq: o.square });
    else if (name === "hmBorrow") openSheet("hmBorrow", availableFirst(hmBorrowLines(dk))[0] ?? null);
  }

  return {
    pages: MONEY_PAGES,
    first: "money",
    folio: MONEY_FOLIO,
    owns,
    fill,
    back: (id) => (owns(id) && id !== "money" ? "money" : null),
    resolve,
    onView() {
      sheet.refresh();
    },
    tabSub() {
      const f = facts();
      return f ? moneyTabSub(f) : "";
    },
    closeSheet() {
      if (!sheet.isOpen) return false;
      sheet.close("code");
      return true;
    },
    debug: {
      facts,
      openSheet: (kind: string, o: { pos?: string; sq?: number; line?: number } = {}) => {
        const dk = ctx.docket();
        const pick =
          kind === "borrow" ? borrowLines(dk) : kind === "repay" ? repayLines(dk, o.pos ?? "") : kind === "mortgage" ? mortgageLines(dk, o.sq ?? -1) : kind === "hmBorrow" ? hmBorrowLines(dk) : kind === "hmKind" ? hmKindLines(dk) : dk;
        return openSheet(kind, availableFirst(pick)[o.line ?? 0] ?? null, o);
      },
      openByName,
      sheet,
      select: (o: { loan?: string; deed?: number }) => {
        if (o.loan) selLoan = o.loan;
        if (typeof o.deed === "number") selDeed = o.deed;
        refresh();
      },
      refresh,
    },
    dispose() {
      offs.forEach((f) => f());
      sheet.el.remove();
    },
  };
}
