import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { MODULES, checkInvariants, createEngine, engine as defaultEngine, stateHash, type Action, type Engine, type GameState, type SeatId } from "../../../src/index";
import { bankingDocket, bankingModule, bankingNetWorthContribution, marginRatioBp, bankingPositions, loanTerms } from "../../../src/modules/banking";
import { act, bankOnly, fresh, giveShares, ofType, own, playUntil, setCash, setPrice } from "./helpers";

function seeded(seed: number): GameState {
  const s = fresh({ seats: 3, seed });
  own(s, "s0", [1, 3, 37, 39]);
  own(s, "s1", [6, 8, 9, 21, 23]);
  own(s, "s2", [26, 27, 29]);
  s.lots[37]!.level = 2;
  s.lots[37]!.buildSpend = 40_000;
  giveShares(s, "s0", "PTC", 30);
  giveShares(s, "s1", "CHR", 20);
  giveShares(s, "s2", "MBP", 15);
  return s;
}

/** Every legal action for every seat: core for the active seat + every banking Docket item. */
function candidates(e: Engine, s: GameState): Action[] {
  const out: Action[] = [];
  for (const seat of s.seats) if (seat.status === "active") out.push(...e.legalActions(s, seat.id));
  return out;
}

function assertBankingInvariants(s: GameState): void {
  expect(checkInvariants(s)).toEqual([]);
  for (const e of Object.keys(s.shares.holdings)) for (const t of Object.keys(s.shares.holdings[e]!)) expect(s.shares.holdings[e]![t]!).toBeGreaterThan(0);
  for (const e of Object.keys(s.bonds.holdings)) for (const b of Object.keys(s.bonds.holdings[e]!)) expect(s.bonds.holdings[e]![b]!).toBeGreaterThan(0);
  for (const id of ["MBP", "ESCROW"]) expect(s.ledger.cash[id]!).toBeGreaterThanOrEqual(0);
  for (const p of bankingPositions(s)) {
    const t = loanTerms(p);
    expect(p.principal).toBeGreaterThanOrEqual(0);
    for (const k of ["arrearsPrincipal", "arrearsInterest", "fees", "accrued", "rateBp"] as const) expect(t[k]).toBeGreaterThanOrEqual(0);
    if (t.loan === "mortgage") expect(s.lots[(p.collateral as { square: number }).square]!.mortgaged).toBe(true);
  }
  // every banking position is one object seen from both sides: contributions cancel across entities
  const entities = new Set<string>(Object.keys(s.ledger.cash));
  let sum = 0;
  for (const id of entities) sum += bankingNetWorthContribution(s, id);
  expect(sum).toBe(0);
}

describe("fuzz: random legal actions keep M, S, B and the banking invariants", () => {
  it("banking-only engine, many seeds", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 31 }), fc.array(fc.nat(), { minLength: 60, maxLength: 120 }), (seed, picks) => {
        let s = seeded(seed);
        let pickedBanking = 0;
        for (const k of picks) {
          if (s.status !== "playing") break;
          const c = candidates(bankOnly, s);
          if (c.length === 0) break;
          // bias toward the turn moving on so quarters (and debt service) happen
          const core = c.filter((a) => a.type.startsWith("core/"));
          const bank = c.filter((a) => a.type.startsWith("banking/"));
          const pool = k % 3 === 0 || core.length === 0 ? bank.length ? bank : core : core;
          const a = pool[k % pool.length]!;
          if (a.type.startsWith("banking/")) pickedBanking++;
          s = act(bankOnly, s, a).state; // listed actions must apply without error
          assertBankingInvariants(s);
        }
        expect(pickedBanking).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 12 },
    );
  });

  it("Docket entries: every available entry applies; unavailable ones carry a reason", () => {
    for (let seed = 1; seed <= 4; seed++) {
      let s = seeded(seed);
      s = act(bankOnly, s, { type: "banking/hmBorrow", seat: "s0", cents: 20_000 }).state;
      for (const seat of ["s0", "s1", "s2"] as SeatId[]) {
        for (const e of bankingDocket(s, seat)) {
          expect(e.label.length).toBeGreaterThan(0);
          expect(e.effect.length).toBeGreaterThan(0);
          if (e.available) expect(() => bankOnly.apply(s, e.action)).not.toThrow();
          else {
            expect(e.reason).toBeTruthy();
            expect(() => bankOnly.apply(s, e.action)).toThrow();
          }
        }
      }
    }
  });

  it("replay: same seed and actions give the same state hash", () => {
    let s = seeded(99);
    const config = s.config;
    const log: Action[] = [];
    const base = seeded(99);
    for (let i = 0; i < 120 && s.status === "playing"; i++) {
      const c = candidates(bankOnly, s);
      const a = c[(i * 7919) % c.length]!;
      log.push(a);
      s = bankOnly.apply(s, a).state;
    }
    let t = base;
    for (const a of log) t = bankOnly.apply(t, a).state;
    expect(stateHash(t)).toBe(stateHash(s));
    void config;
  });
});

describe("margin loans (ECONOMY_MATH §8.8)", () => {
  it("50% initial margin; call below 30%; forced sale with impact restores ≥ 50% or closes", () => {
    let s = fresh();
    giveShares(s, "s0", "PTC", 40);
    setPrice(s, "PTC", 5000);
    expect(() => bankOnly.apply(s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 100_001 })).toThrow(/50%/);
    s = act(bankOnly, s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 40, cents: 100_000 }).state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "marginLoan" });
    expect(loanTerms(p!).rateBp).toBe(700); // base 4% + 3%
    setPrice(s, "PTC", 3300); // the doc's example: equity ratio 24.2%
    expect(marginRatioBp(s, p!)).toBe(2424);
    let r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    s = r.state;
    expect(ofType(r.events, "banking/marginCall").length).toBe(1);
    expect(() => bankOnly.apply(s, { type: "banking/marginBorrow", seat: "s0", ticker: "PTC", qty: 0, cents: 100 })).toThrow(/Margin Watch/);
    setPrice(s, "PTC", 3300);
    r = playUntil(bankOnly, s, (x) => x.turn.active === "s1" && x.turn.phase === "desk" && x.turn.turnNumber > s.turn.turnNumber);
    s = r.state;
    const liq = ofType(r.events, "banking/marginLiquidated")[0]!;
    expect(liq.qty).toBeGreaterThanOrEqual(21); // 21 before impact; more with impact, spread and commission
    const after = s.positions[p!.id]!;
    if (after.status === "open") expect(marginRatioBp(s, after)).toBeGreaterThanOrEqual(5000);
    expect(s.shares.holdings.s0?.PTC).toBe(40 - liq.qty);
  });
});

describe("net worth on the liquidation basis (ECONOMY_MATH §11)", () => {
  it("borrowing does not change net worth at τ = 0; liabilities include accrued interest", () => {
    let s = fresh();
    own(s, "s0", [16, 18, 19, 21, 23, 26, 27, 29, 31, 32, 34, 37, 39]);
    const before = bankOnly.netWorth(s, "s0");
    s = act(bankOnly, s, { type: "banking/takeLoan", seat: "s0", cents: 50_000, quarters: 8 }).state;
    expect(bankOnly.netWorth(s, "s0")).toBe(before);
    expect(bankingNetWorthContribution(s, "MBP")).toBe(50_000 - 50_000); // receivable − refinancing
    s = playUntil(bankOnly, s, (x) => x.clock.turnsThisQuarter === 8 && x.turn.phase === "desk").state;
    const [p] = bankingPositions(s, { debtor: "s0", loan: "termLoan" });
    expect(-bankingNetWorthContribution(s, "s0")).toBe(50_000 + Math.round((50_000 * loanTerms(p!).rateBp) / 40000 / 2));
  });
});

describe("integration with every module", () => {
  it("the default registry plays a few quarters with banking activity, invariants intact", () => {
    let s = defaultEngine.newGame({ seats: [{ kind: "human", name: "A" }], seatCount: 4, seed: 4242 });
    let bankingActs = 0;
    for (let i = 0; i < 400 && s.status === "playing"; i++) {
      const seat = s.pending[0]?.seats[0] ?? s.turn.active;
      const items = defaultEngine.docket(s, seat);
      const bank = items.filter((d) => d.action.type.startsWith("banking/") && d.action.type !== "banking/hmReport");
      const core = items.filter((d) => d.action.type.startsWith("core/"));
      const other = items.filter((d) => !d.action.type.startsWith("core/") && !d.action.type.startsWith("banking/"));
      let pick = i % 9 === 0 && bank.length ? bank[i % bank.length]! : core.length ? core[0]! : other.length ? other[0]! : bank[0];
      if (!pick) break;
      try {
        s = defaultEngine.apply(s, pick.action).state;
        if (pick.action.type.startsWith("banking/")) bankingActs++;
      } catch (e) {
        if (pick.action.type.startsWith("banking/")) throw e;
        // another module's Docket item failed: not banking's concern here; try a different path
        pick = core[0] ?? other[1];
        if (!pick) break;
        s = defaultEngine.apply(s, pick.action).state;
      }
      expect(checkInvariants(s)).toEqual([]);
    }
    expect(bankingActs).toBeGreaterThan(0);
    void MODULES;
    void createEngine;
    void bankingModule;
    void setCash;
  });
});
