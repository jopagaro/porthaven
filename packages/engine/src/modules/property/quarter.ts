/**
 * End-of-quarter steps owned by property (GAME_DESIGN §3.6):
 *   1 debtService  — property mortgages (floating base + 2%, interest-only; ECONOMY_MATH §5.1, §5.3)
 *   2 landTax      — council rate × assessed value; the unpaid part becomes tax arrears (§4.2)
 *   3 utilities    — franchise royalty (ECONOMY_MATH §10.3)
 *   6 cityIndices  — LVI, blight and gentrification (§2.4)
 */
import { UTILITIES } from "../../core/board";
import type { ModuleContext, QuarterStep } from "../../core/module";
import { closePosition, openPosition } from "../../core/tables";
import type { EntityId, GameState } from "../../core/types";
import { MONEY_CREATING_SECTORS } from "../../core/types";
import {
  assessedValue,
  inAuction,
  ownable,
  arrearsOf,
  crimeOf,
  cyclePhase,
  isSeatId,
  landTaxDue,
  mortgageRateBp,
  mortgageServiced,
  mortgageTerms,
  mulDivHalfEven,
  propertyPositions,
  pstate,
  utilityHolder,
  utilityQuarter,
  wardState,
} from "./calc";
import {
  BLIGHT_FORECLOSURES,
  BLIGHT_LVI_BELOW,
  BLIGHT_WINDOW_QUARTERS,
  CYCLE_EFFECTS,
  DEFAULT_INTEREST_BP,
  FORECLOSE_AFTER_MISSES,
  GENTRIFY_LVI_ABOVE,
  LATE_FEE_BP,
  LVI_BLIGHT_BP,
  LVI_NEW_LEVEL_CAP,
  LVI_PER_CRIME_BP,
  LVI_PER_FORECLOSURE_BP,
  LVI_PER_NEW_LEVEL_BP,
  PPM,
} from "./constants";
import { openSealed } from "./auctions";
import { LAND_SALE_CITY_RESERVE_BP } from "./constants";
import { payable, safeDispatch, setLvi } from "./ops";

function isSector(e: EntityId): boolean {
  return (MONEY_CREATING_SECTORS as readonly string[]).includes(e) || e === "ESCROW";
}

function isBankruptSeat(state: GameState, e: EntityId): boolean {
  return state.seats.some((s) => s.id === e && s.status === "bankrupt");
}

export function onQuarterEnd(state: GameState, step: QuarterStep, ctx: ModuleContext): void {
  switch (step) {
    case "debtService":
      return serviceMortgages(state, ctx);
    case "landTax":
      return chargeLandTax(state, ctx);
    case "utilities":
      return runUtilities(state, ctx);
    case "cityIndices":
      updateIndices(state, ctx);
      return governmentLandSale(state, ctx);
    default:
      return;
  }
}

// ------------------------------------------------------------------ 1. Mortgage interest

export function serviceMortgages(state: GameState, ctx: ModuleContext): void {
  const foreclose: Array<{ square: number; debtor: EntityId; id: string }> = [];
  for (const p of propertyPositions(state, "mortgage")) {
    const rate = mortgageRateBp(state, p.debtor);
    const t = mortgageTerms(p);
    if (t.deficiency || mortgageServiced(state, p)) continue; // already charged this quarter
    // Arrears accrue at the contract rate + 200 bp default interest (capitalised into arrears).
    if (t.arrears > 0) t.arrears += mulDivHalfEven([t.arrears, rate + DEFAULT_INTEREST_BP], 40000);
    const instalment = (t.accruedCarry ?? 0) + mulDivHalfEven([p.principal, rate, PPM - t.accrualStartPpm], 40000n * BigInt(PPM));
    t.accrualStartPpm = 0;
    t.accruedCarry = 0;
    t.servicedQuarter = state.clock.quarter;
    const due = t.fees + t.arrears + instalment;
    const paid = Math.min(due, payable(state, p.debtor));
    if (paid > 0) ctx.transfer(p.debtor, p.creditor, paid, "property:mortgageInterest", { ref: p.id });
    // Applied fees → arrears → current interest.
    let left = paid;
    const f = Math.min(left, t.fees);
    t.fees -= f;
    left -= f;
    const a = Math.min(left, t.arrears);
    t.arrears -= a;
    left -= a;
    const unpaid = instalment - left;
    const missed = paid < due;
    if (missed) {
      t.arrears += unpaid;
      t.fees += mulDivHalfEven([instalment, LATE_FEE_BP], 10000);
      t.misses += 1;
      // Reputation −3 and the quarter's missed-payment flag (ECONOMY_MATH §5.3) belong to politics.
      if (isSeatId(p.debtor)) safeDispatch(ctx, { type: "politics/reportMissedPayment", seat: p.debtor });
    } else t.misses = 0;
    ctx.emit({ type: "property/mortgageServiced", debtor: p.debtor, square: t.square, due, paid, missed, misses: t.misses });
    if (t.misses >= FORECLOSE_AFTER_MISSES) foreclose.push({ square: t.square, debtor: p.debtor, id: p.id });
  }
  for (const f of foreclose) {
    if (pstate(state).auctions.some((a) => a.subject.kind === "lot" && a.subject.square === f.square)) continue;
    if (state.lots[f.square]!.owner === null) continue;
    ctx.emit({ type: "property/foreclosure", debtor: f.debtor, square: f.square, position: f.id });
    openSealed(state, ctx, { square: f.square, reason: "foreclosure", claims: [], proceedsTo: null, ifUnsold: "creditor" });
  }
}

// ------------------------------------------------------------------ Government land sale

/**
 * Every quarter-end, after the indices move, each deed the city or the bank holds goes to a
 * sealed second-price auction among the solvent seats (GAME_DESIGN §3.4). Bank lots are
 * foreclosures nobody bought (reserve: assessed value); city lots are compulsory purchases
 * and the like (reserve: 110% of assessed value, what the city pays, so an owner can't profit
 * by being bought out and buying back). Unsold deeds stay put and are offered again next
 * quarter. Utility squares are excluded: their franchises go through the council's tender.
 */
export function governmentLandSale(state: GameState, ctx: ModuleContext): void {
  for (const lot of state.lots) {
    const owner = lot.owner;
    if (owner !== "EXCHEQUER" && owner !== "MBP") continue;
    const s = ownable(lot.square);
    if (!s || s.kind === "utility" || lot.underConstruction || inAuction(state, lot.square)) continue;
    if (!state.seats.some((x) => x.status === "active")) return;
    const assessed = assessedValue(state, lot.square);
    const reserve = Math.max(100, owner === "EXCHEQUER" ? mulDivHalfEven([assessed, LAND_SALE_CITY_RESERVE_BP], 10000) : assessed);
    ctx.emit({ type: "property/landSaleOffered", square: lot.square, holder: owner, reserve });
    openSealed(state, ctx, { square: lot.square, reason: "landSale", claims: [], proceedsTo: owner, ifUnsold: "keep", reserve });
  }
}

// ------------------------------------------------------------------ 2. Land tax

export function chargeLandTax(state: GameState, ctx: ModuleContext): void {
  const owners: EntityId[] = [];
  for (const l of state.lots) if (l.owner !== null && !owners.includes(l.owner)) owners.push(l.owner);
  for (const p of propertyPositions(state, "landTaxArrears")) if (!owners.includes(p.debtor)) owners.push(p.debtor);
  for (const owner of owners) {
    if (isSector(owner) || isBankruptSeat(state, owner)) continue;
    const charged = landTaxDue(state, owner);
    const arrears = arrearsOf(state, owner);
    const owed = charged + (arrears?.principal ?? 0);
    if (owed === 0) continue;
    const paid = Math.min(owed, payable(state, owner));
    if (paid > 0) ctx.transfer(owner, "EXCHEQUER", paid, "property:landTax");
    const left = owed - paid;
    if (arrears) {
      arrears.principal = left;
      if (left === 0) closePosition(state, arrears.id);
    } else if (left > 0) {
      openPosition(state, {
        kind: "landTaxArrears",
        module: "property",
        creditor: "EXCHEQUER",
        debtor: owner,
        principal: left,
        seniority: "tax",
        terms: {},
      });
    }
    ctx.emit({ type: "property/landTax", entity: owner, charged, paid, arrears: left });
  }
}

// ------------------------------------------------------------------ 3. Utilities

/**
 * The franchise holder's royalty, 20% of usage revenue Rv = tariff × T × U, paid by the
 * Economy (households). Upkeep, outages and skipped-upkeep bookkeeping belong to
 * politics (§10.3), which runs after property in this step.
 */
export function runUtilities(state: GameState, ctx: ModuleContext): void {
  for (const info of UTILITIES) {
    const holder = utilityHolder(state, info.id);
    const book = pstate(state).utilities[info.id];
    if (holder === null || isSector(holder) || isBankruptSeat(state, holder) || state.ledger.cash[holder] === undefined) {
      book.lastRoyalty = 0;
      continue;
    }
    const q = utilityQuarter(state, info.id);
    ctx.transfer("ECONOMY", holder, q.royalty, "property:utilityRoyalty", { ref: info.id });
    book.lastRoyalty = q.royalty;
    book.lastUsageX10 = q.usageX10;
    book.lastRevenue = q.revenue;
    ctx.emit({ type: "property/utilityRoyalty", utility: info.id, holder, usageX10: q.usageX10, revenue: q.revenue, royalty: q.royalty });
  }
}

// ------------------------------------------------------------------ 6. City indices

/**
 * ΔLVI% = cycleDrift + 1.0 × min(new levels, 5) − 3.0 × foreclosures − 0.3 × crime − 4.0 if Blighted + one-offs;
 * LVI ← clamp(LVI × (1 + ΔLVI%), 0.40, 2.50). Then the Blighted / Gentrified flags.
 * (Crime itself is updated by events in the same step, after property.)
 */
export function updateIndices(state: GameState, ctx: ModuleContext): void {
  const phase = cyclePhase(state);
  const q = state.clock.quarter;
  for (let w = 1; w <= 8; w++) {
    const ws = wardState(state, w);
    const delta =
      CYCLE_EFFECTS[phase].lviDriftBp +
      LVI_PER_NEW_LEVEL_BP * Math.min(Math.max(0, ws.newLevelsThisQuarter), LVI_NEW_LEVEL_CAP) -
      LVI_PER_FORECLOSURE_BP * ws.foreclosuresThisQuarter -
      LVI_PER_CRIME_BP * crimeOf(state, w) -
      (ws.blighted ? LVI_BLIGHT_BP : 0) +
      ws.pendingLviBp;
    setLvi(state, w, mulDivHalfEven([ws.lviMillis, Math.max(0, 10000 + delta)], 10000));
    ws.lastDeltaBp = delta;

    ws.foreclosureQuarters = ws.foreclosureQuarters.filter((fq) => q - fq < BLIGHT_WINDOW_QUARTERS);
    const blighted = ws.lviMillis < BLIGHT_LVI_BELOW || ws.foreclosureQuarters.length >= BLIGHT_FORECLOSURES;
    const gentrified = ws.lviMillis > GENTRIFY_LVI_ABOVE;
    if (blighted !== ws.blighted) ctx.emit({ type: "property/wardFlag", ward: w, flag: "blighted", on: blighted });
    if (gentrified !== ws.gentrified) ctx.emit({ type: "property/wardFlag", ward: w, flag: "gentrified", on: gentrified });
    ws.blighted = blighted;
    ws.gentrified = gentrified;

    ws.newLevelsThisQuarter = 0;
    ws.towersBuiltThisQuarter = 0;
    ws.foreclosuresThisQuarter = 0;
    ws.pendingLviBp = 0;
    ctx.emit({ type: "property/wardIndices", ward: w, lviMillis: ws.lviMillis, deltaBp: delta, blighted, gentrified });
  }
  const sus = pstate(state).charterSuspendedUntil;
  for (const k of Object.keys(sus)) if (sus[k]! <= q) delete sus[k];
}
