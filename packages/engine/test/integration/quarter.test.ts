/**
 * End-of-quarter order with the real registry (GAME_DESIGN §3.6): every
 * quarter runs the 11 steps in order, and each subsystem's quarterly work
 * (its journal postings and events) happens inside its own step.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { QUARTER_STEPS, makeConfig, type Action, type GameEvent, type GameState, type QuarterStep } from "../../src/index";
import { botRng, realEngine, simConfig } from "./sim";

interface Tagged {
  quarter: number;
  step: QuarterStep | null;
  event: GameEvent;
}

const log: Tagged[] = [];
let final: GameState;

beforeAll(() => {
  // A mostly passive game (roll / end turn, answer pending decisions, the odd
  // Docket action) recording every event with the quarter step it ran in.
  const seed = 4242;
  const rnd = botRng(seed);
  let s = realEngine.newGame(makeConfig(simConfig(seed)));
  for (let i = 0; i < 20_000 && s.status === "playing"; i++) {
    let a: Action;
    const p = s.pending[0];
    if (p) {
      const c = p.seats.flatMap((x) => realEngine.legalActions(s, x)).filter((x) => x.type.startsWith(`${p.module}/`));
      a = c[Math.floor(rnd() * c.length)]!;
    } else {
      const c = realEngine.legalActions(s, s.turn.active);
      const extra = c.filter((x) => !x.type.startsWith("core/"));
      a = extra.length && rnd() < 0.15 ? extra[Math.floor(rnd() * extra.length)]! : (c.find((x) => x.type === "core/roll") ?? c.find((x) => x.type === "core/endTurn")!);
    }
    const r = realEngine.apply(s, a);
    let step: QuarterStep | null = s.clock.quarterStep !== null ? QUARTER_STEPS[s.clock.quarterStep] ?? null : null;
    let quarter = s.clock.quarter;
    for (const e of r.events) {
      if (e.type === "core/quarterStep") {
        step = e.step as QuarterStep;
        quarter = e.quarter;
      } else if (e.type === "core/quarterEnded" || e.type === "core/quarterStarted") step = null;
      log.push({ quarter, step, event: e });
    }
    s = r.state;
  }
  final = s;
}, 300_000);

const journals = (reason: RegExp) => log.filter((t) => t.event.type === "core/journal" && reason.test((t.event as Extract<GameEvent, { type: "core/journal" }>).entry.reason));
const ofType = (type: string) => log.filter((t) => t.event.type === type);

describe("end of quarter (GAME_DESIGN §3.6) with every module", () => {
  it("the game ran several quarters", () => {
    expect(final.clock.quarter).toBeGreaterThanOrEqual(8);
  });

  it("each quarter runs the 11 steps once, in order", () => {
    const byQuarter = new Map<number, string[]>();
    for (const t of ofType("core/quarterStep")) {
      const e = t.event as Extract<GameEvent, { type: "core/quarterStep" }>;
      byQuarter.set(e.quarter, [...(byQuarter.get(e.quarter) ?? []), e.step]);
    }
    expect(byQuarter.size).toBeGreaterThanOrEqual(8);
    for (const steps of byQuarter.values()) expect(steps).toEqual([...QUARTER_STEPS]);
  });

  const inStep: Array<[string, RegExp | string, QuarterStep[]]> = [
    ["mortgage interest", /^property:mortgageInterest$/, ["debtService"]],
    ["land tax", /^property:landTax$/, ["landTax"]],
    ["utility royalties", /^property:utilityRoyalty$/, ["utilities"]],
    ["utility upkeep", /^politics:utilityUpkeep$/, ["utilities"]],
    ["dividends", /^bourse:dividend$/, ["earningsDividends"]],
    ["company earnings", "bourse/earnings", ["earningsDividends"]],
    ["quarterly price update", "bourse/priceUpdate", ["stockPrices"]],
    ["crime update", "events/crimeUpdated", ["cityIndices"]],
    ["council votes", "politics/councillorVote", ["council"]],
    ["the Gazette edition", "events/gazetteEdition", ["gazette"]],
    ["money supply", "macro/moneySupply", ["gazette"]],
  ];
  for (const [what, match, steps] of inStep) {
    it(`${what} happen only in step ${steps.join("/")}`, () => {
      let hits = typeof match === "string" ? ofType(match) : journals(match);
      // A seat may pay off land-tax arrears on its own turn (property/payArrears, ref = the arrears position).
      if (what === "land tax") hits = hits.filter((t) => (t.event as Extract<GameEvent, { type: "core/journal" }>).entry.ref === null);
      const outside = hits.filter((t) => t.step === null || !steps.includes(t.step));
      // The opening money-supply entry is recorded at the first turn, before any quarter end.
      const allowed = match === "macro/moneySupply" ? outside.filter((t) => t.quarter > 1 || t.step !== null) : outside;
      expect(allowed.map((t) => `Q${t.quarter} ${t.step ?? "turn"}`)).toEqual([]);
    });
  }

  it("the Exchequer moves the base rate only in the macro step (Memo cards may shift it mid-quarter, repricing the curve)", () => {
    const sets = ofType("macro/baseRateSet");
    const exchequer = sets.filter((t) => (t.event as { cause: string }).cause === "exchequer");
    expect(exchequer.length).toBeGreaterThan(0);
    expect(exchequer.filter((t) => t.step !== "macro").map((t) => `Q${t.quarter} ${t.step ?? "turn"}`)).toEqual([]);
    const memoOutside = sets.filter((t) => t.step !== "macro" && (t.event as { cause: string }).cause === "memo").length;
    const curveOutside = ofType("macro/curveUpdated").filter((t) => t.step !== "macro").length;
    expect(curveOutside).toBe(memoOutside);
  });

  it("disasters are rolled in step 10; any other disaster comes from a Gazette card drawn the same turn", () => {
    for (const t of ofType("events/disaster")) {
      if (t.step === "strikesDisasters") continue;
      const i = log.indexOf(t);
      const card = log.slice(0, i).reverse().find((x) => x.event.type === "events/cardDrawn" || x.event.type === "core/turnStarted");
      expect(card?.event.type, `Q${t.quarter} ${t.step ?? "turn"}`).toBe("events/cardDrawn");
    }
  });

  it("each subsystem actually ran its step (not vacuous)", () => {
    for (const t of ["bourse/earnings", "bourse/priceUpdate", "events/crimeUpdated", "macro/baseRateSet", "events/gazetteEdition"]) expect(ofType(t).length, t).toBeGreaterThan(0);
    expect(journals(/^property:landTax$/).length).toBeGreaterThan(0);
  });

  it("credit ratings recalculated after the macro step see the new base rate (step 8 before step 9)", () => {
    for (const t of ofType("banking/ratingChanged").filter((x) => x.step === "creditRatings")) {
      const macroStep = log.findIndex((x) => x.quarter === t.quarter && x.event.type === "core/quarterStep" && (x.event as { step: string }).step === "macro");
      expect(macroStep).toBeGreaterThanOrEqual(0);
      expect(log.indexOf(t)).toBeGreaterThan(macroStep);
    }
  });
});
