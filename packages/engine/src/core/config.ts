/**
 * Game configuration, starting conditions and the Quarter Clock (GAME_DESIGN §3.1–3.2, §16).
 */
import { hashString } from "../math/rng";
import type { Cents } from "../math/money";
import { fail } from "./errors";
import type { BackgroundId, GameConfig, InstantVictory, RuleToggles, SeatConfig, SeatId, Ticker } from "./types";
import { INSTANT_VICTORIES, SEAT_IDS } from "./types";
import { mayoralty } from "./edition";

export const MIN_SEATS = 2;
export const MAX_SEATS = 8;
/** A quarter is about 16 rolls whatever the seat count. */
export const ROLLS_PER_QUARTER = 16;
/** Everyone starts with ƒ2,000 and nothing else (§3.2). */
export const STARTING_CASH: Cents = 200_000;
/** Solo games only: a background may change the purse (§16.3). */
export const BACKGROUND_STARTING_CASH_BONUS: Partial<Record<BackgroundId, Cents>> = { oldMoney: 100_000 };

/*
 * There is no game length and no time limit (GAME_DESIGN §16.1): a game is played
 * until one solvent magnate is left, or until an enabled instant victory fires.
 * Nothing is time-locked either (§3.2): every system is open from the first turn.
 */

/** The eight companies listed at the start (GAME_DESIGN §5.1). The bourse module owns their behaviour. */
export interface ListedCompany {
  ticker: Ticker;
  name: string;
  shares: number;
  listingPrice: Cents;
}
export const LISTED_COMPANIES: readonly ListedCompany[] = [
  { ticker: "PTC", name: "Porthaven Tramways Co.", shares: 500, listingPrice: 5000 },
  { ticker: "PWW", name: "Porthaven Waterworks", shares: 500, listingPrice: 6000 },
  { ticker: "GLC", name: "Gas & Light Co.", shares: 500, listingPrice: 5500 },
  { ticker: "FSI", name: "Foundry Steel & Iron", shares: 500, listingPrice: 4500 },
  { ticker: "HSL", name: "Harbour Shipping Line", shares: 500, listingPrice: 5000 },
  { ticker: "MBP", name: "Merchant Bank of Porthaven", shares: 500, listingPrice: 7000 },
  { ticker: "PGZ", name: "The Porthaven Gazette", shares: 500, listingPrice: 4000 },
  { ticker: "CHR", name: "Crown Heights Realty", shares: 500, listingPrice: 8000 },
];

/**
 * Edition 3 (docs/MULTIPLAYER_ECONOMY.md §2 rule 6): town-sized companies of 100 shares, each worth
 * about 1.5 developed wards (today's company × 0.07, so a share lists at today's price × 0.35). The
 * prices are those at Expansion; the bourse re-prices the cyclical listings for the opening phase.
 */
export const LISTED_COMPANIES_E3: readonly ListedCompany[] = LISTED_COMPANIES.map((c) => ({
  ...c,
  shares: 100,
  listingPrice: Math.round(c.listingPrice * 0.35),
}));

/** The companies listed at the start of a game under `config`'s edition. */
export function listedCompanies(config: Pick<GameConfig, "rulesVersion">): readonly ListedCompany[] {
  return mayoralty(config) ? LISTED_COMPANIES_E3 : LISTED_COMPANIES;
}

/** Edition 3's "Full Exchange" setting (on unless the host switched it off); always on before edition 3. */
export function fullExchangeOn(config: Pick<GameConfig, "rulesVersion" | "rules">): boolean {
  return !mayoralty(config) || config.rules.fullExchange !== false;
}

const DEFAULT_INKS = ["#8b1e1e", "#1e3a8b", "#1e6b3a", "#7a5a12", "#5a1e7a", "#1e6b6b", "#7a3a1e", "#3a3a3a"];

export const DEFAULT_RULES: RuleToggles = {
  harbourmaster: true,
  bribery: true,
  mortgageRule: "modern",
  comeback: false,
  secretObjectives: false,
};

export interface ConfigInput {
  seats?: Array<Partial<SeatConfig>>;
  /** Total seats; AI fills seats beyond `seats`. Defaults to max(seats.length, 6). */
  seatCount?: number;
  /** Optional instant victories the host switches on (§16.2). Default: none. */
  instantVictories?: InstantVictory[];
  rules?: Partial<RuleToggles>;
  seed?: number | string;
  /** The rules edition (core/edition.ts); absent means the current edition. Carried into the config only when given. */
  rulesVersion?: number;
}

/** True when more than one human is seated: no backgrounds, perks or vices (§16.3). */
export function isMultiplayer(seats: ReadonlyArray<Pick<SeatConfig, "kind">>): boolean {
  let humans = 0;
  for (const s of seats) if (s.kind === "human") humans += 1;
  return humans > 1;
}

/**
 * Build a full GameConfig from partial input. Empty seats are filled with AI magnates.
 * In multiplayer (more than one human seat) every seat's background and vices are
 * ignored, so everyone is identical; AI seats keep their personalities.
 */
export function makeConfig(input: ConfigInput = {}): GameConfig {
  const given = input.seats ?? [{ kind: "human", name: "You" }];
  const count = input.seatCount ?? Math.max(given.length, 6);
  const seats: SeatConfig[] = [];
  for (let i = 0; i < count; i++) {
    const g = given[i] ?? {};
    const kind = g.kind ?? "ai";
    seats.push({
      name: g.name ?? (kind === "ai" ? `Magnate ${i + 1}` : `Player ${i + 1}`),
      kind,
      ink: g.ink ?? DEFAULT_INKS[i % DEFAULT_INKS.length]!,
      background: g.background ?? null,
      personality: g.personality ?? null,
      vices: g.vices ? [...g.vices] : [],
    });
  }
  if (isMultiplayer(seats))
    for (const s of seats) {
      s.background = null;
      s.vices = [];
    }
  const seed = input.seed === undefined ? 1 : typeof input.seed === "string" ? hashString(input.seed) : input.seed >>> 0;
  const wanted = input.instantVictories ?? [];
  return {
    seats,
    instantVictories: INSTANT_VICTORIES.filter((v) => wanted.includes(v)),
    rules: { ...DEFAULT_RULES, ...(input.rules ?? {}) },
    seed,
    ...(input.rulesVersion !== undefined ? { rulesVersion: input.rulesVersion } : {}),
  };
}

export function validateConfig(config: GameConfig): void {
  const n = config.seats.length;
  if (n < MIN_SEATS || n > MAX_SEATS) fail("INVALID_CONFIG", `seat count must be ${MIN_SEATS}..${MAX_SEATS}, got ${n}`);
  if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffffffff)
    fail("INVALID_CONFIG", `seed must be a uint32, got ${config.seed}`);
  if (!Array.isArray(config.instantVictories)) fail("INVALID_CONFIG", "instantVictories must be a list");
  for (const v of config.instantVictories)
    if (!INSTANT_VICTORIES.includes(v)) fail("INVALID_CONFIG", `unknown instant victory ${String(v)}`);
  if (isMultiplayer(config.seats))
    config.seats.forEach((s, i) => {
      if (s.background !== null || s.vices.length > 0)
        fail("INVALID_CONFIG", `seat ${i}: backgrounds, perks and vices are solo-only; multiplayer seats are identical`);
    });
}

export function seatIdOf(index: number): SeatId {
  const id = SEAT_IDS[index];
  if (!id) throw new RangeError(`no seat ${index}`);
  return id;
}

export function seatIndex(id: SeatId): number {
  return Number(id.slice(1));
}

/** roundsPerQuarter = clamp(round(16 / seats), 2, 8). */
export function roundsPerQuarter(seats: number): number {
  return Math.min(8, Math.max(2, Math.round(ROLLS_PER_QUARTER / seats)));
}

/** stipend = ƒ300 × seats / 8, rounded (half up) to ƒ10. Returned in cents. */
export function stipendCents(seats: number): Cents {
  // 300 × seats / 8 florins = (300 × seats / 80) tens of florins; round half up in integers.
  const tens = Math.floor((300 * seats + 40) / 80);
  return tens * 10 * 100;
}

export function startingCash(background: BackgroundId | null): Cents {
  return STARTING_CASH + (background ? BACKGROUND_STARTING_CASH_BONUS[background] ?? 0 : 0);
}
