/**
 * Dev-only harness for Chapter II (harness.html): boots a LocalSource game, plays it to a scenario, and draws the
 * Money chapter into the Book binding the way the Book shell will once it is wired (see chapter.ts). Not imported by
 * play.ts (it is not an index.ts) and not in the build.
 *
 *   #fresh   the start: cash, deeds, nothing owed
 *   #debts   a deed mortgaged, a term loan, the Harbourmaster rung
 *   #late    #debts played on past a quarter's close (an instalment paid, the credit file updated)
 *   #many    every deed mortgaged and two loans from the bank
 *
 * window.__mh: { ready, game, money, book, turnTo(page), cur }.
 */
import "../book/book.css";
import "./money.css";
import type { Action, DocketItem, SeatId } from "@lien/engine";
import { makeBook, type BookApi } from "../book/binding.js";
import { Game } from "../../game/game";
import { configFromCharter, type CharterHandoff } from "../../game/charter";
import { registerScreen, type ScreenContext } from "../../game/screens";
import { LocalSource } from "../../source/local";
import type { SeatView } from "../../source/types";
import { createMoneyChapter, type MoneyChapter } from "./chapter";
import { MONEY_PAGES, type MoneyPageId } from "./pages";
import { borrowLines, hmBorrowLines, mortgageLines } from "./lines";

const CHARTER: CharterHandoff = {
  mode: "solo",
  seats: 4,
  mortgageRule: "modern",
  chairs: [
    { chair: 2, kind: "ai", rival: "Baron Ashgrove", difficulty: "Broker" },
    { chair: 3, kind: "ai", rival: "Mrs. Vell", difficulty: "Clerk" },
    { chair: 4, kind: "ai", rival: "“Lucky” Corran", difficulty: "Magnate" },
  ],
  bg: "self",
  perks: [],
  vices: [],
  victory: { lastStanding: true, mayor: true, monopolist: true },
  name: "A. Magnate",
  ink: 2,
  seed: "13579",
  rules: { harbour: true, bribery: true, mortgage: false, clean: false },
};
const CHAPTERS = [
  { id: "estate", rn: "I", name: "Estate", sub: "" },
  { id: "money", rn: "II", name: "Money", sub: "" },
  { id: "market", rn: "III", name: "Market", sub: "" },
  { id: "deals", rn: "IV", name: "Deals", sub: "" },
  { id: "hall", rn: "V", name: "City Hall", sub: "" },
];
const status = (t: string) => {
  const s = document.getElementById("hstatus");
  if (s) s.textContent = t;
};

let money: MoneyChapter | null = null;
let book: BookApi | null = null;
let cur: MoneyPageId = "money";
let turnTo: (p: MoneyPageId, o?: { keyboard?: boolean }) => void = () => {};

registerScreen({
  id: "harness-book",
  title: "Book harness",
  order: 400,
  init(ctx: ScreenContext) {
    if (!ctx.desk) return {};
    const el = document.createElement("div");
    el.id = "llBook";
    ctx.mount.appendChild(el);
    const render = () => {
      if (!money || !book) return;
      money.fill(book.pgL, cur, "L");
      money.fill(book.pgR, cur, "R");
      book.sub("money", money.tabSub());
    };
    book = makeBook(el, {
      chapters: CHAPTERS,
      chapter: "money",
      desk: ctx.desk,
      onTab: () => {},
      onClose: (reason) => {
        const b = money?.back(cur);
        if (/^(esc|right)$/.test(reason) && b) {
          turnTo(b);
          return false;
        }
        return true;
      },
    });
    money = createMoneyChapter({ ctx, book, turnTo: (p, o) => turnTo(p, o), current: () => cur });
    turnTo = (p) => {
      if (!book) return;
      if (p === cur) return render();
      const dir = MONEY_PAGES.indexOf(p) > MONEY_PAGES.indexOf(cur) ? 1 : -1;
      cur = p;
      void book.turn(dir, render, { leaves: 1 });
    };
    addEventListener(
      "keydown",
      (e) => {
        if (!book?.isOpen() || e.key !== "Backspace") return;
        const b = money?.back(cur);
        if (b) {
          e.preventDefault();
          turnTo(b);
        }
      },
      true,
    );
    return {
      onView() {
        if (book?.isOpen()) render();
        money?.onView();
      },
      open(arg?: unknown) {
        const p = money?.resolve(arg) ?? "money";
        if (book?.isOpen()) return turnTo(p);
        cur = p;
        render();
        book?.open({ instant: true });
      },
      isOpen: () => !!book?.isOpen(),
    };
  },
});

// ------------------------------------------------------------------ the scenario
const line = (v: SeatView, ls: DocketItem[]) => ls.find((d) => d.available !== false) ?? null;

async function boot(): Promise<void> {
  const stage = document.getElementById("stage")!;
  const source = new LocalSource({ paced: true });
  const game = new Game({ stage, source, saveEachTurn: false });
  game.start();
  (window as unknown as { __mh: unknown }).__mh = {
    ready: false,
    game,
    get money() {
      return money;
    },
    get book() {
      return book;
    },
    get cur() {
      return cur;
    },
    turnTo: (p: MoneyPageId) => turnTo(p),
    open: (arg: unknown) => game.screens.open("harness-book", arg),
  };
  await source.start(configFromCharter(CHARTER));
  const scenario = (location.hash.replace(/^#/, "") || "debts") as "fresh" | "debts" | "late" | "many";
  const me = () => game.view!.seat as SeatId;
  const st = () => game.view!.state as unknown as { lots: Array<{ square: number; owner: string | null; mortgaged: boolean }>; clock: { quarter: number } };
  const idle = () => game.queue.idle();
  const act = async (a: Action | null | undefined) => {
    if (!a) return false;
    const r = await game.propose(a);
    await idle();
    return r.ok;
  };
  const step = async (buy = true) => {
    const v = game.view!;
    if (!v.waitingOn.includes(me())) {
      await new Promise((r) => setTimeout(r, 20));
      return;
    }
    if (v.answers.length) {
      const b = buy ? v.answers.find((x) => x.type === "property/buy") : undefined;
      const safe = v.answers.find((x) => /decline|pass/.test(x.type));
      await act(b ?? safe ?? v.answers[0]!);
      return;
    }
    const roll = v.docket.find((d) => d.action.type === "core/roll" && d.available !== false);
    const end = v.docket.find((d) => d.action.type === "core/endTurn" && d.available !== false);
    await act((roll ?? end)?.action);
  };
  const ready = () => game.view!.waitingOn.includes(me()) && !game.view!.answers.length;
  status(`dealing… (${scenario})`);
  const want = scenario === "fresh" ? 2 : scenario === "many" ? 4 : 2;
  for (let g = 0; g < 400; g++) {
    if (st().lots.filter((l) => l.owner === me()).length >= want && ready()) break;
    await step(true);
  }
  if (scenario !== "fresh") {
    const v = () => game.view!;
    const mine = st().lots.filter((l) => l.owner === me()).map((l) => l.square);
    const toMortgage = scenario === "many" ? mine.slice(0, -1) : mine.slice(0, 1);
    for (const sq of toMortgage) await act(line(v(), mortgageLines(v().docket, sq))?.action);
    await act(line(v(), borrowLines(v().docket))?.action);
    if (scenario === "many") await act(line(v(), borrowLines(v().docket))?.action);
    await act(line(v(), hmBorrowLines(v().docket))?.action);
  }
  if (scenario === "late") {
    const q0 = st().clock.quarter;
    for (let g = 0; g < 1200 && (st().clock.quarter === q0 || !ready()); g++) await step(false);
  }
  await idle();
  status(`${scenario} · ${game.view!.state.status}`);
  game.screens.open("harness-book", "money");
  (window as unknown as { __mh: { ready: boolean } }).__mh.ready = true;
}

boot().catch((e) => {
  console.error(e);
  status("error: " + (e instanceof Error ? e.message : String(e)));
});
