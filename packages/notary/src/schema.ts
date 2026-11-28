/**
 * Wire schemas for OpenAI strict structured outputs, generated from the engine's
 * own CONTRACT_DRAFT_SCHEMA (packages/engine/src/modules/contracts/schema.ts) so
 * they cannot drift from the DSL (NOTARY.md §4.1).
 *
 * The engine schema is draft 2020-12 written for the engine's validator. Strict
 * mode accepts a subset (developers.openai.com/api/docs/guides/structured-outputs,
 * "Supported schemas"), so the transform:
 *   - oneOf            → anyOf (the variants are disjoint by their `kind`)
 *   - { const: "x" }   → { type: "string", enum: ["x"] }
 *   - drops $schema, $id, title, minLength, maxLength, uniqueItems (not in the subset)
 *   - keeps pattern, minimum, maximum, minItems, maxItems (in the subset)
 *   - hoists the contract's $defs to the root and refers to the contract as #/$defs/contract
 *
 * Strict guarantees shape. The engine still checks every range and every rule
 * (draftShapeIssues, draftIssues), so a dropped keyword is never a dropped check.
 */
import { CONTRACT_DRAFT_SCHEMA } from "@lien/engine/src/modules/contracts/schema";

export type JsonSchema = { [k: string]: unknown };

const DROP = new Set(["$schema", "$id", "title", "minLength", "maxLength", "uniqueItems"]);
/** Keywords strict mode does not accept at all (the lint fails if any survives). */
export const BANNED_KEYWORDS = ["oneOf", "allOf", "not", "if", "then", "else", "dependentRequired", "dependentSchemas", "const", "minLength", "maxLength", "uniqueItems", "$schema", "$id"];

function transform(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(transform);
  if (!node || typeof node !== "object") return node;
  const src = node as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) {
    if (DROP.has(k)) continue;
    if (k === "const") {
      out["type"] = typeof v === "number" ? (Number.isInteger(v) ? "integer" : "number") : typeof v === "boolean" ? "boolean" : "string";
      out["enum"] = [v];
      continue;
    }
    if (k === "oneOf") {
      out["anyOf"] = transform(v);
      continue;
    }
    if (k === "$ref" && typeof v === "string") {
      out["$ref"] = v;
      continue;
    }
    // Property names under `properties` / `$defs` are data, not keywords: recurse into each value only.
    if ((k === "properties" || k === "$defs") && v && typeof v === "object") {
      const m: Record<string, unknown> = {};
      for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) m[pk] = transform(pv);
      out[k] = m;
      continue;
    }
    out[k] = transform(v);
  }
  return out;
}

/** The contract body (no $defs) and its $defs, in strict form. */
function strictContract(): { contract: JsonSchema; defs: Record<string, JsonSchema> } {
  const t = transform(CONTRACT_DRAFT_SCHEMA) as JsonSchema;
  const defs = (t["$defs"] ?? {}) as Record<string, JsonSchema>;
  const contract: JsonSchema = { ...t };
  delete contract["$defs"];
  return { contract, defs };
}

function stringList(description: string): JsonSchema {
  return { type: "array", items: { type: "string" }, description };
}

/** Output of the Drafter call: the engine's ContractDraft plus what the drafter assumed or could not express. */
export function draftOutputSchema(): JsonSchema {
  const { contract, defs } = strictContract();
  return {
    type: "object",
    properties: {
      outcome: {
        type: "string",
        enum: ["drafted", "needs_clarification", "inexpressible"],
        description: "drafted: contract holds the whole deal. needs_clarification: a price, party, asset or term is missing. inexpressible: the contract language cannot hold the deal.",
      },
      contract: { anyOf: [{ $ref: "#/$defs/contract" }, { type: "null" }] },
      assumptions: stringList("Each term you filled in that the player did not state, in plain words."),
      questions: stringList("At most 3 short questions for the player, only when outcome is needs_clarification."),
      unsupported: stringList("Parts of the request the contract language cannot express, or that are not a deal at all."),
    },
    required: ["outcome", "contract", "assumptions", "questions", "unsupported"],
    additionalProperties: false,
    $defs: { ...defs, contract },
  };
}

/** Finding codes for counsel's opinion: each names a fact about the terms, never a judgement of the deal. */
export const FINDING_CODES = [
  "no_expiry",
  "unbounded",
  "no_end_date",
  "no_penalty",
  "unsecured",
  "missing_collateral",
  "under_collateralised",
  "unenforceable_handshake",
  "ambiguous",
  "gift_tax",
  "cash_at_signing",
  "timing",
  "loophole",
  "words_vs_terms",
  "other",
] as const;
export type FindingCode = (typeof FINDING_CODES)[number];

/** Output of the Counsel call: facts about the contract's terms. No verdict field by design. */
export function counselOutputSchema(): JsonSchema {
  return {
    type: "object",
    properties: {
      summary: { type: "string", description: "One sentence, at most 30 words, stating what the contract does. No judgement of the deal." },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            clause: { anyOf: [{ type: "string" }, { type: "null" }], description: "Clause id, or null for the whole instrument." },
            code: { type: "string", enum: [...FINDING_CODES] },
            text: { type: "string", description: "One factual note, at most 30 words, florins as ƒ. States what the terms do or leave out; never whether to sign." },
          },
          required: ["clause", "code", "text"],
          additionalProperties: false,
        },
      },
    },
    required: ["summary", "findings"],
    additionalProperties: false,
  };
}

// ------------------------------------------------------------------ Lint

/**
 * The strict-mode rules from the OpenAI guide, checked locally: the root is an
 * object (not anyOf); every object sets additionalProperties: false and lists every
 * property in required; no banned keyword survives; every $ref resolves; at most
 * 1000 enum values and 5000 object properties in all.
 */
export function lintStrictSchema(root: JsonSchema): string[] {
  const out: string[] = [];
  if (root["type"] !== "object" || "anyOf" in root) out.push("root must be a plain object schema");
  const defs = (root["$defs"] ?? {}) as Record<string, unknown>;
  let enumValues = 0;
  let props = 0;
  const walk = (n: unknown, path: string): void => {
    if (Array.isArray(n)) return n.forEach((x, i) => walk(x, `${path}[${i}]`));
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    for (const k of BANNED_KEYWORDS) if (k in o) out.push(`${path}: banned keyword ${k}`);
    if (Array.isArray(o["enum"])) enumValues += (o["enum"] as unknown[]).length;
    if (o["type"] === "object") {
      if (o["additionalProperties"] !== false) out.push(`${path}: additionalProperties must be false`);
      const p = (o["properties"] ?? {}) as Record<string, unknown>;
      const req = (o["required"] ?? []) as string[];
      props += Object.keys(p).length;
      for (const k of Object.keys(p)) if (!req.includes(k)) out.push(`${path}: ${k} is not required`);
      for (const k of req) if (!(k in p)) out.push(`${path}: required ${k} has no property`);
    }
    if (typeof o["$ref"] === "string") {
      const ref = o["$ref"] as string;
      const m = /^#\/\$defs\/(.+)$/.exec(ref);
      if (ref !== "#" && (!m || !(m[1]! in defs))) out.push(`${path}: $ref ${ref} does not resolve`);
    }
    for (const [k, v] of Object.entries(o)) {
      if (k === "properties" || k === "$defs") {
        for (const [pk, pv] of Object.entries(v as Record<string, unknown>)) walk(pv, `${path}.${k}.${pk}`);
      } else if (typeof v === "object") walk(v, `${path}.${k}`);
    }
  };
  walk(root, "#");
  if (enumValues > 1000) out.push(`too many enum values (${enumValues} > 1000)`);
  if (props > 5000) out.push(`too many object properties (${props} > 5000)`);
  return out;
}
