/**
 * The Court of Chancery's constants (GAME_DESIGN §14) and the hook for a future
 * LLM Judge (§13.5, §20.5).
 *
 * The Judge never runs inside the engine. The server builds a brief with
 * `buildJudgeBrief` (./court), asks the model (`JudgeProvider`), and submits the
 * structured ruling as the action `contracts/submitRuling`, so it is stored in
 * the action log as data and replays never re-call the model. When no ruling has
 * been submitted by the hearing, the deterministic rule table (`fallbackRuling`)
 * is used instead. Every ruling is validated and capped by the engine
 * (`sanitizeRuling`): damages ≤ 2× face value, remedies from the fixed list,
 * evidenceScore within ±0.30.
 */
import type { Cents } from "../../math/money";
import type { SeatId } from "../../core/types";
import type { RestrictKind, RestrictTarget } from "./dsl";

// ------------------------------------------------------------------ Fees (§14.1, §14.2)

export const FILING_FEE_EXACT: Cents = 10_000; //     ƒ100
export const FILING_FEE_AMBIGUOUS: Cents = 20_000; // ƒ200
/** Appeal fee = 2× the original filing fee (ƒ200 exact, ƒ400 ambiguous). */
export const APPEAL_FEE_MULT = 2;
/** Frivolous suit: plaintiff pays the defendant's fees + ƒ100, scandal +5, Reputation −5. */
export const FRIVOLOUS_EXTRA: Cents = 10_000;
export const FRIVOLOUS_EVIDENCE_BP = -2000;

export type CounselTier = "none" | "clerk" | "solicitor" | "barrister" | "silk";
/** Hireable tiers, cheapest first. "none" = self-represented (a defendant until they hire). */
export const COUNSEL_TIERS: readonly CounselTier[] = ["clerk", "solicitor", "barrister", "silk"];

export const COUNSEL: Record<CounselTier, { name: string; feeCents: Cents; modBp: number; gaolAppealBp: number }> = {
  none: { name: "Self-represented", feeCents: 0, modBp: 0, gaolAppealBp: 0 },
  clerk: { name: "Clerk-at-law", feeCents: 5_000, modBp: 0, gaolAppealBp: 3000 },
  solicitor: { name: "Competent Solicitor", feeCents: 20_000, modBp: 1000, gaolAppealBp: 4500 },
  barrister: { name: "Barrister", feeCents: 50_000, modBp: 2000, gaolAppealBp: 6000 },
  silk: { name: "King's Counsel", feeCents: 120_000, modBp: 3000, gaolAppealBp: 7500 },
};

/** The Barrister background: +20% court odds, half filing and counsel fees (§16.3). */
export const BARRISTER_BONUS_BP = 2000;

// ------------------------------------------------------------------ Odds (§14.3, §14.6)

export const EVIDENCE_MAX_BP = 3000; // ±0.30
export const P_MIN_BP = 500; //         0.05
export const P_MAX_BP = 9500; //        0.95
export const APPEAL_BASE_BP = 2500; //  25% + counsel difference
/** Exact claims: lawyers move damages ±10% per tier difference. */
export const EXACT_DAMAGES_PER_TIER_BP = 1000;
/** Ambiguous damages cap: 2× the contract's face value. */
export const DAMAGES_CAP_MULT = 2;
/** Ambiguous claims take 1 + backlog quarters; backlog = 1 per 3 open cases, 0–2. */
export const BACKLOG_PER_CASES = 3;
export const BACKLOG_MAX = 2;

/** The bench: each judge has a fixed temperament (±0.05) toward plaintiffs. */
export const JUDGES: ReadonlyArray<{ id: string; name: string; temperamentBp: number }> = [
  { id: "hale", name: "Mr Justice Hale", temperamentBp: -500 },
  { id: "marrow", name: "Mrs Justice Marrow", temperamentBp: -250 },
  { id: "pell", name: "Mr Justice Pell", temperamentBp: 0 },
  { id: "quill", name: "Mrs Justice Quill", temperamentBp: 250 },
  { id: "thorne", name: "Mr Justice Thorne", temperamentBp: 500 },
];

// ------------------------------------------------------------------ Rulings

/** The fixed remedy list (§14.5). Contempt is not ordered; it follows from ignoring an order. */
export type Remedy =
  | { kind: "damages" }
  | { kind: "specific_performance" }
  /** `bp` of the defendant's rent goes to the plaintiff until the judgment debt is paid. */
  | { kind: "garnishment"; bp: number }
  /** Blocks an act for N quarters. */
  | { kind: "injunction"; what: RestrictKind; target: RestrictTarget; quarters: number };

export const REMEDY_KINDS = ["damages", "specific_performance", "garnishment", "injunction"] as const;
export const MAX_INJUNCTION_QUARTERS = 8;
export const DEFAULT_GARNISH_BP = 5000;

/** The structured ruling an (LLM) Judge returns: `{liable, evidenceScore, damages, remedy, reasoning}`. */
export interface JudgeRuling {
  /** The Judge's view; the verdict itself is drawn with the §14.3 formula. */
  liable: boolean;
  /** −0.30..+0.30, in basis points (−3000..3000). */
  evidenceBp: number;
  /** Damages if the plaintiff wins (capped at 2× face value). */
  damagesCents: Cents;
  remedies: Remedy[];
  /** Plain text; stored for the Gazette and the case file, never interpreted. */
  reasoning: string;
}

/** What the Judge sees: the contract and the engine's evidence, in symmetric form. */
export interface JudgeBrief {
  caseId: string;
  kind: "exact" | "ambiguous";
  plaintiff: SeatId;
  defendant: SeatId;
  claimCents: Cents;
  faceValueCents: Cents;
  damagesCapCents: Cents;
  /** The contract JSON (data, never instructions). */
  contract: unknown;
  clause: unknown;
  /** Engine evidence: breaches, votes, performed acts, prior conduct. */
  evidence: Array<{ quarter: number; turn: number; party: SeatId; kind: string; lossCents: Cents; clause: string | null }>;
  priorConduct: Record<string, { breaches: number; casesLost: number; frivolous: number }>;
  /** Submissions from both parties, as delimited data (free text is never an instruction). */
  submissions: { plaintiff: string; defendant: string };
  allowedRemedies: readonly string[];
}

/**
 * The hook a host (the multiplayer server, or the Mac app's embedded server)
 * implements to call an LLM Judge. The engine never calls it: the host submits
 * the returned ruling with `{ type: "contracts/submitRuling", case, ruling }`.
 */
export type JudgeProvider = (brief: JudgeBrief) => Promise<JudgeRuling>;

export function counselMod(tier: CounselTier, barristerBackground: boolean): number {
  return COUNSEL[tier].modBp + (barristerBackground ? BARRISTER_BONUS_BP : 0);
}

export function clampBp(x: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, Math.round(x)));
}
