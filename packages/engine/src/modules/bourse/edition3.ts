/**
 * The Bourse under rules edition 3 (docs/MULTIPLAYER_ECONOMY.md §2, M1 rules 5–10; core/edition.ts).
 *
 *   5  the cycle opens in a random, announced phase: cyclical listings are priced for it
 *   6  eight companies of 100 shares at 1.5 developed wards (company P&L, cash and linked revenues
 *      × 0.07; listings ƒ14–28 at Expansion); 51 shares chair a company and 25 block it
 *   7  fair value = earnings × a 7–16 multiple set by the cycle + the share of company cash
 *   8  trading on your own turn only; 1% a side (nothing on the Bourse square); impact ƒ100 = 1%
 *      with a quarter of it permanent; no bid-ask spread, no trade crowd; an order may carry the
 *      price it was shown and is refused if the price moved
 *   9  the Chair sets the dividend and may borrow up to half the company's spare cash against
 *      their own shares, which are locked while the loan is open (chair.ts)
 *  10  takeovers: the public tenders in step with the premium over the market price at the offer
 *
 * Every rule here is read through `e3(state)`, so games under editions 1–2 replay exactly.
 * The "Full Exchange" setting (RuleToggles.fullExchange, on by default) keeps shorts, margin,
 * the opening bell, rumours, the Commission and insider rule, seat and corporate bonds, IPOs and
 * the takeover defences; with it off they are refused with `FULL_EXCHANGE_OFF`.
 */
import { fullExchangeOn } from "../../core/config";
import { mayoralty } from "../../core/edition";
import type { Cents } from "../../math/money";
import type { GameState } from "../../core/types";
import {
  COMPANY_RESERVE,
  COMPANY_STARTING_CASH,
  DIVIDEND_CASH_BUFFER,
  HALF_SPREAD,
  INSIDER_QTY,
  IPO_SHARES,
  MIN_FAIR_CENTS,
  OPENING_BELL_CAP,
  POISON_PILL_SHARES,
} from "./params";

// ------------------------------------------------------------------ Constants (edition 3)

/** Company size: today's company × 0.07 (1.5 wards built to the zoning cap). */
export const E3_COMPANY_SCALE = 0.07;
/** Shares a company: 100 (today 500), so per-share constants scale by 0.2. */
export const E3_SHARE_SCALE = 0.2;
/** Fair-value multiple band for cyclicals: P/E 7–16 (earnings yield 1/16 … 1/7). */
export const E3_PE_FLOOR_YIELD = 1 / 16;
export const E3_PE_CAP_YIELD = 1 / 7;
/** Linear price impact: every ƒ100 traded at once moves the price 1% (depth ƒ10,000). */
export const E3_DEPTH_CENTS: Cents = 1_000_000;
/** The Docket's standard lots (today 5 and 25). */
export const E3_LOTS: readonly number[] = [1, 5];
/** A block: 25 shares (25%) of a company. A chair is more than 50% (51 of 100). */
export const BLOCK_BP = 2500;
/** The Chair's loan: base + 1% a year, in ƒ10 steps, up to half the company's spare cash. */
export const CHAIR_LOAN_SPREAD_BP = 100;
export const CHAIR_LOAN_STEP: Cents = 1000;
export const CHAIR_LOAN_SHARE_BP = 5000;

// ------------------------------------------------------------------ Readers

/** True when the game is played under edition 3 or later. */
export function e3(state: Readonly<GameState>): boolean {
  return mayoralty(state.config);
}

/** The "Full Exchange" setting: always on before edition 3. */
export function fullExchange(state: Readonly<GameState>): boolean {
  return fullExchangeOn(state.config);
}

/** The engine reason given when an action needs the Full Exchange. */
export const FULL_EXCHANGE_OFF = "FULL_EXCHANGE_OFF";
export function fullExchangeReason(what: string): string {
  return `${what} is played only with the Full Exchange (the host has it off)`;
}

const s = (state: Readonly<GameState>, today: number, scale: number): number => (e3(state) ? Math.round(today * scale) : today);

export const companyStartingCash = (state: Readonly<GameState>): Cents => s(state, COMPANY_STARTING_CASH, E3_COMPANY_SCALE);
export const companyReserve = (state: Readonly<GameState>): Cents => s(state, COMPANY_RESERVE, E3_COMPANY_SCALE);
export const dividendCashBuffer = (state: Readonly<GameState>): Cents => s(state, DIVIDEND_CASH_BUFFER, E3_COMPANY_SCALE);
export const minFairCents = (state: Readonly<GameState>): Cents => s(state, MIN_FAIR_CENTS, E3_COMPANY_SCALE / E3_SHARE_SCALE);
export const openingBellCap = (state: Readonly<GameState>): Cents => s(state, OPENING_BELL_CAP, E3_COMPANY_SCALE);
export const ipoShares = (state: Readonly<GameState>): number => s(state, IPO_SHARES, E3_SHARE_SCALE);
export const poisonPillShares = (state: Readonly<GameState>): number => s(state, POISON_PILL_SHARES, E3_SHARE_SCALE);
export const insiderQty = (state: Readonly<GameState>): number => s(state, INSIDER_QTY, E3_SHARE_SCALE);
export const halfSpread = (state: Readonly<GameState>): number => (e3(state) ? 0 : HALF_SPREAD);
/** The multiplier on every company P&L line except interest (1 before edition 3). */
export const pnlScale = (state: Readonly<GameState>): number => (e3(state) ? E3_COMPANY_SCALE : 1);
/** The Docket's buy lots. */
export const docketLots = (state: Readonly<GameState>): readonly number[] => (e3(state) ? E3_LOTS : [5, 25]);
