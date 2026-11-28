/**
 * The deals harness (dev only): the game's stage booted from fixtures/desk.json (test/deals-fixture.test.ts writes
 * it), with the board behind (unless ?board=0), this folder's screens, and Chapter IV bound into a Book made with the
 * Book's own binding, the way the shell will bind it. window.__h drives it for screenshots.
 */
import "../book/book.css";
import { hydrate as bookHydrate, makeBook } from "../book/binding.js";
import { Game } from "../../game/game";
import { registerScreen } from "../../game/screens";
import { LocalSource } from "../../source/local";
import { inProcessWorker } from "../../source/inprocess";
import type { LocalSaveFile } from "../../source/types";
import { createDealsChapter, type DealsPage } from "./index";
import desk from "./fixtures/desk.json";

const params = new URLSearchParams(location.search);

async function boot() {
  if (params.get("board") !== "0") {
    try {
      await import("../board/index");
    } catch (e) {
      console.warn("[harness] the board did not load", e);
    }
  }
  // Chapter IV in a Book made with the Book's own binding (the shell's integration, rehearsed)
  registerScreen({
    id: "dealsBookHarness",
    title: "Chapter IV (harness shell)",
    order: 480,
    init(ctx) {
      if (!ctx.desk) return {};
      const chapter = createDealsChapter(ctx);
      const el = document.createElement("div");
      el.id = "llBook";
      (document.querySelector('[data-screen-mount="book"]') ?? ctx.mount).appendChild(el);
      let page: DealsPage = "deals";
      const fill = () => {
        book.pgL.innerHTML = chapter.html(page, "L");
        book.pgR.innerHTML = chapter.html(page, "R");
        bookHydrate(book.pgL);
        bookHydrate(book.pgR);
        try {
          (window as any).LL?.portraits?.(book.pgL); // eslint-disable-line @typescript-eslint/no-explicit-any
        } catch {
          /* none */
        }
        paintPortraits(el);
        book.sub("deals", chapter.sub());
      };
      const book = makeBook(el, {
        chapters: [
          { id: "estate", rn: "I", name: "Estate", sub: "" },
          { id: "money", rn: "II", name: "Money", sub: "" },
          { id: "market", rn: "III", name: "Market", sub: "" },
          { id: "deals", rn: "IV", name: "Deals", sub: "" },
          { id: "hall", rn: "V", name: "City Hall", sub: "" },
        ],
        chapter: "deals",
        desk: ctx.desk,
        onClose: (reason) => {
          const b = chapter.back(page);
          if (/^(esc|right)$/.test(reason) && b) {
            turnTo(b);
            return false;
          }
          return true;
        },
      });
      const turnTo = (p: string) => {
        if (p !== "deals" && p !== "dealsFile") return;
        const dir = p === "dealsFile" ? 1 : -1;
        page = p;
        void book.turn(dir, fill, { leaves: 1 });
      };
      book.spread.addEventListener("ll-commit", (e) => {
        const go = (e.target as HTMLElement).closest<HTMLElement>("[data-go]");
        if (go) turnTo(go.dataset.go!);
      });
      chapter.attach(book.spread, { turnTo, rerender: fill, bookEl: el });
      const api = {
        onView() {
          if (book.isOpen()) fill();
        },
        open(arg?: unknown) {
          page = (arg as DealsPage) === "dealsFile" ? "dealsFile" : "deals";
          fill();
          book.open({});
        },
        close() {
          book.close("code");
        },
        isOpen: () => book.isOpen(),
      };
      (window as any).__chapter = { chapter, api, turnTo, get page() { return page; }, book }; // eslint-disable-line @typescript-eslint/no-explicit-any
      return api;
    },
  });
  await import("./index");

  const stage = document.getElementById("stage")!;
  const worker = inProcessWorker();
  const source = new LocalSource({ worker, paced: true });
  const game = new Game({ stage, source, saveEachTurn: false });
  game.start();
  (window as any).__h = { game, source }; // eslint-disable-line @typescript-eslint/no-explicit-any
  await source.load(desk as unknown as LocalSaveFile);
  document.documentElement.dataset.game = "ready";
}

function paintPortraits(root: HTMLElement) {
  const P = (window as any).PorthavenPortraits; // eslint-disable-line @typescript-eslint/no-explicit-any
  if (!P) return;
  root.querySelectorAll<HTMLElement & { _por?: number }>("[data-por]").forEach((el) => {
    if (el._por) return;
    el._por = 1;
    try {
      const cv = P.render(el.dataset.por, el.offsetWidth || Number(el.dataset.size) || 56, { frame: "oval" });
      el.innerHTML = "";
      el.appendChild(cv);
    } catch {
      /* keep the slot empty */
    }
  });
}

boot().catch((e) => {
  console.error(e);
  document.documentElement.dataset.game = "error";
  document.body.insertAdjacentHTML("beforeend", `<pre style="position:fixed;left:16px;bottom:16px;color:#efe6cf;background:#2b2a26;padding:12px">${String(e instanceof Error ? e.stack : e)}</pre>`);
});
