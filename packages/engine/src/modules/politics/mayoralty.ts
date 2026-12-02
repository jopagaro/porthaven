/**
 * The Mayoralty (rules edition 3, docs/MAYORALTY.md §2 and §4.5): players stand for Mayor at
 * every fourth quarter-end from Q8 (the Q4 election is the council's own), at a snap election after
 * a passed Motion of No Confidence (not tabled before Q8), and when the chair falls vacant.
 * Becoming Mayor wins the game.
 *
 * Every entry point here is reached only when `mayoralty(state.config)` holds, so games started
 * under editions 1–2 never create `politics.race` and replay exactly.
 *
 * The election (§2.2–2.3):
 *   - candidates: active seats with Reputation ≥ 20 at the quarter's start, not indicted (the Gaol
 *     does not bar standing);
 *   - each councillor votes for the player with his highest election score, if it is at the bar
 *     (+15 above mood 75, +10 at 35–75, +5 below 35, 0 below 20) and strictly above every other
 *     player's; otherwise for the council's candidate (the NPC). The council's candidate votes
 *     for himself;
 *   - 7 votes elects, at every election (regular, snap or vacancy), however late in the game.
 *
 * Election score = disposition, with the ward term read from the quarter-start snapshot
 *   + the Gazette's endorsement (+5, one at-large councillor the chair names) + the Crown Club (+7,
 *   one at-large councillor). The endorsement and the club are written by the lever actions.
 */
import { WARDS, square, type WardId } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { formatFlorins, type Cents } from "../../math/money";
import {
  CLUB_POINTS,
  CONTROL_DISPOSITION,
  CONTROL_QUARTERS,
  COUNCILLOR_SPEND_CAP,
  ENDORSEMENT_POINTS,
  MAYOR_MIN_REPUTATION,
  PLAYERS_FIRST_STAND_QUARTER,
  MAYOR_SEATS_TO_WIN,
  MAYOR_VOTE_BAR,
  MAYOR_VOTE_BAR_CONTENT,
  MAYOR_VOTE_BAR_RIOTOUS,
  MAYOR_VOTE_BAR_UNHAPPY,
  MOOD_INCUMBENT_ABOVE,
  MOOD_POPULIST_BELOW,
  MOOD_RIOT_BELOW,
  NO_CONFIDENCE_DISPOSITION,
  NO_CONFIDENCE_SEATS,
  NO_CONFIDENCE_FROM_QUARTER,
  PGZ_TICKER,
  TRAITS,
} from "./constants";
import { controlledCount, disposition, mayorOf } from "./council";
import type {
  Councillor,
  MayorBallot,
  MayorElectionKind,
  MayorElectionRecord,
  MayorElectionResult,
  MayoraltyState,
  QuarterStartSnapshot,
  Trait,
} from "./state";
import { pol, polR, seatPolR, type RO } from "./util";

type S = Readonly<GameState>;
type C = RO<Councillor>;
interface Problem {
  code: string;
  msg: string;
}
const bad = (code: string, msg: string): Problem => ({ code, msg });

/** Scores closer than this are an exact tie (floating-point noise only). */
const TIE_EPS = 1e-9;
const ELECTION_HISTORY = 12;

export function newMayoraltyState(): MayoraltyState {
  return {
    playerMayor: null,
    playerMayorReason: "",
    snapDue: false,
    ncLockUntil: 0,
    snapshot: null,
    spendQuarter: 0,
    spend: {},
    nominees: {},
    endorse: null,
    club: null,
    elections: [],
  };
}

/** The race state, created on first use (edition 3 only). */
export function race(state: GameState): MayoraltyState {
  const p = pol(state);
  return (p.race ??= newMayoraltyState());
}

export function raceR(state: S): RO<MayoraltyState> | null {
  return polR(state).race ?? null;
}

// ------------------------------------------------------------------ The quarter-start snapshot

/** Assessed value of one seat's holdings in a ward, and the ward's whole value (same terms as wardValueShare). */
function wardValues(state: S, ward: WardId): { total: number; bySeat: Partial<Record<SeatId, number>> } {
  let total = 0;
  const bySeat: Partial<Record<SeatId, number>> = {};
  for (const sq of WARDS[ward - 1]!.streets) {
    const s = square(sq);
    const lot = state.lots[sq]!;
    const v = ("price" in s ? s.price : 0) + lot.buildSpend;
    total += v;
    const o = lot.owner;
    if (o && state.seats.some((x) => x.id === o && x.status === "active")) bySeat[o as SeatId] = (bySeat[o as SeatId] ?? 0) + v;
  }
  return { total, bySeat };
}

function pgzChair(state: S): SeatId | null {
  const out = state.shares?.outstanding?.[PGZ_TICKER] ?? 0;
  if (out <= 0) return null;
  for (const s of state.seats) if (s.status === "active" && (state.shares.holdings[s.id]?.[PGZ_TICKER] ?? 0) * 2 > out) return s.id;
  return null;
}

/** Record what this quarter's Mayor vote reads "as at the start of the quarter" (§2.2). */
export function takeQuarterSnapshot(state: GameState): void {
  const r = race(state);
  const reputation: Partial<Record<SeatId, number>> = {};
  for (const s of state.seats) if (s.status === "active") reputation[s.id] = seatPolR(state, s.id).reputation;
  const wardValue: QuarterStartSnapshot["wardValue"] = [];
  const wardTotal: number[] = [];
  for (const w of WARDS) {
    const v = wardValues(state, w.id);
    wardValue.push(v.bySeat);
    wardTotal.push(v.total);
  }
  r.snapshot = { quarter: state.clock.quarter, reputation, wardValue, wardTotal, pgzChair: pgzChair(state) };
}

function snapshotNow(state: S): RO<QuarterStartSnapshot> | null {
  const s = raceR(state)?.snapshot ?? null;
  return s && s.quarter === state.clock.quarter ? s : null;
}

/** The seat's share of a ward as at the start of this quarter, or undefined without a snapshot. */
export function frozenWardShare(state: S, seat: SeatId, ward: WardId): number | undefined {
  const s = snapshotNow(state);
  if (!s) return undefined;
  const all = s.wardTotal[ward - 1] ?? 0;
  return all > 0 ? (s.wardValue[ward - 1]?.[seat] ?? 0) / all : 0;
}

/** Reputation as at the start of this quarter (the current figure without a snapshot). */
export function reputationAtQuarterStart(state: S, seat: SeatId): number {
  const s = snapshotNow(state);
  return s?.reputation[seat] ?? seatPolR(state, seat).reputation;
}

/** The Gazette's chair at the start of this quarter (for the endorsement lever). */
export function pgzChairAtQuarterStart(state: S): SeatId | null {
  return snapshotNow(state)?.pgzChair ?? null;
}

// ------------------------------------------------------------------ Who stands, the bar, the score

export interface BallotLine {
  seat: SeatId;
  standing: boolean;
  /** Why the seat is not on the ballot (empty when it is). */
  reasons: string[];
}

/** Every seat and whether it stands at an election held now (§2.2). */
export function mayorBallot(state: S): BallotLine[] {
  const q = state.clock.quarter;
  return state.seats.map((s) => {
    const reasons: string[] = [];
    if (s.status !== "active") reasons.push("bankrupt");
    else if (q < PLAYERS_FIRST_STAND_QUARTER) reasons.push(`players first stand for Mayor at the Q${PLAYERS_FIRST_STAND_QUARTER} election`);
    else {
      if (reputationAtQuarterStart(state, s.id) < MAYOR_MIN_REPUTATION) reasons.push(`Reputation below ${MAYOR_MIN_REPUTATION} at the start of the quarter`);
      if (q < seatPolR(state, s.id).chartersSuspendedUntil) reasons.push("under indictment");
    }
    return { seat: s.id, standing: reasons.length === 0, reasons };
  });
}

export function standingSeats(state: S): SeatId[] {
  return mayorBallot(state)
    .filter((b) => b.standing)
    .map((b) => b.seat);
}

/** The election bar at a given mood (§2.2): +15 above 75, +10 at 35–75, +5 below 35, 0 below 20. */
export function mayorVoteBar(mood: number): number {
  if (mood > MOOD_INCUMBENT_ABOVE) return MAYOR_VOTE_BAR_CONTENT;
  if (mood < MOOD_RIOT_BELOW) return MAYOR_VOTE_BAR_RIOTOUS;
  if (mood < MOOD_POPULIST_BELOW) return MAYOR_VOTE_BAR_UNHAPPY;
  return MAYOR_VOTE_BAR;
}

export interface ElectionScoreLine {
  councillor: string;
  /** Today's disposition toward the seat. */
  disposition: number;
  /** The disposition the vote reads: the ward term as at the start of the quarter. */
  frozenDisposition: number;
  endorsement: number;
  club: number;
  /** frozenDisposition + endorsement + club. */
  score: number;
}

export function endorsementTerm(state: S, c: C, seat: SeatId): number {
  const e = raceR(state)?.endorse;
  // one at-large councillor of the chair's choosing (an endorsement recorded without one reaches every at-large seat)
  return e && e.seat === seat && e.quarter === state.clock.quarter && c.ward === null && (e.councillor === undefined || e.councillor === c.id) ? ENDORSEMENT_POINTS : 0;
}

export function clubTerm(state: S, c: C, seat: SeatId): number {
  const k = raceR(state)?.club;
  return k && k.seat === seat && k.councillor === c.id && k.quarter === state.clock.quarter ? CLUB_POINTS : 0;
}

/** Councillor c's election score for a seat (§2.2). */
export function electionScore(state: S, c: C, seat: SeatId): number {
  if (c.vacant) return 0;
  const frozen = c.ward !== null ? frozenWardShare(state, seat, c.ward) : undefined;
  return disposition(state, c, seat, frozen) + endorsementTerm(state, c, seat) + clubTerm(state, c, seat);
}

/** A seat's own election score with every sitting councillor (the server shows each seat only its own). */
export function electionScores(state: S, seat: SeatId): ElectionScoreLine[] {
  return polR(state)
    .councillors.filter((c) => !c.vacant)
    .map((c) => {
      const frozen = c.ward !== null ? frozenWardShare(state, seat, c.ward) : undefined;
      const fd = disposition(state, c, seat, frozen);
      const en = endorsementTerm(state, c, seat);
      const cl = clubTerm(state, c, seat);
      return { councillor: c.id, disposition: disposition(state, c, seat), frozenDisposition: fd, endorsement: en, club: cl, score: fd + en + cl };
    });
}

export interface NextMayorElection {
  quarter: number;
  kind: "regular" | "snap";
  /** Seven of thirteen, at every election. */
  seatsToWin: number;
}

/** The next Mayor election: a snap at this quarter-end, else the next fourth quarter. */
export function nextMayorElection(state: S): NextMayorElection {
  const q = state.clock.quarter;
  const snap = raceR(state)?.snapDue ?? false;
  const quarter = snap ? q : q + ((4 - state.clock.quarterOfYear) % 4);
  const kind = snap && state.clock.quarterOfYear !== 4 ? "snap" : "regular";
  return { quarter, kind, seatsToWin: MAYOR_SEATS_TO_WIN };
}

// ------------------------------------------------------------------ The election

export interface MayorTally {
  candidates: SeatId[];
  votes: Partial<Record<SeatId, number>>;
  councilVotes: number;
  ballot: Record<string, MayorBallot>;
  /** Each candidate's score with each councillor (keyed by seat, so a server can show each only his own). */
  scores: Partial<Record<SeatId, Record<string, number>>>;
  winner: SeatId | null;
  result: MayorElectionResult;
  need: number;
  bar: number;
}

/**
 * The vote, without changing the state (§2.2–2.3). `npc` is the council's candidate (a councillor
 * id). Every kind of election (regular, snap, vacancy) needs the same 7 votes, however late.
 */
export function tallyMayorElection(state: S, _kind: Exclude<MayorElectionKind, "acclamation">, npc: string | null): MayorTally {
  const p = polR(state);
  const candidates = standingSeats(state);
  const bar = mayorVoteBar(p.mood);
  const votes: Partial<Record<SeatId, number>> = {};
  const scores: Partial<Record<SeatId, Record<string, number>>> = {};
  for (const s of candidates) {
    votes[s] = 0;
    scores[s] = {};
  }
  const ballot: Record<string, MayorBallot> = {};
  let councilVotes = 0;
  for (const c of p.councillors) {
    if (c.vacant) continue;
    let best: SeatId | null = null;
    let bs = -Infinity;
    let second = -Infinity;
    for (const s of candidates) {
      const v = electionScore(state, c, s);
      scores[s]![c.id] = v;
      if (v > bs) {
        second = bs;
        bs = v;
        best = s;
      } else if (v > second) second = v;
    }
    let vote: MayorBallot = "council";
    if (!(npc !== null && c.id === npc) && best !== null && bs >= bar && bs - second > TIE_EPS) vote = best;
    ballot[c.id] = vote;
    if (vote === "council") councilVotes++;
    else votes[vote] = votes[vote]! + 1;
  }
  // Seven votes elect (§2.3); with 13 councillors at most one player can reach them.
  const winner = candidates.find((s) => votes[s]! >= MAYOR_SEATS_TO_WIN) ?? null;
  const result: MayorElectionResult = winner ? "elected" : "kept";
  return { candidates, votes, councilVotes, ballot, scores, winner, result, need: MAYOR_SEATS_TO_WIN, bar };
}

function winReason(state: S, kind: MayorElectionKind, t: MayorTally): string {
  const n = polR(state).councillors.filter((c) => !c.vacant).length;
  const v = t.winner ? t.votes[t.winner]! : 0;
  const at = `at the close of Q${state.clock.quarterOfYear}, Year ${state.clock.year}`;
  if (kind === "snap") return `Mayor of Porthaven: elected ${v}–${n - v} after a Motion of No Confidence`;
  if (kind === "vacancy") return `Mayor of Porthaven: elected ${v}–${n - v} to the vacant chair ${at}`;
  return `Mayor of Porthaven: elected ${v}–${n - v} ${at}`;
}

function remember(state: GameState, rec: MayorElectionRecord): void {
  const r = race(state);
  r.elections.push(rec);
  if (r.elections.length > ELECTION_HISTORY) r.elections.splice(0, r.elections.length - ELECTION_HISTORY);
}

/** Hold a Mayor election with players on the ballot, after the council has named its candidate. */
export function holdMayorElection(state: GameState, ctx: ModuleContext, kind: Exclude<MayorElectionKind, "acclamation">): void {
  const p = pol(state);
  const r = race(state);
  const npc = mayorOf(state)?.id ?? null;
  const t = tallyMayorElection(state, kind, npc);
  const c = state.clock;
  const rec: MayorElectionRecord = {
    kind,
    result: t.result,
    quarter: c.quarter,
    year: c.year,
    quarterOfYear: c.quarterOfYear,
    winner: t.winner,
    councilCandidate: npc,
    votes: t.votes,
    councilVotes: t.councilVotes,
    need: t.need,
    bar: t.bar,
    mood: p.mood,
    ballot: t.ballot,
  };
  remember(state, rec);
  if (t.winner) {
    r.playerMayor = t.winner;
    r.playerMayorReason = winReason(state, kind, t);
  }
  const scores: Partial<Record<SeatId, Record<string, number>>> = {};
  for (const s of t.candidates) {
    const row: Record<string, number> = {};
    for (const [k, v] of Object.entries(t.scores[s]!)) row[k] = Math.round(v * 100) / 100;
    scores[s] = row;
  }
  ctx.emit({ type: "politics/mayorElection", election: { ...rec, votes: { ...rec.votes }, ballot: { ...rec.ballot } }, scores });
}

/**
 * The council step's elections under the Mayoralty (§2.2, after the sitting): the ward races and
 * the regular election at a fourth quarter; else a snap election after a passed No Confidence;
 * else a vacancy election. `wardElections` and `electNpcMayor` are the stock steps.
 */
export function councilElections(state: GameState, ctx: ModuleContext, wardElections: () => void, electNpcMayor: () => void): void {
  const r = race(state);
  if (state.clock.quarterOfYear === 4) {
    wardElections();
    r.nominees = {};
    electNpcMayor();
    holdMayorElection(state, ctx, "regular");
  } else if (r.snapDue) {
    if (mayorOf(state) === null) electNpcMayor();
    holdMayorElection(state, ctx, "snap");
  } else if (mayorOf(state) === null) {
    electNpcMayor();
    holdMayorElection(state, ctx, "vacancy");
  }
  r.snapDue = false;
}

/** Acclamation (§2.5): 7 councillors at +30 for 2 quarter-ends running, when no election was won. */
export function checkAcclamation(state: GameState, ctx: ModuleContext): void {
  const r = race(state);
  if (r.playerMayor) return;
  let best: SeatId | null = null;
  let bestN = -1;
  for (const s of state.seats) {
    if (s.status !== "active") continue;
    if (seatPolR(state, s.id).controlStreak < CONTROL_QUARTERS) continue;
    const n = controlledCount(state, s.id, CONTROL_DISPOSITION);
    if (n > bestN) (best = s.id), (bestN = n);
  }
  if (!best) return;
  r.playerMayor = best;
  r.playerMayorReason = `Mayor of Porthaven by acclamation: ${bestN} councillors at +${CONTROL_DISPOSITION} for ${CONTROL_QUARTERS} quarters`;
  const c = state.clock;
  const ballot: Record<string, MayorBallot> = {};
  for (const k of pol(state).councillors) if (!k.vacant) ballot[k.id] = disposition(state, k, best) >= CONTROL_DISPOSITION ? best : "council";
  const rec: MayorElectionRecord = {
    kind: "acclamation",
    result: "elected",
    quarter: c.quarter,
    year: c.year,
    quarterOfYear: c.quarterOfYear,
    winner: best,
    councilCandidate: pol(state).mayor,
    votes: { [best]: bestN },
    councilVotes: 0,
    need: MAYOR_SEATS_TO_WIN,
    bar: CONTROL_DISPOSITION,
    mood: pol(state).mood,
    ballot,
  };
  remember(state, rec);
  ctx.emit({ type: "politics/mayorElection", election: { ...rec, votes: { ...rec.votes }, ballot: { ...rec.ballot } }, scores: {} });
}

/** The player Mayor, if he is still solvent. */
export function playerMayor(state: S): { winner: SeatId; reason: string } | null {
  const r = raceR(state);
  if (!r?.playerMayor) return null;
  const w = r.playerMayor;
  return state.seats.some((s) => s.id === w && s.status === "active") ? { winner: w, reason: r.playerMayorReason } : null;
}

// ------------------------------------------------------------------ Motion of No Confidence (§2.4)

/** The No Confidence rules for tabling, beyond the usual ones (one motion a quarter, Reputation ≥ 20, the fee). */
export function noConfidenceTableProblem(state: S, seat: SeatId): Problem | null {
  if (state.clock.quarterOfYear === 4) return bad("POLITICS_LIMIT", "not in a fourth quarter: an election of a Mayor is already due");
  const p = polR(state);
  if (p.agenda.some((m) => m.spec.kind === "noConfidence")) return bad("POLITICS_DUPLICATE", "a Motion of No Confidence is already on the agenda");
  if (state.clock.quarter < NO_CONFIDENCE_FROM_QUARTER) return bad("POLITICS_LIMIT", `no Motion of No Confidence before quarter ${NO_CONFIDENCE_FROM_QUARTER}`);
  const lock = raceR(state)?.ncLockUntil ?? 0;
  if (state.clock.quarter < lock) return bad("POLITICS_LIMIT", `no Motion of No Confidence before quarter ${lock}`);
  const n = controlledCount(state, seat, NO_CONFIDENCE_DISPOSITION);
  if (n < NO_CONFIDENCE_SEATS)
    return bad("POLITICS_SUPPORT", `${NO_CONFIDENCE_SEATS} councillors at +${NO_CONFIDENCE_DISPOSITION} or more toward you are needed; you have ${n}`);
  return null;
}

// ------------------------------------------------------------------ Money and favours (§2.6)

/** Cents still allowed to `seat` with councillor `cid` this quarter under the ƒ200 cap. */
export function spendRoom(state: S, cid: string, seat: SeatId): Cents {
  const r = raceR(state);
  const used = r && r.spendQuarter === state.clock.quarter ? (r.spend[`${cid}|${seat}`] ?? 0) : 0;
  return Math.max(0, COUNCILLOR_SPEND_CAP - used);
}

export function spendCapProblem(state: S, cid: string, name: string, seat: SeatId, cents: Cents): Problem | null {
  const room = spendRoom(state, cid, seat);
  if (cents <= room) return null;
  return bad(
    "POLITICS_LIMIT",
    room > 0
      ? `${formatFlorins(COUNCILLOR_SPEND_CAP)} a quarter to each councillor: ${formatFlorins(room)} left with ${name}`
      : `${formatFlorins(COUNCILLOR_SPEND_CAP)} a quarter to each councillor: none left with ${name} this quarter`,
  );
}

export function recordSpend(state: GameState, cid: string, seat: SeatId, cents: Cents): void {
  const r = race(state);
  if (r.spendQuarter !== state.clock.quarter) {
    r.spendQuarter = state.clock.quarter;
    r.spend = {};
  }
  const k = `${cid}|${seat}`;
  r.spend[k] = (r.spend[k] ?? 0) + cents;
}

// ------------------------------------------------------------------ Ward Charter nomination (§2.6, §4.5)

/** The seat holding every street of the ward (its Ward Charter), or null. */
export function wardCharterHolder(state: S, ward: WardId): SeatId | null {
  const streets = WARDS[ward - 1]!.streets;
  const o = state.lots[streets[0]!]!.owner;
  if (!o || !state.seats.some((s) => s.id === o)) return null;
  return streets.every((sq) => state.lots[sq]!.owner === o) ? (o as SeatId) : null;
}

/** May `seat` name the challenger for `ward`'s council seat with these traits? */
export function nominateProblem(state: S, seat: SeatId, ward: unknown, traits: unknown): Problem | null {
  if (typeof ward !== "number" || !Number.isInteger(ward) || ward < 1 || ward > 8) return bad("INVALID_ARGUMENT", "bad ward");
  if (wardCharterHolder(state, ward as WardId) !== seat) return bad("ILLEGAL_ACTION", "only the holder of the Ward Charter may name its challenger");
  const c = polR(state).councillors.find((x) => x.ward === ward);
  if (!c || c.vacant) return bad("POLITICS_MOOT", "the ward's seat is vacant");
  if (raceR(state)?.nominees[c.id]) return bad("POLITICS_LIMIT", "the challenger for this ward is already named for this election");
  if (!Array.isArray(traits) || traits.length < 1 || traits.length > 2 || new Set(traits).size !== traits.length || traits.some((t) => !TRAITS.includes(t as Trait)))
    return bad("INVALID_ARGUMENT", "name one or two traits");
  return null;
}

export function nominate(state: GameState, ctx: ModuleContext, seat: SeatId, ward: WardId, traits: Trait[]): void {
  const p = pol(state);
  const c = p.councillors.find((x) => x.ward === ward)!;
  race(state).nominees[c.id] = { seat, traits: [...traits] };
  const ch = p.challengers[c.id];
  if (ch) ch.traits = [...traits];
  ctx.emit({ type: "politics/challengerNamed", seat, ward, councillor: c.id, name: ch?.name ?? "", traits: [...traits] });
}
