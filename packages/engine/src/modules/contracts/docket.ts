/**
 * The contracts lines of the in-game Docket (and the AI's menu).
 *
 * `contractsDocket` lists every relevant line with its cost/effect and, when it
 * cannot be taken now, the reason. `availableActions` (the module hook) keeps
 * only the lines that would apply without error.
 */
import type { Cents } from "../../math/money";
import { square } from "../../core/board";
import type { DocketItem } from "../../core/module";
import { greyByTurn } from "../../core/turnRules";
import { OFF_TURN_ACTIONS } from "./actions";
import type { Action, GameState, SeatId } from "../../core/types";
import { cannotDeliver, cs } from "./assets";
import { appealCost, appealIssues, counselUpgradeCost, damagesCap, exactDamages, filingCost, filingIssues, TIER_RANK } from "./court";
import { COND_BROKEN_FINGERS, getHost, signingBar } from "./host";
import { COUNSEL, COUNSEL_TIERS, type CounselTier } from "./judge";
import { arrearsOf, intrinsicPerShare, loanTerms, optionTerms, payoffOf } from "./loans";
import { tauOf } from "./networth";
import { onJuryDuty } from "./queries";
import { draftIssues, registrationFee } from "./validate";
import type { DueObligation } from "./state";

type Rd = Readonly<GameState>;

export interface DocketLine {
  action: Action;
  label: string;
  group: "Contracts" | "Court";
  cost: Cents;
  /** The cost / effect line shown under the label. */
  effect: string;
  available: boolean;
  /** Why the line is greyed out (null when available). */
  reason: string | null;
}

const f = (c: Cents) => `ƒ${(c / 100).toFixed(2).replace(/\.00$/, "")}`;

function dueText(d: DueObligation): string {
  const w = d.what;
  if (w.kind === "pay") return `pay ${d.beneficiary} ${f(w.cents)}`;
  if (w.kind === "deed") return `hand ${square(w.square).name} to ${d.beneficiary}`;
  return `deliver ${w.qty} ${w.ticker} to ${d.beneficiary}${w.priceCents ? ` for ${f(w.priceCents * w.qty)}` : ""}`;
}

export function contractsDocket(state: Rd, seat: SeatId): DocketLine[] {
  return greyByTurn({ name: "contracts", offTurnActions: OFF_TURN_ACTIONS }, state, rawContractsDocket(state, seat));
}

function rawContractsDocket(state: Rd, seat: SeatId): DocketLine[] {
  const out: DocketLine[] = [];
  if (state.status !== "playing") return out;
  const st = cs(state);
  const me = state.seats.find((s) => s.id === seat);
  if (!me || me.status !== "active") return out;
  const jury = onJuryDuty(state, seat) ? "on jury duty: no desk phase this turn" : null;
  const push = (l: Omit<DocketLine, "available" | "reason">, reason: string | null) =>
    out.push({ ...l, available: reason === null && jury === null, reason: jury ?? reason });
  const cash = state.ledger.cash[seat] ?? 0;
  const q = state.clock.quarter;

  for (const id of Object.keys(st.contracts)) {
    const c = st.contracts[id]!;
    if (!c.draft.parties.includes(seat)) continue;
    const name = c.draft.title || c.id;

    if (c.status === "offered") {
      if (!c.signatures.includes(seat)) {
        const last = c.signatures.length === c.draft.parties.length - 1;
        let reason: string | null = signingBar(state, seat);
        if (!reason && last) {
          const issues = draftIssues(state, c.draft, c.proposer, true, c.id);
          if (issues.length) reason = issues[0]!;
        }
        const fee = last ? registrationFee(state, c.draft, c.proposer) : 0;
        push(
          {
            action: { type: "contracts/sign", seat, contract: c.id },
            label: `Sign "${name}" (${c.draft.registered ? "registered" : "handshake"})`,
            group: "Contracts",
            cost: c.proposer === seat ? fee : 0,
            effect: last ? `takes effect now${fee ? `; registration fee ${f(fee)} (paid by ${c.proposer})` : ""}` : `${c.draft.parties.length - c.signatures.length - 1} more signature(s) needed after yours`,
          },
          reason,
        );
        push({ action: { type: "contracts/reject", seat, contract: c.id }, label: `Decline "${name}"`, group: "Contracts", cost: 0, effect: "the offer is torn up" }, null);
      } else if (c.proposer === seat) {
        push({ action: { type: "contracts/withdraw", seat, contract: c.id }, label: `Withdraw your offer "${name}"`, group: "Contracts", cost: 0, effect: "no one can sign it any more" }, null);
      }
      continue;
    }

    for (const d of c.dues) {
      if (d.status !== "open" || d.obligor !== seat) continue;
      const w = d.what;
      let reason: string | null = null;
      if (w.kind === "pay") reason = cash >= w.cents ? null : `you have ${f(cash)}`;
      else if (w.kind === "deed") reason = cannotDeliver(state, seat, { kind: "deed", square: w.square });
      else {
        reason = cannotDeliver(state, seat, { kind: "shares", ticker: w.ticker, qty: w.qty });
        if (!reason && (state.ledger.cash[d.beneficiary] ?? 0) < w.priceCents * w.qty) reason = `${d.beneficiary} cannot pay for the shares`;
      }
      push(
        {
          action: { type: "contracts/perform", seat, contract: c.id, due: d.id },
          label: `Honour handshake "${name}": ${dueText(d)}`,
          group: "Contracts",
          cost: w.kind === "pay" ? w.cents : 0,
          effect: "keeps your word; breaking it costs Reputation −10 at the end of your next turn",
        },
        reason,
      );
    }

    for (const b of c.breaches) {
      if (c.draft.registered || b.victim !== seat || b.published) continue;
      push(
        {
          action: { type: "contracts/goToPapers", seat, contract: c.id, breach: b.id },
          label: `Go to the papers about ${b.party}'s broken handshake`,
          group: "Contracts",
          cost: 0,
          effect: "the Gazette prints the deal (unless the breaker controls PGZ)",
        },
        null,
      );
    }

    // Suits for recorded, un-litigated breaches of registered contracts.
    if (c.draft.registered && c.status !== "void") {
      const seen = new Set<string>();
      for (const b of c.breaches) {
        if (b.victim !== seat || b.caseId !== null || b.ambiguous) continue;
        const key = `${b.party}|${b.clause}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const probe = { id: "", contract: c.id, clause: b.clause, plaintiff: seat, defendant: b.party, counsel: { plaintiff: "clerk" as CounselTier, defendant: "none" as CounselTier }, claimCents: Number.MAX_SAFE_INTEGER };
        const est = exactDamages(state, probe as never);
        const claim = Math.max(1, Math.min(Math.max(damagesCap(state, c, b.party), 10_000), est || b.lossCents || 1));
        const fi = { plaintiff: seat, defendant: b.party, contract: c.id, clause: b.clause, claimCents: claim, counsel: "clerk" as CounselTier };
        const issues = filingIssues(state, fi);
        const kind = c.draft.clauses.find((x) => x.id === b.clause) ? "exact" : c.draft.governing;
        push(
          {
            action: { type: "contracts/fileSuit", seat, defendant: b.party, contract: c.id, clause: b.clause, claimCents: claim, counsel: "clerk" },
            label: `Sue ${b.party} for breach of ${c.id}${b.clause ? `/${b.clause}` : ""} (${f(claim)})`,
            group: "Court",
            cost: filingCost(state, fi, kind === "exact" ? "exact" : "ambiguous"),
            effect: `${kind} claim: ${kind === "exact" ? "summary judgment at quarter end" : "judged in 1+ quarters"}; places a lien`,
          },
          issues[0] ?? null,
        );
      }
    }

    // Loans and options.
    for (const cl of c.draft.clauses) {
      const rt = c.clauseState[cl.id]!;
      if (rt.status !== "open" || !rt.position) continue;
      const p = state.positions[rt.position];
      if (!p || p.status !== "open") continue;
      if (p.kind === "contract_loan" && p.debtor === seat) {
        const amount = payoffOf({ state: state as GameState, quarterFraction: () => tauOf(state) }, p);
        const arr = arrearsOf(loanTerms(p));
        push(
          {
            action: { type: "contracts/repayLoan", seat, contract: c.id, clause: cl.id },
            label: `Repay loan ${p.id} to ${p.creditor} in full`,
            group: "Contracts",
            cost: amount,
            effect: `${f(amount)} incl. accrued interest${arr ? ` and ${f(arr)} arrears` : ""}; releases the collateral`,
          },
          cash >= amount ? null : `you have ${f(cash)}`,
        );
      }
      if (p.kind === "option" && p.creditor === seat) {
        const t = optionTerms(p);
        if (t.exercise !== "american") continue;
        const px = getHost().refPrice(state, t.ticker);
        const iv = intrinsicPerShare(t, px) * t.qty;
        let reason: string | null = iv > 0 ? null : "out of the money at P_ref";
        if (!reason && t.settlement === "physical" && t.right === "call" && cash < t.strikeCents * t.qty) reason = `the strike costs ${f(t.strikeCents * t.qty)}`;
        push(
          {
            action: { type: "contracts/exercise", seat, contract: c.id, clause: cl.id },
            label: `Exercise ${t.right} on ${t.qty} ${t.ticker} @ ${f(t.strikeCents)}`,
            group: "Contracts",
            cost: t.settlement === "physical" && t.right === "call" ? t.strikeCents * t.qty : 0,
            effect: `intrinsic value ${f(iv)} at P_ref ${f(px)}`,
          },
          reason,
        );
      }
    }
  }

  // Court cases.
  for (const k of Object.values(st.cases)) {
    const side = k.plaintiff === seat ? "plaintiff" : k.defendant === seat ? "defendant" : null;
    if (!side) continue;
    if (k.status === "open") {
      const cur = k.counsel[side];
      const next = COUNSEL_TIERS.find((t) => TIER_RANK[t] > TIER_RANK[cur]);
      if (next) {
        const cost = counselUpgradeCost(state, k, seat, next);
        push(
          {
            action: { type: "contracts/hireCounsel", seat, case: k.id, tier: next },
            label: `Brief ${COUNSEL[next].name} in ${k.id}`,
            group: "Court",
            cost,
            effect: `+${COUNSEL[next].modBp / 100}% on ambiguous odds (exact claims: damages ±10%/tier)`,
          },
          cash >= cost ? null : `counsel costs ${f(cost)}`,
        );
      }
      for (const o of k.offers) {
        if (o.status !== "open" || o.from === seat) continue;
        const payer = k.defendant;
        const can = (state.ledger.cash[payer] ?? 0) + k.courtBondCents >= o.cents;
        push(
          { action: { type: "contracts/answerSettlement", seat, case: k.id, offer: o.id, accept: true }, label: `Accept ${o.from}'s settlement of ${f(o.cents)} (${k.id})`, group: "Court", cost: side === "defendant" ? o.cents : 0, effect: "the case is closed and liens lifted" },
          can ? null : `${payer} cannot pay ${f(o.cents)}`,
        );
        push(
          { action: { type: "contracts/answerSettlement", seat, case: k.id, offer: o.id, accept: false }, label: `Reject ${o.from}'s settlement of ${f(o.cents)} (${k.id})`, group: "Court", cost: 0, effect: side === "plaintiff" ? "if you then win less, you pay the defence's fees" : "the case continues" },
          null,
        );
      }
      if (!k.offers.some((o) => o.from === seat && o.status === "open")) {
        const cents = Math.max(0, Math.floor(k.claimCents / 2));
        const payable = side !== "defendant" || cents <= k.courtBondCents + Math.max(0, cash);
        push(
          { action: { type: "contracts/offerSettlement", seat, case: k.id, cents }, label: `Offer to settle ${k.id} for ${f(cents)}`, group: "Court", cost: 0, effect: side === "defendant" ? "payable if accepted" : "you would accept this much" },
          payable ? null : `you cannot pay ${f(cents)}`,
        );
      }
      if (side === "plaintiff")
        push({ action: { type: "contracts/withdrawSuit", seat, case: k.id }, label: `Withdraw suit ${k.id}`, group: "Court", cost: 0, effect: "fees are not refunded; liens are lifted" }, null);
      if (side === "defendant" && !k.counterCase && !k.counterOf) {
        const fee = k.kind === "exact" ? 10_000 : 20_000;
        const total = (state.seats.find((s) => s.id === seat)?.background === "barrister" ? fee / 2 : fee) + (state.seats.find((s) => s.id === seat)?.background === "barrister" ? COUNSEL.clerk.feeCents / 2 : COUNSEL.clerk.feeCents);
        push(
          { action: { type: "contracts/counterSue", seat, case: k.id, claimCents: k.claimCents, counsel: "clerk" }, label: `Counter-sue ${k.plaintiff} in ${k.id}`, group: "Court", cost: total, effect: "joins the case; judged together" },
          cash >= total ? null : `the counter-suit costs ${f(total)}`,
        );
      }
    }
    if ((k.status === "judged" || k.status === "dismissed") && !k.appeal && k.outcome && q <= k.outcome.quarter + 1) {
      const loser = k.outcome.plaintiffWins ? k.defendant : k.plaintiff;
      if (loser === seat) {
        const tier = k.counsel[side] === "none" ? "clerk" : k.counsel[side];
        const issues = appealIssues(state, seat, k, tier);
        push(
          { action: { type: "contracts/appeal", seat, case: k.id, counsel: tier }, label: `Appeal ${k.id}`, group: "Court", cost: appealCost(state, k, seat, tier), effect: "heard next quarter; reverses with 25% + counsel difference" },
          issues[0] ?? null,
        );
      }
    }
  }
  return out;
}

export function availableActions(state: Rd, seat: SeatId): DocketItem[] {
  return contractsDocket(state, seat)
    .filter((l) => l.available)
    .map((l) => (l.cost > 0 ? { action: l.action, label: l.label, group: l.group, cost: l.cost, hint: l.effect } : { action: l.action, label: l.label, group: l.group, hint: l.effect }));
}

export { filingCost };
