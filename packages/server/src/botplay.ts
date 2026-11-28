/**
 * Bot players for the room server: what `src/bot.ts` runs from the command line, and
 * what the LAN tests seat at a table. A bot is a GameClient plus autoplay with a style:
 *
 *   plain   answer cheaply (pass, decline, the smallest bid), roll, end the turn
 *   buyer   as plain, but buys a lot it lands on when it can afford it, and bids once
 *           (the minimum) in an English auction it is not leading
 *   sleepy  as plain, but never answers a decision a room clock times (English auctions,
 *           sealed bids), so the clock has to answer for it
 */
import type { Action, SeatId } from "@lien/engine";
import { clockKindOf } from "./clocks";
import { autoplay, chooseFromView, GameClient, type ActResult } from "./client";
import type { RoomSettings } from "./protocol";
import type { SeatView } from "./view";

const SEAT_IDS: readonly SeatId[] = ["s0", "s1", "s2", "s3", "s4", "s5", "s6", "s7"];

export type BotStyle = "plain" | "buyer" | "sleepy";

export interface BotOptions {
  url: string;
  name?: string;
  style?: BotStyle;
  /** Join this room (else `create` one). */
  room?: string;
  /** Open a room with these settings, claim s0 and (unless `start: false`) start once `waitFor` seats are claimed. */
  create?: RoomSettings;
  /** The seat to claim (default: the first open one). */
  seat?: SeatId;
  /** As creator: start when this many seats are claimed (default 1: at once). */
  waitFor?: number;
  start?: boolean;
  rnd?: () => number;
  onAct?: (a: Action, r: ActResult) => void;
}

export interface Bot {
  client: GameClient;
  seat: SeatId;
  room: string;
  style: BotStyle;
  /** Stop playing (the socket stays open). */
  stop(): void;
  /** Start playing again (after stop(), or on a new client after a reconnect). */
  play(client?: GameClient): void;
}

/** The move a bot of `style` makes from view `v` (null: wait). */
export function botChoice(style: BotStyle, v: SeatView, rnd: () => number, avoid: Set<string>): Action | null {
  if (!v.seat || !v.waitingOn.includes(v.seat)) return null;
  const st = v.state as unknown as { pending: Array<{ id: string; module: string; kind: string; seats: string[]; data: Record<string, unknown> }> };
  const mine = (st.pending ?? []).filter((p) => p.seats.includes(v.seat!));
  if (style === "sleepy" && v.waitingFor === "answer" && mine.length > 0 && mine.every((p) => clockKindOf(p as never) !== null)) return null;
  if (style === "buyer" && v.waitingFor === "answer") {
    const ok = (a: Action) => !avoid.has(JSON.stringify(a));
    const avail = new Set(v.docket.filter((d) => d.available !== false).map((d) => JSON.stringify(d.action)));
    const buy = v.answers.find((a) => a.type === "property/buy" && ok(a) && avail.has(JSON.stringify(a)));
    if (buy) return buy;
    const bids = v.answers.filter((a) => a.type === "property/bid" && ok(a) && avail.has(JSON.stringify(a)));
    const bidAuction = (a: Action) => (a as { auction?: string }).auction;
    const already = bids.length > 0 && avoid.has(`bid:${bidAuction(bids[0]!)}`);
    if (bids.length && !already) {
      const cheapest = [...bids].sort((x, y) => ((x as { cents: number }).cents ?? 0) - ((y as { cents: number }).cents ?? 0))[0]!;
      avoid.add(`bid:${bidAuction(cheapest)}`);
      return cheapest;
    }
  }
  return chooseFromView(v, rnd, avoid);
}

/** Connect, sit down and play. Resolves once the bot holds its seat (and, as creator, once the game has started). */
export async function startBot(o: BotOptions): Promise<Bot> {
  const style = o.style ?? "plain";
  const name = o.name ?? "Bot";
  const client = await new GameClient(o.url).connect();
  let room: string;
  let seat: SeatId;
  if (o.create) {
    room = (await client.create(name, o.create)).room;
    seat = (await client.claim(o.seat ?? "s0", name)).seat;
  } else {
    if (!o.room) throw new Error("a bot needs a room to join, or settings to create one");
    room = (await client.join(o.room, name)).room;
    const seats = client.lobby?.seats ?? [];
    // A host-chosen table with no AI chair listed: any free chair id adds a person.
    const fresh = client.lobby?.table?.mode === "rivals" ? SEAT_IDS.find((id) => !seats.some((s) => s.seat === id)) : undefined;
    const open = seats.find((s) => !s.claimed)?.seat ?? fresh;
    const want = o.seat ?? open;
    if (!want) throw new Error(`no open seat in ${room}`);
    seat = (await client.claim(want, name)).seat;
  }
  // A bot shares the server's avoid-set rules; buyers remember the auctions they bid in (per view version).
  const memory = new Set<string>();
  let stopper: (() => void) | null = null;
  const bot: Bot = {
    client,
    seat,
    room,
    style,
    stop() {
      stopper?.();
      stopper = null;
    },
    play(c?: GameClient) {
      bot.stop();
      if (c) bot.client = c;
      stopper = autoplay(bot.client, {
        rnd: o.rnd ?? Math.random,
        ...(o.onAct ? { onAct: o.onAct } : {}),
        choose: (v, rnd, avoid) => {
          for (const m of memory) avoid.add(m);
          const a = botChoice(style, v, rnd, avoid);
          for (const k of avoid) if (k.startsWith("bid:")) memory.add(k);
          return a;
        },
      });
    },
  };
  if (o.create && o.start !== false) {
    const need = o.waitFor ?? 1;
    if ((client.lobby?.seats.filter((s) => s.claimed).length ?? 0) < need)
      await client.waitFor((m) => m.t === "lobby" && m.lobby.seats.filter((s) => s.claimed).length >= need, 120_000);
    await client.start();
  }
  bot.play();
  return bot;
}
