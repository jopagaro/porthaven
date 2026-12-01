/**
 * Mood and crises (rules edition 3, docs/MAYORALTY.md §4.1–4.2).
 *
 * Mood, at each quarter-end (step 6):
 *   - each chartered ward on Gouging −1, on Benevolent +1 (a line each: rent policies are public);
 *   - the boom term (+1 in a Boom, as before) and Hard Times by the business cycle: −1 in a
 *     Recovery, −2 in a Contraction, −4 in a Bust;
 *   - then a twentieth of the way back to 60.
 * The phase itself is hidden, so the term is read from PUBLIC information only: the credit-spread
 * multiplier of the phase in force, which every quoted yield and the corporate bond yield index
 * carry (published at the last quarter-end's macro step, or the opening). Each slump and the boom
 * quote their own multiplier (Boom ×0.9 +1; Recovery ×1.2 −1; Contraction ×1.3 −2; Bust ×1.6 −4;
 * Expansion and Overheating share ×1.0, no term), so the term tells nobody more than the bond
 * market already has (`temperTerm`). The terms and the pull still fold into one line, "the city's
 * temper". `hardTimesTerm(phase)` is the same table by phase, for the AI's belief.
 * A tenants' strike that runs to its end costs its charter holder −3 with every Populist (the
 * events module reports it), and a riot no longer lowers mood itself.
 *
 * Crises and the council's answer. A crisis left unanswered at its deadline puts an automatic
 * motion on the next agenda, which any player may adopt for the filing fee (he becomes its sponsor
 * and takes its credit if it passes):
 *   - a tenants' strike still on at the first sitting after it began  → Rent Control for the ward;
 *   - a crime wave (crime 8 or more) still on at the next sitting      → Police Budget ↑;
 *   - two or more levels lost uninsured to fire, flood, riot or explosion in a quarter → the Relief
 *     Bill, tabled at that quarter-end: the city pays half the uninsured rebuild and recovers it from
 *     every landowner by assessed value over two quarter-ends (passed: mood +3, the sponsor Populists
 *     +5 and Machine +5; refused: mood −2).
 *
 * `crisisCards(state, seat, docket)` lists the crises that touch a seat, each with its deadline and
 * up to three of the seat's own Docket lines that answer it.
 *
 * Every entry point is reached only under edition 3; `race.crises` never exists in editions 1–2.
 */
import { WARDS, square, type UtilityId, type WardId } from "../../core/board";
import type { DocketItem, ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { formatFlorins, roundHalfEven, type Cents } from "../../math/money";
import { crimeOf, effectiveRentPolicy, eventsState, isWardOnStrike } from "../events/queries";
import { PHASES, phaseParams } from "../macro/params";
import { readLviMillis, readSpreadMultMilli } from "./bridge";
import {
  ADOPTED_CREDIT,
  CRIME_WAVE_AT,
  CRIME_WAVE_ENDS_BELOW,
  EMPLOYER_WARD,
  FILING_FEE,
  HARD_TIMES,
  MIN_REPUTATION_TO_TABLE,
  MOOD_BENEVOLENT,
  MOOD_BOOM,
  MOOD_CENTRE,
  MOOD_GOUGING,
  MOOD_PULL_DIVISOR,
  MOOD_RELIEF_PASSED,
  MOOD_RELIEF_REFUSED,
  RELIEF_INSTALMENTS,
  RELIEF_MIN_LEVELS,
  RELIEF_SHARE_BP,
  STRIKE_RAN_POPULIST,
} from "./constants";
import { race, raceR, wardCharterHolder } from "./mayoralty";
import { exposuresOf } from "./dark";
import { traitCredit, chairOf, leversR } from "./levers";
import type { CrisesState, CrisisKind, LossRecord, Motion, MotionSpec, Trait } from "./state";
import { moodChange, payingHolder, utilityInfo } from "./utilities";
import { addMotion, pol, polR, seatPolR, UTILITY_IDS, type RO } from "./util";

type S = Readonly<GameState>;
interface Problem {
  code: string;
  msg: string;
}
const bad = (code: string, msg: string): Problem => ({ code, msg });
const wardName = (w: number) => WARDS[w - 1]?.name ?? `ward ${w}`;

export function newCrisesState(): CrisesState {
  return { losses: [], relief: {}, levies: [], waves: {}, answered: {} };
}

export function crises(state: GameState): CrisesState {
  const r = race(state);
  return (r.crises ??= newCrisesState());
}

export function crisesR(state: S): RO<CrisesState> | null {
  return raceR(state)?.crises ?? null;
}

function activeSeat(state: S, id: unknown): id is SeatId {
  return typeof id === "string" && state.seats.some((s) => s.id === id && s.status === "active");
}

// ------------------------------------------------------------------ Mood (step 6)

/** The twentieth of the way back to 60, rounded half away from zero (so 70 moves to 69 and 50 to 51; 65 stays). */
export function moodPull(mood: number): number {
  const d = MOOD_CENTRE - mood;
  const v = Math.round(Math.abs(d) / MOOD_PULL_DIVISOR);
  return v === 0 ? 0 : d < 0 ? -v : v;
}

/** The Hard Times term for a business-cycle phase (0 in an Expansion, Boom or Overheating). */
export function hardTimes(phase: string): number {
  return HARD_TIMES[phase] ?? 0;
}

/** The phase's whole quarter-end term: the boom term and Hard Times, by phase (for the AI's belief). */
export function hardTimesTerm(phase: string): number {
  return (phase === "boom" ? MOOD_BOOM : 0) + hardTimes(phase);
}

/**
 * The boom term and Hard Times as the city reads them from the PUBLIC credit-spread multiplier of the
 * phase in force (millis): the term of the phases that quote it, when they agree; 0 otherwise or when
 * no multiplier is published. Never reads the hidden phase.
 */
export function temperTerm(spreadMultMilli: number | null): number {
  if (spreadMultMilli === null) return 0;
  const terms = new Set(PHASES.filter((p) => phaseParams(p).creditSpreadMilli === spreadMultMilli).map(hardTimesTerm));
  return terms.size === 1 ? [...terms][0]! : 0;
}

/** The reason on the folded quarter-end mood line (§4.1). */
export const CITY_TEMPER = "the city's temper";

/** Edition 3's quarter-end mood terms, in place of the bare boom term (§4.1). */
export function moodStep(state: GameState, ctx: ModuleContext): void {
  for (const w of WARDS) {
    const holder = wardCharterHolder(state, w.id);
    if (!holder || !activeSeat(state, holder)) continue;
    const policy = effectiveRentPolicy(state, w.id);
    if (policy === "gouging") moodChange(state, ctx, MOOD_GOUGING, `rents gouged in ${w.name}`);
    else if (policy === "benevolent") moodChange(state, ctx, MOOD_BENEVOLENT, `fair landlords in ${w.name}`);
  }
  // The boom term and Hard Times (from the published credit spread), then a twentieth of the way back to
  // 60, each step held to 0–100.
  const before = pol(state).mood;
  const hit = Math.max(0, Math.min(100, before + temperTerm(readSpreadMultMilli(state))));
  const after = Math.max(0, Math.min(100, hit + moodPull(hit)));
  moodChange(state, ctx, after - before, CITY_TEMPER);
}

/** A tenants' strike ran to its end (the events module reports it): the charter holder −3 with every Populist. */
export function strikeRanItsCourse(state: GameState, ctx: ModuleContext, ward: WardId): void {
  const h = wardCharterHolder(state, ward);
  if (!h || !activeSeat(state, h)) return;
  traitCredit(state, h, "populist", STRIKE_RAN_POPULIST);
  ctx.emit({ type: "politics/strikeBlame", ward, seat: h });
}

// ------------------------------------------------------------------ Losses and the Relief Bill

/** The events module reports a level lost (fire, flood, riot, explosion). */
export function reportLoss(state: GameState, rec: Omit<LossRecord, "quarter" | "ward">): void {
  const w = WARDS.find((x) => x.streets.includes(rec.square));
  if (!w || rec.levels <= 0) return;
  const c = crises(state);
  c.losses.push({ ...rec, quarter: state.clock.quarter, ward: w.id });
  if (c.losses.length > 200) c.losses.splice(0, c.losses.length - 200);
}

/** Step 11: this quarter's uninsured losses of 2 levels or more table the Relief Bill. */
export function tableRelief(state: GameState, ctx: ModuleContext): void {
  const c0 = crisesR(state);
  if (!c0) return;
  const q = state.clock.quarter;
  const c = crises(state);
  c.losses = c.losses.filter((l) => l.quarter >= q - 1);
  const mine = c.losses.filter((l) => l.quarter === q && !l.insured);
  const levels = mine.reduce((a, l) => a + l.levels, 0);
  if (levels < RELIEF_MIN_LEVELS || c.relief[String(q)]) return;
  const payout: Partial<Record<SeatId, Cents>> = {};
  let cents = 0;
  for (const l of mine) {
    const v = roundHalfEven((l.levels * WARDS[l.ward - 1]!.buildCost * RELIEF_SHARE_BP) / 10000);
    payout[l.owner] = (payout[l.owner] ?? 0) + v;
    cents += v;
  }
  if (cents <= 0) return;
  const wards = [...new Set(mine.map((l) => l.ward))].sort((a, b) => a - b) as WardId[];
  c.relief[String(q)] = { quarter: q, payout, paid: false };
  const m = addMotion(state, ctx, { kind: "reliefBill", quarter: q, wards, cents }, null, 0);
  m.auto = "disaster";
}

/** Is a Relief Bill still payable (its record unpaid)? */
export function reliefProblem(state: S, spec: Extract<RO<MotionSpec>, { kind: "reliefBill" }>): Problem | null {
  const r = crisesR(state)?.relief[String(spec.quarter)];
  if (!r) return bad("POLITICS_MOOT", "no damage on the record for that quarter");
  if (r.paid) return bad("POLITICS_MOOT", "the relief is already paid");
  return null;
}

/** The Relief Bill carried: pay the owners, schedule the levy, mood +3. */
export function reliefPassed(state: GameState, ctx: ModuleContext, spec: Extract<MotionSpec, { kind: "reliefBill" }>): void {
  const c = crises(state);
  const r = c.relief[String(spec.quarter)];
  if (!r || r.paid) return;
  r.paid = true;
  let paid = 0;
  for (const s of state.seats) {
    const v = r.payout[s.id] ?? 0;
    if (v <= 0 || s.status !== "active") continue;
    ctx.transfer("EXCHEQUER", s.id, v, "politics:reliefPayment");
    paid += v;
  }
  if (paid > 0) c.levies.push({ quarter: spec.quarter, remaining: paid, instalments: RELIEF_INSTALMENTS, fromQuarter: state.clock.quarter + 1 });
  moodChange(state, ctx, MOOD_RELIEF_PASSED, "relief for the stricken wards");
  ctx.emit({ type: "politics/reliefPaid", quarter: spec.quarter, cents: paid });
}

export function reliefRefused(state: GameState, ctx: ModuleContext): void {
  moodChange(state, ctx, MOOD_RELIEF_REFUSED, "relief refused");
}

/** Assessed value of the lots each active seat holds (list + build spend, × the ward's LVI), cents. */
export function landValues(state: S): Partial<Record<SeatId, number>> {
  const out: Partial<Record<SeatId, number>> = {};
  for (const w of WARDS) {
    const lvi = readLviMillis(state, w.id);
    for (const sq of w.streets) {
      const lot = state.lots[sq]!;
      if (!activeSeat(state, lot.owner)) continue;
      const s = square(sq);
      const v = ((("price" in s ? s.price : 0) as number) + lot.buildSpend) * lvi / 1000;
      out[lot.owner as SeatId] = (out[lot.owner as SeatId] ?? 0) + v;
    }
  }
  return out;
}

/** Each quarter-end (council step): the Relief levies due, pro rata to assessed land value. */
export function collectLevies(state: GameState, ctx: ModuleContext): void {
  const c0 = crisesR(state);
  if (!c0 || c0.levies.length === 0) return;
  const c = crises(state);
  const q = state.clock.quarter;
  for (const lv of c.levies) {
    if (lv.instalments <= 0 || lv.fromQuarter > q) continue;
    const due = lv.instalments === 1 ? lv.remaining : roundHalfEven(lv.remaining / lv.instalments);
    lv.instalments -= 1;
    const vals = landValues(state);
    const total = Object.values(vals).reduce((a, b) => a + (b ?? 0), 0);
    let charged = 0;
    if (total > 0 && due > 0) {
      for (const s of state.seats) {
        const v = vals[s.id] ?? 0;
        if (v <= 0) continue;
        const cents = roundHalfEven((due * v) / total);
        if (cents <= 0) continue;
        ctx.transfer(s.id, "EXCHEQUER", cents, "politics:reliefLevy", { allowNegative: true });
        charged += cents;
      }
    }
    lv.remaining = Math.max(0, lv.remaining - charged);
    if (lv.instalments === 0) lv.remaining = 0;
    ctx.emit({ type: "politics/reliefLevy", quarter: lv.quarter, cents: charged });
  }
  c.levies = c.levies.filter((l) => l.instalments > 0 && l.remaining > 0);
}

// ------------------------------------------------------------------ Strikes and crime waves (council step)

interface StrikeView {
  ward: WardId;
  startedRound: number;
  /** The quarter whose sitting is the strike's deadline. */
  deadline: number;
}

/** Tenants' strikes on now, with their deadline sitting. */
export function strikesNow(state: S): StrikeView[] {
  const rpq = Math.max(1, state.clock.roundsPerQuarter);
  const out: StrikeView[] = [];
  for (const s of eventsState(state).strikes ?? []) {
    if (!isWardOnStrike(state, s.ward)) continue;
    out.push({ ward: s.ward as WardId, startedRound: s.startedRound, deadline: strikeDeadline(state, s.startedRound, rpq) });
  }
  return out;
}

/**
 * The quarter whose sitting is a strike's deadline: the quarter it began in, or the next one if it began
 * at a quarter-end. Rounds per quarter follow the solvent seats in edition 3, so the quarter is found from
 * the rounds actually played (clock.roundsBefore), not from today's rounds per quarter.
 */
function strikeDeadline(state: S, startedRound: number, rpq: number): number {
  const c = state.clock as typeof state.clock & { roundsBefore?: number };
  if (c.roundsBefore === undefined) return Math.floor((startedRound - 1) / rpq) + 1;
  const before = c.roundsBefore;
  if (startedRound > before + rpq) return c.quarter + 1; // began at this quarter's close
  if (startedRound > before) return c.quarter;
  // began in an earlier quarter: its deadline has passed; count back at today's pace (only "≤ now" matters)
  return Math.max(1, c.quarter - 1 - Math.floor((before - startedRound) / rpq));
}

function pending(state: S, pred: (m: RO<Motion>) => boolean): RO<Motion> | null {
  return polR(state).agenda.find(pred) ?? null;
}

function tableAuto(state: GameState, ctx: ModuleContext, spec: MotionSpec, kind: CrisisKind, specProblem: (s: MotionSpec) => Problem | null): string | null {
  if (specProblem(spec)) return null;
  const m = addMotion(state, ctx, spec, null, 0);
  m.auto = kind;
  return m.id;
}

/**
 * Council step, after the sitting: crises past their deadline put their motion on the next agenda,
 * and crime waves are declared or end.
 */
export function crisisMotions(state: GameState, ctx: ModuleContext, specProblem: (s: MotionSpec) => Problem | null): void {
  const c = crises(state);
  const q = state.clock.quarter;
  for (const s of strikesNow(state)) {
    const key = `strike:${s.ward}:${s.startedRound}`;
    if (s.deadline > q || c.answered[key] !== undefined) continue;
    c.answered[key] = q;
    if (pending(state, (m) => m.spec.kind === "rentControl" && m.spec.ward === s.ward)) continue;
    tableAuto(state, ctx, { kind: "rentControl", ward: s.ward }, "strike", specProblem);
  }
  for (const w of WARDS) {
    const k = String(w.id);
    const crime = crimeOf(state, w.id);
    const since = c.waves[k];
    if (since === undefined) {
      if (crime >= CRIME_WAVE_AT) {
        c.waves[k] = q;
        ctx.emit({ type: "politics/crimeWave", ward: w.id, crime, declared: true });
      }
      continue;
    }
    if (crime < CRIME_WAVE_ENDS_BELOW) {
      delete c.waves[k];
      ctx.emit({ type: "politics/crimeWave", ward: w.id, crime, declared: false });
      continue;
    }
    const key = `crime:${w.id}:${since}`;
    if (since >= q || c.answered[key] !== undefined) continue;
    c.answered[key] = q;
    if (polR(state).policeLevel >= 1 || pending(state, (m) => m.spec.kind === "policeBudget" && m.spec.direction === 1)) continue;
    tableAuto(state, ctx, { kind: "policeBudget", direction: 1 }, "crimeWave", specProblem);
  }
  for (const key of Object.keys(c.answered)) if (c.answered[key]! < q - 8) delete c.answered[key];
}

// ------------------------------------------------------------------ Adopting an automatic motion

export function adoptProblem(state: S, seat: SeatId, motionId: unknown): Problem | null {
  const m = polR(state).agenda.find((x) => x.id === motionId);
  if (!m) return bad("INVALID_ARGUMENT", "no such pending motion");
  if (!m.auto) return bad("ILLEGAL_ACTION", "only a motion the council tabled in answer to a crisis may be adopted");
  if (m.sponsor !== null) return bad("POLITICS_LIMIT", `${state.seats.find((s) => s.id === m.sponsor)?.name ?? m.sponsor} has already adopted it`);
  const sp = seatPolR(state, seat);
  if (sp.reputation < MIN_REPUTATION_TO_TABLE) return bad("POLITICS_NOTORIOUS", "Reputation below 20: you cannot sponsor motions");
  if (sp.frozen) return bad("POLITICS_FROZEN", "your council influence is frozen");
  if (sp.noTabling) return bad("POLITICS_NO_TABLING", "you cannot sponsor motions this turn");
  if ((state.ledger.cash[seat] ?? 0) < FILING_FEE) return bad("INSUFFICIENT_FUNDS", `the filing fee is ${formatFlorins(FILING_FEE)}`);
  return null;
}

export function adopt(state: GameState, ctx: ModuleContext, seat: SeatId, motionId: string): void {
  const m = pol(state).agenda.find((x) => x.id === motionId)!;
  ctx.transfer(seat, "EXCHEQUER", FILING_FEE, "politics:filingFee", { ref: m.id });
  m.sponsor = seat;
  m.bidCents = FILING_FEE;
  ctx.emit({ type: "politics/motionAdopted", motion: m.id, seat });
}

/** An adopted automatic motion carried: its sponsor takes the credit. */
export function adoptedCredit(state: GameState, m: RO<Motion>): void {
  if (!m.auto || !m.sponsor || !activeSeat(state, m.sponsor)) return;
  const credit = ADOPTED_CREDIT[m.spec.kind];
  if (!credit) return;
  for (const t of Object.keys(credit) as Trait[]) traitCredit(state, m.sponsor, t, credit[t] ?? 0);
}

// ------------------------------------------------------------------ Crisis cards (readers)

export interface CrisisDeadline {
  quarter: number;
  /** "sitting": the Council's sitting at that quarter-end (step 7); "quarterEnd": the strikes and disasters (step 10). */
  at: "sitting" | "quarterEnd";
}

export interface CrisisCard {
  id: string;
  kind: CrisisKind;
  title: string;
  ward: WardId | null;
  square: number | null;
  /** What has happened, and what it has cost so far. */
  facts: string[];
  deadline: CrisisDeadline | null;
  /** What the rules do at the deadline if nobody answers. */
  atDeadline: string;
  /** The council's automatic motion, once tabled (any player may adopt it). */
  motion: string | null;
  /** Up to three of the seat's own Docket lines that answer it, available ones first. */
  lines: DocketItem[];
}

type A = Record<string, unknown>;
const act = (d: DocketItem) => d.action as unknown as A;

function pick(docket: readonly DocketItem[], preds: Array<(a: A) => boolean>): DocketItem[] {
  const out: DocketItem[] = [];
  for (const pred of preds) for (const d of docket) if (pred(act(d)) && !out.includes(d)) out.push(d);
  return [...out.filter((d) => d.available !== false), ...out.filter((d) => d.available === false)].slice(0, 3);
}

function autoMotion(state: S, pred: (m: RO<Motion>) => boolean): RO<Motion> | null {
  return polR(state).agenda.find((m) => !!m.auto && pred(m)) ?? null;
}

const adoptLine = (id: string | null) => (a: A) => id !== null && a.type === "politics/adopt" && a.motion === id;

function strikeCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  const out: CrisisCard[] = [];
  for (const s of strikesNow(state)) {
    const holder = wardCharterHolder(state, s.ward);
    const employer = Object.keys(EMPLOYER_WARD).find((t) => EMPLOYER_WARD[t] === s.ward && chairOf(state, t) === seat) ?? null;
    const rc = autoMotion(state, (m) => m.spec.kind === "rentControl" && m.spec.ward === s.ward);
    if (holder !== seat && !employer && !rc) continue;
    const name = wardName(s.ward);
    out.push({
      id: `strike:${s.ward}:${s.startedRound}`,
      kind: "strike",
      title: `Tenants' strike in ${name}`,
      ward: s.ward,
      square: null,
      facts: [`No rent is paid in ${name} while the strike lasts.`, ...(holder ? [`Ward Charter: ${state.seats.find((x) => x.id === holder)?.name ?? holder}.`] : [])],
      deadline: rc ? null : { quarter: s.deadline, at: "sitting" },
      atDeadline: rc
        ? `Rent Control for ${name} is before the council at the next sitting.`
        : `If the strike is still on at the sitting, Rent Control for ${name} goes on the next agenda. At the quarter-end after it began, the tenants go back, and every Populist councillor turns 3 against the charter holder.`,
      motion: rc?.id ?? null,
      lines: pick(docket, [
        (a) => a.type === "events/concedeStrike" && a.ward === s.ward,
        (a) => a.type === "events/hireStrikebreakers" && a.ward === s.ward,
        (a) => a.type === "politics/lever" && a.lever === "settleStrike" && EMPLOYER_WARD[String(a.ticker)] === s.ward,
        adoptLine(rc?.id ?? null),
      ]),
    });
  }
  return out;
}

function disasterCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  const c = crisesR(state);
  if (!c) return [];
  const out: CrisisCard[] = [];
  const quarters = [...new Set(c.losses.map((l) => l.quarter))].sort((a, b) => a - b);
  for (const q of quarters) {
    const all = c.losses.filter((l) => l.quarter === q);
    const mine = all.filter((l) => l.owner === seat);
    const bill = autoMotion(state, (m) => m.spec.kind === "reliefBill" && m.spec.quarter === q);
    if (mine.length === 0 && !bill) continue;
    const squares = [...new Set(mine.map((l) => l.square))];
    const facts = mine.map((l) => `${square(l.square).name}: ${l.levels} level${l.levels === 1 ? "" : "s"} lost (${l.cause}${l.insured ? ", insured" : ", uninsured"}).`);
    if (bill && bill.spec.kind === "reliefBill") facts.push(`The Relief Bill pays ${formatFlorins(bill.spec.cents)} to the owners and recovers it from every landowner by assessed value, half at each of the next two quarter-ends.`);
    out.push({
      id: `disaster:${q}`,
      kind: "disaster",
      title: bill ? "The Relief Bill" : "Damage on your lots",
      ward: mine[0]?.ward ?? null,
      square: squares[0] ?? null,
      facts,
      deadline: bill ? { quarter: state.clock.quarter, at: "sitting" } : null,
      atDeadline: bill ? "The council votes on the Relief Bill. Carried: mood +3. Refused: mood −2." : "",
      motion: bill?.id ?? null,
      lines: pick(docket, [adoptLine(bill?.id ?? null), (a) => a.type === "property/build" && squares.includes(Number(a.square)), (a) => a.type === "events/buyInsurance" && a.policy === "fire" && squares.includes(Number(a.target))]),
    });
  }
  return out;
}

function crimeCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  const c = crisesR(state);
  if (!c) return [];
  const out: CrisisCard[] = [];
  for (const k of Object.keys(c.waves)) {
    const w = Number(k) as WardId;
    const owns = WARDS[w - 1]!.streets.some((sq) => state.lots[sq]!.owner === seat);
    const pb = autoMotion(state, (m) => m.spec.kind === "policeBudget");
    if (!owns && !pb) continue;
    const since = c.waves[k]!;
    const answered = c.answered[`crime:${w}:${since}`] !== undefined;
    out.push({
      id: `crime:${w}:${since}`,
      kind: "crimeWave",
      title: `Crime wave in ${wardName(w)}`,
      ward: w,
      square: null,
      facts: [`Crime in ${wardName(w)} stands at ${crimeOf(state, w)} of 10: rents −${crimeOf(state, w) * 2}%, and break-ins on every lot.`, `The wave ends when crime falls below ${CRIME_WAVE_ENDS_BELOW}.`],
      deadline: answered ? null : { quarter: since + 1, at: "sitting" },
      atDeadline: answered ? "" : "If crime is still 8 or more at the sitting, a Police Budget motion goes on the next agenda, unless the budget is already raised or one is before the council.",
      motion: pb?.id ?? null,
      lines: pick(docket, [adoptLine(pb?.id ?? null), (a) => a.type === "politics/table" && (a.motion as A | undefined)?.kind === "policeBudget" && (a.motion as A).direction === 1, (a) => a.type === "politics/dark" && a.tool === "police"]),
    });
  }
  return out;
}

function outageCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  const q = state.clock.quarter;
  const out: CrisisCard[] = [];
  const p = polR(state);
  for (const id of UTILITY_IDS as readonly UtilityId[]) {
    const u = p.utilities[id];
    if (u.lastOutageQuarter === null || u.lastOutageQuarter < q - 1 || payingHolder(state, id) !== seat) continue;
    out.push({
      id: `outage:${id}:${u.lastOutageQuarter}`,
      kind: "outage",
      title: `${utilityInfo(id).name} outage`,
      ward: null,
      square: null,
      facts: [`Outages this franchise term: ${u.outagesThisTerm}. Each counts against the holder at the renewal vote.`, `Upkeep skipped for ${u.skipped} quarter${u.skipped === 1 ? "" : "s"} running.`],
      deadline: null,
      atDeadline: "",
      motion: null,
      lines: pick(docket, [(a) => (a.type === "politics/setUpkeep" || a.type === "property/setUpkeep") && a.utility === id]),
    });
  }
  const wo = leversR(state)?.wardOutage;
  if (wo && wo.quarter >= q && wardCharterHolder(state, wo.ward) === seat)
    out.push({
      id: `wardOutage:${wo.ward}:${wo.quarter}`,
      kind: "outage",
      title: `Outage in ${wardName(wo.ward)}`,
      ward: wo.ward,
      square: null,
      facts: [`Rents in ${wardName(wo.ward)} −30% for round ${wo.round} of quarter ${wo.quarter}.`],
      deadline: null,
      atDeadline: "",
      motion: null,
      lines: pick(docket, [(a) => a.type === "events/buyInsurance" && a.policy === "rentGuarantee" && a.target === wo.ward]),
    });
  return out;
}

function investigationCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  const out: CrisisCard[] = [];
  const exposed = exposuresOf(state, seat);
  for (const m of polR(state).agenda) {
    if (m.spec.kind !== "investigation" || m.spec.target !== seat) continue;
    const ex = exposed.length > 0;
    out.push({
      id: `investigation:${m.id}`,
      kind: ex ? "exposure" : "investigation",
      title: m.spec.stage === 1 ? "An Investigation into your affairs" : "The Investigation's second vote",
      ward: null,
      square: null,
      facts: [
        ...exposed.map((e) => `The Gazette named you for ${e.tool === "strike" ? "stirring a strike" : e.tool === "arson" ? "a hired fire" : "paying off the police chief"}.`),
        m.spec.stage === 1
          ? "If it carries: −10 with every councillor while it runs (up to 2 quarters), and a second vote next quarter."
          : "If it carries: scandal +10 and the Assessor's audit. If it fails: cleared, Reputation +5.",
      ],
      deadline: { quarter: state.clock.quarter, at: "sitting" },
      atDeadline: "The council votes at the sitting.",
      motion: m.id,
      lines: pick(docket, [(a) => a.type === "politics/stance" && a.motion === m.id && a.stance === -1, (a) => a.type === "politics/dark" && a.tool === "police"]),
    });
  }
  return out;
}

/** The crises that touch `seat` now, each with its deadline and up to three of `docket`'s lines (the seat's own Docket). */
export function crisisCards(state: S, seat: SeatId, docket: readonly DocketItem[]): CrisisCard[] {
  if (!raceR(state)) return [];
  return [
    ...strikeCards(state, seat, docket),
    ...disasterCards(state, seat, docket),
    ...crimeCards(state, seat, docket),
    ...outageCards(state, seat, docket),
    ...investigationCards(state, seat, docket),
  ];
}
