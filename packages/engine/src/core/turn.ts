/**
 * The turn state machine (GAME_DESIGN §3.3) and the Quarter Clock (§3.1, §3.6).
 *
 *   morningPost → desk → roll → move → resolve → closeOfBusiness → (quarterEnd) → next seat
 *
 * - 'morningPost' runs onTurnStart hooks and advances to 'desk' once no decision is pending.
 * - 'core/roll' throws the dice ('dice' stream), handles doubles / three doubles,
 *   moves the token, pays the Customs House stipend, then runs onLand hooks ('resolve').
 * - 'core/endTurn' enters 'closeOfBusiness'; its steps, the turn hand-over and the
 *   end-of-quarter pipeline run automatically in drive(), pausing whenever a
 *   pending decision exists and resuming after the action that resolves it.
 */
import { nextInt } from "../math/rng";
import { BOARD_SIZE, SQUARE_CUSTOMS_HOUSE, distanceForward } from "./board";
import { roundsPerQuarter, seatIdOf, seatIndex, stipendCents } from "./config";
import { mayoralty } from "./edition";
import { fail } from "./errors";
import { journalEvent, moneySupply, transfer } from "./ledger";
import { CLOSE_OF_BUSINESS_STEPS, QUARTER_STEPS, type MoveOptions, type RollInfo } from "./module";
import { netWorthWith } from "./networth";
import { emit, forEachHook, getStream, type Runtime } from "./runtime";
import type { DiceRoll, GameResult, GameState, Phase, SeatId, SeatState } from "./types";

// ------------------------------------------------------------------ Queries

export function seatState(state: GameState, seat: SeatId): SeatState {
  const s = state.seats[seatIndex(seat)];
  if (!s || s.id !== seat) fail("INVALID_ARGUMENT", `no seat ${seat}`);
  return s;
}

export function activeSeats(state: GameState): SeatState[] {
  return state.seats.filter((s) => s.status === "active");
}

/** The next active seat after `from` in seat order; `wrapped` if it passed the end of the order. */
export function nextActiveSeat(state: GameState, from: SeatId): { seat: SeatId; wrapped: boolean } {
  const n = state.seats.length;
  const i0 = seatIndex(from);
  for (let k = 1; k <= n; k++) {
    const i = (i0 + k) % n;
    if (state.seats[i]!.status === "active") return { seat: seatIdOf(i), wrapped: i0 + k >= n };
  }
  return { seat: from, wrapped: true };
}

export function canRoll(state: GameState, seat: SeatId): boolean {
  const t = state.turn;
  if (state.status !== "playing" || t.active !== seat || state.pending.length > 0) return false;
  return (t.phase === "desk" && !t.rolled) || (t.phase === "resolve" && t.mayRollAgain);
}

export function canEndTurn(state: GameState, seat: SeatId): boolean {
  const t = state.turn;
  if (state.status !== "playing" || t.active !== seat || state.pending.length > 0) return false;
  return t.phase === "resolve" && t.rolled && !t.mayRollAgain;
}

/** Intra-quarter fraction τ = turns elapsed / turns in the quarter, in [0, 1). */
export function quarterFraction(state: GameState): number {
  const perQuarter = state.clock.roundsPerQuarter * Math.max(1, activeSeats(state).length);
  return Math.min(state.clock.turnsThisQuarter / perQuarter, (perQuarter - 1) / perQuarter);
}

// ------------------------------------------------------------------ Phase & dice

export function setPhase(rt: Runtime, phase: Phase): void {
  if (rt.state.turn.phase === phase) return;
  rt.state.turn.phase = phase;
  emit(rt, { type: "core/phaseChanged", seat: rt.state.turn.active, phase });
}

/** Two dice from the 'dice' stream (and nothing else ever draws from it). */
export function rollDice(state: GameState): DiceRoll {
  const st = getStream(state, "dice");
  const d1 = nextInt(st, 1, 6);
  const d2 = nextInt(st, 1, 6);
  return { d1, d2, total: d1 + d2, doubles: d1 === d2 };
}

export function doRoll(rt: Runtime, seat: SeatId): void {
  const st = rt.state;
  const t = st.turn;
  setPhase(rt, "roll");
  const dice = rollDice(st);
  t.rolled = true;
  t.lastRoll = dice;
  t.doublesThisTurn = dice.doubles ? t.doublesThisTurn + 1 : t.doublesThisTurn;
  emit(rt, { type: "core/diceRolled", seat, ...dice, doublesThisTurn: t.doublesThisTurn });

  if (dice.doubles && t.doublesThisTurn >= 3) {
    t.mayRollAgain = false;
    emit(rt, { type: "core/threeDoubles", seat });
    setPhase(rt, "resolve");
    forEachHook(rt, "onThreeDoubles", (m, ctx) => m.onThreeDoubles!(st, seat, ctx));
    return;
  }

  const info: RollInfo = { seat, ...dice, doublesThisTurn: t.doublesThisTurn };
  let hold = false;
  let extraRoll = dice.doubles;
  forEachHook(rt, "interceptRoll", (m, ctx) => {
    const v = m.interceptRoll!(st, info, ctx);
    if (!v) return;
    if (!v.move) hold = true;
    else if (v.extraRoll === false) extraRoll = false;
  });
  if (hold) {
    t.mayRollAgain = false;
    emit(rt, { type: "core/rollHeld", seat });
    setPhase(rt, "resolve");
    return;
  }
  t.mayRollAgain = extraRoll;
  setPhase(rt, "move");
  moveSeat(rt, seat, dice.total, { collectStipend: true, land: false });
  setPhase(rt, "resolve");
  landOn(rt, seat, seatState(st, seat).position);
}

// ------------------------------------------------------------------ Movement

export function payStipend(rt: Runtime, seat: SeatId, landed: boolean): void {
  // Edition 3 (MULTIPLAYER_ECONOMY §2 rule 4): lap pay follows the solvent seats, not the seats dealt in.
  const cents = stipendCents(mayoralty(rt.state.config) ? Math.max(2, activeSeats(rt.state).length) : rt.state.config.seats.length);
  const e = transfer(rt.state, "EXCHEQUER", seat, cents, "core:stipend", { ref: String(SQUARE_CUSTOMS_HOUSE) });
  if (e) emit(rt, journalEvent(e));
  emit(rt, { type: "core/stipendPaid", seat, cents, landed });
}

export function landOn(rt: Runtime, seat: SeatId, square: number): void {
  emit(rt, { type: "core/landed", seat, square });
  rt.depth += 1;
  try {
    if (rt.depth > 32) fail("DISPATCH_DEPTH", "landing recursion too deep");
    forEachHook(rt, "onLand", (m, ctx) => m.onLand!(rt.state, seat, square, ctx));
  } finally {
    rt.depth -= 1;
  }
}

/** Move by `steps` squares (negative = backwards; backwards never collects the stipend). */
export function moveSeat(rt: Runtime, seat: SeatId, steps: number, opts: MoveOptions = {}): void {
  if (!Number.isInteger(steps)) fail("INVALID_ARGUMENT", `steps must be an integer, got ${steps}`);
  const s = seatState(rt.state, seat);
  const from = s.position;
  const raw = from + steps;
  const to = ((raw % BOARD_SIZE) + BOARD_SIZE) % BOARD_SIZE;
  const passedStart = steps > 0 && raw >= BOARD_SIZE;
  s.position = to;
  emit(rt, { type: "core/moved", seat, from, to, steps, passedStart, direct: false });
  if (passedStart && opts.collectStipend !== false) payStipend(rt, seat, to === SQUARE_CUSTOMS_HOUSE);
  if (opts.land !== false) landOn(rt, seat, to);
}

/** Move directly to a square, travelling forward (cards: "Advance to ..."; Gaol: pass collectStipend:false). */
export function moveSeatTo(rt: Runtime, seat: SeatId, square: number, opts: MoveOptions = {}): void {
  if (!Number.isInteger(square) || square < 0 || square >= BOARD_SIZE) fail("INVALID_ARGUMENT", `bad square ${square}`);
  const s = seatState(rt.state, seat);
  const from = s.position;
  const steps = distanceForward(from, square);
  const passedStart = steps > 0 && from + steps >= BOARD_SIZE;
  s.position = square;
  emit(rt, { type: "core/moved", seat, from, to: square, steps, passedStart, direct: true });
  if (passedStart && opts.collectStipend !== false) payStipend(rt, seat, square === SQUARE_CUSTOMS_HOUSE);
  if (opts.land !== false) landOn(rt, seat, square);
}

export function forfeitRoll(rt: Runtime, seat: SeatId): void {
  const t = rt.state.turn;
  if (t.active !== seat) return;
  t.rolled = true;
  t.mayRollAgain = false;
  if (t.phase === "morningPost" || t.phase === "desk") setPhase(rt, "resolve");
}

export function markBankrupt(rt: Runtime, seat: SeatId, shortfall?: number): void {
  const s = seatState(rt.state, seat);
  if (s.status === "bankrupt") return;
  s.status = "bankrupt";
  rt.bankruptNow.push({ seat, shortfall: shortfall ?? null });
  emit(rt, { type: "core/seatBankrupt", seat });
  // Modules release anything still waiting on the seat (e.g. a sealed bid it can no longer give).
  forEachHook(rt, "onSeatBankrupt", (m, ctx) => m.onSeatBankrupt!(rt.state, seat, ctx));
}

// ------------------------------------------------------------------ Turn hand-over

export function startTurn(rt: Runtime, seat: SeatId): void {
  const st = rt.state;
  const t = st.turn;
  t.active = seat;
  t.turnNumber += 1;
  t.doublesThisTurn = 0;
  t.rolled = false;
  t.mayRollAgain = false;
  t.lastRoll = null;
  t.cobStep = 0;
  t.phase = "morningPost";
  emit(rt, { type: "core/turnStarted", seat, turnNumber: t.turnNumber, quarter: st.clock.quarter, round: st.clock.round });
  emit(rt, { type: "core/phaseChanged", seat, phase: "morningPost" });
  forEachHook(rt, "onTurnStart", (m, ctx) => m.onTurnStart!(st, seat, ctx));
}

export function beginCloseOfBusiness(rt: Runtime): void {
  rt.state.turn.cobStep = 0;
  setPhase(rt, "closeOfBusiness");
}

function finishTurn(rt: Runtime): void {
  const st = rt.state;
  const seat = st.turn.active;
  forEachHook(rt, "onTurnEnd", (m, ctx) => m.onTurnEnd!(st, seat, ctx));
  emit(rt, { type: "core/turnEnded", seat, turnNumber: st.turn.turnNumber });
  st.clock.turnsThisQuarter += 1;
  if (activeSeats(st).length <= 1) return finishGame(rt);
  const { seat: next, wrapped } = nextActiveSeat(st, seat);
  if (wrapped) st.clock.round += 1;
  if (st.clock.round > st.clock.roundsPerQuarter) {
    st.clock.quarterStep = 0;
    setPhase(rt, "quarterEnd");
    return;
  }
  startTurn(rt, next);
}

function runQuarterStep(rt: Runtime, index: number): void {
  const st = rt.state;
  const step = QUARTER_STEPS[index]!;
  emit(rt, { type: "core/quarterStep", quarter: st.clock.quarter, step });
  forEachHook(rt, "onQuarterEnd", (m, ctx) => m.onQuarterEnd!(st, step, ctx));
}

function finishQuarter(rt: Runtime): void {
  const st = rt.state;
  const c = st.clock;
  emit(rt, { type: "core/quarterEnded", quarter: c.quarter, moneySupply: moneySupply(st) });
  st.ledger.quarterFlows = {};
  st.ledger.entityFlows = {};
  c.quarterStep = null;

  // No time limit (GAME_DESIGN §16.1): only an enabled instant victory or the last
  // solvent magnate ends the game.
  for (const m of rt.modules) {
    const v = m.victoryCheck?.(st);
    if (v) return finishGame(rt, v.winner, v.reason);
  }
  if (activeSeats(st).length <= 1) return finishGame(rt);

  // Edition 3: count the rounds played so far before roundsPerQuarter may change (absolute rounds).
  if (mayoralty(st.config)) c.roundsBefore = (c.roundsBefore ?? (c.quarter - 1) * c.roundsPerQuarter) + c.roundsPerQuarter;
  c.quarter += 1;
  c.quarterOfYear = ((c.quarter - 1) % 4) + 1;
  c.year = Math.floor((c.quarter - 1) / 4) + 1;
  c.round = 1;
  c.turnsThisQuarter = 0;
  // Edition 3: a quarter stays about 16 turns as seats go bankrupt (rounds follow the solvent seats).
  if (mayoralty(st.config)) c.roundsPerQuarter = roundsPerQuarter(Math.max(2, activeSeats(st).length));
  emit(rt, { type: "core/quarterStarted", quarter: c.quarter, year: c.year, quarterOfYear: c.quarterOfYear });
  forEachHook(rt, "onQuarterStart", (m, ctx) => m.onQuarterStart!(st, ctx));
  startTurn(rt, nextActiveSeat(st, st.turn.active).seat);
}

export function finishGame(rt: Runtime, winner?: SeatId, reason?: string): void {
  const st = rt.state;
  // Final net worth is reported for the record; it never decides the winner.
  const netWorth: GameResult["netWorth"] = {};
  for (const s of st.seats) netWorth[s.id] = netWorthWith(rt.modules, st, s.id);
  const active = activeSeats(st);
  let w: SeatId | null = winner ?? null;
  let why = reason ?? "";
  if (!w && active.length === 1) {
    w = active[0]!.id;
    why = "last solvent magnate";
  }
  // Edition 3: when the last seats all fail at once, the one that fell least short wins
  // (ties: the earlier seat in turn order).
  if (!w && active.length === 0 && mayoralty(st.config)) {
    const order = (x: SeatId) => st.seats.findIndex((s) => s.id === x);
    const fell = rt.bankruptNow
      .map((b) => ({ seat: b.seat, shortfall: b.shortfall ?? Number.MAX_SAFE_INTEGER }))
      .sort((a, b) => a.shortfall - b.shortfall || order(a.seat) - order(b.seat));
    if (fell.length > 0) {
      w = fell[0]!.seat;
      why = "the last magnates failed together; the smallest shortfall wins";
    }
  }
  if (!w) why = "no solvent magnate left";
  st.result = { winner: w, reason: why, netWorth };
  st.status = "over";
  setPhase(rt, "gameOver");
  emit(rt, { type: "core/gameOver", result: st.result });
}

/**
 * Advance through automatic phases until the game needs a player decision.
 * Called after every action.
 */
export function drive(rt: Runtime): void {
  const st = rt.state;
  for (let guard = 0; guard < 10_000; guard++) {
    if (st.status !== "playing") return;
    const t = st.turn;
    if (activeSeats(st).length <= 1 && t.phase !== "quarterEnd" && t.phase !== "closeOfBusiness")
      return finishGame(rt);
    if (st.pending.length > 0) return;
    const activeBankrupt = seatState(st, t.active).status === "bankrupt";
    switch (t.phase) {
      case "morningPost":
        if (activeBankrupt) {
          finishTurn(rt);
          continue;
        }
        setPhase(rt, "desk");
        return;
      case "desk":
      case "roll":
      case "move":
      case "resolve":
        if (activeBankrupt) {
          finishTurn(rt);
          continue;
        }
        return;
      case "closeOfBusiness": {
        if (t.cobStep < CLOSE_OF_BUSINESS_STEPS.length) {
          const step = CLOSE_OF_BUSINESS_STEPS[t.cobStep]!;
          t.cobStep += 1;
          const seat = t.active;
          forEachHook(rt, "onCloseOfBusiness", (m, ctx) => m.onCloseOfBusiness!(st, seat, step, ctx));
          continue;
        }
        finishTurn(rt);
        continue;
      }
      case "quarterEnd": {
        const i = st.clock.quarterStep ?? 0;
        if (i < QUARTER_STEPS.length) {
          st.clock.quarterStep = i + 1;
          runQuarterStep(rt, i);
          continue;
        }
        finishQuarter(rt);
        continue;
      }
      case "gameOver":
        return;
    }
  }
  fail("INVARIANT_VIOLATION", "drive() did not settle");
}

/** Used by newGame: run the opening hooks and start seat s0's first turn. */
export function openGame(rt: Runtime): void {
  forEachHook(rt, "onGameStart", (m, ctx) => m.onGameStart!(rt.state, ctx));
  startTurn(rt, rt.state.seats[0]!.id);
  drive(rt);
}

