/**
 * The politics section of the Docket: every candidate action with a label, a
 * cost/effect line, and (when unavailable) the reason. availableActions() lists only
 * the available ones; politicsDocket() also returns the unavailable ones for the UI.
 */
import { WARDS, square, type UtilityId, type WardId } from "../../core/board";
import type { DocketItem } from "../../core/module";
import { greyByTurn } from "../../core/turnRules";
import type { Action, GameState, SeatId } from "../../core/types";
import { formatFlorins, type Cents } from "../../math/money";
import type { PoliticsPlayerAction } from "./actions";
import { councillorViews, disposition, mayorOf, pPass, stanceOf } from "./council";
import { mayoralty } from "../../core/edition";
import { CLUB_POINTS, ENDORSEMENT_POINTS, PROJECTS } from "./constants";
import { filingFee, operatorChair, specProblem } from "./motions";
import { DEFER_OUTAGE_CHANCE, LOCKOUT_STRIKE_CHANCE, DARK_COST, DARK_EXPOSURE, DARK_SCANDAL, EMPLOYER_WARD, FILING_FEE, OPERATOR_UTILITY, PROJECTS as PROJECT_INFO, SCANDAL_VISIBLE, SETTLE_COST, UNDERWRITE_FEE_BP } from "./constants";
import { chairedLevers } from "./levers";
import { isWardOnStrike } from "../events/queries";
import { wardCharterHolder } from "./mayoralty";
import { inGaol, playerActionProblem } from "./validate";
import type { InfrastructureProject, MotionSpec } from "./state";
import { latestTariffBp, payingHolder, upkeepCents, utilityInfo } from "./utilities";
import { franchiseHolder, polR, seatActive, UTILITY_IDS, type RO } from "./util";


export interface PoliticsDocketItem extends DocketItem {
  available: boolean;
  /** Why the action is unavailable (when available is false). */
  reason: string | null;
}

type S = Readonly<GameState>;
const GROUP = "Politics";

export function describeMotion(state: S, spec: RO<MotionSpec>): string {
  const wardName = (w: number) => WARDS[w - 1]?.name ?? `ward ${w}`;
  const u = (id: UtilityId) => utilityInfo(id).name;
  switch (spec.kind) {
    case "zoningVariance":
      return `Zoning Variance: ${wardName(spec.ward)}`;
    case "landTax":
      return `Land Tax to ${(spec.rateBp / 100).toFixed(2)}% per quarter`;
    case "rateCase":
      return `Rate case: ${u(spec.utility)} ${spec.changeBp > 0 ? "+" : ""}${(spec.changeBp / 100).toFixed(1)}%`;
    case "inflationAward":
      return `Inflation award: ${u(spec.utility)} +2.5%`;
    case "rateCut":
      return `Rate cut: ${u(spec.utility)} −${(spec.cutBp / 100).toFixed(1)}%`;
    case "rateFreeze":
      return `Rate freeze: ${u(spec.utility)} (4 quarters)`;
    case "windfallLevy":
      return `Windfall levy: ${u(spec.utility)} ${(spec.levyBp / 100).toFixed(0)}% (4 quarters)`;
    case "franchiseExtension":
      return `Franchise extension: ${u(spec.utility)} (usage +20%)`;
    case "municipalisation":
      return `Municipalisation of ${u(spec.utility)} at ${(spec.priceBp / 100).toFixed(0)}% of fair value (9 of 13)`;
    case "infrastructure":
      return `Infrastructure Bill: ${PROJECTS[spec.project].name}${spec.ward ? ` (${wardName(spec.ward)})` : ""}`;
    case "rentControl":
      return `Rent Control: ${wardName(spec.ward)}`;
    case "compulsoryPurchase":
      return `Compulsory Purchase: ${square(spec.square).name}`;
    case "franchiseRenewal":
      return `Franchise renewal: ${u(spec.utility)}`;
    case "franchiseRevocation":
      return `Franchise revocation: ${u(spec.utility)}`;
    case "investigation":
      return `${spec.stage === 1 ? "Investigation" : "Investigation (second vote)"} of ${state.seats.find((s) => s.id === spec.target)?.name ?? spec.target}`;
    case "policeBudget":
      return `Police Budget ${spec.direction > 0 ? "↑" : "↓"}`;
    case "capitalGains":
      return "Capital Gains Bill (15%)";
    case "censure":
      return `Censure of ${polR(state).councillors.find((c) => c.id === spec.councillor)?.name ?? spec.councillor}`;
    case "liquorLicense":
      return `Liquor & Entertainment License: ${wardName(spec.ward)}`;
    case "publicHoliday":
      return "Public Holiday";
    case "noConfidence": {
      const m = mayorOf(state);
      return m ? `Motion of No Confidence in Mayor ${m.name}` : "Motion of No Confidence in the Mayor";
    }
    case "reliefBill":
      return `Relief Bill: ${spec.wards.map(wardName).join(", ")} (${formatFlorins(spec.cents)})`;
  }
}

function candidateMotions(state: S, seat: SeatId): MotionSpec[] {
  const p = polR(state);
  const out: MotionSpec[] = [];
  const ownsInWard = (w: WardId, who: (o: string | null) => boolean) => WARDS[w - 1]!.streets.some((sq) => who(state.lots[sq]!.owner));
  for (const w of WARDS) {
    if (ownsInWard(w.id, (o) => o === seat)) {
      out.push({ kind: "zoningVariance", ward: w.id });
      out.push({ kind: "infrastructure", project: "tramExtension", ward: w.id });
      out.push({ kind: "liquorLicense", ward: w.id });
    }
    if (ownsInWard(w.id, (o) => o !== null && o !== seat && o !== "EXCHEQUER")) out.push({ kind: "rentControl", ward: w.id });
  }
  if (p.landTaxBp - 25 >= 50) out.push({ kind: "landTax", rateBp: p.landTaxBp - 25 });
  if (p.landTaxBp + 25 <= 250) out.push({ kind: "landTax", rateBp: p.landTaxBp + 25 });
  for (const id of UTILITY_IDS) {
    if (!p.utilities[id].built) continue;
    const h = franchiseHolder(state, id);
    if (h === seat || (mayoralty(state.config) && operatorChair(state, id) === seat)) {
      out.push({ kind: "rateCase", utility: id, changeBp: 1000 });
      out.push({ kind: "rateCase", utility: id, changeBp: 3000 });
      out.push({ kind: "franchiseExtension", utility: id });
    } else {
      out.push({ kind: "rateCut", utility: id, cutBp: 1000 });
      out.push({ kind: "rateFreeze", utility: id });
      out.push({ kind: "windfallLevy", utility: id, levyBp: 1500 });
      out.push({ kind: "municipalisation", utility: id, priceBp: 9000 });
      if (h && h !== "EXCHEQUER") out.push({ kind: "franchiseRevocation", utility: id });
    }
  }
  for (const project of Object.keys(PROJECTS) as InfrastructureProject[])
    if (!PROJECTS[project].needsWard) out.push({ kind: "infrastructure", project, ward: null });
  for (const l of state.lots) {
    if (l.owner && l.owner !== seat && l.owner !== "EXCHEQUER" && square(l.square).kind === "street")
      out.push({ kind: "compulsoryPurchase", square: l.square });
  }
  for (const s of state.seats) if (s.id !== seat && s.status === "active") out.push({ kind: "investigation", target: s.id, stage: 1 });
  out.push({ kind: "policeBudget", direction: 1 }, { kind: "policeBudget", direction: -1 }, { kind: "capitalGains" }, { kind: "publicHoliday" });
  for (const c of p.councillors) if (!c.vacant && disposition(state, c, seat) < -10) out.push({ kind: "censure", councillor: c.id });
  if (mayoralty(state.config)) out.push({ kind: "noConfidence" });
  return out;
}

function item(state: S, seat: SeatId, action: PoliticsPlayerAction, label: string, hint: string, cost: Cents | null): PoliticsDocketItem {
  const problem = playerActionProblem(state, action);
  const it: PoliticsDocketItem = {
    action: action as Action,
    label,
    group: GROUP,
    hint,
    available: problem === null,
    reason: problem ? problem.msg : null,
  };
  if (cost !== null) it.cost = cost;
  void seat;
  return it;
}

/** Every politics docket line for a seat, available or not. */
export function politicsDocket(state: S, seat: SeatId): PoliticsDocketItem[] {
  // Every politics action is own-turn (GAME_DESIGN §3.7).
  return greyByTurn({ name: "politics" }, state, rawPoliticsDocket(state, seat));
}

function rawPoliticsDocket(state: S, seat: SeatId): PoliticsDocketItem[] {
  if (state.status !== "playing" || !seatActive(state, seat)) return [];
  const p = polR(state);
  const items: PoliticsDocketItem[] = [];

  // Table a motion.
  for (const spec of candidateMotions(state, seat)) {
    const fee = filingFee(spec);
    const sp = specProblem(state, spec, seat);
    if (sp && sp.code === "POLITICS_MOOT") continue;
    const hint =
      spec.kind === "noConfidence"
        ? `Filing fee ${formatFlorins(fee)}; heard first at the next sitting; if it carries, the council elects a Mayor at that sitting, 7 votes to win`
        : `Filing fee ${formatFlorins(fee)}; heard at the next sitting`;
    items.push(item(state, seat, { type: "politics/table", seat, motion: spec }, `Table: ${describeMotion(state, spec)}`, hint, fee));
  }

  // Pending motions: stance, bribes, editorial.
  for (const m of p.agenda) {
    const cur = stanceOf(state, m, seat);
    const odds = Math.round(pPass(state, m) * 100);
    const name = describeMotion(state, m.spec);
    for (const st of [1, -1, 0] as const) {
      if (st === cur) continue;
      const verb = st === 1 ? "Support" : st === -1 ? "Oppose" : "Stay neutral on";
      items.push(item(state, seat, { type: "politics/stance", seat, motion: m.id, stance: st }, `${verb}: ${name}`, `Pass odds now ${odds}%; your pull with each councillor adds stance × disposition / 20`, null));
    }
    if (state.config.rules.bribery && cur !== 0) {
      const views = councillorViews(state, m);
      for (const v of views) {
        if (v.vacant || v.forced || Math.abs(v.mu) >= 4) continue;
        const c = p.councillors.find((x) => x.id === v.id)!;
        items.push(
          item(state, seat, { type: "politics/bribe", seat, councillor: c.id, motion: m.id, side: cur > 0 ? 1 : -1, cents: 5000 }, `Bribe ${c.name} (${cur > 0 ? "for" : "against"}: ${name})`, `+1 vote point per ƒ50${c.traits.includes("corrupt") ? " (×2, Corrupt)" : ""}; scandal +${c.traits.includes("reformer") ? 15 : 5}${mayoralty(state.config) ? " per ƒ250 or part" : ""}${c.traits.includes("reformer") ? ", 30% chance he reports you" : ""}`, 5000),
        );
      }
    }
    for (const slant of [1, -1] as const)
      items.push(item(state, seat, { type: "politics/editorial", seat, motion: m.id, slant }, `Gazette editorial ${slant > 0 ? "for" : "against"}: ${name}`, "PGZ controller only: moodTerm ±2 on this motion, once a quarter", null));
  }

  // Influence.
  for (const c of p.councillors) {
    if (c.vacant) continue;
    const d = Math.round(disposition(state, c, seat));
    items.push(item(state, seat, { type: "politics/lobby", seat, councillor: c.id, cents: 5000 }, `Lobby ${c.name} (${c.traits.join("/")}, disposition ${d})`, "Legal and logged: +3√(spend/10) disposition, decays 10% a quarter", 5000));
    items.push(item(state, seat, { type: "politics/donate", seat, councillor: c.id, cents: 5000 }, `Donate to ${c.name}`, "Public: +2√(donations/10) disposition, decays 10% a quarter", 5000));
    if (state.clock.quarterOfYear >= 3) {
      items.push(item(state, seat, { type: "politics/campaign", seat, councillor: c.id, side: "incumbent", cents: 10000 }, `Campaign for ${c.name}`, "Vote share +15% × (1 − e^(−spend/600)); the winner's top donor gets +15", 10000));
      const ch = p.challengers[c.id];
      if (ch) items.push(item(state, seat, { type: "politics/campaign", seat, councillor: c.id, side: "challenger", cents: 10000 }, `Campaign for ${ch.name} (challenging ${c.name})`, "Vote share +15% × (1 − e^(−spend/600))", 10000));
    }
    if (state.clock.quarterOfYear === 4)
      items.push(item(state, seat, { type: "politics/backMayor", seat, councillor: c.id, cents: 10000 }, `Back ${c.name} for Mayor`, "The council elects the Mayor after the Q4 elections", 10000));
  }

  // Utilities the seat holds; open tenders.
  for (const id of UTILITY_IDS) {
    if (payingHolder(state, id) === seat) {
      const u = p.utilities[id];
      const skip = !u.skipUpkeep;
      items.push(
        item(state, seat, { type: "politics/setUpkeep", seat, utility: id, skip }, skip ? `Skip upkeep on ${utilityInfo(id).name}` : `Resume upkeep on ${utilityInfo(id).name}`, skip ? `Saves ${formatFlorins(upkeepCents(state, id))}; outage chance +15% per skipped quarter` : `Pay ${formatFlorins(upkeepCents(state, id))} per quarter; no outages`, null),
      );
    }
  }
  if (inGaol(state, seat))
    items.push(item(state, seat, { type: "politics/requestPardon", seat }, "Ask the Mayor for a pardon", "Released from the Gaol; Mayor's influence −20, scandal +5, once a year", null));
  if (mayoralty(state.config)) items.push(...leverLines(state, seat), ...adoptLines(state, seat), ...darkLines(state, seat));
  for (const t of p.tenders) {
    const cur = latestTariffBp(state, t.utility);
    for (const fee of [20000, 50000])
      items.push(item(state, seat, { type: "politics/tenderBid", seat, utility: t.utility, feeCents: fee, promisedTBp: cur }, `Tender for ${utilityInfo(t.utility).name}: ${formatFlorins(fee)}, tariff held at ×${(cur / 10000).toFixed(2)}`, "Sealed bid; fee held in escrow, refunded if you lose", fee));
  }
  return items;
}

export function availableActions(state: S, seat: SeatId): DocketItem[] {
  return politicsDocket(state, seat)
    .filter((i) => i.available)
    .map((i) => {
      const d: DocketItem = { action: i.action, label: i.label, group: i.group };
      if (i.cost !== undefined) d.cost = i.cost;
      if (i.hint !== undefined) d.hint = i.hint;
      return d;
    });
}

// ------------------------------------------------------------------ Edition 3: the chairs, the adoptions, the telephone

const pct = (x: number) => `${Math.round(x * 100)}%`;
const wardName = (w: number) => WARDS[w - 1]?.name ?? `ward ${w}`;

function leverLines(state: S, seat: SeatId): PoliticsDocketItem[] {
  const p = polR(state);
  const out: PoliticsDocketItem[] = [];
  const L = (ticker: string, lever: PoliticsLever, rest: Partial<Extract<PoliticsPlayerAction, { type: "politics/lever" }>>, label: string, hint: string, cost: Cents | null = null) =>
    out.push(item(state, seat, { type: "politics/lever", seat, ticker, lever, ...rest } as PoliticsPlayerAction, label, hint, cost));
  for (const t of chairedLevers(state, seat)) {
    switch (t) {
      case "PGZ":
        for (const c of p.councillors)
          if (!c.vacant && c.ward === null)
            L(t, "endorse", { councillor: c.id }, `The Gazette endorses you to ${c.name}`, `+${ENDORSEMENT_POINTS} with him at this quarter-end's election of a Mayor; only a chair who held the Gazette when the quarter began; the Gazette's one use this quarter`);
        for (const s of state.seats)
          if (s.id !== seat && s.status === "active" && p.seats[s.id] && p.seats[s.id]!.scandal >= SCANDAL_VISIBLE)
            L(t, "story", { target: s.id }, `The Gazette prints a story on ${s.name}`, "His Reputation −5; one story on him every 4 quarters; the Gazette's one use this quarter");
        break;
      case "PWW":
      case "GLC": {
        const u = OPERATOR_UTILITY[t]!;
        if (!p.utilities[u].built || p.utilities[u].municipalised) break;
        for (const w of WARDS)
          L(t, "deferUpkeep", { ward: w.id }, `Defer ${utilityInfo(u).name} upkeep in ${w.name}`, `Chance of an outage there at the quarter-end: ${pct(DEFER_OUTAGE_CHANCE)}. If it comes: mood −5, rents in ${w.name} −30% for a round, its strike chance +25 points, your Reputation −3`);
        break;
      }
      case "PTC":
        L(t, "freeFares", {}, "Free fares on the trams this quarter", "PTC takes no fares this quarter; mood +2; Populist councillors +5 toward you");
        break;
      case "FSI":
      case "HSL": {
        const w = EMPLOYER_WARD[t]!;
        L(t, "lockOut", {}, `Lock out the men at ${t}`, `Chance they strike: ${pct(LOCKOUT_STRIKE_CHANCE)}; a struck company earns nothing this quarter; mood −3; Developer councillors +3 toward you`);
        if (isWardOnStrike(state, w))
          L(t, "settleStrike", {}, `Settle the ${wardName(w)} tenants' strike at ${t}'s cost`, `${formatFlorins(SETTLE_COST)} from ${t}'s cash; the strike ends now; mood +3; Reputation +2; Populist councillors +5 toward you`);
        break;
      }
      case "MBP":
        for (const m of p.agenda)
          if (m.spec.kind === "infrastructure")
            L(t, "underwrite", { motion: m.id }, `MBP underwrites: ${describeMotion(state, m.spec)}`, `+2 with every Machine and Developer councillor on this bill. If it carries: MBP earns ${formatFlorins(Math.round((PROJECT_INFO[m.spec.project].spend * UNDERWRITE_FEE_BP) / 10000))} (2% of the spend) next quarter, and Machine councillors +5 toward you`);
        break;
      case "CHR":
        for (const c of p.councillors)
          if (!c.vacant && c.ward === null) L(t, "crownClub", { councillor: c.id }, `Host ${c.name} at the Crown Club`, `+${CLUB_POINTS} with him at this quarter-end's election of a Mayor; Crown Heights Realty's one use this quarter`);
        break;
    }
  }
  return out;
}

function adoptLines(state: S, seat: SeatId): PoliticsDocketItem[] {
  const out: PoliticsDocketItem[] = [];
  const credit: Partial<Record<string, string>> = {
    rentControl: "Populist councillors +5 toward you",
    reliefBill: "Populist and Machine councillors +5 toward you",
    policeBudget: "Machine and Corrupt councillors +5 toward you",
  };
  for (const m of polR(state).agenda) {
    if (!m.auto || m.sponsor !== null) continue;
    const c = credit[m.spec.kind];
    out.push(item(state, seat, { type: "politics/adopt", seat, motion: m.id }, `Adopt: ${describeMotion(state, m.spec)}`, `Filing fee ${formatFlorins(FILING_FEE)}; you become its sponsor${c ? `; if it carries, ${c}` : ""}`, FILING_FEE));
  }
  return out;
}

function darkLines(state: S, seat: SeatId): PoliticsDocketItem[] {
  const out: PoliticsDocketItem[] = [];
  const D = (tool: "strike" | "arson" | "police", target: number | null, label: string, effect: string, then: string) => {
    const it = item(state, seat, { type: "politics/dark", seat, tool, target }, label, `${effect}. Chance it comes out: ${pct(DARK_EXPOSURE[tool])}; if it does, the Gazette names you at the quarter-end: scandal +${DARK_SCANDAL[tool]}${then}`, DARK_COST[tool]);
    it.group = "The telephone";
    out.push(it);
  };
  for (const w of WARDS) {
    const h = wardCharterHolder(state, w.id);
    if (!h || h === seat || !state.seats.some((s) => s.id === h && s.status === "active")) continue;
    if (isWardOnStrike(state, w.id)) continue;
    D("strike", w.id, `The Mission: stir the ${w.name} tenants (${formatFlorins(DARK_COST.strike)})`, `Strike chance in ${w.name} +40 points at this quarter-end`, " and an Investigation");
  }
  if (state.config.rules.harbourmaster)
    for (const w of WARDS)
      for (const sq of w.streets) {
        const lot = state.lots[sq]!;
        if (!lot.owner || lot.owner === seat || lot.level < 1 || !state.seats.some((s) => s.id === lot.owner && s.status === "active")) continue;
        D("arson", sq, `H.: a fire at ${square(sq).name} (${formatFlorins(DARK_COST.arson)})`, "One level off it at its owner's close of business; his insurance pays if it was in force before this quarter", ", an Investigation, and the Gaol for 2 turns if the second vote upholds it");
      }
  D("police", null, `The Chief: pay him off this quarter (${formatFlorins(DARK_COST.police)})`, "Break-ins on your lots halved this quarter; the first Investigation vote against you this quarter fails", " and an Investigation he cannot stop");
  return out;
}

type PoliticsLever = Extract<PoliticsPlayerAction, { type: "politics/lever" }>["lever"];
