import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  EngineError,
  checkInvariants,
  closePosition,
  createBondIssue,
  getLot,
  issueShares,
  listCompany,
  lotsOwnedBy,
  nextId,
  openPosition,
  positionsOf,
  redeemBonds,
  retireShares,
  setLotLevel,
  setLotOwner,
  sharesOf,
  transferBonds,
  transferShares,
  type EntityId,
} from "../../src/index";
import { newGame } from "./helpers";

describe("lots", () => {
  it("start unowned; only ownable squares can be owned; only streets developed", () => {
    const s = newGame({ seatCount: 2, seed: 1, rulesVersion: 2 });
    expect(s.lots).toHaveLength(40);
    expect(s.lots.every((l) => l.owner === null && l.level === 0 && !l.mortgaged)).toBe(true);
    setLotOwner(s, 1, "s0");
    setLotLevel(s, 1, 3);
    expect(getLot(s, 1)).toMatchObject({ owner: "s0", level: 3 });
    expect(lotsOwnedBy(s, "s0").map((l) => l.square)).toEqual([1]);
    expect(() => setLotOwner(s, 0, "s0")).toThrow(EngineError);
    expect(() => setLotOwner(s, 2, "s0")).toThrow(EngineError);
    setLotOwner(s, 5, "s1");
    expect(() => setLotLevel(s, 5, 1)).toThrow(EngineError);
  });
});

describe("share registry (invariant S)", () => {
  it("the 8 listed companies start with 500 shares held by the public", () => {
    const s = newGame({ seatCount: 2, seed: 1, rulesVersion: 2 });
    for (const t of ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"]) {
      expect(s.shares.outstanding[t]).toBe(500);
      expect(sharesOf(s, "ECONOMY", t)).toBe(500);
    }
  });

  it("S holds under random transfers, issues and retirements", () => {
    const holders: EntityId[] = ["s0", "s1", "s2", "ECONOMY", "MBP", "ESCROW"];
    const op = fc.record({
      kind: fc.constantFrom("transfer", "issue", "retire", "short"),
      a: fc.constantFrom(...holders),
      b: fc.constantFrom(...holders),
      t: fc.constantFrom("PTC", "MBP", "NEWCO"),
      q: fc.integer({ min: 1, max: 300 }),
    });
    fc.assert(
      fc.property(fc.array(op, { maxLength: 80 }), (ops) => {
        const s = newGame({ seatCount: 3, seed: 1, rulesVersion: 2 });
        listCompany(s, "NEWCO", 100, "s0");
        for (const o of ops) {
          try {
            if (o.kind === "transfer") transferShares(s, o.a, o.b, o.t, o.q);
            else if (o.kind === "short") transferShares(s, o.a, o.b, o.t, o.q, { allowShort: true });
            else if (o.kind === "issue") issueShares(s, o.t, o.a, o.q);
            else retireShares(s, o.t, o.a, o.q);
          } catch (e) {
            expect(e).toBeInstanceOf(EngineError);
          }
          expect(checkInvariants(s)).toEqual([]);
        }
      }),
      { numRuns: 200 },
    );
  });

  it("refuses to oversell without allowShort", () => {
    const s = newGame({ seatCount: 2, seed: 1, rulesVersion: 2 });
    expect(() => transferShares(s, "s0", "s1", "PTC", 1)).toThrow(/INSUFFICIENT_HOLDINGS/);
    transferShares(s, "ECONOMY", "s0", "PTC", 10);
    expect(sharesOf(s, "s0", "PTC")).toBe(10);
  });
});

describe("bond registry (invariant B) and positions", () => {
  it("issues, trades and redeems bonds", () => {
    const s = newGame({ seatCount: 2, seed: 1, rulesVersion: 2 });
    const id = createBondIssue(s, { issuer: "EXCHEQUER", couponBp: 600, maturityQuarter: 9, units: 100, to: "ECONOMY", module: "banking" });
    expect(id).toBe("B1");
    transferBonds(s, "ECONOMY", "s0", id, 40);
    redeemBonds(s, id, "s0", 15);
    expect(s.bonds.issues[id]!.unitsOutstanding).toBe(85);
    expect(checkInvariants(s)).toEqual([]);
    expect(() => transferBonds(s, "s1", "s0", id, 1)).toThrow(/INSUFFICIENT_HOLDINGS/);
  });

  it("positions are one object seen from both sides", () => {
    const s = newGame({ seatCount: 2, seed: 1, rulesVersion: 2 });
    const id = openPosition(s, { kind: "loan", module: "banking", creditor: "MBP", debtor: "s0", principal: 50_000, collateral: { kind: "lot", square: 1 } });
    expect(positionsOf(s, "MBP", "creditor")[0]).toBe(positionsOf(s, "s0", "debtor")[0]);
    expect(s.positions[id]!.seniority).toBe("secured");
    closePosition(s, id);
    expect(positionsOf(s, "s0")).toEqual([]);
    expect(nextId(s, "P")).toBe("P2");
  });
});
