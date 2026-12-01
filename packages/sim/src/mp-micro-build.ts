/**
 * Build dist/mp-micro-games.mjs (mp-micro-games.ts with the rescale study's sim-only patches applied).
 *   node --experimental-strip-types packages/sim/src/mp-micro-build.ts
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { rescalePlugin } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
await build({
  entryPoints: [resolve(here, "mp-micro-games.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", "mp-micro-games.mjs"),
  plugins: [rescalePlugin as never],
  logLevel: "warning",
});
console.log("[build] dist/mp-micro-games.mjs");
