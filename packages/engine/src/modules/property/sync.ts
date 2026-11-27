/**
 * Keeping property in step with the modules around it:
 * - the inboxes: events' effect outbox (effectsFor(state, 'property', seq)) and
 *   politics' notices (kind 'lviShock'), consumed once each by sequence number;
 * - reconciliation after other modules change lots directly (requisition,
 *   compulsory purchase, tenders): stale scaffolding and mortgage flags are cleared;
 * - read-only mirrors in property state that other modules probe for
 *   (lvi, blightedWards, gentrifiedWards, rentPolicy, assessed).
 */
import { pruneBankruptBidders } from "./auctions";
import type { ModuleContext } from "../../core/module";
import { setLotMortgaged, setLotUnderConstruction } from "../../core/tables";
import type { GameState } from "../../core/types";
import { effectsFor } from "../events/queries";
import { assessedValue, mortgageOn, mulDivHalfEven, ownerPolicy, positionClaim, pstate, wardState } from "./calc";
import { OUTAGE_RENT_MILLIS } from "./constants";
import { clearDevelopment, setLvi, toDeficiency } from "./ops";

function isWard(w: unknown): w is number {
  return typeof w === "number" && Number.isInteger(w) && w >= 1 && w <= 8;
}

function intOr(v: unknown, d: number): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.round(v) : d;
}

export function syncInbox(state: GameState, ctx: ModuleContext): void {
  pruneBankruptBidders(state, ctx);
  const p = pstate(state);
  for (const e of effectsFor(state, "property", p.eventsSeq)) {
    p.eventsSeq = Math.max(p.eventsSeq, e.seq);
    const d = e.data as Record<string, unknown>;
    switch (e.kind) {
      case "lviShift": {
        // Skip it if events already delivered it as property/adjustLvi (applying both doubled every LVI card).
        if ((e as { delivered?: unknown }).delivered === true) break;
        const w = d["ward"];
        if (!isWard(w)) break;
        const bp = intOr(d["pctBp"], 0);
        setLvi(state, w, mulDivHalfEven([wardState(state, w).lviMillis, Math.max(0, 10000 + bp)], 10000));
        ctx.emit({ type: "property/modifierChanged", what: `lvi:${e.source}`, ward: w, value: wardState(state, w).lviMillis });
        break;
      }
      case "utilityOutage": {
        const n = Math.max(1, state.seats.filter((s) => s.status === "active").length);
        const first = state.turn.phase === "quarterEnd" ? state.turn.turnNumber + 1 : state.turn.turnNumber;
        p.rentEffects.push({ id: ctx.nextId("RE"), scope: "all", ward: null, multMillis: OUTAGE_RENT_MILLIS, untilTurn: first + n - 1, reason: `outage:${String(d["utility"])}` });
        break;
      }
      default:
        // deedRequisitioned, rentPolicyCap, recalcLandTax: handled by reconcile() / read live from events.
        break;
    }
  }
  const pol = (state.modules as unknown as Record<string, unknown>)["politics"] as Record<string, unknown> | undefined;
  const notices = pol && Array.isArray(pol["notices"]) ? (pol["notices"] as unknown[]) : [];
  for (const raw of notices) {
    if (!raw || typeof raw !== "object") continue;
    const n = raw as Record<string, unknown>;
    const seq = intOr(n["seq"], 0);
    if (seq <= p.politicsSeq) continue;
    p.politicsSeq = seq;
    const d = (n["data"] ?? {}) as Record<string, unknown>;
    // Politics dispatches property/adjustLvi (nextUpdate) and then logs the notice with delivered = true;
    // only an undelivered notice still needs queueing here (otherwise every bill's LVI effect counted twice).
    if (n["kind"] === "lviShock" && n["delivered"] !== true && isWard(d["ward"])) wardState(state, d["ward"]).pendingLviBp += intOr(d["pctBp"], 0);
  }
  applyDuePolicies(state, ctx);
  reconcile(state);
}

/** Bring queued rent-policy changes into force once their quarter has started. */
export function applyDuePolicies(state: GameState, ctx: ModuleContext): void {
  for (let w = 1; w <= 8; w++) {
    const ws = wardState(state, w);
    const n = ws.nextPolicy;
    if (!n || n.fromQuarter > state.clock.quarter || state.turn.phase === "quarterEnd") continue;
    ws.policy = n.policy;
    ws.policySetBy = n.by;
    ws.nextPolicy = null;
    ctx.emit({ type: "property/rentPolicySet", ward: w, policy: n.policy, by: n.by });
  }
}

/** Clean up after another module changed a lot directly through the core helpers. */
export function reconcile(state: GameState): void {
  const p = pstate(state);
  p.construction = p.construction.filter((c) => {
    const l = state.lots[c.square]!;
    return l.underConstruction && l.owner !== null;
  });
  for (const l of state.lots) {
    if (l.underConstruction && !p.construction.some((c) => c.square === l.square)) setLotUnderConstruction(state, l.square, false);
    if (l.owner === null) {
      const m = mortgageOn(state, l.square);
      if (m) toDeficiency(state, m, positionClaim(state, m));
      if (l.mortgaged) setLotMortgaged(state, l.square, false);
      if (l.level !== 0 || l.buildSpend !== 0) clearDevelopment(state, l.square);
    }
  }
}

export function syncMirrors(state: GameState): void {
  const p = pstate(state);
  const blighted: number[] = [];
  const gentrified: number[] = [];
  for (let w = 1; w <= 8; w++) {
    const ws = wardState(state, w);
    p.lvi[String(w)] = ws.lviMillis;
    p.rentPolicy[String(w)] = ownerPolicy(state, w);
    if (ws.blighted) blighted.push(w);
    if (ws.gentrified) gentrified.push(w);
  }
  p.blightedWards = blighted;
  p.gentrifiedWards = gentrified;
  const assessed: Record<string, number> = {};
  for (const l of state.lots) if (l.owner !== null) assessed[String(l.square)] = assessedValue(state, l.square);
  p.assessed = assessed;
}
