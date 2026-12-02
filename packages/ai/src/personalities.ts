/**
 * The seven AI magnates of GAME_DESIGN §16.4, the neutral "standard" magnate
 * the leverage test is built on (ECONOMY_MATH §14.1), and the four difficulty
 * levels.
 *
 * Weights are florin-equivalent multipliers (see types.ts). The bid
 * multipliers mirror the engine's PERSONALITY_BID_MULT (property/constants),
 * which the engine's own §3.4 auction bidder reads from the seat's
 * `personality` string; ids here match those keys.
 */
import type { MacroPhase } from "./engine";
import type { Brain, Difficulty, LeverageRule, Personality, RivalId, Temper, TemperId, Weights } from "./types";

const W = (w: Partial<Weights>): Weights => ({
  netWorth: 1,
  liquidity: 0.6,
  charter: 1,
  influence: 0.2,
  rating: 0.5,
  scandal: 8,
  blockLeader: 0.3,
  risk: 0.3,
  ...w,
});

/** The neutral magnate: buys, builds and trades the same way at every leverage target. */
export function standardPersonality(leverage: LeverageRule = { kind: "fixed", targetBp: 4000 }, id = "standard"): Personality {
  return {
    id,
    name: "Standard magnate",
    style: "Buys, builds and parks spare cash in shares; borrows to a target leverage.",
    configPersonality: null,
    weights: W({}),
    bidMult: 1,
    utilityBidMult: 1,
    leverage,
    stocks: "diversified",
    equityCapBp: 3000,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "self",
    lobbyCapCents: 0,
    litigation: 0.3,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 5000,
    buildAppetite: 1,
  };
}

export const RIVALS: Readonly<Record<RivalId, Personality>> = {
  ashgrove: {
    id: "ashgrove",
    name: "Baron Ashgrove",
    style: "Land hoarder. Sells a deed only at a steep premium, borrows heavily to develop.",
    configPersonality: "ashgrove",
    weights: W({ netWorth: 1, charter: 1.5, liquidity: 0.4, risk: 0.15, influence: 0.3, blockLeader: 0.4 }),
    bidMult: 1.3,
    utilityBidMult: 1,
    leverage: { kind: "fixed", targetBp: 5000 },
    stocks: "none",
    equityCapBp: 0,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "zoning",
    lobbyCapCents: 15000,
    litigation: 0.2,
    harbourmaster: "lastResort",
    sellsDeeds: true,
    deedPremium: 2,
    bufferQuarters: 1,
    rentReserveBp: 3000,
    buildAppetite: 1.1,
    temper: "landlord",
  },
  vell: {
    id: "vell",
    name: "Mrs. Vell",
    style: "Value investor. Buys stocks in busts, hates debt.",
    configPersonality: "vell",
    weights: W({ netWorth: 1, liquidity: 0.8, charter: 1, risk: 0.5, rating: 1, scandal: 15 }),
    bidMult: 0.9,
    utilityBidMult: 1,
    leverage: { kind: "fixed", targetBp: 0 },
    stocks: "value",
    equityCapBp: 2500,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "self",
    lobbyCapCents: 0,
    litigation: 0.2,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 5000,
    buildAppetite: 1.2,
    temper: "prudent",
  },
  corran: {
    id: "corran",
    name: "\"Lucky\" Corran",
    style: "Speculator. Margin, momentum, frequent default risk. A Harbourmaster regular.",
    configPersonality: "corran",
    weights: W({ netWorth: 1.2, liquidity: 0.25, charter: 0.8, risk: 0, rating: 0.1, scandal: 3 }),
    bidMult: 1.15,
    utilityBidMult: 1,
    leverage: { kind: "max" },
    stocks: "momentum",
    equityCapBp: 8000,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "self",
    lobbyCapCents: 0,
    litigation: 0.3,
    harbourmaster: "regular",
    sellsDeeds: true,
    bufferQuarters: 0.5,
    rentReserveBp: 1500,
    buildAppetite: 1,
    temper: "agitator",
  },
  brask: {
    id: "brask",
    name: "Councillor Brask",
    style: "Political. Buys influence and tables motions against the leader.",
    configPersonality: "brask",
    weights: W({ influence: 1.2, blockLeader: 1.2, scandal: 4 }),
    bidMult: 1,
    utilityBidMult: 1,
    leverage: { kind: "fixed", targetBp: 4000 },
    stocks: "diversified",
    equityCapBp: 2000,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "kingmaker",
    lobbyCapCents: 30000,
    litigation: 0.3,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 5000,
    buildAppetite: 1,
    temper: "boss",
  },
  hollis: {
    id: "hollis",
    name: "The Hollis Trust",
    style: "Conservative bond-buyer. Lends to everyone at high rates.",
    configPersonality: "hollis",
    weights: W({ liquidity: 0.8, risk: 0.6, rating: 1.2, scandal: 15, charter: 1 }),
    bidMult: 0.8,
    utilityBidMult: 1,
    leverage: { kind: "fixed", targetBp: 2500 },
    stocks: "none",
    equityCapBp: 0,
    bonds: true,
    lender: "fair",
    lenderPremiumBp: 400,
    politics: "self",
    lobbyCapCents: 0,
    litigation: 0.5,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 6000,
    buildAppetite: 1.1,
    temper: "steward",
  },
  sol: {
    id: "sol",
    name: "Dmitri Sol",
    style: "Litigator. Writes tricky contracts and sues often.",
    configPersonality: "sol",
    weights: W({ blockLeader: 0.6, scandal: 5 }),
    bidMult: 1,
    utilityBidMult: 1,
    leverage: { kind: "fixed", targetBp: 4000 },
    stocks: "diversified",
    equityCapBp: 2000,
    bonds: false,
    lender: "tricky",
    lenderPremiumBp: 100,
    politics: "self",
    lobbyCapCents: 0,
    litigation: 1,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 5000,
    buildAppetite: 1,
    temper: "prosecutor",
  },
  marchetti: {
    id: "marchetti",
    name: "Widow Marchetti",
    style: "Utility collector. Rate cases every year.",
    configPersonality: "marchetti",
    weights: W({ influence: 0.6, risk: 0.4 }),
    bidMult: 1,
    utilityBidMult: 1.4,
    leverage: { kind: "fixed", targetBp: 3000 },
    stocks: "utility",
    equityCapBp: 5000,
    bonds: false,
    lender: "none",
    lenderPremiumBp: 0,
    politics: "utility",
    lobbyCapCents: 15000,
    litigation: 0.3,
    harbourmaster: "never",
    sellsDeeds: true,
    bufferQuarters: 1.5,
    rentReserveBp: 5000,
    buildAppetite: 1,
    temper: "utility",
  },
};

export const RIVAL_IDS: readonly RivalId[] = ["ashgrove", "vell", "corran", "brask", "hollis", "sol", "marchetti"];

export const DIFFICULTIES: Readonly<Record<Difficulty["id"], Difficulty>> = {
  easy: { id: "easy", beliefNoise: 0.6, temperature: 0.5, lapseBp: 2000, horizonQuarters: 4 },
  normal: { id: "normal", beliefNoise: 0.3, temperature: 0.2, lapseBp: 700, horizonQuarters: 6 },
  hard: { id: "hard", beliefNoise: 0.1, temperature: 0.05, lapseBp: 150, horizonQuarters: 8 },
  master: { id: "master", beliefNoise: 0, temperature: 0, lapseBp: 0, horizonQuarters: 8 },
};

/** The cycle-reader's L* by believed phase (ECONOMY_MATH §14.1: up in Recovery/Expansion, down in Overheating/Contraction). */
export const CYCLE_READER_BP: Record<MacroPhase, number> = {
  recovery: 7000,
  expansion: 6000,
  boom: 4000,
  overheating: 1500,
  contraction: 1000,
  bust: 3500,
};

export type LeveragePolicyId = "L0" | "L20" | "L40" | "L60" | "L80" | "Lmax" | "cycle";
export const LEVERAGE_POLICY_IDS: readonly LeveragePolicyId[] = ["L0", "L20", "L40", "L60", "L80", "Lmax", "cycle"];

/** The §14.1 test policies: identical magnates that differ only in their target leverage rule. */
export function leveragePolicy(id: LeveragePolicyId): Personality {
  switch (id) {
    case "Lmax":
      return standardPersonality({ kind: "max" }, id);
    case "cycle":
      return standardPersonality({ kind: "cycle", byPhaseBp: { ...CYCLE_READER_BP } }, id);
    default:
      return standardPersonality({ kind: "fixed", targetBp: Number(id.slice(1)) * 100 }, id);
  }
}

export function rivalBrain(id: RivalId, difficulty: Difficulty["id"] = "normal"): Brain {
  return { personality: RIVALS[id], difficulty: DIFFICULTIES[difficulty] };
}

export function makeBrain(personality: Personality, difficulty: Difficulty["id"] = "master"): Brain {
  return { personality, difficulty: DIFFICULTIES[difficulty] };
}

/**
 * The political tempers (rules edition 3, docs/MAYORALTY.md §4.4). Corran stirs unrest for a snap
 * election; Sol uses Investigations; Hollis defends the sitting Mayor; Brask runs the machine;
 * Ashgrove wins the wards and buys the Crown Club; Marchetti works the utilities; Vell and Hollis
 * never pick up the telephone.
 */
export const TEMPERS: Readonly<Record<TemperId, Temper>> = {
  landlord: { id: "landlord", ambition: 0.6, pointFlorins: 4, chairs: ["CHR", "PGZ"], maxChairs: 1, chairsFrom: 2, dark: { strike: true, arson: false, police: true }, noConfidence: true, stirsUnrest: false, investigates: false, defendsMayor: false, machine: false, nominee: ["developer"], block: 0.8 },
  prudent: { id: "prudent", ambition: 0.4, pointFlorins: 3, chairs: ["PGZ", "MBP"], maxChairs: 1, chairsFrom: Infinity, dark: { strike: false, arson: false, police: false }, noConfidence: true, stirsUnrest: false, investigates: false, defendsMayor: false, machine: false, nominee: ["reformer"], block: 0.6 },
  agitator: { id: "agitator", ambition: 0.7, pointFlorins: 3, chairs: ["FSI", "HSL", "PTC"], maxChairs: 1, chairsFrom: 6, dark: { strike: true, arson: true, police: true }, noConfidence: true, stirsUnrest: true, investigates: false, defendsMayor: false, machine: false, nominee: ["populist"], block: 0.7 },
  boss: { id: "boss", ambition: 0.9, pointFlorins: 6, chairs: ["PGZ", "MBP", "CHR"], maxChairs: 1, chairsFrom: 6, dark: { strike: true, arson: false, police: true }, noConfidence: true, stirsUnrest: false, investigates: true, defendsMayor: false, machine: true, nominee: ["machine"], block: 1.2 },
  steward: { id: "steward", ambition: 0.4, pointFlorins: 4, chairs: ["MBP", "PGZ"], maxChairs: 1, chairsFrom: Infinity, dark: { strike: false, arson: false, police: false }, noConfidence: false, stirsUnrest: false, investigates: false, defendsMayor: true, machine: false, nominee: ["developer"], block: 1 },
  prosecutor: { id: "prosecutor", ambition: 0.6, pointFlorins: 4, chairs: ["PGZ"], maxChairs: 1, chairsFrom: 2, dark: { strike: false, arson: false, police: true }, noConfidence: true, stirsUnrest: false, investigates: true, defendsMayor: false, machine: false, nominee: ["reformer"], block: 1 },
  utility: { id: "utility", ambition: 0.5, pointFlorins: 4, chairs: ["PWW", "GLC", "PTC"], maxChairs: 2, chairsFrom: Infinity, dark: { strike: false, arson: false, police: true }, noConfidence: true, stirsUnrest: false, investigates: false, defendsMayor: false, machine: false, nominee: ["developer"], block: 0.7 },
  neutral: { id: "neutral", ambition: 0.5, pointFlorins: 4, chairs: ["PGZ", "CHR"], maxChairs: 1, chairsFrom: Infinity, dark: { strike: false, arson: false, police: false }, noConfidence: true, stirsUnrest: false, investigates: false, defendsMayor: false, machine: false, nominee: ["developer"], block: 0.8 },
};

export function temperOf(p: Personality): Temper {
  return TEMPERS[p.temper ?? "neutral"];
}
