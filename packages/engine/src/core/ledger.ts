/**
 * The core ledger (ECONOMY_MATH §2): one cash account per entity, balanced
 * postings, and invariant M (Σ cash = 0).
 *
 * Every money movement in the engine goes through `post`. Modules call it via
 * `ctx.post(...)`, which also emits the 'core/journal' event.
 */
import { assertCents, type Cents } from "../math/money";
import { fail } from "./errors";
import type { CoreEvent, EntityId, GameState, JournalEntry, Posting } from "./types";
import { MONEY_CREATING_SECTORS } from "./types";

export interface PostOptions {
  /**
   * Allow a non-sector payer (seat, company, escrow) to go below zero. Use for
   * mandatory payments (rent, tax, interest): a negative seat then enters the
   * shortfall procedure at close of business. Voluntary actions (purchases,
   * bids, building) must leave this false so they throw INSUFFICIENT_FUNDS.
   */
  allowNegative?: boolean;
  /** Free-form reference (square, position id, contract id...). */
  ref?: string;
}

export function hasAccount(state: GameState, id: EntityId): boolean {
  return Object.prototype.hasOwnProperty.call(state.ledger.cash, id);
}

/** Open a zero-balance cash account (e.g. for an IPO'd company). Idempotent. */
export function openAccount(state: GameState, id: EntityId): void {
  if (!hasAccount(state, id)) state.ledger.cash[id] = 0;
}

export function cashOf(state: GameState, id: EntityId): Cents {
  const c = state.ledger.cash[id];
  if (c === undefined) fail("UNKNOWN_ACCOUNT", `no cash account for ${id}`);
  return c;
}

export function isMoneyCreatingSector(id: EntityId): boolean {
  return (MONEY_CREATING_SECTORS as readonly string[]).includes(id);
}

/**
 * Apply a journal entry atomically. Validates every posting first (amounts are
 * positive safe integers, accounts exist, from ≠ to, funds suffice unless
 * allowNegative), then applies them. Zero-cent postings are dropped. Returns
 * the entry, or null when nothing moved.
 */
export function post(
  state: GameState,
  postings: Posting | readonly Posting[],
  reason: string,
  opts: PostOptions = {},
): JournalEntry | null {
  const list = (Array.isArray(postings) ? postings : [postings]) as readonly Posting[];
  const kept: Posting[] = [];
  const delta = new Map<EntityId, number>();
  for (const p of list) {
    assertCents(p.cents, `posting ${reason}`);
    if (p.cents < 0) fail("INVALID_ARGUMENT", `negative posting ${p.cents} (${reason}); swap from/to instead`);
    if (p.cents === 0) continue;
    if (p.from === p.to) fail("INVALID_ARGUMENT", `posting from ${p.from} to itself (${reason})`);
    if (!hasAccount(state, p.from)) fail("UNKNOWN_ACCOUNT", `no cash account for ${p.from}`);
    if (!hasAccount(state, p.to)) fail("UNKNOWN_ACCOUNT", `no cash account for ${p.to}`);
    delta.set(p.from, (delta.get(p.from) ?? 0) - p.cents);
    delta.set(p.to, (delta.get(p.to) ?? 0) + p.cents);
    kept.push(p.memo === undefined ? { from: p.from, to: p.to, cents: p.cents } : { ...p });
  }
  if (kept.length === 0) return null;
  if (!opts.allowNegative) {
    for (const [id, d] of delta) {
      if (d >= 0 || isMoneyCreatingSector(id)) continue;
      const after = state.ledger.cash[id]! + d;
      // (in plain words and florins; never the balance: the message can reach a seat other than the payer)
      if (after < 0) fail("INSUFFICIENT_FUNDS", `${id} cannot pay ƒ${(-d / 100).toFixed(2)}`, { entity: id, need: -d, reason });
    }
  }
  for (const [id, d] of delta) {
    const after = state.ledger.cash[id]! + d;
    assertCents(after, `balance of ${id}`);
    state.ledger.cash[id] = after;
  }
  let total = 0;
  for (const p of kept) total += p.cents;
  state.ledger.quarterFlows[reason] = (state.ledger.quarterFlows[reason] ?? 0) + total;
  const flows = (state.ledger.entityFlows ??= {});
  for (const p of kept) {
    const out = ((flows[p.from] ??= {})[reason] ??= { in: 0, out: 0 });
    out.out += p.cents;
    const inn = ((flows[p.to] ??= {})[reason] ??= { in: 0, out: 0 });
    inn.in += p.cents;
  }
  state.ledger.seq += 1;
  return {
    seq: state.ledger.seq,
    reason,
    ref: opts.ref ?? null,
    postings: kept,
    quarter: state.clock.quarter,
    turn: state.turn.turnNumber,
  };
}

/** Shorthand for a single transfer. */
export function transfer(
  state: GameState,
  from: EntityId,
  to: EntityId,
  cents: Cents,
  reason: string,
  opts: PostOptions = {},
): JournalEntry | null {
  return post(state, { from, to, cents }, reason, opts);
}

export function journalEvent(entry: JournalEntry): CoreEvent {
  return { type: "core/journal", entry };
}

// ------------------------------------------------------------------ Invariant helpers

/** Σ cash over every account. Invariant M says this is exactly 0. */
export function sumCash(state: GameState): number {
  let s = 0;
  for (const id of Object.keys(state.ledger.cash)) s += state.ledger.cash[id]!;
  return s;
}

export function invariantM(state: GameState): boolean {
  return sumCash(state) === 0;
}

/** Money supply M = Σ cash of seats, companies, MBP and escrow = −(Exchequer + Economy + Harbourmaster). */
export function moneySupply(state: GameState): Cents {
  let s = 0;
  for (const id of MONEY_CREATING_SECTORS) s += state.ledger.cash[id] ?? 0;
  return -s;
}
