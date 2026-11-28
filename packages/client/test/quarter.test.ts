/**
 * The quarter screen's pure parts: the Gazette edition built from a real game's events, the end-of-game standings
 * and honours from a real final state, and the queue's holding animators (the Gazette waits for the player).
 */
import { describe, expect, it } from "vitest";
import type { GameEvent, GameState, SeatId } from "@lien/engine";
import { Animators } from "../src/game/bus";
import { AnimationQueue } from "../src/game/queue";
import { buildEdition, closeStart, myDelta } from "../src/screens/quarter/edition";
import { honours, standings } from "../src/screens/quarter/end";
import type { Batch, SeatView } from "../src/source/types";
import { allAiSpec, botAction, collect, localSource, soloSpec } from "./helpers";

const stateOf = (v: SeatView) => v.state as unknown as GameState;

describe("the quarter's Gazette edition", () => {
  it("is built from the close's events: date, rate, prices, land values and the player's own postings", async () => {
    const { source } = localSource();
    const batches = collect(source);
    let view = await source.start(soloSpec("13579"));
    const me = view.seat as SeatId;
    // play as a plain bot until the first quarter has closed
    for (let guard = 0; guard < 400; guard++) {
      if (batches.some((b) => b.events.some((e) => e.type === "core/quarterEnded"))) break;
      const a = botAction(view);
      if (a) {
        const r = await source.propose(a);
        expect(r.ok).toBe(true);
      } else await new Promise((r) => setTimeout(r, 5));
      view = source.view!;
    }
    source.close();
    const bi = batches.findIndex((b) => b.events.some((e) => e.type === "core/quarterEnded"));
    expect(bi).toBeGreaterThan(0);
    // the quarter's events, as the screen collects them: every batch since the game began, up to the close
    const events: GameEvent[] = batches.slice(1, bi + 1).flatMap((b) => b.events);
    const endAt = events.findIndex((e) => e.type === "core/quarterEnded");
    const quarterEvents = events.slice(0, endAt + 1);
    // cash when the close began: the view before the batch that started it, plus that batch's postings before it
    const startBatch = batches.findIndex((b) => closeStart(b.events, 1) >= 0);
    const pre = stateOf(batches[startBatch - 1]!.view);
    let cashBefore = pre.ledger.cash[me] ?? 0;
    const sb = batches[startBatch]!.events;
    for (const e of sb.slice(0, closeStart(sb, 1))) cashBefore += myDelta(e, me);

    const after = stateOf(batches[bi]!.view);
    const ed = buildEdition({ events: quarterEvents, after, me, cashBefore });
    expect(ed.quarter).toBe(1);
    expect(ed.quarterOfYear).toBe(1);
    expect(ed.year).toBe(1);
    expect(ed.headline.length).toBeGreaterThan(0);
    // the rate the Exchequer set, as the event says
    const rateEv = quarterEvents.find((e) => e.type === "macro/baseRateSet") as unknown as { fromBp: number; toBp: number } | undefined;
    if (rateEv) expect(ed.rate).toEqual({ fromBp: rateEv.fromBp, toBp: rateEv.toBp });
    // every listed company's new price, and every ward's land value
    expect(ed.movers.length).toBe(quarterEvents.filter((e) => e.type === "bourse/priceUpdate").length);
    expect(ed.wards.length).toBe(quarterEvents.filter((e) => e.type === "property/wardIndices").length);
    // the slip: the player's postings at the close add up from the cash before to the cash carried
    expect(ed.slip).not.toBeNull();
    const sum = ed.slip!.lines.reduce((a, l) => a + l.cents, 0);
    expect(ed.slip!.carried).toBe(ed.slip!.before + sum);
    expect(ed.slip!.before).toBe(cashBefore);
    // with nothing else posting after the close in that batch, the carried cash is the view's
    const tail = batches[bi]!.events.slice(batches[bi]!.events.findIndex((e) => e.type === "core/quarterEnded") + 1);
    if (!tail.some((e) => myDelta(e, me) !== 0)) expect(ed.slip!.carried).toBe(after.ledger.cash[me]);
    // nothing on the page looks ahead (the information rule): no "next quarter", "expected" or "forecast"
    const text = JSON.stringify(ed);
    expect(text).not.toMatch(/next quarter|expected|forecast|projected|you'?ll|probably/i);
  });
});

describe("the end of the game", () => {
  it("orders the standings by the engine's result and names honours from the final state", async () => {
    const { source, host } = localSource();
    const done = new Promise<void>((resolve) => {
      source.subscribe((b) => {
        const st = b.view.state as { status: string; clock: { quarter: number } };
        if (st.status === "over" || st.clock.quarter > 14) resolve();
      });
      source.onIdle(() => resolve());
    });
    await source.start(allAiSpec(4321));
    await done;
    source.close();
    const st = host.core.state!;
    // a finished game, or (if this seed runs long) a fabricated result over the real state, to exercise the ordering
    const final: GameState = st.status === "over" ? st : { ...st, result: { winner: st.seats[1]!.id, reason: "last solvent magnate", netWorth: Object.fromEntries(st.seats.map((s, k) => [s.id, 100000 * (k + 1)])) } };
    const rows = standings(final, "s0" as SeatId, []);
    expect(rows.length).toBe(final.seats.length);
    expect(rows[0]!.win).toBe(true);
    expect(rows[0]!.seat).toBe(final.result!.winner);
    for (const r of rows) expect(r.netWorth).toBe(final.result!.netWorth[r.seat] ?? null);
    const solvent = rows.filter((r) => !r.out && !r.win);
    for (let i = 1; i < solvent.length; i++) expect(solvent[i - 1]!.netWorth!).toBeGreaterThanOrEqual(solvent[i]!.netWorth!);
    const hs = honours(rows, []);
    for (const h of hs) expect(rows.some((r) => r.seat === h.seat)).toBe(true);
  });
});

describe("holding animators", () => {
  const view = (version: number, waiting: string[] = []): SeatView =>
    ({ version, state: { status: "playing" }, waitingOn: waiting, answers: [], docket: [] }) as unknown as SeatView;
  const batch = (by: "player" | "ai", types: string[], v: SeatView, seq = v.version): Batch => ({
    seq,
    events: types.map((type) => ({ type }) as unknown as GameEvent),
    view: v,
    cause: { seat: by === "ai" ? ("s1" as SeatId) : ("s0" as SeatId), by, type: "x", logIndex: seq },
  });

  it("hold the queue past the time cap and through a skip, until they resolve", async () => {
    const animators = new Animators();
    const applied: number[] = [];
    const q = new AnimationQueue({ seat: "s0" as SeatId, animators, apply: (b) => applied.push(b.view.version), maxEventMs: 40 });
    let release!: () => void;
    let started = false;
    animators.on(
      "read",
      () =>
        new Promise<void>((r) => {
          started = true;
          release = r;
        }),
      { hold: true },
    );
    q.push(batch("ai", ["read"], view(1)));
    q.push(batch("ai", ["other"], view(2, ["s0"])));
    await new Promise((r) => setTimeout(r, 120));
    expect(started).toBe(true);
    expect(q.holding).toBe(true);
    q.skipToMyTurn();
    await new Promise((r) => setTimeout(r, 60));
    expect(applied).toEqual([]); // neither the cap nor the skip let it go
    release();
    await q.idle();
    expect(q.holding).toBe(false);
    expect(applied).toEqual([1, 2]);
  });
});
