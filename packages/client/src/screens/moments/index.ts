/**
 * Moment cards: every decision the engine puts to the player, as one card over the city with the lot framed
 * (docs/ui/moments.html, the approved look, made real), plus the in-place offer slip.
 *
 *   pending decisions (view.state.pending + view.answers), each a card:
 *     buyOrDecline     the title deed: price, printed rent ladder, what you hold in the ward; BUY / AUCTION
 *     englishAuction   the Auction Room: current bid, the rivals' paddles (animated from property/bidPlaced),
 *                      the Docket's bid lines, a typed bid, drop out
 *     sealedAuction    one sealed bid against the reserve (liquidations, the government land sale); the reveal
 *                      plays from property/auctionWon / auctionUnsold
 *     tender           the Public Works Tender (a sealed bid)
 *     assessor         the Assessor's two ways to pay
 *     receivership, foreclosure, hmDebtSale   sealed bids on a list of items (banking/sealedBid)
 *     anything else    a plain card listing its answer lines
 *   from events, dismissable:
 *     property/rentPaid (you paid)          the rent invoice (holds the queue until noted)
 *     events/cardDrawn, events/tipReceived  the card turns over, its effects listed (holds the queue)
 *     contracts/*                           a rival's answer to your offer; a rival's offer to you
 *   from the view:
 *     cash below zero on your turn          the rescue sheet: the Docket's funding lines with their exact terms,
 *                                           unranked, no commentary
 *   from other screens: ctx.open("moments", {kind: "offer", to, square, opener})  the offer slip, in place
 *
 * THE CLIENT NEVER COMPUTES A RULE: every key is a Docket line or an answer (greyed ones keep the engine's reason in
 * the hang tag); every amount is the engine's; a refusal shows the engine's message on the card.
 */
import { clockFor } from "../multiplayer/clocks";
import { BOARD, CHARTER_LOT_MULT, DEV_LEVELS, TRAM_FEES, WARDS, printedRent, type Action, type DocketItem, type GameState, type PendingDecision, type SeatId } from "@lien/engine";
import { draftIssues, registrationFee } from "@lien/engine/src/modules/contracts/validate";
import { mayoralty } from "@lien/engine/src/core/edition";
import { wholeDealTax } from "@lien/engine/src/modules/contracts/edition3";
import { wardLevyOf } from "@lien/engine/src/modules/property/calc";
import { ceilingAt } from "../book/model";
import { OFFER_LIFETIME_QUARTERS } from "@lien/engine/src/modules/contracts";
import type { AnimateContext } from "../../game/bus";
import { registerScreen, type ScreenContext } from "../../game/screens";
import type { Batch, SeatView } from "../../source/types";
import { corners, envelopeSVG, paddleSVG, plinthSVG, ROMAN, rosetteSVG, waxSeal } from "./art";
import {
  cashOf,
  esc,
  factsAfter,
  fl,
  lineFor,
  myDecisions,
  namesIn,
  nice,
  numHTML,
  quarterName,
  seatsOf,
  sqName,
  stateOf,
  wardOf,
  type Fact,
  type Seats,
} from "./facts";
import { instantMs } from "../../game/motion";
import { $, $$, Cards, LL, hideTag, hydrate, icon, kitIcon, onCommit, pha, press, primary, primaryNow, reduced, setOff, sfx, shake, sleep, stampOn, typeInto } from "./kitx";
import "./moments.css";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
type Ev = Record<string, Any> & { type: string };

/** What the board may ask for: ctx.open("moments", arg). */
export type MomentsArg = { kind: "offer"; to: SeatId; square?: number | null; opener?: HTMLElement | null };
/** The board's prompt asks for the Gaol card again: ctx.open("moments", { kind: "gaol" }). */
export type MomentsGaolArg = { kind: "gaol" };

/** Funding actions the rescue sheet lists, as the Docket offers them (in the Docket's own order). */
const FUNDING = new Set([
  "property/mortgage",
  "banking/mortgage",
  "property/demolish",
  "banking/takeLoan",
  "banking/hmBorrow",
  "banking/marginBorrow",
  "bourse/sell",
  "bourse/sellBond",
  "bourse/issueBond",
  "banking/acceptRescue",
]);
const PADDLE_NO = [7, 12, 23, 31, 44, 58, 63, 71];
/** The rescue sheet's key word for the chosen line (its full terms stay on the line and in the hang tag). */
const VERB: Record<string, string> = {
  "property/mortgage": "Mortgage",
  "banking/mortgage": "Mortgage",
  "property/demolish": "Sell back",
  "banking/takeLoan": "Borrow",
  "banking/hmBorrow": "Ring him",
  "banking/marginBorrow": "Borrow",
  "bourse/sell": "Sell",
  "bourse/sellBond": "Sell",
  "bourse/issueBond": "Issue",
  "banking/acceptRescue": "Accept",
};

interface Shown {
  key: string;
  kind: string;
  panel: HTMLElement;
  card: HTMLElement;
  mandatory: boolean;
  pendingId: string | null;
  auction: string | null;
  square: number | null;
  /** Settled: the decision is over but the card stays for reading (a reveal); onView leaves it. */
  settled: boolean;
  closed: boolean;
  update?(v: SeatView): void;
  /** Resolves a holding animator when the card goes. */
  done: Array<() => void>;
  prevPrimary: HTMLElement | null;
  /** Bidders' state on an auction card. */
  au?: AuctionCard;
  again?: (() => void) | undefined;
  /** The source version an accepted action produced: the card takes no other press until the screen shows it. */
  waitFor?: number;
  /** A one-answer card whose answer the engine accepted: it takes no other press. */
  answered?: boolean;
  /** Keys the engine refused for a reason of timing (another seat's close of business, not your turn): greyed with its
   *  words until the screen shows a newer moment of the game (the engine runs ahead of the screen in a solo game). */
  refused?: { keys: HTMLElement[]; at: number };
}

interface AuctionCard {
  bidders: SeatId[];
  outs: Set<string>;
  high: number;
  leader: SeatId | null;
  minimum: number;
}

registerScreen({
  id: "moments",
  title: "Moment cards",
  order: 300,
  init(ctx) {
    const mount = ctx.mount;
    mount.id = mount.id || "moments";
    mount.hidden = false;
    let view: SeatView | null = null;
    let shown: Shown | null = null;
    const infoQ: Array<() => void> = [];
    let busy = false; // a proposal of ours is in flight
    /** The rent that made cash go below zero (the rescue sheet's heading). */
    let shortCause: { square: number; owner: string; cents: number; kind: string } | null = null;
    /** The rescue sheet was closed by the player at this (turn, cash). */
    let rescueClosedAt = "";
    /** The Gaol card was closed by the player on this turn (the board's prompt opens it again). */
    let gaolClosedAt = "";
    /** Our open offers: contract id → what was offered (for the reply card). */
    const myOffers = new Map<string, { to: string; square: number; mode: "buy" | "sell"; cents: number }>();

    const me = () => view?.seat ?? ctx.seat;
    const S = (): Seats => seatsOf(view!);
    const st = (): GameState => stateOf(view!);

    /** Card px of an envelope's middle in the sealed reveal (the stamp's spot); the row's middle when none. */
    function envAt(card: HTMLElement, env: HTMLElement | null): { x: number; y: number } {
      const row = $(".mo-env", card);
      const cr = card.getBoundingClientRect();
      const k = cr.width / (card.offsetWidth || 1) || 1;
      const icon = (env ? env.querySelector("svg") : null) as Element | null;
      const box = icon ?? row;
      if (!box) return { x: 470, y: 250 };
      const r = box.getBoundingClientRect();
      return { x: Math.round((r.left + r.width / 2 - cr.left) / k), y: Math.round((r.top + (icon ? r.height / 2 : 40) - cr.top) / k) };
    }

    // ------------------------------------------------------------------ the card plumbing
    function present(o: {
      key: string;
      kind: string;
      html: string;
      mandatory?: boolean;
      pendingId?: string | null;
      auction?: string | null;
      square?: number | null;
      slam?: boolean;
      tilt?: number;
      frame?: number | null;
      slip?: { opener: HTMLElement | null };
      sound?: boolean;
      /** Rebuild this card later, if another takes the desk before it is read. */
      again?: () => void;
    }): Shown {
      if (shown) {
        const old = shown;
        if (old.again && old.key !== o.key) infoQ.unshift(old.again);
        retire(old, "replaced");
      }
      hideTag();
      const panel = document.createElement("div");
      panel.className = "mo-panel" + (o.slip ? " mo-slip" : "");
      panel.setAttribute("data-ll-panel", "");
      panel.dataset.key = o.key; // which decision or letter the card is (read by the play-through bot)
      panel.innerHTML = o.html.trim();
      mount.appendChild(panel);
      hydrate(panel);
      const card = panel.firstElementChild as HTMLElement;
      card.style.setProperty("--tilt", (o.tilt ?? Math.random() * 1.2 - 0.7).toFixed(2) + "deg");
      if (!reduced()) card.classList.add(o.slam ? "is-slam" : "is-in");
      const s: Shown = {
        key: o.key,
        kind: o.kind,
        panel,
        card,
        mandatory: !!o.mandatory,
        pendingId: o.pendingId ?? null,
        auction: o.auction ?? null,
        square: o.square ?? null,
        settled: false,
        closed: false,
        done: [],
        prevPrimary: primaryNow(),
        again: o.again,
      };
      shown = s;
      let parent: HTMLElement | null = null;
      const stack = (ctx.desk?.stack ?? []) as Array<{ el: HTMLElement; state: string; tier?: string }>;
      if (o.slip) {
        const op = o.slip.opener;
        parent = op ? stack.find((e) => e.state !== "closing" && e.el !== panel && e.el.contains(op))?.el ?? null : null;
        placeSlip(panel, op);
      } else {
        // A card that comes while a document is open (the Book, the Terminal, the Post, the deal sheet, the room sheet)
        // opens over it, where the player is looking: in a room game another player's auction, the quarter's land sale
        // or an offer can arrive at any moment, and a card under the document could be neither seen nor answered.
        parent = [...stack].reverse().find((e) => e.state !== "closing" && e.el !== panel && e.tier !== "moment")?.el ?? null;
      }
      ctx.desk?.open(panel, {
        kind: "doc",
        tier: "moment",
        modal: false,
        trap: true,
        mandatory: s.mandatory,
        sound: false,
        opener: o.slip?.opener ?? null,
        ...(parent ? { parent } : {}),
        focus: (panel.querySelector("[data-ll-autofocus]") as HTMLElement | null) ?? undefined,
        onClose: (reason: string, entry: DeskEntry) => {
          // the document it came over was put away: the card stays where it is, over whatever is left beneath (it is
          // not closed and opened again). An offer slip goes with the document it was written from.
          if (reason === "parent" && !s.closed && s.kind !== "slip" && view && stateOf(view).status === "playing") {
            rehome(entry, entry.parent);
            return false;
          }
          if (reason !== "code" && !s.closed) {
            // Esc / right-click on a card that may go: it goes, and the next one comes
            finish(s);
            if (s.kind === "rescue") rescueClosedAt = rescueKey();
            if (s.kind === "gaol") gaolClosedAt = gaolKey();
            queueMicrotask(next);
          }
          return true;
        },
      } as never);
      if (!ctx.desk) panel.dataset.state = "open";
      if (o.pendingId || o.kind === "english") roomClock(s);
      // The card's own key takes focus as it opens; its hang tag would cover the card's own terms, so it waits for a hover.
      hideTag();
      requestAnimationFrame(() => { if (shown === s && !s.panel.querySelector(":hover")) hideTag(); });
      if (o.sound !== false) sfx("paper");
      if (o.frame != null && o.frame >= 0) ctx.open("board", { frame: o.frame });
      return s;
    }

    // ------------------------------------------------------------------ the card over the documents
    /** The desk's own record of an open panel (kit v2 LLPanels). */
    type DeskEntry = { el: HTMLElement; tier: string; state: string; parent: DeskEntry | null; [k: string]: unknown };
    type DeskX = { stack: DeskEntry[]; entry(el: HTMLElement): DeskEntry | null; live(): DeskEntry[]; layout(): void; focusInto(e: DeskEntry): void; on(fn: (ev: { type: string; entry?: DeskEntry }) => void): unknown };
    const deskX = () => (ctx.desk as unknown as DeskX | null) ?? null;
    const within = (x: DeskEntry | null, anc: DeskEntry | null) => {
      for (let p = x; p && anc; p = p.parent) if (p === anc) return true;
      return false;
    };
    /** The card's document `gone` is being put away: it moves over the topmost document still open (not the pause
     *  board), or back onto the desk when none is. */
    function rehome(entry: DeskEntry, gone: DeskEntry | null) {
      const d = deskX();
      if (!d) return;
      const live = d.live();
      entry.parent = [...live].reverse().find((x) => x !== entry && x !== gone && x.tier !== "moment" && x.tier !== "board" && !within(x, gone) && !within(x, entry) && !boardBelow(x)) ?? null;
      restack(d, entry);
    }
    const boardBelow = (x: DeskEntry) => {
      for (let p: DeskEntry | null = x; p; p = p.parent) if (p.tier === "board") return true;
      return false;
    };
    /** Keep the card after its parent in the desk's stack (the desk sets z-order from the parent, in stack order). */
    function restack(d: DeskX, entry: DeskEntry) {
      const p = entry.parent;
      if (p && d.stack.indexOf(p) > d.stack.indexOf(entry)) {
        d.stack.splice(d.stack.indexOf(entry), 1);
        d.stack.push(entry);
      }
      d.layout();
    }
    /** A decision the game waits on (or an auction the player bids in): it is never left under a document. */
    const isDecision = (s: Shown) => s.mandatory || !!s.pendingId || s.kind === "english";
    // A document opened while a decision card is up (the Terminal or the Book from its door, a letter): the card comes up
    // over it, where the player is looking, instead of staying hidden under it until the document is put away. Notes
    // (a reply, an offer, an invoice) stay where they are: the player set them aside by opening the document.
    deskX()?.on((ev) => {
      if (ev.type !== "open" || !ev.entry) return;
      const s = shown;
      const d = deskX();
      const doc = ev.entry;
      if (!d || !s || s.closed || !isDecision(s) || doc.el === s.panel) return;
      if (doc.tier !== "doc" && doc.tier !== "tool") return;
      if (boardBelow(doc)) return; // the pause board and what opens from it cover everything
      const mine = d.entry(s.panel);
      if (!mine || mine.state === "closing" || within(doc, mine) || within(mine, doc)) return;
      mine.parent = doc;
      restack(d, mine);
      requestAnimationFrame(() => {
        if (shown === s && !s.closed && mine.state !== "closing") d.focusInto(mine);
      });
    });

    /** Position the slip beside whatever opened it (stage px). */
    function placeSlip(panel: HTMLElement, opener: HTMLElement | null) {
      const R = ctx.stage.getBoundingClientRect();
      const k = R.width / (ctx.stage.offsetWidth || 1920) || 1;
      const W = 600;
      let left = 1210 - W / 2,
        top = 200;
      if (opener && opener.isConnected) {
        const r = opener.getBoundingClientRect();
        const x0 = (r.left - R.left) / k,
          x1 = (r.right - R.left) / k,
          y0 = (r.top - R.top) / k;
        left = x1 + 28 + W < 1900 ? x1 + 28 : Math.max(20, x0 - 28 - W);
        top = y0 - 40;
      }
      panel.style.left = Math.round(left) + "px";
      panel.style.width = W + "px";
      panel.style.top = "0px";
      const h = panel.offsetHeight || 640;
      // keep a 24 px gutter below the You plate (top left, 160 px deep) when the slip sits beside the rival chips
      const minTop = left < 520 ? 184 : 24;
      panel.style.top = Math.round(Math.max(minTop, Math.min(1080 - h - 24, top))) + "px";
    }

    /** In a room game, the server's clock on this decision (time left, and what the server does at 0:00), on the card. */
    function roomClock(s: Shown) {
      const line = document.createElement("p");
      line.className = "mo-clock";
      line.hidden = true;
      line.setAttribute("aria-live", "off");
      (s.card.querySelector(".ll-moment__body") ?? s.card).appendChild(line);
      const draw = () => {
        const c = s.pendingId ? clockFor(s.pendingId) : null;
        if (!c) return void (line.hidden = true);
        const left = Math.ceil(c.leftMs() / 1000);
        const mine = !!me() && c.seats.includes(me()!);
        const then = !mine ? "" : c.kind === "auction" ? " At 0:00 you pass." : c.kind === "sealed" ? " At 0:00 an empty bid is sealed for you." : "";
        line.hidden = false;
        line.classList.toggle("is-low", left <= 5);
        line.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} left on the room’s clock.${then}`;
      };
      draw();
      const t = setInterval(draw, 250);
      s.done.push(() => clearInterval(t));
    }

    function finish(s: Shown) {
      if (s.closed) return;
      s.closed = true;
      if (shown === s) shown = null;
      if (s.panel.contains(primaryNow())) primary(s.prevPrimary && s.prevPrimary.isConnected && !s.prevPrimary.closest(".mo-panel") ? s.prevPrimary : null);
      for (const d of s.done.splice(0)) d();
      setTimeout(() => s.panel.remove(), instantMs(600));
    }

    /** Take a card away. "file" sends it to the cash plate; otherwise it slides off the desk. */
    function retire(s: Shown, why: "replaced" | "done" | "file" = "done") {
      if (s.closed) return;
      const panel = s.panel;
      finish(s);
      // a hang tag shown for one of this card's keys (a refused press shows its reason) goes with the card
      try {
        const cur = LL()?.tag?.current?.() as Element | null | undefined;
        if (cur && panel.contains(cur)) LL()?.tag?.hide?.();
      } catch {
        /* no tag */
      }
      if (why === "file" && !reduced()) {
        const plate = document.querySelector("#cash") ?? document.querySelector("#youPlate");
        if (plate) {
          const a = panel.getBoundingClientRect(),
            b = plate.getBoundingClientRect();
          const k = ctx.stage.getBoundingClientRect().width / 1920 || 1;
          s.card.animate(
            [
              { transform: getComputedStyle(s.card).transform, opacity: 1 },
              { transform: `translate(${(b.left + b.width / 2 - (a.left + a.width / 2)) / k}px,${(b.top + b.height / 2 - (a.top + a.height / 2)) / k}px) scale(.12) rotate(-8deg)`, opacity: 0.2 },
            ],
            { duration: 560, easing: "cubic-bezier(.5,0,.3,1)", fill: "forwards" },
          );
          sfx("whoosh");
        }
      }
      if (ctx.desk?.isOpen(panel)) ctx.desk.close(panel, { reason: "code", sound: false, fileTo: null });
      else panel.remove();
    }

    /** Decisions answered (pending id → the source version the answer produced). Until the applied view reaches that
     *  version it still lists them, and a card for one would offer an answer the engine has already taken. */
    const answeredAt = new Map<string, number>();
    function openDecisions(v: SeatView) {
      const ver = v.version ?? 0;
      for (const [id, at] of answeredAt) if (ver >= at) answeredAt.delete(id);
      return myDecisions(v).filter((d) => !answeredAt.has(d.p.id) && stillOpen(d.p.id));
    }

    /** A decision the screen has not caught up with may already be settled at the source: the AI that held the chair
     *  answered it (a room game's turn clock or an absence), or a clock ran out. Its card would offer a key the engine
     *  refuses ("no offer to buy"); the events that settled it play out instead. */
    function stillOpen(pendingId: string): boolean {
      const latest = ctx.source.view;
      if (!latest || !me()) return true;
      return ((latest.state as unknown as GameState).pending ?? []).some((p) => p.id === pendingId && p.seats.includes(me()!));
    }

    /** The next card: a decision first, then the queued notes, then the rescue sheet. */
    function next() {
      if (shown || !view) return;
      const ds = openDecisions(view);
      if (ds.length) return showDecision(view, ds[0]!.p, ds[0]!.answers);
      const n = infoQ.shift();
      if (n) return n();
      maybeRescue();
      if (!shown) maybeGaol();
    }

    function queueInfo(fn: () => void) {
      if (!shown) {
        fn();
        return;
      }
      infoQ.push(fn);
    }

    /** The newer of the screen's view and `v` (an event's own batch view: an animator runs before its batch's view is
     *  applied, so the screen's view does not yet hold the offer or the answer that the event announces). */
    function newer(v: SeatView): SeatView {
      return view && (view.version ?? 0) >= (v.version ?? 0) ? view : v;
    }

    /** Propose one of the card's lines; a refusal shows the engine's words on the card. */
    async function act(s: Shown, a: Action, key?: HTMLElement | null): Promise<boolean> {
      if (busy || s.closed || s.settled || s.answered) return false;
      // a second press before the screen has caught up with the first one's result (the stamp, the card filing away)
      // would answer a decision that is already answered: the engine refuses it, so the card ignores it
      if (s.waitFor !== undefined && (ctx.view()?.version ?? 0) < s.waitFor) return false;
      busy = true;
      const err = $(".mo-err", s.card);
      if (err) err.textContent = "";
      try {
        const r = await ctx.propose(a);
        if (!r.ok) {
          if (err) err.textContent = r.message;
          shake(key ?? s.card);
          sfx("denied");
          // a refusal of timing holds until the game moves on: the key says so instead of taking the same press again
          if (key && (r.code === "WRONG_PHASE" || r.code === "NOT_YOUR_TURN")) {
            key.setAttribute("aria-disabled", "true");
            key.dataset.tagWhy = r.message;
            s.refused = { keys: [...(s.refused?.keys ?? []), key], at: ctx.source.view?.version ?? 0 };
          }
          return false;
        }
        const after = ctx.source.view?.version;
        if (typeof after === "number") s.waitFor = after;
        // one answer settles these cards (the auction room and the rescue sheet take several)
        if (s.kind !== "english" && s.kind !== "rescue" && s.kind !== "gaol") {
          s.answered = true;
          if (s.pendingId && typeof after === "number") answeredAt.set(s.pendingId, after);
        }
        return true;
      } finally {
        busy = false;
      }
    }

    const keyHTML = (o: { id: string; label: string; line?: DocketItem | undefined; sec?: boolean; ico?: string | undefined; space?: boolean; tag?: string; d?: string; money?: "in" | "out"; auto?: boolean }) => {
      const why = o.line && o.line.available === false ? o.line.reason ?? "Not available now." : "";
      const d = o.d ?? o.line?.hint ?? "";
      return `<button class="ll-act ll-act--lg${o.sec ? " ll-act--sec" : " is-ready"}" type="button" id="${o.id}"${o.auto ? " data-ll-autofocus" : ""}${o.money ? ` data-money="${o.money}"` : ""} data-tag="${esc(o.tag ?? o.line?.label ?? o.label)}"${d ? ` data-tag-d="${esc(namesIn(d, S()))}"` : ""}${why ? ` aria-disabled="true" data-why="${esc(why)}" data-tag-why="${esc(why)}"` : ""}${o.space ? ' data-tag-key="Space"' : ""}>${o.ico ? icon(o.ico) : ""}<span class="ll-act__label">${o.label}</span>${o.space ? '<kbd class="ll-keycap">Space</kbd>' : ""}</button>`;
    };

    function setLabel(el: HTMLElement | null, html: string) {
      const l = el?.querySelector(".ll-act__label");
      if (l) l.innerHTML = html;
    }

    function makePrimary(s: Shown, el: HTMLElement | null) {
      if (!el || s.closed) return;
      primary(el);
      setTimeout(() => {
        if (!s.closed && el.isConnected && !el.closest("[aria-hidden=true]")) el.focus({ preventScroll: true });
      }, reduced() ? 0 : 380);
    }

    // ------------------------------------------------------------------ decisions
    function showDecision(v: SeatView, p: PendingDecision, answers: Action[]) {
      switch (p.kind) {
        case "buyOrDecline":
          return deedCard(v, p, answers);
        case "englishAuction":
          return englishCard(v, p, answers, null);
        case "sealedAuction":
          return sealedCard(v, p, answers);
        case "tender":
          return tenderCard(v, p, answers);
        case "assessor":
          return choiceCard(v, p, answers, {
            band: `<small>The Assessor’s Office · Square ${Number((p.data as Any).square ?? 4)}</small><b id="moT">Income tax is due</b><small>Choose how it is assessed</small>`,
            lead: "",
            key: "Pay",
            ico: "note",
            frame: Number((p.data as Any).square ?? 4),
            standing: true,
          });
        case "receivership":
        case "foreclosure":
        case "hmDebtSale":
          return lotsSaleCard(v, p, answers);
        default:
          return choiceCard(v, p, answers, { band: `<small>A decision</small><b id="moT">${esc(reasonTitle(p.kind))}</b>`, lead: "", key: "Answer" });
      }
    }
    const reasonTitle = (k: string) => k.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (c) => c.toUpperCase());

    // ---- 1 · the title deed
    function deedCard(v: SeatView, p: PendingDecision, answers: Action[]) {
      const sq = Number((p.data as Any).square);
      const price = Number((p.data as Any).price ?? 0);
      const s0 = BOARD[sq]!;
      const seats = S();
      const lots = st().lots;
      const cash = cashOf(v);
      const buyA = answers.find((a) => a.type === "property/buy");
      const decA = answers.find((a) => a.type === "property/decline");
      const buyLine = lineFor(v, buyA) ?? v.docket.find((d) => d.action.type === "property/buy" && (d.action as Any).square === sq);
      const decLine = lineFor(v, decA) ?? v.docket.find((d) => d.action.type === "property/decline" && (d.action as Any).square === sq);
      let band = "",
        ladder = "",
        ward = "",
        foot = "";
      if (s0.kind === "street") {
        const w = WARDS[s0.ward - 1]!;
        band = `<small>Title deed · Square ${sq}</small><b id="moT">${esc(nice(s0.name))}</b><small>Ward ${ROMAN[w.id - 1]} · ${esc(w.name)}</small>`;
        // edition 3: no landing costs more than the deed's printed value at its level (the engine's ceiling), and a
        // fifth of each rent goes to the ward's company (the engine's levy)
        const e3 = mayoralty(st().config);
        const capAt = (lv: number, r: number) => {
          if (!e3) return null;
          const c = ceilingAt(st(), sq, lv);
          return c > 0 && r > c ? c : null;
        };
        const rows = DEV_LEVELS.map((L) => {
          const r = printedRent(sq, L.level, false);
          const cap = capAt(L.level, r);
          const charter = printedRent(sq, 0, true);
          const capC = L.level === 0 ? capAt(0, charter) : null;
          const sub = L.level === 0 ? `<em>${fl(capC ?? charter)} with the ward charter${capC !== null ? ", capped at the deed's value" : ""}</em>` : cap !== null ? `<em>capped at the deed's value</em>` : "";
          return `<tr class="${L.level === 0 ? "is-now" : ""}"><td><span class="lv" aria-hidden="true">${[0, 1, 2, 3].map((k) => `<i class="${k < L.level ? "on" : ""}"></i>`).join("")}</span>${esc(L.name)}${sub}</td><td>${fl(cap ?? r)}</td></tr>`;
        }).join("");
        let levy = "";
        if (e3) {
          try {
            const r0 = printedRent(sq, 0, false);
            const lv = wardLevyOf(st(), sq, r0);
            if (lv && lv.cents > 0) levy = `<p class="mc-levy">Rent ${fl(r0)}, of it ${fl(lv.cents)} to ${esc(lv.ticker)}: a fifth of every rent here goes to the company that serves the ward.</p>`;
          } catch {
            levy = "";
          }
        }
        ladder = `<table class="ll-ladder" aria-label="Printed rent ladder"><tbody>${rows}</tbody></table>${levy}`;
        const mine = w.streets.filter((x) => x !== sq && lots[x]?.owner === me()).length;
        const pls = w.streets
          .map((j) => {
            const l = lots[j]!;
            const own = j === sq ? null : l.owner ? seats.ink(l.owner) : null;
            const tip = j === sq ? `This lot. Unowned, ${fl(price)}.` : l.owner ? `${seats.who(l.owner)}${l.mortgaged ? ", mortgaged" : ""}.` : "Unowned.";
            return `<span data-tag="${esc(nice(BOARD[j]!.name))}" data-tag-d="${esc(tip)}" tabindex="0">${plinthSVG(w.id, { hl: j === sq, own, lv: j === sq ? 0 : l.level, mort: j !== sq && l.mortgaged })}</span>`;
          })
          .join("");
        ward = `<div class="mc-ward"><span class="pls">${pls}</span><p>You hold <b>${mine} of ${w.streets.length}</b> in ${esc(w.name)}.<small><span class="mo-term" data-tag="The Ward Charter" data-tag-d="Almanac, Chapter III: The Ward Charter.">The ward charter</span> · Almanac, Chapter III</small></p></div>`;
        foot = `<span>Build ${fl(s0.buildCost)} a level</span><span>Mortgage value ${fl(s0.mortgageValue)}</span>`;
        void CHARTER_LOT_MULT;
      } else if (s0.kind === "tram") {
        band = `<small>Tram line · Square ${sq}</small><b id="moT">${esc(nice(s0.name))}</b><small>Operated by ${esc(s0.operator)}</small>`;
        ladder = `<table class="ll-ladder" aria-label="Printed fares"><tbody>${TRAM_FEES.map((c, i) => `<tr class="${i === 0 ? "is-now" : ""}"><td>${i + 1} line${i ? "s" : ""} held</td><td>${fl(c)}</td></tr>`).join("")}</tbody></table>`;
        const trams = BOARD.filter((b) => b.kind === "tram").map((b) => b.index);
        const mine = trams.filter((x) => x !== sq && lots[x]?.owner === me()).length;
        ward = `<div class="mc-ward"><p>You hold <b>${mine} of ${trams.length}</b> tram lines.</p></div>`;
        foot = `<span>Landing fare by lines held</span><span>Mortgage value ${fl(s0.mortgageValue)}</span>`;
      } else if (s0.kind === "utility") {
        band = `<small>Utility franchise · Square ${sq}</small><b id="moT">${esc(nice(s0.name))}</b><small>${s0.operator ? `Operated by ${esc(s0.operator)}` : "No listed operator"}</small>`;
        const utils = BOARD.filter((b) => b.kind === "utility").map((b) => b.index);
        const mine = utils.filter((x) => x !== sq && lots[x]?.owner === me()).length;
        ward = `<div class="mc-ward"><p>You hold <b>${mine} of ${utils.length}</b> utility franchises.<small><span class="mo-term" data-tag="Tram lines and utilities" data-tag-d="Almanac, Chapter IV: Tram lines and utilities.">Tram lines and utilities</span> · Almanac, Chapter IV</small></p></div>`;
        foot = `<span>A regulated franchise</span><span>Mortgage value ${fl(s0.mortgageValue)}</span>`;
      }
      const cost = buyLine?.cost ?? price;
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band">${band}</div>
        <div class="ll-moment__body">
          <div class="mc-price"><span class="ll-eyebrow">Price</span><span class="ll-num" data-tag="List price" data-tag-v="${fl(price)}">${numHTML(price)}</span></div>
          ${ladder}${ward}
          <div class="ll-preview">Buy now: <b>−${fl(cost)}</b>. Cash ${fl(cash)} → <b>${fl(cash - cost)}</b>.</div>
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moBuy", label: `Buy · ${fl(cost)}`, line: buyLine, ico: "deed", space: true, money: "out", auto: true })}${keyHTML({ id: "moAuc", label: "Auction", line: decLine, sec: true })}</div>
        <div class="ll-moment__foot">${foot}</div>
      </article>`;
      const s = present({ key: "p:" + p.id, kind: "deed", html, mandatory: true, pendingId: p.id, square: sq, frame: sq });
      const buy = $("#moBuy", s.card),
        auc = $("#moAuc", s.card);
      buy?.setAttribute("data-tag-ba", `Cash|${fl(cash)}|${fl(cash - cost)}`);
      onCommit(buy, () => buyA && void act(s, buyA, buy));
      onCommit(auc, () => {
        if (!decA) return;
        sfx("gavel");
        void act(s, decA, auc);
      });
      makePrimary(s, buy && buy.getAttribute("aria-disabled") !== "true" ? buy : auc);
    }

    // ---- 2 · the English auction
    function auctionState(v: SeatView, id: string): Any {
      return ((stateOf(v).modules.property as Any)?.auctions ?? []).find((a: Any) => a.id === id) ?? null;
    }
    function englishCard(v: SeatView, p: PendingDecision | null, answers: Action[], opened: Ev | null) {
      const id = String(p ? (p.data as Any).auction : opened!.auction);
      const a = auctionState(v, id);
      const subject = (p ? (p.data as Any).subject : opened!.subject) as { square: number };
      const sq = Number(subject?.square);
      const s0 = BOARD[sq]!;
      const seats = S();
      const w = wardOf(sq);
      const bidders: SeatId[] = [...((opened?.bidders as SeatId[] | undefined) ?? a?.bidders ?? [])];
      if (me() && !bidders.includes(me()!)) bidders.push(me()!);
      const minimum = Number(opened?.minimum ?? a?.highBid ?? 0);
      const order = [...bidders.filter((b) => b !== me()), ...bidders.filter((b) => b === me())];
      const pads = order
        .map((b) => {
          const k = seats.index(b);
          return `<div class="pad${b === me() ? " is-you" : ""}" id="moPad-${esc(b)}">${paddleSVG(seats.ink(b), PADDLE_NO[k] ?? k + 1)}<span class="amt"></span><span class="nm">${esc(b === me() ? "You" : seats.name(b).replace(/“[^”]*”\s*/, ""))}</span></div>`;
        })
        .join("");
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>The Auction Room · Square ${sq}</small><b id="moT">${esc(nice(s0.name))}</b><small>${w ? `Ward ${ROMAN[w.id - 1]} · ${esc(w.name)} · ` : ""}list ${fl("price" in s0 ? s0.price : 0)}</small></div>
        <div class="ll-moment__body">
          <div class="mc-bid"><div><span class="ll-eyebrow" id="moBidK">Opening bid</span><div><span class="ll-num" id="moBid" aria-live="polite">${numHTML(minimum)}</span></div></div>
            <div class="hb"><span class="ll-eyebrow">Held by</span><b id="moHigh">No one yet</b></div></div>
          <p class="mc-call" id="moCall"></p>
          <div class="mc-paddles" aria-label="Bidders">${pads}</div>
          <div class="mo-bidrow" id="moMore"></div>
          <div class="ll-preview" id="moPrev">Your cash: <b>${fl(cashOf(v))}</b>.</div>
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moBidKey", label: "Bid", space: true, auto: true, d: "Waiting for the room." })}${keyHTML({ id: "moPass", label: "Drop out", sec: true })}</div>
        <div class="ll-moment__foot"><span>Opened at ${fl(minimum)}</span><span>An English auction: <span class="mo-term" data-tag="Auctions" data-tag-d="Almanac, Chapter I: Auctions.">the rules</span></span></div>
      </article>`;
      const s = present({ key: "a:" + id, kind: "english", html, mandatory: !!p, pendingId: p?.id ?? null, auction: id, square: sq, frame: sq });
      s.au = { bidders, outs: new Set(), high: a?.highBid ?? 0, leader: a?.leader ?? null, minimum };
      const bidKey = $("#moBidKey", s.card),
        pass = $("#moPass", s.card);
      setOff(bidKey, p ? null : "The room is still bidding.");
      setOff(pass, p ? null : "The room is still bidding.");
      callOut(s, `“${fl(minimum)} to open. Who will start me?”`);
      if (a?.leader) showHigh(s, a.leader, a.highBid ?? 0, false);
      s.update = (nv) => updateEnglish(s, nv);
      if (p) updateEnglish(s, v, answers);
      return s;
    }

    function showHigh(s: Shown, leader: SeatId, cents: number, animate: boolean) {
      if (!s.au) return;
      const seats = S();
      const prev = s.au.leader;
      s.au.leader = leader;
      s.au.high = cents;
      const bid = $("#moBid", s.card);
      if (bid) bid.innerHTML = numHTML(cents);
      const k = $("#moBidK", s.card);
      if (k) k.textContent = "Current bid";
      const hi = $("#moHigh", s.card);
      if (hi) hi.innerHTML = `<span class="ll-ink" style="background:${esc(seats.ink(leader))}"></span>${esc(seats.who(leader))}`;
      for (const b of s.au.bidders) {
        const pd = padOf(s, b);
        if (!pd) continue;
        pd.classList.toggle("is-high", b === leader);
        pd.classList.toggle("is-up", b === leader);
        if (b === leader) {
          const amt = pd.querySelector(".amt");
          if (amt) amt.textContent = fl(cents);
        }
      }
      if (animate && !reduced()) {
        const pd = padOf(s, leader);
        pd?.animate([{ transform: "translateY(0)" }, { transform: "translateY(-6px)" }, { transform: "translateY(0)" }], { duration: 300 });
      }
      if (animate) {
        sfx("paper");
        sfx("tick", 0.9);
      }
      void prev;
      callOut(s, leader === me() ? `“${fl(cents)}, the bidder in ${inkWord()}.”` : `“${fl(cents)}, ${seats.name(leader)}. Do I hear more?”`);
    }
    const inkWord = () => "your colours";
    /** The auctioneer's line: set at once (bids can come faster than a typewriter). */
    function callOut(s: Shown, text: string) {
      const el = $("#moCall", s.card);
      if (!el) return;
      el.textContent = text;
      if (!reduced()) el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 220 });
    }
    const padOf = (s: Shown, seat: string) => s.card.querySelector<HTMLElement>(`#moPad-${CSS.escape(seat)}`);

    function updateEnglish(s: Shown, v: SeatView, given?: Action[]) {
      const ds = myDecisions(v).find((d) => d.p.kind === "englishAuction" && String((d.p.data as Any).auction) === s.auction);
      const answers = given ?? ds?.answers ?? [];
      if (ds) {
        s.pendingId = ds.p.id;
        s.mandatory = true;
        const entry = (ctx.desk as Any)?.entry?.(s.panel);
        if (entry) entry.mandatory = true;
        s.panel.setAttribute("data-mandatory", "");
      }
      const a = s.auction ? auctionState(v, s.auction) : null;
      if (a?.leader && (a.leader !== s.au?.leader || a.highBid !== s.au?.high)) showHigh(s, a.leader, a.highBid ?? 0, false);
      const bids = answers
        .filter((x) => x.type === "property/bid")
        .sort((x, y) => Number((x as Any).cents) - Number((y as Any).cents));
      const passA = answers.find((x) => x.type === "property/pass");
      const bidKey = $("#moBidKey", s.card),
        passKey = $("#moPass", s.card),
        more = $("#moMore", s.card),
        prev = $("#moPrev", s.card);
      const first = bids[0];
      const firstLine = lineFor(v, first);
      if (first) {
        setOff(bidKey, null);
        setLabel(bidKey, `Bid · ${fl(Number((first as Any).cents))}`);
        bidKey?.setAttribute("data-tag", firstLine?.label ?? "Bid");
        if (firstLine?.hint) bidKey?.setAttribute("data-tag-d", namesIn(firstLine.hint, S()));
        bidKey?.classList.add("is-ready");
      } else {
        const why = v.docket.find((d) => d.action.type === "property/bid" && (d.action as Any).auction === s.auction && d.available === false)?.reason;
        setOff(bidKey, why ?? (a?.leader === me() ? "You hold the high bid." : "Waiting for the room."));
      }
      const passLine = lineFor(v, passA);
      setOff(passKey, passA ? null : "Waiting for the room.");
      if (passLine?.hint) passKey?.setAttribute("data-tag-d", passLine.hint);
      if (more) {
        const rest = bids.slice(1);
        more.innerHTML =
          (rest.length ? `<span class="mo-k">Or bid</span>${rest.map((b, i) => `<button type="button" class="mo-chip" data-i="${i + 1}" data-tag="${esc(lineFor(v, b)?.label ?? "Bid")}">${fl(Number((b as Any).cents))}</button>`).join("")}` : "") +
          (first ? `<span class="mo-amt" data-tag="Your own bid" data-tag-d="Whole florins."><span>ƒ</span><input type="number" inputmode="numeric" min="0" step="1" aria-label="Your bid in florins" id="moTyped"></span><button type="button" class="mo-chip" id="moTypedGo">Bid this</button>` : "");
        $$<HTMLElement>(".mo-chip[data-i]", more).forEach((c) => press(c, () => void act(s, bids[Number(c.dataset.i)]!, c)));
        const go = $("#moTypedGo", more),
          inp = $<HTMLInputElement>("#moTyped", more);
        const typed = () => {
          const n = Math.round(Number(inp?.value));
          if (!first || !Number.isFinite(n) || n <= 0) return shake(inp?.parentElement as HTMLElement);
          void act(s, { ...(first as Any), cents: n * 100 }, go);
        };
        press(go, typed);
        inp?.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            typed();
          }
          e.stopPropagation();
        });
      }
      if (prev) prev.innerHTML = first ? `${esc(firstLine?.label ?? "Bid")}: nothing is paid unless your bid stands when the room falls silent. Your cash: <b>${fl(cashOf(v))}</b>.` : `Your cash: <b>${fl(cashOf(v))}</b>.`;
      onceCommit(bidKey, () => first && void act(s, bids[0]!, bidKey));
      onceCommit(passKey, () => passA && void act(s, passA, passKey));
      if (first) makePrimary(s, bidKey);
    }

    /** Wire a key's commit once (cards that update re-wire with fresh actions). */
    function onceCommit(el: HTMLElement | null, fn: () => void) {
      if (!el) return;
      (el as Any)._mo = fn;
      if ((el as Any)._moWired) return;
      (el as Any)._moWired = 1;
      onCommit(el, () => (el as Any)._mo?.());
    }

    // ---- 3 · sealed bids (a lot's liquidation or land sale; the tender)
    function sealedCard(v: SeatView, p: PendingDecision, answers: Action[]) {
      const d = p.data as Any;
      const sq = Number(d.square);
      const a = auctionState(v, String(d.auction));
      const s0 = BOARD[sq]!;
      const w = wardOf(sq);
      const seats = S();
      const why = a?.reason === "landSale" ? "Government land sale" : a?.reason ? `Sale of ${seats.who(a.seller)}’s deed (${String(a.reason).replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()})` : "A sealed sale";
      const lot = st().lots[sq];
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Sealed bids · Square ${sq}</small><b id="moT">${esc(nice(s0.name))}</b><small>${esc(why)}${w ? ` · ${esc(w.name)}` : ""}</small></div>
        <div class="ll-moment__body">
          <div class="mc-price"><span class="ll-eyebrow">Reserve</span><span class="ll-num" data-tag="Reserve" data-tag-v="${fl(Number(d.reserve))}">${numHTML(Number(d.reserve))}</span></div>
          <ul class="mo-facts"><li><span>On the lot</span><i>${esc(DEV_LEVELS[lot?.level ?? 0]?.name ?? "Lot")}${lot?.mortgaged ? ", mortgaged" : ""}</i></li><li><span>Your cash</span><i>${fl(cashOf(v))}</i></li></ul>
          ${sealedChooser(v, answers)}
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moSeal", label: "Seal my bid", space: true, ico: "gavel", auto: true })}</div>
        <div class="ll-moment__foot"><span>One bid each, unseen</span><span class="mo-term" data-tag="Sealed bids" data-tag-d="${esc(lineFor(v, answers[0])?.hint ?? "")} Almanac, Chapter I: Auctions.">How the sale is settled</span></div>
      </article>`;
      const s = present({ key: "p:" + p.id, kind: "sealed", html, mandatory: true, pendingId: p.id, auction: String(d.auction), square: sq, frame: sq });
      wireSealed(s, v, answers, (a2) => a2);
    }

    function tenderCard(v: SeatView, p: PendingDecision, answers: Action[]) {
      const seats = S();
      const hint = lineFor(v, answers.find((a) => Number((a as Any).cents) > 0))?.hint ?? "";
      const drawer = (p.data as Any).drawer;
      const html = `<article class="ll-moment mc mm" aria-labelledby="moT">
        <div class="mmx-head"><div><span class="ll-eyebrow">Ministry of Public Works</span><b id="moT">Public Works Tender</b></div><span class="ll-fileno">SEALED</span></div>
        <div class="mm-to"><span>From</span>${esc(seats.who(drawer))}<br><span>Terms</span>${esc(namesIn(hint, seats))}</div>
        <div class="ll-moment__body">
          ${sealedChooser(v, answers)}
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moSeal", label: "Seal my bid", space: true, ico: "gavel", auto: true })}</div>
        <div class="ll-moment__foot"><span>Every seat seals one bid</span><span>Ministry Memo No. 6</span></div>
      </article>`;
      const s = present({ key: "p:" + p.id, kind: "tender", html, mandatory: true, pendingId: p.id, tilt: 0.4 });
      wireSealed(s, v, answers, (a2) => a2);
    }

    function sealedChooser(v: SeatView, answers: Action[]): string {
      const chips = answers
        .map((a, i) => {
          const l = lineFor(v, a);
          const c = Number((a as Any).cents ?? 0);
          return `<button type="button" class="mo-chip" role="radio" aria-checked="false" data-i="${i}" data-tag="${esc(l?.label ?? "Bid")}"${l?.hint ? ` data-tag-d="${esc(namesIn(l.hint, S()))}"` : ""}>${c > 0 ? fl(c) : "No bid"}</button>`;
        })
        .join("");
      return `<div class="mo-bidrow" role="radiogroup" aria-label="Your sealed bid"><span class="mo-k">Bid</span>${chips}<span class="mo-amt" data-tag="Your own bid" data-tag-d="Whole florins."><span>ƒ</span><input type="number" inputmode="numeric" min="0" step="1" aria-label="Your bid in florins" id="moTyped"></span></div>`;
    }

    function wireSealed(s: Shown, v: SeatView, answers: Action[], shape: (a: Action) => Action) {
      let pick: Action | null = null;
      const key = $("#moSeal", s.card),
        inp = $<HTMLInputElement>("#moTyped", s.card);
      const chips = $$<HTMLElement>(".mo-chip[data-i]", s.card);
      const label = () => {
        const typed = inp && inp.value !== "" ? Math.round(Number(inp.value)) : null;
        const c = typed !== null ? typed * 100 : Number((pick as Any)?.cents ?? 0);
        if (!pick && typed === null) {
          setLabel(key, "Seal my bid");
          setOff(key, "Choose your bid first.");
          return;
        }
        setOff(key, null);
        key?.classList.add("is-ready");
        setLabel(key, c > 0 ? `Seal · ${fl(c)}` : "Seal: no bid");
        const l = typed === null ? lineFor(v, pick) : null;
        key?.setAttribute("data-tag", l?.label ?? (c > 0 ? `Sealed bid ${fl(c)}` : "No bid"));
      };
      chips.forEach((c) =>
        press(c, () => {
          pick = answers[Number(c.dataset.i)] ?? null;
          if (inp) inp.value = "";
          chips.forEach((x) => x.setAttribute("aria-checked", String(x === c)));
          sfx("tick", 1.2);
          label();
        }),
      );
      inp?.addEventListener("input", () => {
        chips.forEach((x) => x.setAttribute("aria-checked", "false"));
        label();
      });
      inp?.addEventListener("keydown", (e) => e.stopPropagation());
      label();
      onCommit(key, () => {
        const base = pick ?? answers[0];
        if (!base) return;
        let a: Action = base;
        if (inp && inp.value !== "") {
          const n = Math.round(Number(inp.value));
          if (!Number.isFinite(n) || n < 0) return shake(inp.parentElement as HTMLElement);
          a = { ...(base as Any), cents: n * 100 };
        }
        void act(s, shape(a), key);
      });
      makePrimary(s, key);
    }

    // ---- 4 · receivership / foreclosure / Harbourmaster debt sales: one sealed bid per item
    function lotsSaleCard(v: SeatView, p: PendingDecision, answers: Action[]) {
      const d = p.data as Any;
      const seats = S();
      const items: Array<{ id: string; kind: string; square?: number; ticker?: string; qty?: number; bond?: string; units?: number; reserve: number }> = d.items ?? [];
      const passA = answers.find((a) => Object.keys((a as Any).bids ?? {}).length === 0);
      const allA = answers.find((a) => a !== passA);
      const nameOf = (it: (typeof items)[number]) => (it.kind === "lot" ? sqName(it.square) : it.kind === "shares" ? `${it.qty} ${it.ticker} shares` : `${it.units} bonds (${it.bond})`);
      const title = { receivership: "The Receiver’s sale", foreclosure: "Foreclosure sale", hmDebtSale: "The Harbourmaster’s debts" }[p.kind] ?? "A sealed sale";
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Sealed bids · ${esc(seats.who(d.seat))}’s estate</small><b id="moT">${esc(title)}</b></div>
        <div class="ll-moment__body">
          <ul class="mo-items">${items.map((it, i) => `<li><b>${esc(nameOf(it))}</b><span class="r">reserve ${fl(it.reserve)}</span><span class="mo-amt"><span>ƒ</span><input type="number" min="0" step="1" data-item="${esc(it.id)}" aria-label="Bid for ${esc(nameOf(it))} in florins" ${i === 0 ? "data-ll-autofocus" : ""}></span></li>`).join("")}</ul>
          ${allA ? `<div class="mo-bidrow"><button type="button" class="mo-chip" id="moAll" data-tag="${esc(lineFor(v, allA)?.label ?? "")}" data-tag-d="${esc(lineFor(v, allA)?.hint ?? "")}">${esc(namesIn(lineFor(v, allA)?.label ?? "The reserve on every item", seats))}</button></div>` : ""}
          <ul class="mo-facts"><li><span>Your cash</span><i>${fl(cashOf(v))}</i></li></ul>
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moSeal", label: "Seal bids", space: true, ico: "gavel", d: lineFor(v, allA)?.hint ?? "" })}${keyHTML({ id: "moPass", label: "Pass", line: lineFor(v, passA), sec: true })}</div>
        <div class="ll-moment__foot"><span>Blank means no bid</span><span class="mo-term" data-tag="Sealed bids" data-tag-d="${esc(lineFor(v, allA)?.hint ?? "")}">How the sale is settled</span></div>
      </article>`;
      const s = present({ key: "p:" + p.id, kind: "lots", html, mandatory: true, pendingId: p.id });
      $$<HTMLInputElement>("input[data-item]", s.card).forEach((i) => i.addEventListener("keydown", (e) => e.stopPropagation()));
      const seal = $("#moSeal", s.card);
      onCommit(seal, () => {
        const base = passA ?? allA;
        if (!base) return;
        const bids: Record<string, number> = {};
        for (const i of $$<HTMLInputElement>("input[data-item]", s.card)) {
          if (i.value === "") continue;
          const n = Math.round(Number(i.value));
          if (!Number.isFinite(n) || n < 0) return shake(i.parentElement as HTMLElement);
          if (n > 0) bids[i.dataset.item!] = n * 100;
        }
        void act(s, { ...(base as Any), bids }, seal);
      });
      press($("#moAll", s.card), () => allA && void act(s, allA, $<HTMLElement>("#moAll", s.card)));
      onCommit($("#moPass", s.card), () => passA && void act(s, passA, $<HTMLElement>("#moPass", s.card)));
      primary(seal);
    }

    // ---- 5 · a choice among Docket lines (the Assessor; any decision without its own card)
    function choiceCard(v: SeatView, p: PendingDecision, answers: Action[], o: { band: string; lead: string; key: string; ico?: string; frame?: number; standing?: boolean }) {
      const lines = answers.map((a) => lineFor(v, a) ?? ({ action: a, label: a.type, group: "" } as DocketItem));
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band">${o.band}</div>
        <div class="ll-moment__body">
          ${o.lead}
          <div class="mo-lines" role="radiogroup" aria-label="Your answer">${lines.map((l, i) => lineRow(l, i, false)).join("")}</div>
          ${o.standing ? `<label class="mo-standing"><input type="checkbox" id="moStanding"> <span>Every time: pay this way without asking</span><small>A standing instruction to your clerk. Book II · Money lists it, and turns it back to “ask me”.</small></label>` : ""}
          <ul class="mo-facts"><li><span>Your cash</span><i>${fl(cashOf(v))}</i></li></ul>
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moGo", label: o.key, space: true, ico: o.ico, auto: true, d: "Choose a line first." })}</div>
        <div class="ll-moment__foot"><span>The game waits on your answer</span><span></span></div>
      </article>`;
      const s = present({ key: "p:" + p.id, kind: "choice", html, mandatory: true, pendingId: p.id, frame: o.frame ?? null });
      let pick = -1;
      const go = $("#moGo", s.card);
      setOff(go, "Choose one of the lines first.");
      const rows = $$<HTMLElement>(".mo-line", s.card);
      const choose = (i: number) => {
        pick = i;
        rows.forEach((r, j) => r.setAttribute("aria-checked", String(j === i)));
        const c = lines[i]?.cost;
        setLabel(go, c ? `${o.key} · ${fl(c)}` : o.key);
        go?.setAttribute("data-tag", lines[i]?.label ?? o.key);
        setOff(go, null);
        go?.classList.add("is-ready");
      };
      rows.forEach((r) => press(r, () => (sfx("tick", 1.2), choose(Number(r.dataset.i)))));
      onCommit(go, () => {
        const a = answers[pick];
        if (!a) return;
        const keep = o.standing && $<HTMLInputElement>("#moStanding", s.card)?.checked;
        const choice = (a as Any).choice;
        if (keep && v.seat && (choice === "flat" || choice === "percent"))
          void ctx.propose({ type: "events/setAssessorPreference", seat: v.seat, preference: choice } as Action).then(() => act(s, a, go));
        else void act(s, a, go);
      });
      primary(go);
    }

    const lineRow = (l: DocketItem, i: number, on: boolean, value?: string) => {
      const off = l.available === false;
      return `<button type="button" class="mo-line" role="radio" data-i="${i}" aria-checked="${on && !off}"${off ? ` aria-disabled="true" data-tag="${esc(l.label)}" data-tag-why="${esc(l.reason ?? "")}"` : ""}><span><b>${esc(namesIn(l.label, S()))}</b>${l.hint ? `<small>${esc(namesIn(l.hint, S()))}</small>` : ""}${off && l.reason ? `<small class="why">${esc(namesIn(l.reason, S()))}</small>` : ""}</span><span class="v">${value ?? (l.cost ? fl(l.cost) : "")}</span></button>`;
    };

    // ------------------------------------------------------------------ the rescue sheet (cash below zero)
    const rescueKey = () => (view ? `${st().turn.turnNumber}:${cashOf(view)}` : "");
    function myTurn(v: SeatView) {
      return !!v.seat && v.waitingOn.includes(v.seat) && st().turn.active === v.seat && stateOf(v).status === "playing";
    }
    function maybeRescue() {
      const v = view;
      if (!v || shown || !myTurn(v) || cashOf(v) >= 0 || ctx.queue.length > 0) return;
      if (openDecisions(v).length) return;
      if (rescueClosedAt === rescueKey()) return;
      rescueCard(v);
    }
    function rescueLines(v: SeatView) {
      return v.docket.filter((d) => FUNDING.has(d.action.type));
    }
    function rescueBody(v: SeatView): string {
      const cash = cashOf(v);
      const lines = rescueLines(v);
      let group = "";
      const rows = lines
        .map((l, i) => {
          const g = l.group !== group ? `<div class="mo-group">${esc(l.group)}</div>` : "";
          group = l.group;
          return g + lineRow(l, i, false);
        })
        .join("");
      const c = shortCause;
      const gap = c
        ? `<div class="mc-row"><span class="ll-eyebrow">${c.kind === "rent" ? "Rent" : c.kind === "tram" ? "Tram fare" : "Utility bill"} paid to ${esc(S().who(c.owner))} · ${esc(sqName(c.square))}</span><span class="mc-due">${fl(c.cents)}</span></div>`
        : "";
      return `${gap}<ul class="mo-facts"><li><span>Cash in hand</span><i class="out">${fl(cash)}</i></li></ul>
        <div class="ll-eyebrow" style="margin-top:16px">What the Docket offers</div>
        <div class="mo-lines" role="radiogroup" aria-label="Ways to raise cash">${rows || `<p class="mc-lead mc-soft">The Docket offers no way to raise cash now.</p>`}</div>`;
    }
    function rescueCard(v: SeatView) {
      const cash = cashOf(v);
      const c = shortCause;
      const html = `<article class="ll-moment ll-moment--invoice mc mo-rescue" aria-labelledby="moT">
        <div class="ll-moment__band"><small>${c ? `Square ${c.square} · ${esc(sqName(c.square))}` : "Your cash"}</small><b id="moT">You’re ${fl(-cash)} short</b></div>
        <div class="ll-moment__body" id="moRsBody">${rescueBody(v)}</div>
        <div class="ll-moment__body" style="padding-top:0"><p class="mo-err" role="alert"></p></div>
        <div class="ll-moment__actions">${keyHTML({ id: "moTake", label: "Choose a line", space: true, ico: "raise", tag: "Hold to stamp", d: "Hold until the red line is inked." })}<button class="ll-act ll-act--sec ll-act--lg" type="button" id="moLater"><span class="ll-act__label">Close</span></button></div>
        <div class="ll-moment__foot"><span style="white-space:normal">Listed as the Docket lists them. <span class="mo-term" data-tag="Shortfall" data-tag-d="Almanac, Chapter VI: Shortfall, receivership and rescue.">Shortfall</span> · Almanac, Chapter VI</span></div>
      </article>`;
      const s = present({ key: "rescue", kind: "rescue", html, mandatory: false, slam: true, sound: false, frame: c?.square ?? null });
      sfx("thud");
      setTimeout(() => sfx("sting"), 80);
      document.querySelector("#youPlate")?.classList.add("is-alert");
      let pick = -1;
      const take = $("#moTake", s.card);
      const wire = () => {
        const lines = rescueLines(view!);
        const rows = $$<HTMLElement>(".mo-line", s.card);
        pick = -1;
        setOff(take, "Choose one of the Docket’s lines first.");
        setLabel(take, "Choose a line");
        rows.forEach((r) =>
          press(r, () => {
            pick = Number(r.dataset.i);
            rows.forEach((x) => x.setAttribute("aria-checked", String(x === r)));
            sfx("tick", 1.2);
            const l = lines[pick]!;
            setOff(take, null);
            setLabel(take, VERB[l.action.type] ?? "Take it");
            take?.setAttribute("data-tag", l.label);
            take?.classList.add("is-ready");
            primary(take);
          }),
        );
        return lines;
      };
      let lines = wire();
      const commit = () => {
        const l = lines[pick];
        if (!l || l.available === false) return;
        void act(s, l.action, take);
      };
      onCommit(take, commit);
      onCommit($("#moLater", s.card), () => {
        rescueClosedAt = rescueKey();
        retire(s);
        queueMicrotask(next);
      });
      s.update = (nv) => {
        if (cashOf(nv) >= 0) {
          stampOn(s.card, { text: "COVERED", sub: `CASH ${fl(cashOf(nv))}`, color: "blue", at: { x: 360, y: 160 } });
          pick = -1;
          setOff(take, "Covered.");
          document.querySelector("#youPlate")?.classList.remove("is-alert");
          s.settled = true;
          setTimeout(() => {
            if (shown === s) {
              retire(s);
              ctx.open("board", { home: true });
              next();
            }
          }, instantMs(reduced() ? 300 : 1300));
          return;
        }
        const t = $("#moT", s.card);
        if (t) t.textContent = `You’re ${fl(-cashOf(nv))} short`;
        const body = $("#moRsBody", s.card);
        if (body) body.innerHTML = rescueBody(nv);
        hydrate(body!);
        lines = wire();
      };
    }

    // ------------------------------------------------------------------ the Gaol card (a turn that starts in the Debtors' Gaol)
    type GaolRec = { offence: string; bail: number; turnsServed: number; maxTurns: number; attempts: number; lastAppealTurn: number | null };
    const gaolKey = () => (view ? `${st().turn.turnNumber}` : "");
    function gaolOf(v: SeatView): GaolRec | null {
      const ev = (stateOf(v).modules as unknown as { events?: { seats?: Record<string, { gaol?: GaolRec | null }> } }).events;
      return (v.seat && ev?.seats?.[v.seat]?.gaol) || null;
    }
    const rollOf = (v: SeatView) => v.docket.find((d) => d.action.type === "core/roll" && d.available !== false);
    function gaolLines(v: SeatView): DocketItem[] {
      const roll = rollOf(v);
      // one line each (the card shows all six without scrolling): the hint goes into the label
      const law = v.docket
        .filter((d) => d.action.type === "events/payBail" || d.action.type === "events/lawyerAppeal" || d.action.type === "politics/requestPardon")
        .map((d) => ({
          ...d,
          label:
            d.action.type === "events/payBail"
              ? "Pay bail: released now"
              : d.action.type === "politics/requestPardon"
                ? "Mayor’s pardon: released · influence −20, scandal +5"
                : `${d.label.replace(/^Appeal through an? /, "")} · ${(d.hint ?? "").replace(/ chance of release$/, "").replace(/ of release$/, "")}`,
          hint: "",
        }));
      return [...(roll ? [{ ...roll, label: "Roll for doubles", group: "The dice", hint: "Doubles: released, and the token moves. Otherwise you stay.", cost: 0 }] : []), ...law];
    }
    function maybeGaol() {
      const v = view;
      if (!v || shown || !myTurn(v) || ctx.queue.length > 0) return;
      if (openDecisions(v).length || cashOf(v) < 0) return;
      if (!gaolOf(v) || !rollOf(v)) return;
      if (gaolClosedAt === gaolKey()) return;
      gaolCard(v);
    }
    const OFFENCE: Record<string, string> = { irregularAccounting: "Irregular accounting", contempt: "Contempt of court", auditFraud: "Audit fraud", smuggling: "Smuggling", indictment: "Indictment", card: "A card", other: "Other" };
    function gaolBody(v: SeatView, note = ""): string {
      const g = gaolOf(v)!;
      const all = gaolLines(v).map((l, i) => ({ l, h: lineRow(l, i, false, l.action.type === "core/roll" ? "" : undefined) }));
      const rows = all.filter((x) => x.l.action.type !== "events/lawyerAppeal").map((x) => x.h).join("");
      const appeals = all.filter((x) => x.l.action.type === "events/lawyerAppeal").map((x) => x.h).join("");
      return `<p class="mc-lead" style="margin:0">${esc(OFFENCE[g.offence] ?? g.offence)} · ${g.turnsServed} of ${g.maxTurns} turns served · ${g.attempts} ${g.attempts === 1 ? "try" : "tries"} at doubles · cash ${fl(cashOf(v))}</p>
        <p class="mc-lead mc-soft mo-gaol-rule" style="margin:4px 0 0">After ${g.maxTurns} turns served you are released at the close of business and the bail of ${fl(g.bail)} is charged.</p>
        ${note ? `<p class="mc-lead" role="status" style="margin:4px 0 0"><b>${esc(note)}</b></p>` : ""}
        <div class="mo-lines mo-lines--tight" role="radiogroup" aria-label="Ways out of the Gaol">${rows}${appeals ? `<div class="mo-gaol-appeals" role="group" aria-label="Appeal through counsel">${appeals}</div>` : ""}</div>`;
    }
    const GAOL_VERB: Record<string, string> = { "core/roll": "Roll", "events/payBail": "Pay bail", "events/lawyerAppeal": "Appeal", "politics/requestPardon": "Ask for a pardon" };
    function gaolCard(v: SeatView) {
      const html = `<article class="ll-moment ll-moment--invoice mc mo-gaol" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Square 10 · the Debtors’ Gaol</small><b id="moT">You are in the Gaol</b></div>
        <div class="ll-moment__body" id="moGlBody">${gaolBody(v)}</div>
        <div class="ll-moment__body" style="padding-top:0"><p class="mo-err" role="alert"></p></div>
        <div class="ll-moment__actions">${keyHTML({ id: "moGlTake", label: "Choose a line", space: true, tag: "Hold to stamp", d: "Hold until the red line is inked." })}<button class="ll-act ll-act--sec ll-act--lg" type="button" id="moGlLater"><span class="ll-act__label">Close</span></button></div>
        <div class="ll-moment__foot"><span style="white-space:normal">Listed as the Docket lists them. <span class="mo-term" data-tag="The Debtors’ Gaol" data-tag-d="Almanac: the Debtors’ Gaol, bail and appeals.">The Gaol</span></span></div>
      </article>`;
      const s = present({ key: "gaol:" + gaolKey(), kind: "gaol", html, mandatory: false, sound: false, frame: 10 });
      sfx("paper");
      let pick = -1;
      let lines: DocketItem[] = [];
      const take = $("#moGlTake", s.card);
      const wire = () => {
        lines = gaolLines(view!);
        const rows = $$<HTMLElement>(".mo-line", s.card);
        pick = -1;
        setOff(take, "Choose one of the lines first.");
        setLabel(take, "Choose a line");
        rows.forEach((r) =>
          press(r, () => {
            const l = lines[Number(r.dataset.i)];
            if (!l || l.available === false) return;
            pick = Number(r.dataset.i);
            rows.forEach((x) => x.setAttribute("aria-checked", String(x === r)));
            sfx("tick", 1.2);
            setOff(take, null);
            setLabel(take, (GAOL_VERB[l.action.type] ?? "Take it") + (l.cost ? ` · ${fl(l.cost)}` : ""));
            take?.setAttribute("data-tag", l.label);
            take?.classList.add("is-ready");
            primary(take);
          }),
        );
      };
      wire();
      let rolled = false;
      let appealedAt: number | null = gaolOf(v)?.lastAppealTurn ?? null;
      const leave = () => {
        if (s.closed) return;
        s.settled = true;
        setTimeout(() => {
          if (shown === s) {
            retire(s);
            ctx.open("board", { home: true });
            next();
          }
        }, instantMs(reduced() ? 200 : 900));
      };
      onCommit(take, async () => {
        const l = lines[pick];
        if (!l || l.available === false) return;
        const isRoll = l.action.type === "core/roll";
        const ok = await act(s, l.action, take);
        if (ok && isRoll) {
          rolled = true;
          retire(s);
          ctx.open("board", { home: true });
        }
      });
      onCommit($("#moGlLater", s.card), () => {
        gaolClosedAt = gaolKey();
        retire(s);
        ctx.open("board", { home: true });
        queueMicrotask(next);
      });
      s.update = (nv) => {
        if (rolled || s.settled) return;
        const g = gaolOf(nv);
        if (!g) {
          stampOn(s.card, { text: "RELEASED", sub: quarterName(stateOf(nv).clock.quarter).toUpperCase(), color: "blue", at: { x: 360, y: 160 } });
          setOff(take, "Released.");
          leave();
          return;
        }
        if (!rollOf(nv) || !myTurn(nv)) {
          retire(s);
          return;
        }
        let note = "";
        if (g.lastAppealTurn !== appealedAt && g.lastAppealTurn === stateOf(nv).turn.turnNumber) note = "The appeal was heard and refused.";
        appealedAt = g.lastAppealTurn;
        const body = $("#moGlBody", s.card);
        if (body) body.innerHTML = gaolBody(nv, note);
        hydrate(body!);
        wire();
      };
    }

    // ------------------------------------------------------------------ the invoice (rent you paid)
    function invoiceCard(ev: Ev, v: SeatView): Shown {
      const seats = S();
      const sq = Number(ev.square);
      const lot = stateOf(v).lots[sq];
      const what = ev.kind === "tram" ? "Tram fare" : ev.kind === "utility" ? "Utility bill" : "Rent";
      const s0 = BOARD[sq]!;
      let printed = "";
      if (s0.kind === "street" && lot) printed = `<li><span>Printed rent, ${esc(DEV_LEVELS[lot.level]?.name ?? "Lot")}</span><span class="ll-dots"></span><span>${fl(printedRent(sq, lot.level, false))}</span></li>`;
      const owner = ev.owner as string;
      const por = seats.portrait(owner);
      const html = `<article class="ll-moment ll-moment--invoice mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Invoice · ${what.toLowerCase()} paid · Square ${sq}</small><b id="moT">${esc(sqName(sq))}</b><small>${s0.kind === "street" && lot ? `${esc(DEV_LEVELS[lot.level]?.name ?? "")}${wardOf(sq) ? ` · ${esc(wardOf(sq)!.name)}` : ""}` : s0.kind === "tram" ? "Tram line" : "Utility"}</small></div>
        <div class="ll-moment__body">
          <div class="mc-payee"><span class="por"${por ? ` data-por="${esc(por)}"` : ""}></span>
            <span class="who"><span class="ll-eyebrow">Paid to</span><b>${esc(seats.who(owner))}</b><span><span class="ll-inkbadge"><span class="ll-ink" style="background:${esc(seats.ink(owner))}"></span>${esc(seats.name(owner))}</span></span></span>
            <span class="ll-num ll-num--owe" data-tag="${what}" data-tag-v="${fl(Number(ev.cents))}">${numHTML(Number(ev.cents))}</span></div>
          <ul class="ll-leaders">${printed}<li class="tot"><span>Charged</span><span class="ll-dots"></span><span>${fl(Number(ev.cents))}</span></li></ul>
          <div class="ll-preview">Cash in hand now: <b>${fl(cashOf(v))}</b>. <span class="mo-term" data-tag="What the bill comes to" data-tag-d="Almanac, Chapter IV: What the bill actually comes to.">How rent is charged</span>.</div>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: "Noted", space: true, auto: true })}</div>
        <div class="ll-moment__foot"><span>${esc(quarterName(stateOf(v).clock.quarter))}</span><span>Paid on landing</span></div>
      </article>`;
      const s = present({ key: "inv:" + sq + ":" + ev.cents, kind: "invoice", html, mandatory: false, slam: Number(ev.cents) >= 20000, sound: false, square: sq, frame: sq });
      sfx(Number(ev.cents) >= 20000 ? "thud" : "paper");
      const ok = $("#moOk", s.card);
      onCommit(ok, () => {
        stampOn(s.card, { text: "PAID", sub: quarterName(stateOf(v).clock.quarter).toUpperCase(), at: { x: 340, y: 300 } });
        setTimeout(() => {
          if (shown === s) {
            retire(s);
            ctx.open("board", { home: true });
          }
        }, instantMs(reduced() ? 120 : 520));
      });
      makePrimary(s, ok);
      return s;
    }

    // ------------------------------------------------------------------ Gazette, Memo and Tip cards: the card turns over
    function cardBack(deck: string, label: string, fallback: string, hint: string, cls: string): string {
      const PC = Cards();
      if (!PC) return `<button type="button" class="cback ${cls} flip__back" id="moBack" aria-label="${esc(label)}">${fallback}<span class="cback__hint">${esc(hint)} · <span class="ll-kbd">SPACE</span></span></button>`;
      const tmp = document.createElement("div");
      try {
        PC.renderBack(tmp, deck);
      } catch {
        /* the fallback */
      }
      return `<button type="button" class="cback has-art ${cls} flip__back" id="moBack" aria-label="${esc(label)}"><span class="cback__card">${tmp.innerHTML}</span><span class="cback__hint">${esc(hint)} · <span class="ll-kbd">SPACE</span></span></button>`;
    }
    function cut(id: string | null, dek: string): string {
      const PC = Cards();
      const c = id && PC?.get?.(id);
      if (!c) return dek;
      return `<div class="gz-story"><figure class="gzx-fig">${PC.vignette(id)}<figcaption>${esc(c.caption || "")}</figcaption></figure>${dek}</div>`;
    }
    function factRows(facts: Fact[]): string {
      if (!facts.length) return `<div class="fx__row" data-fx><span></span><p>Nothing in your accounts moved.</p><span class="v"></span></div>`;
      return facts
        .map((f) => `<div class="fx__row" data-fx>${kitIcon(f.cents !== undefined ? "book" : "note")}<p>${esc(f.text)}</p><span class="v${f.cents !== undefined && f.cents < 0 ? " ll-owe" : ""}">${f.cents !== undefined ? (f.cents > 0 ? "+" : "") + fl(f.cents) : ""}</span></div>`)
        .join("");
    }

    function drawCard(ev: Ev, a: AnimateContext, idx: number): Shown {
      const v = a.batch.view;
      const seats = seatsOf(v);
      const deck = ev.type === "events/tipReceived" ? "tip" : String(ev.deck);
      const PC = Cards();
      const n = deck === "tip" ? Number(ev.tip?.card ?? 0) : Number(ev.card);
      const id: string | null = PC?.decks?.[deck]?.[n - 1] ?? null;
      const facts = factsAfter(a.batch.events, idx, v, seats);
      const q = quarterName(stateOf(v).clock.quarter);
      const square = stateOf(v).seats.find((x) => x.id === v.seat)?.position ?? null;
      let back = "",
        face = "",
        key = "Noted";
      if (deck === "gazette") {
        back = cardBack("gazette", "Turn the Gazette card over", `<span class="cback__k">Public news</span>${corners()}<span class="cback__t">The Porthaven<br>Gazette</span><span class="cback__emb">${rosetteSVG()}${waxSeal("G", "#2f4f3a")}</span>`, "Turn the card", "cback--gaz");
        face = `<article class="ll-moment mc gz flip__front" aria-labelledby="moT" style="--tilt:0deg">
          <div class="gz-mast"><b>The Porthaven Gazette</b><small><span>${esc(q)}</span><span>Late edition</span><span>One farthing</span></small></div>
          <h2 class="gzx-head" id="moT">${esc(String(ev.title).replace(/^./, (c) => c))}</h2>
          ${cut(id, `<p class="gz-dek">${esc(ev.text)}</p>`)}
          <div class="fx"><div class="fx__k">What happened to you</div>${factRows(facts)}</div>
          <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: key, space: true })}</div>
          <div class="ll-moment__foot"><span>Gazette card ${n} of 14</span><span>Filed in the Gazette archive</span></div>
        </article>`;
      } else if (deck === "memo") {
        back = cardBack("memo", "Open the Ministry Memo", `<span class="cback__k">On Exchequer service</span>${corners()}<span class="cback__t">Ministry<br>Memorandum</span><span class="cback__emb">${rosetteSVG()}${waxSeal("M")}</span>`, "Break the seal", "cback--memo");
        const to = `<div class="mm-to"><span>To</span>${esc(seats.name(v.seat))}<br><span>From</span>The Office of Accounts<br><span>Date</span>${esc(q)}</div>`;
        face = `<article class="ll-moment mc mm flip__front" aria-labelledby="moT" style="--tilt:0deg">
          <div class="mmx-head"><div><span class="ll-eyebrow">Ministry of the Exchequer</span><b id="moT">${esc(ev.title)}</b></div><span class="ll-fileno">MEMO No. ${n}</span></div>
          ${id && PC?.get?.(id) ? `<div class="mm-top">${to}<figure class="mmx-fig">${PC.vignette(id)}</figure></div>` : to}
          <div class="mmx-body" id="moMemo" aria-live="polite"></div>
          <div class="fx"><div class="fx__k">What happened to you</div>${factRows(facts)}</div>
          <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: key, space: true })}</div>
          <div class="ll-moment__foot"><span>Memo card ${n} of 14</span><span>${esc(q)}</span></div>
        </article>`;
      } else {
        back = cardBack("tip", "Read the tip", `<span class="cback__k">The Bourse floor</span>${corners()}<span class="cback__t">A Word<br>in Your Ear</span>`, "Read it", "cback--memo");
        face = `<article class="ll-moment mc mm flip__front" aria-labelledby="moT" style="--tilt:0deg">
          <div class="mmx-head"><div><span class="ll-eyebrow">Overheard on the Bourse floor</span><b id="moT">A market tip</b></div><span class="ll-fileno">TIP No. ${n}</span></div>
          ${id && PC?.get?.(id) ? `<div class="mm-top"><div class="mm-to"><span>For</span>${esc(seats.name(v.seat))}<br><span>Date</span>${esc(q)}</div><figure class="mmx-fig">${PC.vignette(id)}</figure></div>` : ""}
          <div class="mmx-body" id="moMemo" aria-live="polite"></div>
          <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: key, space: true })}</div>
          <div class="ll-moment__foot"><span>Only you heard it</span><span>A tip may or may not be true</span></div>
        </article>`;
      }
      const html = `<div class="flip" id="moFlip"><div class="flip__in">${back}${face}</div></div>`;
      const s = present({ key: `card:${deck}:${n}:${a.batch.seq}`, kind: "card", html, mandatory: false, tilt: 0, square, frame: square });
      const backEl = $("#moBack", s.card),
        flip = s.card,
        ok = $("#moOk", s.card);
      setOff(ok, "Read the card first.");
      const memoText = deck === "tip" ? String(ev.tip?.text ?? "") : String(ev.text ?? "");
      let turned = false;
      const turn = async () => {
        if (turned || s.closed) return;
        turned = true;
        backEl?.setAttribute("disabled", "");
        if (deck === "memo") {
          if (!pha("stamp", { volume: 0.7 })) sfx("stamp");
        } else sfx("whoosh");
        setTimeout(() => sfx("paper"), 380);
        flip.classList.add("is-turned");
        await sleep(800);
        if (s.closed) return;
        flip.classList.add("is-done");
        if (deck !== "gazette") await typeInto($("#moMemo", s.card), memoText, { speed: 18, sound: !reduced(), caret: true });
        for (const r of $$<HTMLElement>("[data-fx]", s.card)) {
          if (s.closed) return;
          r.classList.add("is-on");
          sfx("tick", 1);
          await sleep(320);
        }
        setOff(ok, null);
        ok?.classList.add("is-ready");
        makePrimary(s, ok);
      };
      press(backEl, () => void turn(), null);
      // WebKit (the Mac app) hit-tests the unturned card as its preserve-3d .flip__in rather than the back face, so a
      // click on the card never reached #moBack: a click anywhere on the unturned card turns it
      $("#moFlip", s.card)?.addEventListener("click", (e) => {
        if (!turned && !backEl?.contains(e.target as Node)) void turn();
      });
      primary(backEl);
      setTimeout(() => backEl?.focus({ preventScroll: true }), reduced() ? 0 : 380);
      onCommit(ok, () => {
        const target = s.card.querySelector<HTMLElement>(".flip__front");
        stampOn(target, { text: deck === "gazette" ? "FILED" : "NOTED", sub: deck === "gazette" ? "GAZETTE ARCHIVE" : "OFFICE OF ACCOUNTS", color: "blue", at: { x: 420, y: 140 }, size: "sm" });
        setTimeout(() => {
          if (shown === s) {
            retire(s);
            ctx.open("board", { home: true });
          }
        }, instantMs(reduced() ? 120 : 600));
      });
      return s;
    }

    // ------------------------------------------------------------------ the offer slip (in place)
    function offerSlip(arg: MomentsArg, own = false) {
      if (!view || !me()) return;
      if (shown?.mandatory) {
        shake(shown.card);
        sfx("denied");
        return;
      }
      // their open offer to you comes first; "Your own offer" leads on to the slip
      if (!own) {
        const all = ((st().modules as Any).contracts?.contracts ?? {}) as Record<string, Any>;
        const theirs = Object.values(all).find((c) => c.status === "offered" && c.proposer === arg.to && (c.draft?.parties ?? []).includes(me()));
        if (theirs) return incomingCard(view, theirs.id, arg);
      }
      const seats = S();
      const rival = arg.to;
      const lots = st().lots;
      const owned = (who: string | null) => lots.filter((l) => l.owner === who && BOARD[l.square] && "price" in BOARD[l.square]!).map((l) => l.square);
      let mode: "buy" | "sell" = arg.square != null && lots[arg.square]?.owner === me() ? "sell" : "buy";
      let sq: number | null = arg.square ?? null;
      let edited = false;
      const por = seats.portrait(rival);
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>An offer · The Bureau of Deeds</small><b id="moT">To ${esc(seats.name(rival))}</b></div>
        <div class="ll-moment__body">
          <div class="mo-who"><span class="por"${por ? ` data-por="${esc(por)}"` : ""}></span><span><span class="ll-eyebrow">Credit grade</span><b style="font-size:24px">${esc(((st().modules as Any).banking?.credit?.[rival]?.rating as string | undefined) ?? "—")}</b></span></div>
          <div class="mo-seg" role="radiogroup" aria-label="What you offer">
            <button type="button" class="mo-chip" role="radio" data-mode="buy">Buy their deed</button>
            <button type="button" class="mo-chip" role="radio" data-mode="sell">Sell them one of yours</button>
          </div>
          <div class="mo-deeds" role="radiogroup" aria-label="The deed" id="moDeeds"></div>
          <div class="mo-row2"><span class="mo-k" id="moPriceK">You pay</span><span class="mo-amt"><span>ƒ</span><input type="number" min="0" step="1" inputmode="numeric" id="moPrice" aria-label="The price in florins"></span></div>
          <div class="mo-terms" id="moTerms"></div>
          <button class="ll-act ll-act--sec ll-act--sm mo-more" type="button" id="moMore" data-tip="More terms" data-tip-d="Opens the full deal sheet with this deed and price: later payments, shares, rent shares, loans, security."><span class="ll-act__label">More terms…</span></button>
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moSend", label: "Send", ico: "deed", auto: true, tag: "Send the offer" })}<button class="ll-act ll-act--sec ll-act--lg" type="button" id="moCancel"><span class="ll-act__label">Cancel</span></button></div>
        <div class="ll-moment__foot"><span>Your cash ${fl(cashOf(view))}</span><span>They answer on their turn</span></div>
      </article>`;
      const s = present({ key: "slip:" + rival, kind: "slip", html, mandatory: false, tilt: -0.3, slip: { opener: arg.opener ?? null } });
      const price = $<HTMLInputElement>("#moPrice", s.card)!;
      const send = $("#moSend", s.card);
      price.addEventListener("keydown", (e) => e.stopPropagation());
      price.addEventListener("input", () => {
        edited = true;
        terms();
      });
      const draft = () => {
        const cents = Math.max(0, Math.round(Number(price.value || 0))) * 100;
        const mine = me()!;
        const from = mode === "buy" ? rival : mine,
          to = mode === "buy" ? mine : rival;
        const clauses: Any[] = [];
        if (sq !== null) clauses.push({ id: "deed", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from, to, square: sq }, penalty: null, repeat: false, governing: null });
        if (cents > 0) clauses.push({ id: "pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: to, to: from, cents }, penalty: null, repeat: false, governing: null });
        return {
          cents,
          draft: {
            title: sq !== null ? `Sale of ${BOARD[sq]!.name}` : "An offer",
            parties: [mine, rival],
            clauses,
            collateral: [],
            registered: true,
            expiryQuarter: st().clock.quarter + 1,
            governing: "exact",
          } as Any,
        };
      };
      const deeds = () => {
        const list = owned(mode === "buy" ? rival : me());
        if (sq === null || !list.includes(sq)) {
          sq = list[0] ?? null;
          edited = false;
        }
        const box = $("#moDeeds", s.card)!;
        box.innerHTML = list.length
          ? list
              .map((j) => {
                const l = lots[j]!;
                const b = BOARD[j]!;
                const w = b.kind === "street" ? b.ward : 0;
                return `<button type="button" class="mo-deed" role="radio" data-sq="${j}" aria-checked="${j === sq}">${w ? plinthSVG(w, { own: seats.ink(l.owner), lv: l.level, mort: l.mortgaged }) : `<span></span>`}<span><b>${esc(nice(b.name))}</b><small>${esc(b.kind === "street" ? WARDS[b.ward - 1]!.name : b.kind === "tram" ? "Tram line" : "Utility")}${l.level ? ` · ${esc(DEV_LEVELS[l.level]!.name)}` : ""}${l.mortgaged ? " · mortgaged" : ""}</small></span><span class="v">list ${fl("price" in b ? b.price : 0)}</span></button>`;
              })
              .join("")
          : `<p class="mc-lead mc-soft" style="font-size:18px">${mode === "buy" ? `${esc(seats.name(rival))} holds no deeds.` : "You hold no deeds."}</p>`;
        $$<HTMLElement>(".mo-deed", box).forEach((b) =>
          press(b, () => {
            sq = Number(b.dataset.sq);
            edited = false;
            $$<HTMLElement>(".mo-deed", box).forEach((x) => x.setAttribute("aria-checked", String(x === b)));
            sfx("tick", 1.2);
            fillPrice();
            terms();
          }),
        );
        $$<HTMLElement>(".mo-seg .mo-chip", s.card).forEach((c) => c.setAttribute("aria-checked", String(c.dataset.mode === mode)));
        const k = $("#moPriceK", s.card);
        if (k) k.textContent = mode === "buy" ? "You pay" : "They pay";
        fillPrice();
        terms();
      };
      const fillPrice = () => {
        if (edited) return;
        const b = sq !== null ? BOARD[sq] : null;
        price.value = b && "price" in b ? String(b.price / 100) : "";
      };
      const terms = () => {
        const { cents, draft: d } = draft();
        const mine = me()!;
        const items: string[] = [];
        if (sq !== null) items.push(mode === "buy" ? `${esc(seats.name(rival))} transfers <b>${esc(sqName(sq))}</b> to you.` : `You transfer <b>${esc(sqName(sq))}</b> to ${esc(seats.name(rival))}.`);
        if (cents > 0) items.push(mode === "buy" ? `You pay ${esc(seats.name(rival))} <b>${fl(cents)}</b>.` : `${esc(seats.name(rival))} pays you <b>${fl(cents)}</b>.`);
        let fee: number | null = null;
        try {
          fee = registrationFee(stateOf(view!), d, mine);
        } catch {
          fee = null;
        }
        let issue: string | null = null;
        try {
          const iss = draftIssues(stateOf(view!), d, mine, false);
          issue = iss[0] ?? null;
        } catch {
          issue = null;
        }
        if (sq === null) issue = issue ?? "Choose a deed.";
        const lapse = quarterName(st().clock.quarter + OFFER_LIFETIME_QUARTERS);
        $("#moTerms", s.card)!.innerHTML = `<span class="mo-k">Terms, on signing</span><ol>${items.map((x) => `<li>${x}</li>`).join("") || "<li>Nothing yet.</li>"}</ol>
          <p>Registered at the Bureau of Deeds${fee !== null ? (fee > 0 ? `; registration fee ${fl(fee)}, paid by you when it takes effect` : "; no registration fee") : ""}. Unsigned, it lapses when ${esc(lapse)} begins.</p>`;
        setOff(send, issue ? namesIn(issue, seats) : null);
        if (!issue) send?.classList.add("is-ready");
      };
      $$<HTMLElement>(".mo-seg .mo-chip", s.card).forEach((c) =>
        press(c, () => {
          if (mode === c.dataset.mode) return;
          mode = c.dataset.mode as "buy" | "sell";
          sq = null;
          sfx("tick", 1.2);
          deeds();
        }),
      );
      deeds();
      onCommit(send, async () => {
        const { cents, draft: d } = draft();
        if (sq !== null) pendingOffer = { to: rival, square: sq, mode, cents };
        const ok = await act(s, { type: "contracts/propose", seat: me()!, draft: d } as Action, send);
        if (!ok) {
          pendingOffer = null;
          return;
        }
        stampOn(s.card, { text: "SENT", sub: "BUREAU OF DEEDS", color: "blue", at: { x: 300, y: 200 } });
        await sleep(700);
        if (shown === s) {
          retire(s);
          next();
        }
      });
      onCommit($("#moCancel", s.card), () => {
        retire(s);
        next();
      });
      // more terms: the full deal sheet (Chapter IV's composer), carrying this slip's deed and price
      onCommit($("#moMore", s.card), () => {
        const { cents } = draft();
        const cash = cents > 0 ? [{ k: "cash" as const, cents }] : [];
        retire(s);
        ctx.open("deals", { to: rival, square: sq, opener: arg.opener ?? null, ...(mode === "buy" ? { give: cash } : { get: cash }) });
      });
    }
    let pendingOffer: { to: string; square: number; mode: "buy" | "sell"; cents: number } | null = null;

    // ---- replies and incoming offers (info cards)
    function contractOf(v: SeatView, id: string): Any {
      return (stateOf(v).modules as Any).contracts?.contracts?.[id] ?? null;
    }
    function clauseText(c: Any, seats: Seats): string {
      const a = c.action ?? {};
      const when = c.trigger?.kind === "immediately" ? "On signing" : `When ${String(c.trigger?.kind ?? "due").replace(/_/g, " ")}`;
      const who = (id: unknown) => (id === me() ? "you" : seats.name(id));
      if (a.kind === "transfer_deed") return `${when}, ${esc(who(a.from))} transfer${a.from === me() ? "" : "s"} <b>${esc(sqName(a.square))}</b> to ${esc(seats.who(a.to) === "You" ? "you" : seats.who(a.to))}.`;
      if (a.kind === "pay") return `${when}, ${esc(who(a.from))} pay${a.from === me() ? "" : "s"} ${esc(seats.who(a.to) === "You" ? "you" : seats.who(a.to))} <b>${fl(Number(a.cents))}</b>.`;
      return `${when}: ${esc(String(a.kind ?? "a clause").replace(/_/g, " "))}.`;
    }
    function replyCard(v: SeatView, id: string, verdict: "signed" | "rejected" | "lapsed", by: string) {
      const seats = seatsOf(v);
      const c = contractOf(v, id);
      const o = myOffers.get(id);
      const sq = o?.square ?? c?.draft?.clauses?.find((x: Any) => x.action?.kind === "transfer_deed")?.action?.square ?? null;
      const title = verdict === "signed" ? `${seats.name(by)} signed` : verdict === "rejected" ? `${seats.name(by)} declined` : "Your offer lapsed";
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Your offer · ${esc(c?.draft?.title ?? "a contract")}</small><b id="moT">${esc(title)}</b></div>
        <div class="ll-moment__body">
          <div class="mo-who"><span class="por"${seats.portrait(by) ? ` data-por="${esc(seats.portrait(by))}"` : ""}></span><span><span class="ll-eyebrow">${verdict === "signed" ? "In force" : "Not in force"}</span><b>${esc(seats.name(by))}</b></span></div>
          <div class="mo-terms"><span class="mo-k">The terms</span><ol>${(c?.draft?.clauses ?? []).map((x: Any) => `<li>${clauseText(x, seats)}</li>`).join("")}</ol></div>
          <ul class="mo-facts"><li><span>Your cash</span><i>${fl(cashOf(v))}</i></li></ul>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: "Noted", space: true, auto: true })}</div>
        <div class="ll-moment__foot"><span>${esc(quarterName(stateOf(v).clock.quarter))}</span><span>The Bureau of Deeds</span></div>
      </article>`;
      const s = present({ key: `reply:${id}`, kind: "reply", html, mandatory: false, square: sq, frame: sq, again: () => replyCard(newer(v), id, verdict, by) });
      if (verdict === "signed") stampOn(s.card, { text: "SIGNED", sub: "BUREAU OF DEEDS", color: "green", at: { x: 420, y: 110 }, quiet: true });
      const ok = $("#moOk", s.card);
      onCommit(ok, () => {
        retire(s);
        ctx.open("board", { home: true });
        next();
      });
      makePrimary(s, ok);
    }
    /** Edition 3: the gift tax signing would charge (the engine's whole-deal tax on what changes hands at signing), as fact lines. */
    function giftTaxFacts(v: SeatView, c: Any, seats: ReturnType<typeof seatsOf>): string {
      const st = stateOf(v);
      if (!mayoralty(st.config) || !c?.draft) return "";
      let tax: Record<string, number> = {};
      try {
        tax = wholeDealTax(st, c.draft);
      } catch {
        return "";
      }
      return Object.keys(tax)
        .filter((p) => tax[p]! > 0)
        .map((p) => `<li><span>Gift tax at signing, paid by ${p === v.seat ? "you" : esc(seats.name(p))}</span><i>${fl(tax[p]!)}</i></li>`)
        .join("");
    }
    function incomingCard(v: SeatView, id: string, fromChip: MomentsArg | null = null) {
      const seats = seatsOf(v);
      const c = contractOf(v, id);
      if (!c || c.status !== "offered") return next();
      const sign = v.docket.find((d) => d.action.type === "contracts/sign" && (d.action as Any).contract === id);
      const rej = v.docket.find((d) => d.action.type === "contracts/reject" && (d.action as Any).contract === id);
      if (!sign && !rej) return next();
      const sq = c.draft?.clauses?.find((x: Any) => x.action?.kind === "transfer_deed")?.action?.square ?? null;
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>An offer to you · ${c.draft?.registered ? "registered" : "a handshake"}</small><b id="moT">${esc(nice(c.draft?.title ?? "A contract"))}</b></div>
        <div class="ll-moment__body">
          <div class="mo-who"><span class="por"${seats.portrait(c.proposer) ? ` data-por="${esc(seats.portrait(c.proposer))}"` : ""}></span><span><span class="ll-eyebrow">From</span><b>${esc(seats.name(c.proposer))}</b></span></div>
          <div class="mo-terms"><span class="mo-k">The terms</span><ol>${(c.draft?.clauses ?? []).map((x: Any) => `<li>${clauseText(x, seats)}</li>`).join("")}</ol>${sign?.hint ? `<p>${esc(namesIn(sign.hint, seats))}</p>` : ""}</div>
          <ul class="mo-facts"><li><span>Your cash</span><i>${fl(cashOf(v))}</i></li>${giftTaxFacts(v, c, seats)}</ul>
          ${rej && rej.available !== false ? `<button class="ll-act ll-act--sec ll-act--sm mo-more" type="button" id="moCounter" data-tip="Counter" data-tip-d="Opens the deal sheet with these terms; sending your counter declines this offer."><span class="ll-act__label">Counter…</span></button>` : ""}
          <p class="mo-err" role="alert"></p>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moSign", label: "Sign", line: sign, ico: "deed" })}${keyHTML({ id: "moRej", label: "Decline", line: rej, sec: true })}<button class="ll-act ll-act--sec ll-act--lg" type="button" id="moLater" data-ll-autofocus><span class="ll-act__label">${fromChip ? "Your own offer" : "Later"}</span></button></div>
        <div class="ll-moment__foot"><span>Unsigned, it lapses when ${esc(quarterName(Number(c.proposedQuarter) + OFFER_LIFETIME_QUARTERS))} begins</span><span>Open it again from ${esc(seats.name(c.proposer).replace(/“[^”]*”\s*/, ""))}’s chip</span></div>
      </article>`;
      const s = present({ key: `offer:${id}`, kind: "incoming", html, mandatory: false, square: sq, frame: sq, again: () => incomingCard(newer(v), id) });
      onCommit($("#moSign", s.card), async () => {
        if (!sign || !(await act(s, sign.action, $<HTMLElement>("#moSign", s.card)))) return;
        stampOn(s.card, { text: "SIGNED", sub: "BUREAU OF DEEDS", color: "green", at: { x: 400, y: 160 } });
        await sleep(650);
        if (shown === s) (retire(s), next());
      });
      onCommit($("#moRej", s.card), async () => {
        if (!rej || !(await act(s, rej.action, $<HTMLElement>("#moRej", s.card)))) return;
        stampOn(s.card, { text: "DECLINED", color: "black", at: { x: 400, y: 160 }, size: "sm" });
        await sleep(500);
        if (shown === s) (retire(s), next());
      });
      onCommit($("#moLater", s.card), () => {
        if (busy && !s.answered) return; // Sign or Decline is on its way: the card files itself
        retire(s);
        if (fromChip) offerSlip(fromChip, true);
        else next();
      });
      // a counter: the deal sheet with these terms (sending it declines this offer first). Once Sign or Decline has
      // been pressed the offer is answered: no counter to it any more.
      onCommit($("#moCounter", s.card), () => {
        if (busy || s.answered) return;
        retire(s);
        ctx.open("deals", { counter: id, opener: fromChip?.opener ?? null });
      });
    }

    // ------------------------------------------------------------------ animators: every one an engine event
    const A = ctx.animators;
    const isMe = (id: unknown) => !!id && id === me();

    A.on("property/bought", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!isMe(ev.seat) || !s || s.kind !== "deed" || s.square !== ev.square) return;
      s.settled = true;
      stampOn(s.card, { text: "GRANTED", sub: "BUREAU OF DEEDS", at: { x: 330, y: 330 } });
      await a.wait(560);
      retire(s, "file");
      await a.wait(300);
    });
    A.on("property/declined", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!isMe(ev.seat) || !s || s.kind !== "deed") return;
      s.settled = true;
      retire(s);
      await a.wait(220);
    });
    A.on("property/auctionOpened", async (e, a) => {
      const ev = e as unknown as Ev;
      if (ev.kind !== "english" || !view || !me()) return;
      const bidders = (ev.bidders as string[]) ?? [];
      if (!bidders.includes(me()!)) return;
      if (a.instant) return; // skipping: the pending card (if any) opens from the view (a note on the desk gives way then) // skipping: the pending card (if any) opens from the view
      englishCard(a.batch.view, null, [], ev);
      sfx("gavel");
      await a.wait(700);
    });
    A.on("property/bidPlaced", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!s || s.kind !== "english" || s.auction !== ev.auction) return;
      showHigh(s, ev.seat, Number(ev.cents), !a.instant);
      await a.wait(ev.seat === me() ? 300 : 620);
    });
    A.on("property/bidderOut", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!s || s.kind !== "english" || s.auction !== ev.auction) return;
      s.au?.outs.add(ev.seat);
      padOf(s, ev.seat)?.classList.add("is-out");
      if (ev.seat !== me()) callOut(s, `“${S().name(ev.seat)} is out.”`);
      await a.wait(260);
    });
    A.on(/^property\/auction(Won|Unsold)$/, async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      const seats = seatsOf(a.batch.view);
      if (s && s.kind === "english" && s.auction === ev.auction) {
        s.settled = true;
        // the room has closed: the keys and the other bids go quiet (greyed, not only unclickable)
        for (const k of $$<HTMLElement>("#moBidKey, #moPass", s.card)) setOff(k, "The room has closed.");
        $$<HTMLElement>(".ll-moment__actions, #moMore", s.card).forEach((x) => (x.inert = true));
        $("#moMore", s.card)?.style.setProperty("opacity", ".45");
        sfx("gavel");
        setTimeout(() => sfx("gavel"), 160);
        if (ev.type === "property/auctionWon") {
          callOut(s, ev.seat === me() ? `“Sold, to you, for ${fl(Number(ev.price))}.”` : `“Sold, to ${seats.name(ev.seat)}, for ${fl(Number(ev.price))}.”`);
          // stamped between the paddles, clear of the bid and the holder printed above them
          stampOn(s.card, { text: "SOLD", sub: `${ev.seat === me() ? "TO YOU" : seats.name(ev.seat).toUpperCase()} · ${fl(Number(ev.price))}`, color: ev.seat === me() ? "red" : "black", at: { x: 320, y: 320 } });
        } else {
          callOut(s, "“No sale. The lot stays with the city.”");
          stampOn(s.card, { text: "UNSOLD", color: "black", at: { x: 320, y: 320 }, size: "sm" });
        }
        await a.wait(1100);
        retire(s, ev.seat === me() ? "file" : "done");
        await a.wait(260);
        return;
      }
      // the sealed reveal: every bid is public now. Like the other notes it holds the queue until noted, so the next
      // card or the quarter's Gazette does not come down over it (skipping leaves it out, as it leaves out the invoices)
      const bids = ev.bids as Record<string, number> | null;
      if (!bids || !me() || !(me()! in bids) || a.instant) return;
      const r = await revealCard(ev, a);
      if (r && !r.closed) await new Promise<void>((res) => r.done.push(res));
    }, { hold: true });

    async function revealCard(ev: Ev, a: AnimateContext): Promise<Shown | null> {
      const v = a.batch.view;
      const seats = seatsOf(v);
      const bids = ev.bids as Record<string, number>;
      const sq = Number(ev.subject?.square);
      const won = ev.type === "property/auctionWon";
      const order = stateOf(v).seats.map((x) => x.id).filter((id) => id in bids);
      const html = `<article class="ll-moment mc" aria-labelledby="moT">
        <div class="ll-moment__band"><small>Sealed bids opened · Square ${sq}</small><b id="moT">${esc(sqName(sq))}</b></div>
        <div class="ll-moment__body">
          <div class="mo-env">${order.map((id) => `<div data-seat="${esc(id)}">${envelopeSVG(seats.ink(id))}<span class="bid">${bids[id]! > 0 ? fl(bids[id]!) : "no bid"}</span><span class="nm">${esc(seats.who(id))}</span></div>`).join("")}</div>
          <ul class="mo-facts" id="moRes"></ul>
        </div>
        <div class="ll-moment__actions">${keyHTML({ id: "moOk", label: "Noted", space: true })}</div>
        <div class="ll-moment__foot"><span>Second-price: the winner pays the next bid or the reserve</span><span></span></div>
      </article>`;
      const s = present({ key: `reveal:${ev.auction}`, kind: "reveal", html, mandatory: false, square: sq, frame: sq });
      s.settled = true;
      const ok = $("#moOk", s.card);
      setOff(ok, "The envelopes are being opened.");
      for (const el of $$<HTMLElement>(".mo-env > div", s.card)) {
        if (s.closed) return null;
        el.classList.add("is-open");
        sfx("paper");
        await a.wait(420);
      }
      const res = $("#moRes", s.card);
      if (won) {
        $$<HTMLElement>(`.mo-env > div[data-seat="${ev.seat}"]`, s.card).forEach((x) => x.classList.add("is-win"));
        if (res) res.innerHTML = `<li><span>Won by ${esc(seats.who(ev.seat))}</span><i>${fl(Number(ev.price))}</i></li>`;
        // the stamp lands on the winning envelope itself, clear of the bids and names printed under the envelopes
        stampOn(s.card, { text: "SOLD", color: ev.seat === me() ? "red" : "black", at: envAt(s.card, $(`.mo-env > div[data-seat="${ev.seat}"]`, s.card)), size: "sm" });
      } else {
        if (res) res.innerHTML = `<li><span>No bid met the reserve</span><i>unsold</i></li>`;
        stampOn(s.card, { text: "UNSOLD", color: "black", at: envAt(s.card, null), size: "sm" });
      }
      setOff(ok, null);
      ok?.classList.add("is-ready");
      makePrimary(s, ok);
      onCommit(ok, () => {
        retire(s);
        ctx.open("board", { home: true });
        next();
      });
      return s;
    }

    A.on("events/tenderAwarded", async (e, a) => {
      const ev = e as unknown as Ev;
      const seats = seatsOf(a.batch.view);
      const s = shown;
      if (s && s.kind === "tender") {
        s.settled = true;
        stampOn(s.card, { text: ev.winner ? "AWARDED" : "NO AWARD", sub: ev.winner ? `${seats.who(ev.winner).toUpperCase()} · ${fl(Number(ev.cents))}` : undefined, color: ev.winner === me() ? "green" : "black", at: { x: 380, y: 160 } });
        await a.wait(1100);
        retire(s);
      }
    });
    A.on("events/taxCharged", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!isMe(ev.seat) || !s || s.kind !== "choice") return;
      s.settled = true;
      stampOn(s.card, { text: "PAID", sub: fl(Number(ev.cents)), at: { x: 360, y: 220 } });
      await a.wait(700);
      retire(s, "file");
    });
    A.on("property/sealedBidSubmitted", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!isMe(ev.seat) || !s || s.kind !== "sealed") return;
      stampOn(s.card, { text: "SEALED", color: "blue", at: { x: 380, y: 200 }, size: "sm" });
      await a.wait(600);
      retire(s);
    });
    A.on("banking/bidSealed", async (e, a) => {
      const ev = e as unknown as Ev;
      const s = shown;
      if (!isMe(ev.seat) || !s || s.kind !== "lots") return;
      stampOn(s.card, { text: "SEALED", color: "blue", at: { x: 380, y: 200 }, size: "sm" });
      await a.wait(600);
      retire(s);
    });

    // rent you paid: the invoice (or, if it left you short, the rescue sheet once the view lands)
    A.on(
      "property/rentPaid",
      async (e, a) => {
        const ev = e as unknown as Ev;
        if (!isMe(ev.payer) || a.instant) return;
        if (cashOf(a.batch.view) < 0) {
          shortCause = { square: Number(ev.square), owner: String(ev.owner), cents: Number(ev.cents), kind: String(ev.kind ?? "rent") };
          return;
        }
        // a holding animator's waits are its own (bus.ts), so animations off is asked here: the invoice comes at once
        if (!a.still) await a.wait(500);
        const s = invoiceCard(ev, a.batch.view);
        await new Promise<void>((r) => s.done.push(r));
      },
      { hold: true },
    );
    // Gazette, Memo and Tip cards drawn by the player: the queue waits while they are read
    A.on(
      (e) => (e.type === "events/cardDrawn" || e.type === "events/tipReceived") && (e as unknown as Ev).seat === me(),
      async (e, a) => {
        if (a.instant) return;
        if (!a.still) await a.wait(300);
        const s = drawCard(e as unknown as Ev, a, a.batch.events.indexOf(e));
        await new Promise<void>((r) => s.done.push(r));
      },
      { hold: true },
    );

    // contracts: your offers and the rivals' answers; the rivals' offers to you
    A.on("contracts/proposed", async (e, a) => {
      const ev = e as unknown as Ev;
      if (ev.proposer === me()) {
        if (pendingOffer) myOffers.set(ev.contract, pendingOffer);
        pendingOffer = null;
        return;
      }
      if (!me() || !(ev.parties as string[]).includes(me()!)) return;
      const v = a.batch.view;
      queueInfo(() => incomingCard(newer(v), ev.contract));
    });
    A.on(/^contracts\/(signed|rejected|withdrawn)$/, async (e, a) => {
      const ev = e as unknown as Ev;
      const v = a.batch.view;
      const c = contractOf(v, ev.contract);
      if (!c || c.proposer !== me() || ev.seat === me() && ev.type !== "contracts/withdrawn") return;
      if (ev.type === "contracts/withdrawn" && a.batch.cause.seat === me() && a.batch.cause.type === "contracts/withdraw") return;
      const verdict = ev.type === "contracts/signed" ? "signed" : ev.type === "contracts/rejected" ? "rejected" : "lapsed";
      if (verdict === "signed" && c.status === "offered") return; // more signatures to come
      const by = verdict === "lapsed" ? (c.draft.parties as string[]).find((x) => x !== me())! : ev.seat;
      queueInfo(() => replyCard(newer(v), ev.contract, verdict, by));
    });

    // ------------------------------------------------------------------ the view
    return {
      onView(v: SeatView, batch: Batch | null) {
        view = v;
        if (batch?.reset) {
          if (shown) retire(shown, "replaced");
          infoQ.length = 0;
          // a loaded game counts its versions afresh: answers given in the old one say nothing about it
          answeredAt.clear();
          shortCause = null;
          // a loaded game: the rivals' open offers to you come back to the desk
          const all = ((stateOf(v).modules as Any).contracts?.contracts ?? {}) as Record<string, Any>;
          for (const c of Object.values(all))
            if (c.status === "offered" && c.proposer !== v.seat && v.seat && (c.draft?.parties ?? []).includes(v.seat)) infoQ.push(() => incomingCard(newer(v), c.id));
        }
        if (cashOf(v) >= 0) {
          shortCause = null;
          document.querySelector("#youPlate")?.classList.remove("is-alert");
        }
        const ds = myDecisions(v);
        const s = shown;
        // keys greyed by a refusal of timing come back once the screen has caught up with the moment they were refused at
        if (s?.refused && (v.version ?? 0) >= s.refused.at) {
          for (const k of s.refused.keys) {
            k.removeAttribute("aria-disabled");
            delete k.dataset.tagWhy;
          }
          const err = $(".mo-err", s.card);
          if (err) err.textContent = "";
          delete s.refused;
        }
        if (s) {
          if (s.kind === "english") {
            const d = ds.find((x) => x.p.kind === "englishAuction" && String((x.p.data as Any).auction) === s.auction);
            if (d || auctionState(v, s.auction!)) {
              s.update?.(v);
              return;
            }
            if (!s.settled) retire(s);
          } else if (s.pendingId) {
            const d = ds.find((x) => x.p.id === s.pendingId);
            if (d) {
              // the same decision, still open (a refused answer, an updated decision)
              if (s.kind !== "english") s.update?.(v);
              return;
            }
            if (!s.settled) retire(s);
          } else if (s.kind === "rescue" || s.kind === "gaol") {
            if (ds.length) retire(s);
            else if (!s.settled) {
              s.update?.(v);
              return;
            }
          } else if (s.kind === "slip" && ds.length) {
            retire(s);
          } else if (s.again && openDecisions(v).length) {
            // a note gives the desk to a decision, and comes back after it
            const d = openDecisions(v)[0]!;
            showDecision(v, d.p, d.answers);
            return;
          }
        }
        if (!shown) next();
      },
      open(arg?: unknown) {
        const o = arg as Partial<MomentsArg> | MomentsGaolArg | undefined;
        if (o && o.kind === "offer" && (o as Partial<MomentsArg>).to) offerSlip(o as MomentsArg);
        else if (o && o.kind === "gaol") {
          gaolClosedAt = "";
          if (!shown) maybeGaol();
        } else next();
      },
      close() {
        if (!shown || shown.mandatory) return;
        if (shown.kind === "rescue") rescueClosedAt = rescueKey();
        if (shown.kind === "gaol") gaolClosedAt = gaolKey();
        retire(shown);
      },
      isOpen: () => !!shown,
    };
  },
});

export type { ScreenContext };
