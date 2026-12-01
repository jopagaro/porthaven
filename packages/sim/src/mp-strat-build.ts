/**
 * Build the patched bundle for the strategy tournament (audit 5), with the rescale-patches.ts rewrites:
 *
 *   node --experimental-strip-types packages/sim/src/mp-strat-build.ts
 *
 * Writes packages/sim/dist/mp-strat.mjs (mp-strat-cli.ts with the rescale-patches.ts
 * source rewrites applied to the bundled copies of the engine and AI). Fails if any
 * patch target is missing.
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Loaded by path: node strips types from .ts files but needs the extension, which tsc rejects in a static import.
const { PATCHED_FILES, rescalePlugin } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
const seen = new Set<string>();
const tracking = {
  name: "track",
  setup(b: { onLoad(o: { filter: RegExp }, cb: (a: { path: string }) => undefined): void }) {
    b.onLoad({ filter: /\.ts$/ }, (a) => {
      const p = a.path.replace(/\\/g, "/");
      for (const f of PATCHED_FILES) if (p.endsWith(f)) seen.add(f);
      return undefined;
    });
  },
};
await build({
  entryPoints: [resolve(here, "mp-strat-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", "mp-strat.mjs"),
  plugins: [tracking as never, rescalePlugin as never],
  logLevel: "warning",
});
const missing = PATCHED_FILES.filter((f) => !seen.has(f));
if (missing.length) throw new Error(`mp-strat build: patched files not in the bundle: ${missing.join(", ")}`);
console.log(`[build] dist/mp-strat.mjs with ${PATCHED_FILES.length} patched files`);
