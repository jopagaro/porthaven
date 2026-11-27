import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { checkInvariants, stateHash, sumCash, type Action, type GameState } from "../../../src/index";
import { WARDS } from "../../../src/core/board";
import { effectiveLevel, mortgageOn, positionClaim, propertyPositions, zoningCap } from "../../../src/modules/property";
import { cfg, nextAction, propertyEngine } from "./helpers";

function snapshotSecurities(s: GameState) {
  return JSON.stringify({ shares: s.shares, bonds: s.bonds });
}

function checkPropertyInvariants(s: GameState): string[] {
  const errs: string[] = [];
  if (sumCash(s) !== 0) errs.push(`Σ cash ${sumCash(s)}`);
  for (const e of Object.keys(s.shares.holdings)) for (const t of Object.keys(s.shares.holdings[e]!)) if (s.shares.holdings[e]![t]! < 0) errs.push(`negative shares ${e}/${t}`);
  for (const e of Object.keys(s.bonds.holdings)) for (const b of Object.keys(s.bonds.holdings[e]!)) if (s.bonds.holdings[e]![b]! < 0) errs.push(`negative bonds ${e}/${b}`);
  for (const w of WARDS) {
    const owners = new Set(w.streets.map((sq) => s.lots[sq]!.owner));
    const levels = w.streets.map((sq) => effectiveLevel(s, sq));
    for (const sq of w.streets) if (effectiveLevel(s, sq) > zoningCap(s, w.id)) errs.push(`zoning broken on ${sq}`);
    if (owners.size === 1 && Math.max(...levels) - Math.min(...levels) > 1) errs.push(`uneven ward ${w.id}: ${levels}`);
  }
  for (const l of s.lots) {
    if (l.mortgaged !== (mortgageOn(s, l.square) !== null)) errs.push(`mortgage flag mismatch on ${l.square}`);
    if (l.buildSpend < 0) errs.push(`negative build spend on ${l.square}`);
    if (l.level > 0 && l.owner === null) errs.push(`city lot ${l.square} has buildings`);
  }
  for (const p of propertyPositions(s)) if (positionClaim(s, p) < 0 || p.principal < 0) errs.push(`negative claim ${p.id}`);
  for (const a of s.modules.property.auctions) if (a.pendingId !== null && !s.pending.some((p) => p.id === a.pendingId)) errs.push(`auction ${a.id} lost its pending`);
  for (const p of s.pending) if (p.module === "property" && p.kind !== "buyOrDecline" && !s.modules.property.auctions.some((a) => a.pendingId === p.id)) errs.push(`orphan pending ${p.id}`);
  return errs;
}

function play(seed: number, seats: number, ai: number[], choices: number[], rule: "classic" | "modern") {
  const eng = propertyEngine({ macro: { phase: ["recovery", "expansion", "boom", "overheating", "contraction", "bust"][seed % 6] } });
  let s = eng.newGame(cfg(seats, { ai, seed, mortgageRule: rule, length: "sprint" }));
  const securities = snapshotSecurities(s);
  const actions: Action[] = [];
  let k = 0;
  for (const c of choices) {
    if (s.status !== "playing") break;
    const a = nextAction(eng, s, (n) => (c + k++) % n);
    actions.push(a);
    s = eng.apply(s, a).state; // apply asserts the core invariants (M, S, B, integers, no NaN)
    expect(checkInvariants(s)).toEqual([]);
    expect(checkPropertyInvariants(s)).toEqual([]);
    expect(snapshotSecurities(s)).toBe(securities);
  }
  return { eng, s, actions, config: cfg(seats, { ai, seed, mortgageRule: rule, length: "sprint" }) };
}

describe("property fuzz through the full reducer", () => {
  it("random play keeps cash, securities and the property rules intact", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 0xffffffff }),
        fc.integer({ min: 2, max: 5 }),
        fc.array(fc.nat({ max: 1000 }), { minLength: 100, maxLength: 400 }),
        fc.constantFrom("classic" as const, "modern" as const),
        (seed, seats, choices, rule) => {
          const ai = Array.from({ length: seats }, (_, i) => i).filter((i) => (seed >> i) & 1);
          play(seed, seats, ai, choices, rule);
        },
      ),
      { numRuns: 25 },
    );
  });

  it("is deterministic: replaying the action log gives the same state hash", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.array(fc.nat({ max: 1000 }), { minLength: 50, maxLength: 250 }), (seed, choices) => {
        const { eng, s, actions, config } = play(seed, 4, [1, 3], choices, "modern");
        const again = eng.replay(config, actions);
        expect(stateHash(again)).toBe(stateHash(s));
      }),
      { numRuns: 10 },
    );
  });

  it("every Docket item for every seat applies without error", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0xffffffff }), fc.array(fc.nat({ max: 1000 }), { minLength: 30, maxLength: 200 }), (seed, choices) => {
        const { eng, s } = play(seed, 3, [2], choices, "modern");
        if (s.status !== "playing") return;
        for (const seat of ["s0", "s1", "s2"] as const) {
          for (const d of eng.docket(s, seat)) {
            const r = eng.apply(s, d.action);
            expect(checkPropertyInvariants(r.state)).toEqual([]);
          }
        }
      }),
      { numRuns: 15 },
    );
  });

  it("a whole sprint game with AI auctions and human choices finishes", () => {
    const { s } = play(2024, 4, [1, 2, 3], Array.from({ length: 6000 }, (_, i) => (i * 7919) % 1000), "modern");
    expect(s.clock.quarter).toBeGreaterThan(1);
    expect(s.lots.some((l) => l.owner !== null)).toBe(true);
  });
});
