/**
 * Rule sets for the Mayoralty study (b-mayor-spec.md §9). P0 is mp-sim's V0 (today, played out).
 * PM is M1's money side without the Bell, half-table ending, Keys, Monopolist or contested Mayor,
 * plus the Mayoralty flags. Variants and ablations add or change flags on PM.
 */
import { SIM_RULES, type SimVariant } from "./mp-sim-variants";

export const MAYOR_DP: Record<string, unknown> = {
  mayorElect: true,
  elecThreshold: 10,
  elecSeats: 7,
  elecSelf: true,
  elecMood: true,
  noConf: true,
  ncSeats: 4,
  ncDisp: 30,
  ncFeeCents: 15000,
  ncCooldown: 2,
  ncMood: "sym",
  wardNominate: true,
  levers: true,
  lvEndorse: 5,
  lvStory: true,
  lvRateChair: true,
  lvSkimp: 0.3,
  lvFares: true,
  lvFaresCredit: 5,
  lvLockout: true,
  lvSettle: true,
  lvUnderwrite: true,
  lvClub: 5,
  dark: true,
  expStrike: 0.25,
  expArson: 0.35,
  expPolice: 0.15,
};

function pm(id: string, text: string, extra: Record<string, unknown> = {}): SimVariant {
  const base = SIM_RULES.M1!;
  const dp = { ...(base.dp ?? {}) } as Record<string, unknown>;
  delete dp.bellQ;
  delete dp.councilMargin;
  delete dp.councilSeats;
  return { ...base, id, text, bell: false, dp: { ...dp, ...MAYOR_DP, ...extra } };
}

export const MAYOR_RULES: Record<string, SimVariant> = {
  P0: { ...SIM_RULES.V0!, id: "P0", text: "Today's rules, played out (Mayor by acclamation + Monopolist; last solvent seat wins)." },
  PM: pm("PM", "M1 money side + the Mayoralty: player elections at +10, No Confidence, levers, dark tools. No guard."),
  "PM-G": pm("PM-G", "PM with the plurality guard from Q12.", { pluralityFromQ: 12 }),
  "PM-T30": pm("PM-T30", "PM with the election bar at +30.", { elecThreshold: 30 }),
  "PM-T30-G": pm("PM-T30-G", "PM-T30 with the plurality guard from Q12.", { elecThreshold: 30, pluralityFromQ: 12 }),
  // Second wave: pacing alternatives (§4) and ablations.
  "PM-T30-G2": pm("PM-T30-G2", "PM-T30 with falling seats: 6 at Q12, 5 at Q16, 4 from Q20.", { elecThreshold: 30, elecSeatsByQ: [[12, 6], [16, 5], [20, 4]] }),
  "PM-T30-G3": pm("PM-T30-G3", "PM-T30 with a falling bar: +20 at Q12, +10 from Q16.", { elecThreshold: 30, elecThresholdByQ: [[12, 20], [16, 10]] }),
  "PM-T20": pm("PM-T20", "PM with the election bar at +20.", { elecThreshold: 20 }),
  "PM-T20-G": pm("PM-T20-G", "PM-T20 with the plurality guard from Q12.", { elecThreshold: 20, pluralityFromQ: 12 }),
  "PM-G1b": pm("PM-G1b", "PM; from Q12 fallback votes abstain and the most player votes (≥ 3) wins.", { pluralityFromQ: 12, pluralityAbstain: true, pluralityMin: 3 }),
  "PM-G2": pm("PM-G2", "PM with falling seats: 6 at Q12, 5 at Q16, 4 from Q20.", { elecSeatsByQ: [[12, 6], [16, 5], [20, 4]] }),
  "PM-T20-G1b": pm("PM-T20-G1b", "PM-T20; from Q12 fallback votes abstain and the most player votes (≥ 3) wins.", { elecThreshold: 20, pluralityFromQ: 12, pluralityAbstain: true, pluralityMin: 3 }),
  "PM-T30-G1b": pm("PM-T30-G1b", "PM-T30; from Q12 fallback votes abstain and the most votes (≥ 3) wins.", { elecThreshold: 30, pluralityFromQ: 12, pluralityAbstain: true, pluralityMin: 3 }),
};

/** Ablations on any base: `${base}~noDark`, `~noLevers`, `~nc3`, `~nc5`, `~noNC`, `~noNom`. */
export function ruleOf(id: string): SimVariant | undefined {
  const [b, ...mods] = id.split("~");
  const base = MAYOR_RULES[b!];
  if (!base) return undefined;
  if (!mods.length) return base;
  const dp = { ...(base.dp ?? {}) } as Record<string, unknown>;
  for (const m of mods) {
    if (m === "noDark") dp.dark = false;
    else if (m === "noLevers") dp.levers = false;
    else if (m === "nc3") dp.ncSeats = 3;
    else if (m === "nc5") dp.ncSeats = 5;
    else if (m === "noNC") dp.noConf = false;
    else if (m === "noNom") dp.wardNominate = false;
    else if (m === "noFaresCredit") dp.lvFaresCredit = 0;
    else throw new Error(`unknown ablation ${m}`);
  }
  return { ...base, id, text: `${base.text} [${mods.join(", ")}]`, dp };
}
