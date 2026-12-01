/**
 * The quarter's edition of the Porthaven Gazette, as facts: built from the engine's events of the quarter that
 * just closed (and the state the close left), never from a rule of the client's own.
 *
 * Everything here is something that happened or a figure the engine printed: the base rate it set and the minutes
 * it published, the land values it reported, the companies' reported earnings, dividends and new prices, the
 * Council's votes, the city's headlines, the government land sale and its results, bankruptcies, and the player's
 * own postings at the close. There are no forecasts, rankings or advice (the designer's information rule).
 */
import { BOARD, WARDS, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { describeMotion } from "@lien/engine/src/modules/politics/docket";
import { mayoralty } from "@lien/engine/src/core/edition";

type Ev = { type: string; [k: string]: unknown };
const asEv = (e: GameEvent) => e as unknown as Ev;

export interface EditionWard {
  ward: number;
  name: string;
  lviMillis: number;
  deltaBp: number;
  blighted: boolean;
  gentrified: boolean;
}
export interface EditionPermit {
  square: number;
  name: string;
  owner: string | null;
  /** The level begun or finished. */
  level: number;
  /** The build cost the engine charged, when the work began this quarter. */
  cost: number | null;
  done: boolean;
}
export interface EditionVote {
  title: string;
  sponsor: string | null;
  yes: number;
  no: number;
  abstain: number;
  passed: boolean;
  vetoed: boolean;
}
export interface EditionMover {
  ticker: string;
  name: string;
  refCents: number;
  changeBp: number;
  earnings: number | null;
  /** Earnings per share in cents, as the engine reported it (may carry fractions of a cent). */
  eps: number | null;
  dps: number | null;
  held: number;
}
export interface EditionSale {
  square: number;
  name: string;
  holder: string;
  reserve: number;
  /** null: still open when the edition went to press. */
  result: { buyer: string; price: number } | "unsold" | null;
}
export interface EditionBankruptcy {
  seat: SeatId;
  name: string;
  writtenOff: number | null;
  mine: boolean;
}
/** Rules edition 3: the quarter's mood ledger, the telephone calls the Gazette exposed, and the Mayor's election. */
export interface EditionCity {
  /** Each change to public mood this quarter, in the engine's words ("The city's temper −3"). */
  mood: Array<{ label: string; delta: number }>;
  /** Public mood after the close, or null when it did not move. */
  moodTo: number | null;
  /** The exposures the Gazette printed, naming the caller. */
  exposures: string[];
  /** The Mayor's election at this close, or null. */
  election: { line: string; tally: string; elected: boolean } | null;
}
export interface SlipLine {
  label: string;
  sub: string;
  cents: number;
}
export interface Edition {
  /** The quarter that closed (absolute) and its date. */
  quarter: number;
  quarterOfYear: number;
  year: number;
  headline: string;
  deck: string;
  rate: { fromBp: number; toBp: number } | null;
  minutes: string | null;
  wards: EditionWard[];
  permits: EditionPermit[];
  votes: EditionVote[];
  movers: EditionMover[];
  news: string[];
  sales: EditionSale[];
  bankruptcies: EditionBankruptcy[];
  /** City-wide sums the engine kept for the quarter, by journal reason (events/gazetteEdition.flows). */
  flows: Record<string, number>;
  /** Rules edition 3 only (absent in older editions). */
  city?: EditionCity;
  slip: {
    lines: SlipLine[];
    before: number;
    carried: number;
    grade: string;
    gradeFrom: string | null;
  } | null;
}

export const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII", "XIV", "XV", "XVI", "XVII", "XVIII", "XIX", "XX"];
export const roman = (n: number) => ROMAN[n - 1] ?? String(n);
export const LEVELS = ["Lot", "Terrace", "Tenement", "Block", "Tower"];
export const pct = (bp: number) => (bp / 100).toFixed(2) + "%";
export const SEASON = ["spring", "summer", "autumn", "winter"];

/** Plain words for the journal reasons the close posts (others are spelled out from their name). */
const REASON: Record<string, string> = {
  "property:mortgageInterest": "Mortgage interest",
  "property:landTax": "Land tax",
  "property:utilityRoyalty": "Utility royalty",
  "property:rent": "Rent",
  "property:landSale": "Government land sale",
  "property:auction": "Auction",
  "property:auctionEscrow": "Sealed bid lodged",
  "property:auctionEscrowRelease": "Sealed bid returned",
  "banking:debtService": "Loan instalment",
  "banking:repayment": "Loan repayment",
  "banking:harbourmasterRollover": "Harbourmaster interest",
  "banking:harbourmasterRepayment": "Harbourmaster repayment",
  "bourse:dividend": "Dividend",
  "bourse:coupon": "Bond coupon",
  "bourse:bondRedemption": "Bond redeemed",
  "bourse:marginInterest": "Margin interest",
  "bourse:shortDividend": "Dividend owed on a short",
  "bourse:shortFee": "Stock-borrow fee",
  "contracts:loanPayment": "Loan payment",
  "contracts:pay": "Contract payment",
  "contracts:rentShare": "Rent share",
  "events:tenderPayment": "Public-works instalment",
  "events:clericalRepayment": "Clerical repayment",
  "events:premium": "Insurance premium",
  "events:claim": "Insurance claim",
  "politics:utilityUpkeep": "Utility upkeep",
  "politics:tenderFee": "Franchise fee",
  "politics:filingFee": "Motion filing fee",
  "core:stipend": "Customs House stipend",
};
export function reasonLabel(reason: string): string {
  if (REASON[reason]) return REASON[reason]!;
  const w = reason.split(":").pop() ?? reason;
  const s = w.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const wardName = (w: number) => WARDS[w - 1]?.name ?? `Ward ${w}`;
const sqName = (sq: number) => BOARD[sq]?.name ?? `Square ${sq}`;

export function seatName(st: GameState, me: SeatId | null, id: unknown): string {
  if (id === me && me) return "You";
  const s = st.seats.find((x) => x.id === id);
  if (s) return s.name;
  if (id === "EXCHEQUER") return "the City";
  if (id === "MBP") return "the Merchant Bank";
  return id === null || id === undefined ? "the City" : String(id);
}

/** The player's cash change from one journal entry (0 when the player is not a party). */
export function myDelta(e: GameEvent, me: SeatId | null): number {
  if (!me || e.type !== "core/journal") return 0;
  const entry = (asEv(e).entry ?? {}) as { postings?: Array<{ from: string; to: string; cents: number }> };
  let d = 0;
  for (const p of entry.postings ?? []) {
    if (p.to === me) d += p.cents;
    if (p.from === me) d -= p.cents;
  }
  return d;
}

/** Index of the first event of the close (the first core/quarterStep of `quarter`), or -1. */
export function closeStart(events: GameEvent[], quarter: number): number {
  return events.findIndex((e) => e.type === "core/quarterStep" && asEv(e).quarter === quarter);
}

export interface EditionInput {
  /** The quarter's events in order, up to and including core/quarterEnded. */
  events: GameEvent[];
  /** The state after the close (the batch's view). Names, companies, ratings and holdings are read from it. */
  after: GameState;
  me: SeatId | null;
  /** The player's cash when the close began (the clerk's slip starts from it); null if unknown. */
  cashBefore: number | null;
}

export function buildEdition({ events, after, me, cashBefore }: EditionInput): Edition {
  const endIdx = events.findIndex((e) => e.type === "core/quarterEnded");
  const end = endIdx >= 0 ? asEv(events[endIdx]!) : null;
  const quarter = end ? Number(end.quarter) : after.clock.quarter;
  const evs = (endIdx >= 0 ? events.slice(0, endIdx + 1) : events).map(asEv);
  const start = Math.max(0, closeStart(events, quarter));
  const close = evs.slice(start);
  const name = (id: unknown) => seatName(after, me, id);

  // the Exchequer
  const rateEv = close.find((e) => e.type === "macro/baseRateSet" && e.cause === "exchequer");
  const rate = rateEv ? { fromBp: Number(rateEv.fromBp), toBp: Number(rateEv.toBp) } : null;
  const minutesEv = [...close].reverse().find((e) => e.type === "macro/minutes");
  const minutes = minutesEv ? String(minutesEv.text) : null;

  // land values
  const wards: EditionWard[] = close
    .filter((e) => e.type === "property/wardIndices")
    .map((e) => ({
      ward: Number(e.ward),
      name: wardName(Number(e.ward)),
      lviMillis: Number(e.lviMillis),
      deltaBp: Number(e.deltaBp),
      blighted: !!e.blighted,
      gentrified: !!e.gentrified,
    }));

  // construction: what began this quarter and what was finished
  const permits = new Map<number, EditionPermit>();
  for (const e of evs) {
    if (e.type === "property/constructionStarted") {
      const sq = Number(e.square);
      permits.set(sq, { square: sq, name: sqName(sq), owner: (e.owner as string) ?? null, level: Number(e.level), cost: Number(e.cost), done: false });
    } else if (e.type === "property/constructionCompleted") {
      const sq = Number(e.square);
      const p = permits.get(sq);
      permits.set(sq, { square: sq, name: sqName(sq), owner: (e.owner as string) ?? p?.owner ?? null, level: Number(e.level), cost: p?.cost ?? null, done: true });
    }
  }

  // the Council
  const votes: EditionVote[] = evs
    .filter((e) => e.type === "politics/vote")
    .map((e) => {
      const r = e.result as { spec: never; sponsor: string | null; yes: number; no: number; abstain: number; passed: boolean; vetoed: boolean };
      let title = "A motion";
      try {
        title = describeMotion(after, r.spec);
      } catch {
        /* an unknown motion keeps the plain title */
      }
      return { title, sponsor: r.sponsor ? name(r.sponsor) : null, yes: r.yes, no: r.no, abstain: r.abstain, passed: r.passed && !r.vetoed, vetoed: r.vetoed };
    });

  // the Bourse
  const companies = after.modules.bourse?.companies ?? {};
  const held = me ? after.shares.holdings[me] ?? {} : {};
  const movers: EditionMover[] = [];
  for (const e of close) {
    if (e.type !== "bourse/priceUpdate") continue;
    const t = String(e.ticker);
    const earn = close.find((x) => x.type === "bourse/earnings" && x.ticker === t);
    const div = close.find((x) => x.type === "bourse/dividend" && x.ticker === t);
    movers.push({
      ticker: t,
      name: (companies as Record<string, { name?: string }>)[t]?.name ?? t,
      refCents: Number(e.refCents),
      changeBp: Number(e.changeBp),
      earnings: earn ? Number(earn.earnings) : null,
      eps: earn ? Number(earn.eps) : null,
      dps: div ? Number(div.dps) : null,
      held: held[t] ?? 0,
    });
  }

  // the government land sale: offered at the close, settled by the sealed bids
  const sales: EditionSale[] = [];
  for (const e of close) {
    if (e.type !== "property/landSaleOffered") continue;
    const sq = Number(e.square);
    const after_ = close.slice(close.indexOf(e));
    const won = after_.find((x) => x.type === "property/auctionWon" && (x.subject as { square?: number })?.square === sq);
    const unsold = after_.find((x) => x.type === "property/auctionUnsold" && (x.subject as { square?: number })?.square === sq);
    sales.push({
      square: sq,
      name: sqName(sq),
      holder: e.holder === "MBP" ? "the Merchant Bank" : "the City",
      reserve: Number(e.reserve),
      result: won ? { buyer: name(won.seat), price: Number(won.price) } : unsold ? "unsold" : null,
    });
  }

  // bankruptcies this quarter
  const bankruptcies: EditionBankruptcy[] = evs
    .filter((e) => e.type === "core/seatBankrupt")
    .map((e) => {
      const b = evs.find((x) => x.type === "banking/bankrupt" && x.seat === e.seat);
      return { seat: e.seat as SeatId, name: seatName(after, null, e.seat), writtenOff: b ? Number(b.writtenOff) : null, mine: e.seat === me };
    });

  // the city's headlines, as the Gazette printed them, and the Council's elections
  const ed = [...close].reverse().find((e) => e.type === "events/gazetteEdition");
  const edition = (ed?.edition ?? null) as { headlines?: string[]; flows?: Record<string, number> } | null;
  const news: string[] = [...(edition?.headlines ?? [])];
  const ed3 = mayoralty(after.config);
  const city = ed3 ? cityOf(evs, after, me) : undefined;
  if (city) news.unshift(...city.exposures, ...(city.election ? [city.election.line] : []));
  for (const e of evs) {
    if (e.type === "politics/mayorElected" && ed3) continue; // edition 3: the election's own line says who sits
    if (e.type === "politics/mayorElected") {
      const c = (after.modules.politics?.councillors ?? []).find((x: { id: string }) => x.id === e.councillor) as { name?: string } | undefined;
      news.push(`${c?.name ?? "A councillor"} is elected Mayor of Porthaven.`);
    } else if (e.type === "events/strikeEnded") news.push(`The strike in ${wardName(Number(e.ward))} is over.`);
  }
  const flows = { ...(edition?.flows ?? {}) };

  // the clerk's slip: the player's own postings at the close
  let slip: Edition["slip"] = null;
  if (me && after.seats.some((s) => s.id === me)) {
    const lines: SlipLine[] = [];
    for (const e of close) {
      if (e.type !== "core/journal") continue;
      const d = myDelta(e as unknown as GameEvent, me);
      if (!d) continue;
      const entry = e.entry as { reason: string; ref: string | null };
      const ref = entry.ref !== null && entry.ref !== undefined && /^\d+$/.test(String(entry.ref)) ? sqName(Number(entry.ref)) : "";
      lines.push({ label: reasonLabel(entry.reason), sub: ref, cents: d });
    }
    const sum = lines.reduce((a, l) => a + l.cents, 0);
    const credit = (after.modules.banking?.credit ?? {}) as Record<string, { rating?: string }>;
    const change = [...close].reverse().find((e) => e.type === "banking/ratingChanged" && e.entity === me);
    const before = cashBefore ?? (after.ledger.cash[me] ?? 0) - sum;
    slip = {
      lines,
      before,
      carried: before + sum,
      grade: credit[me]?.rating ?? "",
      gradeFrom: change && change.from !== change.to ? String(change.from) : null,
    };
  }

  const qoy = ((quarter - 1) % 4) + 1;
  const year = Math.floor((quarter - 1) / 4) + 1;
  const { headline, deck } = headlines({ rate, votes, bankruptcies, news, permits: [...permits.values()], sales, me, ...(city ? { city } : {}) });
  return {
    quarter,
    quarterOfYear: qoy,
    year,
    headline,
    deck,
    rate,
    minutes,
    wards,
    permits: [...permits.values()],
    votes,
    movers,
    news,
    sales,
    bankruptcies,
    flows,
    slip,
    ...(city ? { city } : {}),
  };
}

const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/** Edition 3's city facts from the quarter's events: mood lines, exposures, the Mayor's election. */
export function cityOf(evs: Ev[], after: GameState, me: SeatId | null): EditionCity {
  const name = (id: unknown) => seatName(after, me, id);
  const mood: EditionCity["mood"] = [];
  let moodTo: number | null = null;
  for (const e of evs) {
    if (e.type !== "politics/moodChanged") continue;
    mood.push({ label: capital(String(e.reason ?? "the city")), delta: Number(e.delta) });
    moodTo = Number(e.mood);
  }
  const exposures: string[] = [];
  for (const e of evs) {
    if (e.type !== "politics/darkExposed") continue;
    const who = e.seat === me && me ? "you" : name(e.seat);
    const t = e.target === null || e.target === undefined ? null : Number(e.target);
    const what =
      e.tool === "strike"
        ? `the Mission was paid to stir the ${t ? wardName(t) : "ward's"} tenants`
        : e.tool === "arson"
          ? `H. was hired for the fire at ${t !== null ? sqName(t) : "a rival's street"}`
          : "the Chief of Police was paid off";
    exposures.push(`The Gazette names ${who}: ${what}.${e.motion ? " An Investigation is tabled." : ""}`);
  }
  let election: EditionCity["election"] = null;
  const ev = [...evs].reverse().find((e) => e.type === "politics/mayorElection" && (e.election as { kind?: string })?.kind !== "acclamation");
  if (ev) {
    const r = ev.election as { kind: string; winner: string | null; councilCandidate: string | null; votes: Record<string, number>; councilVotes: number; need: number; ballot: Record<string, string> };
    const seats = Object.keys(r.ballot ?? {}).length || 13;
    const cc = (after.modules.politics?.councillors ?? []).find((x: { id: string }) => x.id === r.councilCandidate) as { name?: string } | undefined;
    const council = cc?.name ? `the Council’s candidate, ${cc.name}` : "the Council’s candidate";
    const tally = [...Object.entries(r.votes ?? {}).map(([s, n]) => `${name(s)} ${n}`), `${cc?.name ? `${cc.name} (the Council’s candidate)` : "the Council’s candidate"} ${r.councilVotes}`].join(", ");
    const kind = r.kind === "snap" ? " after the Motion of No Confidence" : r.kind === "vacancy" ? " to the vacant chair" : "";
    const line = r.winner
      ? `Election of a Mayor${kind}: ${name(r.winner)} ${r.winner === me ? "are" : "is"} elected, ${r.votes[r.winner] ?? 0} votes of ${seats}.`
      : `Election of a Mayor${kind}: no candidate has ${r.need} votes of ${seats}; the chair goes to ${council}.`;
    election = { line, tally: `The vote: ${tally}.`, elected: !!r.winner };
  }
  return { mood, moodTo, exposures, election };
}


/** The front page's headline and deck: the quarter's largest facts, in a fixed order of precedence. */
function headlines(o: {
  rate: Edition["rate"];
  votes: EditionVote[];
  bankruptcies: EditionBankruptcy[];
  news: string[];
  permits: EditionPermit[];
  sales: EditionSale[];
  me: SeatId | null;
  city?: EditionCity;
}): { headline: string; deck: string } {
  const facts: string[] = [];
  const rateLine = o.rate
    ? o.rate.toBp < o.rate.fromBp
      ? `Rate Cut to ${pct(o.rate.toBp)}`
      : o.rate.toBp > o.rate.fromBp
        ? `Rate Raised to ${pct(o.rate.toBp)}`
        : `Rate Held at ${pct(o.rate.toBp)}`
    : null;
  const bust = o.bankruptcies[0];
  const disaster = o.news.find((n) => /!$/.test(n.trim()));
  const carried = o.votes.find((v) => v.passed);
  let headline = "";
  const exposed = o.city?.exposures[0] ?? null;
  if (bust) headline = bust.mine ? "Bankrupt: Your Estate Goes to the Receiver" : `${bust.name} Goes to the Receiver`;
  else if (disaster) headline = disaster.replace(/!$/, "").replace(/\.$/, "");
  else if (exposed) headline = exposed.replace(/:.*$/, "").replace(/\bnames\b/, "Names").replace(/\byou\b/, "You");
  else if (o.city?.election) headline = "The Council Elects a Mayor";
  else if (rateLine && o.rate && o.rate.toBp !== o.rate.fromBp) headline = rateLine;
  else if (carried) headline = `The Council Carries ${carried.title}`;
  else if (rateLine) headline = `${rateLine}; the Quarter Closes`;
  else headline = "The Quarter Closes";
  if (rateLine && !headline.startsWith(rateLine)) facts.push(rateLine.replace(/^Rate/, "the base rate is").replace(/Cut to|Raised to|Held at/, (m) => m.toLowerCase()));
  if (o.city?.election) facts.push(o.city.election.line.replace(/^Election of a Mayor[^:]*: /, "").replace(/\.$/, ""));
  if (o.permits.length) facts.push(`${o.permits.length} building ${o.permits.length === 1 ? "permit" : "permits"} on the Ring`);
  const carriedN = o.votes.filter((v) => v.passed).length;
  if (o.votes.length) facts.push(`the Council carries ${carriedN} of ${o.votes.length} ${o.votes.length === 1 ? "motion" : "motions"}`);
  if (o.sales.length) facts.push(`${o.sales.length} ${o.sales.length === 1 ? "deed" : "deeds"} offered at the government land sale`);
  if (o.bankruptcies.length > 1) facts.push(`${o.bankruptcies.length} magnates bankrupt`);
  const deck = facts.length ? facts.slice(0, 3).join("; ").replace(/^./, (c) => c.toUpperCase()) : "The bills fall due, the Council sits and the Gazette prints.";
  return { headline, deck };
}
