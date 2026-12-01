/**
 * Motions: tabling rules (§9.4), validity, effects (§9.6, §10.2–10.5) and the sitting.
 */
import { roundHalfEven, type Cents } from "../../math/money";
import { WARDS, square, wardOfSquare, type WardId } from "../../core/board";
import type { ModuleContext } from "../../core/module";
import { canonicalJson } from "../../core/clone";
import { addLotBuildSpend, setLotLevel, setLotOwner, setLotUnderConstruction, isListed } from "../../core/tables";
import type { GameState, SeatId } from "../../core/types";
import { readLviMillis } from "./bridge";
import {
  AGENDA_PLAYER_CAP,
  CAPITAL_GAINS_BP,
  COMPULSORY_PURCHASE_BP,
  FILING_FEE,
  FILING_FEE_INFRASTRUCTURE,
  FILING_FEE_NO_CONFIDENCE,
  FILING_FEE_RATE_CASE,
  FRANCHISE_EXTENSION_BP,
  FRANCHISE_TERM_QUARTERS,
  HARBOUR_EXPANSION_HSL_BP,
  INFLATION_AWARD_BP,
  INVESTIGATION_MAX_QUARTERS,
  INVESTIGATION_SCANDAL,
  LAND_TAX_MAX_BP,
  LAND_TAX_MIN_BP,
  MIN_REPUTATION_TO_TABLE,
  MOOD_INFRASTRUCTURE,
  MOOD_LAND_TAX_CUT,
  MOOD_PUBLIC_HOLIDAY,
  MUNICIPAL_MAX_BP,
  MUNICIPAL_MIN_BP,
  NO_CONFIDENCE_LOCK_QUARTERS,
  POLITICS_STREAM,
  PROJECTS,
  RATE_CASE_MAX_RISE_BP,
  RATE_CASE_REFILE_QUARTERS,
  RATE_CUT_MAX_BP,
  RATE_FREEZE_QUARTERS,
  RENT_CONTROL_LVI_BP,
  RENT_CONTROL_QUARTERS,
  REPUTATION_CLEARED,
  SEWER_WARDS,
  TRAM_EXTENSION_FEE_BP,
  WINDFALL_MAX_BP,
  WINDFALL_MIN_BP,
  WINDFALL_QUARTERS,
} from "./constants";
import { affectedParty, castVotes, councillorById, disposition, mayorOf, newCouncillor, newChallenger, pPassBp, randomName, randomTraits, stanceOf } from "./council";
import { mayoralty } from "../../core/edition";
import { noConfidenceTableProblem, race } from "./mayoralty";
import { chairOf, underwritePassed } from "./levers";
import { convicted, shieldStops } from "./dark";
import { adoptedCredit, reliefPassed, reliefProblem, reliefRefused } from "./crises";
import { OPERATOR_UTILITY } from "./constants";
import { addReputation, addScandal, audit } from "./reputation";
import type { Motion, MotionResult, MotionSpec } from "./state";
import {
  changeTariff,
  isUtilityId,
  latestTariffBp,
  moodChange,
  municipalise,
  openTender,
  payingHolder,
  rateFrozen,
  regulatedFor,
  revokeFranchise,
} from "./utilities";
import { addMotion, franchiseHolder, pol, polR, seatActive, seatInGame, seatPol, seatPolR, type RO } from "./util";
import { notice, present, sendEffect } from "./outbound";

type S = Readonly<GameState>;
export interface Problem {
  code: string;
  msg: string;
}
const bad = (code: string, msg: string): Problem => ({ code, msg });

function isWard(w: unknown): w is WardId {
  return typeof w === "number" && Number.isInteger(w) && w >= 1 && w <= 8;
}

export function filingFee(spec: RO<MotionSpec>): Cents {
  if (spec.kind === "infrastructure") return FILING_FEE_INFRASTRUCTURE;
  if (spec.kind === "rateCase") return FILING_FEE_RATE_CASE;
  if (spec.kind === "noConfidence") return FILING_FEE_NO_CONFIDENCE;
  return FILING_FEE;
}

export function zoningCapOf(state: S, ward: WardId): number {
  return Math.min(4, WARDS[ward - 1]!.zoningCap + (polR(state).zoningVariances[ward - 1] ?? 0));
}

function pendingOf(state: S, pred: (m: RO<Motion>) => boolean): boolean {
  return polR(state).agenda.some(pred);
}

function projectBuilt(state: S, project: string, ward: WardId | null): boolean {
  return polR(state).projects.some((p) => p.project === project && (project !== "tramExtension" || p.ward === ward));
}

function lotPledged(state: S, sq: number): boolean {
  const lot = state.lots[sq]!;
  if (lot.mortgaged) return true;
  return Object.values(state.positions).some((p) => p.status === "open" && p.collateral?.kind === "lot" && p.collateral.square === sq);
}

/**
 * Is a motion (still) well-formed and meaningful in this state? Used when tabling
 * and again at the sitting (a motion made moot in the meantime is dropped).
 */
export function specProblem(state: S, spec: RO<MotionSpec>, sponsor: SeatId | null, atSitting = false): Problem | null {
  const p = polR(state);
  if (!spec || typeof spec !== "object" || typeof (spec as { kind?: unknown }).kind !== "string") return bad("INVALID_ARGUMENT", "motion spec missing");
  const util = (u: unknown) => (isUtilityId(u) ? u : null);
  switch (spec.kind) {
    case "zoningVariance":
      if (!isWard(spec.ward)) return bad("INVALID_ARGUMENT", "bad ward");
      if (zoningCapOf(state, spec.ward) >= 4) return bad("POLITICS_MOOT", "this ward already allows Towers");
      return null;
    case "landTax":
      if (!Number.isInteger(spec.rateBp) || spec.rateBp < LAND_TAX_MIN_BP || spec.rateBp > LAND_TAX_MAX_BP)
        return bad("INVALID_ARGUMENT", "land tax must be 0.5%–2.5% per quarter");
      if (spec.rateBp === p.landTaxBp) return bad("POLITICS_MOOT", "that is the current rate");
      return null;
    case "rateCase": {
      const u = util(spec.utility);
      if (!u) return bad("INVALID_ARGUMENT", "bad utility");
      if (!p.utilities[u].built) return bad("POLITICS_MOOT", "not built");
      if (!Number.isInteger(spec.changeBp) || spec.changeBp === 0 || spec.changeBp > RATE_CASE_MAX_RISE_BP || spec.changeBp < -RATE_CUT_MAX_BP)
        return bad("INVALID_ARGUMENT", "a rate case may propose up to +30% (or any cut)");
      // Edition 3 (§2.7): the operating company's chair may petition as well as the franchise holder.
      if (sponsor !== null && franchiseHolder(state, u) !== sponsor && !(mayoralty(state.config) && operatorChair(state, u) === sponsor))
        return bad("ILLEGAL_ACTION", "only the franchise holder (or the operating company's chair) may petition");
      if (rateFrozen(state, u) && spec.changeBp > 0) return bad("POLITICS_FROZEN", "rates are frozen");
      // A tender winner promised a maximum tariff for the term (§10.4): it may not petition past it.
      const cap = p.utilities[u].promisedCapBp ?? null;
      if (sponsor !== null && spec.changeBp > 0 && cap !== null && (latestTariffBp(state, u) * (10000 + spec.changeBp)) / 10000 > cap)
        return bad("POLITICS_CAP", "the petition would break the tariff cap you promised at tender");
      if (sponsor !== null && !atSitting && state.clock.quarter < p.utilities[u].refileFrom) return bad("POLITICS_REFILE", "a failed petition cannot be refiled for 2 quarters");
      return null;
    }
    case "inflationAward":
    case "rateFreeze":
    case "franchiseExtension": {
      const u = util(spec.utility);
      if (!u) return bad("INVALID_ARGUMENT", "bad utility");
      if (!p.utilities[u].built) return bad("POLITICS_MOOT", "not built");
      if (spec.kind === "inflationAward" && rateFrozen(state, u)) return bad("POLITICS_FROZEN", "rates are frozen");
      if (spec.kind === "rateFreeze" && rateFrozen(state, u)) return bad("POLITICS_MOOT", "already frozen");
      if (spec.kind === "franchiseExtension") {
        // New territory is granted once per franchise term, not stacked every quarter.
        const last = p.utilities[u].lastExtensionQuarter ?? null;
        if (last !== null && state.clock.quarter - last < FRANCHISE_TERM_QUARTERS) return bad("POLITICS_MOOT", "already extended this term");
      }
      return null;
    }
    case "rateCut": {
      const u = util(spec.utility);
      if (!u) return bad("INVALID_ARGUMENT", "bad utility");
      if (!p.utilities[u].built) return bad("POLITICS_MOOT", "not built");
      if (!Number.isInteger(spec.cutBp) || spec.cutBp < 1 || spec.cutBp > RATE_CUT_MAX_BP) return bad("INVALID_ARGUMENT", "cut must be 0.01%–90%");
      return null;
    }
    case "windfallLevy":
    case "municipalisation": {
      const u = util(spec.utility);
      if (!u) return bad("INVALID_ARGUMENT", "bad utility");
      const r = regulatedFor(u);
      if (!r || !isListed(state as GameState, r.ticker)) return bad("POLITICS_MOOT", "this utility has no listed operator");
      if (p.utilities[u].municipalised) return bad("POLITICS_MOOT", "already municipalised");
      if (spec.kind === "windfallLevy" && (!Number.isInteger(spec.levyBp) || spec.levyBp < WINDFALL_MIN_BP || spec.levyBp > WINDFALL_MAX_BP))
        return bad("INVALID_ARGUMENT", "levy must be 10%–25%");
      if (spec.kind === "municipalisation" && (!Number.isInteger(spec.priceBp) || spec.priceBp < MUNICIPAL_MIN_BP || spec.priceBp > MUNICIPAL_MAX_BP))
        return bad("INVALID_ARGUMENT", "price must be 80%–100% of fair value");
      return null;
    }
    case "infrastructure": {
      const info = PROJECTS[spec.project];
      if (!info) return bad("INVALID_ARGUMENT", "unknown project");
      if (info.needsWard ? !isWard(spec.ward) : spec.ward !== null) return bad("INVALID_ARGUMENT", info.needsWard ? "choose a ward" : "no ward for this project");
      if (projectBuilt(state, spec.project, spec.ward)) return bad("POLITICS_MOOT", "already built");
      return null;
    }
    case "rentControl":
    case "liquorLicense":
      if (!isWard(spec.ward)) return bad("INVALID_ARGUMENT", "bad ward");
      if (spec.kind === "rentControl" && state.clock.quarter < p.rentControlUntil[spec.ward - 1]!) return bad("POLITICS_MOOT", "already under rent control");
      if (spec.kind === "liquorLicense" && p.liquorLicense[spec.ward - 1]) return bad("POLITICS_MOOT", "already licensed");
      return null;
    case "compulsoryPurchase": {
      if (!Number.isInteger(spec.square) || spec.square < 0 || spec.square > 39) return bad("INVALID_ARGUMENT", "bad square");
      if (square(spec.square).kind !== "street") return bad("INVALID_ARGUMENT", "only a street lot can be compulsorily purchased");
      const o = state.lots[spec.square]!.owner;
      if (!o || o === "EXCHEQUER") return bad("POLITICS_MOOT", "the city already holds it");
      if (sponsor !== null && o === sponsor) return bad("ILLEGAL_ACTION", "you cannot table the compulsory purchase of your own lot");
      if (lotPledged(state, spec.square)) return bad("POLITICS_PLEDGED", "the lot is pledged as security");
      return null;
    }
    case "franchiseRenewal":
    case "franchiseRevocation": {
      const u = util(spec.utility);
      if (!u) return bad("INVALID_ARGUMENT", "bad utility");
      const h = franchiseHolder(state, u);
      if (!h || h === "EXCHEQUER") return bad("POLITICS_MOOT", "no franchise holder");
      if (pol(state as GameState).tenders.some((t) => t.utility === u)) return bad("POLITICS_MOOT", "a tender is open");
      return null;
    }
    case "investigation": {
      if (!seatInGame(state, spec.target)) return bad("INVALID_ARGUMENT", "no such seat");
      if (!seatActive(state, spec.target)) return bad("POLITICS_MOOT", "the target is bankrupt");
      if (spec.stage !== 1 && spec.stage !== 2) return bad("INVALID_ARGUMENT", "bad stage");
      if (sponsor === spec.target) return bad("ILLEGAL_ACTION", "you cannot investigate yourself");
      if (spec.stage === 1 && state.clock.quarter < seatPolR(state, spec.target).investigatedUntil) return bad("POLITICS_MOOT", "already under investigation");
      return null;
    }
    case "policeBudget":
      if (spec.direction !== 1 && spec.direction !== -1) return bad("INVALID_ARGUMENT", "direction ±1");
      if (Math.abs(p.policeLevel + spec.direction) > 1) return bad("POLITICS_MOOT", "the police budget is already at that limit");
      return null;
    case "capitalGains":
      return p.capitalGainsTax ? bad("POLITICS_MOOT", "already in force") : null;
    case "censure": {
      const c = councillorById(state, spec.councillor);
      if (!c || c.vacant) return bad("INVALID_ARGUMENT", "no such councillor");
      return null;
    }
    case "publicHoliday":
      return null;
    case "noConfidence":
      if (!mayoralty(state.config)) return bad("INVALID_ARGUMENT", "unknown motion kind noConfidence");
      if (mayorOf(state) === null) return bad("POLITICS_MOOT", "there is no sitting Mayor");
      return null;
    case "reliefBill":
      if (!mayoralty(state.config)) return bad("INVALID_ARGUMENT", "unknown motion kind reliefBill");
      return reliefProblem(state, spec);
    default:
      return bad("INVALID_ARGUMENT", `unknown motion kind ${(spec as { kind: string }).kind}`);
  }
}

/** May `seat` table `spec` now (one per quarter, Reputation ≥ 20, fee ≤ bid ≤ cash)? */
export function tableProblem(state: S, seat: SeatId, spec: RO<MotionSpec>, bidCents: Cents | undefined): Problem | null {
  const sp = seatPolR(state, seat);
  if (spec && (spec.kind === "inflationAward" || spec.kind === "franchiseRenewal" || spec.kind === "reliefBill" || (spec.kind === "investigation" && spec.stage === 2)))
    return bad("ILLEGAL_ACTION", "that motion is tabled automatically");
  if (sp.reputation < MIN_REPUTATION_TO_TABLE) return bad("POLITICS_NOTORIOUS", "Reputation below 20: you cannot table motions");
  if (sp.frozen) return bad("POLITICS_FROZEN", "your council influence is frozen");
  if (sp.noTabling) return bad("POLITICS_NO_TABLING", "you cannot table motions this turn");
  if (sp.lastTabledQuarter === state.clock.quarter) return bad("POLITICS_LIMIT", "one motion per quarter");
  if (spec && spec.kind === "noConfidence" && mayoralty(state.config)) {
    const nc = specProblem(state, spec, seat) ?? noConfidenceTableProblem(state, seat);
    if (nc) return nc;
  }
  const sProblem = specProblem(state, spec, seat);
  if (sProblem) return sProblem;
  if (pendingOf(state, (m) => canonicalJson(m.spec) === canonicalJson(spec))) return bad("POLITICS_DUPLICATE", "that motion is already on the agenda");
  const fee = filingFee(spec);
  const bid = bidCents ?? fee;
  if (!Number.isSafeInteger(bid) || bid < fee) return bad("INVALID_ARGUMENT", `the filing fee is ${fee / 100} florins`);
  if ((state.ledger.cash[seat] ?? 0) < bid) return bad("INSUFFICIENT_FUNDS", "cannot pay the filing fee");
  return null;
}

// ------------------------------------------------------------------ Effects

function lviShock(state: GameState, ctx: ModuleContext, ward: WardId, pctBp: number): void {
  sendEffect(state, ctx, "lviShock", { ward, pctBp }, [{ type: "property/adjustLvi", ward, pctBp, when: "nextUpdate" }]);
}

function compulsoryPurchase(state: GameState, ctx: ModuleContext, sq: number): void {
  const lot = state.lots[sq]!;
  const owner = lot.owner!;
  const s = square(sq);
  const w = wardOfSquare(sq)!;
  // 110% × assessed, assessed = (list + buildSpend) × LVI: one rounding, at posting (ECONOMY_MATH §1.2).
  const base = (("price" in s ? s.price : 0) as number) + lot.buildSpend;
  const price = roundHalfEven((base * readLviMillis(state, w.id) * COMPULSORY_PURCHASE_BP) / (1000 * 10000));
  if (state.ledger.cash[owner] !== undefined) ctx.transfer("EXCHEQUER", owner, price, "politics:compulsoryPurchase", { ref: String(sq) });
  // The city takes the lot for public works. It is not offered to the next lander at list
  // price (the owner would buy it back cheaply after being paid 110% of assessed value);
  // instead the quarterly government land sale auctions it with a 110% reserve (§3.4).
  setLotOwner(state, sq, "EXCHEQUER");
  setLotLevel(state, sq, 0);
  setLotUnderConstruction(state, sq, false);
  if (lot.buildSpend > 0) addLotBuildSpend(state, sq, -lot.buildSpend);
  ctx.emit({ type: "politics/compulsoryPurchase", square: sq, owner, priceCents: price });
}

function replaceCouncillor(state: GameState, ctx: ModuleContext, id: string, why: "byElection" | "election", name?: string, traits?: string[]): string {
  const p = pol(state);
  const i = p.councillors.findIndex((c) => c.id === id);
  const old = p.councillors[i]!;
  const rng = ctx.rng(POLITICS_STREAM);
  const taken = p.councillors.map((c) => c.name);
  const nm = name ?? randomName(rng, taken);
  const tr = (traits as typeof old.traits | undefined) ?? randomTraits(rng);
  p.councillors[i] = newCouncillor(id, old.ward, nm, tr);
  p.challengers[id] = newChallenger(rng, [...taken, nm]);
  p.campaign[id] = { incumbent: {}, challenger: {} };
  if (why === "byElection") ctx.emit({ type: "politics/byElection", councillor: id, name: nm });
  return nm;
}

export function applyEffects(state: GameState, ctx: ModuleContext, m: Motion): void {
  const p = pol(state);
  const q = state.clock.quarter;
  const spec = m.spec;
  switch (spec.kind) {
    case "zoningVariance":
      p.zoningVariances[spec.ward - 1] = (p.zoningVariances[spec.ward - 1] ?? 0) + 1;
      return;
    case "landTax": {
      const cut = spec.rateBp < p.landTaxBp;
      p.landTaxBp = spec.rateBp;
      if (cut) moodChange(state, ctx, MOOD_LAND_TAX_CUT, "land-tax cut");
      return;
    }
    case "rateCase":
      changeTariff(state, ctx, spec.utility, (latestTariffBp(state, spec.utility) * (10000 + spec.changeBp)) / 10000, "rate case");
      return;
    case "inflationAward":
      changeTariff(state, ctx, spec.utility, (latestTariffBp(state, spec.utility) * (10000 + INFLATION_AWARD_BP)) / 10000, "inflation award");
      return;
    case "rateCut":
      changeTariff(state, ctx, spec.utility, (latestTariffBp(state, spec.utility) * (10000 - spec.cutBp)) / 10000, "rate cut");
      return;
    case "rateFreeze": {
      p.utilities[spec.utility].freezeUntil = q + 1 + RATE_FREEZE_QUARTERS;
      const t = regulatedFor(spec.utility)?.ticker;
      if (t) sendEffect(state, ctx, "rateFreeze", { ticker: t, quarters: RATE_FREEZE_QUARTERS + 1 }, [{ type: "bourse/rateFreeze", ticker: t, quarters: RATE_FREEZE_QUARTERS + 1 }]);
      return;
    }
    case "windfallLevy": {
      p.utilities[spec.utility].levyBp = spec.levyBp;
      p.utilities[spec.utility].levyUntil = q + 1 + WINDFALL_QUARTERS;
      const t = regulatedFor(spec.utility)?.ticker;
      if (t)
        sendEffect(state, ctx, "windfallLevy", { ticker: t, bp: spec.levyBp, quarters: WINDFALL_QUARTERS + 1 }, [
          { type: "bourse/windfallLevy", ticker: t, bp: spec.levyBp, quarters: WINDFALL_QUARTERS + 1 },
        ]);
      return;
    }
    case "franchiseExtension": {
      p.utilities[spec.utility].usageBonusBp += FRANCHISE_EXTENSION_BP;
      p.utilities[spec.utility].lastExtensionQuarter = q;
      const t = regulatedFor(spec.utility)?.ticker;
      if (t) sendEffect(state, ctx, "franchiseExtension", { ticker: t, bp: FRANCHISE_EXTENSION_BP }, [{ type: "bourse/franchiseExtension", ticker: t, bp: FRANCHISE_EXTENSION_BP }]);
      return;
    }
    case "municipalisation":
      municipalise(state, ctx, spec.utility, spec.priceBp);
      return;
    case "infrastructure": {
      const info = PROJECTS[spec.project];
      p.projects.push({ project: spec.project, ward: spec.ward, quarter: q });
      p.publicWorks[String(q)] = (p.publicWorks[String(q)] ?? 0) + info.spend;
      sendEffect(state, ctx, "publicWorks", { cents: info.spend }, [{ type: "bourse/publicWorks", cents: info.spend }]);
      moodChange(state, ctx, MOOD_INFRASTRUCTURE, info.name);
      for (const l of info.lvi) lviShock(state, ctx, (l.ward ?? spec.ward)!, l.pctBp);
      if (spec.project === "tramExtension") p.tramFeeBonusBp += TRAM_EXTENSION_FEE_BP;
      if (spec.project === "harbourExpansion") {
        // A lasting +20%: the bourse reads `earningsMultBp` every quarter (billEarningsMult).
        // No one-off earnings shock as well: that applied the +20% twice in the first
        // quarter, paying HSL money from the Economy the spec does not call for.
        p.earningsBonusBp["HSL"] = (p.earningsBonusBp["HSL"] ?? 0) + HARBOUR_EXPANSION_HSL_BP;
        notice(state, ctx, "earningsShock", { ticker: "HSL", pctBp: HARBOUR_EXPANSION_HSL_BP }, present(state, "bourse"));
      }
      if (spec.project === "sewerWorks")
        for (const w of SEWER_WARDS) sendEffect(state, ctx, "crimeShock", { ward: w, delta: -1 }, [{ type: "events/adjustCrime", ward: w, delta: -1 }]);
      if (spec.project === "powerStation") {
        p.utilities.power.built = true;
        openTender(state, ctx, "power", null, "Power Station built");
      }
      // Edition 3 (§4.3): MBP's underwriting fee and its chair's credit.
      if (mayoralty(state.config)) underwritePassed(state, ctx, m);
      ctx.emit({ type: "politics/projectBuilt", project: spec.project, ward: spec.ward, spendCents: info.spend });
      return;
    }
    case "rentControl":
      p.rentControlFrom[spec.ward - 1] = q + 1;
      p.rentControlUntil[spec.ward - 1] = q + 1 + RENT_CONTROL_QUARTERS;
      lviShock(state, ctx, spec.ward, RENT_CONTROL_LVI_BP);
      return;
    case "compulsoryPurchase":
      compulsoryPurchase(state, ctx, spec.square);
      return;
    case "franchiseRenewal": {
      const u = p.utilities[spec.utility];
      u.termStart = q + 1;
      u.outagesThisTerm = 0;
      u.rateRiseBpThisTerm = 0;
      u.promisedCapBp = null; // the tender promise covered the term that has ended
      ctx.emit({ type: "politics/franchiseRenewed", utility: spec.utility, holder: franchiseHolder(state, spec.utility) ?? "" });
      return;
    }
    case "franchiseRevocation":
      revokeFranchise(state, ctx, spec.utility, "revoked by the council");
      return;
    case "investigation": {
      const sp = seatPol(state, spec.target);
      if (spec.stage === 1) {
        sp.investigatedUntil = q + 1 + INVESTIGATION_MAX_QUARTERS;
        ctx.emit({ type: "politics/investigationOpened", seat: spec.target });
        const second = addMotion(state, ctx, { kind: "investigation", target: spec.target, stage: 2 }, null, 0);
        if (mayoralty(state.config)) second.parent = m.id;
      } else {
        sp.investigatedUntil = 0;
        // Scandal first: if the +10 crosses 75, that threshold's audit is this audit
        // (one fine, not two).
        const before = sp.scandal;
        addScandal(state, ctx, spec.target, INVESTIGATION_SCANDAL, "council investigation");
        if (!(before < 75 && seatPol(state, spec.target).scandal >= 75)) audit(state, ctx, spec.target, "council investigation");
        ctx.emit({ type: "politics/investigationClosed", seat: spec.target, cleared: false });
        // Edition 3 (§2.8): an exposed arsonist upheld at the second vote goes to the Gaol.
        if (mayoralty(state.config)) convicted(state, ctx, spec.target, m);
      }
      return;
    }
    case "policeBudget":
      p.policeLevel = Math.max(-1, Math.min(1, p.policeLevel + spec.direction));
      return;
    case "capitalGains":
      p.capitalGainsTax = true;
      return;
    case "censure": {
      const c = p.councillors.find((x) => x.id === spec.councillor)!;
      c.censures += 1;
      c.censuredUntil = q + 2;
      ctx.emit({ type: "politics/censured", councillor: c.id, times: c.censures });
      if (m.sponsor) c.bonus[m.sponsor] = (c.bonus[m.sponsor] ?? 0) - 10_000;
      if (c.censures >= 2) {
        const wasMayor = p.mayor === c.id;
        replaceCouncillor(state, ctx, c.id, "byElection");
        if (wasMayor) p.mayor = null;
      }
      return;
    }
    case "liquorLicense":
      p.liquorLicense[spec.ward - 1] = true;
      return;
    case "publicHoliday":
      p.publicHoliday = { quarter: q + 1, round: 1 };
      moodChange(state, ctx, MOOD_PUBLIC_HOLIDAY, "Public Holiday");
      return;
    case "noConfidence":
      // The council elects a Mayor at this quarter-end; seven votes are needed (§2.4).
      race(state).snapDue = true;
      return;
    case "reliefBill":
      reliefPassed(state, ctx, spec);
      return;
  }
}

/** What happens when a motion fails (rate-case lockout, renewal → tender, cleared investigation). */
function applyFailure(state: GameState, ctx: ModuleContext, m: Motion): void {
  const p = pol(state);
  const q = state.clock.quarter;
  const spec = m.spec;
  if (spec.kind === "rateCase") p.utilities[spec.utility].refileFrom = q + 1 + RATE_CASE_REFILE_QUARTERS;
  if (spec.kind === "franchiseRenewal") revokeFranchise(state, ctx, spec.utility, "renewal refused");
  if (spec.kind === "investigation" && spec.stage === 2) {
    seatPol(state, spec.target).investigatedUntil = 0;
    addReputation(state, ctx, spec.target, REPUTATION_CLEARED, "cleared by the council");
    ctx.emit({ type: "politics/investigationClosed", seat: spec.target, cleared: true });
  }
  if (spec.kind === "reliefBill") reliefRefused(state, ctx);
}

// ------------------------------------------------------------------ The sitting

/** The order motions are heard in: event motions by filing, then player motions by bid, Mayor's favour, filing. */
export function agendaOrder(state: S): { heard: RO<Motion>[]; carried: RO<Motion>[] } {
  const p = polR(state);
  const turn = state.turn.turnNumber;
  const published = p.agenda.filter((m) => m.tabledTurn < turn);
  const unpublished = p.agenda.filter((m) => m.tabledTurn >= turn);
  // Edition 3 (§4.2): the council's automatic motions are heard with the event motions, adopted or not.
  const isEvent = (m: RO<Motion>) => m.sponsor === null || (mayoralty(state.config) && !!m.auto);
  const events = published.filter(isEvent).sort((a, b) => a.seq - b.seq);
  const mayor = mayorOf(state);
  const favour = (m: RO<Motion>) => (mayor && m.sponsor ? disposition(state, mayor, m.sponsor) : 0);
  const players = published
    .filter((m) => !isEvent(m))
    .sort((a, b) => b.bidCents - a.bidCents || favour(b) - favour(a) || a.seq - b.seq);
  if (mayoralty(state.config)) {
    // A Motion of No Confidence is heard first among players' motions, outside the cap of five.
    const nc = players.filter((m) => m.spec.kind === "noConfidence");
    const rest = players.filter((m) => m.spec.kind !== "noConfidence");
    return {
      heard: [...events, ...nc, ...rest.slice(0, AGENDA_PLAYER_CAP)],
      carried: [...rest.slice(AGENDA_PLAYER_CAP), ...unpublished],
    };
  }
  return {
    heard: [...events, ...players.slice(0, AGENDA_PLAYER_CAP)],
    carried: [...players.slice(AGENDA_PLAYER_CAP), ...unpublished],
  };
}

export function holdSitting(state: GameState, ctx: ModuleContext): void {
  const p = pol(state);
  const { heard } = agendaOrder(state);
  const heardIds = heard.map((m) => m.id);
  const antagonised = new Set<string>();
  for (const id of heardIds) {
    const i = p.agenda.findIndex((m) => m.id === id);
    if (i < 0) continue;
    const m = p.agenda[i]!;
    p.agenda.splice(i, 1);
    const problem = specProblem(state, m.spec, m.sponsor, true);
    if (problem) {
      record(state, ctx, m, null, `dropped: ${problem.msg}`, 0);
      continue;
    }
    const ed3 = mayoralty(state.config);
    // Edition 3 (§2.8): the police chief's shield drops the first Investigation vote against the payer.
    // The public record gives no cause: "the evidence went missing" would tell of his secret payoff.
    if (ed3 && shieldStops(state, ctx, m)) {
      record(state, ctx, m, null, SHIELD_DROPPED, 0);
      continue;
    }
    const prob = pPassBp(state, m);
    const out = castVotes(state, m, ctx.rng(POLITICS_STREAM));
    // No Confidence: none may be tabled for 2 quarters after any vote on one (§2.4).
    if (ed3 && m.spec.kind === "noConfidence") race(state).ncLockUntil = state.clock.quarter + 1 + NO_CONFIDENCE_LOCK_QUARTERS;
    const affected = ed3 ? affectedParty(state, m.spec) : null;
    // Antagonism (§9.2): councillors resent seats that took the other side of their vote.
    // Edition 3 (§2.6): only a declared stance (sponsoring declares for it), never the party a motion is about.
    for (const s of state.seats) {
      const st = stanceOf(state, m, s.id);
      if (st === 0) continue;
      if (ed3 && ((affected && affected.seat === s.id) || (m.stances[s.id] === undefined && m.sponsor !== s.id))) continue;
      for (const c of p.councillors) {
        const v = out.votes[c.id];
        if ((v === "yes" && st < 0) || (v === "no" && st > 0)) {
          const key = `${c.id}|${s.id}`;
          if (antagonised.has(key)) continue;
          antagonised.add(key);
          c.bonus[s.id] = (c.bonus[s.id] ?? 0) - 10_000;
        }
      }
    }
    if (out.decision.vetoed) {
      p.vetoYear = state.clock.year;
      ctx.emit({ type: "politics/vetoed", motion: m.id, mayor: p.mayor ?? "" });
    } else if (out.decision.passed && out.decision.reason.includes("veto overridden")) {
      p.vetoYear = state.clock.year;
    }
    record(state, ctx, m, out, out.decision.reason, prob);
    if (out.decision.passed) {
      if (m.sponsor) seatPol(state, m.sponsor).motionsPassed += 1;
      ctx.emit({ type: "politics/motionCarried", motion: m.id, reason: out.decision.reason });
      applyEffects(state, ctx, m);
      if (ed3) adoptedCredit(state, m);
    } else applyFailure(state, ctx, m);
  }
}

/** Edition 3: the record of an Investigation vote the Chief's shield stopped (it names no cause). */
export const SHIELD_DROPPED = "dropped: not put to the vote";

function record(state: GameState, ctx: ModuleContext, m: Motion, out: ReturnType<typeof castVotes> | null, reason: string, pBp: number): void {
  const p = pol(state);
  const r: MotionResult = {
    id: m.id,
    spec: m.spec,
    sponsor: m.sponsor,
    quarter: state.clock.quarter,
    votes: out?.votes ?? {},
    yes: out?.yes ?? 0,
    no: out?.no ?? 0,
    abstain: out?.abstain ?? 0,
    passed: out?.decision.passed ?? false,
    vetoed: out?.decision.vetoed ?? false,
    pPassBp: pBp,
    reason,
  };
  p.history.push(r);
  if (p.history.length > 80) p.history.splice(0, p.history.length - 80);
  ctx.emit({ type: "politics/vote", result: r });
}

export { replaceCouncillor };

/** Land tax per quarter in force, bp (council rate + Police Budget surcharge). */
export function landTaxRate(state: S): number {
  const p = polR(state);
  return p.landTaxBp + 10 * p.policeLevel;
}

export function capitalGainsRate(state: S): number {
  return polR(state).capitalGainsTax ? CAPITAL_GAINS_BP : 0;
}

export function holderOfUtility(state: S, u: Parameters<typeof payingHolder>[1]): string | null {
  return payingHolder(state, u);
}

/** Edition 3: the chair of a regulated utility's operating company (PWW, GLC), or null. */
export function operatorChair(state: S, u: string): SeatId | null {
  const t = Object.keys(OPERATOR_UTILITY).find((k) => OPERATOR_UTILITY[k] === u);
  return t ? chairOf(state, t) : null;
}
