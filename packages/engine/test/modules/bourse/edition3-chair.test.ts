/**
 * Rules edition 3, M1 rule 9: the Chair sets the dividend and may borrow up to half the company's
 * spare cash against their own shares, which are locked while the loan is open.
 */
import { describe, expect, it } from "vitest";
import { isEngineError, makeConfig, type Action, type GameConfig, type GameState } from "../../../src/index";
import { chairLoanOf, chairLoanRoom, chairLocked, fairValueCents, refPriceCents } from "../../../src/modules/bourse";
import { chairLoanService } from "../../../src/modules/bourse/chair";
import { liquidateSeat } from "../../../src/modules/bourse/corporate";
import { openingPoint } from "../../../src/modules/macro";
import { ctxFor, makeRuntime } from "../../../src/core/runtime";
import { bEngine, applyOnTurn, bourse, cash, expectClean, shares, tweak } from "./helpers";

function cfg(rulesVersion: number, seed: number): GameConfig {
  return { ...makeConfig({ seatCount: 4, seed, seats: Array.from({ length: 4 }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) }), rulesVersion };
}
function expansionSeed(): number {
  for (let s = 1; ; s++) if (openingPoint({ seed: s, rulesVersion: 3 }).phase === "expansion") return s;
}
function code(f: () => unknown): string {
  try {
    f();
  } catch (e) {
    if (isEngineError(e)) return e.code;
    throw e;
  }
  return "OK";
}
function move(d: GameState, from: string, to: string, cents: number): void {
  d.ledger.cash[from] = (d.ledger.cash[from] ?? 0) - cents;
  d.ledger.cash[to] = (d.ledger.cash[to] ?? 0) + cents;
}

/** s0 chairs CHR with 60 shares; CHR holds ƒ1,000 (ƒ930 above its ƒ70 reserve). */
function chaired(rulesVersion = 3): GameState {
  const s = bEngine.newGame(cfg(rulesVersion, expansionSeed()));
  return tweak(s, (d) => {
    const n = d.shares.outstanding.CHR!;
    d.shares.holdings.s0 = { CHR: Math.floor(n * 0.6) };
    d.shares.holdings.ECONOMY!.CHR = n - Math.floor(n * 0.6);
    move(d, "ECONOMY", "CHR", 100_000 - (d.ledger.cash.CHR ?? 0));
    d.turn.active = "s0";
  });
}
const borrow = (cents: number, seat = "s0"): Action => ({ type: "bourse/chairLoan", seat, ticker: "CHR", cents }) as Action;

describe("the Chair's loan (edition 3)", () => {
  it("up to half the spare cash (ƒ10 steps), and no more than the Chair's shares at the price", () => {
    const s = chaired();
    const r = chairLoanRoom(s, "s0", "CHR");
    // spare = ƒ1,000 − ƒ70 reserve = ƒ930; half = ƒ465 → ƒ460 in ƒ10 steps
    expect(r.halfSpare).toBe(46_500);
    expect(r.room).toBe(46_000);
    expect(r.shares).toBe(60);
    // a poorer Chair's shares cap it: 2 shares at ƒ28 = ƒ56 → ƒ50
    const few = tweak(s, (d) => {
      d.shares.holdings.s0!.CHR = 51;
      d.shares.holdings.ECONOMY!.CHR = 49;
      bourse(d).companies.CHR!.refE4 = 100 * 10_000; // ƒ1 a share
    });
    expect(chairLoanRoom(few, "s0", "CHR").room).toBe(5_000);
  });

  it("moves the cash, locks the Chair's shares, and leaves the company's fair value where it was", () => {
    let s = chaired();
    const f0 = fairValueCents(s, "CHR");
    const c0 = cash(s, "s0");
    s = bEngine.apply(s, borrow(46_000)).state;
    expect(cash(s, "s0") - c0).toBe(46_000);
    expect(cash(s, "CHR")).toBe(100_000 - 46_000);
    const p = chairLoanOf(s, "s0", "CHR")!;
    expect(p.principal).toBe(46_000);
    expect(chairLocked(s, "s0", "CHR")).toBe(60);
    expect(fairValueCents(s, "CHR")).toBeCloseTo(f0, 6);
    expectClean(s);
    // nothing more to lend; locked shares cannot be sold or tendered
    expect(code(() => bEngine.apply(s, borrow(1_000)))).toBe("BOURSE_CHAIR_LOAN");
    expect(code(() => bEngine.apply(s, { type: "bourse/sell", seat: "s0", ticker: "CHR", qty: 1 } as Action))).toBe("INSUFFICIENT_HOLDINGS");
    expect(bEngine.docket(s, "s0").some((x) => x.action.type === "bourse/sell" && (x.action as { ticker: string }).ticker === "CHR")).toBe(false);
  });

  it("only the Chair, at their own desk, in ƒ10 steps, and only in edition 3", () => {
    const s = chaired();
    expect(code(() => bEngine.apply(s, borrow(46_050)))).toBe("INVALID_ARGUMENT");
    expect(code(() => applyOnTurn(s, borrow(1_000, "s1")))).toBe("BOURSE_CHAIR_LOAN");
    const off = tweak(s, (d) => {
      d.turn.active = "s1";
    });
    expect(code(() => bEngine.apply(off, borrow(1_000)))).toBe("NOT_YOUR_TURN");
    expect(code(() => bEngine.apply(chaired(2), borrow(1_000)))).toBe("ILLEGAL_ACTION");
    // the Docket offers the whole room
    const line = bEngine.docket(s, "s0").find((x) => x.action.type === "bourse/chairLoan")!;
    expect((line.action as { cents: number }).cents).toBe(46_000);
  });

  it("pays base + 1% a year to the company at the quarter-end, and is repaid in place", () => {
    let s = bEngine.apply(chaired(), borrow(40_000)).state;
    const base = s.modules.macro.baseBp;
    const c0 = cash(s, "s0");
    const k0 = cash(s, "CHR");
    const rt = makeRuntime(s, bEngine.modules);
    chairLoanService(s, ctxFor(rt, "bourse"));
    const due = Math.round((40_000 * (base + 100)) / 40_000);
    expect(c0 - cash(s, "s0")).toBe(due);
    expect(cash(s, "CHR") - k0).toBe(due);
    expect(chairLoanOf(s, "s0", "CHR")!.principal).toBe(40_000);
    s = bEngine.apply(s, { type: "bourse/repayChairLoan", seat: "s0", ticker: "CHR", cents: 40_000 } as Action).state;
    expect(chairLoanOf(s, "s0", "CHR")).toBeNull();
    expect(chairLocked(s, "s0", "CHR")).toBe(0);
    expect(code(() => bEngine.apply(s, { type: "bourse/sell", seat: "s0", ticker: "CHR", qty: 1 } as Action))).toBe("OK");
    expectClean(s);
  });

  it("falls due at the first quarter-end the seat is no longer Chair: cash first, then locked shares cancelled at the price", () => {
    const s = bEngine.apply(chaired(), borrow(46_000)).state;
    // no longer Chair (a rival's pill, a board ban…): here the holding simply drops to 50
    const lost = tweak(s, (d) => {
      d.shares.holdings.s0!.CHR = 50;
      d.shares.holdings.ECONOMY!.CHR = 50;
      const p = Object.values(d.positions).find((x) => x.kind === "chairLoan")!;
      if (p.collateral?.kind === "shares") p.collateral.qty = 50;
    });
    const paid = tweak(lost, () => {});
    const rt = makeRuntime(paid, bEngine.modules);
    chairLoanService(paid, ctxFor(rt, "bourse"));
    expect(chairLoanOf(paid, "s0", "CHR")).toBeNull();
    expect(cash(paid, "CHR")).toBeGreaterThanOrEqual(100_000);
    expectClean(paid);

    // a Chair with no cash: the company takes locked shares at the price and cancels them
    const broke = tweak(lost, (d) => move(d, "s0", "EXCHEQUER", d.ledger.cash.s0!));
    const px = refPriceCents(broke, "CHR");
    const rt2 = makeRuntime(broke, bEngine.modules);
    chairLoanService(broke, ctxFor(rt2, "bourse"));
    const n = Math.ceil(46_000 / px);
    expect(shares(broke, "s0", "CHR")).toBe(50 - n);
    expect(broke.shares.outstanding.CHR).toBe(100 - n);
    expect(chairLoanOf(broke, "s0", "CHR")).toBeNull();
    expect(rt2.events.some((e) => e.type === "bourse/chairLoanCalled")).toBe(true);
    expectClean(broke);
  });

  it("in receivership the company is paid from the locked shares at once; what they do not cover stays a claim", () => {
    const s = bEngine.apply(chaired(), borrow(46_000)).state;
    const cheap = tweak(s, (d) => {
      bourse(d).companies.CHR!.refE4 = 500 * 10_000; // ƒ5 a share: 60 shares cover ƒ300 of ƒ460
    });
    const c0 = cash(cheap, "s0");
    const rt = makeRuntime(cheap, bEngine.modules);
    liquidateSeat(cheap, ctxFor(rt, "bourse"), "s0");
    expect(cheap.shares.outstanding.CHR).toBe(40);
    const left = Object.values(cheap.positions).find((p) => p.kind === "chairLoan" && p.status === "open")!;
    expect(left.principal).toBe(46_000 - 30_000);
    expect(left.collateral).toBeNull();
    expect(left.seniority).toBe("unsecured");
    // the seat's cash is not touched (the receiver distributes it); every CHR share went to the company
    expect(cash(cheap, "s0")).toBe(c0);
    expect(shares(cheap, "s0", "CHR")).toBe(0);
    expectClean(cheap);
  });
});
