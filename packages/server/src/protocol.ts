/**
 * The wire protocol between a Lien & Ledger client and the room server.
 *
 * Every frame is one JSON object with a `t` (type) field. Clients send `ClientMsg`,
 * the server sends `ServerMsg`. Money stays in integer cents, exactly as in the
 * engine. The server is authoritative: a client only ever proposes `Action`s; the
 * engine's `apply` decides whether they happen.
 */
import type { Action, DocketItem, GameConfig, GameEvent, GameResult, SeatId } from "@lien/engine";
import type { SeatView } from "./view";

export const PROTOCOL_VERSION = 1;

// ------------------------------------------------------------------ client → server

export interface RoomSettings {
  /** 2..8 seats in all; seats nobody claims are played by the AI. Default 4. */
  seatCount?: number;
  /**
   * Optional instant victories the host switches on (GAME_DESIGN §16.2). There is no
   * game length: otherwise the game runs until one solvent magnate is left.
   */
  instantVictories?: Array<"mayor" | "monopolist">;
  rules?: Partial<{
    harbourmaster: boolean;
    bribery: boolean;
    mortgageRule: "classic" | "modern";
    comeback: boolean;
    secretObjectives: boolean;
  }>;
  /** uint32 or a string (hashed). Default: drawn by the server. */
  seed?: number | string;
}

export type ClientMsg =
  /** Open a new room. The sender becomes its host (gets the host token). */
  | { t: "create"; name: string; settings?: RoomSettings }
  /** Enter a room as a spectator (claim a seat afterwards). */
  | { t: "join"; room: string; name: string }
  /** Claim an open seat (in the lobby, or an unclaimed AI seat mid-game). */
  | { t: "claim"; seat: SeatId; name?: string }
  /** Give the seat back to the AI. */
  | { t: "leave" }
  /** Reconnect with a seat token (and optionally the last event seq you saw). */
  | { t: "resume"; room: string; token: string; since?: number }
  /** Host only: deal the game. Unclaimed seats become AI magnates. */
  | { t: "start"; hostToken: string }
  /**
   * Propose an action. `seq` is the client's own increasing counter (duplicates are
   * acknowledged, not re-applied); `turn` is the turn number the client saw (a roll
   * or end-turn from a stale turn is refused).
   */
  | { t: "action"; action: Action; seq?: number; turn?: number }
  /** Mark your post read up to and including item `upTo`. */
  | { t: "read"; upTo: number }
  /** Ask for the event log after `since` (redacted for you) and a fresh view. */
  | { t: "sync"; since?: number }
  /** Host only: get a save file (config + action log). */
  | { t: "save"; hostToken: string }
  /** Host only: replace the room's game with a save file. Seats keep their claims by index. */
  | { t: "load"; hostToken: string; save: SaveFile }
  | { t: "ping"; n?: number };

// ------------------------------------------------------------------ server → client

export interface SeatInfo {
  seat: SeatId;
  name: string;
  /** "human" once a player has claimed the seat, else "ai". */
  kind: "human" | "ai";
  claimed: boolean;
  connected: boolean;
  /** Who is playing the seat right now ("ai" while its player is away). */
  controller: "player" | "ai";
}

export interface LobbyInfo {
  room: string;
  started: boolean;
  over: boolean;
  seats: SeatInfo[];
  settings: RoomSettings;
}

export type ServerMsg =
  | { t: "welcome"; protocol: number; server: string }
  | { t: "created"; room: string; hostToken: string; lobby: LobbyInfo }
  | { t: "joined"; room: string; lobby: LobbyInfo }
  | { t: "seat"; room: string; seat: SeatId; token: string }
  | { t: "lobby"; lobby: LobbyInfo }
  | { t: "started"; room: string }
  /** A batch of engine events, already redacted for the recipient. `seq` is the last event's index. */
  | { t: "events"; from: number; seq: number; events: GameEvent[]; cause: ActionCause | null }
  /** The recipient's view of the game (redacted state + own Docket + own post). */
  | { t: "view"; view: SeatView }
  | { t: "ack"; seq: number | null; logIndex: number; duplicate?: boolean }
  | { t: "reject"; seq: number | null; code: string; message: string; version: number }
  | { t: "saved"; save: SaveFile }
  /** The host loaded a save: drop your view and event log; the next view starts the new epoch. */
  | { t: "loaded"; room: string; epoch: number; eventSeq: number }
  | { t: "gameOver"; result: GameResult }
  | { t: "error"; code: string; message: string }
  | { t: "pong"; n: number | null };

/** What caused a batch of events: an action by a seat, played by a person or by the AI. */
export interface ActionCause {
  seat: SeatId | null;
  type: string;
  by: "player" | "ai" | "server";
  logIndex: number;
}

// ------------------------------------------------------------------ the log and saves

export interface LogEntry {
  /** 0-based index in the room's action log. */
  i: number;
  action: Action;
  by: "player" | "ai";
  /** Turn number and quarter when the action was applied (for humans reading a save). */
  turn: number;
  quarter: number;
}

export interface SaveFile {
  format: "lien-ledger-save";
  version: 1;
  room: string;
  /** ISO time the host saved (informational only; never read by the engine). */
  savedAt: string;
  /** The full engine GameConfig (seed included): config + actions replay the game exactly. */
  config: GameConfig;
  settings: RoomSettings;
  seats: Array<{ seat: SeatId; name: string; claimed: boolean }>;
  actions: LogEntry[];
  /** FNV-1a of the final state's JSON, checked on load. */
  stateHash: number;
  turn: number;
  quarter: number;
}

export type { DocketItem, SeatView };
