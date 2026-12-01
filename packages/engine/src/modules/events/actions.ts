/**
 * Events module actions and events. Every action type starts with "events/" (that is
 * how the reducer routes it); every event type also starts with "events/".
 * Player actions carry the acting `seat`. Internal actions (only ctx.dispatch may
 * send them) are listed in INTERNAL_ACTIONS.
 */
import type { Cents } from "../../math/money";
import type { SeatId } from "../../core/types";
import type { CityInputs, Condition, ConditionKind, DeckName, Effect, GaolOffence, GazetteEdition, InsurancePolicy, PolicyKind, TipCard, TipSource } from "./state";

export type LawyerTierId = 0 | 1 | 2 | 3;
export type DisasterKind = "harbourFire" | "greatFlood" | "gasExplosion" | "tramDerailment" | "influenza" | "riot";
export type LossCause = "fire" | "riot" | "flood" | "arson" | "explosion";

/** Actions a player (or AI) may submit. */
export type EventsPlayerAction =
  | { type: "events/assessorChoice"; seat: SeatId; choice: "flat" | "percent" }
  | { type: "events/setAssessorPreference"; seat: SeatId; preference: "ask" | "flat" | "percent" }
  | { type: "events/payBail"; seat: SeatId }
  | { type: "events/lawyerAppeal"; seat: SeatId; tier: LawyerTierId }
  | { type: "events/buyInsurance"; seat: SeatId; policy: PolicyKind; target: number | null }
  | { type: "events/cancelInsurance"; seat: SeatId; policyId: string }
  | { type: "events/concedeStrike"; seat: SeatId; ward: number }
  | { type: "events/hireStrikebreakers"; seat: SeatId; ward: number }
  | { type: "events/tenderBid"; seat: SeatId; cents: Cents }
  | { type: "events/sendFlowers"; seat: SeatId; to: SeatId };

/** Actions only other modules may send (ctx.dispatch). */
export type EventsInternalAction =
  | { type: "events/drawCard"; seat: SeatId; deck: DeckName; source?: TipSource }
  | { type: "events/addCondition"; seat: SeatId; condition: ConditionKind; duration?: number; source?: string }
  | { type: "events/removeCondition"; seat: SeatId; condition: ConditionKind; reason?: string }
  | { type: "events/sendToGaol"; seat: SeatId; offence: GaolOffence }
  | { type: "events/release"; seat: SeatId; reason: string }
  | { type: "events/pardon"; seat: SeatId }
  | { type: "events/sendToInfirmary"; seat: SeatId; cause: string }
  | { type: "events/insuranceClaim"; seat: SeatId; square: number; levelsLost: number; cause: LossCause; complained?: boolean }
  | { type: "events/rentLost"; seat: SeatId; ward: number; cents: Cents; cause: "strike" | "breakIn" }
  | { type: "events/reportOutage"; ward: number | null; utility?: string }
  | { type: "events/reportUpkeepSkipped"; utility: string }
  | { type: "events/adjustCrime"; ward: number | null; delta: number }
  | { type: "events/setInputs"; inputs: Partial<CityInputs> }
  | { type: "events/policePayoff"; seat: SeatId; throughQuarter: number | null }
  | { type: "events/triggerDisaster"; kind: DisasterKind }
  | { type: "events/startStrike"; ward: number; rounds: number; cause: string }
  /** Banking's receiver paid `paidCents` toward an events-owned position (Clerical Error repayment) — §15 waterfall. */
  | { type: "events/settleClaim"; position: string; paidCents: Cents; claimCents: Cents }
  /** Edition 3 (politics): a chair settled the ward's tenants' strike. */
  | { type: "events/endStrike"; ward: number; reason: string }
  /** Edition 3 (politics): a hired fire takes `levels` off a lot (insurance claimed as for any fire). */
  | { type: "events/damageBuilding"; square: number; levels: number; cause: LossCause };

/** Every player action type (anything else that is not internal is unknown). */
export const PLAYER_ACTIONS: readonly EventsPlayerAction["type"][] = [
  "events/assessorChoice",
  "events/setAssessorPreference",
  "events/payBail",
  "events/lawyerAppeal",
  "events/buyInsurance",
  "events/cancelInsurance",
  "events/concedeStrike",
  "events/hireStrikebreakers",
  "events/tenderBid",
  "events/sendFlowers",
];

export type EventsAction = EventsPlayerAction | EventsInternalAction;

export const INTERNAL_ACTIONS: readonly EventsInternalAction["type"][] = [
  "events/drawCard",
  "events/addCondition",
  "events/removeCondition",
  "events/sendToGaol",
  "events/release",
  "events/pardon",
  "events/sendToInfirmary",
  "events/insuranceClaim",
  "events/rentLost",
  "events/reportOutage",
  "events/reportUpkeepSkipped",
  "events/adjustCrime",
  "events/setInputs",
  "events/policePayoff",
  "events/triggerDisaster",
  "events/startStrike",
  "events/settleClaim",
  "events/endStrike",
  "events/damageBuilding",
];

export type EventsEvent =
  | { type: "events/cardDrawn"; seat: SeatId; deck: "gazette" | "memo"; card: number; title: string; text: string }
  /** Public event: the tip without its `truthful` flag (which only the engine may know). */
  | { type: "events/tipReceived"; seat: SeatId; tip: Omit<TipCard, "truthful"> }
  | { type: "events/deckShuffled"; deck: DeckName; cards: number }
  | { type: "events/effect"; effect: Effect }
  | { type: "events/conditionAdded"; seat: SeatId; condition: Condition }
  | { type: "events/conditionRemoved"; seat: SeatId; kind: ConditionKind; reason: string }
  | { type: "events/rollSkipped"; seat: SeatId; reason: ConditionKind }
  | { type: "events/gaolEntered"; seat: SeatId; offence: GaolOffence; bail: Cents; maxTurns: number }
  | { type: "events/gaolAttempt"; seat: SeatId; attempt: number; doubles: boolean }
  | { type: "events/gaolReleased"; seat: SeatId; reason: string; bailPaid: Cents }
  | { type: "events/appealHeard"; seat: SeatId; tier: LawyerTierId; fee: Cents; chanceBp: number; success: boolean }
  | { type: "events/infirmaryAdmitted"; seat: SeatId; cause: string; bill: Cents }
  | { type: "events/infirmaryDischarged"; seat: SeatId }
  | { type: "events/flowersSent"; from: SeatId; to: SeatId }
  | { type: "events/taxCharged"; seat: SeatId; tax: "assessor" | "luxuryLevy"; cents: Cents; choice: "flat" | "percent" | null; penalty: Cents }
  | { type: "events/insurance"; what: "bought" | "renewed" | "lapsed" | "cancelled"; policy: InsurancePolicy }
  | { type: "events/insurancePaid"; seat: SeatId; policyId: string; cents: Cents; cause: string }
  | { type: "events/crimeUpdated"; crime: number[] }
  | { type: "events/breakIn"; seat: SeatId; square: number; lost: Cents; reimbursed: Cents }
  | { type: "events/strikeStarted"; ward: number; rounds: number; cause: string }
  | { type: "events/strikeEnded"; ward: number; reason: string }
  | { type: "events/disaster"; kind: DisasterKind; wards: number[] }
  | { type: "events/buildingDamaged"; square: number; owner: string | null; from: number; to: number; cause: string; insured: boolean }
  | { type: "events/tenderOpened"; drawer: SeatId; seats: SeatId[] }
  | { type: "events/tenderAwarded"; winner: SeatId | null; cents: Cents }
  | { type: "events/requisitioned"; seat: SeatId; square: number; cents: Cents }
  | { type: "events/cityCondition"; kind: "grievingPublic"; active: boolean }
  | { type: "events/gazetteEdition"; edition: GazetteEdition };

/** Answers to a pending decision (GAME_DESIGN §3.7); every other events action is own-turn. */
export const ANSWER_ACTIONS: readonly EventsPlayerAction["type"][] = ["events/assessorChoice", "events/tenderBid"];
