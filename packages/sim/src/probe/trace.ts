/** Dev probe: per-quarter books of each seat in one game, and the action mix. vite-node src/probe/trace.ts seed who,who,who,who difficulty */
import { MODULES, createEngine, makeConfig, type SeatId } from "@lien/engine";
import { DIFFICULTIES, RIVALS, createAiDriver, type RivalId, type Brain } from "../../../ai/src/index";
declare const process: { argv: string[] };
const seed = Number(process.argv[2] ?? 1);
const who = (process.argv[3] ?? "ashgrove,vell,corran,hollis").split(",") as RivalId[];
const diff = (process.argv[4] ?? "normal") as keyof typeof DIFFICULTIES;
const eng = createEngine(MODULES);
let st = eng.newGame(makeConfig({ seed, seatCount: 4, instantVictories: ["mayor", "monopolist"], seats: who.map((w) => ({ kind: "ai" as const, name: RIVALS[w].name, personality: RIVALS[w].configPersonality })) }));
const brains: Partial<Record<SeatId, Brain>> = {};
who.forEach((w, i) => (brains[`s${i}` as SeatId] = { personality: RIVALS[w], difficulty: DIFFICULTIES[diff] }));
const d = createAiDriver(eng, brains);
const mix: Record<string, Record<string, number>> = {};
let n = 0;
while (st.status === "playing" && n++ < 400000 && st.clock.quarter <= 60) {
  const r = d.step(st)!;
  const k = r.action.type;
  (mix[r.seat] ??= {})[k] = (mix[r.seat]![k] ?? 0) + 1;
  for (const e of r.events) {
    if (e.type === "core/quarterEnded") {
      const line = r.state.seats.map((s) => {
        if (s.status !== "active") return `${s.id}:--`;
        const cash = (r.state.ledger.cash[s.id] ?? 0) / 100;
        const nw = eng.netWorth(r.state, s.id) / 100;
        const lots = r.state.lots.filter((l) => l.owner === s.id);
        let eq = 0;
        const book = r.state.shares.holdings[s.id] ?? {};
        for (const t of Object.keys(book)) eq += (book[t] ?? 0) * (r.state.modules.bourse!.companies[t]!.refE4 / 1e4) / 100;
        return `${s.id}:c${cash.toFixed(0)} nw${nw.toFixed(0)} eq${eq.toFixed(0)} d${lots.length} L${lots.reduce((a, l) => a + l.level, 0)}`;
      });
      console.log(`Q${e.quarter} ${line.join(" | ")}`);
    }
    if (e.type === "core/seatBankrupt") console.log(`  bankrupt ${e.seat}`);
  }
  st = r.state;
}
console.log(st.result);
for (const s of Object.keys(mix)) console.log(s, who[Number(s.slice(1))], JSON.stringify(Object.entries(mix[s]!).sort((a, b) => b[1] - a[1]).slice(0, 14)));
