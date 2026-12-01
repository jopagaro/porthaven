/**
 * Analytic yields for the multiplayer credit audit (AUDIT 2): the risk-free curve by phase
 * (at the phase's target rate, aged 3+), the coupon a seat would pay on an 8-quarter bond
 * at each rating, the MBP term-loan rate, the mortgage and margin rates, and the dealer's
 * round-trip cost. Bundle and run:
 *
 *   npx esbuild packages/sim/src/mp-credit-analytic.ts --bundle --platform=node --format=esm --outfile=packages/sim/dist/mp-credit-analytic.mjs && node packages/sim/dist/mp-credit-analytic.mjs
 */
import { expectedRatePath, termPremiumBp } from "../../engine/src/modules/bourse/rates";
import { PHASES, PHASE_PARAMS, RATING_SPREAD_BP, LIQUIDITY_PREMIUM_BP, DEALER_HALF_SPREAD } from "../../engine/src/modules/bourse/params";
import { issueCouponBp } from "../../engine/src/finance/finance";

declare const process: { stdout: { write(s: string): void } };
const lines: string[] = [];
lines.push("| Phase | base | y_rf 4Q | 8Q | 16Q | seat 8Q coupon AA / BBB / BB | MBP term BBB | mortgage | margin | equity required return (b + ERP) |");
lines.push("|---|---:|---:|---:|---:|---|---:|---:|---:|---:|");
let avg = { b: 0, y8: 0, bbb: 0, mbp: 0, eq: 0 };
for (const ph of PHASES) {
  const b = PHASE_PARAMS[ph].targetBp;
  const path = expectedRatePath(ph, 3, b);
  const y = (n: number) => path.slice(0, n).reduce((a, x) => a + x, 0) / n + termPremiumBp(n);
  const sm = PHASE_PARAMS[ph].spreadMult;
  const seat = (r: "AA" | "BBB" | "BB") => issueCouponBp(y(8) + RATING_SPREAD_BP[r] * sm + LIQUIDITY_PREMIUM_BP.player);
  const mbp = b + 250 * sm;
  lines.push(`| ${ph} | ${(b / 100).toFixed(2)}% | ${(y(4) / 100).toFixed(2)}% | ${(y(8) / 100).toFixed(2)}% | ${(y(16) / 100).toFixed(2)}% | ${(seat("AA") / 100).toFixed(2)}% / ${(seat("BBB") / 100).toFixed(2)}% / ${(seat("BB") / 100).toFixed(2)}% | ${(mbp / 100).toFixed(2)}% | ${((b + 200) / 100).toFixed(2)}% | ${((b + 300) / 100).toFixed(2)}% | ${((b + PHASE_PARAMS[ph].erpBp) / 100).toFixed(2)}% |`);
  avg.b += b / 6; avg.y8 += y(8) / 6; avg.bbb += seat("BBB") / 6; avg.mbp += mbp / 6; avg.eq += (b + PHASE_PARAMS[ph].erpBp) / 6;
}
lines.push(`| equal-weight mean | ${(avg.b / 100).toFixed(2)}% | | ${(avg.y8 / 100).toFixed(2)}% | | – / ${(avg.bbb / 100).toFixed(2)}% / – | ${(avg.mbp / 100).toFixed(2)}% | ${((avg.b + 200) / 100).toFixed(2)}% | ${((avg.b + 300) / 100).toFixed(2)}% | ${(avg.eq / 100).toFixed(2)}% |`);
lines.push("");
lines.push(`Dealer half-spread ${DEALER_HALF_SPREAD * 100}% (1% in Bust): a buy-and-sell round trip costs ${DEALER_HALF_SPREAD * 200}% of price, about ${(DEALER_HALF_SPREAD * 2 / (avg.y8 / 40000)).toFixed(2)} quarters of a mean 8Q city coupon.`);
process.stdout.write(lines.join("\n") + "\n");
