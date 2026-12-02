/**
 * The Book (docs/ui/book-estate.html, the approved look, made real).
 *
 * Chapter I, Estate, is the working chapter in M1: the summary (your holdings as mini plinths with their printed rents
 * and levels, and three fact figures), Deeds (one deed's facts, its printed rent ladder and every Docket line about it:
 * build, demolish, mortgage, redeem, its fire cover, and "Make an offer…" for the deal sheet), Construction (what stands
 * in scaffolding, and the Docket's build lines) and Insurance (when the Docket offers cover).
 *
 * Chapters II–V are modules this shell hosts, each drawing its own spreads into the shell's two pages and handling its
 * own controls (their own data-* attributes): II Money (../book-money), III Market (../market, with T for the
 * Terminal), IV Deals (../deals), V City Hall (../cityhall). The shell keeps the binding, the tabs, the page turn, the
 * keys and the back navigation (Esc, right-click and ⌫ go from a detail page to its chapter's summary).
 *
 * Off-turn: the Book opens on any turn. The engine greys what is own-turn only ("Only on your turn"); the Bourse's and
 * the deals' lines stay live on other players' turns.
 *
 * THE CLIENT NEVER COMPUTES A RULE: every button is a Docket line (greyed lines refuse, and the hang tag gives the
 * engine's reason); every cost and preview line is the line's own `cost` and `hint`; every number is the view's, or the
 * engine's reader of it. Acting happens on the page: the result comes back in place (the page re-renders from the new
 * view, and the deed takes its stamp).
 *
 * Opening: the Book door and B (the board calls ctx.open("book", "estate")); B, Esc, right-click or × close it (on a
 * detail page Esc and right-click first turn back to the summary). [ ] and PgUp/PgDn turn pages; ⌫ goes back.
 * Other screens may call ctx.open("book", chapterOrPage) or ctx.open("book", {page, chapter, square, opener, ...}); the
 * object form is also handed to the chapter's module (money: position/sheet; market: ticker/side/qty/bond; deals:
 * contract; hall: councillor/utility/rival/table).
 */
import "./book.css";
import { registerScreen } from "../../game/screens";
import { clearMinis, hydrate, imp, makeBook, paintMinis, type BookApi } from "./binding.js";
import { createMinis, type Minis } from "./minis.js";
import { rawPolicies, readFacts, stateOf, type BookFacts } from "./model";
import { CHAPTER, CHAPTERS, estateSub, FIRST, isEstate, pageHTML, PAGES, previewHTML, type EstatePage, type PageCtx, type PageId } from "./pages";
import { BOARD, type DocketItem } from "@lien/engine";
import { createMoneyChapter } from "../book-money/chapter";
import { createMarketChapter, MARKET_PAGES, type MarketArg, type MarketPage } from "../market/chapter";
import { createDealsChapter, DEALS_PAGES, type DealsPage } from "../deals/chapter";
import { portraits as dealsPortraits } from "../deals/kitx";
import { createHallChapter, type HallArg } from "../cityhall/chapter";
import { TableSheet } from "../cityhall/sheet";

type BookArg = string | { page?: string; chapter?: string; square?: number; contract?: string; opener?: HTMLElement | null; [k: string]: unknown } | undefined;
const isMarket = (p: string): p is MarketPage => (MARKET_PAGES as string[]).includes(p);
const isDeals = (p: string): p is DealsPage => (DEALS_PAGES as readonly string[]).includes(p);
const SEASONS = ["spring", "summer", "autumn", "winter"];

registerScreen({
  id: "book",
  title: "The Book",
  order: 400,
  init(ctx) {
    const LL = (window as unknown as { LL?: unknown }).LL;
    if (!LL || !ctx.desk) return {};
    const Kit = (window as unknown as { Kit: Record<string, (...a: unknown[]) => unknown> & { sfx?: Record<string, (...a: unknown[]) => void> } }).Kit;
    const sfx = (name: string, ...a: unknown[]) => {
      try {
        Kit?.sfx?.[name]?.(...a);
      } catch {
        /* sound is a nicety */
      }
    };

    const el = document.createElement("div");
    el.id = "llBook";
    ctx.mount.appendChild(el);
    const minis: Minis = createMinis();
    let cur: PageId = "summary";
    let sel: number | null = null;
    let last: PageCtx | null = null;
    let facts: BookFacts | null = null;
    let busy = false;
    let dirty = true;
    // A press on the open page is not redrawn from under the pointer: in a room game the view changes every few hundred
    // milliseconds (other players trading, the AI), and a key replaced between pointer down and up never commits.
    // The page catches up as soon as the press ends.
    let pressing = false;
    el.addEventListener("pointerdown", () => (pressing = true), true);
    const released = () => {
      if (!pressing) return;
      pressing = false;
      setTimeout(() => {
        if (dirty && !pressing && book.isOpen()) render();
      }, 0);
    };
    addEventListener("pointerup", released, true);
    addEventListener("pointercancel", released, true);

    const book: BookApi = makeBook(el, {
      chapters: CHAPTERS.map((c) => ({ ...c, sub: "" })),
      chapter: "estate",
      desk: ctx.desk,
      opener: () => document.getElementById("doorBook"),
      onTab: (ch, d) => {
        const id = FIRST[ch];
        if (id && CHAPTER[cur] !== ch) turnTo(id, { keyboard: d?.via === "key" });
      },
      onClose: (reason) => {
        // Esc or right-click on a detail page turns back to its chapter's summary first; the × and B close
        if (/^(esc|right)$/.test(reason)) {
          const b = backOf(cur);
          if (b) {
            turnTo(b);
            return false;
          }
        }
        return true;
      },
      onClosed: () => {
        cur = FIRST[CHAPTER[cur]] ?? "summary";
      },
    });

    // ------------------------------------------------------------------ the chapters this shell hosts (II–V)
    const money = createMoneyChapter({ ctx, book, turnTo: (p, o) => turnTo(p, o ?? {}), current: () => cur });
    const market = createMarketChapter(ctx, {
      turnTo: (p, o) => turnTo(p, o ?? {}),
      rerender: () => render(),
      page: () => (isMarket(cur) ? cur : "market"),
      isOpen: () => book.isOpen(),
    });
    const deals = createDealsChapter(ctx);
    deals.attach(book.spread, { turnTo: (p) => void ((PAGES as string[]).includes(p) && turnTo(p as PageId)), rerender: () => render(), bookEl: el });
    const hall = createHallChapter(ctx, { turnTo: (p, o) => turnTo(p, o ?? {}), panel: () => el, isOpen: () => book.isOpen() });
    // City Hall's tabling sheet, laid over this chapter's deed page (act in place): a ward's motions from its deed
    const motionHost = {
      desk: ctx.desk,
      get mount() {
        return el.parentElement ?? ctx.stage;
      },
      parent: el as HTMLElement | null,
      opener: null as HTMLElement | null,
      docket: () => ctx.docket(),
      act: async (line: DocketItem) => {
        const r = await ctx.propose(line.action);
        if (!r.ok) return r.message;
        await ctx.queue.idle();
        if (book.isOpen()) {
          render();
          const target = el.querySelector<HTMLElement>(cur === "deeds" ? ".dd-mid" : ".pg--l .ll-book__head");
          try {
            if (target && typeof Kit?.stamp === "function") Kit.stamp(target, { text: "FILED", color: "blue", size: "sm", at: { x: 120, y: 60 } });
          } catch {
            /* the stamp is a nicety */
          }
        }
        return null;
      },
      hydrate: (root: HTMLElement) => hydrate(root),
      sfx,
    };
    const motionSheet = new TableSheet(motionHost);

    /** Where Esc / right-click / ⌫ go from a page: its chapter's summary from a detail page; null on a summary. */
    function backOf(p: PageId): PageId | null {
      if (isEstate(p)) return p === "summary" ? null : "summary";
      if (money.owns(p)) return money.back(p);
      if (isMarket(p)) return market.backOf(p);
      if (isDeals(p)) return deals.back(p);
      if (hall.owns(p)) return hall.backFrom(p);
      return null;
    }

    // ------------------------------------------------------------------ rendering, from the applied view
    const insuranceOffered = () => !!facts && (facts.policies.length > 0 || ctx.docket(/^events\/(buyInsurance|cancelInsurance)$/).length > 0);

    function pageCtx(): PageCtx | null {
      const v = ctx.view();
      if (!v) return null;
      const f = readFacts(v);
      if (!f) return null;
      facts = f;
      if (sel === null || !f.deeds.some((d) => d.sq === sel)) sel = f.deeds[0]?.sq ?? null;
      return { f, docket: ctx.docket(), sel, lines: [], policies: rawPolicies(v), quarterLabel: `Q${f.st.clock.quarterOfYear} · Year ${f.st.clock.year}` };
    }

    function miniFor(img: HTMLImageElement) {
      const v = ctx.view();
      if (!v) return null;
      const st = stateOf(v);
      const sq = Number(img.dataset.mini);
      const lot = st.lots[sq];
      if (!lot) return null;
      const level = img.dataset.lv != null ? Number(img.dataset.lv) : lot.level;
      const owner = lot.owner ? st.seats.find((s) => s.id === lot.owner) : null;
      const season = SEASONS[(st.clock.quarterOfYear || 1) - 1] ?? "summer";
      const ward = (st.modules.property as unknown as { blightedWards?: number[]; gentrifiedWards?: number[] }) ?? {};
      const w = (BOARD_WARD[sq] ?? 0) as number;
      const cond = ward.blightedWards?.includes(w) ? "blight" : ward.gentrifiedWards?.includes(w) ? "gentry" : "normal";
      const o = { level, ownColor: owner ? owner.ink : null, season, cond, build: lot.underConstruction };
      return { sprite: minis.lotMini(sq, o), key: [sq, o.level, o.ownColor, season, cond, o.build].join("|") };
    }

    function fill(sec: HTMLElement, id: EstatePage, side: "L" | "R", P: PageCtx) {
      sec.innerHTML = pageHTML(id, side, P);
      paintMinis(sec, miniFor);
      hydrate(sec);
    }

    function render(keepFocus = true) {
      const P = pageCtx();
      if (!P) return;
      if (cur === "insure" && !insuranceOffered()) cur = "summary";
      const fid = keepFocus && document.activeElement && el.contains(document.activeElement) ? document.activeElement.id : null;
      const L = book.pgL,
        R = book.pgR;
      if (!isMarket(cur))
        for (const s of [L, R]) {
          // the market chapter marks the pages it draws (its CSS is scoped to them)
          s.classList.remove("mk-pg");
          delete s.dataset.mkPage;
        }
      try {
        if (isEstate(cur)) {
          fill(L, cur, "L", P);
          fill(R, cur, "R", P);
        } else if (money.owns(cur)) {
          money.fill(L, cur, "L");
          money.fill(R, cur, "R");
        } else if (isMarket(cur)) market.render(cur, L, R);
        else if (isDeals(cur)) {
          L.innerHTML = deals.html(cur, "L");
          R.innerHTML = deals.html(cur, "R");
          hydrate(L);
          hydrate(R);
          dealsPortraits(L);
          dealsPortraits(R);
        } else if (hall.owns(cur)) hall.fill(L, R, cur);
      } catch (e) {
        console.error(`[book] the ${cur} page could not be drawn`, e);
      }
      last = P;
      dirty = false;
      if (fid) document.getElementById(fid)?.focus({ preventScroll: true });
      const subs: Record<string, () => string> = { estate: () => estateSub(P.f), money: () => money.tabSub(), market: () => market.sub(), deals: () => deals.sub(), hall: () => hall.tabSub() };
      for (const c of CHAPTERS) {
        try {
          book.sub(c.id, subs[c.id]?.() ?? "");
        } catch {
          /* a sub-line is a nicety */
        }
      }
    }

    function turnTo(id: PageId, o: { keyboard?: boolean; focus?: string; sound?: boolean } = {}) {
      if (id === cur) {
        render();
        return;
      }
      const from = cur;
      const dir = PAGES.indexOf(id) > PAGES.indexOf(from) ? 1 : -1;
      const ids = CHAPTERS.map((c) => c.id);
      const jump = Math.abs(ids.indexOf(CHAPTER[id]) - ids.indexOf(CHAPTER[from]));
      cur = id;
      book.select(CHAPTER[id]);
      void book
        .turn(dir, () => render(false), { leaves: Math.max(1, Math.min(3, jump)), sound: o.sound !== false })
        .then(() => {
          if (!o.keyboard || cur !== id) return;
          const f = (o.focus && document.getElementById(o.focus)) || book.pgL.querySelector<HTMLElement>(".ll-back, .deed[aria-selected='true'], button, [tabindex='0']");
          f?.focus({ preventScroll: true });
        });
    }

    function step(d: number) {
      let k = PAGES.indexOf(cur) + d;
      if (PAGES[k] === "insure" && !insuranceOffered()) k += d;
      if (PAGES[k] && hall.owns(PAGES[k]!) && !hall.offered(PAGES[k]!)) k += d; // the Mayoralty: edition 3 only
      const id = PAGES[k];
      if (id) turnTo(id);
    }

    // ------------------------------------------------------------------ acting: a Docket line, proposed in place
    const pv = () => el.querySelector<HTMLElement>("#pvDeed");
    function showPreview(line: DocketItem | null, refusedText?: string) {
      const box = pv();
      if (!box) return;
      if (refusedText) {
        box.className = "ll-preview is-refused";
        box.textContent = refusedText;
        return;
      }
      const p = previewHTML(line);
      box.className = "ll-preview" + (p.refused ? " is-refused" : "");
      box.innerHTML = p.html;
    }

    const STAMP: Record<string, { text: string; color: string }> = {
      "property/build": { text: "ORDERED", color: "blue" },
      "property/demolish": { text: "DEMOLISHED", color: "red" },
      "property/redeem": { text: "REDEEMED", color: "green" },
      "events/buyInsurance": { text: "INSURED", color: "green" },
      "events/cancelInsurance": { text: "CANCELLED", color: "red" },
    };

    async function doLine(line: DocketItem, btn: HTMLElement | null) {
      if (busy) return;
      if (line.available === false) {
        showPreview(line);
        return;
      }
      busy = true;
      btn?.classList.add("is-busy");
      const type = (line.action as { type: string }).type;
      let r;
      try {
        r = await ctx.propose(line.action);
      } finally {
        busy = false;
        btn?.classList.remove("is-busy");
      }
      if (!r.ok) {
        sfx("denied");
        render();
        showPreview(null, `${line.label}: ${r.message}`);
        return;
      }
      await ctx.queue.idle();
      if (!book.isOpen()) return;
      render();
      // the result, in place: the deed takes its stamp
      if (type === "property/mortgage") {
        const st = el.querySelector<HTMLElement>("#mortStamp");
        if (st) imp(st, true);
        return;
      }
      const s = STAMP[type];
      const target = el.querySelector<HTMLElement>(cur === "deeds" ? ".dd-mid" : cur === "build" ? ".pg--l .ll-book__head" : ".pg--l .ll-book__head");
      if (s && target && typeof Kit?.stamp === "function") {
        try {
          Kit.stamp(target, { text: s.text, color: s.color, size: "sm", at: { x: 120, y: 60 } });
        } catch {
          /* the stamp is a nicety */
        }
      }
    }

    const spread = book.spread;
    spread.addEventListener("ll-commit", (e) => {
      const t = e.target as HTMLElement;
      const go = t.closest<HTMLElement>("[data-go]");
      if (go && spread.contains(go)) {
        const id = go.dataset.go as PageId;
        const kb = ((e as CustomEvent).detail && (e as CustomEvent).detail.via !== "press") || document.activeElement === go;
        turnTo(id, { keyboard: kb });
        return;
      }
      const ln = t.closest<HTMLElement>("[data-line]");
      if (ln && spread.contains(ln) && last) {
        const line = last.lines[Number(ln.dataset.line)];
        if (line) void doLine(line, ln);
        return;
      }
      const a = t.closest<HTMLElement>("[data-act]");
      if (!a || !spread.contains(a)) return;
      const kind = a.dataset.act;
      const sq = Number(a.dataset.sq);
      if (kind === "table") {
        if (a.getAttribute("aria-disabled") === "true") return;
        motionHost.opener = a;
        motionSheet.open(`ward:${Number(a.dataset.ward)}`);
        return;
      }
      if (kind === "offer") {
        // the deal sheet, over the Book, with this deed on the table (Chapter IV's composer)
        ctx.open("deals", { square: sq, opener: a, parent: el });
        return;
      }
      if (kind === "open") {
        sel = sq;
        if (cur === "deeds") render();
        else turnTo("deeds", { focus: "deed" + sq, keyboard: document.activeElement === a });
        return;
      }
      if (kind === "sel") {
        if (sel !== sq) {
          sel = sq;
          render();
          document.getElementById("deed" + sq)?.focus({ preventScroll: true });
        }
      }
    });
    spread.addEventListener("ll-refuse", (e) => {
      const ln = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
      if (ln && last) showPreview(last.lines[Number(ln.dataset.line)] ?? null);
    });
    /* hover or focus a line: its preview (the engine's label and terms, or its reason) takes the box */
    const hoverLine = (t: EventTarget | null) => {
      const ln = (t as HTMLElement | null)?.closest?.<HTMLElement>("[data-line]");
      if (!ln || !last || !spread.contains(ln) || !ln.closest(".dd-acts")) return;
      showPreview(last.lines[Number(ln.dataset.line)] ?? null);
    };
    spread.addEventListener("pointerover", (e) => hoverLine(e.target));
    spread.addEventListener("focusin", (e) => hoverLine(e.target));
    /* the deeds list is a listbox: ↑/↓ move the selection */
    spread.addEventListener("keydown", (e) => {
      const d = (e.target as HTMLElement).closest?.(".deed");
      if (!d || !facts) return;
      const dir = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key];
      if (!dir) return;
      e.preventDefault();
      const ids = facts.deeds.map((x) => x.sq);
      const k = ids.indexOf(sel ?? ids[0]!);
      sel = ids[(k + dir + ids.length) % ids.length]!;
      sfx("tick", 0.7);
      render(false);
      document.getElementById("deed" + sel)?.focus({ preventScroll: true });
    });

    /* the Book's keys while it is the top panel: B closes, [ ] PgUp PgDn turn, ⌫ goes back (Esc and right-click are the desk's) */
    addEventListener(
      "keydown",
      (e) => {
        if (!book.isOpen() || e.metaKey || e.ctrlKey || e.altKey) return;
        const top = ctx.desk?.top() as { el?: HTMLElement } | null;
        if (!top || top.el !== el) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
        const k = e.key;
        let done = true;
        if (k === "b" || k === "B") {
          if (!e.repeat) book.close("code");
        } else if (k === "[" || k === "PageUp") step(-1);
        else if (k === "]" || k === "PageDown") step(1);
        else if (k === "Backspace") {
          const b = backOf(cur);
          if (b) turnTo(b, { keyboard: true });
          else sfx("denied");
        } else if (isMarket(cur) && market.key(e)) {
          /* T: the Terminal */
        } else done = false;
        if (done) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    addEventListener("resize", () => {
      clearMinis();
      if (book.isOpen()) render();
    });

    function resolve(arg: BookArg): { page: PageId; square?: number | undefined; opener?: HTMLElement | null } {
      if (typeof arg === "string") {
        if ((PAGES as string[]).includes(arg)) return { page: arg as PageId };
        return { page: FIRST[arg] ?? "summary" };
      }
      if (arg && typeof arg === "object") {
        const named = arg.page && (PAGES as string[]).includes(arg.page) ? (arg.page as PageId) : null;
        const ch = arg.chapter ?? (named ? CHAPTER[named] : "estate");
        const opener = arg.opener ?? null;
        // the chapter's module reads the rest of the argument (a selection, a sheet to open over the page)
        try {
          if (ch === "money") return { page: money.resolve({ ...arg, chapter: "money" }) ?? named ?? "money", opener };
          const { page: _named, ...rest } = arg;
          if (ch === "market") return { page: market.select({ ...rest, ...(named && isMarket(named) ? { page: named } : {}) } as MarketArg), opener };
          if (ch === "deals") {
            if (typeof arg.contract === "string") {
              deals.select(arg.contract);
              return { page: "dealsFile", opener };
            }
            return { page: named ?? "deals", opener };
          }
          if (ch === "hall") return { page: hall.select({ ...rest, ...(named && hall.owns(named) ? { page: named } : {}) } as HallArg), opener };
        } catch (e) {
          console.error("[book] the chapter could not take the argument", e);
        }
        return { page: named ?? FIRST[ch] ?? "summary", square: arg.square, opener };
      }
      return { page: "summary" };
    }

    const api = {
      onView() {
        dirty = true;
        try {
          money.onView(); // an open money sheet re-reads the view
        } catch {
          /* the page still re-renders */
        }
        if (book.isOpen() && !pressing) render();
      },
      open(arg?: unknown) {
        const r = resolve(arg as BookArg);
        if (typeof r.square === "number") sel = r.square;
        if (book.isOpen()) {
          turnTo(r.page);
          return;
        }
        cur = r.page;
        book.select(CHAPTER[cur]);
        render(false);
        book.open({ opener: r.opener ?? null });
      },
      close(reason?: string) {
        book.close(reason ?? "code");
      },
      isOpen: () => book.isOpen(),
    };
    // a debug hook for scripted checks (snapad): the page, the lines on it, and acting on one
    (window as unknown as { __book: unknown }).__book = {
      get cur() {
        return cur;
      },
      get sel() {
        return sel;
      },
      get dirty() {
        return dirty;
      },
      turnTo,
      select(sq: number) {
        sel = sq;
        render();
      },
      lines: () => (last ? last.lines.map((l) => ({ label: l.label, available: l.available !== false, reason: l.reason ?? null, hint: l.hint ?? null, cost: l.cost ?? null })) : []),
      act: (k: number) => (last && last.lines[k] ? doLine(last.lines[k]!, null) : Promise.resolve()),
      facts: () => facts,
      ...api,
    };
    return api;
  },
});

/** Square → 1-based ward id (streets), for the miniatures' ward condition. */
const BOARD_WARD: Record<number, number> = Object.fromEntries(BOARD.filter((s) => s.kind === "street").map((s) => [s.index, (s as { ward: number }).ward]));
