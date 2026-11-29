/**
 * The city board and its HUD (docs/ingame.html, the approved look, made real).
 *
 * Registers the "board" screen. It owns two mount points: play.html's `board` (the city, its atmosphere, the event
 * markers, the street view, the dice tray) and `hud` (the plates, the rival chips, the action key, the Route Ribbon,
 * the three doors). The doors open other folders' screens: the Book ("book"), the Post ("letters", src/screens/deals/post)
 * and the Bourse's Terminal ("terminal", src/screens/market); B, P and T press them. A rival chip and the street card's
 * "Make an offer" open the deal sheet ("deals"), or that rival's open offer to you first (the moment card).
 *
 * THE CLIENT NEVER COMPUTES A RULE:
 *   - what the board shows is the view (model.ts reads it: owners, levels, mortgages, construction, positions,
 *     balances, grades, the clock, events, quotes);
 *   - the action key is a Docket line (core/roll, core/endTurn); with neither, it waits and says on whom;
 *   - every animation is an engine event (dice, the walk, the stipend, rent, deeds, building), played through the
 *     animation queue, so the HUD never shows a number before the animation that explains it.
 *
 * Other screens can ask the board for the camera: ctx.open("board", {frame: square}) frames a lot (the moment cards'
 * deed), {home: true} returns to the whole board, {street: eventId} dives into an event's street.
 */
import { BOARD } from "@lien/engine";
import { florins } from "../../game/money";
import { registerScreen, type ScreenContext } from "../../game/screens";
import type { AnimateContext } from "../../game/bus";
import type { Batch, SeatView } from "../../source/types";
import { createCity, type City, type CityEvent } from "./city.js";
import "./board.css";
import { BOARD_HTML, HUD_HTML } from "./markup";
import { journalDelta } from "./cash";
import { buildModel, BOARD_FACTS, eventFacts, linesFor, seatIndex, stateOf, type Damage } from "./model";

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const fl = (c: number) => florins(c);
type Ev = { type: string; [k: string]: unknown };
/** city.js moneyIn turns the player's odometer 560 ms after the notes start flying; a little more, to be sure. */
const IN_MS = 600;

/** Animations off: how long the dice and the landed token stay in view before a card covers the table, ms. */
const STILL_BEAT_MS = 800;
/** The batch ends with a card over the table: a decision waits on the player, or a note (rent, a drawn card, a tip). */
const coversTable = (a: AnimateContext) =>
  !!a.batch.view.answers?.length || a.batch.events.some((x) => /^(property\/rentPaid|events\/(cardDrawn|tipReceived))$/.test(x.type));

/** Arguments other screens may pass to ctx.open("board", arg). */
export type BoardArg = { frame: number } | { home: true } | { street: string };

registerScreen({
  id: "board",
  title: "The city board and HUD",
  order: 10,
  init(ctx) {
    const hudMount = ctx.stage.querySelector<HTMLElement>('[data-screen-mount="hud"]') ?? ctx.mount;
    // the prompt's "bail and appeal" (a turn that starts in the Gaol): the Gaol card opens again in place
    hudMount.addEventListener("click", (e) => {
      const t = (e.target as HTMLElement | null)?.closest?.("[data-gaol-open]");
      if (!t) return;
      e.preventDefault();
      e.stopPropagation();
      ctx.open("moments", { kind: "gaol" });
    });
    ctx.mount.innerHTML = BOARD_HTML;
    hudMount.innerHTML = HUD_HTML;
    // the street view joins the panel desk while it is open, so Esc and the moment cards treat it as one layer
    const streetEl = ctx.mount.querySelector<HTMLElement>("#street")!;

    const damage: Damage[] = [];
    const seen = new Set<string>();
    let city: City | null = null;
    let view: SeatView | null = null;
    let proposing = false;
    let closingStreet = false;
    /** What the prompt said last about the player's own move (it stays up beside End Turn). */
    let say = "";

    const me = () => (view ? seatIndex(stateOf(view), view.seat) : 0);
    const nameOf = (id: unknown) => {
      if (!view) return String(id);
      const st = stateOf(view);
      const k = seatIndex(st, id as string);
      return k === me() ? "You" : k >= 0 ? st.seats[k]!.name : id === null ? "the city" : String(id);
    };
    const idx = (id: unknown) => (view ? seatIndex(stateOf(view), id as string) : -1);
    const sqName = (i: unknown) => BOARD[Number(i)]?.name ?? `square ${String(i)}`;
    const model = (v: SeatView) => buildModel(v, damage, seen);
    const topPanel = () => {
      const t = ctx.desk?.top() as { el?: HTMLElement } | null | undefined;
      return t && t.el && t.el !== streetEl ? t.el : null;
    };

    // ------------------------------------------------------------------ the city, with its hooks
    const hooks = {
      board: BOARD_FACTS,
      florins: fl,
      onPrimary: (ph: "roll" | "end") => void primary(ph),
      onChip: (k: number, el: HTMLElement) => offer(k, null, el),
      canOffer: (k: number) => k !== me(),
      offer: (k: number, sq: number | null, el: HTMLElement) => offer(k, sq, el),
      openBook: () => ctx.open("book", "estate"),
      openPost: (el: HTMLElement) => ctx.open("letters", { opener: el }),
      openBourse: (el: HTMLElement) => ctx.open("terminal", { opener: el }),
      openMenu: () => ctx.open("quarter", "pause"),
      panelOpen: () => !!topPanel(),
      yieldPanel: () => {
        const t = ctx.desk?.top() as { el?: HTMLElement; mandatory?: boolean } | null | undefined;
        if (!t || !t.el || t.el === streetEl || t.mandatory || !t.el.closest('[data-screen-mount="moments"]')) return false;
        ctx.close("moments", "key");
        return !topPanel();
      },
      busy: () => ctx.queue.busy || proposing || ctx.answers().length > 0,
      seen: (ev: CityEvent) => {
        seen.add(ev.id);
        ev.seen = true;
      },
      eventFacts: (ev: CityEvent) => (view ? eventFacts(stateOf(view), me(), ev, esc) : { line: "", facts: [] }),
      eventLines: (ev: CityEvent) => (view ? linesFor(ev, ctx.docket()) : []),
      propose: async (a: unknown) => {
        proposing = true;
        try {
          return await ctx.propose(a as Parameters<ScreenContext["propose"]>[0]);
        } finally {
          proposing = false;
        }
      },
      streetOpened: (el: HTMLElement) => {
        ctx.desk?.open(el, {
          kind: "doc",
          tier: "moment",
          modal: false,
          trap: true,
          focus: false as unknown as null,
          sound: false,
          onClose: () => {
            if (!closingStreet && city?.streetOpen) city.exitStreet();
          },
        });
      },
      streetClosed: (el: HTMLElement) => {
        closingStreet = true;
        try {
          if (ctx.desk?.isOpen(el)) ctx.desk.close(el, { reason: "code", sound: false });
        } finally {
          closingStreet = false;
        }
      },
    };

    /** A rival's chip or the street card's "Make an offer": that rival's open offer to you comes first (the moment
     *  card: Sign, Decline, Counter, or your own offer); otherwise the deal sheet (src/screens/deals) opens in place. */
    function offer(k: number, square: number | null, opener: HTMLElement) {
      if (!view) return;
      const st = stateOf(view);
      const to = st.seats[k]?.id;
      if (!to || k === me()) return;
      type Offer = { status?: string; proposer?: string; draft?: { parties?: string[] } };
      const contracts = (st.modules as unknown as { contracts?: { contracts?: Record<string, Offer> } }).contracts?.contracts ?? {};
      const mine = view.seat as string;
      const theirs = Object.values(contracts).some((c) => c.status === "offered" && c.proposer === to && (c.draft?.parties ?? []).includes(mine));
      if (theirs) ctx.open("moments", { kind: "offer", to, square, opener });
      else ctx.open("deals", { to, square, opener });
    }

    /** The source version the key's last accepted action produced: until the screen shows it, the Docket on screen
     *  still offers that line, and a second press would send it again (the engine refuses it: "not your turn"). */
    let keyWaitFor = -1;
    // debug (the play-through reads it when the key does nothing): what the key is waiting for
    (window as unknown as { __boardKey?: unknown }).__boardKey = () => ({ proposing, keyWaitFor, pending: !!city?.pendingKey, applied: ctx.view()?.version ?? null, street: !!city?.streetOpen });
    /** The key's press is filed and its answer not yet on screen: a second press is ignored (End Turn shows it). */
    const keyFiled = () => proposing || (ctx.view()?.version ?? 0) < keyWaitFor;
    async function primary(ph: "roll" | "end") {
      if (keyFiled()) return;
      const type = ph === "roll" ? "core/roll" : "core/endTurn";
      const line = ctx.docket(type).find((d) => d.available !== false);
      if (!line) return keyFromView();
      proposing = true;
      if (ph === "end") {
        say = "";
        // from the press until the answer is on the board: the key stays down with the busy dots (a quarter's close can
        // keep the table busy for seconds) and takes no second press
        city?.pending(true, "<em>Ending your turn…</em>");
      }
      let ok = false;
      try {
        const r = await ctx.propose(line.action);
        ok = r.ok;
        if (!r.ok) city?.slip(esc(r.message));
        else keyWaitFor = Math.max(keyWaitFor, ctx.source.view?.version ?? keyWaitFor);
      } catch (e) {
        console.error("[board] the action key's proposal failed", e);
      } finally {
        proposing = false;
      }
      if (!ok) city?.pending(false);
      if (!ctx.queue.busy) keyFromView();
    }

    // ------------------------------------------------------------------ the action key, from the Docket
    function waitingKey(seat: unknown, mode: string) {
      if (!city || !view) return;
      city.pending(false);
      const st = stateOf(view);
      const k = seatIndex(st, seat as string);
      const s = st.seats[k];
      const name = s ? s.name : "the city";
      const short = s ? s.name.replace(/[“”"]/g, "").trim().split(/\s+/).pop() : "";
      const doing = mode === "answer" ? "is deciding" : "is playing";
      city.quiet(false);
      city.setPrompt(`<b>${esc(name)}</b> ${doing}…`, "waiting", {
        sub: `${esc(short)}’s turn`,
        why: `Not your turn: ${name} ${doing}. Space skips to your turn.`,
        aria: `Waiting: ${name} ${doing}`,
      });
    }

    function keyFromView() {
      if (!city || !view) return;
      // End Turn filed: until the view it produced is on screen, the Docket here still offers it; the key stays pending
      if (city.pendingKey && keyFiled() && !view.answers.length) return;
      city.pending(false);
      const st = stateOf(view);
      if (st.status === "over") {
        city.quiet(false);
        city.setPrompt("The game is over.", null);
        return;
      }
      const mine = view.seat !== null && view.waitingOn.includes(view.seat);
      const roll = ctx.docket("core/roll").find((d) => d.available !== false);
      const end = ctx.docket("core/endTurn").find((d) => d.available !== false);
      if (mine && view.answers.length) {
        // a decision is up: the moment card has the floor
        city.quiet(true);
        city.setPrompt(st.turn.active === view.seat && say ? say : "A decision waits on you.", null);
        return;
      }
      if (mine && roll) {
        city.quiet(false);
        const again = /again/i.test(roll.label);
        const inGaol = view.docket.some((d) => d.action.type === "events/payBail");
        city.setPrompt(
          inGaol
            ? `In the Debtors’ Gaol. <em>Roll for doubles</em>, or <button type="button" class="say-gaol" data-gaol-open>bail and appeal</button>.`
            : again
              ? `Doubles. <em>Roll again.</em>`
              : "Your turn. Roll the dice.",
          "roll",
        );
        return;
      }
      if (mine && end) {
        city.quiet(false);
        city.setPrompt(`${say ? say + " " : ""}<em>End your turn when you’re ready.</em>`, "end");
        return;
      }
      const other = view.waitingOn.find((s) => s !== view!.seat) ?? st.turn.active;
      waitingKey(other, view.waitingFor);
    }

    // ------------------------------------------------------------------ animators: every one an engine event
    const A = ctx.animators;
    const isMe = (seat: unknown) => !!view && seat === view.seat;
    const opts = (a: AnimateContext) => ({ speed: a.speed || 1, instant: a.instant });
    const rivalSay = (a: AnimateContext, html: string) => {
      if (a.rival && city && !a.instant) city.setPrompt(html, "waiting", { sub: "", why: "Not your turn. Space skips to your turn.", aria: "Waiting" });
    };

    A.on("core/turnStarted", async (e, a) => {
      const ev = e as unknown as Ev;
      // animations off: the last throw's dice stay on the table until the next turn (or a card frames a lot)
      if (a.still) city?.clearDice(true);
      city?.setActive(idx(ev.seat));
      if (isMe(ev.seat)) say = "";
      if (!isMe(ev.seat)) {
        waitingKey(ev.seat, "turn");
        await a.wait(380);
      }
    });

    A.on("core/diceRolled", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { d1: number; d2: number; total: number; doubles: boolean };
      if (isMe(ev.seat) && !a.instant && a.still) {
        // animations off: the two faces and the stamped total are on the table at once; they stay there while the
        // token is put down, until the next turn or a moment card
        await city.throwDice(ev.d1, ev.d2);
        city.setPrompt(`${ev.d1} and ${ev.d2}${ev.doubles ? ", doubles" : ""}. <em>${ev.total} squares along the Ring.</em>`, "moving");
      } else if (isMe(ev.seat) && !a.instant) {
        city.setPrompt("Rolling…", "throw");
        await city.throwDice(ev.d1, ev.d2);
        // the stamped slip stays on the table while the prompt reads the throw (dice.html), then the token walks
        city.setPrompt(`${ev.d1} and ${ev.d2}${ev.doubles ? ", doubles" : ""}. <em>${ev.total} squares along the Ring.</em>`, "moving");
        await a.wait(950);
        city.clearDice();
      } else {
        if (!a.instant) city.room(() => city!.snd("dice", { volume: 0.6 }));
        rivalSay(a, `<b>${esc(nameOf(ev.seat))}</b> rolls ${ev.d1} and ${ev.d2}.`);
        await a.wait(520);
      }
    });

    A.on("core/moved", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { from: number; to: number; steps: number; direct: boolean };
      const k = idx(ev.seat);
      if (k < 0) return;
      const steps = ev.steps > 0 ? ev.steps : (ev.to - ev.from + 40) % 40;
      if (a.still && !a.instant) {
        // animations off: the token is put down on its square at once and its landing marked; the camera stays put
        // unless the square is out of sight
        city.putDown(k, ev.to);
        if (isMe(ev.seat)) {
          city.reveal(ev.to);
          // a card is about to cover the table (a decision, the rent invoice, a drawn card): the throw and the landing
          // stay in view a moment first. Nothing moves; it is a pause, not an animation
          if (coversTable(a)) await new Promise((r) => setTimeout(r, STILL_BEAT_MS));
        }
        await a.wait(isMe(ev.seat) ? 220 : 120);
        return;
      }
      const jump = ev.direct && steps > 12;
      const o = { ...opts(a), follow: isMe(ev.seat) && !a.instant, fast: !isMe(ev.seat) };
      const step = (o.fast ? 200 : 300) * (steps > 12 ? 0.6 : 1);
      const walking = city.walk(k, ev.from, jump ? 0 : steps, jump ? { instant: true } : o);
      if (jump) {
        if (isMe(ev.seat)) city.flyTo(ev.to);
      } else {
        await Promise.race([walking, a.wait(120 + steps * step + 600)]);
        city.finishWalk();
      }
      city.follow(null);
      await a.wait(isMe(ev.seat) ? 220 : 120);
    });

    /**
     * Money arriving in the player's own hand: city.moneyIn flies the notes and turns the odometer IN_MS later. The
     * batch's view must not land before that turn, or the turn adds the amount again on top of the view's figure (a rival's
     * rent at the fast pace waits only 350 ms; Space ends the wait at once), and the cash shown stays too high until the
     * next view. Resolves once the odometer has turned.
     */
    function moneyInMine(k: number, cents: number, from: [number, number], a: AnimateContext): Promise<void> {
      const quick = a.instant;
      city?.moneyIn(k, cents, from, quick);
      // animations off: moneyIn has set the figure already
      return quick || a.still ? Promise.resolve() : new Promise((r) => setTimeout(r, IN_MS));
    }

    A.on("core/stipendPaid", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { cents: number; landed: boolean };
      const k = idx(ev.seat);
      if (isMe(ev.seat)) {
        const landing = moneyInMine(k, ev.cents, city.lotStagePt(0), a);
        city.slip(`${ev.landed ? "On" : "Passed"} the Customs House: stipend <b>${fl(ev.cents)}</b>.`);
        await a.wait(900);
        await landing;
      } else {
        // a rival's chip shows the band of their cash (the view's figure is its floor, never exact): it moves when the
        // batch's view lands, never by adding this exact amount to a floor
        rivalSay(a, `<b>${esc(nameOf(ev.seat))}</b> collects the stipend, ${fl(ev.cents)}.`);
        await a.wait(300);
      }
    });

    A.on("core/landed", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { square: number };
      if (isMe(ev.seat)) {
        say = `You land on <b>${esc(sqName(ev.square))}</b>.`;
        const asks = a.batch.events.some((x) => {
          const p = (x as unknown as Ev).pending as { seats?: string[]; data?: { square?: number } } | undefined;
          return x.type === "core/pendingAdded" && !!p?.seats?.includes(view?.seat ?? "") && p?.data?.square === ev.square;
        });
        if (asks) city.focusLot(ev.square);
        else if (a.still) city.reveal(ev.square);
        else city.camHome(1000);
        city.setPrompt(say, "moving");
        await a.wait(260);
      } else {
        rivalSay(a, `<b>${esc(nameOf(ev.seat))}</b> lands on ${esc(sqName(ev.square))}.`);
        await a.wait(480);
      }
    });

    A.on("property/rentPaid", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { payer: string; owner: string; square: number; cents: number };
      const p = idx(ev.payer), o = idx(ev.owner);
      const what = ev.kind === "tram" ? "the tram fare" : ev.kind === "utility" ? "the utility bill" : "rent";
      // only the player's own cash moves with the event: a rival's chip shows a band, whose figure in the view is the
      // band's floor, so floor + this exact amount would show a band they are not in (or "in debt" when they are not)
      if (isMe(ev.payer)) {
        city.moneyOut(p, ev.cents, o >= 0 ? city.chipPt(o) : city.lotStagePt(ev.square), a.instant);
        city.sfx.rent?.();
        say = `You pay <b>${esc(nameOf(ev.owner))}</b> ${fl(ev.cents)}, ${what} on ${esc(sqName(ev.square))}.`;
        city.setPrompt(say, "moving");
        await a.wait(1000);
      } else if (isMe(ev.owner)) {
        const landing = moneyInMine(o, ev.cents, city.lotStagePt(ev.square), a);
        rivalSay(a, `<b>${esc(nameOf(ev.payer))}</b> pays you ${fl(ev.cents)}, ${what} on ${esc(sqName(ev.square))}.`);
        await a.wait(1000);
        await landing;
      } else {
        rivalSay(a, `<b>${esc(nameOf(ev.payer))}</b> pays ${esc(nameOf(ev.owner))} ${fl(ev.cents)}, ${what}.`);
        await a.wait(600);
      }
    });

    // a deed changes hands: the flag rises on the plinth and the ribbon tile fills (before the view, which then agrees)
    const lotOf = (sq: number) => {
      const st = view ? stateOf(view) : null;
      const l = st?.lots.find((x) => x.square === sq);
      return { lv: l?.level ?? 0, mort: !!l?.mortgaged, build: !!l?.underConstruction };
    };
    A.on("property/deedTransferred", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { square: number; to: string | null; price: number };
      const k = ev.to === null ? -1 : idx(ev.to);
      const own = ev.to === null ? -1 : k >= 0 ? k : stateOf(view!).seats.length;
      city.setLot(ev.square, { ...lotOf(ev.square), own }, { flag: !a.instant });
      if (!a.instant) {
        if (isMe(ev.to)) city.sfx.deed?.();
        else city.room(() => city!.sfx.stamp?.());
      }
      await a.wait(a.rival ? 500 : 700);
    });
    A.on("property/bought", async (e, a) => {
      const ev = e as unknown as Ev & { square: number; price: number };
      if (isMe(ev.seat)) {
        say = `<b>${esc(sqName(ev.square))}</b> is yours.`;
        city?.unfocus();
      } else rivalSay(a, `<b>${esc(nameOf(ev.seat))}</b> buys ${esc(sqName(ev.square))} for ${fl(ev.price)}.`);
      await a.wait(a.rival ? 700 : 300);
    });
    A.on("property/auctionWon", async (e, a) => {
      const ev = e as unknown as Ev & { price: number; subject: { kind: string; square?: number } };
      const what = ev.subject?.square !== undefined ? sqName(ev.subject.square) : "the lot";
      if (isMe(ev.seat)) say = `You win <b>${esc(what)}</b> at auction for ${fl(ev.price)}.`;
      else {
        rivalSay(a, `<b>${esc(nameOf(ev.seat))}</b> wins ${esc(what)} at auction for ${fl(ev.price)}.`);
        if (!a.rival) say = `<b>${esc(nameOf(ev.seat))}</b> wins ${esc(what)} at auction for ${fl(ev.price)}.`;
      }
      city?.unfocus();
      await a.wait(a.rival ? 700 : 300);
    });
    A.on("property/declined", async () => {
      city?.unfocus();
    });
    A.on("property/constructionStarted", async (e, a) => {
      if (!city) return;
      const ev = e as unknown as Ev & { owner: string; square: number; level: number; cost: number };
      const l = lotOf(ev.square);
      const k = idx(ev.owner);
      city.setLot(ev.square, { own: k, lv: Math.max(0, ev.level - 1), mort: l.mort, build: true }, { build: true });
      if (!a.instant) city.room(() => city!.sfx.build?.());
      rivalSay(a, `<b>${esc(nameOf(ev.owner))}</b> builds on ${esc(sqName(ev.square))}.`);
      if (isMe(ev.owner)) say = `Building begins on <b>${esc(sqName(ev.square))}</b>.`;
      await a.wait(a.rival ? 600 : 400);
    });
    A.on("events/buildingDamaged", async (e, a) => {
      const ev = e as unknown as Ev & Damage;
      if (view) damage.push({ square: ev.square, cause: ev.cause, from: ev.from, to: ev.to, owner: ev.owner, insured: ev.insured, quarter: stateOf(view).clock.quarter });
      if (!a.instant) city?.slip(`${esc(sqName(ev.square))} is damaged: ${esc(ev.cause)}.`);
      await a.wait(600);
    });
    A.on("core/seatBankrupt", async (e, a) => {
      const ev = e as unknown as Ev;
      // the Receiver's letter tells the player of their own bankruptcy, and the last bankruptcy ends the game (the final
      // Gazette has the floor): no slip over either
      if (!isMe(ev.seat) && stateOf(a.batch.view).status !== "over") city?.slip(`<b>${esc(nameOf(ev.seat))}</b> ${isMe(ev.seat) ? "are" : "is"} bankrupt.`, 4200);
      await a.wait(1200);
    });

    // every other movement of the player's own money: the odometer follows the ledger's postings as they happen. The
    // rivals' chips wait for the view (a band from its floor; see journalDelta)
    A.on("core/journal", (e) => {
      if (!city || !view) return;
      const d = journalDelta(e, view.seat);
      if (d) city.adjustCash(me(), d);
    });

    // a rival's batch starts: the chip steps forward and the key waits, saying on whom
    ctx.bus.on("batch", ({ batch, rival }) => {
      if (!city || !view || batch.reset) return;
      if (rival && batch.cause.seat) {
        city.setActive(idx(batch.cause.seat));
        if (!ctx.queue.skipping) waitingKey(batch.cause.seat, "turn");
      }
    });
    ctx.bus.on("pace", ({ skipping }) => {
      if (skipping) city?.finishWalk();
    });

    return {
      onView(v: SeatView, batch: Batch | null) {
        view = v;
        // a reset (a join, a reload, the host loading a save) starts the versions again: the key's wait for the
        // version its last press produced belongs to the old game (left as it was, the key would stay dead until the
        // new game's versions caught up with the old one's)
        if (batch?.reset) {
          keyWaitFor = -1;
          city?.pending(false);
        }
        const m = model(v);
        if (!city) {
          city = createCity(hooks as never);
          city.boot(m);
          (window as unknown as { __board?: unknown }).__board = city;
        } else city.sync(m);
        if (batch?.reset) say = "";
        // a decision answered or gone: the camera lets go of the lot
        if (!v.answers.length && city.framed >= 0) city.unfocus();
        if (!ctx.queue.busy || (v.seat && v.waitingOn.includes(v.seat))) keyFromView();
        // after a reset no further batch need follow (the host loaded a save, and the game waits on someone): the key
        // must not keep the old game's line ("Roll" for a turn that is no longer this player's) once the queue settles
        else if (batch?.reset) void ctx.queue.idle().then(() => keyFromView());
      },
      open(arg?: unknown) {
        if (!city || !arg || typeof arg !== "object") return;
        const o = arg as Partial<{ frame: number; home: boolean; street: string }>;
        if (typeof o.frame === "number") city.focusLot(o.frame);
        else if (o.home) city.unfocus();
        else if (typeof o.street === "string") city.enterStreet(o.street);
      },
      close() {
        city?.unfocus();
      },
      isOpen: () => true,
    };
  },
});

