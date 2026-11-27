/** Small shared helpers for the politics module (no game rules live here). */
import type { ModuleContext } from "../../core/module";
import type { UtilityId } from "../../core/board";
import type { DeepReadonly, GameState, SeatId } from "../../core/types";
import { SEAT_IDS } from "../../core/types";
import type { Motion, MotionSpec, PoliticsState, SeatPolitics, UtilityPolitics } from "./state";
import { LAND_TAX_DEFAULT_BP, MOOD_START, REPUTATION_START, REPUTATION_START_HARBOUR_RAT, T_ONE_BP } from "./constants";

export type RO<T> = DeepReadonly<T>;

export function pol(state: GameState): PoliticsState {
  return state.modules.politics;
}
/**
 * Read-only view. If politics is not running (a test double with {} state), returns
 * a neutral default so other modules' calls to the query API still work.
 */
export function polR(state: Readonly<GameState>): RO<PoliticsState> {
  const p = state.modules.politics as RO<PoliticsState> | undefined;
  if (p && Array.isArray(p.councillors) && p.utilities) return p;
  return (FALLBACK ??= emptyPoliticsState());
}
let FALLBACK: RO<PoliticsState> | null = null;

export function newUtilityPolitics(id: UtilityId): UtilityPolitics {
  return {
    id,
    tBp: T_ONE_BP,
    nextTBp: null,
    nextFromQuarter: null,
    levyBp: 0,
    levyUntil: 0,
    freezeUntil: 0,
    refileFrom: 0,
    usageBonusBp: 0,
    holder: null,
    termStart: null,
    outagesThisTerm: 0,
    rateRiseBpThisTerm: 0,
    promisedCapBp: null,
    compBasisCents: null,
    lastExtensionQuarter: null,
    skipped: 0,
    skippedLast: false,
    skipUpkeep: false,
    lastOutageQuarter: null,
    municipalised: false,
    built: id !== "power",
    offBoardHolder: null,
  };
}


/** A neutral politics state with no council (used only as a read fallback and in tests). */
export function emptyPoliticsState(): PoliticsState {
  const z8 = () => [0, 0, 0, 0, 0, 0, 0, 0];
  return {
    councillors: [],
    mayor: null,
    vetoYear: null,
    challengers: {},
    campaign: {},
    agenda: [],
    history: [],
    motionSeq: 0,
    mood: MOOD_START,
    grievingUntil: 0,
    riotQuarter: null,
    landTaxBp: LAND_TAX_DEFAULT_BP,
    policeLevel: 0,
    capitalGainsTax: false,
    zoningVariances: z8(),
    rentControlFrom: z8(),
    rentControlUntil: z8(),
    liquorLicense: [false, false, false, false, false, false, false, false],
    publicHoliday: null,
    outageRound: null,
    projects: [],
    tramFeeBonusBp: 0,
    earningsBonusBp: {},
    publicWorks: {},
    editorialQuarter: null,
    utilities: {
      waterworks: newUtilityPolitics("waterworks"),
      gasLight: newUtilityPolitics("gasLight"),
      telephone: newUtilityPolitics("telephone"),
      power: newUtilityPolitics("power"),
    },
    tenders: [],
    seats: {},
    bribeLog: [],
    notices: [],
    noticeSeq: 0,
    inbound: { bankingSeq: 0, contractsRep: {}, contractsScandal: {} },
    expectedPushed: {},
    mayorFaction: null,
    policeBudgetCrimeDelta: 0,
  };
}

export function isSeat(id: unknown): id is SeatId {
  return typeof id === "string" && (SEAT_IDS as readonly string[]).includes(id);
}

export function seatInGame(state: Readonly<GameState>, id: unknown): id is SeatId {
  return isSeat(id) && state.seats.some((s) => s.id === id);
}

export function seatActive(state: Readonly<GameState>, id: SeatId): boolean {
  return state.seats.some((s) => s.id === id && s.status === "active");
}

export function defaultSeatPolitics(reputation = REPUTATION_START): SeatPolitics {
  return {
    reputation,
    scandal: 0,
    lastTabledQuarter: null,
    investigatedUntil: 0,
    auditedUntil: 0,
    marginSuspendedUntil: 0,
    boardBanUntil: 0,
    chartersSuspendedUntil: 0,
    celebratedUntil: 0,
    frozen: false,
    noTabling: false,
    missedPayment: false,
    hiddenFlows: 0,
    pardonYear: null,
    motionsPassed: 0,
    controlStreak: 0,
  };
}

export function startingReputation(background: string | null): number {
  return background === "harbourRat" ? REPUTATION_START_HARBOUR_RAT : REPUTATION_START;
}

/** The (mutable) politics record of a seat, created on first use. */
export function seatPol(state: GameState, seat: SeatId): SeatPolitics {
  const p = pol(state);
  let sp = p.seats[seat];
  if (!sp) {
    const bg = state.seats.find((s) => s.id === seat)?.background ?? null;
    sp = defaultSeatPolitics(startingReputation(bg));
    p.seats[seat] = sp;
  }
  return sp;
}

export function seatPolR(state: Readonly<GameState>, seat: SeatId): RO<SeatPolitics> {
  const sp = polR(state).seats[seat];
  if (sp) return sp;
  const bg = state.seats.find((s) => s.id === seat)?.background ?? null;
  return defaultSeatPolitics(startingReputation(bg));
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/** Vice ids are free-form; normalise "Scandal-Prone" / "scandalProne" / "scandal_prone". */
export function hasVice(state: Readonly<GameState>, seat: SeatId, vice: string): boolean {
  const i = state.seats.findIndex((s) => s.id === seat);
  const cfg = state.config.seats[i];
  if (!cfg) return false;
  const want = vice.toLowerCase().replace(/[^a-z]/g, "");
  return cfg.vices.some((v) => v.toLowerCase().replace(/[^a-z]/g, "") === want);
}

export function backgroundOf(state: Readonly<GameState>, seat: SeatId): string | null {
  return state.seats.find((s) => s.id === seat)?.background ?? null;
}

/**
 * "for N quarters" → the exclusive end quarter. During the end-of-quarter pipeline the
 * current quarter is already over, so the effect starts with the next one.
 */
export function untilAfter(state: Readonly<GameState>, quarters: number): number {
  return state.clock.quarter + quarters + (state.turn.phase === "quarterEnd" ? 1 : 0);
}

/** The next round to be played: { quarter, round }. */
export function nextRound(state: Readonly<GameState>): { quarter: number; round: number } {
  const c = state.clock;
  if (state.turn.phase === "quarterEnd" || c.round >= c.roundsPerQuarter) return { quarter: c.quarter + 1, round: 1 };
  return { quarter: c.quarter, round: c.round + 1 };
}

/** Put a motion on the agenda (no validation, no fee). */
export function addMotion(
  state: GameState,
  ctx: ModuleContext,
  spec: MotionSpec,
  sponsor: SeatId | null,
  bidCents: number,
): Motion {
  const p = pol(state);
  p.motionSeq += 1;
  const m: Motion = {
    id: `M${p.motionSeq}`,
    spec: JSON.parse(JSON.stringify(spec)) as MotionSpec,
    sponsor,
    bidCents,
    tabledQuarter: state.clock.quarter,
    tabledTurn: state.turn.turnNumber,
    seq: p.motionSeq,
    stances: {},
    bribes: [],
    editorial: 0,
    editorialBy: null,
  };
  p.agenda.push(m);
  ctx.emit({ type: "politics/motionTabled", motion: m.id, spec: m.spec, sponsor, bidCents });
  return m;
}

/** Board square of each utility franchise (the Power Station is off-board). */
export const UTILITY_SQUARE: Record<UtilityId, number | null> = { waterworks: 12, gasLight: 24, telephone: 28, power: null };
export const UTILITY_IDS: readonly UtilityId[] = ["waterworks", "gasLight", "telephone", "power"];

/**
 * The franchise holder: the deed owner of a board utility, or the tender winner of the
 * Power Station. "EXCHEQUER" means the city runs it (during a tender). null = unowned.
 */
export function franchiseHolder(state: Readonly<GameState>, id: UtilityId): string | null {
  const sq = UTILITY_SQUARE[id];
  if (sq !== null) return state.lots[sq]!.owner;
  const u = polR(state).utilities[id];
  return u.built ? u.offBoardHolder : null;
}

export function florinsOf(cents: number): number {
  return cents / 100;
}
