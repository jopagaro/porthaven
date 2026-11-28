/**
 * Hidden information: what one seat may see of the authoritative state and event
 * stream (GAME_DESIGN §20.4 `redact(state, seat)`).
 *
 * The server keeps the full GameState. Every client gets `redactState(state, seat)`
 * and `redactEvent(event, seat)` instead. Hidden from other seats:
 *   - Harbourmaster debt: his loans (until an audit discovers them), their events,
 *     journal entries and per-seat flows, favours and smuggling offers;
 *   - handshake (private) contracts and offers you are not a party to, their
 *     positions, flows and events;
 *   - Market Tips (and, from everyone, whether a tip is genuine), private notes,
 *     private card effects, undelivered secret effects;
 *   - sealed bids (property, banking, events and politics tenders) until revealed,
 *     the AI's private auction limits;
 *   - bribes (unless reported) and scandal below 25;
 *   - secret objectives (any `objective(s)` field under a seat);
 *   - the macro cycle phase (hidden from everyone), the RNG streams and the seed
 *     (both would let a client predict the dice);
 *   - unread post: each seat's in-tray lives on the server (see post.ts) and is only
 *     ever sent to its owner.
 *
 * Spectators (viewer = null) see only what is public.
 *
 * Privacy that must survive the object it describes (a Harbourmaster loan that has
 * been repaid and removed, a handshake that has ended) is tracked by `PrivacyBook`,
 * which the room updates after every action, before it redacts that action's events.
 */
import type { GameEvent, GameState, JournalEntry, PendingDecision, Position, SeatId } from "@lien/engine";

export type Viewer = SeatId | null;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const SEAT_KEY = /^s[0-7]$/;

/** Ledger reasons whose per-seat flows are private to that seat. */
const PRIVATE_REASON = /^(banking:(harbourmaster(Loan|Rollover|Repayment)|smuggling|policePayoff)|politics:bribe|contracts:handshakePay|bourse:(tip|rumour))$/;

/** Events that only the seat named in `seat` may see. */
const SEAT_PRIVATE_EVENTS = new Set<string>([
  "banking/hmLoan",
  "banking/hmRollover",
  "banking/hmRung",
  "banking/hmReported",
  "banking/hmPaidInKind",
  "banking/smuggling",
  "banking/statement",
  "bourse/tip",
  "events/tipReceived",
]);

/** Scandal is hidden until it reaches 25 (GAME_DESIGN §12). */
const SCANDAL_VISIBLE_AT = 25;

// ------------------------------------------------------------------ privacy book

/**
 * Who may see each private position and contract. Entries are added while the
 * object is private and kept after it disappears from the state, so later events
 * about it (a repaid Harbourmaster loan) stay hidden too. An object that becomes
 * public (an audit discovers the loan) is removed.
 */
export interface PrivacyBook {
  /** position id → seats allowed to see it */
  positions: Record<string, SeatId[]>;
  /** contract id → seats allowed to see it (its parties) */
  contracts: Record<string, SeatId[]>;
}

export function emptyPrivacyBook(): PrivacyBook {
  return { positions: {}, contracts: {} };
}

interface ContractLike {
  id: string;
  proposer: SeatId;
  status: string;
  visibility?: "public" | "private";
  draft: { parties: SeatId[]; registered: boolean };
}

function contractsOf(state: GameState): Record<string, ContractLike> {
  const c = (state.modules as unknown as { contracts?: { contracts?: Record<string, ContractLike> } }).contracts;
  return c?.contracts ?? {};
}

/** A contract is private while it is a handshake, or an unsigned offer of any kind. */
function contractIsPrivate(c: ContractLike): boolean {
  if (c.visibility === "private") return true;
  if (!c.draft.registered) return true;
  return c.status === "offered" || c.status === "rejected" || c.status === "withdrawn";
}

function hmPrivate(p: Position): boolean {
  const t = p.terms as { loan?: unknown; discovered?: unknown };
  return p.module === "banking" && t.loan === "harbourmaster" && t.discovered !== true;
}

/** Update the book from the current state (call after every apply, before redacting its events). */
export function updatePrivacyBook(book: PrivacyBook, state: GameState): void {
  const contracts = contractsOf(state);
  for (const [id, c] of Object.entries(contracts)) {
    if (contractIsPrivate(c)) book.contracts[id] = uniq([c.proposer, ...c.draft.parties]);
    else delete book.contracts[id];
  }
  for (const p of Object.values(state.positions)) {
    if (hmPrivate(p)) {
      book.positions[p.id] = seatsIn([p.debtor, p.creditor]);
      continue;
    }
    const contract = (p.terms as { contract?: unknown }).contract;
    if (typeof contract === "string" && book.contracts[contract]) {
      book.positions[p.id] = book.contracts[contract]!;
      continue;
    }
    if (book.positions[p.id]) delete book.positions[p.id];
  }
}

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

function seatsIn(xs: string[]): SeatId[] {
  return xs.filter((x): x is SeatId => SEAT_KEY.test(x));
}

function allowed(list: SeatId[] | undefined, viewer: Viewer): boolean {
  if (!list) return true;
  return viewer !== null && list.includes(viewer);
}

// ------------------------------------------------------------------ state

export interface RedactedState extends Obj {}

/**
 * The state as `viewer` may see it: a deep copy with private fields removed or
 * masked. `redactions` lists what was hidden (paths, for debugging and tests).
 */
export function redactState(state: GameState, viewer: Viewer, book?: PrivacyBook): { state: RedactedState; redactions: string[] } {
  const b = book ?? (() => {
    const fresh = emptyPrivacyBook();
    updatePrivacyBook(fresh, state);
    return fresh;
  })();
  const out = JSON.parse(JSON.stringify(state)) as Obj;
  const red: string[] = [];
  const mine = (seat: unknown) => viewer !== null && seat === viewer;

  // --- prediction: the seed and RNG streams would let a client compute the dice.
  const config = out.config as Obj;
  config.seed = 0;
  out.rng = {};
  red.push("config.seed", "rng");
  for (const [i, s] of (config.seats as Obj[]).entries()) {
    if (`s${i}` !== viewer && Array.isArray(s.vices) && s.vices.length > 0) {
      s.vices = [];
      red.push(`config.seats.${i}.vices`);
    }
  }

  // --- positions
  const positions = out.positions as Record<string, Obj>;
  for (const id of Object.keys(positions)) {
    if (!allowed(b.positions[id], viewer)) {
      delete positions[id];
      red.push(`positions.${id}`);
    }
  }

  // --- ledger: another seat's cash shows only as its band (the rival chips' "ƒ2–3k") while the game is on; the final
  // account at game over shows everything.
  const ledger = out.ledger as Obj;
  if (state.status !== "over") {
    const cash = ledger.cash as Record<string, Json>;
    for (const k of Object.keys(cash)) {
      const c = cash[k];
      if (SEAT_KEY.test(k) && !mine(k) && typeof c === "number") cash[k] = cashBandFloor(c);
    }
    red.push("ledger.cash(others: band floor)");
  }
  // --- ledger: other seats' private flows
  const flows = ledger.entityFlows as Record<string, Record<string, Json>>;
  for (const [entity, byReason] of Object.entries(flows)) {
    if (!SEAT_KEY.test(entity) || mine(entity)) continue;
    for (const reason of Object.keys(byReason)) {
      if (PRIVATE_REASON.test(reason)) {
        delete byReason[reason];
        red.push(`ledger.entityFlows.${entity}.${reason}`);
      }
    }
  }

  // --- pending decisions
  out.pending = (out.pending as Obj[]).map((p) => redactPendingObj(p, viewer, red));

  const modules = out.modules as Record<string, Obj>;
  redactMacro(modules.macro, red);
  redactBanking(modules.banking, viewer, red);
  redactBourse(modules.bourse, viewer, red);
  redactEvents(modules.events, viewer, red);
  redactPolitics(modules.politics, viewer, red);
  redactProperty(modules.property, viewer, red);
  redactContracts(modules.contracts, viewer, b, red);
  sweepObjectives(modules, viewer, null, "modules", red);

  return { state: out as RedactedState, redactions: red };
}

/**
 * The floor of a cash band (the bands every screen shows for another seat: in debt, under ƒ500, ƒ500–1,000, then each
 * ƒ1,000): -ƒ1 for any debt, ƒ0, ƒ500, or the whole thousand below. A band computed from it is the true one.
 */
export function cashBandFloor(cents: number): number {
  if (cents < 0) return -100;
  if (cents < 50_000) return 0;
  if (cents < 100_000) return 50_000;
  return Math.floor(cents / 100_000) * 100_000;
}

/** Actions whose very type is private: another seat must not learn from an event frame's cause that they happened. */
const PRIVATE_ACTION = /^(banking\/(hmBorrow|hmSetRollover|hmPayInKind|hmReport|smuggle)|politics\/bribe)/;

/**
 * What a seat may see of the action that caused a batch: the actor's own action in full; anybody else's unless the
 * action is private (a Harbourmaster loan, a bribe) or every one of its events was hidden from this seat (a handshake
 * between two others), in which case only that something happened (the frame keeps the log in step).
 */
export function redactCause<C extends { seat: SeatId | null; type: string }>(cause: C, viewer: Viewer, sent: number, total: number): C {
  if (cause.seat === null || cause.seat === viewer) return cause;
  if (PRIVATE_ACTION.test(cause.type) || (total > 0 && sent === 0)) return { ...cause, seat: null, type: "hidden" };
  return cause;
}

function redactPendingObj(p: Obj, viewer: Viewer, red: string[]): Obj {
  const data = p.data as Obj | undefined;
  if (!data || typeof data !== "object") return p;
  const d: Obj = { ...data };
  if (d.bids && typeof d.bids === "object" && !Array.isArray(d.bids)) {
    d.bids = keepOnly(d.bids as Obj, viewer);
    red.push(`pending.${String(p.id)}.bids`);
  }
  if ("aiLimits" in d) {
    delete d.aiLimits;
    red.push(`pending.${String(p.id)}.aiLimits`);
  }
  return { ...p, data: d };
}

/** Keep only the viewer's key of a seat-keyed map. */
function keepOnly(m: Obj, viewer: Viewer): Obj {
  const o: Obj = {};
  if (viewer !== null && viewer in m) o[viewer] = m[viewer]!;
  return o;
}

function redactMacro(m: Obj | undefined, red: string[]): void {
  if (!m || !("phase" in m)) return;
  m.phase = null;
  m.ageInPhase = null;
  m.pendingSurpriseBp = 0;
  if (Array.isArray(m.history)) for (const h of m.history as Obj[]) h.phase = null;
  red.push("modules.macro.phase", "modules.macro.ageInPhase", "modules.macro.pendingSurpriseBp", "modules.macro.history[].phase");
}

function redactBanking(m: Obj | undefined, viewer: Viewer, red: string[]): void {
  if (!m) return;
  const hm = m.hm as Obj | undefined;
  const seats = (hm?.seats ?? {}) as Record<string, Obj>;
  for (const [seat, h] of Object.entries(seats)) {
    if (seat === viewer) continue;
    h.favours = 0;
    h.nextLoanExtraQBp = 0;
    h.smugglingOfferTurn = null;
    red.push(`modules.banking.hm.seats.${seat}`);
  }
  const auctions = (m.auctions ?? {}) as Record<string, Obj>;
  for (const [id, a] of Object.entries(auctions)) {
    a.bids = keepOnly((a.bids ?? {}) as Obj, viewer);
    red.push(`modules.banking.auctions.${id}.bids`);
  }
  if (Array.isArray(m.notices)) {
    const before = m.notices.length;
    m.notices = (m.notices as Obj[]).filter((n) => !(n.kind === "scandal" && n.seat !== null && n.seat !== viewer));
    if (m.notices.length !== before) red.push("modules.banking.notices(scandal)");
  }
}

function redactBourse(m: Obj | undefined, viewer: Viewer, red: string[]): void {
  if (!m) return;
  const tips = (m.tips ?? {}) as Record<string, Obj[]>;
  const kept: Record<string, Json> = {};
  for (const [seat, list] of Object.entries(tips)) {
    if (seat !== viewer) continue;
    kept[seat] = list.map((t) => {
      const { genuine: _g, ...rest } = t;
      return rest;
    });
  }
  m.tips = kept;
  red.push("modules.bourse.tips");
  if (m.macroSurprise !== null && m.macroSurprise !== undefined) {
    m.macroSurprise = null;
    red.push("modules.bourse.macroSurprise");
  }
  if (Array.isArray(m.rumours)) for (const r of m.rumours as Obj[]) if (r.seat !== viewer) r.seat = null;
  const scandal = (m.scandal ?? {}) as Obj;
  m.scandal = keepOnly(scandal, viewer);
}

function redactEvents(m: Obj | undefined, viewer: Viewer, red: string[]): void {
  if (!m) return;
  const seats = (m.seats ?? {}) as Record<string, Obj>;
  for (const [seat, s] of Object.entries(seats)) {
    if (seat === viewer) {
      s.tips = ((s.tips ?? []) as Obj[]).map((t) => {
        const { truthful: _t, ...rest } = t;
        return rest;
      });
      continue;
    }
    s.tips = [];
    s.notes = [];
    red.push(`modules.events.seats.${seat}.tips`, `modules.events.seats.${seat}.notes`);
  }
  if (Array.isArray(m.effects)) {
    m.effects = (m.effects as Obj[]).filter((e) => effectVisible(e, viewer));
  }
  const tender = m.tender as Obj | null | undefined;
  if (tender && typeof tender === "object") {
    tender.bids = keepOnly((tender.bids ?? {}) as Obj, viewer);
    red.push("modules.events.tender.bids");
  }
}

function effectVisible(e: Obj, viewer: Viewer): boolean {
  if (e.secret === true && e.delivered !== true) return false;
  if (e.privateTo !== null && e.privateTo !== undefined && e.privateTo !== viewer) return false;
  return true;
}

function redactPolitics(m: Obj | undefined, viewer: Viewer, red: string[]): void {
  if (!m) return;
  if (Array.isArray(m.agenda)) {
    for (const motion of m.agenda as Obj[]) {
      if (Array.isArray(motion.bribes)) motion.bribes = (motion.bribes as Obj[]).filter((x) => x.seat === viewer);
    }
  }
  if (Array.isArray(m.bribeLog)) m.bribeLog = (m.bribeLog as Obj[]).filter((x) => x.seat === viewer);
  if (Array.isArray(m.tenders)) {
    for (const t of m.tenders as Obj[]) if (Array.isArray(t.bids)) t.bids = (t.bids as Obj[]).filter((x) => x.seat === viewer);
  }
  const seats = (m.seats ?? {}) as Record<string, Obj>;
  for (const [seat, s] of Object.entries(seats)) {
    if (seat === viewer) continue;
    if (typeof s.scandal === "number" && s.scandal < SCANDAL_VISIBLE_AT) s.scandal = null;
    s.hiddenFlows = 0;
  }
  red.push("modules.politics.bribes", "modules.politics.tenders.bids", "modules.politics.seats.*.scandal(<25)");
}

function redactProperty(m: Obj | undefined, viewer: Viewer, red: string[]): void {
  if (!m) return;
  const auctions = m.auctions;
  const list: Obj[] = Array.isArray(auctions) ? (auctions as Obj[]) : auctions && typeof auctions === "object" ? (Object.values(auctions) as Obj[]) : [];
  for (const a of list) {
    if (!a || typeof a !== "object") continue;
    if ("aiLimits" in a) a.aiLimits = {};
    if (a.kind === "sealed" && a.bids && typeof a.bids === "object") a.bids = keepOnly(a.bids as Obj, viewer);
  }
  if (list.length) red.push("modules.property.auctions(aiLimits, sealed bids)");
  // Any other auction-shaped object property keeps elsewhere (e.g. a single `auction` field).
  const single = m.auction as Obj | null | undefined;
  if (single && typeof single === "object") {
    if ("aiLimits" in single) single.aiLimits = {};
    if (single.kind === "sealed" && single.bids) single.bids = keepOnly(single.bids as Obj, viewer);
  }
}

function redactContracts(m: Obj | undefined, viewer: Viewer, book: PrivacyBook, red: string[]): void {
  if (!m) return;
  const contracts = (m.contracts ?? {}) as Record<string, Obj>;
  for (const id of Object.keys(contracts)) {
    if (!allowed(book.contracts[id], viewer)) {
      delete contracts[id];
      red.push(`modules.contracts.contracts.${id}`);
    }
  }
  if (Array.isArray(m.handshakeFlows)) {
    m.handshakeFlows = (m.handshakeFlows as Obj[]).filter((f) => viewer !== null && (f.payer === viewer || f.payee === viewer));
  }
  m.undeclaredFlows = keepOnly((m.undeclaredFlows ?? {}) as Obj, viewer);
  const scandal = (m.scandal ?? {}) as Obj;
  m.scandal = keepOnly(scandal, viewer);
}

/**
 * Secret objectives (GAME_DESIGN §16.2). The engine has no objectives yet, so this is
 * generic: any key named like `objective(s)` / `secretObjective(s)` found under another
 * seat's entry is removed, and a seat-keyed map under such a key keeps only the viewer.
 */
function sweepObjectives(node: Json, viewer: Viewer, owner: string | null, path: string, red: string[], depth = 0): void {
  if (depth > 6 || node === null || typeof node !== "object" || Array.isArray(node)) return;
  const o = node as Obj;
  for (const key of Object.keys(o)) {
    const v = o[key]!;
    if (/^(secret)?objectives?$/i.test(key)) {
      if (owner !== null && owner !== viewer) {
        delete o[key];
        red.push(`${path}.${key}`);
        continue;
      }
      if (v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).every((k) => SEAT_KEY.test(k))) {
        o[key] = keepOnly(v as Obj, viewer);
        red.push(`${path}.${key}`);
        continue;
      }
    }
    sweepObjectives(v, viewer, SEAT_KEY.test(key) ? key : owner, `${path}.${key}`, red, depth + 1);
  }
}

// ------------------------------------------------------------------ events

/** The event as `viewer` may see it, or null when it must not be sent at all. */
export function redactEvent(ev: GameEvent, viewer: Viewer, book: PrivacyBook): GameEvent | null {
  const e = ev as unknown as Obj & { type: string };
  const seat = e.seat as string | undefined;

  if (SEAT_PRIVATE_EVENTS.has(e.type)) return seat === viewer ? ev : null;

  switch (e.type) {
    case "macro/cycleTicked":
    case "macro/phaseChanged":
    case "macro/surpriseScheduled":
      return null;
    case "macro/advanceAdjusted":
      return e.seat === null || e.seat === viewer ? ev : null;
    case "politics/bribed":
      return seat === viewer || e.reported === true ? ev : null;
    case "politics/scandalChanged":
      return seat === viewer || (typeof e.scandal === "number" && e.scandal >= SCANDAL_VISIBLE_AT) ? ev : null;
    case "bourse/scandal":
    case "contracts/scandal":
      return seat === viewer ? ev : null;
    case "banking/notice":
      return e.kind === "scandal" && seat !== null && seat !== viewer ? null : ev;
    case "bourse/rumour":
      return seat === viewer ? ev : ({ ...e, seat: null } as unknown as GameEvent);
    case "events/effect": {
      const eff = e.effect as Obj;
      return effectVisible(eff, viewer) ? ev : null;
    }
    case "core/journal":
      return journalVisible((e.entry as unknown as JournalEntry), viewer, book) ? ev : null;
    case "core/pendingAdded":
    case "core/pendingUpdated": {
      const red: string[] = [];
      const p = redactPendingObj(e.pending as Obj, viewer, red);
      return red.length ? ({ ...e, pending: p as unknown as PendingDecision } as unknown as GameEvent) : ev;
    }
    case "events/tenderAwarded":
    case "property/auctionWon":
    case "property/auctionUnsold":
      return ev; // the reveal: bids become public
  }

  // Generic: anything about a private position or contract.
  if (typeof e.position === "string" && !allowed(book.positions[e.position], viewer)) return null;
  if (typeof e.contract === "string" && !allowed(book.contracts[e.contract], viewer)) return null;
  // Sealed bids in flight (any module): keep only the viewer's own amount.
  if (e.type.endsWith("/tenderBid") || e.type.endsWith("/sealedBid")) {
    if (seat !== viewer && ("cents" in e || "feeCents" in e || "bids" in e)) {
      const { cents: _c, feeCents: _f, bids: _b, promisedTBp: _p, ...rest } = e;
      return rest as unknown as GameEvent;
    }
  }
  return ev;
}

function journalVisible(entry: JournalEntry, viewer: Viewer, book: PrivacyBook): boolean {
  if (entry.ref) {
    if (!allowed(book.positions[entry.ref], viewer)) return false;
    if (!allowed(book.contracts[entry.ref], viewer)) return false;
  }
  const seats = new Set<string>();
  let hm = false;
  for (const p of entry.postings) {
    if (SEAT_KEY.test(p.from)) seats.add(p.from);
    if (SEAT_KEY.test(p.to)) seats.add(p.to);
    if (p.from === "HARBOURMASTER" || p.to === "HARBOURMASTER") hm = true;
  }
  const involvesViewer = viewer !== null && seats.has(viewer);
  if (involvesViewer) return true;
  if (hm && entry.reason !== "banking:harbourmasterDebtSale" && seats.size > 0) return false;
  if (PRIVATE_REASON.test(entry.reason) && seats.size > 0) return false;
  return true;
}
