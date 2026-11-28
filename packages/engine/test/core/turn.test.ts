import { describe, expect, it } from "vitest";
import {
  EngineError,
  QUARTER_STEPS,
  CLOSE_OF_BUSINESS_STEPS,
  nextInt,
  rollDice,
  roundsPerQuarter,
  stipendCents,
  makeConfig,
  deepClone,
  post,
  type GameEvent,
  type GameState,
  type Action,
} from "../../src/index";
import { defineModule, engineWith, playUntil, step, engine, newGame, apply } from "./helpers";

type Ev<T extends GameEvent["type"]> = Extract<GameEvent, { type: T }>;
const ofType = <T extends GameEvent["type"]>(evs: GameEvent[], t: T) => evs.filter((e): e is Ev<T> => e.type === t);

/** Play with the default engine, collecting every event. */
function playCollect(seed: number, seats: number, actions: number) {
  let s = newGame({ seatCount: seats, seed });
  const events: GameEvent[] = [];
  for (let i = 0; i < actions && s.status === "playing"; i++) {
    const legal = engine.legalActions(s, s.turn.active);
    const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
    const r = apply(s, a);
    events.push(...r.events);
    s = r.state;
  }
  return { state: s, events };
}

describe("dice", () => {
  it("are deterministic for a seed and always 1..6", () => {
    const a = newGame({ seed: 42 });
    const b = newGame({ seed: 42 });
    for (let i = 0; i < 500; i++) {
      const ra = rollDice(a);
      const rb = rollDice(b);
      expect(ra).toEqual(rb);
      expect(ra.d1).toBeGreaterThanOrEqual(1);
      expect(ra.d1).toBeLessThanOrEqual(6);
      expect(ra.total).toBe(ra.d1 + ra.d2);
      expect(ra.doubles).toBe(ra.d1 === ra.d2);
    }
  });

  it("differ between seeds", () => {
    const a = newGame({ seed: 1 });
    const b = newGame({ seed: 2 });
    const sa = Array.from({ length: 20 }, () => rollDice(a).total);
    const sb = Array.from({ length: 20 }, () => rollDice(b).total);
    expect(sa).not.toEqual(sb);
  });

  it("are unaffected by draws on other streams", () => {
    const noisy = engineWith([
      defineModule({
        name: "bourse",
        initState: () => ({}) as never,
        handle: () => {},
        onLand(_s, _seat, _sq, ctx) {
          for (let i = 0; i < 7; i++) nextInt(ctx.rng("market"), 0, 1000);
          nextInt(ctx.rng("custom-stream"), 0, 9);
        },
      }),
    ]);
    const plain = playUntil(engine, engine.newGame({ seatCount: 4, seed: 9 }), (s) => s.turn.turnNumber > 60);
    const loud = playUntil(noisy, noisy.newGame({ seatCount: 4, seed: 9 }), (s) => s.turn.turnNumber > 60);
    expect(loud.state.rng.dice).toEqual(plain.state.rng.dice);
    expect(loud.state.seats.map((x) => x.position)).toEqual(plain.state.seats.map((x) => x.position));
    expect(loud.state.rng.market).not.toEqual(plain.state.rng.market);
  });

  it("roll events reproduce the dice stream", () => {
    const { events } = playCollect(5, 6, 300);
    const rolls = ofType(events, "core/diceRolled");
    expect(rolls.length).toBeGreaterThan(50);
    const ref = newGame({ seatCount: 6, seed: 5 });
    for (const r of rolls) expect(rollDice(ref)).toEqual({ d1: r.d1, d2: r.d2, total: r.total, doubles: r.doubles });
  });
});

describe("movement", () => {
  it("wraps around 40 squares and flags passing the Customs House", () => {
    const { events } = playCollect(11, 3, 2000);
    const moves = ofType(events, "core/moved");
    expect(moves.length).toBeGreaterThan(200);
    let wraps = 0;
    for (const m of moves) {
      expect(m.to).toBe((m.from + m.steps) % 40);
      expect(m.passedStart).toBe(m.from + m.steps >= 40);
      if (m.passedStart) wraps++;
    }
    expect(wraps).toBeGreaterThan(10);
  });

  it("doubles grant another roll; a non-double ends rolling", () => {
    const { events } = playCollect(3, 4, 1500);
    const rolls = ofType(events, "core/diceRolled");
    expect(rolls.some((r) => r.doubles)).toBe(true);
    // Each turn: rolls are doubles except possibly the last (or the 3rd double).
    const byTurn = new Map<number, Ev<"core/diceRolled">[]>();
    let turn = 0;
    for (const e of events) {
      if (e.type === "core/turnStarted") turn = e.turnNumber;
      if (e.type === "core/diceRolled") byTurn.set(turn, [...(byTurn.get(turn) ?? []), e]);
    }
    for (const rs of byTurn.values()) {
      rs.slice(0, -1).forEach((r) => expect(r.doubles).toBe(true));
      expect(rs.length).toBeLessThanOrEqual(3);
    }
  });

  it("moveTo forward across square 0 pays the stipend; moveBy backwards does not", () => {
    const mover = engineWith([
      defineModule({
        name: "events",
        initState: () => ({}) as never,
        handle(_s, action, ctx) {
          const a = action as unknown as { type: string; seat: "s0"; to?: number; by?: number };
          if (a.type === "events/testMoveTo") ctx.moveTo(a.seat, a.to!, {});
          else if (a.type === "events/testMoveBy") ctx.moveBy(a.seat, a.by!, { land: false });
          else ctx.fail("UNKNOWN_ACTION", a.type);
        },
      }),
    ]);
    let s = mover.newGame({ seatCount: 4, seed: 1 });
    const stip = stipendCents(4);
    const c0 = s.ledger.cash.s0!;
    s = mover.apply(s, { type: "events/testMoveTo", seat: "s0", to: 35 } as unknown as Action).state;
    expect(s.seats[0]!.position).toBe(35);
    expect(s.ledger.cash.s0).toBe(c0);
    const r = mover.apply(s, { type: "events/testMoveTo", seat: "s0", to: 5 } as unknown as Action);
    s = r.state;
    expect(s.seats[0]!.position).toBe(5);
    expect(s.ledger.cash.s0).toBe(c0 + stip);
    expect(ofType(r.events, "core/landed").map((e) => e.square)).toEqual([5]);
    s = mover.apply(s, { type: "events/testMoveBy", seat: "s0", by: -8 } as unknown as Action).state;
    expect(s.seats[0]!.position).toBe(37);
    expect(s.ledger.cash.s0).toBe(c0 + stip);
  });
});

describe("Customs House stipend (§3.1)", () => {
  it("is ƒ300 × seats / 8 rounded to ƒ10", () => {
    expect([2, 3, 4, 5, 6, 7, 8].map((n) => stipendCents(n) / 100)).toEqual([80, 110, 150, 190, 230, 260, 300]);
  });

  it("is the only cash flow with no-op modules, paid once per pass or landing", () => {
    for (const seats of [2, 5, 6, 8]) {
      const { state, events } = playCollect(17 + seats, seats, 1500);
      const paid = ofType(events, "core/stipendPaid");
      const passes = ofType(events, "core/moved").filter((m) => m.passedStart);
      expect(paid.length).toBe(passes.length);
      for (const s of state.seats) {
        const n = paid.filter((p) => p.seat === s.id).length;
        expect(state.ledger.cash[s.id]).toBe(200_000 + n * stipendCents(seats));
      }
      expect(paid.every((p) => p.cents === stipendCents(seats))).toBe(true);
      expect(paid.filter((p) => p.landed).length).toBeGreaterThanOrEqual(0);
    }
  });

  it("Old Money starts with +ƒ1,000", () => {
    const s = newGame({ seats: [{ kind: "human", background: "oldMoney" }], seatCount: 3 });
    expect(s.ledger.cash.s0).toBe(300_000);
    expect(s.ledger.cash.s1).toBe(200_000);
  });
});

describe("Quarter Clock (§3.1, §3.6)", () => {
  it("roundsPerQuarter = clamp(round(16/seats), 2, 8)", () => {
    expect([2, 3, 4, 5, 6, 7, 8].map(roundsPerQuarter)).toEqual([8, 5, 4, 3, 3, 2, 2]);
  });

  for (const seats of [2, 3, 4, 5, 6, 7, 8]) {
    it(`${seats} seats: a quarter is roundsPerQuarter × seats turns, then the §3.6 pipeline runs in order`, () => {
      let s = newGame({ seatCount: seats, seed: 100 + seats });
      expect(s.clock.roundsPerQuarter).toBe(roundsPerQuarter(seats));
      const events: GameEvent[] = [];
      while (s.clock.quarter < 3) {
        const legal = engine.legalActions(s, s.turn.active);
        const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
        const r = apply(s, a);
        events.push(...r.events);
        s = r.state;
      }
      const starts = ofType(events, "core/turnStarted");
      const q1 = starts.filter((t) => t.quarter === 1);
      const q2 = starts.filter((t) => t.quarter === 2);
      // turn 1 started inside newGame; it is not in `events`
      expect(q1.length + 1).toBe(roundsPerQuarter(seats) * seats);
      expect(q2.length).toBe(roundsPerQuarter(seats) * seats);
      expect(q2[0]!.seat).toBe("s0");
      expect(q2.map((t) => t.round)).toEqual(
        Array.from({ length: q2.length }, (_, i) => Math.floor(i / seats) + 1),
      );
      const steps = ofType(events, "core/quarterStep");
      expect(steps.map((e) => e.step)).toEqual([...QUARTER_STEPS, ...QUARTER_STEPS]);
      expect(steps.slice(0, 11).every((e) => e.quarter === 1)).toBe(true);
      expect(s.clock.quarterOfYear).toBe(3);
    });
  }

  it("calls onQuarterEnd for every step in order and close of business in order", () => {
    const log: string[] = [];
    const eng = engineWith([
      defineModule({
        name: "macro",
        initState: () => ({}) as never,
        handle: () => {},
        onQuarterEnd: (_s, stepName) => void log.push(`Q:${stepName}`),
        onCloseOfBusiness: (_s, seat, stepName) => void log.push(`C:${seat}:${stepName}`),
        onTurnEnd: (_s, seat) => void log.push(`E:${seat}`),
        onTurnStart: (_s, seat) => void log.push(`S:${seat}`),
      }),
    ]);
    let s = eng.newGame({ seatCount: 8, seed: 3 });
    while (s.clock.quarter < 2) s = step(eng, s);
    const qs = log.filter((l) => l.startsWith("Q:")).map((l) => l.slice(2));
    expect(qs).toEqual([...QUARTER_STEPS]);
    const firstCob = log.filter((l) => l.startsWith("C:s0:")).slice(0, 5).map((l) => l.split(":")[2]);
    expect(firstCob).toEqual([...CLOSE_OF_BUSINESS_STEPS]);
    // the quarter pipeline runs after the last seat's turn end and before the next quarter's first turn
    const lastEnd = log.lastIndexOf("E:s7");
    expect(log.indexOf("Q:debtService")).toBe(lastEnd + 1);
    expect(log[log.indexOf("Q:gazette") + 1]).toBe("S:s0");
  });

  it("has no time limit: while two seats are solvent the game goes on (well past 40 quarters)", () => {
    const { state } = playUntil(engine, newGame({ seatCount: 8, seed: 4 }), (s) => s.clock.quarter > 41);
    expect(state.status).toBe("playing");
    expect(state.result).toBeNull();
    expect(state.clock.quarter).toBe(42);
    expect("lengthQuarters" in state.clock).toBe(false);
    expect("length" in state.config).toBe(false);
  });

  it("ends only when one solvent magnate is left; net worth is recorded but never decides it", () => {
    // s1 and s2 go bankrupt at their first turn end; s0 (not the richest, by fiat below) wins.
    const eng = engineWith([
      defineModule({
        name: "events",
        initState: () => ({}) as never,
        handle: () => {},
        onTurnEnd(_s, seat, ctx) {
          if (seat !== "s0") ctx.declareBankrupt(seat);
        },
      }),
    ]);
    const start = eng.newGame({ seatCount: 3, seed: 8 });
    post(start, { from: "EXCHEQUER", to: "s2", cents: 200_000 }, "test:give");
    const { state } = playUntil(eng, start, () => false, 200);
    expect(state.status).toBe("over");
    expect(state.turn.phase).toBe("gameOver");
    expect(state.result).toMatchObject({ winner: "s0", reason: "last solvent magnate" });
    expect(state.clock.quarter).toBe(1);
    expect(Object.keys(state.result!.netWorth).sort()).toEqual(["s0", "s1", "s2"]);
    expect(() => apply(state, { type: "core/roll", seat: state.turn.active })).toThrow(EngineError);
  });

  it("an enabled instant victory ends the game at the quarter's end; a disabled one never fires", () => {
    const mono = defineModule({
      name: "property",
      initState: () => ({}) as never,
      handle: () => {},
      victoryCheck: (st) => (st.config.instantVictories.includes("monopolist") ? { winner: "s1", reason: "Monopolist" } : null),
    });
    const eng = engineWith([mono]);
    const on = playUntil(eng, eng.newGame({ seatCount: 4, seed: 5, instantVictories: ["monopolist"] }), () => false, 2_000).state;
    expect(on.status).toBe("over");
    expect(on.result).toMatchObject({ winner: "s1", reason: "Monopolist" });
    expect(on.clock.quarter).toBe(1);
    const off = playUntil(eng, eng.newGame({ seatCount: 4, seed: 5 }), (s) => s.clock.quarter > 3, 2_000).state;
    expect(off.status).toBe("playing");
  });
});

describe("configuration: no clock, no time locks, solo-only backgrounds", () => {
  it("instant victories default to none and are normalised", () => {
    expect(makeConfig({}).instantVictories).toEqual([]);
    expect(makeConfig({ instantVictories: ["monopolist", "mayor", "mayor"] }).instantVictories).toEqual(["mayor", "monopolist"]);
    expect(() => newGame({ ...makeConfig({ seatCount: 2 }), instantVictories: ["netWorth" as never] })).toThrow(/INVALID_CONFIG/);
    expect("guided" in makeConfig({}).rules).toBe(false);
  });

  it("everyone starts with ƒ2,000 cash and nothing else", () => {
    const s = newGame({ seatCount: 6, seed: 3 });
    for (const seat of s.seats) expect(s.ledger.cash[seat.id]).toBe(200_000);
    expect(s.lots.every((l) => l.owner === null)).toBe(true);
    expect(Object.keys(s.positions)).toEqual([]);
  });

  it("multiplayer ignores backgrounds and vices (everyone identical); AI rivals keep their personalities", () => {
    const cfg = makeConfig({
      seatCount: 4,
      seats: [
        { kind: "human", background: "oldMoney", vices: ["gambler"] },
        { kind: "human", background: "barrister" },
        { kind: "ai", background: "partyMan", personality: "shark", vices: ["feud"] },
      ],
    });
    expect(cfg.seats.map((x) => x.background)).toEqual([null, null, null, null]);
    expect(cfg.seats.every((x) => x.vices.length === 0)).toBe(true);
    expect(cfg.seats[2]!.personality).toBe("shark");
    const s = newGame(cfg);
    for (const seat of s.seats) expect(s.ledger.cash[seat.id]).toBe(200_000);
    // A hand-built multiplayer config with a background is refused.
    const bad = deepClone(cfg);
    bad.seats[0]!.background = "oldMoney";
    expect(() => newGame(bad)).toThrow(/INVALID_CONFIG/);
  });

  it("solo keeps the background (Old Money +ƒ1,000)", () => {
    const cfg = makeConfig({ seatCount: 3, seats: [{ kind: "human", background: "oldMoney", vices: ["gambler"] }] });
    expect(cfg.seats[0]).toMatchObject({ background: "oldMoney", vices: ["gambler"] });
    expect(newGame(cfg).ledger.cash.s0).toBe(300_000);
  });
});

describe("hooks: three doubles, interceptRoll, pending decisions", () => {
  it("third double calls onThreeDoubles and does not move the token", () => {
    const gaoled: string[] = [];
    const eng = engineWith([
      defineModule({
        name: "events",
        initState: () => ({}) as never,
        handle: () => {},
        onThreeDoubles(_s, seat, ctx) {
          gaoled.push(seat);
          ctx.moveTo(seat, 10, { collectStipend: false, land: false });
        },
      }),
    ]);
    let found = false;
    for (let seed = 1; seed < 400 && !found; seed++) {
      let s = eng.newGame({ seatCount: 2, seed });
      for (let i = 0; i < 600 && s.status === "playing"; i++) {
        const before = s;
        const legal = eng.legalActions(s, s.turn.active);
        const a = legal.find((x) => x.type === "core/roll") ?? legal.find((x) => x.type === "core/endTurn")!;
        const r = eng.apply(s, a);
        s = r.state;
        if (r.events.some((e) => e.type === "core/threeDoubles")) {
          found = true;
          const seat = before.turn.active;
          expect(r.events.some((e) => e.type === "core/landed")).toBe(false);
          expect(s.seats.find((x) => x.id === seat)!.position).toBe(10);
          expect(s.turn.mayRollAgain).toBe(false);
          expect(eng.legalActions(s, seat).map((x) => x.type)).toEqual(["core/endTurn"]);
          expect(gaoled).toContain(seat);
          break;
        }
      }
    }
    expect(found).toBe(true);
  });

  it("interceptRoll {move:false} holds the token; forfeitRoll skips the roll", () => {
    const eng = engineWith([
      defineModule({
        name: "events",
        initState: () => ({}) as never,
        handle: () => {},
        interceptRoll: (_s, roll) => (roll.seat === "s1" ? { move: false } : undefined),
        onTurnStart: (_s, seat, ctx) => {
          if (seat === "s2") ctx.forfeitRoll(seat);
        },
      }),
    ]);
    let s = eng.newGame({ seatCount: 3, seed: 8 });
    while (s.turn.turnNumber < 40) {
      const prev = s.seats.map((x) => x.position);
      const seat = s.turn.active;
      s = step(eng, s);
      if (seat === "s1") expect(s.seats[1]!.position).toBe(prev[1]);
    }
    expect(s.seats[1]!.position).toBe(0);
    expect(s.seats[2]!.position).toBe(0);
    expect(s.seats[0]!.position).not.toBe(0);
  });

  it("a pending decision blocks roll / endTurn and pauses the quarter pipeline until resolved", () => {
    const eng = engineWith([
      defineModule({
        name: "politics",
        initState: () => ({}) as never,
        answerActions: ["politics/testVote"],
        handle(_state, action, ctx) {
          const a = action as unknown as { type: string; seat: string };
          if (a.type !== "politics/testVote") ctx.fail("UNKNOWN_ACTION", a.type);
          const p = ctx.myPending()[0];
          if (!p) throw new Error("nothing to vote on");
          ctx.resolvePending(p.id);
        },
        onQuarterEnd(_s, stepName, ctx) {
          if (stepName === "council") ctx.addPending({ kind: "vote", seats: ["s0"] });
        },
        availableActions: (state, seat) =>
          state.pending.some((p) => p.module === "politics" && p.seats.includes(seat))
            ? [{ action: { type: "politics/testVote", seat } as unknown as Action, label: "Vote", group: "Council" }]
            : [],
      }),
    ]);
    let s = eng.newGame({ seatCount: 8, seed: 21 });
    while (s.turn.phase !== "quarterEnd") s = step(eng, s);
    expect(s.clock.quarterStep).toBe(QUARTER_STEPS.indexOf("council") + 1);
    expect(s.pending).toHaveLength(1);
    expect(eng.legalActions(s, s.turn.active).map((a) => a.type)).toEqual(
      s.turn.active === "s0" ? ["politics/testVote"] : [],
    );
    expect(() => eng.apply(s, { type: "core/roll", seat: s.turn.active })).toThrow(/PENDING_DECISION/);
    const r = eng.apply(s, { type: "politics/testVote", seat: "s0" } as unknown as Action);
    const steps = ofType(r.events, "core/quarterStep").map((e) => e.step);
    expect(steps).toEqual(QUARTER_STEPS.slice(QUARTER_STEPS.indexOf("council") + 1));
    expect(r.state.clock.quarter).toBe(2);
    expect(r.state.turn.phase).toBe("desk");
    expect(r.state.turn.active).toBe("s0");
  });
});

describe("validation", () => {
  const base = (): GameState => newGame({ seatCount: 4, seed: 2 });

  it("rejects illegal actions with typed errors and leaves state untouched", () => {
    const s = base();
    const snapshot = JSON.stringify(s);
    const code = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        expect(e).toBeInstanceOf(EngineError);
        return (e as EngineError).code;
      }
      return "no error";
    };
    expect(code(() => apply(s, { type: "core/roll", seat: "s1" }))).toBe("NOT_YOUR_TURN");
    expect(code(() => apply(s, { type: "core/endTurn", seat: "s0" }))).toBe("WRONG_PHASE");
    expect(code(() => apply(s, { type: "nope/x", seat: "s0" } as unknown as Action))).toBe("UNKNOWN_ACTION");
    expect(code(() => apply(s, { type: "property/buy", seat: "s0" } as unknown as Action))).toBe("UNKNOWN_ACTION");
    expect(code(() => apply(s, { type: "core/roll", seat: "s7" }))).toBe("INVALID_ARGUMENT");
    expect(code(() => apply(s, { type: "core/fly", seat: "s0" } as unknown as Action))).toBe("UNKNOWN_ACTION");
    expect(JSON.stringify(s)).toBe(snapshot);
    const rolled = apply(s, { type: "core/roll", seat: "s0" }).state;
    if (!rolled.turn.mayRollAgain) expect(code(() => apply(rolled, { type: "core/roll", seat: "s0" }))).toBe("WRONG_PHASE");
  });

  it("rejects bad configs", () => {
    expect(() => newGame({ seatCount: 1 })).toThrow(/INVALID_CONFIG/);
    expect(() => newGame({ seatCount: 9 })).toThrow(/INVALID_CONFIG/);
  });

  it("legalActions offers exactly roll, then endTurn", () => {
    let s = base();
    expect(engine.legalActions(s, "s0")).toEqual([{ type: "core/roll", seat: "s0" }]);
    expect(engine.legalActions(s, "s1")).toEqual([]);
    while (s.turn.mayRollAgain || !s.turn.rolled) s = apply(s, { type: "core/roll", seat: "s0" }).state;
    expect(engine.legalActions(s, "s0")).toEqual([{ type: "core/endTurn", seat: "s0" }]);
  });
});
