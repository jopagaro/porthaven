/**
 * From the Charter Office to a new game.
 *
 * title.html's `charterTerms()` (window.__title.charterTerms) describes the game the
 * player chose; its Begin button also writes those terms, with the name, ink, seed
 * and house rules, to localStorage "ll.save" (see CharterHandoff). This module turns
 * them into the engine's GameConfig (through the engine's own makeConfig) plus the
 * rivals' brains. It decides no rule: purse, backgrounds and vices are the engine's.
 */
import { makeConfig, type BackgroundId, type ConfigInput, type GameConfig, type InstantVictory, type SeatId } from "@lien/engine";
import type { RoomSettings } from "@lien/server/browser";
import type { AiSeats, DifficultyId, NewGameSpec, RivalId } from "../source/types";

/** What title.html's charterTerms() returns. */
export interface CharterTerms {
  mode: "solo" | "friends";
  /** The purse the Gazette quotes, in whole florins (display only: the engine pays the purse). */
  startCash?: number;
  /** Seats at the table, the player's included (2..8). */
  seats: number;
  host?: { room: string } | null;
  mortgageRule: "classic" | "modern";
  /** Chairs 2..seats: each an AI rival (by display name and difficulty name) or a friend. */
  chairs: Array<{ chair: number; kind: "ai"; rival: string; difficulty: string } | { chair: number; kind: "friend" }>;
  /** Solo background id as title.html names it ("old", "self", "banker", ...), or null. */
  bg: string | null;
  perks: string[];
  vices: string[];
  victory: { lastStanding: boolean; mayor: boolean; monopolist: boolean };
}

/** What title.html's Begin button stores under "ll.save": the terms plus the rest of the charter. */
export interface CharterHandoff extends CharterTerms {
  /** The magnate's name. */
  name?: string;
  /** Index into title.html's INKS. */
  ink?: number;
  /** The survey seed (a number in a string, as the Gazette prints it). */
  seed?: string | number;
  /** House rules: the Harbourmaster, bribery, Classic mortgages, the Clean City preset, the Full Exchange (on unless false). */
  rules?: { harbour?: boolean; bribery?: boolean; mortgage?: boolean; clean?: boolean; fullExchange?: boolean };
}

/** title.html's background ids → the engine's. */
export const BACKGROUND_IDS: Readonly<Record<string, BackgroundId>> = {
  old: "oldMoney",
  self: "selfMade",
  banker: "exBanker",
  union: "unionMan",
  barrister: "barrister",
  spec: "speculator",
  party: "partyMan",
  rat: "harbourRat",
};

/** title.html's difficulty names → the AI package's. */
export const DIFFICULTY_IDS: Readonly<Record<string, DifficultyId>> = {
  Clerk: "easy",
  Broker: "normal",
  Magnate: "hard",
  Tycoon: "master",
};

/** The seven rivals in title.html's order, with the names it shows. */
export const RIVAL_NAMES: ReadonlyArray<{ id: RivalId; name: string }> = [
  { id: "ashgrove", name: "Baron Ashgrove" },
  { id: "vell", name: "Mrs. Vell" },
  { id: "corran", name: "“Lucky” Corran" },
  { id: "brask", name: "Councillor Brask" },
  { id: "hollis", name: "The Hollis Trust" },
  { id: "sol", name: "Dmitri Sol" },
  { id: "marchetti", name: "Widow Marchetti" },
];

/** title.html's INKS, in order (hex). */
export const INK_HEX: readonly string[] = ["#a3271f", "#2a3f6b", "#2f4f3a", "#c09a3c", "#7a3c4a", "#3c6b6b", "#5a4a7a", "#2b2a26"];

/** A rival by the name title.html shows (or by id). */
export function rivalIdOf(name: string): RivalId | null {
  const n = name.toLowerCase();
  for (const r of RIVAL_NAMES) if (r.id === n || r.name.toLowerCase() === n) return r.id;
  for (const r of RIVAL_NAMES) if (n.includes(r.id)) return r.id;
  return null;
}

export interface CharterOptions {
  /** A seed when the charter has none (uint32). */
  fallbackSeed?: number;
}

/**
 * The charter's terms → a new game: the engine config (human seat s0 with the chosen
 * background, the rivals with their personalities, the instant victories, the
 * mortgage rule and the house rules, the seed), the rivals' brains, and the room
 * settings recorded in the save file.
 *
 * Friends' chairs become human seats (a hot-seat table in M1; the LAN lobby takes
 * them over in M3). Perks have no engine rule yet and are not passed on.
 */
export function configFromCharter(terms: CharterHandoff, opts: CharterOptions = {}): NewGameSpec {
  const seatCount = clampInt(terms.seats, 2, 8, 4);
  const solo = terms.mode !== "friends";
  const rules = terms.rules ?? {};
  const clean = !!rules.clean;
  const ruleToggles: NonNullable<RoomSettings["rules"]> = {
    harbourmaster: clean ? false : rules.harbour ?? true,
    bribery: clean ? false : rules.bribery ?? true,
    mortgageRule: terms.mortgageRule === "classic" ? "classic" : "modern",
    // the Full Exchange is on unless the charter switched it off; only "off" is written, so a game with it on keeps
    // the config (and the hashes) it always had. Editions 1–2 ignore it.
    ...(rules.fullExchange === false ? { fullExchange: false } : {}),
  };
  const instantVictories: InstantVictory[] = [];
  if (terms.victory?.mayor) instantVictories.push("mayor");
  if (terms.victory?.monopolist) instantVictories.push("monopolist");

  const inkIdx = typeof terms.ink === "number" && terms.ink >= 0 && terms.ink < INK_HEX.length ? terms.ink : 0;
  const rivalInks = INK_HEX.filter((_, i) => i !== inkIdx);
  const ai: AiSeats = {};
  const usedRivals = new Set<RivalId>();
  const seats: NonNullable<ConfigInput["seats"]> = [];
  seats.push({
    kind: "human",
    name: (terms.name ?? "").trim() || "A. Magnate",
    ink: INK_HEX[inkIdx]!,
    background: solo && terms.bg ? BACKGROUND_IDS[terms.bg] ?? null : null,
    personality: null,
    vices: solo && !clean ? [...(terms.vices ?? [])] : [],
  });
  for (let k = 1; k < seatCount; k++) {
    const chair = terms.chairs?.find((c) => c.chair === k + 1) ?? terms.chairs?.[k - 1];
    const ink = rivalInks[(k - 1) % rivalInks.length]!;
    if (chair && chair.kind === "friend") {
      seats.push({ kind: "human", name: `Friend ${k}`, ink, background: null, personality: null, vices: [] });
      continue;
    }
    let id = chair && chair.kind === "ai" ? rivalIdOf(chair.rival) : null;
    if (!id || usedRivals.has(id)) id = RIVAL_NAMES.find((r) => !usedRivals.has(r.id))?.id ?? RIVAL_NAMES[(k - 1) % RIVAL_NAMES.length]!.id;
    usedRivals.add(id);
    const difficulty = chair && chair.kind === "ai" ? DIFFICULTY_IDS[chair.difficulty] ?? "normal" : "normal";
    const name = RIVAL_NAMES.find((r) => r.id === id)!.name;
    seats.push({ kind: "ai", name, ink, background: null, personality: id, vices: [] });
    ai[`s${k}` as SeatId] = { personality: id, difficulty };
  }

  const seed = seedOf(terms.seed, opts.fallbackSeed);
  const settings: RoomSettings = { seatCount, instantVictories, rules: ruleToggles, seed };
  const config: GameConfig = makeConfig({ seatCount, seats, instantVictories, rules: ruleToggles, seed });
  return { config, ai, settings, room: solo ? "SOLO" : "HOTSEAT" };
}

/** "12345" → 12345; any other text is hashed by the engine; nothing → the fallback (or 1). */
function seedOf(seed: string | number | undefined, fallback: number | undefined): number | string {
  if (typeof seed === "number" && Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff) return seed;
  if (typeof seed === "string") {
    const t = seed.trim();
    if (/^\d{1,10}$/.test(t) && Number(t) <= 0xffffffff) return Number(t);
    if (t) return t.slice(0, 64);
  }
  return fallback !== undefined ? fallback >>> 0 : 1;
}

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

/** A random uint32 seed, from the page (never inside the engine). */
export function randomSeed(): number {
  const a = new Uint32Array(1);
  globalThis.crypto.getRandomValues(a);
  return a[0]!;
}
