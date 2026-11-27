/**
 * With packages/ai present, the server plays AI seats with it (falling back to the
 * random-legal AI whenever it has nothing usable). Skipped when the package is absent.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkInvariants } from "@lien/engine";
import { adaptAiModule, loadAiPackage, type LoadedAi } from "../src/ai";
import { autoplay, type GameClient } from "../src/client";
import { rng, startServer, until, type TestServer } from "./helpers";

const hasAi = existsSync(fileURLToPath(new URL("../../ai/src/index.ts", import.meta.url)));

describe("AI adapters", () => {
  it("recognises a plain chooser export and ignores modules without one", () => {
    expect(adaptAiModule({ chooseAction: () => null }, "x")?.name).toBe("x:chooseAction");
    expect(adaptAiModule({ somethingElse: 1 }, "x")).toBeNull();
  });
});

describe.skipIf(!hasAi)("the AI package plays the empty seats", () => {
  let ts: TestServer;
  let human: GameClient;
  let ai: LoadedAi | null;

  beforeAll(async () => {
    ai = await loadAiPackage();
    ts = await startServer({ ai });
    human = await ts.client();
    await human.create("Ada", { seatCount: 3, seed: 99 });
    await human.claim("s0");
  });
  afterAll(async () => ts.close());

  it("loads, and AI seats finish a quarter with the engine's invariants intact", async () => {
    expect(ai).not.toBeNull();
    await human.start();
    const room = [...ts.server.rooms.values()][0]!;
    expect(room.config!.seats[1]!.personality).toBeTruthy();
    const stop = autoplay(human, { rnd: rng(3) });
    try {
      await until(() => room.state!.clock.quarter >= 2 || room.over, 60_000, "quarter 2");
    } finally {
      stop();
    }
    await room.idle();
    expect(checkInvariants(room.state!)).toEqual([]);
    expect(room.log.some((e) => e.by === "ai" && (e.action as { seat?: string }).seat === "s1")).toBe(true);
  });
});
