/**
 * The board's model: what the city and its HUD show, read from the engine's view. Everything here is a fact the
 * view states (owners, levels, positions, balances, grades, the clock, active events, quotes); nothing is a rule.
 * Prices come from the engine's board and its Bourse readers.
 */
import { BOARD, WARDS, type GameEvent, type GameState, type SeatId } from "@lien/engine";
import { midPriceCents, refCents } from "@lien/engine/src/modules/bourse/market";
import { wardsOnStrike } from "@lien/engine/src/modules/events/queries";
import type { SeatView } from "../../source/types";
import type { CityEvent, CityModel } from "./city";

/** The rivals' engraved portraits (art/portraits.js) by AI personality. */
const PORTRAIT: Record<string, string> = {
  ashgrove: "baron-ashgrove",
  vell: "mrs-vell",
  corran: "lucky-corran",
  brask: "councillor-brask",
  hollis: "hollis-trust",
  sol: "dmitri-sol",
  marchetti: "widow-marchetti",
};
export const PLAYER_PORTRAIT = "avatar-topper";

export const stateOf = (v: SeatView): GameState => v.state as unknown as GameState;

/** "“Lucky” Corran" → "Corran", "Mrs. Vell" → "Vell". */
export function shortName(name: string): string {
  const w = name.replace(/[“”"']/g, "").trim().split(/\s+/);
  return w[w.length - 1] || name;
}

/** The board's printed facts, square by square (kind, name, list price, deck). */
export const BOARD_FACTS = BOARD.map((s) => ({
  kind: s.kind,
  name: s.name,
  price: "price" in s ? s.price : 0,
  ...(s.kind === "card" ? { deck: s.deck } : {}),
}));

/** The middle street of a ward (1-based id): where its marker stands. */
export function wardSquare(ward: number): number {
  const w = WARDS[ward - 1];
  if (!w) return 1;
  return w.streets[Math.floor((w.streets.length - 1) / 2)]!;
}

/** Losses to buildings this quarter (from events/buildingDamaged): the view keeps no record of them, the board does. */
export interface Damage {
  square: number;
  cause: string;
  from: number;
  to: number;
  owner: string | null;
  insured: boolean;
  quarter: number;
}

const LEVEL = ["Lot", "Terrace", "Tenement", "Block", "Tower"];
export const levelName = (n: number) => LEVEL[n] ?? `level ${n}`;

export function seatIndex(st: GameState, id: string | null | undefined): number {
  return id ? st.seats.findIndex((s) => s.id === id) : -1;
}

/** The events on the map: what the view says is happening now in each ward. */
export function activeEvents(st: GameState, damage: Damage[]): CityEvent[] {
  const out: CityEvent[] = [];
  const add = (type: string, ward: number, sq: number, extra: Record<string, unknown> = {}) =>
    out.push({ id: `${type}-${sq}`, type, sq, ward: ward - 1, ...extra });
  const ev = st.modules.events;
  for (const w of wardsOnStrike(st)) {
    const s = (ev.strikes ?? []).find((x) => x.ward === w);
    add("strike", w, wardSquare(w), { since: s?.startedRound ?? null });
  }
  for (const w of [...new Set(ev.outageWards ?? [])]) add("outage", w, wardSquare(w));
  for (const w of [...new Set(st.modules.banking.harbourmasterWards ?? [])]) add("harbourmaster", w, wardSquare(w));
  for (const w of [...new Set(st.modules.property.blightedWards ?? [])]) if (!out.some((e) => e.ward === w - 1 && e.type === "strike")) add("blight", w, wardSquare(w));
  for (const d of damage) {
    if (d.quarter !== st.clock.quarter) continue;
    const sq = BOARD[d.square];
    if (!sq || sq.kind !== "street") continue;
    const type = d.cause === "riot" ? "riot" : d.cause === "arson" ? "arson" : d.cause === "fire" || d.cause === "explosion" ? "fire" : null;
    if (!type) continue;
    if (out.some((e) => e.id === `${type}-${d.square}`)) continue;
    add(type, sq.ward, d.square, { damage: d });
  }
  return out;
}

/** Quotes for the Bourse door's tape and the quote board: the engine's mid price and the move since the quarter opened. */
export function quotesOf(st: GameState, me: SeatId | null): CityModel["quotes"] {
  const b = st.modules.bourse;
  const held = me ? st.shares.holdings[me] ?? {} : {};
  return (b.order ?? []).map((t) => {
    const c = b.companies[t]!;
    const mid = midPriceCents(st, t);
    const open = refCents({ ...c, refE4: c.quarterOpenE4 });
    return { sym: t, name: c.name, px: mid / 100, chg: open > 0 ? (mid / open - 1) * 100 : 0, own: (held[t] ?? 0) > 0 };
  });
}

export function buildModel(v: SeatView, damage: Damage[], seen: Set<string>): CityModel {
  const st = stateOf(v);
  const credit = st.modules.banking.credit ?? {};
  const seats = st.seats.map((s, k) => {
    const cfg = st.config.seats[k];
    return {
      id: s.id,
      name: s.name,
      short: shortName(s.name),
      ink: s.ink,
      portrait: s.kind === "ai" ? PORTRAIT[cfg?.personality ?? ""] ?? null : PLAYER_PORTRAIT,
      cash: st.ledger.cash[s.id] ?? 0,
      grade: credit[s.id]?.rating ?? "",
      gone: s.status === "bankrupt",
      pos: s.position,
    };
  });
  const lots: CityModel["lots"] = {};
  for (const l of st.lots) {
    const k = seatIndex(st, l.owner);
    lots[l.square] = { own: l.owner === null ? -1 : k >= 0 ? k : seats.length, lv: l.level, mort: l.mortgaged, build: l.underConstruction };
  }
  const blight = new Set(st.modules.property.blightedWards ?? []);
  const gentry = new Set(st.modules.property.gentrifiedWards ?? []);
  const strike = new Set(wardsOnStrike(st));
  const wardCond = WARDS.map((w) => (strike.has(w.id) ? "strike" : blight.has(w.id) ? "blight" : gentry.has(w.id) ? "gentry" : "normal"));
  const events = activeEvents(st, damage).map((e) => ({ ...e, seen: seen.has(e.id) }));
  const unread = v.post?.unread ?? 0;
  return {
    me: Math.max(0, seatIndex(st, v.seat)),
    active: Math.max(0, seatIndex(st, st.turn.active)),
    seats,
    lots,
    quarterOfYear: st.clock.quarterOfYear,
    year: st.clock.year,
    round: st.clock.round,
    rounds: st.clock.roundsPerQuarter,
    baseBp: st.modules.macro.baseBp,
    wardCond,
    events,
    unread,
    quotes: quotesOf(st, v.seat),
  };
}

/** The facts the street view's card states about an event (never what it will cost the player). */
export function eventFacts(st: GameState, me: number, ev: CityEvent, esc: (s: string) => string): { line: string; facts: string[] } {
  const w = WARDS[ev.ward];
  const wn = w ? w.name : "the ward";
  const seatName = (id: string | null) => {
    const k = seatIndex(st, id);
    return k === me ? "you" : k >= 0 ? st.seats[k]!.name : id ? id : "the city";
  };
  const mine = (w?.streets ?? []).filter((s) => st.lots.find((l) => l.square === s)?.owner === st.seats[me]?.id).map((s) => BOARD[s]!.name);
  const yours = mine.length ? `Your deeds here: <b>${mine.map(esc).join(", ")}</b>.` : `You hold no deed in ${esc(wn)}.`;
  let line = "";
  const facts: string[] = [];
  if (ev.type === "strike") {
    line = `The tenants of ${wn} are on strike`;
    facts.push(`<b>The tenants of ${esc(wn)} are on strike.</b>`);
  } else if (ev.type === "outage") {
    line = `The lights are out in ${wn}`;
    facts.push(`<b>A utility outage in ${esc(wn)} this quarter.</b>`);
  } else if (ev.type === "harbourmaster") {
    line = `The Harbourmaster’s men called in ${wn}`;
    facts.push(`<b>The Harbourmaster’s men called in ${esc(wn)} this quarter.</b>`);
  } else if (ev.type === "blight") {
    line = `${wn} is blighted`;
    facts.push(`<b>${esc(wn)} is blighted.</b>`);
  } else {
    const d = ev.damage as Damage | undefined;
    const lot = BOARD[ev.sq]!.name;
    const cause = ev.type === "riot" ? "a riot" : ev.type === "arson" ? "arson" : "fire";
    line = `${lot} was damaged by ${cause}`;
    if (d) {
      facts.push(`<b>${esc(lot)}</b> (${esc(seatName(d.owner))}) was damaged by ${cause}: ${levelName(d.from)} to ${levelName(d.to)}${d.insured ? ", insured" : ", not insured"}.`);
    } else facts.push(`<b>${esc(lot)}</b> was damaged by ${cause}.`);
  }
  facts.push(yours);
  return { line, facts };
}

/** Which Docket lines belong on an event's street card: the engine's own lines for that ward or lot. */
export function linesFor(ev: CityEvent, docket: SeatView["docket"]): SeatView["docket"] {
  const wardId = ev.ward + 1;
  const sq = ev.sq;
  const out = docket.filter((d) => {
    const a = d.action as unknown as Record<string, unknown>;
    if (a.type === "events/concedeStrike" || a.type === "events/hireStrikebreakers") return ev.type === "strike" && a.ward === wardId;
    if (a.type === "events/buyInsurance") {
      if (a.policy === "fire") return a.target === sq && ev.type !== "strike" && ev.type !== "outage";
      if (a.policy === "rentGuarantee") return a.target === wardId && ev.type !== "strike";
      return false;
    }
    if (a.type === "property/build") return a.square === sq && (ev.type === "fire" || ev.type === "arson" || ev.type === "riot");
    return false;
  });
  // the player's own options first, greyed lines after
  return [...out.filter((d) => d.available !== false), ...out.filter((d) => d.available === false)].slice(0, 3);
}

export type { GameEvent };
