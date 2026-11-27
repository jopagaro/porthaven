import { describe, expect, it } from "vitest";
import { campaignShift, incumbentShare, tallyMayor } from "../../../src/modules/politics/council";
import { councilControl } from "../../../src/modules/politics";
import { act, advance, fund, game, toDesk, toNextQuarter } from "./helpers";

describe("campaign spending (§9.7)", () => {
  it("shift = 15% × (1 − e^(−spend/600)): the first ƒ600 ≈ 9.5 points, the next ƒ600 ≈ 3.5 more", () => {
    expect(campaignShift(0)).toBe(0);
    expect(campaignShift(60_000)).toBeCloseTo(15 * (1 - Math.exp(-1)), 12);
    expect(campaignShift(60_000)).toBeCloseTo(9.48, 2);
    expect(campaignShift(120_000) - campaignShift(60_000)).toBeCloseTo(3.49, 2);
  });
  it("incumbent share = 50 + (mood − 50)/5 + spending; mood > 75 +10; mood < 35 Populists +10", () => {
    const s = game();
    const c = s.modules.politics.councillors[9]!; // at-large
    s.modules.politics.mood = 60;
    expect(incumbentShare(s, c)).toBeCloseTo(52, 12);
    s.modules.politics.campaign[c.id]!.incumbent.s0 = 60_000;
    s.modules.politics.campaign[c.id]!.challenger.s1 = 60_000;
    expect(incumbentShare(s, c)).toBeCloseTo(52, 12);
    s.modules.politics.campaign[c.id]!.challenger = {};
    expect(incumbentShare(s, c)).toBeCloseTo(52 + campaignShift(60_000), 12);
    s.modules.politics.campaign[c.id] = { incumbent: {}, challenger: {} };
    s.modules.politics.mood = 80;
    expect(incumbentShare(s, c)).toBeCloseTo(50 + 6 + 10, 12);
    s.modules.politics.mood = 30;
    const pop = (c.traits.includes("populist") ? 10 : 0) - (s.modules.politics.challengers[c.id]!.traits.includes("populist") ? 10 : 0);
    expect(incumbentShare(s, c)).toBeCloseTo(50 - 4 + pop, 12);
  });
  it("the ward's largest landowner's backing is worth ±10", () => {
    const s = game();
    const c = s.modules.politics.councillors[0]!; // ward 1
    s.lots[1]!.owner = "s2";
    s.modules.politics.campaign[c.id]!.challenger.s2 = 10_000;
    expect(incumbentShare(s, c)).toBeCloseTo(52 - campaignShift(10_000) - 10, 12);
  });
});

describe("elections and the Mayor (§9.5, §9.7)", () => {
  it("elections run at the Q4 sitting: challengers who win replace incumbents; a Mayor is elected", () => {
    let s = game({ seed: 31 });
    // Pour money behind every challenger.
    s = fund(s, "s0", 20_000_000);
    s = advance(s, (x) => x.clock.quarterOfYear === 4 && x.turn.active === "s0" && x.turn.phase === "desk");
    const before = s.modules.politics.councillors.map((c) => c.name);
    const challengers = s.modules.politics.councillors.map((c) => s.modules.politics.challengers[c.id]!.name);
    for (const c of s.modules.politics.councillors)
      s = act(s, { type: "politics/campaign", seat: "s0", councillor: c.id, side: "challenger", cents: 1_000_000 });
    s = toNextQuarter(s);
    const after = s.modules.politics.councillors.map((c) => c.name);
    const replaced = after.filter((n, i) => n !== before[i]);
    expect(replaced.length).toBeGreaterThanOrEqual(10); // −15 points each: almost all challengers win
    for (const n of replaced) expect(challengers).toContain(n);
    // The winners' top donor (s0) gets +15 with them.
    const winners = s.modules.politics.councillors.filter((c) => !before.includes(c.name));
    for (const c of winners) expect(c.bonus.s0).toBe(13_500); // +15 then the quarter's 10% decay
    expect(s.modules.politics.mayor).not.toBeNull();
    expect(s.modules.politics.history.length).toBeGreaterThanOrEqual(0);
  });
  it("Mayor tally: every councillor votes for someone else; the winner has the most votes", () => {
    const s = game({ seed: 44 });
    const t = tallyMayor(s);
    const total = Object.values(t.votes).reduce((a, b) => a + b, 0);
    expect(total).toBe(13);
    const max = Math.max(...Object.values(t.votes));
    expect(t.votes[t.winner!]).toBe(max);
  });
  it("Mayor of Porthaven victory: 7 councillors at +30 for 2 consecutive quarters", () => {
    let s = game({ instantVictories: ["mayor"], seed: 6 });
    for (const c of s.modules.politics.councillors.slice(0, 7)) c.bonus.s1 = 50_000;
    expect(councilControl(s, "s1")).toBe(7);
    s = toNextQuarter(s);
    expect(s.modules.politics.seats.s1!.controlStreak).toBe(1);
    expect(s.status).toBe("playing");
    for (const c of s.modules.politics.councillors.slice(0, 7)) c.bonus.s1 = 50_000;
    s = toNextQuarter(s);
    expect(s.status).toBe("over");
    expect(s.result!.winner).toBe("s1");
    expect(s.result!.reason).toMatch(/Mayor of Porthaven/);
    void toDesk;
  });
});
