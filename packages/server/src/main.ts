/** CLI entry for `vite-node src/main.ts` / the bundle: start the server from argv. */
import { runCli } from "./cli";

runCli().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
