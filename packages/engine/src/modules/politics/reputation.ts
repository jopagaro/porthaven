/**
 * Reputation and the scandal meter (GAME_DESIGN §12) and audits (§4.2, §12.2).
 */
import { fineMultiplierBp as eventsFineMultiplierBp } from "../events/queries";
import { roundHalfEven, type Cents } from "../../math/money";
import { listedCompanies } from "../../core/config";
import { square, wardOfSquare } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { readLviMillis } from "./bridge";
import {
  AUDIT_HIDDEN_BP,
  AUDIT_NET_WORTH_BP,
  AUDIT_QUARTERS,
  INDICTMENT_GAOL_TURNS,
  INDICTMENT_QUARTERS,
  MARGIN_SUSPEND_QUARTERS,
  SCANDAL_INDICTMENT_RESET,
  SCANDAL_PRONE_BP,
  SCANDAL_STORY_REFORMER_DISPOSITION,
  SCANDAL_STORY_REPUTATION,
} from "./constants";
import { addMotion, clamp, hasVice, pol, seatPol, untilAfter } from "./util";
import { sendEffect } from "./outbound";

export function addReputation(state: GameState, ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  if (!Number.isFinite(delta) || delta === 0) return;
  const sp = seatPol(state, seat);
  let d = Math.trunc(delta);
  if (d > 0 && state.clock.quarter < sp.celebratedUntil) d *= 2; // Celebrated: gains ×2
  const before = sp.reputation;
  sp.reputation = clamp(before + d, 0, 100);
  if (sp.reputation !== before)
    ctx.emit({ type: "politics/reputationChanged", seat, reputation: sp.reputation, delta: sp.reputation - before, reason });
}

/** Add scandal (Scandal-Prone: +50% on increases) and fire the 25/50/75/100 thresholds on the way up. */
export function addScandal(state: GameState, ctx: ModuleContext, seat: SeatId, delta: number, reason: string): void {
  if (!Number.isFinite(delta) || delta === 0) return;
  const sp = seatPol(state, seat);
  let d = Math.trunc(delta);
  if (d > 0 && hasVice(state, seat, "scandalProne")) d = roundHalfEven((d * SCANDAL_PRONE_BP) / 10000);
  const before = sp.scandal;
  const after = clamp(before + d, 0, 100);
  sp.scandal = after;
  if (after === before) return;
  ctx.emit({ type: "politics/scandalChanged", seat, scandal: after, delta: after - before, reason });
  for (const t of [25, 50, 75, 100] as const) if (before < t && after >= t) scandalThreshold(state, ctx, seat, t);
}

function scandalThreshold(state: GameState, ctx: ModuleContext, seat: SeatId, t: 25 | 50 | 75 | 100): void {
  ctx.emit({ type: "politics/scandalThreshold", seat, threshold: t });
  const sp = seatPol(state, seat);
  switch (t) {
    case 25: {
      // Gazette story: visible to all, Reputation −5, Reformers' disposition −10.
      addReputation(state, ctx, seat, SCANDAL_STORY_REPUTATION, "scandal: Gazette story");
      sendEffect(state, ctx, "scandalStory", { seat }, [{ type: "bourse/news", kind: "scandalStory", count: 1 }]);
      for (const c of pol(state).councillors)
        if (c.traits.includes("reformer")) c.bonus[seat] = (c.bonus[seat] ?? 0) + SCANDAL_STORY_REFORMER_DISPOSITION * 1000;
      return;
    }
    case 50: {
      // Council Investigation tabled automatically.
      const q = state.clock.quarter;
      const pending = pol(state).agenda.some((m) => m.spec.kind === "investigation" && m.spec.target === seat);
      if (!pending && q >= sp.investigatedUntil) {
        addMotion(state, ctx, { kind: "investigation", target: seat, stage: 1 }, null, 0);
      }
      return;
    }
    case 75: {
      audit(state, ctx, seat, "scandal 75: the Assessor's audit", true);
      sp.marginSuspendedUntil = Math.max(sp.marginSuspendedUntil, untilAfter(state, MARGIN_SUSPEND_QUARTERS));
      return;
    }
    case 100: {
      ctx.emit({ type: "politics/indicted", seat });
      sp.boardBanUntil = Math.max(sp.boardBanUntil, untilAfter(state, INDICTMENT_QUARTERS));
      sp.chartersSuspendedUntil = Math.max(sp.chartersSuspendedUntil, untilAfter(state, INDICTMENT_QUARTERS));
      sendEffect(state, ctx, "gaol", { seat, turns: INDICTMENT_GAOL_TURNS, reason: "indictment" }, [{ type: "events/sendToGaol", seat, offence: "indictment" }]);
      sendEffect(state, ctx, "chartersSuspended", { seat, quarters: INDICTMENT_QUARTERS }, [{ type: "property/suspendCharters", seat, quarters: INDICTMENT_QUARTERS }]);
      sp.scandal = SCANDAL_INDICTMENT_RESET;
      ctx.emit({ type: "politics/scandalChanged", seat, scandal: sp.scandal, delta: SCANDAL_INDICTMENT_RESET - 100, reason: "indictment reset" });
      return;
    }
  }
}

/**
 * Audit base: an approximation of net worth for the 10%-of-net-worth fine, since a
 * module cannot query the full net worth: cash + deeds at assessed value (less the
 * mortgage value when mortgaged) + shares at listing price.
 */
export function auditBase(state: Readonly<GameState>, seat: SeatId): Cents {
  let v = state.ledger.cash[seat] ?? 0;
  for (const lot of state.lots) {
    if (lot.owner !== seat) continue;
    const s = square(lot.square);
    if (!("price" in s)) continue;
    const w = wardOfSquare(lot.square);
    const lvi = w ? readLviMillis(state, w.id) : 1000;
    v += roundHalfEven(((s.price + lot.buildSpend) * lvi) / 1000);
    if (lot.mortgaged) v -= s.mortgageValue;
  }
  const book = state.shares.holdings[seat] ?? {};
  // The edition's own listings (edition 3: 100-share town companies at their own listing price).
  for (const c of listedCompanies(state.config)) v += (book[c.ticker] ?? 0) * c.listingPrice;
  return v;
}

/**
 * Audit fine (GAME_DESIGN §4.2): 25% of hidden flows. Only the Scandal-75 audit
 * (§11.3) adds a floor of 10% of net worth (`netWorthFloor`); every other audit
 * (the Court square, a Memo card, a Gazette card, a council investigation) fines
 * hidden flows only, so clean books cost nothing. `netWorth` is the full
 * liquidation-basis net worth (ctx.netWorth) when the caller has it; otherwise
 * auditBase's approximation is used.
 */
/** The current rules edition (see GameConfig.rulesVersion and core/edition.ts). */
export { CURRENT_EDITION as CURRENT_RULES_VERSION } from "../../core/edition";
import { CURRENT_EDITION as CURRENT_RULES_VERSION } from "../../core/edition";

export function auditFine(state: Readonly<GameState>, seat: SeatId, netWorth?: Cents, netWorthFloor = false): Cents {
  const sp = state.modules.politics.seats[seat];
  const c = (state.modules as unknown as Record<string, Record<string, unknown> | undefined>)["contracts"]?.["undeclaredFlows"] as Record<string, unknown> | undefined;
  const fromContracts = c && typeof c[seat] === "number" && Number.isSafeInteger(c[seat]) ? (c[seat] as number) : 0;
  const hidden = Math.max(sp?.hiddenFlows ?? 0, fromContracts);
  const a = roundHalfEven((hidden * AUDIT_HIDDEN_BP) / 10000);
  if (!netWorthFloor) return a;
  const base = netWorth ?? auditBase(state, seat);
  const b = roundHalfEven((Math.max(0, base) * AUDIT_NET_WORTH_BP) / 10000);
  return Math.max(a, b);
}

export function audit(state: GameState, ctx: ModuleContext, seat: SeatId, reason: string, netWorthFloor = false): void {
  const sp = seatPol(state, seat);
  // Rules edition 1 (saves from before 2026-11-28) floored every audit at 10% of net worth.
  if ((state.config.rulesVersion ?? CURRENT_RULES_VERSION) < 2) netWorthFloor = true;
  const full = netWorthFloor && ctx.hasModule?.("property") && ctx.hasModule("bourse") ? ctx.netWorth(seat) : undefined;
  // Directors & Officers insurance (events) halves fines from audits and investigations (GAME_DESIGN §11.5).
  const fine = roundHalfEven((auditFine(state, seat, full, netWorthFloor) * eventsFineMultiplierBp(state, seat)) / 10000);
  if (fine > 0) ctx.transfer(seat, "EXCHEQUER", fine, "politics:auditFine", { allowNegative: true, ref: seat });
  sp.hiddenFlows = 0;
  sp.auditedUntil = Math.max(sp.auditedUntil, untilAfter(state, AUDIT_QUARTERS));
  ctx.emit({ type: "politics/audited", seat, fineCents: fine, reason });
}
