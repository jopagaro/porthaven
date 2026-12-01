/**
 * Build dist/mp-paths.mjs: mp-paths-cli.ts (the audit-5 tournament plus the mp-paths rule sets)
 * with the rescale-patches.ts and mp-paths-patches.ts rewrites applied to the bundled engine,
 * AI and rescale-variants copies.
 *
 *   node --experimental-strip-types packages/sim/src/mp-paths-build.ts
 */
import { build } from "esbuild";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const { patchSource } = (await import(resolve(here, "rescale-patches.ts"))) as typeof import("./rescale-patches");
const { pathsPlugin, PATHS_PATCHES } = (await import(resolve(here, "mp-paths-patches.ts"))) as typeof import("./mp-paths-patches");
const seen = new Set<string>();
const tracking = {
  name: "track",
  setup(b: { onLoad(o: { filter: RegExp }, cb: (a: { path: string }) => undefined): void }) {
    b.onLoad({ filter: /\.ts$/ }, (a) => {
      const p = a.path.replace(/\\/g, "/");
      for (const x of PATHS_PATCHES) if (p.endsWith(x.file)) seen.add(x.file);
      return undefined;
    });
  },
};
await build({
  entryPoints: [resolve(here, "mp-paths-cli.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  outfile: resolve(here, "..", "dist", process.env.MP_PATHS_OUT ?? "mp-paths.mjs"),
  plugins: [tracking as never, pathsPlugin(patchSource) as never],
  logLevel: "warning",
});
const missing = [...new Set(PATHS_PATCHES.map((x) => x.file))].filter((f) => !seen.has(f));
if (missing.length) throw new Error(`mp-paths build: patched files not in the bundle: ${missing.join(", ")}`);
console.log(`[build] dist/${process.env.MP_PATHS_OUT ?? "mp-paths.mjs"}`);
