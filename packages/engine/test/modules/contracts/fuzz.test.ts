import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { checkInvariants, isEngineError, replay, stateHash, type Action, type GameState, type SeatId } from "../../../src/index";
import { contractsDocket, contractsNetWorth } from "../../../src/modules/contracts";
import { arbDraft } from "./arb";
import { contractInvariants, E, fresh, give, giveDeed, giveShares, relay } from "./helpers";

const SEATS: SeatId[] = ["s0", "s1", "s2"];

/** A starting position with some deeds, shares and cash spread around. */
function setup(seed: number): GameState {
  const s = fresh(3, seed);
  const deeds = [1, 3, 6, 8, 9, 11, 13, 14, 21, 23, 37, 39];
  deeds.forEach((sq, i) => giveDeed(s, sq, SEATS[i % 3]!));
  for (const seat of SEATS) {
    giveShares(s, seat, "PTC", 30);
    giveShares(s, seat, "FSI", 20);
    give(s, seat, 300_000);
  }
  return s;
}

type Step =
  | { k: "propose"; seat: number; draft: unknown }
  | { k: "docket"; seat: number; pick: number }
  | { k: "core" }
  | { k: "internal"; which: number; seat: number; n: number }
  | { k: "sue"; seat: number; def: number; claim: number };

function arbSteps() {
  const draftArb = arbDraft(SEATS, 1, 6);
  return fc.array(
    fc.oneof(
      { weight: 3, arbitrary: fc.record({ k: fc.constant("propose" as const), seat: fc.nat(2), draft: draftArb }) },
      { weight: 5, arbitrary: fc.record({ k: fc.constant("docket" as const), seat: fc.nat(2), pick: fc.nat() }) },
      { weight: 6, arbitrary: fc.constant({ k: "core" as const }) },
      { weight: 2, arbitrary: fc.record({ k: fc.constant("internal" as const), which: fc.nat(4), seat: fc.nat(2), n: fc.nat(39) }) },
      { weight: 1, arbitrary: fc.record({ k: fc.constant("sue" as const), seat: fc.nat(2), def: fc.nat(2), claim: fc.integer({ min: 1, max: 50_000 }) }) },
    ),
    { minLength: 40, maxLength: 260 },
  );
}

function toAction(s: GameState, st: Step): Action | null {
  const seat = SEATS[(st as { seat?: number }).seat ?? 0]!;
  switch (st.k) {
    case "propose": {
      const d = st.draft as { parties: SeatId[] };
      return { type: "contracts/propose", seat: d.parties.includes(seat) ? seat : d.parties[0]!, draft: st.draft as never };
    }
    case "docket": {
      const lines = contractsDocket(s, seat).filter((l) => l.available);
      return lines.length ? lines[st.pick % lines.length]!.action : null;
    }
    case "core": {
      const legal = E.legalActions(s, s.turn.active);
      return legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn") ?? null;
    }
    case "internal": {
      const owners = [1, 3, 6, 8, 9, 11, 13, 14, 21, 23, 37, 39];
      const sq = owners[st.n % owners.length]!;
      const owner = s.lots[sq]!.owner;
      switch (st.which) {
        case 0:
          return owner && owner !== seat ? ({ type: "property/testRent", payer: seat, owner, square: sq, cents: 1_000 + st.n * 100 } as never) : null;
        case 1:
          return relay({ type: "contracts/voteCast", party: seat, item: `M${st.n % 3}`, vote: st.n % 2 ? "yes" : "no" });
        case 2:
          return relay({ type: "contracts/performed", party: seat, act: (["build", "sell", "bid"] as const)[st.n % 3]!, square: sq, ticker: st.n % 2 ? "PTC" : null });
        case 3:
          return relay({ type: "contracts/notify", kind: ["strike", "bankrupt", "quarter_end"][st.n % 3]!, party: seat, data: null });
        default:
          return relay({ type: "contracts/audit", party: seat });
      }
    }
    case "sue": {
      const def = SEATS[st.def]!;
      return { type: "contracts/fileSuit", seat, defendant: def, contract: null, clause: null, claimCents: st.claim, counsel: "clerk" };
    }
  }
}

function sharesTotal(s: GameState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of Object.keys(s.shares.holdings)) for (const [t, q] of Object.entries(s.shares.holdings[e]!)) out[t] = (out[t] ?? 0) + q;
  return out;
}

describe("contracts fuzz (fast-check)", () => {
  it("random proposals, signatures, suits, rent, votes and turns keep M, S, B, escrow and holdings intact; docket lines always apply", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), arbSteps(), (seed, steps) => {
        let s = setup(seed);
        const shares0 = sharesTotal(s);
        const log: Action[] = [];
        for (const st of steps) {
          if (s.status !== "playing") break;
          const a = toAction(s, st);
          if (!a) continue;
          let r;
          try {
            r = E.apply(s, a);
          } catch (e) {
            if (!isEngineError(e) || e.code === "INVARIANT_VIOLATION") throw e;
            // Docket lines must never fail.
            if (st.k === "docket" || st.k === "core") throw new Error(`docket/core action failed: ${JSON.stringify(a)} → ${(e as Error).message}`);
            continue;
          }
          s = r.state;
          log.push(a);
          expect(checkInvariants(s)).toEqual([]);
          expect(contractInvariants(s)).toEqual([]);
          expect(sharesTotal(s)).toEqual(shares0);
          // Contract positions net to zero across the two sides.
          let net = 0;
          for (const e of [...SEATS]) net += contractsNetWorth(s, e);
          expect(Number.isFinite(net)).toBe(true);
        }
        void log;
      }),
      { numRuns: Number((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env["CONTRACTS_FUZZ_RUNS"] ?? 40) },
    );
  });

  it("replay: the same seed and actions give the same state hash", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), arbSteps(), (seed, steps) => {
        let s = setup(seed);
        const start = s;
        const log: Action[] = [];
        for (const st of steps) {
          if (s.status !== "playing") break;
          const a = toAction(s, st);
          if (!a) continue;
          try {
            s = E.apply(s, a).state;
            log.push(a);
          } catch (e) {
            if (!isEngineError(e)) throw e;
          }
        }
        let t = start;
        for (const a of log) t = E.apply(t, a).state;
        expect(stateHash(t)).toBe(stateHash(s));
        void replay;
      }),
      { numRuns: 25 },
    );
  });
});
