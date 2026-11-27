/**
 * The one place the AI imports the engine from. Core API from the package root;
 * public readers from the owning module (the AI only reads what any player could
 * see on the table: prices, ratings, deeds, the council's dispositions, the
 * Exchequer's published record and its own books).
 */
export {
  BOARD,
  DEV_LEVELS,
  STREET_SQUARES,
  TRAM_SQUARES,
  UTILITY_SQUARES,
  WARDS,
  createRng,
  detExp,
  hashString,
  isEngineError,
  nextFloat,
  nextInt,
  printedRent,
  tramFee,
  type Action,
  type Cents,
  type DevLevel,
  type DocketItem,
  type Engine,
  type EntityId,
  type GameState,
  type PendingDecision,
  type Position,
  type RngState,
  type SeatId,
  type StreetSquare,
} from "@lien/engine";

export { PHASES, START_POINT, STATE_COUNT, publicBelief, stateAt, phaseParams, type MacroPhase } from "@lien/engine/src/modules/macro/index";
export { refPriceCents, companyOf, bourseOf } from "@lien/engine/src/modules/bourse/market";
export { trailingEps, peCyclical, peUtility } from "@lien/engine/src/modules/bourse/company";
export { currentRating, termLoanQuote } from "@lien/engine/src/modules/banking/credit";
export { assessedValue, charterHolder } from "@lien/engine/src/modules/property/calc";
export { polR, franchiseHolder } from "@lien/engine/src/modules/politics/util";
export { disposition, councillorViews } from "@lien/engine/src/modules/politics/council";
export { cs } from "@lien/engine/src/modules/contracts/assets";
export type { Rating } from "@lien/engine/src/modules/banking/state";
export type { ContractDraft, Clause } from "@lien/engine/src/modules/contracts/dsl";
export type { MotionSpec } from "@lien/engine/src/modules/politics/state";
