/**
 * AI stand-ins for the Mayoralty study (b-mayor-spec.md §7). Every seat is the stock planner at
 * `master` plus sim-only hooks for the moves the planner never makes: the civic module (close an
 * election, table No Confidence, oppose, block, nominate, default levers) and the archetypes'
 * programmes. Hooks read only what a LAN client of that seat could see: a rival's disposition is
 * read with his hidden scandal (below 25) treated as 0; mood, agenda, stances, endorsements,
 * levers, exposures and the share register are public; other seats' dark acts are never read.
 */
import { RIVALS, buildView, type Brain, type Personality, type RivalId } from "../../ai/src/index";
import { charterHolder, councillorViews, disposition, polR, refPriceCents, type Action, type GameState, type SeatId } from "../../ai/src/engine";
import { controlledCount, moneyInfluence, pPass } from "../../engine/src/modules/politics/council";
import { PROJECTS } from "../../engine/src/modules/politics/constants";
import { WARDS } from "../../engine/src/core/board";
import { activeOffer, minOfferPrice } from "../../engine/src/modules/bourse/corporate";
import { archetypePersonality } from "./mp-strat-archetypes";
import { RIVAL_LABELS, held, m1Banned, outOf, simPersonality, type SimCtx, type SimHooks, type SimMem } from "./mp-sim-hooks";
import { CO_WARD, electionBar, electionExtra, electionQuarter, isChair, mxR, ncTableProblem, seatsNeeded, standing, tallyWinner, tallyWith, type Tally } from "./mp-mayor-rules";
import type { SimVariant } from "./mp-sim-variants";

export const MAYOR_ARCH = ["land", "landLev", "market", "politician", "boss", "balanced", "financier"] as const;
/** Smoke-test only: a market player that buys the other political chairs (PTC, FSI, HSL, PWW, GLC). */
export type MayorLabel = (typeof MAYOR_ARCH)[number] | RivalId | "market2";

const LL = (): Record<string, any> => ((globalThis as { __LL?: Record<string, any> }).__LL ?? {});

export function mayorPersonality(label: MayorLabel, v: SimVariant): Personality {
  switch (label) {
    case "land":
    case "landLev":
    case "balanced":
    case "politician":
      return archetypePersonality(label);
    case "market":
    case "market2":
      return { ...archetypePersonality("balanced"), name: "Market magnate" };
    case "boss":
      return { ...archetypePersonality("dev40"), name: "Boss" };
    case "financier":
      return simPersonality("financier", v);
    default:
      return simPersonality(label as never, v);
  }
}

// ------------------------------------------------------------------ memory and helpers

export interface MayorMem extends SimMem {
  idleTurn?: number;
  postIdle?: string;
  spentQ?: { q: number; f: number; cap?: number }; // hook political spend this quarter (florins)
  blockQ?: { q: number; cap: number; spent: number };
  phase?: "L" | "M" | "P";
  corranYear?: number;
  bribed?: Record<string, number>; // motion → florins
  marchettiQ?: number;
  ncProbe?: string;
  saveFor?: { q: number; f: number };
  stat?: Record<string, number>;
}
type C = SimCtx & { mem: MayorMem };

const cashOf = (st: Readonly<GameState>, s: string) => st.ledger.cash[s as SeatId] ?? 0;
const actives = (st: Readonly<GameState>) => st.seats.filter((s) => s.status === "active").map((s) => s.id);
const stat = (mem: MayorMem, k: string) => void ((mem.stat ??= {})[k] = (mem.stat[k] ?? 0) + 1);

/** A rival's disposition as `viewer` sees it: his hidden scandal (< 25) read as 0. */
function visD(st: Readonly<GameState>, c: any, target: SeatId, viewer: SeatId): number {
  const d = disposition(st, c, target);
  if (target === viewer) return d;
  const sc = st.modules.politics.seats[target]?.scandal ?? 0;
  if (sc <= 0 || sc >= 25) return d;
  return Math.min(50, d + (sc / 5) * (c.traits.includes("reformer") ? 2 : 1));
}
function visScore(st: Readonly<GameState>, c: any, s: SeatId, viewer: SeatId): number {
  return visD(st, c, s, viewer) + electionExtra(st, s);
}
function project(st: Readonly<GameState>, viewer: SeatId): { t: Tally; win: SeatId | null } {
  const t = tallyWith(st, polR(st).mayor, (c, s) => visScore(st, c, s, viewer), electionBar(st));
  return { t, win: tallyWinner(st, t).seat };
}

/** Florins of lobbying (dL) and donations (dD) that lift money influence to `need`, greedy in chunks. */
function topUp(Lc: number, Dc: number, need: number): { dL: number; dD: number } | null {
  let L = Lc / 100;
  let D = Dc / 100;
  const m = () => 3 * Math.sqrt(L / 10) + 2 * Math.sqrt(D / 10);
  if (m() >= need) return { dL: 0, dD: 0 };
  const est = Math.max(10, (need * need - m() * m()) / 1.3);
  const chunk = Math.max(5, est / 24);
  let dL = 0;
  let dD = 0;
  for (let i = 0; i < 120 && m() < need; i++) {
    const gL = 3 * (Math.sqrt((L + chunk) / 10) - Math.sqrt(L / 10));
    const gD = 2 * (Math.sqrt((D + chunk) / 10) - Math.sqrt(D / 10));
    if (gL >= gD) (L += chunk), (dL += chunk);
    else (D += chunk), (dD += chunk);
  }
  return m() >= need ? { dL: Math.ceil(dL), dD: Math.ceil(dD) } : null;
}

/** Cost (florins) for `seat` to lift its own disposition at c to `target`, and the first payment. */
function raise(st: Readonly<GameState>, c: any, seat: SeatId, target: number): { cost: number; dL: number; dD: number } {
  const d = disposition(st, c, seat);
  if (d >= target) return { cost: 0, dL: 0, dD: 0 };
  if (target > 49.5) return { cost: Infinity, dL: 0, dD: 0 };
  const m0 = moneyInfluence(st, c, seat);
  const t = topUp(c.lobby[seat] ?? 0, c.donations[seat] ?? 0, m0 + (target - d) + 0.05);
  if (!t) return { cost: Infinity, dL: 0, dD: 0 };
  return { cost: t.dL + t.dD, dL: t.dL, dD: t.dD };
}
function payAction(seat: SeatId, cid: string, r: { dL: number; dD: number }, capF = Infinity): Action | null {
  if (r.dL >= 1) return { type: "politics/lobby", seat, councillor: cid, cents: Math.max(100, Math.round(Math.min(r.dL, capF)) * 100) } as Action;
  if (r.dD >= 1) return { type: "politics/donate", seat, councillor: cid, cents: Math.max(100, Math.round(Math.min(r.dD, capF)) * 100) } as Action;
  return null;
}
function affordable(st: Readonly<GameState>, seat: SeatId, f: number): boolean {
  return f * 100 <= cashOf(st, seat);
}

// ------------------------------------------------------------------ civic module (§7.2)

/** The cheapest set of councillors that makes `me` win an election held now; null if none. */
function closePlan(c: C): { cost: number; first: { cid: string; r: { dL: number; dD: number } } | null } | null {
  const st = c.state;
  const me = c.seat;
  if (!standing(st, me)) return null;
  const { t, win } = project(st, me);
  const bar = electionBar(st);
  const npc = polR(st).mayor;
  const rows: Array<{ cid: string; from: string | null; cost: number; r: { dL: number; dD: number } }> = [];
  let robust = 0;
  for (const x of polR(st).councillors) {
    if (x.vacant || x.id === npc) continue;
    let best = -Infinity;
    for (const s of actives(st)) if (s !== me && standing(st, s)) best = Math.max(best, visScore(st, x, s as SeatId, me));
    const mine = visScore(st, x, me, me);
    const tgt = Math.max(bar + 2, best + 2);
    if (t.voteOf[x.id] === me && mine >= tgt) {
      robust++;
      continue;
    }
    const r = raise(st, x, me, tgt - electionExtra(st, me));
    if (!Number.isFinite(r.cost)) continue;
    rows.push({ cid: x.id, from: t.voteOf[x.id] === me ? "fragile" : (t.voteOf[x.id] ?? null), cost: r.cost, r });
  }
  if (win === me && robust >= seatsNeeded(st)) return null;
  rows.sort((a, b) => a.cost - b.cost || (a.cid < b.cid ? -1 : 1));
  const votes = { ...t.votes };
  let npcV = t.npc;
  let robustV = robust;
  let cost = 0;
  for (const r of rows) {
    if (r.from !== "fragile") {
      votes[me] = (votes[me] ?? 0) + 1;
      if (r.from === null) npcV -= 1;
      else votes[r.from] = (votes[r.from] ?? 0) - 1;
    }
    robustV += 1;
    cost += r.cost;
    const w = tallyWinner(st, { votes, npc: npcV, voteOf: {}, endorseDecisive: 0, clubDecisive: 0 });
    if (w.seat === me && (robustV >= seatsNeeded(st) || w.byGuard)) return { cost, first: { cid: rows[0]!.cid, r: rows[0]!.r } };
  }
  return null;
}

function closer(c: C, frac = 0.5): Action | null {
  const plan = closePlan(c);
  if (!plan || !plan.first) return null;
  const cash = cashOf(c.state, c.seat) / 100;
  if (plan.cost > frac * cash - 50) return null;
  stat(c.mem, "close");
  return payAction(c.seat, plan.first.cid, plan.first.r);
}

function ncMotion(st: Readonly<GameState>, kind: "own" | "rival", me: SeatId) {
  return polR(st).agenda.find((m) => (m.spec as { kind: string }).kind === "noConfidence" && (kind === "own" ? m.sponsor === me : m.sponsor !== me));
}

function fakeNC(st: Readonly<GameState>, me: SeatId): any {
  return { id: "probe", spec: { kind: "noConfidence" }, sponsor: me, bidCents: LL().ncFeeCents ?? 15000, tabledQuarter: st.clock.quarter, tabledTurn: st.turn.turnNumber, seq: 0, stances: {}, bribes: [], editorial: 0, editorialBy: null };
}

function tableNC(c: C, minP = 0.4): Action | null {
  const st = c.state;
  const me = c.seat;
  const ll = LL();
  if (!ll.noConf) return null;
  const sp = st.modules.politics.seats[me];
  if (!sp || sp.lastTabledQuarter === st.clock.quarter || sp.reputation < 20 || sp.frozen) return null;
  if (cashOf(st, me) < (ll.ncFeeCents ?? 15000) + 5000) return null;
  if (ncTableProblem(st, me)) return null;
  const tq = `${st.turn.turnNumber}`;
  const first = c.mem.ncProbe !== tq;
  c.mem.ncProbe = tq;
  if (first) stat(c.mem, "ncEligible");
  const plan = closePlan(c);
  const winsNow = project(st, me).win === me;
  if (!winsNow && (!plan || plan.cost > 0.5 * (cashOf(st, me) / 100 - (ll.ncFeeCents ?? 15000) / 100) - 50)) {
    if (first) stat(c.mem, "ncNoPlan");
    return null;
  }
  if (pPass(st, fakeNC(st, me)) < minP) {
    if (first) stat(c.mem, "ncLowP");
    return null;
  }
  stat(c.mem, "tableNC");
  return { type: "politics/table", seat: me, motion: { kind: "noConfidence" } } as unknown as Action;
}

function oppose(c: C): Action | null {
  const st = c.state;
  const m = ncMotion(st, "rival", c.seat);
  if (!m || m.stances[c.seat] !== undefined || !m.sponsor) return null;
  const { t } = project(st, c.seat);
  if ((t.votes[m.sponsor] ?? 0) < seatsNeeded(st) - 1) return null;
  stat(c.mem, "oppose");
  return { type: "politics/stance", seat: c.seat, motion: m.id, stance: -1 } as Action;
}

function block(c: C): Action | null {
  const st = c.state;
  const me = c.seat;
  const q = st.clock.quarter;
  const cash = cashOf(st, me) / 100;
  if (cash < 200) return null;
  const b = c.mem.blockQ && c.mem.blockQ.q === q ? c.mem.blockQ : (c.mem.blockQ = { q, cap: 0.25 * cash, spent: 0 });
  const room = Math.min(200, b.cap - b.spent, cash - 200);
  if (room < 5) return null;
  const { t, win } = project(st, me);
  if (!win || win === me) return null;
  let best: { cid: string; cost: number; r: { dL: number; dD: number } } | null = null;
  for (const x of polR(st).councillors) {
    if (x.vacant || t.voteOf[x.id] !== win) continue;
    const r = raise(st, x, me, visScore(st, x, win, me) + 0.5 - electionExtra(st, me));
    if (!Number.isFinite(r.cost)) continue;
    if (!best || r.cost < best.cost) best = { cid: x.id, cost: r.cost, r };
  }
  if (!best) return null;
  const a = payAction(me, best.cid, best.r, room);
  if (a) {
    b.spent += (a as { cents: number }).cents / 100;
    stat(c.mem, "block");
  }
  return a;
}

function nominate(c: C, traits: string[]): Action | null {
  const st = c.state;
  if (!LL().wardNominate) return null;
  const mx = mxR(st);
  for (const w of WARDS) {
    if (charterHolder(st, w.id) !== c.seat) continue;
    const x = polR(st).councillors.find((k) => k.ward === w.id);
    if (!x || x.vacant || mx?.nominee[x.id]) continue;
    if (disposition(st, x, c.seat) >= 30) continue;
    stat(c.mem, "nominate");
    return { type: "politics/nominate", seat: c.seat, ward: w.id, traits } as unknown as Action;
  }
  return null;
}

function ownsInWard(st: Readonly<GameState>, seat: SeatId, ward: number): boolean {
  return (WARDS[ward - 1]?.streets ?? []).some((sq) => st.lots[sq]?.owner === seat);
}
function leverFree(st: Readonly<GameState>, t: string): boolean {
  const mx = mxR(st);
  if (mx && mx.leverQ[t] === st.clock.quarter) return false;
  if (t === "PGZ" && polR(st).editorialQuarter === st.clock.quarter) return false;
  return true;
}
const lever = (seat: SeatId, ticker: string, lv: string, args: Record<string, unknown> = {}) => ({ type: "politics/lever", seat, ticker, lever: lv, args }) as unknown as Action;

/** Levers: the civic defaults for every seat; `all` adds the market/boss uses for itself. */
function levers(c: C, all: boolean): Action | null {
  const st = c.state;
  const me = c.seat;
  const ll = LL();
  const q = st.clock.quarter;
  const qoy = st.clock.quarterOfYear;
  const own = ncMotion(st, "own", me);
  const rival = ncMotion(st, "rival", me);
  const elec = qoy === 4 || !!own;
  const ncReady = !!ll.noConf && controlledCount(st, me, ll.ncDisp ?? 30) >= (ll.ncSeats ?? 4);
  if (isChair(st, me, "PGZ") && leverFree(st, "PGZ")) {
    if (rival && rival.editorial === 0) return { type: "politics/editorial", seat: me, motion: rival.id, slant: -1 } as Action;
    if (all && own && own.editorial === 0) return { type: "politics/editorial", seat: me, motion: own.id, slant: 1 } as Action;
    if (ll.levers && ll.lvEndorse && elec && standing(st, me)) {
      const { t } = project(st, me);
      if (all || (t.votes[me] ?? 0) >= seatsNeeded(st) - 2) return lever(me, "PGZ", "endorse", { seat: me });
    }
    if (ll.levers && ll.lvStory && all) {
      const { t } = project(st, me);
      const mx = mxR(st);
      for (const s of actives(st)) {
        if (s === me || (st.modules.politics.seats[s]?.scandal ?? 0) < 25 || (t.votes[s] ?? 0) < 3) continue;
        if (mx && mx.story[s] !== undefined && q - mx.story[s]! < 4) continue;
        return lever(me, "PGZ", "story", { target: s });
      }
    }
  }
  if (!ll.levers) return null;
  if (ll.lvClub && elec && isChair(st, me, "CHR") && leverFree(st, "CHR") && standing(st, me)) {
    const npc = polR(st).mayor;
    const bar = electionBar(st);
    const { t } = project(st, me);
    let pick: { id: string; gain: number } | null = null;
    for (const x of polR(st).councillors) {
      if (x.vacant || x.ward !== null || x.id === npc || t.voteOf[x.id] === me) continue;
      const mine = visScore(st, x, me, me) + 5;
      let best = -Infinity;
      for (const s of actives(st)) if (s !== me) best = Math.max(best, visScore(st, x, s as SeatId, me));
      const gain = (mine >= bar && mine > best + 0.01 ? 100 : 0) + mine;
      if (!pick || gain > pick.gain) pick = { id: x.id, gain };
    }
    if (pick) return lever(me, "CHR", "club", { councillor: pick.id });
  }
  for (const t of ["FSI", "HSL"]) {
    if (!isChair(st, me, t) || !leverFree(st, t)) continue;
    const w = CO_WARD[t]!;
    const onStrike = (st.modules.events?.strikes ?? []).some((s: { ward: number }) => s.ward === w);
    if (ll.lvSettle && onStrike && ownsInWard(st, me, w) && cashOf(st, t) >= 10000) return lever(me, t, "settle");
    if (all && ll.lvLockout && polR(st).mood >= 35 && (qoy >= 3 || ncReady)) return lever(me, t, "lockout");
  }
  if (ll.lvUnderwrite && isChair(st, me, "MBP") && leverFree(st, "MBP")) {
    const mx = mxR(st);
    for (const m of polR(st).agenda) {
      if (m.spec.kind !== "infrastructure" || mx?.underwrite[m.id]) continue;
      const info = PROJECTS[m.spec.project];
      const own = m.spec.ward;
      const wards = [own, ...info.lvi.map((l) => l.ward ?? own)].filter((w): w is NonNullable<typeof w> => w !== null && w !== undefined);
      if (wards.some((w) => ownsInWard(st, me, w)) || (all && m.sponsor === me)) return lever(me, "MBP", "underwrite", { motion: m.id });
    }
  }
  if (all && ll.lvFares && isChair(st, me, "PTC") && leverFree(st, "PTC") && (qoy >= 3 || ncReady)) return lever(me, "PTC", "fares");
  if (all && ll.lvSkimp && polR(st).mood >= 35 && (qoy >= 3 || ncReady)) {
    for (const t of ["PWW", "GLC"]) {
      if (!isChair(st, me, t) || !leverFree(st, t)) continue;
      // The ward of the rival with the most projected votes (or any rival's chartered ward).
      const { t: tl } = project(st, me);
      const rivals = actives(st).filter((s) => s !== me).sort((a, b) => (tl.votes[b] ?? 0) - (tl.votes[a] ?? 0));
      let ward = 0;
      for (const r of rivals) {
        for (const w of WARDS) if (charterHolder(st, w.id) === r) (ward = w.id);
        if (ward) break;
      }
      if (!ward) ward = rivals.length ? (WARDS.find((w) => w.streets.some((sq) => st.lots[sq]?.owner === rivals[0]))?.id ?? 0) : 0;
      if (ward) return lever(me, t, "skimp", { ward });
    }
  }
  return null;
}

function civic(c: C, nomTraits: string[], allLevers: boolean): Action | null {
  const ll = LL();
  const st = c.state;
  if (ll.mayorElect) {
    const qoy = st.clock.quarterOfYear;
    const own = ncMotion(st, "own", c.seat);
    if (qoy === 4 || own) {
      const a = closer(c);
      if (a) return a;
    }
    const n = tableNC(c);
    if (n) return n;
    const o = oppose(c);
    if (o) return o;
    if (electionQuarter(st)) {
      const b = block(c);
      if (b) return b;
    }
    const nm = nominate(c, nomTraits);
    if (nm) return nm;
  }
  return levers(c, allLevers);
}

// ------------------------------------------------------------------ the politician's campaign (§7.3)

function campaign(c: C, capPerQ = Infinity): Action | null {
  const st = c.state;
  const me = c.seat;
  const ll = LL();
  const q = st.clock.quarter;
  const qoy = st.clock.quarterOfYear;
  const ncWindow = !!ll.mayorElect && !!ll.noConf && qoy <= 2;
  // Under player elections money is spent when it counts: the election quarter and the one before it,
  // or (with No Confidence) in quarters 1–2 to build the 4 at +30 a motion needs.
  if (ll.mayorElect && qoy < 3 && !ncWindow) return null;
  const sq = c.mem.spentQ && c.mem.spentQ.q === q ? c.mem.spentQ : (c.mem.spentQ = { q, f: 0, cap: 0.6 * (cashOf(st, me) / 100) } as { q: number; f: number; cap: number });
  capPerQ = Math.min(capPerQ, (sq as { cap?: number }).cap ?? Infinity);
  if (sq.f >= capPerQ) return null;
  const npc = polR(st).mayor;
  const rows: Array<{ cid: string; c1: number; r1: any; c30: number; r30: any }> = [];
  const bar = electionBar(st);
  for (const x of polR(st).councillors) {
    if (x.vacant || (ll.mayorElect && x.id === npc)) continue;
    let t1: number;
    if (!ll.mayorElect) t1 = 34;
    else {
      let best = -Infinity;
      for (const s of actives(st)) if (s !== me) best = Math.max(best, visScore(st, x, s as SeatId, me));
      t1 = Math.max(bar + 4, best + 3) - electionExtra(st, me);
    }
    const r1 = raise(st, x, me, t1);
    const r30 = ll.noConf ? raise(st, x, me, Math.max(t1, 31)) : r1;
    rows.push({ cid: x.id, c1: r1.cost, r1, c30: r30.cost, r30 });
  }
  const need = ll.mayorElect ? seatsNeeded(st) : 7;
  const basic = [...rows].sort((a, b) => a.c1 - b.c1).slice(0, need).map((r) => ({ cid: r.cid, cost: r.c1, r: r.r1 }));
  let pick = basic;
  if (ll.noConf && ll.mayorElect) {
    const used = new Set<string>();
    const comb: Array<{ cid: string; cost: number; r: any }> = [];
    for (const r of [...rows].sort((a, b) => a.c30 - b.c30).slice(0, ll.ncSeats ?? 4)) {
      comb.push({ cid: r.cid, cost: r.c30, r: r.r30 });
      used.add(r.cid);
    }
    for (const r of [...rows].filter((x) => !used.has(x.cid)).sort((a, b) => a.c1 - b.c1)) {
      if (comb.length >= need) break;
      comb.push({ cid: r.cid, cost: r.c1, r: r.r1 });
    }
    const cash = cashOf(st, me) / 100;
    if (comb.reduce((a, r) => a + r.cost, 0) <= 0.8 * cash || ncWindow) pick = comb;
  }
  const total = pick.reduce((a, r) => a + r.cost, 0);
  if (ll.mayorElect && qoy >= 3 && Number.isFinite(total)) c.mem.saveFor = { q, f: Math.min(total, 1500) };
  else delete c.mem.saveFor;
  const v = buildView(c.engine, st, me, c.brain);
  const spendable = v.cash / 100 - Math.max(50, (v.buffer / 100) * 0.5);
  if ((globalThis as any).__MYDBG && c.phase === "post") console.log(`[camp] q${q} t${st.turn.turnNumber} ${me} started=${!!c.mem.campaign} total=${total.toFixed(0)} spendable=${spendable.toFixed(0)} cash=${(v.cash / 100).toFixed(0)} buffer=${(v.buffer / 100).toFixed(0)} n=${pick.length} costs=${pick.map((x) => x.cost.toFixed(0)).join(",")}`);
  if (!c.mem.campaign) {
    if (c.phase === "pre" || !Number.isFinite(total) || total > spendable) return null;
    c.mem.campaign = true;
  } else if (!Number.isFinite(total) || total > 3 * Math.max(0, v.cash / 100) + 200) {
    c.mem.campaign = false;
    return null;
  }
  const r = pick.filter((x) => x.cost > 0).sort((a, b) => a.cost - b.cost)[0];
  if (!r) return null;
  const cap = Math.min(capPerQ - sq.f, spendable);
  if (cap < 5) return null;
  const a = payAction(me, r.cid, r.r, cap);
  if (a) {
    sq.f += (a as { cents: number }).cents / 100;
    stat(c.mem, "campaign");
  }
  return a;
}

/** Bribes on its own No Confidence while P_pass is 0.35–0.65 (≤ ƒ300 a motion, non-Reformers). */
function bribeNC(c: C, scandalCeil = 100): Action | null {
  const st = c.state;
  const me = c.seat;
  if (!st.config.rules.bribery) return null;
  const m = ncMotion(st, "own", me);
  if (!m) return null;
  const spent = (c.mem.bribed ??= {})[m.id] ?? 0;
  if (spent >= 300) return null;
  if ((st.modules.politics.seats[me]?.scandal ?? 0) + 5 >= scandalCeil) return null;
  const p = pPass(st, m as never);
  if (p < 0.35 || p > 0.65) return null;
  const views = councillorViews(st, m as never);
  const cs = polR(st).councillors;
  let pick: { id: string; mu: number } | null = null;
  for (const v of views) {
    if (v.vacant || v.forced) continue;
    const x = cs.find((k) => k.id === v.id)!;
    if (x.traits.includes("reformer")) continue;
    if (v.mu > 1.5 || v.mu < -2) continue;
    if (!pick || Math.abs(v.mu - 1) < Math.abs(pick.mu - 1)) pick = { id: v.id, mu: v.mu };
  }
  if (!pick || cashOf(st, me) < 15000) return null;
  c.mem.bribed[m.id] = spent + 100;
  stat(c.mem, "bribe");
  return { type: "politics/bribe", seat: me, councillor: pick.id, motion: m.id, side: 1, cents: 10000 } as Action;
}

// ------------------------------------------------------------------ chairs (market, boss)

function buyChairs(c: C, order: string[], maxChairs: number): Action | null {
  const st = c.state;
  const me = c.seat;
  const chairs = order.filter((t) => isChair(st, me, t)).length;
  if (chairs >= maxChairs) return null;
  const v = buildView(c.engine, st, me, c.brain);
  const reserve = Math.max(20000, v.buffer * 0.5);
  for (const t of order) {
    const out = outOf(st, t);
    if (out <= 0 || isChair(st, me, t)) continue;
    const h = held(st, me, t);
    const ref = refPriceCents(st, t);
    const need51 = Math.floor(out / 2) + 1 - h;
    const offer = activeOffer(st as never, t);
    if (offer && offer.bidder === me) return null;
    if (h >= 0.3 * out) {
      let price = Math.ceil(Math.max(minOfferPrice(st as never, t), 1.2 * ref));
      if (offer) price = Math.max(price, Math.ceil(offer.priceCents * 1.05 + 1));
      if (price * need51 <= v.cash - reserve) {
        stat(c.mem, "tender");
        return { type: "bourse/tenderOffer", seat: me, ticker: t, priceCents: price, qty: need51 } as Action;
      }
    }
    const qty = Math.min(need51, Math.floor(Math.min(50000, v.cash - reserve) / (ref * 1.05)));
    if (qty >= 1) {
      stat(c.mem, "chairBuy");
      return { type: "bourse/buy", seat: me, ticker: t, qty } as Action;
    }
    return null; // one company at a time, in order
  }
  return null;
}
function cheaperOf(st: Readonly<GameState>, me: SeatId, a: string, b: string): string[] {
  const cost = (t: string) => Math.max(0, Math.floor(outOf(st, t) / 2) + 1 - held(st, me, t)) * refPriceCents(st, t);
  return cost(a) <= cost(b) ? [a, b] : [b, a];
}

// ------------------------------------------------------------------ dark tools (boss, Corran)

function netWorths(c: C): Record<string, number> {
  const v = buildView(c.engine, c.state, c.seat, c.brain);
  return v.netWorthBySeat as Record<string, number>;
}
function bestLot(st: Readonly<GameState>, owner: SeatId, wards?: number[]): number | null {
  let best: number | null = null;
  let bl = 0;
  for (const w of WARDS) {
    if (wards && !wards.includes(w.id)) continue;
    for (const sq of w.streets) {
      const l = st.lots[sq]!;
      if (l.owner !== owner || l.level < 1 || (l as { underConstruction?: boolean }).underConstruction) continue;
      if (l.level > bl) (bl = l.level), (best = sq);
    }
  }
  return best;
}
const usedDark = (st: Readonly<GameState>, seat: SeatId, tool: string) => mxR(st)?.darkUsed[`${seat}|${tool}`] === st.clock.quarter;

function bossDark(c: C): Action | null {
  const st = c.state;
  const me = c.seat;
  const ll = LL();
  if (!ll.dark) return null;
  const off = (t: string) => (ll.darkOff ?? []).includes(t) || (ll.darkOff ?? []).includes("all");
  const sc = st.modules.politics.seats[me]?.scandal ?? 0;
  const cash = cashOf(st, me) / 100;
  const qoy = st.clock.quarterOfYear;
  const ncReady = !!ll.noConf && controlledCount(st, me, ll.ncDisp ?? 30) >= (ll.ncSeats ?? 4);
  const soon = qoy >= 3 || ncReady || !!ncMotion(st, "own", me);
  const { t } = project(st, me);
  const leader = actives(st).filter((s) => s !== me).sort((a, b) => (t.votes[b] ?? 0) - (t.votes[a] ?? 0))[0] as SeatId | undefined;
  const pendingInv = polR(st).agenda.some((m) => m.spec.kind === "investigation" && m.spec.target === me);
  const actedQ = usedDark(st, me, "arson") || usedDark(st, me, "strike");
  if (!off("police") && !usedDark(st, me, "police") && (actedQ || sc >= 30 || pendingInv) && sc + 15 < 50 && cash >= 150 + 100) {
    stat(c.mem, "police");
    return { type: "politics/dark", seat: me, tool: "police", target: null } as unknown as Action;
  }
  if (!leader || !soon) return null;
  if (!off("strike") && !usedDark(st, me, "strike") && polR(st).mood >= 35 && sc + 10 < 50 && cash >= 100 + 200) {
    const events = st.modules.events as { strikes?: Array<{ ward: number }> } | undefined;
    for (const w of WARDS) {
      if (charterHolder(st, w.id) !== leader) continue;
      if ((events?.strikes ?? []).some((s) => s.ward === w.id)) continue;
      stat(c.mem, "stir");
      return { type: "politics/dark", seat: me, tool: "strike", target: w.id } as unknown as Action;
    }
  }
  if (!off("arson") && !usedDark(st, me, "arson") && st.config.rules.harbourmaster && sc <= 25 && sc + 20 < 50 && cash >= 600) {
    const wards: number[] = [];
    for (const x of polR(st).councillors) if (!x.vacant && x.ward !== null && t.voteOf[x.id] === leader) wards.push(x.ward);
    const sq = bestLot(st, leader, wards);
    if (sq !== null) {
      stat(c.mem, "arson");
      return { type: "politics/dark", seat: me, tool: "arson", target: sq } as unknown as Action;
    }
  }
  return null;
}

function corranArson(c: C): Action | null {
  const st = c.state;
  const ll = LL();
  if (!ll.dark || !st.config.rules.harbourmaster || (ll.darkOff ?? []).some((x: string) => x === "arson" || x === "all")) return null;
  if (c.mem.corranYear === st.clock.year || usedDark(st, c.seat, "arson") || cashOf(st, c.seat) < 40000) return null;
  const nw = netWorths(c);
  const mine = nw[c.seat] ?? 0;
  let leader: SeatId | null = null;
  for (const s of actives(st)) if (s !== c.seat && (leader === null || (nw[s] ?? 0) > (nw[leader] ?? 0))) leader = s as SeatId;
  if (!leader || (nw[leader] ?? 0) <= 1.5 * Math.max(1, mine)) return null;
  const sq = bestLot(st, leader);
  if (sq === null) return null;
  c.mem.corranYear = st.clock.year;
  stat(c.mem, "arson");
  return { type: "politics/dark", seat: c.seat, tool: "arson", target: sq } as unknown as Action;
}

function marchettiRate(c: C): Action | null {
  const st = c.state;
  const me = c.seat;
  if (!LL().lvRateChair) return null;
  const sp = st.modules.politics.seats[me];
  if (!sp || sp.lastTabledQuarter === st.clock.quarter || sp.reputation < 20 || c.mem.marchettiQ === st.clock.quarter) return null;
  for (const [t, u] of [["PWW", "waterworks"], ["GLC", "gasLight"]] as const) {
    if (!isChair(st, me, t)) continue;
    const ut = polR(st).utilities[u];
    if (!ut.built || st.clock.quarter < ut.refileFrom || st.clock.quarter < ut.freezeUntil) continue;
    if (polR(st).agenda.some((m) => m.spec.kind === "rateCase" && m.spec.utility === u)) continue;
    if (cashOf(st, me) < 20000) continue;
    c.mem.marchettiQ = st.clock.quarter;
    stat(c.mem, "rateCase");
    return { type: "politics/table", seat: me, motion: { kind: "rateCase", utility: u, changeBp: 1000 } } as Action;
  }
  return null;
}

// ------------------------------------------------------------------ the hooks

const CHAIR_ORDER = ["PGZ", "CHR", "MBP"];

function bossPhase(c: C): "L" | "M" | "P" {
  const st = c.state;
  const q = st.clock.quarter;
  let ph = c.mem.phase ?? "L";
  if (ph === "L") {
    let charters = 0;
    for (const w of WARDS) if (charterHolder(st, w.id) === c.seat) charters++;
    const nw = netWorths(c)[c.seat] ?? 0;
    if (charters >= 2 || nw >= 400000 || q > 5) ph = "M";
  }
  if (ph === "M") {
    const chairs = CHAIR_ORDER.filter((t) => isChair(st, c.seat, t)).length;
    if (chairs >= 2 || q > 8) ph = "P";
  }
  c.mem.phase = ph;
  return ph;
}

function moveFor(label: MayorLabel, c: C): Action | null {
  const st = c.state;
  switch (label) {
    case "market": {
      const a = civic(c, ["developer"], true);
      if (a) return a;
      return buyChairs(c, CHAIR_ORDER, st.clock.quarter < 8 ? 2 : 3);
    }
    case "market2": {
      const a = civic(c, ["developer"], true);
      if (a) return a;
      const ord = ["PTC", "FSI", "HSL", "PWW", "GLC"].sort((x, y) => (outOf(st, x) ? refPriceCents(st, x) : 1e12) - (outOf(st, y) ? refPriceCents(st, y) : 1e12));
      return buyChairs(c, ord, 3);
    }
    case "politician": {
      const a = civic(c, ["machine"], false);
      if (a) return a;
      return bribeNC(c) ?? campaign(c);
    }
    case "boss": {
      const ph = bossPhase(c);
      const a = civic(c, ph === "L" ? ["developer"] : ["machine"], ph !== "L");
      if (a) return a;
      if (ph === "M") return buyChairs(c, ["PGZ", ...cheaperOf(st, c.seat, "CHR", "MBP")], 2);
      if (ph === "P") return bossDark(c) ?? bribeNC(c, 50) ?? campaign(c);
      return null;
    }
    case "brask": {
      const a = civic(c, ["developer"], false);
      if (a) return a;
      return campaign(c, 600);
    }
    case "marchetti":
      return civic(c, ["developer"], false) ?? marchettiRate(c);
    case "corran":
      return civic(c, ["developer"], false) ?? corranArson(c);
    default:
      return civic(c, ["developer"], false);
  }
}

export function mayorHooks(label: MayorLabel, v: SimVariant): SimHooks {
  const m1 = !!v.m1;
  const keeps = label === "market" || label === "boss" || label === "market2";
  return {
    move: (c0) => {
      const c = c0 as C;
      const turn = c.state.turn.turnNumber;
      if (c.phase === "pre" && c.mem.idleTurn === turn) return null;
      const pk = `${turn}|${c.state.turn.phase}`;
      if (c.phase === "post" && c.mem.postIdle === pk) return null;
      const a = moveFor(label, c);
      if (!a) {
        if (c.phase === "pre") c.mem.idleTurn = turn;
        else c.mem.postIdle = pk;
      }
      return a;
    },
    veto: (d, c) => {
      if (m1 && m1Banned(d.action, c.state, c.seat)) return true;
      // "Council first": in the election quarter and the one before, the politician (and the boss in its
      // political phase) does not build or buy shares while its cash is below its campaign's cost.
      const sv = (c.mem as MayorMem).saveFor;
      if (sv && sv.q === c.state.clock.quarter && (label === "politician" || (label === "boss" && (c.mem as MayorMem).phase === "P") || label === "brask")) {
        const t = d.action.type;
        if ((t === "property/build" || t === "bourse/buy" || t === "property/bid" || t === "property/sealedBid") && cashOf(c.state, c.seat) / 100 < sv.f + 100) return true;
      }
      if (keeps && d.action.type === "bourse/sell") {
        const t = (d.action as { ticker: string }).ticker;
        if ((label !== "market2" && CHAIR_ORDER.includes(t)) || isChair(c.state, c.seat, t)) return true;
      }
      return false;
    },
  };
}

export const RIVALS_ALL: readonly RivalId[] = RIVAL_LABELS;
export { RIVALS };
export type { Brain };
