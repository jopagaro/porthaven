/**
 * Who may act when (GAME_DESIGN §3.7, "On other players' turns").
 *
 * Every player action belongs to one of three classes:
 *
 * - **own-turn** (the default): only the active seat may take it. Building,
 *   demolishing, mortgages, loans, the Harbourmaster, the council, the court,
 *   insurance, corporate actions... everything a module does not list below.
 * - **off-turn** (a module's `offTurnActions`): any seat may take it during
 *   another seat's turn, while that turn is at its desk (phases 'desk' and
 *   'resolve', also while a decision such as a buy-or-decline or an auction is
 *   pending). Bourse orders and bonds, margin and short trades, tendering into a
 *   bid, and Notary's-desk deals (propose, sign, decline, withdraw, answer a
 *   settlement offer). Refused from a non-active seat while the active seat is
 *   closing its books, during the morning post and while the quarter is being
 *   settled: those steps run hooks in a fixed order (contract triggers, margin
 *   calls, shortfalls, the §3.6 pipeline) that a deal or an order must not cut
 *   into. Cash promised to a bid cannot be spent twice: the English high bid sits
 *   in ESCROW, and a sealed bid, tender or receiver's bid that is no longer funded
 *   at the reveal is void (it can neither win nor set the price).
 * - **answer** (a module's `answerActions`): a reply to something put to the
 *   seat (bids in an auction it was invited to, the Assessor's choice, a rescue
 *   offer). Never turn-gated here; the module checks the seat was asked.
 *
 * The same predicate gates apply() and the Docket, so `docket` never lists an
 * action apply() would refuse for its timing, and `fullDocket` greys those lines
 * with the reason ("Only on your turn").
 */
import type { DocketItem } from "./module";
import { actionPrefix } from "./runtime";
import type { Action, GameState, SeatId } from "./types";

export type TurnRule = "own" | "offTurn" | "answer";

/** The Docket reason on an own-turn line shown to a seat that is not the active seat. */
export const ONLY_ON_YOUR_TURN = "Only on your turn";

export interface TurnRefusal {
  code: "NOT_YOUR_TURN" | "WRONG_PHASE";
  /** Thrown by apply(). */
  message: string;
  /** Shown on a greyed Docket line. */
  reason: string;
}

/** The part of a module declaration the turn rule reads (a module can gate its own Docket with it). */
export interface TurnRuleSource {
  readonly name: string;
  readonly internalActions?: readonly string[];
  readonly offTurnActions?: readonly string[];
  readonly answerActions?: readonly string[];
  /** A rules edition may make some off-turn actions own-turn only (see EngineModule.offTurnNarrowed). */
  readonly offTurnNarrowed?: (state: Readonly<GameState>, type: string) => boolean;
}

function ruleIn(m: TurnRuleSource, type: string, state?: Readonly<GameState>): TurnRule {
  if (m.answerActions?.includes(type)) return "answer";
  if (m.offTurnActions?.includes(type)) return state && m.offTurnNarrowed?.(state, type) ? "own" : "offTurn";
  return "own";
}

/** The timing class of a player action type (core actions, and actions of unknown modules, are own-turn). */
export function turnRuleOf(modules: readonly TurnRuleSource[], type: string): TurnRule {
  const prefix = actionPrefix(type);
  const m = modules.find((x) => x.name === prefix);
  return m ? ruleIn(m, type) : "own";
}

function betweenDesks(state: Readonly<GameState>): string {
  const t = state.turn;
  if (t.phase === "quarterEnd") return "the quarter is being settled";
  if (t.phase === "closeOfBusiness") return `${t.active} is closing the books`;
  if (t.phase === "morningPost") return `${t.active}'s morning post is being read`;
  if (t.phase === "gameOver") return "the game is over";
  return `${t.active} is ${t.phase === "roll" ? "rolling" : "moving"}`;
}

/**
 * Why `action` may not be taken now because of whose turn it is, or null.
 * Only top-level player actions are gated (ctx.dispatch never is). Actions with
 * no seat, core actions (the reducer checks those) and actions of modules that
 * are not registered or are internal-only are left to the reducer and modules.
 */
export function turnRefusal(modules: readonly TurnRuleSource[], state: Readonly<GameState>, action: Action): TurnRefusal | null {
  const m = modules.find((x) => x.name === actionPrefix(action.type));
  if (!m || m.internalActions?.includes(action.type)) return null;
  return moduleTurnRefusal(m, state, action);
}

/** turnRefusal for one module's own action (what a module's Docket uses). */
export function moduleTurnRefusal(m: TurnRuleSource, state: Readonly<GameState>, action: Action): TurnRefusal | null {
  const seat = (action as { seat?: unknown }).seat as SeatId | undefined;
  if (typeof seat !== "string") return null;
  if (actionPrefix(action.type) !== m.name) return null;
  if (state.turn.active === seat) return null;
  const rule = ruleIn(m, action.type, state);
  if (rule === "answer") return null;
  if (rule === "own")
    return { code: "NOT_YOUR_TURN", message: `${ONLY_ON_YOUR_TURN} (it is ${state.turn.active}'s turn, not ${seat}'s)`, reason: ONLY_ON_YOUR_TURN };
  if (state.turn.phase !== "desk" && state.turn.phase !== "resolve") {
    const why = betweenDesks(state);
    return { code: "WRONG_PHASE", message: `orders and deals from other seats wait for the next desk: ${why}`, reason: `Wait for the next desk (${why})` };
  }
  return null;
}

/**
 * Grey a module's own Docket lines that the turn rule refuses (available:false, the
 * timing reason replacing any other). Lines already greyed keep their shape.
 */
export function greyByTurn<T extends { action: Action; available?: boolean; reason?: string | null; hint?: string }>(
  m: TurnRuleSource,
  state: Readonly<GameState>,
  lines: T[],
): T[] {
  return lines.map((l) => {
    const r = moduleTurnRefusal(m, state, l.action);
    return r ? { ...l, available: false, reason: r.reason } : l;
  });
}

/** The Docket filtered to what apply() accepts now. */
export function gateAvailable(modules: readonly TurnRuleSource[], state: Readonly<GameState>, items: DocketItem[]): DocketItem[] {
  return items.filter((i) => turnRefusal(modules, state, i.action) === null);
}

/** The UI Docket with timing refusals greyed out (they replace any other reason). */
export function gateLines(modules: readonly TurnRuleSource[], state: Readonly<GameState>, items: DocketItem[]): DocketItem[] {
  return items.map((i) => {
    const r = turnRefusal(modules, state, i.action);
    return r ? { ...i, available: false, reason: r.reason, hint: i.hint ?? r.reason } : i;
  });
}
