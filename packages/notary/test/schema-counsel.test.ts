import { describe, expect, it } from "vitest";
import { CONTRACT_DRAFT_SCHEMA } from "@lien/engine/src/modules/contracts/schema";
import { counselOpinion, isAdvice } from "../src/counsel";
import { buildDigest } from "../src/digest";
import { redactSecrets, resolveApiKey } from "../src/key";
import { counselOutputSchema, draftOutputSchema, lintStrictSchema } from "../src/schema";
import { createNotary, notaryDraftedMessage } from "../src/server";
import { game, keyed, loanToCorran, mockFetch, payForWharfRow, responseBody, TEST_KEY, view } from "./fixtures";

describe("strict wire schemas", () => {
  it("pass the strict-mode lint", () => {
    expect(lintStrictSchema(draftOutputSchema())).toEqual([]);
    expect(lintStrictSchema(counselOutputSchema())).toEqual([]);
  });

  it("are generated from the engine schema: every engine $def and contract property survives", () => {
    const s = draftOutputSchema();
    const defs = s["$defs"] as Record<string, Record<string, unknown>>;
    for (const k of Object.keys(CONTRACT_DRAFT_SCHEMA.$defs)) expect(defs[k]).toBeDefined();
    expect(Object.keys(defs["contract"]!["properties"] as object).sort()).toEqual(Object.keys(CONTRACT_DRAFT_SCHEMA.properties).sort());
    // oneOf → anyOf, const → enum
    expect(JSON.stringify(s)).not.toContain('"oneOf"');
    expect(JSON.stringify(s)).not.toContain('"const"');
  });

  it("the lint catches what strict mode would refuse", () => {
    expect(lintStrictSchema({ type: "object", properties: { a: { type: "string" } }, required: [], additionalProperties: false })).toEqual(["#: a is not required"]);
    expect(lintStrictSchema({ type: "object", properties: { a: { oneOf: [{ type: "string" }] } }, required: ["a"], additionalProperties: false })).toEqual(["#.properties.a: banned keyword oneOf"]);
    expect(lintStrictSchema({ type: "object", properties: { a: { $ref: "#/$defs/x" } }, required: ["a"], additionalProperties: false })[0]).toMatch(/does not resolve/);
  });
});

describe("counsel's opinion (mocked OpenAI)", () => {
  it("returns facts, drops advice and unknown clause ids, and puts the engine's notes first", async () => {
    const m = mockFetch([
      {
        body: responseBody({
          summary: "Corran borrows ƒ1,000 for 4 quarters at 8% a year against 20 FSI shares.",
          findings: [
            { clause: "c1", code: "under_collateralised", text: "20 FSI at ƒ45 is ƒ900 against ƒ1,000 lent." },
            { clause: "c1", code: "no_expiry", text: "The contract has no expiry; the loan's own term ends it." },
            { clause: "c9", code: "other", text: "Payments fall due at each quarter end from the next quarter." },
            { clause: null, code: "other", text: "You should not sign this; it is a bad deal." },
          ],
        }),
      },
    ]);
    const r = await counselOpinion(loanToCorran(), view(), keyed(m.fetch), { originalText: "lend Corran ƒ1,000" });
    expect(r.status).toBe("opinion");
    expect(r.findings).toHaveLength(3);
    expect(r.findings[2]!.clause).toBeNull(); // c9 does not exist
    expect(r.dropped).toBe(1);
    expect(r.findings.every((f) => !isAdvice(f.text))).toBe(true);
    const fmt = (m.calls[0]!.body["text"] as { format: Record<string, unknown> }).format;
    expect(fmt["name"]).toBe("counsel_opinion");
    expect(fmt["strict"]).toBe(true);
    // The schema itself has no verdict.
    expect(JSON.stringify(fmt["schema"])).not.toContain("verdict");
  });

  it("an advisory summary is replaced by a plain description of the terms", async () => {
    const m = mockFetch([{ body: responseBody({ summary: "A good deal for you; sign it.", findings: [] }) }]);
    const r = await counselOpinion(payForWharfRow(), view(), keyed(m.fetch));
    expect(r.summary).toMatch(/^A registered contract between s0, s1: 2 clauses/);
  });

  it("not configured still returns the engine's own notes", async () => {
    const r = await counselOpinion(payForWharfRow(), view(), { key: { env: {}, keychain: async () => null } });
    expect(r.status).toBe("not_configured");
    expect(r.engine.length).toBeGreaterThan(0);
  });

  it("refuses a malformed draft without calling the model", async () => {
    const m = mockFetch([]);
    const r = await counselOpinion({ ...payForWharfRow(), parties: ["s0"] }, view(), keyed(m.fetch));
    expect(r.status).toBe("rejected");
    expect(m.calls).toHaveLength(0);
  });

  it("the advice filter", () => {
    for (const t of ["You should decline.", "I recommend amending c2.", "This is a fair deal.", "FSI will probably fall."]) expect(isAdvice(t)).toBe(true);
    for (const t of ["Clause c1 has no penalty.", "The loan has no collateral.", "The rent share stands until the close of Q6."]) expect(isAdvice(t)).toBe(false);
  });
});

describe("key handling and the server entry", () => {
  it("env wins over the Keychain; empty values count as missing", async () => {
    expect(await resolveApiKey({ env: { OPENAI_API_KEY: "sk-env-123456" }, keychain: async () => "sk-kc-123456" })).toEqual({ key: "sk-env-123456", source: "env" });
    expect(await resolveApiKey({ env: { OPENAI_API_KEY: "  " }, keychain: async () => "sk-kc-123456" })).toEqual({ key: "sk-kc-123456", source: "keychain" });
    expect(await resolveApiKey({ env: {}, keychain: async () => null })).toBeNull();
  });

  it("redacts key-shaped strings", () => {
    expect(redactSecrets(`bad key ${TEST_KEY} and Bearer abc.def`)).toBe("bad key sk-[redacted] and Bearer [redacted]");
  });

  it("createNotary reports its mode and drafts through the same pipeline", async () => {
    const m = mockFetch([{ body: responseBody({ outcome: "drafted", contract: payForWharfRow(), assumptions: [], questions: [], unsupported: [] }) }]);
    const n = createNotary(keyed(m.fetch));
    expect(await n.status()).toEqual({ mode: "hosted", model: "gpt-6.2-astra" });
    expect((await createNotary({ verifyKey: false, key: { env: {}, keychain: async () => "sk-kc-123456" } }).status()).mode).toBe("byok");
    expect((await createNotary({ key: { env: {}, keychain: async () => null } }).status()).mode).toBe("off");
    const r = await n.draft({ text: "I'll pay Vell ƒ200 now for Wharf Row", proposer: "s0", parties: [], view: view() });
    const msg = notaryDraftedMessage("rq1", r);
    expect(msg.outcome).toBe("drafted");
    expect("usage" in msg).toBe(false);
  });

  it("status checks the key with OpenAI first: a refused or unreachable key is off, so the typewriter is not offered", async () => {
    const calls: string[] = [];
    const get = (status: number) => async (url: string, init: { method: string; headers: Record<string, string> }) => {
      calls.push(`${init.method} ${url} ${init.headers["authorization"] === "Bearer sk-kc-123456" ? "key" : "?"}`);
      return { ok: status === 200, status };
    };
    const key = { env: {}, keychain: async () => "sk-kc-123456" };
    expect((await createNotary({ key, verifyFetch: get(200) }).status()).mode).toBe("byok");
    expect(calls).toEqual(["GET https://api.openai.com/v1/models key"]);
    expect((await createNotary({ key, verifyFetch: get(401) }).status()).mode).toBe("off");
    const down = async () => {
      throw new Error("offline");
    };
    expect((await createNotary({ key, verifyFetch: down }).status()).mode).toBe("off");
    // checked once, then trusted for a while
    const n = createNotary({ key, verifyFetch: get(200) });
    calls.length = 0;
    await n.status();
    await n.status();
    expect(calls.length).toBe(1);
  });

  it("the digest is seat-scoped: own cash and holdings, no one else's", () => {
    const s = game();
    const d = buildDigest({ state: s, seat: "s0" });
    expect(d.you).toBe("s0");
    expect(d.you_detail.cashCents).toBe(s.ledger.cash["s0"]);
    expect(JSON.stringify(d)).not.toContain('"s2":{"FSI"');
    expect(d.seats.find((x) => x.seat === "s1")?.deeds).toContain(1);
    expect(d.listed.some((x) => x.ticker === "FSI")).toBe(true);
  });
});
