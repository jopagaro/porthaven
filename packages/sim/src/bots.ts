/**
 * Human-like bots for the balance runs (sim-only). They sit in "human" seats, so the
 * engine's own §3.4 auction bidder never bids for them, and they choose from the engine's
 * Docket exactly as a player at the table would.
 *
 * - `passive`: the client test bot (packages/client/test/helpers.ts botAction): declines
 *   every offer, passes every auction, rolls and closes the books. A floor, not a player.
 * - `plain`: a cautious board-game player who has never read the Almanac: buys what it
 *   lands on when it keeps a cash reserve, bids up to the printed price at auction, builds
 *   evenly on a chartered ward when it can afford it, mortgages its worst deed (or sells
 *   shares) only to cover a negative balance, redeems when flush, and never borrows,
 *   trades shares, signs contracts or plays politics.
 */
import { BOARD, type Action, type DocketItem, type Engine, type GameState, type SeatId } from "@lien/engine";
import { charterHolder } from "../../ai/src/engine";
import { actionKey } from "../../ai/src/index";

export const BOT_IDS = ["passive", "plain"] as const;
export type BotId = (typeof BOT_IDS)[number];
export const isBot = (label: string): label is BotId => (BOT_IDS as readonly string[]).includes(label);

/** Actions that answer a pending decision (as the AI controller lists them). */
const ANSWER_TYPES = ["property/buy", "property/decline", "property/bid", "property/pass", "property/sealedBid", "banking/sealedBid", "events/assessorChoice", "events/tenderBid"];

/** The seat that must act next among the bot seats, or null. */
export function botActor(engine: Engine, state: GameState, bots: Partial<Record<SeatId, BotId>>): SeatId | null {
  if (state.status !== "playing") return null;
  if (state.pending.length > 0) {
    const p = state.pending[0]!;
    const answering = p.seats.filter((s) => engine.docket(state, s).some((d) => ANSWER_TYPES.includes(d.action.type)));
    const pool = answering.length ? answering : p.seats;
    return pool.find((s) => bots[s]) ?? null;
  }
  return bots[state.turn.active] ? state.turn.active : null;
}

const cents = (a: Action): number => {
  const v = (a as { cents?: unknown }).cents;
  return typeof v === "number" ? v : 0;
};

function safeAnswer(answers: DocketItem[]): Action | null {
  const safe = answers.find((d) => /decline|pass/.test(d.action.type) || /pass|decline|no bid|reject|abstain/i.test(d.label));
  return (safe ?? [...answers].sort((a, b) => cents(a.action) - cents(b.action))[0])?.action ?? null;
}

function coreMove(docket: DocketItem[]): Action | null {
  return (docket.find((d) => d.action.type === "core/roll") ?? docket.find((d) => d.action.type === "core/endTurn"))?.action ?? null;
}

/** The client test bot. */
function passive(engine: Engine, state: GameState, seat: SeatId, failed: readonly string[]): Action | null {
  const docket = engine.docket(state, seat).filter((d) => !failed.includes(actionKey(d.action)));
  const answers = docket.filter((d) => ANSWER_TYPES.includes(d.action.type));
  if (state.pending.some((p) => p.seats.includes(seat)) && answers.length) return safeAnswer(answers);
  return coreMove(docket) ?? docket[0]?.action ?? null;
}

/** Cash a plain player keeps back when buying or building (ƒ150, or a little more once rents grow). */
function reserveOf(state: GameState, seat: SeatId): number {
  let worst = 0;
  for (const l of state.lots) if (l.owner && l.owner !== seat && l.level > 0) worst = Math.max(worst, l.level);
  return 15000 + worst * 10000;
}

function plain(engine: Engine, state: GameState, seat: SeatId, failed: readonly string[]): Action | null {
  const docket = engine.docket(state, seat).filter((d) => !failed.includes(actionKey(d.action)));
  const cash = state.ledger.cash[seat] ?? 0;
  const reserve = reserveOf(state, seat);
  const pend = state.pending.find((p) => p.seats.includes(seat));
  const answers = docket.filter((d) => ANSWER_TYPES.includes(d.action.type));
  if (pend && answers.length) {
    if (pend.kind === "buyOrDecline") {
      const buy = answers.find((d) => d.action.type === "property/buy");
      const price = Number(pend.data["price"] ?? 0);
      if (buy && cash - price >= reserve) return buy.action;
      return answers.find((d) => d.action.type === "property/decline")?.action ?? safeAnswer(answers);
    }
    if (pend.kind === "englishAuction") {
      const sq = (pend.data["subject"] as { square?: number } | undefined)?.square ?? -1;
      const list = sq >= 0 ? ((BOARD[sq] as { price?: number }).price ?? 0) : 0;
      const bids = answers.filter((d) => d.action.type === "property/bid").sort((a, b) => cents(a.action) - cents(b.action));
      const bid = bids[0];
      if (bid && cents(bid.action) <= list && cash - cents(bid.action) >= reserve) return bid.action;
      return answers.find((d) => d.action.type === "property/pass")?.action ?? safeAnswer(answers);
    }
    if (pend.kind === "sealedAuction") {
      const sq = Number(pend.data["square"] ?? -1);
      const reservePrice = Number(pend.data["reserve"] ?? 0);
      const list = sq >= 0 ? ((BOARD[sq] as { price?: number }).price ?? 0) : 0;
      const offer = Math.floor(Math.min(list * 0.8, cash - reserve) / 100) * 100;
      if (offer >= reservePrice && offer > 0) {
        const a = { type: "property/sealedBid", seat, auction: pend.data["auction"] as string, cents: offer } as Action;
        if (!failed.includes(actionKey(a))) return a;
      }
      return safeAnswer(answers);
    }
    return safeAnswer(answers);
  }
  const mine = state.turn.active === seat && (state.turn.phase === "desk" || state.turn.phase === "resolve");
  if (mine) {
    const of = (t: string) => docket.filter((d) => d.action.type === t);
    const sqOf = (d: DocketItem) => (d.action as { square: number }).square;
    const printed = (sq: number) => ((BOARD[sq] as { price?: number }).price ?? 0);
    if (cash < 0) {
      // Cover the hole: shares first, then the cheapest deed outside a chartered ward, then any deed, then buildings.
      const sell = of("bourse/sell").sort((a, b) => (b.action as { qty: number }).qty - (a.action as { qty: number }).qty)[0];
      if (sell) return sell.action;
      const morts = of("property/mortgage").sort((a, b) => printed(sqOf(a)) - printed(sqOf(b)) || sqOf(a) - sqOf(b));
      const loose = morts.find((d) => {
        const s = BOARD[sqOf(d)]!;
        return s.kind !== "street" || charterHolder(state, s.ward) !== seat;
      });
      if (loose ?? morts[0]) return (loose ?? morts[0])!.action;
      const demo = of("property/demolish")[0];
      if (demo) return demo.action;
    } else {
      // Build evenly (lowest level first) on chartered wards, keeping twice the reserve.
      const builds = of("property/build")
        .filter((d) => cash - (d.cost ?? 0) >= 2 * reserve)
        .sort((a, b) => state.lots[sqOf(a)]!.level - state.lots[sqOf(b)]!.level || (a.cost ?? 0) - (b.cost ?? 0) || sqOf(a) - sqOf(b));
      if (builds[0]) return builds[0].action;
      const redeem = of("property/redeem").filter((d) => cash - (d.cost ?? 0) >= 3 * reserve).sort((a, b) => (a.cost ?? 0) - (b.cost ?? 0))[0];
      if (redeem) return redeem.action;
      const bail = of("events/payBail").find((d) => cash - (d.cost ?? 0) >= reserve);
      if (bail) return bail.action;
    }
  }
  return coreMove(docket) ?? (pend ? safeAnswer(docket) : null) ?? docket.find((d) => /reject/.test(d.action.type))?.action ?? null;
}

export function botAction(id: BotId, engine: Engine, state: GameState, seat: SeatId, failed: readonly string[] = []): Action | null {
  return id === "passive" ? passive(engine, state, seat, failed) : plain(engine, state, seat, failed);
}
