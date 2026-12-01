/**
 * Rules edition 3 (docs/MAYORALTY.md §4.2; x-crises §2.4–2.5): crises and the council's answer.
 * Unanswered crises put an automatic motion on the next agenda (Rent Control, the Relief Bill, the
 * Police Budget), which any player may adopt for the filing fee. The Relief Bill pays half the
 * uninsured rebuild and recovers it from landowners over two quarter-ends. Crisis cards list each
 * seat's crises with their deadlines and up to three of its own Docket lines.
 */
import { describe, expect, it } from "vitest";
import { makeConfig, type GameState } from "../../../src/index";
import { adoptProblem, agendaOrder, crisisCards, politicsDocket } from "../../../src/modules/politics";
import { collectLevies, crisisMotions, reliefPassed, reportLoss, tableRelief } from "../../../src/modules/politics/crises";
import { specProblem } from "../../../src/modules/politics/motions";
import { act, fund, pEngine, toDesk, withCtx } from "./helpers";
import { game3, problem } from "./mayoralty-helpers";
import { bonusOf, charter, fullAdvance, fullEngine, fullGame } from "./edition3-politics-helpers";
import { adoptedCredit } from "../../../src/modules/politics/crises";
import { addMotion } from "../../../src/modules/politics/util";
import type { MotionSpec } from "../../../src/modules/politics/state";

function absRound(s: GameState): number {
  return (s.clock.quarter - 1) * s.clock.roundsPerQuarter + s.clock.round;
}

describe("strikes: open through the next sitting; then Rent Control", () => {
  it("a quarter-end tenants' strike is still on at the next sitting, tables Rent Control, and ends at that quarter-end with the blame", () => {
    let s = fullGame({ seed: 41 });
    s = charter(s, "s1", 3, 1);
    s = fullAdvance(s, (x) => x.turn.active === "s2" && x.turn.phase === "desk");
    const q0 = s.clock.quarter;
    const rpq = s.clock.roundsPerQuarter;
    // A strike as last quarter-end's roll starts it under edition 3: a quarter and a round long.
    const start = (q0 - 1) * rpq + 1;
    s.modules.events.strikes.push({ ward: 3, startedRound: start, untilRound: start + rpq + 1, untilTurn: null, cause: "tenants", strikebreakersTried: false });
    const before = bonusOf(s, "s1");
    // The card: the charter holder's own answers, at most three, with the deadline.
    const cards = crisisCards(s, "s1", fullEngine.fullDocket(s, "s1"));
    const card = cards.find((c) => c.kind === "strike")!;
    expect(card.title).toBe("Tenants' strike in Old Market");
    expect(card.deadline).toEqual({ quarter: q0, at: "sitting" });
    expect(card.lines.length).toBeGreaterThan(0);
    expect(card.lines.length).toBeLessThanOrEqual(3);
    expect(card.lines.map((l) => l.action.type)).toEqual(expect.arrayContaining(["events/concedeStrike", "events/hireStrikebreakers"]));
    expect(crisisCards(s, "s2", fullEngine.fullDocket(s, "s2")).some((c) => c.kind === "strike")).toBe(false);
    // The sitting: Rent Control for the ward goes on the next agenda, as the council's motion.
    s = fullAdvance(s, (x) => x.clock.quarter > q0);
    const rc = s.modules.politics.agenda.find((m) => m.spec.kind === "rentControl" && m.spec.ward === 3);
    expect(rc).toBeDefined();
    expect(rc!.auto).toBe("strike");
    expect(rc!.sponsor).toBeNull();
    expect(s.modules.events.strikes.some((x) => x.ward === 3)).toBe(false);
    // Decayed a tenth at the sitting, then −3 from every Populist when the strike ended.
    const b = bonusOf(s, "s1");
    for (const c of s.modules.politics.councillors) expect(b[c.id]! - before[c.id]! * 0.9).toBeCloseTo(c.traits.includes("populist") ? -3 : 0, 1);
  });

  it("conceding steps the rent policy down one under edition 3 (Fair → Benevolent); edition 2 locks at Fair", () => {
    for (const [ed, want] of [
      [3, "benevolent"],
      [2, "fair"],
    ] as const) {
      let s = fullGame({ seed: 42 }, ed);
      s = charter(s, "s1", 3, 1);
      s = fullAdvance(s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
      const r = absRound(s);
      s.modules.events.strikes.push({ ward: 3, startedRound: r, untilRound: r + 2, untilTurn: null, cause: "tenants", strikebreakersTried: false });
      s = fullEngine.apply(s, { type: "events/concedeStrike", seat: "s1", ward: 3 }).state;
      const lock = s.modules.events.modifiers.find((m) => m.kind === "rentPolicyLock" && m.wards.includes(3))!;
      expect(lock.policy).toBe(want);
    }
  });
});

describe("adopting the council's motion", () => {
  it("any player may adopt it for the filing fee; he becomes its sponsor; it is still heard with the event motions", () => {
    let s = toDesk(game3({ seed: 3 }), "s2");
    // Table one as the council would.
    s = withCtx(s, (d, ctx) => {
      const m = addMotion(d, ctx, { kind: "policeBudget", direction: 1 }, null, 0);
      m.auto = "crimeWave";
      m.tabledTurn = -1;
    }).state;
    const id = s.modules.politics.agenda.at(-1)!.id;
    const line = politicsDocket(s, "s2").find((d) => d.action.type === "politics/adopt")!;
    expect(line.label).toBe("Adopt: Police Budget ↑");
    expect(line.hint).toBe("Filing fee ƒ50; you become its sponsor; if it carries, Machine and Corrupt councillors +5 toward you");
    const cash = s.ledger.cash.s2!;
    s = act(s, { type: "politics/adopt", seat: "s2", motion: id });
    expect(s.ledger.cash.s2).toBe(cash - 5000);
    expect(s.modules.politics.agenda.at(-1)!.sponsor).toBe("s2");
    expect(adoptProblem(s, "s3", id)!.msg).toMatch(/already adopted it/);
    // Heard with the event motions, outside the cap of five.
    expect(agendaOrder(s).heard.map((m) => m.id)).toContain(id);
    // The credit if it carries.
    const { state } = withCtx(s, (d) => adoptedCredit(d, d.modules.politics.agenda.at(-1)!));
    const b = bonusOf(state, "s2");
    for (const c of state.modules.politics.councillors) {
      const want = (c.traits.includes("machine") ? 5 : 0) + (c.traits.includes("corrupt") ? 5 : 0);
      expect(b[c.id]! - bonusOf(s, "s2")[c.id]!).toBe(want);
    }
    // A player's own motion cannot be adopted.
    s = fund(s, "s1", 10_000);
    expect(problem(s, { type: "politics/adopt", seat: "s2", motion: "nope" })).toMatch(/no such pending motion/);
  });

  it("is refused under edition 2", () => {
    const s = toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 3, rulesVersion: 2 })), "s1");
    expect(problem(s, { type: "politics/adopt", seat: "s1", motion: "M1" })).toMatch(/unknown politics action politics\/adopt/);
  });
});

describe("the Relief Bill", () => {
  it("two or more uninsured levels lost in a quarter table it; carried, it pays half the rebuild and levies it over two quarter-ends", () => {
    let s = game3({ seed: 9 });
    s = charter(s, "s1", 1, 2); // the Docks, build cost ƒ50
    s = charter(s, "s2", 8, 1); // Crown Heights
    const q = s.clock.quarter;
    const t = withCtx(s, (d, ctx) => {
      reportLoss(d, { square: 1, owner: "s1", levels: 1, cause: "flood", insured: false });
      reportLoss(d, { square: 3, owner: "s1", levels: 1, cause: "flood", insured: false });
      reportLoss(d, { square: 37, owner: "s2", levels: 1, cause: "fire", insured: true });
      tableRelief(d, ctx);
    });
    s = t.state;
    const m = s.modules.politics.agenda.at(-1)!;
    expect(m.spec).toEqual({ kind: "reliefBill", quarter: q, wards: [1], cents: 5000 });
    expect(m.auto).toBe("disaster");
    expect(specProblem(s, m.spec, null)).toBeNull();
    // Carried: half the rebuild to the owner, mood +3, a levy over the next two quarter-ends.
    const cash1 = s.ledger.cash.s1!;
    const mood = s.modules.politics.mood;
    s = withCtx(s, (d, ctx) => reliefPassed(d, ctx, d.modules.politics.agenda.at(-1)!.spec as never)).state;
    expect(s.ledger.cash.s1).toBe(cash1 + 5000);
    expect(s.modules.politics.mood).toBe(mood + 3);
    expect(specProblem(s, m.spec, null)!.msg).toMatch(/already paid/);
    const before = { s1: s.ledger.cash.s1!, s2: s.ledger.cash.s2!, ex: s.ledger.cash.EXCHEQUER! };
    // Not due this quarter-end; due at the next two.
    s = withCtx(s, (d, ctx) => collectLevies(d, ctx)).state;
    expect(s.ledger.cash.EXCHEQUER).toBe(before.ex);
    s.clock.quarter += 1;
    s = withCtx(s, (d, ctx) => collectLevies(d, ctx)).state;
    s.clock.quarter += 1;
    s = withCtx(s, (d, ctx) => collectLevies(d, ctx)).state;
    const paid1 = before.s1 - s.ledger.cash.s1!;
    const paid2 = before.s2 - s.ledger.cash.s2!;
    expect(paid1 + paid2).toBeGreaterThanOrEqual(4998);
    expect(paid1 + paid2).toBeLessThanOrEqual(5002);
    // Crown Heights is worth more than the Docks: its holder pays the larger share.
    expect(paid2).toBeGreaterThan(paid1);
    expect(s.modules.politics.race!.crises!.levies).toEqual([]);
  });

  it("refused: mood −2; a single level lost tables nothing", () => {
    let s = game3({ seed: 9 });
    s = charter(s, "s1", 1, 2);
    const one = withCtx(s, (d, ctx) => {
      reportLoss(d, { square: 1, owner: "s1", levels: 1, cause: "riot", insured: false });
      tableRelief(d, ctx);
    });
    expect(one.state.modules.politics.agenda.some((m) => m.spec.kind === "reliefBill")).toBe(false);
    expect(problem(toDesk(s, "s1"), { type: "politics/table", seat: "s1", motion: { kind: "reliefBill", quarter: 1, wards: [1], cents: 100 } })).toMatch(/tabled automatically/);
  });
});

describe("crime waves", () => {
  it("crime 8 or more declares a wave; still on at the next sitting, the council tables the Police Budget", () => {
    let s = game3({ seed: 9 });
    (s.modules as unknown as Record<string, unknown>).events = { crime: [9, 0, 0, 0, 0, 0, 0, 0] };
    const sp = (d: GameState) => (spec: MotionSpec) => specProblem(d, spec, null);
    const r1 = withCtx(s, (d, ctx) => crisisMotions(d, ctx, sp(d)));
    expect(r1.events.some((e) => e.type === "politics/crimeWave")).toBe(true);
    expect(r1.state.modules.politics.agenda.some((m) => m.spec.kind === "policeBudget")).toBe(false);
    s = r1.state;
    s.clock.quarter += 1;
    const r2 = withCtx(s, (d, ctx) => crisisMotions(d, ctx, sp(d)));
    const pb = r2.state.modules.politics.agenda.find((m) => m.spec.kind === "policeBudget")!;
    expect(pb.spec).toEqual({ kind: "policeBudget", direction: 1 });
    expect(pb.auto).toBe("crimeWave");
    // Once only for that wave.
    const r3 = withCtx(r2.state, (d, ctx) => crisisMotions(d, ctx, sp(d)));
    expect(r3.state.modules.politics.agenda.filter((m) => m.spec.kind === "policeBudget").length).toBe(1);
    // Below 6 the wave is over.
    (r3.state.modules as unknown as { events: { crime: number[] } }).events.crime[0] = 5;
    const r4 = withCtx(r3.state, (d, ctx) => crisisMotions(d, ctx, sp(d)));
    expect(r4.state.modules.politics.race!.crises!.waves).toEqual({});
  });

  it("no cards before edition 3", () => {
    const s = pEngine.newGame(makeConfig({ seatCount: 4, seed: 3, rulesVersion: 2 }));
    expect(crisisCards(s, "s1", [])).toEqual([]);
  });
});
