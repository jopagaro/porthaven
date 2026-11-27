/**
 * Shared ownership tables kept in core state so modules never depend on each
 * other's internals: lots (deeds), the share registry, the bond registry and
 * positions (two-sided claims).
 *
 * Rules: read freely; write only through these helpers; a module only mutates
 * positions / bond issues whose `module` is itself.
 */
import { assertCents, type Bp, type Cents } from "../math/money";
import { BOARD_SIZE, isOwnable, square } from "./board";
import { fail } from "./errors";
import { openAccount } from "./ledger";
import type {
  BondId,
  BondIssue,
  Collateral,
  DevLevel,
  EntityId,
  GameState,
  JsonObject,
  LotState,
  ModuleName,
  Position,
  PositionId,
  Ticker,
} from "./types";

// ------------------------------------------------------------------ Ids

/** Deterministic id allocation: nextId(state, 'P') → 'P1', 'P2', ... */
export function nextId(state: GameState, prefix: string): string {
  const n = (state.ids[prefix] ?? 0) + 1;
  state.ids[prefix] = n;
  return `${prefix}${n}`;
}

function assertQty(q: number, what: string): void {
  if (!Number.isSafeInteger(q) || q <= 0) fail("INVALID_ARGUMENT", `${what} must be a positive integer, got ${q}`);
}

// ------------------------------------------------------------------ Lots

export function initLots(): LotState[] {
  const lots: LotState[] = [];
  for (let i = 0; i < BOARD_SIZE; i++)
    lots.push({ square: i, owner: null, level: 0, mortgaged: false, underConstruction: false, buildSpend: 0 });
  return lots;
}

export function getLot(state: GameState, sq: number): LotState {
  const l = state.lots[sq];
  if (!l) fail("INVALID_ARGUMENT", `no square ${sq}`);
  return l;
}

function ownableLot(state: GameState, sq: number): LotState {
  if (!isOwnable(square(sq))) fail("INVALID_ARGUMENT", `square ${sq} (${square(sq).name}) cannot be owned`);
  return getLot(state, sq);
}

/** Change the deed holder (null returns it to the city). Development and mortgage state are kept. */
export function setLotOwner(state: GameState, sq: number, owner: EntityId | null): void {
  ownableLot(state, sq).owner = owner;
}

export function setLotLevel(state: GameState, sq: number, level: DevLevel): void {
  if (!Number.isInteger(level) || level < 0 || level > 4) fail("INVALID_ARGUMENT", `bad level ${level}`);
  const l = ownableLot(state, sq);
  if (square(sq).kind !== "street" && level !== 0) fail("INVALID_ARGUMENT", `only streets can be developed`);
  l.level = level;
}

export function setLotMortgaged(state: GameState, sq: number, mortgaged: boolean): void {
  ownableLot(state, sq).mortgaged = mortgaged;
}

export function setLotUnderConstruction(state: GameState, sq: number, underConstruction: boolean): void {
  ownableLot(state, sq).underConstruction = underConstruction;
}

export function addLotBuildSpend(state: GameState, sq: number, cents: Cents): void {
  const l = ownableLot(state, sq);
  const v = l.buildSpend + cents;
  assertCents(v, "buildSpend");
  if (v < 0) fail("INVALID_ARGUMENT", `buildSpend would go negative on ${sq}`);
  l.buildSpend = v;
}

export function lotsOwnedBy(state: GameState, owner: EntityId): LotState[] {
  return state.lots.filter((l) => l.owner === owner);
}

// ------------------------------------------------------------------ Share registry (invariant S)

/** Register a company: opens its cash account and issues `shares` to `holder` (default: the public, ECONOMY). */
export function listCompany(state: GameState, ticker: Ticker, shares: number, holder: EntityId = "ECONOMY"): void {
  if (state.shares.outstanding[ticker] !== undefined) fail("INVALID_ARGUMENT", `${ticker} is already listed`);
  assertQty(shares, "shares");
  openAccount(state, ticker);
  state.shares.outstanding[ticker] = 0;
  issueShares(state, ticker, holder, shares);
}

export function isListed(state: GameState, ticker: Ticker): boolean {
  return state.shares.outstanding[ticker] !== undefined;
}

export function sharesOf(state: GameState, entity: EntityId, ticker: Ticker): number {
  return state.shares.holdings[entity]?.[ticker] ?? 0;
}

function addHolding(state: GameState, entity: EntityId, ticker: Ticker, delta: number): void {
  const book = (state.shares.holdings[entity] ??= {});
  const v = (book[ticker] ?? 0) + delta;
  if (v === 0) delete book[ticker];
  else book[ticker] = v;
  if (Object.keys(book).length === 0) delete state.shares.holdings[entity];
}

/**
 * Move shares between holders (no cash moves: post the consideration separately
 * in the same action). `allowShort` lets the seller's holding go negative.
 */
export function transferShares(
  state: GameState,
  from: EntityId,
  to: EntityId,
  ticker: Ticker,
  qty: number,
  opts: { allowShort?: boolean } = {},
): void {
  if (!isListed(state, ticker)) fail("INVALID_ARGUMENT", `${ticker} is not listed`);
  assertQty(qty, "share quantity");
  if (from === to) fail("INVALID_ARGUMENT", "share transfer to self");
  if (!opts.allowShort && sharesOf(state, from, ticker) < qty)
    fail("INSUFFICIENT_HOLDINGS", `${from} holds ${sharesOf(state, from, ticker)} ${ticker}, needs ${qty}`);
  addHolding(state, from, ticker, -qty);
  addHolding(state, to, ticker, qty);
}

/** Create new shares (rights issue, IPO, scrip). Raises sharesOutstanding. */
export function issueShares(state: GameState, ticker: Ticker, to: EntityId, qty: number): void {
  if (!isListed(state, ticker)) fail("INVALID_ARGUMENT", `${ticker} is not listed`);
  assertQty(qty, "share quantity");
  state.shares.outstanding[ticker] = state.shares.outstanding[ticker]! + qty;
  addHolding(state, to, ticker, qty);
}

/** Cancel shares (buyback, delisting). Lowers sharesOutstanding. */
export function retireShares(state: GameState, ticker: Ticker, from: EntityId, qty: number): void {
  if (!isListed(state, ticker)) fail("INVALID_ARGUMENT", `${ticker} is not listed`);
  assertQty(qty, "share quantity");
  if (sharesOf(state, from, ticker) < qty) fail("INSUFFICIENT_HOLDINGS", `${from} cannot retire ${qty} ${ticker}`);
  state.shares.outstanding[ticker] = state.shares.outstanding[ticker]! - qty;
  addHolding(state, from, ticker, -qty);
}

/** Holders of a ticker, in registry order, with non-zero holdings. */
export function shareholders(state: GameState, ticker: Ticker): Array<{ entity: EntityId; qty: number }> {
  const out: Array<{ entity: EntityId; qty: number }> = [];
  for (const entity of Object.keys(state.shares.holdings)) {
    const q = state.shares.holdings[entity]![ticker];
    if (q) out.push({ entity, qty: q });
  }
  return out;
}

// ------------------------------------------------------------------ Bond registry (invariant B)

export interface NewBondIssue {
  issuer: EntityId;
  couponBp: Bp;
  maturityQuarter: number;
  units: number;
  /** Initial holder of all units. */
  to: EntityId;
  module: ModuleName;
  faceCents?: Cents;
  /** Optional explicit id; otherwise 'B<n>'. */
  id?: BondId;
}

export function createBondIssue(state: GameState, b: NewBondIssue): BondId {
  assertQty(b.units, "bond units");
  const id = b.id ?? nextId(state, "B");
  if (state.bonds.issues[id]) fail("INVALID_ARGUMENT", `bond ${id} already exists`);
  const issue: BondIssue = {
    id,
    issuer: b.issuer,
    faceCents: b.faceCents ?? 10000,
    couponBp: b.couponBp,
    issuedQuarter: state.clock.quarter,
    maturityQuarter: b.maturityQuarter,
    unitsOutstanding: 0,
    status: "active",
    module: b.module,
  };
  state.bonds.issues[id] = issue;
  addBondHolding(state, b.to, id, b.units);
  issue.unitsOutstanding = b.units;
  return id;
}

export function getBond(state: GameState, id: BondId): BondIssue {
  const b = state.bonds.issues[id];
  if (!b) fail("INVALID_ARGUMENT", `no bond ${id}`);
  return b;
}

export function bondsOf(state: GameState, entity: EntityId, id: BondId): number {
  return state.bonds.holdings[entity]?.[id] ?? 0;
}

function addBondHolding(state: GameState, entity: EntityId, id: BondId, delta: number): void {
  const book = (state.bonds.holdings[entity] ??= {});
  const v = (book[id] ?? 0) + delta;
  if (v === 0) delete book[id];
  else book[id] = v;
  if (Object.keys(book).length === 0) delete state.bonds.holdings[entity];
}

export function transferBonds(state: GameState, from: EntityId, to: EntityId, id: BondId, units: number): void {
  getBond(state, id);
  assertQty(units, "bond units");
  if (from === to) fail("INVALID_ARGUMENT", "bond transfer to self");
  if (bondsOf(state, from, id) < units) fail("INSUFFICIENT_HOLDINGS", `${from} holds ${bondsOf(state, from, id)} of ${id}`);
  addBondHolding(state, from, id, -units);
  addBondHolding(state, to, id, units);
}

/** Cancel units (redemption at maturity, buyback). Cash is posted separately. */
export function redeemBonds(state: GameState, id: BondId, from: EntityId, units: number): void {
  const b = getBond(state, id);
  assertQty(units, "bond units");
  if (bondsOf(state, from, id) < units) fail("INSUFFICIENT_HOLDINGS", `${from} cannot redeem ${units} of ${id}`);
  addBondHolding(state, from, id, -units);
  b.unitsOutstanding -= units;
}

export function bondholders(state: GameState, id: BondId): Array<{ entity: EntityId; units: number }> {
  const out: Array<{ entity: EntityId; units: number }> = [];
  for (const entity of Object.keys(state.bonds.holdings)) {
    const u = state.bonds.holdings[entity]![id];
    if (u) out.push({ entity, units: u });
  }
  return out;
}

// ------------------------------------------------------------------ Positions (invariant L by construction)

export interface NewPosition {
  kind: string;
  module: ModuleName;
  creditor: EntityId;
  debtor: EntityId;
  principal: Cents;
  collateral?: Collateral | null;
  seniority?: Position["seniority"];
  terms?: JsonObject;
  /** Optional explicit id; otherwise 'P<n>'. */
  id?: PositionId;
}

export function openPosition(state: GameState, p: NewPosition): PositionId {
  assertCents(p.principal, "position principal");
  const id = p.id ?? nextId(state, "P");
  if (state.positions[id]) fail("INVALID_ARGUMENT", `position ${id} already exists`);
  state.positions[id] = {
    id,
    kind: p.kind,
    module: p.module,
    creditor: p.creditor,
    debtor: p.debtor,
    principal: p.principal,
    collateral: p.collateral ?? null,
    seniority: p.seniority ?? (p.collateral ? "secured" : "unsecured"),
    status: "open",
    openedQuarter: state.clock.quarter,
    terms: p.terms ?? {},
  };
  return id;
}

export function getPosition(state: GameState, id: PositionId): Position {
  const p = state.positions[id];
  if (!p) fail("INVALID_ARGUMENT", `no position ${id}`);
  return p;
}

/** Close a position (kept for history; delete it yourself if you never need it again). */
export function closePosition(state: GameState, id: PositionId, status: "closed" | "defaulted" = "closed"): void {
  getPosition(state, id).status = status;
}

export function removePosition(state: GameState, id: PositionId): void {
  delete state.positions[id];
}

/** Open positions touching an entity. side: 'creditor' | 'debtor' | 'either'. */
export function positionsOf(
  state: GameState,
  entity: EntityId,
  side: "creditor" | "debtor" | "either" = "either",
  filter: { kind?: string; module?: ModuleName } = {},
): Position[] {
  const out: Position[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open") continue;
    if (filter.kind !== undefined && p.kind !== filter.kind) continue;
    if (filter.module !== undefined && p.module !== filter.module) continue;
    const isC = p.creditor === entity;
    const isD = p.debtor === entity;
    if ((side === "creditor" && isC) || (side === "debtor" && isD) || (side === "either" && (isC || isD))) out.push(p);
  }
  return out;
}
