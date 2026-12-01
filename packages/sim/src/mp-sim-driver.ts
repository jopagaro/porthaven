/**
 * The mp-strat hook driver for the M1 study, with two more seams:
 *  - vetoes see the state and the seat's hook memory (for the M1 deletions and block holding);
 *  - R11 "Ask the table": when a seat's planner would take an MBP term loan or borrow from the
 *    Harbourmaster, the harness first runs the loan auction among the other seats. The winning
 *    seat's note is a registered Notary contract (an annuity, optionally against a pledged deed
 *    worth ≤ 2× the sum, forfeited on two missed payments), so the engine enforces it.
 * With `__LL.loanAuction` unset and no hooks it behaves as createAiDriver.
 */
import { isEngineError, type Action, type Engine, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { actionKey, decide, fallbackAction, newMemo, type Brain, type Decision, type SeatMemo } from "../../ai/src/index";
import { assessedValue, charterHolder, termLoanQuote } from "../../ai/src/engine";
import type { SimHooks, SimMem } from "./mp-sim-hooks";

const ANSWER_TYPES = ["property/buy", "property/decline", "property/bid", "property/pass", "property/sealedBid", "banking/sealedBid", "events/assessorChoice", "events/tenderBid"];
const MAX_REFUSALS = 6;
const MAX_TURN_ACTIONS = 60;
const MAX_HOOK_PER_TURN = 8;
const MAX_VETO = 12;
export const USURY_BP = 2400; // 6% a quarter

export interface LoanStats {
  requests: number;
  requestsHm: number;
  won: number;
  wonHm: number;
  principal: number;
  rateSum: number; // Σ rateBp × principal
  pledged: number;
  noBid: number;
  refused: number;
  byLender: Record<string, [number, number]>; // label → [count, principal]
}
export const newLoanStats = (): LoanStats => ({ requests: 0, requestsHm: 0, won: 0, wonHm: 0, principal: 0, rateSum: 0, pledged: 0, noBid: 0, refused: 0, byLender: {} });

export interface SimStep {
  state: GameState;
  events: GameEvent[];
  seat: SeatId;
  action: Action;
  decision: Decision | null;
  hook: boolean;
  auction?: { lender: SeatId; principal: number; rateBp: number; pledged: boolean };
}

const LLx = (): Record<string, any> => ((globalThis as { __LL?: Record<string, any> }).__LL ?? {});

function seatNw(engine: Engine, state: GameState, s: SeatId): number {
  return engine.netWorth(state, s);
}

export function createSimDriver(engine: Engine, brains: Partial<Record<SeatId, Brain>>, hooks: Partial<Record<SeatId, SimHooks>>, labels: Partial<Record<SeatId, string>>, loanStats: LoanStats) {
  const memos: Partial<Record<SeatId, SeatMemo>> = {};
  const mems: Partial<Record<SeatId, SimMem>> = {};
  const turnActions: Partial<Record<SeatId, { turn: number; n: number; hook: number; veto: number }>> = {};

  function actor(state: Readonly<GameState>): SeatId | null {
    if (state.status !== "playing") return null;
    if (state.pending.length > 0) {
      const p = state.pending[0]!;
      const g = state as GameState;
      const answering = p.seats.filter((s) => engine.docket(g, s).some((d) => ANSWER_TYPES.includes(d.action.type)));
      const pool = answering.length ? answering : p.seats;
      return pool.find((s) => brains[s]) ?? null;
    }
    return brains[state.turn.active] ? state.turn.active : null;
  }

  /** R11: the other seats' bids for `cents`; the winning note as [propose, sign] actions, or null. */
  function auction(state: GameState, borrower: SeatId, cents: number, quarters: number, kind: "mbp" | "hm"): { actions: Action[]; lender: SeatId; rate: number; pledged: boolean } | null {
    const q = state.clock.quarter;
    let quote = 800;
    try {
      quote = termLoanQuote(state, borrower)?.rateBp ?? (state.modules.macro?.baseBp ?? 400) + 400;
    } catch {
      /* */
    }
    const ceiling = kind === "mbp" ? quote : USURY_BP;
    const accept = kind === "mbp" ? quote : quote + 1200;
    // Pledge: the borrower's cheapest unmortgaged deed worth sum..2× sum (R11's cap), if any.
    let pledge: number | null = null;
    let best = Infinity;
    for (const l of state.lots) {
      if (l.owner !== borrower || l.mortgaged) continue;
      const av = assessedValue(state, l.square);
      if (av >= cents && av <= 2 * cents && av < best) (best = av), (pledge = l.square);
    }
    const active = state.seats.filter((s) => s.status === "active").map((s) => s.id);
    let leader: SeatId | null = null;
    let lnw = -Infinity;
    const nw: Record<string, number> = {};
    for (const s of active) {
      nw[s] = seatNw(engine, state, s);
      if (nw[s]! > lnw) (lnw = nw[s]!), (leader = s);
    }
    const order = [...active.slice(active.indexOf(borrower) + 1), ...active.slice(0, active.indexOf(borrower))];
    let win: { lender: SeatId; rate: number } | null = null;
    for (const s of order) {
      if (s === borrower || !brains[s]) continue;
      const cash = state.ledger.cash[s] ?? 0;
      const reserve = Math.max(30000, 0.15 * nw[s]!);
      if (cash - reserve < cents) continue;
      let charters = 0;
      for (let w = 1; w <= 8; w++) if (charterHolder(state, w as never) === s) charters += 1;
      if (q <= 6 && charters > 0) continue;
      if (borrower === leader && s !== leader) continue;
      let notes = 0;
      for (const p of Object.values(state.positions)) if (p.creditor === s && p.status === "open" && p.kind === "contract_loan") notes += p.principal;
      if (notes + cents > 0.3 * Math.max(0, nw[s]!)) continue;
      const fin = labels[s] === "financier" ? 200 : 0;
      const hurdle = (pledge !== null ? 600 : 1000) - fin;
      const rate = Math.ceil(Math.max(hurdle, quote - 50) / 25) * 25;
      if (rate > ceiling) continue;
      if (!win || rate < win.rate) win = { lender: s, rate };
    }
    if (!win) {
      loanStats.noBid += 1;
      return null;
    }
    if (win.rate > accept) {
      loanStats.refused += 1;
      return null;
    }
    const term = kind === "hm" ? 4 : quarters <= 4 ? 4 : 8;
    const mk = (pl: number | null): Action[] => {
      const draft = {
        title: "Table loan",
        parties: [borrower, win!.lender],
        clauses: [
          {
            id: "loan",
            trigger: { kind: "immediately" },
            action: { kind: "loan", lender: win!.lender, borrower, principalCents: cents, rateBp: win!.rate, termQuarters: term, schedule: "annuity", collateral: pl !== null ? [0] : [] },
            penalty: pl !== null ? { kind: "forfeit", collateral: [0] } : null,
            repeat: false,
            governing: null,
          },
        ],
        collateral: pl !== null ? [{ party: borrower, asset: { kind: "deed", square: pl } }] : [],
        registered: true,
        expiryQuarter: q + term + 1,
        governing: "exact",
      };
      return [{ type: "contracts/propose", seat: borrower, draft } as Action, { type: "contracts/sign", seat: win!.lender, contract: "?" } as Action];
    };
    return { actions: mk(pledge), lender: win.lender, rate: win.rate, pledged: pledge !== null, ...(pledge !== null ? { alt: mk(null) } : {}) } as never;
  }

  function applyAuction(state: GameState, seat: SeatId, a: Action): SimStep | null {
    const ll = LLx();
    if (!ll.loanAuction) return null;
    let cents = 0;
    let quarters = 8;
    let kind: "mbp" | "hm";
    if (a.type === "banking/takeLoan") {
      cents = (a as { cents: number }).cents;
      quarters = (a as { quarters: number }).quarters;
      kind = "mbp";
    } else if (a.type === "banking/hmBorrow") {
      cents = (a as { cents: number }).cents;
      kind = "hm";
    } else return null;
    if ((a as { seat: SeatId }).seat !== seat || cents < 10000) return null;
    loanStats.requests += 1;
    if (kind === "hm") loanStats.requestsHm += 1;
    const res = auction(state, seat, cents, quarters, kind) as (ReturnType<typeof auction> & { alt?: Action[] }) | null;
    if (!res) return null;
    for (const acts of [res.actions, res.alt].filter(Boolean) as Action[][]) {
      try {
        const r1 = engine.apply(state, acts[0]!, { checkInvariants: false });
        const ev = r1.events.find((e) => e.type === "contracts/proposed") as unknown as { contract: string } | undefined;
        if (!ev) continue;
        const sign = { ...(acts[1] as object), contract: ev.contract } as Action;
        const r2 = engine.apply(r1.state, sign, { checkInvariants: false });
        const pledged = acts === res.actions && res.pledged;
        loanStats.won += 1;
        if (kind === "hm") loanStats.wonHm += 1;
        loanStats.principal += cents;
        loanStats.rateSum += cents * res.rate;
        if (pledged) loanStats.pledged += 1;
        const lb = labels[res.lender] ?? "?";
        const b = (loanStats.byLender[lb] ??= [0, 0]);
        b[0] += 1;
        b[1] += cents;
        return { state: r2.state, events: [...r1.events, ...r2.events], seat, action: sign, decision: null, hook: true, auction: { lender: res.lender, principal: cents, rateBp: res.rate, pledged } };
      } catch (e) {
        if (!isEngineError(e)) throw e;
      }
    }
    return null;
  }

  function step(state: GameState): SimStep | null {
    const seat = actor(state);
    if (!seat) return null;
    const brain = brains[seat]!;
    const turn = state.turn.turnNumber;
    let memo = memos[seat];
    if (!memo || memo.turn !== turn) memos[seat] = memo = newMemo(turn);
    const ta = turnActions[seat]?.turn === turn ? turnActions[seat]! : (turnActions[seat] = { turn, n: 0, hook: 0, veto: 0 });
    const h = hooks[seat] ?? {};
    const mem = (mems[seat] ??= {});
    const ownDesk = state.turn.active === seat && (state.turn.phase === "desk" || state.turn.phase === "resolve") && !state.pending.some((p) => p.seats.includes(seat));
    const tryHook = (phase: "pre" | "post"): SimStep | null => {
      if (!h.move || !ownDesk || ta.hook >= MAX_HOOK_PER_TURN || ta.n >= MAX_TURN_ACTIONS || (state.ledger.cash[seat] ?? 0) < 0) return null;
      let a: Action | null = null;
      try {
        a = h.move({ phase, engine, state, seat, brain, memo: memo!, mem });
      } catch {
        a = null;
      }
      if (!a || memo!.failed.includes(actionKey(a))) return null;
      ta.hook += 1;
      try {
        const r = engine.apply(state, a, { checkInvariants: false });
        ta.n += 1;
        mem.hookActions = (mem.hookActions ?? 0) + 1;
        return { state: r.state, events: r.events, seat, action: a, decision: null, hook: true };
      } catch (e) {
        if (!isEngineError(e)) throw e;
        memo!.failed.push(actionKey(a));
        return null;
      }
    };
    const pre = tryHook("pre");
    if (pre) return pre;
    let refusals = 0;
    for (;;) {
      let decision: Decision | null = null;
      let action: Action | null = null;
      if (refusals < MAX_REFUSALS && ta.n < MAX_TURN_ACTIONS) {
        decision = decide(engine, state, seat, brain, memo);
        action = decision?.action ?? null;
        if (decision?.kind === "core") {
          const post = tryHook("post");
          if (post) return post;
        }
        if (decision && h.veto && ta.veto < MAX_VETO && h.veto(decision, { state, seat, mem })) {
          ta.veto += 1;
          memo.failed.push(actionKey(decision.action));
          continue;
        }
      }
      if (!action) action = fallbackAction(engine, state, seat, memo.failed);
      if (!action) action = fallbackAction(engine, state, seat);
      if (!action) throw new Error(`AI ${seat} has no legal action (phase ${state.turn.phase})`);
      // R11: ask the table before MBP or the Harbourmaster lends.
      if (action.type === "banking/takeLoan" || action.type === "banking/hmBorrow") {
        const au = applyAuction(state, seat, action);
        if (au) {
          ta.n += 1;
          memo.done.push(actionKey(action));
          memo.borrowed = true;
          if (decision && decision.kind !== "emergency") memo.deskActions += 1;
          return au;
        }
      }
      try {
        const r = engine.apply(state, action, { checkInvariants: false });
        ta.n += 1;
        const kind = decision?.kind;
        const key = actionKey(action);
        if (decision && kind !== "pending" && kind !== "core" && kind !== "fallback") {
          memo.done.push(key);
          if (kind !== "emergency") memo.deskActions += 1;
          if (action.type === "contracts/propose") memo.done.push("propose");
          if (action.type === "contracts/fileSuit" && (action as { contract: string | null }).contract === null) memo.done.push("nuisance");
          if (kind === "finance" || action.type === "banking/takeLoan" || action.type === "property/mortgage" || action.type === "banking/hmBorrow" || action.type === "bourse/issueBond") memo.borrowed = true;
          if (kind === "treasury") memo.repaid = true;
        }
        if (decision && state.pending.some((p) => p.seats.includes(seat)) && kind !== "pending") memo.pendingSide += 1;
        const before = state.pending.find((p) => p.seats.includes(seat));
        if (before && r.state.pending.some((p) => p.id === before.id && p.seats.includes(seat)) && (kind === "pending" || kind === "fallback")) memo.failed.push(key);
        return { state: r.state, events: r.events, seat, action, decision, hook: false };
      } catch (e) {
        if (!isEngineError(e)) throw e;
        refusals += 1;
        memo.failed.push(actionKey(action));
        if (refusals > MAX_REFUSALS + 4) throw new Error(`AI ${seat} stuck: ${e.message}`);
      }
    }
  }

  return { engine, memos, mems, actor, step };
}
