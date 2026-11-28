/**
 * The seat-scoped digest (NOTARY.md §6.1): the game as the seat the Notary serves
 * may see it. Public facts about everyone (names, status, deeds, reputation,
 * rating, reference prices); the seat's own cash and holdings; contracts only when
 * `visibleTo` the seat. Rivals' cash and holdings are never included.
 *
 * Also the static glossary (board table, units, conventions), which is the same in
 * every room so it can sit in the cached prefix of the request.
 */
import { BOARD, isOwnable, LISTED_COMPANIES, WARDS, type GameState, type SeatId } from "@lien/engine";
import { getHost } from "@lien/engine/src/modules/contracts/host";
import { contractsOf, visibleTo } from "@lien/engine/src/modules/contracts/queries";
import { MAX_CONTRACT_TERM_QUARTERS } from "@lien/engine/src/modules/contracts/validate";

export interface NotaryView {
  /** The authoritative state, server-side. Only the digest below ever leaves the machine. */
  state: Readonly<GameState>;
  /** The seat the Notary is serving (the proposer for a draft, the reader for counsel). */
  seat: SeatId;
}

export interface NotaryDigest {
  you: SeatId;
  quarter: number;
  horizonQuarter: number;
  seats: Array<{ seat: SeatId; name: string; status: "active" | "bankrupt"; reputation: number; rating: string; deeds: number[] }>;
  you_detail: { cashCents: number; holdings: Record<string, number> };
  lots: Array<{ square: number; name: string; owner: string | null; level: number; mortgaged: boolean; assessedCents: number }>;
  listed: Array<{ ticker: string; name: string; pRefCents: number }>;
  yourContracts: Array<{ id: string; title: string; parties: SeatId[]; status: string }>;
}

export function buildDigest(view: NotaryView): NotaryDigest {
  const { state, seat } = view;
  const host = getHost();
  const q = state.clock.quarter;
  const ownedBy = (s: SeatId) => state.lots.filter((l) => l.owner === s).map((l) => l.square);
  const holdings = { ...(state.shares.holdings[seat] ?? {}) };
  for (const k of Object.keys(holdings)) if (!holdings[k]) delete holdings[k];
  const listedTickers = Object.keys(state.shares.outstanding).filter((t) => (state.shares.outstanding[t] ?? 0) > 0).sort();
  const names = new Map(LISTED_COMPANIES.map((c) => [c.ticker, c.name]));
  return {
    you: seat,
    quarter: q,
    horizonQuarter: q + MAX_CONTRACT_TERM_QUARTERS,
    seats: state.seats.map((s) => ({
      seat: s.id,
      name: s.name,
      status: s.status,
      reputation: host.reputation(state, s.id),
      rating: host.rating(state, s.id),
      deeds: ownedBy(s.id),
    })),
    you_detail: { cashCents: state.ledger.cash[seat] ?? 0, holdings },
    lots: state.lots
      .filter((l) => l.owner !== null)
      .map((l) => ({ square: l.square, name: BOARD[l.square]!.name, owner: l.owner, level: l.level, mortgaged: l.mortgaged, assessedCents: host.assessedValue(state, l.square) })),
    listed: listedTickers.map((t) => ({ ticker: t, name: names.get(t) ?? t, pRefCents: host.refPrice(state, t) })),
    yourContracts: contractsOf(state, seat)
      .filter((c) => visibleTo(c, seat))
      .map((c) => ({ id: c.id, title: c.draft.title, parties: [...c.draft.parties], status: c.status })),
  };
}

/** Static: the 40 squares, which are deeds, and the wards. Same in every game. */
export function boardGlossary(): string {
  const lines = BOARD.map((s) => {
    const kind = s.kind === "street" ? `street, ward ${(s as { ward: number }).ward}` : s.kind;
    return `${s.index}\t${s.name}\t${kind}${isOwnable(s) ? "\tdeed" : ""}`;
  });
  const wards = WARDS.map((w) => `ward ${w.id} ${w.name}: squares ${w.streets.join(", ")}`);
  return ["Squares (index, name, kind; 'deed' = can be owned, transferred, rented, pledged):", ...lines, "", "Wards:", ...wards].join("\n");
}

/** Player text is data: JSON-encode it and escape <, > and & so it cannot close a tag (NOTARY.md §6.2). */
export function encodeData(v: unknown): string {
  return JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}
