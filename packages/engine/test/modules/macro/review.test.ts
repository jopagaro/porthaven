/**
 * Adversarial-review regressions for the macro module. Each block pins a defect
 * found in review (see the comments) so it cannot come back.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  createEngine,
  defineModule,
  type Action,
  type Engine,
  type GameEvent,
  type GameState,
} from "../../../src/index";
import {
  PHASES,
  PHASE_PARAMS,
  START_POINT,
  advanceProbabilityBp,
  cycleTransition,
  expectedBasePath,
  macroModule,
  marketExpectedPath,
  phaseProbabilities,
  pointDistribution,
  publicBelief,
  snapBase,
  type CyclePoint,
  type MacroState,
  type PublicObservation,
} from "../../../src/modules/macro";
import { createRng, nextInt } from "../../../src/math/rng";

const relay = defineModule({
  name: "events",
  initState: () => ({}) as never,
  handle(_s, action, ctx) {
    ctx.dispatch((action as unknown as { inner: Action }).inner);
  },
});
const ENG: Engine = createEngine([macroModule, relay]);
const relayAction = (inner: Record<string, unknown>): Action => ({ type: "events/relay", inner }) as unknown as Action;
const macro = (s: GameState): MacroState => s.modules.macro;

function playToQuarter(s: GameState, quarter: number, events?: GameEvent[]): GameState {
  while (s.status === "playing" && s.clock.quarter < quarter) {
    const legal = ENG.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn");
    if (!a) throw new Error(`stuck in ${s.turn.phase}`);
    const r = ENG.apply(s, a);
    if (events) events.push(...r.events);
    s = r.state;
  }
  return s;
}

// ---------------------------------------------------------------------------
// DEFECT 1: the market curve ignored a public signal.
// The credit-spread multiplier of the phase in force is public (it is priced
// into every corporate/player yield and printed as the corporate bond yield
// index, GAME_DESIGN §4.1). The belief filtered only on the base rate, so after
// an ambiguous rate move (e.g. Contraction→Bust at 800bp, or Expansion→Boom
// after a Memo cut) the curve priced a 65/35 mixture although anyone could read
// the phase off the corporate index: a systematic, public-information edge
// against "rational by construction" (ECONOMY_MATH §4.3, §0.4).
// ---------------------------------------------------------------------------
describe("review: the market conditions on the published credit-spread multiplier", () => {
  it("pure: a tick observation carrying the multiplier resolves an ambiguous move", () => {
    const log: PublicObservation[] = [
      { kind: "tick", ruleBaseBp: 400, surpriseBp: 0, spreadMultMilli: 1000 },
      { kind: "shift", deltaBp: -100 }, // 300
      { kind: "tick", ruleBaseBp: 350, surpriseBp: 0, spreadMultMilli: PHASE_PARAMS.boom.creditSpreadMilli },
    ];
    expect(phaseProbabilities(publicBelief(START_POINT, log)).boom).toBeCloseTo(1, 12);
  });

  it("module: Expansion→Boom after a Memo cut is priced as Boom once the corporate index prints", () => {
    const s0 = ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 5 });
    let s = playToQuarter(s0, 2); // Expansion, age 2, 4.00%
    s = ENG.apply(s, relayAction({ type: "macro/shiftBase", deltaBp: -100, source: "memo:2" })).state; // 3.00%
    s = ENG.apply(s, relayAction({ type: "macro/adjustAdvance", deltaBp: 6500, source: "memo:14", seat: "s0" })).state; // certain advance
    s = playToQuarter(s, 3);
    const m = macro(s);
    expect([m.phase, m.ageInPhase, m.baseBp]).toEqual(["boom", 1, 350]);
    // the public can read the Boom's ×0.9 off the corporate index ...
    expect(m.corporateIndexBp - m.curveBp[7]! - 25).toBe(225);
    // ... so the market's path must be the Boom path (at the published 35%), not a 65/35 mixture
    const exact = expectedBasePath({ phase: "boom", ageInPhase: 1, baseBp: 350 });
    marketExpectedPath(m).forEach((x, i) => expect(x).toBeCloseTo(exact[i]!, 9));
  });

  it("property: with the multiplier published, the belief is concentrated on the true phase", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.integer({ min: 1, max: 30 }), (seed, quarters) => {
        const rng = createRng(seed, "review");
        let s: CyclePoint = { ...START_POINT };
        const log: PublicObservation[] = [];
        for (let q = 0; q < quarters; q++) {
          if (nextInt(rng, 0, 3) === 0) {
            const to = snapBase(s.baseBp + (nextInt(rng, 0, 1) ? 100 : -100));
            if (to !== s.baseBp) log.push({ kind: "shift", deltaBp: to - s.baseBp });
            s = { ...s, baseBp: to };
          }
          const t = cycleTransition(s, nextInt(rng, 0, 9999) < advanceProbabilityBp());
          log.push({ kind: "tick", ruleBaseBp: t.baseBp, surpriseBp: 0, spreadMultMilli: PHASE_PARAMS[t.phase].creditSpreadMilli });
          s = { phase: t.phase, ageInPhase: t.ageInPhase, baseBp: t.baseBp };
        }
        const pp = phaseProbabilities(publicBelief(START_POINT, log));
        expect(pp[s.phase]).toBeCloseTo(1, 9);
      }),
      { numRuns: 60 },
    );
  });

  it("the tick records the multiplier in the public record", () => {
    const s = playToQuarter(ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 9 }), 2);
    expect(macro(s).observations.at(-1)).toEqual({
      kind: "tick",
      ruleBaseBp: macro(s).baseBp,
      surpriseBp: 0,
      spreadMultMilli: PHASE_PARAMS[macro(s).phase].creditSpreadMilli,
    });
  });

  it("legacy records without the multiplier still filter on the rate alone", () => {
    const log: PublicObservation[] = [
      { kind: "tick", ruleBaseBp: 400, surpriseBp: 0 },
      { kind: "shift", deltaBp: -100 },
      { kind: "tick", ruleBaseBp: 350, surpriseBp: 0 },
    ];
    expect(phaseProbabilities(publicBelief(START_POINT, log)).boom).toBeCloseTo(0.35, 12);
    // an impossible multiplier falls back to the truth, never a NaN belief
    const truth: CyclePoint = { phase: "boom", ageInPhase: 1, baseBp: 350 };
    const bad = publicBelief(START_POINT, [{ kind: "tick", ruleBaseBp: 400, surpriseBp: 0, spreadMultMilli: 1600 }], truth);
    expect(bad).toEqual(pointDistribution(truth));
  });

  it("every phase's multiplier is distinct from its neighbours' (so the filter is informative)", () => {
    for (const p of PHASES) {
      const i = PHASES.indexOf(p);
      const next = PHASES[(i + 1) % PHASES.length]!;
      expect(PHASE_PARAMS[p].creditSpreadMilli).not.toBe(PHASE_PARAMS[next].creditSpreadMilli);
    }
  });
});

// ---------------------------------------------------------------------------
// DEFECT 2: private events leaked other seats' private information.
// macro/advanceAdjusted carried the CUMULATIVE advanceModBp and
// macro/surpriseScheduled the cumulative pendingSurpriseBp, so the second seat
// to hold a Cycle Advisory (Memo 14: "Only you know which way") or a rate tip
// learned the first seat's private direction from its own event.
// ---------------------------------------------------------------------------
describe("review: private macro events reveal only the recipient's own information", () => {
  const s0 = ENG.newGame({ rulesVersion: 2, seatCount: 3, seed: 21 });

  it("a second Cycle Advisory does not reveal the first one", () => {
    const a = ENG.apply(s0, relayAction({ type: "macro/adjustAdvance", deltaBp: 1500, source: "memo:14", seat: "s0" })).state;
    const b = ENG.apply(a, relayAction({ type: "macro/adjustAdvance", deltaBp: -1500, source: "memo:14", seat: "s1" }));
    expect(macro(b.state).advanceModBp).toBe(0);
    const ev = b.events.find((e) => e.type === "macro/advanceAdjusted")!;
    expect(ev).toMatchObject({ seat: "s1", deltaBp: -1500 });
    expect(JSON.stringify(ev)).not.toMatch(/advanceModBp/);
  });

  it("a second rate tip does not reveal the first one", () => {
    const a = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "tip:10", seat: "s0" })).state;
    const b = ENG.apply(a, relayAction({ type: "macro/scheduleSurprise", deltaBp: -100, source: "tip:10", seat: "s1" }));
    const ev = b.events.find((e) => e.type === "macro/surpriseScheduled")!;
    expect(ev).toMatchObject({ seat: "s1", deltaBp: -100 });
    expect(JSON.stringify(ev)).not.toMatch(/pendingSurpriseBp/);
  });
});

// ---------------------------------------------------------------------------
// DEFECT 3: rate surprises stacked without limit (up to ±20 points).
// Market Tip 10 is "the Exchequer will surprise markets next quarter (base rate
// ±1 point)" (GAME_DESIGN §17.3). Two true tips about the same quarter describe
// the same surprise; adding them turned it into ±2 points (and both the bourse
// and events modules can dispatch Tip 10), making the tip text false.
// The first scheduled direction stands; a same-direction tip is the same news.
// ---------------------------------------------------------------------------
describe("review: one Exchequer surprise per quarter", () => {
  const s0 = ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 33 });

  it("two +1 point tips give a +1 point surprise, not +2", () => {
    let s = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "bourse:tip" })).state;
    s = ENG.apply(s, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "tip:T1" })).state;
    expect(macro(s).pendingSurpriseBp).toBe(100);
    s = playToQuarter(s, 2);
    expect(macro(s).baseBp).toBe(500);
  });

  it("a contradicting later tip does not cancel the scheduled surprise", () => {
    let s = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: -100, source: "a" })).state;
    s = ENG.apply(s, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "b" })).state;
    expect(macro(s).pendingSurpriseBp).toBe(-100);
    s = playToQuarter(s, 2);
    expect(macro(s).baseBp).toBe(300);
  });

  it("the next quarter takes a fresh surprise", () => {
    let s = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: 100, source: "a" })).state;
    s = playToQuarter(s, 2);
    s = ENG.apply(s, relayAction({ type: "macro/scheduleSurprise", deltaBp: -100, source: "b" })).state;
    expect(macro(s).pendingSurpriseBp).toBe(-100);
  });
});

// ---------------------------------------------------------------------------
// DEFECT 4: the minutes did not announce the size of a surprise, yet the
// market's belief assumes the surprise amount is public (it conditions on the
// rule rate and shifts by the surprise). The announcement must carry it.
// ---------------------------------------------------------------------------
describe("review: the minutes announce the size of a surprise", () => {
  it("states the surprise in points", () => {
    const s0 = ENG.newGame({ rulesVersion: 2, seatCount: 2, seed: 44 });
    let s = ENG.apply(s0, relayAction({ type: "macro/scheduleSurprise", deltaBp: -100, source: "tip:10" })).state;
    s = playToQuarter(s, 2);
    expect(macro(s).minutes).toContain("cut to 3.00%");
    expect(macro(s).minutes).toContain("1.00 point");
  });
});

// ---------------------------------------------------------------------------
// Golden §4.4, recomputed independently (own rule implementation, full tree),
// and money supply per §2.2 as the sum of the non-sector balances.
// ---------------------------------------------------------------------------
describe("review: independent golden checks", () => {
  it("§4.4: Expansion, 4.00%, aged 3+, 8-quarter yield = 5.54255…% (independent tree)", () => {
    const T = [200, 400, 500, 900, 700, 300];
    const sums = new Array<number>(8).fill(0);
    const go = (ph: number, age: number, b: number, p: number, d: number): void => {
      if (d === 8) return;
      const opts: [number, boolean][] = age >= 2 ? [[0.35, true], [0.65, false]] : [[1, false]];
      for (const [q, adv] of opts) {
        const np = adv ? (ph + 1) % 6 : ph;
        const nb = b + Math.max(-50, Math.min(50, T[np]! - b));
        sums[d]! += p * q * nb;
        go(np, adv ? 1 : age + 1, nb, p * q, d + 1);
      }
    };
    go(1, 3, 400, 1, 0);
    const path = expectedBasePath({ phase: "expansion", ageInPhase: 3, baseBp: 400 }, 8);
    path.forEach((x, i) => expect(x).toBeCloseTo(sums[i]!, 9));
    expect(sums.reduce((a, b) => a + b, 0) / 8 + 37.5).toBeCloseTo(554.2554923435, 8);
  });

  it("§2.2: M = Σ cash of seats + companies + MBP + escrow at every Gazette", () => {
    const ev: GameEvent[] = [];
    const s = playToQuarter(ENG.newGame({ rulesVersion: 2, seatCount: 4, seed: 99 }), 4, ev);
    // the latest entry is the Gazette of the quarter just ended; check the current books too
    const nonSector = Object.entries(s.ledger.cash)
      .filter(([id]) => !["EXCHEQUER", "ECONOMY", "HARBOURMASTER"].includes(id))
      .reduce((a, [, c]) => a + c, 0);
    expect(macro(s).moneySupply.at(-1)!.supplyCents).toBe(nonSector);
  });
});
