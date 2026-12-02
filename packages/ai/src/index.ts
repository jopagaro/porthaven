/**
 * @lien/ai: the AI magnates of Lien & Ledger (GAME_DESIGN §16.4).
 *
 *   import { createAiDriver, rivalBrain } from "@lien/ai";
 *   const driver = createAiDriver(engine, { s1: rivalBrain("ashgrove", "hard") });
 *   const r = driver.step(state); // decides and applies one action for whoever must act
 *
 * Or call `decide(engine, state, seat, brain, memo)` to get a decision without
 * applying it (for hints, explainers or tests).
 */
export * from "./types";
export { RIVALS, RIVAL_IDS, DIFFICULTIES, CYCLE_READER_BP, LEVERAGE_POLICY_IDS, TEMPERS, leveragePolicy, makeBrain, rivalBrain, standardPersonality, temperOf, type LeveragePolicyId } from "./personalities";
export { decide, newMemo, targetLeverage, borrowRoom, actionKey, draftValue, draftTerms, COUNTER_PREFIX, cultivateTarget, MAX_DESK_ACTIONS } from "./planner";
export { seatState, bandMidCents } from "./mask";
export { politics3, raceView, planOffice, frontRunner, spendFor, allocate, pointsFor, stanceCost, passWith, moodForecast, spentThisQuarter, slantOptions, storyWorth, settleWorth, P_WIN, P_BLOCK, P_SNAP, P_CRISIS, type RaceView, type Plan, type SlantOption } from "./politics3";
export { createAiDriver, fallbackAction, playOut, type AiDriver, type StepResult } from "./controller";
export { buildView, seatDebts, type SeatView, type Debt } from "./view";
export { publicPhaseBelief, seatPhaseBelief } from "./belief";
export { auctionLimit, deedValue, stockView, motionValue } from "./valuation";
export { decisionRng, decisionKey, AI_STREAM } from "./rng";
