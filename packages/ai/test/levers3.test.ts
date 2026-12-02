/**
 * The chairs' levers the rivals used to leave in the drawer (rules edition 3, docs/MAYORALTY.md
 * §2.7): the Gazette's editorial (slant) and story, and the employer's strike settlement. Each is
 * priced on the same basis as the other levers and pulled when it helps; the engine takes it.
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import { pPass } from "@lien/engine/src/modules/politics/council";
import { RIVALS, TEMPERS, buildView, createAiDriver, decide, newMemo, raceView, rivalBrain, seatState, settleWorth, slantOptions, storyWorth, type Brain, type RivalId } from "../src/index";

const engine = createEngine(MODULES);
type Obj = Record<string, any>;

function newGame(seed: number, ids: RivalId[]): GameState {
  const cfg = makeConfig({ seed, seatCount: ids.length, seats: ids.map((id) => ({ kind: "ai" as const, name: RIVALS[id].name, personality: RIVALS[id].configPersonality })) });
  return engine.newGame({ ...cfg, rulesVersion: 3 });
}

function brainsFor(ids: RivalId[]): Partial<Record<SeatId, Brain>> {
  const b: Partial<Record<SeatId, Brain>> = {};
  ids.forEach((id, i) => (b[`s${i}` as SeatId] = rivalBrain(id, "master")));
  return b;
}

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

/** Hand `seat` the chair of `ticker`: more than half its shares, taken from the other holders (the count is kept). */
function giveChair(s: GameState, seat: SeatId, ticker: string): void {
  const out = s.shares.outstanding[ticker]!;
  const want = Math.floor(out / 2) + 1;
  const h = s.shares.holdings as Record<string, Record<string, number>>;
  let need = want - (h[seat]?.[ticker] ?? 0);
  for (const k of Object.keys(h)) {
    if (k === seat || need <= 0) continue;
    const take = Math.min(need, h[k]![ticker] ?? 0);
    if (take <= 0) continue;
    h[k]![ticker] = (h[k]![ticker] ?? 0) - take;
    need -= take;
  }
  (h[seat] ??= {})[ticker] = want;
}

function motion(id: string, spec: Obj, sponsor: SeatId | null, s: GameState): Obj {
  return { id, spec, sponsor, bidCents: 5000, tabledQuarter: s.clock.quarter, tabledTurn: s.turn.turnNumber, seq: 900, stances: {}, bribes: [], editorial: 0, editorialBy: null };
}

const levers = (d: { considered: Array<{ action: Action; score: number }> }, lever: string) =>
  d.considered.filter((c) => c.action.type === "politics/lever" && (c.action as Obj).lever === lever);

const LINEUP: RivalId[] = ["sol", "ashgrove", "vell", "corran"];

describe("the Gazette's editorial (slant)", () => {
  it("slants an Investigation into itself against, and the engine takes it as the Gazette's lever", () => {
    const s = deepClone(toDesk(11, LINEUP, "s0", 3));
    giveChair(s, "s0", "PGZ");
    pol(s).agenda.push(motion("mInv", { kind: "investigation", target: "s0", stage: 1 }, "s1", s));
    const d = decide(engine, s, "s0", rivalBrain("sol", "master"), newMemo(s.turn.turnNumber))!;
    const slants = levers(d, "slant");
    expect(slants).toHaveLength(1);
    expect(slants[0]!.action).toMatchObject({ ticker: "PGZ", motion: "mInv", slant: -1 });
    expect(slants[0]!.score).toBeGreaterThan(500);
    const r = engine.apply(s, slants[0]!.action);
    expect(r.events.some((e) => e.type === "politics/leverPulled" && (e as Obj).lever.lever === "slant")).toBe(true);
    const m = pol(r.state).agenda.find((x: Obj) => x.id === "mInv");
    expect(m.editorial).toBe(-1);
    expect(pPass(r.state, m)).toBeLessThan(pPass(s, pol(s).agenda.find((x: Obj) => x.id === "mInv")));
  });

  it("prices the slant as a stance: the change in the odds times what the motion is worth, the better side only", () => {
    const s = deepClone(toDesk(11, LINEUP, "s0", 3));
    pol(s).agenda.push(motion("mInv", { kind: "investigation", target: "s0", stage: 1 }, "s1", s));
    const vs = seatState(s, "s0");
    const v = buildView(engine, s, "s0", rivalBrain("sol", "master"), vs);
    const opts = slantOptions(vs, v, "s0", 1, 400, TEMPERS.prosecutor, { seat: null, votes: 0 });
    const o = opts.find((x) => x.motion.id === "mInv")!;
    expect(o.slant).toBe(-1);
    expect(o.dp).toBeLessThan(0);
    expect(o.gain).toBeCloseTo(o.dp * -40000, 6);
  });

  it("never slants without the chair, nor a motion worth nothing to it", () => {
    const s = deepClone(toDesk(11, LINEUP, "s0", 3));
    pol(s).agenda.push(motion("mInv", { kind: "investigation", target: "s0", stage: 1 }, "s1", s));
    const d = decide(engine, s, "s0", rivalBrain("sol", "master"), newMemo(s.turn.turnNumber))!;
    expect(levers(d, "slant")).toHaveLength(0);
    const s2 = deepClone(toDesk(11, LINEUP, "s0", 3));
    giveChair(s2, "s0", "PGZ");
    pol(s2).agenda.push(motion("mHol", { kind: "publicHoliday" }, "s1", s2));
    const d2 = decide(engine, s2, "s0", rivalBrain("sol", "master"), newMemo(s2.turn.turnNumber))!;
    expect(levers(d2, "slant")).toHaveLength(0);
  });
});

describe("the Gazette's story", () => {
  it("prints a story on the richest rival once his scandal is public, and the engine takes it", () => {
    const s = deepClone(toDesk(13, LINEUP, "s0", 3));
    giveChair(s, "s0", "PGZ");
    const v0 = buildView(engine, s, "s0", rivalBrain("sol", "master"), seatState(s, "s0"));
    const rich = (v0.leader ?? "s1") as SeatId;
    pol(s).seats[rich].scandal = 30;
    const d = decide(engine, s, "s0", rivalBrain("sol", "master"), newMemo(s.turn.turnNumber))!;
    const st = levers(d, "story").find((c) => (c.action as Obj).target === rich);
    expect(st).toBeDefined();
    expect(st!.score).toBeGreaterThan(500);
    const rep0 = pol(s).seats[rich].reputation as number;
    const r = engine.apply(s, st!.action);
    expect(pol(r.state).seats[rich].reputation).toBe(Math.max(0, rep0 - 5));
  });

  it("is worth more on the front-runner, and most when it takes his standing (Reputation under 20)", () => {
    const s = deepClone(toDesk(13, LINEUP, "s0", 3));
    const vs = seatState(s, "s0");
    const v = buildView(engine, s, "s0", rivalBrain("sol", "master"), vs);
    const rv = raceView(vs, "s0", v.belief);
    const other = (["s1", "s2", "s3"] as SeatId[]).find((x) => x !== v.leader)!;
    const asFront = storyWorth(vs, rv, v, other, TEMPERS.prosecutor, 400, { seat: other, votes: 4 }, false);
    const asOther = storyWorth(vs, rv, v, other, TEMPERS.prosecutor, 400, { seat: null, votes: 0 }, false);
    expect(asFront).toBeGreaterThan(asOther);
    expect(asOther).toBeGreaterThan(0);
    const s2 = deepClone(s);
    pol(s2).seats[other].reputation = 22;
    const vs2 = seatState(s2, "s0");
    const rv2 = raceView(vs2, "s0", v.belief);
    expect(storyWorth(vs2, rv2, v, other, TEMPERS.prosecutor, 400, { seat: other, votes: 4 }, false)).toBeGreaterThan(asFront + 1e5);
  });

  it("is never offered on a rival whose scandal is hidden (under 25): the seat cannot see it", () => {
    const s = deepClone(toDesk(13, LINEUP, "s0", 3));
    giveChair(s, "s0", "PGZ");
    pol(s).seats.s1.scandal = 24;
    const d = decide(engine, s, "s0", rivalBrain("sol", "master"), newMemo(s.turn.turnNumber))!;
    expect(levers(d, "story").filter((c) => (c.action as Obj).target === "s1")).toHaveLength(0);
  });
});

describe("the employer's strike settlement", () => {
  function struck(seed: number, ids: RivalId[], ward: number, lotsTo: SeatId | null): GameState {
    const s = deepClone(toDesk(seed, ids, "s0", 3));
    giveChair(s, "s0", "FSI");
    (s.modules.events as unknown as Obj).strikes.push({ ward, startedRound: 0, untilRound: 1e9, untilTurn: s.turn.turnNumber + 12, cause: "test", strikebreakersTried: false });
    const cash = s.ledger.cash as Record<string, number>;
    const top = Math.max(0, 50_000 - (cash.FSI ?? 0));
    cash.FSI = (cash.FSI ?? 0) + top;
    cash.ECONOMY = (cash.ECONOMY ?? 0) - top;
    // Ward 4 (the Foundry's) whole to one seat: its charter.
    if (lotsTo) for (const sq of [16, 18, 19]) s.lots[sq]!.owner = lotsTo;
    return s;
  }

  it("settles the Foundry ward's strike when it holds land there, and the engine takes it", () => {
    const s = struck(17, ["hollis", "ashgrove", "vell", "sol"], 4, "s0");
    const d = decide(engine, s, "s0", rivalBrain("hollis", "master"), newMemo(s.turn.turnNumber))!;
    const st = levers(d, "settleStrike");
    expect(st).toHaveLength(1);
    expect(st[0]!.score).toBeGreaterThan(500);
    const r = engine.apply(s, st[0]!.action);
    expect(r.events.some((e) => e.type === "politics/leverPulled" && (e as Obj).lever.lever === "settleStrike")).toBe(true);
  });

  it("values its own rents in the ward and the blame it spares itself, and counts the blame it spares a rival", () => {
    const s = struck(17, ["hollis", "ashgrove", "vell", "sol"], 4, "s0");
    const bare = struck(17, ["hollis", "ashgrove", "vell", "sol"], 4, null);
    const his = struck(17, ["hollis", "ashgrove", "vell", "sol"], 4, "s1");
    const worth = (st: GameState, t: keyof typeof TEMPERS) => {
      const vs = seatState(st, "s0");
      const v = buildView(engine, st, "s0", rivalBrain("hollis", "master"), vs);
      return settleWorth(vs, v, "s0", "FSI", TEMPERS[t], 400, raceView(vs, "s0", v.belief), { seat: null, votes: 0 });
    };
    expect(worth(s, "steward")).toBeGreaterThan(worth(bare, "steward"));
    expect(worth(his, "steward")).toBeLessThan(worth(bare, "steward"));
  });
});

describe("chairs bought for their levers, by temper", () => {
  const chairBuys = (d: { considered: Array<{ action: Action; reason: string }> }) => d.considered.filter((c) => c.action.type === "bourse/buy" && /toward its chair/.test(c.reason));
  /** The same desk with the clock set to quarter `q` (2nd quarter of its year) and cash to spare. */
  function at(q: number): GameState {
    const s = deepClone(toDesk(19, ["brask", "ashgrove", "vell", "sol"], "s0", 3));
    s.clock.quarter = q;
    s.clock.quarterOfYear = 2;
    s.clock.year = Math.ceil(q / 4);
    const cash = s.ledger.cash as Record<string, number>;
    cash.s0 = (cash.s0 ?? 0) + 400_000;
    cash.ECONOMY = (cash.ECONOMY ?? 0) - 400_000;
    return s;
  }

  it("the boss keeps its cash in land until the year before players stand (Q6), then buys toward the Gazette", () => {
    expect(TEMPERS.boss.chairsFrom).toBe(6);
    expect(TEMPERS.boss.maxChairs).toBe(1);
    const early = at(3);
    const d1 = decide(engine, early, "s0", rivalBrain("brask", "master"), newMemo(early.turn.turnNumber))!;
    expect(chairBuys(d1)).toHaveLength(0);
    const late = at(6);
    const d2 = decide(engine, late, "s0", rivalBrain("brask", "master"), newMemo(late.turn.turnNumber))!;
    expect(chairBuys(d2).map((c) => (c.action as Obj).ticker)).toEqual(["PGZ"]);
  });

  it("the agitator waits for Q6 too, for one employer; the landlord and the prosecutor still buy from Q2; the others only for a race", () => {
    for (const id of ["landlord", "prosecutor"] as const) expect(TEMPERS[id].chairsFrom).toBe(2);
    expect(TEMPERS.agitator).toMatchObject({ chairsFrom: 6, maxChairs: 1 });
    for (const id of ["prudent", "steward", "utility", "neutral"] as const) expect(TEMPERS[id].chairsFrom).toBe(Infinity);
  });
});
