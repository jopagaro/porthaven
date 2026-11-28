/**
 * Dev-only: the client's Vite config for the Chapter II harness, with hot reload off, so other folders being edited
 * while a scripted screenshot runs do not reload the page under it.
 *   npx vite --config src/screens/book-money/vite.harness.config.ts --port 4201 --strictPort
 */
import { defineConfig, mergeConfig } from "vite";
import base from "../../../vite.config";

export default mergeConfig(base, defineConfig({ server: { hmr: false, watch: { ignored: ["**/*"] } } }));
