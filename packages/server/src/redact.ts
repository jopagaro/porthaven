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
 *     (both would let a client predict the dice), and every other piece of pre-drawn
 *     chance: the next price tick (nextNoiseE9), a genuine tip's held effects, the
 *     order of the card decks;
 *   - private ledger reasons' totals (the quarter's flows, the Gazette's printed flows,
 *     a councillor's or the economy's takings): no total adds up the bribes and payoffs;
 *   - unread post: each seat's in-tray lives on the server (see post.ts) and is only
 *     ever sent to its owner.
 *
 * Rules edition 3 adds (MULTIPLAYER_ECONOMY §5, MAYORALTY §2.8 and §6):
 *   - the telephone (`politics.race.dark`): a seat keeps only its own calls, and never
 *     the exposure roll; the calls' receipts, Day Book entries and action names;
 *   - each seat's own row of Mayor election scores, and its own council points;
 *   - the Day Book is private: another player's payments (and another seat's quarter
 *     flows, an unpaid fee and the claim it leaves) are not sent;
 *   - a bid's rate at "Ask the table" until the request is settled.
 * The Docket is drawn from the state without other seats' secret political inputs
 * (docketState) and carries no computed chance (sanitiseDocket).
 *
 * Spectators (viewer = null) see only what is public.
 *
 * Privacy that must survive the object it describes (a Harbourmaster loan that has
 * been repaid and removed, a handshake that has ended) is tracked by `PrivacyBook`,
 * which the room updates after every action, before it redacts that action's events.
 */
import { mayoralty, type DocketItem, type GameEvent, type GameState, type JournalEntry, type PendingDecision, type Position, type SeatId } from "@lien/engine";

export type Viewer = SeatId | null;

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Obj = { [k: string]: Json };

const SEAT_KEY = /^s[0-7]$/;

/**
 * Ledger reasons whose per-seat flows are private to that seat. Their city totals (ledger.quarterFlows, the Gazette's
 * printed flows, a non-seat entity's flows) are dropped for everyone: a total would show the bribes, payoffs and calls.
 */
export const PRIVATE_REASON =
  /^(banking:(harbourmaster(Loan|Rollover|Repayment)|smuggling|policePayoff)|politics:(bribe|darkStrike|darkArson|darkPolice)|contracts:handshakePay|bourse:(tip|rumour))$/;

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
  // Edition 3: the telephone. The caller's receipt; it never carries the exposure roll.
  "politics/darkCall",
]);

/** Scandal is hidden until it reaches 25 (GAME_DESIGN §12). */
const SCANDAL_VISIBLE_AT = 25;

/**
 * Scandal reasons that would name a secret act (a bribe, a police payoff, smuggling, a planted rumour). A rival whose
 * scandal is public sees the figure move, but the reason reads UNDISCLOSED_SCANDAL.
 */
const PRIVATE_SCANDAL_REASON = /^(bribe|police payoff|consorting with criminals|smuggling bust|caught red-handed|bourse:planted a rumour)$/;
export const UNDISCLOSED_SCANDAL = "a matter not made public";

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
  /**
   * Rules edition 3 (MULTIPLAYER_ECONOMY decisions): payments between other players are not shown. The Day Book is a
   * private ledger: a journal entry reaches a seat only when it is a party, or when no seat is. Set from the state's
   * config by updatePrivacyBook.
   */
  privateDayBook?: boolean;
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
  const e3 = mayoralty(state.config);
  if (e3) book.privateDayBook = true;
  else delete book.privateDayBook;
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
    // Edition 3: an unpaid landing fee is a claim between two players; its size would give the tenant's exact cash.
    if (e3 && p.module === "property" && p.kind === "unpaidRent") {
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
    const companies = (((out.modules as Obj).bourse as Obj | undefined)?.companies ?? {}) as Obj;
    for (const k of Object.keys(cash)) {
      const c = cash[k];
      if (SEAT_KEY.test(k)) {
        if (!mine(k) && typeof c === "number") cash[k] = cashBandFloor(c);
      } else if (!(k in companies)) {
        // A sector's balance (the Economy, the Harbourmaster, the Bureau's escrow, the Exchequer) moves with every
        // secret payment (a call on the telephone, a bribe, a Harbourmaster loan, an unpaid fee): not sent. A listed
        // company's account is public (its boardroom shows it).
        cash[k] = null;
      }
    }
    red.push("ledger.cash(others: band floor; sectors: hidden)");
  }
  // --- ledger: other seats' private flows, and the totals that would add them up (a councillor's or the economy's
  // takings under a private reason, the city's quarter total of it)
  const e3 = mayoralty(state.config);
  const flows = ledger.entityFlows as Record<string, Record<string, Json>>;
  for (const [entity, byReason] of Object.entries(flows)) {
    if (mine(entity)) continue;
    // Edition 3: another seat's quarter flows would give its exact cash (everyone starts with ƒ2,000), so none are sent.
    if (e3 && SEAT_KEY.test(entity) && state.status !== "over") {
      flows[entity] = {};
      red.push(`ledger.entityFlows.${entity}`);
      continue;
    }
    for (const reason of Object.keys(byReason)) {
      if (PRIVATE_REASON.test(reason)) {
        delete byReason[reason];
        red.push(`ledger.entityFlows.${entity}.${reason}`);
      }
    }
  }
  stripPrivateTotals(ledger.quarterFlows as Obj, "ledger.quarterFlows", red);

  // --- pending decisions
  out.pending = (out.pending as Obj[]).map((p) => redactPendingObj(p, viewer, red));

  const modules = out.modules as Record<string, Obj>;
  redactMacro(modules.macro, state.status !== "over", red);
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
const PRIVATE_ACTION = /^(banking\/(hmBorrow|hmSetRollover|hmPayInKind|hmReport|smuggle|payPoliceChief)|politics\/(bribe|dark))/;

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

/** Drop the private reasons from a by-reason total (the quarter's flows, a Gazette's printed flows). */
function stripPrivateTotals(byReason: Obj | null | undefined, path: string, red: string[]): void {
  if (!byReason || typeof byReason !== "object") return;
  for (const reason of Object.keys(byReason)) {
    if (PRIVATE_REASON.test(reason)) {
      delete byReason[reason];
      red.push(`${path}.${reason}`);
    }
  }
}

function redactMacro(m: Obj | undefined, playing: boolean, red: string[]): void {
  if (!m || !("phase" in m)) return;
  m.phase = null;
  m.ageInPhase = null;
  m.pendingSurpriseBp = 0;
  if (Array.isArray(m.history)) for (const h of m.history as Obj[]) h.phase = null;
  // The phase's trade factor (900, 1000, 1200, 1250, 850, 700): one value per phase, so it would name the phase. Its
  // readers fall back to Expansion's (as they do for the phase itself). The credit-spread multiplier stays: it is in
  // every quoted yield.
  if ("tradeFactorMilli" in m) m.tradeFactorMilli = null;
  red.push("modules.macro.phase", "modules.macro.ageInPhase", "modules.macro.pendingSurpriseBp", "modules.macro.history[].phase", "modules.macro.tradeFactorMilli");
  // The quarter-end record of the sectors' balances: with the Economy's public flows it would add up the quarter's
  // secret payments (the money supply itself, the Gazette's figure, stays).
  if (playing && Array.isArray(m.moneySupply)) {
    for (const r of m.moneySupply as Obj[]) {
      if (!r || typeof r !== "object") continue;
      for (const k of ["exchequerCents", "economyCents", "harbourmasterCents"]) if (k in r) r[k] = null;
    }
    red.push("modules.macro.moneySupply[].(sector balances)");
  }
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
    // The police chief's payoff is a secret act (and, in edition 3, a call on the telephone).
    if ("policeQuarter" in h) h.policeQuarter = null;
    if ("reportFailed" in h) delete h.reportFailed;
    red.push(`modules.banking.hm.seats.${seat}`);
  }
  const auctions = (m.auctions ?? {}) as Record<string, Obj>;
  for (const [id, a] of Object.entries(auctions)) {
    a.bids = keepOnly((a.bids ?? {}) as Obj, viewer);
    red.push(`modules.banking.auctions.${id}.bids`);
  }
  // Edition 3, "Ask the table": a bid's rate is sealed until the request is settled; each bidder sees his own. Who bid
  // is public (the banking/tableBid event names him) and the asker's page counts the envelopes ("2 sealed bids so far"),
  // so another seat's bid stays in the list with its rate blank.
  if (Array.isArray(m.tableRequests)) {
    for (const r of m.tableRequests as Obj[]) {
      if (Array.isArray(r.bids)) r.bids = (r.bids as Obj[]).map((b) => (viewer !== null && b.seat === viewer ? b : { ...b, rateBp: null }));
    }
    red.push("modules.banking.tableRequests[].bids");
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
  // Pre-drawn chance: the next tick's price noise (it would tell anyone with a console where every share goes next),
  // and the effects of genuine tips held for a later quarter-end (they would tell a tip's holder it is genuine).
  const companies = (m.companies ?? {}) as Record<string, Obj>;
  for (const c of Object.values(companies)) {
    if (!c || typeof c !== "object") continue;
    if ("nextNoiseE9" in c) c.nextNoiseE9 = 0;
    if ("surpriseBp" in c) c.surpriseBp = 0;
    if (Array.isArray(c.scheduledShocks)) c.scheduledShocks = [];
  }
  red.push("modules.bourse.companies.*.nextNoiseE9", "modules.bourse.companies.*.surpriseBp", "modules.bourse.companies.*.scheduledShocks");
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
    if ("policePayoffThroughQuarter" in s) s.policePayoffThroughQuarter = null;
    red.push(`modules.events.seats.${seat}.tips`, `modules.events.seats.${seat}.notes`, `modules.events.seats.${seat}.policePayoffThroughQuarter`);
  }
  // The card decks: the draw pile's order is pre-drawn chance (the next Chance card). Its cards are sent in number
  // order, so what is left to draw (and how many) still shows.
  const decks = (m.decks ?? {}) as Record<string, Obj>;
  for (const d of Object.values(decks)) {
    if (d && Array.isArray(d.draw)) d.draw = [...(d.draw as number[])].sort((a, b) => a - b);
  }
  red.push("modules.events.decks.*.draw(order)");
  // The Gazette's printed flows: no total under a private reason.
  if (Array.isArray(m.editions)) for (const [i, ed] of (m.editions as Obj[]).entries()) stripPrivateTotals(ed.flows as Obj, `modules.events.editions.${i}.flows`, red);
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
  // Each seat sees only its own standing with the council: another seat's one-off points (favours, the donor's bonus)
  // would give his disposition, and with it his sealed scandal.
  if (Array.isArray(m.councillors)) for (const c of m.councillors as Obj[]) if (c.bonus && typeof c.bonus === "object") c.bonus = keepOnly(c.bonus as Obj, viewer);
  red.push("modules.politics.councillors.*.bonus(others)");
  // Scandal folded in from contracts, by seat: another seat's would give his sealed scandal.
  const inbound = m.inbound as Obj | undefined;
  if (inbound && inbound.contractsScandal && typeof inbound.contractsScandal === "object") {
    inbound.contractsScandal = keepOnly(inbound.contractsScandal as Obj, viewer);
    red.push("modules.politics.inbound.contractsScandal");
  }
  // The market's chance a motion would pass, taken with every secret bribe in: a forecast, and a leak. Not sent.
  if (Array.isArray(m.history)) for (const h of m.history as Obj[]) if ("pPassBp" in h) h.pPassBp = 0;
  red.push("modules.politics.history[].pPassBp");
  const race = m.race as Obj | undefined;
  if (race && typeof race === "object" && race.dark && typeof race.dark === "object") {
    race.dark = ownDark(race.dark as Obj, viewer) as unknown as Json;
    red.push("modules.politics.race.dark");
  }
}

/**
 * Edition 3, the telephone (MAYORALTY §2.8): `race.dark` is secret. A seat keeps only its own calls, and never the
 * exposure roll (kept from the caller too until the quarter-end Gazette prints it, into the public `race.exposed`).
 * Another seat's calls, the wards stirred, the owners whose lots are marked for a fire and the shields bought are
 * stripped. Works on the engine's DarkState shape and on a deep copy.
 */
export function ownDark(d: Obj, viewer: Viewer): Obj {
  const acts = (Array.isArray(d.acts) ? (d.acts as Obj[]) : []).filter((a) => viewer !== null && a.seat === viewer);
  const mineActs = acts.map((a, i) => {
    const { exposed: _x, ...rest } = a;
    return { ...rest, id: i + 1 } as Obj;
  });
  const used: Obj = {};
  for (const [k, v] of Object.entries((d.used ?? {}) as Obj)) if (viewer !== null && k.startsWith(`${viewer}|`)) used[k] = v;
  const stirred: Obj = {};
  const fires: Obj = {};
  for (const a of acts) {
    if (a.tool === "strike" && a.target !== null && a.target !== undefined) {
      const k = String(a.target);
      // (only the viewer's own stirring: the same ward may have been stirred again since, by someone else)
      if ((d.stirred as Obj | undefined)?.[k] === a.quarter) stirred[k] = a.quarter!;
    }
    if (a.tool === "arson" && typeof a.victim === "string") {
      const k = a.victim;
      if ((d.fires as Obj | undefined)?.[k] === a.quarter) fires[k] = a.quarter!;
    }
  }
  return {
    seq: mineActs.length,
    acts: mineActs,
    used,
    stirred,
    fires,
    shields: keepOnly((d.shields ?? {}) as Obj, viewer),
    // Investigations tabled on a printed exposure (public motions).
    noShield: Array.isArray(d.noShield) ? [...(d.noShield as Json[])] : [],
  };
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
  // Edition 3: the gifts a deal made (reversible at the giver's receivership). One made by a handshake is as private as
  // the handshake: only its giver and receiver, or a party to the contract, see it.
  if (Array.isArray(m.gifts)) {
    m.gifts = (m.gifts as Obj[]).filter((g) => (viewer !== null && (g.from === viewer || g.to === viewer)) || allowed(book.contracts[String(g.contract)], viewer));
    red.push("modules.contracts.gifts(private)");
  }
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

// ------------------------------------------------------------------ the Docket

/**
 * The state a seat's Docket is drawn from: the full state with every other seat's secret political inputs taken out,
 * so nothing on the seat's own Docket (which lines are listed, their reasons) moves with what it may not see:
 *   - other seats' bribes on the motions before the council,
 *   - other seats' sealed scandal (below 25, read as 0),
 *   - other seats' calls on the telephone (edition 3's `race.dark`).
 * Only the objects it changes are copied; the rest is shared with `state` (read-only use).
 */
export function docketState(state: GameState, seat: SeatId): GameState {
  const pol = (state.modules as unknown as Record<string, unknown>)["politics"] as Obj | undefined;
  if (!pol) return state;
  const p: Obj = { ...pol };
  if (Array.isArray(pol.agenda)) {
    p.agenda = (pol.agenda as Obj[]).map((m) => (Array.isArray(m.bribes) && (m.bribes as Obj[]).some((b) => b.seat !== seat) ? { ...m, bribes: (m.bribes as Obj[]).filter((b) => b.seat === seat) } : m));
  }
  const seats = pol.seats as Record<string, Obj> | undefined;
  if (seats) {
    const out: Record<string, Json> = {};
    for (const [k, s] of Object.entries(seats)) {
      out[k] = k !== seat && s && typeof s.scandal === "number" && s.scandal < SCANDAL_VISIBLE_AT ? { ...s, scandal: 0 } : s;
    }
    p.seats = out;
  }
  const race = pol.race as Obj | undefined;
  if (race && race.dark && typeof race.dark === "object") p.race = { ...race, dark: ownDark(race.dark as Obj, seat) };
  return { ...state, modules: { ...state.modules, politics: p } } as unknown as GameState;
}

/** A Docket hint's forecast: "Pass odds now 41%" is a computed chance (the house rules print none). */
const ODDS_IN_HINT = /Pass odds now -?\d+(?:\.\d+)?%(?:;\s*)?/g;

/** The Docket as a seat is sent it: the same lines, with no computed chance in their hints. */
export function sanitiseDocket(items: DocketItem[]): DocketItem[] {
  return items.map((d) => {
    if (typeof d.hint !== "string" || !d.hint.includes("Pass odds now")) return d;
    return { ...d, hint: d.hint.replace(ODDS_IN_HINT, "").trim() };
  });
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
      if (seat === viewer) return ev;
      if (!(typeof e.scandal === "number" && e.scandal >= SCANDAL_VISIBLE_AT)) return null;
      return typeof e.reason === "string" && PRIVATE_SCANDAL_REASON.test(e.reason) ? ({ ...e, reason: UNDISCLOSED_SCANDAL } as unknown as GameEvent) : ev;
    case "politics/mayorElection": {
      // Each seat sees only its own row of election scores: a rival's includes his sealed scandal and secret bribes.
      const scores = (e.scores ?? {}) as Obj;
      return { ...e, scores: keepOnly(scores, viewer) } as unknown as GameEvent;
    }
    case "politics/vote": {
      // The market's pass chance, taken with every secret bribe in, is not sent.
      const result = e.result as Obj | undefined;
      return result && "pPassBp" in result ? ({ ...e, result: { ...result, pPassBp: 0 } } as unknown as GameEvent) : ev;
    }
    case "events/gazetteEdition": {
      const edition = e.edition as Obj | undefined;
      if (!edition || !edition.flows) return ev;
      const flows = { ...(edition.flows as Obj) };
      stripPrivateTotals(flows, "flows", []);
      return { ...e, edition: { ...edition, flows } } as unknown as GameEvent;
    }
    case "property/rentPaid": {
      // Edition 3: what the tenant could not pay would give his exact cash; only the two parties see it.
      if (!("unpaidCents" in e) || viewer === e.payer || viewer === e.owner) return ev;
      const { unpaidCents: _u, unpaidPosition: _p, ...rest } = e;
      return rest as unknown as GameEvent;
    }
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
  // Edition 3: the Day Book is a private ledger. Another player's payments (their amounts would give his exact cash)
  // are not sent; entries between the Bank, the city and the companies alone still are.
  if (book.privateDayBook && seats.size > 0) return false;
  return true;
}
