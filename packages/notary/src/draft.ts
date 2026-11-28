/**
 * The Drafter: plain words → one ContractDraft the engine accepts, or problems.
 *
 * Pipeline (NOTARY.md §8.1, adapted to OpenAI structured outputs):
 *   1. check the request (length, the view is the proposer's)
 *   2. resolve the key (env, then Keychain); none → "not_configured"
 *   3. one Responses API call with a strict JSON schema generated from the engine's
 *   4. the engine's own validators: draftShapeIssues, then draftIssues(…, atSigning=false),
 *      plus the Notary's party policy (no party the player did not name)
 *   5. on issues, send them back once for a repair; on a second failure, no draft
 *   6. on success, the non-blocking extras: issues that would block signing now,
 *      the engine's reviewDraft warnings, and a numbers audit of the player's figures
 *
 * The result never carries a draft the engine would refuse at proposal.
 */
import type { GameState, SeatId } from "@lien/engine";
import { SEAT_IDS } from "@lien/engine";
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import { draftIssues, draftShapeIssues, reviewDraft } from "@lien/engine/src/modules/contracts/validate";
import { NOT_CONFIGURED, resolveOptions, type NotaryOptions } from "./config";
import { buildDigest, encodeData, type NotaryView } from "./digest";
import { resolveApiKey } from "./key";
import { addUsage, callStructured, ZERO_USAGE, type InputMessage, type Usage } from "./openai";
import { DRAFTER_INSTRUCTIONS } from "./prompts";
import { draftOutputSchema } from "./schema";

export const MAX_DEAL_TEXT = 1_200;

export interface DraftRequest {
  /** The player's words (at most 1,200 characters). */
  text: string;
  /** The requesting seat. Always a party; must be the seat the view serves. */
  proposer: SeatId;
  /** Counterparties picked on the deal sheet (may be empty; the proposer may be included). */
  parties: SeatId[];
  view: NotaryView;
}

export type DraftStatus = "drafted" | "needs_clarification" | "inexpressible" | "rejected" | "not_configured" | "failed";

export interface DraftResult {
  status: DraftStatus;
  /** A draft that passed the engine's proposal checks, or null. Never an invalid draft. */
  draft: ContractDraft | null;
  /** Why there is no draft (or what blocks it). Empty when status is "drafted". */
  problems: string[];
  assumptions: string[];
  questions: string[];
  unsupported: string[];
  /** Engine issues that would block signing right now (cash, holdings, ownership). Not errors. */
  atSigning: string[];
  /** The engine's own warnings (reviewDraft). */
  engineReview: string[];
  /** Notary policy notes, e.g. a figure the player said that the contract does not carry. */
  notes: string[];
  /** Model calls made (0, 1 or 2). */
  calls: number;
  model: string | null;
  usage: Usage;
}

function empty(status: DraftStatus, problems: string[], model: string | null = null): DraftResult {
  return { status, draft: null, problems, assumptions: [], questions: [], unsupported: [], atSigning: [], engineReview: [], notes: [], calls: 0, model, usage: ZERO_USAGE };
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").map((s) => s.slice(0, 400)) : []);

// ------------------------------------------------------------------ Names and policy

const HONORIFICS = new Set(["mr", "mrs", "miss", "ms", "dr", "lord", "lady", "baron", "baroness", "sir", "dame", "captain", "capt", "the", "old", "young", "count", "countess", "madame", "monsieur", "you"]);

/** The words of a display name a player would use for it: "Mrs. Vell" → ["vell"], '"Lucky" Corran' → ["lucky", "corran"]. */
export function nameTokens(name: string): string[] {
  return name
    .toLowerCase()
    .split(/[^a-z0-9']+/)
    .map((w) => w.replace(/^'+|'+$/g, ""))
    .filter((w) => w.length >= 3 && !HONORIFICS.has(w));
}

/** Seats the player's words name, by display name or seat id. */
export function seatsNamedIn(text: string, state: Readonly<GameState>): SeatId[] {
  const t = text.toLowerCase();
  const out: SeatId[] = [];
  for (const s of state.seats) {
    const hit = new RegExp(`\\b${s.id}\\b`).test(t) || nameTokens(s.name).some((w) => new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}('s)?($|[^a-z0-9])`).test(t));
    if (hit) out.push(s.id);
  }
  return out;
}

function partyPolicyIssues(d: ContractDraft, req: DraftRequest): string[] {
  const allowed = new Set<SeatId>([req.proposer, ...req.parties, ...seatsNamedIn(req.text, req.view.state)]);
  const out: string[] = [];
  for (const p of d.parties) {
    if (!allowed.has(p)) {
      const name = req.view.state.seats.find((s) => s.id === p)?.name ?? p;
      out.push(`party ${p} (${name}) is not named in the player's words or on the deal sheet; remove them`);
    }
  }
  return out;
}

/** Every integer anywhere in the draft. */
function numbersIn(v: unknown, out = new Set<number>()): Set<number> {
  if (typeof v === "number") out.add(v);
  else if (Array.isArray(v)) v.forEach((x) => numbersIn(x, out));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => numbersIn(x, out));
  return out;
}

/** The numbers audit (NOTARY.md §8.1 step 6): figures the player said that appear nowhere in the draft. Non-blocking. */
export function numbersAudit(text: string, d: ContractDraft, assumptions: string[], unsupported: string[]): string[] {
  const nums = numbersIn(d);
  const prose = [...assumptions, ...unsupported].join(" ");
  const notes: string[] = [];
  const florin = /(?:ƒ|\bf)\s?(\d[\d,]*(?:\.\d{1,2})?)|(\d[\d,]*(?:\.\d{1,2})?)\s*florins?\b/gi;
  for (const m of text.matchAll(florin)) {
    const raw = (m[1] ?? m[2] ?? "").replace(/,/g, "");
    const value = Number(raw);
    if (!Number.isFinite(value) || value <= 0) continue;
    const cents = Math.round(value * 100);
    if (!nums.has(cents) && !prose.includes(raw) && !prose.includes(m[0])) notes.push(`You said ƒ${m[1] ?? m[2]}; the contract carries no sum of ƒ${m[1] ?? m[2]}.`);
  }
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s?%/g)) {
    const bp = Math.round(Number(m[1]) * 100);
    if (!nums.has(bp) && !nums.has(bp * 4) && !prose.includes(m[0])) notes.push(`You said ${m[0]}; the contract carries no ${m[0]} (${bp} basis points).`);
  }
  if (/\bhalf\b/i.test(text) && !nums.has(5000) && !/half|50%/i.test(prose)) notes.push("You said half; the contract carries no 50% (5000 basis points).");
  return notes;
}

// ------------------------------------------------------------------ Engine checks

/** The proposal-time checks: engine shape, engine semantics, then the Notary's party policy. */
export function proposalIssues(contract: unknown, req: DraftRequest): string[] {
  if (contract === null || contract === undefined) return ["the contract is null but the outcome is drafted"];
  const shape = draftShapeIssues(contract);
  if (shape.length) return shape;
  const d = contract as ContractDraft;
  let issues: string[];
  try {
    issues = draftIssues(req.view.state, d, req.proposer, false);
  } catch (e) {
    issues = [`the engine could not read the draft (${e instanceof Error ? e.message : String(e)})`];
  }
  return [...issues, ...partyPolicyIssues(d, req)];
}

function signingIssues(d: ContractDraft, req: DraftRequest): string[] {
  try {
    return draftIssues(req.view.state, d, req.proposer, true);
  } catch {
    return [];
  }
}

function engineWarnings(d: ContractDraft, state: Readonly<GameState>): string[] {
  try {
    return reviewDraft(state, d);
  } catch {
    return [];
  }
}

// ------------------------------------------------------------------ The call

function envelope(req: DraftRequest): string {
  const digest = buildDigest(req.view);
  const sheet = { counterparties: req.parties.filter((p) => p !== req.proposer) };
  return [
    `<notary_request role="drafter" v="1">`,
    `<digest>${encodeData(digest)}</digest>`,
    `<player_text>${encodeData(req.text)}</player_text>`,
    `<deal_sheet>${encodeData(sheet)}</deal_sheet>`,
    `</notary_request>`,
  ].join("\n");
}

function requestProblems(req: DraftRequest): string[] {
  const out: string[] = [];
  if (typeof req.text !== "string" || !req.text.trim()) out.push("the request is empty");
  else if (req.text.length > MAX_DEAL_TEXT) out.push(`the request is longer than ${MAX_DEAL_TEXT} characters`);
  if (req.view.seat !== req.proposer) out.push("the view does not belong to the proposer");
  const seated = new Set(req.view.state.seats.map((s) => s.id));
  if (!seated.has(req.proposer)) out.push(`${req.proposer} is not seated in this game`);
  for (const p of req.parties) if (!(SEAT_IDS as readonly string[]).includes(p) || !seated.has(p)) out.push(`deal-sheet party ${p} is not seated in this game`);
  return out;
}

export async function draftFromWords(req: DraftRequest, options: NotaryOptions = {}): Promise<DraftResult> {
  const o = resolveOptions(options);
  const pre = requestProblems(req);
  if (pre.length) return empty("rejected", pre);

  const key = await resolveApiKey(o.key);
  if (!key) return empty("not_configured", [NOT_CONFIGURED]);

  const schema = draftOutputSchema();
  const input: InputMessage[] = [{ role: "user", content: envelope(req) }];
  let usage = ZERO_USAGE;
  let calls = 0;
  let model: string | null = null;
  let lastIssues: string[] = [];

  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await callStructured({
      apiKey: key.key,
      model: o.model,
      instructions: DRAFTER_INSTRUCTIONS,
      input,
      schemaName: "draft_contract",
      schema,
      maxOutputTokens: o.maxOutputTokens,
      reasoningEffort: o.reasoningEffort,
      timeoutMs: o.timeoutMs,
      ...(o.fetch ? { fetch: o.fetch } : {}),
      ...(o.url ? { url: o.url } : {}),
      ...(o.signal ? { signal: o.signal } : {}),
    });
    calls += 1;
    usage = addUsage(usage, r.usage);
    if (!r.ok) {
      const res = empty("failed", [`the Notary could not answer (${r.reason}): ${r.message}`], o.model);
      return { ...res, calls, usage };
    }
    model = r.model ?? o.model;
    const out = (r.value && typeof r.value === "object" ? r.value : {}) as Record<string, unknown>;
    const outcome = out["outcome"];
    const assumptions = strs(out["assumptions"]);
    const questions = strs(out["questions"]).slice(0, 3);
    const unsupported = strs(out["unsupported"]);
    const base = { assumptions, questions, unsupported, atSigning: [] as string[], engineReview: [] as string[], notes: [] as string[], calls, model, usage };

    if (outcome === "needs_clarification" || outcome === "inexpressible") {
      // A partial draft is kept only if the engine accepts it; it is never repaired.
      const partial = out["contract"] ?? null;
      const ok = partial !== null && proposalIssues(partial, req).length === 0;
      const problems = outcome === "inexpressible" ? (unsupported.length ? unsupported : ["the contract language cannot hold this deal"]) : questions.length ? questions : ["the Notary needs more detail"];
      return { ...base, status: outcome, draft: ok ? (partial as ContractDraft) : null, problems };
    }
    if (outcome !== "drafted") {
      lastIssues = ["outcome must be drafted, needs_clarification or inexpressible"];
    } else {
      lastIssues = proposalIssues(out["contract"], req);
      if (lastIssues.length === 0) {
        const d = out["contract"] as ContractDraft;
        return {
          ...base,
          status: "drafted",
          draft: d,
          problems: [],
          atSigning: signingIssues(d, req),
          engineReview: engineWarnings(d, req.view.state),
          notes: numbersAudit(req.text, d, assumptions, unsupported),
        };
      }
    }
    if (attempt === 0) {
      // The one repair turn: the model's own answer, then the engine's words.
      input.push({ role: "assistant", content: r.raw });
      input.push({ role: "user", content: `<engine_issues>${encodeData(lastIssues)}</engine_issues>\nThe Bureau's engine refused that contract for the reasons above. Correct the contract and answer again with the whole object.` });
    }
  }
  return { ...empty("rejected", lastIssues.map((x) => `engine: ${x}`), model), calls, usage };
}
