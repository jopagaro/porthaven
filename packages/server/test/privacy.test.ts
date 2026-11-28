/**
 * Hidden information end to end: over the sockets, a rival never learns of a
 * Harbourmaster loan, and the borrower's own post records it.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { GameClient } from "../src/client";
import { startServer, until, type TestServer } from "./helpers";

describe("per-seat views over the wire", () => {
  let ts: TestServer;
  let a: GameClient, b: GameClient, watcher: GameClient;

  beforeAll(async () => {
    ts = await startServer();
    a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 31 })).room;
    b = await ts.client();
    watcher = await ts.client();
    await b.join(code, "Basil");
    await watcher.join(code, "Watcher");
    await a.claim("s0");
    await b.claim("s1");
    await a.start();
    await until(() => !!a.view && !!b.view && !!watcher.view, 5000, "views");
  });
  afterAll(async () => ts.close());

  it("the borrower sees the Harbourmaster's loan; the rival and spectators do not", async () => {
    // The Harbourmaster is own-turn (GAME_DESIGN §3.7): the active seat (s0) borrows, s1 is the rival.
    const r = await a.act({ type: "banking/hmBorrow", seat: "s0", cents: 25000 });
    expect(r.ok).toBe(true);
    const version = r.logIndex! + 1;
    await until(() => [b, a, watcher].every((c) => c.view!.version >= version), 5000, "views after the loan");
    const hmPositions = (v: { state: Record<string, unknown> }) =>
      Object.values(v.state.positions as Record<string, { kind: string }>).filter((p) => p.kind === "harbourmaster");
    expect(hmPositions(a.view!)).toHaveLength(1);
    expect(hmPositions(b.view!)).toHaveLength(0);
    expect(hmPositions(watcher.view!)).toHaveLength(0);
    expect(a.events.some((e) => e.type === "banking/hmLoan")).toBe(true);
    expect(b.events.some((e) => e.type === "banking/hmLoan" || e.type === "banking/loanOpened")).toBe(false);
    expect(watcher.events.some((e) => e.type === "banking/hmLoan")).toBe(false);
    // The borrower's post has the letter; nobody else's view carries anyone's post.
    const post = a.view!.post!;
    expect(post.items.some((i) => i.kind === "harbourmaster")).toBe(true);
    expect(b.view!.post!.items.some((i) => i.kind === "harbourmaster")).toBe(false);
    expect(watcher.view!.post).toBeNull();
    // Marking it read.
    const unreadBefore = post.unread;
    expect(unreadBefore).toBeGreaterThan(0);
    a.send({ t: "read", upTo: post.items.at(-1)!.n });
    const v = await a.waitView((x) => x.post!.unread === 0);
    expect(v.post!.unread).toBe(0);
  });

  it("each seat's Docket is its own", () => {
    expect(a.view!.docket.every((d) => (d.action as { seat?: string }).seat === undefined || (d.action as { seat?: string }).seat === "s0")).toBe(true);
    expect(b.view!.docket.every((d) => (d.action as { seat?: string }).seat === undefined || (d.action as { seat?: string }).seat === "s1")).toBe(true);
    expect(watcher.view!.docket).toEqual([]);
  });
});
