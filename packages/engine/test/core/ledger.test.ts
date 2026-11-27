import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  EngineError,
  SECTOR_IDS,
  checkInvariants,
  invariantM,
  moneySupply,
  newGame,
  nextInt,
  post,
  sumCash,
  transfer,
  type Action,
  type EntityId,
  type GameState,
  type ModuleContext,
} from "../../src/index";
import { defineModule, engineWith } from "./helpers";

describe("ledger", () => {
  it("opens accounts for seats, sectors and the 8 listed companies; M holds at start", () => {
    const s = newGame({ seatCount: 6, seed: 1 });
    const ids = Object.keys(s.ledger.cash);
    expect(ids).toEqual(expect.arrayContaining(["s0", "s5", ...SECTOR_IDS, "PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"]));
    expect(sumCash(s)).toBe(0);
    expect(s.ledger.cash.EXCHEQUER).toBe(-6 * 200_000);
    expect(moneySupply(s)).toBe(6 * 200_000);
  });

  it("validates postings", () => {
    const s = newGame({ seatCount: 2, seed: 1 });
    expect(() => post(s, { from: "s0", to: "s1", cents: 1.5 }, "t")).toThrow();
    expect(() => post(s, { from: "s0", to: "s1", cents: -5 }, "t")).toThrow(EngineError);
    expect(() => post(s, { from: "s0", to: "s0", cents: 5 }, "t")).toThrow(/INVALID_ARGUMENT/);
    expect(() => post(s, { from: "s0", to: "ZZZ", cents: 5 }, "t")).toThrow(/UNKNOWN_ACCOUNT/);
    expect(() => post(s, { from: "s0", to: "s1", cents: 200_001 }, "t")).toThrow(/INSUFFICIENT_FUNDS/);
    expect(s.ledger.cash.s0).toBe(200_000); // nothing applied
    expect(post(s, { from: "s0", to: "s1", cents: 0 }, "t")).toBeNull();
  });

  it("is atomic: a failing posting in an entry applies none of it", () => {
    const s = newGame({ seatCount: 2, seed: 1 });
    expect(() =>
      post(s, [
        { from: "s0", to: "s1", cents: 100 },
        { from: "s1", to: "ESCROW", cents: 999_999 },
      ], "t"),
    ).toThrow(/INSUFFICIENT_FUNDS/);
    expect(s.ledger.cash.s0).toBe(200_000);
    expect(s.ledger.cash.s1).toBe(200_000);
  });

  it("nets an entry before checking funds, and allowNegative permits overdraft", () => {
    const s = newGame({ seatCount: 2, seed: 1 });
    const e = post(s, [
      { from: "s1", to: "s0", cents: 50_000 },
      { from: "s0", to: "ESCROW", cents: 250_000 },
    ], "t", { ref: "x" });
    expect(e?.postings).toHaveLength(2);
    expect(e?.ref).toBe("x");
    expect(s.ledger.cash.s0).toBe(0);
    transfer(s, "s0", "s1", 1_000, "rent", { allowNegative: true });
    expect(s.ledger.cash.s0).toBe(-1_000);
    expect(invariantM(s)).toBe(true);
    // money-creating sectors may always go negative
    transfer(s, "ECONOMY", "PTC", 10_000_000, "usage");
    expect(s.ledger.cash.ECONOMY).toBe(-10_000_000);
    expect(s.ledger.quarterFlows.usage).toBe(10_000_000);
  });

  it("invariant M holds under random postings (fast-check)", () => {
    const accounts: EntityId[] = ["s0", "s1", "s2", "s3", "EXCHEQUER", "ECONOMY", "HARBOURMASTER", "ESCROW", "PTC", "MBP"];
    const arbPosting = fc.record({
      from: fc.constantFrom(...accounts),
      to: fc.constantFrom(...accounts),
      cents: fc.integer({ min: 0, max: 5_000_000 }),
      neg: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(fc.array(arbPosting, { minLength: 1, maxLength: 4 }), { maxLength: 60 }), (entries) => {
        const s = newGame({ seatCount: 4, seed: 7 });
        for (const entry of entries) {
          const before = JSON.stringify(s.ledger.cash);
          try {
            post(s, entry.map(({ from, to, cents }) => ({ from, to, cents })), "fuzz", { allowNegative: entry[0]!.neg });
          } catch (e) {
            expect(e).toBeInstanceOf(EngineError);
            expect(JSON.stringify(s.ledger.cash)).toBe(before); // atomic
          }
          expect(sumCash(s)).toBe(0);
        }
        for (const id of Object.keys(s.ledger.cash)) expect(Number.isSafeInteger(s.ledger.cash[id])).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});

describe("invariant M under a random action fuzz", () => {
  // A test module that moves money around on every hook, and offers a random
  // payment action in the Docket, to stress the ledger through the full reducer.
  const accounts: EntityId[] = ["s0", "s1", "s2", "s3", "s4", "EXCHEQUER", "ECONOMY", "ESCROW", "PTC", "GLC"];
  const pick = (ctx: ModuleContext, n: number) => nextInt(ctx.rng("events"), 0, n - 1);
  const shuffleMoney = defineModule({
    name: "events",
    initState: () => ({}),
    handle(_s, action, ctx) {
      const a = action as unknown as { type: string; seat: EntityId; to: EntityId; cents: number };
      if (a.type !== "events/testPay") ctx.fail("UNKNOWN_ACTION", a.type);
      ctx.transfer(a.seat, a.to, a.cents, "test:pay");
    },
    onLand(state, seat, square, ctx) {
      const to = accounts[pick(ctx, accounts.length)]!;
      if (to !== seat) ctx.transfer(seat, to, square * 137, "test:land", { allowNegative: true });
      void state;
    },
    onQuarterEnd(_s, step, ctx) {
      const from = accounts[pick(ctx, accounts.length)]!;
      const to = accounts[pick(ctx, accounts.length)]!;
      if (from !== to) ctx.post([{ from, to, cents: step.length * 1001 }, { from: "ECONOMY", to: "ESCROW", cents: 7 }], "test:q", { allowNegative: true });
    },
    availableActions: (state, seat) => {
      const cash = state.ledger.cash[seat] ?? 0;
      return cash > 0
        ? [
            { action: { type: "events/testPay", seat, to: "ESCROW", cents: Math.min(cash, 1234) } as unknown as Action, label: "pay", group: "Test" },
            { action: { type: "events/testPay", seat, to: "PTC", cents: 1 } as unknown as Action, label: "pay", group: "Test" },
          ]
        : [];
    },
  });
  const eng = engineWith([shuffleMoney]);

  it("Σ cash = 0 and all invariants hold after every action", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.array(fc.nat(), { minLength: 50, maxLength: 400 }), (seed, choices) => {
        let s: GameState = eng.newGame({ seatCount: 5, seed, length: "sprint" });
        for (const c of choices) {
          if (s.status !== "playing") break;
          const legal = eng.legalActions(s, s.turn.active);
          expect(legal.length).toBeGreaterThan(0);
          const a = legal[c % legal.length]!;
          s = eng.apply(s, a, { checkInvariants: false }).state;
          expect(sumCash(s)).toBe(0);
          expect(checkInvariants(s)).toEqual([]);
        }
      }),
      { numRuns: 40 },
    );
  });
});
