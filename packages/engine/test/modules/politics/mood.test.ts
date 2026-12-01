/**
 * Rules edition 3 (docs/MAYORALTY.md §4.1): mood. A tenth of the way back to 60 at each
 * quarter-end; Gouging −1 and Benevolent +1 a chartered ward; Hard Times by the business cycle; a
 * tenants' strike that runs to its end costs the charter holder −3 with every Populist; a riot no
 * longer feeds itself. Edition 2 keeps none of these.
 */
import { describe, expect, it } from "vitest";
import { makeConfig, type GameEvent, type GameState } from "../../../src/index";
import { CITY_TEMPER, hardTimes, hardTimesTerm, moodPull, temperTerm } from "../../../src/modules/politics";
import { PHASES, phaseParams, type MacroPhase } from "../../../src/modules/macro/params";
import { moodStep } from "../../../src/modules/politics/crises";
import { updateCrime } from "../../../src/modules/events/logic";
import { act, pEngine, toDesk, withCtx } from "./helpers";
import { game3, toNextQuarterE } from "./mayoralty-helpers";
import { bonusOf, charter, fullGame, moodReasons, withModCtx } from "./edition3-politics-helpers";

/** A macro double: the hidden phase and the credit-spread multiplier it publishes (as the macro module does). */
function setPhase(s: GameState, phase: string, spread = phaseParams(phase as MacroPhase).creditSpreadMilli): GameState {
  (s.modules as unknown as Record<string, unknown>).macro = { phase, creditSpreadMultMilli: spread };
  return s;
}

describe("the pull back to 60", () => {
  it("a twentieth of the way, rounded half away from zero", () => {
    expect(moodPull(60)).toBe(0);
    expect(moodPull(65)).toBe(0);
    expect(moodPull(70)).toBe(-1);
    expect(moodPull(50)).toBe(1);
    expect(moodPull(55)).toBe(0);
    expect(moodPull(80)).toBe(-1);
    expect(moodPull(30)).toBe(2);
    expect(moodPull(0)).toBe(3);
    expect(moodPull(100)).toBe(-2);
  });

  it("applies at every quarter-end under edition 3 only", () => {
    let s3 = toDesk(game3({ seed: 14 }), "s1");
    s3.modules.politics.mood = 80;
    const ev3: GameEvent[] = [];
    s3 = toNextQuarterE(s3, ev3);
    expect(moodReasons(ev3)).toContain(CITY_TEMPER);
    expect(s3.modules.politics.mood).toBe(79);

    let s2 = toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 14, rulesVersion: 2 })), "s1");
    s2.modules.politics.mood = 80;
    const ev2: GameEvent[] = [];
    s2 = toNextQuarterE(s2, ev2);
    expect(moodReasons(ev2)).not.toContain(CITY_TEMPER);
    expect(s2.modules.politics.mood).toBe(80);
  });
});

describe("Hard Times and the landlords", () => {
  it("Hard Times by phase: Recovery −2, Contraction −3, Bust −6, none in good times", () => {
    expect(hardTimes("recovery")).toBe(-2);
    expect(hardTimes("contraction")).toBe(-3);
    expect(hardTimes("bust")).toBe(-6);
    for (const p of ["expansion", "boom", "overheating"]) expect(hardTimes(p)).toBe(0);
    expect(hardTimesTerm("boom")).toBe(1);
    expect(hardTimesTerm("bust")).toBe(-6);
    const s = setPhase(game3({ seed: 2 }), "bust");
    s.modules.politics.mood = 60;
    const { state, events } = withCtx(s, (d, ctx) => moodStep(d, ctx));
    // 60 − 6 = 54, then a twentieth of the way back: +0 (0.3 rounds to 0).
    expect(moodReasons(events)).toEqual([CITY_TEMPER]);
    expect(state.modules.politics.mood).toBe(54);
    const s2 = setPhase(game3({ seed: 2 }), "contraction");
    s2.modules.politics.mood = 40;
    const r2 = withCtx(s2, (d, ctx) => moodStep(d, ctx));
    // 40 − 3 = 37, then +1 back toward 60 (1.15 rounds to 1): 38.
    expect(moodReasons(r2.events)).toEqual([CITY_TEMPER]);
    expect(r2.state.modules.politics.mood).toBe(38);
    const s4 = setPhase(game3({ seed: 2 }), "contraction");
    s4.modules.politics.mood = 20;
    const r4 = withCtx(s4, (d, ctx) => moodStep(d, ctx));
    // 20 − 3 = 17, then +2 back toward 60 (2.15 rounds to 2): 19. A net change of −1.
    expect(r4.state.modules.politics.mood).toBe(19);
    const s3 = setPhase(game3({ seed: 2 }), "recovery");
    s3.modules.politics.mood = 30;
    const r3 = withCtx(s3, (d, ctx) => moodStep(d, ctx));
    // 30 − 2 = 28, then +2 (1.6 rounds to 2): no net change.
    expect(r3.state.modules.politics.mood).toBe(30);
  });

  it("the mood ledger never names the hidden phase: one line folds the boom term, Hard Times and the pull", () => {
    for (const phase of ["recovery", "expansion", "boom", "overheating", "contraction", "bust"]) {
      const s = setPhase(game3({ seed: 2 }), phase);
      s.modules.politics.mood = 70;
      const { state, events } = withCtx(s, (d, ctx) => moodStep(d, ctx));
      const reasons = moodReasons(events);
      expect(reasons.every((r) => r === CITY_TEMPER)).toBe(true);
      for (const r of reasons) expect(r).not.toMatch(/hard times|boom|bust|recovery|contraction|overheat|expansion/i);
      const hit = 70 + hardTimesTerm(phase);
      expect(state.modules.politics.mood).toBe(hit + moodPull(hit));
    }
  });

  it("the term is read from the published credit spread, never the hidden phase (review #2)", () => {
    // Every phase's term is what its published multiplier gives, so the mood line tells nothing the bond market has not.
    for (const ph of PHASES) expect(temperTerm(phaseParams(ph).creditSpreadMilli)).toBe(hardTimesTerm(ph));
    expect(temperTerm(1600)).toBe(-6);
    expect(temperTerm(1300)).toBe(-3);
    expect(temperTerm(1200)).toBe(-2);
    expect(temperTerm(900)).toBe(1);
    expect(temperTerm(1000)).toBe(0);
    expect(temperTerm(null)).toBe(0);
    // A hidden Bust with an Expansion's spread published: no Hard Times (the phase itself is never read).
    const s = setPhase(game3({ seed: 2 }), "bust", 1000);
    s.modules.politics.mood = 60;
    expect(withCtx(s, (d, ctx) => moodStep(d, ctx)).state.modules.politics.mood).toBe(60);
    // No published spread: no term.
    const s2 = game3({ seed: 2 });
    (s2.modules as unknown as Record<string, unknown>).macro = { phase: "bust" };
    s2.modules.politics.mood = 60;
    expect(withCtx(s2, (d, ctx) => moodStep(d, ctx)).state.modules.politics.mood).toBe(60);
  });

  it("in a real game the macro module publishes the spread of the phase in force at the mood step", () => {
    const s = fullGame({ seed: 14 });
    const m = s.modules.macro as unknown as { phase: MacroPhase; creditSpreadMultMilli: number };
    expect(m.creditSpreadMultMilli).toBe(phaseParams(m.phase).creditSpreadMilli);
  });

  it("edition 3 has no separate boom line; edition 2 keeps it", () => {
    let s3 = toDesk(game3({ seed: 14 }), "s1");
    (s3.modules.macro as unknown as Record<string, unknown>).phase = "boom";
    s3.modules.politics.mood = 50;
    const ev3: GameEvent[] = [];
    s3 = toNextQuarterE(s3, ev3);
    expect(moodReasons(ev3)).not.toContain("boom");
    let s2 = toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 14, rulesVersion: 2 })), "s1");
    (s2.modules.macro as unknown as Record<string, unknown>).phase = "boom";
    s2.modules.politics.mood = 50;
    const ev2: GameEvent[] = [];
    s2 = toNextQuarterE(s2, ev2);
    expect(moodReasons(ev2)).toContain("boom");
  });

  it("each chartered ward on Gouging −1, on Benevolent +1", () => {
    let s = game3({ seed: 2 });
    s = charter(s, "s1", 3);
    s = charter(s, "s2", 4);
    s = charter(s, "s3", 5);
    (s.modules as unknown as Record<string, unknown>).events = { inputs: { rentPolicy: { "3": "gouging", "4": "gouging", "5": "benevolent" } } };
    s.modules.politics.mood = 60;
    const { state, events } = withCtx(s, (d, ctx) => moodStep(d, ctx));
    expect(moodReasons(events)).toEqual(["rents gouged in Old Market", "rents gouged in Foundry Quarter", "fair landlords in Canal District"]);
    expect(state.modules.politics.mood).toBe(59);
  });

  it("a tenants' strike that runs its course: the charter holder −3 with every Populist (edition 3 only)", () => {
    let s = charter(game3({ seed: 2 }), "s1", 3);
    const { state } = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/strikeRan", ward: 3 }));
    const b = bonusOf(state, "s1");
    for (const c of state.modules.politics.councillors) expect(b[c.id]).toBe(c.traits.includes("populist") ? -3 : 0);
    s = charter(pEngine.newGame(makeConfig({ seatCount: 4, seed: 2, rulesVersion: 2 })), "s1", 3);
    const ed2 = withCtx(s, (d, ctx) => ctx.dispatch({ type: "politics/strikeRan", ward: 3 }));
    expect(Object.values(bonusOf(ed2.state, "s1")).every((v) => v === 0)).toBe(true);
  });
});

describe("riots and the police", () => {
  it("a riot no longer lowers mood itself under edition 3 (the council's own riot roll)", () => {
    let s3 = toDesk(game3({ seed: 4 }), "s1");
    s3.modules.politics.mood = 10;
    const ev3: GameEvent[] = [];
    s3 = toNextQuarterE(s3, ev3);
    expect(ev3.some((e) => e.type === "politics/riot")).toBe(true);
    expect(moodReasons(ev3)).not.toContain("Grieving Public");

    let s2 = toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 4, rulesVersion: 2 })), "s1");
    s2.modules.politics.mood = 10;
    const ev2: GameEvent[] = [];
    s2 = toNextQuarterE(s2, ev2);
    expect(moodReasons(ev2)).toContain("Grieving Public");
    void act;
  });

  it("the Police Budget cannot take a ward below crime 2 (edition 3); edition 2 still can", () => {
    for (const [ed, want] of [
      [3, 2],
      [2, 1],
    ] as const) {
      const s = fullGame({ seed: 5 }, ed);
      s.modules.politics.policeLevel = 1;
      s.modules.events.crime = [2, 2, 2, 2, 2, 2, 2, 2];
      (s.modules.events.inputs as unknown as Record<string, unknown>).policeBudgetCrimeDelta = -1;
      (s.modules.events.inputs as unknown as Record<string, unknown>).cyclePhase = "expansion";
      const { state } = withModCtx(s, "events", (d, ctx) => updateCrime(d, ctx));
      expect(state.modules.events.crime[2]).toBe(want);
    }
  });
});
