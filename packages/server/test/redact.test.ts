/**
 * Hidden information: what one seat may see of another's affairs.
 */
import { describe, expect, it } from "vitest";
import { engine, makeConfig, type GameEvent, type GameState } from "@lien/engine";
import { emptyPrivacyBook, redactEvent, redactState, updatePrivacyBook } from "../src/redact";
import { emptyMailbox, file, markRead, unread } from "../src/post";

function fresh(): GameState {
  return engine.newGame(makeConfig({ seatCount: 3, seed: 5 }));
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
    const s0 = fresh();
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
    const s = fresh();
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
