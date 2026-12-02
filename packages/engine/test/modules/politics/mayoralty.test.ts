/**
 * Rules edition 3, the Mayoralty (docs/MAYORALTY.md §2, §4.5): player Mayor elections, the
 * seven votes at every election (no pacing guard), ties, the vote bar, the quarter-start freeze, and the two ways to win.
 * Every game here is built with rulesVersion: 3; the edition-2 replay test lives in
 * mayoralty-replay.test.ts.
 */
import { describe, expect, it } from "vitest";
import { CURRENT_EDITION, makeConfig, type GameEvent, type GameState, type SeatId } from "../../../src/index";
import { mayorAlignment } from "../../../src/modules/politics/council";
import {
  electionScore,
  electionScores,
  mayorBallot,
  mayorVoteBar,
  nextMayorElection,
  tallyMayorElection,
  takeQuarterSnapshot,
} from "../../../src/modules/politics/mayoralty";
import { act, advance, fund, pEngine, toDesk } from "./helpers";
import { game3, late, problem, toNextQuarterE } from "./mayoralty-helpers";

/** Set a councillor's bonus toward a seat, in points (tests only). */
function favour(s: GameState, cid: string, seat: SeatId, points: number): void {
  s.modules.politics.councillors.find((c) => c.id === cid)!.bonus[seat] = points * 1000;
}

/** A fresh edition-3 state with the clock set to a given quarter (for the pure tally). */
function at(quarter: number, mood = 60): GameState {
  const s = game3({ seed: 11 });
  s.clock.quarter = quarter;
  s.clock.quarterOfYear = ((quarter - 1) % 4) + 1;
  s.clock.year = Math.floor((quarter - 1) / 4) + 1;
  s.modules.politics.mood = mood;
  // Everyone at Reputation 50 (no Reputation term), nobody owns land: scores are the bonuses.
  for (const id of ["s0", "s1", "s2", "s3"] as const) s.modules.politics.seats[id]!.reputation = 50;
  for (const c of s.modules.politics.councillors) c.bonus = {};
  return s;
}

describe("edition 3: a scripted election with no AI", () => {
  it("Q8: the ward races, then the council's candidate, then the players; 7 votes wins the game", () => {
    let s = game3({ seed: 31 });
    s = fund(s, "s0", 10_000_000);
    s = toDesk(s, "s0");
    s = advance(s, (x) => x.clock.quarter === 8 && x.turn.active === "s0" && x.turn.phase === "desk");
    // s0 backs every incumbent with ƒ6,000: they keep their seats, and s0 is each one's top donor (+15).
    for (const c of s.modules.politics.councillors) s = act(s, { type: "politics/campaign", seat: "s0", councillor: c.id, side: "incumbent", cents: 600_000 });
    // s1 is +40 with eight councillors.
    const eight = s.modules.politics.councillors.slice(0, 8).map((c) => c.id);
    for (const id of eight) favour(s, id, "s1", 40);
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const races = events.filter((e) => e.type === "politics/electionResult") as Array<Extract<GameEvent, { type: "politics/electionResult" }>>;
    expect(races).toHaveLength(13);
    expect(races.every((r) => r.incumbentWon)).toBe(true);
    const el = events.find((e) => e.type === "politics/mayorElection") as Extract<GameEvent, { type: "politics/mayorElection" }>;
    expect(el).toBeDefined();
    const e = el.election;
    expect(e.kind).toBe("regular");
    expect(e.result).toBe("elected");
    expect(e.winner).toBe("s1");
    expect(e.need).toBe(7);
    expect(e.bar).toBe(mayorVoteBar(e.mood));
    // The council's candidate votes for himself; every other councillor votes for his favourite at the bar.
    const npc = e.councilCandidate!;
    expect(npc).not.toBeNull();
    expect(e.ballot[npc]).toBe("council");
    for (const id of eight) if (id !== npc) expect(e.ballot[id]).toBe("s1");
    for (const c of s.modules.politics.councillors) if (!eight.includes(c.id) && c.id !== npc) expect(e.ballot[c.id]).toBe("s0");
    expect(e.votes.s1).toBe(eight.includes(npc) ? 7 : 8);
    expect(e.votes.s0).toBe(13 - e.votes.s1! - 1);
    expect(e.councilVotes).toBe(1);
    // Scores are reported per candidate, so a server can show each seat only its own.
    expect(Object.keys(el.scores).sort()).toEqual(["s0", "s1", "s2", "s3"]);
    expect(el.scores.s1![eight[1]!]).toBeGreaterThanOrEqual(40);
    // The game ends on the Mayor, with no instant victories switched on in the config.
    expect(s.config.instantVictories).toEqual([]);
    expect(s.status).toBe("over");
    expect(s.result!.winner).toBe("s1");
    expect(s.result!.reason).toBe(`Mayor of Porthaven: elected ${e.votes.s1}–${13 - e.votes.s1!} at the close of Q4, Year 2`);
    // Bug fix: the top-donor bonus does not decay in the step it is paid.
    for (const c of s.modules.politics.councillors) expect(c.bonus.s0).toBe(15_000);
    expect(s.modules.politics.race!.elections.at(-1)).toEqual(e);
  });

  it("Q4 is the council's own election: no player stands before Q8", () => {
    const s = at(4);
    for (let i = 1; i <= 13; i++) favour(s, `c${i}`, "s1", 40);
    for (const b of mayorBallot(s)) expect(b).toEqual({ seat: b.seat, standing: false, reasons: ["players first stand for Mayor at the Q8 election"] });
    const t = tallyMayorElection(s, "regular", null);
    expect(t.candidates).toEqual([]);
    expect(t.result).toBe("kept");
    expect(mayorBallot(late(s, 8)).every((b) => b.standing)).toBe(true);
  });

  it("no player at the bar: the council's candidate keeps the chair and the game goes on", () => {
    let s = game3({ seed: 5 });
    s = advance(s, (x) => x.clock.quarterOfYear === 4 && x.turn.phase === "desk");
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const el = events.find((e) => e.type === "politics/mayorElection") as Extract<GameEvent, { type: "politics/mayorElection" }>;
    expect(el.election.result).toBe("kept");
    expect(el.election.winner).toBeNull();
    expect(el.election.councilVotes).toBe(13);
    expect(s.status).toBe("playing");
    expect(s.modules.politics.mayor).toBe(el.election.councilCandidate);
  });

  it("a game started with no rulesVersion field is the current edition (4, with the Mayoralty of edition 3); edition 2 has no race", () => {
    expect(CURRENT_EDITION).toBe(4);
    expect(pEngine.newGame(makeConfig({ seatCount: 4, seed: 7 })).modules.politics.race).toBeDefined();
    expect(pEngine.newGame(makeConfig({ seatCount: 4, seed: 7, rulesVersion: 2 })).modules.politics.race).toBeUndefined();
    expect(game3().modules.politics.race).toBeDefined();
  });
});

describe("edition 3: how a councillor votes (§2.2)", () => {
  it("for the player he favours most at the bar, else the council's candidate", () => {
    const s = at(8);
    favour(s, "c1", "s1", 12);
    favour(s, "c2", "s1", 9);
    favour(s, "c3", "s2", 20);
    favour(s, "c3", "s1", 15);
    const t = tallyMayorElection(s, "regular", null);
    expect(t.ballot.c1).toBe("s1");
    expect(t.ballot.c2).toBe("council");
    expect(t.ballot.c3).toBe("s2");
    expect(t.votes).toEqual({ s0: 0, s1: 1, s2: 1, s3: 0 });
    expect(t.councilVotes).toBe(11);
    expect(t.result).toBe("kept");
  });

  it("a councillor tied exactly between two players votes for the council's candidate", () => {
    const s = at(8);
    favour(s, "c1", "s1", 20);
    favour(s, "c1", "s2", 20);
    expect(tallyMayorElection(s, "regular", null).ballot.c1).toBe("council");
  });

  it("the council's candidate votes for himself whoever he favours", () => {
    const s = at(8);
    favour(s, "c1", "s1", 40);
    expect(tallyMayorElection(s, "regular", "c1").ballot.c1).toBe("council");
  });

  it("mood moves the bar: +15 above 75, +10 at 35–75, +5 below 35, 0 below 20", () => {
    expect([mayorVoteBar(76), mayorVoteBar(75), mayorVoteBar(35), mayorVoteBar(34), mayorVoteBar(20), mayorVoteBar(19)]).toEqual([15, 10, 10, 5, 5, 0]);
    for (const [mood, pts, vote] of [
      [50, 12, "s1"],
      [80, 12, "council"],
      [80, 15, "s1"],
      [30, 6, "s1"],
      [30, 4, "council"],
      [10, 1, "s1"],
    ] as const) {
      const s = at(8, mood);
      favour(s, "c1", "s1", pts);
      expect(tallyMayorElection(s, "regular", null).ballot.c1).toBe(vote);
    }
  });

  it("seven votes elect; six do not", () => {
    const s = at(8);
    for (let i = 1; i <= 6; i++) favour(s, `c${i}`, "s1", 20);
    expect(tallyMayorElection(s, "regular", null).result).toBe("kept");
    favour(s, "c7", "s1", 20);
    const t = tallyMayorElection(s, "regular", null);
    expect(t.result).toBe("elected");
    expect(t.winner).toBe("s1");
  });
});

describe("edition 3: 7 votes at every election, however late (§2.3; no pacing guard)", () => {
  it("a regular election at Q12 or later: four votes against three is no win; the council's votes stand", () => {
    for (const q of [12, 16, 24]) {
      const s = at(q);
      for (const i of [1, 2, 3, 4]) favour(s, `c${i}`, "s1", 20);
      for (const i of [5, 6, 7]) favour(s, `c${i}`, "s2", 20);
      const t = tallyMayorElection(s, "regular", "c13");
      expect(t.need).toBe(7);
      expect(t.votes).toEqual({ s0: 0, s1: 4, s2: 3, s3: 0 });
      expect(t.councilVotes).toBe(6);
      expect(t.ballot.c13).toBe("council");
      expect(t.ballot.c8).toBe("council");
      expect(t.result).toBe("kept");
      expect(t.winner).toBeNull();
    }
  });

  it("regular, snap and vacancy elections all need 7, early or late", () => {
    for (const [q, kind] of [
      [8, "regular"],
      [12, "regular"],
      [12, "snap"],
      [13, "vacancy"],
    ] as const) {
      const s = at(q);
      for (let i = 1; i <= 6; i++) favour(s, `c${i}`, "s1", 20);
      expect(tallyMayorElection(s, kind, null).result).toBe("kept");
      favour(s, "c7", "s1", 20);
      const t = tallyMayorElection(s, kind, null);
      expect(t.result).toBe("elected");
      expect(t.winner).toBe("s1");
      expect(t.need).toBe(7);
    }
  });

  it("a councillor below the bar still votes for the council's candidate (nobody abstains)", () => {
    const s = at(16);
    favour(s, "c1", "s1", 20);
    favour(s, "c13", "s2", 4);
    const t = tallyMayorElection(s, "regular", null);
    expect(t.ballot.c13).toBe("council");
    expect(Object.values(t.ballot)).not.toContain("abstain");
    expect(t.councilVotes).toBe(12);
  });

  it("at the Q12 sitting, four votes do not end the game", () => {
    let s = game3({ seed: 3 });
    s = advance(s, (x) => x.clock.quarter === 12 && x.turn.active === "s0" && x.turn.phase === "desk", 20000);
    s = fund(s, "s0", 5_000_000);
    for (const c of s.modules.politics.councillors) c.bonus = {};
    for (const id of ["s0", "s1", "s2", "s3"] as const) {
      s.modules.politics.seats[id]!.reputation = 50;
      s.modules.politics.seats[id]!.scandal = 0;
    }
    s.modules.politics.mood = 60;
    // s0 keeps four incumbents in their seats (and is their top donor, +15); s2 is +30 with them.
    const four = ["c9", "c10", "c11", "c12"];
    for (const id of four) s = act(s, { type: "politics/campaign", seat: "s0", councillor: id, side: "incumbent", cents: 600_000 });
    for (const id of four) favour(s, id, "s2", 30);
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const el = (events.find((e) => e.type === "politics/mayorElection") as Extract<GameEvent, { type: "politics/mayorElection" }>).election;
    expect(el.need).toBe(7);
    expect(el.votes.s2!).toBeGreaterThanOrEqual(3);
    expect(el.votes.s2!).toBeLessThan(7);
    expect(el.councilVotes).toBeGreaterThan(0);
    expect(el.winner).toBeNull();
    expect(el.result).toBe("kept");
    expect(s.status).not.toBe("over");
  });
});

describe("edition 3: who stands (§2.2)", () => {
  it("solvent, Reputation 20+ at the quarter's start, not indicted; the Gaol does not bar", () => {
    const s = late(game3({ seed: 9 }));
    takeQuarterSnapshot(s);
    const sp = s.modules.politics.seats;
    sp.s1!.reputation = 15;
    sp.s2!.chartersSuspendedUntil = s.clock.quarter + 2;
    s.seats.find((x) => x.id === "s3")!.status = "bankrupt";
    // The snapshot taken at the quarter's start says s1 had 50: he stands this quarter.
    let b = mayorBallot(s);
    expect(b.find((x) => x.seat === "s1")!.standing).toBe(true);
    takeQuarterSnapshot(s);
    b = mayorBallot(s);
    expect(b.find((x) => x.seat === "s0")).toEqual({ seat: "s0", standing: true, reasons: [] });
    expect(b.find((x) => x.seat === "s1")).toEqual({ seat: "s1", standing: false, reasons: ["Reputation below 20 at the start of the quarter"] });
    expect(b.find((x) => x.seat === "s2")).toEqual({ seat: "s2", standing: false, reasons: ["under indictment"] });
    expect(b.find((x) => x.seat === "s3")).toEqual({ seat: "s3", standing: false, reasons: ["bankrupt"] });
    // Recovering Reputation during the quarter does not put him back on this quarter's ballot.
    sp.s1!.reputation = 60;
    expect(mayorBallot(s).find((x) => x.seat === "s1")!.standing).toBe(false);
    // In the Gaol: still standing.
    (s.modules as unknown as Record<string, unknown>).events = { seats: { s0: { gaol: { turns: 2 } } } };
    expect(mayorBallot(s).find((x) => x.seat === "s0")!.standing).toBe(true);
  });
});

describe("edition 3: ward holdings are frozen for the vote (§2.2)", () => {
  it("the vote reads ward shares as at the start of the quarter; deeds that change hands do not move it", () => {
    const s = at(8);
    takeQuarterSnapshot(s); // nobody holds ward 1 (the Docks: squares 1 and 3)
    s.lots[1]!.owner = "s1";
    s.lots[3]!.owner = "s1";
    const c1 = s.modules.politics.councillors.find((c) => c.ward === 1)!;
    const line = electionScores(s, "s1").find((l) => l.councillor === c1.id)!;
    expect(line.disposition).toBeCloseTo(40, 9);
    expect(line.frozenDisposition).toBeCloseTo(0, 9);
    expect(electionScore(s, c1, "s1")).toBeCloseTo(0, 9);
    // The next quarter's snapshot sees the charter; selling it then does not move that quarter's vote.
    takeQuarterSnapshot(s);
    s.lots[1]!.owner = null;
    s.lots[3]!.owner = null;
    expect(electionScore(s, c1, "s1")).toBeCloseTo(40, 9);
    expect(electionScores(s, "s1").find((l) => l.councillor === c1.id)!.disposition).toBeCloseTo(0, 9);
  });

  it("the snapshot is taken at every quarter's start", () => {
    let s = game3({ seed: 2 });
    expect(s.modules.politics.race!.snapshot!.quarter).toBe(1);
    s.lots[1]!.owner = "s2";
    s.lots[3]!.owner = "s2";
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    const snap = s.modules.politics.race!.snapshot!;
    expect(snap.quarter).toBe(2);
    expect(snap.wardValue[0]!.s2).toBe(snap.wardTotal[0]);
    expect(snap.reputation.s0).toBe(s.modules.politics.seats.s0!.reputation);
  });
});

describe("edition 3: the endorsement and the Crown Club terms", () => {
  it("the Gazette's endorsement is +5 with the one at-large councillor named; the club +7 with one", () => {
    const s = at(8);
    const r = s.modules.politics.race!;
    const atLarge = s.modules.politics.councillors.filter((c) => c.ward === null).map((c) => c.id);
    const [en, cl] = [atLarge[1]!, atLarge[0]!];
    r.endorse = { seat: "s1", quarter: 8, councillor: en };
    r.club = { councillor: cl, seat: "s1", quarter: 8 };
    const lines = electionScores(s, "s1");
    for (const l of lines) {
      expect(l.endorsement).toBe(l.councillor === en ? 5 : 0);
      expect(l.club).toBe(l.councillor === cl ? 7 : 0);
      expect(l.score).toBeCloseTo(l.frozenDisposition + l.endorsement + l.club, 9);
    }
    // Last quarter's endorsement counts for nothing.
    r.endorse = { seat: "s1", quarter: 7 };
    expect(electionScores(s, "s1").every((l) => l.endorsement === 0)).toBe(true);
  });
});

describe("edition 3: acclamation and the two wins (§2.1, §2.5)", () => {
  it("7 councillors at +30 for two quarter-ends wins, with no instant victories configured", () => {
    let s = game3({ seed: 6 });
    for (const c of s.modules.politics.councillors.slice(0, 7)) c.bonus.s1 = 50_000;
    s = advance(s, (x) => x.clock.quarter > 1);
    expect(s.modules.politics.seats.s1!.controlStreak).toBe(1);
    expect(s.status).toBe("playing");
    for (const c of s.modules.politics.councillors.slice(0, 7)) c.bonus.s1 = 50_000;
    const events: GameEvent[] = [];
    s = toNextQuarterE(s, events);
    expect(s.status).toBe("over");
    expect(s.result!.winner).toBe("s1");
    expect(s.result!.reason).toBe("Mayor of Porthaven by acclamation: 7 councillors at +30 for 2 quarters");
    const el = (events.find((e) => e.type === "politics/mayorElection") as Extract<GameEvent, { type: "politics/mayorElection" }>).election;
    expect(el.kind).toBe("acclamation");
    expect(el.winner).toBe("s1");
  });

  it("the Mayor tally ignores bankrupt seats in edition 3 (bug fix), not in edition 2", () => {
    const s3 = game3({ seed: 4 });
    const p = s3.modules.politics;
    p.councillors[0]!.bonus.s3 = 40_000;
    p.councillors[1]!.bonus.s3 = 40_000;
    s3.seats.find((x) => x.id === "s3")!.status = "bankrupt";
    const s2 = { ...s3, config: { ...s3.config, rulesVersion: 2 } };
    const a3 = mayorAlignment(s3, p.councillors[0]!, p.councillors[1]!);
    const a2 = mayorAlignment(s2, p.councillors[0]!, p.councillors[1]!);
    expect(a2 - a3).toBeCloseTo((40 * 40) / 250, 6);
  });

  it("nextMayorElection names the quarter and the rule that applies", () => {
    const s = at(9);
    expect(nextMayorElection(s)).toEqual({ quarter: 12, kind: "regular", seatsToWin: 7 });
    const s2 = at(5);
    expect(nextMayorElection(s2)).toEqual({ quarter: 8, kind: "regular", seatsToWin: 7 });
    s.modules.politics.race!.snapDue = true;
    expect(nextMayorElection(s)).toEqual({ quarter: 9, kind: "snap", seatsToWin: 7 });
  });
});
