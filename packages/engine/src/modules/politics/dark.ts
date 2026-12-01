/**
 * The telephone: dark tools (rules edition 3, docs/MAYORALTY.md §2.8). Each is a secret call made
 * on the caller's own turn, once a quarter each, not from the Gaol or in receivership.
 *
 *   The Mission   ƒ100  +40 points on a rival's chartered ward's strike chance at this quarter-end
 *                       (exposure 25%, scandal +10)
 *   H. (arson)    ƒ200  one level off a rival's built lot, through the Harbourmaster; insurance pays
 *                       if it was in force before this quarter; one hired fire per victim a quarter,
 *                       whoever pays; it burns at the victim's close of business, or at the quarter-end
 *                       (exposure 35%, scandal +20; the Gaol, 2 turns, if the second Investigation
 *                       vote upholds it)
 *   The Chief     ƒ150  break-ins on the caller's lots halved this quarter, and the first Investigation
 *                       vote against him this quarter fails (exposure 15%, scandal +15)
 *
 * The exposure roll is made at the call, from the game's RNG, and kept from everyone (the caller
 * too) until the quarter-end Gazette, which names him: scandal, and an Investigation tabled that
 * the Chief's shield cannot stop. Costs go under private journal reasons (politics:darkStrike,
 * politics:darkArson, politics:darkPolice) and count as hidden flows for an audit.
 *
 * Every entry point is reached only under edition 3; `race.dark` never exists in editions 1–2.
 * `race.dark` is secret in full: a server must strip it from every seat's view.
 */
import { WARDS, square } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { formatFlorins } from "../../math/money";
import { nextFloat } from "../../math/rng";
import { isWardOnStrike } from "../events/queries";
import { ARSON_GAOL_TURNS, DARK_COST, DARK_EXPOSURE, DARK_SCANDAL, MAYORALTY_STREAM, STIR_STRIKE_BP } from "./constants";
import { race, raceR, wardCharterHolder } from "./mayoralty";
import { addScandal } from "./reputation";
import type { DarkAct, DarkExposure, DarkState, DarkTool, Motion } from "./state";
import { addMotion, pol, seatPol, seatPolR, type RO } from "./util";
import { present, safeDispatch, sendEffect } from "./outbound";
import { setLotLevel, addLotBuildSpend } from "../../core/tables";
import type { DevLevel } from "../../core/types";

type S = Readonly<GameState>;
interface Problem {
  code: string;
  msg: string;
}
const bad = (code: string, msg: string): Problem => ({ code, msg });

const ACTS_KEPT = 120;
const EXPOSED_KEPT = 40;
export const DARK_TOOLS: readonly DarkTool[] = ["strike", "arson", "police"];
const REASON: Record<DarkTool, string> = { strike: "politics:darkStrike", arson: "politics:darkArson", police: "politics:darkPolice" };
const NAME: Record<DarkTool, string> = { strike: "stirring a strike", arson: "hiring a fire", police: "paying off the police chief" };

export function newDarkState(): DarkState {
  return { seq: 0, acts: [], used: {}, stirred: {}, fires: {}, shields: {}, noShield: [] };
}

export function dark(state: GameState): DarkState {
  const r = race(state);
  return (r.dark ??= newDarkState());
}

export function darkR(state: S): RO<DarkState> | null {
  return raceR(state)?.dark ?? null;
}

function activeSeat(state: S, id: unknown): id is SeatId {
  return typeof id === "string" && state.seats.some((s) => s.id === id && s.status === "active");
}

/** Has `seat` used this tool this quarter? */
export function darkUsed(state: S, seat: SeatId, tool: DarkTool): boolean {
  return darkR(state)?.used[`${seat}|${tool}`] === state.clock.quarter;
}

/** Why `seat` may not make this call now (beyond the desk, the Gaol and conditions), or null. */
export function darkProblem(state: S, seat: SeatId, tool: unknown, target: unknown): Problem | null {
  if (!DARK_TOOLS.includes(tool as DarkTool)) return bad("INVALID_ARGUMENT", "tool must be strike, arson or police");
  const t = tool as DarkTool;
  if (darkUsed(state, seat, t)) return bad("POLITICS_LIMIT", `you have already called about ${NAME[t]} this quarter`);
  if ((state.ledger.cash[seat] ?? 0) < DARK_COST[t]) return bad("INSUFFICIENT_FUNDS", `the call costs ${formatFlorins(DARK_COST[t])}`);
  if (t === "strike") {
    if (typeof target !== "number" || !Number.isInteger(target) || target < 1 || target > 8) return bad("INVALID_ARGUMENT", "name a ward");
    const h = wardCharterHolder(state, target as never);
    if (!h || !activeSeat(state, h)) return bad("POLITICS_MOOT", "only a ward under a rival's Ward Charter");
    if (h === seat) return bad("ILLEGAL_ACTION", "the ward is under your own charter");
    if (isWardOnStrike(state, target)) return bad("POLITICS_MOOT", "the ward is already on strike");
    if (state.seats.find((s) => s.id === h)?.background === "unionMan") return bad("POLITICS_MOOT", "a Union Man's tenants never strike");
    // A ward a rival has already stirred is not refused: that would tell of his secret call. The call is
    // taken, charged and rolled; a second stir adds nothing to the strike chance.
    return null;
  }
  if (t === "arson") {
    if (!state.config.rules.harbourmaster) return bad("ILLEGAL_ACTION", "there is no Harbourmaster in this game");
    if (typeof target !== "number" || !Number.isInteger(target) || target < 0 || target > 39) return bad("INVALID_ARGUMENT", "name a lot");
    if (square(target).kind !== "street") return bad("INVALID_ARGUMENT", "only a street lot");
    const lot = state.lots[target]!;
    if (!activeSeat(state, lot.owner)) return bad("INVALID_ARGUMENT", "only a rival's lot");
    if (lot.owner === seat) return bad("ILLEGAL_ACTION", "the lot is your own");
    if (lot.level < 1 || lot.underConstruction) return bad("POLITICS_MOOT", "nothing standing on it to burn");
    // One hired fire per victim a quarter, whoever pays, but a call is never refused for a rival's
    // secret one: it is taken, charged and rolled, and comes to nothing ("moot") when it would burn.
    return null;
  }
  return null;
}

/** Make the call: pay, roll the exposure (kept secret), and set the act in motion. */
export function callDark(state: GameState, ctx: ModuleContext, seat: SeatId, tool: DarkTool, target: number | null): void {
  const d = dark(state);
  const q = state.clock.quarter;
  const cents = DARK_COST[tool];
  ctx.transfer(seat, "ECONOMY", cents, REASON[tool], target === null ? {} : { ref: String(target) });
  seatPol(state, seat).hiddenFlows += cents;
  const exposed = nextFloat(ctx.rng(MAYORALTY_STREAM)) < DARK_EXPOSURE[tool];
  d.used[`${seat}|${tool}`] = q;
  d.seq += 1;
  const act: DarkAct = { id: d.seq, tool, seat, quarter: q, cents, target, victim: null, exposed, revealed: false, fire: null, gaoled: false };
  if (tool === "strike") d.stirred[String(target)] = q;
  else if (tool === "arson") {
    act.victim = state.lots[target!]!.owner as SeatId;
    act.fire = "pending";
    d.fires[act.victim] = q;
  } else {
    d.shields[seat] = { quarter: q, used: false, void: false };
    safeDispatch(ctx, { type: "events/policePayoff", seat, throughQuarter: q });
  }
  d.acts.push(act);
  if (d.acts.length > ACTS_KEPT) d.acts.splice(0, d.acts.length - ACTS_KEPT);
  // Private to the caller (the exposure roll is not in it).
  ctx.emit({ type: "politics/darkCall", seat, tool, target, cents });
}

/**
 * Edition 3: the Harbourmaster's police payoff (banking) replaces its certain scandal +3 with this
 * call's exposure roll and shield. The payment itself is banking's; nothing is charged here.
 * A second payoff in a quarter in which the Chief was already paid (on the telephone or through the
 * Harbourmaster) buys no second shield, but it is still a payoff: hidden flows, and its own exposure roll.
 */
export function harbourmasterPayoff(state: GameState, ctx: ModuleContext, seat: SeatId, cents: number): void {
  const d = dark(state);
  const q = state.clock.quarter;
  const again = darkUsed(state, seat, "police");
  seatPol(state, seat).hiddenFlows += cents;
  const exposed = nextFloat(ctx.rng(MAYORALTY_STREAM)) < DARK_EXPOSURE.police;
  d.used[`${seat}|police`] = q;
  d.seq += 1;
  if (!again) d.shields[seat] = { quarter: q, used: false, void: false };
  d.acts.push({ id: d.seq, tool: "police", seat, quarter: q, cents, target: null, victim: null, exposed, revealed: false, fire: null, gaoled: false });
  if (d.acts.length > ACTS_KEPT) d.acts.splice(0, d.acts.length - ACTS_KEPT);
}

// ------------------------------------------------------------------ The hired fire

function burn(state: GameState, ctx: ModuleContext, act: DarkAct): void {
  const sq = act.target!;
  const lot = state.lots[sq]!;
  // One hired fire per victim a quarter, whoever pays: the first call made has it; a later one is moot.
  const earlier = dark(state).acts.some((a) => a.tool === "arson" && a.id < act.id && a.victim === act.victim && a.quarter === act.quarter);
  if (earlier || lot.owner !== act.victim || !activeSeat(state, act.victim) || lot.level < 1 || lot.underConstruction) {
    act.fire = "moot";
    return;
  }
  // The victim's bodyguards (the Harbourmaster's counter-play) stop it; the money is spent.
  if (present(state, "banking") && bodyguardsOn(state, act.victim!)) {
    act.fire = "guarded";
    ctx.emit({ type: "politics/fireStopped", square: sq, owner: act.victim! });
    return;
  }
  act.fire = "burnt";
  if (present(state, "events")) {
    if (safeDispatch(ctx, { type: "events/damageBuilding", square: sq, levels: 1, cause: "arson" })) return;
  }
  // Without the events module: knock the level off directly (no insurance to claim).
  const w = WARDS.find((x) => x.streets.includes(sq))!;
  setLotLevel(state, sq, (lot.level - 1) as DevLevel);
  const cut = Math.min(lot.buildSpend, w.buildCost);
  if (cut > 0) addLotBuildSpend(state, sq, -cut);
}

function bodyguardsOn(state: S, seat: SeatId): boolean {
  const b = (state.modules as unknown as Record<string, unknown>)["banking"] as Record<string, unknown> | undefined;
  const hm = b?.["hm"] as Record<string, unknown> | undefined;
  const seats = hm?.["seats"] as Record<string, Record<string, unknown> | undefined> | undefined;
  return seats?.[seat]?.["bodyguardsQuarter"] === state.clock.quarter;
}

/** The victim's close of business (or `victim` null: the quarter-end): hired fires burn now. */
export function burnPendingFires(state: GameState, ctx: ModuleContext, victim: SeatId | null): void {
  const d = darkR(state);
  if (!d) return;
  for (const act of dark(state).acts) {
    if (act.tool !== "arson" || act.fire !== "pending") continue;
    if (victim !== null && act.victim !== victim) continue;
    burn(state, ctx, act);
  }
}

// ------------------------------------------------------------------ The strike chance, the shield and the Gaol

/** Points added to a ward's strike chance at this quarter-end, bp (the events module reads it). */
export function stirredBp(state: S, ward: number): number {
  return darkR(state)?.stirred[String(ward)] === state.clock.quarter ? STIR_STRIKE_BP : 0;
}

/** The Chief's shield: does it stop this Investigation vote? (Uses the shield when it does.) */
export function shieldStops(state: GameState, ctx: ModuleContext, m: RO<Motion>): boolean {
  if (m.spec.kind !== "investigation") return false;
  const d = darkR(state);
  if (!d) return false;
  const target = m.spec.target;
  const s = d.shields[target];
  if (!s || s.quarter !== state.clock.quarter || s.used || s.void || d.noShield.includes(m.id)) return false;
  dark(state).shields[target]!.used = true;
  if (m.spec.stage === 2) seatPol(state, target).investigatedUntil = 0;
  // No event names the payer: the sitting's record gives a neutral reason (motions.ts, SHIELD_DROPPED),
  // and the payer reads his own used shield.
  void ctx;
  return true;
}

/**
 * The second Investigation vote `m` upheld: an exposed arsonist goes to the Gaol for 2 turns, when this
 * Investigation is the one the Gazette's printing of that fire tabled (or found pending), or its second vote.
 */
export function convicted(state: GameState, ctx: ModuleContext, seat: SeatId, m: RO<Motion>): void {
  const d = darkR(state);
  if (!d) return;
  const ids = [m.id, ...(m.parent ? [m.parent] : [])];
  const printed = (raceR(state)?.exposed ?? []).filter((e) => e.seat === seat && e.tool === "arson" && e.motion !== null && ids.includes(e.motion));
  const act = dark(state).acts.find(
    (a) => a.tool === "arson" && a.seat === seat && a.exposed && a.revealed && !a.gaoled && printed.some((e) => e.quarter === a.quarter && e.target === a.target),
  );
  if (!act) return;
  act.gaoled = true;
  sendEffect(state, ctx, "gaol", { seat, turns: ARSON_GAOL_TURNS, reason: "arson" }, [{ type: "events/sendToGaol", seat, offence: "indictment" }]);
}

// ------------------------------------------------------------------ The Gazette (step 11)

/** This quarter's calls are printed (if exposed) or passed over for good. */
export function gazetteExposures(state: GameState, ctx: ModuleContext): void {
  const d0 = darkR(state);
  if (!d0) return;
  const q = state.clock.quarter;
  const d = dark(state);
  const p = pol(state);
  for (const act of d.acts) {
    if (act.revealed || act.quarter > q) continue;
    act.revealed = true;
    if (!act.exposed || !activeSeat(state, act.seat)) continue;
    addScandal(state, ctx, act.seat, DARK_SCANDAL[act.tool], `exposed by the Gazette: ${NAME[act.tool]}`);
    if (act.tool === "police" && d.shields[act.seat]) d.shields[act.seat]!.void = true;
    const pending = p.agenda.find((m) => m.spec.kind === "investigation" && m.spec.target === act.seat);
    let motion: string | null = null;
    if (pending) {
      d.noShield.push(pending.id);
      motion = pending.id;
    } else if (q >= seatPolR(state, act.seat).investigatedUntil) {
      const m = addMotion(state, ctx, { kind: "investigation", target: act.seat, stage: 1 }, null, 0);
      d.noShield.push(m.id);
      motion = m.id;
    }
    const ex = (race(state).exposed ??= []);
    ex.push({ seat: act.seat, tool: act.tool, target: act.target, quarter: act.quarter, motion });
    if (ex.length > EXPOSED_KEPT) ex.splice(0, ex.length - EXPOSED_KEPT);
    ctx.emit({ type: "politics/darkExposed", seat: act.seat, tool: act.tool, target: act.target, quarter: act.quarter, motion });
  }
  if (d.noShield.length > 40) d.noShield.splice(0, d.noShield.length - 40);
  for (const k of Object.keys(d.stirred)) if (d.stirred[k]! < q) delete d.stirred[k];
  for (const k of Object.keys(d.fires) as SeatId[]) if (d.fires[k]! < q) delete d.fires[k];
  for (const k of Object.keys(d.used)) if (d.used[k]! < q) delete d.used[k];
}

/**
 * Calls the Gazette printed about `seat` this quarter and last. Reads only the public record
 * (`race.exposed`), so it gives the same answer on a seat's redacted view as on the full state.
 */
export function exposuresOf(state: S, seat: SeatId): RO<DarkExposure>[] {
  const q = state.clock.quarter;
  return (raceR(state)?.exposed ?? []).filter((e) => e.seat === seat && e.quarter >= q - 1);
}
