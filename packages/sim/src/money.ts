/**
 * Money-supply probe (ECONOMY_MATH §2.2, §14): plays seeded AI games and breaks
 * money creation down by ledger reason.
 *
 * Money supply M = −(Exchequer + Economy + Harbourmaster). Every journal posting
 * between a money-creating sector and anyone else (a seat, a company, MBP or
 * escrow) changes M; postings between two sectors, or between two holders, do not.
 * The probe reads the `core/journal` events the engine emits, so each florin is
 * attributed to the reason it was posted under, the same key as
 * `ledger.quarterFlows` / `ledger.entityFlows`.
 */
import type { GameEvent, GameState, SeatId } from "@lien/engine";
import { MONEY_CREATING_SECTORS } from "@lien/engine";
import { createAiDriver, DIFFICULTIES, LEVERAGE_POLICY_IDS, RIVALS, leveragePolicy, type Brain, type LeveragePolicyId, type RivalId } from "../../ai/src/index";
import { engine } from "./game";
import { makeConfig } from "@lien/engine";

const SECTORS = new Set<string>(MONEY_CREATING_SECTORS);

export interface ReasonFlow {
  /** Cents moved from a sector into the money supply. */
  created: number;
  /** Cents moved from holders back into a sector. */
  destroyed: number;
}

export interface MoneyProbeResult {
  seed: number;
  seats: number;
  quarters: number;
  /** M at the start of turn 1 (after starting cash) and at each quarter end. */
  supply: number[];
  /** Cash held by seats (and escrow) at the same points: the part of M players spend. */
  seatSupply: number[];
  /** The macro phase each quarter ran in (index 0 = Q1); quarter q grew M from supply[q−1] to supply[q]. */
  quarterPhases: string[];
  /** Simple (non-compounded) annual growth of M, bp: (last/first − 1) / years, the sim's old metric. Prefer `cagr`. */
  growthBpPerYear: number | null;
  /** Net creation by reason over the whole game, cents. Starting cash is under its own reason. */
  byReason: Record<string, ReasonFlow>;
  /** Same, split by the true macro phase in force when the posting happened. */
  byPhase: Record<string, Record<string, ReasonFlow>>;
  error: string | null;
}

export interface MoneyProbeSpec {
  seed: number;
  /** One label per seat: a leverage policy id (L0…Lmax, cycle) or a rival id (ashgrove, vell, …). */
  policies: readonly string[];
  maxQuarters?: number;
  maxActions?: number;
  /** Rules edition (GameConfig.rulesVersion). Default: the current edition. */
  rulesVersion?: number;
}

function brainOf(label: string): Brain {
  if ((LEVERAGE_POLICY_IDS as readonly string[]).includes(label)) return { personality: leveragePolicy(label as LeveragePolicyId), difficulty: DIFFICULTIES.master };
  const r = RIVALS[label as RivalId];
  if (!r) throw new Error(`unknown policy or rival ${label}`);
  return { personality: r, difficulty: DIFFICULTIES.normal };
}

function add(map: Record<string, ReasonFlow>, reason: string, created: number, destroyed: number): void {
  const f = (map[reason] ??= { created: 0, destroyed: 0 });
  f.created += created;
  f.destroyed += destroyed;
}

/** Classify one journal event into created / destroyed cents per reason. */
export function journalMoneyFlows(e: GameEvent, into: Record<string, ReasonFlow>, intoPhase?: Record<string, ReasonFlow>): void {
  if (e.type !== "core/journal") return;
  for (const p of e.entry.postings) {
    const fromS = SECTORS.has(p.from);
    const toS = SECTORS.has(p.to);
    if (fromS === toS) continue;
    const c = fromS ? p.cents : 0;
    const d = toS ? p.cents : 0;
    add(into, e.entry.reason, c, d);
    if (intoPhase) add(intoPhase, e.entry.reason, c, d);
  }
}

/** M from the ledger (identical to the engine's `moneySupply`). */
function supplyOf(state: GameState): number {
  let s = 0;
  for (const id of MONEY_CREATING_SECTORS) s += state.ledger.cash[id] ?? 0;
  return -s;
}

/** Cash of seats plus escrow (the players' share of M). */
function seatCashOf(state: GameState): number {
  let s = state.ledger.cash["ESCROW"] ?? 0;
  for (const seat of state.seats) s += state.ledger.cash[seat.id] ?? 0;
  return s;
}

export function probeMoney(spec: MoneyProbeSpec): MoneyProbeResult {
  const n = spec.policies.length;
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.policies.forEach((p, i) => (brains[`s${i}` as SeatId] = brainOf(p)));
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: n,
    ...(spec.rulesVersion !== undefined ? { rulesVersion: spec.rulesVersion } : {}),
    seats: spec.policies.map((p, i) => ({ kind: "ai" as const, name: `${p}-${i}`, personality: brains[`s${i}` as SeatId]!.personality.configPersonality })),
  });
  let state = engine.newGame(cfg);
  const byReason: Record<string, ReasonFlow> = {};
  const byPhase: Record<string, Record<string, ReasonFlow>> = {};
  // Everything already in the supply when the game starts is starting cash.
  const start = supplyOf(state);
  add(byReason, "(starting cash)", start, 0);
  const supply: number[] = [start];
  const seatSupply: number[] = [seatCashOf(state)];
  const quarterPhases: string[] = [];
  const driver = createAiDriver(engine, brains);
  const maxQ = spec.maxQuarters ?? 40;
  const maxA = spec.maxActions ?? 60_000;
  let actions = 0;
  let error: string | null = null;
  try {
    while (state.status === "playing" && actions < maxA && state.clock.quarter <= maxQ) {
      const r = driver.step(state);
      if (!r) {
        error = "no actor";
        break;
      }
      actions += 1;
      const phase = String(state.modules.macro?.phase ?? "?");
      const ph = (byPhase[phase] ??= {});
      for (const e of r.events) {
        journalMoneyFlows(e, byReason, ph);
        if (e.type === "core/quarterEnded") {
          supply.push(e.moneySupply);
          quarterPhases.push(phase);
          seatSupply.push(seatCashOf(r.state));
        }
      }
      state = r.state;
    }
  } catch (e) {
    error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  // The probe's accounting must reconcile exactly with the ledger.
  let net = 0;
  for (const f of Object.values(byReason)) net += f.created - f.destroyed;
  if (net !== supplyOf(state) && !error) error = `probe does not reconcile: Σ flows ${net} ≠ M ${supplyOf(state)}`;
  const q = supply.length - 1;
  const growth = q >= 1 && supply[0]! > 0 ? ((supply[q]! / supply[0]! - 1) / (q / 4)) * 10000 : null;
  return { seed: spec.seed, seats: n, quarters: q, supply, seatSupply, quarterPhases, growthBpPerYear: growth, byReason, byPhase, error };
}

/** Sum several results' reason tables. */
export function mergeFlows(results: readonly MoneyProbeResult[]): Record<string, ReasonFlow> {
  const out: Record<string, ReasonFlow> = {};
  for (const r of results) for (const [k, f] of Object.entries(r.byReason)) add(out, k, f.created, f.destroyed);
  return out;
}

/**
 * Compound annual growth of M over the quarters that ran in `phase`, pooled over games:
 * (Π (1 + g_q))^(4/n) − 1 for the n such quarters. The §14 target ("< 15% per year in
 * Expansion") is stated for this. null when no quarter ran in that phase.
 */
export function phaseGrowth(results: readonly MoneyProbeResult[], phase: string, series: "supply" | "seatSupply" = "supply"): number | null {
  let logSum = 0;
  let n = 0;
  for (const r of results) {
    const s = r[series];
    for (let q = 1; q <= r.quarters; q++) {
      if (r.quarterPhases[q - 1] !== phase || s[q - 1]! <= 0 || s[q]! <= 0) continue;
      logSum += Math.log(s[q]! / s[q - 1]!);
      n += 1;
    }
  }
  return n === 0 ? null : Math.exp((logSum * 4) / n) - 1;
}

/**
 * Compound annual growth of M over the first `quarters` quarter ends (or fewer if the
 * game ended), as a fraction (0.15 = 15% a year).
 */
export function cagr(r: MoneyProbeResult, quarters = r.quarters, series: "supply" | "seatSupply" = "supply"): number | null {
  const q = Math.min(quarters, r.quarters);
  const s = r[series];
  if (q < 1 || s[0]! <= 0 || s[q]! <= 0) return null;
  const ratio = s[q]! / s[0]!;
  return Math.pow(ratio, 4 / q) - 1;
}
