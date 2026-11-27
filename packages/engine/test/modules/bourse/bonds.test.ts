import { describe, expect, it } from "vitest";
import { type Action, type GameEvent, type GameState } from "../../../src/index";
import { bondFair, dealerUnitPrice, issueTerms, issuerYield, riskFreeYield } from "../../../src/modules/bourse";
import { sizePenalty } from "../../../src/modules/bourse/bonds";
import { bEngine, apply, cash, expectClean, giveCash, nextQuarter, setQuarter, start, tweak } from "./helpers";

const cityBonds = (s: GameState) => Object.values(s.bonds.issues).filter((b) => b.issuer === "EXCHEQUER");

describe("city bonds and the dealer (§7.1–7.6)", () => {
  it("the Exchequer lists 4-, 8- and 16-quarter series held by the public, coupon = y_rf rounded up to 25bp", () => {
    const s = start();
    const c = cityBonds(s);
    expect(c.map((b) => b.maturityQuarter - b.issuedQuarter + 1).sort((a, b) => a - b)).toEqual([4, 8, 16]);
    for (const b of c) {
      const n = b.maturityQuarter - b.issuedQuarter + 1;
      expect(b.couponBp % 25).toBe(0);
      expect(b.couponBp).toBeGreaterThanOrEqual(riskFreeYield(s, n) - 1e-9);
      expect(b.couponBp - riskFreeYield(s, n)).toBeLessThan(25);
      expect(s.bonds.holdings.ECONOMY![b.id]).toBe(1000);
      expect(bondFair(s, b.id).dirty).toBeGreaterThanOrEqual(10_000 - 1e-6); // issue price ≥ par
    }
    expectClean(s);
  });

  it("issuer yields stack the spread × cycle and liquidity premia", () => {
    const s = start();
    const y = riskFreeYield(s, 8);
    expect(issuerYield(s, "EXCHEQUER", 8)).toBeCloseTo(y, 9);
    expect(issuerYield(s, "PTC", 8)).toBeCloseTo(y + 150 + 25, 9); // listed companies start at A
    expect(issuerYield(s, "s0", 8)).toBeCloseTo(y + 250 + 50, 9); // seats start BBB
  });

  it("the dealer quotes fair ± 0.5% and adds 0.5% per extra ƒ1,000 face above ƒ2,000", () => {
    const s = start();
    const id = cityBonds(s)[0]!.id;
    const f = bondFair(s, id);
    expect(dealerUnitPrice(s, id, 1, 10)).toBeCloseTo(f.clean * 1.005 + f.accrued, 9);
    expect(dealerUnitPrice(s, id, -1, 10)).toBeCloseTo(f.clean * 0.995 + f.accrued, 9);
    expect(sizePenalty(200_000)).toBe(0);
    expect(sizePenalty(300_000)).toBeCloseTo(0.005, 12);
    expect(sizePenalty(250_000)).toBeCloseTo(0.005, 12);
    expect(sizePenalty(500_000)).toBeCloseTo(0.015, 12);
  });

  it("buying, holding through a quarter (coupon) and selling keeps B and M", () => {
    let s = start(61);
    const id = cityBonds(s).find((b) => b.maturityQuarter === 4)!.id;
    const c0 = cash(s, "s0");
    s = apply(s, { type: "bourse/buyBond", seat: "s0", bond: id, units: 10 } as Action);
    expect(s.bonds.holdings.s0![id]).toBe(10);
    expect(c0 - cash(s, "s0")).toBe(Math.round(dealerUnitPrice(start(61), id, 1, 10) * 10));
    const events: GameEvent[] = [];
    const q = s.clock.quarter;
    while (s.clock.quarter === q) {
      const legal = bEngine.legalActions(s, s.turn.active);
      const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
      const r = bEngine.apply(s, a);
      events.push(...r.events);
      s = r.state;
    }
    const b = s.bonds.issues[id]!;
    const coupon = Math.round((10_000 * b.couponBp) / 40_000);
    const paid = events.some(
      (e) => e.type === "core/journal" && e.entry.reason === "bourse:coupon" && e.entry.postings.some((p) => p.to === "s0" && p.cents === coupon * 10),
    );
    expect(paid).toBe(true);
    s = apply(s, { type: "bourse/sellBond", seat: "s0", bond: id, units: 10 } as Action);
    expect(s.bonds.holdings.s0?.[id] ?? 0).toBe(0);
    expectClean(s);
  });

  it("a series matures: the final coupon and face are paid, units redeemed, and a new series is issued", () => {
    let s = start(62);
    const id = cityBonds(s).find((b) => b.maturityQuarter === 4)!.id;
    s = apply(s, { type: "bourse/buyBond", seat: "s1", bond: id, units: 5 } as Action);
    for (let i = 0; i < 4; i++) s = nextQuarter(s);
    expect(s.bonds.issues[id]!.status).toBe("matured");
    expect(s.bonds.issues[id]!.unitsOutstanding).toBe(0);
    expect(cityBonds(s).filter((b) => b.status === "active" && b.maturityQuarter - b.issuedQuarter >= 3).length).toBeGreaterThanOrEqual(3);
    expectClean(s);
  });
});

describe("player bonds (§7.5, §7.7)", () => {
  it("are open from the first turn (GAME_DESIGN §3.2) but need a BB or better rating", () => {
    const s = apply(start(), { type: "bourse/issueBond", seat: "s0", units: 5, quarters: 8 } as Action);
    expect(Object.values(s.bonds.issues).some((b) => b.issuer === "s0")).toBe(true);
    const junk = tweak(start(), (d) => {
      (d.modules as unknown as Record<string, unknown>).banking = { ratings: { s0: "B" } };
    });
    expect(() => apply(junk, { type: "bourse/issueBond", seat: "s0", units: 5, quarters: 8 } as Action)).toThrow(/closed/);
  });

  it("raise units × fair price less 2% to MBP; capped at 50% of liquidation net worth", () => {
    let s = setQuarter(start(71), 3);
    const t = issueTerms(s, "s0", 8, 5);
    const c0 = cash(s, "s0");
    const m0 = cash(s, "MBP");
    s = apply(s, { type: "bourse/issueBond", seat: "s0", units: 5, quarters: 8 } as Action);
    expect(cash(s, "s0") - c0).toBe(t.proceeds);
    expect(cash(s, "MBP") - m0).toBe(t.fee);
    expect(t.fee).toBe(Math.round(t.gross * 0.02));
    expect(t.couponBp % 25).toBe(0);
    expect(() => apply(s, { type: "bourse/issueBond", seat: "s0", units: 200, quarters: 8 } as Action)).toThrow(/50%/);
    expectClean(s);
  });

  it("a missed coupon is a default: every issue accelerates; the issuer cures when it can pay", () => {
    let s = setQuarter(start(72), 3);
    s = apply(s, { type: "bourse/issueBond", seat: "s0", units: 8, quarters: 8 } as Action);
    const id = Object.values(s.bonds.issues).find((b) => b.issuer === "s0")!.id;
    // Last turn of the quarter belongs to s3; s0 has no cash left, so the coupon cannot be paid.
    s = tweak(s, (d) => {
      d.ledger.cash.EXCHEQUER! += d.ledger.cash.s0!;
      d.ledger.cash.s0 = 0;
      d.turn.active = "s3";
      d.clock.round = d.clock.roundsPerQuarter;
    });
    const events: GameEvent[] = [];
    const q = s.clock.quarter;
    while (s.clock.quarter === q) {
      const legal = bEngine.legalActions(s, s.turn.active);
      const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
      const r = bEngine.apply(s, a);
      events.push(...r.events);
      s = r.state;
    }
    expect(s.bonds.issues[id]!.status).toBe("defaulted");
    expect(events.some((e) => e.type === "bourse/bondDefault")).toBe(true);
    expect(bEngine.netWorth(s, "s0")).toBeLessThan(cash(s, "s0"));
    expectClean(s);
    s = giveCash(s, "s0", 2_000_000);
    s = nextQuarter(s);
    expect(s.bonds.issues[id]!.status).toBe("matured");
    expect(s.bonds.issues[id]!.unitsOutstanding).toBe(0);
    expectClean(s);
  });
});
