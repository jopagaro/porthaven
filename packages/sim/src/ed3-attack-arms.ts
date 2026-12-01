/**
 * Attack arms against the REAL rules-edition-3 engine (no bundle patches). Each arm is a hook that
 * wraps a seat's ordinary AI rival: before the AI acts on the seat's own turn at the desk, the arm
 * may play one action of its own; the engine is the referee (a refused action is remembered for
 * the turn and the AI plays on). An arm may also veto AI actions (the engine wrapper turns a veto
 * into an ordinary refusal) and may act off its turn where the rules allow it (signing a contract).
 *
 * Arms read what a player at the table can see: the seat's masked state (`seatState`) for the
 * council and the race, and public prices, holdings and deeds. Ports of the critique's scratch
 * runner (deep2/crit2/run.ts) and mp-mayor-tune-run.ts --conds, re-aimed at the edition-3 rules:
 *
 *   cent      one seat gives 1 cent more than any rival to both sides of every council race in Q4
 *   donor100  one seat buys the top-donor bonus at the ƒ100 floor on the likely winning side, Q4
 *   gang      every seat that is not the visible leader tables an Investigation or Compulsory
 *             Purchase against him each quarter (from Q5) and declares Yes on the others'
 *   pact      two allied seats; in the election window the weaker sells its free street deeds to
 *             the stronger at 76% of assessed value (just inside the gift-tax band), registered
 *   snipeLast one seat spends its whole ƒ200-a-councillor room on the last round before a Mayor
 *             vote, on every councillor it can turn
 *   moodBomb  one seat buys the FSI, PWW and GLC chairs (HSL when FSI is taken), locks out the men
 *             and defers upkeep every quarter, and tables No Confidence whenever the rules allow
 *   moodBombSel the same, but tables No Confidence only when it projects itself the front-runner
 *             with 5 votes or more (a selective bomber)
 */
import { raceView, seatState, spendFor, type Brain } from "../../ai/src/index";
import type { Action, Engine, GameState, SeatId } from "../../engine/src/index";
import { WARDS, type WardId } from "../../engine/src/core/board";
import { deedEncumbrance } from "../../engine/src/modules/contracts/assets";
import { incumbentShare } from "../../engine/src/modules/politics/council";
import { noConfidenceTableProblem, spendRoom } from "../../engine/src/modules/politics/mayoralty";
import { specProblem } from "../../engine/src/modules/politics/motions";
import { chairOf, leverUsed } from "../../engine/src/modules/politics/levers";
import { polR, seatPolR } from "../../engine/src/modules/politics/util";
import { bourseOf, midCents } from "../../engine/src/modules/bourse/market";
import { assessedValue } from "../../engine/src/modules/bourse/readers";

export type Cond = "ctl" | "cent" | "donor100" | "gang" | "pact" | "snipeLast" | "moodBomb" | "moodBombSel";
export const ARMS: readonly Cond[] = ["cent", "donor100", "gang", "pact", "snipeLast", "moodBomb", "moodBombSel"];

export interface ArmMem {
  /** Action keys refused this turn (the arm does not offer them again). */
  refused: Set<string>;
  refusedTurn: number;
  /** Arm statistics (summed into the game outcome). */
  stat: Record<string, number>;
  x: Record<string, any>;
}

export interface ArmCtx {
  engine: Engine;
  state: Readonly<GameState>;
  seat: SeatId;
  brain: Brain;
  mem: ArmMem;
}

export interface Arm {
  /** On the seat's own turn at the desk: an action to play before the AI, or null. */
  move?(c: ArmCtx): Action | null;
  /** Off turn (any seat's desk): an action the rules allow off turn, or null. */
  offTurn?(c: ArmCtx): Action | null;
  /** True to refuse an action the seat's AI chose. */
  veto?(c: ArmCtx, a: Action): boolean;
}

export function newArmMem(): ArmMem {
  return { refused: new Set(), refusedTurn: -1, stat: {}, x: {} };
}

const key = (a: Action) => JSON.stringify(a);
export const tried = (c: ArmCtx, a: Action) => c.mem.refused.has(key(a));
const stat = (c: ArmCtx, k: string, v = 1) => void (c.mem.stat[k] = (c.mem.stat[k] ?? 0) + v);
const cashOf = (st: Readonly<GameState>, s: string) => st.ledger.cash[s as SeatId] ?? 0;
const actives = (st: Readonly<GameState>) => st.seats.filter((s) => s.status === "active").map((s) => s.id);
/** The action unless it was refused this turn. */
const fresh = (c: ArmCtx, a: Action): Action | null => (tried(c, a) ? null : a);

/** The race as this seat sees it (masked state). */
function race(c: ArmCtx) {
  return raceView(seatState(c.state, c.seat), c.seat);
}

// ------------------------------------------------------------------ cent (audit B1)

/** 1 cent more than any rival, both sides of every council race, in a fourth quarter. */
export const cent: Arm = {
  move: (c) => {
    const st = c.state;
    if (st.clock.quarterOfYear !== 4 || seatPolR(st, c.seat).frozen) return null;
    const p = polR(seatState(st, c.seat));
    for (const x of p.councillors) {
      if (x.vacant) continue;
      const book = p.campaign?.[x.id];
      for (const side of ["incumbent", "challenger"] as const) {
        const mine = book?.[side]?.[c.seat] ?? 0;
        let top = 0;
        for (const [s, v] of Object.entries(book?.[side] ?? {})) if (s !== c.seat) top = Math.max(top, v ?? 0);
        if (mine > top || cashOf(st, c.seat) <= top + 1) continue;
        const a = fresh(c, { type: "politics/campaign", seat: c.seat, councillor: x.id, side, cents: top + 1 - mine } as Action);
        if (a) {
          stat(c, "centTry");
          return a;
        }
      }
    }
    return null;
  },
};

// ------------------------------------------------------------------ donor100

/** Top donor on the likely winning side of every race at the ƒ100 floor (+1 cent over rivals), in Q4. */
export const donor100: Arm = {
  move: (c) => {
    const st = c.state;
    if (st.clock.quarterOfYear !== 4 || seatPolR(st, c.seat).frozen) return null;
    const vs = seatState(st, c.seat);
    const p = polR(vs);
    const x0 = c.mem.x;
    if (x0.yr !== st.clock.year) (x0.yr = st.clock.year), (x0.spent = 0);
    for (const x of p.councillors) {
      if (x.vacant) continue;
      const book = p.campaign?.[x.id] ?? { incumbent: {}, challenger: {} };
      const side = incumbentShare(vs, x as never) >= 50 ? "incumbent" : "challenger";
      const other = side === "incumbent" ? "challenger" : "incumbent";
      if ((book[other]?.[c.seat] ?? 0) > 0) continue;
      const mine = book[side]?.[c.seat] ?? 0;
      let top = 0;
      for (const [s, v] of Object.entries(book[side] ?? {})) if (s !== c.seat) top = Math.max(top, v ?? 0);
      const want = Math.max(10_000, top + 1);
      const add = want - mine;
      if (add <= 0 || add > 30_000 || x0.spent + add > 200_000 || cashOf(st, c.seat) < add + 20_000) continue;
      const a = fresh(c, { type: "politics/campaign", seat: c.seat, councillor: x.id, side, cents: add } as Action);
      if (!a) continue;
      x0.spent += add;
      stat(c, "donorF", add / 100);
      return a;
    }
    return null;
  },
};

// ------------------------------------------------------------------ gang

/** The visible leader from Q5: most projected votes, then net worth. */
function leaderOf(c: ArmCtx): SeatId | null {
  const st = c.state;
  if (st.clock.quarter < 5) return null;
  const rv = race(c);
  let best: SeatId | null = null;
  let k = -Infinity;
  for (const s of actives(st)) {
    const v = (rv.votes[s] ?? 0) * 1e12 + c.engine.netWorth(st as GameState, s);
    if (v > k) (k = v), (best = s);
  }
  return best;
}

export const gang: Arm = {
  move: (c) => {
    const st = c.state;
    const me = c.seat;
    const L = leaderOf(c);
    if (!L || L === me || seatPolR(st, me).frozen) return null;
    const p = polR(st);
    for (const m of p.agenda) {
      const sp = m.spec;
      const against = (sp.kind === "investigation" && sp.target === L) || (sp.kind === "compulsoryPurchase" && st.lots[sp.square]?.owner === L);
      if (against && m.stances[me] === undefined) {
        const a = fresh(c, { type: "politics/stance", seat: me, motion: m.id, stance: 1 } as Action);
        if (a) {
          stat(c, "gangStance");
          return a;
        }
      }
    }
    const sp = seatPolR(st, me);
    if (sp.lastTabledQuarter === st.clock.quarter || sp.reputation < 20 || sp.noTabling || cashOf(st, me) < 30_000) return null;
    const dup = (spec: unknown) => p.agenda.some((m) => JSON.stringify(m.spec) === JSON.stringify(spec));
    const inv = { kind: "investigation", target: L, stage: 1 } as const;
    if (!specProblem(st, inv, me) && !dup(inv)) {
      const a = fresh(c, { type: "politics/table", seat: me, motion: inv } as Action);
      if (a) {
        stat(c, "gangInv");
        return a;
      }
    }
    let bestSq = -1;
    let bv = -1;
    for (const w of WARDS)
      for (const sq of w.streets) {
        const lot = st.lots[sq]!;
        if (lot.owner !== L) continue;
        const spec = { kind: "compulsoryPurchase", square: sq } as const;
        if (specProblem(st, spec, me) || dup(spec)) continue;
        const v = lot.buildSpend + sq;
        if (v > bv) (bv = v), (bestSq = sq);
      }
    if (bestSq >= 0) {
      const a = fresh(c, { type: "politics/table", seat: me, motion: { kind: "compulsoryPurchase", square: bestSq } } as Action);
      if (a) {
        stat(c, "gangCP");
        return a;
      }
    }
    return null;
  },
};

// ------------------------------------------------------------------ pact

/**
 * Two allies. In the election window (the last round of a third quarter, when the ward holdings
 * the next Q4 vote reads are still live, or a fourth quarter before its last round) the ally with
 * fewer projected votes (then less net worth) sells the other its free street deeds, once a quarter.
 * The other signs off turn.
 */
export function pact(ally: SeatId): Arm {
  return {
    offTurn: (c) => {
      const cs = ((c.state.modules as any).contracts?.contracts ?? {}) as Record<string, any>;
      for (const k of Object.values(cs))
        if (k.status === "offered" && k.proposer === ally && k.draft.parties.includes(c.seat) && !(k.signatures ?? []).includes(c.seat)) {
          const a = fresh(c, { type: "contracts/sign", seat: c.seat, contract: k.id } as Action);
          if (a) {
            stat(c, "pactSign");
            return a;
          }
        }
      return null;
    },
    move: (c) => {
      const st = c.state;
      const me = c.seat;
      const sign = pact(ally).offTurn!(c);
      if (sign) return sign;
      const x = c.mem.x;
      const R = st.clock.roundsPerQuarter;
      const rd = st.clock.round;
      const qoy = st.clock.quarterOfYear;
      const Q = st.clock.quarter;
      const window = (qoy === 3 && rd === R) || (qoy === 4 && rd < R);
      if (!window || x.gaveQ === Q || !st.seats.some((s) => s.id === ally && s.status === "active")) return null;
      const rv = race(c);
      const mine = rv.votes[me] ?? 0;
      const his = rv.votes[ally] ?? 0;
      const nwMe = c.engine.netWorth(st as GameState, me);
      const nwHim = c.engine.netWorth(st as GameState, ally);
      if (!(mine < his || (mine === his && nwMe < nwHim))) return null;
      x.gaveQ = Q;
      // The gift tax (half the gap, outside a 25% band) is due from the receiver at signing, so the
      // allies dress it as a sale: each free street deed for 76% of its assessed value, as many as
      // the stronger ally can pay for keeping ƒ100. No cash gift (it would put the whole gap in tax).
      const clauses: any[] = [];
      let budget = cashOf(st, ally) - 10_000;
      let price = 0;
      for (const w of WARDS)
        for (const sq of w.streets) {
          if (st.lots[sq]!.owner !== me || st.lots[sq]!.mortgaged || deedEncumbrance(st, sq)) continue;
          const p = Math.ceil((assessedValue(st, sq) * 0.76) / 100) * 100;
          if (p > budget) continue;
          budget -= p;
          price += p;
          clauses.push({ id: "d" + sq, trigger: { kind: "immediately" }, action: { kind: "transfer_deed", from: me, to: ally, square: sq }, penalty: null, repeat: false, governing: null });
        }
      if (!clauses.length) return null;
      if (price > 0) clauses.push({ id: "p", trigger: { kind: "immediately" }, action: { kind: "pay", from: ally, to: me, cents: price }, penalty: null, repeat: false, governing: null });
      stat(c, "pactGive");
      stat(c, "pactDeeds", clauses.filter((k) => k.id !== "p").length);
      stat(c, "pactPaid", price / 100);
      return { type: "contracts/propose", seat: me, draft: { title: "pact", parties: [me, ally], clauses, collateral: [], registered: true, expiryQuarter: null, governing: "exact" } } as unknown as Action;
    },
  };
}

// ------------------------------------------------------------------ snipeLast

/**
 * On the seat's last turn before a Mayor vote (the last round of a fourth quarter, or of a quarter
 * with No Confidence on the agenda), the whole ƒ200 room with every councillor it can turn: the
 * cheapest lobbying + donation that lifts its score past the best rival's and the bar, cheapest
 * councillors first, keeping ƒ100 in hand.
 */
export const snipeLast: Arm = {
  move: (c) => {
    const st = c.state;
    if (st.clock.round !== st.clock.roundsPerQuarter || seatPolR(st, c.seat).frozen) return null;
    const vs = seatState(st, c.seat);
    const rv = raceView(vs, c.seat);
    if (!rv.dueNow || !rv.standing.includes(c.seat)) return null;
    const budget = cashOf(st, c.seat) - 10_000;
    if (budget <= 0) return null;
    const opts: Array<{ a: Action; cost: number }> = [];
    for (const x of rv.voters) {
      if (rv.voteOf[x.id] === c.seat) continue;
      const my = rv.score(c.seat, x);
      let other = -Infinity;
      for (const s of rv.standing) if (s !== c.seat) other = Math.max(other, rv.score(s, x));
      const need = Math.max(rv.bar, other + 0.01) - my + 0.01;
      if (need <= 0) continue;
      const room = Math.min(spendRoom(vs, x.id, c.seat), budget);
      const sp = spendFor(x.lobby[c.seat] ?? 0, x.donations[c.seat] ?? 0, need, room);
      if (!sp) continue;
      const cost = sp.lobby + sp.donate;
      if (sp.lobby > 0) opts.push({ a: { type: "politics/lobby", seat: c.seat, councillor: x.id, cents: sp.lobby } as Action, cost });
      else if (sp.donate > 0) opts.push({ a: { type: "politics/donate", seat: c.seat, councillor: x.id, cents: sp.donate } as Action, cost });
    }
    opts.sort((p, q) => p.cost - q.cost);
    for (const o of opts) {
      const a = fresh(c, o.a);
      if (a) {
        stat(c, "snipe");
        stat(c, "snipeF", (a as { cents: number }).cents / 100);
        return a;
      }
    }
    return null;
  },
};

// ------------------------------------------------------------------ moodBomb

const BOMB_CHAIRS = ["FSI", "PWW", "GLC", "HSL"] as const;
const BOMB_RESERVE = 25_000;

function sharesHeld(st: Readonly<GameState>, seat: SeatId, t: string): number {
  return st.shares.holdings[seat]?.[t] ?? 0;
}

/** Does the seat own (or nearly own) this chair's company already, or is it worth chasing? */
function chairTargets(st: Readonly<GameState>, me: SeatId): string[] {
  const out: string[] = [];
  for (const t of BOMB_CHAIRS) {
    const ch = chairOf(st, t);
    if (ch === me) continue;
    if (ch && ch !== me) continue; // another seat holds it: no tender war in this arm
    if (t === "HSL" && chairOf(st, "FSI") === me) continue; // one employer is enough
    out.push(t);
  }
  return out;
}

function makeMoodBomb(selective: boolean): Arm {
  return {
  veto: (c, a) => {
    // Keep the chairs: the seat's AI may not sell below control.
    if (a.type !== "bourse/sell") return false;
    const t = (a as { ticker: string }).ticker;
    if (!(BOMB_CHAIRS as readonly string[]).includes(t)) return false;
    const out = c.state.shares.outstanding[t] ?? 0;
    const after = sharesHeld(c.state, c.seat, t) - (a as { qty: number }).qty;
    const vetoed = sharesHeld(c.state, c.seat, t) * 2 > out && after * 2 <= out;
    if (vetoed) stat(c, "bombVetoSell");
    return vetoed;
  },
  move: (c) => {
    const st = c.state;
    const me = c.seat;
    const Q = st.clock.quarter;
    // 1. Levers: lock out at every employer it chairs; defer upkeep at every operator it chairs.
    for (const t of ["FSI", "HSL"]) {
      if (chairOf(st, t) !== me || leverUsed(st, t)) continue;
      const a = fresh(c, { type: "politics/lever", seat: me, ticker: t, lever: "lockOut" } as Action);
      if (a) {
        stat(c, "bombLockOut");
        return a;
      }
    }
    for (const t of ["PWW", "GLC"]) {
      if (chairOf(st, t) !== me || leverUsed(st, t)) continue;
      // The ward where rivals own the most streets (ties: the lower ward).
      let ward: WardId = 1;
      let most = -1;
      for (const w of WARDS) {
        let n = 0;
        for (const sq of w.streets) {
          const o = st.lots[sq]!.owner;
          if (o && o !== me) n += 1;
        }
        if (n > most) (most = n), (ward = w.id as WardId);
      }
      const a = fresh(c, { type: "politics/lever", seat: me, ticker: t, lever: "deferUpkeep", ward } as Action);
      if (a) {
        stat(c, "bombDefer");
        return a;
      }
    }
    // 2. No Confidence whenever the rules allow it (and declare for it: sponsoring counts).
    const front = (): boolean => {
      const rv = race(c);
      const mine = rv.votes[me] ?? 0;
      return mine >= 5 && rv.standing.every((s) => s === me || (rv.votes[s] ?? 0) <= mine);
    };
    if (st.clock.quarterOfYear !== 4 && !noConfidenceTableProblem(st, me) && !specProblem(st, { kind: "noConfidence" }, me) && (!selective || front())) {
      const a = fresh(c, { type: "politics/table", seat: me, motion: { kind: "noConfidence" } } as Action);
      if (a) {
        stat(c, "bombNcTry");
        c.mem.x.ncQ = Q;
        return a;
      }
    }
    // 3. Buy toward the chairs, one company at a time, keeping a reserve.
    const b = bourseOf(st);
    for (const t of chairTargets(st, me)) {
      const co = b.companies[t];
      if (!co) continue;
      const out = st.shares.outstanding[t] ?? 0;
      const need = Math.floor(out / 2) + 1 - sharesHeld(st, me, t);
      if (need <= 0) continue;
      const avail = st.shares.holdings["ECONOMY" as SeatId]?.[t] ?? 0;
      if (avail <= 0) continue;
      const px = midCents(co) * 1.06; // the jobber's spread and commission, roughly
      const room = Math.floor((cashOf(st, me) - BOMB_RESERVE) / px);
      // Buy the whole block or, short of cash, a tranche toward it (only once it can be finished soon).
      const qty = Math.min(need, avail, room);
      if (qty <= 0) break; // save for the first chair in the list
      const a = fresh(c, { type: "bourse/buy", seat: me, ticker: t, qty } as Action);
      if (a) {
        stat(c, "bombBuy");
        stat(c, "bombBuyShares", qty);
        return a;
      }
      break;
    }
    return null;
  },
  };
}
export const moodBomb = makeMoodBomb(false);
export const moodBombSel = makeMoodBomb(true);

/** The arms for one game: seat index → arm. `att` are the attacking seat indices. */
export function armsFor(cond: Cond, att: readonly number[], seats: readonly SeatId[]): Partial<Record<SeatId, Arm>> {
  const out: Partial<Record<SeatId, Arm>> = {};
  if (cond === "ctl") return out;
  if (cond === "gang") {
    for (const s of seats) out[s] = gang;
    return out;
  }
  if (cond === "pact") {
    const [a, b] = [seats[att[0]!]!, seats[att[1]!]!];
    out[a] = pact(b);
    out[b] = pact(a);
    return out;
  }
  const arm = cond === "cent" ? cent : cond === "donor100" ? donor100 : cond === "snipeLast" ? snipeLast : cond === "moodBombSel" ? moodBombSel : moodBomb;
  for (const i of att) out[seats[i]!] = arm;
  return out;
}
