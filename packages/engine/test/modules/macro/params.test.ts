import { describe, expect, it } from "vitest";
import {
  ADVANCE_PROB_BP,
  BASE_GRID_POINTS,
  LIQUIDITY_PREMIUM_BP,
  MEMO_ADVANCE_MOD_BP,
  PHASES,
  PHASE_PARAMS,
  RATINGS,
  RATING_SPREAD_BP,
  START_BASE_BP,
  START_PHASE,
  cyclicalPE,
  nextPhaseOf,
  phaseParams,
  prevPhaseOf,
  utilityPE,
} from "../../../src/modules/macro";

describe("macro parameters (GAME_DESIGN §4.1, ECONOMY_MATH §4, §6.2, §7, §8)", () => {
  it("cycle order wraps Bust → Recovery", () => {
    expect([...PHASES]).toEqual(["recovery", "expansion", "boom", "overheating", "contraction", "bust"]);
    expect(nextPhaseOf("bust")).toBe("recovery");
    expect(prevPhaseOf("recovery")).toBe("bust");
    for (const p of PHASES) expect(prevPhaseOf(nextPhaseOf(p))).toBe(p);
  });

  it("starts in Expansion at 4% with 35% ± 15% advance chance", () => {
    expect(START_PHASE).toBe("expansion");
    expect(START_BASE_BP).toBe(400);
    expect(ADVANCE_PROB_BP).toBe(3500);
    expect(MEMO_ADVANCE_MOD_BP).toBe(1500);
    expect(BASE_GRID_POINTS).toBe(81);
  });

  it("GAME_DESIGN §4.1 table, verbatim", () => {
    const row = (p: (typeof PHASES)[number]) => {
      const r = PHASE_PARAMS[p];
      return [r.targetBp, r.creditSpreadMilli, r.rentMultMilli, r.lviDriftBp, r.sigmaBp, r.sectorPE];
    };
    expect(row("recovery")).toEqual([200, 1200, 850, 50, 700, 10]);
    expect(row("expansion")).toEqual([400, 1000, 1000, 100, 500, 12]);
    expect(row("boom")).toEqual([500, 900, 1200, 300, 600, 16]);
    expect(row("overheating")).toEqual([900, 1000, 1400, 200, 900, 20]);
    expect(row("contraction")).toEqual([700, 1300, 900, -200, 1000, 9]);
    expect(row("bust")).toEqual([300, 1600, 700, -400, 1400, 6]);
  });

  it("ERP, g and demand (ECONOMY_MATH §8.1, §8.3)", () => {
    expect(PHASES.map((p) => PHASE_PARAMS[p].erpBp)).toEqual([1100, 600, 350, -100, 600, 1500]);
    expect(PHASES.map((p) => PHASE_PARAMS[p].demandMilli)).toEqual([900, 1000, 1150, 1250, 900, 750]);
    // g as printed (to 2 dp of a percent)
    const printed = [300, 167, 225, 300, 189, 133];
    PHASES.forEach((p, i) => expect(Math.abs(PHASE_PARAMS[p].gBp - printed[i]!)).toBeLessThan(0.5));
  });

  it("P/E at the target base rate reproduces the sector P/E table exactly", () => {
    for (const p of PHASES) expect(cyclicalPE(PHASE_PARAMS[p].targetBp, p)).toBeCloseTo(PHASE_PARAMS[p].sectorPE, 9);
  });

  it("P/E floors at 1/3% and rises when rates fall", () => {
    expect(cyclicalPE(0, "overheating")).toBeCloseTo(10000 / 300, 9);
    expect(cyclicalPE(350, "expansion")).toBeGreaterThan(cyclicalPE(400, "expansion"));
  });

  it("utility P/E matches the §8.11 table", () => {
    const table: [number, number][] = [[200, 22.2], [400, 15.4], [500, 13.3], [900, 8.7], [700, 10.5], [300, 18.2]];
    for (const [b, pe] of table) expect(Math.abs(utilityPE(b) - pe)).toBeLessThan(0.05);
    expect(utilityPE(0)).toBe(25); // 4% floor
  });

  it("Expansion is neutral for every demand-style multiplier (calibration point)", () => {
    const e = phaseParams("expansion");
    expect([e.demandMilli, e.tradeFactorMilli, e.demandUtilMilli, e.rentMultMilli, e.creditSpreadMilli]).toEqual([1000, 1000, 1000, 1000, 1000]);
  });

  it("utility demand stays in [0.97, 1.03] and is highest in the Bust", () => {
    for (const p of PHASES) {
      expect(PHASE_PARAMS[p].demandUtilMilli).toBeGreaterThanOrEqual(970);
      expect(PHASE_PARAMS[p].demandUtilMilli).toBeLessThanOrEqual(1030);
    }
    expect(PHASE_PARAMS.bust.demandUtilMilli).toBe(1030);
  });

  it("trade factor (HSL, side jobs): more cyclical than demand, neutral in Expansion", () => {
    expect(PHASES.map((p) => PHASE_PARAMS[p].tradeFactorMilli)).toEqual([900, 1000, 1200, 1250, 850, 700]);
  });

  it("bond dealer half-spread is 0.50%, 1.00% in the Bust (§7.6)", () => {
    for (const p of PHASES) expect(PHASE_PARAMS[p].bondDealerHalfSpreadBp).toBe(p === "bust" ? 100 : 50);
  });

  it("spreads by rating (§6.2) and liquidity premia (§7.2)", () => {
    expect(RATINGS.map((r) => RATING_SPREAD_BP[r])).toEqual([50, 100, 150, 250, 400, 600, 900, null]);
    expect(LIQUIDITY_PREMIUM_BP).toEqual({ city: 0, corporate: 25, player: 50 });
  });

  it("integer parameters are integers", () => {
    for (const p of PHASES) {
      const r = PHASE_PARAMS[p];
      for (const k of ["targetBp", "creditSpreadMilli", "rentMultMilli", "lviDriftBp", "sigmaBp", "erpBp", "demandMilli", "tradeFactorMilli", "demandUtilMilli", "bondDealerHalfSpreadBp"] as const)
        expect(Number.isSafeInteger(r[k])).toBe(true);
    }
  });
});
