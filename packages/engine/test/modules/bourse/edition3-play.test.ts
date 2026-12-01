/**
 * Random play under rules edition 3 (with the Full Exchange on and off): every Docket action the
 * bourse lists applies without error, cash, shares and bonds are conserved, Chair's loans never lock
 * more shares than the Chair holds, and a replay is identical.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { isEngineError, makeConfig, type Action, type Engine, type GameState } from "../../../src/index";
import { availableBourseActions } from "../../../src/modules/bourse/docket";
import { bEngine, fullEngine, expectClean, giveCash, setQuarter } from "./helpers";

function start3(seed: number, seats: number, engine: Engine, fullExchange: boolean): GameState {
  const base = makeConfig({ seatCount: seats, seed, rules: { fullExchange }, seats: Array.from({ length: seats }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) });
  return engine.newGame({ ...base, rulesVersion: 3 });
}

function checks(s: GameState): void {
  for (const book of Object.values(s.shares.holdings)) for (const q of Object.values(book)) expect(q).toBeGreaterThan(0);
  for (const p of Object.values(s.positions)) {
    if (p.module !== "bourse" || p.status !== "open") continue;
    if (p.kind === "chairLoan" && p.collateral?.kind === "shares") {
      expect(p.collateral.qty).toBeLessThanOrEqual(s.shares.holdings[p.debtor]?.[p.creditor] ?? 0);
      expect(p.principal).toBeGreaterThan(0);
    }
    if (p.kind === "short") expect(Number(p.terms.qty)).toBeGreaterThan(0);
  }
  expect(s.ledger.cash.ESCROW).toBeGreaterThanOrEqual(0);
}

function run(engine: Engine, seed: number, picks: number[], rich: boolean, fullExchange: boolean): GameState {
  let s = start3(seed, 3 + (seed % 4), engine, fullExchange);
  if (rich) {
    s = setQuarter(s, 5);
    for (const seat of s.seats) s = giveCash(s, seat.id, 300_000);
  }
  for (const r of picks) {
    if (s.status !== "playing") break;
    const seat = r % 7 === 0 ? s.seats[(r >> 3) % s.seats.length]!.id : s.turn.active;
    const mine = availableBourseActions(s, seat).map((i) => i.action);
    if (!fullExchange)
      for (const a of mine) expect(["bourse/short", "bourse/openingBell", "bourse/rumour", "bourse/report", "bourse/ipo", "bourse/issueBond", "bourse/poisonPill"]).not.toContain(a.type);
    const others = engine.legalActions(s, seat).filter((a) => !a.type.startsWith("bourse/"));
    const pool: Action[] = r % 3 === 0 && mine.length ? mine : others.length ? others : mine;
    if (pool.length === 0) {
      const act = engine.legalActions(s, s.turn.active);
      if (act.length === 0) break;
      s = engine.apply(s, act[r % act.length]!).state;
      continue;
    }
    const a = pool[(r >> 2) % pool.length]!;
    try {
      s = engine.apply(s, a).state;
    } catch (e) {
      if (a.type.startsWith("bourse/") || !isEngineError(e) || e.code === "INVARIANT_VIOLATION") throw e;
    }
    checks(s);
  }
  expectClean(s);
  return s;
}

describe("edition 3: random play keeps the books and the Docket contract", () => {
  it("bourse + macro, quarter 1, Full Exchange on", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 50, maxLength: 160 }), (seed, picks) => void run(bEngine, seed, picks, false, true)),
      { numRuns: 15 },
    );
  });

  it("bourse + macro, later with deep pockets, Full Exchange off", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 50, maxLength: 160 }), (seed, picks) => void run(bEngine, seed, picks, true, false)),
      { numRuns: 15 },
    );
  });

  it("the full engine, deep pockets, both settings", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 40, maxLength: 120 }), fc.boolean(), (seed, picks, fx) => void run(fullEngine, seed, picks, true, fx)),
      { numRuns: 10 },
    );
  });

  it("replays identically", () => {
    const picks = Array.from({ length: 150 }, (_, i) => (i * 2654435761) >>> 3);
    const a = run(bEngine, 4242, picks, true, true);
    const b = run(bEngine, 4242, picks, true, true);
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });
});
