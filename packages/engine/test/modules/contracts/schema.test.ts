import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { CONTRACT_DRAFT_SCHEMA, JUDGE_RULING_SCHEMA, draftShapeIssues, reviewDraft } from "../../../src/modules/contracts";
import { arbDraft } from "./arb";
import { clause, draft, fresh } from "./helpers";

/** A small JSON Schema validator (the subset the DSL schema uses). */
type S = Record<string, unknown>;
const ROOTS: Record<string, S> = {
  [CONTRACT_DRAFT_SCHEMA.$id]: CONTRACT_DRAFT_SCHEMA as unknown as S,
  [JUDGE_RULING_SCHEMA.$id]: JUDGE_RULING_SCHEMA as unknown as S,
};
function resolve(ref: string, root: S): { schema: S; root: S } {
  const [base, frag] = ref.split("#");
  const r = base ? ROOTS[base]! : root;
  let cur: unknown = r;
  for (const k of (frag ?? "").split("/").filter(Boolean)) cur = (cur as S)[k];
  return { schema: cur as S, root: r };
}
function valid(v: unknown, s: S, root: S): boolean {
  if (s["$ref"]) {
    const r = resolve(s["$ref"] as string, root);
    return valid(v, r.schema, r.root);
  }
  if (s["oneOf"]) return (s["oneOf"] as S[]).filter((x) => valid(v, x, root)).length === 1;
  if ("const" in s && v !== s["const"]) return false;
  if (s["enum"] && !(s["enum"] as unknown[]).includes(v)) return false;
  const t = s["type"];
  if (t === "null" && v !== null) return false;
  if (t === "boolean" && typeof v !== "boolean") return false;
  if (t === "integer" && !(typeof v === "number" && Number.isInteger(v))) return false;
  if (t === "string" && typeof v !== "string") return false;
  if (t === "array" && !Array.isArray(v)) return false;
  if (t === "object" && !(v && typeof v === "object" && !Array.isArray(v))) return false;
  if (typeof v === "number") {
    if (typeof s["minimum"] === "number" && v < (s["minimum"] as number)) return false;
    if (typeof s["maximum"] === "number" && v > (s["maximum"] as number)) return false;
  }
  if (typeof v === "string") {
    if (typeof s["minLength"] === "number" && v.length < (s["minLength"] as number)) return false;
    if (typeof s["maxLength"] === "number" && v.length > (s["maxLength"] as number)) return false;
    if (s["pattern"] && !new RegExp(s["pattern"] as string).test(v)) return false;
  }
  if (Array.isArray(v)) {
    if (typeof s["minItems"] === "number" && v.length < (s["minItems"] as number)) return false;
    if (typeof s["maxItems"] === "number" && v.length > (s["maxItems"] as number)) return false;
    if (s["uniqueItems"] && new Set(v.map((x) => JSON.stringify(x))).size !== v.length) return false;
    if (s["items"] && !v.every((x) => valid(x, s["items"] as S, root))) return false;
  }
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as S;
    const props = (s["properties"] ?? {}) as Record<string, S>;
    for (const k of (s["required"] ?? []) as string[]) if (!(k in o)) return false;
    if (s["additionalProperties"] === false) for (const k of Object.keys(o)) if (!(k in props)) return false;
    for (const k of Object.keys(props)) if (k in o && !valid(o[k], props[k]!, root)) return false;
  }
  return true;
}
const schemaOk = (v: unknown) => valid(v, CONTRACT_DRAFT_SCHEMA as unknown as S, CONTRACT_DRAFT_SCHEMA as unknown as S);

const SEATS = ["s0", "s1", "s2", "s3"] as const;

describe("the JSON Schema matches the runtime shape validator", () => {
  it("every generated draft passes both", () => {
    fc.assert(
      fc.property(arbDraft([...SEATS]), (d) => {
        expect(draftShapeIssues(d)).toEqual([]);
        expect(schemaOk(d)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it("random corruption: whatever the schema rejects, the validator rejects", () => {
    const corrupt = fc.tuple(arbDraft([...SEATS]), fc.nat(), fc.constantFrom<unknown>(null, -1, 1.5, "x", true, [], {}, 1e20, "s9"));
    fc.assert(
      fc.property(corrupt, ([d, pick, junk]) => {
        // Replace one random leaf.
        const paths: Array<Array<string | number>> = [];
        const walk = (v: unknown, p: Array<string | number>) => {
          if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, [...p, Array.isArray(v) ? Number(k) : k]);
          else paths.push(p);
        };
        walk(d, []);
        const path = paths[pick % paths.length]!;
        const c = JSON.parse(JSON.stringify(d));
        let cur = c;
        for (const k of path.slice(0, -1)) cur = cur[k];
        cur[path[path.length - 1]!] = junk;
        if (!schemaOk(c)) expect(draftShapeIssues(c).length).toBeGreaterThan(0);
        if (draftShapeIssues(c).length === 0) expect(schemaOk(c)).toBe(true);
      }),
      { numRuns: 500 },
    );
  });

  it("rejects extra keys, missing keys and wrong discriminators", () => {
    const d = draft(["s0", "s1"], [clause("c1", { kind: "pay", from: "s0", to: "s1", cents: 100 })]);
    expect(schemaOk(d)).toBe(true);
    expect(schemaOk({ ...d, extra: 1 })).toBe(false);
    expect(draftShapeIssues({ ...d, extra: 1 })).toContain("draft.extra is not allowed");
    const { title: _t, ...noTitle } = d;
    expect(schemaOk(noTitle)).toBe(false);
    expect(draftShapeIssues(noTitle).length).toBeGreaterThan(0);
    const bad = JSON.parse(JSON.stringify(d));
    bad.clauses[0].action.kind = "steal";
    expect(schemaOk(bad)).toBe(false);
    expect(draftShapeIssues(bad).length).toBeGreaterThan(0);
    expect(draftShapeIssues("nope")).toEqual(["the draft must be an object"]);
  });

  it("the Judge ruling schema accepts a valid ruling", () => {
    const r = { liable: true, evidenceBp: 1200, damagesCents: 5000, remedies: [{ kind: "injunction", what: "no_build", target: { kind: "ward", ward: 3 }, quarters: 2 }], reasoning: "ok" };
    expect(valid(r, JUDGE_RULING_SCHEMA as unknown as S, JUDGE_RULING_SCHEMA as unknown as S)).toBe(true);
    expect(valid({ ...r, evidenceBp: 5000 }, JUDGE_RULING_SCHEMA as unknown as S, JUDGE_RULING_SCHEMA as unknown as S)).toBe(false);
  });
});

describe("counsel's opinion (reviewDraft)", () => {
  it("flags unbounded standing clauses, missing penalties and gifts", () => {
    const s = fresh();
    const d = draft(["s0", "s1"], [
      clause("w", { kind: "rent_waiver", owner: "s0", beneficiary: "s1", square: 39 }),
      clause("p", { kind: "pay", from: "s1", to: "s0", cents: 100 }),
      clause("g", { kind: "transfer_shares", from: "s1", to: "s0", ticker: "PTC", qty: 1, priceCents: 0 }),
    ]);
    const notes = reviewDraft(s, d).join("\n");
    expect(notes).toMatch(/No expiry/);
    expect(notes).toMatch(/Clause p has no penalty/);
    expect(notes).toMatch(/gift tax/);
  });
});
