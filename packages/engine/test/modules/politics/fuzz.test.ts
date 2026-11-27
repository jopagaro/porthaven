import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { checkInvariants, makeConfig, stateHash, type Action, type Engine, type GameState } from "../../../src/index";
import { disposition } from "../../../src/modules/politics/council";
import { politicsDocket } from "../../../src/modules/politics";
import { fund, own, pEngine } from "./helpers";

/** Play `steps` actions, choosing among ALL legal actions (politics included) by the given choices. */
function play(eng: Engine, s: GameState, choices: number[], log: Action[]): GameState {
  for (const c of choices) {
    if (s.status !== "playing") break;
    const legal = eng.legalActions(s, s.turn.active);
    if (legal.length === 0) throw new Error(`no legal action in ${s.turn.phase}`);
    // Bias toward progress so quarters actually pass: core actions half the time.
    const core = legal.filter((a) => a.type.startsWith("core/"));
    const pool = c % 2 === 0 && core.length ? core : legal;
    const a = pool[Math.floor(c / 2) % pool.length]!;
    log.push(a);
    s = eng.apply(s, a).state;
    checkPoliticsInvariants(s);
  }
  return s;
}

function checkPoliticsInvariants(s: GameState): void {
  expect(checkInvariants(s)).toEqual([]);
  const p = s.modules.politics;
  expect(p.mood).toBeGreaterThanOrEqual(0);
  expect(p.mood).toBeLessThanOrEqual(100);
  for (const seat of s.seats) {
    const sp = p.seats[seat.id]!;
    expect(sp.reputation).toBeGreaterThanOrEqual(0);
    expect(sp.reputation).toBeLessThanOrEqual(100);
    expect(sp.scandal).toBeGreaterThanOrEqual(0);
    expect(sp.scandal).toBeLessThanOrEqual(100);
    for (const c of p.councillors) {
      const d = disposition(s, c, seat.id);
      expect(d).toBeGreaterThanOrEqual(-50);
      expect(d).toBeLessThanOrEqual(50);
    }
  }
  // Escrow holds exactly the open tender deposits; nobody holds negative shares or bonds.
  const deposits = p.tenders.reduce((a, t) => a + t.bids.reduce((b, x) => b + x.feeCents, 0), 0);
  expect(s.ledger.cash.ESCROW).toBe(deposits);
  for (const e of Object.keys(s.shares.holdings)) for (const q of Object.values(s.shares.holdings[e]!)) expect(q).toBeGreaterThan(0);
  for (const e of Object.keys(s.bonds.holdings)) for (const q of Object.values(s.bonds.holdings[e]!)) expect(q).toBeGreaterThan(0);
  for (const u of Object.values(p.utilities)) expect(u.tBp).toBeGreaterThanOrEqual(1000);
  expect(p.policeBudgetCrimeDelta).toBe(p.policeLevel === 0 ? 0 : -p.policeLevel);
}

function seeded(seed: number): GameState {
  let s = pEngine.newGame(makeConfig({ seatCount: 4, seed, length: "sprint" }));
  // Hand out some deeds so utility and ward motions are reachable.
  s = own(own(own(own(s, 12, "s0"), 24, "s1"), 28, "s2"), 1, "s3", 2);
  for (const seat of ["s0", "s1", "s2", "s3"] as const) s = fund(s, seat, 500_000);
  return s;
}

describe("politics fuzz (fast-check)", () => {
  it("random legal actions keep M, S, B and every politics invariant; replay is exact", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.array(fc.nat(10_000), { minLength: 50, maxLength: 260 }), (seed, choices) => {
        const log: Action[] = [];
        const start = seeded(seed);
        const end = play(pEngine, start, choices, log);
        let again = start;
        for (const a of log) again = pEngine.apply(again, a).state;
        expect(stateHash(again)).toBe(stateHash(end));
      }),
      { numRuns: 15 },
    );
  });

  it("every Docket line that says it is available applies without error", () => {
    let s = seeded(77);
    for (let i = 0; i < 80 && s.status === "playing"; i++) {
      for (const it of politicsDocket(s, s.turn.active)) {
        if (it.available) expect(() => pEngine.apply(s, it.action)).not.toThrow();
        else expect(it.reason).toBeTruthy();
      }
      const legal = pEngine.legalActions(s, s.turn.active);
      s = pEngine.apply(s, legal.find((a) => a.type === "core/roll") ?? legal.find((a) => a.type === "core/endTurn") ?? legal[0]!).state;
    }
  });
});
