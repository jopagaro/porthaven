/**
 * The multiplayer screens' pure half: what the lobby and the in-game room plate show,
 * read from the room server's LobbyInfo, RoomSettings and RoomClocks. Display only:
 * no rule is computed here (who may claim a chair is the server's call; a claim the
 * server refuses comes back with its own words).
 */
import { BOARD, CURRENT_EDITION, EDITION_MAYORALTY, type SeatId } from "@lien/engine";
import { AI_DIFFICULTIES, AI_DIFFICULTY_NAMES, TABLE_MAX, TABLE_MIN, type AiDifficulty, type ClockInfo, type LobbyInfo, type RoomClocks, type RoomSettings, type SeatInfo, type TableInfo } from "@lien/server/browser";

export const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X"];
/** Chair I, II, ... by seat index (s0 is Chair I). */
export const chairOf = (index: number) => ROMAN[index] ?? String(index + 1);

// ------------------------------------------------------------------ codes and addresses

/** A typed room code → the server's form (four letters, upper case), or null while incomplete. */
export function normaliseCode(input: string): string | null {
  const c = input.toUpperCase().replace(/[^A-Z]/g, "");
  return c.length === 4 ? c : null;
}

/** Keep only what a code may hold (letters), upper case, at most four. */
export function codeChars(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
}

/** ws://h:p/ws → http://h:p (the same server's HTTP side: /api/rooms, /join/<CODE>). */
export function httpBaseFromWs(ws: string): string {
  try {
    const u = new URL(ws);
    u.protocol = u.protocol === "wss:" ? "https:" : "http:";
    u.pathname = "";
    u.search = "";
    u.hash = "";
    return u.toString().replace(/\/$/, "");
  } catch {
    return "";
  }
}

/** A friend's direct link from a server base URL (http://192.168.1.20:4560/) and the code. */
export function joinLink(base: string, code: string): string {
  return `${base.replace(/\/$/, "")}/join/${code}`;
}

/** "http://192.168.1.20:4560/join/QPLM" → "192.168.1.20:4560/join/QPLM" (what to read out). */
export function bareLink(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/\/$/, "");
}

/** Loopback addresses are no use to a friend. */
export function isLoopback(url: string): boolean {
  return /^(https?|wss?):\/\/(localhost|127\.|\[::1\])/i.test(url);
}

// ------------------------------------------------------------------ chairs

export type ChairState =
  | "you" //        the viewer's own chair
  | "player" //     a friend, connected and playing
  | "away" //       a friend's chair, no connection (the server keeps it for them)
  | "held" //       a friend's chair the AI is playing (away past the takeover, or idle on the turn clock)
  | "open" //       nobody has claimed it (an AI rival plays it once the game begins)
  | "rival" //      an AI rival the host seated (a host-chosen table, before Begin)
  | "ai" //         an AI rival's chair in a game under way (open to claim)
  | "bankrupt"; //  out of the game

export interface ChairRow {
  seat: SeatId;
  index: number;
  chair: string;
  name: string;
  state: ChairState;
  /** The words under the name (facts: who plays the chair, whether they are connected). */
  status: string;
  /** Switchboard lamp: green = a person playing now, amber = held for a person, off = AI or open. */
  lamp: "green" | "amber" | "off";
  host: boolean;
  /** The viewer holds no chair and this one is unclaimed: the "Take this chair" key shows. */
  claimable: boolean;
}

export interface ChairContext {
  mySeat: SeatId | null;
  /** Seats the game state lists as bankrupt (from the view; empty before the game). */
  bankrupt?: ReadonlySet<string>;
  /** The game's names for the seats (from the view's state), which win over the lobby's once play begins. */
  names?: ReadonlyMap<string, string>;
  /** Which seat is the host's (the creator claims s0). */
  hostSeat?: SeatId | null;
}

export function chairRows(lobby: LobbyInfo, cx: ChairContext): ChairRow[] {
  return lobby.seats.map((s, index) => chairRow(s, index, lobby, cx));
}

function chairRow(s: SeatInfo, index: number, lobby: LobbyInfo, cx: ChairContext): ChairRow {
  const rivals = lobby.table?.mode === "rivals" && !lobby.started;
  const mine = cx.mySeat !== null && s.seat === cx.mySeat;
  const bankrupt = (cx.bankrupt?.has(s.seat) ?? false) || s.bankrupt === true;
  const gameName = cx.names?.get(s.seat);
  const host = (cx.hostSeat ?? null) === s.seat && s.claimed;
  let state: ChairState;
  let status: string;
  if (bankrupt) {
    state = "bankrupt";
    status = "Bankrupt";
  } else if (mine) {
    state = s.controller === "ai" ? "held" : "you";
    status = s.controller === "ai" ? (s.idle ? "You · the AI is playing your turns" : "You · the AI is playing for you") : "You";
  } else if (s.claimed) {
    if (s.controller === "ai") {
      state = "held";
      status = s.idle ? "In person · idle, the AI is playing" : "Away · the AI is playing the chair";
    } else if (s.connected) {
      state = "player";
      status = "In person · connected";
    } else {
      state = "away";
      status = "In person · connection lost";
    }
  } else if (lobby.started) {
    state = "ai";
    status = "AI rival";
  } else if (rivals) {
    state = "rival";
    status = `AI rival · ${difficultyName(lobby.table!.aiDifficulty)}`;
  } else {
    state = "open";
    status = "Open · an AI rival if nobody sits";
  }
  if (host && state !== "bankrupt") status += " · host";
  const name = state === "open" ? "Open chair" : gameName ?? s.name;
  const lamp: ChairRow["lamp"] = state === "you" || state === "player" ? "green" : state === "away" || state === "held" ? "amber" : "off";
  const claimable = cx.mySeat === null && !s.claimed && !bankrupt && !lobby.over && !rivals;
  return { seat: s.seat, index, chair: chairOf(index), name, state, status, lamp, host, claimable };
}

// ------------------------------------------------------------------ the host-chosen table

export const difficultyName = (d: AiDifficulty | undefined) => AI_DIFFICULTY_NAMES[d ?? "normal"] ?? "Broker";

/** The difficulties in order, with the names players see (Clerk, Broker, Magnate, Tycoon). */
export const DIFFICULTY_CHOICES: ReadonlyArray<{ id: AiDifficulty; name: string }> = AI_DIFFICULTIES.map((id) => ({ id, name: AI_DIFFICULTY_NAMES[id] }));

/** The lobby's table: the server's, or (an older server) read off the seats as fixed chairs. */
export function tableOf(lobby: LobbyInfo): TableInfo {
  if (lobby.table) return lobby.table;
  const humans = lobby.seats.filter((s) => s.claimed).length;
  const chairs = lobby.seats.length;
  return {
    mode: "fixed",
    humans,
    aiRivals: chairs - humans,
    aiDifficulty: lobby.settings.aiDifficulty ?? "normal",
    chairs,
    open: lobby.started ? 0 : chairs - humans,
    min: TABLE_MIN,
    max: TABLE_MAX,
    canBegin: !lobby.started,
    beginRefusal: null,
  };
}

export interface TableControl {
  /** The host may change the table now (before Begin). */
  editable: boolean;
  aiRivals: number;
  difficulty: AiDifficulty;
  difficultyName: string;
  /** The stepper's limits: 0, and as many as fit beside the people seated. */
  canLess: boolean;
  canMore: boolean;
  /** "3 AI rivals · Broker" (facts, for joiners). */
  line: string;
}

/** The AI rivals control on the seating board: the host's (editable) or a joiner's (read-only). */
export function tableControl(lobby: LobbyInfo, isHost: boolean): TableControl {
  const t = tableOf(lobby);
  const editable = isHost && !lobby.started;
  const n = t.aiRivals;
  return {
    editable,
    aiRivals: n,
    difficulty: t.aiDifficulty,
    difficultyName: difficultyName(t.aiDifficulty),
    canLess: editable && n > 0,
    canMore: editable && t.humans + n < t.max,
    line: n === 0 ? "No AI rivals" : `${n} AI ${n === 1 ? "rival" : "rivals"} · ${difficultyName(t.aiDifficulty)}`,
  };
}

/** A host-chosen lobby's free chair, for a window without one ("Take a chair"); null when none is open. */
export function openChair(lobby: LobbyInfo, mySeat: SeatId | null): { seat: SeatId; status: string } | null {
  const t = tableOf(lobby);
  if (t.mode !== "rivals" || lobby.started || lobby.over || mySeat !== null || t.open <= 0) return null;
  const ids = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"] as SeatId[];
  const seat = ids.find((id) => !lobby.seats.some((s) => s.seat === id));
  if (!seat) return null;
  return { seat, status: `${t.open} more ${t.open === 1 ? "person" : "people"} can sit` };
}

/** "3 of 4 chairs taken" (pre-game), counted from the lobby; a host-chosen table: "2 in person · 3 AI rivals". */
export function takenLine(lobby: LobbyInfo): string {
  if (lobby.table?.mode === "rivals") {
    const t = lobby.table;
    return `${t.humans} in person · ${t.aiRivals} AI ${t.aiRivals === 1 ? "rival" : "rivals"}`;
  }
  const n = lobby.seats.length;
  const taken = lobby.seats.filter((s) => s.claimed).length;
  return `${taken} of ${n} ${n === 1 ? "chair" : "chairs"} taken`;
}

/** What pressing Begin does, as a fact: who plays the open chairs. */
export function beginEffect(lobby: LobbyInfo): string {
  if (lobby.table?.mode === "rivals") {
    const t = lobby.table;
    if (!t.canBegin && t.beginRefusal) return t.beginRefusal;
    const ai = t.aiRivals === 0 ? "no AI rivals" : `${t.aiRivals} AI ${t.aiRivals === 1 ? "rival" : "rivals"} at ${difficultyName(t.aiDifficulty)}`;
    return `Begin deals ${t.chairs} chairs: ${t.humans} in person and ${ai}.`;
  }
  const open = lobby.seats.filter((s) => !s.claimed).length;
  if (open === 0) return "Every chair is taken.";
  return `Begin deals ${open === 1 ? "the open chair" : `the ${open} open chairs`} to ${open === 1 ? "an AI rival" : "AI rivals"}.`;
}

// ------------------------------------------------------------------ the terms (settings as facts)

/** Rules edition 3's two wins (docs/MAYORALTY.md §2.1), as the lobby states them. */
export const WIN_LINE = "Become Mayor of Porthaven, or be the last solvent magnate.";

/**
 * The room's terms as facts. `rulesEdition` is the game's rules edition when it is known (a game under way or a loaded
 * save); a room not yet dealt is dealt under the current one. From edition 3 there are exactly two wins and no levers
 * for them, so the room's `instantVictories` are not shown; an older game shows the instant victories it was dealt.
 */
export function termsLines(settings: RoomSettings, table?: TableInfo, rulesEdition: number = CURRENT_EDITION): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  if (table?.mode === "rivals") {
    out.push(["Chairs", `${table.chairs} (${table.humans} in person)`]);
    out.push(["AI rivals", table.aiRivals === 0 ? "None" : `${table.aiRivals} · ${difficultyName(table.aiDifficulty)}`]);
  } else out.push(["Chairs", String(settings.seatCount ?? 4)]);
  out.push(["Purse", "ƒ2,000 each, nothing else"]);
  if (rulesEdition >= EDITION_MAYORALTY) out.push(["Win", WIN_LINE]);
  else {
    const iv = settings.instantVictories ?? [];
    out.push(["Victory", iv.length ? `Last standing, or ${iv.map((v) => (v === "mayor" ? "Mayor" : "Monopolist")).join(" or ")}` : "Last magnate standing"]);
  }
  const r = settings.rules ?? {};
  const rules: string[] = [];
  if (r.harbourmaster !== undefined) rules.push(`Harbourmaster ${r.harbourmaster ? "on" : "off"}`);
  if (r.bribery !== undefined) rules.push(`Bribery ${r.bribery ? "on" : "off"}`);
  if (r.mortgageRule) rules.push(`${r.mortgageRule === "classic" ? "Classic" : "Modern"} mortgages`);
  if (r.fullExchange !== undefined) rules.push(r.fullExchange === false ? "Full Exchange off" : "Full Exchange on");
  if (rules.length) out.push(["House rules", rules.join(" · ")]);
  const c = settings.clocks;
  if (c) {
    const s = (ms: number | undefined) => (ms ? `${Math.round(ms / 1000)} s` : "off");
    out.push(["Clocks", `Auction ${s(c.auction)} · Sealed bids ${s(c.sealed)} · Turn ${s(c.turn)}`]);
  }
  return out;
}

// ------------------------------------------------------------------ clocks

/** 7400 → "0:08" (rounded up: the clock reads 0:00 only when it has run out). */
export function fmtClock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export interface ClockRow {
  id: string;
  kind: ClockInfo["kind"];
  /** "English auction · Harbour Row". */
  title: string;
  /** What happens at 0:00, as the server will do it: "At 0:00 a pass is entered for You, Basil." */
  effect: string;
  /** Whether the viewer is among the seats it acts for. */
  mine: boolean;
  deadline: number;
  durationMs: number;
}

interface PendingLike {
  id: string;
  kind: string;
  data?: Record<string, unknown>;
}

/** The square a pending decision is about (an auction's lot), if it names one. */
function lotOf(p: PendingLike | undefined): string | null {
  const d = p?.data ?? {};
  const subj = d["subject"] as { square?: unknown } | undefined;
  const sq = typeof d["square"] === "number" ? (d["square"] as number) : typeof subj?.square === "number" ? subj.square : null;
  if (sq === null) return null;
  return BOARD[sq]?.name?.replace(/'/g, "’") ?? null;
}

const SEALED_TITLE: Record<string, string> = {
  sealedAuction: "Sealed bids",
  tender: "Public Works tender",
  foreclosure: "Foreclosure sale",
  receivership: "Receivership sale",
  hmDebtSale: "Debt sale",
};

export function clockRows(
  clocks: RoomClocks,
  cx: { mySeat: SeatId | null; nameOf: (seat: string) => string; pending?: readonly PendingLike[] },
): ClockRow[] {
  // "you", "you and Dmitri", "you, Basil and Dmitri" (a bare comma read as "for you, Dmitri")
  const who = (seats: string[]) => {
    const mine = seats.filter((s) => s === cx.mySeat);
    const n = [...mine, ...seats.filter((s) => s !== cx.mySeat)].map((s) => (s === cx.mySeat ? "you" : cx.nameOf(s)));
    return n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n[n.length - 1]}`;
  };
  const Who = (seats: string[]) => who(seats).replace(/^you\b/, "You");
  return clocks.items.map((c) => {
    const p = cx.pending?.find((x) => x.id === c.pending);
    const lot = lotOf(p);
    let title: string;
    let effect: string;
    if (c.kind === "auction") {
      title = `English auction${lot ? ` · ${lot}` : ""}`;
      effect = c.seats.length ? `At 0:00 a pass is entered for ${who(c.seats)}.` : "At 0:00 the lot is knocked down.";
    } else if (c.kind === "sealed") {
      title = `${SEALED_TITLE[p?.kind ?? ""] ?? "Sealed bids"}${lot ? ` · ${lot}` : ""}`;
      effect = c.seats.length ? `At 0:00 an empty bid is sealed for ${who(c.seats)}.` : "At 0:00 the bids are opened.";
    } else {
      title = `Turn clock · ${Who(c.seats) || "—"}`;
      effect = `At 0:00 the AI plays for ${who(c.seats)} until ${cx.mySeat !== null && c.seats.includes(cx.mySeat) ? "you act" : "they act"} again.`;
    }
    return {
      id: c.id,
      kind: c.kind,
      title,
      effect,
      mine: cx.mySeat !== null && c.seats.includes(cx.mySeat),
      deadline: c.deadline,
      durationMs: c.durationMs,
    };
  });
}

// ------------------------------------------------------------------ connection

export type ConnectionLike = "connecting" | "online" | "reconnecting" | "offline";

/** The banner's words for a connection state (null: no banner). */
export function connectionBanner(c: ConnectionLike, closed: boolean): { title: string; line: string } | null {
  if (c === "online") return null;
  if (c === "reconnecting" || c === "connecting")
    return { title: "Reconnecting to the table…", line: "The line to the room dropped. Your chair is kept for you; this window rejoins by itself." };
  return closed ? { title: "The table is closed", line: "This window is no longer connected to the room." } : { title: "Offline", line: "The room server cannot be reached." };
}
