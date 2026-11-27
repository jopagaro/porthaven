/**
 * Read-only queries for other modules, the UI and the AI. All are pure
 * functions of state. Other modules should call these instead of reading
 * GameState.modules.contracts directly.
 *
 * Integration protocol (what other modules are expected to do):
 * - property: after posting rent, `ctx.dispatch({ type: "contracts/rentCollected", square, payer, owner, cents })`
 *   (rent waivers, rent shares and garnishments are applied there); before letting a seat
 *   build / sell / mortgage / bid, call `restrictionsOn(...)` and `deedEncumbrance(...)`, and after
 *   the act dispatch `contracts/performed`.
 * - bourse: before a sale, check `freeShares(state, seat, ticker)`; after it, dispatch
 *   `contracts/performed` with act "sell" and the ticker. Expose P_ref as
 *   `state.modules.bourse.pRef[ticker]` (cents), or configure the host reader.
 * - politics: dispatch `contracts/voteCast` for every council vote; read `voteObligations`.
 * - events: dispatch `contracts/notify` for news (strike, disaster, gaol, ...), `contracts/audit`
 *   for audits from cards or scandal; send seats in `pendingContempt` to the Gaol; honour
 *   `onJuryDuty`. Whoever owns Reputation / Scandal folds in `reputationDelta` / `scandalDelta`.
 * - banking: count `judgmentDebtsOf` / `unpaidCourtJudgments` in credit scores; contract loans
 *   and judgment debts are ordinary positions (module "contracts") for the insolvency waterfall.
 */
import type { Cents } from "../../math/money";
import type { GameState, Position, SeatId } from "../../core/types";
import { contractsPositions, cs, deedEncumbrance, freeBonds, freeShares } from "./assets";
import { clauseGoverning } from "./dsl";
import { restrictMatches } from "./exec";
import type { ContractRecord, CourtCase } from "./state";

type Rd = Readonly<GameState>;

export { deedEncumbrance, freeShares, freeBonds };

export interface Restriction {
  source: "contract" | "injunction";
  ref: string;
  beneficiary: SeatId;
  /** Registered exact restrictions and injunctions are blocked by the engine; ambiguous ones only risk a suit. */
  blocking: boolean;
  text: string;
}

/**
 * Restrictions on `seat` doing `act` (build / sell / bid) to a square or ticker:
 * registered restrict clauses and court injunctions. Owning modules should refuse
 * the act when any returned restriction is `blocking`.
 */
export function restrictionsOn(state: Rd, seat: SeatId, act: "build" | "sell" | "bid", square: number | null, ticker: string | null): Restriction[] {
  const out: Restriction[] = [];
  const st = cs(state);
  for (const id of Object.keys(st.contracts)) {
    const c = st.contracts[id]!;
    if (c.status !== "active" || !c.draft.registered) continue;
    for (const cl of c.draft.clauses) {
      const a = cl.action;
      if (a.kind !== "restrict" || a.party !== seat || c.clauseState[cl.id]!.status !== "standing") continue;
      if (!restrictMatches(a.what, a.target, act, square, ticker)) continue;
      out.push({
        source: "contract",
        ref: `${c.id}/${cl.id}`,
        beneficiary: a.beneficiary,
        blocking: clauseGoverning(cl, c.draft.governing) === "exact",
        text: `${a.what.replace("_", " ")} under contract ${c.id}`,
      });
    }
  }
  for (const inj of st.injunctions) {
    if (inj.party !== seat || inj.untilQuarter < state.clock.quarter) continue;
    if (!restrictMatches(inj.what, inj.target, act, square, ticker)) continue;
    out.push({ source: "injunction", ref: inj.caseId, beneficiary: inj.beneficiary, blocking: true, text: `court injunction (${inj.caseId}) until Q${inj.untilQuarter}` });
  }
  return out;
}

export function isBlocked(state: Rd, seat: SeatId, act: "build" | "sell" | "bid", square: number | null, ticker: string | null): boolean {
  return restrictionsOn(state, seat, act, square, ticker).some((r) => r.blocking);
}

/** Contract-caused Reputation delta for a seat (fold into the owner's reputation). */
export function reputationDelta(state: Rd, seat: SeatId): number {
  return cs(state).reputation[seat] ?? 0;
}

export function scandalDelta(state: Rd, seat: SeatId): number {
  return cs(state).scandal[seat] ?? 0;
}

/** Contempt of court not yet acted on (the events module sends these seats to the Gaol). */
export function pendingContempt(state: Rd): Array<{ seat: SeatId; caseId: string }> {
  return cs(state).contempt.filter((c) => !c.handled).map((c) => ({ seat: c.seat, caseId: c.caseId }));
}

/** True during the turn a seat loses its desk phase to jury duty (court square 5). */
export function onJuryDuty(state: Rd, seat: SeatId): boolean {
  const j = cs(state).juryDuty[seat];
  return !!j && j.turn !== null && j.turn === state.turn.turnNumber && state.turn.active === seat;
}

export function judgmentDebtsOf(state: Rd, seat: SeatId): Position[] {
  return contractsPositions(state, "judgment").filter((p) => p.debtor === seat);
}

export function unpaidCourtJudgments(state: Rd, seat: SeatId): number {
  return judgmentDebtsOf(state, seat).filter((p) => p.terms["case"] !== null).length;
}

/** Unaudited handshake money flows touching a seat (the Assessor's 8% option checks these). */
export function hiddenHandshakeFlows(state: Rd, seat: SeatId): Cents {
  let t = 0;
  for (const f of cs(state).handshakeFlows) if (!f.audited && (f.payer === seat || f.payee === seat)) t += f.cents;
  return t;
}

/** vote_with obligations binding `seat` (for politics and AI): vote as `other` on `items`. */
export function voteObligations(state: Rd, seat: SeatId): Array<{ contract: string; other: SeatId; items: "all" | "support" | string[]; registered: boolean }> {
  const out: Array<{ contract: string; other: SeatId; items: "all" | "support" | string[]; registered: boolean }> = [];
  for (const c of contractsOf(state, seat, "active"))
    for (const cl of c.draft.clauses) {
      const a = cl.action;
      if (a.kind === "vote_with" && a.party === seat && c.clauseState[cl.id]!.status === "standing")
        out.push({ contract: c.id, other: a.other, items: a.items, registered: c.draft.registered });
    }
  return out;
}

export function contractsOf(state: Rd, seat: SeatId, status: ContractRecord["status"] | null = null): ContractRecord[] {
  const st = cs(state);
  return Object.keys(st.contracts)
    .map((k) => st.contracts[k]!)
    .filter((c) => c.draft.parties.includes(seat) && (status === null || c.status === status));
}

/** Offers awaiting `seat`'s signature. */
export function offersFor(state: Rd, seat: SeatId): ContractRecord[] {
  return contractsOf(state, seat, "offered").filter((c) => !c.signatures.includes(seat));
}

export function casesOf(state: Rd, seat: SeatId): CourtCase[] {
  return Object.values(cs(state).cases).filter((k) => k.plaintiff === seat || k.defendant === seat);
}

/**
 * What a seat may see of a contract (multiplayer redaction): registered contracts
 * are public (Gazette notices); handshakes only to their parties until published.
 */
export function visibleTo(c: ContractRecord, seat: SeatId | null): boolean {
  return c.visibility === "public" || (seat !== null && c.draft.parties.includes(seat));
}
