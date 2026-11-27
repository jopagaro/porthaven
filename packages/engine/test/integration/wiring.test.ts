/**
 * Cross-module wiring: every module reads facts owned by another module
 * through its own defensive readers. With the real registry, each such reader
 * must agree with the owner's authoritative value, mid-game, after the state
 * has moved away from the starting defaults.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { MODULES, SEAT_IDS, WARDS, type GameState, type SeatId } from "../../src/index";
import { playGame, realEngine, simConfig } from "./sim";

import * as macro from "../../src/modules/macro";
import * as property from "../../src/modules/property";
import * as bourseMarket from "../../src/modules/bourse/market";
import * as bourseReaders from "../../src/modules/bourse/readers";
import * as bankingReaders from "../../src/modules/banking/readers";
import * as bankingCredit from "../../src/modules/banking/credit";
import * as bankingValuation from "../../src/modules/banking/valuation";
import * as politics from "../../src/modules/politics";
import * as eventsQ from "../../src/modules/events/queries";
import * as eventsX from "../../src/modules/events/external";
import { getHost } from "../../src/modules/contracts/host";

const states: GameState[] = [];
const structuredCloneish = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

beforeAll(() => {
  // A few mid-game states from random-bot games (stopped part-way through).
  for (const seed of [11, 12, 13]) {
    const r = playGame(realEngine, simConfig(seed), { budget: 700 + seed * 40, checkEveryAction: false });
    states.push(r.state);
  }
}, 120_000);

const seatsOf = (s: GameState): SeatId[] => SEAT_IDS.slice(0, s.seats.length);
const tickers = (s: GameState) => Object.keys(s.modules.bourse.companies);

describe("wiring: readers agree with the owning module (mid-game)", () => {
  it("games actually moved off the defaults", () => {
    expect(states.every((s) => s.clock.quarter >= 3)).toBe(true);
  });

  it("macro → bourse, banking, events, contracts: base rate, phase, spread and trade factors, curve", () => {
    for (const s of states) {
      const m = s.modules.macro;
      const v = bourseReaders.macroView(s);
      expect(v.baseBp).toBe(macro.baseRateBp(s));
      expect(v.phase).toBe(m.phase);
      expect(v.spreadMult).toBeCloseTo(m.creditSpreadMultMilli / 1000, 9);
      expect(v.tradeFactor).toBeCloseTo(m.tradeFactorMilli / 1000, 9);
      expect(v.curveBp).toEqual(m.curveBp);
      expect(bankingReaders.baseRateBp(s)).toBe(macro.baseRateBp(s));
      expect(bankingReaders.cyclePhase(s)).toBe(m.phase);
      expect(bankingReaders.creditSpreadMultMilli(s)).toBe(m.creditSpreadMultMilli);
      expect(bankingReaders.tradeFactorMilli(s)).toBe(m.tradeFactorMilli);
      expect(eventsX.baseRateBp(s)).toBe(macro.baseRateBp(s));
      expect(eventsX.cyclePhase(s)).toBe(m.phase);
      expect(getHost().baseRateBp(s)).toBe(macro.baseRateBp(s));
    }
  });

  it("property → bourse, banking, events, politics, contracts: LVI and assessed value", () => {
    for (const s of states) {
      for (const w of WARDS) {
        const lvi = s.modules.property.lvi[String(w.id)]!;
        expect(bourseReaders.wardLvi(s, w.id)).toBeCloseTo(lvi / 1000, 9);
        expect(eventsX.wardLviMillis(s, w.id)).toBe(lvi);
        for (const sq of w.streets) expect(bankingReaders.lviMillis(s, sq)).toBe(lvi);
      }
      for (const l of s.lots) {
        if (l.owner === null) continue;
        const a = property.assessedValue(s, l.square);
        expect(getHost().assessedValue(s, l.square)).toBe(a);
        expect(bankingValuation.assessedValue(s, l.square)).toBe(a);
        expect(Math.abs(bourseReaders.assessedValue(s, l.square) - a)).toBeLessThanOrEqual(1);
      }
    }
  });

  it("bourse → banking, events, contracts: P_ref", () => {
    for (const s of states)
      for (const t of tickers(s)) {
        const p = bourseMarket.refPriceCents(s, t);
        expect(bankingReaders.refPriceCents(s, t)).toBe(p);
        expect(getHost().refPrice(s, t)).toBe(p);
        expect(Math.abs(eventsX.shareRefCents(s, t) - p)).toBeLessThanOrEqual(1);
      }
  });

  it("politics → bourse, banking, contracts: reputation", () => {
    for (const s of states)
      for (const seat of seatsOf(s)) {
        const r = politics.reputationOf(s, seat);
        expect(bourseReaders.reputationOf(s, seat)).toBe(r);
        expect(bankingReaders.reputationOf(s, seat)).toBe(r);
        expect(getHost().reputation(s, seat)).toBe(r);
      }
  });

  it("banking → bourse, contracts: credit rating", () => {
    for (const s of states)
      for (const seat of seatsOf(s)) {
        const r = bankingCredit.currentRating(s, seat);
        expect(bourseReaders.ratingOf(s, seat)).toBe(r);
        expect(getHost().rating(s, seat)).toBe(r);
      }
  });

  it("events → contracts, banking: conditions and the Gaol", () => {
    for (const s of states)
      for (const seat of seatsOf(s)) {
        for (const c of ["brokenFingers", "underInvestigation", "inHiding", "injured"] as const)
          expect(getHost().hasCondition(s, seat, c)).toBe(eventsQ.hasCondition(s, seat, c));
        expect(bankingReaders.inGaol(s, seat)).toBe(eventsQ.isInGaol(s, seat));
      }
  });

  it("politics → events: mood", () => {
    for (const s of states) expect(eventsX.publicMood(s)).toBe(politics.mood(s));
  });

  it("net worth: the core sum equals banking's per-module breakdown and ctx-free recomputation", () => {
    for (const s of states)
      for (const seat of seatsOf(s)) {
        const nw = realEngine.netWorth(s, seat);
        expect(bankingValuation.netWorthBreakdown(MODULES, s, seat).total).toBe(nw);
        expect(bankingValuation.liquidationNetWorth(MODULES, s, seat)).toBe(nw);
        expect(Number.isSafeInteger(nw)).toBe(true);
      }
  });

  it("full Docket: greyed lines carry a reason; every legal action is listed; module lines marked available apply", () => {
    for (const s of states) {
      const seat = s.turn.active;
      const full = realEngine.fullDocket(s, seat);
      for (const l of full) if (l.available === false) expect(typeof l.reason === "string" && l.reason.length > 0, `${l.action.type}: ${l.label}`).toBe(true);
      const key = (a: unknown) => JSON.stringify(a);
      const listed = new Set(full.map((l) => key(l.action)));
      for (const a of realEngine.legalActions(s, seat)) expect(listed.has(key(a)), key(a)).toBe(true);
      for (const l of full) {
        if (l.available === false || l.action.type.startsWith("core/")) continue;
        expect(() => realEngine.apply(s, l.action), `${l.action.type}: ${l.label}`).not.toThrow();
      }
    }
  });

  it("events → bourse: a seat in the Gaol pays 1% extra commission off the floor (§8.2)", () => {
    const s = structuredCloneish(states[0]!);
    const free = bourseMarket.quote(s, "PTC", 10, { onFloor: false, seat: "s0" });
    (s.modules.events.seats.s0 as { gaol: unknown }).gaol = { offence: "test", sinceTurn: s.turn.turnNumber, attempts: 0, bail: 10_000, maxTurns: 3 };
    expect(eventsQ.isInGaol(s, "s0")).toBe(true);
    const gaoled = bourseMarket.quote(s, "PTC", 10, { onFloor: false, seat: "s0" });
    // Each commission is rounded to the cent on its own, so the difference may be a cent off 1% of notional.
    expect(Math.abs(gaoled.commission - free.commission - free.notional * 0.01)).toBeLessThanOrEqual(1);
    expect(bourseMarket.quote(s, "PTC", 10, { onFloor: true, seat: "s0" }).commission).toBe(0);
  });

  it("every module is registered", () => {
    expect(MODULES.map((m) => m.name).sort()).toEqual(["banking", "bourse", "contracts", "events", "macro", "politics", "property"]);
  });
});
