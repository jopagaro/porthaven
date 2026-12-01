/** mp-micro: re-price the AI's actual orders (from m3-games-*.json) under the current and proposed cost models, one way vs mid. */
import { readFileSync } from "node:fs";
declare const process: { argv: string[] };
const dir = process.argv[2]!;
const N = 500;
function nowOneWay(f: number) { const q = f * N, a = 0.25 / Math.sqrt(N), z = a * Math.sqrt(q); const up = z < 1e-3 ? 1 + 2 * z / 3 : (2 / (a * a * q)) * (Math.exp(z) * (z - 1) + 1); return up * 1.01 * 1.01 - 1; }
function linOneWay(f: number, lam: number) { const I = lam * f; const up = I < 1e-9 ? 1 : (Math.exp(I) - 1) / I; return up * 1.01 - 1; }
for (const v of ["V0", "S2", "Cr"]) {
  const { A } = JSON.parse(readFileSync(`${dir}/m3-games-${v}.json`, "utf8"));
  const fs: number[] = A.tradeQtyPctFloat, ns: number[] = A.tradeNotional;
  let w = 0, c0 = 0, c1 = 0, c2 = 0;
  fs.forEach((f, i) => { const n = ns[i]!; w += n; c0 += n * nowOneWay(f); c1 += n * linOneWay(f, 0.25); c2 += n * linOneWay(f, 0.4); });
  console.log(`${v}: notional-weighted one-way cost vs mid: now ${(c0 / w * 100).toFixed(2)}% (engine-measured ${(A.costVsMid / A.notional * 100).toFixed(2)}%), λ.25 ${(c1 / w * 100).toFixed(2)}%, λ.4 ${(c2 / w * 100).toFixed(2)}%`);
}
