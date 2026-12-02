/**
 * Chapter V, City Hall, as a module the Book shell hosts (docs/ui/book-cityhall.html made real).
 *
 * The Book owns the binding, the tabs and the page turn; this module owns six spreads of its own (summary, Council,
 * Utilities and rate cases, Scandal and reputation, Rivals' dossiers, the Gazette archive), a seventh under rules
 * edition 3 (the Mayoralty, pp. 53–54: mayoralty.ts, with the nominee sheet) and everything that happens
 * on them. It renders into the two page sections the Book hands it, listens on them for its own controls (data-h-*
 * attributes, so the Book's own data-go / data-line / data-act handlers never fire on them), and asks the Book to turn
 * a page through the host.
 *
 * ACT IN PLACE: stances are registry keys on the motion card; lobbying, donations, campaigns, the Mayor's backing and
 * the telephone are brass buttons on the councillor's file; upkeep and tender bids on the franchise file; tabling a
 * motion opens a sheet over the Book, pre-filtered from where it was opened (a franchise's motions on its file, a
 * rival's Investigation and the Compulsory Purchase of his streets on his dossier, a Censure on the councillor's
 * file). Every control is a Docket line; a greyed
 * line refuses with the engine's reason; the result comes back on the same page with a stamp.
 */
import type { DocketItem, SeatId } from "@lien/engine";
import type { ScreenContext } from "../../game/screens";
import { florins } from "../../game/money";
import { instantMs } from "../../game/motion";
import { hydrate as bookHydrate } from "../book/binding.js";
import { factHint, qLabel, readHall, rollCall, type HallFacts } from "./facts";
import { HALL_FOLIO, HALL_PAGES, hallHTML, hallTabSub, type HallCtx, type HallPage, type HallSel } from "./pages";
import { TableSheet, type TableFilter } from "./sheet";
import { NomineeSheet, readMayoralty } from "./mayoralty";
import "./cityhall.css";

export interface HallHost {
  /** Turn the Book to one of this chapter's pages; the Book animates and calls chapter.fill(). */
  turnTo(page: HallPage, o?: { focus?: string; keyboard?: boolean }): void;
  /** The Book's panel element (the sheet opens as its child, so the desk does not file the Book away). */
  panel(): HTMLElement | null;
  isOpen(): boolean;
}

/** What other screens may pass to open the chapter at a place: ctx.open("book", {chapter: "hall", ...}). */
export interface HallArg {
  page?: HallPage;
  councillor?: string;
  utility?: string;
  rival?: SeatId;
  /** Open the tabling sheet at once, pre-filtered: "all", a utility id, "ward:<n>" or "kind:<motion kind>". */
  table?: TableFilter;
}

export interface HallChapter {
  readonly id: "hall";
  readonly pages: readonly HallPage[];
  readonly first: HallPage;
  readonly folio: Readonly<Record<HallPage, [number, number]>>;
  owns(page: string): page is HallPage;
  /** Render `page` into the Book's two sections (from the applied view). */
  fill(pgL: HTMLElement, pgR: HTMLElement, page: HallPage): void;
  /** Re-render the last filled page (call from the Book's onView while it shows a City Hall page). */
  refresh(): void;
  /** The chapter tab's sub line (facts only). */
  tabSub(): string;
  /** Whether this game offers `page` (the Mayoralty spread only under rules edition 3). */
  offered(page: string): boolean;
  /** Where Esc / ⌫ / right-click go from `page`: the summary from a detail page, null on the summary. */
  backFrom(page: HallPage): HallPage | null;
  /** Apply an open argument (selection, sheet); returns the page to show. */
  select(arg?: HallArg | null): HallPage;
  /** A debug view for scripted checks: the lines on the page and acting on one. */
  debug(): { page: HallPage | null; lines: Array<{ label: string; available: boolean; reason: string | null }>; act(k: number): Promise<void> };
  dispose(): void;
}

type Kitty = { stamp?: (el: HTMLElement, o: Record<string, unknown>) => void; sfx?: Record<string, (...a: unknown[]) => void> };
const W = () => window as unknown as { Kit?: Kitty; LL?: { hydrate?: (r: HTMLElement) => void; tag?: { hide(): void } }; PorthavenPortraits?: { render(id: string, size: number, o: Record<string, unknown>): HTMLCanvasElement } };

const STAMP: Record<string, { text: string; color: string }> = {
  "politics/table": { text: "FILED", color: "blue" },
  "politics/stance": { text: "RECORDED", color: "blue" },
  "politics/lobby": { text: "LOGGED", color: "green" },
  "politics/donate": { text: "DONATED", color: "green" },
  "politics/campaign": { text: "SPENT", color: "green" },
  "politics/backMayor": { text: "BACKED", color: "green" },
  "politics/bribe": { text: "PAID", color: "red" },
  "politics/setUpkeep": { text: "ORDERED", color: "blue" },
  "politics/tenderBid": { text: "SEALED", color: "red" },
  "politics/requestPardon": { text: "ASKED", color: "blue" },
  "politics/lever": { text: "ORDERED", color: "blue" },
  "politics/nominate": { text: "NAMED", color: "blue" },
  "politics/adopt": { text: "ADOPTED", color: "blue" },
};

export function createHallChapter(ctx: ScreenContext, host: HallHost): HallChapter {
  const sfx = (name: string, ...a: unknown[]) => {
    try {
      W().Kit?.sfx?.[name]?.(...a);
    } catch {
      /* sound is a nicety */
    }
  };
  const sel: HallSel = { c: null, u: null, r: null, g: 0 };
  let page: HallPage | null = null;
  let secs: [HTMLElement, HTMLElement] | null = null;
  let last: HallCtx | null = null;
  let busy = false;
  const log: HallCtx["log"] = [];
  const wired = new WeakSet<HTMLElement>();

  // reputation and scandal changes, as the engine reports them (facts with their reasons)
  const offBatch = ctx.bus.on("batch", ({ batch }) => {
    if (batch.reset) log.length = 0;
    const me = ctx.seat;
    if (!me) return;
    const q = qLabel(((batch.view.state as unknown as { clock: { quarter: number } }).clock?.quarter ?? 1) as number);
    for (const e of batch.events as unknown as Array<Record<string, unknown>>) {
      if (e.seat !== me) continue;
      if (e.type === "politics/reputationChanged") log.unshift({ q, kind: "rep", delta: Number(e.delta), reason: String(e.reason ?? ""), to: Number(e.reputation) });
      else if (e.type === "politics/scandalChanged") log.unshift({ q, kind: "scandal", delta: Number(e.delta), reason: String(e.reason ?? ""), to: Number(e.scandal) });
    }
    if (log.length > 40) log.length = 40;
  });

  const sheet = new TableSheet({
    desk: ctx.desk,
    get mount() {
      return host.panel()?.parentElement ?? ctx.stage;
    },
    get parent() {
      return host.panel();
    },
    opener: null,
    docket: () => ctx.docket(),
    act: async (line) => {
      const r = await ctx.propose(line.action);
      if (!r.ok) return r.message;
      await ctx.queue.idle();
      refresh();
      stampOn(line, page === "hall" ? `#mo-${lastMotionId()}` : null);
      return null;
    },
    hydrate: (root) => hydrate(root),
    sfx,
  });

  const nominee = new NomineeSheet({
    desk: ctx.desk,
    get mount() {
      return host.panel()?.parentElement ?? ctx.stage;
    },
    get parent() {
      return host.panel();
    },
    opener: null,
    view: () => ctx.view(),
    check: async (a) => {
      const r = await ctx.check(a as never);
      return r && !r.ok ? r.message : null;
    },
    act: async (a) => {
      const r = await ctx.propose(a as never);
      if (!r.ok) return r.message;
      await ctx.queue.idle();
      refresh();
      stampOn({ action: a, label: "" } as unknown as DocketItem, null);
      return null;
    },
    hydrate: (root) => hydrate(root),
    sfx,
  });

  function lastMotionId(): string {
    const v = ctx.view();
    const f = v ? readHall(v) : null;
    const mine = f?.agenda.filter((m) => m.sponsor === ctx.seat) ?? [];
    return mine[mine.length - 1]?.id ?? "";
  }

  function hydrate(root: HTMLElement) {
    try {
      bookHydrate(root);
    } catch {
      W().LL?.hydrate?.(root);
    }
  }

  function portraits(root: HTMLElement) {
    const P = W().PorthavenPortraits;
    if (!P) return;
    root.querySelectorAll<HTMLElement>("[data-por]").forEach((el) => {
      const id = el.dataset.por!;
      if ((el as unknown as { _por?: string })._por === id) return;
      (el as unknown as { _por?: string })._por = id;
      const w = Math.round(parseFloat(getComputedStyle(el).width)) || 84;
      try {
        const cv = P.render(id, w, { frame: "oval", ink: "#2a1f16", paper: "#f1e8d0", dpr: Math.max(2, devicePixelRatio || 1) });
        cv.setAttribute("aria-hidden", "true");
        el.innerHTML = "";
        el.appendChild(cv);
      } catch {
        /* the frame stays empty */
      }
    });
  }

  function facts(): HallFacts | null {
    const v = ctx.view();
    return v ? readHall(v) : null;
  }

  function defaults(f: HallFacts) {
    if (!sel.c || !f.councillors.some((c) => c.id === sel.c)) sel.c = rollCall(f.councillors)[0]?.id ?? null;
    if (!sel.u || !f.utilities.some((u) => u.id === sel.u)) sel.u = (f.utilities.find((u) => u.mine) ?? f.utilities.find((u) => u.motions.length) ?? f.utilities[0])?.id ?? null;
    if (!sel.r || !f.rivals.some((r) => r.id === sel.r)) sel.r = f.rivals.find((r) => !r.out)?.id ?? f.rivals[0]?.id ?? null;
    if (sel.g >= f.editions.length) sel.g = 0;
  }

  function wire(sec: HTMLElement) {
    if (wired.has(sec)) return;
    wired.add(sec);
    sec.addEventListener("ll-commit", (e) => onCommit(e as CustomEvent, sec));
    sec.addEventListener("ll-refuse", (e) => {
      const ln = (e.target as HTMLElement).closest<HTMLElement>("[data-h-line],[data-h-stance],[data-h-act][data-tag-why]");
      if (!ln || !last || !inHall(ln)) return;
      const d = lineFor(ln);
      if (d) preview(ln, d);
      else if (ln.dataset.tagWhy) say(ln, ln.dataset.tagWhy, true);
    });
    sec.addEventListener("ll-change", (e) => {
      const g = (e.target as HTMLElement).closest<HTMLElement>("[data-h-stance]");
      if (!g || !last || !inHall(g)) return;
      const item = (e as CustomEvent).detail?.item as HTMLElement | undefined;
      const d = item ? lineFor(item) : null;
      if (d) void doLine(d, item ?? null);
      else refresh();
    });
    const hover = (t: EventTarget | null) => {
      const ln = (t as HTMLElement | null)?.closest?.<HTMLElement>("[data-h-line]");
      if (!ln || !last || !inHall(ln)) return;
      const d = lineFor(ln);
      if (d) preview(ln, d);
    };
    sec.addEventListener("pointerover", (e) => hover(e.target));
    sec.addEventListener("focusin", (e) => hover(e.target));
  }
  const inHall = (el: HTMLElement) => !!el.closest(".hc");
  const lineFor = (el: HTMLElement): DocketItem | null => (last && el.dataset.hLine !== undefined ? last.lines[Number(el.dataset.hLine)] ?? null : null);

  function onCommit(e: CustomEvent, sec: HTMLElement) {
    const t = e.target as HTMLElement;
    if (!inHall(t)) return;
    const kb = (e.detail && e.detail.via !== "press") || false;
    const go = t.closest<HTMLElement>("[data-h-go]");
    if (go && sec.contains(go)) {
      host.turnTo(go.dataset.hGo as HallPage, { keyboard: kb });
      return;
    }
    const a = t.closest<HTMLElement>("[data-h-act]");
    if (a && sec.contains(a)) {
      const kind = a.dataset.hAct;
      if (kind === "selC") {
        sel.c = a.dataset.hC ?? sel.c;
        if (page === "hall-council") rerender(`cr-${sel.c}`);
        else host.turnTo("hall-council", { focus: `cr-${sel.c}`, keyboard: kb });
      } else if (kind === "selU") {
        sel.u = a.dataset.hU ?? sel.u;
        rerender(`ur-${sel.u}`);
      } else if (kind === "selR") {
        sel.r = a.dataset.hR ?? sel.r;
        rerender(`rv-${sel.r}`);
      } else if (kind === "selG") {
        sel.g = Number(a.dataset.hG ?? 0);
        rerender(`ed-${sel.g}`);
      } else if (kind === "table") {
        if (a.getAttribute("aria-disabled") === "true") return;
        openSheet(a.dataset.hFilter ?? "all", a);
      } else if (kind === "nominate") {
        if (a.getAttribute("aria-disabled") === "true") return;
        (nominee as unknown as { host: { opener: HTMLElement | null } }).host.opener = a;
        nominee.open(Number(a.dataset.hWard));
      } else if (kind === "offer") {
        // the deal sheet, over the Book (Chapter IV's composer)
        ctx.open("deals", { to: a.dataset.hR, opener: a, parent: host.panel() });
      }
      return;
    }
    const ln = t.closest<HTMLElement>("[data-h-line]");
    if (ln && sec.contains(ln) && !ln.closest("[data-h-stance]")) {
      const d = lineFor(ln);
      if (d) void doLine(d, ln);
    }
  }

  function openSheet(filter: TableFilter, opener: HTMLElement | null) {
    (sheet as unknown as { host: { opener: HTMLElement | null } }).host.opener = opener;
    sheet.open(filter);
  }

  function say(from: HTMLElement | null, text: string, refused = false, html = false) {
    const page_ = from?.closest(".pg") ?? null;
    const box = (page_?.querySelector<HTMLElement>(".ll-preview") ?? secs?.[0].querySelector<HTMLElement>(".ll-preview") ?? secs?.[1].querySelector<HTMLElement>(".ll-preview")) || null;
    if (!box) return;
    box.className = "ll-preview" + (refused ? " is-refused" : "");
    if (html) box.innerHTML = text;
    else box.textContent = text;
  }

  /** The preview line: the engine's label, the cost now, and the hint's facts (or, greyed, the engine's reason). */
  function preview(from: HTMLElement, d: DocketItem) {
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
    if (d.available === false) return say(from, `<b>${esc(d.label)}</b>. ${esc(d.reason ?? "Not available now")}.`, true, true);
    const cost = typeof d.cost === "number" && d.cost > 0 ? ` <span class="ll-owe">−${esc(florins(d.cost))} now</span>.` : "";
    const h = factHint(d.hint);
    say(from, `<b>${esc(d.label)}</b>.${cost}${h ? ` ${esc(h)}.` : ""}`, false, true);
  }

  async function doLine(d: DocketItem, btn: HTMLElement | null) {
    if (busy) return;
    if (d.available === false) {
      if (btn) preview(btn, d);
      sfx("denied");
      refresh();
      return;
    }
    busy = true;
    btn?.classList.add("is-busy");
    let r;
    try {
      r = await ctx.propose(d.action);
    } finally {
      busy = false;
      btn?.classList.remove("is-busy");
    }
    if (!r.ok) {
      sfx("denied");
      refresh();
      say(btn, `${d.label}: ${r.message}`, true);
      return;
    }
    await ctx.queue.idle();
    if (!host.isOpen()) return;
    refresh();
    const a = d.action as unknown as { type: string; motion?: string };
    const target = a.type === "politics/stance" || a.type === "politics/adopt" ? `#mo-${a.motion}` : a.type === "politics/bribe" || a.type === "politics/lobby" || a.type === "politics/donate" ? ".cf-disp" : null;
    stampOn(d, target);
  }

  function stampOn(d: DocketItem, sel_: string | null) {
    const s = STAMP[(d.action as { type: string }).type];
    const K = W().Kit;
    if (!s || !secs || typeof K?.stamp !== "function") return;
    const el = (sel_ && (secs[0].querySelector<HTMLElement>(sel_) ?? secs[1].querySelector<HTMLElement>(sel_))) || secs[0].querySelector<HTMLElement>(".ll-book__head");
    if (!el) return;
    try {
      K.stamp(el, { text: s.text, color: s.color, size: "sm", at: { x: Math.max(40, el.offsetWidth - 230), y: Math.max(18, el.offsetHeight - 110) } });
    } catch {
      /* the stamp is a nicety */
    }
  }

  function build(): HallCtx | null {
    const f = facts();
    if (!f) return null;
    defaults(f);
    const v = ctx.view();
    return { f, docket: ctx.docket(), lines: [], sel, log, m: v ? readMayoralty(v, f) : null };
  }

  function fill(pgL: HTMLElement, pgR: HTMLElement, p: HallPage) {
    const P = build();
    if (!P) return;
    page = p;
    secs = [pgL, pgR];
    pgL.innerHTML = hallHTML(p, "L", P);
    pgR.innerHTML = hallHTML(p, "R", P);
    last = P;
    for (const s of [pgL, pgR]) {
      wire(s);
      hydrate(s);
      portraits(s);
    }
    // an engraving that could not be drawn yet (a page mid-turn, fonts loading) is drawn on the next frame
    requestAnimationFrame(() => {
      for (const s of [pgL, pgR]) {
        s.querySelectorAll<HTMLElement>("[data-por]").forEach((el) => {
          if (!el.querySelector("canvas")) delete (el as unknown as { _por?: string })._por;
        });
        portraits(s);
      }
    });
  }

  function rerender(focus?: string) {
    if (!secs || !page) return;
    const fid = focus ?? (document.activeElement && secs.some((s) => s.contains(document.activeElement)) ? (document.activeElement as HTMLElement).id : "");
    fill(secs[0], secs[1], page);
    if (fid) document.getElementById(fid)?.focus({ preventScroll: true });
  }

  function refresh() {
    if (!secs || !page || !secs[0].isConnected || !secs[0].querySelector(".hc")) return;
    rerender();
  }

  const api: HallChapter = {
    id: "hall",
    pages: HALL_PAGES,
    first: "hall",
    folio: HALL_FOLIO,
    owns: (p: string): p is HallPage => (HALL_PAGES as string[]).includes(p),
    offered: (p: string) => {
      if (p !== "hall-mayor") return (HALL_PAGES as string[]).includes(p);
      const v = ctx.view();
      const f = v ? readHall(v) : null;
      return !!(v && f && readMayoralty(v, f));
    },
    fill,
    refresh,
    tabSub: () => {
      const f = facts();
      return f ? hallTabSub(f) : "";
    },
    backFrom: (p) => (p === "hall" ? null : "hall"),
    select(arg) {
      if (!arg) return "hall";
      if (arg.councillor) sel.c = arg.councillor;
      if (arg.utility) sel.u = arg.utility;
      if (arg.rival) sel.r = arg.rival;
      const p: HallPage = arg.page ?? (arg.councillor ? "hall-council" : arg.utility ? "hall-utils" : arg.rival ? "hall-rivals" : "hall");
      if (arg.table) setTimeout(() => openSheet(arg.table!, null), instantMs(420)); // after the page turn
      return p;
    },
    debug: () => ({
      page,
      lines: (last?.lines ?? []).map((l) => ({ label: l.label, available: l.available !== false, reason: l.reason ?? null })),
      act: async (k: number) => {
        const d = last?.lines[k];
        if (d) await doLine(d, null);
      },
    }),
    dispose() {
      offBatch();
      sheet.close();
      nominee.close();
    },
  };
  return api;
}
