/**
 * Build the patched bundle for the equities audit:
 *   node --experimental-strip-types packages/sim/src/mp-eq-build.ts   (→ packages/sim/dist/mp-eq.mjs)
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { eqPlugin, setRescalePatch } = (await import(resolve(here, "mp-eq-patches.ts"))) as typeof import("./mp-eq-patches");
const { patchSource } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
setRescalePatch(patchSource);
await build({
  entryPoints: [resolve(here, "mp-eq-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.MP_EQ_OUT ?? "mp-eq.mjs"),
  plugins: [eqPlugin as never],
  logLevel: "warning",
});
console.log("[build] dist/mp-eq.mjs");
