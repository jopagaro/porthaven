/**
 * One headless game of the Mayoralty study (b-mayor-spec.md). Every seat is an AI at `master`
 * (the mp-sim driver with the mp-mayor hooks). The harness reads hidden state only to measure.
 *
 * Harness rules kept from M1 (as in the audit's mp-mayor-game.ts): the R3 claw-back of a bankrupt's
 * negative cash from recent rent receivers, the R9 Chair's credit proxy, the R11 loan auction (in the
 * driver). No Closing Bell, no half-table ending, no Keys. Tender answers: an AI holder tenders all
 * its free shares at ≥ 1.15× the market price, else none.
 */
import { makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";
import type { Brain } from "../../ai/src/index";
import { refPriceCents } from "../../ai/src/engine";
import { controlledCount } from "../../engine/src/modules/politics/council";
import { createSimDriver, newLoanStats } from "./mp-sim-driver";
import { bellMix } from "./mp-sim-game";
import { held, outOf, tickersOf, type SimHooks } from "./mp-sim-hooks";
import type { SimVariant } from "./mp-sim-variants";
import type { MayorMem } from "./mp-mayor-hooks";

type Num = Record<string, number>;
const add = (o: Num, k: string, v = 1) => void (o[k] = (o[k] ?? 0) + v);

export interface PSeat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  worth: number; // Bell-basis worth at the end (florins)
  nw: number; // engine net worth at the end (florins)
  maxN30: number;
  levers: Num; // "T:lever" → uses
  dark: Num; // tool → uses
  exposed: Num; // tool → exposures
  hook: Num; // hook statistics (close, block, tableNC, …)
  maxScandal: number;
  investigated: number;
  convicted: number;
  cleared: number;
  gaolDark: number;
  ncTabled: number;
  ncPassed: number;
  bribes: number;
  chairsQ: Num; // "T" → quarter-ends as chair
}

/** [q, kind, votes by seat index (−1 = not standing), npc, bar, mood, guard, winnerIdx, endorseIdx, endorseDecisive, clubDecisive, need] */
export type ElecRow = [number, string, number[], number, number, number, number, number, number, number, number, number];
/** [q, sponsorIdx, yes, no, abstain, passed, pPassBp, mood] */
export type NCRow = [number, number, number, number, number, number, number, number];
/** [q, seatIdx, "T:lever", eff (struck / outage / dMood …)] */
export type LeverRow = [number, number, string, Num];
/** [q, seatIdx, tool, exposedRoll, effect, revealed-exposed] */
export type DarkRow = [number, number, string, number, Num];

export interface POutcome {
  seed: number;
  startPhase: string;
  quarters: number;
  turns: number;
  ending: "regular" | "snap" | "vacancy" | "acclaim" | "monopolist" | "lastSolvent" | "unfinished" | "error";
  reason: string;
  winner: number | null;
  winnerWasRichest: boolean | null; // engine net worth (liquidation basis)
  winnerWasRichestBell: boolean | null;
  richestAtQ8: number | null;
  error: string | null;
  seats: PSeat[];
  elections: ElecRow[];
  nc: NCRow[];
  leverLog: LeverRow[];
  darkLog: DarkRow[];
  moodQ: number[];
  ev: Num;
  ms: number;
}

export interface PSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain; hooks: SimHooks }>;
  maxQuarters: number;
  engine: Engine;
  variant: SimVariant;
  startPhase: string;
}

export function playMayor(spec: PSpec): POutcome {
  const t0 = Date.now();
  const eng = spec.engine;
  const v = spec.variant;
  (globalThis as { __MPF?: unknown }).__MPF = {};
  const instant: Array<"mayor" | "monopolist"> = v.m1 ? ["mayor"] : ["mayor", "monopolist"];
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: spec.seats.length,
    instantVictories: instant,
    seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })),
  });
  let state = eng.newGame(cfg);
  const ids = state.seats.map((s) => s.id);
  const idx = (s: unknown) => ids.indexOf(s as SeatId);
  const brains: Partial<Record<SeatId, Brain>> = {};
  const hooks: Partial<Record<SeatId, SimHooks>> = {};
  const labels: Partial<Record<SeatId, string>> = {};
  spec.seats.forEach((s, i) => {
    brains[ids[i]!] = s.brain;
    hooks[ids[i]!] = s.hooks;
    labels[ids[i]!] = s.label;
  });
  const driver = createSimDriver(eng, brains, hooks, labels, newLoanStats());
  const seats: PSeat[] = spec.seats.map((s) => ({
    label: s.label, bankrupt: false, bankruptQ: null, worth: 0, nw: 0, maxN30: 0, levers: {}, dark: {}, exposed: {}, hook: {}, maxScandal: 0,
    investigated: 0, convicted: 0, cleared: 0, gaolDark: 0, ncTabled: 0, ncPassed: 0, bribes: 0, chairsQ: {},
  }));
  const ev: Num = {};
  const elections: ElecRow[] = [];
  const nc: NCRow[] = [];
  const leverLog: LeverRow[] = [];
  const darkLog: DarkRow[] = [];
  const moodQ: number[] = [];
  const stirred: Record<string, number> = {}; // `${q}|${ward}` → seat idx

  // ---- M1 harness globals (as mp-sim-game / the audit harness).
  const g = globalThis as Record<string, unknown>;
  const ll = ((globalThis as { __LL?: Record<string, any> }).__LL ?? {}) as Record<string, any>;
  const rentBook: Record<number, Record<string, Record<string, number>>> = {};
  g.__M1rent = (st: GameState, payer: string, payee: string, cents: number, _kind: string, levy: number) => {
    const b = ((rentBook[st.clock.quarter] ??= {})[payer] ??= {});
    b[payee] = (b[payee] ?? 0) + cents - (levy ?? 0);
  };
  g.__M1claw = (st: GameState, ctx: { transfer(from: string, to: string, cents: number, reason: string, o?: unknown): void }, seat: string, owed: number) => {
    const q = st.clock.quarter;
    const by: Record<string, number> = {};
    for (const qq of [q, q - 1]) for (const [p, c] of Object.entries(rentBook[qq]?.[seat] ?? {})) by[p] = (by[p] ?? 0) + c;
    const total = Object.values(by).reduce((a, x) => a + x, 0);
    if (total <= 0) return 0;
    let got = 0;
    for (const p of Object.keys(by).sort()) {
      const s = st.seats.find((x) => x.id === p);
      if (!s || s.status !== "active" || p === seat) continue;
      const want = Math.floor((owed * by[p]!) / total);
      const x = Math.max(0, Math.min(want, st.ledger.cash[p as SeatId] ?? 0));
      if (x > 0) {
        ctx.transfer(p, seat, x, "banking:writeOff");
        got += x;
      }
    }
    return got;
  };
  g.__M1writeOff = (residual: number) => add(ev, "writeOffF", residual / 100);
  g.__M1chair = (st: GameState, seat: string) => {
    let c = 0;
    for (const t of tickersOf(st)) {
      const out = outOf(st, t);
      const h = held(st, seat, t);
      if (h * 2 <= out) continue;
      const spare = (st.ledger.cash[t] ?? 0) - (ll.reserveCents ?? 0);
      if (spare <= 0) continue;
      c += Math.min(spare, h * refPriceCents(st, t));
    }
    return Math.max(0, Math.floor(c / 1000) * 1000);
  };
  g.__M1tender = (st: GameState, _seat: SeatId, o: { ticker: string; priceCents: number }, free: number) => (o.priceCents >= 1.15 * refPriceCents(st, o.ticker) ? free : 0);
  g.__MMb = undefined;
  g.__MMrep = undefined;

  const activeIdx = (st: GameState) => ids.map((_, k) => k).filter((k) => st.seats[k]!.status === "active");
  const nwF = (st: GameState, k: number) => eng.netWorth(st, ids[k]!) / 100;
  const bellF = (st: GameState, k: number) => {
    const m = bellMix(st, ids[k]!);
    return (m[0] + m[1] + m[2] + m[3] + m[4] - m[5]) / 100;
  };
  const richest = (st: GameState, f: (st: GameState, k: number) => number): number | null => {
    let best: number | null = null;
    let bw = -Infinity;
    for (const k of activeIdx(st)) {
      const w = f(st, k);
      if (w > bw) (bw = w), (best = k);
    }
    return best;
  };

  let turns = 0;
  let curQ = 0;
  let inQE = false;
  let actions = 0;
  let error: string | null = null;
  let richestAtQ8: number | null = null;
  try {
    while (state.status === "playing" && actions < 3_000_000 && state.clock.quarter <= spec.maxQuarters) {
      const r = driver.step(state);
      if (!r) {
        error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      const si = idx(r.seat);
      const a = r.action as { type: string } & Record<string, any>;
      if (si >= 0 && a.type === "politics/bribe") seats[si]!.bribes += 1;
      if (si >= 0 && a.type === "politics/table" && a.motion?.kind === "noConfidence") seats[si]!.ncTabled += 1;
      for (const e of r.events as Array<{ type: string } & Record<string, any>>) {
        switch (e.type) {
          case "core/turnStarted":
            turns += 1;
            inQE = false;
            break;
          case "core/quarterStep":
            curQ = Number(e.quarter);
            inQE = true;
            break;
          case "core/seatBankrupt": {
            const k = idx(e.seat);
            if (k >= 0) {
              seats[k]!.bankrupt = true;
              seats[k]!.bankruptQ = r.state.clock.quarter;
            }
            break;
          }
          case "politics/mxElection": {
            const vs = ids.map((id) => (e.votes[id] === undefined ? -1 : e.votes[id]));
            elections.push([e.quarter, e.kind, vs, e.npc, e.bar, e.mood, e.guard ? 1 : 0, e.winner ? idx(e.winner) : -1, e.endorse ? idx(e.endorse) : -1, e.endorseDecisive, e.clubDecisive, e.need]);
            break;
          }
          case "politics/mxNC": {
            const k = idx(e.sponsor);
            nc.push([e.quarter, k, e.yes, e.no, e.abstain, e.passed ? 1 : 0, e.pPassBp, e.mood]);
            if (k >= 0 && e.passed) seats[k]!.ncPassed += 1;
            break;
          }
          case "politics/mxLever": {
            const k = idx(e.seat);
            const key = `${e.ticker}:${e.lever}`;
            if (k >= 0) add(seats[k]!.levers, key);
            leverLog.push([e.quarter, k, key, e.eff ?? {}]);
            break;
          }
          case "politics/editorial": {
            const k = idx(e.seat);
            if (k >= 0) add(seats[k]!.levers, "PGZ:slant");
            leverLog.push([r.state.clock.quarter, k, "PGZ:slant", { slant: e.slant }]);
            break;
          }
          case "politics/mxSkimp": {
            const row = [...leverLog].reverse().find((x) => x[1] === idx(e.seat) && x[2].endsWith(":skimp"));
            if (row) row[3].outage = e.outage ? 1 : 0;
            if (e.outage) add(ev, "wardOutage");
            break;
          }
          case "politics/mxUnderwriteFee":
            add(ev, "underwriteFeeF", e.cents / 100);
            add(ev, "underwrittenPassed");
            break;
          case "politics/mxDark": {
            const k = idx(e.seat);
            if (k >= 0) add(seats[k]!.dark, e.tool);
            darkLog.push([e.quarter, k, e.tool, e.exposedRoll ? 1 : 0, { ...(e.effect ?? {}) }]);
            if (e.tool === "strike") stirred[`${e.quarter}|${e.target}`] = k;
            if (e.tool === "arson" && (e.effect?.levels ?? 0) > 0) add(ev, "arsonDark");
            break;
          }
          case "politics/mxExposed": {
            const k = idx(e.seat);
            if (k >= 0) add(seats[k]!.exposed, e.tool);
            add(ev, `exposed:${e.tool}`);
            break;
          }
          case "politics/mxShield": {
            add(ev, "shieldUsed");
            break;
          }
          case "politics/mxGaol": {
            const k = idx(e.seat);
            if (k >= 0) seats[k]!.gaolDark += 1;
            add(ev, "gaolArson");
            break;
          }
          case "politics/mxNominate":
            add(ev, "nominate");
            break;
          case "politics/mxNomineeWon":
            add(ev, "nomineeWon");
            break;
          case "politics/investigationOpened": {
            const k = idx(e.seat);
            if (k >= 0) seats[k]!.investigated += 1;
            add(ev, "investigationOpened");
            break;
          }
          case "politics/investigationClosed": {
            const k = idx(e.seat);
            if (k >= 0) {
              if (e.cleared) seats[k]!.cleared += 1;
              else seats[k]!.convicted += 1;
            }
            add(ev, e.cleared ? "investigationCleared" : "investigationConvicted");
            break;
          }
          case "politics/vote": {
            const res = e.result;
            if (res.spec?.kind === "investigation" && !String(res.reason).startsWith("dropped")) add(ev, `invVote${res.spec.stage}`);
            break;
          }
          case "events/strikeStarted": {
            add(ev, "strike");
            if (inQE && stirred[`${curQ}|${e.ward}`] !== undefined) add(ev, "strikeStirred");
            break;
          }
          case "events/disaster":
            if (e.kind === "riot") add(ev, "riot");
            break;
          case "politics/riot":
            add(ev, "riot");
            break;
          case "politics/outage":
            add(ev, "outage");
            break;
          case "events/buildingDamaged":
            if (e.cause === "arson") add(ev, "arsonAll");
            break;
          case "banking/hmRung":
            if (e.rung === 4) add(ev, "hmRung4");
            break;
          case "events/strikeEnded":
            if (e.reason === "settled") add(ev, "strikeSettled");
            break;
          case "core/quarterEnded": {
            const s = r.state;
            const q = Number(e.quarter);
            moodQ.push(s.modules.politics.mood);
            if (q === 8) richestAtQ8 = richest(s, nwF);
            for (const k of activeIdx(s)) {
              const id = ids[k]!;
              const st = seats[k]!;
              try {
                st.maxN30 = Math.max(st.maxN30, controlledCount(s, id, 30));
              } catch {
                /* */
              }
              st.maxScandal = Math.max(st.maxScandal, s.modules.politics.seats[id]?.scandal ?? 0);
              for (const t of tickersOf(s)) if (held(s, id, t) * 2 > outOf(s, t)) add(st.chairsQ, t);
            }
            // Stirred wards this quarter with no strike started: counted as a miss.
            for (const key of Object.keys(stirred)) if (key.startsWith(`${q}|`)) add(ev, "stirredWard");
            break;
          }
          default:
            break;
        }
      }
      state = r.state;
    }
    if (state.status === "playing" && !error && state.clock.quarter <= spec.maxQuarters) error = `action cap reached at Q${state.clock.quarter}`;
  } catch (e) {
    error = e instanceof Error ? (e.stack ?? e.message).slice(0, 500) : String(e);
  }
  const res = state.result;
  let ending: POutcome["ending"];
  let winner: number | null = null;
  let winnerWasRichest: boolean | null = null;
  let winnerWasRichestBell: boolean | null = null;
  if (error) ending = "error";
  else if (state.status === "playing") ending = "unfinished";
  else {
    const why = String(res?.reason ?? "");
    const m = /elected at the (regular|snap|vacancy) election/.exec(why);
    ending = m ? (m[1] as POutcome["ending"]) : /Mayor/i.test(why) ? "acclaim" : /Monopolist/i.test(why) ? "monopolist" : "lastSolvent";
    winner = res?.winner ? idx(res.winner) : null;
    if (winner !== null && winner >= 0 && ending !== "lastSolvent") {
      winnerWasRichest = richest(state, nwF) === winner;
      winnerWasRichestBell = richest(state, bellF) === winner;
    }
  }
  for (let k = 0; k < ids.length; k++) {
    const st = seats[k]!;
    if (!st.bankrupt && state.seats[k]!.status === "active") {
      st.worth = Math.round(bellF(state, k));
      st.nw = Math.round(nwF(state, k));
    }
    st.hook = { ...((driver.mems[ids[k]!] as MayorMem | undefined)?.stat ?? {}) };
  }
  return {
    seed: spec.seed,
    startPhase: spec.startPhase,
    quarters: state.clock.quarter,
    turns,
    ending,
    reason: String(res?.reason ?? ending),
    winner,
    winnerWasRichest,
    winnerWasRichestBell,
    richestAtQ8,
    error,
    seats,
    elections,
    nc,
    leverLog,
    darkLog,
    moodQ,
    ev,
    ms: Date.now() - t0,
  };
}
