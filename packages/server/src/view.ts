/**
 * A seat's view of the room: the redacted state, its own Docket, its own post, and
 * who the game is waiting on. Built fresh for each recipient.
 */
import type { Action, DocketItem, Engine, GameState, SeatId } from "@lien/engine";
import { answersFor, whoMustAct } from "./act";
import type { PostItem } from "./post";
import type { RoomClocks } from "./protocol";
import { docketState, redactState, sanitiseDocket, type PrivacyBook, type RedactedState } from "./redact";

export interface SeatView {
  room: string;
  /** The viewer's seat, or null for a spectator. */
  seat: SeatId | null;
  /** Number of actions applied so far (the action log's length). Increases with every action. */
  version: number;
  /** Bumped when the host loads a save (versions and event seqs restart from the save). */
  epoch: number;
  /** Index of the last engine event (for resuming). */
  eventSeq: number;
  state: RedactedState;
  /** The viewer's Docket: every line, greyed ones with `available: false` and a reason. */
  docket: DocketItem[];
  /** Seats the game is waiting on, and whether that is a decision or a turn. */
  waitingOn: SeatId[];
  waitingFor: "answer" | "turn" | "none";
  /** The actions with which the viewer can answer the decisions pending on it (empty if none). */
  answers: Action[];
  /** The viewer's post (in-tray); null for spectators. */
  post: { items: PostItem[]; unread: number } | null;
  /** Paths hidden from this view (for debugging and tests). */
  redactions: string[];
  /** The room's running clocks (auction countdowns, sealed-bid deadlines, the turn timer). Room views only; absent in solo. */
  clocks?: RoomClocks;
}

export function buildView(args: {
  room: string;
  engine: Engine;
  state: GameState;
  seat: SeatId | null;
  version: number;
  epoch: number;
  eventSeq: number;
  book: PrivacyBook;
  post: { items: PostItem[]; unread: number } | null;
}): SeatView {
  const { engine, state, seat } = args;
  const { state: red, redactions } = redactState(state, seat, args.book);
  const needs = whoMustAct(engine, state);
  let docket: DocketItem[] = [];
  if (seat !== null && state.status === "playing") {
    // Drawn from the state without other seats' secret political inputs, so no line moves with them.
    const ds = docketState(state, seat);
    try {
      docket = engine.fullDocket(ds, seat);
    } catch {
      docket = engine.docket(ds, seat);
    }
    docket = sanitiseDocket(docket);
  }
  const answers: Action[] = [];
  if (seat !== null && state.status === "playing") for (const p of state.pending) answers.push(...answersFor(engine, state, p, seat));
  return {
    room: args.room,
    seat,
    version: args.version,
    epoch: args.epoch,
    eventSeq: args.eventSeq,
    state: red,
    docket,
    waitingOn: needs.seats,
    waitingFor: needs.mode,
    answers,
    post: args.post,
    redactions,
  };
}
