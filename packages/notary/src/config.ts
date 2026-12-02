/**
 * Notary settings. Everything has a default; the server overrides per deployment.
 */
import type { FetchLike, ReasoningEffort } from "./openai";
import type { KeyOptions } from "./key";

/**
 * GPT-6.2 Astra: the model the OpenAI docs recommend starting with, and the model
 * every example in the structured-outputs guide uses (checked 2026-11-27).
 * `gpt-6.2-sol` is the cheaper middle option; override with NOTARY_OPENAI_MODEL.
 */
export const DEFAULT_MODEL = "gpt-6.2-astra";

export interface NotaryOptions {
  /** OpenAI model id. Default: env NOTARY_OPENAI_MODEL, else DEFAULT_MODEL. */
  model?: string;
  /** reasoning.effort sent with each call, or null to omit it. Default "low". */
  reasoningEffort?: ReasoningEffort | null;
  /** Per-call timeout in ms. Default 45 s. */
  timeoutMs?: number;
  /** max_output_tokens per call (reasoning tokens count against it). Default 8000. */
  maxOutputTokens?: number;
  /** Injected for tests; defaults to globalThis.fetch. */
  fetch?: FetchLike;
  /** Where the key comes from (env override, Keychain reader); injectable for tests. */
  key?: KeyOptions;
  /** Override the endpoint (tests, proxies). */
  url?: string;
  /**
   * Whether status() checks the key with OpenAI (GET /v1/models, which costs nothing) before it calls
   * the desk open. Default true; a refused or unreachable key reports "off", so the typewriter is not
   * offered. Skipped when `url` is overridden, and when `fetch` is injected unless this is true.
   */
  verifyKey?: boolean;
  /** Injected for tests: the GET used by the key check (defaults to `fetch`, then globalThis.fetch). */
  verifyFetch?: unknown;
  signal?: AbortSignal;
}

export interface ResolvedOptions {
  model: string;
  reasoningEffort: ReasoningEffort | null;
  timeoutMs: number;
  maxOutputTokens: number;
  fetch: FetchLike | undefined;
  key: KeyOptions;
  url: string | undefined;
  signal: AbortSignal | undefined;
}

export function resolveOptions(o: NotaryOptions = {}): ResolvedOptions {
  const env = o.key?.env ?? process.env;
  return {
    model: o.model ?? env["NOTARY_OPENAI_MODEL"] ?? DEFAULT_MODEL,
    reasoningEffort: o.reasoningEffort === undefined ? "low" : o.reasoningEffort,
    timeoutMs: o.timeoutMs ?? 45_000,
    maxOutputTokens: o.maxOutputTokens ?? 8_000,
    fetch: o.fetch,
    key: o.key ?? {},
    url: o.url,
    signal: o.signal,
  };
}

export const NOT_CONFIGURED =
  'Notary not configured: no OpenAI API key found. Set OPENAI_API_KEY, or on the Mac run: security add-generic-password -a "$USER" -s "lien-ledger-openai" -w';
