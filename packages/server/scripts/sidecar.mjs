/**
 * Build the Tauri sidecar: a Node single executable application containing the
 * bundled server, named the way Tauri's `bundle.externalBin` expects:
 *
 *   dist/sidecar/lien-server-<target-triple>      e.g. lien-server-aarch64-apple-darwin
 *
 *   node scripts/sidecar.mjs [--node <node binary>] [--out <dir>] [--target <triple>]
 *
 * Copy (or point --out at) packages/mac/src-tauri/binaries/ to ship it in the Mac app.
 * Needs Node >= 25.5 (`node --build-sea`). The executable is a copy of a Node binary
 * (`--node`, default: the one running this script) with the bundle injected, so use a
 * binary for the architecture you target. It must be an official nodejs.org build:
 * Homebrew's node has no SEA fuse ("sentinel NODE_SEA_FUSE_... not found").
 */
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { arch, platform } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const argv = process.argv.slice(2);
const opt = (k) => {
  const i = argv.indexOf(k);
  return i >= 0 ? argv[i + 1] : undefined;
};

function hostTriple() {
  const a = arch() === "arm64" ? "aarch64" : arch() === "x64" ? "x86_64" : arch();
  if (platform() === "darwin") return `${a}-apple-darwin`;
  if (platform() === "linux") return `${a}-unknown-linux-gnu`;
  if (platform() === "win32") return `${a}-pc-windows-msvc`;
  return `${a}-${platform()}`;
}

const triple = opt("--target") ?? hostTriple();
const outDir = resolve(opt("--out") ?? join(root, "dist", "sidecar"));
const exe = join(outDir, `lien-server-${triple}${platform() === "win32" ? ".exe" : ""}`);

execFileSync(process.execPath, [join(here, "build.mjs")], { stdio: "inherit" });
mkdirSync(outDir, { recursive: true });
const cfg = join(root, "dist", "sea-config.json");
const node = resolve(opt("--node") ?? process.execPath);
writeFileSync(
  cfg,
  JSON.stringify({ main: join(root, "dist", "lien-server.cjs"), output: exe, executable: node, disableExperimentalSEAWarning: true, useCodeCache: false }, null, 2),
);
if (existsSync(exe)) rmSync(exe);
try {
  execFileSync(process.execPath, ["--build-sea", cfg], { stdio: "inherit" });
} catch {
  console.error(`\nCould not build the executable from ${node}.
If it says the SEA fuse/sentinel is missing, that Node build cannot host a single
executable (Homebrew's cannot). Download the official macOS Node tarball for your
target architecture from nodejs.org and pass its bin/node with --node.`);
  process.exit(1);
}
chmodSync(exe, 0o755);
if (platform() === "darwin") {
  // The injected blob invalidates Node's signature; an ad-hoc one lets it run
  // (Tauri re-signs it with the app's identity when it bundles the app).
  execFileSync("codesign", ["--force", "--sign", "-", exe], { stdio: "inherit" });
}
console.log(`sidecar: ${exe}`);
