/**
 * A real game (all engine modules) with four named seats, plus a mocked fetch that
 * answers like the OpenAI Responses API.
 */
import { deepClone, newGame, setLotOwner, transferShares, type GameState } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import type { FetchLike } from "../src/openai";
import type { NotaryView } from "../src/digest";

export const WHARF_ROW = 1;
export const LOCK_STREET = 21;

export function game(): GameState {
  const s = deepClone(
    newGame({
      seats: [
        { kind: "human", name: "Edmund Hale" },
        { kind: "ai", name: "Mrs. Vell" },
        { kind: "ai", name: '"Lucky" Corran' },
        { kind: "ai", name: "Baron Ashgrove" },
      ],
      seatCount: 4,
      seed: 7,
    }),
  );
  setLotOwner(s, WHARF_ROW, "s1");
  setLotOwner(s, LOCK_STREET, "s0");
  transferShares(s, "ECONOMY", "s2", "FSI", 30);
  return s;
}

export function view(state = game()): NotaryView {
  return { state, seat: "s0" };
}

const clause = (id: string, action: ContractDraft["clauses"][number]["action"]): ContractDraft["clauses"][number] => ({
  id,
  trigger: { kind: "immediately" },
  action,
  penalty: null,
  repeat: false,
  governing: null,
});

export function payForWharfRow(): ContractDraft {
  return {
    title: "Sale of Wharf Row",
    parties: ["s0", "s1"],
    clauses: [clause("c1", { kind: "pay", from: "s0", to: "s1", cents: 20_000 }), clause("c2", { kind: "transfer_deed", from: "s1", to: "s0", square: WHARF_ROW })],
    collateral: [],
    registered: true,
    expiryQuarter: null,
    governing: "exact",
  };
}

export function loanToCorran(): ContractDraft {
  return {
    title: "Secured loan to Corran",
    parties: ["s0", "s2"],
    clauses: [
      clause("c1", { kind: "loan", lender: "s0", borrower: "s2", principalCents: 100_000, rateBp: 800, termQuarters: 4, schedule: "annuity", collateral: [0] }),
    ],
    collateral: [{ party: "s2", asset: { kind: "shares", ticker: "FSI", qty: 20 } }],
    registered: true,
    expiryQuarter: null,
    governing: "exact",
  };
}

export function lockStreetRentShare(quarter: number): ContractDraft {
  return {
    title: "Half the Lock Street rent to Ashgrove",
    parties: ["s0", "s3"],
    clauses: [clause("c1", { kind: "rent_share", owner: "s0", beneficiary: "s3", square: LOCK_STREET, bp: 5000 })],
    collateral: [],
    registered: true,
    expiryQuarter: quarter + 5,
    governing: "exact",
  };
}

export interface DrafterAnswer {
  outcome: "drafted" | "needs_clarification" | "inexpressible";
  contract: unknown;
  assumptions?: string[];
  questions?: string[];
  unsupported?: string[];
}

/** A Responses API body whose only message carries `json` as output text. */
export function responseBody(json: unknown, usage = { input_tokens: 6200, output_tokens: 420, cached: 0, reasoning: 120 }) {
  return {
    id: "resp_test",
    object: "response",
    status: "completed",
    model: "gpt-6.2-astra-2026-10-01",
    output: [
      { type: "reasoning", id: "rs_1", summary: [] },
      { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text: JSON.stringify(json), annotations: [] }] },
    ],
    usage: {
      input_tokens: usage.input_tokens,
      input_tokens_details: { cached_tokens: usage.cached },
      output_tokens: usage.output_tokens,
      output_tokens_details: { reasoning_tokens: usage.reasoning },
      total_tokens: usage.input_tokens + usage.output_tokens,
    },
  };
}

export function drafterAnswer(a: DrafterAnswer) {
  return responseBody({ outcome: a.outcome, contract: a.contract, assumptions: a.assumptions ?? [], questions: a.questions ?? [], unsupported: a.unsupported ?? [] });
}

export interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A fetch that answers from `queue` in order and records every request. */
export function mockFetch(queue: Array<{ status?: number; body: unknown }>): { fetch: FetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetch: FetchLike = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) as Record<string, unknown> });
    const next = queue.shift();
    if (!next) throw new Error("mock fetch: no more responses queued");
    const status = next.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => next.body, text: async () => JSON.stringify(next.body) };
  };
  return { fetch, calls };
}

export const TEST_KEY = "sk-test-0123456789abcdefNOTREAL";
/** Options that use a fixed test key from a fake environment and never touch the Keychain. */
export function keyed(fetch: FetchLike) {
  return { fetch, key: { env: { OPENAI_API_KEY: TEST_KEY }, keychain: async () => null } };
}
