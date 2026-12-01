/**
 * Rule sets for the Mayoralty tuning pass (e-recommendation.md). Every set here is PM-G1b (the
 * best c-sim set) plus the critique's modellable fixes, then one threshold moved at a time.
 * `tuneRuleOf` falls back to mp-mayor-variants' `ruleOf`, so P0, PM-G1b and the c-sim ablations
 * run unchanged from this bundle.
 *
 * Ablation suffixes (any set): ~noGuard, ~T15, ~T20, ~nc65, ~ncFree, ~nc20, ~cap200, ~noFix1,
 * ~noFix2, ~noSnap, ~donor0, ~noDark, ~noLevers, ~endorse0.
 */
import type { SimVariant } from "./mp-sim-variants";
import { MAYOR_RULES, ruleOf } from "./mp-mayor-variants";

/** The critique's fixes 1, 2, 3b, 5, 7, 8, 9, 10a as flags. */
export const FIX_DP: Record<string, unknown> = {
  donorFloor: 10000, // fix 1: ƒ100 floor …
  donorOneSide: true, // … and one side per race
  antagDeclared: true, // fix 2
  qSnap: true, // quarter-start snapshot (fixes 3b, 7, 9)
  wardSnap: true, // fix 3b
  tieScore: true, // fix 5
  endorseSelf: true, // fix 7
  endorseHeld: true,
  lvEndorse: 3,
  guardRegularOnly: true, // fix 8
  ncNoSlant: true,
  bribeScale: 25000, // +5 scandal per ƒ250 (or part)
  standGaol: true, // fix 9
  repSnap: true,
  arsonPerVictim: true, // fix 10a
};

function fx(id: string, text: string, extra: Record<string, unknown> = {}): SimVariant {
  const base = MAYOR_RULES["PM-G1b"]!;
  return { ...base, id, text, dp: { ...(base.dp ?? {}), ...FIX_DP, ...extra } };
}

export const TUNE_RULES: Record<string, SimVariant> = {
  F: fx("F", "PM-G1b + critique fixes 1, 2, 3b, 5, 7, 8, 9, 10a."),
  "F-T15": fx("F-T15", "F with the election bar at +15.", { elecThreshold: 15 }),
  "F-T20": fx("F-T20", "F with the election bar at +20.", { elecThreshold: 20 }),
  "F-NC": fx("F-NC", "F; No Confidence mood term centred at 65 and the Mayor votes his leaning.", { ncCentre: 65, ncMayorFree: true }),
  "F-NC20": fx("F-NC20", "F-NC with 4 councillors at +20 to table.", { ncCentre: 65, ncMayorFree: true, ncDisp: 20 }),
  "F-cap": fx("F-cap", "F with a ƒ200 cap per councillor per seat per quarter on lobbying + donations.", { spendCap: 20000 }),
  G: fx("G", "F + the ƒ200 money cap + No Confidence revived (4 at +20, mood term centred at 75, Mayor votes his leaning).", { spendCap: 20000, ncDisp: 20, ncCentre: 75, ncMayorFree: true }),
  REC: fx("REC", "The recommended set: G with No Confidence tabled by 3 councillors at +20.", { spendCap: 20000, ncDisp: 20, ncSeats: 3, ncCentre: 75, ncMayorFree: true }),
  "F-noG": fx("F-noG", "F without the pacing guard (7 votes always).", { pluralityFromQ: undefined, pluralityAbstain: undefined, pluralityMin: undefined }),
};

export function tuneRuleOf(id: string): SimVariant | undefined {
  const [b, ...mods] = id.split("~");
  const base = TUNE_RULES[b!];
  if (!base) return ruleOf(id);
  if (!mods.length) return base;
  const dp = { ...(base.dp ?? {}) } as Record<string, unknown>;
  for (const m of mods) {
    if (m === "noGuard") (delete dp.pluralityFromQ, delete dp.pluralityAbstain, delete dp.pluralityMin);
    else if (m === "T15") dp.elecThreshold = 15;
    else if (m === "T20") dp.elecThreshold = 20;
    else if (m === "T30") dp.elecThreshold = 30;
    else if (m === "nc65") dp.ncCentre = 65;
    else if (m === "nc70") dp.ncCentre = 70;
    else if (m === "nc75") dp.ncCentre = 75;
    else if (m === "nc2") dp.ncSeats = 2;
    else if (m === "snapG") delete dp.guardRegularOnly;
    else if (m === "ward20") dp.elecWardW = 0.5;
    else if (m === "ward0") dp.elecWardW = 0;
    else if (m === "noCap") delete dp.spendCap;
    else if (m === "pmin2") dp.pluralityMin = 2;
    else if (m === "ncFree") dp.ncMayorFree = true;
    else if (m === "nc20") dp.ncDisp = 20;
    else if (m === "nc3") dp.ncSeats = 3;
    else if (m === "cap200") dp.spendCap = 20000;
    else if (m === "cap100") dp.spendCap = 10000;
    else if (m === "noFix1") (delete dp.donorFloor, delete dp.donorOneSide);
    else if (m === "donor0") dp.donorBonus = 0;
    else if (m === "noFix2") delete dp.antagDeclared;
    else if (m === "noSnap") delete dp.wardSnap;
    else if (m === "noDark") dp.dark = false;
    else if (m === "noLevers") dp.levers = false;
    else if (m === "endorse0") dp.lvEndorse = 0;
    else if (m === "endorse5") (dp.lvEndorse = 5, delete dp.endorseSelf, delete dp.endorseHeld);
    else throw new Error(`unknown tune ablation ${m}`);
  }
  return { ...base, id, text: `${base.text} [${mods.join(", ")}]`, dp };
}
