/**
 * The morning post (in-tray, GAME_DESIGN §3.3 step 1): letters addressed to one seat.
 *
 * The server files a letter whenever an event concerns a seat directly (a loan
 * statement, a Harbourmaster note, a Market Tip, a contract offer, a summons, an
 * invitation to bid...). Each seat's post, and which letters it has read, is private:
 * it is only ever sent to that seat.
 */
import type { GameEvent, GameState, SeatId } from "@lien/engine";
import { WARDS } from "@lien/engine/src/core/board";
import { utilityInfo } from "@lien/engine/src/modules/politics/utilities";
import type { CrisisCard } from "@lien/engine/src/modules/politics/index";

export interface PostItem {
  /** 1-based number within this seat's post. */
  n: number;
  quarter: number;
  turn: number;
  kind: "statement" | "harbourmaster" | "tip" | "contract" | "court" | "margin" | "decision" | "notice";
  title: string;
  /** The event the letter was filed from (already safe for this seat to see). */
  event: GameEvent;
  read: boolean;
}

export interface Mailbox {
  items: PostItem[];
  next: number;
}

export const POST_LIMIT = 200;

export function emptyMailbox(): Mailbox {
  return { items: [], next: 1 };
}

type E = { type: string; [k: string]: unknown };

/** Which seats a letter for this event goes to, with its kind and title. */
export function lettersFor(ev: GameEvent): Array<{ seat: SeatId; kind: PostItem["kind"]; title: string }> {
  const e = ev as unknown as E;
  const seat = e.seat as SeatId | undefined;
  const one = (s: SeatId | undefined | null, kind: PostItem["kind"], title: string) => (s ? [{ seat: s, kind, title }] : []);
  switch (e.type) {
    case "banking/statement":
      return one(seat, "statement", `Loan statement: ƒ${florins(e.dueCents)} due`);
    case "banking/hmLoan":
      return one(seat, "harbourmaster", `The Harbourmaster lends you ƒ${florins(e.cents)}`);
    case "banking/hmRollover":
      return one(seat, "harbourmaster", "The Harbourmaster rolls your debt over");
    case "banking/hmRung":
      return one(seat, "harbourmaster", `A note from the Harbourmaster: ${String(e.name ?? "")}`);
    case "bourse/tip":
    case "events/tipReceived":
      return one(seat, "tip", "A Market Tip, in confidence");
    case "banking/marginCall":
    case "bourse/marginCall":
      return one(seat, "margin", "Margin call");
    case "banking/shortfall":
      return one(seat, "notice", "You are short of cash: shortfall procedure");
    case "banking/rescueOffered":
      return one(e.target as SeatId, "notice", "A rescue offer");
    case "contracts/proposed": {
      const parties = (e.parties as SeatId[]) ?? [];
      return parties.filter((p) => p !== e.proposer).map((p) => ({ seat: p, kind: "contract" as const, title: "A contract for your signature" }));
    }
    case "contracts/obligationDue": {
      const due = e.due as { obligor?: SeatId } | undefined;
      return one(due?.obligor, "contract", "An obligation falls due");
    }
    case "contracts/suitFiled":
      return one(e.defendant as SeatId, "court", "Summons: a suit has been filed against you");
    case "core/pendingAdded": {
      const p = e.pending as { seats: SeatId[]; kind: string };
      return p.seats.map((s) => ({ seat: s, kind: "decision" as const, title: decisionTitle(p.kind) }));
    }
    case CRISIS_LETTER:
      return one(seat, "notice", String(e.title ?? "A crisis"));
    default:
      return [];
  }
}

/**
 * Rules edition 3 (MAYORALTY §4.2): a crisis card that opens for a seat off its own turn waits in its Post. The room
 * files this letter (it is not an engine event): the card's id, kind, title, ward and lot. The card itself, with its
 * answers, is drawn from the seat's view.
 */
export const CRISIS_LETTER = "politics/crisisCard";

export function crisisLetter(seat: SeatId, card: Pick<CrisisCard, "id" | "kind" | "title" | "ward" | "square">): GameEvent {
  return { type: CRISIS_LETTER, seat, card: card.id, kind: card.kind, title: card.title, ward: card.ward, square: card.square } as unknown as GameEvent;
}

function decisionTitle(kind: string): string {
  switch (kind) {
    case "buyOrDecline":
      return "Buy or decline the deed";
    case "englishAuction":
      return "An auction is open";
    case "sealedAuction":
    case "foreclosure":
    case "receivership":
    case "hmDebtSale":
      return "A sealed-bid sale: submit your bid";
    case "tender":
      return "A sealed tender: submit your bid";
    case "assessor":
      return "The Assessor calls: choose how to pay";
    default:
      return `A decision awaits: ${kind}`;
  }
}

function florins(c: unknown): string {
  return typeof c === "number" ? (c / 100).toFixed(2) : "?";
}

/**
 * Letters that need the state to address: a tender offer goes to every other holder of the
 * shares, a franchise tender to every seat, a strike to the owners of the ward's streets.
 */
export function lettersWithState(ev: GameEvent, state: GameState): Array<{ seat: SeatId; kind: PostItem["kind"]; title: string }> {
  const e = ev as unknown as E;
  const active = state.seats.filter((s) => s.status === "active").map((s) => s.id);
  switch (e.type) {
    case "bourse/tenderOffer": {
      const t = String(e.ticker ?? "");
      const holders = active.filter((s) => s !== e.bidder && (state.shares.holdings[s]?.[t] ?? 0) > 0);
      return holders.map((s) => ({ seat: s, kind: "notice" as const, title: `A tender offer for ${t} shares: ƒ${florins(e.priceCents)} a share` }));
    }
    case "politics/tenderOpened": {
      let name = String(e.utility ?? "");
      try {
        name = utilityInfo(e.utility as Parameters<typeof utilityInfo>[0]).name;
      } catch {
        /* the id stands */
      }
      return active.map((s) => ({ seat: s, kind: "notice" as const, title: `The ${name} franchise is open to tender` }));
    }
    case "events/strikeStarted": {
      const w = WARDS.find((x) => x.id === e.ward);
      if (!w) return [];
      const owners = new Set(w.streets.map((sq) => state.lots[sq]?.owner).filter((o): o is SeatId => typeof o === "string" && active.includes(o as SeatId)));
      return [...owners].map((s) => ({ seat: s, kind: "notice" as const, title: `A strike in ${w.name}` }));
    }
    case "banking/shortfall":
    case "events/infirmaryAdmitted": {
      const who = state.seats.find((x) => x.id === e.seat)?.name ?? String(e.seat);
      const title = e.type === "banking/shortfall" ? `${who} is short of cash` : `${who} is in the Infirmary`;
      return active.filter((s) => s !== e.seat).map((s) => ({ seat: s, kind: "notice" as const, title }));
    }
    case "politics/motionTabled": {
      // Rules edition 3: a Motion of No Confidence reaches every other seat's Post, to declare a stance on it there.
      if ((e.spec as { kind?: string } | undefined)?.kind !== "noConfidence") return [];
      return active.filter((s) => s !== e.sponsor).map((s) => ({ seat: s, kind: "notice" as const, title: "A Motion of No Confidence in the Mayor" }));
    }
    default:
      return [];
  }
}

/** File letters for this (already redacted per seat) event into the seat's mailbox. */
export function file(box: Mailbox, seat: SeatId, ev: GameEvent, state: GameState): void {
  for (const l of [...lettersFor(ev), ...lettersWithState(ev, state)]) {
    if (l.seat !== seat) continue;
    box.items.push({ n: box.next++, quarter: state.clock.quarter, turn: state.turn.turnNumber, kind: l.kind, title: l.title, event: ev, read: false });
  }
  if (box.items.length > POST_LIMIT) box.items.splice(0, box.items.length - POST_LIMIT);
}

export function markRead(box: Mailbox, upTo: number): number {
  let n = 0;
  for (const it of box.items) {
    if (it.n <= upTo && !it.read) {
      it.read = true;
      n++;
    }
  }
  return n;
}

export function unread(box: Mailbox): number {
  return box.items.reduce((a, it) => a + (it.read ? 0 : 1), 0);
}
