/**
 * ONE live call against the real OpenAI API, to confirm the strict schema is
 * accepted end to end. Skipped unless NOTARY_LIVE=1 (npm run smoke).
 *
 * Uses the key from OPENAI_API_KEY or the Keychain (service lien-ledger-openai).
 * Logs only pass/fail, the status, and token counts: never the key, never the response.
 */
import { describe, expect, it } from "vitest";
import { draftFromWords } from "../src/draft";
import { view } from "./fixtures";

const live = process.env["NOTARY_LIVE"] === "1";

describe.skipIf(!live)("live smoke (real OpenAI API)", () => {
  it("drafts the first golden example with the strict schema", async () => {
    const r = await draftFromWords({ text: "I'll pay Vell ƒ200 now for Wharf Row", proposer: "s0", parties: [], view: view() }, { timeoutMs: 120_000 });
    const pass = r.status === "drafted" && r.draft !== null;
    const line = {
      pass,
      status: r.status,
      model: r.model,
      calls: r.calls,
      inputTokens: r.usage.inputTokens,
      cachedInputTokens: r.usage.cachedInputTokens,
      outputTokens: r.usage.outputTokens,
      reasoningTokens: r.usage.reasoningTokens,
      // On failure only: why (already scrubbed of anything key-shaped). Never the model's output.
      why: pass ? null : r.problems.map((p) => p.slice(0, 300)),
    };
    console.log(`NOTARY_SMOKE ${JSON.stringify(line)}`);
    expect(pass).toBe(true);
  }, 300_000);
});
