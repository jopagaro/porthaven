/**
 * Rules edition 3, random play: seeded bots pick from every action the engine lists (asking the
 * table, bidding, withdrawing, rescues, deals, building, demolishing…) for a few quarters. Every
 * listed action must apply without error, and the invariants hold after every action.
 */
import { describe, expect, it } from "vitest";
import { isEngineError, makeConfig, type Action, type GameState, type SeatId } from "../../src/index";
import { botRng, realEngine } from "./sim";

function play(seed: number, maxQuarters = 6): { state: GameState; errors: string[]; asked: number } {
  const rnd = botRng(seed);
  const cfg = makeConfig({ seed, seatCount: 4, seats: [0, 1, 2, 3].map((i) => ({ kind: "human" as const, name: `P${i}` })) });
  let s = realEngine.newGame({ ...cfg, rulesVersion: 3 });
  const errors: string[] = [];
  let asked = 0;
  let extra = 0;
  let turn = -1;
  for (let i = 0; i < 20_000 && s.status === "playing" && s.clock.quarter <= maxQuarters; i++) {
    if (s.turn.turnNumber !== turn) {
      turn = s.turn.turnNumber;
      extra = 0;
    }
    let cands: Action[] = [];
    if (s.pending.length > 0) {
      const p = s.pending[0]!;
      for (const seat of p.seats) cands.push(...realEngine.legalActions(s, seat).filter((a) => a.type.startsWith(`${p.module}/`)));
      if (cands.length === 0) for (const seat of p.seats) cands.push(...realEngine.legalActions(s, seat as SeatId).filter((a) => !a.type.startsWith("core/")));
    } else {
      const all = realEngine.legalActions(s, s.turn.active);
      const core = all.filter((a) => a.type.startsWith("core/"));
      const other = all.filter((a) => !a.type.startsWith("core/"));
      cands = other.length && extra < 4 && rnd() < 0.5 ? other : core.length ? core : other;
      if (cands === other) extra += 1;
    }
    if (cands.length === 0) throw new Error(`stuck in ${s.turn.phase}`);
    const a = cands[Math.floor(rnd() * cands.length)]!;
    try {
      s = realEngine.apply(s, a, { checkInvariants: true }).state;
      if (a.type === "banking/askTable") asked += 1;
    } catch (e) {
      if (!isEngineError(e) || e.code === "INVARIANT_VIOLATION") throw e;
      errors.push(`${a.type}: ${e.code} ${e.message}`);
    }
    expect(s.ledger.cash.ESCROW ?? 0).toBeGreaterThanOrEqual(0);
  }
  return { state: s, errors, asked };
}

describe("edition 3: random play applies every listed action", () => {
  for (const seed of [301, 302, 303, 304]) {
    it(`seed ${seed}`, () => {
      const r = play(seed);
      expect(r.errors).toEqual([]);
      expect(r.state.clock.quarter).toBeGreaterThan(3);
    }, 300_000);
  }
});
