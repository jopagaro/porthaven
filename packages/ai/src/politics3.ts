/**
 * The rivals' political core under rules edition 3 (docs/MAYORALTY.md §2, §4.4). Every rival uses
 * it; its temper (personalities.ts TEMPERS) sets the appetite and which tools it picks up.
 *
 * It reads only what its own seat may see (mask.ts): the council's public books, the election
 * scores it can work out from them (a rival's hidden scandal reads 0, other seats' bribes are not
 * there), the agenda, the share register, the mood and the public exposures. It never reads the
 * telephone's book or the true cycle phase.
 *
 * What it knows of the rules:
 *  - a councillor votes for the player he favours most if that is at the bar (+15 above mood 75,
 *    +10 at 35–75, +5 below 35, 0 below 20) and strictly above every other player; 7 votes win, at
 *    every election, however late;
 *  - money is capped at ƒ200 a councillor a quarter (lobbying, donations and Mayoral backing
 *    together), so a race is paid for over the quarters before it;
 *  - campaign gifts of ƒ100 or more make the top donor of the winning side (+15 at the Q4 races,
 *    which come before the Mayor vote); one side of a race only;
 *  - a Motion of No Confidence brings a snap election at the quarter-end, 7 votes to win;
 *  - declared stances cost favour (−10 with each councillor who votes the other way).
 *
 * The order it works in, each desk turn (highest score first, so the planner takes them in turn):
 *   1. an election at this quarter-end it can win: pay for the missing votes, endorse, the Club;
 *   2. a rival who would win it: take his cheapest votes away, oppose his No Confidence;
 *   3. its own crises (an Investigation into it, a strike on its ward, an outage on its franchise);
 *   4. a snap election it would win: table No Confidence;
 *   5. the long campaign: spread the ƒ200 a councillor over the quarters before the next election;
 *   6. the council races: campaign gifts and challengers for its wards;
 *   7. the council's automatic motions it can carry, for the credit;
 *   8. the chairs' levers, by temper;
 *   9. the telephone, by temper;
 *  10. chairs for their levers (shares toward 51 of 100).
 */
import {
  BOARD,
  COUNCILLOR_SPEND_CAP,
  ELECTION_NOISE_SD,
  EMPLOYER_WARD,
  MAYOR_MIN_REPUTATION,
  MAYOR_SEATS_TO_WIN,
  PLAYERS_FIRST_STAND_QUARTER,
  SETTLE_COST,
  SETTLE_MOOD,
  SETTLE_POPULIST,
  SETTLE_REPUTATION,
  STORY_REPUTATION,
  TOP_DONOR_MIN,
  WARDS,
  campaignShift,
  chairOf,
  charterHolder,
  councillorViews,
  crisisCards,
  electionScore,
  exposuresOf,
  hardTimesTerm,
  incumbentShare,
  leverProblem,
  PHASES,
  mayorVoteBar,
  CLUB_POINTS,
  ENDORSEMENT_POINTS,
  moodPull,
  moneyInfluence,
  nominateProblem,
  normCdf,
  pPass,
  polR,
  quote,
  refPriceCents,
  spendRoom,
  standingSeats,
  type Action,
  type Councillor,
  type DocketItem,
  type GameState,
  type Motion,
  type MotionSpec,
  type SeatId,
} from "./engine";
import { temperOf } from "./personalities";
import type { Candidate, Temper } from "./types";
import { incomePerQuarter, lotsInWard, motionSelfImpact, motionValue } from "./valuation";
import type { SeatView } from "./view";

/** What the core needs of the planner's context (kept structural to avoid an import cycle). */
export interface PolCtx {
  state: Readonly<GameState>;
  /** The seat's own view of the table (mask.ts). */
  vstate: Readonly<GameState>;
  seat: SeatId;
  view: SeatView;
  docket: DocketItem[];
  memo: { failed: string[]; done: string[] };
  p: { temper?: string; weights: { blockLeader: number; netWorth: number; scandal: number } } & Parameters<typeof temperOf>[0];
  active: boolean;
}

const key = (a: Action): string => JSON.stringify(a);
const fl = (c: number) => `ƒ${Math.round(c / 100)}`;
const cand = (action: Action, score: number, reason: string): Candidate => ({ action, score, kind: "politics", reason });
function usable(ctx: PolCtx, a: Action): boolean {
  const k = key(a);
  return !ctx.memo.failed.includes(k) && !ctx.memo.done.includes(k);
}
function lines(ctx: PolCtx, type: string): DocketItem[] {
  return ctx.docket.filter((d) => d.action.type === type && usable(ctx, d.action));
}
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ------------------------------------------------------------------ Scores

/** Score bands (cents): above every investment, below emergencies (1e8+). */
export const P_WIN = 6e6;
export const P_BLOCK = 3e6;
export const P_CRISIS = 1.5e6;
export const P_SNAP = 4e6;

// ------------------------------------------------------------------ The race as this seat sees it

export interface RaceView {
  me: SeatId;
  standing: SeatId[];
  bar: number;
  /** Sitting councillors who vote for a player (the council's candidate votes for himself). */
  voters: Councillor[];
  score: (seat: SeatId, c: Councillor) => number;
  voteOf: Record<string, SeatId | "council">;
  votes: Partial<Record<SeatId, number>>;
  /** A Mayor election at this quarter-end (a fourth quarter, or No Confidence before the council). */
  dueNow: boolean;
  /** Quarters from this one to the next regular election, counting this one (1 in a fourth quarter). */
  ql: number;
  nc: Motion | null;
}

const raceCache = new WeakMap<object, Map<SeatId, RaceView>>();

/**
 * The mood the seat expects at this quarter-end, when a Mayor vote reads its bar: the city's
 * temper under the seat's belief about the cycle (the phase itself is hidden), then the engine's
 * pull back to 60 (§4.1). Strikes, outages and the landlords' rent policies are left out.
 */
export function moodForecast(mood: number, belief: readonly number[] | null): number {
  let term = 0;
  if (belief) PHASES.forEach((ph, i) => (term += (belief[i] ?? 0) * hardTimesTerm(ph)));
  const hit = Math.max(0, Math.min(100, mood + term));
  return Math.max(0, Math.min(100, hit + moodPull(hit)));
}

export function raceView(vs: Readonly<GameState>, me: SeatId, belief: readonly number[] | null = null): RaceView {
  const hit = raceCache.get(vs)?.get(me);
  if (hit) return hit;
  const p = polR(vs);
  const standing = standingSeats(vs);
  const qoy0 = vs.clock.quarterOfYear;
  const ncUp = p.agenda.some((m) => m.spec.kind === "noConfidence");
  // An election at this quarter-end reads the bar at the mood then; the stricter of now and then.
  const bar = qoy0 === 4 || ncUp ? Math.max(mayorVoteBar(p.mood), mayorVoteBar(moodForecast(p.mood, belief))) : mayorVoteBar(p.mood);
  const npc = p.mayor;
  const voters = p.councillors.filter((c) => !c.vacant && c.id !== npc) as Councillor[];
  const memo = new Map<string, number>();
  const score = (s: SeatId, c: Councillor): number => {
    const k = `${s}|${c.id}`;
    let v = memo.get(k);
    if (v === undefined) {
      v = electionScore(vs, c as never, s);
      memo.set(k, v);
    }
    return v;
  };
  const voteOf: Record<string, SeatId | "council"> = {};
  const votes: Partial<Record<SeatId, number>> = {};
  for (const s of standing) votes[s] = 0;
  for (const c of voters) {
    let best: SeatId | null = null;
    let bs = -Infinity;
    let second = -Infinity;
    for (const s of standing) {
      const v = score(s, c);
      if (v > bs) {
        second = bs;
        bs = v;
        best = s;
      } else if (v > second) second = v;
    }
    const vote = best !== null && bs >= bar && bs - second > 1e-9 ? best : "council";
    voteOf[c.id] = vote;
    if (vote !== "council") votes[vote] = (votes[vote] ?? 0) + 1;
  }
  const qoy = vs.clock.quarterOfYear;
  const nc = (p.agenda.find((m) => m.spec.kind === "noConfidence") as Motion | undefined) ?? null;
  const rv: RaceView = { me, standing, bar, voters, score, voteOf, votes, dueNow: qoy === 4 || nc !== null, ql: qoy === 4 ? 1 : 5 - qoy, nc };
  let m = raceCache.get(vs);
  if (!m) raceCache.set(vs, (m = new Map()));
  m.set(me, rv);
  return rv;
}

// ------------------------------------------------------------------ Money into favour

/** Raw influence of lobbying L and donations D (cents): 3√(L/ƒ10) + 2√(D/ƒ10). */
const pts = (L: number, D: number) => 3 * Math.sqrt(Math.max(0, L) / 1000) + 2 * Math.sqrt(Math.max(0, D) / 1000);

export interface Spend {
  lobby: number;
  donate: number;
}

/**
 * The cheapest lobbying + donations (cents, in ƒ5 steps) that add `need` points of favour with a
 * councillor who already holds L and D from this seat, spending at most `limit`; null if `limit`
 * cannot buy it. `factor` scales the √ terms (an Old Money background).
 */
export function spendFor(L: number, D: number, need: number, limit: number, factor = 1): Spend | null {
  if (need <= 0) return { lobby: 0, donate: 0 };
  const f = Math.max(0.1, factor);
  const base = pts(L, D);
  const goal = base + need / f;
  const est = ((goal * goal - base * base) / 1.3) * 100;
  const chunk = Math.max(500, Math.ceil(est / 40 / 500) * 500);
  let l = 0;
  let d = 0;
  for (let i = 0; i < 400; i++) {
    if (pts(L + l, D + d) >= goal) return { lobby: l, donate: d };
    const step = Math.min(chunk, limit - l - d);
    if (step < 500) return null;
    const gL = pts(L + l + step, D + d);
    const gD = pts(L + l, D + d + step);
    if (gL >= gD) l += step;
    else d += step;
  }
  return pts(L + l, D + d) >= goal ? { lobby: l, donate: d } : null;
}

/** Points that `cents` buys with a councillor (best split). */
export function pointsFor(L: number, D: number, cents: number, factor = 1): number {
  const a = allocate(L, D, cents);
  return (pts(L + a.lobby, D + a.donate) - pts(L, D)) * factor;
}

function factorOf(vs: Readonly<GameState>, c: Councillor, seat: SeatId): number {
  const raw = pts(c.lobby[seat] ?? 0, c.donations[seat] ?? 0);
  return raw > 0.5 ? moneyInfluence(vs, c as never, seat) / raw : 1;
}

/** The first payment of a spend as an action: the larger part first (lobbying on a tie). */
function payAction(seat: SeatId, cid: string, s: Spend): Action | null {
  if (s.lobby <= 0 && s.donate <= 0) return null;
  if (s.lobby >= s.donate) return { type: "politics/lobby", seat, councillor: cid, cents: s.lobby } as Action;
  return { type: "politics/donate", seat, councillor: cid, cents: s.donate } as Action;
}

// ------------------------------------------------------------------ Planning the office

export interface Row {
  c: Councillor;
  /** Points still wanted (≤ 0: the vote is safe). */
  need: number;
  /** Cents over the quarters to the election (Infinity: out of reach). */
  cost: number;
  /** This quarter's payment toward it. */
  now: Spend | null;
}

export interface Plan {
  rows: Row[];
  /** The cheapest seven, cheapest first. */
  pick: Row[];
  cost: number;
  /** Cents to pay this quarter. */
  costNow: number;
  feasible: boolean;
  /** Votes already safe. */
  safe: number;
}

/**
 * What it costs this seat to carry 7 councillors at the election `ql` quarters away (this one
 * counted): each at the bar + 1 and 2 points over every other standing player.
 */
export function planOffice(vs: Readonly<GameState>, rv: RaceView, ql: number): Plan {
  const me = rv.me;
  const rows: Row[] = [];
  let safe = 0;
  for (const c of rv.voters) {
    const mine = rv.score(me, c);
    let rival = -Infinity;
    for (const s of rv.standing) if (s !== me) rival = Math.max(rival, rv.score(s, c));
    const target = Math.max(rv.bar + 1, rival + 2);
    const need = target - mine;
    if (need <= 0) {
      safe += 1;
      rows.push({ c, need, cost: 0, now: null });
      continue;
    }
    if (target > 49) {
      rows.push({ c, need, cost: Infinity, now: null });
      continue;
    }
    const room = spendRoom(vs, c.id, me);
    const limit = room + COUNCILLOR_SPEND_CAP * Math.max(0, ql - 1) * 0.81;
    const L = c.lobby[me] ?? 0;
    const D = c.donations[me] ?? 0;
    const f = factorOf(vs, c, me);
    const s = spendFor(L, D, need, limit, f);
    if (!s) {
      rows.push({ c, need, cost: Infinity, now: null });
      continue;
    }
    const cost = s.lobby + s.donate;
    // Spread it: this quarter's share of what this quarter and the rest still need (what it has
    // already paid this quarter counted), more if the later quarters' caps cannot hold the rest.
    // No dust: a share under ƒ10 waits, unless the election is at this quarter-end.
    const later = COUNCILLOR_SPEND_CAP * Math.max(0, ql - 1) * 0.81;
    const paidQ = COUNCILLOR_SPEND_CAP - room;
    const share = ql <= 1 ? cost : Math.ceil(((paidQ + cost) * 1.1) / ql / 500) * 500 - paidQ;
    let nowCents = Math.min(room, Math.max(cost - later, share));
    if (ql > 1 && nowCents < 1000) nowCents = 0;
    const now = nowCents <= 0 ? null : nowCents >= cost ? s : allocate(L, D, nowCents);
    rows.push({ c, need, cost, now });
  }
  const pick = rows
    .filter((r) => Number.isFinite(r.cost))
    .sort((a, b) => a.cost - b.cost || a.need - b.need || cmp(a.c.id, b.c.id))
    .slice(0, MAYOR_SEATS_TO_WIN);
  const feasible = pick.length >= MAYOR_SEATS_TO_WIN && standingFor(rv, me);
  const cost = pick.reduce((a, r) => a + r.cost, 0);
  const costNow = pick.reduce((a, r) => a + (r.now ? r.now.lobby + r.now.donate : 0), 0);
  return { rows, pick, cost, costNow, feasible, safe };
}

/** The best split of `cents` (ƒ5 steps) between lobbying and donations for a councillor holding L and D. */
export function allocate(L: number, D: number, cents: number): Spend {
  let l = 0;
  let d = 0;
  for (let left = Math.floor(cents / 500) * 500; left >= 500; left -= 500) {
    if (pts(L + l + 500, D + d) >= pts(L + l, D + d + 500)) l += 500;
    else d += 500;
  }
  return { lobby: l, donate: d };
}

/** Lobbying, donations and Mayoral backing this seat has paid this quarter (the public ƒ200-cap book). */
export function spentThisQuarter(vs: Readonly<GameState>, seat: SeatId): number {
  const r = polR(vs).race;
  if (!r || r.spendQuarter !== vs.clock.quarter) return 0;
  let s = 0;
  for (const k of Object.keys(r.spend)) if (k.endsWith(`|${seat}`)) s += r.spend[k] ?? 0;
  return s;
}

function standingFor(rv: RaceView, s: SeatId): boolean {
  return rv.standing.includes(s);
}

/** The standing rival with the most projected votes (ties: the earlier seat), and his count. */
export function frontRunner(rv: RaceView): { seat: SeatId | null; votes: number } {
  let seat: SeatId | null = null;
  let votes = 0;
  for (const s of rv.standing) {
    if (s === rv.me) continue;
    const v = rv.votes[s] ?? 0;
    if (v > votes) (seat = s), (votes = v);
  }
  return { seat, votes };
}

/**
 * The rival to stop at an election this quarter-end: the most votes held now, then the most within
 * his reach (held or still takeable with what he may pay this quarter). `votes` is what he holds.
 */
function mostReach(vs: Readonly<GameState>, rv: RaceView): { seat: SeatId | null; votes: number; reach: number } {
  let seat: SeatId | null = null;
  let votes = 0;
  let reach = 0;
  for (const s of rv.standing) {
    if (s === rv.me) continue;
    const held = rv.votes[s] ?? 0;
    if (held < votes) continue;
    const r = reachOf(vs, rv, s);
    const n = r.now.length + r.takeable.length;
    if (held > votes || n > reach) (seat = s), (votes = held), (reach = n);
  }
  return { seat, votes, reach };
}

// ------------------------------------------------------------------ Stances, priced

/** P(councillor votes the other way from `stance`) under the seat's view (N(0,3) noise, threshold 1). */
function pOpposite(mu: number, forced: string | null, stance: number): number {
  if (forced === "absent") return 0;
  if (forced === "yes") return stance < 0 ? 1 : 0;
  if (forced === "no") return stance > 0 ? 1 : 0;
  return stance > 0 ? normCdf((-1 - mu) / 3) : 1 - normCdf((1 - mu) / 3);
}

/** The motion with this seat's stance set to `st` (a declared stance). */
function withStance(m: Motion, seat: SeatId, st: number): Motion {
  return { ...m, stances: { ...m.stances, [seat]: st as never } };
}

/** Florins one point of favour is worth to the seat now (more when it is in the race). */
export function pointValueCents(t: Temper, inRace: boolean): number {
  return t.pointFlorins * 100 * (inRace ? 2 : 1);
}

/**
 * The favour a declared stance costs (cents): −10 with each councillor expected to vote the other
 * way, at `pointCents` a point. Edition 3 resents only declared stances and never the party a
 * motion is about, so a seat that has not declared pays nothing.
 */
export function stanceCost(vs: Readonly<GameState>, m: Motion, seat: SeatId, st: number, pointCents: number, affected: boolean): number {
  if (st === 0 || affected) return 0;
  const views = councillorViews(vs, withStance(m, seat, st) as never);
  let n = 0;
  for (const v of views) if (!v.vacant) n += pOpposite(v.mu, v.forced, st);
  return n * 10 * pointCents;
}

/** P(pass) with this seat's stance set to `st`, on the seat's view. */
export function passWith(vs: Readonly<GameState>, m: Motion, seat: SeatId, st: number): number {
  return pPass(vs, withStance(m, seat, st) as never);
}

// ------------------------------------------------------------------ The core

export function politics3(ctx: PolCtx): Candidate[] {
  const out: Candidate[] = [];
  if (!ctx.active) return out;
  const { vstate: vs, seat, view: v } = ctx;
  const T = temperOf(ctx.p);
  const rv = raceView(vs, seat, v.belief);
  const standing = standingFor(rv, seat);
  const cash = v.cash;
  const reserve = Math.max(2000, v.buffer * 0.5);
  const spare = Math.max(0, cash - reserve);
  const qoy = vs.clock.quarterOfYear;
  // Lobbying and donations open to it now (not from the Gaol, not In Hiding): the Docket lists them.
  const canPay = ctx.docket.some((d) => d.action.type === "politics/lobby" || d.action.type === "politics/donate");

  // The office: the election at this quarter-end, or the next regular one.
  const ncPass = rv.nc ? pPass(vs, rv.nc as never) : 0;
  const electionNow = qoy === 4 || (rv.nc !== null && ncPass >= 0.2);
  const plan = planOffice(vs, rv, electionNow ? 1 : rv.ql);
  const budget = electionNow ? Math.max(0, cash - 2000) : T.ambition * 0.4 * Math.max(0, v.netWorth);
  const inRace = standing && plan.feasible && plan.cost <= budget && plan.costNow <= spare + (electionNow ? reserve : 0);
  const pointCents = pointValueCents(T, inRace || (rv.votes[seat] ?? 0) >= 4);
  const front = frontRunner(rv);

  // 1. An election this quarter-end that this seat can carry: every missing vote, now.
  if (inRace && canPay) {
    const band = electionNow ? P_WIN : 3e4 + 8e4 * T.ambition;
    // Before the election quarter it spends at most a quarter's budget (what it paid this quarter counted).
    let left = electionNow ? Infinity : T.ambition * 0.12 * Math.max(0, v.netWorth) - spentThisQuarter(vs, seat);
    for (const r of plan.pick) {
      if (!r.now) continue;
      if (left <= 0) break;
      left -= r.now.lobby + r.now.donate;
      const a = payAction(seat, r.c.id, r.now);
      if (a && usable(ctx, a) && (a as { cents: number }).cents <= cash - 500)
        out.push(cand(a, band + (a as { cents: number }).cents / 100 - r.cost / 1000, `${electionNow ? "carry" : "build"} ${r.c.name} for the Mayoralty (plan ${fl(plan.cost)} for 7, ${plan.safe} safe)`));
    }
  }
  if (electionNow && standing) out.push(...electionLevers(ctx, rv, plan, inRace));

  // 2. A rival who would carry the election: take his cheapest votes away.
  // (At an election this quarter-end every standing rival is weighed: the most votes within reach.)
  const threat = electionNow ? mostReach(vs, rv) : { ...front, reach: front.votes };
  const threatened = threat.votes >= MAYOR_SEATS_TO_WIN - 2 || (electionNow && threat.votes >= 3 && threat.reach >= MAYOR_SEATS_TO_WIN);
  if (canPay && threat.seat && threatened && (electionNow || qoy === 3)) out.push(...block(ctx, rv, threat.seat, threat.votes, electionNow, T, spare));

  // No Confidence before the council: support it if this seat would carry the snap, oppose it if a rival would.
  if (rv.nc) {
    const cur = rv.nc.stances[seat] ?? 0;
    const mineNc = rv.nc.sponsor === seat;
    const wantFor = inRace && electionNow;
    const rivalWins = front.seat !== null && front.votes >= MAYOR_SEATS_TO_WIN - 1;
    const want = wantFor ? 1 : rivalWins || (T.defendsMayor && !mineNc) ? -1 : 0;
    if (want !== 0 && want !== cur && !mineNc) {
      const it = lines(ctx, "politics/stance").find((d) => (d.action as { motion: string; stance: number }).motion === rv.nc!.id && (d.action as { stance: number }).stance === want);
      if (it) {
        // What the stance buys: the change in the odds. What it costs: the favour (−10 with each
        // councillor who votes the other way), which lands at the sitting, before the snap election
        // reads its scores, so a vote this seat holds or has blocked by under 10 points is lost with it.
        const p0 = passWith(vs, rv.nc, seat, cur);
        const p1 = passWith(vs, rv.nc, seat, want);
        const gain = want > 0 ? p1 - p0 : p0 - p1;
        const views = councillorViews(vs, withStance(rv.nc, seat, want) as never);
        let lost = 0;
        for (const c of rv.voters) {
          const cv = views.find((x) => x.id === c.id);
          if (!cv || pOpposite(cv.mu, cv.forced, want) < 0.5) continue;
          const mine = rv.score(seat, c);
          let rival = -Infinity;
          for (const s2 of rv.standing) if (s2 !== seat) rival = Math.max(rival, rv.score(s2, c));
          if (mine >= rival && mine - 10 < rival) lost += 1;
        }
        const pSnap = want > 0 ? p1 : p0 - gain;
        const cost = stanceCost(vs, rv.nc, seat, want, pointCents, false) + pSnap * lost * (want > 0 ? P_SNAP : P_BLOCK * T.block) / 3;
        const worth = gain * (want > 0 ? P_SNAP : rivalWins ? P_BLOCK * T.block : 3e5);
        if (worth > cost) out.push(cand(it.action, worth - cost, want > 0 ? "support the Motion of No Confidence: the snap election is ours" : rivalWins ? `oppose No Confidence: ${front.seat} would carry the snap election` : "defend the sitting Mayor"));
      }
    }
  }

  // 3. Crises that touch this seat.
  out.push(...crises(ctx, T, pointCents));

  // 4. A snap election it would carry: table No Confidence.
  if (T.noConfidence && standing && !rv.nc && qoy !== 4) {
    const snap = planOffice(vs, rv, 1);
    const it = lines(ctx, "politics/table").find((d) => (d.action as { motion: MotionSpec }).motion.kind === "noConfidence");
    const fee = it?.cost ?? 15000;
    if (it && snap.feasible && snap.costNow + fee <= cash - 2000) {
      const fake = { id: "nc-probe", spec: { kind: "noConfidence" }, sponsor: seat, bidCents: fee, tabledQuarter: vs.clock.quarter, tabledTurn: vs.turn.turnNumber, seq: 0, stances: {}, bribes: [], editorial: 0, editorialBy: null } as unknown as Motion;
      const pp = pPass(vs, fake as never);
      const minP = T.stirsUnrest ? 0.3 : 0.4;
      if (pp >= minP) out.push(cand(it.action, P_SNAP + pp * 1e5, `table No Confidence: the snap election costs ${fl(snap.cost)} for 7 (passes ${Math.round(pp * 100)}% on my reckoning)`));
    }
  }

  // 5. Council races (the fourth-quarter elections that come before the Mayor vote).
  if (qoy >= 3 && canPay) out.push(...councilRaces(ctx, rv, plan, T, inRace, spare));

  // 6. The long campaign is the plan above (paid from quarter 1 when it is in reach); the machine
  //    keeps its friends warm even when the office is out of reach this year, from the year before
  //    players first stand (favour bought earlier has mostly decayed by then: 10% a quarter).
  if (canPay && !inRace && T.machine && spare > 30000 && vs.clock.quarter >= PLAYERS_FIRST_STAND_QUARTER - 3) out.push(...machine(ctx, rv, spare));

  // 7. The council's automatic motions.
  out.push(...adopt(ctx, pointCents));

  // 8. Levers by temper (the election levers are above).
  out.push(...levers(ctx, rv, T, front, pointCents, electionNow));

  // 9. The telephone.
  out.push(...telephone(ctx, rv, T, front, spare));

  // Investigations into a rival who is close to the office.
  if (T.investigates && front.seat && front.votes >= 4) {
    const it = lines(ctx, "politics/table").find((d) => {
      const m = (d.action as { motion: MotionSpec }).motion;
      return m.kind === "investigation" && m.target === front.seat;
    });
    if (it && (it.cost ?? 0) < spare) {
      const fake = { id: "inv-probe", spec: (it.action as { motion: MotionSpec }).motion, sponsor: seat, bidCents: it.cost ?? 0, tabledQuarter: vs.clock.quarter, tabledTurn: vs.turn.turnNumber, seq: 0, stances: {}, bribes: [], editorial: 0, editorialBy: null } as unknown as Motion;
      const pp = pPass(vs, fake as never);
      const cost = stanceCost(vs, fake, seat, 1, pointCents, false);
      const worth = pp * (front.votes >= 6 ? P_BLOCK : 2e5) * T.block - cost - (it.cost ?? 0);
      if (pp >= 0.3 && worth > 0) out.push(cand(it.action, worth, `table an Investigation into ${front.seat} (${front.votes} votes on my reckoning)`));
    }
  }

  // 10. Chairs for their levers.
  out.push(...chairs(ctx, T, spare, inRace || vs.clock.quarter >= T.chairsFrom));
  return out;
}

// ------------------------------------------------------------------ The election levers

function electionLevers(ctx: PolCtx, rv: RaceView, plan: Plan, inRace: boolean): Candidate[] {
  const out: Candidate[] = [];
  const { seat } = ctx;
  const mine = rv.votes[seat] ?? 0;
  const contending = inRace || mine >= 3 || plan.safe >= 3;
  // The Gazette's endorsement and the Crown Club each reach one at-large councillor: the one whom
  // the lever's points move furthest toward a vote for this seat.
  const bestOf = (lever: string, pts: number): DocketItem | null => {
    let best: { d: DocketItem; gain: number } | null = null;
    for (const d of lines(ctx, "politics/lever")) {
      const a = d.action as { lever: string; councillor?: string };
      if (a.lever !== lever || !a.councillor) continue;
      const c = rv.voters.find((x) => x.id === a.councillor);
      if (!c) continue;
      const m = rv.score(seat, c) + pts;
      let rival = -Infinity;
      for (const s of rv.standing) if (s !== seat) rival = Math.max(rival, rv.score(s, c));
      const flips = rv.voteOf[c.id] !== seat && m >= rv.bar && m > rival + 1e-6;
      const gain = (flips ? 100 : 0) + Math.min(0, m - Math.max(rv.bar, rival));
      if (!best || gain > best.gain) best = { d, gain };
    }
    return best ? best.d : null;
  };
  const en = bestOf("endorse", ENDORSEMENT_POINTS);
  if (en) out.push(cand(en.action, contending ? P_WIN + 2e5 : 5e4, `the Gazette endorses me to ${(en.action as { councillor: string }).councillor}`));
  const club = bestOf("crownClub", CLUB_POINTS);
  if (club) out.push(cand(club.action, contending ? P_WIN + 1e5 : 3e4, `host ${(club.action as { councillor: string }).councillor} at the Crown Club`));
  return out;
}

// ------------------------------------------------------------------ Blocking a rival

/**
 * The votes a rival could hold at the election: those he holds now and those he can still take with
 * what he may pay each councillor this quarter (the ƒ200-cap book is public), on this seat's view.
 */
export function reachOf(vs: Readonly<GameState>, rv: RaceView, rival: SeatId): { now: string[]; takeable: string[]; answer: Record<string, number> } {
  const now: string[] = [];
  const takeable: string[] = [];
  const answer: Record<string, number> = {};
  for (const c of rv.voters) {
    const a = pointsFor(c.lobby[rival] ?? 0, c.donations[rival] ?? 0, spendRoom(vs, c.id, rival), factorOf(vs, c, rival));
    answer[c.id] = a;
    if (rv.voteOf[c.id] === rival) {
      now.push(c.id);
      continue;
    }
    let others = -Infinity;
    for (const s of rv.standing) if (s !== rival) others = Math.max(others, rv.score(s, c));
    const his = rv.score(rival, c) + a;
    if (his >= rv.bar && his > others + 1e-6) takeable.push(c.id);
  }
  return { now, takeable, answer };
}

function block(ctx: PolCtx, rv: RaceView, rival: SeatId, votes: number, now: boolean, T: Temper, spare: number): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, seat, view: v } = ctx;
  if (T.block <= 0 || spare < 2000) return out;
  const reach = reachOf(vs, rv, rival);
  const potential = reach.now.length + reach.takeable.length;
  // A rival who would carry the election this quarter-end ends the game: every florin it can spare.
  const ends = now && potential >= MAYOR_SEATS_TO_WIN;
  const budget = ends ? Math.max(0, v.cash - 2000) * Math.min(1, T.block) : T.block * 0.5 * spare;
  // Make this seat's score at least his with one of his councillors, or with one he could still take
  // (a tie goes to the council's candidate). Best where he cannot answer: a block that covers what he
  // may still pay there holds whatever he does later in the quarter. Where none can hold, the one
  // that leaves him the least room to answer.
  let best: { c: Councillor; s: Spend; cost: number; holds: boolean; slack: number } | null = null;
  const targets = new Set([...reach.now, ...(ends ? reach.takeable : [])]);
  for (const c of rv.voters) {
    if (!targets.has(c.id)) continue;
    const answer = reach.answer[c.id] ?? 0;
    const holdsNow = rv.voteOf[c.id] === rival;
    // For a vote he holds: reach his score; for one he could take: reach what he could pay it up to.
    const gap = rv.score(rival, c) + (holdsNow ? 0 : answer) - rv.score(seat, c) + 0.5;
    const room = spendRoom(vs, c.id, seat);
    const L = c.lobby[seat] ?? 0;
    const D = c.donations[seat] ?? 0;
    const f = factorOf(vs, c, seat);
    const most = pointsFor(L, D, room, f);
    if (most < gap) continue;
    const sure = holdsNow ? spendFor(L, D, gap + answer, room, f) : spendFor(L, D, gap, room, f);
    const s = sure ?? allocate(L, D, room);
    const cost = s.lobby + s.donate;
    const holds = sure !== null;
    const slack = holds ? 0 : answer - (most - gap);
    const better =
      !best ||
      (holds && !best.holds) ||
      (holds && best.holds && (cost < best.cost || (cost === best.cost && c.id < best.c.id))) ||
      (!holds && !best.holds && (slack < best.slack || (slack === best.slack && c.id < best.c.id)));
    if (better) best = { c, s, cost, holds, slack };
  }
  if (!best || best.cost > budget) return out;
  const a = payAction(seat, best.c.id, best.s);
  if (!a || !usable(ctx, a)) return out;
  const band = ends || votes >= MAYOR_SEATS_TO_WIN ? P_BLOCK : votes === MAYOR_SEATS_TO_WIN - 1 ? 6e5 : 1.5e5;
  out.push(cand(a, (now ? band : band / 3) * T.block - best.cost, `keep ${best.c.name} from voting ${rival} for Mayor (${votes} votes on my reckoning, ${potential} within his reach)`));
  return out;
}

// ------------------------------------------------------------------ Crises

function crises(ctx: PolCtx, T: Temper, pointCents: number): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, seat, view: v } = ctx;
  const cards = crisisCards(vs, seat, ctx.docket);
  for (const card of cards) {
    for (const d of card.lines) {
      if (d.available === false || !usable(ctx, d.action)) continue;
      const a = d.action as { type: string; stance?: number; tool?: string; skip?: boolean };
      if (card.kind === "investigation" || card.kind === "exposure") {
        if (a.type === "politics/stance" && a.stance === -1) out.push(cand(d.action, P_CRISIS, "oppose the Investigation into me"));
        if (a.type === "politics/dark" && a.tool === "police" && T.dark.police && (d.cost ?? 15000) < v.freeCash) {
          const m = polR(vs).agenda.find((x) => x.id === card.motion);
          const pp = m ? passWith(vs, m as Motion, seat, -1) : 0;
          if (pp > 0.3) out.push(cand(d.action, P_CRISIS * pp - 15 * 13 * 0.15 * pointCents, "pay the Chief before the Investigation vote"));
        }
      } else if (card.kind === "strike") {
        if ((a.type === "events/concedeStrike" || a.type === "events/hireStrikebreakers") && (d.cost ?? 0) <= v.freeCash * 0.6) out.push(cand(d.action, 4e4 - (d.cost ?? 0), "answer the tenants' strike"));
        // The settlement lever is priced with the other levers (levers below).
      } else if (card.kind === "outage") {
        if ((a.type === "politics/setUpkeep" || a.type === "property/setUpkeep") && a.skip === false) out.push(cand(d.action, 2e4, "resume the upkeep after the outage"));
      }
    }
  }
  return out;
}

// ------------------------------------------------------------------ Council races

function councilRaces(ctx: PolCtx, rv: RaceView, plan: Plan, T: Temper, inRace: boolean, spare: number): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, state, seat } = ctx;
  const p = polR(vs);
  // Name the challenger for each ward it holds the charter of (his +15 if he wins).
  for (const w of WARDS) {
    const traits = [...T.nominee];
    if (nominateProblem(state, seat, w.id, traits) !== null) continue;
    const a = { type: "politics/nominate", seat, ward: w.id, traits } as unknown as Action;
    if (usable(ctx, a)) out.push(cand(a, 2e4, `name the challenger for ${w.name}`));
  }
  // Campaign gifts: top donor (ƒ100 or more) of the incumbent's side, for the councillors it wants.
  const want = new Set<string>((inRace ? plan.pick : []).map((r) => r.c.id));
  if (T.machine || inRace || (rv.votes[seat] ?? 0) >= 3) for (const c of rv.voters) if (rv.voteOf[c.id] === seat || rv.score(seat, c) >= rv.bar - 5) want.add(c.id);
  let budget = Math.min(spare * 0.5, (T.machine ? 1 : 0.6) * 6 * 15000);
  const camp = lines(ctx, "politics/campaign");
  for (const c of rv.voters) {
    if (!want.has(c.id) || budget < TOP_DONOR_MIN) continue;
    const book = p.campaign[c.id] ?? { incumbent: {}, challenger: {} };
    const nominee = p.race?.nominees?.[c.id]?.seat === seat;
    const side: "incumbent" | "challenger" = nominee ? "challenger" : "incumbent";
    if ((book[side === "incumbent" ? "challenger" : "incumbent"][seat] ?? 0) > 0) continue;
    const mineNow = book[side][seat] ?? 0;
    let top = 0;
    for (const s of Object.keys(book[side])) if (s !== seat) top = Math.max(top, book[side][s as SeatId] ?? 0);
    const goal = Math.max(TOP_DONOR_MIN, top + 1000);
    const give = Math.ceil((goal - mineNow) / 500) * 500;
    if (give <= 0 || give > budget || give > 30000) continue;
    if (!camp.some((d) => (d.action as { councillor: string }).councillor === c.id)) continue;
    const share = incumbentShare(vs, c as never) + (side === "incumbent" ? 1 : -1) * (campaignShift(sumOf(book[side]) + give) - campaignShift(sumOf(book[side])));
    const pWin = side === "incumbent" ? normCdf((share - 50) / ELECTION_NOISE_SD) : 1 - normCdf((share - 50) / ELECTION_NOISE_SD);
    const a = { type: "politics/campaign", seat, councillor: c.id, side, cents: give } as Action;
    if (!usable(ctx, a)) continue;
    const worth = (inRace && rv.ql === 1 ? P_WIN / 4 : 2e4) * pWin - give;
    if (worth > 0) out.push(cand(a, worth, `campaign ${fl(give)} for ${side === "incumbent" ? c.name : "the challenger to " + c.name}: top donor of the winning side gets +15`));
    budget -= give;
  }
  return out;
}

function sumOf(book: Partial<Record<SeatId, number>>): number {
  let s = 0;
  for (const k of Object.keys(book)) s += book[k as SeatId] ?? 0;
  return s;
}

/** The machine (Brask): keep the at-large men warm, the friendliest who is short of the bar first. */
function machine(ctx: PolCtx, rv: RaceView, spare: number): Candidate[] {
  const { vstate: vs, seat } = ctx;
  const rows = rv.voters
    .filter((c) => c.ward === null && spendRoom(vs, c.id, seat) >= 5000)
    .map((c) => ({ c, s: rv.score(seat, c) }))
    .filter((x) => x.s < rv.bar + 8)
    .sort((a, b) => b.s - a.s || cmp(a.c.id, b.c.id));
  const x = rows[0];
  if (!x) return [];
  const cents = Math.min(10000, Math.floor(spare / 20 / 500) * 500);
  if (cents < 2500) return [];
  const a = { type: "politics/lobby", seat, councillor: x.c.id, cents } as Action;
  return usable(ctx, a) ? [cand(a, 1.5e4, `keep ${x.c.name} warm`)] : [];
}

// ------------------------------------------------------------------ Automatic motions

function adopt(ctx: PolCtx, pointCents: number): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, seat, view: v } = ctx;
  const p = polR(vs);
  for (const d of lines(ctx, "politics/adopt")) {
    const m = p.agenda.find((x) => x.id === (d.action as { motion: string }).motion) as Motion | undefined;
    if (!m) continue;
    const traits: string[] = m.spec.kind === "rentControl" ? ["populist"] : m.spec.kind === "reliefBill" ? ["populist", "machine"] : m.spec.kind === "policeBudget" ? ["machine", "corrupt"] : [];
    let credit = 0;
    for (const c of p.councillors) if (!c.vacant && traits.some((t) => c.traits.includes(t as never))) credit += 5;
    const sponsored = { ...m, sponsor: seat } as Motion;
    const pp = passWith(vs, sponsored, seat, 1);
    const own = motionSelfImpact(vs, v, seat, m.spec);
    const cost = stanceCost(vs, sponsored, seat, 1, pointCents, false);
    const worth = pp * (credit * pointCents + own) - (d.cost ?? 5000) - cost;
    if (worth > 500) out.push(cand(d.action, worth, `adopt the council's ${m.spec.kind} for the credit (${credit} points if it carries)`));
  }
  return out;
}

// ------------------------------------------------------------------ The chairs' levers

function earningsAtRisk(vs: Readonly<GameState>, seat: SeatId, t: string): number {
  const out = vs.shares.outstanding[t] ?? 0;
  if (out <= 0) return 0;
  const held = vs.shares.holdings[seat]?.[t] ?? 0;
  // A quarter's earnings is about a sixtieth of the price (a P/E near 15 on a year).
  return (refPriceCents(vs, t) * held) / 60;
}

function levers(ctx: PolCtx, rv: RaceView, T: Temper, front: { seat: SeatId | null; votes: number }, pointCents: number, electionNow: boolean): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, seat, view: v } = ctx;
  const p = polR(vs);
  const rival = front.seat;
  const count = (trait: string) => p.councillors.filter((c) => !c.vacant && c.traits.includes(trait as never)).length;
  const soon = electionNow || vs.clock.quarterOfYear === 3;
  for (const d of lines(ctx, "politics/lever")) {
    const a = d.action as { lever: string; ticker: string; target?: SeatId; ward?: number; motion?: string; slant?: number };
    switch (a.lever) {
      case "story": {
        if (!a.target) break;
        const worth = storyWorth(vs, rv, v, a.target, T, pointCents, front, electionNow);
        if (worth > 0) out.push(cand(d.action, worth, `the Gazette's story on ${a.target} (his scandal is public)`));
        break;
      }
      case "freeFares": {
        const worth = count("populist") * 5 * pointCents - earningsAtRisk(vs, seat, a.ticker);
        if (soon && worth > 0) out.push(cand(d.action, worth, "free fares on the trams: the Populists remember"));
        break;
      }
      case "settleStrike": {
        const worth = settleWorth(vs, v, seat, a.ticker, T, pointCents, rv, front);
        if (worth > 0) out.push(cand(d.action, worth, `settle the ${WARDS[(EMPLOYER_WARD[a.ticker] ?? 1) - 1]!.name} strike at ${a.ticker}'s cost`));
        break;
      }
      case "lockOut": {
        const worth = count("developer") * 3 * pointCents + (T.stirsUnrest && p.mood >= 35 ? 3 * pointCents * 4 : 0) - 0.5 * earningsAtRisk(vs, seat, a.ticker) * 2;
        if (soon && worth > 0) out.push(cand(d.action, worth, "lock out the men: the Developers remember"));
        break;
      }
      case "underwrite": {
        const m = p.agenda.find((x) => x.id === a.motion);
        if (!m) break;
        const val = motionSelfImpact(vs, ctx.view, seat, m.spec as MotionSpec);
        const worth = (val > 0 ? 0.2 * val : 0) + count("machine") * 5 * pointCents * passWith(vs, m as Motion, seat, m.stances[seat] ?? 0);
        if (worth > 2000) out.push(cand(d.action, worth, `MBP underwrites the ${m.spec.kind} bill`));
        break;
      }
      case "deferUpkeep": {
        if (!(T.stirsUnrest || T.id === "utility") || p.mood < 35 || !rival || !a.ward) break;
        if (charterHolder(vs, a.ward as never) !== rival) break;
        out.push(cand(d.action, 2e4 * T.block, `defer upkeep in ${WARDS[a.ward - 1]!.name}, ${rival}'s ward`));
        break;
      }
    }
  }
  // The Gazette's editorial (the slant lever): the Docket does not list it as a lever line, so the
  // core writes it for each pending motion and keeps those the engine would take.
  if (chairOf(vs, "PGZ") === seat) {
    const blockW = ctx.p.weights.blockLeader / Math.max(0.1, ctx.p.weights.netWorth);
    for (const o of slantOptions(vs, v, seat, blockW, pointCents, T, front)) {
      const args = { ticker: "PGZ", lever: "slant" as const, motion: o.motion.id, slant: o.slant };
      if (leverProblem(vs, seat, args as never) !== null) continue;
      const act = { type: "politics/lever", seat, ...args } as unknown as Action;
      if (!usable(ctx, act) || o.gain <= 500) continue;
      out.push(cand(act, o.gain, `the Gazette's editorial ${o.slant > 0 ? "for" : "against"} ${o.motion.spec.kind} (the odds ${o.slant > 0 ? "up" : "down"} ${Math.round(Math.abs(o.dp) * 100)} points)`));
    }
  }
  return out;
}

// ------------------------------------------------------------------ The Gazette and the strike settlement, priced

/** A point of Reputation (a tenth of a point with every councillor) lasts about this many times a point of favour. */
const REPUTATION_PERSIST = 3;

/** Traits that credit the sponsor of a council motion it adopted, if it carries (§4.2). */
function creditTraits(kind: string): string[] {
  return kind === "rentControl" ? ["populist"] : kind === "reliefBill" ? ["populist", "machine"] : kind === "policeBudget" ? ["machine", "corrupt"] : [];
}

/** Councillors who would credit this seat +5 if the motion carries (it adopted the council's motion). */
function sponsorCredit(vs: Readonly<GameState>, m: Motion, seat: SeatId): number {
  if (m.sponsor !== seat || !m.auto) return 0;
  const traits = creditTraits(m.spec.kind);
  let n = 0;
  for (const c of polR(vs).councillors) if (!c.vacant && traits.some((t) => c.traits.includes(t as never))) n += 1;
  return n * 5;
}

/** How much a rival matters to this seat: the front-runner (or 3+ votes) 1, the richest above it 0.6, any other 0.25. */
function threatOf(rv: RaceView, v: SeatView, front: { seat: SeatId | null; votes: number }, s: SeatId): number {
  if (s === front.seat || (rv.votes[s] ?? 0) >= 3) return 1;
  return s === v.leader ? 0.6 : 0.25;
}

export interface SlantOption {
  motion: Motion;
  slant: 1 | -1;
  /** The change in the pass odds. */
  dp: number;
  /** Cents: the change in the odds times what the motion is worth to the seat. */
  gain: number;
}

/**
 * The Gazette's editorial (±2 on the motion's mood term with every councillor, §2.7) on each
 * pending motion, priced as the planner prices a stance: the change in the odds times what the
 * motion is worth to the seat (motionValue, plus the credit of a council motion it adopted, plus
 * the block of an Investigation into the rival nearest the office). The better side of each motion.
 */
export function slantOptions(vs: Readonly<GameState>, v: SeatView, seat: SeatId, blockW: number, pointCents: number, T: Temper, front: { seat: SeatId | null; votes: number }): SlantOption[] {
  const out: SlantOption[] = [];
  for (const m of polR(vs).agenda as Motion[]) {
    if (m.spec.kind === "noConfidence") continue;
    let val = motionValue(vs, v, m.spec as MotionSpec, blockW) + sponsorCredit(vs, m, seat) * pointCents;
    if (m.spec.kind === "investigation" && m.spec.target !== seat && m.spec.target === front.seat && front.votes >= 4) val += (front.votes >= 6 ? P_BLOCK : 2e5) * T.block;
    if (Math.abs(val) < 100) continue;
    const slant: 1 | -1 = val > 0 ? 1 : -1;
    if (m.editorial === slant) continue;
    const p0 = pPass(vs, m as never);
    const p1 = pPass(vs, { ...m, editorial: slant } as never);
    const dp = p1 - p0;
    const gain = dp * val;
    if (gain > 0) out.push({ motion: m, slant, dp, gain });
  }
  return out;
}

/**
 * The Gazette's story on a rival whose scandal is public (his Reputation −5, so −0.5 with every
 * councillor; below 20 at a quarter's start he cannot stand), priced on the same basis as the
 * other levers: the favour he loses at this seat's price of a point, weighted by how much he
 * matters to it, plus the votes for Mayor it takes from him and the standing it costs him.
 */
export function storyWorth(vs: Readonly<GameState>, rv: RaceView, v: SeatView, target: SeatId, T: Temper, pointCents: number, front: { seat: SeatId | null; votes: number }, electionNow: boolean): number {
  const p = polR(vs);
  const rep = p.seats[target]?.reputation ?? 50;
  const drop = Math.min(rep, -STORY_REPUTATION) / 10;
  if (drop <= 0) return 0;
  const n = p.councillors.filter((c) => !c.vacant).length;
  const w = threatOf(rv, v, front, target);
  // Reputation does not decay as favour does (10% a quarter): it stays until he earns it back, a
  // point a clean quarter, so it counts at REPUTATION_PERSIST quarters of favour.
  let worth = n * drop * pointCents * Math.max(0.5, T.block) * w * REPUTATION_PERSIST;
  const votes = rv.votes[target] ?? 0;
  if (votes >= 4) {
    let flips = 0;
    for (const c of rv.voters) {
      if (rv.voteOf[c.id] !== target) continue;
      const his = rv.score(target, c) - drop;
      let other = -Infinity;
      for (const s of rv.standing) if (s !== target) other = Math.max(other, rv.score(s, c));
      if (his < rv.bar || his - other <= 1e-9) flips += 1;
    }
    worth += flips * (electionNow ? (votes >= MAYOR_SEATS_TO_WIN - 1 ? P_BLOCK / 3 : 1e5) : 3e4) * T.block;
  }
  if (w >= 0.6 && rep >= MAYOR_MIN_REPUTATION && rep + STORY_REPUTATION < MAYOR_MIN_REPUTATION) worth += 2e5 * Math.max(0.5, T.block) * w;
  return worth;
}

/**
 * Settling the tenants' strike in the company's ward (ƒ100 of its cash; the strike ends now;
 * mood +3; Reputation +2; Populists +5), priced: the Populists' favour and the Reputation at the
 * seat's price of a point, its own rents in the ward resumed, the Populists' blame (−3 each) it
 * spares itself as the ward's charter holder (or spares a rival, which counts against), its share
 * of the company's ƒ100, and for a temper souring the city for its own snap election, the mood.
 */
export function settleWorth(vs: Readonly<GameState>, v: SeatView, seat: SeatId, ticker: string, T: Temper, pointCents: number, rv: RaceView, front: { seat: SeatId | null; votes: number }): number {
  const ward = EMPLOYER_WARD[ticker];
  if (!ward) return 0;
  const p = polR(vs);
  const sitting = p.councillors.filter((c) => !c.vacant);
  const populists = sitting.filter((c) => c.traits.includes("populist" as never)).length;
  let worth = populists * SETTLE_POPULIST * pointCents + (sitting.length * SETTLE_REPUTATION * pointCents * REPUTATION_PERSIST) / 10;
  // Half a quarter's rent on its own lots in the ward (a strike runs to the next quarter-end).
  for (const sq of lotsInWard(vs, seat, ward)) worth += 0.5 * incomePerQuarter(vs, v, sq, seat);
  const holder = charterHolder(vs, ward as never);
  if (holder === seat) worth += populists * 3 * pointCents;
  else if (holder) worth -= populists * 3 * pointCents * T.block * threatOf(rv, v, front, holder as SeatId) * 0.5;
  const out = vs.shares.outstanding[ticker] ?? 0;
  if (out > 0) worth -= (SETTLE_COST * (vs.shares.holdings[seat]?.[ticker] ?? 0)) / out;
  // A temper that sours the city for a snap election of its own gives the mood back.
  if (T.stirsUnrest && T.noConfidence && p.mood >= 35 && (rv.votes[seat] ?? 0) >= 3) worth -= SETTLE_MOOD * pointCents * 4;
  return worth;
}

// ------------------------------------------------------------------ The telephone

function telephone(ctx: PolCtx, rv: RaceView, T: Temper, front: { seat: SeatId | null; votes: number }, spare: number): Candidate[] {
  const out: Candidate[] = [];
  const { vstate: vs, seat, view: v } = ctx;
  if (!T.dark.strike && !T.dark.arson && !T.dark.police) return out;
  const p = polR(vs);
  const myScandal = p.seats[seat]?.scandal ?? 0;
  // Exposure costs favour with every councillor: scandal ÷ 5 a point (Reformers double).
  const scandalCost = (pts: number, chance: number) => chance * (pts / 5) * 13 * 1.3 * pointValueCents(T, true) * (ctx.p.weights.scandal / 8) + chance * 1e5;
  const leaderNw = v.leader;
  // The target: the race's front-runner when he is close, else (the agitator) the richest rival far ahead.
  const target = front.seat && front.votes >= 4 ? front.seat : T.stirsUnrest && leaderNw && (v.netWorthBySeat[leaderNw] ?? 0) > 1.5 * Math.max(1, v.netWorth) ? leaderNw : null;
  const wantsSnap = T.stirsUnrest && T.noConfidence && vs.clock.quarterOfYear !== 4 && (rv.votes[seat] ?? 0) >= 3;
  if (myScandal + 20 < 50) {
    if (T.dark.strike && p.mood >= 30 && (target || wantsSnap)) {
      for (const d of lines(ctx, "politics/dark")) {
        const a = d.action as { tool: string; target: number };
        if (a.tool !== "strike") continue;
        const holder = charterHolder(vs, a.target as never);
        if (target ? holder !== target : holder === seat) continue;
        const worth = (target ? 1.2e5 * T.block : 6e4) - scandalCost(10, 0.25) - (d.cost ?? 10000);
        if (worth > 0 && (d.cost ?? 10000) < spare) out.push(cand(d.action, worth, `the Mission: stir the tenants of ${WARDS[a.target - 1]!.name}`));
        break;
      }
    }
    if (T.dark.arson && target && spare > 60000) {
      let best: { d: DocketItem; level: number } | null = null;
      for (const d of lines(ctx, "politics/dark")) {
        const a = d.action as { tool: string; target: number };
        if (a.tool !== "arson" || vs.lots[a.target]?.owner !== target) continue;
        const s = BOARD[a.target]!;
        const ward = s.kind === "street" ? s.ward : null;
        const his = ward !== null && rv.voters.some((c) => c.ward === ward && rv.voteOf[c.id] === target);
        const level = vs.lots[a.target]!.level + (his ? 2 : 0);
        if (!best || level > best.level) best = { d, level };
      }
      if (best) {
        const worth = 1.5e5 * T.block - scandalCost(20, 0.35) - (best.d.cost ?? 20000);
        if (worth > 0) out.push(cand(best.d.action, worth, `H.: a fire on ${target}'s best lot`));
      }
    }
  }
  if (T.dark.police) {
    const d = lines(ctx, "politics/dark").find((x) => (x.action as { tool: string }).tool === "police");
    const threatened = p.agenda.some((m) => m.spec.kind === "investigation" && m.spec.target === seat) || exposuresOf(vs, seat).some((e) => e.quarter >= vs.clock.quarter - 1);
    if (d && threatened && myScandal + 15 < 60 && (d.cost ?? 15000) < spare) out.push(cand(d.action, 8e4 - scandalCost(15, 0.15), "the Chief: pay him off this quarter"));
  }
  return out;
}

// ------------------------------------------------------------------ Chairs

function chairs(ctx: PolCtx, T: Temper, spare: number, keen: boolean): Candidate[] {
  const out: Candidate[] = [];
  const { state, seat } = ctx;
  if (!keen || spare < 30000 || state.clock.quarter < 2) return out;
  const held = (t: string) => state.shares.holdings[seat]?.[t] ?? 0;
  const owned = T.chairs.filter((t) => chairOf(state, t) === seat).length;
  if (owned >= T.maxChairs) return out;
  for (const t of T.chairs) {
    const outN = state.shares.outstanding[t] ?? 0;
    if (outN <= 0 || chairOf(state, t) === seat) continue;
    if (chairOf(state, t) !== null) continue; // another seat holds it: it would take a tender
    const need = Math.floor(outN / 2) + 1 - held(t);
    if (need <= 0) continue;
    const free = (state.shares.holdings as Record<string, Record<string, number> | undefined>)["ECONOMY"]?.[t] ?? 0;
    const ref = refPriceCents(state, t);
    // Orders of at most ƒ400 (impact about 2% each way), as many turns as it takes.
    const qty = Math.min(need, free, Math.floor(40000 / Math.max(1, ref)), Math.floor((spare * 0.5) / Math.max(1, ref * 1.03)));
    if (qty < 1) return out;
    const a = { type: "bourse/buy", seat, ticker: t, qty } as Action;
    if (!usable(ctx, a) || !ctx.docket.some((d) => d.action.type === "bourse/buy" && (d.action as { ticker: string }).ticker === t)) return out;
    const fill = quote(state, t, qty, { onFloor: false, absorb: true, seat });
    const cost = -fill.cashDelta;
    if (cost > spare * 0.5) return out;
    // The lever's worth to it over a year, less the impact and fees on the way in and out.
    const leak = 2 * Math.max(0, cost - qty * ref) + 0.02 * cost;
    out.push(cand(a, 4e4 * T.ambition - leak, `buy ${qty} ${t} toward its chair (${held(t)}/${outN}; the lever)`));
    return out; // one company at a time, in order
  }
  return out;
}
