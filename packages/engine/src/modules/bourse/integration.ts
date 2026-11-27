/**
 * Integration with the other modules. Every function checks that the owning
 * module is present (its state is populated; stubs and test doubles have `{}`)
 * and falls back to the bourse's own data otherwise, so the bourse works with any
 * mix of real modules and doubles.
 *
 *  - politics owns utility tariffs T, windfall levies, rate freezes, franchise
 *    usage bonuses, municipalisation, bill earnings multipliers, public-works
 *    spend, capital gains tax, scandal/Reputation and the scandal-75 margin ban.
 *  - banking owns margin loans (banking/marginBorrow) when present, ratings and
 *    the insolvency waterfall (which redeems a bankrupt issuer's bonds).
 *  - events owns the Market Tip deck when present (it draws on square 20).
 *  - macro owns the base rate and the canonical curve (read through readers.ts).
 */
import { EngineError } from "../../core/errors";
import type { ModuleContext } from "../../core/module";
import type { Action, GameState, ModuleName, SeatId, Ticker } from "../../core/types";
import type { UtilityId } from "../../core/board";
import { contractEncumberedShares } from "../contracts/assets";
import { isBlocked as contractsIsBlocked } from "../contracts/queries";
import {
  boardBanned,
  capitalGainsTaxBp,
  earningsMultBp,
  expectedTariff,
  isMunicipalised,
  marginSuspended,
  publicWorksSpendCents,
  scandalOf,
  tariffBp,
  windfallLevyBp,
} from "../politics";

type Loose = Record<string, unknown>;

export function present(state: Readonly<GameState>, name: ModuleName): boolean {
  const m = (state.modules as unknown as Record<string, unknown>)[name];
  return !!m && typeof m === "object" && Object.keys(m as object).length > 0;
}

/** Dispatch to another module if it is present; a rejected action (EngineError) is reported, not fatal. */
export function tryDispatch(ctx: ModuleContext, action: Loose): boolean {
  const type = String(action.type);
  const prefix = type.slice(0, type.indexOf("/")) as ModuleName;
  if (!present(ctx.state, prefix)) return false;
  try {
    ctx.dispatch(action as unknown as Action);
    return true;
  } catch (e) {
    if (e instanceof EngineError && e.code !== "DISPATCH_DEPTH" && e.code !== "INVARIANT_VIOLATION") return false;
    throw e;
  }
}

// ------------------------------------------------------------------ Politics

function politicsLive(state: Readonly<GameState>): boolean {
  const p = (state.modules as unknown as Loose).politics as Loose | undefined;
  return !!p && Array.isArray(p.councillors) && !!p.utilities && !!p.seats;
}

export function utilityIdOf(ticker: Ticker): UtilityId | null {
  return ticker === "PWW" ? "waterworks" : ticker === "GLC" ? "gasLight" : null;
}

function guard<T>(state: Readonly<GameState>, f: () => T, fallback: T): T {
  if (!politicsLive(state)) return fallback;
  try {
    const v = f();
    return v;
  } catch {
    return fallback;
  }
}

/** Political tariff multiplier T in force (real), or null to use the bourse's own. */
export function politicsTariff(state: Readonly<GameState>, ticker: Ticker): number | null {
  const id = utilityIdOf(ticker);
  if (!id) return null;
  return guard(state, () => tariffBp(state, id) / 10000, null);
}

export function politicsExpectedTariff(state: Readonly<GameState>, ticker: Ticker): number | null {
  const id = utilityIdOf(ticker);
  if (!id) return null;
  return guard(state, () => expectedTariff(state, id), null);
}

export function politicsLevyBp(state: Readonly<GameState>, ticker: Ticker): number | null {
  const id = utilityIdOf(ticker);
  if (!id) return null;
  return guard(state, () => windfallLevyBp(state, id), null);
}

/** Usage multiplier from franchise extensions (1 + bonus). */
export function politicsUsageMult(state: Readonly<GameState>, ticker: Ticker): number | null {
  const id = utilityIdOf(ticker);
  if (!id || !politicsLive(state)) return null;
  const u = ((state.modules.politics as unknown as Loose).utilities as Loose)[id] as Loose | undefined;
  const b = u?.usageBonusBp;
  return typeof b === "number" ? 1 + b / 10000 : null;
}

export function politicsMunicipalised(state: Readonly<GameState>, ticker: Ticker): boolean {
  if (!utilityIdOf(ticker)) return false;
  return guard(state, () => isMunicipalised(state, ticker), false);
}

/** Earnings multiplier from bills (e.g. Harbour Expansion: HSL ×1.2). */
export function politicsEarningsMult(state: Readonly<GameState>, ticker: Ticker): number {
  return guard(state, () => earningsMultBp(state, ticker) / 10000, 1);
}

export function politicsPublicWorks(state: Readonly<GameState>): number | null {
  return guard<number | null>(state, () => publicWorksSpendCents(state), null);
}

export function politicsCgtBp(state: Readonly<GameState>): number {
  return guard(state, () => capitalGainsTaxBp(state), 0);
}

export function politicsMarginBan(state: Readonly<GameState>, seat: SeatId): boolean {
  return guard(state, () => marginSuspended(state, seat), false);
}

export function politicsBoardBan(state: Readonly<GameState>, seat: SeatId): boolean {
  return guard(state, () => boardBanned(state, seat), false);
}

/** Seats whose scandal is public (≥ 25): running Gazette stories for PGZ. */
export function visibleScandals(state: Readonly<GameState>): number {
  return guard(
    state,
    () => state.seats.filter((s) => s.status === "active" && scandalOf(state, s.id) >= 25).length,
    0,
  );
}

// ------------------------------------------------------------------ Banking

export function bankingLive(state: Readonly<GameState>): boolean {
  const b = (state.modules as unknown as Loose).banking as Loose | undefined;
  return !!b && typeof b.credit === "object" && b.credit !== null;
}

/** Shares a seat has pledged to banking margin loans (cannot be sold through the jobber). */
export function bankingPledged(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  let n = 0;
  for (const p of Object.values(state.positions)) {
    if (p.module !== "banking" || p.status !== "open" || p.debtor !== seat) continue;
    if (p.terms.loan === "marginLoan" && p.terms.ticker === ticker) n += Number(p.terms.qty) || 0;
  }
  return n;
}

/** Shares encumbered by the contracts module (escrow pledges, liens): not sellable through the jobber. */
export function contractsEncumbered(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): number {
  const c = (state.modules as unknown as Loose).contracts as Loose | undefined;
  if (!c || typeof c.contracts !== "object" || c.contracts === null) return 0;
  return contractEncumberedShares(state, seat, ticker);
}

/** A registered no_sell clause or a court injunction forbids `seat` selling `ticker`. */
export function contractsForbidSale(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): boolean {
  const c = (state.modules as unknown as Loose).contracts as Loose | undefined;
  if (!c || typeof c.contracts !== "object" || c.contracts === null) return false;
  return contractsIsBlocked(state, seat, "sell", null, ticker);
}

/** Report a sale to the contracts module (handshake no_sell breaches, injunction contempt). */
export function reportSaleToContracts(state: GameState, ctx: ModuleContext, seat: SeatId, ticker: Ticker): void {
  const c = (state.modules as unknown as Loose).contracts as Loose | undefined;
  if (!ctx.hasModule("contracts") || !c || typeof c.contracts !== "object" || c.contracts === null) return;
  ctx.dispatch({ type: "contracts/performed", party: seat, act: "sell", square: null, ticker });
}

export function inReceivership(state: Readonly<GameState>, seat: SeatId): boolean {
  const b = (state.modules as unknown as Loose).banking as Loose | undefined;
  const r = b?.receiverships as Loose | undefined;
  return !!r && r[seat] !== undefined && r[seat] !== null;
}

// ------------------------------------------------------------------ Events

/** The events module draws Market Tips on the Bourse square when it is present. */
export function eventsDrawsTips(state: Readonly<GameState>): boolean {
  const e = (state.modules as unknown as Loose).events as Loose | undefined;
  return !!e && typeof e.decks === "object" && e.decks !== null;
}

/** A genuine tip about `ticker` the seat drew this turn (from either deck). */
export function eventsTipThisTurn(state: Readonly<GameState>, seat: SeatId, ticker: Ticker): boolean {
  const e = (state.modules as unknown as Loose).events as Loose | undefined;
  const seats = e?.seats as Loose | undefined;
  const rec = seats?.[seat] as Loose | undefined;
  const tips = rec?.tips;
  if (!Array.isArray(tips)) return false;
  const s = state.seats.find((x) => x.id === seat);
  // Events records the quarter, not the turn: a tip drawn on the Bourse square this turn.
  const drewThisTurn = !!s && state.turn.active === seat && state.turn.rolled && s.position === 20;
  if (!drewThisTurn) return false;
  const last = tips[tips.length - 1] as Loose | undefined;
  return !!last && last.truthful === true && last.ticker === ticker && last.drawnQuarter === state.clock.quarter;
}
