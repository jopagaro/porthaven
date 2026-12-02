/**
 * The server-side entry point. packages/server is expected to wire it like this
 * (not wired yet; see README "Wiring into packages/server"):
 *
 *   import { createNotary } from "@lien/notary";
 *   const notary = createNotary();                       // once, at start-up
 *
 *   // on a client message { type: "notary/draft", requestId, text, counterparties }
 *   const view = { state: room.state, seat };            // the authoritative state; seat = the sender
 *   const result = await notary.draft({ text, proposer: seat, parties: counterparties ?? [], view });
 *   send(seat, notaryDraftedMessage(requestId, result)); // only to the requesting seat
 *
 *   // on { type: "notary/review", requestId, draft, originalText }
 *   const opinion = await notary.counsel(draft, { state: room.state, seat }, { originalText });
 *   send(seat, notaryOpinionMessage(requestId, opinion));
 *
 * Nothing here dispatches an engine action. A drafted contract reaches the game only
 * when the player (or an AI seat) sends `contracts/propose` themselves, and the
 * reducer validates it again then.
 */
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import { resolveOptions, type NotaryOptions } from "./config";
import { counselOpinion, type CounselExtras, type CounselResult } from "./counsel";
import type { NotaryView } from "./digest";
import { draftFromWords, type DraftRequest, type DraftResult } from "./draft";
import { createHash } from "node:crypto";
import { resolveApiKey } from "./key";
import { OPENAI_RESPONSES_URL } from "./openai";

/** How long a key check is trusted: a working key for 10 minutes, a refused or unreachable one for 1. */
const KEY_OK_MS = 10 * 60_000;
const KEY_BAD_MS = 60_000;
const MODELS_URL = OPENAI_RESPONSES_URL.replace(/\/responses$/, "/models");

type GetLike = (url: string, init: { method: string; headers: Record<string, string>; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number }>;

/** Whether OpenAI accepts the key: GET /v1/models (no charge). Any error or refusal is false. */
async function keyWorks(key: string, fetchImpl: unknown): Promise<boolean> {
  const get = (fetchImpl ?? globalThis.fetch) as unknown as GetLike;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 6_000);
  try {
    const r = await get(MODELS_URL, { method: "GET", headers: { authorization: `Bearer ${key}` }, signal: ac.signal });
    return r.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export interface NotaryStatus {
  /** "byok" when the key came from the Mac Keychain, "hosted" from the environment, "off" when none. */
  mode: "hosted" | "byok" | "off";
  model: string;
}

export interface Notary {
  draft(req: DraftRequest): Promise<DraftResult>;
  counsel(draft: ContractDraft, view: NotaryView, extras?: CounselExtras): Promise<CounselResult>;
  /** Looks the key up (never returns it) to tell the client whether the Notary desk is open. */
  status(): Promise<NotaryStatus>;
}

export function createNotary(options: NotaryOptions = {}): Notary {
  // the last key check, by a hash of the key (the key itself is never kept)
  let checked: { fp: string; ok: boolean; at: number } | null = null;
  return {
    draft: (req) => draftFromWords(req, options),
    counsel: (draft, view, extras) => counselOpinion(draft, view, options, extras ?? {}),
    async status() {
      const o = resolveOptions(options);
      const k = await resolveApiKey(o.key);
      if (k === null) return { mode: "off", model: o.model };
      const mode = k.source === "keychain" ? "byok" : "hosted";
      if (options.verifyKey === false || o.url || (o.fetch && options.verifyKey !== true)) return { mode, model: o.model };
      const fp = createHash("sha256").update(k.key).digest("hex");
      const now = Date.now();
      if (!checked || checked.fp !== fp || now - checked.at > (checked.ok ? KEY_OK_MS : KEY_BAD_MS)) checked = { fp, ok: await keyWorks(k.key, options.verifyFetch ?? o.fetch), at: now };
      return { mode: checked.ok ? mode : "off", model: o.model };
    },
  };
}

/** The `notary/drafted` server → client message (NOTARY.md §2.3). Token counts stay on the server. */
export function notaryDraftedMessage(requestId: string, r: DraftResult) {
  return {
    type: "notary/drafted" as const,
    requestId,
    outcome: r.status,
    draft: r.draft,
    problems: r.problems,
    assumptions: r.assumptions,
    questions: r.questions,
    unsupported: r.unsupported,
    atSigning: r.atSigning,
    engineReview: r.engineReview,
    notes: r.notes,
    source: "notary" as const,
  };
}

/** The `notary/opinion` server → client message. */
export function notaryOpinionMessage(requestId: string, r: CounselResult) {
  return {
    type: "notary/opinion" as const,
    requestId,
    status: r.status,
    summary: r.summary,
    findings: r.findings,
    engine: r.engine,
    problems: r.problems,
    source: "counsel" as const,
  };
}
