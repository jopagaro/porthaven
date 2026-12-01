/**
 * Money-supply regression (ECONOMY_MATH §2.2, §2.3, §14).
 *
 * M = −(Exchequer + Economy + Harbourmaster) = cash of seats + companies + MBP + escrow.
 * The probe attributes every change of M to the ledger reason it was posted under. This
 * test pins, for a fixed seed set:
 *   1. the probe reconciles to the cent with the ledger;
 *   2. every flow between a sector and a holder is a named flow the spec calls for, in
 *      the direction the spec gives it (a new reason, or a wrong sign, fails here and must
 *      be classified against §2.3 before it is added);
 *   3. outside the company P&L (§8.1: operations, corporate tax, dividends to the public)
 *      the sectors take in more than they pay out, so seat-held cash does not inflate;
 *   4. total M growth stays under a ceiling.
 *
 * The ceiling in (4) is today's level plus a margin, not the §14 target (< 15% a year).
 * Almost all of today's growth is company retained earnings (60% of E stays in the
 * company at the 40% default payout, §8.6 / GAME_DESIGN §5.4), which is per spec, and
 * nothing in the spec spends it. Run `npx vite-node src/moneyprobe.ts` for the breakdown.
 * (In a probe run, a 70% payout gave ~20% a year and 85% gave ~9%.) Tighten MAX_M_CAGR
 * when a change to the company cash rules lands.
 */
import { describe, expect, it } from "vitest";
import { LEVERAGE_POLICY_IDS } from "../../ai/src/index";
import { cagr, mergeFlows, probeMoney, type MoneyProbeResult } from "../src/money";

/** "C": only ever creates money (sector → holder); "D": only destroys it; "CD": either. */
const SPEC_FLOWS: Record<string, "C" | "D" | "CD"> = {
  "(starting cash)": "C", // seats' ƒ2,000 (Exchequer) + companies' paid-in capital (the public)
  // §2.3 Exchequer
  "core:stipend": "C",
  "property:purchase": "D",
  "property:landSale": "D",
  "property:build": "D",
  "property:auction": "D",
  "property:landTax": "D",
  "property:demolish": "C", // the city buys the building back
  "property:mortgage": "C", // Exchequer refinances MBP when it is short
  "bourse:corporateTax": "D",
  "bourse:capitalGainsTax": "D",
  "bourse:commissionPenalty": "D",
  "bourse:mbpRefinance": "C",
  "bourse:mbpRefinanceInterest": "D",
  "bourse:mbpRefinanceRepay": "D",
  "banking:mbpRefinance": "C",
  "banking:mbpRefinanceInterest": "D",
  "banking:mbpRefinanceRepay": "D",
  "banking:writeOff": "C", // see the report: a bankrupt seat's overdraft (proposal 4)
  "banking:customsFine": "D",
  "banking:receiverDistribution": "D", // tax arrears in the waterfall (§12.1)
  "contracts:registrationFee": "D",
  "contracts:courtFee": "D",
  "contracts:auditFine": "D",
  "contracts:giftTax": "D",
  "contracts:juryDuty": "C",
  "politics:auditFine": "D",
  "politics:filingFee": "D",
  "politics:tenderFee": "D",
  "politics:compulsoryPurchase": "C",
  "politics:franchiseCompensation": "C",
  "events:tender": "D",
  "events:tenderPayment": "C",
  "events:requisition": "C",
  "events:clericalError": "C",
  "events:clericalRepayment": "D",
  "events:housingSubsidy": "C",
  "events:incomeTax": "D",
  "events:luxuryLevy": "D",
  "events:luxurySurcharge": "D",
  "events:bail": "D",
  "events:infirmary": "D",
  "events:doctor": "D",
  "events:breakIn": "D",
  "events:lawyer": "D",
  "events:strikebreakers": "D",
  // §2.3 Economy: companies' operations, utilities, trades and bonds with the public
  "bourse:operations": "CD",
  "bourse:dividend": "D", // dividends on shares the public (or the city) holds
  "bourse:shortDividend": "D",
  "bourse:buy": "D",
  "bourse:sell": "C",
  "bourse:short": "C",
  "bourse:cover": "D",
  "bourse:openingBell": "D",
  "bourse:bondIssue": "C",
  "bourse:bondBuy": "D",
  "bourse:bondSell": "C",
  "bourse:coupon": "CD", // city coupons in, coupons on bonds the public holds out
  "bourse:bondRedemption": "CD",
  "bourse:bondAcceleration": "D",
  "property:utilityRoyalty": "C",
  "politics:utilityUpkeep": "D",
  "politics:classAction": "D",
  "politics:lobbying": "D",
  "politics:donation": "D",
  "politics:mayoralBacking": "D",
  "politics:bribe": "D",
  "politics:campaign": "D",
  "contracts:counsel": "D",
  "banking:liquidationSale": "C",
  "banking:receiverSale": "C",
  "banking:marginForeclosure": "C",
  "bourse:forcedSale": "C", // the Receiver sells a seat's shares into the market (the public pays)
  "banking:doctorsBill": "D",
  "banking:bodyguards": "D",
  "banking:policePayoff": "D",
  // §2.3 the Harbourmaster sub-account
  "banking:harbourmasterLoan": "C",
  "banking:harbourmasterRollover": "D",
  "banking:repayment": "D",
  "banking:smuggling": "C",
};

/** The company P&L loop (§8.1, §8.6): money the Economy pays companies, less tax and public dividends. */
const COMPANY_LOOP = ["bourse:operations", "bourse:corporateTax", "bourse:dividend"];

const SEEDS = [1, 2, 3, 4, 5, 6];
const SEATS = 4;
const QUARTERS = 16;
/** Today: 33.9% a year (seeds 1–6). The §14 target is 15%: tighten when a proposal lands. */
const MAX_M_CAGR = 0.4;
/** Seat-held cash (the money players spend) must not inflate: today it shrinks in every game. */
const MAX_SEAT_CASH_CAGR = 0.15;

/**
 * Flows edition 3 adds (classified against MULTIPLAYER_ECONOMY.md §2 rule 2 and MAYORALTY.md §4.2): the ward levy, a
 * fifth of a rent, goes from the tenant to the Economy (and reaches the ward's company in its revenue, inside
 * bourse:operations); the Relief Bill pays half an uninsured rebuild from the Exchequer and recovers it over two
 * quarter-ends.
 */
const SPEC_FLOWS_E3: Record<string, "C" | "D" | "CD"> = {
  ...SPEC_FLOWS,
  "property:wardLevy": "D",
  "politics:reliefPayment": "C",
  "politics:reliefLevy": "D",
  "contracts:giftTaxRefund": "C",
};

for (const [rulesVersion, specFlows] of [[2, SPEC_FLOWS], [3, SPEC_FLOWS_E3]] as const)
describe(`money supply (ECONOMY_MATH §2, §14), edition ${rulesVersion}`, () => {
  let results: MoneyProbeResult[] = [];
  const run = () => {
    if (!results.length)
      results = SEEDS.map((seed) =>
        probeMoney({ seed, policies: Array.from({ length: SEATS }, (_, i) => LEVERAGE_POLICY_IDS[(seed + i) % LEVERAGE_POLICY_IDS.length]!), maxQuarters: QUARTERS, rulesVersion }),
      );
    return results;
  };
  const long = () => run().filter((r) => r.quarters >= 8);

  it("the probe reconciles with the ledger in every game", () => {
    for (const r of run()) expect(r.error).toBeNull();
    // Games can end early (the last solvent seat wins); most must run long enough to measure.
    expect(long().length).toBeGreaterThanOrEqual(4);
  }, 120_000);

  it("every sector ↔ holder flow is a spec flow, in the spec's direction", () => {
    const bad: string[] = [];
    for (const [reason, f] of Object.entries(mergeFlows(run()))) {
      const allowed = specFlows[reason];
      if (!allowed) bad.push(`${reason}: not a §2.3 flow (created ${f.created}¢, destroyed ${f.destroyed}¢)`);
      else if (f.created > 0 && !allowed.includes("C")) bad.push(`${reason}: a sector paid ${f.created}¢ in (wrong sign?)`);
      else if (f.destroyed > 0 && !allowed.includes("D")) bad.push(`${reason}: ${f.destroyed}¢ went back to a sector (wrong sign?)`);
    }
    expect(bad).toEqual([]);
  }, 120_000);

  it("outside the company P&L, the sectors are net receivers, and seat-held cash does not inflate", () => {
    const flows = mergeFlows(run());
    let other = 0;
    for (const [reason, f] of Object.entries(flows)) if (reason !== "(starting cash)" && !COMPANY_LOOP.includes(reason)) other += f.created - f.destroyed;
    expect(other).toBeLessThanOrEqual(0);
    for (const r of run()) expect(cagr(r, r.quarters, "seatSupply") ?? -1).toBeLessThanOrEqual(MAX_SEAT_CASH_CAGR);
  }, 120_000);

  it(`money-supply growth stays under ${MAX_M_CAGR * 100}% a year`, () => {
    // Measured on games of 8+ quarters: an annualised rate over a few quarters is mostly noise.
    const g = long().map((r) => cagr(r)!);
    const mean = g.reduce((a, b) => a + b, 0) / g.length;
    expect(mean).toBeLessThanOrEqual(MAX_M_CAGR);
    expect(Math.max(...g)).toBeLessThanOrEqual(MAX_M_CAGR + 0.1);
  }, 120_000);
});
