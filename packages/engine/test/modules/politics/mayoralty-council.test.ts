/**
 * Rules edition 3 (docs/MAYORALTY.md §2.4, §2.6): the Motion of No Confidence and its snap
 * election, the money cap, the top-donor floor, one side per race, declared-stance antagonism,
 * bribe scandal by size, and Ward Charter nomination. Each edition-3 rule is also checked to be
 * absent under edition 2.
 */
import { describe, expect, it } from "vitest";
import { makeConfig, type GameEvent, type GameState } from "../../../src/index";
import { councillorViews, decide, mayorStance, moodTerm, traitBias } from "../../../src/modules/politics/council";
import { noConfidenceProblem, politicsDocket } from "../../../src/modules/politics";
import type { Motion } from "../../../src/modules/politics/state";
import { act, advance, fund, own, pEngine, toDesk } from "./helpers";
import { game3, late, problem, toNextQuarterE } from "./mayoralty-helpers";

const NC = { kind: "noConfidence" } as const;

function game2(seed = 7): GameState {
  return pEngine.newGame(makeConfig({ seatCount: 4, seed, rulesVersion: 2 }));
}

function ncMotion(s: GameState): Motion {
  return { id: "mX", spec: { kind: "noConfidence" }, sponsor: "s1", bidCents: 15_000, tabledQuarter: s.clock.quarter, tabledTurn: 0, seq: 1, stances: {}, bribes: [], editorial: 0, editorialBy: null };
}

describe("Motion of No Confidence: tabling (§2.4)", () => {
  it("not before quarter 8, when players first stand for Mayor", () => {
    let s = game3({ seed: 21 });
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors) c.bonus.s1 = 40_000;
    expect(noConfidenceProblem(s, "s1")!.msg).toBe("no Motion of No Confidence before quarter 8");
    late(s, 7);
    expect(noConfidenceProblem(s, "s1")!.msg).toBe("no Motion of No Confidence before quarter 8");
    late(s, 9);
    expect(noConfidenceProblem(s, "s1")).toBeNull();
  });

  it("needs 3 councillors at +20; costs ƒ150; one at a time; never in a fourth quarter", () => {
    let s = late(game3({ seed: 21 }));
    s = toDesk(s, "s1");
    expect(noConfidenceProblem(s, "s1")!.msg).toBe("3 councillors at +20 or more toward you are needed; you have 0");
    for (const c of s.modules.politics.councillors.slice(9, 11)) c.bonus.s1 = 25_000;
    expect(noConfidenceProblem(s, "s1")!.msg).toBe("3 councillors at +20 or more toward you are needed; you have 2");
    s.modules.politics.councillors[11]!.bonus.s1 = 25_000;
    expect(noConfidenceProblem(s, "s1")).toBeNull();
    // The Docket carries the line, available, at the fee.
    const line = politicsDocket(s, "s1").find((d) => (d.action as { motion?: { kind: string } }).motion?.kind === "noConfidence")!;
    expect(line.available).toBe(true);
    expect(line.cost).toBe(15_000);
    expect(line.label).toMatch(/^Table: Motion of No Confidence in Mayor /);
    const cash = s.ledger.cash.s1!;
    s = act(s, { type: "politics/table", seat: "s1", motion: NC });
    expect(s.ledger.cash.s1).toBe(cash - 15_000);
    // One at a time: another seat with the support is refused.
    s = toDesk(s, "s2");
    for (const c of s.modules.politics.councillors.slice(9, 12)) c.bonus.s2 = 25_000;
    expect(noConfidenceProblem(s, "s2")!.msg).toBe("a Motion of No Confidence is already on the agenda");
    // Not in a fourth quarter.
    let q4 = late(game3({ seed: 21 }));
    q4 = advance(q4, (x) => x.clock.quarterOfYear === 4 && x.turn.active === "s1" && x.turn.phase === "desk");
    for (const c of q4.modules.politics.councillors.slice(9, 12)) c.bonus.s1 = 25_000;
    expect(noConfidenceProblem(q4, "s1")!.msg).toBe("not in a fourth quarter: an election of a Mayor is already due");
  });

  it("is not a motion at all under edition 2", () => {
    let s = game2(21);
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors) c.bonus.s1 = 40_000;
    expect(problem(s, { type: "politics/table", seat: "s1", motion: NC })).toMatch(/unknown motion kind noConfidence/);
    expect(politicsDocket(s, "s1").some((d) => (d.action as { motion?: { kind: string } }).motion?.kind === "noConfidence")).toBe(false);
  });

  it("the Gazette may not slant it", () => {
    let s = late(game3({ seed: 21 }));
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors.slice(9, 12)) c.bonus.s1 = 25_000;
    s = act(s, { type: "politics/table", seat: "s1", motion: NC });
    s.shares.outstanding.PGZ = 100;
    s.shares.holdings.s1 = { ...(s.shares.holdings.s1 ?? {}), PGZ: 60 };
    const id = s.modules.politics.agenda.find((m) => m.spec.kind === "noConfidence")!.id;
    expect(problem(s, { type: "politics/editorial", seat: "s1", motion: id, slant: 1 })).toMatch(/may not slant a Motion of No Confidence/);
  });
});

describe("Motion of No Confidence: the vote (§2.4)", () => {
  it("mood term (75 − mood)/10, −1 more above 75; trait leanings; the Gazette's slant has no row", () => {
    const s = game3();
    const m = ncMotion(s);
    for (const [mood, t] of [
      [65, 1],
      [75, 0],
      [35, 4],
      [80, -1.5],
    ] as const) {
      s.modules.politics.mood = mood;
      expect(moodTerm(s, m)).toBeCloseTo(t, 12);
    }
    const c = { ...s.modules.politics.councillors[0]! };
    const lean = (traits: string[]) => traitBias(s, { ...c, traits: traits as never }, m.spec);
    expect([lean(["reformer"]), lean(["populist"]), lean(["developer"]), lean(["corrupt"]), lean(["machine"])]).toEqual([1, 2, 0, -1, -3]);
  });

  it("a tie fails; the Mayor has no casting vote and no veto", () => {
    const s = game3();
    const m = ncMotion(s);
    expect(decide(s, m, 6, 6, 1, 5, true)).toEqual({ passed: false, vetoed: false, reason: "tied 6–6, lost" });
    expect(decide(s, m, 8, 5, -1, -10, true)).toEqual({ passed: true, vetoed: false, reason: "carried 8–5" });
    expect(decide(s, m, 4, 2, 1, 5, true).passed).toBe(false); // quorum 7
  });

  it("a Machine Mayor does not whip the Machine on No Confidence: no forced vote, no +0.5 x his stance (review #11)", () => {
    const s = game3();
    const cs = s.modules.politics.councillors;
    for (const c of cs.slice(0, 5)) c.traits = ["machine"];
    s.modules.politics.mayor = cs[0]!.id;
    const nc = ncMotion(s);
    // The Mayor leans hard against it (Machine −3), so his stance is −1...
    expect(mayorStance(s, nc)).toBe(-1);
    const views = councillorViews(s, nc);
    expect(views.every((v) => v.vacant || v.forced === null)).toBe(true);
    // ...yet a Machine councillor's lean is his own: the same as on a motion with no Mayor at all.
    const free = JSON.parse(JSON.stringify(s)) as GameState;
    free.modules.politics.mayor = null;
    expect(views.map((v) => v.mu)).toEqual(councillorViews(free, nc).map((v) => v.mu));
    // An ordinary motion is still whipped.
    const other: Motion = { ...nc, id: "mY", spec: { kind: "capitalGains" } as Motion["spec"] };
    const ms = mayorStance(s, other);
    if (ms !== 0) expect(councillorViews(s, other).filter((v) => v.forced !== null).length).toBe(4);
  });

  it("carried: the council elects a Mayor at that quarter-end, 7 votes to win; the snap win ends the game", () => {
    let s = late(game3({ seed: 23 }));
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors.slice(0, 10)) c.bonus.s1 = 40_000;
    s.modules.politics.mood = 30;
    s = act(s, { type: "politics/table", seat: "s1", motion: NC });
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const vote = events.find((e) => e.type === "politics/vote" && e.result.spec.kind === "noConfidence") as Extract<GameEvent, { type: "politics/vote" }>;
    expect(vote.result.passed).toBe(true);
    const el = (events.find((e) => e.type === "politics/mayorElection") as Extract<GameEvent, { type: "politics/mayorElection" }>).election;
    expect(el.kind).toBe("snap");
    expect(el.need).toBe(7);
    expect(el.winner).toBe("s1");
    expect(s.status).toBe("over");
    expect(s.result!.reason).toBe(`Mayor of Porthaven: elected ${el.votes.s1}–${13 - el.votes.s1!} after a Motion of No Confidence`);
  });

  it("lost: the sponsor's No voters resent him; none may be tabled for 2 quarters after the vote", () => {
    let s = late(game3({ seed: 24 }));
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors.slice(9, 12)) c.bonus.s1 = 25_000;
    s.modules.politics.mood = 95;
    s = act(s, { type: "politics/table", seat: "s1", motion: NC });
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const vote = events.find((e) => e.type === "politics/vote" && e.result.spec.kind === "noConfidence") as Extract<GameEvent, { type: "politics/vote" }>;
    expect(vote.result.passed).toBe(false);
    expect(events.some((e) => e.type === "politics/mayorElection")).toBe(false);
    // Each councillor who voted No resents the sponsor (−10, then the quarter's decay).
    const favoured = s.modules.politics.councillors.slice(9, 12).map((c) => c.id);
    const noes = Object.entries(vote.result.votes).filter(([, v]) => v === "no");
    expect(noes.length).toBeGreaterThan(0);
    for (const [id] of noes) {
      const c = s.modules.politics.councillors.find((x) => x.id === id)!;
      expect(c.bonus.s1).toBe(((favoured.includes(id) ? 25_000 : 0) - 10_000) * 0.9);
    }
    expect(s.modules.politics.race!.ncLockUntil).toBe(12);
    expect(s.modules.politics.race!.snapDue).toBe(false);
    s = toDesk(s, "s1");
    for (const c of s.modules.politics.councillors.slice(9, 12)) c.bonus.s1 = 25_000;
    expect(noConfidenceProblem(s, "s1")!.msg).toBe("no Motion of No Confidence before quarter 12");
  });
});

describe("money and favours (§2.6)", () => {
  it("lobbying, donations and Mayoral backing: ƒ200 per councillor per seat per quarter, together", () => {
    let s = game3({ seed: 8 });
    s = fund(s, "s0", 1_000_000);
    s = toDesk(s, "s0");
    s = act(s, { type: "politics/lobby", seat: "s0", councillor: "c1", cents: 15_000 });
    expect(problem(s, { type: "politics/donate", seat: "s0", councillor: "c1", cents: 6_000 })).toMatch(/ƒ200 a quarter to each councillor: ƒ50 left with /);
    s = act(s, { type: "politics/donate", seat: "s0", councillor: "c1", cents: 5_000 });
    expect(problem(s, { type: "politics/backMayor", seat: "s0", councillor: "c1", cents: 1 })).toMatch(/none left with .* this quarter/);
    s = act(s, { type: "politics/lobby", seat: "s0", councillor: "c2", cents: 20_000 });
    // Next quarter the allowance is new.
    s = advance(s, (x) => x.clock.quarter === 2 && x.turn.active === "s0" && x.turn.phase === "desk");
    s = act(s, { type: "politics/backMayor", seat: "s0", councillor: "c1", cents: 20_000 });
    // Edition 2: no cap.
    let t = fund(game2(8), "s0", 1_000_000);
    t = toDesk(t, "s0");
    t = act(t, { type: "politics/lobby", seat: "s0", councillor: "c1", cents: 50_000 });
    expect(t.modules.politics.race).toBeUndefined();
  });

  it("the top-donor bonus needs a gift of ƒ100 or more, and one side of a race only", () => {
    const run = (s: GameState, cents: number) => {
      s = fund(s, "s0", 1_000_000);
      s = advance(s, (x) => x.clock.quarterOfYear === 4 && x.turn.active === "s0" && x.turn.phase === "desk");
      for (const c of s.modules.politics.councillors) s = act(s, { type: "politics/campaign", seat: "s0", councillor: c.id, side: "incumbent", cents });
      return s;
    };
    let s3 = run(game3({ seed: 12 }), 1);
    expect(problem(s3, { type: "politics/campaign", seat: "s0", councillor: "c1", side: "challenger", cents: 1 })).toMatch(/one side only/);
    s3 = toNextQuarterE(s3, []);
    expect(s3.modules.politics.councillors.some((c) => c.bonus.s0 !== undefined)).toBe(false);
    // Edition 2: a cent buys the +15 (decayed in the same step to 13.5), and both sides are open.
    let s2 = run(game2(12), 1);
    expect(problem(s2, { type: "politics/campaign", seat: "s0", councillor: "c1", side: "challenger", cents: 1 })).toBeNull();
    s2 = toNextQuarterE(s2, []);
    expect(s2.modules.politics.councillors.filter((c) => c.bonus.s0 === 13_500).length).toBeGreaterThan(0);
  });

  it("antagonism only for declared stances: never the party a motion is about", () => {
    const run = (s: GameState) => {
      s = toDesk(s, "s1");
      s = act(s, { type: "politics/table", seat: "s1", motion: { kind: "investigation", target: "s2", stage: 1 } });
      s.modules.politics.mood = 20; // the council leans hard toward an anti-landlord motion: most vote yes
      return toNextQuarterE(s, []);
    };
    const s3 = run(game3({ seed: 14 }));
    const s2 = run(game2(14));
    const resented = (s: GameState) => s.modules.politics.councillors.filter((c) => (c.bonus.s2 ?? 0) < 0).length;
    expect(resented(s2)).toBeGreaterThan(0);
    expect(resented(s3)).toBe(0);
  });

  it("bribe scandal: +5 for each ƒ250 or part (+15 each to a Reformer); edition 2 is +5 whatever the size", () => {
    const run = (s: GameState) => {
      s = fund(s, "s0", 1_000_000);
      s = toDesk(s, "s0");
      s = act(s, { type: "politics/table", seat: "s0", motion: { kind: "policeBudget", direction: 1 } });
      const m = s.modules.politics.agenda[0]!.id;
      const c = s.modules.politics.councillors.find((x) => !x.traits.includes("reformer"))!;
      return act(s, { type: "politics/bribe", seat: "s0", councillor: c.id, motion: m, side: 1, cents: 60_000 });
    };
    expect(run(game3({ seed: 15 })).modules.politics.seats.s0!.scandal).toBe(15);
    expect(run(game2(15)).modules.politics.seats.s0!.scandal).toBe(5);
  });
});

describe("Ward Charter nomination (§2.6, §4.5)", () => {
  it("the charter holder names the challenger's traits; if he wins he starts +15 toward the nominator", () => {
    let s = game3({ seed: 16 });
    s = own(own(s, 1, "s1"), 3, "s1"); // the Docks (ward 1)
    s = fund(s, "s0", 5_000_000);
    s = advance(s, (x) => x.clock.quarterOfYear === 4 && x.turn.active === "s1" && x.turn.phase === "desk");
    expect(problem(s, { type: "politics/nominate", seat: "s1", ward: 1, traits: ["developer", "machine", "corrupt"] })).toMatch(/one or two traits/);
    expect(problem(s, { type: "politics/nominate", seat: "s1", ward: 2, traits: ["developer"] })).toMatch(/only the holder of the Ward Charter/);
    const events: GameEvent[] = [];
    const r = pEngine.apply(s, { type: "politics/nominate", seat: "s1", ward: 1, traits: ["developer", "machine"] });
    s = r.state;
    events.push(...r.events);
    const c1 = s.modules.politics.councillors.find((c) => c.ward === 1)!;
    expect(s.modules.politics.challengers[c1.id]!.traits).toEqual(["developer", "machine"]);
    expect(events.find((e) => e.type === "politics/challengerNamed")).toMatchObject({ seat: "s1", ward: 1, councillor: c1.id, traits: ["developer", "machine"] });
    expect(problem(s, { type: "politics/nominate", seat: "s1", ward: 1, traits: ["populist"] })).toMatch(/already named/);
    // s0 puts ƒ2,000 behind the challenger so he wins the seat.
    s = toDesk(s, "s0");
    s = act(s, { type: "politics/campaign", seat: "s0", councillor: c1.id, side: "challenger", cents: 200_000 });
    s = toNextQuarterE(s, events);
    const race = events.find((e) => e.type === "politics/electionResult" && e.councillor === c1.id) as Extract<GameEvent, { type: "politics/electionResult" }>;
    expect(race.incumbentWon).toBe(false);
    const won = s.modules.politics.councillors.find((c) => c.id === c1.id)!;
    expect(won.traits).toEqual(["developer", "machine"]);
    expect(won.bonus.s1).toBe(15_000); // not decayed in the step it is paid
    expect(won.bonus.s0).toBe(15_000); // s0 is the winner's top donor
    expect(events.some((e) => e.type === "politics/nomineeElected" && e.seat === "s1" && e.councillor === c1.id)).toBe(true);
    expect(s.modules.politics.race!.nominees).toEqual({});
  });

  it("is refused under edition 2", () => {
    let s = game2(16);
    s = own(own(s, 1, "s1"), 3, "s1");
    s = toDesk(s, "s1");
    expect(problem(s, { type: "politics/nominate", seat: "s1", ward: 1, traits: ["developer"] })).toMatch(/unknown politics action politics\/nominate/);
  });
});
