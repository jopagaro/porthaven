/**
 * JSON Schema (draft 2020-12) for the Contract DSL, mirroring ./dsl.ts. It is
 * the input schema of the Notary's `draft_contract` tool and of the Judge's
 * ruling (§20.5: "JSON Schemas generated from the engine's TypeScript DSL types,
 * so they can't drift"; test/modules/contracts/schema.test.ts checks the schema
 * against the runtime validator).
 *
 * The schema describes shape only. State-dependent rules (ownership, cash,
 * quarters, the Paranoid vice...) are checked by the engine at proposal and signing.
 */

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

const seat: Json = { type: "string", enum: ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"] };
const cents = (min: number): Json => ({ type: "integer", minimum: min, maximum: Number.MAX_SAFE_INTEGER });
const sq: Json = { type: "integer", minimum: 0, maximum: 39 };
const quarter: Json = { type: "integer", minimum: 1, maximum: 1000 };
const ticker: Json = { type: "string", pattern: "^[A-Z]{2,5}$" };
const qty: Json = { type: "integer", minimum: 1, maximum: 1000000 };
const op: Json = { type: "string", enum: ["<", "<=", ">", ">=", "=="] };
const index: Json = { type: "integer", minimum: 0, maximum: 15 };

function variant(kind: string, props: Record<string, Json>, description?: string): Json {
  const o: { [k: string]: Json } = {
    type: "object",
    properties: { kind: { const: kind }, ...props },
    required: ["kind", ...Object.keys(props)],
    additionalProperties: false,
  };
  if (description) o["description"] = description;
  return o;
}

export const CONTRACT_DRAFT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://lien-and-ledger.game/schemas/contract-draft.json",
  title: "ContractDraft",
  description:
    "A Lien & Ledger contract (GAME_DESIGN §13.3). Money in integer cents (ƒ1 = 100), percentages in basis points (10000 = 100%), rates in bp per annum, quarters absolute (Q1 Y1 = 1). Every field is required; use null for none.",
  type: "object",
  properties: {
    title: { type: "string", maxLength: 120 },
    parties: { type: "array", items: seat, minItems: 2, maxItems: 8, uniqueItems: true },
    clauses: { type: "array", items: { $ref: "#/$defs/clause" }, minItems: 1, maxItems: 32 },
    collateral: { type: "array", items: { $ref: "#/$defs/pledge" }, maxItems: 16 },
    registered: { type: "boolean", description: "Registered at the Bureau of Deeds (public, engine-enforced, fee ƒ10 + 1% of face, max ƒ250) or a private handshake (reputation only)." },
    expiryQuarter: { oneOf: [quarter, { type: "null" }] },
    governing: { type: "string", enum: ["exact", "ambiguous"] },
  },
  required: ["title", "parties", "clauses", "collateral", "registered", "expiryQuarter", "governing"],
  additionalProperties: false,
  $defs: {
    asset: {
      oneOf: [
        variant("cash", { cents: cents(1) }),
        variant("deed", { square: sq }),
        variant("shares", { ticker, qty }),
        variant("bonds", { bond: { type: "string", minLength: 1, maxLength: 32 }, units: qty }),
      ],
    },
    pledge: {
      type: "object",
      properties: { party: seat, asset: { $ref: "#/$defs/asset" } },
      required: ["party", "asset"],
      additionalProperties: false,
    },
    condition: {
      oneOf: [
        variant("cash", { party: seat, op, cents: { type: "integer" } }),
        variant("price", { ticker, op, cents: cents(0) }, "Compared with P_ref, the reference price excluding temporary impact."),
        variant("owns", { party: seat, square: sq }),
        variant("rating", { party: seat, op, grade: { type: "string", enum: ["AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D"] } }, "By credit quality: rating <= BB means BB or worse."),
        variant("quarter", { op, n: quarter }),
        variant("in_condition", { party: seat, condition: { type: "string", minLength: 1, maxLength: 40 } }),
        variant("and", { all: { type: "array", items: { $ref: "#/$defs/condition" }, minItems: 1, maxItems: 8 } }),
        variant("or", { any: { type: "array", items: { $ref: "#/$defs/condition" }, minItems: 1, maxItems: 8 } }),
        variant("not", { of: { $ref: "#/$defs/condition" } }),
      ],
    },
    trigger: {
      oneOf: [
        variant("immediately", {}),
        variant("at_quarter", { n: quarter }),
        variant("every_quarter", { from: quarter, to: quarter }),
        variant("on_land", { party: seat, square: sq }),
        variant("on_event", { event: { type: "string", pattern: "^[a-z][a-z0-9_]*$", maxLength: 40 }, party: { oneOf: [seat, { type: "null" }] } }),
        variant("if", { condition: { $ref: "#/$defs/condition" } }),
      ],
    },
    restrictTarget: {
      oneOf: [variant("square", { square: sq }), variant("ward", { ward: { type: "integer", minimum: 1, maximum: 8 } }), variant("ticker", { ticker }), variant("any", {})],
    },
    action: {
      oneOf: [
        variant("pay", { from: seat, to: seat, cents: cents(1) }),
        variant("transfer_deed", { from: seat, to: seat, square: sq }),
        variant("transfer_shares", { from: seat, to: seat, ticker, qty, priceCents: cents(0) }, "Consideration per share; more than ±25% from P_ref is taxed as a gift (50% of the difference)."),
        variant("transfer_note", { from: seat, to: seat, position: { type: "string", minLength: 1, maxLength: 32 }, priceCents: cents(0) }, "Third edition, registered only: sell a note you hold (a loan owed to you) for priceCents in all."),
        variant("transfer_bonds", { from: seat, to: seat, bond: { type: "string", minLength: 1, maxLength: 32 }, units: qty, priceCents: cents(0) }, "Third edition, registered only: sell bond units at priceCents a unit."),
        variant("rent_share", { owner: seat, beneficiary: seat, square: sq, bp: { type: "integer", minimum: 1, maximum: 10000 } }),
        variant("rent_waiver", { owner: seat, beneficiary: seat, square: sq }),
        variant("option", {
          holder: seat,
          writer: seat,
          ticker,
          qty,
          strikeCents: cents(1),
          expiryQuarter: quarter,
          right: { type: "string", enum: ["call", "put"] },
          settlement: { type: "string", enum: ["physical", "cash"] },
          exercise: { type: "string", enum: ["european", "american"] },
          premiumCents: cents(0),
        }),
        variant("loan", {
          lender: seat,
          borrower: seat,
          principalCents: cents(1),
          rateBp: { type: "integer", minimum: 0, maximum: 40000 },
          termQuarters: { type: "integer", minimum: 1, maximum: 40 },
          schedule: { type: "string", enum: ["annuity", "interest_only", "bullet"] },
          collateral: { type: "array", items: index, maxItems: 16 },
        }),
        variant("restrict", { party: seat, beneficiary: seat, what: { type: "string", enum: ["no_build", "no_sell", "no_bid"] }, target: { $ref: "#/$defs/restrictTarget" } }),
        variant("vote_with", {
          party: seat,
          other: seat,
          items: { oneOf: [{ type: "string", enum: ["all", "support"] }, { type: "array", items: { type: "string", minLength: 1, maxLength: 32 }, minItems: 1, maxItems: 16 }] },
        }),
        variant("gentleman", { party: seat, beneficiary: seat, text: { type: "string", minLength: 1, maxLength: 500 } }, "Free text; registered only; ambiguous; enforceable only in court."),
      ],
    },
    penalty: {
      oneOf: [
        { type: "null" },
        variant("liquidated_damages", { cents: cents(1) }),
        variant("forfeit", { collateral: { type: "array", items: index, minItems: 1, maxItems: 16 } }),
        variant("lien", { asset: { oneOf: [variant("deed", { square: sq }), variant("shares", { ticker, qty })] }, cents: cents(1) }),
      ],
    },
    clause: {
      type: "object",
      properties: {
        id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,16}$" },
        trigger: { $ref: "#/$defs/trigger" },
        action: { $ref: "#/$defs/action" },
        penalty: { $ref: "#/$defs/penalty" },
        repeat: { type: "boolean" },
        governing: { oneOf: [{ type: "string", enum: ["exact", "ambiguous"] }, { type: "null" }] },
      },
      required: ["id", "trigger", "action", "penalty", "repeat", "governing"],
      additionalProperties: false,
    },
  },
} as const;

/** Output schema of the Judge's `rule_on_dispute` tool (§20.5). */
export const JUDGE_RULING_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://lien-and-ledger.game/schemas/judge-ruling.json",
  title: "JudgeRuling",
  type: "object",
  properties: {
    liable: { type: "boolean" },
    evidenceBp: { type: "integer", minimum: -3000, maximum: 3000, description: "evidenceScore −0.30..+0.30 in basis points." },
    damagesCents: { type: "integer", minimum: 0, description: "Capped by the engine at 2× the contract's face value." },
    remedies: {
      type: "array",
      maxItems: 4,
      items: {
        oneOf: [
          variant("damages", {}),
          variant("specific_performance", {}),
          variant("garnishment", { bp: { type: "integer", minimum: 1, maximum: 10000 } }),
          variant("injunction", {
            what: { type: "string", enum: ["no_build", "no_sell", "no_bid"] },
            target: { $ref: "https://lien-and-ledger.game/schemas/contract-draft.json#/$defs/restrictTarget" },
            quarters: { type: "integer", minimum: 1, maximum: 8 },
          }),
        ],
      },
    },
    reasoning: { type: "string", maxLength: 2000 },
  },
  required: ["liable", "evidenceBp", "damagesCents", "remedies", "reasoning"],
  additionalProperties: false,
} as const;

/** Tool definitions for the Notary / Judge (the host passes these to the model). */
export const NOTARY_TOOLS = [
  { name: "draft_contract", description: "Draft a contract in the engine's DSL. The engine validates it.", input_schema: CONTRACT_DRAFT_SCHEMA },
  { name: "rule_on_dispute", description: "Rule on an ambiguous contract dispute. The engine caps and applies the ruling.", input_schema: JUDGE_RULING_SCHEMA },
] as const;
