/**
 * Keeping politics in step with the other modules:
 *  - inbound: fold banking's notices (reputation, scandal, foreclosures → mood) and
 *    contracts' cumulative reputation / scandal deltas into the meters politics owns;
 *  - outbound: push T_expected to the bourse when it changes;
 *  - mirrors: plain fields other modules' readers look for.
 */
import { roundHalfEven } from "../../math/money";
import type { ModuleContext } from "../../core/module";
import type { GameState } from "../../core/types";
import { mayorOf } from "./council";
import { REGULATED } from "./constants";
import { safeDispatch } from "./outbound";
import { addReputation, addScandal } from "./reputation";
import { expectedTariff, moodChange, syncHolders, tariffBp } from "./utilities";
import { isSeat, pol } from "./util";

type Loose = Record<string, unknown>;

function mod(state: GameState, name: string): Loose | null {
  const m = (state.modules as unknown as Record<string, unknown>)[name];
  return m && typeof m === "object" ? (m as Loose) : null;
}

export function syncInbound(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const inb = p.inbound;

  // Banking notices (cursor on seq).
  const notices = mod(state, "banking")?.["notices"];
  if (Array.isArray(notices)) {
    let maxSeq = inb.bankingSeq;
    for (const n of notices as Loose[]) {
      const seq = n["seq"];
      if (typeof seq !== "number" || seq <= inb.bankingSeq) continue;
      maxSeq = Math.max(maxSeq, seq);
      const seat = n["seat"];
      const delta = typeof n["delta"] === "number" && Number.isFinite(n["delta"]) ? Math.trunc(n["delta"] as number) : 0;
      const reason = typeof n["reason"] === "string" ? `banking: ${n["reason"]}` : "banking";
      const kind = n["kind"];
      if (kind === "reputation" && isSeat(seat) && state.seats.some((s) => s.id === seat)) {
        if (/missed/i.test(reason) && p.seats[seat]) p.seats[seat]!.missedPayment = true;
        addReputation(state, ctx, seat, delta, reason);
      } else if (kind === "scandal" && isSeat(seat) && state.seats.some((s) => s.id === seat)) {
        addScandal(state, ctx, seat, delta, reason);
      } else if (kind === "lvi" && /foreclos/i.test(reason)) {
        moodChange(state, ctx, -1, "foreclosure");
      }
    }
    inb.bankingSeq = maxSeq;
  }

  // Contracts: cumulative deltas by seat.
  const c = mod(state, "contracts");
  for (const [field, seen, apply] of [
    ["reputation", inb.contractsRep, addReputation],
    ["scandal", inb.contractsScandal, addScandal],
  ] as const) {
    const book = c?.[field];
    if (!book || typeof book !== "object") continue;
    for (const s of state.seats) {
      const v = (book as Loose)[s.id];
      if (typeof v !== "number" || !Number.isFinite(v)) continue;
      const d = Math.trunc(v) - (seen[s.id] ?? 0);
      if (d !== 0) {
        seen[s.id] = Math.trunc(v);
        apply(state, ctx, s.id, d, `contracts: ${field}`);
      }
    }
  }
}

/** Tell the bourse the market's expected tariff for each regulated utility (ECONOMY_MATH §8.11). */
export function pushExpectedTariffs(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  for (const r of REGULATED) {
    if (p.utilities[r.utility].municipalised) continue;
    const exp = roundHalfEven(expectedTariff(state, r.utility) * 1000);
    const now = roundHalfEven(tariffBp(state, r.utility) / 10);
    const v = exp === now ? null : exp;
    if ((p.expectedPushed[r.ticker] ?? null) === v) continue;
    if (safeDispatch(ctx, { type: "bourse/expectedTariff", ticker: r.ticker, multMilli: v })) p.expectedPushed[r.ticker] = v;
  }
}

export function refreshMirrors(state: GameState): void {
  const p = pol(state);
  const m = mayorOf(state);
  p.mayorFaction = m ? (m.traits.includes("reformer") ? "reformer" : m.traits[0] ?? null) : null;
  p.policeBudgetCrimeDelta = p.policeLevel === 0 ? 0 : -p.policeLevel;
}

/** Run after every politics action and hook. */
export function settle(state: GameState, ctx: ModuleContext): void {
  syncHolders(state);
  syncInbound(state, ctx);
  pushExpectedTariffs(state, ctx);
  refreshMirrors(state);
}
