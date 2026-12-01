/**
 * Tuning pass on the Mayoralty (e-recommendation.md): the critique's modellable fixes as sim-only
 * engine logic, installed as `globalThis.__MT`. Bundle-time patches in mp-mayor-tune-patches.ts
 * call into it behind `__LL` flags; with no flags every entry point returns "no change", so the
 * patched engine plays exactly as the c-sim bundle (dist/mp-mayor.mjs) did.
 *
 * New state lives at `state.modules.politics.mt` (plain JSON):
 *   snap  — the quarter-start snapshot: ward value shares, Reputation, the PGZ chair (flag qSnap);
 *   spend — lobbying + donations per councillor per seat this quarter (flag spendCap).
 */
import type { GameState, SeatId } from "../../engine/src/core/types";
import { WARDS } from "../../engine/src/core/board";
import { affectedParty, wardValueShare } from "../../engine/src/modules/politics/council";
import { isChair } from "./mp-mayor-rules";

type S = Readonly<GameState>;
const LL = (): Record<string, any> => ((globalThis as { __LL?: Record<string, any> }).__LL ?? {});

interface MT {
  snap: { q: number; ws: Record<number, Record<string, number>>; rep: Record<string, number>; pgz: string | null } | null;
  spend: Record<string, { q: number; c: number }>;
}

function mtOf(state: GameState): MT {
  const p = state.modules.politics as unknown as { mt?: MT };
  return (p.mt ??= { snap: null, spend: {} });
}
function mtR(state: S): MT | null {
  return ((state.modules.politics as unknown as { mt?: MT }).mt ?? null) as MT | null;
}

/** A quarter that ends in a Mayor vote: the Q4 election, or a No Confidence motion on the agenda. */
function voteQuarter(state: S): boolean {
  if (state.clock.quarterOfYear === 4) return true;
  return state.modules.politics.agenda.some((m) => (m.spec as { kind: string }).kind === "noConfidence");
}

/** core/quarterStarted: record what the quarter's rules read "as at the start of the quarter". */
function quarterStart(state: GameState): void {
  const mt = mtOf(state);
  const ws: Record<number, Record<string, number>> = {};
  const rep: Record<string, number> = {};
  let pgz: string | null = null;
  for (const s of state.seats) {
    if (s.status !== "active") continue;
    rep[s.id] = state.modules.politics.seats[s.id]?.reputation ?? 50;
    if (isChair(state, s.id, "PGZ")) pgz = s.id;
  }
  for (const w of WARDS) {
    const row: Record<string, number> = {};
    for (const s of state.seats) if (s.status === "active") row[s.id] = wardValueShare(state, s.id, w.id);
    ws[w.id] = row;
  }
  mt.snap = { q: state.clock.quarter, ws, rep, pgz };
  for (const k of Object.keys(mt.spend)) if (mt.spend[k]!.q < state.clock.quarter) delete mt.spend[k];
}

/** Fix 3b: in a quarter that ends in a Mayor vote, ward holdings count as at the quarter's start. */
function wardShare(state: S, seat: SeatId, ward: number): number | undefined {
  if (!LL().wardSnap) return undefined;
  const s = mtR(state)?.snap;
  if (!s || s.q !== state.clock.quarter || !voteQuarter(state)) return undefined;
  return s.ws[ward]?.[seat] ?? 0;
}

/** Fix 9: eligibility reads Reputation at the start of the quarter. */
function repAt(state: S, seat: SeatId): number | undefined {
  if (!LL().repSnap) return undefined;
  const s = mtR(state)?.snap;
  if (!s || s.q !== state.clock.quarter) return undefined;
  return s.rep[seat];
}

/** Fix 7: the endorsing chair must have held the Gazette at the start of the quarter. */
function heldChair(state: S, seat: SeatId, ticker: string): boolean {
  const s = mtR(state)?.snap;
  if (ticker !== "PGZ") return true;
  if (!s || s.q !== state.clock.quarter) return false;
  return s.pgz === seat;
}

/** Fix 2: antagonism only for declared stances (the sponsor's own counts); never the affected party. */
function antagExempt(state: S, m: any, seat: SeatId): boolean {
  if (!LL().antagDeclared) return false;
  const a = affectedParty(state, m.spec);
  if (a && a.seat === seat) return true;
  return m.stances[seat] === undefined && m.sponsor !== seat;
}

/** Fix 11: the money cap, cents of lobbying + donations still allowed this quarter. */
function capRoom(state: S, cid: string, seat: SeatId): number {
  const cap = LL().spendCap as number | undefined;
  if (!cap) return Infinity;
  const r = mtR(state)?.spend[`${cid}|${seat}`];
  return cap - (r && r.q === state.clock.quarter ? r.c : 0);
}
function spent(state: GameState, cid: string, seat: SeatId, cents: number): void {
  if (!LL().spendCap) return;
  const mt = mtOf(state);
  const k = `${cid}|${seat}`;
  const r = mt.spend[k];
  mt.spend[k] = r && r.q === state.clock.quarter ? { q: r.q, c: r.c + cents } : { q: state.clock.quarter, c: cents };
}

/** Mayor vote only: the ward term (40 × share) weighted by elecWardW (1 = as disposition). Returns the change. */
function wardAdj(state: S, c: any, seat: SeatId): number {
  const k = LL().elecWardW as number | undefined;
  if (k === undefined || c.ward === null || c.vacant) return 0;
  const sh = wardShare(state, seat, c.ward) ?? wardValueShare(state, seat, c.ward);
  return (k - 1) * 40 * sh;
}

export const MT = { quarterStart, wardShare, repAt, heldChair, antagExempt, capRoom, spent, wardAdj };
(globalThis as { __MT?: unknown }).__MT = MT;
