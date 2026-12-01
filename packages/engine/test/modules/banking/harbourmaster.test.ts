import { describe, expect, it } from "vitest";
import { createEngine, defineModule, harbourmasterBalance, type GameState, type SeatId } from "../../../src/index";
import { bankingModule } from "../../../src/modules/banking";
import { bankingPositions, computeCreditScore, hasBrokenFingers, hmCapacity, hmLoanOf, inHiding, loanTerms, owedNow } from "../../../src/modules/banking";
import { bpOf } from "../../../src/modules/banking/common";
import { act, bankOnly, fresh, giveShares, ofType, own, playUntil, setCash, toNextQuarter } from "./helpers";
import { applyAs } from "../../helpers/turn";

function lastRoundS1Desk(x: GameState): boolean {
  return x.clock.round === x.clock.roundsPerQuarter && x.turn.active === "s1" && x.turn.phase === "desk";
}

describe("the Harbourmaster's terms (GAME_DESIGN §7.1, ECONOMY_MATH §5.5)", () => {
  it("lends instantly up to min(30% of visible assets, ƒ3,000), off the books", () => {
    let s = fresh();
    expect(hmCapacity(s, "s0")).toBe(60_000); // 30% of ƒ2,000
    const scoreBefore = computeCreditScore(s, "s0");
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 60_000 }).state;
    expect(s.ledger.cash.s0).toBe(260_000);
    expect(s.ledger.cash.HARBOURMASTER).toBe(-60_000);
    const p = hmLoanOf(s, "s0")!;
    expect(loanTerms(p).rateBp / 4).toBe(2500);
    expect(loanTerms(p).dueQuarter).toBe(2);
    const after = computeCreditScore(s, "s0");
    expect(after.debt).toBe(scoreBefore.debt); // invisible to the score
    expect(after.hiddenDebt).toBe(60_000);
    expect(bankOnly.netWorth(s, "s0")).toBe(200_000); // but on net worth
    expect(() => bankOnly.apply(s, { type: "banking/hmBorrow", seat: "s0", cents: 100_000 })).toThrow(/go to/);
    // the cap is ƒ3,000
    setCash(s, "s0", 5_000_000);
    expect(hmCapacity(s, "s0")).toBe(300_000 - owedNow(s, p));
  });

  it("Harbour Rat pays 15% a quarter", () => {
    let s = fresh({ backgrounds: ["harbourRat", null] });
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 10_000 }).state;
    expect(loanTerms(hmLoanOf(s, "s0")!).rateBp / 4).toBe(1500);
  });

  it("compounds 25% at each quarter-end; rollover pays interest only and adds 5 points (cap 40%)", () => {
    let s = fresh();
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 50_000 }).state;
    const id = hmLoanOf(s, "s0")!.id;
    s = toNextQuarter(bankOnly, s).state;
    expect(s.positions[id]!.principal).toBe(harbourmasterBalance(50_000, 1)); // 625.00, not yet due
    // due at the end of Q2: rolls over (interest only), rate 30%
    s = playUntil(bankOnly, s, lastRoundS1Desk).state;
    setCash(s, "s0", 1_000_000);
    let r = toNextQuarter(bankOnly, s);
    s = r.state;
    const roll = ofType(r.events, "banking/hmRollover")[0]!;
    expect(roll.interest).toBe(15_625);
    expect(roll.rateQBp).toBe(3000);
    expect(s.positions[id]!.principal).toBe(62_500);
    for (const expected of [3500, 4000, 4000]) {
      s = playUntil(bankOnly, s, lastRoundS1Desk).state;
      setCash(s, "s0", 1_000_000);
      r = toNextQuarter(bankOnly, s);
      s = r.state;
      expect(ofType(r.events, "banking/hmRollover")[0]!.rateQBp).toBe(expected);
    }
  });

  it("the ECONOMY_MATH §5.5 table on posted (rounded) values: 1,000 → 1,250 → 1,562.50 → 1,953.12 → 2,441.40", () => {
    // The doc's table prints 2,441.41 (1,953.125 × 1.25 unrounded); its note says the posted 1,953.12 is used going forward.
    expect([0, 1, 2, 3, 4].map((q) => harbourmasterBalance(100_000, q))).toEqual([100_000, 125_000, 156_250, 195_312, 244_140]);
  });
});

describe("the escalation ladder (GAME_DESIGN §7.2)", () => {
  function defaulted(): GameState {
    let s = fresh();
    own(s, "s0", [1, 3, 37]); // Docks deeds (undeveloped) + Crown Terrace
    s.lots[37]!.level = 3;
    s.lots[37]!.buildSpend = 60_000;
    giveShares(s, "s0", "PTC", 10);
    s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 50_000 }).state;
    s = act(bankOnly, s, { type: "banking/hmSetRollover", seat: "s0", auto: false }).state;
    s = toNextQuarter(bankOnly, s).state; // Q1 end: capitalised
    s = playUntil(bankOnly, s, lastRoundS1Desk).state;
    setCash(s, "s0", 50_000); // ƒ500 cannot clear the ƒ781.25 bullet (rollover off: it would be collected in full)
    const r = toNextQuarter(bankOnly, s); // Q2 end: due, no rollover, can't pay → rung 1
    const rung1 = ofType(r.events, "banking/hmRung")[0]!;
    expect(rung1.rung).toBe(1);
    return r.state;
  }

  it("rung 1 adds a 10% late fee; each further turn climbs a rung; rung 2 has no skipped turn", () => {
    let s = defaulted();
    const p = hmLoanOf(s, "s0")!;
    // 500 × 1.25 = 625, × 1.25 = 781.25, + 10% fee (78.125 → 78.12 half-even) = 859.37
    expect(owedNow(s, p)).toBe(85_937);
    expect(loanTerms(p).rung).toBe(1);
    // s0's next turn: rung 2 at close of business (doctor's bill, Broken Fingers 2 turns, no skipped turn)
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase === "desk").state;
    expect(s.turn.rolled).toBe(false); // still takes the turn
    const cashBefore = s.ledger.cash.s0!;
    let r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    s = r.state;
    const rung2 = ofType(r.events, "banking/hmRung").find((e) => e.rung === 2)!;
    expect(rung2).toBeTruthy();
    expect(hasBrokenFingers(s, "s0")).toBe(true);
    expect(s.modules.banking.hm.seats.s0!.brokenFingersTurns).toBe(2);
    expect(s.ledger.cash.s0!).toBeLessThanOrEqual(cashBefore - 5_000 + 30_000); // ƒ50 doctor (stipend may arrive)
    // rung 3: repossession of the largest stock holding first
    r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk" && x.turn.turnNumber > s.turn.turnNumber);
    s = r.state;
    const rung3 = ofType(r.events, "banking/hmRung").find((e) => e.rung === 3)!;
    expect(rung3.detail).toMatch(/PTC/);
    expect(s.shares.holdings.s0?.PTC ?? 0).toBe(0);
    expect(s.modules.banking.hm.seats.s0!.brokenFingersTurns).toBe(1);
    // rung 4: arson drops the best building two levels
    r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk" && x.turn.turnNumber > s.turn.turnNumber);
    s = r.state;
    expect(ofType(r.events, "banking/hmRung").find((e) => e.rung === 4)).toBeTruthy();
    expect(s.lots[37]!.level).toBe(1);
    expect(s.lots[37]!.buildSpend).toBe(20_000);
    // rung 5: In Hiding, persona non grata, debt sale auction to the other seats
    r = playUntil(bankOnly, s, (x) => x.pending.length > 0);
    s = r.state;
    expect(ofType(r.events, "banking/hmRung").find((e) => e.rung === 5)).toBeTruthy();
    expect(inHiding(s, "s0")).toBe(true);
    expect(s.pending[0]!.kind).toBe("hmDebtSale");
    const face = owedNow(s, hmLoanOf(s, "s0")!);
    setCash(s, "s1", 1_000_000);
    r = act(bankOnly, s, { type: "banking/sealedBid", seat: "s1", auction: s.pending[0]!.id, bids: { debt: 40_000 } });
    s = r.state;
    expect(hmLoanOf(s, "s0")).toBeNull();
    const [note] = bankingPositions(s, { debtor: "s0", loan: "hmNote" });
    expect(note!.creditor).toBe("s1");
    expect(note!.principal).toBe(face);
    expect(loanTerms(note!).rateBp).toBe(6000);
    expect(s.ledger.cash.s1).toBe(1_000_000 - 40_000);
    // In Hiding: the next two turns are skipped (rolled = true at the desk)
    s = playUntil(bankOnly, s, (x) => x.turn.active === "s0" && x.turn.phase !== "morningPost").state;
    expect(s.turn.rolled).toBe(true);
    expect(() => bankOnly.apply(s, { type: "banking/hmBorrow", seat: "s0", cents: 100 })).toThrow();
  });

  it("rung 5 with no buyer: he keeps a note capped at what was owed + 15%, no interest, repayable in one sum", () => {
    let s = defaulted();
    let r = playUntil(bankOnly, s, (x) => x.pending.length > 0 && x.pending[0]!.kind === "hmDebtSale");
    s = r.state;
    const face = owedNow(s, hmLoanOf(s, "s0")!);
    for (const seat of [...s.pending[0]!.seats]) {
      if (!s.pending.length) break;
      s = act(bankOnly, s, { type: "banking/sealedBid", seat, auction: s.pending[0]!.id, bids: { debt: 0 } }).state;
    }
    expect(hmLoanOf(s, "s0")).toBeNull();
    const [note] = bankingPositions(s, { debtor: "s0", loan: "hmNote" });
    expect(note!.creditor).toBe("HARBOURMASTER");
    expect(note!.principal).toBe(face + bpOf(face, 1500));
    expect(loanTerms(note!).rateBp).toBe(0);
    expect(loanTerms(note!).calledDueQuarter).toBe(s.clock.quarter + 4);
    // a quarter later it has not grown
    s = toNextQuarter(bankOnly, s).state;
    expect(owedNow(s, s.positions[note!.id]!)).toBe(face + bpOf(face, 1500));
    // and one lump sum clears it
    setCash(s, "s0", 5_000_000);
    s = act(bankOnly, s, { type: "banking/repay", seat: "s0", position: note!.id, cents: face + bpOf(face, 1500) }).state;
    expect(s.positions[note!.id]!.status).toBe("closed");
  });

  it("paying in full at any rung stops the ladder", () => {
    let s = defaulted();
    const p = hmLoanOf(s, "s0")!;
    setCash(s, "s0", 1_000_000);
    s = act(bankOnly, s, { type: "banking/repay", seat: "s0", position: p.id, cents: owedNow(s, p) }).state;
    expect(s.positions[p.id]!.status).toBe("closed");
    const r = playUntil(bankOnly, s, (x) => x.turn.turnNumber > s.turn.turnNumber + 4);
    expect(ofType(r.events, "banking/hmRung")).toEqual([]);
  });

  it("bodyguards block the Visit (a scuffle, no Broken Fingers)", () => {
    let s = defaulted();
    setCash(s, "s0", 100_000);
    s = act(bankOnly, s, { type: "banking/hireBodyguards", seat: "s0" }).state;
    const r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk" && x.turn.turnNumber > s.turn.turnNumber);
    expect(ofType(r.events, "banking/hmRung").find((e) => e.rung === 2)!.detail).toMatch(/scuffle/);
    expect(hasBrokenFingers(r.state, "s0")).toBe(false);
  });

  it("police payoff slows escalation to one rung per 2 turns", () => {
    let s = defaulted();
    setCash(s, "s0", 100_000);
    s = act(bankOnly, s, { type: "banking/payPoliceChief", seat: "s0" }).state;
    const start = s.turn.turnNumber;
    const r = playUntil(bankOnly, s, (x) => x.turn.turnNumber >= start + 4 && x.turn.phase === "desk");
    const rungs = ofType(r.events, "banking/hmRung").map((e) => e.rung);
    expect(rungs).toEqual([2]);
  });

  it("pay in kind at 60% of value if it covers the balance", () => {
    let s = defaulted();
    const p = hmLoanOf(s, "s0")!;
    expect(() => bankOnly.apply(s, { type: "banking/hmPayInKind", seat: "s0", asset: { kind: "lot", square: 1 } })).toThrow(/60%/);
    own(s, "s0", [39]);
    s.lots[39]!.buildSpend = 200_000; // assessed ƒ2,370 → 60% = ƒ1,422 ≥ balance
    s = act(bankOnly, s, { type: "banking/hmPayInKind", seat: "s0", asset: { kind: "lot", square: 39 } }).state;
    expect(s.positions[p.id]!.status).toBe("closed");
    expect(s.lots[39]!.owner).toBeNull();
  });

  it("reporting him: success erases the debt and he vanishes; failure jumps to Arson", () => {
    let wins = 0;
    let losses = 0;
    for (let seed = 1; seed <= 12; seed++) {
      let s = fresh({ seed });
      own(s, "s0", [37]);
      s.lots[37]!.level = 2;
      s.lots[37]!.buildSpend = 40_000;
      s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 10_000 }).state;
      const r = act(bankOnly, s, { type: "banking/hmReport", seat: "s0" });
      const rep = ofType(r.events, "banking/hmReported")[0]!;
      expect(rep.chancePct).toBe(40);
      if (rep.success) {
        wins++;
        expect(hmLoanOf(r.state, "s0")).toBeNull();
        expect(r.state.modules.banking.hm.vanishedUntilQuarter).toBe(5);
        expect(() => applyAs(bankOnly, r.state, { type: "banking/hmBorrow", seat: "s1", cents: 100 })).toThrow(/vanished/);
      } else {
        losses++;
        expect(loanTerms(hmLoanOf(r.state, "s0")!).rung).toBe(4);
        expect(r.state.lots[37]!.level).toBe(0);
      }
    }
    expect(wins).toBeGreaterThan(0);
    expect(losses).toBeGreaterThan(0);
  });

  it("an audit reveals the debt: it joins the score with a fraud mark, and Audited blocks new loans", () => {
    const auditor = defineModule({
      name: "events",
      initState: () => ({}) as never,
      handle(_s, a, ctx) {
        const x = a as unknown as { type: string; seat: SeatId };
        if (x.type !== "events/runAudit") ctx.fail("UNKNOWN_ACTION", "no");
        ctx.dispatch({ type: "banking/audit", seat: x.seat });
      },
    });
    const eng = createEngine([bankingModule, auditor]);
    let s = eng.newGame({ seats: [{ kind: "human" }, { kind: "human" }], seatCount: 2, seed: 3, rulesVersion: 2 });
    s = eng.apply(s, { type: "banking/hmBorrow", seat: "s0", cents: 50_000 }).state;
    const before = computeCreditScore(s, "s0");
    expect(() => eng.apply(s, { type: "banking/audit", seat: "s0" })).toThrow(/internal/);
    const r = eng.apply(s, { type: "events/runAudit", seat: "s0" } as never);
    s = r.state;
    expect(ofType(r.events, "banking/audited")[0]!.discoveredCents).toBe(50_000);
    const after = computeCreditScore(s, "s0");
    expect(after.debt).toBe(before.debt + 50_000);
    expect(after.fraudMarks).toBe(1);
    expect(after.scoreMilli).toBeLessThan(before.scoreMilli - 10_000);
    expect(() => eng.apply(s, { type: "banking/hmBorrow", seat: "s0", cents: 100 })).toThrow(/Audited/);
  });
});

describe("side jobs (§7.4)", () => {
  it("landing on a Docks street offers a crate; outcomes follow 70/20/10", () => {
    const outcomes: Record<string, number> = { paid: 0, seized: 0, caught: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      let s = fresh({ seed });
      s.modules.banking.hm.seats.s0!.smugglingOfferTurn = s.turn.turnNumber;
      const r = act(bankOnly, s, { type: "banking/smuggle", seat: "s0" });
      const e = ofType(r.events, "banking/smuggling")[0]!;
      outcomes[e.outcome]!++;
      if (e.outcome === "paid") {
        expect(e.cents % 100).toBe(0);
        expect(e.cents).toBeGreaterThanOrEqual(15_000);
        expect(e.cents).toBeLessThanOrEqual(40_000);
      }
      if (e.outcome === "caught") expect(r.state.seats[0]!.position).toBe(10);
      expect(r.state.modules.banking.hm.seats.s0!.favours).toBe(1);
      s = r.state;
      expect(() => bankOnly.apply(s, { type: "banking/smuggle", seat: "s0" })).toThrow(/No crate/);
    }
    expect(outcomes.paid).toBeGreaterThan(30);
    expect(outcomes.seized! + outcomes.caught!).toBeGreaterThan(5);
  });
});
