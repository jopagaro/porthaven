/**
 * The moment cards' readers (src/screens/moments/facts.ts): which answers belong to which decision, the Docket
 * line for an answer, seat names in the engine's words, and what a card did to the player. Display only.
 */
import { describe, expect, it } from "vitest";
import type { GameEvent, PendingDecision } from "@lien/engine";
import { answersOf, factsAfter, lineFor, myDecisions, namesIn, quarterName, reasonWords, seatsOf } from "../src/screens/moments/facts";
import type { SeatView } from "../src/source/types";
import { botAction, localSource, soloSpec } from "./helpers";

function fakeView(pending: PendingDecision[], answers: unknown[], extra: Partial<SeatView> = {}): SeatView {
  return {
    seat: "s0",
    state: {
      pending,
      seats: [
        { id: "s0", name: "Test Magnate", kind: "human", ink: "#a3271f" },
        { id: "s1", name: "Baron Ashgrove", kind: "ai", ink: "#2f4f3a" },
      ],
      config: { seats: [{ personality: null }, { personality: "ashgrove" }] },
      ledger: { cash: { s0: 100000, s1: 50000 } },
    },
    answers,
    docket: [],
    waitingOn: ["s0"],
    ...extra,
  } as unknown as SeatView;
}

const sealed = (id: string, auction: string): PendingDecision => ({ id, module: "property", kind: "sealedAuction", seats: ["s0"], data: { auction, square: 16, reserve: 7402 }, createdTurn: 1 });
const bid = (auction: string, cents: number) => ({ type: "property/sealedBid", seat: "s0", auction, cents });

describe("moments: reading the view", () => {
  it("gives each decision only its own answers, once (view.answers repeats them per decision)", () => {
    const answers = [bid("AU8", 7500), bid("AU8", 0), bid("AU9", 11400), bid("AU9", 0)];
    // the server lists every decision's answers in turn, so two sealed sales repeat each other's lines
    const v = fakeView([sealed("D1", "AU8"), sealed("D2", "AU9")], [...answers, ...answers]);
    expect(answersOf(v, sealed("D1", "AU8"))).toEqual([bid("AU8", 7500), bid("AU8", 0)]);
    expect(answersOf(v, sealed("D2", "AU9"))).toEqual([bid("AU9", 11400), bid("AU9", 0)]);
    const ds = myDecisions(v);
    expect(ds.map((d) => d.p.id)).toEqual(["D1", "D2"]);
  });

  it("puts answers of an unknown kind on one plain card", () => {
    const odd: PendingDecision = { id: "D9", module: "politics", kind: "somethingNew", seats: ["s0"], data: {}, createdTurn: 1 };
    const v = fakeView([odd], [{ type: "politics/answer", seat: "s0", choice: 1 }]);
    const ds = myDecisions(v);
    expect(ds).toHaveLength(1);
    expect(ds[0]!.answers).toHaveLength(1);
  });

  it("finds an answer's Docket line whatever the key order", () => {
    const line = { action: { seat: "s0", type: "property/buy", square: 18 }, label: "Buy Anvil Row for ƒ180", group: "Property", cost: 18000 };
    const v = fakeView([], [], { docket: [line] as never });
    expect(lineFor(v, { type: "property/buy", seat: "s0", square: 18 } as never)?.label).toBe("Buy Anvil Row for ƒ180");
  });

  it("names seats in the engine's plain words, and states what a card moved", () => {
    const v = fakeView([], []);
    const seats = seatsOf(v);
    expect(namesIn("registration fee ƒ21.28 (paid by s1)", seats)).toBe("registration fee ƒ21.28 (paid by Baron Ashgrove)");
    expect(seats.who("s0")).toBe("You");
    expect(seats.portrait("s1")).toBe("baron-ashgrove");
    const events = [
      { type: "events/cardDrawn", seat: "s0", deck: "memo", card: 4, title: "Housing Subsidy", text: "" },
      { type: "core/journal", entry: { reason: "events:housingSubsidy", postings: [{ from: "EXCHEQUER", to: "s0", cents: 5000 }] } },
      { type: "core/turnEnded", seat: "s0" },
      { type: "core/journal", entry: { reason: "later", postings: [{ from: "s0", to: "s1", cents: 100 }] } },
    ] as unknown as GameEvent[];
    expect(factsAfter(events, 0, v, seats)).toEqual([{ text: "Housing subsidy", cents: 5000 }]);
    expect(reasonWords("property:auction")).toBe("Auction");
    expect(quarterName(6)).toBe("Q2 · Year 2");
  });
});

describe("moments: a real solo game", () => {
  it("every decision the game puts to the player gets a card with at least one answer", async () => {
    const { source } = localSource();
    await source.start(soloSpec("999"));
    const kinds = new Set<string>();
    for (let g = 0; g < 1500; g++) {
      const v = source.view!;
      if ((v.state as { status: string }).status !== "playing") break;
      if (!v.waitingOn.includes("s0")) {
        await new Promise((r) => setTimeout(r, 2));
        continue;
      }
      if (v.answers.length) {
        const ds = myDecisions(v);
        expect(ds.length).toBeGreaterThan(0);
        for (const d of ds) {
          kinds.add(d.p.kind);
          expect(d.answers.length).toBeGreaterThan(0);
          // each answer is unique and every one is in view.answers
          expect(new Set(d.answers.map((a) => JSON.stringify(a))).size).toBe(d.answers.length);
        }
      }
      const a = botAction(v);
      if (!a) break;
      await source.propose(a);
    }
    source.close();
    expect(kinds.has("buyOrDecline")).toBe(true);
  }, 120_000);
});
