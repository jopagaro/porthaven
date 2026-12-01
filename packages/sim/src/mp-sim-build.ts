/**
 * Build dist/mp-sim.mjs: mp-sim-cli.ts with the source rewrites of rescale-patches.ts →
 * mp-credit-patches.ts → mp-paths-patches.ts → mp-sim-patches.ts applied to the bundled engine,
 * AI and rescale-variants copies. Fails if any patch misses or a patched file is not bundled.
 *
 *   node --experimental-strip-types packages/sim/src/mp-sim-build.ts
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { creditPatchSource, CREDIT_PATCHES } = (await import(resolve(here, "mp-credit-patches.ts"))) as typeof import("./mp-credit-patches");
const { makePathsPatch, PATHS_PATCHES } = (await import(resolve(here, "mp-paths-patches.ts"))) as typeof import("./mp-paths-patches");
const { PATCHED_FILES: RESCALE_FILES } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
const { m1Plugin, M1_FILES } = (await import(resolve(here, "mp-sim-patches.ts"))) as typeof import("./mp-sim-patches");

const files = [...new Set([...RESCALE_FILES, ...CREDIT_PATCHES.map((x) => x.file), ...PATHS_PATCHES.map((x) => x.file), ...M1_FILES])];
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
const out = process.env.MP_SIM_OUT ?? "mp-sim.mjs";
await build({
  entryPoints: [resolve(here, "mp-sim-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", out),
  plugins: [tracking as never, m1Plugin(makePathsPatch(creditPatchSource)) as never],
  logLevel: "warning",
});
const missing = files.filter((f) => !seen.has(f));
if (missing.length) throw new Error(`mp-sim build: patched files not in the bundle: ${missing.join(", ")}`);
console.log(`[build] dist/${out} with ${files.length} patched files`);
