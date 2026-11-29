/**
 * The HUD's money while a batch plays: which amounts move the player's own odometer before the batch's view lands.
 * Only the player's own cash moves with the events. A rival's chip shows a band (in debt, under ƒ500, ƒ0.5–1k, then each
 * ƒ1,000), and the figure the view carries for a rival is the floor of that band (packages/server redact.ts
 * cashBandFloor), never the exact balance: adding an event's exact amount to it would show a band the rival is not in
 * (a rival under ƒ500 paying ƒ300 rent would read "in debt"). The rivals' chips change when the view lands.
 */
import type { GameEvent } from "@lien/engine";

/** Ledger reasons the board shows with their own animation (the stipend, rent and fares), not through the journal. */
export const SHOWN_REASONS = /^(core:stipend|property:(rent|tramFee|utilityFee))$/;

/** The net change to `seat`'s own cash from one `core/journal` event (0 when it is not theirs, or is shown elsewhere). */
export function journalDelta(e: GameEvent, seat: string | null): number {
  if (!seat || e.type !== "core/journal") return 0;
  const entry = (e as unknown as { entry?: { reason?: string; postings?: Array<{ from: string; to: string; cents: number }> } }).entry;
  if (!entry || !Array.isArray(entry.postings) || SHOWN_REASONS.test(entry.reason ?? "")) return 0;
  let d = 0;
  for (const p of entry.postings) {
    if (p.from === seat) d -= p.cents;
    if (p.to === seat) d += p.cents;
  }
  return d;
}
