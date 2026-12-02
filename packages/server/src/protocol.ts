/**
 * The wire protocol between a Lien & Ledger client and the room server.
 *
 * Every frame is one JSON object with a `t` (type) field. Clients send `ClientMsg`,
 * the server sends `ServerMsg`. Money stays in integer cents, exactly as in the
 * engine. The server is authoritative: a client only ever proposes `Action`s; the
 * engine's `apply` decides whether they happen.
 */
import type { Action, DocketItem, GameConfig, GameEvent, GameResult, SeatId } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { SeatView } from "./view";

export const PROTOCOL_VERSION = 1;

// ------------------------------------------------------------------ client → server

/** The AI package's difficulty ids (packages/ai DIFFICULTIES), easiest first. */
export type AiDifficulty = "easy" | "normal" | "hard" | "master";
export const AI_DIFFICULTIES: readonly AiDifficulty[] = ["easy", "normal", "hard", "master"];
/** The names players see for them (title.html, the sim's balance report). */
export const AI_DIFFICULTY_NAMES: Readonly<Record<AiDifficulty, string>> = { easy: "Clerk", normal: "Broker", hard: "Magnate", master: "Tycoon" };
/** A table seats 2..8 magnates in all (people in person plus AI rivals). */
export const TABLE_MIN = 2;
export const TABLE_MAX = 8;

export interface RoomSettings {
  /**
   * The host-chosen table (new rooms): `aiRivals` AI magnates (0..7) sit beside however
   * many people claim a chair, so the table at Begin is the people + exactly this many AI
   * (2..8 in all). The host changes it in the lobby with the `table` message. When set,
   * `seatCount` is not stored (the lobby's copy of the settings reports the chairs in
   * all as `seatCount`, for older clients).
   */
  aiRivals?: number;
  /** How the AI rivals play (default "normal", a Broker). Names ("Clerk".."Tycoon") are accepted too. */
  aiDifficulty?: AiDifficulty;
  /**
   * Older clients and saves: a fixed table of 2..8 chairs; chairs nobody claims are
   * played by the AI. Default 4 when `aiRivals` is not given. A host's `table` message
   * turns such a room into a host-chosen one.
   */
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
    /**
     * Rules edition 3: the "Full Exchange" (shorts, margin, the opening bell, rumours, the Bourse Commission and its
     * insider rule, seat and corporate bonds, IPOs, the takeover defences). On unless the host switches it off
     * (absent = on); games under editions 1–2 play everything whatever it says.
     */
    fullExchange: boolean;
  }>;
  /** uint32 or a string (hashed). Default: drawn by the server. */
  seed?: number | string;
  /**
   * The room's clocks, in ms (0 switches one off). They live on the server, never in
   * the engine: when one runs out the server proposes the same action a player would
   * (a pass, an empty sealed bid), or hands an idle seat to the AI.
   */
  clocks?: ClockSettings;
}

export interface ClockSettings {
  /** English auction "going, going, gone": silence before every human still in is passed. Resets on each bid. Default 10 000. */
  auction?: number;
  /** Sealed bids (property liquidation, banking sales, the Public Works tender): humans who have not bid by then bid nothing. Default 45 000. */
  sealed?: number;
  /** Gentle turn timer: a connected human who keeps the game waiting this long is played by the AI until their next action. Default 0 (off). */
  turn?: number;
  /**
   * The clerk's clock: any other answer the game waits on from a seat whose turn it is not (a decision no auction or
   * sealed-bid clock times). When it runs out the clerk enters the answer that stands for "nothing" (a pass, a
   * decline, an empty bid), or the AI answers. Default CLERK_CLOCK_MS (2 minutes). Reported in the room's settings
   * only when the host set it.
   */
  clerk?: number;
}

/** The defaults for a table of about four friends. */
export const CLOCK_DEFAULTS: Required<Omit<ClockSettings, "clerk">> = { auction: 10_000, sealed: 45_000, turn: 0 };
/** The clerk's clock, ms, when the host has not set one (MULTIPLAYER_ECONOMY §5 item 7). */
export const CLERK_CLOCK_MS = 120_000;

/** One running clock, as clients see it. `deadline` is the server's epoch ms; use `RoomClocks.now` to correct for skew. */
export interface ClockInfo {
  /** Stable id: `auction:<pendingId>`, `sealed:<pendingId>`, `clerk:<pendingId>` or `turn:<seat>`. */
  id: string;
  kind: "auction" | "sealed" | "clerk" | "turn";
  /** The pending decision it times (auction and sealed), else null. */
  pending: string | null;
  /** The engine's auction id for an English or property sealed auction, else null. */
  auction: string | null;
  /** The seats it will act for when it runs out (the humans still to answer, or the idle seat). */
  seats: SeatId[];
  /** When it runs out (server epoch ms). */
  deadline: number;
  /** Its full length, ms (for drawing a dial). */
  durationMs: number;
}

export interface RoomClocks {
  /** The server's clock when this was sent (epoch ms): `deadline - now` is the time left. */
  now: number;
  items: ClockInfo[];
}

export type ClientMsg =
  /** Open a new room. The sender becomes its host (gets the host token). */
  | { t: "create"; name: string; settings?: RoomSettings }
  /** Enter a room as a spectator (claim a seat afterwards). */
  | { t: "join"; room: string; name: string }
  /**
   * Claim an open seat (in the lobby, or an unclaimed AI seat mid-game). In a
   * host-chosen table's lobby any unclaimed chair id adds you to the people at the
   * table (the AI rivals stay as many as the host set): the `seat` answer says which
   * chair you got. Refused as TABLE_FULL when eight chairs are already set.
   */
  | { t: "claim"; seat: SeatId; name?: string }
  /** Give the seat back to the AI. */
  | { t: "leave" }
  /** Reconnect with a seat token (and optionally the last event seq you saw). */
  | { t: "resume"; room: string; token: string; since?: number }
  /**
   * Host only: deal the game. With `aiRivals` set the table is the people seated plus
   * exactly that many AI rivals (refused as TOO_FEW_CHAIRS below two in all); in an
   * older fixed-chairs room unclaimed seats become AI magnates.
   */
  | { t: "start"; hostToken: string }
  /**
   * Host only, before Begin: how many AI rivals sit at the table (0..7) and how they
   * play. Either field may be left out (unchanged). Answered with a `lobby` broadcast to
   * everyone in the room, or an `error`: NOT_HOST, ALREADY_STARTED, BAD_SETTINGS, or
   * TABLE_FULL (the people seated plus the rivals would pass eight chairs).
   */
  | { t: "table"; hostToken: string; aiRivals?: number; aiDifficulty?: AiDifficulty }
  /**
   * Propose an action. `seq` is the client's own increasing counter (duplicates are
   * acknowledged, not re-applied); `turn` is the turn number the client saw (a roll
   * or end-turn from a stale turn is refused).
   */
  | { t: "action"; action: Action; seq?: number; turn?: number }
  /**
   * Ask whether the engine would take an action now, without applying it (a dry run against the room's own state).
   * Only for an action of your own seat, and only for the Bourse orders the order ticket and slip send
   * (CHECKABLE_ACTIONS), so it reveals nothing a refusal of the same order would not. Answered with `checked`.
   */
  | { t: "check"; id: number; action: Action }
  /** Mark your post read up to and including item `upTo`. */
  | { t: "read"; upTo: number }
  /** Ask for the event log after `since` (redacted for you) and a fresh view. */
  | { t: "sync"; since?: number }
  /** Host only: get a save file (config + action log). */
  | { t: "save"; hostToken: string }
  /** Host only: replace the room's game with a save file. Seats keep their claims by index. */
  | { t: "load"; hostToken: string; save: SaveFile }
  /**
   * Connection preferences. `views: "each"` sends this socket a view after every
   * action, right behind its events (so each `events` frame pairs with the next `view`:
   * one Batch per action, as LocalSource gives). Default "coalesced": one view per tick.
   */
  | { t: "prefs"; views?: "each" | "coalesced" }
  /** "I'm back": take your seat back from the AI after the turn timer handed it over (any action does this too). */
  | { t: "back" }
  | { t: "ping"; n?: number }
  | NotaryRequest;

// ------------------------------------------------------------------ the Notary (docs/NOTARY.md §2.3)

/**
 * The Notary's requests (a seated player's deal sheet). The model writes paper: the answer goes only to the asking seat,
 * and nothing here applies an action. A drafted contract enters the game only when the player sends `contracts/propose`.
 * Limits (server/src/notary.ts): one request in flight per seat, NOTARY_LIMITS drafts and reviews per seat per game,
 * text up to 1,200 characters. A refusal comes back as `notary/refused`.
 */
export type NotaryRequest =
  /** Plain words to one contract. `counterparties`: the deal sheet's rival(s), a hint. */
  | { t: "notary/draft"; requestId: string; text: string; counterparties?: SeatId[] }
  /** Facts about a contract's terms (the sheet as it stands). `originalText`: the words it was drafted from, if any. */
  | { t: "notary/review"; requestId: string; draft: ContractDraft; originalText?: string | null }
  /** Whether the Notary desk is open: answered with `notary/status` (the key never leaves the server). */
  | { t: "notary/status"; requestId?: string };

export type NotaryDraftOutcome = "drafted" | "needs_clarification" | "inexpressible" | "rejected" | "not_configured" | "failed";
export type NotaryOpinionStatus = "opinion" | "rejected" | "not_configured" | "failed";

/** The Notary's draft (only to the asking seat). `draft` is null unless the engine accepts it at proposal. No token counts. */
export interface NotaryDraftedMsg {
  t: "notary/drafted";
  requestId: string;
  outcome: NotaryDraftOutcome;
  draft: ContractDraft | null;
  problems: string[];
  assumptions: string[];
  questions: string[];
  unsupported: string[];
  /** Engine issues that would block signing right now (cash, holdings, ownership). */
  atSigning: string[];
  /** The engine's own warnings (reviewDraft). */
  engineReview: string[];
  /** The numbers audit: a figure in the words that the contract does not carry. */
  notes: string[];
  source: "notary";
}

export interface NotaryFinding {
  /** Clause id, or null for the whole contract. */
  clause: string | null;
  code: string;
  text: string;
}

/** Facts about the terms (only to the asking seat). No verdict field: it never says whether the deal is a good one. */
export interface NotaryOpinionMsg {
  t: "notary/opinion";
  requestId: string;
  status: NotaryOpinionStatus;
  summary: string;
  findings: NotaryFinding[];
  /** The engine's own notes, shown first. */
  engine: string[];
  problems: string[];
  source: "counsel";
}

export type NotaryRefusalCode = "BUSY" | "LIMIT" | "TOO_LONG" | "NOT_SEATED" | "NOT_STARTED" | "BAD_REQUEST" | "OFF";

/** A Notary request the server did not take (a plain fact, in words). */
export interface NotaryRefusedMsg {
  t: "notary/refused";
  requestId: string;
  kind: "draft" | "review";
  code: NotaryRefusalCode;
  message: string;
}

export interface NotaryStatusMsg {
  t: "notary/status";
  requestId: string | null;
  /** "byok": the key is in this Mac's Keychain; "hosted": the server's environment; "off": none. */
  mode: "hosted" | "byok" | "off";
  model: string;
}

export type NotaryReply = NotaryDraftedMsg | NotaryOpinionMsg | NotaryRefusedMsg | NotaryStatusMsg;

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
  /** True while the turn timer has handed this seat to the AI (its player is connected but idle). */
  idle?: boolean;
  /** An AI chair's personality id (packages/ai RIVAL_IDS), when the AI package is loaded. */
  personality?: string;  /** True once the seat is out of the game (bankrupt): nobody can take the chair. */
  bankrupt?: boolean;
}

/** The table as it stands: who sits, and what the host may still change (facts, from the server). */
export interface TableInfo {
  /** "rivals": the host chooses the AI count (people join beside them); "fixed": an older room of fixed chairs. */
  mode: "rivals" | "fixed";
  /** Chairs claimed by people. */
  humans: number;
  /** Chairs the AI plays (or will play at Begin). */
  aiRivals: number;
  aiDifficulty: AiDifficulty;
  /** Chairs in all. */
  chairs: number;
  /** How many more people can sit down (before Begin; after it, the AI chairs open to claim). */
  open: number;
  min: number;
  max: number;
  /** Before Begin: whether Begin would be accepted now, and if not, why (the server's words). */
  canBegin: boolean;
  beginRefusal: string | null;
}

export interface LobbyInfo {
  room: string;
  started: boolean;
  over: boolean;
  /**
   * In a host-chosen table's lobby: the people first (s0.. in the order they sat; when one
   * stands up the later ones move up a chair and are sent a fresh `seat` frame with the
   * same token), then the AI rivals' chairs.
   */
  seats: SeatInfo[];
  settings: RoomSettings;
  /** The table (this server always sends it; a server from before the host-chosen table did not). */
  table?: TableInfo;
}

export type ServerMsg =
  | { t: "welcome"; protocol: number; server: string }
  | { t: "created"; room: string; hostToken: string; lobby: LobbyInfo }
  | { t: "joined"; room: string; lobby: LobbyInfo }
  /**
   * Your seat. `lastSeq` is the highest action `seq` the server has seen from it (continue
   * numbering above it after a reload). Also sent unasked, with the same token, when a
   * host-chosen lobby moves you to another chair (someone before you stood up).
   */
  | { t: "seat"; room: string; seat: SeatId; token: string; lastSeq?: number }
  | { t: "lobby"; lobby: LobbyInfo }
  | { t: "started"; room: string }
  /** A batch of engine events, already redacted for the recipient. `seq` is the last event's index. */
  | { t: "events"; from: number; seq: number; events: GameEvent[]; cause: ActionCause | null }
  /** The recipient's view of the game (redacted state + own Docket + own post). */
  | { t: "view"; view: SeatView }
  | { t: "ack"; seq: number | null; logIndex: number; duplicate?: boolean }
  | { t: "reject"; seq: number | null; code: string; message: string; version: number }
  /** The answer to `check`: the engine would take it (`ok`), or its refusal (code and words), at room `version`. */
  | { t: "checked"; id: number; ok: true; version: number }
  | { t: "checked"; id: number; ok: false; code: string; message: string; version: number }
  | { t: "saved"; save: SaveFile }
  /** The host loaded a save: drop your view and event log; the next view starts the new epoch. */
  | { t: "loaded"; room: string; epoch: number; eventSeq: number }
  | { t: "gameOver"; result: GameResult }
  /** The room's running clocks changed (also carried in every view as `view.clocks`). */
  | { t: "clocks"; clocks: RoomClocks }
  | { t: "error"; code: string; message: string }
  | { t: "pong"; n: number | null }
  /** The Notary's answers: only ever to the seat that asked. */
  | NotaryReply;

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
  /** "server": a room clock ran out and the server made the move a player would (a pass, an empty sealed bid). */
  by: "player" | "ai" | "server";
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

/** The action types a seat may `check` (dry-run): the share orders whose refusals concern only its own cash and holdings. */
export const CHECKABLE_ACTIONS: readonly string[] = ["bourse/buy", "bourse/sell"];

export type { DocketItem, SeatView };
