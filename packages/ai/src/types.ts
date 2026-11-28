/**
 * Types for the AI rivals (GAME_DESIGN §16.4).
 *
 * An AI is a utility function plus personality weights:
 *   score(action) = Σ_k w_k(personality) × feature_k(state after action)
 * with the features of §16.4 (net worth, liquidity, charter progress, council
 * influence, rating, scandal, blocking the leader, risk). Every feature delta is
 * estimated in florin-equivalents, so a score reads as "this action is worth
 * about ƒX to me".
 *
 * Difficulty scales the AI's *information* (noise on its belief about the hidden
 * cycle phase) and its *discipline* (softmax temperature, skipped actions,
 * planning horizon). It never reads hidden state: no true macro phase, no
 * other seat's scandal, no tip truthfulness, no pre-drawn market noise.
 */
import type { Action, MacroPhase } from "./engine";

export type RivalId = "ashgrove" | "vell" | "corran" | "brask" | "hollis" | "sol" | "marchetti";

/** Weights w_k on the §16.4 features. All are multipliers on florin-equivalent deltas. */
export interface Weights {
  /** Expected change in liquidation-basis net worth over the planning horizon. */
  netWorth: number;
  /** Penalty per florin that an action takes cash below the seat's buffer. */
  liquidity: number;
  /** Value placed on Ward Charter progress (building rights). */
  charter: number;
  /** Value placed on council influence and favourable votes. */
  influence: number;
  /** Value placed on keeping the credit rating (penalises leverage that would cut it). */
  rating: number;
  /** Cost per scandal point. */
  scandal: number;
  /** Value of hurting the net-worth leader (when that is not this seat). */
  blockLeader: number;
  /** Penalty on variance of outcomes (equity volatility, rent risk). */
  risk: number;
}

/** Target leverage (debt ÷ gross assets). */
export type LeverageRule =
  | { kind: "fixed"; targetBp: number }
  /** Borrow whatever capacity allows whenever there is something to build or buy; never deleverage voluntarily. */
  | { kind: "max" }
  /** The cycle-reader: L* depends on the believed phase (raised in Recovery/Expansion, cut in Overheating/Contraction). */
  | { kind: "cycle"; byPhaseBp: Record<MacroPhase, number> };

export type StockStyle = "none" | "value" | "momentum" | "utility" | "diversified";
export type PoliticsStyle = "none" | "self" | "kingmaker" | "utility" | "zoning";
export type LenderStyle = "none" | "fair" | "tricky";
export type SharkStyle = "never" | "lastResort" | "regular";

export interface Personality {
  id: string;
  name: string;
  /** One line, as in the §16.4 table. */
  style: string;
  /**
   * The `personality` string written to the seat's config. The engine's own
   * §3.4 auction bidder reads its multiplier from this (property/constants
   * PERSONALITY_BID_MULT), so it must match for named rivals; null otherwise.
   */
  configPersonality: string | null;
  weights: Weights;
  /** §3.4 personalityMult (mirrors the engine's table for named rivals). */
  bidMult: number;
  /** Extra multiplier on utilities (Widow Marchetti). */
  utilityBidMult: number;
  leverage: LeverageRule;
  stocks: StockStyle;
  /** Maximum share of net worth held in equities, bp. */
  equityCapBp: number;
  /** Buys bonds with spare cash. */
  bonds: boolean;
  /** Offers loans to other seats through the Notary (contracts). */
  lender: LenderStyle;
  /** Premium over the borrower's MBP quote when lending, bp p.a. */
  lenderPremiumBp: number;
  politics: PoliticsStyle;
  /** Lobbying budget per councillor (outstanding decayed spend), cents. */
  lobbyCapCents: number;
  /** 0..1 propensity to sue (Dmitri Sol ≈ 1). */
  litigation: number;
  harbourmaster: SharkStyle;
  /** Ever give up a deed voluntarily (pay-in-kind, contracts)? */
  sellsDeeds: boolean;
  /** Multiplier on what giving up a deed by contract costs this seat (default 1; Baron Ashgrove sells only at a steep premium). */
  deedPremium?: number;
  /** Quarters of scheduled obligations kept as a cash buffer. */
  bufferQuarters: number;
  /** Share of the worst rival rent kept in reserve, bp. */
  rentReserveBp: number;
  /** Appetite multiplier on development (building) scores. */
  buildAppetite: number;
}

export interface Difficulty {
  id: "easy" | "normal" | "hard" | "master";
  /** Weight of noise blended into the public posterior over the cycle phase (0 = the best public estimate). */
  beliefNoise: number;
  /** Softmax temperature as a fraction of the best score (0 = always the best action). */
  temperature: number;
  /** Chance (bp) of skipping an optional desk action this decision (lapses of discipline). */
  lapseBp: number;
  /** Planning horizon cap in quarters. */
  horizonQuarters: number;
}

export interface Brain {
  personality: Personality;
  difficulty: Difficulty;
}

/** Per-seat scratch memory for the current turn (never part of GameState; rebuilt from the action log on replay). */
export interface SeatMemo {
  turn: number;
  /** Optional desk actions taken this turn. */
  deskActions: number;
  /** Actions taken while a decision was pending on this seat (financing before answering). */
  pendingSide: number;
  /** Keys of actions that threw this turn (never retried this turn). */
  failed: string[];
  /** Keys of optional actions already taken this turn. */
  done: string[];
  borrowed: boolean;
  repaid: boolean;
}

export type CandidateKind = "pending" | "emergency" | "treasury" | "invest" | "finance" | "politics" | "contracts" | "court" | "misc";

export interface Candidate {
  action: Action;
  /** Utility in florin-equivalents (> 0 means worth doing). */
  score: number;
  kind: CandidateKind;
  reason: string;
}

export interface Decision {
  action: Action;
  kind: CandidateKind | "core" | "fallback";
  score: number;
  reason: string;
  /** Every candidate that was scored, best first (for debugging, explainers and tests). */
  considered: Candidate[];
}
