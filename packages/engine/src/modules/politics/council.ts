/**
 * The City Council (GAME_DESIGN §9.1–9.5): dispositions, the vote formula, P_pass
 * (the vote model with its noise integrated out, ECONOMY_MATH §8.11), elections and
 * the Mayor.
 */
import { isGrievingPublic as eventsGrievingPublic } from "../events/queries";
import { normCdf, detExp } from "../../math/det";
import { nextInt, nextNormal, type RngState } from "../../math/rng";
import { WARDS, square, type WardId } from "../../core/board";
import type { GameState, SeatId } from "../../core/types";
import { mayoralty } from "../../core/edition";
import {
  BIAS,
  BRIBE_CENTS_PER_POINT,
  CELEBRATED_DISPOSITION,
  DISPOSITION_MAX,
  DISPOSITION_MIN,
  EDITORIAL_MOOD_POINTS,
  FIRST_NAMES,
  GRIEVING_POPULIST_BONUS,
  INVESTIGATION_DISPOSITION,
  LANDOWNER_BACKING_MIN,
  LANDOWNER_BACKING_POINTS,
  MOOD_INCUMBENT_ABOVE,
  NO_CONFIDENCE_MOOD_CENTRE,
  NOISE_SD,
  OLD_MONEY_INFLUENCE_BP,
  QUORUM,
  RENEWAL_MOOD_DIVISOR,
  RENEWAL_PER_10PCT_RISE,
  RENEWAL_PER_OUTAGE,
  SUPERMAJORITY,
  SURNAMES,
  TRAITS,
  UNION_MAN_POPULIST_BONUS,
  VETO_LEANING,
  YES_THRESHOLD,
  type BiasRow,
} from "./constants";
import type { Challenger, Councillor, Motion, MotionSpec, Stance, Trait, Vote } from "./state";
import { backgroundOf, clamp, florinsOf, franchiseHolder, polR, seatActive, seatPolR, type RO } from "./util";
import { underwriteMu } from "./levers";

type S = Readonly<GameState>;
type C = RO<Councillor>;
type M = RO<Motion>;

// ------------------------------------------------------------------ Generation

export function randomTraits(rng: RngState): Trait[] {
  const first = TRAITS[nextInt(rng, 0, TRAITS.length - 1)]!;
  if (nextInt(rng, 0, 1) === 0) return [first];
  const rest = TRAITS.filter((t) => t !== first);
  return [first, rest[nextInt(rng, 0, rest.length - 1)]!];
}

export function randomName(rng: RngState, taken: readonly string[]): string {
  for (let i = 0; i < 50; i++) {
    const n = `${FIRST_NAMES[nextInt(rng, 0, FIRST_NAMES.length - 1)]} ${SURNAMES[nextInt(rng, 0, SURNAMES.length - 1)]}`;
    if (!taken.includes(n)) return n;
  }
  return `Councillor ${taken.length + 1}`;
}

export function newCouncillor(id: string, ward: WardId | null, name: string, traits: Trait[]): Councillor {
  return { id, name, traits, ward, vacant: false, censures: 0, censuredUntil: 0, lobby: {}, donations: {}, bonus: {}, backing: 0 };
}

export function newChallenger(rng: RngState, taken: readonly string[]): Challenger {
  return { name: randomName(rng, taken), traits: randomTraits(rng) };
}

// ------------------------------------------------------------------ Disposition (§9.2)

/** p's share of the ward's assessed value. LVI is common to the ward, so it cancels. */
export function wardValueShare(state: S, seat: SeatId, ward: WardId): number {
  let mine = 0;
  let all = 0;
  for (const sq of WARDS[ward - 1]!.streets) {
    const s = square(sq);
    const lot = state.lots[sq]!;
    const v = ("price" in s ? s.price : 0) + lot.buildSpend;
    all += v;
    if (lot.owner === seat) mine += v;
  }
  return all > 0 ? mine / all : 0;
}

export function hasTrait(c: C, t: Trait): boolean {
  return c.traits.includes(t);
}

/** Influence bought by lobbying and donations: 3√(L/10) + 2√(D/10), florins. */
export function moneyInfluence(state: S, c: C, seat: SeatId): number {
  const L = florinsOf(c.lobby[seat] ?? 0);
  const D = florinsOf(c.donations[seat] ?? 0);
  let v = 3 * Math.sqrt(L / 10) + 2 * Math.sqrt(D / 10);
  if (backgroundOf(state, seat) === "oldMoney") v = (v * OLD_MONEY_INFLUENCE_BP) / 10000;
  return v;
}

/**
 * disposition(c, p) ∈ [−50, +50] (GAME_DESIGN §9.2). `wardShare` replaces the seat's share of
 * the councillor's ward (the Mayor vote reads it as at the start of the quarter, edition 3).
 */
export function disposition(state: S, c: C, seat: SeatId, wardShare?: number): number {
  if (c.vacant) return 0;
  const q = state.clock.quarter;
  const sp = seatPolR(state, seat);
  let d = 0;
  if (c.ward !== null) d += 40 * (wardShare ?? wardValueShare(state, seat, c.ward));
  d += moneyInfluence(state, c, seat);
  d += (sp.reputation - 50) / 10;
  d += (c.bonus[seat] ?? 0) / 1000;
  d -= (sp.scandal / 5) * (hasTrait(c, "reformer") ? 2 : 1);
  if (q < sp.investigatedUntil) d += INVESTIGATION_DISPOSITION;
  if (q < sp.celebratedUntil) d += CELEBRATED_DISPOSITION;
  if (backgroundOf(state, seat) === "unionMan" && hasTrait(c, "populist")) d += UNION_MAN_POPULIST_BONUS;
  return clamp(d, DISPOSITION_MIN, DISPOSITION_MAX);
}

export function councillorById(state: S, id: string): C | null {
  return polR(state).councillors.find((c) => c.id === id) ?? null;
}

// ------------------------------------------------------------------ Motion classification

export function biasRow(state: S, spec: RO<MotionSpec>): BiasRow {
  switch (spec.kind) {
    case "landTax":
      return spec.rateBp > polR(state).landTaxBp ? "landTaxUp" : "landTaxDown";
    case "rateCase":
      return spec.changeBp > 0 ? "rateRise" : "rateCut";
    case "inflationAward":
      return "rateRise";
    case "policeBudget":
      return spec.direction > 0 ? "policeUp" : "policeDown";
    case "franchiseExtension":
      return "infrastructure";
    case "reliefBill":
      // Edition 3 (§4.2): voted like a land-tax rise, so it is anti-landlord and mood enters it.
      return "landTaxUp";
    default:
      return spec.kind;
  }
}

/** "Anti-landlord" motions (§9.7): Rent Control, Land Tax ↑, Investigation, Franchise Revocation. */
export function isAntiLandlord(state: S, spec: RO<MotionSpec>): boolean {
  const r = biasRow(state, spec);
  return r === "rentControl" || r === "landTaxUp" || r === "investigation" || r === "franchiseRevocation";
}

export function isRateRise(state: S, spec: RO<MotionSpec>): boolean {
  return biasRow(state, spec) === "rateRise";
}

/** Tax and bill motions (mood above 75: +1). */
export function isTaxOrBill(spec: RO<MotionSpec>): boolean {
  return (
    spec.kind === "landTax" ||
    spec.kind === "capitalGains" ||
    spec.kind === "windfallLevy" ||
    spec.kind === "infrastructure" ||
    spec.kind === "franchiseExtension"
  );
}

export function traitBias(state: S, c: C, spec: RO<MotionSpec>): number {
  const r = BIAS[biasRow(state, spec)];
  let b = 0;
  for (const t of c.traits) b += r[t];
  return b;
}

/** Mood pressure + the PGZ editorial (§9.4, §9.7). Same for every councillor. */
export function moodTerm(state: S, m: M): number {
  const p = polR(state);
  let t = 0;
  const base = (50 - p.mood) / 10;
  if (isAntiLandlord(state, m.spec)) t += base;
  else if (isRateRise(state, m.spec)) t -= base;
  if (p.mood > MOOD_INCUMBENT_ABOVE && isTaxOrBill(m.spec)) t += 1;
  // No Confidence (edition 3): an unhappy city leans toward it; above 75 the city defends its Mayor.
  if (m.spec.kind === "noConfidence") t += (NO_CONFIDENCE_MOOD_CENTRE - p.mood) / 10 - (p.mood > MOOD_INCUMBENT_ABOVE ? 1 : 0);
  t += m.editorial * EDITORIAL_MOOD_POINTS;
  return t;
}

/** The holder's record on a renewal vote (§10.4). */
export function renewalRecord(state: S, m: M): number {
  if (m.spec.kind !== "franchiseRenewal") return 0;
  const p = polR(state);
  const u = p.utilities[m.spec.utility];
  return (
    RENEWAL_PER_OUTAGE * u.outagesThisTerm +
    (RENEWAL_PER_10PCT_RISE * u.rateRiseBpThisTerm) / 1000 +
    p.mood / RENEWAL_MOOD_DIVISOR
  );
}

// ------------------------------------------------------------------ Stances

/** Who is hurt (−1) or helped (+1) by a motion by default, absent a declaration. */
export function affectedParty(state: S, spec: RO<MotionSpec>): { seat: SeatId; stance: Stance } | null {
  switch (spec.kind) {
    case "rateCut":
    case "rateFreeze":
    case "windfallLevy":
    case "municipalisation":
    case "franchiseRevocation": {
      const h = franchiseHolder(state, spec.utility);
      return h && state.seats.some((s) => s.id === h) ? { seat: h as SeatId, stance: -1 } : null;
    }
    case "franchiseRenewal": {
      const h = franchiseHolder(state, spec.utility);
      return h && state.seats.some((s) => s.id === h) ? { seat: h as SeatId, stance: 1 } : null;
    }
    case "compulsoryPurchase": {
      const o = state.lots[spec.square]?.owner;
      return o && state.seats.some((s) => s.id === o) ? { seat: o as SeatId, stance: -1 } : null;
    }
    case "investigation":
      return { seat: spec.target, stance: -1 };
    default:
      return null;
  }
}

/** Effective stance of a seat: its declaration, else the sponsor's +1 / the affected party's default. */
export function stanceOf(state: S, m: M, seat: SeatId): Stance {
  if (!seatActive(state, seat)) return 0;
  const declared = m.stances[seat];
  if (declared !== undefined) return declared;
  if (m.sponsor === seat) return 1;
  const a = affectedParty(state, m.spec);
  if (a && a.seat === seat) return a.stance;
  return 0;
}

// ------------------------------------------------------------------ The vote formula (§9.3)

export function isCensured(state: S, c: C): boolean {
  return state.clock.quarter < c.censuredUntil;
}

export function bribePoints(c: C, m: M): number {
  let pts = 0;
  for (const b of m.bribes) if (b.councillor === c.id) pts += (b.side * b.cents) / BRIBE_CENTS_PER_POINT;
  return hasTrait(c, "corrupt") ? pts * 2 : pts;
}

/** μ without the Machine/Mayor term. */
function baseMu(state: S, c: C, m: M): number {
  let mu = traitBias(state, c, m.spec) + moodTerm(state, m) + renewalRecord(state, m);
  if (!isCensured(state, c)) {
    for (const s of state.seats) {
      const st = stanceOf(state, m, s.id);
      if (st !== 0) mu += (st * disposition(state, c, s.id)) / 20;
    }
    mu += bribePoints(c, m);
    // Edition 3 (§4.3): an Infrastructure Bill MBP's chair underwrote (race.levers exists only in edition 3).
    mu += underwriteMu(state, c, m);
  }
  if (m.sponsor) mu -= seatPolR(state, m.sponsor).scandal / 10;
  if ((state.clock.quarter < polR(state).grievingUntil || eventsGrievingPublic(state)) && hasTrait(c, "populist") && isAntiLandlord(state, m.spec))
    mu += GRIEVING_POPULIST_BONUS;
  return mu;
}

export function mayorOf(state: S): C | null {
  const p = polR(state);
  if (!p.mayor) return null;
  const c = p.councillors.find((x) => x.id === p.mayor);
  return c && !c.vacant ? c : null;
}

/** The Mayor's leaning μ on a motion (no noise), or null without a Mayor. */
export function mayorLeaning(state: S, m: M): number | null {
  const mayor = mayorOf(state);
  return mayor ? baseMu(state, mayor, m) : null;
}

/** mayorStance(m) ∈ {−1, 0, +1}: the Mayor's deterministic leaning. */
export function mayorStance(state: S, m: M): Stance {
  const l = mayorLeaning(state, m);
  if (l === null) return 0;
  return l > YES_THRESHOLD ? 1 : l < -YES_THRESHOLD ? -1 : 0;
}

export interface CouncillorView {
  id: string;
  /** Deterministic part of S. */
  mu: number;
  /** A Machine councillor under a Machine Mayor votes the Mayor's stance (when non-zero). */
  forced: Vote | null;
  vacant: boolean;
}

export function councillorViews(state: S, m: M): CouncillorView[] {
  // Edition 3 (§2.4): on No Confidence the Machine is not whipped to the Mayor's stance; its trait lean
  // (Machine −3) already counts, and the Mayor votes his own leaning.
  const ms = m.spec.kind === "noConfidence" && mayoralty(state.config) ? 0 : mayorStance(state, m);
  const mayor = mayorOf(state);
  const machineMayor = mayor !== null && hasTrait(mayor, "machine");
  return polR(state).councillors.map((c) => {
    if (c.vacant) return { id: c.id, mu: 0, forced: "absent" as Vote, vacant: true };
    let mu = baseMu(state, c, m);
    if (hasTrait(c, "machine")) mu += 0.5 * ms;
    let forced: Vote | null = null;
    if (machineMayor && mayor && c.id !== mayor.id && hasTrait(c, "machine") && ms !== 0) forced = ms > 0 ? "yes" : "no";
    return { id: c.id, mu, forced, vacant: false };
  });
}

export function voteFromS(sVal: number): Vote {
  return sVal > YES_THRESHOLD ? "yes" : sVal < -YES_THRESHOLD ? "no" : "abstain";
}

export interface Decision {
  passed: boolean;
  vetoed: boolean;
  reason: string;
}

export function vetoAvailable(state: S): boolean {
  const p = polR(state);
  return mayorOf(state) !== null && p.vetoYear !== state.clock.year;
}

/** Does a tally pass? (quorum 7 of votes cast, simple majority, Mayor's casting vote, veto/9-override, 9/13 municipalisation) */
export function decide(state: S, m: M, yes: number, no: number, ms: Stance, leaning: number | null, vetoOk: boolean): Decision {
  if (m.spec.kind === "municipalisation") {
    return yes >= SUPERMAJORITY
      ? { passed: true, vetoed: false, reason: `carried ${yes}–${no} (supermajority)` }
      : { passed: false, vetoed: false, reason: `needs ${SUPERMAJORITY} of 13, got ${yes}` };
  }
  if (yes + no < QUORUM) return { passed: false, vetoed: false, reason: `no quorum (${yes + no} votes cast)` };
  let passed = yes > no;
  let reason = passed ? `carried ${yes}–${no}` : `lost ${yes}–${no}`;
  // No Confidence (edition 3): a tie fails, and the Mayor has no casting vote and no veto.
  if (m.spec.kind === "noConfidence") return { passed, vetoed: false, reason: yes === no ? `tied ${yes}–${no}, lost` : reason };
  if (yes === no) {
    passed = ms > 0;
    reason = passed ? `tied ${yes}–${no}, carried on the Mayor's casting vote` : `tied ${yes}–${no}, lost on the Mayor's casting vote`;
  }
  if (passed && vetoOk && leaning !== null && leaning < VETO_LEANING) {
    if (yes >= SUPERMAJORITY) return { passed: true, vetoed: false, reason: `${reason}; veto overridden` };
    return { passed: false, vetoed: true, reason: `${reason}; vetoed by the Mayor` };
  }
  return { passed, vetoed: false, reason };
}

/** A rate rise on a utility whose rates are frozen (it will be dropped, not voted). */
export function frozenRise(state: S, m: M): boolean {
  const s = m.spec;
  const rise = (s.kind === "rateCase" && s.changeBp > 0) || s.kind === "inflationAward";
  if (!rise) return false;
  const u = polR(state).utilities[s.utility];
  return !!u && state.clock.quarter < u.freezeUntil;
}

/** True when the routine inflation award goes through unopposed (no seat opposes it). */
export function unopposed(state: S, m: M): boolean {
  if (m.spec.kind !== "inflationAward") return false;
  return state.seats.every((s) => stanceOf(state, m, s.id) !== -1);
}

/**
 * P_pass(m): the probability the motion passes under the §9.3 vote model with the
 * N(0, 3) noise integrated out. Exact over the 13 independent councillors (a
 * dynamic programme over (yes, no) counts), including quorum, the Mayor's casting
 * vote, the veto/override and the 9/13 supermajority.
 */
export function pPass(state: S, m: M): number {
  // A tariff rise (petition or inflation award) pending while rates are frozen is dropped
  // at the sitting (motions.specProblem), so it cannot pass.
  if (frozenRise(state, m)) return 0;
  if (unopposed(state, m)) return 1;
  const views = councillorViews(state, m);
  const n = views.length;
  // dist[y][k] = P(yes = y, no = k)
  let dist: number[][] = [];
  for (let y = 0; y <= n; y++) dist.push(new Array<number>(n + 1).fill(0));
  dist[0]![0] = 1;
  for (const v of views) {
    let pY: number;
    let pN: number;
    if (v.forced === "absent") (pY = 0), (pN = 0);
    else if (v.forced === "yes") (pY = 1), (pN = 0);
    else if (v.forced === "no") (pY = 0), (pN = 1);
    else {
      pY = 1 - normCdf((YES_THRESHOLD - v.mu) / NOISE_SD);
      pN = normCdf((-YES_THRESHOLD - v.mu) / NOISE_SD);
    }
    const pA = Math.max(0, 1 - pY - pN);
    const next: number[][] = [];
    for (let y = 0; y <= n; y++) next.push(new Array<number>(n + 1).fill(0));
    for (let y = 0; y <= n; y++)
      for (let k = 0; y + k <= n; k++) {
        const p = dist[y]![k]!;
        if (p === 0) continue;
        if (pA > 0) next[y]![k]! += p * pA;
        if (pY > 0 && y < n) next[y + 1]![k]! += p * pY;
        if (pN > 0 && k < n) next[y]![k + 1]! += p * pN;
      }
    dist = next;
  }
  const ms = mayorStance(state, m);
  const leaning = mayorLeaning(state, m);
  const vetoOk = vetoAvailable(state);
  let total = 0;
  for (let y = 0; y <= n; y++)
    for (let k = 0; y + k <= n; k++) {
      const p = dist[y]![k]!;
      if (p > 0 && decide(state, m, y, k, ms, leaning, vetoOk).passed) total += p;
    }
  return clamp(total, 0, 1);
}

/** P_pass in basis points of probability (integer, for state and events). */
export function pPassBp(state: S, m: M): number {
  return Math.round(pPass(state, m) * 10000);
}

export interface VoteOutcome {
  votes: Record<string, Vote>;
  yes: number;
  no: number;
  abstain: number;
  decision: Decision;
}

/** Cast the votes: S = μ + 3·N(0,1) for every councillor, drawn in seat order from the politics stream. */
export function castVotes(state: S, m: M, rng: RngState): VoteOutcome {
  const views = councillorViews(state, m);
  const votes: Record<string, Vote> = {};
  let yes = 0;
  let no = 0;
  let abstain = 0;
  const consent = unopposed(state, m);
  for (const v of views) {
    const z = nextNormal(rng); // always drawn: keeps the stream aligned whatever the forced votes
    let vote: Vote = v.forced ?? voteFromS(v.mu + NOISE_SD * z);
    if (consent && !v.vacant) vote = "yes";
    votes[v.id] = vote;
    if (vote === "yes") yes++;
    else if (vote === "no") no++;
    else if (vote === "abstain") abstain++;
  }
  const decision = consent
    ? { passed: true, vetoed: false, reason: "unopposed (consent agenda)" }
    : decide(state, m, yes, no, mayorStance(state, m), mayorLeaning(state, m), vetoAvailable(state));
  return { votes, yes, no, abstain, decision };
}

// ------------------------------------------------------------------ Elections (§9.5, §9.7)

/** Campaign shift = 15% × (1 − e^(−spend/600)), in percentage points. */
export function campaignShift(spendCents: number): number {
  return 15 * (1 - detExp(-florinsOf(spendCents) / 600));
}

export function sumBook(book: Readonly<Partial<Record<SeatId, number>>>): number {
  let s = 0;
  for (const k of Object.keys(book)) s += book[k as SeatId] ?? 0;
  return s;
}

/** The seat that gave most to one side of a race (ties: earlier seat), counting only gifts of `min` cents or more. */
export function topDonor(book: Readonly<Partial<Record<SeatId, number>>>, order: readonly SeatId[], min = 1): SeatId | null {
  let best: SeatId | null = null;
  let bestV = min - 1;
  for (const s of order) {
    const v = book[s] ?? 0;
    if (v > bestV) (best = s), (bestV = v);
  }
  return best;
}

/** The ward's largest landowner by assessed value (ties: earlier seat), or null. */
export function largestLandowner(state: S, ward: WardId): SeatId | null {
  let best: SeatId | null = null;
  let bestV = 0;
  for (const s of state.seats) {
    if (s.status !== "active") continue;
    const v = wardValueShare(state, s.id, ward);
    if (v > bestV) (best = s.id), (bestV = v);
  }
  return best;
}

/** Deterministic part of the incumbent's vote share, percentage points (noise is added at the election). */
export function incumbentShare(state: S, c: C): number {
  const p = polR(state);
  const book = p.campaign[c.id] ?? { incumbent: {}, challenger: {} };
  const ch = p.challengers[c.id];
  let share = 50 + (p.mood - 50) / 5;
  share += campaignShift(sumBook(book.incumbent)) - campaignShift(sumBook(book.challenger));
  if (p.mood < 35) {
    if (hasTrait(c, "populist")) share += 10;
    if (ch && ch.traits.includes("populist")) share -= 10;
  }
  if (p.mood > MOOD_INCUMBENT_ABOVE) share += 10;
  if (c.ward !== null) {
    const owner = largestLandowner(state, c.ward);
    if (owner) {
      const a = book.incumbent[owner] ?? 0;
      const b = book.challenger[owner] ?? 0;
      if (a > b && a >= LANDOWNER_BACKING_MIN) share += LANDOWNER_BACKING_POINTS;
      else if (b > a && b >= LANDOWNER_BACKING_MIN) share -= LANDOWNER_BACKING_POINTS;
    }
  }
  return share;
}

/** Mayoral alignment of voter c with candidate k: shared traits, shared friends, backing. */
export function mayorAlignment(state: S, c: C, k: C): number {
  let shared = 0;
  for (const t of c.traits) if (k.traits.includes(t)) shared++;
  let friends = 0;
  const live = mayoralty(state.config); // edition 3: a bankrupt seat has no friends on the council
  for (const s of state.seats) {
    if (live && s.status !== "active") continue;
    friends += (disposition(state, c, s.id) * disposition(state, k, s.id)) / 250;
  }
  return 3 * shared + friends + Math.sqrt(florinsOf(k.backing) / 10);
}

/** Each councillor votes for the candidate (not themselves) with the highest alignment. */
export function tallyMayor(state: S): { winner: string | null; votes: Record<string, number> } {
  const cs = polR(state).councillors.filter((c) => !c.vacant);
  const votes: Record<string, number> = {};
  for (const c of cs) votes[c.id] = 0;
  for (const c of cs) {
    let best: C | null = null;
    let bestA = -Infinity;
    for (const k of cs) {
      if (k.id === c.id) continue;
      const a = mayorAlignment(state, c, k);
      if (a > bestA) (best = k), (bestA = a);
    }
    if (best) votes[best.id] = (votes[best.id] ?? 0) + 1;
  }
  let winner: C | null = null;
  for (const k of cs) {
    if (!winner) {
      winner = k;
      continue;
    }
    const a = votes[k.id]!;
    const b = votes[winner.id]!;
    if (a > b || (a === b && k.backing > winner.backing)) winner = k;
  }
  return { winner: winner?.id ?? null, votes };
}

/** Councillors at disposition ≥ threshold toward the seat. */
export function controlledCount(state: S, seat: SeatId, threshold: number): number {
  let n = 0;
  for (const c of polR(state).councillors) if (!c.vacant && disposition(state, c, seat) >= threshold) n++;
  return n;
}

/** Mean disposition of the seat's 7 most favourable councillors (the majority bloc). */
export function blocDisposition(state: S, seat: SeatId): number {
  const ds = polR(state)
    .councillors.filter((c) => !c.vacant)
    .map((c) => disposition(state, c, seat))
    .sort((a, b) => b - a)
    .slice(0, QUORUM);
  if (ds.length === 0) return 0;
  return ds.reduce((a, b) => a + b, 0) / ds.length;
}
