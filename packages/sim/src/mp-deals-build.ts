/**
 * Build the patched bundle for multiplayer audit 4 (deals, takeovers, control, win paths):
 *
 *   node --experimental-strip-types packages/sim/src/mp-deals-build.ts
 *
 * Writes packages/sim/dist/mp-deals.mjs: mp-deals-cli.ts with the rescale-patches.ts
 * source rewrites (company scale etc.) applied to the bundled engine and AI.
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { rescalePlugin } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
await build({
  entryPoints: [resolve(here, "mp-deals-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", "mp-deals.mjs"),
  plugins: [rescalePlugin as never],
  logLevel: "warning",
});
console.log("[build] dist/mp-deals.mjs");
