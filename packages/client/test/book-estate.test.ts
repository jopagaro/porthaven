/**
 * The Book's Chapter I (Estate) pages as markup: the rent policy row on the summary's shelf names the policy in force
 * (the engine's reader) and one set for next quarter, and keys only the Docket's other policies; every Docket line on
 * the Insurance page has its own element id (a ward's Rent Guarantee and a street's fire cover can share a number).
 */
import { describe, expect, it } from "vitest";
import { MODULES, createEngine, deepClone, fullDocket, makeConfig, type Action, type GameState, type SeatId } from "@lien/engine";
import type { SeatView } from "../src/source/types";

(globalThis as unknown as { window: unknown }).window ??= globalThis;
(globalThis as unknown as { document: unknown }).document ??= {
  activeElement: null,
  getElementById: () => null,
  querySelector: () => null,
  createElement: () => ({ style: {}, setAttribute() {}, appendChild() {} }),
  documentElement: { classList: { contains: () => false } },
};

const E = createEngine(MODULES);
const me = "s0" as SeatId;

function start(): GameState {
  const base = makeConfig({ seatCount: 4, seed: 7, seats: Array.from({ length: 4 }, (_, i) => ({ kind: "human" as const, name: `P${i}` })) });
  const s = E.newGame({ ...base, rulesVersion: 3 });
  // The Docks (1, 3) and Foundry Quarter (16, 18, 19) chartered to s0; Tanner's Yard (6) in ward II, built on
  for (const sq of [1, 3, 16, 18, 19, 6, 26]) s.lots[sq]!.owner = me;
  s.lots[6]!.level = 1;
  for (const sq of [8, 9]) {
    s.lots[sq]!.owner = me;
    s.lots[sq]!.level = 1;
  }
  return s;
}

async function pages(s: GameState, sel: number | null = null) {
  const { pageHTML } = await import("../src/screens/book/pages");
  const { readFacts, rawPolicies } = await import("../src/screens/book/model");
  const view = { seat: me, state: s, docket: fullDocket(s, me), version: 1, waitingOn: [me], answers: [], status: "playing" } as unknown as SeatView;
  const f = readFacts(view)!;
  const P = () => ({ f, docket: view.docket, sel, lines: [], policies: rawPolicies(view), quarterLabel: "" });
  return { summary: pageHTML("summary", "R", P()), insure: pageHTML("insure", "L", P()), deed: pageHTML("deeds", "R", P()) };
}

describe("Book · Estate", () => {
  it("names the rent policy in force and keys the others", async () => {
    const s = start();
    const { summary } = await pages(s);
    const row = summary.slice(summary.indexOf('data-ward="3"'));
    expect(row).toMatch(/Rent policy: <b>Fair<\/b> ×1\.00/);
    expect(row).toContain('id="ln-property_setRentPolicy-firm-w4"');
  });

  it("shows the policy set for next quarter, and no key for it", async () => {
    const s0 = start();
    const c = deepClone(s0);
    const r = E.apply(c, { type: "property/setRentPolicy", seat: me, ward: 4, policy: "firm" } as Action);
    const { summary } = await pages(r.state);
    const row = summary.slice(summary.indexOf('data-ward="3"'));
    expect(row).toMatch(/<b>Firm<\/b> from next quarter/);
    expect(row).not.toContain('id="ln-property_setRentPolicy-firm-w4"');
    expect(row).toContain('id="ln-property_setRentPolicy-gouging-w4"');
  });

  it("gives every insurance line its own id", async () => {
    const { insure } = await pages(start());
    const ids = [...insure.matchAll(/id="(ln-[^"]+)"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(3);
    expect(new Set(ids).size).toBe(ids.length);
    // a street's fire cover (Tanner's Yard, square 6) and ward VI's Rent Guarantee (Scholar's Gate held) would both be "6" without the kind
    expect(ids).toContain("ln-events_buyInsurance-fire-6");
    expect(ids).toContain("ln-events_buyInsurance-rentGuarantee-6");
  });

  it("keys the ward's motions on a street's deed, opening City Hall's sheet filtered to that ward", async () => {
    const s = start();
    const { deed } = await pages(s, 16);
    // Foundry Quarter (ward IV): a zoning variance, a liquor licence, the tram extension
    const key = /<button[^>]*id="ln-table-ward-4"[^>]*>/.exec(deed)?.[0] ?? "";
    expect(key).toContain('data-act="table"');
    expect(key).toContain('data-ward="4"');
    expect(key).toContain("3 motions for Foundry Quarter on the Docket");
    expect(key).not.toContain("aria-disabled");
    const { wardMotionLines } = await import("../src/screens/book/model");
    const kinds = wardMotionLines(fullDocket(s, me), 4).map((d) => (d.action as unknown as { motion: { kind: string } }).motion.kind).sort();
    expect(kinds).toEqual(["infrastructure", "liquorLicense", "zoningVariance"]);
  });

  it("greys the ward's motion key off the player's turn, with the engine's reason", async () => {
    const s = start();
    s.turn.active = "s1" as SeatId;
    const { deed } = await pages(s, 16);
    const key = /<button[^>]*id="ln-table-ward-4"[^>]*>/.exec(deed)?.[0] ?? "";
    expect(key).toContain('aria-disabled="true"');
    expect(key).toMatch(/data-tag-why="[^"]+"/);
  });

  it("offers no ward motion key on a deed whose ward the Docket names in no motion", async () => {
    const s = start();
    s.lots[5]!.owner = me; // Harbour Tramway: not a street
    const { deed } = await pages(s, 5);
    expect(deed).not.toContain("ln-table-ward-");
  });
});
