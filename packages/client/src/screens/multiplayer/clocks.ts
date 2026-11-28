/**
 * The room's clocks for any screen that wants to draw one on its own card (the moments
 * screen's auction room, the sealed-bid letter). The multiplayer screen publishes every
 * clocks frame here; in a solo game nothing is published and `clockFor` stays null.
 *
 *   import { clockFor, onRoomClocks } from "../multiplayer/clocks";
 *   const off = onRoomClocks(() => {
 *     const c = clockFor(pendingId);          // null: no clock times this decision
 *     if (c) dial.textContent = String(Math.ceil(c.leftMs() / 1000));
 *   });
 *
 * Times come from the server (deadline, corrected for clock skew by RoomSource); the
 * screen never decides when a clock runs out: the server makes the move at 0:00.
 */
import type { ClockInfo, RoomClocks } from "@lien/server/browser";

interface Remaining {
  remainingMs(c: ClockInfo, now?: number): number;
}

export interface LiveClock extends ClockInfo {
  /** Time left now, ms (0 once it has run out). */
  leftMs(): number;
}

let current: RoomClocks = { now: 0, items: [] };
let source: Remaining | null = null;
const subs = new Set<(c: RoomClocks) => void>();

/** Called by the multiplayer screen on every clocks frame. */
export function publishClocks(src: Remaining, c: RoomClocks): void {
  source = src;
  current = c;
  for (const fn of [...subs]) {
    try {
      fn(c);
    } catch (e) {
      console.error("[multiplayer] a clocks subscriber threw", e);
    }
  }
}

export function onRoomClocks(fn: (c: RoomClocks) => void): () => void {
  subs.add(fn);
  return () => subs.delete(fn);
}

function live(c: ClockInfo): LiveClock {
  const s = source;
  return { ...c, leftMs: () => (s ? s.remainingMs(c) : Math.max(0, c.deadline - Date.now())) };
}

/** The clock timing a pending decision (its id), or null. */
export function clockFor(pendingId: string): LiveClock | null {
  const c = current.items.find((x) => x.pending === pendingId);
  return c ? live(c) : null;
}

/** Every running clock. */
export function roomClocks(): LiveClock[] {
  return current.items.map(live);
}
