/**
 * Dev server for the multiplayer harness only: the client's own config with hot reload
 * off, so a parallel team's edits elsewhere in the client cannot reload a page mid-test.
 *   npx vite --config src/screens/multiplayer/harness.vite.config.ts --port 4205 --strictPort
 * then open /src/screens/multiplayer/harness.html.
 */
import { defineConfig, mergeConfig } from "vite";
import base from "../../../vite.config";

export default mergeConfig(base, defineConfig({ server: { hmr: false, watch: { ignored: ["**/*"] } } }));
