/**
 * Rules edition 3 at a LAN table (MULTIPLAYER_ECONOMY §5, MAYORALTY §2.8 and §6 "every new secret act needs the same
 * treatment"): what one seat may see of the others, the Docket drawn from public inputs only, the clerk's clock, the
 * Full Exchange setting, and crisis cards waiting in the Post.
 */
import { afterAll, describe, expect, it } from "vitest";
import { CURRENT_EDITION, engine, makeConfig, type GameConfig, type GameEvent, type GameState, type PendingDecision } from "@lien/engine";
import { clockKindOf } from "../src/clocks";
import type { SaveFile } from "../src/protocol";
import { docketState, emptyPrivacyBook, ownDark, PRIVATE_REASON, redactCause, redactEvent, redactState, sanitiseDocket, UNDISCLOSED_SCANDAL, updatePrivacyBook } from "../src/redact";
import { normaliseSettings } from "../src/room";
import { stateHash } from "../src/save";
import { buildView } from "../src/view";
import { startServer, until, type TestServer } from "./helpers";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

function e3Config(seed = 4242, humans = 2): GameConfig {
  const seats = [
    { name: "Ada", kind: humans >= 1 ? "human" : "ai" },
    { name: "Basil", kind: humans >= 2 ? "human" : "ai" },
    { name: "Cleo", kind: "ai" },
  ] as const;
  return { ...makeConfig({ seatCount: 3, seats: seats.map((s) => ({ ...s })), seed }), rulesVersion: 3 };
}

function fresh3(): GameState {
  return engine.start(e3Config()).state;
}

function bookFor(s: GameState) {
  const b = emptyPrivacyBook();
  updatePrivacyBook(b, s);
  return b;
}

const seen = (events: GameEvent[], viewer: "s0" | "s1" | "s2" | null, book: ReturnType<typeof bookFor>) =>
  events.map((e) => redactEvent(e, viewer, book)).filter((e): e is GameEvent => e !== null);

describe("edition 3: pre-drawn chance", () => {
  it("strips the next price tick, a genuine tip's held effects and the order of the card decks from every view", () => {
    const s = fresh3() as Any;
    const ptc = s.modules.bourse.companies.PTC;
    ptc.nextNoiseE9 = 123456789;
    ptc.surpriseBp = 900;
    ptc.scheduledShocks = [{ quarter: 2, e9: 5000 }];
    const deckName = Object.keys(s.modules.events.decks)[0]!;
    const drawBefore = [...s.modules.events.decks[deckName].draw];
    for (const viewer of ["s0", "s1", null] as const) {
      const v = redactState(s, viewer).state as Any;
      for (const c of Object.values(v.modules.bourse.companies) as Any[]) {
        expect(c.nextNoiseE9).toBe(0);
        expect(c.surpriseBp).toBe(0);
        expect(c.scheduledShocks).toEqual([]);
      }
      const draw = v.modules.events.decks[deckName].draw as number[];
      expect(draw).toEqual([...drawBefore].sort((a, b) => a - b));
    }
    // the original is untouched
    expect(ptc.nextNoiseE9).toBe(123456789);
    expect(s.modules.events.decks[deckName].draw).toEqual(drawBefore);
  });
});

describe("edition 3: the telephone stays off the books", () => {
  const s0 = fresh3();
  const call = engine.apply(s0, { type: "politics/dark", seat: "s0", tool: "police", target: null } as never);
  const book = bookFor(call.state);

  it("the caller alone gets the receipt and the Day Book entry; the action's name is hidden from the others", () => {
    expect(seen(call.events, "s0", book).map((e) => e.type)).toEqual(["core/journal", "politics/darkCall"]);
    expect(seen(call.events, "s1", book)).toEqual([]);
    expect(seen(call.events, null, book)).toEqual([]);
    const cause = { seat: "s0" as const, type: "politics/dark", by: "player" as const, logIndex: 3 };
    expect(redactCause(cause, "s1", 0, call.events.length).type).toBe("hidden");
    expect(redactCause(cause, "s0", 2, 2)).toEqual(cause);
    expect(PRIVATE_REASON.test("politics:darkPolice") && PRIVATE_REASON.test("politics:darkArson") && PRIVATE_REASON.test("politics:darkStrike")).toBe(true);
  });

  it("strips the call from the others' state, and the exposure roll from the caller's own", () => {
    const raw = (call.state.modules as Any).politics.race.dark;
    expect(raw.acts).toHaveLength(1);
    expect(typeof raw.acts[0].exposed).toBe("boolean");
    const mine = (redactState(call.state, "s0", book).state as Any).modules.politics.race.dark;
    expect(mine.acts).toHaveLength(1);
    expect("exposed" in mine.acts[0]).toBe(false);
    expect(mine.used).toEqual({ "s0|police": 1 });
    expect(Object.keys(mine.shields)).toEqual(["s0"]);
    for (const viewer of ["s1", "s2", null] as const) {
      const theirs = (redactState(call.state, viewer, book).state as Any).modules.politics.race.dark;
      expect(theirs.acts).toEqual([]);
      expect(theirs.used).toEqual({});
      expect(theirs.shields).toEqual({});
      expect(theirs.seq).toBe(0);
    }
  });

  it("no total gives the call away: the caller's flows, the economy's takings, the quarter's totals", () => {
    const v = redactState(call.state, "s1", book).state as Any;
    expect(v.ledger.entityFlows.s0).toEqual({});
    for (const [entity, byReason] of Object.entries(v.ledger.entityFlows as Record<string, Record<string, unknown>>))
      if (entity !== "s1") for (const reason of Object.keys(byReason)) expect(PRIVATE_REASON.test(reason)).toBe(false);
    for (const reason of Object.keys(v.ledger.quarterFlows)) expect(PRIVATE_REASON.test(reason)).toBe(false);
    expect((call.state.ledger.quarterFlows as Record<string, number>)["politics:darkPolice"]).toBe(15000);
    const own = redactState(call.state, "s0", book).state as Any;
    expect(own.ledger.entityFlows.s0["politics:darkPolice"]).toBeTruthy();
    // the police chief's payoff marks on the other modules' seat records
    expect(v.modules.events.seats.s0.policePayoffThroughQuarter).toBeNull();
    expect(own.modules.events.seats.s0.policePayoffThroughQuarter).toBe(1);
  });

  it("keeps a seat's own stirring and fire only while they are its own", () => {
    const d = {
      seq: 3,
      acts: [
        { id: 1, tool: "strike", seat: "s0", quarter: 1, cents: 10000, target: 4, victim: null, exposed: true, revealed: true, fire: null, gaoled: false },
        { id: 2, tool: "arson", seat: "s1", quarter: 2, cents: 20000, target: 21, victim: "s2", exposed: false, revealed: false, fire: "pending", gaoled: false },
        { id: 3, tool: "arson", seat: "s0", quarter: 2, cents: 20000, target: 6, victim: "s1", exposed: true, revealed: false, fire: "pending", gaoled: false },
      ],
      used: { "s0|strike": 1, "s1|arson": 2, "s0|arson": 2 },
      // ward 4 was stirred again this quarter, by someone else
      stirred: { "4": 2 },
      fires: { s2: 2, s1: 2 },
      shields: { s1: { quarter: 2, used: false, void: false } },
      noShield: ["M4"],
    };
    const mine = ownDark(d as Any, "s0") as Any;
    expect(mine.acts.map((a: Any) => [a.id, a.tool])).toEqual([[1, "strike"], [2, "arson"]]);
    expect(mine.acts.every((a: Any) => !("exposed" in a))).toBe(true);
    expect(mine.stirred).toEqual({});
    expect(mine.fires).toEqual({ s1: 2 });
    expect(mine.used).toEqual({ "s0|strike": 1, "s0|arson": 2 });
    expect(mine.shields).toEqual({});
    expect(mine.noShield).toEqual(["M4"]);
  });
});

describe("edition 3: politics a rival may not see", () => {
  it("each seat sees only its own row of election scores", () => {
    const ev = { type: "politics/mayorElection", election: { kind: "regular", result: "kept" }, scores: { s0: { c1: 12 }, s1: { c1: 31 } } } as unknown as GameEvent;
    const book = emptyPrivacyBook();
    expect((redactEvent(ev, "s0", book) as Any).scores).toEqual({ s0: { c1: 12 } });
    expect((redactEvent(ev, "s1", book) as Any).scores).toEqual({ s1: { c1: 31 } });
    expect((redactEvent(ev, null, book) as Any).scores).toEqual({});
    expect((redactEvent(ev, null, book) as Any).election.result).toBe("kept");
  });

  it("a public scandal moves, but a secret act is not named as its reason", () => {
    const book = emptyPrivacyBook();
    const ev = (reason: string, scandal: number) => ({ type: "politics/scandalChanged", seat: "s1", scandal, delta: 5, reason }) as unknown as GameEvent;
    expect(redactEvent(ev("bribe", 20), "s0", book)).toBeNull();
    expect((redactEvent(ev("bribe", 30), "s0", book) as Any).reason).toBe(UNDISCLOSED_SCANDAL);
    expect((redactEvent(ev("police payoff", 30), "s0", book) as Any).reason).toBe(UNDISCLOSED_SCANDAL);
    expect((redactEvent(ev("bribe", 30), "s1", book) as Any).reason).toBe("bribe");
    expect((redactEvent(ev("council investigation", 30), "s0", book) as Any).reason).toBe("council investigation");
  });

  it("hides others' one-off council points, contracts scandal and the market's pass chance", () => {
    const s = fresh3() as Any;
    const p = s.modules.politics;
    p.councillors[0].bonus = { s0: 5000, s1: -10000 };
    p.inbound.contractsScandal = { s0: 5, s1: 15 };
    p.history = [{ id: "M1", pPassBp: 6200, votes: {}, passed: true }];
    const v = redactState(s, "s0").state as Any;
    expect(v.modules.politics.councillors[0].bonus).toEqual({ s0: 5000 });
    expect(v.modules.politics.inbound.contractsScandal).toEqual({ s0: 5 });
    expect(v.modules.politics.history[0].pPassBp).toBe(0);
    const vote = { type: "politics/vote", result: { id: "M1", pPassBp: 6200, passed: true } } as unknown as GameEvent;
    expect((redactEvent(vote, "s0", emptyPrivacyBook()) as Any).result.pPassBp).toBe(0);
  });

  it("the Gazette prints no total under a private reason", () => {
    const ev = { type: "events/gazetteEdition", edition: { quarter: 1, flows: { "property:rent": 9000, "politics:bribe": 25000, "politics:darkArson": 20000 } } } as unknown as GameEvent;
    expect((redactEvent(ev, "s0", emptyPrivacyBook()) as Any).edition.flows).toEqual({ "property:rent": 9000 });
    const s = fresh3() as Any;
    s.modules.events.editions = [{ quarter: 1, flows: { "property:rent": 9000, "banking:policePayoff": 15000 } }];
    expect((redactState(s, "s1").state as Any).modules.events.editions[0].flows).toEqual({ "property:rent": 9000 });
  });
});

describe("edition 3: the Docket reads public inputs only", () => {
  // s0 tables an Investigation into s2; s1 is the reader.
  const tabled = engine.apply(fresh3(), { type: "politics/table", seat: "s0", motion: { kind: "investigation", target: "s2", stage: 1 } } as never).state;
  const view = (st: GameState) => buildView({ room: "T", engine, state: st, seat: "s1", version: 1, epoch: 0, eventSeq: 0, book: bookFor(st), post: null });

  it("prints no pass odds (a computed chance)", () => {
    const raw = engine.fullDocket(tabled, "s1").filter((d) => d.action.type === "politics/stance");
    expect(raw.length).toBeGreaterThan(0);
    expect(raw.some((d) => /Pass odds/.test(d.hint ?? ""))).toBe(true);
    const lines = view(tabled).docket.filter((d) => d.action.type === "politics/stance");
    expect(lines.length).toBe(raw.length);
    for (const d of lines) expect(d.hint ?? "").not.toMatch(/odds|%/);
    expect(sanitiseDocket([{ action: { type: "x" } as never, label: "l", group: "g", hint: "Pass odds now 41%; your pull" }])[0]!.hint).toBe("your pull");
  });

  it("does not move with another seat's secret bribe or sealed scandal", () => {
    const bribed = JSON.parse(JSON.stringify(tabled)) as Any;
    const c = bribed.modules.politics.councillors.find((x: Any) => !x.vacant);
    bribed.modules.politics.agenda[0].bribes.push({ seat: "s2", councillor: c.id, side: -1, cents: 500000 });
    bribed.modules.politics.agenda[0].stances.s2 = -1;
    bribed.modules.politics.agenda[0].stances.s1 = 1;
    bribed.modules.politics.seats.s0.scandal = 24;
    bribed.modules.politics.seats.s2.scandal = 20;
    // (the stances declared are public; s2's bribe and the sealed scandals are not)
    const declared = JSON.parse(JSON.stringify(tabled)) as Any;
    declared.modules.politics.agenda[0].stances.s2 = -1;
    declared.modules.politics.agenda[0].stances.s1 = 1;
    // drawn from the full state, s1's Docket would move with them (its bribe lines, its odds)
    expect(engine.fullDocket(bribed as GameState, "s1")).not.toEqual(engine.fullDocket(declared as GameState, "s1"));
    expect(view(bribed as GameState).docket).toEqual(view(declared as GameState).docket);
    expect(view(declared as GameState).docket.some((d) => d.action.type === "politics/bribe")).toBe(true);
    // the engine's own state is not touched by drawing the Docket
    expect(bribed.modules.politics.agenda[0].bribes).toHaveLength(1);
    expect(docketState(bribed as GameState, "s2")).not.toBe(bribed);
  });
});

describe("edition 3: payments between other players", () => {
  it("the Day Book is private: another player's payments are not sent (edition 2 sends them as before)", () => {
    const s3 = fresh3();
    const rent = { type: "core/journal", entry: { seq: 9, reason: "property:rent", ref: "21", postings: [{ from: "s1", to: "s2", cents: 4400 }], quarter: 1, turn: 2 } } as unknown as GameEvent;
    const city = { type: "core/journal", entry: { seq: 10, reason: "bourse:dividend", ref: null, postings: [{ from: "ECONOMY", to: "PTC", cents: 100 }], quarter: 1, turn: 2 } } as unknown as GameEvent;
    const b3 = bookFor(s3);
    expect(redactEvent(rent, "s0", b3)).toBeNull();
    expect(redactEvent(rent, null, b3)).toBeNull();
    expect(redactEvent(rent, "s1", b3)).not.toBeNull();
    expect(redactEvent(rent, "s2", b3)).not.toBeNull();
    expect(redactEvent(city, "s0", b3)).not.toBeNull();
    const b2 = bookFor(engine.start({ ...e3Config(), rulesVersion: 2 }).state);
    expect(redactEvent(rent, "s0", b2)).not.toBeNull();
  });

  it("what a tenant could not pay (and the claim it leaves) reaches only the tenant and the landlord", () => {
    const s = fresh3() as Any;
    s.positions.P77 = { id: "P77", kind: "unpaidRent", module: "property", creditor: "s2", debtor: "s1", principal: 3100, collateral: null, seniority: "unsecured", status: "open", openedQuarter: 1, terms: { square: 21, rentKind: "rent", escrowCents: 3100 } };
    const book = bookFor(s);
    expect((redactState(s, "s0", book).state as Any).positions.P77).toBeUndefined();
    expect((redactState(s, "s1", book).state as Any).positions.P77).toBeTruthy();
    expect((redactState(s, "s2", book).state as Any).positions.P77).toBeTruthy();
    const paid = { type: "property/rentPaid", payer: "s1", owner: "s2", square: 21, cents: 4400, kind: "rent", levyCents: 880, levyTo: "FSI", unpaidCents: 3100, unpaidPosition: "P77" } as unknown as GameEvent;
    const third = redactEvent(paid, "s0", book) as Any;
    expect(third.cents).toBe(4400);
    expect("unpaidCents" in third || "unpaidPosition" in third).toBe(false);
    expect((redactEvent(paid, "s1", book) as Any).unpaidCents).toBe(3100);
    const settled = { type: "property/unpaidRentSettled", position: "P77", payer: "s1", owner: "s2", square: 21, cents: 3100, levyCents: 0 } as unknown as GameEvent;
    expect(redactEvent(settled, "s0", book)).toBeNull();
    expect(redactEvent(settled, "s2", book)).not.toBeNull();
  });

  it("a bid's rate at the table is sealed until the request is settled; each bidder sees his own", () => {
    const s = fresh3() as Any;
    s.modules.banking.tableRequests = [{ id: "TR1", seat: "s0", cents: 50000, quarters: 4, pledge: [], madeTurn: 1, bids: [{ seat: "s1", rateBp: 900, turn: 2 }, { seat: "s2", rateBp: 850, turn: 3 }] }];
    const sealed = [{ seat: "s1", rateBp: null, turn: 2 }, { seat: "s2", rateBp: null, turn: 3 }];
    expect((redactState(s, "s0").state as Any).modules.banking.tableRequests[0].bids).toEqual(sealed);
    expect((redactState(s, "s1").state as Any).modules.banking.tableRequests[0].bids).toEqual([{ seat: "s1", rateBp: 900, turn: 2 }, sealed[1]]);
    expect((redactState(s, null).state as Any).modules.banking.tableRequests[0].bids).toEqual(sealed);
    expect(s.modules.banking.tableRequests[0].bids).toHaveLength(2);
  });
});

describe("the room's flow", () => {
  it("the clerk's clock times an answer the game waits on off one's own turn (and only that)", () => {
    const p = (kind: string, seats: string[], module = "banking"): PendingDecision => ({ id: "D1", kind, module, seats, data: {} }) as unknown as PendingDecision;
    expect(clockKindOf(p("rescueAnswer", ["s2"]), "s0")).toBe("clerk");
    expect(clockKindOf(p("assessor", ["s0"], "events"), "s0")).toBeNull();
    expect(clockKindOf(p("foreclosure", ["s1", "s2"]), "s0")).toBe("sealed");
    expect(clockKindOf(p("englishAuction", ["s1"], "property"), "s0")).toBe("auction");
    expect(clockKindOf(p("rescueAnswer", ["s2"]))).toBeNull(); // as before, without the active seat
  });

  it("the host's Full Exchange setting is kept (absent: on)", () => {
    expect(normaliseSettings({ rules: { fullExchange: false } }).rules).toEqual({ fullExchange: false });
    expect(normaliseSettings({ rules: { fullExchange: true, bribery: false } }).rules).toEqual({ bribery: false, fullExchange: true });
    expect(normaliseSettings({ rules: { fullExchange: "no" as never } }).rules).toEqual({});
    expect(normaliseSettings({ clocks: { clerk: 90_000 } }).clocks).toEqual({ clerk: 90_000 });
  });

  let ts: TestServer | null = null;
  afterAll(async () => ts?.close());

  it("a room deals the game under the engine's current edition, with the host's Full Exchange setting", async () => {
    ts ??= await startServer();
    const a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 77, rules: { fullExchange: false } })).room;
    await a.claim("s0");
    await a.start();
    const room = ts.server.rooms.get(code)!;
    expect(room.config!.rulesVersion).toBe(CURRENT_EDITION);
    expect(room.config!.rules.fullExchange).toBe(false);
    expect(room.lobby().settings.rules).toEqual({ fullExchange: false });
  });

  it("over the wire, under edition 3: a rival never learns of a call, and an Investigation off his turn waits in his Post", async () => {
    ts ??= await startServer();
    const config = e3Config(4242, 2);
    const st = engine.start(config).state;
    const save: SaveFile = {
      format: "lien-ledger-save",
      version: 1,
      room: "E3LAN",
      savedAt: "2026-12-01T00:00:00.000Z",
      config,
      settings: { seatCount: 3 },
      seats: [
        { seat: "s0", name: "Ada", claimed: true },
        { seat: "s1", name: "Basil", claimed: true },
        { seat: "s2", name: "Cleo", claimed: false },
      ],
      actions: [],
      stateHash: stateHash(st),
      turn: st.turn.turnNumber,
      quarter: st.clock.quarter,
    };
    const room = ts.server.loadRoom(save);
    expect(room.config!.rulesVersion).toBe(3);
    const a = await ts.client();
    const b = await ts.client();
    await a.join(room.code, "Ada");
    await b.join(room.code, "Basil");
    await a.claim("s0", "Ada");
    await b.claim("s1", "Basil");
    await until(() => !!a.view && !!b.view, 5000, "views");
    expect(a.view!.state.turn).toMatchObject({ active: "s0" });

    const call = await a.act({ type: "politics/dark", seat: "s0", tool: "police", target: null } as never);
    expect(call.ok).toBe(true);
    const tabled = await a.act({ type: "politics/table", seat: "s0", motion: { kind: "investigation", target: "s1", stage: 1 } } as never);
    expect(tabled.ok).toBe(true);
    const v = tabled.logIndex! + 1;
    await until(() => a.view!.version >= v && b.view!.version >= v, 5000, "views after the call");

    expect(a.events.some((e) => e.type === "politics/darkCall")).toBe(true);
    expect(b.events.some((e) => e.type === "politics/darkCall")).toBe(false);
    expect(b.events.some((e) => e.type === "core/journal" && /dark/.test((e as Any).entry.reason))).toBe(false);
    const bDark = (b.view!.state as Any).modules.politics.race.dark;
    expect(bDark.acts).toEqual([]);
    const aDark = (a.view!.state as Any).modules.politics.race.dark;
    expect(aDark.acts).toHaveLength(1);
    expect("exposed" in aDark.acts[0]).toBe(false);
    // b's Docket carries no pass odds on the Investigation into him
    for (const d of b.view!.docket) expect(d.hint ?? "").not.toMatch(/Pass odds/);

    // The Investigation into Basil opened a crisis card off his turn: it waits in his Post. Ada's Post has none.
    const letter = b.view!.post!.items.find((i) => (i.event as Any).type === "politics/crisisCard");
    expect(letter).toBeTruthy();
    expect(letter!.title).toBe("An Investigation into your affairs");
    expect((letter!.event as Any).card).toMatch(/^investigation:/);
    expect(a.view!.post!.items.some((i) => (i.event as Any).type === "politics/crisisCard")).toBe(false);
    // once only
    expect(b.view!.post!.items.filter((i) => (i.event as Any).type === "politics/crisisCard")).toHaveLength(1);
  });
});
