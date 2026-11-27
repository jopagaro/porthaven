/** @lien/sim: headless games, CRN tournaments and the ECONOMY_MATH §14.1 leverage test. */
export { engine, playGame, type GameOutcome, type GameSpec, type SeatOutcome, type SeatSpec } from "./game";
export { crnSchedule, interleave, type Job } from "./schedule";
export { runJob, brainFor, type JobResult } from "./run";
export { policyStats, verdict, calibration, phaseHeatmap, type PolicyStats, type Verdict, type Calibration } from "./analysis";
export { buildReport } from "./report";
export { probeMoney, mergeFlows, cagr, phaseGrowth, journalMoneyFlows, type MoneyProbeResult, type MoneyProbeSpec, type ReasonFlow } from "./money";
