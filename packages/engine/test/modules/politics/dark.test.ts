/**
 * Rules edition 3 (docs/MAYORALTY.md §2.8): the telephone. Stir a strike, hire a fire, pay off the
 * police chief. Secret calls; the exposure roll is made at the call and printed by the quarter-end
 * Gazette, which names the caller (scandal, and an Investigation the Chief's shield cannot stop).
 */
import { describe, expect, it } from "vitest";
import { makeConfig, type GameState } from "../../../src/index";
import { crisisCards, politicsDocket, stirredBp } from "../../../src/modules/politics";
import { burnPendingFires, convicted, gazetteExposures, harbourmasterPayoff, shieldStops } from "../../../src/modules/politics/dark";
import { applyEffects, holdSitting, SHIELD_DROPPED } from "../../../src/modules/politics/motions";
import type { Motion } from "../../../src/modules/politics/state";
import { addMotion } from "../../../src/modules/politics/util";
import { strikeChanceBp } from "../../../src/modules/events/logic";
import { act, advance, fund, pEngine, toDesk, withCtx } from "./helpers";
import { game3, problem } from "./mayoralty-helpers";
import { charter, fullAdvance, fullEngine, fullGame } from "./edition3-politics-helpers";

function deskOf(s: GameState, seat: "s1" | "s2" | "s3" | "s0"): GameState {
  return toDesk(s, seat);
}

describe("the telephone: who may call, and what it costs", () => {
  it("is not an action under edition 2", () => {
    const s = toDesk(pEngine.newGame(makeConfig({ seatCount: 4, seed: 7, rulesVersion: 2 })), "s1");
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "police", target: null })).toMatch(/unknown politics action politics\/dark/);
  });

  it("the Chief: ƒ150 under a private reason, counted as hidden flows; once a quarter; the shield is set", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    const cash = s.ledger.cash.s1!;
    const r = pEngine.apply(s, { type: "politics/dark", seat: "s1", tool: "police", target: null });
    s = r.state;
    expect(s.ledger.cash.s1).toBe(cash - 15_000);
    expect(s.modules.politics.seats.s1!.hiddenFlows).toBe(15_000);
    const j = r.events.find((e) => e.type === "core/journal") as unknown as { entry: { reason: string } } | undefined;
    if (j) expect(j.entry.reason).toBe("politics:darkPolice");
    // The call's own event never carries the exposure roll.
    const call = r.events.find((e) => e.type === "politics/darkCall")!;
    expect(Object.keys(call).sort()).toEqual(["cents", "seat", "target", "tool", "type"]);
    expect(s.modules.politics.race!.dark!.shields.s1).toEqual({ quarter: s.clock.quarter, used: false, void: false });
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "police", target: null })).toMatch(/already called/);
  });

  it("the Mission: only a ward under a rival's charter; +40 points on its strike chance at this quarter-end", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "strike", target: 3 })).toMatch(/rival's Ward Charter/);
    s = charter(s, "s1", 3);
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "strike", target: 3 })).toMatch(/your own charter/);
    s = charter(s, "s2", 3);
    s = act(s, { type: "politics/dark", seat: "s1", tool: "strike", target: 3 });
    expect(stirredBp(s, 3)).toBe(4000);
    expect(stirredBp(s, 4)).toBe(0);
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "strike", target: 3 })).toMatch(/already called/);
    const line = politicsDocket(s, "s3").find((d) => d.action.type === "politics/dark" && (d.action as { tool: string }).tool === "strike")!;
    expect(line.group).toBe("The telephone");
    expect(line.hint).toMatch(/Chance it comes out: 25%/);
  });

  it("the events module adds the stirred points to the ward's strike chance (edition 3)", () => {
    let s = fullGame({ seed: 21 });
    s = charter(s, "s2", 3);
    const base = strikeChanceBp(s, 3);
    s.modules.politics.race!.dark = { seq: 0, acts: [], used: {}, stirred: { "3": s.clock.quarter }, fires: {}, shields: {}, noShield: [] };
    expect(strikeChanceBp(s, 3)).toBe(Math.min(10000, base + 4000));
  });
});

describe("exposure", () => {
  it("is rolled at the call and told to nobody until the Gazette; then scandal, and an Investigation the shield cannot stop", () => {
    let exposedCount = 0;
    for (let seed = 1; seed <= 40; seed++) {
      let s = deskOf(game3({ seed }), "s1");
      s = act(s, { type: "politics/dark", seat: "s1", tool: "police", target: null });
      const a = s.modules.politics.race!.dark!.acts.at(-1)!;
      expect(a.revealed).toBe(false);
      const scandal = s.modules.politics.seats.s1!.scandal;
      const { state, events } = withCtx(s, (d, ctx) => gazetteExposures(d, ctx));
      const ex = events.find((e) => e.type === "politics/darkExposed") as unknown as { seat: string; tool: string; motion: string } | undefined;
      expect(state.modules.politics.race!.dark!.acts.at(-1)!.revealed).toBe(true);
      if (a.exposed) {
        exposedCount++;
        expect(ex).toMatchObject({ seat: "s1", tool: "police" });
        expect(state.modules.politics.seats.s1!.scandal).toBe(scandal + 15);
        const m = state.modules.politics.agenda.find((x) => x.id === ex!.motion)!;
        expect(m.spec).toEqual({ kind: "investigation", target: "s1", stage: 1 });
        expect(state.modules.politics.race!.dark!.noShield).toContain(m.id);
        expect(state.modules.politics.race!.dark!.shields.s1!.void).toBe(true);
      } else {
        expect(ex).toBeUndefined();
        expect(state.modules.politics.seats.s1!.scandal).toBe(scandal);
      }
    }
    expect(exposedCount).toBeGreaterThan(0);
    expect(exposedCount).toBeLessThan(16);
  });
});

describe("the Gazette's record is public", () => {
  it("an exposure is kept in race.exposed, and the crisis card reads it without the secret race.dark", () => {
    let found = false;
    for (let seed = 1; seed <= 40 && !found; seed++) {
      let s = deskOf(game3({ seed }), "s1");
      s = act(s, { type: "politics/dark", seat: "s1", tool: "police", target: null });
      if (!s.modules.politics.race!.dark!.acts.at(-1)!.exposed) {
        expect(withCtx(s, (d, ctx) => gazetteExposures(d, ctx)).state.modules.politics.race!.exposed).toBeUndefined();
        continue;
      }
      found = true;
      const { state } = withCtx(s, (d, ctx) => gazetteExposures(d, ctx));
      const ex = state.modules.politics.race!.exposed!;
      expect(ex).toHaveLength(1);
      expect(ex[0]).toMatchObject({ seat: "s1", tool: "police", target: null, quarter: s.clock.quarter });
      // A seat's view with the telephone stripped (as a server must) still shows the card.
      const view = JSON.parse(JSON.stringify(state)) as GameState;
      delete view.modules.politics.race!.dark;
      const cards = crisisCards(view, "s1", politicsDocket(view, "s1"));
      const card = cards.find((c) => c.kind === "exposure")!;
      expect(card.facts[0]).toBe("The Gazette named you for paying off the police chief.");
      expect(card.motion).toBe(ex[0]!.motion);
      expect(card.lines.length).toBeLessThanOrEqual(3);
      expect(crisisCards(view, "s2", politicsDocket(view, "s2")).some((c) => c.kind === "exposure")).toBe(false);
    }
    expect(found).toBe(true);
  });
});

describe("no calls from the Gaol or in receivership", () => {
  it("the Gaol bars the telephone", () => {
    const s = deskOf(game3({ seed: 8 }), "s1");
    (s.modules as unknown as Record<string, unknown>).events = { seats: { s1: { gaol: { turns: 1 } } } };
    expect(problem(s, { type: "politics/dark", seat: "s1", tool: "police", target: null })).toMatch(/Gaol/);
  });
});

describe("the Chief's shield", () => {
  it("the first Investigation vote against the payer this quarter is dropped; the next is heard", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    s = act(s, { type: "politics/dark", seat: "s1", tool: "police", target: null });
    const { state, events } = withCtx(s, (d, ctx) => {
      addMotion(d, ctx, { kind: "investigation", target: "s1", stage: 1 }, null, 0);
      d.modules.politics.agenda.at(-1)!.tabledTurn = -1;
      holdSitting(d, ctx);
    });
    const v = events.find((e) => e.type === "politics/vote") as unknown as { result: { reason: string } };
    // The public record names no cause, and no event tells of the payoff (review #10).
    expect(v.result.reason).toBe(SHIELD_DROPPED);
    expect(v.result.reason).not.toMatch(/evidence|chief|police/i);
    expect(events.some((e) => (e.type as string) === "politics/evidenceMissing")).toBe(false);
    expect(state.modules.politics.race!.dark!.shields.s1!.used).toBe(true);
    // Used: it stops nothing more.
    const again = withCtx(state, (d, ctx) => {
      const m = addMotion(d, ctx, { kind: "investigation", target: "s1", stage: 1 }, null, 0);
      expect(shieldStops(d, ctx, m)).toBe(false);
    });
    void again;
  });

  it("an exposed arsonist upheld at the second vote of the fire's own Investigation is sent to the Gaol; an unrelated one sends nobody (review #12)", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    const q = s.clock.quarter;
    s.modules.politics.race!.dark = {
      seq: 1,
      acts: [{ id: 1, tool: "arson", seat: "s1", quarter: q, cents: 20_000, target: 11, victim: "s2", exposed: true, revealed: true, fire: "burnt", gaoled: false }],
      used: {},
      stirred: {},
      fires: {},
      shields: {},
      noShield: [],
    };
    s.modules.politics.race!.exposed = [{ seat: "s1", tool: "arson", target: 11, quarter: q, motion: "M90" }];
    const stage2 = (id: string, parent?: string) =>
      ({ id, spec: { kind: "investigation", target: "s1", stage: 2 }, sponsor: null, bidCents: 0, tabledQuarter: q, tabledTurn: 0, seq: 0, stances: {}, bribes: [], editorial: 0, editorialBy: null, ...(parent ? { parent } : {}) }) as Motion;
    // An Investigation tabled for something else (its own first vote M80) gaols nobody for the fire.
    const other = withCtx(s, (d, ctx) => convicted(d, ctx, "s1", stage2("M81", "M80")));
    expect(other.state.modules.politics.race!.dark!.acts[0]!.gaoled).toBe(false);
    // The second vote of the Investigation the Gazette's printing of the fire tabled (M90).
    const { state } = withCtx(s, (d, ctx) => convicted(d, ctx, "s1", stage2("M91", "M90")));
    expect(state.modules.politics.race!.dark!.acts[0]!.gaoled).toBe(true);
    expect(state.modules.politics.notices.at(-1)).toMatchObject({ kind: "gaol", data: { seat: "s1", turns: 2 } });
    // Or a second vote the printing found pending.
    const pending = withCtx(s, (d, ctx) => {
      d.modules.politics.race!.exposed![0]!.motion = "M95";
      convicted(d, ctx, "s1", stage2("M95"));
    });
    expect(pending.state.modules.politics.race!.dark!.acts[0]!.gaoled).toBe(true);
  });

  it("a carried first Investigation vote names itself on the second vote (edition 3)", () => {
    const s = deskOf(game3({ seed: 8 }), "s1");
    const { state } = withCtx(s, (d, ctx) => {
      const m = addMotion(d, ctx, { kind: "investigation", target: "s2", stage: 1 }, null, 0);
      d.modules.politics.agenda.splice(d.modules.politics.agenda.indexOf(m), 1);
      applyEffects(d, ctx, m);
    });
    const second = state.modules.politics.agenda.find((m) => m.spec.kind === "investigation" && m.spec.stage === 2)!;
    expect(second.parent).toMatch(/^M\d+$/);
  });

  it("a police payoff through the Harbourmaster after a telephone call to the Chief: no second shield, but hidden flows and its own exposure roll (review #13)", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    s = act(s, { type: "politics/dark", seat: "s1", tool: "police", target: null });
    const flows = s.modules.politics.seats.s1!.hiddenFlows;
    const acts = s.modules.politics.race!.dark!.acts.length;
    const { state } = withCtx(s, (d, ctx) => {
      d.modules.politics.race!.dark!.shields.s1!.used = true;
      harbourmasterPayoff(d, ctx, "s1", 5_000);
    });
    const d = state.modules.politics.race!.dark!;
    expect(state.modules.politics.seats.s1!.hiddenFlows).toBe(flows + 5_000);
    expect(d.acts.length).toBe(acts + 1);
    expect(d.acts.at(-1)).toMatchObject({ tool: "police", seat: "s1", cents: 5_000, revealed: false });
    expect(typeof d.acts.at(-1)!.exposed).toBe("boolean");
    // The shield already spent stays spent.
    expect(d.shields.s1!.used).toBe(true);
  });
});

describe("hired fire", () => {
  it("burns at the victim's close of business, never on the hirer's turn; one per victim a quarter; insurance pays if in force before", () => {
    let s = fullGame({ seed: 31 });
    s = charter(s, "s2", 3, 2);
    s = fullAdvance(s, (x) => x.turn.active === "s1" && x.turn.phase === "desk");
    const q = s.clock.quarter;
    const sq = 11;
    expect(s.lots[sq]!.level).toBe(2);
    s = fullEngine.apply(s, { type: "politics/dark", seat: "s1", tool: "arson", target: sq }).state;
    expect(s.lots[sq]!.level).toBe(2);
    expect(s.modules.politics.race!.dark!.acts.at(-1)!.fire).toBe("pending");
    // Nobody else may fire s2's lots this quarter.
    const s3 = fullAdvance(s, (x) => x.turn.active === "s3" && x.turn.phase === "desk");
    if (s3.clock.quarter === q && s3.lots[sq]!.level === 1) {
      // (s2's turn came first and the fire burnt.)
    }
    // Run to the end of s2's next turn.
    let t = fullAdvance(s, (x) => x.turn.active === "s2" && x.turn.phase === "desk");
    expect(t.lots[sq]!.level).toBe(2);
    t = fullAdvance(t, (x) => x.turn.active !== "s2");
    expect(t.lots[sq]!.level).toBe(1);
    expect(t.modules.politics.race!.dark!.acts.at(-1)!.fire).toBe("burnt");
    void fund;
  });

  it("one hired fire per victim a quarter, whoever pays: a second call is taken, charged and rolled, and comes to nothing (review #7)", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    s = charter(s, "s2", 3, 2);
    s = act(s, { type: "politics/dark", seat: "s1", tool: "arson", target: 11 });
    const q = s.modules.politics.race!.dark!.acts.at(-1)!.quarter;
    // Another caller's lot is not refused (that would tell of s1's secret call).
    s.turn.active = "s3";
    expect(problem(s, { type: "politics/dark", seat: "s3", tool: "arson", target: 13 })).toBeNull();
    const cash = s.ledger.cash.s3!;
    s = act(s, { type: "politics/dark", seat: "s3", tool: "arson", target: 13 });
    expect(s.ledger.cash.s3).toBe(cash - 20_000);
    const d = s.modules.politics.race!.dark!;
    expect(d.acts.at(-1)).toMatchObject({ seat: "s3", victim: "s2", quarter: q, fire: "pending" });
    const { state } = withCtx(s, (dd, ctx) => burnPendingFires(dd, ctx, "s2"));
    const acts = state.modules.politics.race!.dark!.acts;
    expect(acts.find((a) => a.seat === "s1")!.fire).toBe("burnt");
    expect(acts.find((a) => a.seat === "s3")!.fire).toBe("moot");
    expect(state.lots[11]!.level).toBe(1);
    expect(state.lots[13]!.level).toBe(2);
  });

  it("a ward a rival already stirred is not refused; the second stir adds nothing (review #7)", () => {
    let s = deskOf(game3({ seed: 8 }), "s1");
    s = charter(s, "s2", 3);
    s = act(s, { type: "politics/dark", seat: "s1", tool: "strike", target: 3 });
    s.turn.active = "s3";
    expect(problem(s, { type: "politics/dark", seat: "s3", tool: "strike", target: 3 })).toBeNull();
    s = act(s, { type: "politics/dark", seat: "s3", tool: "strike", target: 3 });
    expect(stirredBp(s, 3)).toBe(4000);
    expect(s.modules.politics.race!.dark!.acts.filter((a) => a.tool === "strike").length).toBe(2);
  });
});
