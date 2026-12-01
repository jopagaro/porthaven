import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  checkInvariants,
  createEngine,
  defineModule,
  deepClone,
  moneySupply,
  stateHash,
  EngineError,
  type Action,
  type Engine,
  type GameEvent,
  type GameState,
  type ModuleContext,
} from "../../../src/index";
import {
  CURVE_HORIZON,
  PHASE_PARAMS,
  START_POINT,
  baseRateBp,
  currentPhaseParams,
  issuerYieldFor,
  latestMoneySupply,
  macroModule,
  marketCurveExact,
  marketExpectedPath,
  nextPhaseOf,
  riskFreeCurve,
  riskFreeDiscountFactor,
  riskFreeYieldBp,
  type MacroState,
} from "../../../src/modules/macro";
import { roundHalfEven } from "../../../src/math/money";

/** A stand-in for the events module that relays an inner action through ctx.dispatch (as a Memo card would). */
const relay = defineModule({
  name: "events",
  initState: () => ({}) as never,
  handle(_s, action, ctx) {
    ctx.dispatch((action as unknown as { inner: Action }).inner);
  },
});

const ENG: Engine = createEngine([macroModule, relay]);
const relayAction = (inner: Record<string, unknown>): Action => ({ type: "events/relay", inner } as unknown as Action);
const macro = (s: GameState): MacroState => s.modules.macro;

function stepOnce(eng: Engine, s: GameState, events?: GameEvent[]): GameState {
  const legal = eng.legalActions(s, s.turn.active);
  const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
  if (!a) throw new Error(`stuck in ${s.turn.phase}`);
  const r = eng.apply(s, a);
  if (events) events.push(...r.events);
  return r.state;
}

/** Play until the clock reaches `quarter` (or the game ends). */
function playToQuarter(s: GameState, quarter: number, events?: GameEvent[], eng = ENG): GameState {
  while (s.status === "playing" && s.clock.quarter < quarter) s = stepOnce(eng, s, events);
  return s;
}

describe("macro module: opening state", () => {
  const s = ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 7 });
  const m = macro(s);

  it("starts in Expansion, age 1, at 4.00%", () => {
    expect([m.phase, m.ageInPhase, m.baseBp, m.advanceModBp, m.pendingSurpriseBp]).toEqual(["expansion", 1, 400, 0, 0]);
    expect(m.history).toEqual([{ quarter: 1, phase: "expansion", baseBp: 400, moveBp: 0, cause: "start" }]);
    expect(m.minutes).toContain("held at 4.00%");
    expect([m.baseRateBp, m.creditSpreadMultMilli, m.tradeFactorMilli]).toEqual([400, 1000, 1000]);
  });

  it("prices the curve from the published opening state", () => {
    expect(m.curveBp).toHaveLength(CURVE_HORIZON);
    expect(m.curveBp).toEqual(riskFreeCurve(START_POINT).map((x) => roundHalfEven(x)));
    expect(m.curveBp.every(Number.isSafeInteger)).toBe(true);
    expect(m.expectedPathBp.every(Number.isSafeInteger)).toBe(true);
    expect(m.curveBp[0]).toBe(405); // 400 + 4.6875
    expect(m.corporateIndexBp).toBe(m.curveBp[7]! + 250 + 25);
  });

  it("records the opening money supply (= −(Exchequer + Economy + Harbourmaster))", () => {
    expect(m.moneySupply).toHaveLength(1);
    expect(m.moneySupply[0]).toMatchObject({ quarter: 0, supplyCents: moneySupply(s), changeCents: 0, growthBp: 0 });
    expect(m.moneySupply[0]!.supplyCents).toBe(2 * 200_000);
  });

  it("accessors", () => {
    expect(baseRateBp(s)).toBe(400);
    expect(currentPhaseParams(s)).toBe(PHASE_PARAMS.expansion);
    expect(riskFreeYieldBp(s, 8)).toBe(m.curveBp[7]);
    expect(riskFreeYieldBp(s, 40)).toBe(m.curveBp[15]); // flat beyond 16
    expect(() => riskFreeYieldBp(s, 0)).toThrow();
    expect(riskFreeDiscountFactor(s, 4)).toBeCloseTo((1 + m.curveBp[3]! / 40000) ** -4, 14);
    expect(issuerYieldFor(s, 8, "city")).toBe(m.curveBp[7]);
    expect(issuerYieldFor(s, 8, "player", "BB")).toBe(m.curveBp[7]! + 400 + 50);
    expect(issuerYieldFor(s, 8, "corporate", "D")).toBeNull();
    expect(latestMoneySupply(s)).toEqual(m.moneySupply[0]);
    expect(marketCurveExact(m).map((x) => roundHalfEven(x))).toEqual(m.curveBp);
  });

  it("has no docket items and adds nothing to net worth", () => {
    expect(macroModule.availableActions!(s, "s0")).toEqual([]);
    expect(macroModule.netWorthContribution!(s, "s0")).toBe(0);
    expect(ENG.netWorth(s, "s0")).toBe(s.ledger.cash["s0"]);
  });
});

describe("macro module: internal actions", () => {
  const s0 = ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 11 });

  it("players cannot submit macro actions directly", () => {
    for (const type of ["macro/shiftBase", "macro/adjustAdvance", "macro/scheduleSurprise"]) {
      try {
        ENG.apply(s0, { type, deltaBp: 100, source: "x" } as unknown as Action);
        expect.unreachable();
      } catch (e) {
        expect((e as EngineError).code).toBe("ILLEGAL_ACTION");
      }
    }
  });

  it("Memo 1: +1 point now, outside the cap; repriced immediately; no money moves", () => {
    const r = ENG.apply(s0, relayAction({ type: "macro/shiftBase", deltaBp: 100, source: "memo:1" }));
    const m = macro(r.state);
    expect(m.baseBp).toBe(500);
    expect(m.observations).toEqual([{ kind: "shift", deltaBp: 100 }]);
    expect(m.history.at(-1)).toEqual({ quarter: 1, phase: "expansion", baseBp: 500, moveBp: 100, cause: "memo" });
    expect(m.curveBp[0]).toBeGreaterThan(macro(s0).curveBp[0]!);
    expect(r.state.ledger.cash).toEqual(s0.ledger.cash);
    expect(r.events.some((e) => e.type === "macro/baseRateSet" && e.cause === "memo" && e.toBp === 500)).toBe(true);
    expect(checkInvariants(r.state)).toEqual([]);
  });

  it("shifts clamp to 0..2000", () => {
    let s = s0;
    for (let i = 0; i < 3; i++) s = ENG.apply(s, relayAction({ type: "macro/shiftBase", deltaBp: 2000, source: "t" })).state;
    expect(macro(s).baseBp).toBe(2000);
    expect(macro(s).observations).toEqual([{ kind: "shift", deltaBp: 1600 }]); // no-ops are not logged
    s = ENG.apply(s, relayAction({ type: "macro/shiftBase", deltaBp: -2000, source: "t" })).state;
    s = ENG.apply(s, relayAction({ type: "macro/shiftBase", deltaBp: -100, source: "t" })).state;
    expect(macro(s).baseBp).toBe(0);
  });

  it("rejects bad arguments and leaves the state untouched", () => {
    const before = stateHash(s0);
    const bad: Record<string, unknown>[] = [
      { type: "macro/shiftBase", deltaBp: 30, source: "t" },
      { type: "macro/shiftBase", deltaBp: 0, source: "t" },
      { type: "macro/shiftBase", deltaBp: 2025, source: "t" },
      { type: "macro/shiftBase", deltaBp: 100, source: "" },
      { type: "macro/shiftBase", deltaBp: 100.5, source: "t" },
      { type: "macro/scheduleSurprise", deltaBp: 10, source: "t" },
      { type: "macro/adjustAdvance", deltaBp: 0, source: "t" },
      { type: "macro/adjustAdvance", deltaBp: 1.5, source: "t" },
      { type: "macro/adjustAdvance", deltaBp: 10001, source: "t" },
      { type: "macro/adjustAdvance", deltaBp: 1500 },
      { type: "macro/nonsense", deltaBp: 1 },
    ];
    for (const inner of bad) {
      try {
        ENG.apply(s0, relayAction(inner));
        expect.unreachable(JSON.stringify(inner));
      } catch (e) {
        expect(["INVALID_ARGUMENT", "UNKNOWN_ACTION"]).toContain((e as EngineError).code);
      }
    }
    expect(stateHash(s0)).toBe(before);
  });

  it("a phase never advances in its first quarter, even with a certain advance", () => {
    let s = ENG.apply(s0, relayAction({ type: "macro/adjustAdvance", deltaBp: 6500, source: "memo:14" })).state;
    expect(macro(s).advanceModBp).toBe(6500);
    s = playToQuarter(s, 2);
    expect([macro(s).phase, macro(s).ageInPhase, macro(s).baseBp, macro(s).advanceModBp]).toEqual(["expansion", 2, 400, 0]);
  });

  it("Cycle Advisory +65%: certain advance at age 2; −35%: certain hold", () => {
    const q2 = playToQuarter(s0, 2);
    const up = playToQuarter(ENG.apply(q2, relayAction({ type: "macro/adjustAdvance", deltaBp: 6500, source: "memo:14" })).state, 3);
    expect([macro(up).phase, macro(up).ageInPhase, macro(up).baseBp]).toEqual(["boom", 1, 450]);
    const hold = playToQuarter(ENG.apply(q2, relayAction({ type: "macro/adjustAdvance", deltaBp: -3500, source: "memo:14" })).state, 3);
    expect([macro(hold).phase, macro(hold).ageInPhase, macro(hold).baseBp]).toEqual(["expansion", 3, 400]);
  });

  it("the advisory is private: it does not change the market curve", () => {
    const s = ENG.apply(s0, relayAction({ type: "macro/adjustAdvance", deltaBp: 1500, source: "memo:14", seat: "s0" }));
    expect(macro(s.state).curveBp).toEqual(macro(s0).curveBp);
    expect(s.events.find((e) => e.type === "macro/advanceAdjusted")).toMatchObject({ seat: "s0", deltaBp: 1500 });
  });

  it("Market Tip 10: a scheduled surprise lands on top of the rule at the next tick", () => {
    let s = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "tip:10" })).state;
    expect(macro(s).pendingSurpriseBp).toBe(100);
    expect(macro(s).curveBp).toEqual(macro(s0).curveBp); // not priced in advance
    const ev: GameEvent[] = [];
    s = playToQuarter(s, 2, ev);
    const m = macro(s);
    expect(m.baseBp).toBe(500); // rule holds at 400 in Expansion, +100
    expect(m.pendingSurpriseBp).toBe(0);
    expect(m.observations.at(-1)).toEqual({ kind: "tick", ruleBaseBp: 400, surpriseBp: 100, spreadMultMilli: 1000 });
    expect(ev.find((e) => e.type === "macro/baseRateSet")).toMatchObject({ fromBp: 400, toBp: 500, surpriseBp: 100, cause: "exchequer", quarter: 2 });
    expect(m.minutes).toContain("raised to 5.00%");
  });
});

describe("macro module: quarter ticks over a long game", () => {
  const ev: GameEvent[] = [];
  // No time limit: play 40 full quarters (Q1..Q40) and stop at the start of Q41.
  const s = playToQuarter(ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 2024 }), 41, ev);
  const m = macro(s);

  it("ran one exchequer decision per quarter and recorded money supply each quarter", () => {
    expect(s.status).toBe("playing");
    expect(s.clock.quarter).toBe(41);
    expect(m.history.filter((h) => h.cause === "exchequer")).toHaveLength(40); // one per quarter end, the last one setting Q41's rate
    expect(m.history).toHaveLength(41);
    expect(m.moneySupply.map((x) => x.quarter)).toEqual(Array.from({ length: 41 }, (_, i) => i));
  });

  it("every decision obeys the rule: ≤ 50bp toward the new phase's target, on grid, in bounds", () => {
    for (let i = 1; i < m.history.length; i++) {
      const a = m.history[i - 1]!;
      const b = m.history[i]!;
      expect(b.baseBp % 25).toBe(0);
      expect(b.baseBp).toBeGreaterThanOrEqual(0);
      expect(b.baseBp).toBeLessThanOrEqual(2000);
      expect(Math.abs(b.moveBp)).toBeLessThanOrEqual(50);
      const t = PHASE_PARAMS[b.phase].targetBp;
      expect(Math.abs(t - b.baseBp)).toBeLessThanOrEqual(Math.abs(t - a.baseBp));
      expect(b.phase === a.phase || b.phase === nextPhaseOf(a.phase)).toBe(true);
    }
  });

  it("every phase lasts at least 2 quarters", () => {
    const runs: number[] = [];
    let len = 1;
    for (let i = 1; i < m.history.length; i++) {
      if (m.history[i]!.phase === m.history[i - 1]!.phase) len++;
      else {
        runs.push(len);
        len = 1;
      }
    }
    expect(runs.length).toBeGreaterThan(3); // the cycle actually moves in 40 quarters
    expect(Math.min(...runs)).toBeGreaterThanOrEqual(2);
  });

  it("money-supply entries match the ledger at each quarter end", () => {
    const ended = ev.filter((e): e is Extract<GameEvent, { type: "core/quarterEnded" }> => e.type === "core/quarterEnded");
    expect(ended).toHaveLength(40);
    ended.forEach((e) => expect(m.moneySupply[e.quarter]!.supplyCents).toBe(e.moneySupply));
    for (let i = 1; i < m.moneySupply.length; i++) {
      const x = m.moneySupply[i]!;
      expect(x.changeCents).toBe(x.supplyCents - m.moneySupply[i - 1]!.supplyCents);
      expect(x.supplyCents).toBe(-(x.exchequerCents + x.economyCents + x.harbourmasterCents));
      expect(Number.isSafeInteger(x.growthBp)).toBe(true);
    }
    // only stipends create money in this reduced engine, so M grows
    expect(m.moneySupply.at(-1)!.supplyCents).toBeGreaterThan(m.moneySupply[0]!.supplyCents);
  });

  it("the curve always equals the rounded exact market curve, and E[b_1] is the market's one-step forecast", () => {
    expect(m.curveBp).toEqual(marketCurveExact(m).map((x) => roundHalfEven(x)));
    expect(m.expectedPathBp).toEqual(marketExpectedPath(m).map((x) => roundHalfEven(x)));
    expect(ev.filter((e) => e.type === "macro/minutes")).toHaveLength(40);
    expect(ev.filter((e) => e.type === "macro/curveUpdated")).toHaveLength(40);
  });

  it("phase changes are reported only by the (hidden) phaseChanged event", () => {
    const changes = ev.filter((e) => e.type === "macro/phaseChanged").length;
    const runs = m.history.filter((h, i) => i > 0 && h.phase !== m.history[i - 1]!.phase).length;
    expect(changes).toBe(runs);
  });
});

describe("macro module: the tick is the published chain", () => {
  /** Run the macro tick on a hand-built state with a minimal context. */
  function tickFrom(seed: number, m: Partial<MacroState>): MacroState {
    const s = deepClone(ENG.newGame({ rulesVersion: 2, seatCount: 2, seed }));
    Object.assign(s.modules.macro, m);
    const ctx = {
      rng: (name: string) => {
        if (!s.rng[name]) s.rng[name] = { s: [seed >>> 0, 0x9e3779b9, 0x85ebca6b, 7], spare: null };
        return s.rng[name]!;
      },
      emit: () => {},
    } as unknown as ModuleContext;
    macroModule.onQuarterEnd!(s, "macro", ctx);
    return s.modules.macro;
  }

  it("empirical advance rate ≈ 35% and mean next rate ≈ E[b_1] (Expansion, 3+, 4.00%)", () => {
    const n = 3000;
    let adv = 0;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const m = tickFrom(i * 2654435761, { phase: "expansion", ageInPhase: 3, baseBp: 400 });
      if (m.phase === "boom") adv++;
      sum += m.baseBp;
    }
    expect(adv / n).toBeGreaterThan(0.32);
    expect(adv / n).toBeLessThan(0.38);
    expect(sum / n).toBeGreaterThan(417.5 - 3);
    expect(sum / n).toBeLessThan(417.5 + 3);
  });

  it("Memo ±15% shifts the empirical rate to ≈ 50% / 20%", () => {
    const rate = (mod: number) => {
      let adv = 0;
      for (let i = 0; i < 2000; i++) if (tickFrom(i * 40503 + 1, { phase: "boom", ageInPhase: 2, baseBp: 500, advanceModBp: mod }).phase === "overheating") adv++;
      return adv / 2000;
    };
    expect(Math.abs(rate(1500) - 0.5)).toBeLessThan(0.04);
    expect(Math.abs(rate(-1500) - 0.2)).toBeLessThan(0.04);
  });
});

describe("macro module: fuzz", () => {
  const op = fc.oneof(
    fc.record({ k: fc.constant("step" as const), n: fc.integer({ min: 1, max: 40 }) }),
    fc.record({ k: fc.constant("shiftBase" as const), d: fc.constantFrom(-2000, -100, -25, 25, 100, 500) }),
    fc.record({ k: fc.constant("adjustAdvance" as const), d: fc.constantFrom(-1500, 1500, -10000, 10000) }),
    fc.record({ k: fc.constant("scheduleSurprise" as const), d: fc.constantFrom(-100, 100, 25, -1000) }),
  );

  it("random memo/tip/turn sequences keep every invariant and replay identically", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.integer({ min: 2, max: 8 }), fc.array(op, { maxLength: 25 }), (seed, seats, ops) => {
        let s = ENG.newGame({ rulesVersion: 2, seatCount: seats, seed });
        const actions: Action[] = [];
        for (const o of ops) {
          if (s.status !== "playing") break;
          if (o.k === "step") {
            for (let i = 0; i < o.n && s.status === "playing"; i++) {
              const legal = ENG.legalActions(s, s.turn.active);
              const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
              actions.push(a);
              s = ENG.apply(s, a).state;
            }
          } else {
            const a = relayAction({ type: `macro/${o.k}`, deltaBp: o.d, source: "fuzz" });
            const cashBefore = JSON.stringify(s.ledger.cash);
            s = ENG.apply(s, a).state;
            actions.push(a);
            expect(JSON.stringify(s.ledger.cash)).toBe(cashBefore); // macro never moves money
          }
          expect(checkInvariants(s)).toEqual([]);
          const m = macro(s);
          expect(m.baseBp % 25).toBe(0);
          expect(m.baseBp).toBeGreaterThanOrEqual(0);
          expect(m.baseBp).toBeLessThanOrEqual(2000);
          expect(m.ageInPhase).toBeGreaterThanOrEqual(1);
          expect(Math.abs(m.advanceModBp)).toBeLessThanOrEqual(10000);
          expect(Math.abs(m.pendingSurpriseBp)).toBeLessThanOrEqual(2000);
          expect(m.curveBp).toHaveLength(16);
          expect(m.baseRateBp).toBe(m.baseBp);
          expect(m.creditSpreadMultMilli).toBe(PHASE_PARAMS[m.phase].creditSpreadMilli);
          expect(m.tradeFactorMilli).toBe(PHASE_PARAMS[m.phase].tradeFactorMilli);
          for (const y of [...m.curveBp, ...m.expectedPathBp]) {
            expect(Number.isSafeInteger(y)).toBe(true);
            expect(y).toBeGreaterThanOrEqual(0);
            expect(y).toBeLessThanOrEqual(2075);
          }
        }
        expect(JSON.parse(JSON.stringify(s))).toEqual(s);
        expect(stateHash(ENG.replay({ rulesVersion: 2, seatCount: seats, seed }, actions))).toBe(stateHash(s));
      }),
      { numRuns: 25 },
    );
  });

  it("different seeds give different cycles", () => {
    const hist = (seed: number) => JSON.stringify(macro(playToQuarter(ENG.newGame({ rulesVersion: 2, seatCount: 2, seed }), 41)).history);
    const hs = new Set([1, 2, 3, 4, 5].map(hist));
    expect(hs.size).toBeGreaterThan(1);
  });
});
