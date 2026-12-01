/**
 * The Mayoralty rules (b-mayor-spec.md) as sim-only engine logic. Bundle-time patches in
 * mp-mayor-rpatches.ts call into `globalThis.__MY`; every entry point is a no-op unless its
 * `__LL` flag is set, so with no flags the patched engine plays the stock rules.
 *
 * New state lives at `state.modules.politics.mx` (plain JSON). The spec named it `mayor`, but
 * `politics.mayor` already holds the NPC Mayor's councillor id, so it is `mx` here.
 * New RNG stream: "mayor" (every new roll draws from it).
 * New events (for the census; the sim's AIs never read the dark ones): politics/mx*.
 */
import type { ModuleContext } from "../../engine/src/core/module";
import type { GameState, SeatId } from "../../engine/src/core/types";
import { WARDS } from "../../engine/src/core/board";
import { nextFloat } from "../../engine/src/math/rng";
import { controlledCount, disposition, hasTrait, mayorOf } from "../../engine/src/modules/politics/council";
import { addMotion, nextRound, pol, polR, seatPol, seatPolR } from "../../engine/src/modules/politics/util";
import { addReputation, addScandal } from "../../engine/src/modules/politics/reputation";
import { moodChange } from "../../engine/src/modules/politics/utilities";
import { inGaol } from "../../engine/src/modules/politics/validate";
import { damageBuilding, endStrike, wardNeverStrikes } from "../../engine/src/modules/events/logic";
import { isWardOnStrike } from "../../engine/src/modules/events/queries";
import { bodyguardsActive } from "../../engine/src/modules/banking/harbourmaster";
import { charterHolder } from "../../engine/src/modules/property/calc";

type S = Readonly<GameState>;
type Num = Record<string, number>;
const LL = (): Record<string, any> => ((globalThis as { __LL?: Record<string, any> }).__LL ?? {});

export interface DarkRec {
  id: number;
  tool: "strike" | "arson" | "police";
  seat: SeatId;
  q: number;
  cost: number; // cents
  target: number | null;
  exposed: boolean;
  revealed: boolean;
  effect: Num;
}
export interface MX {
  ncLockUntil: number;
  snap: boolean;
  playerMayor: SeatId | null;
  reason: string;
  leverQ: Num;
  endorse: { seat: SeatId; q: number } | null;
  club: { c: string; s: SeatId; q: number; pts: number } | null;
  dark: DarkRec[];
  darkUsed: Record<string, number>; // `${seat}|${tool}` → quarter
  shields: Record<string, { q: number; used: boolean; void: boolean }>;
  noShield: string[]; // motion ids the police shield cannot stop
  nominee: Record<string, SeatId>;
  wardOutage: { ward: number; quarter: number; round: number } | null;
  skimp: Record<string, { q: number; ward: number; seat: SeatId }>;
  fares: number;
  lockout: Num;
  stir: Num; // ward → quarter
  underwrite: Record<string, SeatId>;
  story: Num; // target → quarter of the last story
  darkSeq: number;
}

export function mxOf(state: GameState): MX {
  const p = pol(state) as unknown as { mx?: MX };
  return (p.mx ??= {
    ncLockUntil: 0, snap: false, playerMayor: null, reason: "", leverQ: {}, endorse: null, club: null, dark: [], darkUsed: {}, shields: {}, noShield: [],
    nominee: {}, wardOutage: null, skimp: {}, fares: -1, lockout: {}, stir: {}, underwrite: {}, story: {}, darkSeq: 0,
  });
}
export function mxR(state: S): MX | null {
  return ((state.modules.politics as unknown as { mx?: MX }).mx ?? null) as MX | null;
}

const bad = (code: string, msg: string) => ({ code, msg });
const STREAM = "mayor";
export const LEVER_TICKERS = ["PGZ", "PWW", "GLC", "PTC", "FSI", "HSL", "MBP", "CHR"] as const;
const OP_UTIL: Record<string, "waterworks" | "gasLight"> = { PWW: "waterworks", GLC: "gasLight" };
const UTIL_OP: Record<string, string> = { waterworks: "PWW", gasLight: "GLC" };
export const CO_WARD: Num = { FSI: 4, HSL: 1 };
const EXP_SCANDAL: Num = { strike: 10, arson: 20, police: 15 };
const DARK_COST: Num = { strike: 10000, arson: 20000, police: 15000 };

// ------------------------------------------------------------------ shared tests

export function isChair(state: S, seat: string, ticker: string): boolean {
  const out = state.shares.outstanding[ticker] ?? 0;
  const h = state.shares.holdings[seat as SeatId]?.[ticker] ?? 0;
  return out > 0 && h * 2 > out;
}

export function electionQuarter(state: S): boolean {
  return state.clock.quarterOfYear === 4 || polR(state).agenda.some((m) => (m.spec as { kind: string }).kind === "noConfidence");
}

/** On the ballot: solvent, Reputation ≥ 20, not in the Gaol, not indicted. */
export function standing(state: S, seat: SeatId): boolean {
  const s = state.seats.find((x) => x.id === seat);
  if (!s || s.status !== "active") return false;
  const sp = seatPolR(state, seat);
  if (sp.reputation < 20) return false;
  if (inGaol(state, seat)) return false;
  if (state.clock.quarter < sp.chartersSuspendedUntil) return false;
  return true;
}

/** The vote bar at an election held now (threshold moved by mood). */
export function electionBar(state: S): number {
  const ll = LL();
  let t = (ll.elecThreshold ?? 10) as number;
  for (const [q, v] of (ll.elecThresholdByQ ?? []) as Array<[number, number]>) if (state.clock.quarter >= q) t = v;
  if (ll.elecMood) {
    const m = polR(state).mood;
    if (m > 75) t += 5;
    else if (m < 20) t -= 10;
    else if (m < 35) t -= 5;
  }
  return t;
}
export function seatsNeeded(state: S): number {
  const ll = LL();
  let n = (ll.elecSeats ?? 7) as number;
  for (const [q, v] of (ll.elecSeatsByQ ?? []) as Array<[number, number]>) if (state.clock.quarter >= q) n = v;
  return n;
}
export function guardOn(state: S): boolean {
  const g = LL().pluralityFromQ;
  return typeof g === "number" && state.clock.quarter >= g;
}

/** Election-only extras on top of disposition (the club is already in disposition). */
export function electionExtra(state: S, seat: SeatId): number {
  const mx = mxR(state);
  const e = mx?.endorse;
  return e && e.seat === seat && e.q === state.clock.quarter ? ((LL().lvEndorse ?? 5) as number) : 0;
}

export interface Tally {
  votes: Record<string, number>;
  npc: number;
  voteOf: Record<string, string | null>; // councillor → seat or null (the council's candidate)
  endorseDecisive: number;
  clubDecisive: number;
}

/**
 * The §2.2 rule. `score(c, seat)` is the election score as the caller sees it (the engine uses
 * the true one; AIs pass their visible one). `npcId` always votes for the council's candidate.
 */
export function tallyWith(state: S, npcId: string | null, score: (c: any, seat: SeatId) => number, bar: number): Tally {
  const p = polR(state);
  const cands = state.seats.filter((s) => standing(state, s.id)).map((s) => s.id);
  const votes: Record<string, number> = {};
  for (const s of cands) votes[s] = 0;
  const voteOf: Record<string, string | null> = {};
  let npc = 0;
  let endorseDecisive = 0;
  let clubDecisive = 0;
  const mx = mxR(state);
  const q = state.clock.quarter;
  for (const c of p.councillors) {
    if (c.vacant) continue;
    if (npcId && c.id === npcId && LL().elecSelf !== false) {
      npc++;
      voteOf[c.id] = null;
      continue;
    }
    let best: SeatId | null = null;
    let bs = -Infinity;
    let second = -Infinity;
    const sc: Record<string, number> = {};
    for (const s of cands) {
      const v = score(c, s);
      sc[s] = v;
      if (v > bs) (second = bs), (bs = v), (best = s);
      else if (v > second) second = v;
    }
    if (best !== null && bs >= bar && bs - second > 0.01) {
      votes[best]! += 1;
      voteOf[c.id] = best;
      // Would the vote have gone the same way without the endorsement / the club?
      const en = electionExtra(state, best);
      const cl = mx?.club && mx.club.q === q && mx.club.c === c.id && mx.club.s === best ? mx.club.pts : 0;
      if (en > 0) {
        const w = bs - en;
        if (!(w >= bar && w - second > 0.01)) endorseDecisive++;
      }
      if (cl > 0) {
        const w = bs - cl;
        if (!(w >= bar && w - second > 0.01)) clubDecisive++;
      }
    } else {
      npc++;
      voteOf[c.id] = null;
    }
  }
  return { votes, npc, voteOf, endorseDecisive, clubDecisive };
}

/** Who wins a tally: a player with `need` votes, or (guard) the strict plurality leader; else null. */
export function tallyWinner(state: S, t: Tally): { seat: SeatId | null; byGuard: boolean } {
  const need = seatsNeeded(state);
  let best: string | null = null;
  let bv = -1;
  let tie = false;
  for (const [s, v] of Object.entries(t.votes)) {
    if (v > bv) (best = s), (bv = v), (tie = false);
    else if (v === bv) tie = true;
  }
  if (best && bv >= need && !tie) return { seat: best as SeatId, byGuard: false };
  if (best && guardOn(state)) {
    const ll = LL();
    if (ll.pluralityAbstain) {
      if (!tie && bv >= (ll.pluralityMin ?? 3)) return { seat: best as SeatId, byGuard: true };
    } else if (!tie && bv > t.npc) return { seat: best as SeatId, byGuard: true };
  }
  return { seat: null, byGuard: false };
}

function mayorElection(state: GameState, ctx: ModuleContext, kind: "regular" | "snap" | "vacancy"): void {
  const p = pol(state);
  const mx = mxOf(state);
  const npcId = p.mayor;
  const bar = electionBar(state);
  const t = tallyWith(state, npcId, (c, s) => disposition(state, c, s) + electionExtra(state, s), bar);
  const w = tallyWinner(state, t);
  if ((globalThis as any).__MYDBG) {
    const ids = state.seats.map((s) => s.id);
    console.log(`[elec] q${state.clock.quarter} ${kind} bar=${bar} mood=${p.mood} npc=${npcId} votes=${JSON.stringify(t.votes)} npcVotes=${t.npc} winner=${w.seat}`);
    for (const c of p.councillors) console.log(`   ${c.id} w${c.ward ?? "-"} ${c.traits.join("/")} vote=${t.voteOf[c.id]} ` + ids.map((s) => `${s}:${disposition(state, c, s).toFixed(1)}(L${((c.lobby[s] ?? 0) / 100).toFixed(0)},D${((c.donations[s] ?? 0) / 100).toFixed(0)},B${((c.bonus[s] ?? 0) / 1000).toFixed(0)})`).join(" "));
    console.log(`   cash ${ids.map((s) => `${s}:${((state.ledger.cash[s] ?? 0) / 100).toFixed(0)}`).join(" ")} rep ${ids.map((s) => pol(state).seats[s]?.reputation).join(",")} scandal ${ids.map((s) => pol(state).seats[s]?.scandal).join(",")}`);
  }
  ctx.emit({
    type: "politics/mxElection",
    kind,
    quarter: state.clock.quarter,
    votes: t.votes,
    npc: t.npc,
    bar,
    mood: p.mood,
    guard: w.byGuard,
    winner: w.seat,
    endorse: mx.endorse && mx.endorse.q === state.clock.quarter ? mx.endorse.seat : null,
    endorseDecisive: t.endorseDecisive,
    clubDecisive: t.clubDecisive,
    need: seatsNeeded(state),
  } as never);
  if (w.seat && !mx.playerMayor) {
    mx.playerMayor = w.seat;
    mx.reason = `Mayor of Porthaven: elected at the ${kind} election (${t.votes[w.seat]} votes${w.byGuard ? ", plurality" : ""})`;
  }
}

/** Replaces the stock "elections, then the Mayor" block of councilStep (§2.4 step 3). */
function councilElections(state: GameState, ctx: ModuleContext, elections: (s: GameState, c: ModuleContext) => void, electMayor: (s: GameState, c: ModuleContext) => void): void {
  const mx = mxOf(state);
  if (state.clock.quarterOfYear === 4) {
    elections(state, ctx);
    mx.nominee = {};
    electMayor(state, ctx);
    mayorElection(state, ctx, "regular");
    mx.snap = false;
  } else if (mx.snap) {
    if (mayorOf(state) === null) electMayor(state, ctx);
    mayorElection(state, ctx, "snap");
    mx.snap = false;
  } else if (mayorOf(state) === null) {
    electMayor(state, ctx);
    mayorElection(state, ctx, "vacancy");
  }
}

// ------------------------------------------------------------------ No Confidence

function ncSpecProblem(state: S, _sponsor: SeatId | null, atSitting: boolean) {
  if (!LL().noConf) return bad("INVALID_ARGUMENT", "unknown motion kind noConfidence");
  if (atSitting && mayorOf(state) === null) return bad("POLITICS_MOOT", "there is no sitting Mayor");
  return null;
}

export function ncTableProblem(state: S, seat: SeatId) {
  const ll = LL();
  if (!ll.noConf) return bad("INVALID_ARGUMENT", "unknown motion kind noConfidence");
  if (state.clock.quarterOfYear === 4) return bad("POLITICS_MOOT", "an election is already due");
  const p = polR(state);
  if (p.agenda.some((m) => (m.spec as { kind: string }).kind === "noConfidence")) return bad("POLITICS_DUPLICATE", "a No Confidence motion is already on the agenda");
  const mx = mxR(state);
  if (mx && state.clock.quarter < mx.ncLockUntil) return bad("POLITICS_LIMIT", "no No Confidence motion for two quarters after the last");
  if (mayorOf(state) === null) return bad("POLITICS_MOOT", "there is no sitting Mayor");
  if (controlledCount(state, seat, (ll.ncDisp ?? 30) as number) < ((ll.ncSeats ?? 4) as number)) return bad("POLITICS_SUPPORT", `you need ${ll.ncSeats ?? 4} councillors at +${ll.ncDisp ?? 30}`);
  return null;
}

function ncMoodTerm(state: S): number {
  const m = polR(state).mood;
  if (LL().ncMood === "below35") return Math.max(0, (35 - m) / 5);
  return (50 - m) / 10 - (m > 75 ? 1 : 0);
}

function afterVote(state: GameState, ctx: ModuleContext, m: any, out: any, prob: number): void {
  if (m.spec.kind !== "noConfidence") return;
  const mx = mxOf(state);
  mx.ncLockUntil = state.clock.quarter + 1 + ((LL().ncCooldown ?? 2) as number);
  ctx.emit({ type: "politics/mxNC", quarter: state.clock.quarter, sponsor: m.sponsor, yes: out.yes, no: out.no, abstain: out.abstain, passed: out.decision.passed, pPassBp: prob, mood: polR(state).mood } as never);
}

function ncPassed(state: GameState): void {
  mxOf(state).snap = true;
}

// ------------------------------------------------------------------ Police shield / Gaol on conviction

function shield(state: GameState, ctx: ModuleContext, m: any): boolean {
  if (m.spec.kind !== "investigation") return false;
  const mx = mxR(state);
  if (!mx) return false;
  const s = mx.shields[m.spec.target];
  if (!s || s.q !== state.clock.quarter || s.used || s.void || mx.noShield.includes(m.id)) return false;
  s.used = true;
  if (m.spec.stage === 2) seatPol(state, m.spec.target).investigatedUntil = 0;
  const rec = [...mx.dark].reverse().find((d) => d.tool === "police" && d.seat === m.spec.target && d.q === state.clock.quarter);
  if (rec) rec.effect.shieldUsed = 1;
  ctx.emit({ type: "politics/mxShield", seat: m.spec.target, stage: m.spec.stage } as never);
  return true;
}

function convicted(state: GameState, ctx: ModuleContext, seat: SeatId): void {
  const mx = mxR(state);
  if (!mx || !LL().dark) return;
  const arson = mx.dark.find((d) => d.tool === "arson" && d.seat === seat && d.exposed && d.revealed && !d.effect.gaol);
  if (!arson) return;
  arson.effect.gaol = 1;
  try {
    ctx.dispatch({ type: "events/sendToGaol", seat, offence: "indictment" } as never);
  } catch {
    /* events absent */
  }
  ctx.emit({ type: "politics/mxGaol", seat } as never);
}

// ------------------------------------------------------------------ Player actions: lever / dark / nominate

function playerBase(state: S, seat: SeatId) {
  if (seatPolR(state, seat).frozen || inGaol(state, seat)) return bad("POLITICS_FROZEN", "not from the Gaol");
  return null;
}

function leverProblem(state: S, a: any) {
  const ll = LL();
  if (!ll.levers) return bad("UNKNOWN_ACTION", "unknown politics action politics/lever");
  const seat = a.seat as SeatId;
  const t = String(a.ticker);
  const lever = String(a.lever);
  if ((ll.leversOff ?? []).includes(lever) || (ll.leversOff ?? []).includes("all")) return bad("ILLEGAL_ACTION", "that lever is off in this game");
  if (!isChair(state, seat, t)) return bad("POLITICS_NOT_CHAIR", "only the chair (51 of 100 shares) may use the company's lever");
  if (state.clock.quarter < seatPolR(state, seat).boardBanUntil) return bad("POLITICS_BANNED", "barred from boards");
  const mx = mxR(state);
  const q = state.clock.quarter;
  if (mx && mx.leverQ[t] === q) return bad("POLITICS_LIMIT", "one lever a quarter per company");
  if (t === "PGZ" && polR(state).editorialQuarter === q) return bad("POLITICS_LIMIT", "the Gazette has already printed this quarter");
  const b = playerBase(state, seat);
  if (b) return b;
  const args = (a.args ?? {}) as Record<string, any>;
  const cash = (e: string) => state.ledger.cash[e as SeatId] ?? 0;
  switch (`${t}:${lever}`) {
    case "PGZ:endorse":
      if (!ll.lvEndorse) return bad("ILLEGAL_ACTION", "off");
      if (!electionQuarter(state) || !ll.mayorElect) return bad("POLITICS_MOOT", "no Mayor election this quarter");
      if (!standing(state, args.seat)) return bad("INVALID_ARGUMENT", "that candidate is not standing");
      return null;
    case "PGZ:story":
      if (!ll.lvStory) return bad("ILLEGAL_ACTION", "off");
      if (!state.seats.some((s) => s.id === args.target && s.status === "active") || args.target === seat) return bad("INVALID_ARGUMENT", "no such rival");
      if (seatPolR(state, args.target).scandal < 25) return bad("POLITICS_MOOT", "his scandal is not public");
      if (mx && mx.story[args.target] !== undefined && q - mx.story[args.target]! < 4) return bad("POLITICS_LIMIT", "once per target per 4 quarters");
      return null;
    case "PWW:skimp":
    case "GLC:skimp": {
      if (!ll.lvSkimp) return bad("ILLEGAL_ACTION", "off");
      const w = Number(args.ward);
      if (!(w >= 1 && w <= 8)) return bad("INVALID_ARGUMENT", "bad ward");
      if (!polR(state).utilities[OP_UTIL[t]!].built) return bad("POLITICS_MOOT", "not built");
      return null;
    }
    case "PTC:fares":
      if (!ll.lvFares) return bad("ILLEGAL_ACTION", "off");
      return null;
    case "FSI:lockout":
    case "HSL:lockout":
      if (!ll.lvLockout) return bad("ILLEGAL_ACTION", "off");
      return null;
    case "FSI:settle":
    case "HSL:settle":
      if (!ll.lvSettle) return bad("ILLEGAL_ACTION", "off");
      if (!isWardOnStrike(state, CO_WARD[t]!)) return bad("POLITICS_MOOT", "no strike in the company's ward");
      if (cash(t) < 10000) return bad("INSUFFICIENT_FUNDS", "the company cannot pay ƒ100");
      return null;
    case "MBP:underwrite": {
      if (!ll.lvUnderwrite) return bad("ILLEGAL_ACTION", "off");
      const m = polR(state).agenda.find((x) => x.id === args.motion);
      if (!m || m.spec.kind !== "infrastructure") return bad("INVALID_ARGUMENT", "no such Infrastructure Bill on the agenda");
      if (mx && mx.underwrite[m.id]) return bad("POLITICS_MOOT", "already underwritten");
      return null;
    }
    case "CHR:club": {
      if (!ll.lvClub) return bad("ILLEGAL_ACTION", "off");
      const c = polR(state).councillors.find((x) => x.id === args.councillor);
      if (!c || c.vacant || c.ward !== null) return bad("INVALID_ARGUMENT", "an at-large councillor only");
      return null;
    }
    default:
      return bad("INVALID_ARGUMENT", `no lever ${t}:${lever}`);
  }
}

function leverAct(state: GameState, ctx: ModuleContext, a: any): void {
  const seat = a.seat as SeatId;
  const t = String(a.ticker);
  const lever = String(a.lever);
  const args = (a.args ?? {}) as Record<string, any>;
  const mx = mxOf(state);
  const q = state.clock.quarter;
  const ll = LL();
  mx.leverQ[t] = q;
  const eff: Num = {};
  const p = pol(state);
  const mood0 = p.mood;
  switch (`${t}:${lever}`) {
    case "PGZ:endorse":
      mx.endorse = { seat: args.seat, q };
      break;
    case "PGZ:story":
      mx.story[args.target] = q;
      addReputation(state, ctx, args.target, -5, "Gazette story");
      try {
        ctx.dispatch({ type: "bourse/news", kind: "scandalStory", count: 1 } as never);
      } catch {
        /* */
      }
      break;
    case "PWW:skimp":
    case "GLC:skimp":
      mx.skimp[OP_UTIL[t]!] = { q, ward: Number(args.ward), seat };
      break;
    case "PTC:fares": {
      mx.fares = q;
      moodChange(state, ctx, 2, "free fares");
      const credit = (ll.lvFaresCredit ?? 0) as number;
      if (credit > 0) for (const c of p.councillors) if (!c.vacant && hasTrait(c, "populist")) c.bonus[seat] = (c.bonus[seat] ?? 0) + credit * 1000;
      break;
    }
    case "FSI:lockout":
    case "HSL:lockout": {
      const struck = nextFloat(ctx.rng(STREAM)) < 0.5;
      if (struck) mx.lockout[t] = q;
      eff.struck = struck ? 1 : 0;
      moodChange(state, ctx, -3, "lock-out");
      break;
    }
    case "FSI:settle":
    case "HSL:settle":
      ctx.transfer(t, "ECONOMY", 10000, "politics:settlement", { ref: t });
      endStrike(state, ctx, CO_WARD[t]!, "settled");
      moodChange(state, ctx, 3, "strike settled");
      addReputation(state, ctx, seat, 2, "settled a strike");
      break;
    case "MBP:underwrite":
      mx.underwrite[args.motion] = seat;
      break;
    case "CHR:club":
      mx.club = { c: args.councillor, s: seat, q, pts: (ll.lvClub ?? 5) as number };
      break;
  }
  eff.dMood = p.mood - mood0;
  ctx.emit({ type: "politics/mxLever", seat, ticker: t, lever, args, quarter: q, eff } as never);
}

function darkProblem(state: S, a: any) {
  const ll = LL();
  const tool = String(a.tool);
  if (!ll.dark) return bad("UNKNOWN_ACTION", "unknown politics action politics/dark");
  if ((ll.darkOff ?? []).includes(tool) || (ll.darkOff ?? []).includes("all")) return bad("ILLEGAL_ACTION", "that tool is off");
  const seat = a.seat as SeatId;
  const b = playerBase(state, seat);
  if (b) return b;
  const cost = DARK_COST[tool];
  if (cost === undefined) return bad("INVALID_ARGUMENT", "unknown tool");
  if ((state.ledger.cash[seat] ?? 0) < cost) return bad("INSUFFICIENT_FUNDS", "not enough cash");
  const mx = mxR(state);
  if (mx && mx.darkUsed[`${seat}|${tool}`] === state.clock.quarter) return bad("POLITICS_LIMIT", "once a quarter");
  if (tool === "strike") {
    const w = Number(a.target);
    if (!(w >= 1 && w <= 8)) return bad("INVALID_ARGUMENT", "bad ward");
    const h = charterHolder(state, w);
    if (!h || h === seat || !state.seats.some((s) => s.id === h)) return bad("POLITICS_MOOT", "a ward chartered to a rival only");
    if (isWardOnStrike(state, w) || wardNeverStrikes(state, w)) return bad("POLITICS_MOOT", "that ward will not strike");
    if (mx && mx.stir[w] === state.clock.quarter) return bad("POLITICS_MOOT", "already stirred");
  } else if (tool === "arson") {
    if (!state.config.rules.harbourmaster) return bad("ILLEGAL_ACTION", "no Harbourmaster in this game");
    const sq = Number(a.target);
    const lot = state.lots[sq];
    if (!lot || !WARDS.some((w) => w.streets.includes(sq))) return bad("INVALID_ARGUMENT", "a street lot only");
    if (!lot.owner || lot.owner === seat || !state.seats.some((s) => s.id === lot.owner && s.status === "active")) return bad("INVALID_ARGUMENT", "a rival's lot only");
    if (lot.level < 1 || (lot as { underConstruction?: boolean }).underConstruction) return bad("POLITICS_MOOT", "nothing built to burn");
  }
  return null;
}

function darkAct(state: GameState, ctx: ModuleContext, a: any): void {
  const ll = LL();
  const seat = a.seat as SeatId;
  const tool = String(a.tool) as DarkRec["tool"];
  const q = state.clock.quarter;
  const mx = mxOf(state);
  const cost = DARK_COST[tool]!;
  ctx.transfer(seat, "ECONOMY", cost, `politics:dark${tool[0]!.toUpperCase()}${tool.slice(1)}`);
  const pExp = (tool === "strike" ? ll.expStrike : tool === "arson" ? ll.expArson : ll.expPolice) ?? 0.25;
  const exposed = nextFloat(ctx.rng(STREAM)) < pExp;
  mx.darkUsed[`${seat}|${tool}`] = q;
  const rec: DarkRec = { id: ++mx.darkSeq, tool, seat, q, cost, target: a.target ?? null, exposed, revealed: false, effect: {} };
  if (tool === "strike") mx.stir[Number(a.target)] = q;
  else if (tool === "arson") {
    const sq = Number(a.target);
    const owner = state.lots[sq]!.owner as SeatId;
    if (bodyguardsActive(state, owner)) rec.effect.blocked = 1;
    else {
      const before = state.ledger.cash[owner] ?? 0;
      const lost = damageBuilding(state, ctx, sq, 1, "arson", false);
      rec.effect.levels = lost;
      rec.effect.insured = Math.max(0, (state.ledger.cash[owner] ?? 0) - before);
    }
  } else if (tool === "police") {
    mx.shields[seat] = { q, used: false, void: false };
    try {
      ctx.dispatch({ type: "events/policePayoff", seat, throughQuarter: q } as never);
    } catch {
      /* */
    }
  }
  mx.dark.push(rec);
  if (mx.dark.length > 400) mx.dark.splice(0, mx.dark.length - 400);
  ctx.emit({ type: "politics/mxDark", id: rec.id, seat, tool, quarter: q, target: rec.target, exposedRoll: exposed, effect: rec.effect } as never);
}

function nominateProblem(state: S, a: any) {
  if (!LL().wardNominate) return bad("UNKNOWN_ACTION", "unknown politics action politics/nominate");
  const seat = a.seat as SeatId;
  const w = Number(a.ward);
  if (charterHolder(state, w) !== seat) return bad("ILLEGAL_ACTION", "only the Ward Charter holder");
  const c = polR(state).councillors.find((x) => x.ward === w);
  if (!c) return bad("INVALID_ARGUMENT", "no ward seat");
  const mx = mxR(state);
  if (mx && mx.nominee[c.id]) return bad("POLITICS_LIMIT", "one nomination per ward per election");
  const tr = a.traits as string[];
  if (!Array.isArray(tr) || tr.length < 1 || tr.length > 2 || tr.some((x) => !["reformer", "machine", "populist", "developer", "corrupt"].includes(x)) || new Set(tr).size !== tr.length)
    return bad("INVALID_ARGUMENT", "one or two traits");
  return playerBase(state, seat);
}

function nominateAct(state: GameState, ctx: ModuleContext, a: any): void {
  const p = pol(state);
  const c = p.councillors.find((x) => x.ward === Number(a.ward))!;
  const ch = p.challengers[c.id];
  if (ch) ch.traits = [...a.traits];
  mxOf(state).nominee[c.id] = a.seat;
  ctx.emit({ type: "politics/mxNominate", seat: a.seat, ward: Number(a.ward), traits: a.traits } as never);
}

function nomineeWon(state: GameState, ctx: ModuleContext, cid: string): void {
  const mx = mxR(state);
  const s = mx?.nominee[cid];
  if (!s) return;
  const c = pol(state).councillors.find((x) => x.id === cid);
  if (c) c.bonus[s] = (c.bonus[s] ?? 0) + 15000;
  ctx.emit({ type: "politics/mxNomineeWon", seat: s, councillor: cid } as never);
}

const NEW_TYPES = ["politics/lever", "politics/dark", "politics/nominate"];

function problem(state: S, a: any) {
  if (a.type === "politics/lever") return leverProblem(state, a);
  if (a.type === "politics/dark") return darkProblem(state, a);
  if (a.type === "politics/nominate") return nominateProblem(state, a);
  return bad("UNKNOWN_ACTION", `unknown politics action ${a.type}`);
}
function act(state: GameState, a: any, ctx: ModuleContext): void {
  if (a.type === "politics/lever") leverAct(state, ctx, a);
  else if (a.type === "politics/dark") darkAct(state, ctx, a);
  else if (a.type === "politics/nominate") nominateAct(state, ctx, a);
}

// ------------------------------------------------------------------ quarter-end hooks

/** Step 3: the skimped ward's outage roll (after the city-wide roll for that utility). */
function skimpRoll(state: GameState, ctx: ModuleContext, id: string): void {
  const mx = mxR(state);
  const s = mx?.skimp[id];
  if (!mx || !s || s.q !== state.clock.quarter) return;
  delete mx.skimp[id];
  const hit = nextFloat(ctx.rng(STREAM)) < ((LL().lvSkimp ?? 0.3) as number);
  if (hit) {
    moodChange(state, ctx, -5, "ward outage");
    try {
      ctx.dispatch({ type: "bourse/shock", ticker: UTIL_OP[id], bp: -1000, target: "price" } as never);
    } catch {
      /* */
    }
    try {
      ctx.dispatch({ type: "events/reportOutage", ward: s.ward, utility: id } as never);
    } catch {
      /* */
    }
    mx.wardOutage = { ward: s.ward, ...nextRound(state) };
  }
  ctx.emit({ type: "politics/mxSkimp", seat: s.seat, utility: id, ward: s.ward, outage: hit } as never);
}

/** Step 11 (Gazette): this quarter's dark acts are revealed or stay hidden. */
function gazette(state: GameState, ctx: ModuleContext): void {
  const mx = mxR(state);
  if (!mx) return;
  const q = state.clock.quarter;
  const p = pol(state);
  for (const d of mx.dark) {
    if (d.revealed || d.q !== q) continue;
    d.revealed = true;
    if (!d.exposed) continue;
    const s = state.seats.find((x) => x.id === d.seat);
    if (!s || s.status !== "active") continue;
    addScandal(state, ctx, d.seat, EXP_SCANDAL[d.tool]!, `exposed: ${d.tool}`);
    seatPol(state, d.seat).hiddenFlows += d.cost;
    if (d.tool === "police" && mx.shields[d.seat]) mx.shields[d.seat]!.void = true;
    const pending = p.agenda.find((m) => m.spec.kind === "investigation" && (m.spec as { target: string }).target === d.seat);
    let tabled = 0;
    if (pending) mx.noShield.push(pending.id);
    else if (q >= seatPolR(state, d.seat).investigatedUntil) {
      const m = addMotion(state, ctx, { kind: "investigation", target: d.seat, stage: 1 }, null, 0);
      mx.noShield.push(m.id);
      tabled = 1;
    }
    ctx.emit({ type: "politics/mxExposed", id: d.id, seat: d.seat, tool: d.tool, quarter: q, tabled } as never);
  }
  if (mx.noShield.length > 50) mx.noShield.splice(0, mx.noShield.length - 50);
}

/** MBP's 2% fee on a passed underwritten bill: Exchequer → MBP earnings (the levy counter, post-scale). */
function underwriteFee(state: GameState, ctx: ModuleContext, m: any, spend: number): void {
  const mx = mxR(state);
  if (!mx || !mx.underwrite[m.id]) return;
  const fee = Math.round(spend * 0.02);
  if (fee <= 0) return;
  ctx.transfer("EXCHEQUER", "ECONOMY", fee, "politics:underwriteFee");
  const k = ((state.modules as any).bourse?.counters ?? null) as Num | null;
  if (k) k["levy_MBP"] = (k["levy_MBP"] ?? 0) + fee;
  ctx.emit({ type: "politics/mxUnderwriteFee", seat: mx.underwrite[m.id], cents: fee } as never);
}

/** +2 μ from Machine and Developer councillors on an underwritten bill. */
function underwriteMu(state: S, c: any, m: any): number {
  const mx = mxR(state);
  if (!mx || !mx.underwrite[m.id]) return 0;
  return hasTrait(c, "machine") || hasTrait(c, "developer") ? 2 : 0;
}

/** May the operator's chair petition for this utility? */
function chairOfOperator(state: S, u: string, seat: SeatId): boolean {
  const t = UTIL_OP[u];
  return !!t && isChair(state, seat, t);
}

export const MY = {
  councilElections,
  ncSpecProblem,
  ncTableProblem,
  ncMoodTerm,
  afterVote,
  ncPassed,
  shield,
  convicted,
  problem,
  act,
  skimpRoll,
  gazette,
  underwriteFee,
  underwriteMu,
  chairOfOperator,
  nomineeWon,
  NEW_TYPES,
};
(globalThis as { __MY?: unknown }).__MY = MY;
