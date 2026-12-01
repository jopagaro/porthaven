/**
 * Rules edition 3, played out: four AI magnates (the AI package's standard rivals) play a game to
 * its end (the last solvent seat or an instant victory) with the engine's invariants checked after every action. Between the AI's
 * own moves a scripted hand asks the table for loans and bids on them, so the table's credit runs
 * in a real game. Checked throughout:
 *  - cash, shares, bonds and positions stay consistent (invariants M/S/B/L, on every apply);
 *  - no printed money: no landing fee ever leaves its payer below zero (the ledger refuses it),
 *    every shortfall on a landing waits in escrow as an unpaid claim, the escrow never runs
 *    negative, and no landlord is ever paid from escrow by a tenant who went bankrupt;
 *  - the Exchequer writes nothing off at any bankruptcy;
 *  - the quarter clock and the lap pay follow the solvent seats.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, makeConfig, roundsPerQuarter, stipendCents, type Action, type ApplyOptions, type Engine, type GameEvent, type GameState, type SeatId } from "../../src/index";
import { createAiDriver, rivalBrain, type Brain } from "../../../ai/src/index";

const base = createEngine(MODULES);
/** The real engine with the invariants checked on every apply (the AI driver asks for no checks). */
const checked: Engine = { ...base, apply: (s: GameState, a: Action, o?: ApplyOptions) => base.apply(s, a, { ...(o ?? {}), checkInvariants: true }) };

const UNPAID = "unpaidRent";

function play(seed: number): { state: GameState; stats: Record<string, number> } {
  const cfg = makeConfig({ seed, seatCount: 4, seats: [0, 1, 2, 3].map((i) => ({ kind: "ai" as const, name: `Rival ${i}` })) });
  let state = checked.newGame({ ...cfg, rulesVersion: 3 });
  const ids: SeatId[] = ["s0", "s1", "s2", "s3"];
  const rivals = ["ashgrove", "vell", "corran", "hollis"] as const;
  const brains: Partial<Record<SeatId, Brain>> = {};
  ids.forEach((id, i) => (brains[id] = rivalBrain(rivals[i]!, "normal")));
  const driver = createAiDriver(checked, brains);
  const stats: Record<string, number> = { actions: 0, asks: 0, bids: 0, notes: 0, bankLoans: 0, lapsed: 0, unpaid: 0, settled: 0, levy: 0, bankruptcies: 0, forfeits: 0, writtenOff: 0 };
  let scriptedTurn = -1;

  const note = (events: GameEvent[]): void => {
    for (const e of events) {
      if (e.type === "property/rentPaid") {
        if (e.unpaidCents) stats.unpaid! += 1;
        if (e.levyCents) stats.levy! += e.levyCents;
      } else if (e.type === "property/unpaidRentSettled") {
        stats.settled! += 1;
        expect(state.seats.find((s) => s.id === e.payer)?.status).toBe("active");
      } else if (e.type === "banking/tableSettled") {
        if (e.lender === "MBP") stats.bankLoans! += 1;
        else if (e.lender) stats.notes! += 1;
        else stats.lapsed! += 1;
      } else if (e.type === "banking/pledgeForfeited") stats.forfeits! += 1;
      else if (e.type === "core/journal" && e.entry.reason === "banking:writeOff") stats.writtenOff! += e.entry.postings.reduce((x, p) => x + p.cents, 0);
      else if (e.type === "core/seatBankrupt") stats.bankruptcies! += 1;
      else if (e.type === "core/stipendPaid") {
        const solvent = state.seats.filter((s) => s.status === "active").length;
        expect(e.cents).toBe(stipendCents(Math.max(2, solvent)));
      }
      else if (e.type === "core/quarterStarted") {
        const solvent = state.seats.filter((s) => s.status === "active").length;
        if (solvent >= 2) expect(state.clock.roundsPerQuarter).toBe(roundsPerQuarter(solvent));
      }
    }
  };

  /** Once a turn, at the desk: the active seat asks the table (every third turn) or bids on an open request. */
  const scripted = (): boolean => {
    const t = state.turn;
    if (state.pending.length > 0 || t.phase !== "desk" || scriptedTurn === t.turnNumber) return false;
    scriptedTurn = t.turnNumber;
    const docket = checked.docket(state, t.active);
    const want = t.turnNumber % 3 === 0 ? docket.find((d) => d.action.type === "banking/askTable") : docket.find((d) => d.action.type === "banking/bidLoan");
    if (!want) return false;
    const r = checked.apply(state, want.action);
    state = r.state;
    note(r.events);
    if (want.action.type === "banking/askTable") stats.asks! += 1;
    else stats.bids! += 1;
    return true;
  };

  for (let i = 0; i < 120_000 && state.status === "playing"; i++) {
    if (scripted()) continue;
    const r = driver.step(state);
    if (!r) throw new Error(`no actor at turn ${state.turn.turnNumber} (${state.turn.phase})`);
    state = r.state;
    stats.actions! += 1;
    note(r.events);
    expect(state.ledger.cash.ESCROW ?? 0).toBeGreaterThanOrEqual(0);
  }
  // Every unpaid claim is settled, defaulted with a bankrupt tenant, or still open against a solvent one.
  for (const p of Object.values(state.positions)) {
    if (p.kind !== UNPAID) continue;
    const tenant = state.seats.find((s) => s.id === p.debtor)!;
    if (p.status === "open") expect(tenant.status).toBe("active");
    if (p.status === "defaulted") expect(tenant.status).toBe("bankrupt");
  }
  return { state, stats };
}

describe("edition 3: a four-seat AI game played to the end", () => {
  for (const seed of [31, 32, 33]) {
    it(`seed ${seed}: the game ends, with invariants on every action and no printed money`, () => {
      const { state, stats } = play(seed);
      expect(state.status).toBe("over");
      // The Exchequer writes nothing off: every bankrupt estate covered its own negative cash.
      expect(stats.writtenOff).toBe(0);
      expect(stats.asks).toBeGreaterThan(0);
      expect(stats.notes! + stats.bankLoans! + stats.lapsed!).toBeGreaterThan(0);
    }, 600_000);
  }
});
