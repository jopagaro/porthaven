/**
 * Counsel's opinion: plain-language facts about a contract's terms (loopholes,
 * missing collateral, promises with no end, handshake terms the engine will not
 * enforce). Facts about the words, never advice on whether the deal is good.
 *
 * The schema has no verdict field, and a local filter drops any finding that
 * reads as advice or a forecast, so the screen can show it as-is.
 */
import type { ContractDraft } from "@lien/engine/src/modules/contracts/dsl";
import { draftShapeIssues, reviewDraft } from "@lien/engine/src/modules/contracts/validate";
import { NOT_CONFIGURED, resolveOptions, type NotaryOptions } from "./config";
import { buildDigest, encodeData, type NotaryView } from "./digest";
import { resolveApiKey } from "./key";
import { callStructured, ZERO_USAGE, type Usage } from "./openai";
import { COUNSEL_INSTRUCTIONS } from "./prompts";
import { counselOutputSchema, FINDING_CODES, type FindingCode } from "./schema";

export interface CounselFinding {
  /** Clause id, or null for the whole instrument. */
  clause: string | null;
  code: FindingCode;
  text: string;
}

export type CounselStatus = "opinion" | "rejected" | "not_configured" | "failed";

export interface CounselResult {
  status: CounselStatus;
  summary: string;
  findings: CounselFinding[];
  /** The engine's own deterministic warnings (reviewDraft), shown before counsel's findings. */
  engine: string[];
  /** Findings removed by the no-advice filter or as repeats of engine notes. */
  dropped: number;
  problems: string[];
  model: string | null;
  usage: Usage;
}

export interface CounselExtras {
  /** The reader's own words for the deal, when known (data only). */
  originalText?: string | null;
}

/** Words that make a note advice, a ranking or a forecast rather than a fact about the terms. */
const ADVICE =
  /\b(you should|should (not )?sign|we recommend|i recommend|recommend(ed|s)?|advis(e|able|ed)|do not sign|don't sign|refuse to sign|decline (it|this|the)|walk away|good deal|bad deal|fair deal|unfair|a bargain|worth (it|signing|the risk)|(un)?favou?rable|likely to|will probably|probably|expect (the|prices|him|her|them)|safe to sign|too risky|risky)\b/i;

export function isAdvice(text: string): boolean {
  return ADVICE.test(text);
}

function deterministicSummary(d: ContractDraft): string {
  const kinds = [...new Set(d.clauses.map((c) => c.action.kind.replace(/_/g, " ")))].join(", ");
  return `${d.registered ? "A registered" : "A handshake"} contract between ${d.parties.join(", ")}: ${d.clauses.length} clause${d.clauses.length === 1 ? "" : "s"} (${kinds}), ${d.expiryQuarter === null ? "with no expiry" : `lapsing at the close of Q${d.expiryQuarter}`}.`;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9ƒ]+/g, " ").trim();

export function sanitizeFindings(raw: unknown, d: ContractDraft, engine: string[]): { findings: CounselFinding[]; dropped: number } {
  const ids = new Set(d.clauses.map((c) => c.id));
  const engineN = engine.map(norm);
  const out: CounselFinding[] = [];
  let dropped = 0;
  const list = Array.isArray(raw) ? raw : [];
  for (const f of list.slice(0, 24)) {
    const o = (f && typeof f === "object" ? f : {}) as Record<string, unknown>;
    const text = typeof o["text"] === "string" ? o["text"].trim().slice(0, 300) : "";
    const code = (FINDING_CODES as readonly string[]).includes(o["code"] as string) ? (o["code"] as FindingCode) : "other";
    const clause = typeof o["clause"] === "string" && ids.has(o["clause"]) ? o["clause"] : null;
    if (!text || isAdvice(text) || engineN.includes(norm(text)) || out.some((x) => norm(x.text) === norm(text))) {
      dropped += 1;
      continue;
    }
    out.push({ clause, code, text });
  }
  return { findings: out, dropped };
}

export async function counselOpinion(draft: ContractDraft, view: NotaryView, options: NotaryOptions = {}, extras: CounselExtras = {}): Promise<CounselResult> {
  const o = resolveOptions(options);
  const blank = (status: CounselStatus, problems: string[], engine: string[] = []): CounselResult => ({ status, summary: "", findings: [], engine, dropped: 0, problems, model: null, usage: ZERO_USAGE });

  const shape = draftShapeIssues(draft);
  if (shape.length) return blank("rejected", shape.map((x) => `engine: ${x}`));
  let engine: string[] = [];
  try {
    engine = reviewDraft(view.state, draft);
  } catch {
    engine = [];
  }

  const key = await resolveApiKey(o.key);
  if (!key) return blank("not_configured", [NOT_CONFIGURED], engine);

  const text = extras.originalText ?? null;
  const env = [
    `<notary_request role="counsel" v="1">`,
    `<digest>${encodeData(buildDigest(view))}</digest>`,
    `<contract>${encodeData(draft)}</contract>`,
    `<engine_review>${encodeData(engine)}</engine_review>`,
    `<player_text>${encodeData(text)}</player_text>`,
    `</notary_request>`,
  ].join("\n");

  const r = await callStructured({
    apiKey: key.key,
    model: o.model,
    instructions: COUNSEL_INSTRUCTIONS,
    input: [{ role: "user", content: env }],
    schemaName: "counsel_opinion",
    schema: counselOutputSchema(),
    maxOutputTokens: o.maxOutputTokens,
    reasoningEffort: o.reasoningEffort,
    timeoutMs: o.timeoutMs,
    ...(o.fetch ? { fetch: o.fetch } : {}),
    ...(o.url ? { url: o.url } : {}),
    ...(o.signal ? { signal: o.signal } : {}),
  });
  if (!r.ok) return { ...blank("failed", [`counsel could not answer (${r.reason}): ${r.message}`], engine), usage: r.usage, model: o.model };

  const out = (r.value && typeof r.value === "object" ? r.value : {}) as Record<string, unknown>;
  const { findings, dropped } = sanitizeFindings(out["findings"], draft, engine);
  const s = typeof out["summary"] === "string" ? out["summary"].trim().slice(0, 300) : "";
  const summary = s && !isAdvice(s) ? s : deterministicSummary(draft);
  return { status: "opinion", summary, findings, engine, dropped, problems: [], model: r.model ?? o.model, usage: r.usage };
}
