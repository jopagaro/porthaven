/**
 * Assets inside contracts: valuation, encumbrance, escrow (pledge / release /
 * forfeit) and the judgment-debt and lien positions the court and penalties use.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { isOwnable, square } from "../../core/board";
import { cashOf } from "../../core/ledger";
import type { ModuleContext } from "../../core/module";
import {
  bondsOf,
  getBond,
  isListed,
  openPosition,
  sharesOf,
  transferBonds,
  transferShares,
} from "../../core/tables";
import type { Collateral, EntityId, GameState, JsonObject, Position, SeatId, Ticker } from "../../core/types";
import type { AssetRef } from "./dsl";
import { moveDeed } from "./bridge";
import { getHost } from "./host";
import type { ContractRecord, ContractsState, EscrowEntry } from "./state";

type Rd = Readonly<GameState>;

export function cs(state: Rd): ContractsState {
  return state.modules.contracts as ContractsState;
}

// ------------------------------------------------------------------ Values

export function assetValue(state: Rd, a: AssetRef): Cents {
  switch (a.kind) {
    case "cash":
      return a.cents;
    case "deed":
      return getHost().assessedValue(state, a.square);
    case "shares":
      return getHost().refPrice(state, a.ticker) * a.qty;
    case "bonds": {
      const b = state.bonds.issues[a.bond];
      return b ? b.faceCents * a.units : 0;
    }
  }
}

export function assetLabel(a: AssetRef): string {
  switch (a.kind) {
    case "cash":
      return `ƒ${(a.cents / 100).toFixed(2)} cash`;
    case "deed":
      return `the deed to ${square(a.square).name}`;
    case "shares":
      return `${a.qty} ${a.ticker} shares`;
    case "bonds":
      return `${a.units} units of bond ${a.bond}`;
  }
}

export function toCollateral(a: AssetRef): Collateral {
  switch (a.kind) {
    case "cash":
      return { kind: "cash", cents: a.cents };
    case "deed":
      return { kind: "lot", square: a.square };
    case "shares":
      return { kind: "shares", ticker: a.ticker, qty: a.qty };
    case "bonds":
      return { kind: "bonds", bond: a.bond, units: a.units };
  }
}

// ------------------------------------------------------------------ Encumbrance

function heldEscrow(state: Rd): Array<{ c: ContractRecord; e: EscrowEntry }> {
  const out: Array<{ c: ContractRecord; e: EscrowEntry }> = [];
  for (const id of Object.keys(cs(state).contracts)) {
    const c = cs(state).contracts[id]!;
    for (const e of c.escrow) if (e.status === "held") out.push({ c, e });
  }
  return out;
}

/** Open positions (any module) that use an asset as collateral, except contract loans (counted via escrow). */
function collateralPositions(state: Rd): Position[] {
  const out: Position[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.status !== "open" || !p.collateral) continue;
    if (p.module === "contracts" && p.kind === "contract_loan") continue;
    out.push(p);
  }
  return out;
}

/** Why a deed cannot be transferred, sold, mortgaged or pledged; null if it is free. `exceptContract` ignores that contract's own pledge. */
export function deedEncumbrance(state: Rd, sq: number, exceptContract: string | null = null): string | null {
  const lot = state.lots[sq];
  if (!lot) return "no such square";
  if (lot.mortgaged) return "it is mortgaged";
  for (const { c, e } of heldEscrow(state))
    if (e.asset.kind === "deed" && e.asset.square === sq && c.id !== exceptContract) return `it is pledged under contract ${c.id}`;
  for (const p of collateralPositions(state))
    if (p.collateral!.kind === "lot" && p.collateral!.square === sq) return `it secures ${p.module} ${p.kind} ${p.id}`;
  return null;
}

/** Shares of `ticker` held by `seat` that are not pledged, liened or securing a position. */
export function freeShares(state: Rd, seat: EntityId, ticker: Ticker, exceptContract: string | null = null): number {
  let n = sharesOf(state as GameState, seat, ticker);
  for (const { c, e } of heldEscrow(state))
    if (e.party === seat && e.asset.kind === "shares" && e.asset.ticker === ticker && c.id !== exceptContract) n -= e.asset.qty;
  for (const p of collateralPositions(state))
    if (p.debtor === seat && p.collateral!.kind === "shares" && p.collateral!.ticker === ticker) n -= p.collateral!.qty;
  return Math.max(0, n);
}

export function freeBonds(state: Rd, seat: EntityId, bond: string, exceptContract: string | null = null): number {
  let n = bondsOf(state as GameState, seat, bond);
  for (const { c, e } of heldEscrow(state))
    if (e.party === seat && e.asset.kind === "bonds" && e.asset.bond === bond && c.id !== exceptContract) n -= e.asset.units;
  for (const p of collateralPositions(state))
    if (p.debtor === seat && p.collateral!.kind === "bonds" && p.collateral!.bond === bond) n -= p.collateral!.units;
  return Math.max(0, n);
}

/** Can `party` hand over `asset` right now (owned, free of encumbrances, enough cash)? Returns a reason or null. */
export function cannotDeliver(state: Rd, party: SeatId, a: AssetRef, exceptContract: string | null = null): string | null {
  switch (a.kind) {
    case "cash":
      return (state.ledger.cash[party] ?? 0) >= a.cents ? null : `${party} lacks ƒ${(a.cents / 100).toFixed(2)}`;
    case "deed": {
      if (!isOwnable(square(a.square))) return `square ${a.square} is not a deed`;
      if (state.lots[a.square]!.owner !== party) return `${party} does not own ${square(a.square).name}`;
      const why = deedEncumbrance(state, a.square, exceptContract);
      return why ? `${square(a.square).name}: ${why}` : null;
    }
    case "shares":
      if (!isListed(state as GameState, a.ticker)) return `${a.ticker} is not listed`;
      return freeShares(state, party, a.ticker, exceptContract) >= a.qty ? null : `${party} has fewer than ${a.qty} free ${a.ticker} shares`;
    case "bonds":
      if (!state.bonds.issues[a.bond]) return `no bond ${a.bond}`;
      return freeBonds(state, party, a.bond, exceptContract) >= a.units ? null : `${party} has fewer than ${a.units} free units of ${a.bond}`;
  }
}

// ------------------------------------------------------------------ Escrow

/** Pledge collateral at signing: cash moves to ESCROW; other assets are encumbered in place. */
export function pledge(ctx: ModuleContext, c: ContractRecord, e: EscrowEntry): void {
  const why = cannotDeliver(ctx.state, e.party, e.asset, c.id);
  if (why) ctx.fail("CONTRACTS_COLLATERAL", `cannot pledge ${assetLabel(e.asset)}: ${why}`);
  if (e.asset.kind === "cash") ctx.transfer(e.party, "ESCROW", e.asset.cents, "contracts:escrow", { ref: c.id });
  e.status = "held";
}

export function release(ctx: ModuleContext, c: ContractRecord, e: EscrowEntry): void {
  if (e.status !== "held") return;
  if (e.asset.kind === "cash") ctx.transfer("ESCROW", e.party, e.asset.cents, "contracts:escrowRelease", { ref: c.id });
  e.status = "returned";
}

/**
 * Forfeit a held pledge to `to`. Returns the value recovered. If an in-place
 * asset is no longer there, the missing value becomes a judgment debt.
 */
export function forfeit(ctx: ModuleContext, c: ContractRecord, e: EscrowEntry, to: SeatId): Cents {
  if (e.status !== "held") return 0;
  const st = ctx.state;
  e.status = "forfeited";
  const a = e.asset;
  let recovered = 0;
  let missing = 0;
  switch (a.kind) {
    case "cash":
      ctx.transfer("ESCROW", to, a.cents, "contracts:forfeit", { ref: c.id });
      recovered = a.cents;
      break;
    case "deed": {
      const lot = st.lots[a.square]!;
      const value = assetValue(st, a);
      if (lot.owner === e.party && !lot.mortgaged) {
        e.status = "returned"; // release the pledge first so the transfer is unencumbered
        moveDeed(ctx, a.square, to);
        e.status = "forfeited";
        recovered = value;
      } else missing = value;
      break;
    }
    case "shares": {
      const have = Math.min(a.qty, sharesOf(st, e.party, a.ticker));
      if (have > 0) transferShares(st, e.party, to, a.ticker, have);
      const px = getHost().refPrice(st, a.ticker);
      recovered = have * px;
      missing = (a.qty - have) * px;
      break;
    }
    case "bonds": {
      const have = Math.min(a.units, bondsOf(st, e.party, a.bond));
      if (have > 0) transferBonds(st, e.party, to, a.bond, have);
      const face = getBond(st, a.bond).faceCents;
      recovered = have * face;
      missing = (a.units - have) * face;
      break;
    }
  }
  ctx.emit({ type: "contracts/collateralForfeited", contract: c.id, from: e.party, to, asset: a, valueCents: recovered });
  if (missing > 0) openJudgmentDebt(ctx, to, e.party, missing, { contract: c.id, case: null, reason: "missing collateral" });
  return recovered;
}

// ------------------------------------------------------------------ Judgment debts & liens

export function openJudgmentDebt(
  ctx: ModuleContext,
  creditor: SeatId,
  debtor: SeatId,
  cents: Cents,
  info: { contract: string | null; case: string | null; reason: string; garnishBp?: number },
): string | null {
  if (cents <= 0) return null;
  const terms: JsonObject = { contract: info.contract, case: info.case, reason: info.reason, garnishBp: info.garnishBp ?? 0 };
  const id = openPosition(ctx.state, { kind: "judgment", module: "contracts", creditor, debtor, principal: cents, seniority: "judgment", terms });
  ctx.emit({ type: "contracts/judgmentDebt", position: id, creditor, debtor, cents, reason: info.reason });
  return id;
}

/** Pay what the debtor can toward a contracts-owned debt position (judgment / lien / deficiency). */
export function collectDebt(ctx: ModuleContext, p: Position, maxCents: Cents | null = null): Cents {
  if (p.status !== "open" || p.principal <= 0) return 0;
  const cash = cashOf(ctx.state, p.debtor);
  let pay = Math.min(p.principal, Math.max(0, cash));
  if (maxCents !== null) pay = Math.min(pay, maxCents);
  if (pay <= 0) return 0;
  ctx.transfer(p.debtor, p.creditor, pay, `contracts:${p.kind}`, { ref: p.id });
  p.principal -= pay;
  if (p.principal === 0) p.status = "closed";
  ctx.emit({ type: "contracts/debtPaid", position: p.id, debtor: p.debtor as SeatId, creditor: p.creditor as SeatId, cents: pay, remaining: p.principal });
  return pay;
}

export function contractsPositions(state: Rd, kind: string | null = null): Position[] {
  const out: Position[] = [];
  for (const id of Object.keys(state.positions)) {
    const p = state.positions[id]!;
    if (p.module === "contracts" && p.status === "open" && (kind === null || p.kind === kind)) out.push(p);
  }
  return out;
}

export function pct(cents: Cents, bp: number): Cents {
  return roundHalfEven((cents * bp) / 10000);
}
