/**
 * Build the patched bundle for the multiplayer credit audit (AUDIT 2):
 *
 *   node --experimental-strip-types packages/sim/src/mp-credit-build.ts
 *
 * Writes packages/sim/dist/mp-credit.mjs (or the file named by the first argument): mp-credit-cli.ts
 * with the rescale-patches.ts and mp-credit-patches.ts source rewrites applied to the bundled copies of the engine and AI). Fails if any
 * patch target is missing.
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
// Loaded by path: node strips types from .ts files but needs the extension, which tsc rejects in a static import.
const { PATCHED_FILES, creditPlugin } = (await import(resolve(here, "mp-credit-patches.ts"))) as typeof import("./mp-credit-patches");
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
  entryPoints: [resolve(here, "mp-credit-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", process.argv[2] ?? "mp-credit.mjs"),
  plugins: [tracking as never, creditPlugin as never],
  logLevel: "warning",
});
const missing = PATCHED_FILES.filter((f) => !seen.has(f));
if (missing.length) throw new Error(`mp-credit build: patched files not in the bundle: ${missing.join(", ")}`);
console.log(`[build] dist/${process.argv[2] ?? "mp-credit.mjs"} with ${PATCHED_FILES.length} patched files`);
