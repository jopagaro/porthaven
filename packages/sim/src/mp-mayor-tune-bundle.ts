/**
 * Build dist/mp-mayor-tune.mjs for the Mayoralty tuning pass: mp-mayor-tune-run.ts with the whole
 * c-sim chain (rescale → mp-credit → mp-paths → mp-sim → the audit's taps → mp-mayor-rpatches)
 * plus mp-mayor-tune-patches applied to the bundled engine, AI and sim copies. Fails if any patch
 * misses or a patched file is not bundled. dist/mp-mayor.mjs (c-sim's bundle) is left as it is.
 *
 *   node --experimental-strip-types packages/sim/src/mp-mayor-tune-bundle.ts
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { creditPatchSource, CREDIT_PATCHES } = (await import(resolve(here, "mp-credit-patches.ts"))) as typeof import("./mp-credit-patches");
const { makePathsPatch, PATHS_PATCHES } = (await import(resolve(here, "mp-paths-patches.ts"))) as typeof import("./mp-paths-patches");
const { PATCHED_FILES: RESCALE_FILES } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
const { M1_FILES, makeM1Patch } = (await import(resolve(here, "mp-sim-patches.ts"))) as typeof import("./mp-sim-patches");
const { makeMayorPatch, MAYOR_FILES } = (await import(resolve(here, "mp-mayor-patches.ts"))) as typeof import("./mp-mayor-patches");
const { makeRulesPatch, RULE_FILES } = (await import(resolve(here, "mp-mayor-rpatches.ts"))) as typeof import("./mp-mayor-rpatches");
const { tunePlugin, TUNE_FILES } = (await import(resolve(here, "mp-mayor-tune-patches.ts"))) as typeof import("./mp-mayor-tune-patches");

const files = [...new Set([...RESCALE_FILES, ...CREDIT_PATCHES.map((x) => x.file), ...PATHS_PATCHES.map((x) => x.file), ...M1_FILES, ...MAYOR_FILES, ...RULE_FILES, ...TUNE_FILES])];
const seen = new Set<string>();
const tracking = {
  name: "track",
  setup(b: { onLoad(o: { filter: RegExp }, cb: (a: { path: string }) => undefined): void }) {
    b.onLoad({ filter: /\.ts$/ }, (a) => {
      const p = a.path.replace(/\\/g, "/");
      for (const f of files) if (p.endsWith(f)) seen.add(f);
      return undefined;
    });
  },
};
const out = process.env.MP_MAYOR_TUNE_OUT ?? "mp-mayor-tune.mjs";
await build({
  entryPoints: [resolve(here, "mp-mayor-tune-run.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", out),
  plugins: [tracking as never, tunePlugin(makeRulesPatch(makeMayorPatch(makeM1Patch(makePathsPatch(creditPatchSource))))) as never],
  logLevel: "warning",
});
const missing = files.filter((f) => !seen.has(f));
if (missing.length) throw new Error(`mp-mayor-tune build: patched files not in the bundle: ${missing.join(", ")}`);
console.log(`[build] dist/${out} with ${files.length} patched files`);
