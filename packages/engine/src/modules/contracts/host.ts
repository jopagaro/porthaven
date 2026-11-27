/**
 * Reads of facts that other modules own: P_ref (bourse), reputation (whoever
 * owns it), credit ratings (banking), conditions (events), assessed values
 * (property) and the base rate (macro).
 *
 * The other modules are developed independently, so each reader probes a short
 * list of conventional field names in that module's state and falls back to a
 * documented default. An integrator can replace any reader exactly with
 * `configureContractsHost({...})` at startup (a pure function of state, so
 * determinism is preserved). All readers are pure and never mutate state.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { LISTED_COMPANIES } from "../../core/config";
import { square } from "../../core/board";
import type { GameState, SeatId, Ticker } from "../../core/types";
import { RATING_GRADES, type RatingGrade } from "./dsl";

type Rd = Readonly<GameState>;

export interface ContractsHost {
  /** Reference price P_ref in cents per share (ECONOMY_MATH §8.4, §8.7). */
  refPrice(state: Rd, ticker: Ticker): Cents;
  /** Reputation 0..100 (GAME_DESIGN §12.1), including contract-caused deltas. */
  reputation(state: Rd, seat: SeatId): number;
  /** Public credit rating (§6.3). */
  rating(state: Rd, seat: SeatId): RatingGrade;
  /** Whether a seat currently has a Condition (§8.1), e.g. "brokenFingers", "underInvestigation", "receivership". */
  hasCondition(state: Rd, seat: SeatId, condition: string): boolean;
  /** Assessed value of a deed incl. development (ECONOMY_MATH §10.3). */
  assessedValue(state: Rd, sq: number): Cents;
  /** Base rate, bp p.a. (ECONOMY_MATH §4). */
  baseRateBp(state: Rd): number;
  /** σ_phase per quarter in bp (ECONOMY_MATH §8.4), for the option fair-value hint only. */
  sigmaPerQuarterBp(state: Rd): number;
}

/** σ_phase per quarter (ECONOMY_MATH §8.4), bp. */
export const SIGMA_BP: Record<string, number> = { recovery: 700, expansion: 500, boom: 600, overheating: 900, contraction: 1000, bust: 1400 };

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" ? (v as Record<string, unknown>) : null);

function mod(state: Rd, name: string): Record<string, unknown> | null {
  return obj((state.modules as unknown as Record<string, unknown>)[name]);
}

/** Probe `paths` (arrays of keys) under `root`; first finite number wins. */
function probeNumber(root: Record<string, unknown> | null, paths: string[][]): number | null {
  if (!root) return null;
  for (const p of paths) {
    let v: unknown = root;
    for (const k of p) {
      const o = obj(v);
      v = o ? o[k] : undefined;
    }
    const n = num(v);
    if (n !== null) return n;
  }
  return null;
}

function contractRepDelta(state: Rd, seat: SeatId): number {
  const c = mod(state, "contracts");
  const r = obj(c?.["reputation"]);
  return num(r?.[seat]) ?? 0;
}

export const defaultHost: ContractsHost = {
  refPrice(state, ticker) {
    const b = mod(state, "bourse");
    const e4 = probeNumber(b, [["companies", ticker, "refE4"]]);
    if (e4 !== null) return Math.max(0, roundHalfEven(e4 / 10_000));
    const v = probeNumber(b, [
      ["pRef", ticker],
      ["refPrice", ticker],
      ["prices", ticker, "pRef"],
      ["prices", ticker, "ref"],
      ["prices", ticker, "refPrice"],
      ["companies", ticker, "pRef"],
      ["companies", ticker, "refPrice"],
      ["companies", ticker, "ref"],
      ["stocks", ticker, "pRef"],
      ["stocks", ticker, "refPrice"],
      ["quotes", ticker, "pRef"],
    ]);
    if (v !== null) return Math.max(0, roundHalfEven(v));
    const listed = LISTED_COMPANIES.find((c) => c.ticker === ticker);
    return listed ? listed.listingPrice : 0;
  },
  reputation(state, seat) {
    // A module that owns reputation is expected to have folded our deltas in already.
    for (const name of ["politics", "events", "banking"]) {
      const v = probeNumber(mod(state, name), [["reputation", seat], ["seats", seat, "reputation"], ["rep", seat]]);
      if (v !== null) return Math.max(0, Math.min(100, v));
    }
    const s = state.seats.find((x) => x.id === seat);
    const base = s?.background === "harbourRat" ? 40 : 50;
    return Math.max(0, Math.min(100, base + contractRepDelta(state, seat)));
  },
  rating(state, seat) {
    const b = mod(state, "banking");
    for (const p of [["ratings", seat], ["rating", seat], ["credit", seat, "rating"], ["seats", seat, "rating"]]) {
      let v: unknown = b;
      for (const k of p) v = obj(v)?.[k];
      if (typeof v === "string" && (RATING_GRADES as readonly string[]).includes(v)) return v as RatingGrade;
      const o = obj(v);
      if (o && typeof o["grade"] === "string" && (RATING_GRADES as readonly string[]).includes(o["grade"] as string))
        return o["grade"] as RatingGrade;
    }
    const s = state.seats.find((x) => x.id === seat);
    return s?.background === "oldMoney" ? "AA" : "BBB";
  },
  hasCondition(state, seat, condition) {
    for (const name of ["events", "banking", "politics"]) {
      const m = mod(state, name);
      if (!m) continue;
      const candidates: unknown[] = [obj(m["conditions"])?.[seat], obj(obj(m["seats"])?.[seat])?.["conditions"]];
      for (const c of candidates) {
        if (Array.isArray(c)) {
          for (const x of c) {
            if (x === condition) return true;
            const o = obj(x);
            if (o && (o["kind"] === condition || o["id"] === condition || o["condition"] === condition)) return true;
          }
        } else {
          const o = obj(c);
          if (o && o[condition] !== undefined && o[condition] !== null && o[condition] !== false && o[condition] !== 0) return true;
        }
      }
    }
    return false;
  },
  assessedValue(state, sq) {
    const p = mod(state, "property");
    const v = probeNumber(p, [["assessed", String(sq)], ["assessedValue", String(sq)], ["lots", String(sq), "assessed"]]);
    if (v !== null) return Math.max(0, roundHalfEven(v));
    const s = square(sq);
    const list = "price" in s ? s.price : 0;
    return list + (state.lots[sq]?.buildSpend ?? 0);
  },
  baseRateBp(state) {
    const m = mod(state, "macro");
    const v = probeNumber(m, [["baseRateBp"], ["baseBp"], ["baseRate"], ["rates", "baseBp"]]);
    return v !== null ? Math.round(v) : 400;
  },
  sigmaPerQuarterBp(state) {
    const phase = mod(state, "macro")?.["phase"];
    return typeof phase === "string" && SIGMA_BP[phase] !== undefined ? SIGMA_BP[phase]! : SIGMA_BP["expansion"]!;
  },
};

let host: ContractsHost = { ...defaultHost };

/** Replace some readers (call once at startup; readers must be pure functions of state). */
export function configureContractsHost(overrides: Partial<ContractsHost>): void {
  host = { ...host, ...overrides };
}

/** Restore the default probing readers (tests). */
export function resetContractsHost(): void {
  host = { ...defaultHost };
}

export function getHost(): ContractsHost {
  return host;
}

/** Credit quality: AAA = 7 … D = 0, so `rating <= BB` compares quality. */
export function ratingQuality(g: RatingGrade): number {
  return RATING_GRADES.length - 1 - RATING_GRADES.indexOf(g);
}

/** Rating → spread in bp (§6.3), used to discount receivables in net worth. D: no value. */
export const RATING_SPREAD_BP: Record<RatingGrade, number | null> = {
  AAA: 50,
  AA: 100,
  A: 150,
  BBB: 250,
  BB: 400,
  B: 600,
  CCC: 900,
  D: null,
};

/** Conditions that bar drafting, signing or registering. */
export const COND_BROKEN_FINGERS = "brokenFingers";
export const COND_UNDER_INVESTIGATION = "underInvestigation";
export const COND_RECEIVERSHIP = "inReceivership";
export const COND_IN_GAOL = "inGaol";
export const COND_IN_HIDING = "inHiding";
export const COND_INJURED = "injured";

/**
 * Why `seat` may not sign a contract now (GAME_DESIGN §8.1, §15.1), or null: Broken Fingers;
 * In Receivership (the Receiver holds the seat's assets; only rescue offers); In Hiding or
 * Injured (payments by telephone only).
 */
export function signingBar(state: Readonly<import("../../core/types").GameState>, seat: import("../../core/types").SeatId): string | null {
  const h = getHost();
  if (h.hasCondition(state, seat, COND_BROKEN_FINGERS)) return "Broken Fingers: you cannot sign";
  if (h.hasCondition(state, seat, COND_RECEIVERSHIP)) return "In Receivership: you may only accept rescue offers";
  if (h.hasCondition(state, seat, COND_IN_HIDING)) return "In Hiding: payments by telephone only";
  if (h.hasCondition(state, seat, COND_INJURED)) return "Injured: payments and stock orders by telephone only";
  return null;
}
