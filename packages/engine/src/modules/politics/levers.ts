/**
 * The chairs' levers (rules edition 3, docs/MAYORALTY.md §2.7 as changed by §4.3). The chair of a
 * company (more than half its shares) may pull its lever once a quarter, on his own turn. Every
 * lever is public.
 *
 *   PGZ  endorse himself at this quarter's election (+5 with one at-large councillor he names; he must have
 *        held the chair since the quarter began), or slant a motion ±2 (not No Confidence), or print
 *        a story on a rival whose scandal is public (Reputation −5; once per rival per 4 quarters)
 *   PWW  defer upkeep in one ward: 30% chance of an outage there at the quarter-end (mood −5, that
 *   GLC  ward's rent ×0.7 for a round, its strike chance +25%; the chair's Reputation −3 if it
 *        comes). The operator's chair may also petition rate cases (motions.ts).
 *   PTC  free fares: no fare income this quarter, mood +2, Populists +5 toward the chair
 *   FSI  lock out the men (50% they strike: the company earns nothing this quarter; mood −3;
 *   HSL  Developers +3 toward the chair), or settle the tenants' strike in the company's ward for
 *        ƒ100 of company cash (it ends now; mood +3; Reputation +2; Populists +5 toward the chair)
 *   MBP  underwrite an Infrastructure Bill: +2 from Machine and Developer councillors on it; if it
 *        passes, the bank earns 2% of the spend and Machine +5 toward the chair
 *   CHR  the Crown Club: one at-large councillor +7 toward the chair at this quarter's election
 *
 * Every entry point is reached only under edition 3; `race.levers` never exists in editions 1–2.
 */
import { WARDS, type UtilityId, type WardId } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { formatFlorins, roundHalfEven, type Cents } from "../../math/money";
import { nextFloat } from "../../math/rng";
import { isWardOnStrike } from "../events/queries";
import {
  DEFER_OUTAGE_CHANCE,
  DEFER_OUTAGE_REPUTATION,
  EMPLOYER_WARD,
  FREE_FARES_MOOD,
  FREE_FARES_POPULIST,
  LEVER_TICKERS,
  LOCKOUT_DEVELOPER,
  LOCKOUT_MOOD,
  LOCKOUT_STRIKE_CHANCE,
  MAYORALTY_STREAM,
  MOOD_OUTAGE,
  OPERATOR_UTILITY,
  PROJECTS,
  SCANDAL_VISIBLE,
  SETTLE_COST,
  SETTLE_MOOD,
  SETTLE_POPULIST,
  SETTLE_REPUTATION,
  STORY_EVERY_QUARTERS,
  STORY_REPUTATION,
  UNDERWRITE_FEE_BP,
  UNDERWRITE_MACHINE,
  UNDERWRITE_POINTS,
} from "./constants";
import { hasTrait } from "./council";
import { pgzChairAtQuarterStart, race, raceR, standingSeats } from "./mayoralty";
import { addReputation } from "./reputation";
import type { Councillor, LeverKind, LeverRecord, LeversState, Motion, Trait } from "./state";
import { moodChange, utilityInfo } from "./utilities";
import { nextRound, pol, polR, seatPolR, type RO } from "./util";
import { safeDispatch, sendEffect } from "./outbound";

type S = Readonly<GameState>;
interface Problem {
  code: string;
  msg: string;
}
const bad = (code: string, msg: string): Problem => ({ code, msg });

export const LEVER_OF: Readonly<Record<string, readonly LeverKind[]>> = {
  PGZ: ["endorse", "slant", "story"],
  PWW: ["deferUpkeep"],
  GLC: ["deferUpkeep"],
  PTC: ["freeFares"],
  FSI: ["lockOut", "settleStrike"],
  HSL: ["lockOut", "settleStrike"],
  MBP: ["underwrite"],
  CHR: ["crownClub"],
};

const LOG_LENGTH = 40;

export function newLeversState(): LeversState {
  return { used: {}, log: [], story: {}, deferred: {}, wardOutage: null, freeFares: null, struck: {}, underwrite: {}, fees: {} };
}

export function levers(state: GameState): LeversState {
  const r = race(state);
  return (r.levers ??= newLeversState());
}

export function leversR(state: S): RO<LeversState> | null {
  return raceR(state)?.levers ?? null;
}

/** The chair of a company: the seat holding more than half its shares, or null. */
export function chairOf(state: S, ticker: string): SeatId | null {
  const out = state.shares?.outstanding?.[ticker] ?? 0;
  if (out <= 0) return null;
  for (const s of state.seats) if (s.status === "active" && (state.shares.holdings[s.id]?.[ticker] ?? 0) * 2 > out) return s.id;
  return null;
}

/** Each of a trait's sitting councillors moves `points` toward (or against) `seat`, as a decaying favour. */
export function traitCredit(state: GameState, seat: SeatId, trait: Trait, points: number): void {
  if (points === 0) return;
  for (const c of pol(state).councillors) if (!c.vacant && hasTrait(c, trait)) c.bonus[seat] = (c.bonus[seat] ?? 0) + points * 1000;
}

function remember(state: GameState, rec: LeverRecord): LeverRecord {
  const l = levers(state);
  l.log.push(rec);
  if (l.log.length > LOG_LENGTH) l.log.splice(0, l.log.length - LOG_LENGTH);
  return l.log[l.log.length - 1]!;
}

/** The company's lever is spent for this quarter (the Gazette also counts the editorial). */
export function leverUsed(state: S, ticker: string): boolean {
  const q = state.clock.quarter;
  if (leversR(state)?.used[ticker] === q) return true;
  return ticker === "PGZ" && polR(state).editorialQuarter === q;
}

/** The quarter's Mayor election is due at this quarter-end: a fourth quarter, or a No Confidence motion on the agenda. */
export function electionQuarter(state: S): boolean {
  return state.clock.quarterOfYear === 4 || polR(state).agenda.some((m) => m.spec.kind === "noConfidence");
}

// ------------------------------------------------------------------ Validation

export interface LeverArgs {
  ticker: string;
  lever: LeverKind;
  motion?: string;
  slant?: 1 | -1;
  target?: SeatId;
  ward?: WardId;
  councillor?: string;
}

/** Why `seat` may not pull this lever now (beyond the desk, the Gaol and conditions), or null. */
export function leverProblem(state: S, seat: SeatId, a: LeverArgs): Problem | null {
  const t = a.ticker;
  if (!(LEVER_TICKERS as readonly string[]).includes(t)) return bad("INVALID_ARGUMENT", `no lever for ${String(t)}`);
  if (!LEVER_OF[t]!.includes(a.lever)) return bad("INVALID_ARGUMENT", `${t} has no lever "${String(a.lever)}"`);
  if (chairOf(state, t) !== seat) return bad("POLITICS_NOT_CHAIR", `only the chair of ${t} (more than half its shares) may use its lever`);
  if (state.clock.quarter < seatPolR(state, seat).boardBanUntil) return bad("POLITICS_BANNED", "under indictment: barred from company boards");
  if (leverUsed(state, t)) return bad("POLITICS_LIMIT", `${t}'s lever is already used this quarter`);
  const p = polR(state);
  const q = state.clock.quarter;
  switch (a.lever) {
    case "endorse":
      if (!electionQuarter(state)) return bad("POLITICS_MOOT", "no election of a Mayor at this quarter-end");
      if (pgzChairAtQuarterStart(state) !== seat) return bad("POLITICS_LIMIT", "only a chair who held the Gazette when the quarter began may endorse");
      if (!standingSeats(state).includes(seat)) return bad("POLITICS_MOOT", "you are not standing at this election");
      {
        const c = p.councillors.find((x) => x.id === a.councillor);
        if (!c || c.vacant || c.ward !== null) return bad("INVALID_ARGUMENT", "name a sitting at-large councillor");
      }
      return null;
    case "slant": {
      const m = p.agenda.find((x) => x.id === a.motion);
      if (!m) return bad("INVALID_ARGUMENT", "no such pending motion");
      if (m.spec.kind === "noConfidence") return bad("ILLEGAL_ACTION", "the Gazette may not slant a Motion of No Confidence");
      if (a.slant !== 1 && a.slant !== -1) return bad("INVALID_ARGUMENT", "slant must be ±1");
      return null;
    }
    case "story": {
      const r = a.target;
      if (!r || r === seat || !state.seats.some((s) => s.id === r && s.status === "active")) return bad("INVALID_ARGUMENT", "name a rival in the game");
      if (seatPolR(state, r).scandal < SCANDAL_VISIBLE) return bad("POLITICS_MOOT", "his scandal is not public");
      const last = leversR(state)?.story[r];
      if (last !== undefined && q - last < STORY_EVERY_QUARTERS) return bad("POLITICS_LIMIT", `one story on him every ${STORY_EVERY_QUARTERS} quarters: next in quarter ${last + STORY_EVERY_QUARTERS}`);
      return null;
    }
    case "deferUpkeep": {
      const u = OPERATOR_UTILITY[t]!;
      if (!p.utilities[u].built || p.utilities[u].municipalised) return bad("POLITICS_MOOT", `${utilityInfo(u).name} is not run by the company`);
      if (typeof a.ward !== "number" || !Number.isInteger(a.ward) || a.ward < 1 || a.ward > 8) return bad("INVALID_ARGUMENT", "name a ward");
      return null;
    }
    case "freeFares":
      return null;
    case "lockOut":
      return null;
    case "settleStrike": {
      const w = EMPLOYER_WARD[t]!;
      if (!isWardOnStrike(state, w)) return bad("POLITICS_MOOT", `no tenants' strike in ${WARDS[w - 1]!.name}`);
      if ((state.ledger.cash[t] ?? 0) < SETTLE_COST) return bad("INSUFFICIENT_FUNDS", `${t} has not ${formatFlorins(SETTLE_COST)} in cash`);
      return null;
    }
    case "underwrite": {
      const m = p.agenda.find((x) => x.id === a.motion);
      if (!m || m.spec.kind !== "infrastructure") return bad("INVALID_ARGUMENT", "no such Infrastructure Bill on the agenda");
      if (leversR(state)?.underwrite[m.id]) return bad("POLITICS_MOOT", "that bill is already underwritten");
      return null;
    }
    case "crownClub": {
      const c = p.councillors.find((x) => x.id === a.councillor);
      if (!c || c.vacant || c.ward !== null) return bad("INVALID_ARGUMENT", "name a sitting at-large councillor");
      return null;
    }
  }
  return bad("INVALID_ARGUMENT", "unknown lever");
}

// ------------------------------------------------------------------ Pulling a lever

export function pullLever(state: GameState, ctx: ModuleContext, seat: SeatId, a: LeverArgs): void {
  const l = levers(state);
  const p = pol(state);
  const q = state.clock.quarter;
  l.used[a.ticker] = q;
  let target: string | number | null = null;
  let outcome: string | null = null;
  switch (a.lever) {
    case "endorse":
      race(state).endorse = { seat, quarter: q, councillor: a.councillor! };
      target = a.councillor!;
      break;
    case "slant": {
      const m = p.agenda.find((x) => x.id === a.motion)!;
      m.editorial = a.slant!;
      m.editorialBy = seat;
      p.editorialQuarter = q;
      ctx.emit({ type: "politics/editorial", seat, motion: m.id, slant: a.slant! });
      target = m.id;
      break;
    }
    case "story": {
      const r = a.target!;
      l.story[r] = q;
      addReputation(state, ctx, r, STORY_REPUTATION, "the Gazette prints a story");
      sendEffect(state, ctx, "scandalStory", { seat: r }, [{ type: "bourse/news", kind: "scandalStory", count: 1 }]);
      target = r;
      break;
    }
    case "deferUpkeep": {
      const u = OPERATOR_UTILITY[a.ticker]!;
      l.deferred[u] = { ward: a.ward!, quarter: q, seat };
      target = a.ward!;
      break;
    }
    case "freeFares":
      l.freeFares = q;
      moodChange(state, ctx, FREE_FARES_MOOD, "free fares on the trams");
      traitCredit(state, seat, "populist", FREE_FARES_POPULIST);
      break;
    case "lockOut": {
      const struck = nextFloat(ctx.rng(MAYORALTY_STREAM)) < LOCKOUT_STRIKE_CHANCE;
      if (struck) l.struck[a.ticker] = q;
      outcome = struck ? "struck" : "not struck";
      moodChange(state, ctx, LOCKOUT_MOOD, `${a.ticker} locks out its men`);
      traitCredit(state, seat, "developer", LOCKOUT_DEVELOPER);
      break;
    }
    case "settleStrike": {
      const w = EMPLOYER_WARD[a.ticker]!;
      ctx.transfer(a.ticker, "ECONOMY", SETTLE_COST, "politics:strikeSettlement", { ref: String(w) });
      safeDispatch(ctx, { type: "events/endStrike", ward: w, reason: "settled" });
      moodChange(state, ctx, SETTLE_MOOD, `strike settled in ${WARDS[w - 1]!.name}`);
      addReputation(state, ctx, seat, SETTLE_REPUTATION, "settled a strike");
      traitCredit(state, seat, "populist", SETTLE_POPULIST);
      target = w;
      break;
    }
    case "underwrite":
      l.underwrite[a.motion!] = seat;
      target = a.motion!;
      break;
    case "crownClub":
      race(state).club = { councillor: a.councillor!, seat, quarter: q };
      target = a.councillor!;
      break;
  }
  const rec = remember(state, { ticker: a.ticker, lever: a.lever, seat, quarter: q, target, outcome });
  ctx.emit({ type: "politics/leverPulled", lever: { ...rec } });
}

// ------------------------------------------------------------------ Quarter-end and the council

/** Step 3: the deferred-upkeep outage rolls, one per utility deferred this quarter. */
export function rollDeferredUpkeep(state: GameState, ctx: ModuleContext): void {
  const l = leversR(state);
  if (!l) return;
  const q = state.clock.quarter;
  for (const u of ["waterworks", "gasLight"] as UtilityId[]) {
    const d = levers(state).deferred[u];
    if (!d) continue;
    delete levers(state).deferred[u];
    if (d.quarter !== q) continue;
    const hit = nextFloat(ctx.rng(MAYORALTY_STREAM)) < DEFER_OUTAGE_CHANCE;
    const ticker = Object.keys(OPERATOR_UTILITY).find((t) => OPERATOR_UTILITY[t] === u)!;
    const rec = [...levers(state).log].reverse().find((r) => r.lever === "deferUpkeep" && r.ticker === ticker && r.quarter === q);
    if (rec) rec.outcome = hit ? "outage" : "no outage";
    if (hit) {
      const name = utilityInfo(u).name;
      moodChange(state, ctx, MOOD_OUTAGE, `${name} outage in ${WARDS[d.ward - 1]!.name}`);
      sendEffect(state, ctx, "priceShock", { ticker, pctBp: -1000 }, [{ type: "bourse/shock", ticker, bp: -1000, target: "price" }]);
      sendEffect(state, ctx, "outage", { utility: u }, [{ type: "events/reportOutage", ward: d.ward, utility: u }]);
      levers(state).wardOutage = { ward: d.ward, ...nextRound(state) } as LeversState["wardOutage"];
      if (state.seats.some((s) => s.id === d.seat && s.status === "active")) addReputation(state, ctx, d.seat, DEFER_OUTAGE_REPUTATION, `deferred upkeep: ${name} outage`);
    }
    ctx.emit({ type: "politics/wardOutage", utility: u, ward: d.ward, seat: d.seat, outage: hit });
  }
}

/** The underwriting term on a vote: +2 from a Machine or Developer councillor on an underwritten bill. */
export function underwriteMu(state: S, c: RO<Councillor>, m: RO<Motion>): number {
  const l = leversR(state);
  if (!l || !l.underwrite[m.id]) return 0;
  return hasTrait(c, "machine") || hasTrait(c, "developer") ? UNDERWRITE_POINTS : 0;
}

/** A passed Infrastructure Bill MBP underwrote: the 2% fee (the city pays; the bank earns it next quarter) and Machine +5. */
export function underwritePassed(state: GameState, ctx: ModuleContext, m: RO<Motion>): void {
  const l = leversR(state);
  const chair = l?.underwrite[m.id];
  if (!chair || m.spec.kind !== "infrastructure") return;
  const fee = roundHalfEven((PROJECTS[m.spec.project].spend * UNDERWRITE_FEE_BP) / 10000);
  const q = String(state.clock.quarter);
  if (fee > 0) {
    ctx.transfer("EXCHEQUER", "ECONOMY", fee, "politics:underwritingFee", { ref: m.id });
    levers(state).fees[q] = (levers(state).fees[q] ?? 0) + fee;
  }
  if (state.seats.some((s) => s.id === chair && s.status === "active")) traitCredit(state, chair, "machine", UNDERWRITE_MACHINE);
  delete levers(state).underwrite[m.id];
  ctx.emit({ type: "politics/underwritingFee", motion: m.id, seat: chair, cents: fee });
}

/** Forget underwriting on motions that have left the agenda. */
export function pruneUnderwriting(state: GameState): void {
  const l = leversR(state);
  if (!l) return;
  const live = new Set(polR(state).agenda.map((m) => m.id));
  for (const id of Object.keys(l.underwrite)) if (!live.has(id)) delete levers(state).underwrite[id];
  for (const k of Object.keys(l.fees)) if (Number(k) < state.clock.quarter - 2) delete levers(state).fees[k];
}

// ------------------------------------------------------------------ Readers for the bourse and property

export interface LeverEarnings {
  /** PTC carried passengers free this quarter: no fare income. */
  noFares: boolean;
  /** The company's men struck after a lock-out this quarter: it earns nothing. */
  struck: boolean;
  /** MBP's underwriting fees earned this quarter, cents (added after the company scale). */
  feeCents: Cents;
}

export function leverEarnings(state: S, ticker: string): LeverEarnings {
  const l = leversR(state);
  const q = state.clock.quarter;
  if (!l) return { noFares: false, struck: false, feeCents: 0 };
  return {
    noFares: ticker === "PTC" && l.freeFares === q,
    struck: l.struck[ticker] === q,
    feeCents: ticker === "MBP" ? (l.fees[String(q - 1)] ?? 0) : 0,
  };
}

/** Rent factor in a ward this round from a deferred-upkeep outage (−30%), bp. */
export function wardOutageFactorBp(state: S, ward: number): number {
  const w = leversR(state)?.wardOutage;
  if (!w || w.ward !== ward || w.quarter !== state.clock.quarter || w.round !== state.clock.round || state.turn.phase === "quarterEnd") return 10000;
  return 7000;
}

/** The levers `seat` chairs, with the companies (for the Docket). */
export function chairedLevers(state: S, seat: SeatId): string[] {
  return (LEVER_TICKERS as readonly string[]).filter((t) => chairOf(state, t) === seat);
}
