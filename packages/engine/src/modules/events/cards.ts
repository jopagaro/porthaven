/**
 * The three decks of GAME_DESIGN §17 as data. Effects are implemented in
 * ./effects.ts, keyed by deck and card number.
 */
export interface CardData {
  /** Card number within its deck, 1-based (as printed in §17). */
  n: number;
  title: string;
  text: string;
}

export const GAZETTE_CARDS: readonly CardData[] = [
  { n: 1, title: "HARBOUR FIRE AT PIER 7", text: "The Harbour Fire disaster strikes immediately." },
  { n: 2, title: "TRAMWAY WORKERS WALK OUT", text: "Tram squares charge nothing this round. PTC −10%." },
  { n: 3, title: "ROYAL VISIT ANNOUNCED", text: "Embassy Row & Crown Heights LVI +5%. Mood +5." },
  {
    n: 4,
    title: "TYPHOID SCARE IN OLD MARKET",
    text: "If Waterworks upkeep was skipped last quarter: an outage, and the holder is sued. Otherwise PWW +5%.",
  },
  { n: 5, title: "FOUNDRY WINS NAVAL CONTRACT", text: "FSI earnings +40% next quarter." },
  {
    n: 6,
    title: "GAZETTE EXPOSES COUNCILLOR",
    text: "A random Corrupt councillor resigns; a by-election follows next quarter. Anyone who bribed them: scandal +10.",
  },
  { n: 7, title: "RUN ON THE MERCHANT BANK", text: "MBP −20%. Margin maintenance rises to 40% this turn." },
  { n: 8, title: "COLD SNAP GRIPS CITY", text: "GLC +15%. Every ward under a Gouging rent policy strikes at once." },
  { n: 9, title: "SPECULATIVE MANIA", text: "σ doubles for one quarter. All stocks +5%." },
  { n: 10, title: "UNIVERSITY RECEIVES ENDOWMENT", text: "University Heights LVI +8%." },
  { n: 11, title: "DOCKERS UNIONISE", text: "HSL wage bill +ƒ100 permanently. Docks rent policy is capped at Firm." },
  { n: 12, title: "AIRSHIP MAST PROPOSED", text: "The Airship Mast Infrastructure Bill is tabled automatically." },
  { n: 13, title: "TREASURER MISSING, BOOKS \"MISPLACED\"", text: "The seat with the highest net worth is audited." },
  { n: 14, title: "CRIME WAVE IN THE FOUNDRY", text: "Foundry crime +2." },
];

export const MEMO_CARDS: readonly CardData[] = [
  { n: 1, title: "Exchequer Raises Base Rate", text: "+1 percentage point now (outside the 0.5 cap)." },
  { n: 2, title: "Exchequer Cuts Base Rate", text: "−1 percentage point now." },
  { n: 3, title: "Notice of Audit", text: "You are Audited." },
  { n: 4, title: "Housing Subsidy", text: "Collect ƒ25 per Terrace and Tenement you own." },
  { n: 5, title: "Luxury Surcharge", text: "Pay ƒ50 per Tower you own." },
  {
    n: 6,
    title: "Public Works Tender",
    text: "A sealed auction among all seats for a city contract. The winner pays their bid now and receives ƒ150 per quarter for 4 quarters. FSI +5%.",
  },
  { n: 7, title: "Capital Gains Bill Tabled", text: "Added to the next agenda." },
  { n: 8, title: "Census Reassessment", text: "Every ward's LVI is randomly adjusted ±5%, and land tax is recalculated." },
  { n: 9, title: "Commendation for Civic Service", text: "Reputation +5, scandal −10, and the Celebrated condition." },
  { n: 10, title: "Summons to Chancery", text: "Advance to the Court of Chancery (collect the stipend if you pass the Customs House)." },
  { n: 11, title: "Import Tariff Imposed", text: "HSL −10%, FSI +5%." },
  {
    n: 12,
    title: "Ministry Requisition",
    text: "The Ministry compulsorily buys your cheapest undeveloped deed at 110% of list. You may appeal (an exact claim).",
  },
  {
    n: 13,
    title: "Clerical Error in Your Favour",
    text: "Collect ƒ100. A registered contract is created automatically: you repay ƒ100 to the Ministry in 4 quarters.",
  },
  { n: 14, title: "Cycle Advisory", text: "The current phase's chance of advancing ±15% for one quarter. Only you know which way." },
];

/**
 * Market Tips (§17.3). `ticker: null` + `randomTicker` means the tip names a
 * random listed company when drawn. `kind` selects the effect.
 */
export interface TipData extends CardData {
  kind: "earnings" | "takeover" | "rate" | "short" | "dirtyMoney";
  ticker: string | null;
  magnitudeBp: number | null;
}

export const TIP_CARDS: readonly TipData[] = [
  { n: 1, kind: "earnings", ticker: "PTC", magnitudeBp: 2500, title: "Tip", text: "PTC ridership will beat forecast." },
  { n: 2, kind: "earnings", ticker: "PWW", magnitudeBp: -2000, title: "Tip", text: "A pipe audit is coming at the Waterworks." },
  { n: 3, kind: "earnings", ticker: "GLC", magnitudeBp: -1500, title: "Tip", text: "GLC directors are quietly selling." },
  { n: 4, kind: "earnings", ticker: "FSI", magnitudeBp: 3000, title: "Tip", text: "FSI is about to land a big order." },
  { n: 5, kind: "earnings", ticker: "HSL", magnitudeBp: -2500, title: "Tip", text: "HSL has unreported hull losses." },
  { n: 6, kind: "earnings", ticker: "MBP", magnitudeBp: -2000, title: "Tip", text: "MBP is sitting on bad loans." },
  { n: 7, kind: "earnings", ticker: "PGZ", magnitudeBp: 2000, title: "Tip", text: "PGZ circulation is surging." },
  { n: 8, kind: "earnings", ticker: "CHR", magnitudeBp: 2000, title: "Tip", text: "CHR's land bank will be revalued upward." },
  { n: 9, kind: "takeover", ticker: null, magnitudeBp: 1500, title: "Tip", text: "A takeover bid for {ticker} is being prepared." },
  { n: 10, kind: "rate", ticker: null, magnitudeBp: 100, title: "Tip", text: "The Exchequer will surprise markets next quarter ({direction})." },
  { n: 11, kind: "short", ticker: null, magnitudeBp: null, title: "Tip", text: "Someone at this table is short {ticker}." },
  { n: 12, kind: "dirtyMoney", ticker: null, magnitudeBp: 1000, title: "Tip", text: "The Harbourmaster is buying {ticker} with dirty money." },
];

export function cardData(deck: "gazette" | "memo", n: number): CardData {
  const c = (deck === "gazette" ? GAZETTE_CARDS : MEMO_CARDS)[n - 1];
  if (!c) throw new RangeError(`no ${deck} card ${n}`);
  return c;
}

export function tipData(n: number): TipData {
  const c = TIP_CARDS[n - 1];
  if (!c) throw new RangeError(`no tip card ${n}`);
  return c;
}

export const DECK_SIZE = { gazette: GAZETTE_CARDS.length, memo: MEMO_CARDS.length, tip: TIP_CARDS.length } as const;
