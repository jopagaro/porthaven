/**
 * A headless player for trying the server on a LAN:
 *   npm run bot -w @lien/server -- --url ws://192.168.1.23:8787/ws --room ABCD [--seat s2] [--name Bot] [--style plain|buyer|sleepy]
 *   npm run bot -w @lien/server -- --url ws://localhost:8787/ws --create 4 [--wait 2]   (opens a 4-seat room, claims s0, starts once 2 seats are claimed)
 *   npm run bot -w @lien/server -- --url ws://localhost:8787/ws --rivals 3 [--difficulty Tycoon] [--wait 2]
 *       (opens a host-chosen table: the people who sit plus 3 AI rivals; starts once 2 people sit)
 *
 * The players themselves live in botplay.ts (startBot), which the tests use too.
 */
import type { SeatId } from "@lien/engine";
import { startBot, type BotStyle } from "./botplay";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const url = get("--url") ?? "ws://localhost:8787/ws";
  const name = get("--name") ?? "Bot";
  const style = (get("--style") ?? "plain") as BotStyle;
  const create = get("--create");
  const rivals = get("--rivals");
  const room = get("--room");
  if (!create && !rivals && !room) throw new Error("--room CODE, --create N or --rivals N");
  const settings = rivals !== undefined ? { aiRivals: Number(rivals), ...(get("--difficulty") ? { aiDifficulty: get("--difficulty") as never } : {}) } : create ? { seatCount: Number(create) } : null;
  const bot = await startBot({
    url,
    name,
    style,
    ...(settings ? { create: settings, waitFor: Number(get("--wait") ?? 1) } : { room: room! }),
    ...(get("--seat") ? { seat: get("--seat") as SeatId } : {}),
    onAct: (a, r) => {
      if (!r.ok) console.log(`refused ${a.type}: ${r.code}`);
    },
  });
  const c = bot.client;
  console.log(`seated at ${bot.seat} in ${bot.room}${c.hostToken ? ` (host token ${c.hostToken})` : ""} (token ${c.token})`);
  c.on((m) => {
    if (m.t === "view") {
      const st = m.view.state as { clock: { quarter: number }; turn: { turnNumber: number; active: string } };
      process.stdout.write(`\rQ${st.clock.quarter} turn ${st.turn.turnNumber} · ${st.turn.active} to play · v${m.view.version}   `);
    }
    if (m.t === "gameOver") {
      console.log(`\ngame over: ${JSON.stringify(m.result)}`);
      process.exit(0);
    }
  });
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
