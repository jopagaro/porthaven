/**
 * One headless game for the politics audit (mp-mayor-*). Every seat is an AI at `master`
 * (the mp-sim driver and hooks). The harness only measures: it reads hidden state (scandal,
 * councillor books) for the census, never feeds it to a seat.
 *
 * Rules: V0 (today, played out, Mayor + Monopolist) or M1nb (M1's money side without the
 * Closing Bell, Keys, the half-table ending or the contested Mayor: today's Mayor rule of
 * 7 councillors at +30 for 2 quarter-ends; last solvent seat otherwise).
 */
import { makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";
import type { Brain } from "../../ai/src/index";
import { disposition, mayorOf, wardValueShare } from "../../engine/src/modules/politics/council";
import { createSimDriver, newLoanStats } from "./mp-sim-driver";
import { bellMix } from "./mp-sim-game";
import { held, m1Tender, outOf, tickersOf, type SimHooks } from "./mp-sim-hooks";
import { refPriceCents } from "../../ai/src/engine";
import type { SimVariant } from "./mp-sim-variants";

type Num = Record<string, number>;
const add = (o: Num, k: string, v = 1) => void (o[k] = (o[k] ?? 0) + v);

/** Per seat, per quarter-end: [q, n30, n20, n10, propVotes, mean13, bloc7, ward, lobby, don, rep, bonus, scandalTerm, other, b7ward, b7money, b7bonus, b7rest, reputation, scandal, worthF, cashF] */
export type QRow = number[];

export interface MSeat {
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  worth: number;
  firstQ: Record<string, number | null>; // "4".."7" → first quarter with ≥ k councillors at +30
  maxN30: number;
  qWith4: number; // quarter-ends with ≥ 4 at +30
  streak1: number; // quarter-ends with ≥ 7 at +30
  spend: Num; // florins by politics channel
  acts: Num; // politics action counts by type (planner + hook)
  hookActs: number;
  bonus: Num; // gross one-off points by source
  lost: { money: number; bonus: number; spendF: number; n: number }; // influence wiped by a councillor's replacement
  routes: Num; // councillor-quarters at ≥ +30 by dominant term
  scandalUp: Num; // scandal added by reason category
  maxScandal: number;
  thresholds: Num;
  investigated: number;
  investigationsSponsored: number;
  cleared: number;
  audits: number;
  auditFines: number;
  minRep: number;
  maxRep: number;
  rows: QRow[];
}

export interface MOutcome {
  seed: number;
  startPhase: string;
  quarters: number;
  turns: number;
  ending: "mayor" | "monopolist" | "lastSolvent" | "unfinished" | "error";
  reason: string;
  winner: number | null;
  winnerWasRichest: boolean | null;
  error: string | null;
  seats: MSeat[];
  moodQ: number[]; // mood at each quarter-end
  mayorTraits: string[][]; // the NPC Mayor's traits at each quarter-end
  mood: Num; // Σ mood deltas by cause
  moodNeg: Num;
  ev: Num; // event counts
  motions: Record<string, [number, number, number, number]>; // kind → [heard by seat, passed by seat, heard by event, passed by event]
  elections: { held: number; incumbentsLost: number; councillors: number };
  hypo: Array<[number, number[], number]>; // [q, votes by seat (proposed rule), NPC votes]
  ms: number;
}

const ANTI = new Set(["rentControl", "landTaxUp", "investigation", "franchiseRevocation"]);
void ANTI;

function moodCause(reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes("outage")) return "outage";
  if (r.startsWith("strikebreakers")) return "strikebreakers";
  if (r.startsWith("strike")) return "strike";
  if (r.includes("rate rise")) return "rateRise";
  if (r.includes("riot")) return "riot";
  if (r.includes("influenza")) return "influenza";
  if (r.includes("disaster")) return "disaster";
  if (r.includes("grieving")) return "grieving";
  if (r === "boom") return "boom";
  if (r.includes("foreclosure")) return "foreclosure";
  if (r.includes("land-tax")) return "landTaxCut";
  if (r.includes("holiday")) return "publicHoliday";
  if (r.startsWith("gazette")) return "gazette";
  if (/tram|power|harbour|airship|library|sewer/.test(r)) return "infrastructure";
  return r.split(":")[0]!.slice(0, 24);
}

function scandalCause(reason: string): string {
  const r = reason.toLowerCase();
  if (r.includes("bribe")) return "bribe";
  if (r.includes("investigation")) return "investigation";
  if (r.includes("outage")) return "outage";
  if (r.includes("police")) return "policePayoff";
  if (r.includes("pardon")) return "pardon";
  if (r.includes("exposes")) return "exposed";
  if (r.includes("strikebreak")) return "strikebreakers";
  if (r.startsWith("bourse")) return "bourse";
  if (r.startsWith("banking")) return "banking";
  if (r.startsWith("contracts")) return "contracts";
  return r.split(":")[0]!.slice(0, 24);
}

export interface MSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain; hooks: SimHooks }>;
  maxQuarters: number;
  engine: Engine;
  variant: SimVariant;
  startPhase: string;
}

export function playMayorGame(spec: MSpec): MOutcome {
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
  const idx = (s: string) => ids.indexOf(s as SeatId);
  const brains: Partial<Record<SeatId, Brain>> = {};
  const hooks: Partial<Record<SeatId, SimHooks>> = {};
  const labels: Partial<Record<SeatId, string>> = {};
  spec.seats.forEach((s, i) => {
    brains[ids[i]!] = s.brain;
    hooks[ids[i]!] = s.hooks;
    labels[ids[i]!] = s.label;
  });
  const driver = createSimDriver(eng, brains, hooks, labels, newLoanStats());
  const seats: MSeat[] = spec.seats.map((s) => ({
    label: s.label, bankrupt: false, bankruptQ: null, worth: 0, firstQ: { "4": null, "5": null, "6": null, "7": null }, maxN30: 0, qWith4: 0, streak1: 0,
    spend: {}, acts: {}, hookActs: 0, bonus: {}, lost: { money: 0, bonus: 0, spendF: 0, n: 0 }, routes: {}, scandalUp: {}, maxScandal: 0, thresholds: {},
    investigated: 0, investigationsSponsored: 0, cleared: 0, audits: 0, auditFines: 0, minRep: 100, maxRep: 0, rows: [],
  }));
  const mood: Num = {};
  const moodNeg: Num = {};
  const ev: Num = {};
  const motions: MOutcome["motions"] = {};
  const elections = { held: 0, incumbentsLost: 0, councillors: 0 };
  const moodQ: number[] = [];
  const mayorTraits: string[][] = [];
  const hypo: MOutcome["hypo"] = [];
  const sponsorOf: Record<string, number> = {};

  // ---- Taps from mp-mayor-patches.
  const g = globalThis as Record<string, unknown>;
  // The M1 harness rules, as in mp-sim-game: R3 claw-back from recent rent receivers, the R9 Chair's credit proxy, R10 tender answers.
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
  g.__M1tender = (st: GameState, seat: SeatId, o: { bidder: SeatId; ticker: string; priceCents: number }, free: number) => m1Tender(st, seat, o, free);
  g.__MMb = (src: string, seat: string, pts: number, _c: string, kind: string) => {
    const k = idx(seat);
    if (k >= 0) add(seats[k]!.bonus, src, pts);
    if (src.startsWith("antag")) add(ev, `antag:${kind}:${src.slice(5)}`, pts);
  };
  g.__MMrep = (st: GameState, old: { lobby: Record<string, number>; donations: Record<string, number>; bonus: Record<string, number> }, why: string) => {
    add(ev, `replaced:${why}`);
    for (let k = 0; k < ids.length; k++) {
      const id = ids[k]!;
      if (st.seats[k]?.status !== "active") continue;
      const L = old.lobby[id] ?? 0;
      const D = old.donations[id] ?? 0;
      const B = old.bonus[id] ?? 0;
      if (!L && !D && !B) continue;
      const m = 3 * Math.sqrt(L / 1000) + 2 * Math.sqrt(D / 1000);
      const s = seats[k]!;
      s.lost.money += m;
      s.lost.bonus += B / 1000;
      s.lost.spendF += (L + D) / 100;
      s.lost.n += 1;
    }
  };

  const activeIdx = (st: GameState) => ids.map((_, k) => k).filter((k) => st.seats[k]!.status === "active");
  const worthF = (st: GameState, id: SeatId) => {
    const m = bellMix(st, id);
    return (m[0] + m[1] + m[2] + m[3] + m[4] - m[5]) / 100;
  };
  const richest = (st: GameState): number | null => {
    let best: number | null = null;
    let bw = -Infinity;
    for (const k of activeIdx(st)) {
      const w = worthF(st, ids[k]!);
      if (w > bw) (bw = w), (best = k);
    }
    return best;
  };

  function census(st: GameState, q: number): void {
    const pol = st.modules.politics;
    const cs = pol.councillors.filter((c) => !c.vacant);
    const act = activeIdx(st);
    const mayor = mayorOf(st);
    moodQ.push(pol.mood);
    mayorTraits.push(mayor ? [...mayor.traits] : []);
    // Proposed MAYORALTY §2 election: each councillor votes for the player it favours most if ≥ +10, else the NPC incumbent.
    const votes = ids.map(() => 0);
    let npc = 0;
    const dTab: number[][] = cs.map((c) => ids.map((id, k) => (act.includes(k) ? disposition(st, c, id) : -999)));
    for (let ci = 0; ci < cs.length; ci++) {
      let bk = -1;
      let bd = -Infinity;
      for (const k of act) if (dTab[ci]![k]! > bd) (bd = dTab[ci]![k]!), (bk = k);
      if (bk >= 0 && bd >= 10 && (pol.seats[ids[bk]!]?.reputation ?? 50) >= 20) votes[bk]! += 1;
      else npc += 1;
    }
    hypo.push([q, votes, npc]);
    for (const k of act) {
      const id = ids[k]!;
      const sp = pol.seats[id]!;
      const s = seats[k]!;
      let n30 = 0;
      let n20 = 0;
      let n10 = 0;
      let sum = 0;
      const t = [0, 0, 0, 0, 0, 0, 0]; // ward, lobby, don, rep, bonus, scandal, other
      const per: Array<{ d: number; w: number; m: number; b: number; r: number }> = [];
      for (let ci = 0; ci < cs.length; ci++) {
        const c = cs[ci]!;
        const d = dTab[ci]![k]!;
        const ward = c.ward !== null ? 40 * wardValueShare(st, id, c.ward) : 0;
        const lob = 3 * Math.sqrt((c.lobby[id] ?? 0) / 1000);
        const don = 2 * Math.sqrt((c.donations[id] ?? 0) / 1000);
        const rep = (sp.reputation - 50) / 10;
        const bon = (c.bonus[id] ?? 0) / 1000;
        const sc = -(sp.scandal / 5) * (c.traits.includes("reformer") ? 2 : 1);
        const other = (q < sp.investigatedUntil ? -10 : 0) + (q < sp.celebratedUntil ? 5 : 0);
        t[0]! += ward;
        t[1]! += lob;
        t[2]! += don;
        t[3]! += rep;
        t[4]! += bon;
        t[5]! += sc;
        t[6]! += other;
        sum += d;
        if (d >= 30) n30++;
        if (d >= 20) n20++;
        if (d >= 10) n10++;
        per.push({ d, w: ward, m: lob + don, b: bon, r: rep + sc + other });
        if (d >= 30) {
          const pos = [ward, lob + don, Math.max(0, bon), Math.max(0, rep)];
          const names = ["ward", "money", "bonus", "rep"];
          let bi = 0;
          for (let i = 1; i < 4; i++) if (pos[i]! > pos[bi]!) bi = i;
          add(s.routes, names[bi]!);
          if (ward >= 30) add(s.routes, "wardAlone");
          if (lob + don >= 30) add(s.routes, "moneyAlone");
        }
      }
      per.sort((a, b) => b.d - a.d);
      const b7 = per.slice(0, 7);
      const mean = (f: (x: (typeof per)[number]) => number) => b7.reduce((a, x) => a + f(x), 0) / Math.max(1, b7.length);
      const w = worthF(st, id);
      s.rows.push([q, n30, n20, n10, votes[k]!, sum / Math.max(1, cs.length), mean((x) => x.d), ...t, mean((x) => x.w), mean((x) => x.m), mean((x) => x.b), mean((x) => x.r), sp.reputation, sp.scandal, Math.round(w), Math.round((st.ledger.cash[id] ?? 0) / 100)]);
      s.maxN30 = Math.max(s.maxN30, n30);
      for (const kk of [4, 5, 6, 7]) if (n30 >= kk && s.firstQ[String(kk)] === null) s.firstQ[String(kk)] = q;
      if (n30 >= 4) s.qWith4 += 1;
      if (n30 >= 7) s.streak1 += 1;
      s.maxScandal = Math.max(s.maxScandal, sp.scandal);
      s.minRep = Math.min(s.minRep, sp.reputation);
      s.maxRep = Math.max(s.maxRep, sp.reputation);
    }
  }

  let turns = 0;
  let actions = 0;
  let error: string | null = null;
  let ending: MOutcome["ending"] | null = null;
  let winner: number | null = null;
  let winnerWasRichest: boolean | null = null;
  try {
    while (state.status === "playing" && actions < 3_000_000 && state.clock.quarter <= spec.maxQuarters) {
      const r = driver.step(state);
      if (!r) {
        error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      const si = idx(r.seat);
      const a = r.action;
      if (si >= 0 && (a.type.startsWith("politics/") || a.type === "banking/payPoliceChief" || a.type === "banking/hireBodyguards" || a.type.startsWith("events/concede") || a.type === "events/hireStrikebreakers")) {
        add(seats[si]!.acts, a.type);
        if (r.hook) seats[si]!.hookActs += 1;
      }
      for (const e of r.events as Array<{ type: string } & Record<string, any>>) {
        switch (e.type) {
          case "core/turnStarted":
            turns += 1;
            break;
          case "core/seatBankrupt": {
            const k = idx(e.seat);
            if (k >= 0) {
              seats[k]!.bankrupt = true;
              seats[k]!.bankruptQ = r.state.clock.quarter;
            }
            break;
          }
          case "politics/moodChanged": {
            const c = moodCause(String(e.reason));
            add(mood, c, e.delta);
            if (e.delta < 0) add(moodNeg, c, -e.delta);
            break;
          }
          case "politics/lobbied":
          case "politics/donated":
          case "politics/bribed":
          case "politics/campaignSpent":
          case "politics/mayorBacked": {
            const k = idx(e.seat);
            if (k >= 0) add(seats[k]!.spend, e.type.slice(9), e.cents / 100);
            if (e.type === "politics/bribed" && e.reported) add(ev, "bribeReported");
            break;
          }
          case "politics/editorial":
            add(ev, "editorial");
            break;
          case "politics/motionTabled": {
            sponsorOf[e.motion] = e.sponsor ? idx(e.sponsor) : -1;
            const k = e.sponsor ? idx(e.sponsor) : -1;
            if (k >= 0) {
              add(seats[k]!.spend, "filing", e.bidCents / 100);
              if (e.spec?.kind === "investigation") seats[k]!.investigationsSponsored += 1;
            }
            add(ev, e.sponsor ? "tabledBySeat" : "tabledByEvent");
            break;
          }
          case "politics/vote": {
            const res = e.result;
            const kind = String(res.spec?.kind ?? "?") + (res.spec?.kind === "investigation" ? `${res.spec.stage}` : "");
            const row = (motions[kind] ??= [0, 0, 0, 0]);
            const bySeat = res.sponsor !== null;
            if (String(res.reason).startsWith("dropped")) add(ev, "motionDropped");
            else {
              row[bySeat ? 0 : 2] += 1;
              if (res.passed) row[bySeat ? 1 : 3] += 1;
              if (res.vetoed) add(ev, "vetoed");
            }
            break;
          }
          case "politics/electionResult":
            elections.councillors += 1;
            if (!e.incumbentWon) elections.incumbentsLost += 1;
            break;
          case "politics/mayorElected":
            add(ev, "mayorElected");
            break;
          case "politics/byElection":
            add(ev, "byElection");
            break;
          case "politics/councillorResigned":
            add(ev, "councillorExposed");
            break;
          case "politics/censured":
            add(ev, "censured");
            break;
          case "politics/pardonCharged":
            add(ev, "pardon");
            break;
          case "politics/riot":
            add(ev, "riotPolitics");
            break;
          case "politics/outage":
            add(ev, `outage:${e.utility}`);
            add(ev, "outage");
            break;
          case "politics/upkeep":
            if (!e.paid) add(ev, "upkeepSkipped");
            break;
          case "politics/scandalChanged": {
            const k = idx(e.seat);
            if (k >= 0 && e.delta > 0) add(seats[k]!.scandalUp, scandalCause(String(e.reason)), e.delta);
            break;
          }
          case "politics/scandalThreshold": {
            const k = idx(e.seat);
            if (k >= 0) add(seats[k]!.thresholds, String(e.threshold));
            break;
          }
          case "politics/investigationOpened": {
            const k = idx(e.seat);
            if (k >= 0) seats[k]!.investigated += 1;
            add(ev, "investigationOpened");
            break;
          }
          case "politics/investigationClosed": {
            const k = idx(e.seat);
            if (k >= 0 && e.cleared) seats[k]!.cleared += 1;
            add(ev, e.cleared ? "investigationCleared" : "investigationConvicted");
            break;
          }
          case "politics/audited": {
            const k = idx(e.seat);
            if (k >= 0) {
              seats[k]!.audits += 1;
              seats[k]!.auditFines += e.fineCents / 100;
            }
            add(ev, "audit");
            break;
          }
          case "politics/indicted":
            add(ev, "indicted");
            break;
          case "politics/compulsoryPurchase":
            add(ev, "compulsoryPurchase");
            break;
          case "politics/franchiseRevoked":
            add(ev, "franchiseRevoked");
            break;
          case "politics/tenderAwarded":
            add(ev, "tenderAwarded");
            break;
          case "events/strikeStarted":
            add(ev, "strike");
            add(ev, `strike:${e.cause}`);
            break;
          case "events/strikeEnded":
            if (e.reason === "conceded" || e.reason === "strikebreakers") add(ev, `strikeEnded:${e.reason}`);
            break;
          case "events/disaster":
            add(ev, `disaster:${e.kind}`);
            break;
          case "events/breakIn":
            add(ev, "breakIn");
            break;
          case "banking/hmRung":
            add(ev, `hmRung${e.rung}`);
            break;
          case "core/quarterEnded": {
            const q = Number(e.quarter);
            if (q % 4 === 0) elections.held += 1;
            census(r.state, q);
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
    error = e instanceof Error ? (e.stack ?? e.message).slice(0, 400) : String(e);
  }
  const res = state.result;
  if (error) ending = "error";
  else if (state.status === "playing") {
    ending = "unfinished";
    winner = richest(state);
  } else {
    const why = String(res?.reason ?? "");
    ending = /Mayor/i.test(why) ? "mayor" : /Monopolist/i.test(why) ? "monopolist" : "lastSolvent";
    winner = res?.winner ? idx(res.winner) : null;
    if (ending === "mayor" || ending === "monopolist") winnerWasRichest = richest(state) === winner;
  }
  for (let k = 0; k < ids.length; k++) {
    const st = seats[k]!;
    if (!st.bankrupt && state.seats[k]!.status === "active") st.worth = Math.round(worthF(state, ids[k]!));
  }
  return {
    seed: spec.seed,
    startPhase: spec.startPhase,
    quarters: state.clock.quarter,
    turns,
    ending: ending!,
    reason: String(res?.reason ?? ending),
    winner,
    winnerWasRichest,
    error,
    seats,
    moodQ,
    mayorTraits,
    mood,
    moodNeg,
    ev,
    motions,
    elections,
    hypo,
    ms: Date.now() - t0,
  };
}
