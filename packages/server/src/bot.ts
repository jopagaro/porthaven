/**
 * A headless player for trying the server on a LAN:
 *   npm run bot -w @lien/server -- --url ws://192.168.1.23:8787/ws --room ABCD [--seat s2] [--name Bot]
 *   npm run bot -w @lien/server -- --url ws://localhost:8787/ws --create 4   (opens a 4-seat room, claims s0, starts)
 */
import type { SeatId } from "@lien/engine";
import { autoplay, GameClient } from "./client";

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const get = (k: string) => {
    const i = argv.indexOf(k);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const url = get("--url") ?? "ws://localhost:8787/ws";
  const name = get("--name") ?? "Bot";
  const c = await new GameClient(url).connect();
  if (get("--create")) {
    const created = await c.create(name, { seatCount: Number(get("--create")) });
    console.log(`room ${created.room} (host token ${created.hostToken})`);
    await c.claim("s0", name);
    await c.start();
  } else {
    const room = get("--room");
    if (!room) throw new Error("--room CODE or --create N");
    await c.join(room, name);
    const open = c.lobby?.seats.find((s) => !s.claimed)?.seat;
    const seat = (get("--seat") as SeatId | undefined) ?? open;
    if (!seat) throw new Error("no open seat");
    const s = await c.claim(seat, name);
    console.log(`seated at ${s.seat} in ${s.room} (token ${s.token})`);
  }
  autoplay(c, {
    onAct: (a, r) => {
      if (!r.ok) console.log(`refused ${a.type}: ${r.code}`);
    },
  });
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
