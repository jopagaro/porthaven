/**
 * Audit probe (a tool, not a test): plays seeded random games and, at sampled desk phases,
 * tries every legal desk action (and every pair, and every answer to a decision it opens),
 * reporting the sequences that raise the actor's or the table's net worth. Gambles with a
 * positive draw (smuggling, the Harbourmaster report) and the IPO show up by design.
 *
 *   SEATS=6 npx vite-node test/audit/probe.ts 31,32,33 8   # seeds, samples per game
 */
import { realEngine as E, simConfig, botRng, botOptions } from "../integration/sim";
import { makeConfig, type Action, type GameState } from "../../src/index";

const isCore = (a: Action) => a.type.startsWith("core/");
const seeds = (process.argv[2] ?? "1,2,3").split(",").map(Number);
const samplesPerGame = Number(process.argv[3] ?? 6);
const gains = new Map<string, { gain: number; seq: string; seed: number; q: number }>();
const key = (a: Action) => a.type;
function rec(k: string, gain: number, seq: string, seed: number, q: number) {
  const g = gains.get(k);
  if (!g || gain > g.gain) gains.set(k, { gain, seq, seed, q });
}
for (const seed of seeds) {
  const cfg = simConfig(seed, Number(process.env.SEATS ?? 4));
  const rnd = botRng(seed * 7 + 1);
  const opts = botOptions(seed);
  let s: GameState = E.newGame(makeConfig(cfg));
  let samples = 0;
  for (let i = 0; i < 8000 && s.status === "playing" && samples < samplesPerGame; i++) {
    const seat = s.pending.length ? s.pending[0]!.seats[0]! : s.turn.active;
    let cands = E.legalActions(s, seat);
    if (s.pending.length) {
      const p = s.pending[0]!;
      const own = cands.filter((a) => a.type.startsWith(p.module + "/"));
      if (own.length) cands = own;
    }
    if (!s.pending.length && s.turn.phase !== undefined && rnd() < 0.02 && s.clock.quarter >= 2 + samples * 2) {
      samples++;
      const nw0 = E.netWorth(s, seat);
      const tot0 = s.seats.reduce((x, z) => x + E.netWorth(s, z.id), 0);
      const extra = cands.filter((a) => !isCore(a));
      for (const a of extra) {
        let s1: GameState;
        try { s1 = E.apply(s, a).state; } catch { continue; }
        const d1 = E.netWorth(s1, seat) - nw0;
        const tot1 = s1.seats.reduce((x, z) => x + E.netWorth(s1, z.id), 0) - tot0;
        rec("1:" + key(a), d1, JSON.stringify(a), seed, s.clock.quarter);
        rec("T1:" + key(a), tot1, JSON.stringify(a), seed, s.clock.quarter);
        if (s1.pending.length) {
          // let the pending seats answer with each option; measure system net worth
          const pd = s1.pending[0]!;
          for (const who of pd.seats) {
            const ans = E.legalActions(s1, who).filter((b) => b.type.startsWith(pd.module + "/"));
            for (const b of ans.slice(0, 30)) {
              let s2: GameState;
              try { s2 = E.apply(s1, b).state; } catch { continue; }
              const tot2 = s2.seats.reduce((x, z) => x + E.netWorth(s2, z.id), 0) - tot0;
              rec("TP:" + key(a) + ">" + key(b), tot2, JSON.stringify(a) + " >> " + JSON.stringify(b), seed, s.clock.quarter);
              rec("P:" + key(a) + ">" + key(b), E.netWorth(s2, seat) - nw0, JSON.stringify(a) + " >> " + JSON.stringify(b), seed, s.clock.quarter);
            }
          }
          continue;
        }
        const ex2 = E.legalActions(s1, seat).filter((b) => !isCore(b));
        for (const b of ex2.slice(0, 60)) {
          let s2: GameState;
          try { s2 = E.apply(s1, b).state; } catch { continue; }
          const d2 = E.netWorth(s2, seat) - nw0;
          rec("2:" + key(a) + ">" + key(b), d2, JSON.stringify(a) + " >> " + JSON.stringify(b), seed, s.clock.quarter);
        }
      }
    }
    const core = cands.filter(isCore), extra = cands.filter((a) => !isCore(a));
    let a: Action;
    if (s.pending.length || core.length === 0) a = extra[Math.floor(rnd() * extra.length)]!;
    else if (extra.length && rnd() < (opts.pExtra ?? 0.35) * 0.3) a = extra[Math.floor(rnd() * extra.length)]!;
    else a = core.find((x) => x.type === "core/roll") ?? core[0]!;
    try { s = E.apply(s, a).state; } catch { const c = core.find((x) => x.type === "core/roll") ?? core[0]; if (!c) break; s = E.apply(s, c).state; }
  }
}
console.log("gains entries", gains.size);
const rows = [...gains.entries()].filter(([, v]) => v.gain >= -100).sort((a, b) => b[1].gain - a[1].gain);
for (const [k, v] of rows.slice(0, 2000)) console.log((v.gain / 100).toFixed(2).padStart(10), k, `seed=${v.seed} q=${v.q}`, v.seq.slice(0, 300));
