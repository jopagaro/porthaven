import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { isEngineError, type Action, type GameState } from "../../../src/index";
import { netWorth } from "../../../src/index";
import { liquidationValue, refPriceCents } from "../../../src/modules/bourse";
import { PX, LOG } from "../../../src/modules/bourse/params";
import { bEngine, apply, cash, co, endTurn, expectClean, giveCash, onFloor, shares, start, tweak } from "./helpers";

const buy = (seat: string, ticker: string, qty: number, borrow?: number): Action =>
  ({ type: "bourse/buy", seat, ticker, qty, ...(borrow ? { borrow } : {}) }) as Action;
const sell = (seat: string, ticker: string, qty: number): Action => ({ type: "bourse/sell", seat, ticker, qty }) as Action;

function throwsCode(f: () => unknown, code: string): void {
  try {
    f();
  } catch (e) {
    expect(isEngineError(e) && e.code).toBe(code);
    return;
  }
  throw new Error(`expected ${code}`);
}

describe("buying and selling against the jobber", () => {
  it("moves shares from the public, cash to the Economy, commission to MBP", () => {
    const s0 = start();
    const before = cash(s0, "s0");
    const mbp = cash(s0, "MBP");
    const s1 = apply(s0, buy("s0", "PTC", 10));
    expect(shares(s1, "s0", "PTC")).toBe(10);
    expect(shares(s1, "ECONOMY", "PTC")).toBe(490);
    const paid = before - cash(s1, "s0");
    const commission = cash(s1, "MBP") - mbp;
    expect(commission).toBe(Math.round((paid - commission) * 0.01));
    expect(paid).toBeGreaterThan(10 * 5000 * 1.02);
    // 25% permanent, 75% temporary
    const c = co(s1, "PTC");
    const I = (0.25 / Math.sqrt(500)) * Math.sqrt(10);
    expect(c.refE4 / PX / 5000).toBeCloseTo(Math.exp(0.25 * I), 6);
    expect(c.tempE9 / LOG).toBeCloseTo(0.75 * I, 6);
    expectClean(s1);
  });

  it("the Bourse square waives the spread and commission", () => {
    const s0 = onFloor(start());
    const s1 = apply(s0, buy("s0", "PTC", 10));
    const off = apply(start(), buy("s0", "PTC", 10));
    const paidFloor = cash(s0, "s0") - cash(s1, "s0");
    const paidOff = cash(start(), "s0") - cash(off, "s0");
    expect(paidOff / paidFloor).toBeCloseTo(1.01 * 1.01, 3);
    expect(cash(s1, "MBP")).toBe(cash(s0, "MBP"));
  });

  it("only the active seat gets the floor; other seats may trade at the desk any time", () => {
    const s0 = onFloor(start());
    const s1 = apply(s0, buy("s1", "PTC", 5));
    expect(cash(s1, "MBP")).toBeGreaterThan(cash(s0, "MBP"));
  });

  it("temporary impact decays 50% per roll", () => {
    let s = apply(start(), buy("s0", "PTC", 30));
    const t0 = co(s, "PTC").tempE9;
    s = endTurn(s);
    expect(Math.abs(co(s, "PTC").tempE9 - t0 / 2)).toBeLessThanOrEqual(1);
  });

  it("rejects bad orders without changing state", () => {
    const s = start();
    throwsCode(() => apply(s, buy("s0", "ZZZ", 1)), "BOURSE_UNKNOWN_TICKER");
    throwsCode(() => apply(s, buy("s0", "PTC", 0)), "INVALID_ARGUMENT");
    throwsCode(() => apply(s, buy("s0", "PTC", 1.5)), "INVALID_ARGUMENT");
    throwsCode(() => apply(s, sell("s0", "PTC", 1)), "INSUFFICIENT_HOLDINGS");
    throwsCode(() => apply(s, buy("s0", "CHR", 400)), "INSUFFICIENT_FUNDS");
    throwsCode(() => apply(s, buy("s0", "PTC", 501)), "INSUFFICIENT_HOLDINGS");
  });

  it("opening bell: listing price, no impact, ƒ500 cap, only before your first roll", () => {
    const s0 = start();
    const s1 = apply(s0, { type: "bourse/openingBell", seat: "s0", ticker: "PTC", qty: 10 } as Action);
    expect(cash(s0, "s0") - cash(s1, "s0")).toBe(50_000);
    expect(co(s1, "PTC").refE4).toBe(co(s0, "PTC").refE4);
    throwsCode(() => apply(s1, { type: "bourse/openingBell", seat: "s0", ticker: "PTC", qty: 1 } as Action), "BOURSE_OPENING_CAP");
    const s2 = apply(s1, { type: "bourse/openingBell", seat: "s2", ticker: "PGZ", qty: 12 } as Action);
    expect(shares(s2, "s2", "PGZ")).toBe(12);
    const rolled = endTurn(s2);
    throwsCode(() => apply(rolled, { type: "bourse/openingBell", seat: "s0", ticker: "PTC", qty: 1 } as Action), "WRONG_PHASE");
  });
});

describe("no-arbitrage (§8.5, §13.4)", () => {
  it("any within-turn trade sequence that ends flat loses money, with or without a running crowd", () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 120 }), { minLength: 1, maxLength: 5 }),
        fc.boolean(),
        fc.integer({ min: -30_000_000, max: 30_000_000 }),
        fc.integer({ min: 0, max: 7 }),
        (sizes, floor, crowd, k) => {
          const ticker = ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"][k]!;
          let s = tweak(giveCash(start(11), "s0", 50_000_000), (d) => {
            const c = (d.modules.bourse as { companies: Record<string, { crowdE9: number; absorbE9: number }> }).companies[ticker]!;
            c.crowdE9 = crowd;
            c.absorbE9 = crowd;
          });
          if (floor) s = onFloor(s);
          const c0 = cash(s, "s0");
          // Interleave buys and sells; end flat.
          let held = 0;
          for (const q of sizes) {
            s = apply(s, buy("s0", ticker, q));
            held += q;
            const out = Math.ceil(q / 2);
            s = apply(s, sell("s0", ticker, out));
            held -= out;
          }
          if (held > 0) s = apply(s, sell("s0", ticker, held));
          expect(shares(s, "s0", ticker)).toBe(0);
          expect(cash(s, "s0")).toBeLessThan(c0);
          expectClean(s);
        },
      ),
      { numRuns: 60 },
    );
  });

  it("a sell-first round trip into a rising crowd also loses (absorption cannot be farmed)", () => {
    let s = tweak(giveCash(start(12), "s0", 50_000_000), (d) => {
      d.shares.holdings.ECONOMY!.PTC! -= 100;
      d.shares.holdings.s0 = { PTC: 100 };
      const c = (d.modules.bourse as { companies: Record<string, { crowdE9: number; absorbE9: number }> }).companies.PTC!;
      c.crowdE9 = 40_000_000;
      c.absorbE9 = 40_000_000;
    });
    s = onFloor(s);
    const c0 = cash(s, "s0");
    s = apply(s, sell("s0", "PTC", 100));
    s = apply(s, buy("s0", "PTC", 100));
    expect(cash(s, "s0")).toBeLessThan(c0);
  });

  it("a pure last-turn buy never raises net worth (liquidation basis, §11)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 200 }), fc.boolean(), fc.integer({ min: 0, max: 7 }), (q, floor, k) => {
        const ticker = ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"][k]!;
        let s = giveCash(start(5), "s0", 50_000_000);
        if (floor) s = onFloor(s);
        const nw0 = bEngine.netWorth(s, "s0");
        const s1 = apply(s, buy("s0", ticker, q));
        expect(bEngine.netWorth(s1, "s0")).toBeLessThan(nw0);
      }),
      { numRuns: 60 },
    );
  });

  it("liquidation value is below P_ref × q and impact is monotone in q", () => {
    const s = start();
    let prev = 0;
    for (const q of [1, 5, 25, 100, 400]) {
      const v = liquidationValue(s, "MBP", q);
      expect(v).toBeLessThan(refPriceCents(s, "MBP") * q);
      expect(v / q).toBeLessThanOrEqual(prev === 0 ? Infinity : prev);
      prev = v / q;
    }
    expect(netWorth).toBeTypeOf("function");
  });
});

describe("margin (fallback: no banking module)", () => {
  it("buy on margin up to 50%, interest at base + 3%, call, then forced sale back to 50%", () => {
    let s: GameState = giveCash(start(21), "s0", 0);
    s = apply(s, buy("s0", "PTC", 40, 100_000));
    const pos = Object.values(s.positions).find((p) => p.kind === "margin")!;
    expect(pos.principal).toBe(100_000);
    expect(pos.collateral).toEqual({ kind: "shares", ticker: "PTC", qty: 40 });
    expectClean(s);
    // Too much borrowing is refused.
    expect(() => apply(s, buy("s0", "PTC", 10, 400_000))).toThrow();
    // Price falls: at ƒ30 the equity ratio is (1200 − 1000)/1200 = 16.7% < 30%.
    s = tweak(s, (d) => {
      const c = (d.modules.bourse as { companies: Record<string, { refE4: number; tempE9: number }> }).companies.PTC!;
      c.refE4 = 3000 * PX;
      c.tempE9 = 0;
    });
    s = endTurn(s); // s0's close of business issues the call
    const calls = (s.modules.bourse as { marginCalls: Record<string, number> }).marginCalls;
    expect(Object.keys(calls)).toContain(pos.id);
    // Play round to s0's next turn and end it: the unmet call is liquidated.
    while (s.turn.active !== "s0") s = endTurn(s);
    s = endTurn(s);
    const after = s.positions[pos.id]!;
    if (after.status === "open") {
      const q = after.collateral?.kind === "shares" ? after.collateral.qty : 0;
      const ref = co(s, "PTC").refE4 / PX;
      expect((ref * q - after.principal) / (ref * q)).toBeGreaterThanOrEqual(0.3);
    }
    expect(shares(s, "s0", "PTC")).toBeLessThan(40);
    expectClean(s);
  });

  it("selling pledged shares repays the loan first", () => {
    let s = apply(start(22), buy("s0", "PTC", 20, 40_000));
    const id = Object.values(s.positions).find((p) => p.kind === "margin")!.id;
    s = apply(s, sell("s0", "PTC", 20));
    expect(s.positions[id]!.status).toBe("closed");
    expect(s.positions[id]!.principal).toBe(0);
    expectClean(s);
  });
});
