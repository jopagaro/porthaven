/**
 * The Notary at the room server and in the solo Notary-only service: routing, answers only to the asking seat, the
 * per-seat limits, the text cap, no token counts on the wire, nothing logged of the words or the key, the state left
 * alone; and the loopback service's token, Host check and 127.0.0.1 binding. Every call goes to a mocked fetch that
 * answers like the OpenAI Responses API: no network, no real key.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createNotary, type FetchLike } from "@lien/notary";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { GameClient } from "../src/client";
import { createNotaryHttp, type NotaryHttp } from "../src/notary-http";
import type { NotaryReply, ServerMsg } from "../src/protocol";
import { sleep, startServer, until, type TestServer } from "./helpers";
import { drafterAnswer, game, payForWharfRow, responseBody, TEST_KEY } from "../../notary/test/fixtures";

const gift = (): ContractDraft => ({
  title: "A gift",
  parties: ["s0", "s1"],
  clauses: [{ id: "c1", trigger: { kind: "immediately" }, action: { kind: "pay", from: "s0", to: "s1", cents: 20_000 }, penalty: null, repeat: false, governing: null }],
  collateral: [],
  registered: true,
  expiryQuarter: null,
  governing: "exact",
});

/** A fetch that answers every drafter call with `draft` and every counsel call with an opinion; it can be held. */
function fakeOpenAi(draft: () => ContractDraft) {
  let calls = 0;
  let hold: Promise<void> | null = null;
  const fetch: FetchLike = async (_url, init) => {
    calls += 1;
    if (hold) await hold;
    const body = JSON.parse(init.body) as { text?: { format?: { name?: string } } };
    const counsel = body.text?.format?.name === "counsel_opinion";
    const json = counsel
      ? responseBody({ summary: "You pay Basil ƒ200 on signing.", findings: [{ clause: "c1", code: "other", text: "The ƒ200 moves at signing." }] })
      : drafterAnswer({ outcome: "drafted", contract: draft(), assumptions: ["Paid on signing."] });
    return { ok: true, status: 200, json: async () => json, text: async () => JSON.stringify(json) };
  };
  return {
    fetch,
    get calls() {
      return calls;
    },
    holdNext() {
      let release!: () => void;
      hold = new Promise((r) => (release = r));
      return () => {
        hold = null;
        release();
      };
    },
  };
}

const keyed = (fetch: FetchLike) => createNotary({ fetch, key: { env: { OPENAI_API_KEY: TEST_KEY }, keychain: async () => null } });
const notaryMsgs = (c: GameClient) => c.messages.filter((m: ServerMsg) => m.t.startsWith("notary/"));
const reply = (c: GameClient, requestId: string) => c.waitFor<NotaryReply>((m) => m.t.startsWith("notary/") && (m as { requestId?: string }).requestId === requestId, 10_000);

describe("the Notary at the room server", () => {
  let ts: TestServer;
  let a: GameClient;
  let b: GameClient;
  let spectator: GameClient;
  let code: string;
  const logs: string[] = [];
  const oa = fakeOpenAi(gift);

  beforeAll(async () => {
    ts = await startServer({ notary: keyed(oa.fetch), notaryLimits: { drafts: 3, reviews: 2 }, log: (m) => logs.push(m) });
    a = await ts.client();
    b = await ts.client();
    spectator = await ts.client();
    code = (await a.create("Ada", { seatCount: 2, seed: 7 })).room;
    await b.join(code, "Basil");
    await spectator.join(code, "Cora");
    await a.claim("s0", "Ada");
    await b.claim("s1", "Basil");
    a.send({ t: "notary/draft", requestId: "early", text: "Pay Basil ƒ200 now", counterparties: ["s1"] });
    const early = await reply(a, "early");
    expect(early).toMatchObject({ t: "notary/refused", code: "NOT_STARTED", message: "The game has not started." });
    await a.start();
    await until(() => !!a.view && !!b.view, 5000, "first views");
  });
  afterAll(async () => ts.close());

  it("drafts for the asking seat only, without token counts, and leaves the state alone", async () => {
    const room = ts.server.rooms.get(code)!;
    const before = JSON.stringify(room.state);
    const version = room.version;
    const bBefore = notaryMsgs(b).length;
    a.send({ t: "notary/draft", requestId: "d1", text: "Pay Basil ƒ200 now as a gift", counterparties: ["s1"] });
    const m = await reply(a, "d1");
    expect(m.t).toBe("notary/drafted");
    if (m.t !== "notary/drafted") return;
    expect(m.outcome).toBe("drafted");
    expect(m.draft).toEqual(gift());
    expect(m.assumptions).toEqual(["Paid on signing."]);
    const wire = JSON.stringify(m);
    expect(wire).not.toMatch(/usage|input_tokens|output_tokens|"calls"|"model"/);
    expect(wire).not.toContain(TEST_KEY);
    await sleep(100);
    expect(notaryMsgs(b).length).toBe(bBefore);
    expect(notaryMsgs(spectator).length).toBe(0);
    expect(JSON.stringify(room.state)).toBe(before);
    expect(room.version).toBe(version);
    expect(ts.server.notary.usage(code, "s0").drafts).toBe(1);
  });

  it("reads over a draft for the asking seat only", async () => {
    a.send({ t: "notary/review", requestId: "r1", draft: gift(), originalText: "Pay Basil ƒ200 now as a gift" });
    const m = await reply(a, "r1");
    expect(m.t).toBe("notary/opinion");
    if (m.t !== "notary/opinion") return;
    expect(m.status).toBe("opinion");
    expect(m.findings).toEqual([{ clause: "c1", code: "other", text: "The ƒ200 moves at signing." }]);
    expect(Object.keys(m)).not.toContain("verdict");
    expect(JSON.stringify(m)).not.toMatch(/usage|input_tokens/);
    expect(notaryMsgs(b).some((x) => (x as { requestId?: string }).requestId === "r1")).toBe(false);
  });

  it("refuses spectators, over-long words and bad requests, without calling the model", async () => {
    const n = oa.calls;
    spectator.send({ t: "notary/draft", requestId: "s1", text: "Pay Basil ƒ200", counterparties: ["s1"] });
    expect(await reply(spectator, "s1")).toMatchObject({ t: "notary/refused", code: "NOT_SEATED" });
    a.send({ t: "notary/draft", requestId: "long", text: "x".repeat(1201), counterparties: ["s1"] });
    expect(await reply(a, "long")).toMatchObject({ t: "notary/refused", code: "TOO_LONG", message: "The deal runs to 1,201 characters; the typewriter takes 1,200." });
    a.send({ t: "notary/draft", requestId: "bad", text: "Pay Basil", counterparties: ["s9"] } as never);
    expect(await reply(a, "bad")).toMatchObject({ t: "notary/refused", code: "BAD_REQUEST" });
    a.send({ t: "notary/review", requestId: "nodraft", draft: null } as never);
    expect(await reply(a, "nodraft")).toMatchObject({ t: "notary/refused", code: "BAD_REQUEST" });
    expect(oa.calls).toBe(n);
  });

  it("takes one request at a time per seat", async () => {
    const release = oa.holdNext();
    a.send({ t: "notary/draft", requestId: "slow", text: "Pay Basil ƒ200 now", counterparties: ["s1"] });
    await sleep(50);
    a.send({ t: "notary/draft", requestId: "second", text: "Pay Basil ƒ200 now", counterparties: ["s1"] });
    expect(await reply(a, "second")).toMatchObject({ t: "notary/refused", code: "BUSY", message: "The Notary is still working on your last request." });
    // another seat is not held up by it
    b.send({ t: "notary/status", requestId: "st" });
    expect(await reply(b, "st")).toMatchObject({ t: "notary/status", mode: "hosted" });
    release();
    expect((await reply(a, "slow")).t).toBe("notary/drafted");
  });

  it("stops at the per-game limit, in words", async () => {
    // d1 and slow were drafts 1 and 2 (limit 3 in this test)
    a.send({ t: "notary/draft", requestId: "d3", text: "Pay Basil ƒ200 now", counterparties: ["s1"] });
    expect((await reply(a, "d3")).t).toBe("notary/drafted");
    a.send({ t: "notary/draft", requestId: "d4", text: "Pay Basil ƒ200 now", counterparties: ["s1"] });
    expect(await reply(a, "d4")).toMatchObject({ t: "notary/refused", code: "LIMIT", message: "The Notary has drafted 3 deals for you this game; that is the limit." });
    // the other seat has its own count
    b.send({ t: "notary/draft", requestId: "b1", text: "Pay Ada ƒ200 now", counterparties: ["s0"] });
    expect((await reply(b, "b1")).t).toBe("notary/drafted");
    a.send({ t: "notary/review", requestId: "r2", draft: gift() });
    expect((await reply(a, "r2")).t).toBe("notary/opinion");
    a.send({ t: "notary/review", requestId: "r3", draft: gift() });
    expect(await reply(a, "r3")).toMatchObject({ code: "LIMIT", message: "The Notary has read over 2 deals for you this game; that is the limit." });
  });

  it("answers status without the key, and never logs the words or the key", async () => {
    a.send({ t: "notary/status", requestId: "s" });
    const m = await reply(a, "s");
    expect(m).toEqual({ t: "notary/status", requestId: "s", mode: "hosted", model: expect.any(String) });
    const all = logs.join("\n");
    expect(all).not.toContain("Pay Basil");
    expect(all).not.toContain(TEST_KEY);
    expect(all).not.toContain("moves at signing");
    expect(all).toMatch(/notary draft for s0: drafted/);
  });
});

describe("a room server with no Notary", () => {
  let ts: TestServer;
  afterEach(async () => ts?.close());
  it("says so in words, and status says off", async () => {
    ts = await startServer({ notary: null });
    const a = await ts.client();
    const code = (await a.create("Ada", { seatCount: 2, seed: 7 })).room;
    await a.claim("s0", "Ada");
    await a.start();
    await until(() => !!a.view, 5000, "view");
    a.send({ t: "notary/draft", requestId: "x", text: "Pay ƒ200", counterparties: [] });
    expect(await reply(a, "x")).toMatchObject({ t: "notary/refused", code: "OFF", message: "The Notary is not set up on this server." });
    a.send({ t: "notary/status", requestId: "y" });
    expect(await reply(a, "y")).toMatchObject({ mode: "off" });
    void code;
  });
});

describe("the Notary-only service (solo games on the Mac)", () => {
  let svc: NotaryHttp;
  let base: string;
  const oa = fakeOpenAi(payForWharfRow);
  const TOKEN = "t".repeat(20) + "0123456789abcdef";

  beforeAll(async () => {
    svc = createNotaryHttp({ token: TOKEN, notary: keyed(oa.fetch), limits: { drafts: 2 } });
    const { port } = await svc.listen();
    base = `http://127.0.0.1:${port}`;
  });
  afterAll(async () => svc.close());

  const post = (path: string, body: unknown, token: string | null = TOKEN, host?: string) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(host ? { host } : {}) },
      body: JSON.stringify(body),
    });

  it("binds 127.0.0.1 only", () => {
    const a = svc.http.address();
    expect(typeof a === "object" && a ? a.address : null).toBe("127.0.0.1");
  });

  it("refuses a request without the token, or with another one", async () => {
    const n = oa.calls;
    expect((await fetch(`${base}/notary/status`)).status).toBe(401);
    expect((await fetch(`${base}/notary/status`, { headers: { authorization: `Bearer ${TOKEN.slice(0, -1)}x` } })).status).toBe(401);
    expect((await post("/notary/draft", { requestId: "a", text: "x", state: game(), seat: "s0" }, null)).status).toBe(401);
    expect(oa.calls).toBe(n);
    const ok = await fetch(`${base}/notary/status`, { headers: { authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);
    const st = (await ok.json()) as Record<string, unknown>;
    expect(st).toMatchObject({ t: "notary/status", mode: "hosted" });
    expect(JSON.stringify(st)).not.toContain(TEST_KEY);
  });

  it("refuses another Host (no DNS rebinding)", async () => {
    const { request } = await import("node:http");
    const port = Number(new URL(base).port);
    const status = await new Promise<number>((resolve, reject) => {
      const r = request({ host: "127.0.0.1", port, path: "/notary/status", headers: { host: `evil.example:${port}`, authorization: `Bearer ${TOKEN}` } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      r.on("error", reject);
      r.end();
    });
    expect(status).toBe(403);
  });

  it("answers a CORS preflight without the token (the request itself needs it)", async () => {
    const r = await fetch(`${base}/notary/draft`, { method: "OPTIONS", headers: { origin: "tauri://localhost", "access-control-request-method": "POST", "access-control-request-headers": "authorization, content-type" } });
    expect(r.status).toBe(204);
    expect(r.headers.get("access-control-allow-headers")).toMatch(/authorization/);
  });

  it("drafts from the solo game's state and seat, the same answer as a room", async () => {
    const st = game();
    const before = JSON.stringify(st);
    const r = await post("/notary/draft", { requestId: "w1", text: "I'll pay Vell ƒ200 now for Wharf Row", counterparties: ["s1"], state: st, seat: "s0" });
    expect(r.status).toBe(200);
    const m = (await r.json()) as NotaryReply;
    expect(m).toMatchObject({ t: "notary/drafted", requestId: "w1", outcome: "drafted" });
    expect(JSON.stringify(m)).not.toMatch(/usage|input_tokens/);
    expect(JSON.stringify(st)).toBe(before);
  });

  it("keeps the text cap and the per-seat limits", async () => {
    const st = game();
    const long = await post("/notary/draft", { requestId: "l", text: "y".repeat(1201), counterparties: ["s1"], state: st, seat: "s0" });
    expect(long.status).toBe(413);
    expect(await long.json()).toMatchObject({ code: "TOO_LONG" });
    expect((await post("/notary/draft", { requestId: "w2", text: "I'll pay Vell ƒ200 now for Wharf Row", counterparties: ["s1"], state: st, seat: "s0" })).status).toBe(200);
    const third = await post("/notary/draft", { requestId: "w3", text: "I'll pay Vell ƒ200 now for Wharf Row", counterparties: ["s1"], state: st, seat: "s0" });
    expect(third.status).toBe(429);
    expect(await third.json()).toMatchObject({ code: "LIMIT", message: "The Notary has drafted 2 deals for you this game; that is the limit." });
  });

  it("refuses a body with no game or no such seat", async () => {
    expect((await post("/notary/draft", { requestId: "n", text: "Pay", seat: "s0" })).status).toBe(400);
    expect((await post("/notary/draft", { requestId: "n", text: "Pay", state: game(), seat: "s7" })).status).toBe(400);
  });
});
