/** mp-micro: what a florin budget does at V0 prices (ƒ50, 500 shares) and at S2 prices (ƒ5, 500 shares), now and under the proposal. */
const N = 500;
function nowRT(q: number) {
  const a = 0.25 / Math.sqrt(N), z = a * Math.sqrt(q);
  const up = (2 / (a * a * q)) * (Math.exp(z) * (z - 1) + 1);
  // sell q back immediately from mid e^z, no absorption
  const dn = (2 / (a * a * q)) * (1 - Math.exp(-z) * (z + 1));
  const pay = up * 1.01 * 1.01, get = Math.exp(z) * dn * 0.99 * 0.99;
  return { I: z, buyAllIn: pay - 1, rt: get / pay - 1, crowd: 1.4 * z, perm: 0.25 * z, inquiry: Math.min(0.6, 0.05 + (2 * q) / N) };
}
function propRT(q: number, lam = 0.4) {
  const I = (lam * q) / N;
  const up = I < 1e-9 ? 1 : (Math.exp(I) - 1) / I;
  return { I, buyAllIn: up * 1.01 - 1, perm: 0.25 * I, held: (Math.exp(0.25 * I) * (1 - Math.exp(-I)) / I) * 0.99 / (up * 1.01) - 1 };
}
const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
console.log("| Budget | price | shares | % of company | NOW: impact I | NOW: buy all-in vs mid | NOW: immediate round trip | NOW: E[P_ref lift after crowd] | NOW: inquiry odds if sold at a profit ≤8 turns | λ.4: impact | λ.4: buy all-in | λ.4: RT after the push fades | λ.25: impact | λ.25: buy all-in | λ.25: RT after fade |");
console.log("|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|");
for (const px of [50, 5]) for (const B of [50, 100, 250, 500, 1000, 2000]) {
  const q = Math.max(1, Math.floor(B / px));
  if (q > 500) continue;
  const n = nowRT(q), p = propRT(q), p2 = propRT(q, 0.25);
  console.log(`| ƒ${B} | ƒ${px} | ${q} | ${pc(q / N)} | ${pc(n.I)} | ${pc(n.buyAllIn)} | ${pc(n.rt)} | ${pc(n.perm + n.crowd)} | ${pc(n.inquiry)} | ${pc(p.I)} | ${pc(p.buyAllIn)} | ${pc(p.held)} | ${pc(p2.I)} | ${pc(p2.buyAllIn)} | ${pc(p2.held)} |`);
}
