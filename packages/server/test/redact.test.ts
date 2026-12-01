/**
 * Hidden information: what one seat may see of another's affairs.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type GameEvent, type GameState } from "@lien/engine";
import { cashBandFloor, emptyPrivacyBook, redactCause, redactEvent, redactState, updatePrivacyBook } from "../src/redact";
import { emptyMailbox, file, markRead, unread } from "../src/post";
import { PHASES, phaseParams } from "@lien/engine/src/modules/macro/params";
import { macroView } from "@lien/engine/src/modules/bourse/readers";
import { tradeFactorMilli } from "@lien/engine/src/modules/banking/readers";

function fresh(): GameState {
  return engine.newGame(makeConfig({ seatCount: 3, seed: 5 }));
}

/** A deep copy to poke at. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const deepish = (s: GameState): any => JSON.parse(JSON.stringify(s));

/** The Harbourmaster is own-turn (GAME_DESIGN §3.7): put `seat` at its desk for the loan. */
function onTurnOf(s: GameState, seat: "s1"): GameState {
  return { ...s, turn: { ...s.turn, active: seat } };
}

// Loosely typed views of state and module internals for poking at fields.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

describe("redactState", () => {
  it("never shows the seed or the RNG streams (they would predict the dice)", () => {
    const s = fresh();
    const { state } = redactState(s, "s0");
    expect((state as Any).config.seed).toBe(0);
    expect((state as Any).rng).toEqual({});
    // The original is untouched.
    expect(s.config.seed).toBe(5);
    expect(Object.keys(s.rng).length).toBeGreaterThan(0);
  });

  it("hides a Harbourmaster loan from everyone but the debtor", () => {
    const s0 = onTurnOf(fresh(), "s1");
    const { state: s, events } = engine.apply(s0, { type: "banking/hmBorrow", seat: "s1", cents: 25000 });
    const book = emptyPrivacyBook();
    updatePrivacyBook(book, s);
    const pid = Object.keys(s.positions)[0]!;
    expect(s.positions[pid]!.kind).toBe("harbourmaster");

    const mine = redactState(s, "s1", book).state as Any;
    const theirs = redactState(s, "s0", book).state as Any;
    const spect = redactState(s, null, book).state as Any;
    expect(mine.positions[pid]).toBeTruthy();
    expect(theirs.positions[pid]).toBeUndefined();
    expect(spect.positions[pid]).toBeUndefined();
    expect(mine.ledger.entityFlows.s1["banking:harbourmasterLoan"]).toBeTruthy();
    expect(theirs.ledger.entityFlows.s1["banking:harbourmasterLoan"]).toBeUndefined();

    const seen = (viewer: "s0" | "s1" | null) => events.map((e) => redactEvent(e, viewer, book)).filter(Boolean).map((e) => e!.type);
    expect(seen("s1")).toEqual(["banking/loanOpened", "core/journal", "banking/hmLoan"]);
    expect(seen("s0")).toEqual([]);
    expect(seen(null)).toEqual([]);
  });

  it("keeps the loan hidden after it disappears, and shows it once an audit discovers it", () => {
    const s = onTurnOf(fresh(), "s1");
    const { state } = engine.apply(s, { type: "banking/hmBorrow", seat: "s1", cents: 25000 });
    const book = emptyPrivacyBook();
    updatePrivacyBook(book, state);
    const pid = Object.keys(state.positions)[0]!;
    // Gone from the state (repaid): later events about it stay hidden.
    const gone = JSON.parse(JSON.stringify(state)) as GameState;
    delete gone.positions[pid];
    updatePrivacyBook(book, gone);
    const closed = { type: "banking/loanClosed", position: pid, reason: "repaid" } as unknown as GameEvent;
    expect(redactEvent(closed, "s0", book)).toBeNull();
    expect(redactEvent(closed, "s1", book)).not.toBeNull();
    // Discovered by an audit: public.
    const found = JSON.parse(JSON.stringify(state)) as GameState;
    (found.positions[pid]!.terms as Any).discovered = true;
    updatePrivacyBook(book, found);
    expect((redactState(found, "s0", book).state as Any).positions[pid]).toBeTruthy();
  });

  it("shows Market Tips only to their holder, and never whether they are genuine", () => {
    const s = fresh() as Any;
    s.modules.bourse.tips = { s1: [{ id: "T1", card: 3, text: "PTC up", ticker: "PTC", direction: 1, genuine: false, source: "card", drawnTurn: 1, drawnQuarter: 1, revealsShort: null }] };
    s.modules.events.seats.s1.tips = [{ id: "T2", card: 4, text: "x", ticker: "HSL", direction: "down", magnitudeBp: 1000, truthful: true, answer: null, source: "card", drawnQuarter: 1, effectQuarter: 2 }];
    s.modules.events.seats.s1.notes = ["The Exchequer will cut"];
    const mine = redactState(s, "s1").state as Any;
    const theirs = redactState(s, "s0").state as Any;
    expect(mine.modules.bourse.tips.s1[0].text).toBe("PTC up");
    expect("genuine" in mine.modules.bourse.tips.s1[0]).toBe(false);
    expect("truthful" in mine.modules.events.seats.s1.tips[0]).toBe(false);
    expect(mine.modules.events.seats.s1.notes).toEqual(["The Exchequer will cut"]);
    expect(theirs.modules.bourse.tips).toEqual({});
    expect(theirs.modules.events.seats.s1.tips).toEqual([]);
    expect(theirs.modules.events.seats.s1.notes).toEqual([]);
  });

  it("hides handshake contracts from non-parties, with their positions and events", () => {
    const s = fresh() as Any;
    s.modules.contracts.contracts.C1 = {
      id: "C1", proposer: "s0", status: "active", visibility: "private",
      draft: { title: "a quiet word", parties: ["s0", "s1"], clauses: [], collateral: [], registered: false, expiryQuarter: null, governing: "handshake" },
    };
    s.modules.contracts.contracts.C2 = {
      id: "C2", proposer: "s0", status: "active", visibility: "public",
      draft: { title: "registered", parties: ["s0", "s2"], clauses: [], collateral: [], registered: true, expiryQuarter: null, governing: "registered" },
    };
    s.positions.P9 = { id: "P9", kind: "loan", module: "contracts", creditor: "s0", debtor: "s1", principal: 1000, collateral: null, seniority: "unsecured", status: "open", openedQuarter: 1, terms: { contract: "C1" } };
    s.modules.contracts.handshakeFlows = [{ contract: "C1", payer: "s1", payee: "s0", cents: 500, quarter: 1, audited: false }];
    const book = emptyPrivacyBook();
    updatePrivacyBook(book, s);
    const for2 = redactState(s, "s2", book).state as Any;
    const for1 = redactState(s, "s1", book).state as Any;
    expect(for2.modules.contracts.contracts.C1).toBeUndefined();
    expect(for2.modules.contracts.contracts.C2).toBeTruthy();
    expect(for2.positions.P9).toBeUndefined();
    expect(for2.modules.contracts.handshakeFlows).toEqual([]);
    expect(for1.modules.contracts.contracts.C1).toBeTruthy();
    expect(for1.positions.P9).toBeTruthy();
    const ev = { type: "contracts/clauseFired", contract: "C1", clause: "k1", trigger: "now" } as unknown as GameEvent;
    expect(redactEvent(ev, "s2", book)).toBeNull();
    expect(redactEvent(ev, "s0", book)).not.toBeNull();
    const journal = { type: "core/journal", entry: { seq: 1, reason: "contracts:handshakePay", ref: "C1", postings: [{ from: "s1", to: "s0", cents: 500 }], quarter: 1, turn: 1 } } as unknown as GameEvent;
    expect(redactEvent(journal, "s2", book)).toBeNull();
    expect(redactEvent(journal, "s1", book)).not.toBeNull();
  });

  it("no macro field a seat is sent names the phase (the trade factor is one value per phase); the spread multiplier stays", () => {
    // The same table in each of the six phases, with every phase-keyed mirror the macro module keeps set to that phase.
    const views = PHASES.map((phase) => {
      const s = deepish(fresh());
      const m = s.modules.macro;
      m.phase = phase;
      m.ageInPhase = 2;
      m.tradeFactorMilli = phaseParams(phase).tradeFactorMilli;
      for (const h of m.history) h.phase = phase;
      return (redactState(s as GameState, "s0").state as Any).modules.macro;
    });
    for (const v of views) {
      expect(v.phase).toBeNull();
      expect(v.ageInPhase).toBeNull();
      expect(v.tradeFactorMilli).toBeNull();
      // Readers of the sent state fall back to Expansion's figure, as they do for the phase itself.
      expect(macroView({ modules: { macro: v } } as unknown as GameState).tradeFactor).toBe(1);
      expect(tradeFactorMilli({ modules: { macro: v } } as unknown as GameState)).toBe(1000);
    }
    // Apart from the public credit-spread multiplier (in every quoted yield; here unchanged, as only the phase moved),
    // the six views are identical: nothing else in them moves with the phase.
    for (const v of views) expect(JSON.stringify(v)).toBe(JSON.stringify(views[0]));
    // And the raw trade factors really are one per phase (what the redaction is for).
    expect(new Set(PHASES.map((p) => phaseParams(p).tradeFactorMilli)).size).toBe(PHASES.length);
  });

  it("hides the cycle phase from everyone, bribes and low scandal from rivals, sealed bids and AI limits", () => {
    const s = fresh() as Any;
    s.modules.politics.bribeLog = [{ seat: "s1", councillor: "c1", cents: 5000, quarter: 1 }];
    s.modules.politics.seats.s1.scandal = 10;
    s.modules.politics.seats.s2.scandal = 40;
    s.modules.events.tender = { pendingId: "D1", drawer: "s0", bids: { s0: 100, s1: 200 }, openedTurn: 1 };
    s.modules.property.auctions = [{ id: "A1", kind: "english", aiLimits: { s2: 99999 }, bids: {} }, { id: "A2", kind: "sealed", bids: { s0: 5, s1: 7 } }];
    s.modules.banking.hm.seats.s1 = { ...(s.modules.banking.hm.seats.s1 ?? {}), favours: 2, smugglingOfferTurn: 3 };
    const v = redactState(s, "s0").state as Any;
    expect(v.modules.macro.phase).toBeNull();
    expect(v.modules.macro.ageInPhase).toBeNull();
    expect(v.modules.politics.bribeLog).toEqual([]);
    expect(v.modules.politics.seats.s1.scandal).toBeNull();
    expect(v.modules.politics.seats.s2.scandal).toBe(40);
    expect(v.modules.events.tender.bids).toEqual({ s0: 100 });
    expect(v.modules.property.auctions[0].aiLimits).toEqual({});
    expect(v.modules.property.auctions[1].bids).toEqual({ s0: 5 });
    expect(v.modules.banking.hm.seats.s1.favours).toBe(0);
    expect(v.modules.banking.hm.seats.s1.smugglingOfferTurn).toBeNull();
    const own = redactState(s, "s1").state as Any;
    expect(own.modules.politics.bribeLog).toHaveLength(1);
    expect(own.modules.politics.seats.s1.scandal).toBe(10);
    const book = emptyPrivacyBook();
    const bribed = { type: "politics/bribed", seat: "s1", councillor: "c1", motion: "M1", cents: 5000, reported: false } as unknown as GameEvent;
    expect(redactEvent(bribed, "s0", book)).toBeNull();
    expect(redactEvent({ ...bribed, reported: true } as GameEvent, "s0", book)).not.toBeNull();
    expect(redactEvent({ type: "macro/cycleTicked", quarter: 1, phase: "expansion", ageInPhase: 2, advanceProbBp: 0, advanced: false } as unknown as GameEvent, "s0", book)).toBeNull();
  });

  it("shows another seat's cash only as the floor of its band while the game is on, and everything at game over", () => {
    const s0 = fresh();
    const cash = { ...s0.ledger.cash, s0: 123456, s1: 73210, s2: -4500 };
    const s = { ...s0, ledger: { ...s0.ledger, cash } } as GameState;
    const seen = (redactState(s, "s0").state as Any).ledger.cash;
    expect(seen.s0).toBe(123456);
    expect(seen.s1).toBe(50000);
    expect(seen.s2).toBe(-100);
    expect((redactState(s, null).state as Any).ledger.cash.s0).toBe(100000);
    // the bands every screen draws from it are the true ones
    for (const c of [-1, 0, 49999, 50000, 99999, 100000, 199999, 200000, 1234567]) {
      const f = cashBandFloor(c);
      expect(f).toBeLessThanOrEqual(Math.max(c, -100));
      const band = (x: number) => (x < 0 ? -1 : x < 50000 ? 0 : x < 100000 ? 0.5 : Math.floor(x / 100000));
      expect(band(f)).toBe(band(c));
    }
    const over = { ...s, status: "over" } as GameState;
    expect((redactState(over, "s0").state as Any).ledger.cash.s1).toBe(73210);
    // the original is untouched
    expect(s.ledger.cash.s1).toBe(73210);
  });

  it("sends no sector's balance while the game is on (a secret call, bribe or Harbourmaster loan would move it); companies' stay", () => {
    const s0 = fresh() as Any;
    // s1 calls the telephone: ƒ150 to the ECONOMY. Everyone's view of the ECONOMY must be the same with or without it.
    const called = deepish(s0);
    called.ledger.cash.s1 -= 15_000;
    called.ledger.cash.ECONOMY += 15_000;
    called.modules.macro.moneySupply = [{ quarter: 1, supplyCents: 1, changeCents: 0, growthBp: 0, exchequerCents: -5, economyCents: -6, harbourmasterCents: -7 }];
    for (const viewer of ["s0", "s1", "s2", null] as const) {
      const cash = (redactState(called, viewer).state as Any).ledger.cash;
      for (const k of ["ECONOMY", "HARBOURMASTER", "ESCROW", "EXCHEQUER"]) expect(cash[k], `${viewer} ${k}`).toBeNull();
      expect(cash).toHaveProperty("ECONOMY"); // the account is still listed
      expect(typeof cash.MBP).toBe("number"); // a listed company's account is public
      expect(cash.MBP).toBe(s0.ledger.cash.MBP);
      const ms = (redactState(called, viewer).state as Any).modules.macro.moneySupply[0];
      expect(ms.supplyCents).toBe(1); // the Gazette's figure stays
      expect([ms.exchequerCents, ms.economyCents, ms.harbourmasterCents]).toEqual([null, null, null]);
    }
    const sectors = (st: GameState) => Object.fromEntries(Object.entries((redactState(st, "s0").state as Any).ledger.cash).filter(([k]) => !/^s\d$/.test(k)));
    expect(sectors(called)).toEqual(sectors(s0));
    // The final account at game over shows everything.
    const over = (redactState({ ...called, status: "over" }, "s0").state as Any);
    expect(over.ledger.cash.ECONOMY).toBe(called.ledger.cash.ECONOMY);
    expect(over.modules.macro.moneySupply[0].economyCents).toBe(-6);
  });

  it("shows a deal's gift only to its giver and receiver, or to those the contract is shown to", () => {
    const s = fresh() as Any;
    s.modules.contracts.contracts.C1 = {
      id: "C1", proposer: "s0", status: "active", visibility: "private",
      draft: { title: "a quiet word", parties: ["s0", "s1"], clauses: [], collateral: [], registered: false, expiryQuarter: null, governing: "handshake" },
    };
    s.modules.contracts.contracts.C2 = {
      id: "C2", proposer: "s0", status: "active", visibility: "public",
      draft: { title: "registered", parties: ["s0", "s2"], clauses: [], collateral: [], registered: true, expiryQuarter: null, governing: "registered" },
    };
    s.modules.contracts.gifts = [
      { contract: "C1", from: "s0", to: "s1", cents: 9000, quarter: 1, reversed: false },
      { contract: "C2", from: "s0", to: "s2", cents: 4000, quarter: 1, reversed: false },
    ];
    const book = emptyPrivacyBook();
    updatePrivacyBook(book, s);
    const gifts = (viewer: "s0" | "s1" | "s2" | null) => ((redactState(s, viewer, book).state as Any).modules.contracts.gifts as Any[]).map((g) => g.contract);
    expect(gifts("s0")).toEqual(["C1", "C2"]);
    expect(gifts("s1")).toEqual(["C1", "C2"]);
    expect(gifts("s2")).toEqual(["C2"]); // the handshake's gift is not his to see
    expect(gifts(null)).toEqual(["C2"]);
  });

  it("does not name another seat's private action in an event frame's cause", () => {
    const c = (type: string, seat: "s0" | "s1" = "s1") => ({ seat, type, by: "player" as const, logIndex: 7 });
    expect(redactCause(c("banking/hmBorrow"), "s1", 2, 2)).toEqual(c("banking/hmBorrow"));
    expect(redactCause(c("banking/hmBorrow"), "s0", 0, 2)).toEqual({ seat: null, type: "hidden", by: "player", logIndex: 7 });
    expect(redactCause(c("politics/bribe"), null, 1, 1).type).toBe("hidden");
    // a handshake between two others: every event hidden, so the action is too
    expect(redactCause(c("contracts/propose"), "s0", 0, 3).type).toBe("hidden");
    // a public action, or one with nothing to hide, keeps its cause
    expect(redactCause(c("core/roll"), "s0", 4, 4)).toEqual(c("core/roll"));
    expect(redactCause(c("core/endTurn"), "s0", 0, 0)).toEqual(c("core/endTurn"));
  });

  it("names nobody's balance when a contract cannot be performed at signing", () => {
    const s = fresh();
    const draft = { title: "t", parties: ["s0", "s1"], clauses: [{ id: "pay", trigger: { kind: "immediately" }, action: { kind: "pay", from: "s1", to: "s0", cents: s.ledger.cash.s1! + 100 }, penalty: null, repeat: false, governing: null }], collateral: [], registered: false, expiryQuarter: null, governing: "exact" };
    const { state } = engine.apply(s, { type: "contracts/propose", seat: "s0", draft } as Any);
    const line = engine.fullDocket(state, "s1").find((d: Any) => d.action.type === "contracts/sign");
    expect(line?.available).toBe(false);
    expect(line?.reason ?? "").not.toMatch(/has ƒ/);
    expect(line?.reason ?? "").toMatch(/less than/);
  });

  it("hides another seat's secret objectives wherever a module keeps them", () => {
    const s = fresh() as Any;
    s.modules.politics.secretObjectives = { s0: { card: 1 }, s1: { card: 2 } };
    s.modules.events.seats.s1.objective = { card: 5 };
    const v = redactState(s, "s0").state as Any;
    expect(v.modules.politics.secretObjectives).toEqual({ s0: { card: 1 } });
    expect(v.modules.events.seats.s1.objective).toBeUndefined();
    expect((redactState(s, "s1").state as Any).modules.events.seats.s1.objective).toEqual({ card: 5 });
  });
});

describe("post", () => {
  it("files letters for the addressee only and tracks what was read", () => {
    const s = fresh();
    const box = emptyMailbox();
    const stmt = { type: "banking/statement", seat: "s1", position: "P1", loan: "termLoan", dueCents: 1234, quarter: 1 } as unknown as GameEvent;
    file(box, "s1", stmt, s);
    file(box, "s1", { type: "banking/statement", seat: "s2", position: "P2", loan: "termLoan", dueCents: 1, quarter: 1 } as unknown as GameEvent, s);
    expect(box.items).toHaveLength(1);
    expect(box.items[0]!.title).toContain("12.34");
    expect(unread(box)).toBe(1);
    markRead(box, 1);
    expect(unread(box)).toBe(0);
  });
});
