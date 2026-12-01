/**
 * Room clocks: the pure half (no timers, no Node APIs).
 *
 *   - auction: the English auction's "going, going, gone" (GAME_DESIGN §3.4). It starts
 *     when the auction's decision appears and restarts on every bid; when it runs out,
 *     every human still in the bidding (everyone but the leader) passes.
 *   - sealed: a deadline on a sealed-bid decision (property liquidation and land sales,
 *     banking foreclosure / receivership / Harbourmaster debt sales, the Public Works
 *     tender). When it runs out, each human who has not bid seals an empty bid.
 *   - turn: the gentle turn timer (off by default). A human the game has been waiting
 *     on this long is handed to the AI until their next action.
 *
 * Clocks never touch the engine: the room proposes exactly the action a player would
 * have sent, and it goes through `apply` and into the log like any other.
 */
import type { Action, Engine, GameEvent, GameState, PendingDecision, SeatId } from "@lien/engine";
import { answersFor } from "./act";
import { CLERK_CLOCK_MS, CLOCK_DEFAULTS, type ClockSettings } from "./protocol";

export type ClockKind = "auction" | "sealed" | "clerk" | "turn";

/** Pending kinds timed by the sealed-bid clock. */
export const SEALED_KINDS: readonly string[] = ["sealedAuction", "tender", "foreclosure", "receivership", "hmDebtSale"];

/** Clamp to whole ms in [0, 1 hour]; anything else falls back to the default. */
function ms(v: unknown, dflt: number): number {
  const n = typeof v === "number" ? Math.trunc(v) : NaN;
  if (!Number.isFinite(n) || n < 0) return dflt;
  return Math.min(n, 3_600_000);
}

/** The room's clock settings with the defaults filled in (the clerk's clock only when the host set it: see clerkMs). */
export function resolveClocks(c: ClockSettings | undefined): Required<Omit<ClockSettings, "clerk">> & Pick<ClockSettings, "clerk"> {
  return {
    auction: ms(c?.auction, CLOCK_DEFAULTS.auction),
    sealed: ms(c?.sealed, CLOCK_DEFAULTS.sealed),
    turn: ms(c?.turn, CLOCK_DEFAULTS.turn),
    ...(c?.clerk !== undefined ? { clerk: ms(c.clerk, CLERK_CLOCK_MS) } : {}),
  };
}

/** The clerk's clock in force, ms (0: off). */
export function clerkMs(c: ClockSettings | undefined): number {
  return ms(c?.clerk, CLERK_CLOCK_MS);
}

/** Normalise user-supplied clock settings (keeps only the known keys, as numbers). */
export function normaliseClocks(c: unknown): ClockSettings | undefined {
  if (!c || typeof c !== "object") return undefined;
  const r = c as Record<string, unknown>;
  const out: ClockSettings = {};
  for (const k of ["auction", "sealed", "turn"] as const) {
    if (typeof r[k] === "number" && Number.isFinite(r[k])) out[k] = ms(r[k], CLOCK_DEFAULTS[k]);
  }
  if (typeof r.clerk === "number" && Number.isFinite(r.clerk)) out.clerk = ms(r.clerk, CLERK_CLOCK_MS);
  return out;
}

/**
 * Which clock (if any) times a pending decision. With `active` (the seat whose turn it is), a decision no other clock
 * times that waits on any other seat gets the clerk's clock, so an answer off one's own turn cannot stall the table.
 */
export function clockKindOf(p: PendingDecision, active?: SeatId): "auction" | "sealed" | "clerk" | null {
  if (p.module === "property" && p.kind === "englishAuction") return "auction";
  if (SEALED_KINDS.includes(p.kind)) return "sealed";
  if (active !== undefined && p.seats.some((s) => s !== active)) return "clerk";
  return null;
}

/** The engine's auction id carried by a pending decision (property auctions), else null. */
export function auctionIdOf(p: PendingDecision): string | null {
  const a = (p.data as Record<string, unknown> | undefined)?.["auction"];
  return typeof a === "string" ? a : null;
}

/** True if `events` include a bid in the English auction `auction` (the clock restarts). */
export function bidIn(events: readonly GameEvent[], auction: string | null): boolean {
  if (!auction) return false;
  return events.some((e) => e.type === "property/bidPlaced" && (e as { auction?: unknown }).auction === auction);
}

/**
 * The action that stands for "nothing" when a clock runs out on `seat`'s answer to `p`:
 * a pass in an English auction, an empty sealed bid otherwise. Only actions the engine
 * itself lists as answers are considered; null if none of them is an abstention.
 */
export function timeoutAnswer(engine: Engine, state: GameState, p: PendingDecision, seat: SeatId): Action | null {
  const answers = answersFor(engine, state, p, seat);
  if (p.kind === "englishAuction") return answers.find((a) => a.type === "property/pass") ?? null;
  const empty = (a: Action) => {
    const r = a as Record<string, unknown>;
    if (r["cents"] === 0) return true;
    const bids = r["bids"];
    return !!bids && typeof bids === "object" && Object.keys(bids as object).length === 0;
  };
  return answers.find(empty) ?? answers.find((a) => /\/(pass|decline|abstain)$/i.test(a.type)) ?? null;
}
