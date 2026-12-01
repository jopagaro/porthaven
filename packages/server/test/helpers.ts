import { cashBandFloor } from "../src/redact";
import { createLienServer, type LienServer, type ServerOptions } from "../src/server";
import { GameClient } from "../src/client";
import { seededRandom } from "../src/ai";

export interface TestServer {
  server: LienServer;
  url: string;
  client(): Promise<GameClient>;
  close(): Promise<void>;
}

/** A server on a free localhost port, with the deterministic fallback AI and no pauses. */
export async function startServer(opts: ServerOptions = {}): Promise<TestServer> {
  const server = await createLienServer({ port: 0, host: "127.0.0.1", ai: null, aiDelayMs: 0, takeoverMs: 50, heartbeatMs: 60_000, log: () => {}, ...opts });
  const { port } = await server.listen();
  const url = `ws://127.0.0.1:${port}/ws`;
  const clients: GameClient[] = [];
  return {
    server,
    url,
    async client() {
      const c = await new GameClient(url).connect();
      clients.push(c);
      return c;
    },
    async close() {
      await Promise.all(clients.map((c) => c.disconnect()));
      await server.close();
    },
  };
}

export const rng = seededRandom;

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** Poll until `cond` holds. */
export async function until(cond: () => boolean, timeoutMs = 20_000, what = "condition"): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

export type ViewState = { clock: { quarter: number }; turn: { turnNumber: number; active: string; phase: string }; status: string; [k: string]: unknown };

/**
 * The ledger's cash as a seat sees it while the game is on: its own exactly, every other seat's as its band floor, the
 * companies' exactly, and no sector's (the Economy, the Harbourmaster, the escrow, the Exchequer) at all.
 */
export function seenCash(st: { ledger: { cash: Record<string, number> } }, seat: string | null | undefined): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const [k, c] of Object.entries(st.ledger.cash)) {
    out[k] = /^s[0-7]$/.test(k) ? (k !== seat ? cashBandFloor(c) : c) : /^(EXCHEQUER|ECONOMY|HARBOURMASTER|ESCROW)$/.test(k) ? null : c;
  }
  return out;
}
