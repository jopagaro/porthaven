/**
 * What one seat may see of the table (the LAN server's redacted view, server/src/redact.ts),
 * built cheaply for the AI: a shallow copy of the state that shares every untouched object with
 * the original and replaces only the parts that hold other seats' secrets.
 *
 *  - politics: other seats' bribes on the agenda and in the bribe log, their scandal below 25
 *    (read as 0: the viewer cannot tell 0 from 24), their hidden flows, the sealed tender bids,
 *    and the telephone (`race.dark`, stripped from every view, the caller's own included);
 *  - politics, too: each councillor's one-off bonus points for other seats (the donor's bonus, a
 *    favour), and other seats' scandal still to be folded in from contracts;
 *  - banking: other seats' sealed rates on the table's loan requests;
 *  - positions the server never sends to this seat: another seat's undiscovered Harbourmaster
 *    loan, the positions of a handshake (or an unsigned offer) it is not party to, and (edition 3)
 *    an unpaid landing fee between two other players;
 *  - contracts: those private contracts themselves, their flows, other seats' undeclared flows
 *    and contract scandal, and the gifts of a deal it neither made, received nor may see;
 *  - edition 3 only: other seats' cash, shown only as its band (the rival chips' "ƒ2–3k"), read
 *    at the middle of the band.
 *
 * The position and contract rules are the server's (redact.ts updatePrivacyBook); ai/test/mask.test.ts
 * holds the two to the same answer.
 *
 * The hidden cycle phase is left in place (engine readers price with it) and the AI never reads
 * it: its belief is filtered from the public record (belief.ts).
 *
 * Every political reader the AI calls (disposition, councillorViews, pPass, electionScore) runs on
 * this view, so a rival's secret bribe or hidden scandal never moves an AI decision.
 */
import { mayoralty } from "./engine";
import type { GameState, SeatId } from "./engine";

/** Scandal is public from 25 (GAME_DESIGN §12). */
const SCANDAL_VISIBLE_AT = 25;

type Obj = Record<string, unknown>;

const cache = new WeakMap<object, Map<SeatId, GameState>>();

/** The middle of the cash band another seat's chip shows (in debt, under ƒ500, ƒ500–1,000, then each ƒ1,000). */
export function bandMidCents(c: number): number {
  if (c < 0) return -10_000;
  if (c < 50_000) return 25_000;
  if (c < 100_000) return 75_000;
  return Math.floor(c / 100_000) * 100_000 + 50_000;
}

function maskPolitics(pol: Obj, seat: SeatId): Obj {
  const out: Obj = { ...pol };
  const agenda = pol["agenda"] as Array<Obj & { bribes: Array<{ seat: string }> }> | undefined;
  if (agenda) out["agenda"] = agenda.map((m) => (m.bribes.some((b) => b.seat !== seat) ? { ...m, bribes: m.bribes.filter((b) => b.seat === seat) } : m));
  const log = pol["bribeLog"] as Array<{ seat: string }> | undefined;
  if (log) out["bribeLog"] = log.filter((b) => b.seat === seat);
  const tenders = pol["tenders"] as Array<Obj & { bids?: Array<{ seat: string }> }> | undefined;
  if (tenders) out["tenders"] = tenders.map((t) => (Array.isArray(t.bids) ? { ...t, bids: t.bids.filter((b) => b.seat === seat) } : t));
  const seats = pol["seats"] as Record<string, Obj & { scandal: number; hiddenFlows?: number }> | undefined;
  if (seats) {
    const s2: Record<string, Obj> = {};
    for (const k of Object.keys(seats)) {
      const s = seats[k]!;
      s2[k] = k === seat ? s : { ...s, scandal: s.scandal < SCANDAL_VISIBLE_AT ? 0 : s.scandal, hiddenFlows: 0 };
    }
    out["seats"] = s2;
  }
  const race = pol["race"] as Obj | undefined;
  if (race && "dark" in race) {
    const { dark: _dark, ...rest } = race;
    out["race"] = rest;
  }
  // Each seat sees only its own one-off points with a councillor (the server sends no one else's).
  const councillors = pol["councillors"] as Array<Obj & { bonus?: Record<string, number> }> | undefined;
  if (councillors && councillors.some((c) => c.bonus && Object.keys(c.bonus).some((k) => k !== seat))) {
    out["councillors"] = councillors.map((c) => (c.bonus && Object.keys(c.bonus).some((k) => k !== seat) ? { ...c, bonus: keepOnly(c.bonus, seat) } : c));
  }
  const inbound = pol["inbound"] as (Obj & { contractsScandal?: Record<string, number> }) | undefined;
  if (inbound?.contractsScandal && Object.keys(inbound.contractsScandal).some((k) => k !== seat)) {
    out["inbound"] = { ...inbound, contractsScandal: keepOnly(inbound.contractsScandal, seat) };
  }
  return out;
}

function keepOnly<T>(m: Record<string, T>, seat: SeatId): Record<string, T> {
  return seat in m ? { [seat]: m[seat]! } : {};
}

const SEAT_KEY = /^s[0-7]$/;

interface ContractLike {
  proposer: string;
  status: string;
  visibility?: "public" | "private";
  draft: { parties: string[]; registered: boolean };
}

/** As the server's contractIsPrivate: a handshake, or an unsigned offer of any kind. */
function contractIsPrivate(c: ContractLike): boolean {
  if (c.visibility === "private") return true;
  if (!c.draft.registered) return true;
  return c.status === "offered" || c.status === "rejected" || c.status === "withdrawn";
}

/** Ids of the private contracts `seat` is not party to (the server deletes them from its view). */
function hiddenContracts(state: Readonly<GameState>, seat: SeatId): Set<string> {
  const out = new Set<string>();
  const all = (state.modules as unknown as { contracts?: { contracts?: Record<string, ContractLike> } }).contracts?.contracts ?? {};
  for (const id of Object.keys(all)) {
    const c = all[id]!;
    if (contractIsPrivate(c) && c.proposer !== seat && !c.draft.parties.includes(seat)) out.add(id);
  }
  return out;
}

/**
 * As the server's updatePrivacyBook: may `seat` see position `p`? An undiscovered Harbourmaster loan and (edition 3) an
 * unpaid landing fee only by its two parties; a position of a private contract only by the contract's parties.
 */
function positionVisible(p: GameState["positions"][string], seat: SeatId, e3: boolean, hidden: Set<string>): boolean {
  const t = p.terms as { loan?: unknown; discovered?: unknown; contract?: unknown };
  const parties = () => [p.debtor, p.creditor].some((x) => SEAT_KEY.test(x) && x === seat);
  if (p.module === "banking" && t.loan === "harbourmaster" && t.discovered !== true) return parties();
  if (e3 && p.module === "property" && p.kind === "unpaidRent") return parties();
  if (typeof t.contract === "string") return !hidden.has(t.contract);
  return true;
}

function maskContracts(ct: Obj, seat: SeatId, hidden: Set<string>): Obj {
  const out: Obj = { ...ct };
  const contracts = ct["contracts"] as Record<string, unknown> | undefined;
  if (contracts && hidden.size) {
    const kept: Record<string, unknown> = {};
    for (const id of Object.keys(contracts)) if (!hidden.has(id)) kept[id] = contracts[id];
    out["contracts"] = kept;
  }
  const flows = ct["handshakeFlows"] as Array<{ payer: string; payee: string }> | undefined;
  if (Array.isArray(flows)) out["handshakeFlows"] = flows.filter((f) => f.payer === seat || f.payee === seat);
  for (const k of ["undeclaredFlows", "scandal"]) {
    const m = ct[k] as Record<string, unknown> | undefined;
    if (m && typeof m === "object") out[k] = keepOnly(m, seat);
  }
  const gifts = ct["gifts"] as Array<{ contract: string; from: string; to: string }> | undefined;
  if (Array.isArray(gifts)) out["gifts"] = gifts.filter((g) => g.from === seat || g.to === seat || !hidden.has(g.contract));
  return out;
}

function maskBanking(bk: Obj, seat: SeatId): Obj {
  const reqs = bk["tableRequests"] as Array<Obj & { bids: Array<{ seat: string }> }> | undefined;
  if (!reqs || reqs.length === 0) return bk;
  return { ...bk, tableRequests: reqs.map((r) => ({ ...r, bids: r.bids.filter((b) => b.seat === seat) })) };
}

/**
 * The state as `seat` may see it (cached per state object and seat). Under editions 1–2 other
 * seats' cash is left exact, so solo games keep their cash reading; every other secret is masked.
 */
export function seatState(state: Readonly<GameState>, seat: SeatId): Readonly<GameState> {
  let bySeat = cache.get(state);
  const hit = bySeat?.get(seat);
  if (hit) return hit;
  const modules = { ...(state.modules as unknown as Obj) };
  if (modules["politics"]) modules["politics"] = maskPolitics(modules["politics"] as Obj, seat);
  if (modules["banking"]) modules["banking"] = maskBanking(modules["banking"] as Obj, seat);
  const e3 = !!mayoralty(state.config);
  const hidden = hiddenContracts(state, seat);
  if (modules["contracts"]) modules["contracts"] = maskContracts(modules["contracts"] as Obj, seat, hidden);
  let positions = state.positions;
  for (const id of Object.keys(state.positions)) {
    if (positionVisible(state.positions[id]!, seat, e3, hidden)) continue;
    if (positions === state.positions) positions = { ...state.positions };
    delete (positions as Record<string, unknown>)[id];
  }
  let ledger = state.ledger;
  if (e3) {
    const cash: Record<string, number> = { ...(state.ledger.cash as Record<string, number>) };
    for (const s of state.seats) if (s.id !== seat && typeof cash[s.id] === "number") cash[s.id] = bandMidCents(cash[s.id]!);
    ledger = { ...state.ledger, cash: cash as typeof state.ledger.cash };
  }
  const out = { ...(state as GameState), positions, ledger, modules: modules as unknown as GameState["modules"] } as GameState;
  if (!bySeat) {
    bySeat = new Map();
    cache.set(state, bySeat);
  }
  bySeat.set(seat, out);
  return out;
}
