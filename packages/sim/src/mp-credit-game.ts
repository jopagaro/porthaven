/**
 * One headless game for the multiplayer credit & bonds audit (AUDIT 2). The loop is
 * rescale-game.ts's (AI brains in every seat); the measurements are about credit:
 * every journal posting that touches a seat (by reason, split by bond issuer kind or
 * loan kind), loans opened, bond issues / trades / defaults, the insolvency waterfall's
 * distributions by claim class, Notary (player-to-player) loans, ratings at every
 * quarter end, the Harbourmaster's ladder, margin calls and foreclosures.
 *
 * Sim-only; no engine or AI file is changed.
 */
import { createAiDriver, seatDebts, type Brain } from "../../ai/src/index";
import { makeConfig, type Engine, type GameState, type SeatId } from "@lien/engine";

type Flow = [number, number]; // [in, out] cents

export interface CreditSeat {
  seat: SeatId;
  label: string;
  bankrupt: boolean;
  bankruptQ: number | null;
  finalNw: number;
  /** Net worth at quarter-ends 4, 8, 12, 16, 24 (null when bankrupt by then or not reached). */
  nwAt: Record<string, number | null>;
  /** Σ journal postings touching the seat, keyed by reason (bond reasons get "|city|corporate|seat|own", loan reasons "|<loan kind>"). */
  flows: Record<string, Flow>;
  /** banking/loanOpened by loan kind: [count, cents, Σ rateBp×cents]. */
  loans: Record<string, [number, number, number]>;
  /** Own bond issues: count, units, Σ couponBp×units, Σ quarters×units, proceeds. */
  bondIssues: [number, number, number, number, number];
  /** Bonds bought / sold at the dealer, by issuer kind: [units, cash]. */
  bondBuys: Record<string, [number, number]>;
  bondSells: Record<string, [number, number]>;
  /** Units held at the end, by issuer kind and status ("city:active", "seat:defaulted", ...). */
  bondsEnd: Record<string, number>;
  /** Missed payments by loan kind; margin calls; foreclosures; loans called; max Harbourmaster rung; bond defaults as issuer. */
  missed: Record<string, number>;
  marginCalls: number;
  foreclosures: number;
  loansCalled: number;
  hmMaxRung: number;
  bondDefaults: number;
  /** Seat-quarter-ends at each rating, and the rating at the last quarter end before bankruptcy (or at the end). */
  ratings: Record<string, number>;
  lastRating: string | null;
  /** Mean / peak leverage (debt ÷ gross) over solvent quarter ends. */
  levSum: number;
  levN: number;
  levPeak: number;
  /** Debt mix at the last solvent quarter end, by kind (cents). */
  debtMixLast: Record<string, number>;
  /** Notary loans: proposed as lender [n, principal], signed as lender, as borrower; payments received / missed (as lender). */
  p2pProposed: [number, number];
  p2pLent: [number, number];
  p2pBorrowed: [number, number];
  p2pRepaidToMe: number;
  p2pMissedToMe: number;
}

export interface CreditGame {
  seed: number;
  labels: string[];
  winner: SeatId | null;
  winnerLabel: string | null;
  reason: string;
  unfinished: boolean;
  error: string | null;
  quarters: number;
  turns: number;
  seats: CreditSeat[];
  /** Every bond issue: issuer kind, issuer, units, couponBp, quarters, quarter issued. */
  issues: Array<{ kind: string; issuer: string; units: number; couponBp: number; n: number; q: number }>;
  /** Every bond default: issuer kind, issuer, claims (cents), units held by seats vs the public at the time. */
  defaults: Array<{ kind: string; issuer: string; q: number; claims: number; seatUnits: number; publicUnits: number }>;
  /** Waterfall distributions by claim class: [claim cents, paid cents, count]. */
  waterfall: Record<string, [number, number, number]>;
  /** banking:writeOff total (cents the Exchequer filled). */
  writeOff: number;
  /** Notary loan contracts: proposals, signed, rejected, by proposer label. */
  p2p: Array<{ proposer: string; borrower: string; principal: number; rateBp: number; term: number; secured: boolean; signed: boolean; q: number }>;
  /** Why seats borrowed: "<action type>|<decision kind>" → count (bond issues, MBP loans, mortgages, margin, Harbourmaster, bond buys/sells). */
  why: Record<string, number>;
  /** Phase at each quarter end (to read the cycle). */
  phases: string[];
  /** Base rate at each quarter end, bp. */
  baseBp: number[];
  ms: number;
}

const BOND_REASONS = new Set(["bourse:coupon", "bourse:bondRedemption", "bourse:bondBuy", "bourse:bondSell", "bourse:bondIssue", "bourse:bondAcceleration"]);
const LOAN_REASONS = new Set(["banking:repayment", "banking:debtService", "banking:termLoan", "banking:mortgage", "banking:marginLoan", "banking:harbourmasterLoan", "banking:harbourmasterRepayment", "banking:harbourmasterRollover", "banking:harbourmasterDebtSale"]);

function loanKindOf(state: GameState, posId: string | null): string {
  if (!posId) return "?";
  const p = state.positions[posId];
  if (!p) return "?";
  if (p.module === "banking") return String((p.terms as Record<string, unknown>)["loan"] ?? p.kind);
  return `${p.module}.${p.kind}`;
}

function bondKind(state: GameState, bondId: string | null, self?: string): string {
  if (!bondId) return "?";
  const b = state.bonds.issues[bondId];
  if (!b) return "?";
  if (b.issuer === "EXCHEQUER") return "city";
  if (self && b.issuer === self) return "own";
  if (state.seats.some((s) => s.id === b.issuer)) return "seat";
  return "corporate";
}

function addFlow(m: Record<string, Flow>, k: string, inn: number, out: number): void {
  const f = (m[k] ??= [0, 0]);
  f[0] += inn;
  f[1] += out;
}

function newSeat(seat: SeatId, label: string): CreditSeat {
  return {
    seat,
    label,
    bankrupt: false,
    bankruptQ: null,
    finalNw: 0,
    nwAt: {},
    flows: {},
    loans: {},
    bondIssues: [0, 0, 0, 0, 0],
    bondBuys: {},
    bondSells: {},
    bondsEnd: {},
    missed: {},
    marginCalls: 0,
    foreclosures: 0,
    loansCalled: 0,
    hmMaxRung: 0,
    bondDefaults: 0,
    ratings: {},
    lastRating: null,
    levSum: 0,
    levN: 0,
    levPeak: 0,
    debtMixLast: {},
    p2pProposed: [0, 0],
    p2pLent: [0, 0],
    p2pBorrowed: [0, 0],
    p2pRepaidToMe: 0,
    p2pMissedToMe: 0,
  };
}

export interface CreditGameSpec {
  seed: number;
  seats: Array<{ label: string; brain: Brain }>;
  maxQuarters: number;
  engine: Engine;
}

const NW_MARKS = [4, 8, 12, 16, 24];

export function playCreditGame(spec: CreditGameSpec): CreditGame {
  const t0 = Date.now();
  const eng = spec.engine;
  const cfg = makeConfig({ seed: spec.seed, seatCount: spec.seats.length, seats: spec.seats.map((s) => ({ kind: "ai" as const, name: s.brain.personality.name, personality: s.brain.personality.configPersonality })) });
  let state = eng.newGame(cfg);
  const brains: Partial<Record<SeatId, Brain>> = {};
  spec.seats.forEach((s, i) => (brains[`s${i}` as SeatId] = s.brain));
  const driver = createAiDriver(eng, brains);
  const ids = state.seats.map((s) => s.id);
  const S: Record<string, CreditSeat> = {};
  ids.forEach((id, i) => (S[id] = newSeat(id, spec.seats[i]!.label)));
  const g: CreditGame = {
    seed: spec.seed,
    labels: spec.seats.map((s) => s.label),
    winner: null,
    winnerLabel: null,
    reason: "",
    unfinished: false,
    error: null,
    quarters: 0,
    turns: 0,
    seats: [],
    issues: [],
    defaults: [],
    waterfall: {},
    writeOff: 0,
    p2p: [],
    why: {},
    phases: [],
    baseBp: [],
    ms: 0,
  };
  const p2pByContract: Record<string, number> = {};
  let actions = 0;
  const max = 2_000_000;
  try {
    while (state.status === "playing" && actions < max && state.clock.quarter <= spec.maxQuarters) {
      const before = state;
      const r = driver.step(state);
      if (!r) {
        g.error = `no actor (phase ${state.turn.phase})`;
        break;
      }
      actions += 1;
      const st = r.state;
      if (/^(bourse\/(issueBond|buyBond|sellBond)|banking\/(takeLoan|hmBorrow|marginBorrow|mortgage)|property\/mortgage|bourse\/buyOnMargin)$/.test(r.action.type)) {
        const d = r.decision as { kind?: string; reason?: string } | null;
        const why = d ? `${d.kind}${d.reason && /lever up/.test(d.reason) ? ":lever-up" : d.reason && /emergenc|cash ƒ|negative|shortfall|margin call/i.test(d.reason) ? ":cash-short" : ""}` : "none";
        const k = `${r.action.type}|${why}`;
        g.why[k] = (g.why[k] ?? 0) + 1;
      }
      // Notary loan proposals: read the draft from the action itself.
      let proposedLoan: { proposer: string; borrower: string; principal: number; rateBp: number; term: number; secured: boolean } | null = null;
      if (r.action.type === "contracts/propose") {
        const d = (r.action as unknown as { draft: { clauses: Array<{ action: Record<string, unknown> }>; collateral: unknown[] } }).draft;
        const loan = d.clauses.find((c) => c.action["kind"] === "loan");
        if (loan) {
          const a = loan.action as { lender: string; borrower: string; principalCents: number; rateBp: number; termQuarters: number };
          proposedLoan = { proposer: a.lender, borrower: a.borrower, principal: a.principalCents, rateBp: a.rateBp, term: a.termQuarters, secured: d.collateral.length > 0 };
          const s = S[a.lender];
          if (s) {
            s.p2pProposed[0] += 1;
            s.p2pProposed[1] += a.principalCents;
          }
        }
      }
      for (const e of r.events as Array<Record<string, unknown> & { type: string }>) {
        switch (e.type) {
          case "core/turnStarted":
            g.turns += 1;
            break;
          case "core/journal": {
            const entry = e["entry"] as { reason: string; ref: string | null; postings: Array<{ from: string; to: string; cents: number }> };
            const reason = entry.reason;
            for (const p of entry.postings) {
              for (const [who, inn, out] of [
                [p.to, p.cents, 0],
                [p.from, 0, p.cents],
              ] as Array<[string, number, number]>) {
                const s = S[who];
                if (!s) continue;
                let k = reason;
                if (BOND_REASONS.has(reason)) k = `${reason}|${bondKind(st, entry.ref, who) === "?" ? bondKind(before, entry.ref, who) : bondKind(st, entry.ref, who)}`;
                else if (LOAN_REASONS.has(reason)) {
                  let lk = loanKindOf(st, entry.ref);
                  if (lk === "?") lk = loanKindOf(before, entry.ref);
                  k = `${reason}|${lk}`;
                } else if (reason === "banking:receiverDistribution") {
                  const ref = entry.ref ?? "";
                  k = ref.startsWith("bond:") ? `${reason}|bond` : `${reason}|${loanKindOf(before, ref) === "?" ? loanKindOf(st, ref) : loanKindOf(before, ref)}`;
                }
                addFlow(s.flows, k, inn, out);
              }
            }
            if (reason === "banking:writeOff") for (const p of entry.postings) g.writeOff += p.cents;
            break;
          }
          case "banking/loanOpened": {
            const s = S[e["debtor"] as string];
            if (s) {
              const k = String(e["loan"]);
              const l = (s.loans[k] ??= [0, 0, 0]);
              l[0] += 1;
              l[1] += e["cents"] as number;
              l[2] += (e["rateBp"] as number) * (e["cents"] as number);
            }
            break;
          }
          case "bourse/bondIssued": {
            const issuer = e["issuer"] as string;
            const kind = issuer === "EXCHEQUER" ? "city" : S[issuer] ? "seat" : "corporate";
            g.issues.push({ kind, issuer, units: e["units"] as number, couponBp: e["couponBp"] as number, n: e["quarters"] as number, q: st.clock.quarter });
            const s = S[issuer];
            if (s) {
              s.bondIssues[0] += 1;
              s.bondIssues[1] += e["units"] as number;
              s.bondIssues[2] += (e["couponBp"] as number) * (e["units"] as number);
              s.bondIssues[3] += (e["quarters"] as number) * (e["units"] as number);
              s.bondIssues[4] += e["proceeds"] as number;
            }
            break;
          }
          case "bourse/bondTrade": {
            const s = S[e["seat"] as string];
            if (!s) break;
            const kind = bondKind(st, e["bond"] as string);
            const u = e["units"] as number;
            const cash = e["cash"] as number;
            if (u > 0) {
              const b = (s.bondBuys[kind] ??= [0, 0]);
              b[0] += u;
              b[1] += -cash;
            } else {
              const b = (s.bondSells[kind] ??= [0, 0]);
              b[0] += -u;
              b[1] += cash;
            }
            break;
          }
          case "bourse/bondDefault": {
            const issuer = e["issuer"] as string;
            const kind = issuer === "EXCHEQUER" ? "city" : S[issuer] ? "seat" : "corporate";
            let seatUnits = 0, publicUnits = 0;
            for (const bid of e["bonds"] as string[]) {
              for (const [holder, book] of Object.entries(st.bonds.holdings)) {
                const u = (book as Record<string, number>)[bid] ?? 0;
                if (u <= 0) continue;
                if (S[holder]) seatUnits += u;
                else publicUnits += u;
              }
            }
            g.defaults.push({ kind, issuer, q: st.clock.quarter, claims: e["claims"] as number, seatUnits, publicUnits });
            if (S[issuer]) S[issuer]!.bondDefaults += 1;
            break;
          }
          case "banking/paymentMissed": {
            const s = S[e["debtor"] as string];
            if (s) {
              const k = loanKindOf(st, e["position"] as string);
              s.missed[k] = (s.missed[k] ?? 0) + 1;
            }
            break;
          }
          case "banking/hmRung": {
            const s = S[e["seat"] as string];
            if (s) s.hmMaxRung = Math.max(s.hmMaxRung, e["rung"] as number);
            break;
          }
          case "banking/marginCall": {
            const s = S[e["seat"] as string];
            if (s) s.marginCalls += 1;
            break;
          }
          case "banking/foreclosure": {
            const s = S[e["seat"] as string];
            if (s) s.foreclosures += 1;
            break;
          }
          case "banking/loanCalled": {
            const pos = st.positions[e["position"] as string];
            const s = pos ? S[pos.debtor] : undefined;
            if (s) s.loansCalled += 1;
            break;
          }
          case "banking/distribution": {
            const claim = e["claim"] as string;
            let cls: string;
            if (claim.startsWith("bond:")) {
              const holder = claim.split(":")[2] ?? "";
              cls = `bond→${S[holder] ? "seat" : holder === "ECONOMY" ? "public" : "other"}`;
            } else {
              const lk = loanKindOf(before, claim) === "?" ? loanKindOf(st, claim) : loanKindOf(before, claim);
              const pos = before.positions[claim] ?? st.positions[claim];
              cls = `${lk}→${pos ? (S[pos.creditor] ? "seat" : pos.creditor) : "?"}`;
            }
            const w = (g.waterfall[cls] ??= [0, 0, 0]);
            w[0] += e["claimCents"] as number;
            w[1] += e["paid"] as number;
            w[2] += 1;
            break;
          }
          case "contracts/proposed": {
            if (proposedLoan) {
              const p = proposedLoan;
              g.p2p.push({ proposer: S[p.proposer]?.label ?? p.proposer, borrower: S[p.borrower]?.label ?? p.borrower, principal: p.principal, rateBp: p.rateBp, term: p.term, secured: p.secured, signed: false, q: st.clock.quarter });
              p2pByContract[e["contract"] as string] = g.p2p.length - 1;
            }
            break;
          }
          case "contracts/activated": {
            const i = p2pByContract[e["contract"] as string];
            if (i !== undefined) {
              const rec = g.p2p[i]!;
              rec.signed = true;
              const lender = ids.find((id) => S[id]!.label === rec.proposer);
              const c = (st.modules.contracts as unknown as { contracts: Record<string, { draft: { clauses: Array<{ action: Record<string, unknown> }> } }> }).contracts[e["contract"] as string];
              const loan = c?.draft.clauses.find((x) => x.action["kind"] === "loan")?.action as { lender: string; borrower: string; principalCents: number } | undefined;
              if (loan) {
                const L = S[loan.lender], B = S[loan.borrower];
                if (L) {
                  L.p2pLent[0] += 1;
                  L.p2pLent[1] += loan.principalCents;
                }
                if (B) {
                  B.p2pBorrowed[0] += 1;
                  B.p2pBorrowed[1] += loan.principalCents;
                }
              } else if (lender) {
                S[lender]!.p2pLent[0] += 1;
              }
            }
            break;
          }
          case "contracts/loanPayment": {
            const pos = st.positions[e["position"] as string] ?? before.positions[e["position"] as string];
            const s = pos ? S[pos.creditor] : undefined;
            if (s) {
              s.p2pRepaidToMe += e["paidCents"] as number;
              if (e["missed"]) s.p2pMissedToMe += 1;
            }
            break;
          }
          case "core/seatBankrupt": {
            const s = S[e["seat"] as string];
            if (s) {
              s.bankrupt = true;
              s.bankruptQ = st.clock.quarter;
            }
            break;
          }
          case "core/quarterEnded": {
            const q = e["quarter"] as number;
            g.phases.push(String(st.modules.macro?.phase ?? "?"));
            g.baseBp.push(Number(st.modules.macro?.baseBp ?? 0));
            for (const id of ids) {
              const s = S[id]!;
              if (st.seats.find((x) => x.id === id)?.status !== "active") continue;
              const nw = eng.netWorth(st, id);
              if (NW_MARKS.includes(q)) s.nwAt[String(q)] = nw;
              const rating = String((st.modules.banking as unknown as { credit?: Record<string, { rating?: string }> })?.credit?.[id]?.rating ?? "?");
              s.ratings[rating] = (s.ratings[rating] ?? 0) + 1;
              s.lastRating = rating;
              const debts = seatDebts(st, id, Number(st.modules.macro?.baseBp ?? 400));
              const debt = debts.reduce((a, d) => a + d.owed, 0);
              const gross = nw + debt;
              const l = debt <= 0 ? 0 : gross <= 0 ? 1 : Math.min(1, debt / gross);
              s.levSum += l;
              s.levN += 1;
              s.levPeak = Math.max(s.levPeak, l);
              const mix: Record<string, number> = {};
              for (const d of debts) mix[d.kind] = (mix[d.kind] ?? 0) + d.owed;
              s.debtMixLast = mix;
            }
            break;
          }
        }
      }
      state = st;
    }
    if (state.status === "playing" && !g.error && state.clock.quarter <= spec.maxQuarters) g.error = `action cap ${max} reached at Q${state.clock.quarter}`;
  } catch (err) {
    g.error = err instanceof Error ? err.message.slice(0, 300) : String(err);
  }
  const res = state.result;
  g.unfinished = !g.error && state.status === "playing";
  g.winner = res?.winner ?? null;
  g.winnerLabel = g.winner ? S[g.winner]!.label : null;
  g.reason = res?.reason ?? (g.error ? "error" : "unfinished");
  g.quarters = Math.min(state.clock.quarter, spec.maxQuarters);
  for (const id of ids) {
    const s = S[id]!;
    try {
      s.finalNw = res?.netWorth?.[id] ?? eng.netWorth(state, id);
    } catch {
      s.finalNw = 0;
    }
    const book = state.bonds.holdings[id] ?? {};
    for (const [bid, u] of Object.entries(book)) {
      if (!u) continue;
      const b = state.bonds.issues[bid];
      if (!b) continue;
      const k = `${bondKind(state, bid, id)}:${b.status}`;
      s.bondsEnd[k] = (s.bondsEnd[k] ?? 0) + (u as number);
    }
    g.seats.push(s);
  }
  g.ms = Date.now() - t0;
  return g;
}
