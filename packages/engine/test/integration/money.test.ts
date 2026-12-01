/**
 * Money that the spec does not call for (ECONOMY_MATH §2): council effects that reach a
 * company's P&L must count once. Both cases below paid a company money from the Economy
 * twice over (found by the money-supply probe, packages/sim/src/money.ts).
 */
import { describe, expect, it } from "vitest";
import { MODULES, checkInvariants, deepClone, makeConfig, type GameEvent, type GameState } from "../../src/index";
import { ctxFor, makeRuntime } from "../../src/core/runtime";
import { applyEffects } from "../../src/modules/politics/motions";
import type { Motion, MotionSpec } from "../../src/modules/politics/state";
import { earningsAndDividends } from "../../src/modules/bourse/quarter";
import { quarterPnl } from "../../src/modules/bourse/company";
import { roundHalfEven } from "../../src/math/money";
import { realEngine } from "./sim";

function fresh(): GameState {
  return realEngine.newGame(makeConfig({ seed: 5, seatCount: 4, rulesVersion: 2 }));
}

function motion(spec: MotionSpec): Motion {
  return { id: "MX", spec, sponsor: null, bidCents: 0, tabledQuarter: 1, tabledTurn: 0, seq: 999, stances: {}, bribes: [], editorial: 0, editorialBy: null };
}

/** Enact a motion's effects with the full registry (so politics' dispatches reach the bourse). */
function enact(s: GameState, spec: MotionSpec): GameState {
  const draft = deepClone(s);
  const rt = makeRuntime(draft, MODULES);
  applyEffects(draft, ctxFor(rt, "politics"), motion(spec));
  expect(checkInvariants(draft)).toEqual([]);
  return draft;
}

describe("council effects on company earnings count once", () => {
  it("Harbour Expansion lifts HSL earnings by 20%, not 40% in its first quarter", () => {
    const s = enact(fresh(), { kind: "infrastructure", project: "harbourExpansion", ward: null });
    expect(s.modules.bourse.companies.HSL!.surpriseBp).toBe(0);
    const p = quarterPnl(s, "HSL");
    const draft = deepClone(s);
    const rt = makeRuntime(draft, MODULES);
    earningsAndDividends(draft, ctxFor(rt, "bourse"));
    const e = rt.events.find((x): x is Extract<GameEvent, { type: "bourse/earnings" }> => x.type === "bourse/earnings" && x.ticker === "HSL")!;
    expect(e.ebt).toBe(roundHalfEven(p.ebt + Math.abs(p.ebt) * 0.2));
  });

  it("an Infrastructure Bill's spend reaches FSI's revenue once (0.40 × spend)", () => {
    const s0 = fresh();
    const before = quarterPnl(s0, "FSI").revenueCash;
    const s1 = enact(s0, { kind: "infrastructure", project: "tramExtension", ward: 4 });
    const spend = s1.modules.politics.publicWorks[String(s1.clock.quarter)]!;
    expect(spend).toBeGreaterThan(0);
    expect(s1.modules.bourse.counters.publicWorks).toBe(spend);
    expect(quarterPnl(s1, "FSI").revenueCash - before).toBeCloseTo(0.4 * spend, 6);
  });
});
