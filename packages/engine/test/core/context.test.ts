/**
 * Core services added for the modules: per-entity flows in the ledger,
 * ctx.netWorth / ctx.hasModule / ctx.updatePending, Docket availability, and
 * invariant L.
 */
import { describe, expect, it } from "vitest";
import { checkInvariants, openPosition, type Action, type GameState, type ModuleContext } from "../../src/index";
import { defineModule, engineWith, newGame, playUntil } from "./helpers";

describe("ledger.entityFlows", () => {
  it("records each entity's in / out by reason and resets after the quarter", () => {
    const { state } = playUntil(engineWith([]), newGame({ seatCount: 2, seed: 3 }), (s) => (s.ledger.entityFlows.s0?.["core:stipend"]?.in ?? 0) > 0);
    const f = state.ledger.entityFlows;
    const got = f.s0!["core:stipend"]!;
    expect(got.in).toBeGreaterThan(0);
    expect(got.out).toBe(0);
    expect(f.EXCHEQUER!["core:stipend"]!.out).toBe(got.in + (f.s1?.["core:stipend"]?.in ?? 0));
    expect(state.ledger.quarterFlows["core:stipend"]).toBe(f.EXCHEQUER!["core:stipend"]!.out);
    const next = playUntil(engineWith([]), state, (s) => s.clock.quarter > state.clock.quarter).state;
    expect(Object.keys(next.ledger.entityFlows).length).toBe(0);
  });
});

describe("ModuleContext services", () => {
  let seen: { nw: number; has: [boolean, boolean] } | null = null;
  const probe = defineModule({
    name: "events",
    initState: () => ({}) as never,
    handle(_s, action, ctx: ModuleContext) {
      const a = action as unknown as { type: string; seat: string };
      if (a.type === "events/probe") {
        seen = { nw: ctx.netWorth("s0"), has: [ctx.hasModule("events"), ctx.hasModule("bourse")] };
        const id = ctx.addPending({ kind: "test", seats: ["s0", "s1"] });
        ctx.updatePending(id, { seats: ["s1"], data: { x: 1 } });
        return;
      }
      if (a.type === "events/answer") {
        for (const p of ctx.myPending()) ctx.resolvePending(p.id);
        return;
      }
      ctx.fail("UNKNOWN_ACTION", a.type);
    },
    netWorthContribution: (_s, e) => (e === "s0" ? 12_345 : 0),
    availableActions: (state, seat) => [
      { action: { type: "events/answer", seat } as unknown as Action, label: "answer", group: "Test", available: state.pending.length > 0, reason: "nothing to answer" },
    ],
  });
  const eng = engineWith([probe]);

  it("netWorth spans every module, hasModule reflects the registry, updatePending edits own pendings", () => {
    const s0 = eng.newGame({ seatCount: 2, seed: 1 });
    const r = eng.apply(s0, { type: "events/probe", seat: "s0" } as unknown as Action);
    expect(seen).toEqual({ nw: 200_000 + 12_345, has: [true, true] });
    expect(r.state.pending[0]).toMatchObject({ seats: ["s1"], data: { x: 1 } });
    expect(r.events.some((e) => e.type === "core/pendingUpdated")).toBe(true);
  });

  it("Docket lines marked unavailable are shown with a reason but never offered as legal actions", () => {
    const s0: GameState = eng.newGame({ seatCount: 2, seed: 1 });
    expect(eng.docket(s0, "s0").find((i) => i.label === "answer")).toMatchObject({ available: false, reason: "nothing to answer" });
    expect(eng.fullDocket(s0, "s0").find((i) => i.label === "answer")).toMatchObject({ available: false });
    expect(eng.legalActions(s0, "s0").some((a) => (a.type as string) === "events/answer")).toBe(false);
    const s1 = eng.apply(s0, { type: "events/probe", seat: "s0" } as unknown as Action).state;
    expect(eng.legalActions(s1, "s0").some((a) => (a.type as string) === "events/answer")).toBe(true);
  });
});

describe("invariant L", () => {
  it("flags malformed positions", () => {
    const s = newGame({ seatCount: 2, seed: 1 });
    const id = openPosition(s, { kind: "loan", module: "banking", creditor: "MBP", debtor: "s0", principal: 1000, seniority: "unsecured", terms: {} });
    expect(checkInvariants(s)).toEqual([]);
    s.positions[id]!.principal = -1;
    expect(checkInvariants(s).join()).toMatch(/invariant L/);
    s.positions[id]!.principal = 1000;
    s.positions[id]!.debtor = "MBP";
    expect(checkInvariants(s).join()).toMatch(/to itself/);
    s.positions[id]!.debtor = "NOBODY";
    expect(checkInvariants(s).join()).toMatch(/unknown/);
  });
});
