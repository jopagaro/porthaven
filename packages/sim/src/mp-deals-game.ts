/**
 * Multiplayer audit 4 (deals, takeovers, control, win paths): one headless game with
 * AI brains in every seat, the instant victories (Mayor, Monopolist) switched on, and
 * a census of everything players do to each other: contracts proposed / signed by kind,
 * tender offers, control changes, payout changes, IPOs, charters, majorities, council
 * control, and the return each seat earns on shares and on land.
 *
 * Optional scripted behaviours (sim-only, applied on top of the stock AI, which never
 * makes a tender offer, swallows a pill or sets a payout):
 *   - raid:    on its own desk the seat bids for control (> 50%) of the listed company that
 *              is cheapest to control, at 1.25 × the reference price (≥ the 1.1 × minimum),
 *              when the escrow fits in cash (+ an MBP loan) and ≤ `raidFrac` of net worth;
 *              it stops at `raidTarget` controlled companies (2 = the Monopolist count).
 *   - extract: a controller sets the payout to 100%.
 *   - defend:  the board's defender (controller, else largest ≥ 20% holder) swallows the
 *              poison pill against any bid by another seat.
 * Every scripted action goes through engine.apply, so the engine's rules are enforced.
 */
import { createAiDriver, type Brain } from "../../ai/src/index";
import { LISTED_COMPANIES, makeConfig, type Action, type Engine, type GameState, type SeatId } from "@lien/engine";
import { activeOffer, minOfferPrice, sharesToControl } from "../../engine/src/modules/bourse/corporate";
import { controllerOf, defenderOf, holdingBp } from "../../engine/src/modules/bourse/ops";
import { refCents } from "../../engine/src/modules/bourse/market";
import { fairValueCents } from "../../engine/src/modules/bourse/company";
import { assessedValue, chartersOf, utilityHolder } from "../../engine/src/modules/property/calc";
import { controlledCount, disposition } from "../../engine/src/modules/politics/council";
import { polR } from "../../engine/src/modules/politics/util";

export interface Scripts {
  raid?: boolean;
  extract?: boolean;
  defend?: boolean;
  raidFrac?: number;
  raidTarget?: number;
  /** Bid as a multiple of the reference price. */
  raidPremium?: number;
  /** Mayor-seeker: lobby the 7 cheapest councillors to +36 (so they stay ≥ +30 after the quarter's 10% decay) when it fits in `mayorFrac` of net worth (cash only), and keep them there. */
  mayor?: boolean;
  mayorFrac?: number;
}

export interface DealsSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain; scripts?: Scripts }>;
  maxQuarters: number;
  engine: Engine;
  victories: Array<"mayor" | "monopolist">;
}

export interface DealsOutcome {
  seed: number;
  labels: string[];
  winner: SeatId | null;
  winnerIdx: number | null;
  reason: string;
  kind: "last" | "mayor" | "monopolist" | "none" | "unfinished" | "error";
  quarters: number;
  turns: number;
  error: string | null;
  bankrupt: boolean[];
  finalNw: number[];
  // Contracts
  proposed: Record<string, number>;
  signed: Record<string, number>;
  rejected: number;
  lapsed: number;
  proposedBy: number[];
  // Bourse corporate
  tenderOffers: number;
  tenderSuccess: number;
  tenderBySeat: number[];
  controlEvents: number;
  pills: number;
  payoutSets: number;
  ipos: number;
  scriptedFails: Record<string, number>;
  // Census at quarter ends
  maxCharters: number;
  seatQtrs3Charters: number;
  seatQtrsUtility: number;
  seatQtrsMaj1: number;
  seatQtrsMaj2: number;
  seatQtrs: number;
  /** Max holding % (bp) of any seat in any listed company, ever. */
  maxStakeBp: number;
  /** Seat-company-quarter count above 50% / 20%. */
  ctlQ: number;
  wcQ: number;
  /** First quarter any seat controlled a listed company (null if never). */
  firstControlQ: number | null;
  /** Max councillors at ≥ +30 for any seat, ever; max control streak. */
  maxCouncil: number;
  maxStreak: number;
  /** Monopolist progress: best simultaneous (charters, utility, majorities) score 0..6 = min(3,ch)+util+min(2,maj). */
  bestMonoScore: number;
  // Returns
  divToSeats: number;
  rentToSeats: number;
  /** Σ over seat-quarter-ends of equity at P_ref and of assessed land value. */
  eqSum: number;
  landSum: number;
  /** Mean P_ref ÷ listing at each quarter end. */
  priceRatio: number[];
  /** Company cash ÷ market cap at the end (retained earnings not in the price). */
  coCashRatio: number;
  /** Per seat: dividends received, and dividends received while controlling the payer. */
  divBySeat: number[];
  divWhileCtl: number[];
  /** Quarter-end checkpoints for "richest at half table": the richest seat when half the seats were gone. */
  halfTableLeader: number | null;
  /** Richest seat at Q20 (≈ 200 turns at 4 seats with 4 rounds a quarter, ~320 at 6). */
  richestAtQ20: number | null;
  turnsAtQ: Record<number, number>;
  /** Closed tender offers: price ÷ fair value at the close, and whether it succeeded. */
  offerCloses: Array<{ pf: number; ok: boolean; pill: boolean }>;
  /** Lobbying + donations spent, per seat (cents). */
  lobbyBySeat: number[];
  /** Hypothetical win conditions: the first quarter-end any solvent seat met each (seat index, quarter, turns so far). */
  hypo: Record<string, { seat: number; q: number; turns: number; leader: boolean } | null>;
}

/** Hypothetical win conditions checked post hoc at every quarter end (the engine's rules are unchanged). */
export const HYPO = ["mono_3c_u_2m", "mono_3c_1m", "mono_2c_2m", "mono_3m", "mono_2c_u_1m", "tycoon50", "tycoon40x2", "council_7at30_1q", "council_7at20", "council_5at30"] as const;

const TICKERS = LISTED_COMPANIES.map((c) => c.ticker);

function classify(draft: { clauses: Array<{ action: { kind: string } }> }): string {
  const k = draft.clauses.map((c) => c.action.kind);
  if (k.includes("loan")) return "loan";
  const deeds = k.filter((x) => x === "transfer_deed").length;
  if (deeds >= 2) return "swap";
  if (deeds === 1) return "deedSale";
  if (k.includes("transfer_shares")) return "shares";
  if (k.includes("rent_share")) return "rentShare";
  return "other";
}

function majorities(state: GameState, seat: SeatId): number {
  let m = 0;
  for (const t of TICKERS) {
    const out = state.shares.outstanding[t] ?? 0;
    if (out > 0 && (state.shares.holdings[seat]?.[t] ?? 0) * 2 > out) m += 1;
  }
  return m;
}

export function playDealsGame(spec: DealsSpec): DealsOutcome {
  const eng = spec.engine;
  const n = spec.seats.length;
  const cfg = makeConfig({
    seed: spec.seed,
    seatCount: n,
    instantVictories: spec.victories,
    seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })),
  });
  let state = eng.newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.seats.forEach((s, i) => (brains[`s${i}` as SeatId] = s.brain));
  const driver = createAiDriver(eng, brains);
  const ids = state.seats.map((s) => s.id);
  const idx = (s: string) => Number(s.slice(1));
  const o: DealsOutcome = {
    seed: spec.seed,
    labels: spec.seats.map((s) => s.label),
    winner: null,
    winnerIdx: null,
    reason: "",
    kind: "unfinished",
    quarters: 0,
    turns: 0,
    error: null,
    bankrupt: ids.map(() => false),
    finalNw: ids.map(() => 0),
    proposed: {},
    signed: {},
    rejected: 0,
    lapsed: 0,
    proposedBy: ids.map(() => 0),
    tenderOffers: 0,
    tenderSuccess: 0,
    tenderBySeat: ids.map(() => 0),
    controlEvents: 0,
    pills: 0,
    payoutSets: 0,
    ipos: 0,
    scriptedFails: {},
    maxCharters: 0,
    seatQtrs3Charters: 0,
    seatQtrsUtility: 0,
    seatQtrsMaj1: 0,
    seatQtrsMaj2: 0,
    seatQtrs: 0,
    maxStakeBp: 0,
    ctlQ: 0,
    wcQ: 0,
    firstControlQ: null,
    maxCouncil: 0,
    maxStreak: 0,
    bestMonoScore: 0,
    divToSeats: 0,
    rentToSeats: 0,
    eqSum: 0,
    landSum: 0,
    priceRatio: [],
    coCashRatio: 0,
    divBySeat: ids.map(() => 0),
    divWhileCtl: ids.map(() => 0),
    halfTableLeader: null,
    richestAtQ20: null,
    turnsAtQ: {},
    lobbyBySeat: ids.map(() => 0),
    offerCloses: [],
    hypo: Object.fromEntries(HYPO.map((h) => [h, null])),
  };
  const listRef: Record<string, number> = {};
  for (const t of TICKERS) {
    const c = state.modules.bourse?.companies?.[t];
    if (c) listRef[t] = c.refE4;
  }
  const scriptedTurn: Record<string, number> = {};
  const scriptedCount: Record<string, number> = {};
  let actions = 0;
  const maxActions = 2_000_000;

  const tryApply = (a: Action, tag: string): boolean => {
    try {
      const r = eng.apply(state, a, { checkInvariants: false });
      state = r.state;
      onEvents(r.events);
      return true;
    } catch (e) {
      o.scriptedFails[tag] = (o.scriptedFails[tag] ?? 0) + 1;
      return false;
    }
  };

  /** One scripted desk action for `seat`, or false. */
  const scripted = (seat: SeatId, sc: Scripts): boolean => {
    const turn = state.turn.turnNumber;
    const key = `${seat}`;
    if (scriptedTurn[key] !== turn) {
      scriptedTurn[key] = turn;
      scriptedCount[key] = 0;
    }
    if ((scriptedCount[key] ?? 0) >= (sc.mayor ? 10 : 3)) return false;
    const mark = () => (scriptedCount[key] = (scriptedCount[key] ?? 0) + 1);
    // Defend: swallow the pill against another seat's bid.
    if (sc.defend) {
      for (const off of Object.values(state.modules.bourse?.offers ?? {})) {
        const c = state.modules.bourse!.companies[off.ticker];
        if (!c || c.pillUsed || off.bidder === seat) continue;
        if (defenderOf(state, off.ticker, off.bidder) !== seat) continue;
        mark();
        if (tryApply({ type: "bourse/poisonPill", seat, ticker: off.ticker } as Action, "pill")) return true;
      }
    }
    // Extract: 100% payout on every company this seat controls.
    if (sc.extract) {
      for (const t of TICKERS) {
        const c = state.modules.bourse?.companies?.[t];
        if (!c || c.municipalised || c.payoutBp === 10000) continue;
        if (controllerOf(state, t) !== seat) continue;
        mark();
        if (tryApply({ type: "bourse/setPayout", seat, ticker: t, payoutBp: 10000 } as Action, "payout")) return true;
      }
    }
    if (sc.mayor) {
      const cs = polR(state).councillors.filter((c) => !c.vacant);
      const L = (c: (typeof cs)[number]) => (c.lobby[seat] ?? 0) / 100;
      // Cost (florins) of lifting a councillor to +32 by lobbying alone: 3√(L/10) is the lobby term.
      const need = cs.map((c) => {
        const d = disposition(state, c, seat);
        if (d >= 34) return { c, cost: 0, have: true };
        const lobbyTerm = 3 * Math.sqrt(L(c) / 10);
        const target = lobbyTerm + (36 - d);
        if (36 - d > 70) return { c, cost: Infinity, have: false };
        const Lstar = 10 * (target / 3) ** 2;
        return { c, cost: Math.max(0, Lstar - L(c)), have: false };
      }).sort((a, b) => a.cost - b.cost);
      const seven = need.slice(0, 7);
      const total = seven.reduce((a, x) => a + x.cost, 0);
      const nw = eng.netWorth(state, seat) / 100;
      const cash = (state.ledger.cash[seat] ?? 0) / 100;
      const have = need.filter((x) => x.have).length;
      // Go when the 7 fit in budget; once 5+ are held, keep topping up.
      if (total > 0 && Number.isFinite(total) && (have >= 5 || total <= (sc.mayorFrac ?? 0.4) * nw) && total <= cash - 100) {
        const x = seven.find((y) => y.cost > 0)!;
        mark();
        return tryApply({ type: "politics/lobby", seat, councillor: x.c.id, cents: Math.ceil(x.cost + 1) * 100 } as Action, "lobby");
      }
    }
    if (sc.raid) {
      const mine = Object.values(state.modules.bourse?.offers ?? {}).some((x) => x.bidder === seat);
      if (mine) return false;
      const target = sc.raidTarget ?? 2;
      if (majorities(state, seat) >= target) return false;
      const nw = eng.netWorth(state, seat);
      const cash = state.ledger.cash[seat] ?? 0;
      let best: { t: string; qty: number; price: number; cost: number } | null = null;
      for (const t of TICKERS) {
        const c = state.modules.bourse?.companies?.[t];
        if (!c || c.municipalised) continue;
        if (activeOffer(state, t)) continue;
        const need = sharesToControl(state, seat, t);
        if (need <= 0) continue;
        const others = (state.shares.outstanding[t] ?? 0) - (state.shares.holdings[seat]?.[t] ?? 0);
        if (need > others) continue;
        const price = Math.max(minOfferPrice(state, t), Math.ceil((sc.raidPremium ?? 1.25) * refCents(c)));
        const cost = price * need;
        if (!best || cost < best.cost) best = { t, qty: need, price, cost };
      }
      if (!best) return false;
      if (best.cost > (sc.raidFrac ?? 0.5) * Math.max(0, nw)) return false;
      const spare = cash - 10_000;
      if (best.cost > spare) {
        const short = best.cost - spare;
        const loans = eng.docket(state, seat).filter((d) => d.action.type === "banking/takeLoan");
        const capacity = loans.length ? Math.max(...loans.map((d) => (d.action as { cents: number }).cents)) : 0;
        if (capacity < short) return false;
        const t0 = loans[0]!.action as { type: string; seat: SeatId; cents: number; quarters: number; pledge?: number[] };
        mark();
        return tryApply({ ...t0, cents: Math.min(capacity, Math.ceil(short / 1000) * 1000), quarters: 8 } as Action, "raidLoan");
      }
      mark();
      return tryApply({ type: "bourse/tenderOffer", seat, ticker: best.t, priceCents: best.price, qty: best.qty } as Action, "tender");
    }
    return false;
  };

  const onEvents = (events: ReadonlyArray<{ type: string } & Record<string, unknown>>) => {
    for (const e of events) {
      switch (e.type) {
        case "core/turnStarted":
          o.turns += 1;
          break;
        case "contracts/proposed": {
          const rec = state.modules.contracts?.contracts?.[e.contract as string] as { draft: { clauses: Array<{ action: { kind: string } }> } } | undefined;
          const k = rec ? classify(rec.draft) : "other";
          o.proposed[k] = (o.proposed[k] ?? 0) + 1;
          o.proposedBy[idx(e.proposer as string)]! += 1;
          break;
        }
        case "contracts/activated": {
          const rec = state.modules.contracts?.contracts?.[e.contract as string] as { draft: { clauses: Array<{ action: { kind: string } }> } } | undefined;
          const k = rec ? classify(rec.draft) : "other";
          o.signed[k] = (o.signed[k] ?? 0) + 1;
          break;
        }
        case "contracts/rejected":
          o.rejected += 1;
          break;
        case "contracts/withdrawn":
          o.lapsed += 1;
          break;
        case "bourse/tenderOffer":
          o.tenderOffers += 1;
          o.tenderBySeat[idx(e.bidder as string)]! += 1;
          break;
        case "bourse/offerClosed":
          if (e.success) o.tenderSuccess += 1;
          break;
        case "bourse/control":
          o.controlEvents += 1;
          break;
        case "bourse/poisonPill":
          o.pills += 1;
          break;
        case "bourse/payoutSet":
          o.payoutSets += 1;
          break;
        case "bourse/ipo":
          o.ipos += 1;
          break;
        case "politics/lobbied":
        case "politics/donated":
          o.lobbyBySeat[idx(e.seat as string)]! += e.cents as number;
          break;
        case "bourse/dividend": {
          const t = e.ticker as string;
          const dps = e.dps as number;
          const ctl = TICKERS.includes(t) ? controllerOf(state, t) : null;
          for (const id of ids) {
            const q = state.shares.holdings[id]?.[t] ?? 0;
            if (q <= 0) continue;
            o.divToSeats += q * dps;
            o.divBySeat[idx(id)]! += q * dps;
            if (ctl === id) o.divWhileCtl[idx(id)]! += q * dps;
          }
          break;
        }
        case "property/rentPaid":
          if ((e.owner as string) !== (e.payer as string) && ids.includes(e.owner as SeatId)) o.rentToSeats += e.cents as number;
          break;
        case "core/quarterEnded":
          quarterCensus(e.quarter as number);
          break;
      }
    }
  };

  const quarterCensus = (q: number) => {
    o.turnsAtQ[q] = o.turns;
    const act = state.seats.filter((s) => s.status === "active");
    let ratio = 0;
    let rn = 0;
    for (const t of TICKERS) {
      const c = state.modules.bourse?.companies?.[t];
      if (c && listRef[t]) {
        ratio += c.refE4 / listRef[t]!;
        rn += 1;
      }
    }
    o.priceRatio.push(rn ? ratio / rn : 0);
    for (const s of act) {
      const id = s.id;
      o.seatQtrs += 1;
      const ch = chartersOf(state, id).length;
      const util = ["waterworks", "gasLight", "telephone", "power"].some((u) => utilityHolder(state, u as never) === id) ? 1 : 0;
      const maj = majorities(state, id);
      if (ch > o.maxCharters) o.maxCharters = ch;
      if (ch >= 3) o.seatQtrs3Charters += 1;
      if (util) o.seatQtrsUtility += 1;
      if (maj >= 1) o.seatQtrsMaj1 += 1;
      if (maj >= 2) o.seatQtrsMaj2 += 1;
      const score = Math.min(3, ch) + util + Math.min(2, maj);
      if (score > o.bestMonoScore) o.bestMonoScore = score;
      for (const t of TICKERS) {
        const bp = holdingBp(state, id, t);
        if (bp > o.maxStakeBp) o.maxStakeBp = bp;
        if (bp > 5000) {
          o.ctlQ += 1;
          if (o.firstControlQ === null) o.firstControlQ = q;
        }
        if (bp >= 2000) o.wcQ += 1;
      }
      try {
        const cc = controlledCount(state, id, 30);
        if (cc > o.maxCouncil) o.maxCouncil = cc;
      } catch {
        /* politics absent */
      }
      const sp = (state.modules.politics as { seats?: Record<string, { controlStreak?: number }> } | undefined)?.seats?.[id];
      if (sp?.controlStreak && sp.controlStreak > o.maxStreak) o.maxStreak = sp.controlStreak;
      let eq = 0;
      for (const t of Object.keys(state.shares.holdings[id] ?? {})) {
        const c = state.modules.bourse?.companies?.[t];
        const qn = state.shares.holdings[id]?.[t] ?? 0;
        if (c && qn > 0) eq += (qn * c.refE4) / 1e4;
      }
      let land = 0;
      for (const l of state.lots) if (l.owner === id) land += assessedValue(state, l.square);
      o.eqSum += eq;
      o.landSum += land;
    }
    // Hypothetical win conditions.
    {
      const nws = act.map((s) => ({ i: idx(s.id), id: s.id, nw: eng.netWorth(state, s.id) }));
      const tot = nws.reduce((a, x) => a + Math.max(0, x.nw), 0);
      const sorted = [...nws].sort((a, b) => b.nw - a.nw);
      const hit = (h: string, seatIdx: number) => {
        if (o.hypo[h] === null) o.hypo[h] = { seat: seatIdx, q, turns: o.turns, leader: sorted[0]?.i === seatIdx };
      };
      for (const s of act) {
        const id = s.id;
        const ch = chartersOf(state, id).length;
        const util = ["waterworks", "gasLight", "telephone", "power"].some((u) => utilityHolder(state, u as never) === id);
        const maj = majorities(state, id);
        if (ch >= 3 && util && maj >= 2) hit("mono_3c_u_2m", idx(id));
        if (ch >= 3 && maj >= 1) hit("mono_3c_1m", idx(id));
        if (ch >= 2 && maj >= 2) hit("mono_2c_2m", idx(id));
        if (maj >= 3) hit("mono_3m", idx(id));
        if (ch >= 2 && util && maj >= 1) hit("mono_2c_u_1m", idx(id));
        try {
          if (controlledCount(state, id, 30) >= 7) hit("council_7at30_1q", idx(id));
          if (controlledCount(state, id, 20) >= 7) hit("council_7at20", idx(id));
          if (controlledCount(state, id, 30) >= 5) hit("council_5at30", idx(id));
        } catch {
          /* politics absent */
        }
      }
      if (act.length >= 3 && sorted[0] && tot > 0 && sorted[0].nw * 2 > tot) hit("tycoon50", sorted[0].i);
      if (act.length >= 2 && sorted[0] && sorted[1] && tot > 0 && sorted[0].nw >= 0.4 * tot && sorted[0].nw >= 2 * Math.max(1, sorted[1].nw)) hit("tycoon40x2", sorted[0].i);
    }
    if (o.halfTableLeader === null && act.length <= Math.ceil(n / 2) && act.length > 1) {
      let b: SeatId | null = null;
      let bv = -Infinity;
      for (const s of act) {
        const v = eng.netWorth(state, s.id);
        if (v > bv) (bv = v), (b = s.id);
      }
      o.halfTableLeader = b ? idx(b) : null;
    }
    if (q === 20 && act.length > 1) {
      let b: SeatId | null = null;
      let bv = -Infinity;
      for (const s of act) {
        const v = eng.netWorth(state, s.id);
        if (v > bv) (bv = v), (b = s.id);
      }
      o.richestAtQ20 = b ? idx(b) : null;
    }
  };

  try {
    while (state.status === "playing" && actions < maxActions && state.clock.quarter <= spec.maxQuarters) {
      // Scripted desk behaviours first (own desk, nothing pending).
      const act = state.turn.active;
      const sc = spec.seats[idx(act)]?.scripts;
      if (sc && state.pending.length === 0 && (state.turn.phase === "desk" || state.turn.phase === "resolve")) {
        if (scripted(act, sc)) {
          actions += 1;
          continue;
        }
      }
      const before = state;
      const r = driver.step(state);
      if (r) for (const e of r.events as Array<{ type: string } & Record<string, unknown>>) {
        if (e.type !== "bourse/offerClosed") continue;
        const off = before.modules.bourse?.offers?.[e.offer as string];
        const c = before.modules.bourse?.companies?.[e.ticker as string];
        if (!off || !c) continue;
        try {
          const fair = fairValueCents(before, e.ticker as string);
          o.offerCloses.push({ pf: off.priceCents / Math.max(1, fair), ok: !!e.success, pill: c.pillUsed });
        } catch {
          /* ignore */
        }
      }
      if (!r) {
        o.error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      state = r.state;
      onEvents(r.events as never);
    }
  } catch (e) {
    o.error = e instanceof Error ? e.message.slice(0, 300) : String(e);
  }
  // Company cash vs market cap at the end.
  {
    let cash = 0;
    let cap = 0;
    for (const t of TICKERS) {
      const c = state.modules.bourse?.companies?.[t];
      if (!c) continue;
      cash += state.ledger.cash[t] ?? 0;
      cap += ((state.shares.outstanding[t] ?? 0) * c.refE4) / 1e4;
    }
    o.coCashRatio = cap > 0 ? cash / cap : 0;
  }
  o.quarters = state.clock.quarter;
  ids.forEach((id, i) => {
    o.bankrupt[i] = state.seats[i]!.status === "bankrupt";
    o.finalNw[i] = state.result?.netWorth?.[id] ?? eng.netWorth(state, id);
  });
  const res = state.result;
  if (o.error) o.kind = "error";
  else if (res) {
    o.winner = res.winner;
    o.winnerIdx = res.winner ? idx(res.winner) : null;
    o.reason = res.reason;
    o.kind = /Mayor/.test(res.reason) ? "mayor" : /Monopolist/.test(res.reason) ? "monopolist" : res.winner ? "last" : "none";
  } else o.kind = "unfinished";
  return o;
}
