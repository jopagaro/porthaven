/**
 * Edition-3 measurement game (rules edition 3 on the real engine, the shipped AI rivals at normal
 * difficulty). Pure observation: the sim reads hidden state (the cycle phase) for analysis only.
 * The variant flags (`globalThis.__ED3V`) are read by the bundle-time rewrites in ed3-build.ts;
 * without that bundle (vitest, vite-node) they do nothing and the shipped rules play.
 */
import { MODULES, createEngine, makeConfig, netWorthWith, type Engine, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { chairOf, crisisCards, mood as moodOf } from "@lien/engine/src/modules/politics/index";
import { createAiDriver, rivalBrain, RIVALS, type Brain, type RivalId } from "../../ai/src/index";

export const engine: Engine = createEngine(MODULES);

export interface Ed3Variant {
  /** No Motion of No Confidence before Q5. */
  v1?: boolean;
  /** No Confidence needs 4 councillors at +20 (not 3). */
  v2?: boolean;
  /** No player stands at the Q4 election (players first stand at Q8). */
  v4?: boolean;
  /** No Motion of No Confidence before this quarter (v1 is 5). */
  ncFrom?: number;
  /** Probes (not proposals in themselves): Hard Times by phase, the pull divisor, lever points. */
  ht?: Record<string, number>;
  pullDiv?: number;
  endorse?: number;
  club?: number;
}

export const VARIANTS: Readonly<Record<string, Ed3Variant>> = {
  SHIP: {},
  V1: { v1: true },
  V2: { v2: true },
  V3: { v1: true, v2: true },
  V4: { v4: true },
  V5: { v1: true, v2: true, v4: true },
  // Added in this round: V1 + V4 without V2 (is the 4-councillor bar needed?).
  V6: { v1: true, v4: true },
  // Added in this round: no player election of any kind before Q8 (no No Confidence before Q8, none at Q4).
  V7: { ncFrom: 8, v4: true },
  // The shipped rules again (same seeds), run after the bankruptcy-cause tap was refined.
  SHIPB: {},
  // Mood probes: Hard Times −2 / −3 / −6 (Recovery / Contraction / Bust); the pull back to 60 at a twentieth.
  M1: { ht: { recovery: -2, contraction: -3, bust: -6 } },
  M2: { pullDiv: 20 },
  // Lever probes: the Gazette's endorsement +3 (not +5); the Crown Club +10 (not +5).
  L1: { endorse: 3 },
  L2: { club: 10 },
  // Second-round probes: M1 and M2 together; a harsher slump with the slower pull; both lever probes.
  M3: { ht: { recovery: -2, contraction: -3, bust: -6 }, pullDiv: 20 },
  M4: { ht: { recovery: -2, contraction: -4, bust: -8 }, pullDiv: 20 },
  L3: { endorse: 3, club: 10 },
};

export interface Ed3Job {
  variant: string;
  group: string;
  seed: number;
  labels: RivalId[];
  capQ?: number;
}

type Num = Record<string, number>;
const add = (o: Num, k: string, n = 1) => (o[k] = (o[k] ?? 0) + n);

export const LEVER_TICKERS = ["PGZ", "PWW", "GLC", "PTC", "FSI", "HSL", "MBP", "CHR"] as const;

export interface Ed3Result {
  job: Ed3Job;
  tempers: string[];
  ending: string;
  reason: string | null;
  winner: number | null;
  winnerRichest: boolean | null;
  richestAtQ8: number | null;
  turns: number;
  quarter: number;
  actions: number;
  refusals: number;
  ms: number;
  error: string | null;
  /** [quarter, kind, result, winnerIdx, maxVotes, endorsementDecided, clubDecided, endorsementForWinner, clubForWinner, mood, bar] */
  elections: Array<[number, string, string, number, number, number, number, number, number, number, number]>;
  /** No Confidence: [quarter tabled, sponsorIdx] */
  ncTabled: Array<[number, number]>;
  /** No Confidence votes: [quarter, passed 0/1, yes, no] */
  ncVotes: Array<[number, number, number, number]>;
  moodQ: number[];
  phaseQ: string[];
  moneyQ: number[];
  ev: Num;
  /** Automatic motions by kind: tabled / adopted / passed. */
  autoTabled: Num;
  autoAdopted: Num;
  autoPassed: Num;
  /** [quarter, seatIdx, "TICKER:lever"] */
  leverLog: Array<[number, number, string]>;
  /** Per seat, quarters (counted at each quarter-end) holding each lever company's chair. */
  chairQ: Num[];
  /** [quarter, seatIdx, tool, exposed 0/1] */
  darkLog: Array<[number, number, string, number]>;
  /** Distinct crisis cards that touched each seat. */
  cards: number[];
  cardKinds: Num;
  /** [quarter, seatIdx, cause] */
  bankrupt: Array<[number, number, string]>;
  maxLanding: number;
  /** Price (refCents) per ticker: first seen, at Q4, Q12, end. */
  prices: Record<string, [number, number, number, number]>;
  takeovers: number;
  loanAuctions: Num;
  netWorthEnd: number[];
}

export function playEd3(job: Ed3Job): Ed3Result {
  const t0 = Date.now();
  const capQ = job.capQ ?? 60;
  const n = job.labels.length;
  const ids = job.labels;
  const cfg = { ...makeConfig({ seed: job.seed, seatCount: n, seats: ids.map((id, i) => ({ kind: "ai" as const, name: `${id}-${i}` })) }), rulesVersion: 3 };
  const o: Ed3Result = {
    job,
    tempers: ids.map((id) => RIVALS[id].temper ?? "neutral"),
    ending: "unfinished",
    reason: null,
    winner: null,
    winnerRichest: null,
    richestAtQ8: null,
    turns: 0,
    quarter: 0,
    actions: 0,
    refusals: 0,
    ms: 0,
    error: null,
    elections: [],
    ncTabled: [],
    ncVotes: [],
    moodQ: [],
    phaseQ: [],
    moneyQ: [],
    ev: {},
    autoTabled: {},
    autoAdopted: {},
    autoPassed: {},
    leverLog: [],
    chairQ: ids.map(() => ({})),
    darkLog: [],
    cards: ids.map(() => 0),
    cardKinds: {},
    bankrupt: [],
    maxLanding: 0,
    prices: {},
    takeovers: 0,
    loanAuctions: {},
    netWorthEnd: [],
  };
  let state = engine.newGame(cfg);
  const seatIdx = new Map<SeatId, number>(state.seats.map((s, i) => [s.id, i]));
  const idx = (s: string | null | undefined) => (s ? (seatIdx.get(s as SeatId) ?? -1) : -1);
  const brains: Partial<Record<SeatId, Brain>> = {};
  state.seats.forEach((s, i) => (brains[s.id] = rivalBrain(ids[i]!, "normal")));
  const driver = createAiDriver(engine, brains);
  const autoIds = new Map<string, string>();
  const seenCards: Array<Set<string>> = ids.map(() => new Set());
  const pendingDark: Array<[number, number, string, number]> = [];
  const shortCause = new Map<string, string>();
  const worstDrop = new Map<string, [number, string]>();
  const worth = (st: GameState) => st.seats.map((s) => (s.status === "active" ? netWorthWith(MODULES, st, s.id) : -Infinity));
  const richest = (st: GameState) => {
    const w = worth(st);
    let b = -1;
    for (let k = 0; k < w.length; k++) if (b < 0 || w[k]! > w[b]!) b = k;
    return b;
  };
  let lastElection: { kind: string; winner: number } | null = null;
  let lastTurn = state.turn.turnNumber;
  let sinceTurn = 0;
  try {
    while (state.status === "playing" && state.clock.quarter <= capQ) {
      const r = driver.step(state);
      if (!r) throw new Error(`STALL at turn ${state.turn.turnNumber}`);
      o.actions++;
      o.refusals += r.refusals;
      const prev = state;
      state = r.state;
      for (const s of state.seats) {
        const d = (state.ledger.cash[s.id] ?? 0) - (prev.ledger.cash[s.id] ?? 0);
        const w = worstDrop.get(s.id);
        if (d < 0 && (!w || d < w[0])) worstDrop.set(s.id, [d, classify(r.action.type, r.events as GameEvent[], s.id)]);
      }
      const evTypes: string[] = [];
      for (const e of r.events as GameEvent[]) {
        const ee = e as unknown as Record<string, unknown> & { type: string };
        switch (ee.type) {
          case "politics/mayorElection": {
            const el = ee.election as { kind: string; result: string; quarter: number; winner: string | null; votes: Record<string, number>; mood: number; bar: number };
            const lv = (ee.leverDecided as { en: number; cl: number; enW: number; clW: number } | undefined) ?? { en: 0, cl: 0, enW: 0, clW: 0 };
            const mv = Math.max(0, ...Object.values(el.votes).map((x) => x ?? 0));
            o.elections.push([el.quarter, el.kind, el.result, idx(el.winner), mv, lv.en, lv.cl, lv.enW, lv.clW, el.mood, el.bar]);
            if (el.winner && el.result === "elected") lastElection = { kind: el.kind, winner: idx(el.winner) };
            break;
          }
          case "politics/motionTabled": {
            const spec = ee.spec as { kind: string };
            if (spec.kind === "noConfidence") o.ncTabled.push([state.clock.quarter, idx(ee.sponsor as string)]);
            // The council's automatic motions are the crisis kinds tabled with no sponsor (they may be
            // heard in the same step, so the agenda is not read).
            if (ee.sponsor === null && (spec.kind === "rentControl" || spec.kind === "reliefBill" || spec.kind === "policeBudget")) {
              autoIds.set(ee.motion as string, spec.kind);
              add(o.autoTabled, spec.kind);
            }
            break;
          }
          case "politics/motionAdopted": {
            const k = autoIds.get(ee.motion as string) ?? "?";
            add(o.autoAdopted, k);
            break;
          }
          case "politics/vote": {
            const res = ee.result as { id: string; spec: { kind: string }; passed: boolean; yes: number; no: number; quarter: number };
            if (res.spec.kind === "noConfidence") o.ncVotes.push([res.quarter, res.passed ? 1 : 0, res.yes, res.no]);
            if (autoIds.has(res.id) && res.passed) add(o.autoPassed, autoIds.get(res.id)!);
            if (res.spec.kind === "reliefBill") add(o.ev, res.passed ? "reliefPassed" : "reliefRefused");
            if (res.spec.kind === "investigation") add(o.ev, `investigationVote${res.passed ? "Passed" : "Failed"}`);
            break;
          }
          case "politics/leverPulled": {
            const L = ee.lever as { ticker: string; lever: string; seat: string; quarter: number };
            o.leverLog.push([L.quarter, idx(L.seat), `${L.ticker}:${L.lever}`]);
            break;
          }
          case "politics/darkCall": {
            const d: [number, number, string, number] = [state.clock.quarter, idx(ee.seat as string), ee.tool as string, 0];
            o.darkLog.push(d);
            pendingDark.push(d);
            break;
          }
          case "politics/darkExposed": {
            const d = pendingDark.find((x) => x[3] === 0 && x[0] === ee.quarter && x[1] === idx(ee.seat as string) && x[2] === ee.tool);
            if (d) d[3] = 1;
            add(o.ev, `exposed:${ee.tool as string}`);
            break;
          }
          case "politics/riot":
            add(o.ev, "riot");
            break;
          case "events/strikeStarted":
            add(o.ev, "strike");
            add(o.ev, `strikeCause:${ee.cause as string}`);
            break;
          case "politics/strikeBlame":
            // A tenants' strike that ran to its end: the charter holder −3 with every Populist.
            add(o.ev, "strikeRan");
            break;
          case "politics/outage":
            add(o.ev, "outage");
            break;
          case "politics/wardOutage":
            add(o.ev, ee.outage ? "wardOutage" : "wardOutageMissed");
            break;
          case "events/disaster":
            add(o.ev, `disaster:${ee.kind as string}`);
            break;
          case "events/buildingDamaged":
            add(o.ev, `damaged:${ee.cause as string}`);
            break;
          case "politics/crimeWave":
            if (ee.declared) add(o.ev, "crimeWave");
            break;
          case "politics/reliefPaid":
            add(o.ev, "reliefPaid");
            add(o.ev, "reliefPaidCents", ee.cents as number);
            break;
          case "politics/investigationOpened":
            add(o.ev, "investigation");
            break;
          case "politics/indicted":
            add(o.ev, "indicted");
            break;
          case "politics/investigationClosed":
            add(o.ev, ee.cleared ? "invCleared" : "invUpheld");
            break;
          case "politics/fireStopped":
            add(o.ev, "fireStopped");
            break;
          case "bourse/offerClosed":
            add(o.ev, "offerClosed");
            if (ee.success) o.takeovers++;
            break;
          case "bourse/control":
            add(o.ev, "control");
            break;
          case "bourse/squeezeOut":
            add(o.ev, "squeezeOut");
            break;
          case "banking/auctionOpened":
            add(o.loanAuctions, String(ee.purpose));
            break;
          case "property/rentPaid":
            if ((ee.cents as number) > o.maxLanding) o.maxLanding = ee.cents as number;
            break;
          case "bourse/priceUpdate": {
            const t = ee.ticker as string;
            const c = ee.refCents as number;
            const p = (o.prices[t] ??= [c, 0, 0, 0]);
            if (prev.clock.quarter <= 4) p[1] = c;
            if (prev.clock.quarter <= 12) p[2] = c;
            p[3] = c;
            break;
          }
          case "banking/shortfall": {
            // What sank the seat [derived]: the largest fall in its cash this turn (this step included).
            const w = worstDrop.get(ee.seat as string);
            shortCause.set(ee.seat as string, w ? w[1] : classify(r.action.type, r.events as GameEvent[], ee.seat as string));
            break;
          }
          case "core/seatBankrupt": {
            const k = idx(ee.seat as string);
            const cause = shortCause.get(ee.seat as string) ?? `direct:${classify(r.action.type, r.events as GameEvent[], ee.seat as string)}`;
            o.bankrupt.push([prev.clock.quarter, k, cause]);
            break;
          }
          case "core/quarterEnded": {
            o.moneyQ.push(ee.moneySupply as number);
            break;
          }
          case "core/turnStarted": {
            // Crisis cards (sampled at every turn start; answers not needed for the count).
            for (const s of state.seats) {
              if (s.status !== "active") continue;
              const k = seatIdx.get(s.id)!;
              for (const c of crisisCards(state, s.id, [])) {
                if (!seenCards[k]!.has(c.id)) {
                  seenCards[k]!.add(c.id);
                  o.cards[k]!++;
                  add(o.cardKinds, c.kind);
                }
              }
            }
            break;
          }
        }
        evTypes.push(ee.type);
      }
      // The turn's largest fall in cash is read by a shortfall at its close (above), then forgotten.
      if (state.turn.turnNumber !== prev.turn.turnNumber) worstDrop.clear();
      if (evTypes.includes("core/quarterEnded")) {
        // State after the quarter-end: mood, the hidden phase, chairs.
        o.moodQ.push(moodOf(state));
        o.phaseQ.push((state.modules.macro as { phase: string }).phase);
        for (const t of LEVER_TICKERS) {
          const c = chairOf(state, t);
          if (c) add(o.chairQ[idx(c)]!, t);
        }
        if (o.moodQ.length === 8) o.richestAtQ8 = richest(state);
      }
      if (state.turn.turnNumber !== lastTurn) {
        lastTurn = state.turn.turnNumber;
        sinceTurn = 0;
      } else if (++sinceTurn > 20_000) throw new Error(`STALL: 20000 actions in turn ${lastTurn}`);
    }
    o.turns = state.turn.turnNumber;
    o.quarter = state.clock.quarter;
    if (state.status === "over") {
      const res = state.result!;
      o.reason = res.reason ?? null;
      o.winner = idx(res.winner as string);
      const reason = res.reason ?? "";
      if (/Mayor/.test(reason)) {
        o.ending = /No Confidence/.test(reason) ? "snap" : /vacant/.test(reason) ? "vacancy" : /acclamation/.test(reason) ? "acclamation" : "regular";
        if (lastElection && lastElection.winner !== o.winner && o.ending !== "acclamation") o.ending += "?";
      } else o.ending = "lastSolvent";
      if (o.winner !== null && o.winner >= 0 && o.ending !== "lastSolvent") o.winnerRichest = richest(state) === o.winner;
    }
    o.netWorthEnd = worth(state).map((x) => (Number.isFinite(x) ? x : 0));
  } catch (e) {
    o.error = e instanceof Error ? e.message.slice(0, 400) : String(e);
    o.turns = state.turn.turnNumber;
    o.quarter = state.clock.quarter;
  }
  o.ms = Date.now() - t0;
  return o;
}

/** The likely cause of a bankruptcy from what happened in the same step [derived]. */
function classify(action: string, events: GameEvent[], seat: string): string {
  const types = new Set<string>(events.map((e) => e.type));
  const mine = (e: GameEvent) => JSON.stringify(e).includes(`"${seat}"`);
  const is = (e: GameEvent, ...ts: string[]) => ts.includes(e.type) && mine(e);
  if (events.some((e) => is(e, "banking/marginCall", "banking/marginLiquidated", "bourse/marginCall", "bourse/forcedLiquidation"))) return "margin";
  if (events.some((e) => is(e, "bourse/shortRecalled", "bourse/shortCovered"))) return "short";
  if (events.some((e) => e.type === "property/rentPaid" && (e as { payer?: string }).payer === seat)) return "rent";
  if (events.some((e) => e.type === "events/taxCharged" && mine(e))) return "tax square";
  if (events.some((e) => e.type === "events/cardDrawn" && mine(e))) return "card";
  if (events.some((e) => is(e, "banking/loanCalled", "banking/hmDebtSold", "banking/pledgeForfeited"))) return "loan called";
  if (types.has("core/quarterEnded")) return "quarter-end charges (interest, land tax, levies)";
  if (events.some((e) => is(e, "banking/paymentMade", "banking/paymentMissed", "banking/repay", "banking/hmRollover"))) return "loan payment";
  if (types.has("core/landed")) return "landing (other)";
  return action;
}
