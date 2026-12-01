/**
 * The quarter screen: the game's frame.
 *
 *   - the quarter end: when the engine's core/quarterEnded arrives, the Gazette edition of that quarter plays
 *     (docs/ui/gazette.html), built from the quarter's real events (edition.ts). It holds the animation queue until
 *     the player continues, then night passes and the new season comes up on the board;
 *   - the pause menu (Esc with nothing open, or the HUD's ☰): resume, save, settings, quit (pause.ts);
 *   - bankruptcy: a rival's (a short notice from the Receiver) and the player's (a letter that waits) (notice.ts);
 *   - the end of the game: the final Gazette, the Final Account, the Honours, then the title or a new game (end.ts).
 *
 * THE CLIENT NEVER COMPUTES A RULE: every figure on these pages is an engine event's or the view's. The information
 * rule holds too: facts and contracted terms only, never forecasts, rankings of options or advice.
 */
import { BOARD, mayoralty, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { readCharter, TITLE_KEY } from "../../game/saves";
import { registerScreen } from "../../game/screens";
import type { RoomSource } from "../../source/room";
import type { Batch, SeatView } from "../../source/types";
import { leaveRoom } from "../multiplayer/entry";
import { buildEdition, closeStart, myDelta, roman, SEASON } from "./edition";
import { EndOfGame } from "./end";
import { GazetteRoom } from "./gazette";
import { Notices, type BankruptFacts } from "./notice";
import { applyPrefs, PauseMenu, readPrefs } from "./pause";
import "./quarter.css";

export type QuarterView = "gazette" | "pause" | "bankruptcy" | "end";

type Ev = { type: string; [k: string]: unknown };
const stateOf = (v: SeatView) => v.state as unknown as GameState;
const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};

registerScreen({
  id: "quarter",
  title: "Quarter end, pause and end of game",
  order: 500,
  init(ctx) {
    const desk = () => ctx.desk;
    const room = new GazetteRoom(ctx.mount, desk);
    const pause = new PauseMenu(ctx, ctx.mount);
    // the charter this game was dealt from, kept for "Play again" (the title's record is cleared at game over)
    const charter = readCharter<Record<string, unknown>>();
    const playAgain = () => {
      try {
        if (charter && Array.isArray(charter.chairs)) {
          const { seed: _seed, q: _q, year: _y, savedAt: _s, ...rest } = charter;
          localStorage.setItem(TITLE_KEY, JSON.stringify(rest));
        }
      } catch {
        /* the default charter deals instead */
      }
      location.href = "play.html#new";
    };
    // A LAN table: its host opens a new table (the same Charter terms, "ll.table"); a guest goes back to the title.
    const lan = ctx.source.kind === "room" ? (ctx.source as unknown as RoomSource) : null;
    const again = lan
      ? () => {
          if (!lan.isHost) return void ctx.quit();
          void leaveRoom(lan).finally(() => (location.href = "play.html#host"));
        }
      : playAgain;
    const end = new EndOfGame(ctx.mount, desk, { toTitle: () => void ctx.quit(), playAgain: again, ...(lan ? { againLabel: lan.isHost ? "A new table" : "Back to the title" } : {}) });
    const notices = new Notices(ctx.mount, desk);
    const L = (window as unknown as { LL?: { hydrate?(r: HTMLElement): void; buttons?: { init?(r: HTMLElement): void } } }).LL;
    L?.hydrate?.(ctx.mount);
    L?.buttons?.init?.(ctx.mount);
    applyPrefs(readPrefs());

    // ------------------------------------------------------------------ the quarter's events, as they play
    /** Events of the current quarter from batches already shown. */
    let log: GameEvent[] = [];
    /** The player's cash when this quarter's close began (from the view before that batch, plus its postings so far). */
    let cashBefore: number | null = null;
    /** Seats in the order they went bankrupt (as far as this session saw). */
    const fallen: SeatId[] = [];
    let endShown = false;

    ctx.bus.on("batch", ({ batch }) => {
      if (batch.reset) {
        log = [];
        cashBefore = null;
        room.abort();
        room.nightOff();
        notices.abort();
        return;
      }
      const me = ctx.seat;
      const v = ctx.view();
      if (!v || !me || cashBefore !== null) return;
      const st = stateOf(v);
      let cash = st.ledger.cash[me] ?? 0;
      for (const e of batch.events) {
        if (e.type === "core/quarterStep" && closeStart([e], st.clock.quarter) === 0) {
          cashBefore = cash;
          break;
        }
        cash += myDelta(e, me);
      }
    });
    ctx.bus.on("view", ({ batch }) => {
      if (!batch) return;
      if (batch.reset) {
        log = [];
        return;
      }
      for (const e of batch.events) {
        if (e.type === "core/seatBankrupt" && !fallen.includes((e as unknown as Ev).seat as SeatId)) fallen.push((e as unknown as Ev).seat as SeatId);
      }
      const evs = batch.events;
      let started = -1;
      for (let i = evs.length - 1; i >= 0; i--)
        if (evs[i]!.type === "core/quarterStarted") {
          started = i;
          break;
        }
      if (started >= 0) {
        log = evs.slice(started + 1);
        cashBefore = null;
      } else log.push(...evs);
    });

    const names = (st: GameState) => ({
      ink: (owner: string | null) => st.seats.find((s) => s.id === owner)?.ink ?? null,
      name: (owner: string | null) => (owner === ctx.seat ? "You" : st.seats.find((s) => s.id === owner)?.name ?? (owner === "EXCHEQUER" ? "The City" : owner ?? "The City")),
    });

    // ------------------------------------------------------------------ the quarter end: the Gazette holds the queue until read
    ctx.animators.on(
      "core/quarterEnded",
      async (ev, a) => {
        const evs = a.batch.events;
        const i = evs.indexOf(ev);
        if (evs.slice(i + 1).some((e) => e.type === "core/gameOver")) return; // the final edition reports this close
        const after = stateOf(a.batch.view);
        const me = ctx.seat;
        const out = !me || after.seats.find((s) => s.id === me)?.status !== "active";
        if (out && a.instant) return; // watching a game the player is out of, and skipping: no paper
        const edition = buildEdition({ events: [...log, ...evs.slice(0, i + 1)], after, me, cashBefore });
        const next = evs.slice(i + 1).find((e) => e.type === "core/quarterStarted") as unknown as { quarter: number; year: number; quarterOfYear: number } | undefined;
        const nq = next?.quarter ?? edition.quarter + 1;
        const qoy = next?.quarterOfYear ?? ((nq - 1) % 4) + 1;
        const year = next?.year ?? Math.floor((nq - 1) / 4) + 1;
        const season = SEASON[qoy - 1] ?? "";
        room.setNight(`Quarter ${roman(qoy)} · Year ${year}`, `${season.charAt(0).toUpperCase() + season.slice(1)} comes to Porthaven`);
        pause.close();
        await room.play(edition, { quick: a.instant, nextQuarter: nq, names: names(after), ...(out ? { autoCloseMs: 9000 } : {}) });
        // the night lifts once the new quarter is on the board (this batch's view), or after a moment regardless
        const lift = () => setTimeout(() => room.nightOff(), 700);
        const off = ctx.bus.on("view", () => {
          off();
          lift();
        });
        setTimeout(() => {
          off();
          room.nightOff();
        }, 3200);
      },
      { hold: true },
    );

    // ------------------------------------------------------------------ bankruptcy
    const facts = (st: GameState, seat: SeatId, batch: Batch): BankruptFacts => {
      const k = st.seats.findIndex((s) => s.id === seat);
      const s = st.seats[k];
      const evs = batch.events as unknown as Ev[];
      const b = evs.find((e) => e.type === "banking/bankrupt" && e.seat === seat);
      // the Receiver pays each claim by name (the position's own terms), never by its ledger id; a secured claim that
      // its collateral did not cover comes back among the unsecured for the rest
      const named = new Set<string>();
      const paid = evs
        .filter((e) => e.type === "banking/distribution" && e.seat === seat)
        .map((e) => {
          const id = String(e.claim);
          const label = claimLabel(st, id, Number(e.rank)) + (named.has(id) ? " (the rest)" : "");
          named.add(id);
          return { claim: id, label, claimCents: Number(e.claimCents), paid: Number(e.paid) };
        });
      const v = ctx.view();
      const c = (v ? stateOf(v) : st).clock;
      return {
        name: seat === ctx.seat ? (s?.name ?? "You") : (s?.name ?? seat),
        ink: s?.ink ?? "#857860",
        portrait: s?.kind === "ai" ? PORTRAIT[st.config.seats[k]?.personality ?? ""] ?? "avatar-topper" : "avatar-topper",
        date: `Q${c.quarterOfYear} · Year ${c.year}`,
        writtenOff: b ? Number(b.writtenOff) : null,
        paid,
        mayoralty: mayoralty(st.config),
      };
    };
    const LOAN: Record<string, string> = {
      mortgage: "Mortgage",
      termLoan: "Merchant Bank loan",
      mbpRefi: "Merchant Bank refinancing",
      marginLoan: "Margin loan",
      harbourmaster: "The Harbourmaster's loan",
      hmNote: "The Harbourmaster's note",
    };
    const RANK = ["Claims", "Secured creditors", "Tax arrears", "Court judgments", "Unsecured creditors", "Subordinated claims"];
    function claimLabel(st: GameState, id: string, rank: number): string {
      const p = (st.positions as Record<string, { kind?: string; terms?: { loan?: string }; collateral?: { kind?: string; square?: number } | null }>)[id];
      if (!p) return RANK[rank] ?? "Claims";
      const loan = p.terms?.loan ? LOAN[p.terms.loan] : undefined;
      const kind = loan ?? (p.kind ? p.kind.charAt(0).toUpperCase() + p.kind.slice(1).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase() : RANK[rank] ?? "Claims");
      const on = p.collateral?.kind === "lot" && typeof p.collateral.square === "number" ? ` on ${BOARD[p.collateral.square]?.name ?? "a deed"}` : "";
      return kind + on;
    }
    const isMine = (e: GameEvent) => e.type === "core/seatBankrupt" && (e as unknown as Ev).seat === ctx.seat && ctx.seat !== null;
    ctx.animators.on(
      (e) => isMine(e),
      async (ev, a) => {
        const evs = a.batch.events;
        if (evs.slice(evs.indexOf(ev) + 1).some((e) => e.type === "core/gameOver")) return; // the end screen says it
        pause.close();
        const choice = await notices.mine(facts(stateOf(a.batch.view), ctx.seat!, a.batch));
        if (choice === "menu") void ctx.quit();
        else if (choice === "again") again();
      },
      { hold: true },
    );
    ctx.animators.on(
      (e) => e.type === "core/seatBankrupt" && !isMine(e),
      async (ev, a) => {
        await notices.rival(facts(stateOf(a.batch.view), (ev as unknown as Ev).seat as SeatId, a.batch), (ms) => a.wait(ms), a.instant);
      },
    );

    // ------------------------------------------------------------------ the end of the game
    ctx.animators.on("core/gameOver", async (_ev, a) => {
      if (!a.instant) await a.wait(600);
    });
    const showEnd = (v: SeatView) => {
      if (endShown) return;
      endShown = true;
      pause.close();
      room.abort();
      room.nightOff();
      notices.abort();
      end.enter(stateOf(v), v.seat, fallen);
    };

    // Esc with nothing open: the pause board (the kit's desk reports it as "pause")
    ctx.desk?.on((e: unknown) => {
      const t = (e as { type?: string }).type;
      if (t !== "pause") return;
      const v = ctx.view();
      if (end.isOpen || room.isOpen || (v && stateOf(v).status === "over")) return;
      pause.open();
    });

    (window as unknown as { __quarter?: unknown }).__quarter = { room, pause, end, notices, get log() { return log; }, fallen };

    return {
      onView(view) {
        if (stateOf(view).status === "over") showEnd(view);
      },
      open(what) {
        const w = (what as QuarterView | undefined) ?? "pause";
        const v = ctx.view();
        if (w === "end" && v && stateOf(v).status === "over") {
          endShown = false;
          showEnd(v);
        } else if (w === "pause" && !end.isOpen && !room.isOpen) {
          if (pause.isOpen) pause.close();
          else pause.open();
        }
      },
      close() {
        pause.close();
      },
      isOpen: () => pause.isOpen || room.isOpen || end.isOpen,
    };
  },
});
