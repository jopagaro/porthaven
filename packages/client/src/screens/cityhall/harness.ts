/**
 * Dev-only harness for chapter V and the chamber (not in the build). It boots a LocalSource solo game, registers the
 * council screen and a stand-in Book screen that hosts only chapter V (the real Book integrates it after M1), and a
 * small bot that plays the player's seat: on its first desk it tables a motion and declares stances; then it rolls
 * and ends turns until the quarter's sitting. window.__h drives it from snapad steps.
 */
import "../book/book.css";
import { makeBook, turn as bookTurn, type BookApi } from "../book/binding.js";
import { registerScreen } from "../../game/screens";
import { Game } from "../../game/game";
import { configFromCharter, type CharterHandoff } from "../../game/charter";
import { LocalSource } from "../../source/local";
import type { Action, DocketItem, SeatId } from "@lien/engine";
import "./index";
import { createHallChapter, type HallChapter, type HallPage } from "./index";

const SOLO: CharterHandoff = {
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
  seed: new URLSearchParams(location.search).get("seed") ?? "24680",
  rules: { harbour: true, bribery: true, mortgage: false, clean: false },
};

const log = (s: string) => {
  const el = document.getElementById("hxLog");
  if (el) el.textContent = s;
};

let chapter: HallChapter | null = null;
let book: BookApi | null = null;
let cur: HallPage = "hall";

// a stand-in Book: the binding with chapter V's tab only
registerScreen({
  id: "book",
  title: "Book (harness)",
  order: 400,
  init(ctx) {
    if (!ctx.desk) return {};
    const el = document.createElement("div");
    el.id = "llBook";
    ctx.mount.appendChild(el);
    const b = makeBook(el, {
      chapters: [{ id: "hall", rn: "V", name: "City Hall", sub: "" }],
      chapter: "hall",
      desk: ctx.desk,
      onClose: (reason) => {
        if (/^(esc|right)$/.test(reason) && chapter?.backFrom(cur)) {
          turnTo(chapter.backFrom(cur)!);
          return false;
        }
        return true;
      },
    });
    book = b;
    const ch = createHallChapter(ctx, { turnTo: (p) => turnTo(p), panel: () => el, isOpen: () => b.isOpen() });
    chapter = ch;
    const render = () => {
      ch.fill(b.pgL, b.pgR, cur);
      b.sub("hall", ch.tabSub());
    };
    function turnTo(p: HallPage) {
      if (p === cur) return render();
      const dir = ch.pages.indexOf(p) > ch.pages.indexOf(cur) ? 1 : -1;
      cur = p;
      void bookTurn(b.spread, dir, render, {});
    }
    (window as unknown as { __turn: (p: HallPage) => void }).__turn = turnTo;
    return {
      onView() {
        if (b.isOpen()) ch.refresh();
      },
      open(arg) {
        cur = ch.select((arg as never) ?? null);
        render();
        b.open({});
      },
      close() {
        b.close("code");
      },
      isOpen: () => b.isOpen(),
    };
  },
});

async function boot() {
  const stage = document.getElementById("stage")!;
  const source = new LocalSource({ paced: true });
  const game = new Game({ stage, source, saveEachTurn: false });
  game.start();
  await source.start(configFromCharter(SOLO, { fallbackSeed: 24680 }));
  const me = () => game.queue.seat as SeatId;
  const lines = (re: RegExp) => (game.view?.docket ?? []).filter((d) => re.test(d.action.type) && d.available !== false);
  let plan = { tabled: false, stances: new Set<string>(), lobbied: false };
  let autoplay = !new URLSearchParams(location.search).has("manual");
  let stopAt: ((v: NonNullable<Game["view"]>) => boolean) | null = null;
  let busy = false;

  async function step(): Promise<boolean> {
    const v = game.view;
    if (!v || busy || game.queue.busy || game.queue.holding) return false;
    if (v.state.status !== "playing") return false;
    if (!v.waitingOn.includes(me())) return false;
    if (stopAt && stopAt(v)) return false;
    busy = true;
    try {
      let a: Action | null = null;
      if (v.answers.length) {
        a = v.answers.find((x) => /decline|pass/i.test(x.type)) ?? v.answers[0]!;
      } else {
        const table = lines(/^politics\/table$/);
        const st = lines(/^politics\/stance$/).filter((d) => !plan.stances.has((d.action as unknown as { motion: string }).motion));
        const lob = lines(/^politics\/lobby$/);
        const pick = (re: RegExp) => table.find((d) => re.test(d.label));
        if (!plan.tabled && table.length) {
          plan.tabled = true;
          a = (pick(/Zoning Variance/) ?? pick(/Public Holiday/) ?? pick(/Police Budget/) ?? table[0]!).action;
        } else if (st.length) {
          // support our own motions; oppose the others'
          const view = game.view!.state as unknown as { modules: { politics: { agenda: Array<{ id: string; sponsor: string | null }> } } };
          const own = (id: string) => view.modules.politics.agenda.find((m) => m.id === id)?.sponsor === me();
          const want = (x: DocketItem) => ((x.action as unknown as { stance: number }).stance === (own((x.action as unknown as { motion: string }).motion) ? 1 : -1));
          const d = st.find(want) ?? null;
          if (!d) {
            for (const x of st) plan.stances.add((x.action as unknown as { motion: string }).motion);
            return false;
          }
          plan.stances.add((d.action as unknown as { motion: string }).motion);
          a = d.action;
        } else if (!plan.lobbied && lob.length) {
          plan.lobbied = true;
          a = lob[0]!.action;
        } else {
          const roll = lines(/^core\/roll$/)[0];
          const end = lines(/^core\/endTurn$/)[0];
          a = (roll ?? end)?.action ?? null;
        }
      }
      if (!a) return false;
      const r = await game.propose(a);
      log(`${a.type} ${r.ok ? "ok" : r.message}`);
      return true;
    } finally {
      busy = false;
    }
  }
  setInterval(() => {
    if (autoplay) void step();
  }, 60);

  const h = {
    game,
    get view() {
      return game.view;
    },
    get chapter() {
      return chapter;
    },
    get book() {
      return book;
    },
    set autoplay(v: boolean) {
      autoplay = v;
    },
    get autoplay() {
      return autoplay;
    },
    /** stop the bot when the view says so (e.g. v => v.state.clock.round === 3) */
    stopWhen(fn: string | null) {
      stopAt = fn ? (new Function("v", `return (${fn})`) as never) : null;
    },
    resetPlan() {
      plan = { tabled: false, stances: new Set(), lobbied: false };
    },
    openBook(arg?: unknown) {
      game.screens.open("book", arg);
    },
    turnTo(p: HallPage) {
      (window as unknown as { __turn: (p: HallPage) => void }).__turn(p);
    },
    hall: () => {
      const v = game.view;
      const st = v?.state as unknown as { modules: { politics: { agenda: unknown[]; history: unknown[] } }; clock: unknown };
      return { clock: st?.clock, agenda: st?.modules.politics.agenda.length, history: st?.modules.politics.history.length, waiting: v?.waitingOn, holding: game.queue.holding };
    },
    lines: (re: string) => (game.view?.docket ?? []).filter((d: DocketItem) => new RegExp(re).test(d.action.type)).map((d) => ({ label: d.label, available: d.available !== false, reason: d.reason ?? null, hint: d.hint ?? null })),
  };
  (window as unknown as { __h: unknown }).__h = h;
  document.documentElement.dataset.game = "ready";
}
boot().catch((e) => {
  console.error(e);
  document.documentElement.dataset.game = "error";
  log(String(e instanceof Error ? e.stack : e));
});
