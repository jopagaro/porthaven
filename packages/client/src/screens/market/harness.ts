/**
 * Dev-only harness (harness.html): boots a LocalSource game with the board, the moment cards and the Terminal, plus a
 * stand-in Book ("hbook") made with the Book's own binding (src/screens/book/binding.js, used read-only) that binds this
 * folder's Chapter III exactly as the real Book shell would. Not imported by play.ts and not in the build.
 *
 * window.__h: { game, book(arg), term(arg), propose(action), docket(filter) } for scripted checks.
 */
import "../board/index";
import "../moments/index";
import "./index";
import "../book/book.css";
import { registerScreen } from "../../game/screens";
import { Game } from "../../game/game";
import { configFromCharter, type CharterHandoff } from "../../game/charter";
import { LocalSource } from "../../source/local";
import { makeBook } from "../book/binding.js";
import { createMarketChapter, MARKET_PAGES, type MarketPage } from "./chapter";

const CHARTER: CharterHandoff = {
  mode: "solo",
  seats: 4,
  mortgageRule: "modern",
  chairs: [
    { chair: 2, kind: "ai", rival: "Baron Ashgrove", difficulty: "Broker" },
    { chair: 3, kind: "ai", rival: "Mrs. Vell", difficulty: "Broker" },
    { chair: 4, kind: "ai", rival: "“Lucky” Corran", difficulty: "Broker" },
  ],
  bg: "self",
  perks: [],
  vices: [],
  victory: { lastStanding: true, mayor: true, monopolist: true },
  name: "A. Magnate",
  ink: 0,
  seed: "24680",
  rules: { harbour: true, bribery: true, mortgage: false, clean: false },
};

registerScreen({
  id: "hbook",
  title: "Harness Book (Chapter III)",
  order: 400,
  init(ctx) {
    if (!ctx.desk) return {};
    const el = document.createElement("div");
    el.id = "llBook";
    ctx.mount.appendChild(el);
    let page: MarketPage = "market";
    const book = makeBook(el, {
      chapters: [
        { id: "estate", rn: "I", name: "Estate", sub: "" },
        { id: "money", rn: "II", name: "Money", sub: "" },
        { id: "market", rn: "III", name: "Market", sub: "" },
        { id: "deals", rn: "IV", name: "Deals", sub: "" },
        { id: "hall", rn: "V", name: "City Hall", sub: "" },
      ],
      chapter: "market",
      desk: ctx.desk,
      onClose: (reason) => {
        if (/^(esc|right)$/.test(reason)) {
          const b = chapter.backOf(page);
          if (b) {
            turnTo(b);
            return false;
          }
        }
        return true;
      },
    });
    const render = () => {
      chapter.render(page, book.pgL, book.pgR);
      book.sub("market", chapter.sub());
    };
    const turnTo = (p: MarketPage) => {
      if (p === page) return render();
      const dir = MARKET_PAGES.indexOf(p) > MARKET_PAGES.indexOf(page) ? 1 : -1;
      page = p;
      void book.turn(dir, render);
    };
    const chapter = createMarketChapter(ctx, { turnTo, rerender: render, page: () => page, isOpen: () => book.isOpen() });
    addEventListener(
      "keydown",
      (e) => {
        if (!book.isOpen()) return;
        const top = ctx.desk?.top() as { el?: HTMLElement } | null;
        if (top?.el !== el) return;
        const t = e.target as HTMLElement | null;
        if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA")) return;
        if (chapter.key(e)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      },
      true,
    );
    return {
      onView() {
        if (book.isOpen()) render();
      },
      open(arg) {
        page = chapter.select(arg as never);
        book.select("market");
        render();
        if (!book.isOpen()) book.open({});
      },
      close: () => void book.close("code"),
      isOpen: () => book.isOpen(),
    };
  },
});

async function boot() {
  const stage = document.getElementById("stage")!;
  const source = new LocalSource({ paced: true });
  const game = new Game({ stage, source, saveEachTurn: false });
  game.start();
  (window as unknown as { __h: unknown }).__h = {
    game,
    book: (arg?: unknown) => game.screens.open("hbook", arg),
    term: (arg?: unknown) => game.screens.open("terminal", arg),
    propose: (a: never) => source.propose(a),
    docket: (f?: string) => game.docket(f ?? /^bourse\//),
    view: () => source.view,
  };
  await source.start(configFromCharter(CHARTER, { fallbackSeed: 24680 }));
  document.documentElement.dataset.game = "ready";
}
boot().catch((e) => {
  console.error(e);
  document.documentElement.dataset.game = "error:" + String(e);
});
