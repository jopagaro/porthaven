/**
 * Game configuration, starting conditions and the Quarter Clock (GAME_DESIGN §3.1–3.2, §16).
 */
import { hashString } from "../math/rng";
import type { Cents } from "../math/money";
import { fail } from "./errors";
import type { BackgroundId, GameConfig, GameLength, RuleToggles, SeatConfig, SeatId, Ticker } from "./types";
import { SEAT_IDS } from "./types";

export const MIN_SEATS = 2;
export const MAX_SEATS = 8;
/** A quarter is about 16 rolls whatever the seat count. */
export const ROLLS_PER_QUARTER = 16;
export const STARTING_CASH: Cents = 200_000;
export const BACKGROUND_STARTING_CASH_BONUS: Partial<Record<BackgroundId, Cents>> = { oldMoney: 100_000 };

export const LENGTH_QUARTERS: Record<GameLength, number> = { sprint: 8, term: 16, dynasty: 40 };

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

const DEFAULT_INKS = ["#8b1e1e", "#1e3a8b", "#1e6b3a", "#7a5a12", "#5a1e7a", "#1e6b6b", "#7a3a1e", "#3a3a3a"];

export const DEFAULT_RULES: RuleToggles = {
  harbourmaster: true,
  bribery: true,
  mortgageRule: "modern",
  guided: false,
  comeback: false,
  secretObjectives: false,
};

export interface ConfigInput {
  seats?: Array<Partial<SeatConfig>>;
  /** Total seats; AI fills seats beyond `seats`. Defaults to max(seats.length, 6). */
  seatCount?: number;
  length?: GameLength;
  victory?: GameConfig["victory"];
  rules?: Partial<RuleToggles>;
  seed?: number | string;
}

/** Build a full GameConfig from partial input. Empty seats are filled with AI magnates. */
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
  const seed = input.seed === undefined ? 1 : typeof input.seed === "string" ? hashString(input.seed) : input.seed >>> 0;
  return {
    seats,
    length: input.length ?? "term",
    victory: input.victory ?? "netWorth",
    rules: { ...DEFAULT_RULES, ...(input.rules ?? {}) },
    seed,
  };
}

export function validateConfig(config: GameConfig): void {
  const n = config.seats.length;
  if (n < MIN_SEATS || n > MAX_SEATS) fail("INVALID_CONFIG", `seat count must be ${MIN_SEATS}..${MAX_SEATS}, got ${n}`);
  if (!Number.isInteger(config.seed) || config.seed < 0 || config.seed > 0xffffffff)
    fail("INVALID_CONFIG", `seed must be a uint32, got ${config.seed}`);
  if (!(config.length in LENGTH_QUARTERS)) fail("INVALID_CONFIG", `unknown game length ${config.length}`);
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
