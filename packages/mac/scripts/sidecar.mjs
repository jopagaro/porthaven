/**
 * Builds the room-server sidecar the Mac app runs to host LAN games:
 *
 *   src-tauri/binaries/lien-server-aarch64-apple-darwin
 *   src-tauri/binaries/lien-server-x86_64-apple-darwin
 *
 * Each is a Node single executable application (SEA): the official nodejs.org Node
 * binary for that architecture with packages/server's CommonJS bundle injected
 * (packages/server/dist/lien-server.cjs, which already contains the engine, the AI,
 * the Notary and ws). The same binary runs the solo typewriter with `--notary-only`
 * (src-tauri/src/notary.rs). Tauri's `bundle.externalBin: ["binaries/lien-server"]` picks the one whose
 * target triple matches the build and ships it as Contents/MacOS/lien-server.
 *
 *   node scripts/sidecar.mjs                       both architectures
 *   node scripts/sidecar.mjs --target aarch64-apple-darwin
 *   node scripts/sidecar.mjs --host-only           just this Mac's architecture (npm run dev)
 *   node scripts/sidecar.mjs --force               rebuild even if up to date
 *   LL_SKIP_SIDECAR=1 npm run build                skip this step entirely
 *
 * Downloads (first run only, then cached in packages/mac/.cache/node/):
 *   https://nodejs.org/dist/<NODE_VERSION>/node-<NODE_VERSION>-darwin-{arm64,x64}.tar.xz
 * and https://nodejs.org/dist/<NODE_VERSION>/SHASUMS256.txt. A tarball is used only
 * when its SHA-256 matches both nodejs.org's SHASUMS256.txt and the value pinned below.
 *
 * Why the official binary: Homebrew's node is built without the SEA fuse, so it cannot
 * host a single executable. The SEA is built by the official Node of the host's own
 * architecture (same version as both targets, so the blob format matches), which is
 * then injected into each target's binary.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** Node 26 "Lithium" LTS. Bump together with PINNED (from that release's SHASUMS256.txt). */
const NODE_VERSION = "v26.13.1";
const PINNED = {
  "darwin-arm64": "af6202f5370a3a5209e85dc543758dfd9f44c8726626a236730cd603a67a8559",
  "darwin-x64": "2693310b2820f9350d29524f21344e1c623875bab773457d55b2aceb9670716f",
};
const TARGETS = {
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-apple-darwin": "darwin-x64",
};
/** Bump when this script's output changes in a way the stamp would not notice. */
const RECIPE = 3;

const here = dirname(fileURLToPath(import.meta.url));
const mac = join(here, "..");
const repo = join(mac, "..", "..");
const serverDir = join(repo, "packages", "server");
const binDir = join(mac, "src-tauri", "binaries");
const cacheDir = join(mac, ".cache", "node", NODE_VERSION);
const argv = process.argv.slice(2);
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};
const force = argv.includes("--force");

if (process.env.LL_SKIP_SIDECAR) {
  console.log("sidecar: skipped (LL_SKIP_SIDECAR)");
  process.exit(0);
}
if (platform() !== "darwin") {
  console.error("sidecar: only macOS targets are set up (the Mac app).");
  process.exit(1);
}

const sha256 = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const log = (m) => console.log(`sidecar: ${m}`);
function fail(m) {
  console.error(`sidecar: ${m}`);
  process.exit(1);
}

// 1. The server bundle (fast: esbuild).
execFileSync(process.execPath, [join(serverDir, "scripts", "build.mjs")], { stdio: "inherit" });
const bundle = join(serverDir, "dist", "lien-server.cjs");
if (!existsSync(bundle)) fail(`no ${bundle}`);
const stamp = JSON.stringify({ node: NODE_VERSION, recipe: RECIPE, bundle: sha256(bundle) });

const hostTriple = arch() === "arm64" ? "aarch64-apple-darwin" : "x86_64-apple-darwin";
const wanted = opt("--target") ? [opt("--target")] : argv.includes("--host-only") ? [hostTriple] : Object.keys(TARGETS);
for (const t of wanted) if (!TARGETS[t]) fail(`unknown target ${t} (one of ${Object.keys(TARGETS).join(", ")})`);
const exeOf = (triple) => join(binDir, `lien-server-${triple}`);
const stampOf = (triple) => join(binDir, `.lien-server-${triple}.stamp`);
const todo = wanted.filter((t) => force || !existsSync(exeOf(t)) || !existsSync(stampOf(t)) || readFileSync(stampOf(t), "utf8") !== stamp);
if (todo.length === 0) {
  log(`up to date (${wanted.join(", ")})`);
  process.exit(0);
}

// 2. Official Node binaries, verified.
let shasums = null;
async function publishedSums() {
  if (shasums) return shasums;
  const url = `https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`;
  const res = await fetch(url);
  if (!res.ok) fail(`could not fetch ${url}: HTTP ${res.status}`);
  shasums = new Map();
  for (const line of (await res.text()).split("\n")) {
    const m = /^([0-9a-f]{64})\s+(\S+)$/.exec(line.trim());
    if (m) shasums.set(m[2], m[1]);
  }
  return shasums;
}

/** Path of the verified, extracted bin/node for a nodejs.org platform, downloading if needed. */
async function officialNode(plat) {
  const dir = join(cacheDir, plat);
  const node = join(dir, "bin", "node");
  const ok = join(dir, ".verified");
  if (existsSync(node) && existsSync(ok) && readFileSync(ok, "utf8") === sha256(node)) return node;

  const file = `node-${NODE_VERSION}-${plat}.tar.xz`;
  const tarball = join(cacheDir, file);
  if (!existsSync(tarball) || sha256(tarball) !== PINNED[plat]) {
    const url = `https://nodejs.org/dist/${NODE_VERSION}/${file}`;
    log(`downloading ${url}`);
    const res = await fetch(url);
    if (!res.ok) fail(`could not fetch ${url}: HTTP ${res.status}`);
    mkdirSync(cacheDir, { recursive: true });
    const part = `${tarball}.part`;
    writeFileSync(part, Buffer.from(await res.arrayBuffer()));
    renameSync(part, tarball);
  }
  const got = sha256(tarball);
  const published = (await publishedSums()).get(file);
  if (got !== published) fail(`${file}: SHA-256 ${got} does not match nodejs.org SHASUMS256.txt (${published})`);
  if (got !== PINNED[plat]) fail(`${file}: SHA-256 ${got} does not match the pinned ${PINNED[plat]}`);
  log(`${file} verified (sha256 ${got})`);

  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const top = `node-${NODE_VERSION}-${plat}`;
  execFileSync("tar", ["-xJf", tarball, "-C", dir, "--strip-components", "1", `${top}/bin/node`, `${top}/LICENSE`], { stdio: "inherit" });
  if (!existsSync(node)) fail(`${file} had no bin/node`);
  writeFileSync(ok, sha256(node));
  return node;
}

/**
 * A copy of bin/node without its local symbols (`strip -x`): about 37 MB smaller, and
 * nothing at run time needs them (exported symbols, which native addons link
 * against, stay). Falls back to the original when `strip` is not installed.
 */
function strippedCopy(node) {
  const out = `${node}-stripped`;
  if (existsSync(out)) return out;
  copyFileSync(node, `${out}.part`);
  const r = spawnSync("strip", ["-x", `${out}.part`], { encoding: "utf8" });
  if (r.status !== 0) {
    rmSync(`${out}.part`, { force: true });
    log(`strip unavailable (${(r.stderr || r.error?.message || "").trim()}), using the unstripped binary`);
    return node;
  }
  renameSync(`${out}.part`, out);
  return out;
}

/** Can this Mac run binaries for that triple (natively, or under Rosetta)? */
function canRun(triple) {
  if (TARGETS[triple] === (arch() === "arm64" ? "darwin-arm64" : "darwin-x64")) return true;
  return triple === "x86_64-apple-darwin" && spawnSync("arch", ["-x86_64", "/usr/bin/true"]).status === 0;
}

// The builder: the official Node of this Mac's architecture.
const hostPlat = arch() === "arm64" ? "darwin-arm64" : "darwin-x64";
const builder = await officialNode(hostPlat);
const version = execFileSync(builder, ["--version"], { encoding: "utf8" }).trim();
if (version !== NODE_VERSION) fail(`${builder} says ${version}, expected ${NODE_VERSION}`);

mkdirSync(binDir, { recursive: true });
for (const triple of todo) {
  const plat = TARGETS[triple];
  const node = strippedCopy(await officialNode(plat));
  const exe = exeOf(triple);
  const cfg = join(cacheDir, `sea-${triple}.json`);
  writeFileSync(
    cfg,
    JSON.stringify({ main: bundle, output: exe, executable: node, disableExperimentalSEAWarning: true, useSnapshot: false, useCodeCache: false }, null, 2),
  );
  rmSync(exe, { force: true });
  rmSync(stampOf(triple), { force: true });
  execFileSync(builder, ["--build-sea", cfg], { stdio: "inherit" });
  if (!existsSync(exe)) fail(`--build-sea did not write ${exe}`);
  chmodSync(exe, 0o755);
  // Injecting the blob invalidates Node's signature. An ad-hoc one lets it run on
  // Apple silicon; Tauri re-signs it with the app's identity when one is configured.
  execFileSync("codesign", ["--force", "--sign", "-", exe], { stdio: "inherit" });

  if (canRun(triple)) {
    const cmd = triple === "x86_64-apple-darwin" && arch() === "arm64" ? ["arch", ["-x86_64", exe, "--help"]] : [exe, ["--help"]];
    const r = spawnSync(cmd[0], cmd[1], { encoding: "utf8", timeout: 30_000 });
    // The same binary runs the solo typewriter (`--notary-only`): the bundle must carry packages/notary.
    if (r.status !== 0 || !r.stdout.includes("Lien & Ledger room server") || !r.stdout.includes("--notary-only")) {
      fail(`${exe} --help failed (status ${r.status}):\n${r.stdout}\n${r.stderr}`);
    }
    log(`${triple}: smoke test passed (--help)`);
  } else {
    log(`${triple}: cannot run it on this Mac, smoke test skipped`);
  }
  writeFileSync(stampOf(triple), stamp);
  const mb = (readFileSync(exe).length / 1048576).toFixed(1);
  log(`built ${exe} (${mb} MB)`);
}

// Node's licence travels with the binary it describes (bundled as a resource).
copyFileSync(join(cacheDir, hostPlat, "LICENSE"), join(binDir, "node-LICENSE.txt"));
