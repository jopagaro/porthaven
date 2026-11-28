/**
 * Rival balance (sim-only): who wins 4-seat games by personality and by difficulty,
 * whether the difficulty levels are ordered, and how a plain human-like bot fares
 * against three rivals. The CLI is balance-cli.ts; the report is
 * reports/rivals-balance-<date>.md (analyst notes are added by hand under the marker).
 *
 * Every schedule uses common random numbers: a seed is played once per rotation of the
 * seat line-up, so a label's results differ from another's by strategy, not dice.
 */
import { DIFFICULTIES, RIVALS, RIVAL_IDS, standardPersonality, type Brain, type Difficulty, type RivalId } from "../../ai/src/index";
import { isBot, type BotId } from "./bots";
import { engine, playGame, type GameOutcome, type SeatSpec } from "./game";
import { variantEngine, variantPersonality, type VariantId } from "./variants";
import type { SeatId } from "@lien/engine";

export type DifficultyId = Difficulty["id"];
export const DIFFICULTY_ORDER: readonly DifficultyId[] = ["easy", "normal", "hard", "master"];
/** The client's names for the difficulty levels (client/src/game/charter.ts DIFFICULTY_IDS). */
export const DIFFICULTY_NAME: Readonly<Record<DifficultyId, string>> = { easy: "Clerk", normal: "Broker", hard: "Magnate", master: "Tycoon" };

/** One seat of a balance job: a rival or the standard magnate at a difficulty, or a bot. */
export interface BalanceSeat {
  /** Rival id, "standard", or a bot id. */
  who: string;
  difficulty: DifficultyId;
}

export interface BalanceJob {
  id: number;
  /** Section key, e.g. "rivals|normal", "ladder|ashgrove", "bot|plain|normal|trio". */
  tag: string;
  seed: number;
  block: number;
  rotation: number;
  /** Rotations per block (a block is complete when all were played). */
  rotations: number;
  seats: BalanceSeat[];
  instantVictories: Array<"mayor" | "monopolist">;
  maxQuarters: number;
  /** Sim-only AI behaviour variant (variants.ts). Default "none". */
  variant?: VariantId;
}

export interface BalanceResult {
  job: BalanceJob;
  outcome: GameOutcome;
}

const nameOf = (who: string) => (who === "standard" ? "Standard magnate" : RIVALS[who as RivalId]?.name ?? `bot:${who}`);

export function seatSpec(s: BalanceSeat, variant: VariantId = "none"): SeatSpec {
  if (isBot(s.who)) return { label: s.who, bot: s.who as BotId, difficulty: "-" };
  const base = s.who === "standard" ? standardPersonality(undefined, "standard") : RIVALS[s.who as RivalId];
  if (!base) throw new Error(`unknown seat ${s.who}`);
  const personality = variantPersonality(base, variant);
  const brain: Brain = { personality, difficulty: DIFFICULTIES[s.difficulty] };
  return { label: s.who, brain, difficulty: s.difficulty };
}

export function runBalanceJob(job: BalanceJob): BalanceResult {
  const ai = job.seats.map((s, i) => (isBot(s.who) ? null : (`s${i}` as SeatId))).filter((s): s is SeatId => s !== null);
  const v = job.variant ?? "none";
  const outcome = playGame({ seed: job.seed, seats: job.seats.map((s) => seatSpec(s, v)), instantVictories: job.instantVictories, maxQuarters: job.maxQuarters, maxActions: 2_000_000, ...(v !== "none" ? { engine: variantEngine(engine, v, ai) } : {}) });
  return { job, outcome };
}

// ------------------------------------------------------------------ Schedules

const seedOf = (base: number, b: number) => (base + b * 7919) >>> 0;
const strides = (p: number) => Array.from({ length: Math.max(1, Math.floor(p / 2)) }, (_, k) => k + 1);

interface Common {
  blocks: number;
  seedBase: number;
  startId: number;
  instantVictories: Array<"mayor" | "monopolist">;
  maxQuarters: number;
  variant?: VariantId;
}

const extra = (c: Common) => (c.variant && c.variant !== "none" ? { variant: c.variant } : {});

/** The seven rivals rotated through 4 seats, everyone at one difficulty. 7 rotations per block. */
export function rivalsSchedule(d: DifficultyId, c: Common, tag = `rivals|${d}`): BalanceJob[] {
  const P = RIVAL_IDS.length;
  const ks = strides(P);
  const out: BalanceJob[] = [];
  let id = c.startId;
  for (let b = 0; b < c.blocks; b++) {
    const k = ks[b % ks.length]!;
    for (let r = 0; r < P; r++)
      out.push({ id: id++, tag, seed: seedOf(c.seedBase, b), block: b, rotation: r, rotations: P, seats: Array.from({ length: 4 }, (_, i) => ({ who: RIVAL_IDS[(r + i * k) % P]!, difficulty: d })), instantVictories: c.instantVictories, maxQuarters: c.maxQuarters, ...extra(c) });
  }
  return out;
}

/** One personality in all four seats, the four difficulties rotated through the seats. 4 rotations per block. */
export function ladderSchedule(who: string, c: Common): BalanceJob[] {
  const out: BalanceJob[] = [];
  let id = c.startId;
  for (let b = 0; b < c.blocks; b++)
    for (let r = 0; r < 4; r++)
      out.push({ id: id++, tag: `ladder|${who}`, seed: seedOf(c.seedBase, b), block: b, rotation: r, rotations: 4, seats: Array.from({ length: 4 }, (_, i) => ({ who, difficulty: DIFFICULTY_ORDER[(r + i) % 4]! })), instantVictories: c.instantVictories, maxQuarters: c.maxQuarters, ...extra(c) });
  return out;
}

/** Every 3-rival subset of the seven, in a fixed order (35). */
export function trios(): RivalId[][] {
  const out: RivalId[][] = [];
  for (let a = 0; a < 7; a++) for (let b = a + 1; b < 7; b++) for (let c = b + 1; c < 7; c++) out.push([RIVAL_IDS[a]!, RIVAL_IDS[b]!, RIVAL_IDS[c]!]);
  return out;
}

/**
 * A bot against three rivals at one difficulty. The bot's seat rotates through all four
 * positions (the rivals keep their cyclic order), 4 rotations per block. `trio` fixed
 * (the client's default charter: Ashgrove, Vell, Corran) or "all": block b plays trio b mod 35.
 */
export function botSchedule(bot: BotId, d: DifficultyId, trio: RivalId[] | "all", c: Common, tagPrefix = "bot"): BalanceJob[] {
  const all = trios();
  const out: BalanceJob[] = [];
  let id = c.startId;
  for (let b = 0; b < c.blocks; b++) {
    const t = trio === "all" ? all[b % all.length]! : trio;
    for (let r = 0; r < 4; r++) {
      const seats: BalanceSeat[] = [];
      let k = 0;
      for (let i = 0; i < 4; i++) seats.push(i === r ? { who: bot, difficulty: d } : { who: t[(k++ + r) % 3]!, difficulty: d });
      out.push({ id: id++, tag: `${tagPrefix}|${bot}|${d}|${trio === "all" ? "all" : "default"}`, seed: seedOf(c.seedBase, b), block: b, rotation: r, rotations: 4, seats, instantVictories: c.instantVictories, maxQuarters: c.maxQuarters, ...extra(c) });
    }
  }
  return out;
}

/** Keep complete blocks only. */
export function completeBlocks(rs: BalanceResult[]): BalanceResult[] {
  const by = new Map<string, BalanceResult[]>();
  for (const r of rs) by.set(`${r.job.tag}|${r.job.block}`, [...(by.get(`${r.job.tag}|${r.job.block}`) ?? []), r]);
  return [...by.values()].filter((b) => new Set(b.map((x) => x.job.rotation)).size === b[0]!.job.rotations).flat();
}

// ------------------------------------------------------------------ Stats

export interface LabelStats {
  key: string;
  n: number;
  wins: number;
  winRate: number;
  /** Wilson 95% interval on the win rate. */
  lo: number;
  hi: number;
  bankruptRate: number;
  meanBankruptQ: number | null;
  /** Diagnostics (means over seat-games; Q8 means over seats solvent at Q8). */
  deedsBought: number;
  auctionsWon: number;
  /** Paid ÷ list on auctions won. */
  auctionPremium: number | null;
  deedsQ8: number | null;
  chartersQ8: number | null;
  levelsQ8: number | null;
  meanLeverage: number;
  equityShare: number;
  hmLoans: number;
  /** Wins by instant victory (mayor / monopolist). */
  instantWins: number;
}

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n;
  const den = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / den;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / den;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const meanOrNull = (xs: Array<number | null>) => {
  const v = xs.filter((x): x is number => x !== null);
  return v.length ? mean(v) : null;
};

/**
 * Stats per key, where `keyOf` maps a seat (label, difficulty) to a group key (null = skip).
 * Every game counts (unfinished games are no one's win), so the win rates of a table
 * sum to the finished share.
 */
export function labelStats(rs: BalanceResult[], keyOf: (label: string, difficulty: string | undefined) => string | null): LabelStats[] {
  const ok = rs.filter((r) => !r.outcome.error);
  const rows = new Map<string, Array<{ r: BalanceResult; s: GameOutcome["seats"][number] }>>();
  for (const r of ok)
    for (const s of r.outcome.seats) {
      const k = keyOf(s.label, s.difficulty);
      if (k === null) continue;
      rows.set(k, [...(rows.get(k) ?? []), { r, s }]);
    }
  return [...rows.entries()].map(([key, xs]) => {
    const wins = xs.filter(({ r, s }) => r.outcome.winner === s.seat);
    const [lo, hi] = wilson(wins.length, xs.length);
    const bk = xs.filter(({ s }) => s.bankrupt);
    const spend = xs.reduce((a, { s }) => a + s.auctionSpend, 0);
    const list = xs.reduce((a, { s }) => a + s.auctionList, 0);
    return {
      key,
      n: xs.length,
      wins: wins.length,
      winRate: wins.length / Math.max(1, xs.length),
      lo,
      hi,
      bankruptRate: bk.length / Math.max(1, xs.length),
      meanBankruptQ: bk.length ? mean(bk.map(({ s }) => s.bankruptQuarter ?? 0)) : null,
      deedsBought: mean(xs.map(({ s }) => s.deedsBought)),
      auctionsWon: mean(xs.map(({ s }) => s.auctionsWon)),
      auctionPremium: list > 0 ? spend / list : null,
      deedsQ8: meanOrNull(xs.map(({ s }) => s.deedsQ8)),
      chartersQ8: meanOrNull(xs.map(({ s }) => s.chartersQ8)),
      levelsQ8: meanOrNull(xs.map(({ s }) => s.levelsQ8)),
      meanLeverage: mean(xs.map(({ s }) => s.meanLeverage)),
      equityShare: mean(xs.map(({ s }) => s.equityShare)),
      hmLoans: mean(xs.map(({ s }) => s.harbourmasterLoans)),
      instantWins: wins.filter(({ r }) => r.outcome.reason !== "last solvent magnate").length,
    };
  });
}

export interface GameStats {
  games: number;
  errors: number;
  finished: number;
  unfinished: number;
  instant: number;
  medianQuarters: number | null;
}

export function gameStats(rs: BalanceResult[]): GameStats {
  const ok = rs.filter((r) => !r.outcome.error);
  const fin = ok.filter((r) => !r.outcome.unfinished);
  const qs = fin.map((r) => r.outcome.quarters).sort((a, b) => a - b);
  return {
    games: rs.length,
    errors: rs.length - ok.length,
    finished: fin.length,
    unfinished: ok.length - fin.length,
    instant: fin.filter((r) => r.outcome.reason !== "last solvent magnate").length,
    medianQuarters: qs.length ? qs[(qs.length - 1) >> 1]! : null,
  };
}

// ------------------------------------------------------------------ Report

const pc = (x: number) => `${(x * 100).toFixed(1)}%`;
const f1 = (x: number | null) => (x === null ? "–" : x.toFixed(1));
const f2 = (x: number | null) => (x === null ? "–" : x.toFixed(2));

function statsTable(stats: LabelStats[], order: string[], name: (k: string) => string, fair: number): string {
  const out = [
    `| | Seat-games | Wins | Win rate (95% CI) | Win index | Bankrupt | Instant wins | Deeds bought | Auctions won (paid ÷ list) | Deeds / charters / levels at Q8 | Mean leverage | Equity share | Harbourmaster loans |`,
    "|---|---:|---:|---|---:|---:|---:|---:|---|---|---:|---:|---:|",
  ];
  for (const k of order) {
    const s = stats.find((x) => x.key === k);
    if (!s) continue;
    out.push(
      `| ${name(k)} | ${s.n} | ${s.wins} | ${pc(s.winRate)} (${pc(s.lo)}–${pc(s.hi)}) | ${(s.winRate / fair).toFixed(2)} | ${pc(s.bankruptRate)} | ${s.instantWins} | ${f1(s.deedsBought)} | ${f1(s.auctionsWon)} (${f2(s.auctionPremium)}) | ${f1(s.deedsQ8)} / ${f2(s.chartersQ8)} / ${f1(s.levelsQ8)} | ${pc(s.meanLeverage)} | ${pc(s.equityShare)} | ${f2(s.hmLoans)} |`,
    );
  }
  return out.join("\n");
}

function gamesLine(g: GameStats): string {
  return `${g.games - g.errors} games${g.errors ? ` (+${g.errors} errors)` : ""}: ${pc(g.finished / Math.max(1, g.games - g.errors))} finished (${g.instant} by an instant victory), median ${g.medianQuarters ?? "–"} quarters among finished games; ${g.unfinished} unfinished at the cap count for no one.`;
}

export interface BalanceInput {
  date: string;
  wallSeconds: number;
  workers: number;
  cap: number;
  notes: string[];
  results: BalanceResult[];
  /** Label for the AI build the run used (e.g. "before fix" / "after fix"). */
  build?: string;
}

export function buildBalanceReport(input: BalanceInput): string {
  const rs = completeBlocks(input.results);
  const by = (pred: (t: string) => boolean) => rs.filter((r) => pred(r.job.tag));
  const out: string[] = [];
  out.push(`# Rival balance — ${input.date}`);
  out.push("");
  out.push(`Generated by \`packages/sim\` (\`npm run sim:balance -w @lien/sim\`)${input.build ? ` with the ${input.build} AI` : ""}: ${rs.length} four-seat games in ${(input.wallSeconds / 60).toFixed(1)} minutes on ${input.workers} worker threads. Rules as the client sets them up by default: everyone starts with ƒ2,000 and nothing else, Harbourmaster and bribery on, modern mortgages, **Mayor and Monopolist instant victories on** (the default charter's), last magnate standing otherwise, no time limit. The harness stops a game still running at Q${input.cap}; such a game is *unfinished* and counts as no one's win. Difficulty names: ${DIFFICULTY_ORDER.map((d) => `${DIFFICULTY_NAME[d]} = \`${d}\``).join(", ")}. A *win index* of 1.00 is a fair share (win rate × 4 seats).`);
  out.push("");
  for (const n of input.notes) out.push(`> ${n}`);
  if (input.notes.length) out.push("");
  out.push("<!-- ANALYST NOTES -->");
  out.push("");

  // 1. Rivals by difficulty.
  const diffs = DIFFICULTY_ORDER.filter((d) => by((t) => t === `rivals|${d}`).length);
  if (diffs.length) {
    out.push("## 1. The seven rivals, rotated through four seats, at each difficulty");
    out.push("");
    out.push("Every block is one seed played seven times, rotating the seven rivals through the four seats (every rival sits every seat; strides vary across blocks so every pair meets).");
    out.push("");
    out.push(`| Rival | ${diffs.map((d) => `${DIFFICULTY_NAME[d]}`).join(" | ")} |`);
    out.push(`|---|${diffs.map(() => "---:").join("|")}|`);
    const st = diffs.map((d) => labelStats(by((t) => t === `rivals|${d}`), (l) => l));
    for (const id of RIVAL_IDS) out.push(`| ${nameOf(id)} | ${st.map((s) => { const x = s.find((y) => y.key === id); return x ? `${pc(x.winRate)} (idx ${(x.winRate * 4).toFixed(2)}, ${pc(x.bankruptRate)} bk)` : "–"; }).join(" | ")} |`);
    out.push(`| *games finished* | ${diffs.map((d) => { const g = gameStats(by((t) => t === `rivals|${d}`)); return `${pc(g.finished / Math.max(1, g.games - g.errors))} of ${g.games - g.errors}`; }).join(" | ")} |`);
    out.push("");
    for (const d of diffs) {
      const sub = by((t) => t === `rivals|${d}`);
      out.push(`### ${DIFFICULTY_NAME[d]} (\`${d}\`)`);
      out.push("");
      out.push(gamesLine(gameStats(sub)));
      out.push("");
      out.push(statsTable(labelStats(sub, (l) => l), [...RIVAL_IDS], nameOf, 0.25));
      out.push("");
    }
  }
  const offs = by((t) => t.startsWith("rivals-noiv|"));
  if (offs.length) {
    out.push("### Broker without instant victories (paired seeds)");
    out.push("");
    out.push(gamesLine(gameStats(offs)));
    out.push("");
    out.push(statsTable(labelStats(offs, (l) => l), [...RIVAL_IDS], nameOf, 0.25));
    out.push("");
  }

  // 2. Difficulty ladder.
  const ladders = [...new Set(by((t) => t.startsWith("ladder|")).map((r) => r.job.tag.split("|")[1]!))];
  if (ladders.length) {
    out.push("## 2. Are the difficulty levels ordered? (one personality in all four seats, one seat per difficulty)");
    out.push("");
    out.push("Each block is one seed played four times, rotating Clerk, Broker, Magnate and Tycoon through the four seats; every seat holds the same personality, so only the difficulty differs. A well-ordered ladder reads Clerk < Broker < Magnate < Tycoon.");
    out.push("");
    out.push(`| Personality | ${DIFFICULTY_ORDER.map((d) => DIFFICULTY_NAME[d]).join(" | ")} | Ordered? | Games finished |`);
    out.push(`|---|${DIFFICULTY_ORDER.map(() => "---:").join("|")}|---|---:|`);
    const pooled: BalanceResult[] = [];
    for (const who of ladders) {
      const sub = by((t) => t === `ladder|${who}`);
      pooled.push(...sub);
      const st = labelStats(sub, (_, d) => d ?? null);
      const rates = DIFFICULTY_ORDER.map((d) => st.find((x) => x.key === d));
      const ordered = rates.every((x, i) => i === 0 || (x && rates[i - 1] && x.winRate >= rates[i - 1]!.winRate));
      const g = gameStats(sub);
      out.push(`| ${nameOf(who)} | ${rates.map((x) => (x ? `${pc(x.winRate)} (${pc(x.bankruptRate)} bk)` : "–")).join(" | ")} | ${ordered ? "yes" : "no"} | ${pc(g.finished / Math.max(1, g.games - g.errors))} of ${g.games - g.errors} |`);
    }
    const all = labelStats(pooled, (_, d) => d ?? null);
    out.push(`| **all personalities pooled** | ${DIFFICULTY_ORDER.map((d) => { const x = all.find((y) => y.key === d); return x ? `**${pc(x.winRate)}** (${pc(x.lo)}–${pc(x.hi)})` : "–"; }).join(" | ")} | | |`);
    out.push("");
    out.push("Pooled diagnostics by difficulty:");
    out.push("");
    out.push(statsTable(all, [...DIFFICULTY_ORDER], (k) => DIFFICULTY_NAME[k as DifficultyId] ?? k, 0.25));
    out.push("");
  }

  // 3. Bots.
  const botTags = [...new Set(by((t) => t.startsWith("bot|")).map((r) => r.job.tag))].sort((a, b) => {
    const [, ba, da, ta] = a.split("|");
    const [, bb, db, tb] = b.split("|");
    return cmp(ta!, tb!) || cmp(ba!, bb!) || DIFFICULTY_ORDER.indexOf(da as DifficultyId) - DIFFICULTY_ORDER.indexOf(db as DifficultyId);
  });
  if (botTags.length) {
    out.push("## 3. A human-like bot against three rivals");
    out.push("");
    out.push("The bot sits in a \"human\" seat (the engine's auction bidder never bids for it) and chooses from the Docket. `passive` is the client test bot (`packages/client/test/helpers.ts` botAction: declines every offer, passes every auction, rolls and closes the books). `plain` is a cautious board-game player: buys what it lands on if it keeps a ƒ150+ reserve, bids up to the printed price at auction, builds evenly on chartered wards with twice the reserve in hand, mortgages its cheapest deed only to cover a negative balance, redeems when flush; it never borrows, trades shares, signs contracts or plays politics. Its seat rotates through all four positions. *default trio* = the client's default charter (Baron Ashgrove, Mrs. Vell, \"Lucky\" Corran); *all trios* = block b plays the b-th of the 35 three-rival line-ups.");
    out.push("");
    out.push("| Bot | Rivals | Difficulty | Games (finished) | Bot win rate (95% CI) | Bot bankrupt | Bot bankrupt Q (mean) | Best rival: win rate |");
    out.push("|---|---|---|---:|---|---:|---:|---|");
    for (const tag of botTags) {
      const [, bot, d, trio] = tag.split("|");
      const sub = by((t) => t === tag);
      const g = gameStats(sub);
      const st = labelStats(sub, (l) => l);
      const b = st.find((x) => x.key === bot)!;
      const best = st.filter((x) => x.key !== bot).sort((x, y) => y.winRate - x.winRate)[0];
      out.push(`| ${bot} | ${trio === "all" ? "all trios" : "default trio"} | ${DIFFICULTY_NAME[d as DifficultyId]} | ${g.games - g.errors} (${pc(g.finished / Math.max(1, g.games - g.errors))}) | ${pc(b.winRate)} (${pc(b.lo)}–${pc(b.hi)}) | ${pc(b.bankruptRate)} | ${f1(b.meanBankruptQ)} | ${best ? `${nameOf(best.key)} ${pc(best.winRate)}` : "–"} |`);
    }
    out.push("");
    for (const tag of botTags) {
      const [, bot, d, trio] = tag.split("|");
      const sub = by((t) => t === tag);
      const order = [bot!, ...RIVAL_IDS];
      out.push(`### ${bot} vs ${trio === "all" ? "all trios" : "the default trio"} at ${DIFFICULTY_NAME[d as DifficultyId]}`);
      out.push("");
      out.push(gamesLine(gameStats(sub)));
      out.push("");
      out.push(statsTable(labelStats(sub, (l) => l), order, (k) => (isBot(k) ? `**bot: ${k}**` : nameOf(k)), 0.25));
      out.push("");
    }
  }

  // 4. Variants (sim-only AI behaviour, paired seeds).
  const varTags = [...new Set(by((t) => t.startsWith("var|")).map((r) => r.job.tag))].sort();
  if (varTags.length) {
    out.push("## 4. Proposal variants (sim-only AI behaviour; same seeds as the baseline rows)");
    out.push("");
    out.push("- `noCharterGifts`: no AI signs a contract that hands another seat the last street of a ward.");
    out.push("- `ashgroveFlatBids`: Baron Ashgrove bids at auction at ×1.0 like the others (engine bidder and his own limit), not ×1.3.");
    out.push("- `ashgroveSells`: Baron Ashgrove trades deeds like the other rivals (he can sell, swap, and pay debts in kind).");
    out.push("- `ashgroveBoth`: both Ashgrove changes. (All in `src/variants.ts`; the AI package and the engine are unchanged.)");
    out.push("");
    for (const tag of varTags) {
      const parts = tag.split("|");
      const variant = parts[1]!;
      const kind = parts[2]!;
      const all = by((t) => t === tag);
      const seeds = new Set(all.map((r) => r.job.seed));
      const baseTag = kind === "rivals" ? `rivals|${parts[3]}` : `bot|${parts[3]}|${parts[4]}|${parts[5]}`;
      const base = by((t) => t === baseTag).filter((r) => seeds.has(r.job.seed));
      // Paired: only the seeds both runs played (when there is a baseline at all).
      const baseSeeds = new Set(base.map((r) => r.job.seed));
      const sub = base.length ? all.filter((r) => baseSeeds.has(r.job.seed)) : all;
      const order = kind === "rivals" ? [...RIVAL_IDS] : [parts[3]!, ...RIVAL_IDS];
      const label = kind === "rivals" ? `seven rivals at ${DIFFICULTY_NAME[parts[3] as DifficultyId]}` : `${parts[3]} bot vs the ${parts[5] === "all" ? "35 trios" : "default trio"} at ${DIFFICULTY_NAME[parts[4] as DifficultyId]}`;
      out.push(`### \`${variant}\`: ${label}`);
      out.push("");
      const sv = labelStats(sub, (l) => l);
      const sb = labelStats(base, (l) => l);
      out.push(`Variant: ${gamesLine(gameStats(sub))} Baseline on the same seeds: ${gamesLine(gameStats(base))}`);
      out.push("");
      out.push("| | Baseline win rate | Variant win rate (95% CI) | Baseline bankrupt | Variant bankrupt |");
      out.push("|---|---:|---|---:|---:|");
      for (const k of order) {
        const a = sb.find((x) => x.key === k);
        const b = sv.find((x) => x.key === k);
        if (!a && !b) continue;
        out.push(`| ${isBot(k) ? `**bot: ${k}**` : nameOf(k)} | ${a ? pc(a.winRate) : "–"} | ${b ? `${pc(b.winRate)} (${pc(b.lo)}–${pc(b.hi)})` : "–"} | ${a ? pc(a.bankruptRate) : "–"} | ${b ? pc(b.bankruptRate) : "–"} |`);
      }
      out.push("");
    }
  }

  const errs = rs.filter((r) => r.outcome.error);
  if (errs.length) {
    out.push("## Errors");
    out.push("");
    for (const e of errs.slice(0, 20)) out.push(`- seed ${e.job.seed} ${e.job.tag} [${e.job.seats.map((s) => `${s.who}@${s.difficulty}`).join(", ")}]: ${e.outcome.error}`);
    out.push("");
  }
  return out.join("\n");
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
