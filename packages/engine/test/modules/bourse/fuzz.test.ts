/**
 * Property tests over random play: every Docket action the bourse lists applies
 * without error, and cash (M), shares (S) and bonds (B) are conserved after every
 * action (the reducer asserts the invariants), with no negative holdings.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { isEngineError, type Action, type Engine, type GameState } from "../../../src/index";
import { availableBourseActions } from "../../../src/modules/bourse/docket";
import { bEngine, fullEngine, expectClean, giveCash, setQuarter, start } from "./helpers";

function noNegativeHoldings(s: GameState): void {
  for (const book of Object.values(s.shares.holdings)) for (const q of Object.values(book)) expect(q).toBeGreaterThan(0);
  for (const book of Object.values(s.bonds.holdings)) for (const q of Object.values(book)) expect(q).toBeGreaterThan(0);
  for (const p of Object.values(s.positions)) {
    if (p.module !== "bourse" || p.status !== "open") continue;
    if (p.kind === "short") {
      expect(Number(p.terms.qty)).toBeGreaterThan(0);
      expect(Number(p.terms.collateralCents)).toBeGreaterThanOrEqual(0);
    }
    if (p.kind === "margin" && p.collateral?.kind === "shares")
      expect(p.collateral.qty).toBeLessThanOrEqual(s.shares.holdings[p.debtor]?.[p.collateral.ticker] ?? 0);
  }
  expect(s.ledger.cash.ESCROW).toBeGreaterThanOrEqual(0);
}

function run(engine: Engine, seed: number, picks: number[], richLateGame: boolean): void {
  let s = start(seed, 3 + (seed % 4), engine);
  if (richLateGame) {
    s = setQuarter(s, 5);
    for (const seat of s.seats) s = giveCash(s, seat.id, 400_000);
  }
  for (const r of picks) {
    if (s.status !== "playing") break;
    const seat = r % 7 === 0 ? s.seats[(r >> 3) % s.seats.length]!.id : s.turn.active;
    const mine = availableBourseActions(s, seat).map((i) => i.action);
    const others = engine.legalActions(s, seat).filter((a) => !a.type.startsWith("bourse/"));
    const pool: Action[] = r % 3 === 0 && mine.length ? mine : others.length ? others : mine;
    if (pool.length === 0) {
      // Nothing for this seat: let the active seat move on.
      const act = engine.legalActions(s, s.turn.active);
      if (act.length === 0) break;
      s = engine.apply(s, act[r % act.length]!).state;
      continue;
    }
    const a = pool[(r >> 2) % pool.length]!;
    try {
      s = engine.apply(s, a).state;
    } catch (e) {
      // A bourse Docket item must always apply; other modules' items are theirs to keep honest.
      if (a.type.startsWith("bourse/") || !isEngineError(e) || e.code === "INVARIANT_VIOLATION") throw e;
    }
    noNegativeHoldings(s);
  }
  expectClean(s);
}

describe("random play keeps M, S, B and the Docket contract", () => {
  it("bourse + macro (other modules stubbed), quarter 1", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 50, maxLength: 160 }), (seed, picks) => run(bEngine, seed, picks, false)),
      { numRuns: 20 },
    );
  });

  it("bourse + macro, later in the game with deep pockets (shorts, IPOs, takeovers, player bonds)", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 50, maxLength: 160 }), (seed, picks) => run(bEngine, seed, picks, true)),
      { numRuns: 20 },
    );
  });

  it("the full engine with every real module", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 1e6 }), fc.array(fc.nat(), { minLength: 40, maxLength: 120 }), (seed, picks) => run(fullEngine, seed, picks, true)),
      { numRuns: 10 },
    );
  });

  it("replay determinism with bourse trading in the log", () => {
    const actions: Action[] = [];
    let s = start(9);
    const config = s.config;
    for (let i = 0; i < 200 && s.status === "playing"; i++) {
      const mine = availableBourseActions(s, s.turn.active).map((x) => x.action);
      const legal = bEngine.legalActions(s, s.turn.active);
      const a = i % 4 === 0 && mine.length ? mine[i % mine.length]! : legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
      actions.push(a);
      s = bEngine.apply(s, a).state;
    }
    expect(bEngine.replay(config, actions)).toEqual(s);
    expect(JSON.parse(JSON.stringify(s))).toEqual(s);
  });
});

describe("a long, well-funded game exercises the whole module", () => {
  it.each([bEngine, fullEngine].map((e, i) => [i === 0 ? "stubbed" : "full", e] as const))("%s engine", (_n, engine) => {
    let s = start(4242, 4, engine);
    s = setQuarter(s, 5);
    for (const seat of s.seats) s = giveCash(s, seat.id, 800_000);
    const q0 = s.clock.quarter;
    const kinds = new Set<string>();
    let x = 12345;
    for (let i = 0; i < (engine === bEngine ? 1500 : 500) && s.status === "playing"; i++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      const seat = x % 5 === 0 ? s.seats[(x >>> 8) % s.seats.length]!.id : s.turn.active;
      const mine = availableBourseActions(s, seat).map((d) => d.action);
      const legal = engine.legalActions(s, seat);
      const others = legal.filter((a) => !a.type.startsWith("bourse/"));
      const core = legal.filter((a) => a.type.startsWith("core/"));
      const pool = x % 4 === 0 && mine.length ? mine : core.length && x % 3 !== 0 ? core : others.length ? others : mine;
      if (!pool.length) {
        const act = engine.legalActions(s, s.turn.active);
        if (!act.length) break;
        s = engine.apply(s, act[0]!).state;
        continue;
      }
      const a = pool[(x >>> 4) % pool.length]!;
      try {
        s = engine.apply(s, a).state;
        if (a.type.startsWith("bourse/")) kinds.add(a.type);
      } catch (e) {
        if (a.type.startsWith("bourse/") || !isEngineError(e) || e.code === "INVARIANT_VIOLATION") throw e;
      }
      noNegativeHoldings(s);
    }
    // (The full engine's other modules raise many decisions of their own, so only the stubbed game must reach later quarters.)
    if (engine === bEngine) expect(s.clock.quarter).toBeGreaterThan(q0 + 1);
    for (const k of ["bourse/buy", "bourse/sell", "bourse/short", "bourse/buyBond"]) expect(kinds).toContain(k);
    expectClean(s);
  });
});
