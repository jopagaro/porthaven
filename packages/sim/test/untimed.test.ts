/** Untimed-rules harness: weighted schedules, stall measure, sim-only pressure variants and pure traders. */
import { describe, expect, it } from "vitest";
import { MODULES, type GameState, type SeatId } from "@lien/engine";
import { DIFFICULTIES, LEVERAGE_POLICY_IDS, RIVALS, RIVAL_IDS, createAiDriver, leveragePolicy } from "../../ai/src/index";
import { creditPermille, landTaxExtraBp, pressureEngine, pressureModules, restrictedEngine, stipendCutPermille } from "../src/pressure";
import { traderPersonality } from "../src/run";
import { crnSchedule, interleaveWeighted } from "../src/schedule";
import { longestQuiet, pctl } from "../src/untimed";
import type { JobResult } from "../src/run";

const year = (y: number) => ({ clock: { year: y } }) as unknown as GameState;

describe("pressure schedules", () => {
  it("start in year 3 and grow with age", () => {
    expect([1, 2, 3, 4, 6, 10].map((y) => landTaxExtraBp(year(y)))).toEqual([0, 0, 25, 50, 100, 200]);
    expect([2, 3, 6, 12, 20].map((y) => stipendCutPermille(year(y)))).toEqual([0, 100, 400, 1000, 1000]);
    expect([2, 3, 5, 8, 20].map((y) => creditPermille(year(y)))).toEqual([1000, 850, 550, 100, 100]);
  });

  it("leave the stock module list untouched", () => {
    expect(pressureModules("none")).toBe(MODULES);
    expect(MODULES.find((m) => m.name === "property")!.onQuarterEnd).toBe(pressureModules("credit").find((m) => m.name === "property")!.onQuarterEnd);
    expect(pressureModules("all").find((m) => m.name === "property")).not.toBe(MODULES.find((m) => m.name === "property"));
  });

  it("the stipend cut claws back through the ledger from year 3 and the land-tax bump is temporary", () => {
    const eng = pressureEngine("all");
    const seats = RIVAL_IDS.slice(0, 4).map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality }));
    let state = eng.newGame({ seed: 99, seatCount: 4, seats });
    const brains: Record<string, { personality: (typeof RIVALS)["ashgrove"]; difficulty: (typeof DIFFICULTIES)["normal"] }> = {};
    RIVAL_IDS.slice(0, 4).forEach((id, i) => (brains[`s${i}`] = { personality: RIVALS[id], difficulty: DIFFICULTIES.normal }));
    const driver = createAiDriver(eng, brains);
    const cuts: number[] = [];
    let n = 0;
    while (state.status === "playing" && state.clock.quarter <= 12 && n++ < 20000) {
      const r = driver.step(state)!;
      for (const e of r.events) if (e.type === "core/journal" && e.entry.reason === "sim:stipendCut") cuts.push(r.state.clock.quarter);
      state = r.state;
      const bp = (state.modules as unknown as { politics: { landTaxBp: number } }).politics.landTaxBp;
      expect(bp).toBeLessThanOrEqual(250);
    }
    if (state.status === "playing") {
      expect(cuts.length).toBeGreaterThan(0);
      expect(Math.min(...cuts)).toBeGreaterThanOrEqual(9);
    }
  }, 120_000);
});

describe("pure traders", () => {
  it("never own a deed (seated as a human driven by the AI brain, so the engine's auction bidder skips them)", () => {
    const base = pressureEngine("none");
    const eng = restrictedEngine(base, ["s0"]);
    let state = eng.newGame({ seed: 7, seatCount: 2, seats: [{ kind: "human", name: "T" }, { kind: "ai", name: "M" }] });
    const driver = createAiDriver(eng, { s0: { personality: traderPersonality("traderD"), difficulty: DIFFICULTIES.master }, s1: { personality: leveragePolicy("L40"), difficulty: DIFFICULTIES.master } });
    let n = 0;
    while (state.status === "playing" && state.clock.quarter <= 12 && n++ < 20000) {
      state = driver.step(state)!.state;
      expect(state.lots.some((l) => l.owner === ("s0" as SeatId))).toBe(false);
    }
  }, 120_000);
});

describe("untimed harness", () => {
  it("weighted interleave keeps whole blocks and advances lists in proportion", () => {
    const a = crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: 2, blocks: 4, seedBase: 1, difficulty: "normal" });
    const b = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 6, blocks: 1, seedBase: 2, difficulty: "master", startId: a.length });
    const all = interleaveWeighted([a, b]);
    expect(all).toHaveLength(a.length + b.length);
    expect(all.slice(0, 7).every((j) => j.seats === 2 && j.block === 0)).toBe(true);
    // b's single block lands after a's last block at the latest, a's blocks stay contiguous
    for (let i = 0; i < all.length; i += 7) expect(new Set(all.slice(i, i + 7).map((j) => `${j.seats}|${j.block}`)).size).toBe(1);
  });

  it("measures the longest quiet stretch and percentiles", () => {
    const mk = (bq: Array<number | null>, quarters: number, unfinished: boolean) =>
      ({ job: { seats: bq.length }, outcome: { seats: bq.map((q) => ({ bankruptQuarter: q, bankrupt: q !== null })), quarters, unfinished, reason: unfinished ? "unfinished" : "last solvent magnate" } }) as unknown as JobResult;
    expect(longestQuiet(mk([5, 30, null], 30, false))).toBe(25);
    expect(longestQuiet(mk([5, null, null], 200, true))).toBe(195);
    expect(longestQuiet(mk([5, 9, null], 9, false))).toBe(5);
    expect(pctl([4, 1, 3, 2], 50)).toBe(2);
    expect(pctl([], 50)).toBeNull();
  });
});
