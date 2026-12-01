/**
 * The rivals' political core under rules edition 3 (politics3.ts): what it reads (only its own
 * seat's view), what it knows of the rules (the bar, the ƒ200 cap, 7 votes, No Confidence), and
 * what it does with them (carry an election it can win, block a rival who would win, table No
 * Confidence for a snap it would carry, price its stances, bid on the table's loans), by temper.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import { pPass } from "@lien/engine/src/modules/politics/council";
import { bidCeilingBp, bidFloorBp } from "@lien/engine/src/modules/banking/table";
import {
  RIVALS,
  TEMPERS,
  allocate,
  createAiDriver,
  cultivateTarget,
  decide,
  newMemo,
  passWith,
  planOffice,
  pointsFor,
  raceView,
  rivalBrain,
  seatState,
  spendFor,
  stanceCost,
  type Brain,
  type RivalId,
} from "../src/index";

const engine = createEngine(MODULES);
type Obj = Record<string, any>;

function newGame(seed: number, ids: RivalId[], rulesVersion = 3): GameState {
  const cfg = makeConfig({ seed, seatCount: ids.length, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) });
  return engine.newGame({ ...cfg, rulesVersion });
}

function brainsFor(ids: RivalId[], difficulty: "normal" | "master" = "master"): Partial<Record<SeatId, Brain>> {
  const b: Partial<Record<SeatId, Brain>> = {};
  ids.forEach((id, i) => (b[`s${i}` as SeatId] = rivalBrain(id, difficulty)));
  return b;
}

/** Play until `seat` is at its desk (rolled, nothing pending), at least `minTurn` turns in. */
function toDesk(seed: number, ids: RivalId[], seat: SeatId, minTurn = 1): GameState {
  let s = newGame(seed, ids);
  const driver = createAiDriver(engine, brainsFor(ids));
  for (let i = 0; i < 20000; i++) {
    if (s.turn.turnNumber >= minTurn && s.turn.active === seat && s.turn.phase === "desk" && s.pending.length === 0) return s;
    s = driver.step(s)!.state;
  }
  throw new Error("never reached the desk");
}

const pol = (s: GameState): Obj => s.modules.politics as unknown as Obj;
/** Sitting councillors who vote for a player (the council's candidate votes for himself). */
const voters = (s: GameState): Obj[] => (pol(s).councillors as Obj[]).filter((c) => !c.vacant && c.id !== pol(s).mayor);

/** Raise a seat's cash to at least `cents`, from the ECONOMY account (the ledger stays balanced). */
function cashAtLeast(s: GameState, seat: SeatId, cents: number): void {
  const cash = s.ledger.cash as Record<string, number>;
  const d = Math.max(0, cents - (cash[seat] ?? 0));
  cash[seat] = (cash[seat] ?? 0) + d;
  cash["ECONOMY"] = (cash["ECONOMY"] ?? 0) - d;
}

/** Favour by lobbying alone: 3√(L/ƒ10) points, so ƒ1,000 is about 30. */
function favour(s: GameState, seat: SeatId, ids: string[], cents: number): void {
  for (const c of pol(s).councillors as Obj[]) if (ids.includes(c.id)) c.lobby[seat] = cents;
}

function motion(id: string, spec: Obj, sponsor: SeatId | null, s: GameState): Obj {
  return { id, spec, sponsor, bidCents: 5000, tabledQuarter: s.clock.quarter, tabledTurn: s.turn.turnNumber, seq: 900, stances: {}, bribes: [], editorial: 0, editorialBy: null };
}

const LINEUP: RivalId[] = ["hollis", "corran", "brask", "sol"];

describe("the seat's own view (mask.ts)", () => {
  it("hides other seats' bribes, hidden scandal, the telephone and exact cash; keeps its own", () => {
    const s = deepClone(toDesk(5, LINEUP, "s0", 3));
    const m = motion("mX", { kind: "publicHoliday" }, "s2", s);
    m.bribes = [
      { seat: "s1", councillor: "c1", side: 1, cents: 50000 },
      { seat: "s0", councillor: "c2", side: -1, cents: 5000 },
    ];
    pol(s).agenda.push(m);
    pol(s).seats.s0.scandal = 12;
    pol(s).seats.s1.scandal = 18;
    pol(s).seats.s2.scandal = 30;
    pol(s).race = { ...(pol(s).race ?? {}), dark: { seq: 1, acts: [{ seat: "s1" }], used: {}, stirred: {}, fires: {}, shields: {}, noShield: [] } };
    s.ledger.cash.s1 = 123_456;
    const v = seatState(s, "s0");
    const vp = v.modules.politics as unknown as Obj;
    expect(vp.agenda.find((x: Obj) => x.id === "mX").bribes).toEqual([{ seat: "s0", councillor: "c2", side: -1, cents: 5000 }]);
    expect(vp.seats.s0.scandal).toBe(12);
    expect(vp.seats.s1.scandal).toBe(0);
    expect(vp.seats.s2.scandal).toBe(30);
    expect("dark" in vp.race).toBe(false);
    expect(v.ledger.cash.s1).toBe(150_000);
    expect(v.ledger.cash.s0).toBe(s.ledger.cash.s0);
    // The real state is untouched.
    expect(pol(s).agenda.find((x: Obj) => x.id === "mX").bribes).toHaveLength(2);
    expect(pol(s).seats.s1.scandal).toBe(18);
  });

  it("a rival's secret bribe moves the true odds but not the AI's reading of them, nor its decision", () => {
    const base = deepClone(toDesk(7, LINEUP, "s0", 3));
    pol(base).agenda.push(motion("mY", { kind: "landTax", rateBp: (pol(base).landTaxBp as number) + 25 }, "s3", base));
    const bribed = deepClone(base);
    const mb = pol(bribed).agenda.find((x: Obj) => x.id === "mY");
    for (const c of voters(bribed)) mb.bribes.push({ seat: "s1", councillor: c.id, side: -1, cents: 40000 });
    pol(bribed).seats.s1.scandal = 20; // hidden (under 25)
    const mBase = pol(base).agenda.find((x: Obj) => x.id === "mY");
    expect(pPass(bribed, mb)).not.toBeCloseTo(pPass(base, mBase), 3);
    // The seat reads the motion from its own view, where only its own bribes are.
    const seen = (st: GameState) => (seatState(st, "s0").modules.politics as unknown as Obj).agenda.find((x: Obj) => x.id === "mY");
    expect(passWith(seatState(bribed, "s0"), seen(bribed), "s0", 1)).toBeCloseTo(passWith(seatState(base, "s0"), seen(base), "s0", 1), 12);
    const brain = rivalBrain("hollis", "master");
    const d1 = decide(engine, base, "s0", brain, newMemo(base.turn.turnNumber))!;
    const d2 = decide(engine, bribed, "s0", brain, newMemo(bribed.turn.turnNumber))!;
    expect(d2.action).toEqual(d1.action);
    expect(d2.reason).toBe(d1.reason);
  });
});

describe("money into favour under the ƒ200 cap", () => {
  it("prices points by 3√(L/10) + 2√(D/10) and respects the limit", () => {
    const s = spendFor(0, 0, 10, 20000)!;
    expect(s).not.toBeNull();
    expect(pointsFor(0, 0, s.lobby + s.donate)).toBeGreaterThanOrEqual(10 - 1e-9);
    expect(s.lobby + s.donate).toBeLessThanOrEqual(20000);
    // ƒ200 buys about √(1.3 × 200) ≈ 16 points from nothing: 30 is out of a quarter's reach.
    expect(spendFor(0, 0, 30, 20000)).toBeNull();
    expect(pointsFor(0, 0, 20000)).toBeGreaterThan(15);
    expect(pointsFor(0, 0, 20000)).toBeLessThan(17);
    const a = allocate(0, 0, 13000);
    expect(a.lobby + a.donate).toBe(13000);
    expect(a.lobby).toBeGreaterThan(a.donate); // lobbying's 3√ beats donations' 2√ at first
  });
});

describe("the office", () => {
  it("knows the bar and that 7 votes win: carries an election at this quarter-end it can win", () => {
    const s = deepClone(toDesk(11, LINEUP, "s2", 4));
    // Q8, the first election players stand at.
    s.clock.quarter = 8;
    s.clock.quarterOfYear = 4;
    s.clock.year = 2;
    pol(s).mood = 60;
    const vs = voters(s);
    // By Q8 the land s2 holds already brings it some ward councillors; lobby enough others to make six.
    const pre = raceView(seatState(deepClone(s), "s2"), "s2") as unknown as { voteOf: Record<string, string> };
    const own = vs.filter((c) => pre.voteOf[c.id] === "s2").map((c) => c.id);
    const six = [...own, ...vs.filter((c) => !own.includes(c.id)).map((c) => c.id)].slice(0, 6);
    favour(s, "s2", six, 100_000);
    cashAtLeast(s, "s2", 150_000);
    const rv = raceView(seatState(s, "s2"), "s2");
    expect(rv.bar).toBe(10);
    expect(rv.votes.s2).toBe(6);
    const plan = planOffice(seatState(s, "s2"), rv, 1);
    expect(plan.feasible).toBe(true);
    expect(plan.safe).toBe(6);
    const d = decide(engine, s, "s2", rivalBrain("brask", "master"), newMemo(s.turn.turnNumber))!;
    expect(["politics/lobby", "politics/donate"]).toContain(d.action.type);
    expect(d.reason).toMatch(/^carry /);
    const cid = (d.action as { councillor: string }).councillor;
    expect(six).not.toContain(cid);
  });

  it("blocks a rival who would carry the election, where he cannot answer first", () => {
    const s = deepClone(toDesk(11, LINEUP, "s0", 4));
    // Q8, the first election players stand at.
    s.clock.quarter = 8;
    s.clock.quarterOfYear = 4;
    s.clock.year = 2;
    pol(s).mood = 60;
    const vs = voters(s);
    // s1 holds 7 votes at about +13 (ƒ200 of lobbying each), with his ƒ200 this quarter spent on four of them.
    favour(s, "s1", vs.slice(0, 7).map((c) => c.id), 20_000);
    pol(s).race = { ...(pol(s).race ?? {}), spendQuarter: s.clock.quarter, spend: Object.fromEntries(vs.slice(0, 4).map((c) => [`${c.id}|s1`, 20000])) };
    cashAtLeast(s, "s0", 150_000);
    // The blocker is not standing itself (under indictment), so blocking is its best answer.
    pol(s).seats.s0.chartersSuspendedUntil = s.clock.quarter + 2;
    expect(raceView(seatState(s, "s0"), "s0").votes.s1).toBe(7);
    const d = decide(engine, s, "s0", rivalBrain("hollis", "master"), newMemo(s.turn.turnNumber))!;
    expect(["politics/lobby", "politics/donate"]).toContain(d.action.type);
    expect(d.reason).toMatch(/keep .* from voting s1/);
    // It picks a councillor where s1's room this quarter is spent, so the block holds.
    expect(vs.slice(0, 4).map((c) => c.id)).toContain((d.action as { councillor: string }).councillor);
    // And the engine takes it.
    expect(() => engine.apply(s, d.action)).not.toThrow();
  });

  it("tables No Confidence when it would carry the snap election (not the steward, who defends the Mayor)", () => {
    const s = deepClone(toDesk(13, LINEUP, "s1", 4));
    // Q10: No Confidence may be tabled from Q8.
    s.clock.quarter = 10;
    s.clock.quarterOfYear = 2;
    s.clock.year = 3;
    pol(s).mood = 45;
    const vs = voters(s);
    favour(s, "s1", vs.slice(0, 7).map((c) => c.id), 100_000);
    cashAtLeast(s, "s1", 150_000);
    const d = decide(engine, s, "s1", rivalBrain("corran", "master"), newMemo(s.turn.turnNumber))!;
    expect(d.action.type).toBe("politics/table");
    expect((d.action as { motion: { kind: string } }).motion.kind).toBe("noConfidence");
    expect(() => engine.apply(s, d.action)).not.toThrow();
    // The same seat played by the Hollis Trust never tables it.
    const h = decide(engine, s, "s1", rivalBrain("hollis", "master"), newMemo(s.turn.turnNumber))!;
    expect(h.considered.some((c) => c.action.type === "politics/table" && (c.action as { motion: { kind: string } }).motion.kind === "noConfidence")).toBe(false);
  });

  it("the steward opposes a rival's No Confidence when its stance moves the odds; never when it buys nothing", () => {
    const s = deepClone(toDesk(17, LINEUP, "s0", 4));
    s.clock.quarterOfYear = 2;
    pol(s).agenda.push(motion("mNC", { kind: "noConfidence" }, "s3", s));
    // The sponsor would carry the snap (6 votes at about +30); the steward could not.
    favour(s, "s3", voters(s).slice(0, 6).map((c) => c.id), 100_000);
    // The steward's own friends sit on the rest of the council: its stance carries weight there.
    favour(s, "s0", voters(s).slice(6).map((c) => c.id), 60_000);
    const ncOf = (st: GameState) => (seatState(st, "s0").modules.politics as unknown as Obj).agenda.find((x: Obj) => x.id === "mNC");
    const brain = rivalBrain("hollis", "master");
    const stanceOn = (st: GameState) => decide(engine, st, "s0", brain, newMemo(st.turn.turnNumber))!.considered.find((c) => c.action.type === "politics/stance" && (c.action as { motion: string }).motion === "mNC");
    // A close vote (the mood near 75 leaves it to the councillors' traits): opposing it is worth its price.
    // (Each try is a fresh copy: a seat's view is cached per state object, as states are immutable.)
    let close: GameState | null = null;
    for (let mood = 60; mood <= 100 && !close; mood++) {
      const t = deepClone(s);
      pol(t).mood = mood;
      const p0 = passWith(seatState(t, "s0"), ncOf(t), "s0", 0);
      if (p0 > 0.3 && p0 < 0.8) close = t;
    }
    expect(close).not.toBeNull();
    const opp = stanceOn(close!);
    expect(opp).toBeDefined();
    expect((opp!.action as { stance: number }).stance).toBe(-1);
    expect(stanceCost(seatState(close!, "s0"), ncOf(close!), "s0", -1, 400, false)).toBeGreaterThan(0);
    // An angry city carries it whatever the steward says: the stance would buy nothing but resentment.
    const angry = deepClone(s);
    pol(angry).mood = 20;
    expect(passWith(seatState(angry, "s0"), ncOf(angry), "s0", -1)).toBeGreaterThan(0.95);
    expect(stanceOn(angry)).toBeUndefined();
    // The party a motion is about is never resented (edition 3).
    expect(stanceCost(seatState(s, "s0"), { ...ncOf(s), spec: { kind: "investigation", target: "s0", stage: 1 } }, "s0", -1, 400, true)).toBe(0);
  });

  it("does not declare a stance on a motion that is worth nothing to it (audit B3: stances are not free)", () => {
    const s = deepClone(toDesk(19, LINEUP, "s0", 4));
    pol(s).agenda.push(motion("mPH", { kind: "publicHoliday" }, "s2", s));
    const d = decide(engine, s, "s0", rivalBrain("brask", "master"), newMemo(s.turn.turnNumber))!;
    expect(d.considered.some((c) => c.action.type === "politics/stance" && (c.action as { motion: string }).motion === "mPH")).toBe(false);
  });
});

describe("tempers", () => {
  it("Vell and Hollis never pick up the telephone; Corran stirs unrest; Sol investigates; Hollis defends the Mayor; Brask runs the machine", () => {
    for (const id of ["prudent", "steward"] as const) expect(TEMPERS[id].dark).toEqual({ strike: false, arson: false, police: false });
    expect(RIVALS.vell.temper).toBe("prudent");
    expect(RIVALS.hollis.temper).toBe("steward");
    expect(TEMPERS[RIVALS.corran.temper!].stirsUnrest).toBe(true);
    expect(TEMPERS[RIVALS.sol.temper!].investigates).toBe(true);
    expect(TEMPERS[RIVALS.hollis.temper!].defendsMayor).toBe(true);
    expect(TEMPERS[RIVALS.brask.temper!].machine).toBe(true);
    // Chairs are bought for their levers: utilities, trams and employers too, not only the Gazette.
    const chairs = new Set(Object.values(TEMPERS).flatMap((t) => t.chairs));
    for (const t of ["PGZ", "PWW", "GLC", "PTC", "FSI", "HSL", "MBP", "CHR"]) expect(chairs.has(t)).toBe(true);
  });
});

describe("Ask the table", () => {
  it("the Hollis Trust bids its hurdle, within the floor and the ceiling, and the engine takes the bid", () => {
    const s = deepClone(toDesk(23, LINEUP, "s0", 4));
    cashAtLeast(s, "s0", 300_000);
    const bk = s.modules.banking as unknown as Obj;
    const r = { id: "tr1", seat: "s1", cents: 50000, quarters: 4, pledge: [], madeTurn: s.turn.turnNumber, bids: [{ seat: "s2", rateBp: 450, turn: s.turn.turnNumber }] };
    bk.tableRequests = [...(bk.tableRequests ?? []), r];
    const d = decide(engine, s, "s0", rivalBrain("hollis", "master"), newMemo(s.turn.turnNumber))!;
    const bid = d.considered.find((c) => c.action.type === "banking/bidLoan");
    expect(bid).toBeDefined();
    const rate = (bid!.action as { rateBp: number }).rateBp;
    expect(rate).toBeGreaterThanOrEqual(bidFloorBp(s));
    expect(rate).toBeLessThanOrEqual(bidCeilingBp(s, r as never));
    expect(rate % 25).toBe(0);
    expect(() => engine.apply(s, bid!.action as Action)).not.toThrow();
  });
});

describe("editions 1–2: the kingmaker cultivates the friendliest councillor not yet won (the ascending-sort bug)", () => {
  it("picks the highest disposition under +30, not the lowest", () => {
    const s = deepClone(newGame(29, LINEUP, 2));
    const cs = (pol(s).councillors as Obj[]).filter((c) => !c.vacant);
    for (const c of cs) c.lobby.s0 = 0;
    cs[2]!.donations.s0 = 40_000; // about +12.6
    cs[5]!.donations.s0 = 10_000; // about +6.3
    cs[7]!.lobby.s0 = 200_000; // about +42: already won
    const t = cultivateTarget(s, "s0", 1_000_000);
    expect(t?.id).toBe(cs[2]!.id);
  });
});

describe("headless edition-3 games: rivals reach and contest the office", () => {
  function play(seed: number, ids: RivalId[]): { state: GameState; actions: Action[]; maxVotes: number; dark: Record<string, number>; elections: number } {
    let state = newGame(seed, ids);
    const driver = createAiDriver(engine, brainsFor(ids, "normal"));
    const actions: Action[] = [];
    const dark: Record<string, number> = {};
    let maxVotes = 0;
    let elections = 0;
    for (let i = 0; i < 60_000 && state.status === "playing"; i++) {
      const r = driver.step(state)!;
      actions.push(r.action);
      state = r.state;
      if (r.action.type === "politics/dark") dark[ids[Number(r.seat.slice(1))]!] = (dark[ids[Number(r.seat.slice(1))]!] ?? 0) + 1;
      for (const e of r.events)
        if (e.type === "politics/mayorElection") {
          elections += 1;
          const votes = (e as unknown as { election: { votes: Record<string, number> } }).election.votes;
          for (const v of Object.values(votes)) maxVotes = Math.max(maxVotes, v);
        }
    }
    return { state, actions, maxVotes, dark, elections };
  }

  it("a four-seat game ends, a rival contests the office (4+ votes), and it replays exactly", () => {
    const ids: RivalId[] = ["brask", "corran", "hollis", "sol"];
    const g = play(16, ids);
    expect(g.state.status).toBe("over");
    expect(g.elections).toBeGreaterThan(0);
    expect(g.maxVotes).toBeGreaterThanOrEqual(4);
    expect(g.dark.hollis ?? 0).toBe(0);
    const again = play(16, ids);
    expect(again.actions).toEqual(g.actions);
  }, 120_000);

  it("a six-seat game ends with the office contested; Vell and Hollis never use the telephone", () => {
    const ids: RivalId[] = ["ashgrove", "vell", "corran", "brask", "hollis", "sol"];
    const g = play(14, ids);
    expect(g.state.status).toBe("over");
    expect(g.maxVotes).toBeGreaterThanOrEqual(4);
    expect(g.dark.vell ?? 0).toBe(0);
    expect(g.dark.hollis ?? 0).toBe(0);
  }, 120_000);
});
