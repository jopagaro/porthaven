/**
 * A minimal OpenAI Responses API client for strict structured outputs (no SDK).
 *
 * POST https://api.openai.com/v1/responses with
 *   text.format = { type: "json_schema", name, schema, strict: true }
 * per developers.openai.com/api/docs/guides/structured-outputs. `store: false`:
 * nothing is kept on OpenAI's side for later retrieval, so a repair turn re-sends the
 * conversation instead of using previous_response_id.
 *
 * The key is passed in per call, sent only in the Authorization header, and
 * scrubbed from every error string this module produces.
 */
import { redactSecrets } from "./key";

export const OPENAI_RESPONSES_URL = "https://api.openai.com/v1/responses";

export type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  text(): Promise<string>;
}>;

export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high" | "xhigh";

export interface InputMessage {
  role: "user" | "assistant" | "developer";
  content: string;
}

export interface Usage {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export const ZERO_USAGE: Usage = { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, reasoningTokens: 0 };

export function addUsage(a: Usage, b: Usage): Usage {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    cachedInputTokens: a.cachedInputTokens + b.cachedInputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    reasoningTokens: a.reasoningTokens + b.reasoningTokens,
  };
}

export interface StructuredCall {
  apiKey: string;
  model: string;
  instructions: string;
  input: InputMessage[];
  schemaName: string;
  schema: Record<string, unknown>;
  maxOutputTokens: number;
  reasoningEffort: ReasoningEffort | null;
  timeoutMs: number;
  fetch?: FetchLike;
  signal?: AbortSignal;
  url?: string;
}

export type StructuredResult =
  | { ok: true; value: unknown; raw: string; model: string | null; usage: Usage }
  | { ok: false; reason: "http" | "refusal" | "incomplete" | "unparseable" | "timeout" | "network"; message: string; status: number | null; usage: Usage };

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

export function readUsage(body: unknown): Usage {
  const u = obj(obj(body)["usage"]);
  return {
    inputTokens: num(u["input_tokens"]),
    cachedInputTokens: num(obj(u["input_tokens_details"])["cached_tokens"]),
    outputTokens: num(u["output_tokens"]),
    reasoningTokens: num(obj(u["output_tokens_details"])["reasoning_tokens"]),
  };
}

/** The assistant message's text, or its refusal. Reasoning items and others are skipped by type. */
export function readOutput(body: unknown): { text: string | null; refusal: string | null } {
  const out = obj(body)["output"];
  let text: string | null = null;
  let refusal: string | null = null;
  if (Array.isArray(out))
    for (const item of out) {
      const it = obj(item);
      if (it["type"] !== "message") continue;
      const content = it["content"];
      if (!Array.isArray(content)) continue;
      for (const c of content) {
        const cc = obj(c);
        if (cc["type"] === "output_text" && typeof cc["text"] === "string") text = (text ?? "") + cc["text"];
        if (cc["type"] === "refusal" && typeof cc["refusal"] === "string") refusal = cc["refusal"];
      }
    }
  return { text, refusal };
}

export async function callStructured(call: StructuredCall): Promise<StructuredResult> {
  const doFetch: FetchLike = call.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const timeout = AbortSignal.timeout(call.timeoutMs);
  const signal = call.signal ? AbortSignal.any([call.signal, timeout]) : timeout;
  const body: Record<string, unknown> = {
    model: call.model,
    instructions: call.instructions,
    input: call.input.map((m) => ({ role: m.role, content: m.content })),
    text: { format: { type: "json_schema", name: call.schemaName, schema: call.schema, strict: true } },
    max_output_tokens: call.maxOutputTokens,
    store: false,
  };
  if (call.reasoningEffort) body["reasoning"] = { effort: call.reasoningEffort };

  let res: Awaited<ReturnType<FetchLike>>;
  try {
    res = await doFetch(call.url ?? OPENAI_RESPONSES_URL, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${call.apiKey}` },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    const timedOut = timeout.aborted;
    const msg = e instanceof Error ? e.message : String(e);
    return { ok: false, reason: timedOut ? "timeout" : "network", message: redactSecrets(timedOut ? `no answer within ${call.timeoutMs} ms` : msg, call.apiKey), status: null, usage: ZERO_USAGE };
  }

  if (!res.ok) {
    let detail = "";
    try {
      const j = obj(await res.json());
      const err = obj(j["error"]);
      detail = [err["type"], err["code"], err["param"], err["message"]].filter((x) => typeof x === "string" && x).join(" · ");
    } catch {
      detail = "";
    }
    return { ok: false, reason: "http", message: redactSecrets(`OpenAI returned HTTP ${res.status}${detail ? `: ${detail}` : ""}`, call.apiKey), status: res.status, usage: ZERO_USAGE };
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    return { ok: false, reason: "unparseable", message: "the response was not JSON", status: res.status, usage: ZERO_USAGE };
  }
  const usage = readUsage(json);
  const top = obj(json);
  if (top["status"] === "incomplete") {
    const why = obj(top["incomplete_details"])["reason"];
    return { ok: false, reason: "incomplete", message: `the response is incomplete (${typeof why === "string" ? why : "unknown reason"})`, status: res.status, usage };
  }
  const { text, refusal } = readOutput(json);
  if (refusal !== null) return { ok: false, reason: "refusal", message: redactSecrets(refusal.slice(0, 300), call.apiKey), status: res.status, usage };
  if (text === null) return { ok: false, reason: "unparseable", message: "the response has no output text", status: res.status, usage };
  try {
    return { ok: true, value: JSON.parse(text), raw: text, model: typeof top["model"] === "string" ? (top["model"] as string) : null, usage };
  } catch {
    return { ok: false, reason: "unparseable", message: "the output text is not JSON", status: res.status, usage };
  }
}
