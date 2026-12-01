/**
 * "Five ways to win" design study: the audit-5 strategy tournament (mp-strat-cli.ts) with extra
 * rule sets that switch on the mp-paths patches. Run only from the patched bundle:
 *
 *   node --experimental-strip-types packages/sim/src/mp-paths-build.ts   (→ dist/mp-paths.mjs)
 *   node packages/sim/dist/mp-paths.mjs --rules W15,X2,X4 --blocks 4:2 --workers 3 --minutes 12 --json out.json --out out.md
 *
 * Every rule set keeps R1a (rent ≤ 1× assessed) and rescale, and sizes companies at 1.5 wards
 * built to the zoning cap (coScale 0.07, mean company ≈ ƒ1,960).
 */
import { RULESETS } from "./mp-strat-cli";

const base = { coScale: 0.07, rentCapAssessed: 1, rescale: true };
// Shared equity package: P/E band 7–16 before the multiplier, payout 100%, no spread, no trade crowd.
const eqPkg = { peFloorYield: 1 / 16, peMaxYield: 1 / 7, payoutBp: 10000, halfSpread: 0, etaZero: true };

Object.assign(RULESETS, {
  W15: { id: "W15", text: "Companies at 1.5 wards (coScale 0.07) + R1a + rescale.", ...base },
  X1: { id: "X1", text: "W15 + P/E band 7–16 + payout 100% + no spread + no trade crowd (earnings yield unchanged).", ...base, dp: { ...eqPkg } },
  X2: { id: "X2", text: "X1 with earnings ×2 at the same price (P/E ×0.5).", ...base, dp: { ...eqPkg, peMult: 0.5, pnlMult: 2 } },
  W15B: { id: "W15B", text: "W15 + the Bank's book (ƒ1,500 a solvent seat × phase factor).", ...base, dp: { bookPerSeat: 150000 } },
  X2B: { id: "X2B", text: "X2 + the Bank's book (ƒ1,500 a solvent seat × phase factor).", ...base, dp: { ...eqPkg, peMult: 0.5, pnlMult: 2, bookPerSeat: 150000 } },
  W15c5: { id: "W15c5", text: "W15 with rent per landing ≤ 0.5× assessed (instead of 1×).", ...base, rentCapAssessed: 0.5 },
  X2c5: { id: "X2c5", text: "X2 with rent per landing ≤ 0.5× assessed.", ...base, rentCapAssessed: 0.5, dp: { ...eqPkg, peMult: 0.5, pnlMult: 2 } },
  X2c3: { id: "X2c3", text: "X2 with rent per landing ≤ 0.3× assessed.", ...base, rentCapAssessed: 0.3, dp: { ...eqPkg, peMult: 0.5, pnlMult: 2 } },
  X2Bc5: { id: "X2Bc5", text: "X2 + the Bank's book + rent ≤ 0.5× assessed.", ...base, rentCapAssessed: 0.5, dp: { ...eqPkg, peMult: 0.5, pnlMult: 2, bookPerSeat: 150000 } },
  L10: { id: "L10", text: "X1 + the ward levy 10% (a tenth of every street rent goes to the ward's company).", ...base, dp: { ...eqPkg, wardLevyBp: 1000 } },
  L20: { id: "L20", text: "X1 + the ward levy 20%.", ...base, dp: { ...eqPkg, wardLevyBp: 2000 } },
  L20c5: { id: "L20c5", text: "X1 + the ward levy 20% + rent ≤ 0.5× assessed.", ...base, rentCapAssessed: 0.5, dp: { ...eqPkg, wardLevyBp: 2000 } },
  X4: { id: "X4", text: "X1 with earnings ×4 at the same price (P/E ×0.25): a quarter is a year on the Exchange.", ...base, dp: { ...eqPkg, peMult: 0.25, pnlMult: 4 } },
});
