/**
 * Edition 3 deal rules (docs/MULTIPLAYER_ECONOMY.md §4 holes 1 and 4).
 *
 * Hole 1, the whole-deal gift tax: every contract keeps a running book of what each party has
 * actually given and received under it — cash at face, deeds at assessed value, shares at the
 * market price, notes at what is owed on them, bonds at face, and a loan at what its rate gives
 * away against the Bank's rate, each valued when the clause is performed. Only what is performed
 * counts: the clauses that run at signing are valued at signing; a deferred or conditional clause
 * (a quarter's payment, an `if`, an on-land clause, a handshake's performance) is added when it
 * runs, and a registered rent share or waiver adds each rent it passes on. Restrictions, votes,
 * gentleman's clauses and options count as nothing (options keep their own deep-in-the-money
 * rule). A party that has received more than it gave by more than 25% of the larger side owes
 * half of the gap to the Exchequer; each time the book changes the tax is brought up to date —
 * charged when it grows, handed back (never more than was paid on that contract) when the other
 * side's later performance closes the gap, so an instalment sale ends up untaxed.
 *
 * Hole 4, fraudulent conveyance: a party that has received less than 75% of what it gave has made
 * a gift. If the giver goes into receivership in the same or the next quarter, the receiver
 * takes the gift back from each favoured party (what it gained, less the gift tax it paid). Gifts
 * are recorded as the book grows (and reduced when it shrinks), dated when they were made.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import type { ModuleContext } from "../../core/module";
import type { GameState, SeatId } from "../../core/types";
import { isListed } from "../../core/tables";
import { mayoralty } from "../../core/edition";
import type { ClauseAction, ContractDraft } from "./dsl";
import { getHost } from "./host";
import { GIFT_BAND_BP, GIFT_TAX_BP, noteValue } from "./validate";
import type { ContractRecord, ContractsState, DealBook } from "./state";

type Rd = Readonly<GameState>;

/** A recorded gift (edition 3): reversible at the giver's receivership in this or the next quarter. */
export interface GiftRecord {
  contract: string;
  from: SeatId;
  to: SeatId;
  cents: Cents;
  quarter: number;
  reversed: boolean;
}

/** Below this share of what it gives, a party has made a gift (§4 hole 4). */
export const CONVEYANCE_BP = 7_500;
/** A loan's subsidy is valued at the Bank's quote to the borrower; with no quote, base + 4%. */
const FALLBACK_LOAN_SPREAD_BP = 400;

export interface Side {
  given: Cents;
  received: Cents;
}

function add(sides: Record<string, Side>, seat: SeatId, given: Cents, received: Cents): void {
  const s = (sides[seat] ??= { given: 0, received: 0 });
  s.given += given;
  s.received += received;
}

function sharePrice(state: Rd, ticker: string): Cents {
  return isListed(state as GameState, ticker) ? getHost().refPrice(state, ticker) : 0;
}

/** What a loan at `rateBp` gives the borrower against the Bank's rate, over its term (an annuity's balance averages about half). */
export function loanSubsidy(state: Rd, a: Extract<ClauseAction, { kind: "loan" }>): Cents {
  const fair = getHost().baseRateBp(state) + FALLBACK_LOAN_SPREAD_BP;
  const gap = fair - a.rateBp;
  if (gap <= 0) return 0;
  const avg = a.schedule === "annuity" ? 0.5 : 1;
  return roundHalfEven((a.principalCents * gap * a.termQuarters * avg) / 40000);
}

/** Add what performing `a` once gives and receives to `sides`. Standing clauses, options and the rest add nothing. */
export function addActionSides(state: Rd, sides: Record<string, Side>, a: ClauseAction): void {
  switch (a.kind) {
    case "pay":
      add(sides, a.from, a.cents, 0);
      add(sides, a.to, 0, a.cents);
      break;
    case "transfer_deed": {
      const v = getHost().assessedValue(state, a.square);
      add(sides, a.from, v, 0);
      add(sides, a.to, 0, v);
      break;
    }
    case "transfer_shares": {
      const v = sharePrice(state, a.ticker) * a.qty;
      const paid = a.priceCents * a.qty;
      add(sides, a.from, v, paid);
      add(sides, a.to, paid, v);
      break;
    }
    case "transfer_note": {
      const v = noteValue(state, a.position);
      add(sides, a.from, v, a.priceCents);
      add(sides, a.to, a.priceCents, v);
      break;
    }
    case "transfer_bonds": {
      const v = (state.bonds.issues[a.bond]?.faceCents ?? 0) * a.units;
      const paid = a.priceCents * a.units;
      add(sides, a.from, v, paid);
      add(sides, a.to, paid, v);
      break;
    }
    case "loan": {
      // The advance and its repayment cancel at the Bank's rate; what a cheap rate gives away is the gift.
      const s = loanSubsidy(state, a);
      add(sides, a.lender, a.principalCents + s, a.principalCents);
      add(sides, a.borrower, a.principalCents, a.principalCents + s);
      break;
    }
    default:
      break;
  }
}

/**
 * Both sides of every party over what the contract performs at signing: the `immediately`
 * clauses of a registered contract (a handshake performs nothing at signing — its clauses become
 * obligations, valued when they are performed).
 */
export function dealSides(state: Rd, d: ContractDraft): Record<string, Side> {
  const sides: Record<string, Side> = {};
  for (const p of d.parties) sides[p] = { given: 0, received: 0 };
  if (!d.registered) return sides;
  for (const c of d.clauses) if (c.trigger.kind === "immediately") addActionSides(state, sides, c.action);
  return sides;
}

/** The gift tax each favoured party owes on `sides` (only parties outside the ±25% band). */
function taxOn(sides: Readonly<Record<string, Side>>): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  for (const p of Object.keys(sides).sort()) {
    const s = sides[p]!;
    const gap = s.received - s.given;
    if (gap <= 0) continue;
    if (gap * 10000 <= Math.max(s.given, s.received) * GIFT_BAND_BP) continue;
    out[p] = roundHalfEven((gap * GIFT_TAX_BP) / 10000);
  }
  return out;
}

/** The gift tax each favoured party owes at signing `d` (only parties outside the ±25% band). */
export function wholeDealTax(state: Rd, d: ContractDraft): Record<string, Cents> {
  if (!mayoralty(state.config)) return {};
  return taxOn(dealSides(state, d));
}

/** Givers below 75% of value: what they gave away, split over the favoured parties by their gain. Keyed "from>to". */
function giftsOn(sides: Readonly<Record<string, Side>>, tax: Readonly<Record<string, Cents>>): Record<string, Cents> {
  const out: Record<string, Cents> = {};
  const gainers = Object.keys(sides)
    .sort()
    .map((p) => ({ p, gain: Math.max(0, sides[p]!.received - sides[p]!.given - (tax[p] ?? 0)) }))
    .filter((x) => x.gain > 0);
  const totalGain = gainers.reduce((a, x) => a + x.gain, 0);
  if (totalGain <= 0) return out;
  for (const g of Object.keys(sides).sort()) {
    const s = sides[g]!;
    if (s.given <= 0 || s.received * 10000 >= s.given * CONVEYANCE_BP) continue;
    const gave = s.given - s.received;
    for (const x of gainers) {
      if (x.p === g) continue;
      const cents = Math.min(x.gain, roundHalfEven((gave * x.gain) / totalGain));
      if (cents > 0) out[`${g}>${x.p}`] = cents;
    }
  }
  return out;
}

function gifts(state: GameState): GiftRecord[] {
  const st = (state.modules as unknown as { contracts: ContractsState & { gifts?: GiftRecord[] } }).contracts;
  return (st.gifts ??= []);
}

/** At signing (edition 3): open the contract's book, before the `immediately` clauses are performed. */
export function openDealBook(state: GameState, c: ContractRecord): void {
  if (!mayoralty(state.config)) return;
  const st = (state.modules as unknown as { contracts: { gifts?: GiftRecord[] } }).contracts;
  if (st.gifts) st.gifts = st.gifts.filter((x) => !x.reversed && x.quarter >= state.clock.quarter - 1);
  const sides: Record<string, Side> = {};
  for (const p of c.draft.parties) sides[p] = { given: 0, received: 0 };
  c.giftBook = { sides, taxPaid: {}, gifted: {} };
}

/**
 * A clause of `c` was performed (edition 3): add it to the contract's book and, unless the
 * signing is still performing its clauses (`settle` false), bring the gift tax and gifts up to date.
 * Contracts signed before the book existed keep the tax they paid at signing and are not booked.
 */
export function bookPerformance(ctx: ModuleContext, c: ContractRecord, clause: string, a: ClauseAction, settle = true): void {
  if (!mayoralty(ctx.state.config) || !c.giftBook) return;
  addActionSides(ctx.state, c.giftBook.sides, a);
  if (settle) settleDealBook(ctx, c, clause);
}

/** Bring the contract's gift tax and recorded gifts up to date with its book (edition 3). */
export function settleDealBook(ctx: ModuleContext, c: ContractRecord, clause: string): void {
  const state = ctx.state;
  const book: DealBook | undefined = c.giftBook;
  if (!mayoralty(state.config) || !book) return;
  const tax = taxOn(book.sides);
  for (const p of Object.keys(book.sides).sort()) {
    const due = tax[p] ?? 0;
    const paid = book.taxPaid[p] ?? 0;
    const s = book.sides[p]!;
    if (due > paid) {
      ctx.transfer(p as SeatId, "EXCHEQUER", due - paid, "contracts:giftTax", { ref: c.id, allowNegative: true });
      ctx.emit({ type: "contracts/giftTax", contract: c.id, clause, payer: p as SeatId, cents: due - paid, marketCents: s.received, priceCents: s.given });
    } else if (due < paid) {
      ctx.transfer("EXCHEQUER", p as SeatId, paid - due, "contracts:giftTaxRefund", { ref: c.id });
      ctx.emit({ type: "contracts/giftTaxRefunded", contract: c.id, clause, payer: p as SeatId, cents: paid - due, marketCents: s.received, priceCents: s.given });
    }
    if (due > 0) book.taxPaid[p] = due;
    else delete book.taxPaid[p];
  }
  const now = giftsOn(book.sides, tax);
  const keys = [...new Set([...Object.keys(book.gifted), ...Object.keys(now)])].sort();
  for (const k of keys) {
    const was = book.gifted[k] ?? 0;
    const is = now[k] ?? 0;
    const [from, to] = k.split(">") as [SeatId, SeatId];
    if (is > was) gifts(state).push({ contract: c.id, from, to, cents: is - was, quarter: state.clock.quarter, reversed: false });
    else if (is < was) {
      // The gift shrank: take it off this contract's unreversed records, latest first.
      let cut = was - is;
      const recs = gifts(state).filter((g) => g.contract === c.id && g.from === from && g.to === to && !g.reversed);
      for (let i = recs.length - 1; i >= 0 && cut > 0; i--) {
        const d = Math.min(cut, recs[i]!.cents);
        recs[i]!.cents -= d;
        cut -= d;
      }
      const st = (state.modules as unknown as { contracts: { gifts?: GiftRecord[] } }).contracts;
      if (st.gifts) st.gifts = st.gifts.filter((g) => g.reversed || g.cents > 0);
    }
    if (is > 0) book.gifted[k] = is;
    else delete book.gifted[k];
  }
}

/** The receiver takes back what `seat` gave away in this or the last quarter (edition 3). */
export function unwindGifts(ctx: ModuleContext, seat: SeatId): void {
  const state = ctx.state;
  if (!mayoralty(state.config)) return;
  const q = state.clock.quarter;
  for (const g of gifts(state)) {
    if (g.reversed || g.from !== seat || g.quarter < q - 1) continue;
    const to = state.seats.find((s) => s.id === g.to);
    if (!to || to.status !== "active") continue;
    g.reversed = true;
    ctx.transfer(g.to, seat, g.cents, "contracts:giftReversed", { ref: g.contract, allowNegative: true });
    ctx.emit({ type: "contracts/giftReversed", contract: g.contract, from: g.to, to: seat, cents: g.cents });
  }
  // Keep the record short: gifts older than the reversal window can never be reversed.
  const st = (state.modules as unknown as { contracts: { gifts?: GiftRecord[] } }).contracts;
  if (st.gifts) st.gifts = st.gifts.filter((x) => !x.reversed && x.quarter >= q - 1);
}
