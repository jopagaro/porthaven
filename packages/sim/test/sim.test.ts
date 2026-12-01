/** The tournament runner: CRN schedules are balanced, and games are reproducible from their job. */
import { describe, expect, it } from "vitest";
import { LEVERAGE_POLICY_IDS, RIVAL_IDS } from "../../ai/src/index";
import { calibration, policyStats, verdict } from "../src/analysis";
import { brainFor, runJob } from "../src/run";
import { playGame } from "../src/game";
import { crnSchedule, interleave } from "../src/schedule";

describe("CRN schedule", () => {
  it("seats every policy in every seat exactly once per seed block, under one seed", () => {
    for (const seats of [2, 4, 6, 8]) {
      const jobs = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats, blocks: 3, seedBase: 5, difficulty: "master" });
      expect(jobs).toHaveLength(3 * LEVERAGE_POLICY_IDS.length);
      for (let b = 0; b < 3; b++) {
        const block = jobs.filter((j) => j.block === b);
        expect(new Set(block.map((j) => j.seed)).size).toBe(1);
        for (let i = 0; i < seats; i++) expect(new Set(block.map((j) => j.labels[i])).size).toBe(LEVERAGE_POLICY_IDS.length);
      }
    }
  });

  it("with fewer seats than policies, every pair of policies meets across the stride cycle", () => {
    const jobs = crnSchedule({ experiment: "rivals", policies: RIVAL_IDS, seats: 2, blocks: 3, seedBase: 1, difficulty: "normal" });
    const pairs = new Set(jobs.map((j) => [...j.labels].sort().join("|")));
    expect(pairs.size).toBe((RIVAL_IDS.length * (RIVAL_IDS.length - 1)) / 2);
  });

  it("interleaving keeps whole blocks together", () => {
    const a = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 2, blocks: 2, seedBase: 1, difficulty: "master" });
    const b = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 4, blocks: 2, seedBase: 2, difficulty: "master", startId: a.length });
    const all = interleave([a, b]);
    expect(all).toHaveLength(a.length + b.length);
    expect(all.slice(0, 7).every((j) => j.seats === 2 && j.block === 0)).toBe(true);
    expect(all.slice(7, 14).every((j) => j.seats === 4 && j.block === 0)).toBe(true);
  });
});

describe("games", () => {
  it("a job replays to the same outcome and the stats are well formed", () => {
    const [job] = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 4, blocks: 1, seedBase: 77, difficulty: "master" });
    const a = runJob(job!);
    const b = runJob(job!);
    expect(a.outcome.error).toBeNull();
    expect({ ...b.outcome, ms: 0 }).toEqual({ ...a.outcome, ms: 0 });
    const st = policyStats([a], LEVERAGE_POLICY_IDS);
    expect(st.reduce((x, s) => x + s.wins, 0)).toBe(a.outcome.winner ? 1 : 0);
    expect(calibration([a]).games).toBe(1);
    expect(typeof verdict(st, ["L0", "L20", "L40", "L60", "L80", "Lmax"], "cycle").debtAlwaysRight).toBe("boolean");
  }, 60_000);
});

describe("no time limit", () => {
  it("the harness's quarter cap stops a game as unfinished, with no winner and no error", () => {
    const [job] = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 4, blocks: 1, seedBase: 77, difficulty: "master" });
    const o = playGame({ seed: job!.seed, seats: job!.labels.map((label) => ({ label, brain: brainFor(job!, label) })), maxQuarters: 2 });
    expect(o.error).toBeNull();
    expect(o.unfinished).toBe(true);
    expect(o.reason).toBe("unfinished");
    expect(o.winner).toBeNull();
    expect(o.quarters).toBe(2);
    const cal = calibration([{ job: job!, outcome: o }]);
    expect(cal.unfinished).toBe(1);
    expect(cal.lastSolvent + cal.instantVictory).toBe(0);
    expect(policyStats([{ job: job!, outcome: o }], LEVERAGE_POLICY_IDS).reduce((x, s) => x + s.wins, 0)).toBe(0);
  }, 60_000);

  it("a finished game ends only for a rule reason", () => {
    const [job] = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 4, blocks: 1, seedBase: 77, difficulty: "master" });
    // edition 2, where the last solvent magnate is the only win without instant victories (edition 3 adds the Mayor)
    const { outcome: o } = runJob({ ...job!, rulesVersion: 2 });
    if (!o.unfinished) {
      expect(o.winner).not.toBeNull();
      expect(o.reason).toBe("last solvent magnate");
      expect(o.seats.filter((s) => !s.bankrupt)).toHaveLength(1);
    } else expect(o.winner).toBeNull();
  }, 120_000);
  it("a finished edition-3 game ends only for a rule reason: the last solvent magnate or the Mayor", () => {
    const [job] = crnSchedule({ experiment: "leverage", policies: LEVERAGE_POLICY_IDS, seats: 4, blocks: 1, seedBase: 77, difficulty: "master" });
    const { outcome: o } = runJob({ ...job!, rulesVersion: 3 });
    expect(o.error).toBeNull();
    if (o.unfinished) expect(o.winner).toBeNull();
    else {
      expect(o.winner).not.toBeNull();
      if (o.reason === "last solvent magnate") expect(o.seats.filter((s) => !s.bankrupt)).toHaveLength(1);
      else expect(o.reason).toMatch(/^Mayor of Porthaven: elected \d+–\d+ /);
    }
  }, 120_000);
});
