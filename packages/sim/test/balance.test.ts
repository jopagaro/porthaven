/** Rival-balance harness: schedules, stats, the human-like bots and the sim-only variant. */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, type SeatId } from "@lien/engine";
import { DIFFICULTIES, RIVALS, RIVAL_IDS } from "../../ai/src/index";
import { botSchedule, completeBlocks, ladderSchedule, labelStats, rivalsSchedule, trios, wilson, type BalanceResult } from "../src/balance";
import { botAction } from "../src/bots";
import { playGame } from "../src/game";
import { giftsCharter, variantEngine } from "../src/variants";

const common = { blocks: 3, seedBase: 1, startId: 0, instantVictories: [] as Array<"mayor" | "monopolist">, maxQuarters: 12 };

describe("balance schedules", () => {
  it("rotate every rival through every seat within a block", () => {
    const jobs = rivalsSchedule("normal", common);
    expect(jobs).toHaveLength(21);
    for (let b = 0; b < 3; b++) {
      const block = jobs.filter((j) => j.block === b);
      expect(new Set(block.map((j) => j.seed)).size).toBe(1);
      for (let seat = 0; seat < 4; seat++) expect(new Set(block.map((j) => j.seats[seat]!.who))).toEqual(new Set(RIVAL_IDS));
    }
  });

  it("put each difficulty in each seat once per ladder block", () => {
    const jobs = ladderSchedule("ashgrove", common).filter((j) => j.block === 0);
    for (let seat = 0; seat < 4; seat++) expect(new Set(jobs.map((j) => j.seats[seat]!.difficulty))).toEqual(new Set(["easy", "normal", "hard", "master"]));
    for (const j of jobs) expect(new Set(j.seats.map((s) => s.difficulty)).size).toBe(4);
  });

  it("seat the bot in every position against the trio", () => {
    const jobs = botSchedule("plain", "normal", ["ashgrove", "vell", "corran"], common).filter((j) => j.block === 0);
    expect(jobs.map((j) => j.seats.findIndex((s) => s.who === "plain"))).toEqual([0, 1, 2, 3]);
    for (const j of jobs) expect(j.seats.map((s) => s.who).filter((w) => w !== "plain").sort()).toEqual(["ashgrove", "corran", "vell"]);
    expect(trios()).toHaveLength(35);
  });

  it("drop incomplete blocks and count unfinished games as no one's win", () => {
    const fake = (block: number, rotation: number, winner: SeatId | null): BalanceResult =>
      ({
        job: { id: 0, tag: "t", seed: 1, block, rotation, rotations: 2, seats: [], instantVictories: [], maxQuarters: 1 },
        outcome: { winner, unfinished: winner === null, error: null, reason: winner ? "last solvent magnate" : "unfinished", seats: [{ seat: "s0", label: "a" }, { seat: "s1", label: "b" }].map((s) => ({ ...s, bankrupt: false, bankruptQuarter: null, deedsBought: 0, auctionsWon: 0, auctionSpend: 0, auctionList: 0, deedsQ8: null, levelsQ8: null, chartersQ8: null, meanLeverage: 0, equityShare: 0, harbourmasterLoans: 0 })) },
      }) as unknown as BalanceResult;
    const kept = completeBlocks([fake(0, 0, "s0"), fake(0, 1, null), fake(1, 0, "s1")]);
    expect(kept).toHaveLength(2);
    const st = labelStats(kept, (l) => l);
    expect(st.find((s) => s.key === "a")!.winRate).toBe(0.5);
    expect(st.find((s) => s.key === "b")!.winRate).toBe(0);
    const [lo, hi] = wilson(5, 10);
    expect(lo).toBeLessThan(0.5);
    expect(hi).toBeGreaterThan(0.5);
  });
});

describe("human-like bots", () => {
  it("the passive bot never buys; the plain bot buys and plays a whole game against rivals", () => {
    const passive = playGame({ seed: 77, seats: [{ label: "passive", bot: "passive" }, ...(["ashgrove", "vell", "corran"] as const).map((id) => ({ label: id, brain: { personality: RIVALS[id], difficulty: DIFFICULTIES.normal } }))], maxQuarters: 8 });
    expect(passive.error).toBeNull();
    expect(passive.seats[0]!.deedsBought).toBe(0);
    expect(passive.seats[0]!.auctionsWon).toBe(0);
    const plain = playGame({ seed: 77, seats: [{ label: "plain", bot: "plain" }, ...(["ashgrove", "vell", "corran"] as const).map((id) => ({ label: id, brain: { personality: RIVALS[id], difficulty: DIFFICULTIES.normal } }))], maxQuarters: 8 });
    expect(plain.error).toBeNull();
    expect(plain.seats[0]!.deedsBought).toBeGreaterThan(0);
    expect(plain.quarters).toBeGreaterThan(1);
  });

  it("the plain bot declines an offer it cannot afford with its reserve", () => {
    const eng = createEngine(MODULES);
    let st = eng.newGame(makeConfig({ seed: 5, seatCount: 2, seats: [{ kind: "human", name: "Bot" }, { kind: "human", name: "Other" }] }));
    // Roll until s0 has an offer pending.
    for (let i = 0; i < 400 && !st.pending.some((p) => p.kind === "buyOrDecline" && p.seats.includes("s0")); i++) {
      const seat = st.pending[0]?.seats[0] ?? st.turn.active;
      st = eng.apply(st, botAction("passive", eng, st, seat)!).state;
    }
    const pend = st.pending.find((p) => p.kind === "buyOrDecline" && p.seats.includes("s0"));
    expect(pend).toBeDefined();
    expect(botAction("plain", eng, st, "s0")!.type).toBe("property/buy");
    const poor = { ...st, ledger: { ...st.ledger, cash: { ...st.ledger.cash, s0: Number(pend!.data["price"]) + 100 } } };
    expect(botAction("plain", eng, poor, "s0")!.type).toBe("property/decline");
  });
});

describe("noCharterGifts variant", () => {
  it("spots a deal that hands a rival the last street of a ward and hides it from AI seats", () => {
    const eng = createEngine(MODULES);
    const st = eng.newGame(makeConfig({ seed: 3, seatCount: 2, seats: [{ kind: "ai", name: "A" }, { kind: "ai", name: "B" }] }));
    // The Docks are squares 1 and 3: s1 holds 3, s0 holds 1 and is asked to sell it to s1.
    const s = structuredClone(st);
    s.lots[1]!.owner = "s0";
    s.lots[3]!.owner = "s1";
    const draft = { title: "Sale", parties: ["s1", "s0"], clauses: [{ id: "deed", trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: "s0", to: "s1", square: 1 }, penalty: null, repeat: false, governing: null }], collateral: [], registered: true, expiryQuarter: 3, governing: "exact" };
    (s.modules.contracts as { contracts: Record<string, unknown> }).contracts["K1"] = { id: "K1", proposer: "s1", status: "offered", draft, proposedQuarter: 1 };
    expect(giftsCharter(s, "s0", "K1")).toBe(true);
    s.lots[3]!.owner = null;
    expect(giftsCharter(s, "s0", "K1")).toBe(false);
    s.lots[3]!.owner = "s1";
    const v = variantEngine(eng, "noCharterGifts", ["s0"]);
    expect(() => v.apply(s, { type: "contracts/sign", seat: "s0", contract: "K1" } as never)).toThrow(/last street/);
    expect(variantEngine(eng, "none", ["s0"])).toBe(eng);
  });
});

