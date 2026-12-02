/**
 * The GameSource: where the screens get their truth, and the only way they change it.
 *
 * Two kinds, and the screens cannot tell them apart (PLAYABLE_PLAN §1):
 *   - LocalSource (M1): the engine and the AI rivals run in a Web Worker in this page.
 *   - RoomSource (M3): a WebSocket to packages/server; the server's `events` and `view`
 *     frames map one-to-one onto a Batch, and `action` / `ack` / `reject` onto propose().
 *
 * The shapes are the server's own (SeatView, SaveFile, the redacted events), so a
 * screen written against a LocalSource works unchanged against a room.
 *
 * THE CLIENT NEVER COMPUTES A RULE: every button is a line of `view.docket`, every
 * cost and preview comes from the engine, and every animation is driven by the
 * events of a Batch.
 */
import type { Action, DocketItem, GameConfig, GameEvent, GameState, SeatId } from "@lien/engine";
import type { RoomSettings, SaveFile, SeatView } from "@lien/server/browser";

export type { Action, DocketItem, GameConfig, GameEvent, SeatId, SaveFile, SeatView, RoomSettings };

/** Who caused a batch: a seat's action, played by its person or by the AI; or the source itself (start, load). */
export interface BatchCause {
  /** The acting seat (null for game start, a load, or a server action). */
  seat: SeatId | null;
  by: "player" | "ai" | "server";
  /** The action type (e.g. "core/roll"), or "start" / "load" for a source batch. */
  type: string;
  /** Index of the action in the game's action log (-1 for a source batch). */
  logIndex: number;
}

/**
 * One applied action: its events (already redacted for this seat) and this seat's
 * view *after* the action. The animation queue plays the events, then applies the view.
 */
export interface Batch {
  /** Increasing for the life of the source (it keeps counting across a load; see `reset`). */
  seq: number;
  events: GameEvent[];
  view: SeatView;
  cause: BatchCause;
  /**
   * True for the first batch of a new game or a loaded save: screens drop whatever
   * they hold and take this view as the whole truth (the queue applies it at once).
   */
  reset?: boolean;
}

export type ProposeResult = { ok: true } | { ok: false; code: string; message: string };

/** A save file. The server's SaveFile, plus (for solo games) the rivals' brains so the game can continue. */
export interface LocalSaveFile extends SaveFile {
  ai?: AiSeats;
  /** The game date at the save, as the engine keeps it (for the title's Continue plaque). */
  clock?: { quarterOfYear: number; year: number };
}

export type RivalId = import("@lien/ai").RivalId;
export type DifficultyId = import("@lien/ai").Difficulty["id"];
export interface AiSeatProfile {
  personality: RivalId;
  difficulty: DifficultyId;
}
/** The AI rivals of a game, by seat. Seats not listed are human. */
export type AiSeats = Partial<Record<SeatId, AiSeatProfile>>;

/** Everything needed to start a new game (see game/charter.ts for the Charter Office's version). */
export interface NewGameSpec {
  config: GameConfig;
  ai: AiSeats;
  settings: RoomSettings;
  /** A label for the save file's `room` field (solo: "SOLO"). */
  room?: string;
}

export type SourceStatus = "connecting" | "ready" | "over" | "closed" | "error";

export interface GameSource {
  readonly kind: "local" | "room";
  /** The seat this source plays for (null: spectator). */
  readonly seat: SeatId | null;
  /**
   * The newest view the source has received. The screens normally read the
   * animation queue's view instead, which lags behind until the events have played.
   */
  readonly view: SeatView | null;
  readonly status: SourceStatus;
  /** Resolves with the first view (after start or load). */
  ready(): Promise<SeatView>;
  /** Every batch, in order. Returns an unsubscribe. A late subscriber does not get old batches. */
  subscribe(fn: (batch: Batch) => void): () => void;
  /** Propose an action. Resolves once the engine has applied it (its batch arrives first) or refused it. */
  propose(action: Action): Promise<ProposeResult>;
  /**
   * A dry run: would the engine take `action` from this seat now? The engine judges it against the game's own state
   * (the worker's, or the room server's) and nothing is applied. Resolves with the same answer propose() would give,
   * or null when the source cannot say (offline, an older room server, a type the room does not check: the server
   * checks only its CHECKABLE_ACTIONS, the share orders, so a dry run reveals nothing a refusal would not).
   */
  check(action: Action): Promise<ProposeResult | null>;
  /** Mark this seat's post read up to item `upTo` (a new view follows). */
  markRead(upTo: number): Promise<void>;
  /** The game as a save file (config + action log + state hash). */
  save(): Promise<LocalSaveFile>;
  /** Replace the game with a save (replayed and hash-checked). A `reset` batch follows. Rejects if the save is bad. */
  load(save: LocalSaveFile): Promise<void>;
  /** Saves the source makes by itself (each quarter end and at game over). */
  onAutosave(fn: (save: LocalSaveFile) => void): () => void;
  /** Errors the source cannot attribute to a propose() (a stuck AI, a dropped connection). */
  onError(fn: (message: string) => void): () => void;
  close(): void;
}

/**
 * An engine message in the player's words: seat ids become names ("s2 cannot pay ƒ541.71" → "You cannot pay
 * ƒ541.71" in s2's window, "Clara cannot pay ƒ541.71" in another's), first letter up.
 */
export function namedReason(message: string, me: string | null, seats: ReadonlyArray<{ id: string; name: string }>): string {
  const out = message.replace(/\bs([0-7])\b/g, (m: string) => (m === me ? "you" : seats.find((x) => x.id === m)?.name ?? m));
  const agreed = youAgree(out);
  return agreed.charAt(0).toUpperCase() + agreed.slice(1);
}

const YOU_VERB: Record<string, string> = { has: "have", is: "are", was: "were", does: "do", needs: "need", owes: "owe", holds: "hold", wants: "want", lacks: "lack", owns: "own" };
/** An engine sentence about a seat, once its id reads "you": the verb agrees ("you is in the Debtors' Gaol" → "you are"). */
export function youAgree(text: string): string {
  return text
    // the possessive: "you's turn" → "your turn"; standing alone ("not you's", "you's and his") → "yours"
    .replace(/\b([Yy])ou['’]s\b(?!\s+(?:and|or|but|nor)\b)(?=\s+[A-Za-z])/g, (_m: string, y: string) => `${y}our`)
    .replace(/\b([Yy])ou['’]s\b/g, (_m: string, y: string) => `${y}ours`)
    .replace(/\b([Yy]ou) (has|is|was|does|needs|owes|holds|wants|lacks|owns)\b/g, (_m: string, y: string, v: string) => `${y} ${YOU_VERB[v] ?? v}`)
    // "You are on jury duty and has no desk phase": the second verb of the same sentence agrees too
    .replace(/\b([Yy]ou (?:are|have|were|do|need|owe|hold|want|lack|own)\b[^.;:]*?\band) (has|is|does|needs|owes|holds|wants)\b/g, (_m: string, head: string, v: string) => `${head} ${YOU_VERB[v] ?? v}`);
}

/** The engine's messages read "[CODE] text"; screens show only the text (the hang tag's reason). */
export function plainReason(message: string): string {
  return message.replace(/^\[[A-Z0-9_]+\]\s*/, "");
}

/**
 * The view's state, typed as the engine's GameState. It is the redacted copy: fields
 * hidden from this seat are missing or masked (view.redactions lists them), and the
 * RNG streams are gone. Read it; never feed it back to an engine.
 */
export function stateOf(view: SeatView): GameState {
  return view.state as unknown as GameState;
}
