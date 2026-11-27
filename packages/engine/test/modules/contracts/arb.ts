/** fast-check arbitraries for contract drafts (structurally valid by construction). */
import fc from "fast-check";
import type { SeatId } from "../../../src/index";
import type { Clause, ClauseAction, Condition, ContractDraft, Penalty, Trigger } from "../../../src/modules/contracts";

const TICKERS = ["PTC", "PWW", "GLC", "FSI", "HSL", "MBP", "PGZ", "CHR"];
const DEEDS = [1, 3, 5, 6, 8, 9, 11, 12, 13, 14, 15, 16, 18, 19, 21, 23, 24, 25, 26, 27, 28, 29, 31, 32, 34, 35, 37, 39];

export function arbCondition(parties: SeatId[], depth = 2): fc.Arbitrary<Condition> {
  const p = fc.constantFrom(...parties);
  const op = fc.constantFrom<"<" | "<=" | ">" | ">=" | "==">("<", "<=", ">", ">=", "==");
  const leaf: fc.Arbitrary<Condition> = fc.oneof(
    fc.record({ kind: fc.constant("cash" as const), party: p, op, cents: fc.integer({ min: 0, max: 1_000_000 }) }),
    fc.record({ kind: fc.constant("price" as const), ticker: fc.constantFrom(...TICKERS), op, cents: fc.integer({ min: 0, max: 20_000 }) }),
    fc.record({ kind: fc.constant("owns" as const), party: p, square: fc.constantFrom(...DEEDS) }),
    fc.record({ kind: fc.constant("rating" as const), party: p, op, grade: fc.constantFrom<"AAA" | "AA" | "A" | "BBB" | "BB" | "B" | "CCC" | "D">("AAA", "AA", "A", "BBB", "BB", "B", "CCC", "D") }),
    fc.record({ kind: fc.constant("quarter" as const), op, n: fc.integer({ min: 1, max: 16 }) }),
    fc.record({ kind: fc.constant("in_condition" as const), party: p, condition: fc.constantFrom("inGaol", "audited") }),
  ) as fc.Arbitrary<Condition>;
  if (depth <= 0) return leaf;
  const sub = arbCondition(parties, depth - 1);
  return fc.oneof(
    { weight: 4, arbitrary: leaf },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("and" as const), all: fc.array(sub, { minLength: 1, maxLength: 3 }) }) as fc.Arbitrary<Condition> },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("or" as const), any: fc.array(sub, { minLength: 1, maxLength: 3 }) }) as fc.Arbitrary<Condition> },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("not" as const), of: sub }) as fc.Arbitrary<Condition> },
  );
}

export function arbTrigger(parties: SeatId[], q0: number, qMax: number): fc.Arbitrary<Trigger> {
  return fc.oneof(
    { weight: 4, arbitrary: fc.constant({ kind: "immediately" as const }) },
    { weight: 3, arbitrary: fc.integer({ min: q0, max: qMax }).map((n) => ({ kind: "at_quarter" as const, n })) },
    {
      weight: 2,
      arbitrary: fc.tuple(fc.integer({ min: q0, max: qMax }), fc.integer({ min: 0, max: 3 })).map(([from, k]) => ({ kind: "every_quarter" as const, from, to: Math.min(qMax, from + k) })),
    },
    { weight: 2, arbitrary: fc.record({ kind: fc.constant("on_land" as const), party: fc.constantFrom(...parties), square: fc.integer({ min: 0, max: 39 }) }) },
    { weight: 1, arbitrary: fc.record({ kind: fc.constant("on_event" as const), event: fc.constantFrom("quarter_end", "strike", "bankrupt"), party: fc.option(fc.constantFrom(...parties), { nil: null }) }) },
    { weight: 2, arbitrary: arbCondition(parties, 1).map((condition) => ({ kind: "if" as const, condition })) },
  ) as fc.Arbitrary<Trigger>;
}

function pair(parties: SeatId[]): fc.Arbitrary<[SeatId, SeatId]> {
  return fc.shuffledSubarray(parties, { minLength: 2, maxLength: 2 }).map((x) => [x[0]!, x[1]!] as [SeatId, SeatId]);
}

export function arbAction(parties: SeatId[], qMax: number, registered: boolean): fc.Arbitrary<ClauseAction> {
  const pr = pair(parties);
  const base: fc.Arbitrary<ClauseAction>[] = [
    fc.tuple(pr, fc.integer({ min: 1, max: 200_000 })).map(([[a, b], cents]) => ({ kind: "pay" as const, from: a, to: b, cents })),
    fc.tuple(pr, fc.constantFrom(...DEEDS)).map(([[a, b], square]) => ({ kind: "transfer_deed" as const, from: a, to: b, square })),
    fc.tuple(pr, fc.constantFrom(...TICKERS), fc.integer({ min: 1, max: 30 }), fc.integer({ min: 0, max: 12_000 })).map(([[a, b], ticker, qty, priceCents]) => ({
      kind: "transfer_shares" as const, from: a, to: b, ticker, qty, priceCents,
    })),
    fc.tuple(pr, fc.constantFrom(...DEEDS), fc.integer({ min: 1, max: 5000 })).map(([[a, b], square, bp]) => ({ kind: "rent_share" as const, owner: a, beneficiary: b, square, bp })),
    fc.tuple(pr, fc.constantFrom(...DEEDS)).map(([[a, b], square]) => ({ kind: "rent_waiver" as const, owner: a, beneficiary: b, square })),
    fc.tuple(pr, fc.constantFrom<"no_build" | "no_sell" | "no_bid">("no_build", "no_sell", "no_bid"), fc.integer({ min: 1, max: 8 })).map(([[a, b], what, ward]) => ({
      kind: "restrict" as const, party: a, beneficiary: b, what, target: { kind: "ward" as const, ward },
    })),
    fc.tuple(pr, fc.constantFrom<"all" | "support" | string[]>("all", "support", ["M1", "M2"])).map(([[a, b], items]) => ({ kind: "vote_with" as const, party: a, other: b, items })),
  ];
  if (registered) {
    base.push(
      fc.tuple(pr, fc.constantFrom(...TICKERS), fc.integer({ min: 1, max: 20 }), fc.integer({ min: 1, max: 12_000 }), fc.integer({ min: 1, max: qMax }), fc.boolean(), fc.boolean(), fc.boolean(), fc.integer({ min: 0, max: 5_000 })).map(
        ([[h, w], ticker, qty, strikeCents, expiryQuarter, call, cash, am, premiumCents]) => ({
          kind: "option" as const, holder: h, writer: w, ticker, qty, strikeCents, expiryQuarter,
          right: call ? ("call" as const) : ("put" as const), settlement: cash ? ("cash" as const) : ("physical" as const),
          exercise: am ? ("american" as const) : ("european" as const), premiumCents,
        }),
      ),
      fc.tuple(pr, fc.integer({ min: 1, max: 300_000 }), fc.integer({ min: 0, max: 4000 }), fc.integer({ min: 1, max: 6 }), fc.constantFrom<"annuity" | "interest_only" | "bullet">("annuity", "interest_only", "bullet")).map(
        ([[l, b], principalCents, rateBp, termQuarters, schedule]) => ({ kind: "loan" as const, lender: l, borrower: b, principalCents, rateBp, termQuarters, schedule, collateral: [] }),
      ),
      fc.tuple(pr, fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0)).map(([[a, b], text]) => ({ kind: "gentleman" as const, party: a, beneficiary: b, text })),
    );
  }
  return fc.oneof(...base);
}

export function arbPenalty(registered: boolean): fc.Arbitrary<Penalty | null> {
  if (!registered) return fc.constant(null);
  return fc.oneof(
    { weight: 3, arbitrary: fc.constant(null) },
    { weight: 2, arbitrary: fc.integer({ min: 1, max: 100_000 }).map((cents) => ({ kind: "liquidated_damages" as const, cents })) },
    { weight: 1, arbitrary: fc.constant({ kind: "forfeit" as const, collateral: [0] }) },
  );
}

export function arbDraft(seats: SeatId[], q0 = 1, qMax = 8): fc.Arbitrary<ContractDraft> {
  return fc
    .tuple(fc.shuffledSubarray(seats, { minLength: 2, maxLength: Math.min(3, seats.length) }), fc.boolean())
    .chain(([parties, registered]) =>
      fc.record({
        title: fc.string({ maxLength: 20 }),
        parties: fc.constant(parties),
        registered: fc.constant(registered),
        expiryQuarter: fc.option(fc.integer({ min: q0, max: qMax }), { nil: null }),
        governing: fc.constantFrom<"exact" | "ambiguous">("exact", "ambiguous"),
        collateral: registered
          ? fc.array(fc.record({ party: fc.constantFrom(...parties), asset: fc.integer({ min: 1, max: 50_000 }).map((cents) => ({ kind: "cash" as const, cents })) }), { minLength: 1, maxLength: 2 })
          : fc.constant([]),
        clauses: fc.array(
          fc.record({
            trigger: arbTrigger(parties, q0, qMax),
            action: arbAction(parties, qMax, registered),
            penalty: arbPenalty(registered),
            repeat: fc.boolean(),
            governing: fc.constant(null),
          }),
          { minLength: 1, maxLength: 4 },
        ),
      }),
    )
    .map((d) => {
      const clauses = d.clauses.map((c, i) => {
        const single = ["loan", "option", "rent_share", "rent_waiver", "restrict", "vote_with", "gentleman"].includes(c.action.kind);
        return {
          id: `c${i + 1}`,
          ...c,
          repeat: single ? false : c.repeat,
          trigger: single && c.trigger.kind === "every_quarter" ? { kind: "immediately" as const } : c.trigger,
        } as Clause;
      });
      // Make the expiry (if any) late enough for every scheduled clause, so most drafts are valid.
      let need = q0;
      for (const c of clauses) {
        const t = c.trigger;
        const at = t.kind === "at_quarter" ? t.n : t.kind === "every_quarter" ? t.to : t.kind === "immediately" ? q0 : q0;
        need = Math.max(need, at);
        if (c.action.kind === "option") need = Math.max(need, c.action.expiryQuarter);
        if (c.action.kind === "loan") need = Math.max(need, at + c.action.termQuarters);
        if (c.action.kind === "option" && c.action.expiryQuarter < at) (c.action as { expiryQuarter: number }).expiryQuarter = at;
      }
      const expiryQuarter = d.expiryQuarter === null ? null : Math.max(d.expiryQuarter, need);
      return { ...d, clauses, expiryQuarter } as ContractDraft;
    });
}
