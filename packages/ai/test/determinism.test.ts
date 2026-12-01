/**
 * AI determinism: a decision is a pure function of (state, seat, brain, memo);
 * the same seed gives the same game; AI-played games replay from their action
 * log; the AI never mutates state or advances an engine RNG stream; and it
 * never reads hidden information (the true cycle phase, the pre-drawn market
 * noise).
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MODULES, createEngine, deepClone, makeConfig, stateHash, type GameState, type SeatId } from "@lien/engine";
import { openingPoint } from "@lien/engine/src/modules/macro";
import {
  DIFFICULTIES,
  LEVERAGE_POLICY_IDS,
  RIVALS,
  RIVAL_IDS,
  createAiDriver,
  decide,
  leveragePolicy,
  makeBrain,
  newMemo,
  playOut,
  rivalBrain,
  type Brain,
} from "../src/index";

const engine = createEngine(MODULES);

/** Rival seats under `rulesVersion` (2, the edition these tests were written for, unless given). */
function rivalsConfig(seed: number, n = 6, rulesVersion = 2) {
  const ids = Array.from({ length: n }, (_, i) => RIVAL_IDS[(i + seed) % RIVAL_IDS.length]!);
  return {
    cfg: makeConfig({ seed, seatCount: n, rulesVersion, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) }),
    brains: Object.fromEntries(ids.map((id, i) => [`s${i}`, rivalBrain(id, (["easy", "normal", "hard", "master"] as const)[i % 4])])) as Record<SeatId, Brain>,
  };
}

/** Play `steps` AI actions and keep a sample of intermediate states. */
function sampleStates(seed: number, steps: number, every: number, rulesVersion = 2): { states: GameState[]; brains: Record<SeatId, Brain> } {
  const { cfg, brains } = rivalsConfig(seed, 6, rulesVersion);
  const driver = createAiDriver(engine, brains);
  let s = engine.newGame(cfg);
  const states: GameState[] = [s];
  for (let i = 0; i < steps && s.status === "playing"; i++) {
    const r = driver.step(s)!;
    s = r.state;
    if (i % every === 0) states.push(s);
  }
  return { states, brains };
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object" && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

/** Who decides in a state: the pending seat with an answer, else the active seat. */
function deciders(s: GameState): SeatId[] {
  return s.pending.length ? [...s.pending[0]!.seats] : [s.turn.active];
}

describe("AI decisions are deterministic given a seed", () => {
  const { states, brains } = sampleStates(4242, 900, 15);

  it("decide() is pure: the same inputs give the same decision, and the state is never mutated", () => {
    expect(states.length).toBeGreaterThan(20);
    for (const s of states) {
      const before = stateHash(s);
      const frozen = deepFreeze(deepClone(s));
      for (const seat of deciders(s)) {
        const brain = brains[seat]!;
        const a = decide(engine, frozen, seat, brain, newMemo(s.turn.turnNumber));
        const b = decide(engine, deepClone(s), seat, brain, newMemo(s.turn.turnNumber));
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }
      // Nothing advanced: not the "ai" stream, not any other.
      expect(stateHash(s)).toBe(before);
    }
  }, 120_000);

  it("every personality and difficulty decides identically on repeat (property test over sampled states)", () => {
    const personalities = [...RIVAL_IDS.map((id) => RIVALS[id]), ...LEVERAGE_POLICY_IDS.map(leveragePolicy)];
    fc.assert(
      fc.property(fc.integer({ min: 0, max: states.length - 1 }), fc.integer({ min: 0, max: personalities.length - 1 }), fc.constantFrom(...(Object.keys(DIFFICULTIES) as Array<keyof typeof DIFFICULTIES>)), (si, pi, d) => {
        const s = states[si]!;
        const brain: Brain = { personality: personalities[pi]!, difficulty: DIFFICULTIES[d] };
        for (const seat of deciders(s)) {
          const x = decide(engine, s, seat, brain, newMemo(s.turn.turnNumber));
          const y = decide(engine, s, seat, brain, newMemo(s.turn.turnNumber));
          expect(JSON.stringify(x?.action ?? null)).toBe(JSON.stringify(y?.action ?? null));
        }
      }),
      { numRuns: 60, seed: 7 },
    );
  }, 120_000);

  it("the same seed plays the same game; the action log replays to the identical state", () => {
    const { cfg, brains } = rivalsConfig(99, 4);
    const a = playOut(engine, engine.newGame(cfg), brains);
    const b = playOut(engine, engine.newGame(cfg), brains);
    expect(a.state.status).toBe("over");
    expect(b.actions).toEqual(a.actions);
    expect(stateHash(b.state)).toBe(stateHash(a.state));
    const replayed = engine.replay(cfg, a.actions);
    expect(stateHash(replayed)).toBe(stateHash(a.state));
  }, 120_000);

  it("different seeds give different games", () => {
    const x = rivalsConfig(1, 4);
    const y = rivalsConfig(2, 4);
    const a = playOut(engine, engine.newGame(x.cfg), x.brains, { maxActions: 300 });
    const b = playOut(engine, engine.newGame(y.cfg), y.brains, { maxActions: 300 });
    expect(stateHash(a.state)).not.toBe(stateHash(b.state));
  }, 60_000);

  it("leverage-test policies at master difficulty replay identically", () => {
    const pols = LEVERAGE_POLICY_IDS.slice(0, 4);
    const cfg = makeConfig({ seed: 31337, seatCount: 4, seats: pols.map(() => ({ kind: "ai" as const })) });
    const brains = Object.fromEntries(pols.map((id, i) => [`s${i}`, makeBrain(leveragePolicy(id))])) as Record<SeatId, Brain>;
    const a = playOut(engine, engine.newGame(cfg), brains);
    const b = playOut(engine, engine.newGame(cfg), brains);
    expect(b.actions).toEqual(a.actions);
    expect(stateHash(engine.replay(cfg, a.actions))).toBe(stateHash(a.state));
  }, 120_000);
});

describe("the AI never cheats", () => {
  const { states, brains } = sampleStates(777, 700, 20);

  it("does not read the hidden cycle phase (swapping Expansion ↔ Overheating, which share a public spread multiplier, changes nothing)", () => {
    let compared = 0;
    for (const s of states) {
      const ph = s.modules.macro.phase;
      if (ph !== "expansion" && ph !== "overheating") continue;
      const t = deepClone(s);
      t.modules.macro.phase = ph === "expansion" ? "overheating" : "expansion";
      t.modules.macro.ageInPhase = s.modules.macro.ageInPhase + 3;
      for (const seat of deciders(s)) {
        const a = decide(engine, s, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        const b = decide(engine, t, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        expect(JSON.stringify(b?.action ?? null)).toBe(JSON.stringify(a?.action ?? null));
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(5);
  }, 120_000);

  it("does not read the pre-drawn market noise (a Speculator's private signal)", () => {
    for (const s of states.slice(0, 20)) {
      const t = deepClone(s);
      for (const c of Object.values(t.modules.bourse.companies)) c.nextNoiseE9 = -c.nextNoiseE9 + 123_456_789;
      for (const seat of deciders(s)) {
        const a = decide(engine, s, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        const b = decide(engine, t, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        expect(JSON.stringify(b?.action ?? null)).toBe(JSON.stringify(a?.action ?? null));
      }
    }
  }, 120_000);
});

describe("the AI never cheats (edition 3)", () => {
  // a seed whose announced opening phase is Expansion, so the swap below has states to work on
  let seed = 700;
  while (openingPoint({ seed, rulesVersion: 3 }).phase !== "expansion") seed += 1;
  const { states, brains } = sampleStates(seed, 700, 20, 3);

  it("does not read the hidden cycle phase (Expansion ↔ Overheating)", () => {
    expect(states[0]!.config.rulesVersion).toBe(3);
    let compared = 0;
    for (const s of states) {
      const ph = s.modules.macro.phase;
      if (ph !== "expansion" && ph !== "overheating") continue;
      const t = deepClone(s);
      t.modules.macro.phase = ph === "expansion" ? "overheating" : "expansion";
      t.modules.macro.ageInPhase = s.modules.macro.ageInPhase + 3;
      for (const seat of deciders(s)) {
        const a = decide(engine, s, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        const b = decide(engine, t, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        expect(JSON.stringify(b?.action ?? null)).toBe(JSON.stringify(a?.action ?? null));
        compared += 1;
      }
    }
    expect(compared).toBeGreaterThan(5);
  }, 120_000);

  it("does not read the pre-drawn market noise", () => {
    for (const s of states.slice(0, 20)) {
      const t = deepClone(s);
      for (const c of Object.values(t.modules.bourse.companies)) c.nextNoiseE9 = -c.nextNoiseE9 + 123_456_789;
      for (const seat of deciders(s)) {
        const a = decide(engine, s, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        const b = decide(engine, t, seat, brains[seat]!, newMemo(s.turn.turnNumber));
        expect(JSON.stringify(b?.action ?? null)).toBe(JSON.stringify(a?.action ?? null));
      }
    }
  }, 120_000);
});
