import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { docsBridge } from "./build/docs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..");
const docs = join(repo, "docs");
const publicOut = join(here, ".docs-public");

export default defineConfig({
  // Relative URLs everywhere: the same build runs from a web server and from the Mac app's www/.
  base: "./",
  publicDir: publicOut,
  plugins: [docsBridge({ docs, publicOut })],
  server: { port: 4181, strictPort: true, fs: { allow: [repo] } },
  preview: { port: 4181, strictPort: true },
  worker: { format: "es" },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    // index.html is the verbatim title page (build/docs.ts); play.html is the game.
    rollupOptions: { input: { play: join(here, "play.html") } },
    chunkSizeWarningLimit: 2000,
  },
});
