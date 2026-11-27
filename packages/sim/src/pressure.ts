/**
 * Sim-only rule variants. Nothing here changes the engine's defaults: each variant
 * builds a separate Engine from wrapped copies of the stock modules, and the
 * tournament runner uses it only for the jobs that ask for it.
 *
 * Endgame-pressure options (designer's question 4, "if games drag"). All start in
 * year 3 (quarter 9) and grow with the game's age:
 *
 * - `landTax`: the council's land-tax rate rises by +25 bp a quarter for every year
 *   from year 3 (year 3: +0.25%/quarter, year 6: +1.00%, year 10: +2.00%), on top of
 *   whatever the council votes. Implemented by raising politics.landTaxBp only while
 *   the property module runs the land-tax step, so the engine's own arrears and
 *   insolvency rules handle anyone who cannot pay.
 * - `stipendCut`: the Customs House stipend shrinks by 10 points a year from year 3
 *   (year 3: 90%, year 6: 60%, year 12 on: 0%). Implemented as a claw-back at the
 *   land-tax step of the share of this quarter's stipends that the cut removes
 *   (ledger reason `sim:stipendCut`), capped at the seat's cash.
 * - `credit`: MBP term-loan capacity (40% of unpledged assessed value × rating
 *   factor) is multiplied by 1 − 15% per year from year 3, floor 10% (year 3: 85%,
 *   year 5: 55%, year 8 on: 10%). The Docket only lists loans within the tighter
 *   limit and the bank refuses larger ones.
 * - `all`: the three together.
 * - `rescale`: rounds per quarter and the stipend follow the solvent seat count
 *   (both are otherwise fixed by the starting seat count). `rescaleAll`: both.
 *
 * Trader restriction (question 2): seats listed in `traders` may not acquire deeds
 * or buildings (no buying, bidding, building, proposing or signing contracts, or
 * bidding at foreclosure auctions). They are pure Bourse players.
 */
import { EngineError, MODULES, createEngine, roundsPerQuarter, stipendCents, type Action, type DocketItem, type Engine, type EngineModule, type GameState, type ModuleList, type ModuleName, type QuarterStep, type SeatId } from "@lien/engine";
import { termCapacity } from "../../engine/src/modules/banking/index";

export type PressureId = "none" | "landTax" | "stipendCut" | "credit" | "all" | "rescale" | "rescaleAll";
export const PRESSURE_IDS: readonly PressureId[] = ["none", "landTax", "stipendCut", "credit", "all", "rescale", "rescaleAll"];
/** First quarter of year 3. */
export const PRESSURE_START_YEAR = 3;

export const PRESSURE_TEXT: Record<PressureId, string> = {
  none: "Stock rules (no pressure).",
  landTax: "Land tax +25 bp/quarter per year from year 3 (year 6: +1.00%, year 10: +2.00% a quarter, on top of the council's rate).",
  stipendCut: "Stipend −10 points a year from year 3 (year 6: 60%, 0 from year 12).",
  credit: "MBP term-loan capacity × (1 − 15% per year from year 3), floor 10% (year 5: 55%, year 8 on: 10%).",
  all: "All three together.",
  rescale: "Not age-based: the clock and the stipend follow the *solvent* seat count. At each quarter end rounds per quarter = clamp(round(16 / solvent seats), 2, 8), and the stipend is cut to stipend(solvent seats) (ƒ300 × solvent / 8) by a claw-back. A 2-survivor endgame of a 6-seat game then plays like a 2-seat game (8 rounds, ƒ80 stipend) instead of 3 rounds and ƒ230.",
  rescaleAll: "`rescale` plus `all`.",
};

/** Years of pressure applied in `year` (0 before year 3, 1 in year 3, ...). */
function age(state: Readonly<GameState>): number {
  return Math.max(0, state.clock.year - PRESSURE_START_YEAR + 1);
}

export function landTaxExtraBp(state: Readonly<GameState>): number {
  return 25 * age(state);
}

/** Share of the stipend removed, per mille. */
export function stipendCutPermille(state: Readonly<GameState>): number {
  return Math.min(1000, 100 * age(state));
}

/** Share of MBP term-loan capacity that remains, per mille. */
export function creditPermille(state: Readonly<GameState>): number {
  const a = age(state);
  return a === 0 ? 1000 : Math.max(100, 1000 - 150 * a);
}

/** The tighter MBP limit: gross capacity × factor − existing MBP debt. */
export function tightCapacity(state: Readonly<GameState>, seat: SeatId, pledge: readonly number[]): number {
  const cap = termCapacity(state, seat, pledge);
  const gross = cap.capacity + cap.existing;
  return Math.max(0, Math.floor((gross * creditPermille(state)) / 1000) - cap.existing);
}

type AnyModule = EngineModule<ModuleName>;

function wrapProperty(m: AnyModule, landTax: boolean, stipendCut: boolean, rescale: boolean): AnyModule {
  const orig = m.onQuarterEnd;
  return {
    ...m,
    onQuarterEnd(state, step: QuarterStep, ctx) {
      if (step === "gazette" && rescale) {
        orig?.call(m, state, step, ctx);
        const active = state.seats.filter((x) => x.status === "active").length;
        if (active >= 2) state.clock.roundsPerQuarter = roundsPerQuarter(active);
        return;
      }
      if (step !== "landTax") return orig?.call(m, state, step, ctx);
      const pol = (state.modules as unknown as Record<string, unknown>)["politics"] as { landTaxBp?: number } | undefined;
      const extra = landTax ? landTaxExtraBp(state) : 0;
      if (extra > 0 && pol && typeof pol.landTaxBp === "number") {
        const was = pol.landTaxBp;
        pol.landTaxBp = was + extra;
        try {
          orig?.call(m, state, step, ctx);
        } finally {
          pol.landTaxBp = was;
        }
      } else orig?.call(m, state, step, ctx);
      if (stipendCut || rescale) {
        const active = state.seats.filter((x) => x.status === "active").length;
        const full = stipendCents(state.config.seats.length);
        // Keep the smaller of the age cut and the solvent-count stipend.
        const keepAge = stipendCut ? 1000 - stipendCutPermille(state) : 1000;
        const keepScale = rescale ? Math.floor((stipendCents(Math.max(2, active)) * 1000) / full) : 1000;
        const cut = 1000 - Math.min(keepAge, keepScale);
        if (cut > 0)
          for (const s of state.seats) {
            if (s.status !== "active") continue;
            const got = state.ledger.entityFlows[s.id]?.["core:stipend"]?.in ?? 0;
            const cash = state.ledger.cash[s.id] ?? 0;
            const due = Math.min(Math.max(0, cash), Math.floor((got * cut) / 1000));
            if (due > 0) ctx.transfer(s.id, "EXCHEQUER", due, "sim:stipendCut");
          }
      }
    },
  } as AnyModule;
}

function clampLoans(state: Readonly<GameState>, seat: SeatId, items: DocketItem[]): DocketItem[] {
  const loans = items.filter((d) => d.action.type === "banking/takeLoan" && d.available !== false);
  if (!loans.length) return items;
  const first = loans[0]!.action as Extract<Action, { type: "banking/takeLoan" }>;
  const allowed = Math.floor(tightCapacity(state, seat, first.pledge ?? []) / 1000) * 1000;
  const out = items.filter((d) => d.action.type !== "banking/takeLoan" || d.available === false || (d.action as { cents: number }).cents <= allowed);
  if (allowed >= 10_000 && !out.some((d) => d.action.type === "banking/takeLoan" && d.available !== false)) {
    out.push({ ...loans[0]!, action: { ...first, cents: allowed } as Action, label: `Borrow from MBP (tightened limit)` });
  }
  return out;
}

function wrapBanking(m: AnyModule): AnyModule {
  const origHandle = m.handle;
  const origAvail = m.availableActions;
  const origLines = m.docketLines;
  return {
    ...m,
    handle(state, action, ctx) {
      const a = action as Action;
      if (a.type === "banking/takeLoan") {
        const allowed = tightCapacity(state, a.seat, a.pledge ?? []);
        if (a.cents > allowed) ctx.fail("BANKING_OVER_LIMIT", `tightened credit limit is ${allowed}`);
      }
      return origHandle.call(m, state, action, ctx);
    },
    ...(origAvail ? { availableActions: (state: Readonly<GameState>, seat: SeatId) => clampLoans(state, seat, origAvail.call(m, state, seat)) } : {}),
    ...(origLines ? { docketLines: (state: Readonly<GameState>, seat: SeatId) => clampLoans(state, seat, origLines.call(m, state, seat)) } : {}),
  } as AnyModule;
}

export function pressureModules(id: PressureId): ModuleList {
  if (id === "none") return MODULES;
  const all = id === "all" || id === "rescaleAll";
  const landTax = id === "landTax" || all;
  const stipend = id === "stipendCut" || all;
  const credit = id === "credit" || all;
  const rescale = id === "rescale" || id === "rescaleAll";
  return MODULES.map((m) => {
    if (m.name === "property" && (landTax || stipend || rescale)) return wrapProperty(m, landTax, stipend, rescale);
    if (m.name === "banking" && credit) return wrapBanking(m);
    return m;
  });
}

const cache = new Map<PressureId, Engine>();
export function pressureEngine(id: PressureId): Engine {
  let e = cache.get(id);
  if (!e) {
    e = createEngine(pressureModules(id));
    cache.set(id, e);
  }
  return e;
}

// ------------------------------------------------------------------ Pure Bourse traders

/** Actions a pure trader may not take: anything that would give it a deed or a building. */
export function traderBanned(a: Action): boolean {
  switch (a.type) {
    case "property/buy":
    case "property/build":
    case "contracts/propose":
    case "contracts/sign":
      return true;
    case "property/bid":
      return true;
    case "property/sealedBid":
      return (a as { cents: number }).cents > 0;
    case "banking/sealedBid":
      return Object.values((a as { bids: Record<string, number> }).bids ?? {}).some((c) => c > 0);
    default:
      return false;
  }
}

/** An Engine view in which the listed seats never see or may apply deed-acquiring actions. */
export function restrictedEngine(base: Engine, traders: readonly SeatId[]): Engine {
  if (!traders.length) return base;
  const isTrader = (seat: SeatId) => traders.includes(seat);
  const seatOf = (a: Action) => (a as { seat?: SeatId }).seat;
  return {
    ...base,
    docket: (state, seat) => (isTrader(seat) ? base.docket(state, seat).filter((d) => !traderBanned(d.action)) : base.docket(state, seat)),
    fullDocket: (state, seat) => (isTrader(seat) ? base.fullDocket(state, seat).filter((d) => !traderBanned(d.action)) : base.fullDocket(state, seat)),
    legalActions: (state, seat) => (isTrader(seat) ? base.legalActions(state, seat).filter((a) => !traderBanned(a)) : base.legalActions(state, seat)),
    apply: (state, action, opts) => {
      const s = seatOf(action);
      if (s && isTrader(s) && traderBanned(action)) throw new EngineError("ILLEGAL_ACTION", "pure traders do not acquire deeds");
      return base.apply(state, action, opts);
    },
  };
}
