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
import { councillorViews, disposition, pPass, stanceOf } from "./council";
import { PROJECTS } from "./constants";
import { filingFee, specProblem } from "./motions";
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
    if (h === seat) {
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
    items.push(item(state, seat, { type: "politics/table", seat, motion: spec }, `Table: ${describeMotion(state, spec)}`, `Filing fee ${formatFlorins(fee)}; heard at the next sitting`, fee));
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
          item(state, seat, { type: "politics/bribe", seat, councillor: c.id, motion: m.id, side: cur > 0 ? 1 : -1, cents: 5000 }, `Bribe ${c.name} (${cur > 0 ? "for" : "against"}: ${name})`, `+1 vote point per ƒ50${c.traits.includes("corrupt") ? " (×2, Corrupt)" : ""}; scandal +${c.traits.includes("reformer") ? 15 : 5}${c.traits.includes("reformer") ? ", 30% chance he reports you" : ""}`, 5000),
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
