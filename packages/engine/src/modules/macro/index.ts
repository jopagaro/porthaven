/**
 * Macro module: the hidden six-phase cycle, the Exchequer base rate, the market's
 * exact expected rate path, the risk-free curve, issuer yields and the money-supply
 * track (GAME_DESIGN §4.1, ECONOMY_MATH §2.2, §4, §7.2).
 *
 * Hooks:
 *   - onQuarterEnd "macro": the cycle ticks, the Exchequer moves the base rate,
 *     the minutes are printed, the curve is repriced.
 *   - onQuarterEnd "gazette": money supply is recorded (macro runs first in the
 *     registry, so the Gazette can print it).
 *   - onTurnStart (first turn only): the opening money-supply entry.
 * Actions (all internal, for Memo cards and Market Tips): macro/shiftBase,
 * macro/adjustAdvance, macro/scheduleSurprise.
 */
import { moneySupply } from "../../core/ledger";
import { defineModule, type ModuleContext } from "../../core/module";
import type { DeepReadonly, GameConfig, GameState } from "../../core/types";
import { mayoralty } from "../../core/edition";
import { nextInt } from "../../math/rng";
import type { Bp } from "../../math/money";
import type { MacroAction } from "./actions";
import { publicBelief } from "./belief";
import {
  advanceProbabilityBp,
  cycleSpreadBp,
  cycleTransition,
  discountFactor,
  expectedBasePath,
  issuerYieldBp,
  riskFreeCurveFromPath,
  snapBase,
  type CyclePoint,
} from "./cycle";
import {
  BASE_GRID_BP,
  BASE_MAX_BP,
  CORPORATE_INDEX_QUARTERS,
  CORPORATE_INDEX_RATING,
  CURVE_HORIZON,
  LIQUIDITY_PREMIUM_BP,
  PROB_ONE_BP,
  START_AGE,
  START_BASE_BP,
  START_PHASE,
  nextPhaseOf,
  phaseParams,
  prevPhaseOf,
  type IssuerKind,
  type MacroPhase,
  type PhaseParams,
  type Rating,
} from "./params";
import type { MacroState, MoneySupplyEntry } from "./state";
import { openingPoint, phaseLabel, type OpeningPoint } from "./opening";
import { roundHalfEven } from "../../math/money";

export * from "./params";
export * from "./cycle";
export * from "./belief";
export * from "./opening";
export type { MacroState, MacroHistoryEntry, MoneySupplyEntry } from "./state";
export type { MacroAction, MacroEvent } from "./actions";

/** The RNG stream the cycle draws from. */
export const MACRO_STREAM = "macro";

export const START_POINT: CyclePoint = { phase: START_PHASE, ageInPhase: START_AGE, baseBp: START_BASE_BP };

/**
 * Where this game's cycle started: the announced opening point (edition 3) or START_POINT.
 * The market's public belief is filtered from it, since the opening phase is public.
 */
export function startPointOf(m: MacroView): CyclePoint {
  const o = (m as { opening?: { phase: MacroPhase; baseBp: Bp } }).opening;
  return o ? { phase: o.phase, ageInPhase: START_AGE, baseBp: o.baseBp } : START_POINT;
}

// ------------------------------------------------------------------ Pricing helpers (pure on MacroState)

type MacroView = DeepReadonly<MacroState> | MacroState;

/** The market's exact E[b_{t+k}] (k = 1..16, real bp) from the public record. */
export function marketExpectedPath(m: MacroView, horizon = CURVE_HORIZON): number[] {
  const truth: CyclePoint = { phase: m.phase, ageInPhase: m.ageInPhase, baseBp: m.baseBp };
  const belief = publicBelief(startPointOf(m), m.observations as MacroState["observations"], truth);
  return expectedBasePath(belief, horizon);
}

/** The exact (unrounded) risk-free curve the market prices, n = 1..horizon. */
export function marketCurveExact(m: MacroView, horizon = CURVE_HORIZON): number[] {
  return riskFreeCurveFromPath(marketExpectedPath(m, horizon));
}

/** Recompute expectedPathBp, curveBp and corporateIndexBp in place. */
function reprice(m: MacroState): void {
  const path = marketExpectedPath(m);
  const curve = riskFreeCurveFromPath(path);
  m.expectedPathBp = path.map((x) => roundHalfEven(x));
  m.curveBp = curve.map((x) => roundHalfEven(x));
  m.corporateIndexBp = corporateIndexFrom(m);
  m.baseRateBp = m.baseBp;
  const pp = phaseParams(m.phase);
  m.creditSpreadMultMilli = pp.creditSpreadMilli;
  m.tradeFactorMilli = pp.tradeFactorMilli;
}

function corporateIndexFrom(m: MacroView): Bp {
  return m.curveBp[CORPORATE_INDEX_QUARTERS - 1]! + cycleSpreadBp(CORPORATE_INDEX_RATING, m.phase)! + LIQUIDITY_PREMIUM_BP.corporate;
}

function initialMacroState(config?: Pick<GameConfig, "rulesVersion" | "seed">): MacroState {
  const announced = config !== undefined && mayoralty(config);
  const o: OpeningPoint = config ? openingPoint(config) : { phase: START_PHASE, ageInPhase: START_AGE, baseBp: START_BASE_BP };
  const m: MacroState = {
    phase: o.phase,
    ageInPhase: o.ageInPhase,
    baseBp: o.baseBp,
    baseRateBp: o.baseBp,
    creditSpreadMultMilli: 0,
    tradeFactorMilli: 0,
    advanceModBp: 0,
    pendingSurpriseBp: 0,
    expectedPathBp: [],
    curveBp: [],
    corporateIndexBp: 0,
    minutes: announced ? openingMinutes(o) : minutesText(START_BASE_BP, 0, START_PHASE, 0),
    observations: [],
    history: [{ quarter: 1, phase: o.phase, baseBp: o.baseBp, moveBp: 0, cause: "start" }],
    moneySupply: [],
  };
  // Edition 3: the opening phase is announced, so it is public (the market's belief starts from it).
  if (announced) m.opening = { phase: o.phase, baseBp: o.baseBp };
  reprice(m);
  return m;
}

// ------------------------------------------------------------------ Accessors for other modules

/** Anything with `modules.macro` (GameState, Readonly<GameState>, DeepReadonly<GameState>). */
export interface HasMacro {
  readonly modules: { readonly macro: MacroView };
}

export function macroOf(state: HasMacro): MacroView {
  return state.modules.macro;
}

/** The Exchequer base rate, bp p.a. */
export function baseRateBp(state: HasMacro): Bp {
  return state.modules.macro.baseBp;
}

/** HIDDEN: the true phase (engine/AI use only; never display). */
export function currentPhase(state: HasMacro): MacroPhase {
  return state.modules.macro.phase;
}

/** Parameters of the phase in force (rent mult, LVI drift, σ, ERP, g, demand, tradeFactor, ...). */
export function currentPhaseParams(state: HasMacro): PhaseParams {
  return phaseParams(state.modules.macro.phase);
}

/** spread(rating) × cycleMult in the phase in force. null for D. */
export function currentSpreadBp(state: HasMacro, rating: Rating): Bp | null {
  return cycleSpreadBp(rating, state.modules.macro.phase);
}

function curveIndex(n: number): number {
  if (!Number.isInteger(n) || n < 1) throw new Error(`maturity must be a positive integer number of quarters, got ${n}`);
  // Beyond the 16-quarter horizon the curve is flat (TP is capped at 16 quarters too).
  return Math.min(n, CURVE_HORIZON) - 1;
}

/** y_rf(n), whole bp p.a. (canonical: the rounded market curve in state). n > 16 uses y_rf(16). */
export function riskFreeYieldBp(state: HasMacro, n: number): Bp {
  return state.modules.macro.curveBp[curveIndex(n)]!;
}

/** DF(n) = (1 + y_rf(n)/4)^(−n) from the canonical curve. */
export function riskFreeDiscountFactor(state: HasMacro, n: number): number {
  return discountFactor(riskFreeYieldBp(state, n), n);
}

/**
 * y(n) = y_rf(n) + spread(rating) × cycleMult + liquidityPremium, whole bp p.a.
 * City issues ignore the rating. null when the rating is D (no market).
 */
export function issuerYieldFor(state: HasMacro, n: number, kind: IssuerKind, rating: Rating | null = null): Bp | null {
  return issuerYieldBp(riskFreeYieldBp(state, n), kind, rating, state.modules.macro.phase);
}

/** The latest money-supply entry (null before turn 1). */
export function latestMoneySupply(state: HasMacro): DeepReadonly<MoneySupplyEntry> | null {
  const l = state.modules.macro.moneySupply;
  return l.length ? l[l.length - 1]! : null;
}

// ------------------------------------------------------------------ Minutes

export function formatRate(bp: Bp): string {
  const sign = bp < 0 ? "−" : "";
  const a = Math.abs(bp);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}%`;
}

/** |bp| as percentage points: 100 → "1.00 point", 150 → "1.50 points". */
export function formatPoints(bp: Bp): string {
  const a = Math.abs(bp);
  return `${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")} point${a === 100 ? "" : "s"}`;
}

const TONE: Record<MacroPhase, string> = {
  recovery: "Members noted green shoots in the order books and saw room to stay accommodative.",
  expansion: "Members judged growth steady and policy broadly neutral.",
  boom: "Members observed full order books and are watching prices closely.",
  overheating: "Members expressed concern at speculative excess on the Bourse and in land.",
  contraction: "Several members remarked on softening trade and tightening credit.",
  bust: "The Committee stands ready to support a distressed financial system.",
};

/** One-line Exchequer minutes. `tonePhase` is the (possibly noisy) phase the tone reflects. */
export function minutesText(toBp: Bp, moveBp: Bp, tonePhase: MacroPhase, surpriseBp: Bp): string {
  const decision =
    moveBp > 0 ? `Bank Rate raised to ${formatRate(toBp)}.` : moveBp < 0 ? `Bank Rate cut to ${formatRate(toBp)}.` : `Bank Rate held at ${formatRate(toBp)}.`;
  // The size is announced: the market's belief takes the surprise as public (./belief).
  const surprise =
    surpriseBp !== 0
      ? ` The decision went ${surpriseBp > 0 ? "beyond" : "against"} market expectations by ${formatPoints(surpriseBp)}.`
      : "";
  return `${decision}${surprise} ${TONE[tonePhase]}`;
}

/** Edition 3: the Exchequer's opening statement announces the phase the cycle opens in. */
export function openingMinutes(o: Pick<OpeningPoint, "phase" | "baseBp">): string {
  return `The Exchequer's opening statement: the economy stands in ${phaseLabel(o.phase)}. Bank Rate set at ${formatRate(o.baseBp)}. ${TONE[o.phase]}`;
}

/** 70% of minutes reflect the true phase; 30% a neighbouring one (signals are noisy). */
const MINUTES_TRUE_TONE_IN_10 = 7;

// ------------------------------------------------------------------ The tick

function tick(state: GameState, ctx: ModuleContext): void {
  const m = state.modules.macro;
  const rng = ctx.rng(MACRO_STREAM);
  // Always draw the same number of values per tick, so the stream stays aligned.
  const advanceDraw = nextInt(rng, 0, PROB_ONE_BP - 1);
  const toneDraw = nextInt(rng, 0, 9);
  const neighbourDraw = nextInt(rng, 0, 1);

  const pBp = advanceProbabilityBp(m.advanceModBp);
  const from: CyclePoint = { phase: m.phase, ageInPhase: m.ageInPhase, baseBp: m.baseBp };
  const t = cycleTransition(from, advanceDraw < pBp);
  const ruleBase = t.baseBp;
  const toBp = snapBase(ruleBase + m.pendingSurpriseBp);
  const surpriseBp = toBp - ruleBase;
  const quarter = state.clock.quarter + 1;
  const fromBp = m.baseBp;

  m.phase = t.phase;
  m.ageInPhase = t.ageInPhase;
  m.baseBp = toBp;
  m.advanceModBp = 0;
  m.pendingSurpriseBp = 0;
  // The new phase's credit-spread multiplier is public the moment the curve and
  // spreads reprice (corporate index, loan and bond quotes), so the market uses it.
  m.observations.push({ kind: "tick", ruleBaseBp: ruleBase, surpriseBp, spreadMultMilli: phaseParams(t.phase).creditSpreadMilli });
  m.history.push({ quarter, phase: t.phase, baseBp: toBp, moveBp: toBp - fromBp, cause: "exchequer" });

  const tonePhase = toneDraw < MINUTES_TRUE_TONE_IN_10 ? t.phase : neighbourDraw === 0 ? prevPhaseOf(t.phase) : nextPhaseOf(t.phase);
  m.minutes = minutesText(toBp, toBp - fromBp, tonePhase, surpriseBp);
  reprice(m);

  ctx.emit({ type: "macro/cycleTicked", quarter, phase: t.phase, ageInPhase: t.ageInPhase, advanceProbBp: pBp, advanced: t.advanced });
  if (t.advanced) ctx.emit({ type: "macro/phaseChanged", quarter, from: from.phase, to: t.phase });
  ctx.emit({ type: "macro/baseRateSet", quarter, fromBp, toBp, cause: "exchequer", surpriseBp, source: null });
  ctx.emit({ type: "macro/minutes", quarter, text: m.minutes });
  ctx.emit({ type: "macro/curveUpdated", quarter, curveBp: [...m.curveBp], corporateIndexBp: m.corporateIndexBp });
}

function recordMoneySupply(state: GameState, ctx: ModuleContext, quarter: number): void {
  const m = state.modules.macro;
  const supply = moneySupply(state);
  const prev = m.moneySupply.length ? m.moneySupply[m.moneySupply.length - 1]!.supplyCents : null;
  const change = prev === null ? 0 : supply - prev;
  const growthBp = prev === null || prev === 0 ? 0 : roundHalfEven((change * 10000) / prev);
  m.moneySupply.push({
    quarter,
    supplyCents: supply,
    changeCents: change,
    growthBp,
    exchequerCents: state.ledger.cash["EXCHEQUER"] ?? 0,
    economyCents: state.ledger.cash["ECONOMY"] ?? 0,
    harbourmasterCents: state.ledger.cash["HARBOURMASTER"] ?? 0,
  });
  ctx.emit({ type: "macro/moneySupply", quarter, supplyCents: supply, changeCents: change, growthBp });
}

// ------------------------------------------------------------------ Validation

const MAX_SOURCE_LEN = 64;

function checkSource(ctx: ModuleContext, source: unknown): string {
  if (typeof source !== "string" || source.length === 0 || source.length > MAX_SOURCE_LEN)
    ctx.fail("INVALID_ARGUMENT", `source must be a non-empty string of at most ${MAX_SOURCE_LEN} characters`);
  return source;
}

function checkRateDelta(ctx: ModuleContext, d: unknown): Bp {
  if (typeof d !== "number" || !Number.isSafeInteger(d) || d === 0 || d % BASE_GRID_BP !== 0 || Math.abs(d) > BASE_MAX_BP)
    ctx.fail("INVALID_ARGUMENT", `deltaBp must be a non-zero multiple of ${BASE_GRID_BP}bp within ±${BASE_MAX_BP}bp, got ${String(d)}`);
  return d;
}

function clampAbs(x: number, cap: number): number {
  return Math.min(cap, Math.max(-cap, x));
}

// ------------------------------------------------------------------ The module

export const macroModule = defineModule({
  name: "macro",
  internalActions: ["macro/shiftBase", "macro/adjustAdvance", "macro/scheduleSurprise"],

  initState(config): MacroState {
    return initialMacroState(config);
  },

  onGameStart(state, ctx) {
    const o = state.modules.macro.opening;
    if (o) ctx.emit({ type: "macro/openingPhase", phase: o.phase, baseBp: o.baseBp, text: state.modules.macro.minutes });
  },

  handle(state, action: MacroAction, ctx) {
    const m = state.modules.macro;
    const seat = action.seat ?? null;
    switch (action.type) {
      case "macro/shiftBase": {
        const d = checkRateDelta(ctx, action.deltaBp);
        const source = checkSource(ctx, action.source);
        const fromBp = m.baseBp;
        const toBp = snapBase(fromBp + d);
        const applied = toBp - fromBp;
        if (applied !== 0) {
          m.baseBp = toBp;
          m.observations.push({ kind: "shift", deltaBp: applied });
          m.history.push({ quarter: state.clock.quarter, phase: m.phase, baseBp: toBp, moveBp: applied, cause: "memo" });
          reprice(m);
        }
        ctx.emit({ type: "macro/baseRateSet", quarter: state.clock.quarter, fromBp, toBp, cause: "memo", surpriseBp: 0, source });
        if (applied !== 0)
          ctx.emit({ type: "macro/curveUpdated", quarter: state.clock.quarter, curveBp: [...m.curveBp], corporateIndexBp: m.corporateIndexBp });
        return;
      }
      case "macro/adjustAdvance": {
        const d = action.deltaBp;
        if (typeof d !== "number" || !Number.isSafeInteger(d) || d === 0 || Math.abs(d) > PROB_ONE_BP)
          ctx.fail("INVALID_ARGUMENT", `deltaBp must be a non-zero integer within ±${PROB_ONE_BP}, got ${String(d)}`);
        const source = checkSource(ctx, action.source);
        m.advanceModBp = clampAbs(m.advanceModBp + d, PROB_ONE_BP);
        // Private to `seat`: carry only this card's own delta, never the running total
        // (that would reveal another holder's advisory direction).
        ctx.emit({ type: "macro/advanceAdjusted", deltaBp: d, source, seat });
        return;
      }
      case "macro/scheduleSurprise": {
        const d = checkRateDelta(ctx, action.deltaBp);
        const source = checkSource(ctx, action.source);
        // One Exchequer surprise per quarter (GAME_DESIGN §17.3: "base rate ±1 point").
        // Several true tips about the same quarter describe the same surprise, so they
        // do not add up: the first direction stands, a same-direction tip can only
        // widen it to its own size, and a contradicting one is ignored.
        const p = m.pendingSurpriseBp;
        if (p === 0) m.pendingSurpriseBp = d;
        else if (Math.sign(p) === Math.sign(d) && Math.abs(d) > Math.abs(p)) m.pendingSurpriseBp = d;
        // Private to `seat`: only its own tip, never the pending total.
        ctx.emit({ type: "macro/surpriseScheduled", deltaBp: d, source, seat });
        return;
      }
      default:
        ctx.fail("UNKNOWN_ACTION", `macro does not handle ${(action as { type: string }).type}`);
    }
  },

  onTurnStart(state, _seat, ctx) {
    if (state.modules.macro.moneySupply.length === 0) recordMoneySupply(state, ctx, 0);
  },

  onQuarterEnd(state, step, ctx) {
    switch (step) {
      case "macro":
        tick(state, ctx);
        return;
      case "gazette":
        recordMoneySupply(state, ctx, state.clock.quarter);
        return;
      default:
        return;
    }
  },

  // The macro module owns no deeds, securities or positions.
  netWorthContribution() {
    return 0;
  },

  // Macro has no player actions: Memo cards and Market Tips reach it through ctx.dispatch.
  availableActions() {
    return [];
  },
});
