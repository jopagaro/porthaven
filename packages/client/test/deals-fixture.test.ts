/**
 * Writes the deals harness's save (src/screens/deals/fixtures/desk.json): a solo game played by a plain bot until the
 * player's desk holds an offer from a rival, an obligation due from the player, and contracts in force and ended.
 * Run on demand: DEALS_FIXTURE=1 npx vitest run test/deals-fixture.test.ts
 */
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import type { Action, SeatId } from "@lien/engine";
import { localSource, soloSpec } from "./helpers";
import type { SeatView } from "../src/source/types";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export function deskBot(v: SeatView): Action | null {
  const seat = v.seat as SeatId;
  if (!v.waitingOn.includes(seat)) return null;
  if (v.answers.length) {
    const buy = v.answers.find((a) => a.type === "property/buy");
    if (buy && ((v.state as Any).ledger.cash[seat] ?? 0) > 60000) return buy;
    const safe = v.answers.find((a) => /decline|pass/.test(a.type));
    return safe ?? v.answers[0]!;
  }
  const line = (t: string) => v.docket.find((d) => d.action.type === t && d.available !== false);
  return (line("core/roll") ?? line("core/endTurn"))?.action ?? v.docket.find((d) => d.available !== false && !d.action.type.startsWith("contracts/"))?.action ?? null;
}

const cl = (id: string, trigger: Any, action: Any, penalty: Any = null) => ({ id, trigger, action, penalty, repeat: false, governing: null });
const D = (title: string, other: string, registered: boolean, clauses: Any[], expiryQuarter: number | null = null) =>
  ({ type: "contracts/propose", seat: "s0", draft: { title, parties: ["s0", other], registered, governing: "exact", expiryQuarter, collateral: [], clauses } }) as unknown as Action;

/** Plays the scripted desk; resolves with the source at the moment the desk is set. */
const timed = <T,>(p: Promise<T>, what: string) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error("timeout: " + what)), 8000))]);
export async function playToDesk(seed = "777") {
  const { source } = localSource();
  let v = await source.start(soloSpec(seed));
  let proposed = false;
  let again = false;
  let idle = 0;
  for (let g = 0; g < 4000 && idle < 3000; g++) {
    const st = v.state as Any;
    if (g % 25 === 0 && process.env.DEALS_TRACE) console.log("g", g, "q", st.clock.quarter, st.turn.active, Object.values(st.modules.contracts.contracts as Record<string, Any>).map((c) => `${c.id}:${c.status}:${c.proposer}:${c.dues.filter((d: Any) => d.status === "open").map((d: Any) => d.obligor).join("")}`).join(" "));
    if (st.clock.quarter > 12) break;
    if (st.status !== "playing") break;
    const cs = st.modules.contracts.contracts as Record<string, Any>;
    const mineDue = Object.values(cs).some((c) => c.status === "active" && c.dues.some((d: Any) => d.status === "open" && d.obligor === "s0"));
    const incoming = Object.values(cs).some((c) => c.status === "offered" && c.proposer !== "s0");
    const myTurn = v.waitingOn.includes("s0") && !v.answers.length && st.turn.active === "s0";
    if (proposed && mineDue && incoming && myTurn) return { source, view: v };
    if (proposed && incoming && myTurn && !mineDue && !again) {
      again = true;
      const q = st.clock.quarter;
      await timed(source.propose(D("Instalments", "s1", false, [cl("c1", { kind: "immediately" }, { kind: "pay", from: "s0", to: "s1", cents: 3000 }), cl("c2", { kind: "every_quarter", from: q + 1, to: q + 2 }, { kind: "pay", from: "s1", to: "s0", cents: 1000 })])), "p");
      v = source.view!;
      continue;
    }
    if (!proposed && st.clock.quarter >= 2 && myTurn) {
      proposed = true;
      const q = st.clock.quarter;
      const myLot = (st.lots as Any[]).find((l) => l.owner === "s0")?.square ?? 1;
      await timed(source.propose(D("A gift", "s2", false, [cl("c1", { kind: "at_quarter", n: q + 1 }, { kind: "pay", from: "s0", to: "s2", cents: 5000 })])), "p");
      await timed(source.propose(D("Rent waiver", "s3", true, [cl("c1", { kind: "immediately" }, { kind: "pay", from: "s3", to: "s0", cents: 1000 }), cl("c2", { kind: "immediately" }, { kind: "rent_waiver", owner: "s0", beneficiary: "s3", square: myLot })], q + 3)), "p");
      await timed(source.propose(D("Instalments", "s1", false, [cl("c1", { kind: "immediately" }, { kind: "pay", from: "s0", to: "s1", cents: 3000 }), cl("c2", { kind: "every_quarter", from: q + 1, to: q + 2 }, { kind: "pay", from: "s1", to: "s0", cents: 1000 })])), "p");
      await timed(source.propose(D("A loan to the Baron", "s3", true, [cl("c1", { kind: "immediately" }, { kind: "loan", lender: "s0", borrower: "s3", principalCents: 20000, rateBp: 600, termQuarters: 4, schedule: "annuity", collateral: [] })])), "p");
      v = source.view!;
      continue;
    }
    const a = deskBot(v);
    if (!a) {
      idle++;
      await new Promise((r) => setTimeout(r, 2));
      v = source.view!;
      continue;
    }
    await timed(source.propose(a), JSON.stringify(a));
    v = source.view!;
  }
  return { source, view: v };
}

it.runIf(!!process.env.DEALS_FIXTURE)("writes the deals harness desk", { timeout: 280_000 }, async () => {
  const { source, view } = await playToDesk();
  const cs = (view.state as Any).modules.contracts.contracts as Record<string, Any>;
  console.log(Object.values(cs).map((c) => `${c.id} ${c.status} ${c.proposer} reg=${c.draft.registered} ${c.draft.title}`).join("\n"));
  expect(Object.values(cs).some((c) => c.status === "offered" && c.proposer !== "s0")).toBe(true);
  const save = await source.save();
  const here = dirname(fileURLToPath(import.meta.url));
  writeFileSync(join(here, "../src/screens/deals/fixtures/desk.json"), JSON.stringify(save));
  source.close();
});
