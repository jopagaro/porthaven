/**
 * LocalSource end to end, with the worker host running in-process (inprocess.ts):
 * the same messages, cloned and delivered asynchronously, as with the real worker.
 */
import { describe, expect, it } from "vitest";
import { engine, isEngineError, type Action, type SeatId } from "@lien/engine";
import { replaySave, stateHash, whoMustAct } from "@lien/server/browser";
import { allAiSpec, botAction, collect, localSource, soloSpec, untilIdle } from "./helpers";
import { LocalSource } from "../src/source/local";
import type { LocalSaveFile } from "../src/source/types";

describe("LocalSource: an all-AI game", () => {
  it("plays to game over or the quarter cap with no errors, one batch per action", async () => {
    const CAP = 16;
    const { source, host } = localSource();
    const batches = collect(source);
    const errors: string[] = [];
    const autosaves: LocalSaveFile[] = [];
    source.onError((m) => errors.push(m));
    source.onAutosave((s) => autosaves.push(s));
    const done = new Promise<void>((resolve) => {
      source.subscribe((b) => {
        const st = b.view.state as { status: string; clock: { quarter: number } };
        if (st.status === "over" || st.clock.quarter > CAP) resolve();
      });
      source.onIdle(() => resolve());
    });
    await source.start(allAiSpec(1234));
    await done;
    source.close();
    expect(errors).toEqual([]);
    const core = host.core;
    const st = core.state!;
    expect(st.status === "over" || st.clock.quarter > CAP).toBe(true);
    // One batch per applied action (plus the opening batch), in order, with increasing versions.
    expect(batches[0]!.reset).toBe(true);
    expect(batches[0]!.cause.type).toBe("start");
    expect(batches.length).toBeGreaterThanOrEqual(core.log.length); // the worker may have run a slice past the cap before close
    for (let i = 1; i < batches.length; i++) {
      expect(batches[i]!.seq).toBe(batches[i - 1]!.seq + 1);
      expect(batches[i]!.view.version).toBe(batches[i - 1]!.view.version + 1);
      expect(batches[i]!.cause.by).toBe("ai");
      expect(batches[i]!.cause.logIndex).toBe(i - 1);
    }
    // Autosaves came at quarter ends, and each replays to its hash.
    expect(autosaves.length).toBeGreaterThanOrEqual(Math.min(CAP, st.clock.quarter) - 2);
    const last = autosaves[autosaves.length - 1]!;
    expect(stateHash(replaySave(engine, last).state)).toBe(last.stateHash);
  });
});

describe("LocalSource: solo, a human seat and three rivals", () => {
  it("stops for the human, refuses with the engine's codes, and saves and loads exactly", async () => {
    const { source, host } = localSource();
    const batches = collect(source);
    const view0 = await source.start(soloSpec());
    expect(view0.seat).toBe("s0");
    expect(view0.waitingOn).toContain("s0"); // the human opens the game
    const me = "s0" as SeatId;

    // Refusals carry the engine's own code and its plain-words reason.
    const wrongPhase: Action = { type: "core/endTurn", seat: me };
    const expected = engineCode(host.core.state!, wrongPhase);
    const r1 = await source.propose(wrongPhase);
    expect(r1.ok).toBe(false);
    if (!r1.ok) {
      expect(r1.code).toBe(expected.code);
      expect(r1.message).toBe(expected.message);
      expect(r1.message.startsWith("[")).toBe(false);
    }
    const r2 = await source.propose({ type: "core/roll", seat: "s1" });
    expect(r2).toMatchObject({ ok: false, code: "NOT_YOUR_SEAT" });
    const r3 = await source.propose({ type: "property/nonsense", seat: me } as unknown as Action);
    expect(r3.ok).toBe(false);
    if (!r3.ok) expect(r3.code).toBe(engineCode(host.core.state!, { type: "property/nonsense", seat: me } as unknown as Action).code);
    expect(batches.length).toBe(1); // refusals change nothing

    // A dry run (check) gives the engine's verdict and applies nothing: an order the seat cannot pay for is refused
    // with the same code and words a proposal of it gets; one it can pay for is fine; another seat's is not checked.
    const huge = { type: "bourse/buy", seat: me, ticker: "PTC", qty: 5000 } as unknown as Action;
    const h0 = stateHash(host.core.state!);
    const c1 = await source.check(huge);
    expect(c1).toEqual({ ok: false, ...engineCode(host.core.state!, huge) });
    expect(await source.check({ type: "bourse/buy", seat: me, ticker: "PTC", qty: 1 } as unknown as Action)).toEqual({ ok: true });
    expect(await source.check({ type: "bourse/buy", seat: "s1", ticker: "PTC", qty: 1 } as unknown as Action)).toMatchObject({ ok: false, code: "NOT_YOUR_SEAT" });
    expect(stateHash(host.core.state!)).toBe(h0);
    expect(host.core.log.length).toBe(0);
    expect(batches.length).toBe(1);

    // Play: the bot acts whenever the game waits on s0; the rivals play in between.
    let humanActions = 0;
    for (let guard = 0; guard < 4000; guard++) {
      const st = host.core.state!;
      if (st.status !== "playing" || st.clock.quarter >= 4) break;
      const idle = untilIdle(source);
      const view = source.view!;
      if (!view.waitingOn.includes(me)) {
        await idle;
        continue;
      }
      const a = botAction(view);
      expect(a).not.toBeNull();
      const r = await source.propose(a!);
      expect(r).toEqual({ ok: true });
      humanActions++;
      await idle;
      // The worker stopped because the human must act (or the game ended).
      const now = host.core.state!;
      if (now.status === "playing") expect(whoMustAct(engine, now).seats).toContain(me);
    }
    expect(humanActions).toBeGreaterThan(10);
    const st = host.core.state!;
    expect(st.clock.quarter >= 4 || st.status === "over").toBe(true);
    // Every batch's view is the human's, redacted for s0.
    for (const b of batches) expect(b.view.seat).toBe(me);
    expect(batches.some((b) => b.cause.by === "player")).toBe(true);
    expect(batches.some((b) => b.cause.by === "ai")).toBe(true);

    // Save → load reproduces the state hash.
    const save = await source.save();
    expect(save.format).toBe("lien-ledger-save");
    expect(save.actions.length).toBe(host.core.log.length);
    expect(save.stateHash).toBe(stateHash(host.core.state!));
    expect(save.ai).toEqual(soloSpec().ai);
    const json = JSON.parse(JSON.stringify(save)) as LocalSaveFile;
    const b = localSource();
    const loadedBatches = collect(b.source);
    await b.source.load(json);
    expect(stateHash(b.host.core.state!)).toBe(save.stateHash);
    expect(loadedBatches[0]!.reset).toBe(true);
    expect(loadedBatches[0]!.cause.type).toBe("load");
    expect(loadedBatches[0]!.view.version).toBe(save.actions.length);
    const again = await b.source.save();
    expect(again.stateHash).toBe(save.stateHash);
    expect(again.actions).toEqual(save.actions);
    // The loaded game plays on.
    const v = b.source.view!;
    if (v.waitingOn.includes(me)) expect((await b.source.propose(botAction(v)!)).ok).toBe(true);
    b.source.close();

    // A save whose hash does not match is refused.
    const c = localSource();
    await expect(c.source.load({ ...json, stateHash: (json.stateHash + 1) >>> 0 })).rejects.toThrow(/hash/);
    c.source.close();
    source.close();
  });

  it("keeps a bounded lead over the page when paced", async () => {
    // Not paced: LocalSource counts each batch as shown on arrival, so the rivals run freely.
    const free = localSource({ window: 5 });
    await free.source.start(allAiSpec(99));
    await new Promise((r) => setTimeout(r, 200));
    expect(free.host.core.log.length).toBeGreaterThan(20);
    free.source.close();
    // Paced and never acknowledged: the worker stops 5 batches ahead of the page.
    const p = localSource({ window: 5 });
    const paced = new LocalSource({ worker: p.worker, paced: true });
    const got = collect(paced);
    await paced.start(allAiSpec(99));
    await new Promise((r) => setTimeout(r, 200));
    expect(got.length).toBe(5);
    paced.consumed(got[got.length - 1]!.seq);
    await new Promise((r) => setTimeout(r, 200));
    expect(got.length).toBe(10);
    paced.close();
  });
});

function engineCode(state: Parameters<typeof engine.apply>[0], action: Action): { code: string; message: string } {
  try {
    engine.apply(state, action);
  } catch (e) {
    if (isEngineError(e)) return { code: String(e.code), message: e.message.replace(/^\[[A-Z0-9_]+\]\s*/, "") };
    throw e;
  }
  throw new Error("expected the engine to refuse");
}
