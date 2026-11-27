/**
 * Bundle the server (engine, the AI package when present, ws) into single files
 * that plain Node runs, with no node_modules:
 *
 *   dist/lien-server.mjs   ES module:  node dist/lien-server.mjs --port 8787
 *   dist/lien-server.cjs   CommonJS:   the input to a Node single executable (scripts/sidecar.mjs)
 *
 *   node scripts/build.mjs
 */
import { build } from "esbuild";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const aiEntry = join(root, "..", "ai", "src", "index.ts");
const hasAi = existsSync(aiEntry);
const rel = (p) => "./" + relative(root, p).split("\\").join("/");

// Register the AI package (when present) before the CLI starts the server.
const contents = `${hasAi ? `import * as ai from ${JSON.stringify(rel(aiEntry))};\nimport { setBundledAi } from "./src/ai.ts";\nsetBundledAi(ai);\n` : ""}import { runCli } from "./src/cli.ts";
runCli().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
`;

mkdirSync(join(root, "dist"), { recursive: true });
const common = {
  stdin: { contents, resolveDir: root, sourcefile: "entry.ts", loader: "ts" },
  bundle: true,
  platform: "node",
  target: "node20",
  legalComments: "none",
  // ws's optional native speedups are not needed.
  external: ["bufferutil", "utf-8-validate"],
  logLevel: "warning",
};
await build({
  ...common,
  format: "esm",
  outfile: join(root, "dist", "lien-server.mjs"),
  sourcemap: true,
  // Let the bundled CommonJS (ws) use require() inside an ES module.
  banner: { js: `import { createRequire as __lienCreateRequire } from "node:module"; const require = __lienCreateRequire(import.meta.url);` },
});
await build({ ...common, format: "cjs", outfile: join(root, "dist", "lien-server.cjs") });
console.log(`built dist/lien-server.mjs and dist/lien-server.cjs (${hasAi ? "with" : "without"} packages/ai)`);
