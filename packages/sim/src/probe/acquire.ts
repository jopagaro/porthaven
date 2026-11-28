/** Dev probe: how each rival acquires deeds and charters (buy / auction / deal / other), 4 seats. vite-node src/probe/acquire.ts blocks difficulty */
import { MODULES, WARDS, createEngine, makeConfig, type SeatId } from "@lien/engine";
import { DIFFICULTIES, RIVALS, RIVAL_IDS, createAiDriver, type Brain } from "../../../ai/src/index";
declare const process: { argv: string[] };
const blocks = Number(process.argv[2] ?? 2);
const diff = (process.argv[3] ?? "normal") as keyof typeof DIFFICULTIES;
const eng = createEngine(MODULES);
const acq: Record<string, Record<string, number>> = {};
const charters: Record<string, Record<string, number>> = {};
const soldTo: Record<string, Record<string, number>> = {};
const wins: Record<string, number> = {};
for (let b = 0; b < blocks; b++) {
  const seed = 9000 + b * 7919;
  const k = (b % 3) + 1;
  for (let r = 0; r < 7; r++) {
    const who = Array.from({ length: 4 }, (_, i) => RIVAL_IDS[(r + i * k) % 7]!);
    let st = eng.newGame(makeConfig({ seed, seatCount: 4, instantVictories: ["mayor", "monopolist"], seats: who.map((w) => ({ kind: "ai" as const, name: RIVALS[w].name, personality: RIVALS[w].configPersonality })) }));
    const brains: Partial<Record<SeatId, Brain>> = {};
    who.forEach((w, i) => (brains[`s${i}` as SeatId] = { personality: RIVALS[w], difficulty: DIFFICULTIES[diff] }));
    const d = createAiDriver(eng, brains);
    const lab = (s: string | null) => (s && /^s\d$/.test(s) ? who[Number(s.slice(1))]! : String(s));
    let n = 0;
    while (st.status === "playing" && n++ < 300000 && st.clock.quarter <= 120) {
      const before = st.lots.map((l) => l.owner);
      const chBefore = WARDS.map((w) => { const o = st.lots[w.streets[0]!]!.owner; return o && w.streets.every((q) => st.lots[q]!.owner === o) ? o : null; });
      const r = d.step(st)!;
      const ns = r.state;
      const how = (sq: number): string => {
        for (const e of r.events) {
          if (e.type === "property/bought" && e.square === sq) return "buy";
          if (e.type === "property/auctionWon" && e.subject.square === sq) return before[sq] === null ? "auction(unowned)" : "auction(liquidation)";
        }
        if (r.events.some((e) => e.type === "core/seatBankrupt")) return "bankruptcy";
        if (r.events.some((e) => e.type === "contracts/activated" || e.type === "contracts/clauseExecuted")) return `deal:${r.action.type}`;
        return `other:${r.action.type}`;
      };
      ns.lots.forEach((l, sq) => {
        if (l.owner !== before[sq] && l.owner && /^s\d$/.test(l.owner)) {
          const m = how(sq);
          (acq[lab(l.owner)] ??= {})[m] = (acq[lab(l.owner)]![m] ?? 0) + 1;
          if (m.startsWith("deal") && before[sq] && /^s\d$/.test(before[sq]!)) (soldTo[lab(before[sq])] ??= {})[lab(l.owner)] = (soldTo[lab(before[sq])]![lab(l.owner)] ?? 0) + 1;
          const w = WARDS.find((x) => x.streets.includes(sq));
          if (w && w.streets.every((q) => ns.lots[q]!.owner === l.owner) && chBefore[w.id - 1] !== l.owner) (charters[lab(l.owner)] ??= {})[m] = (charters[lab(l.owner)]![m] ?? 0) + 1;
        }
      });
      st = ns;
    }
    const wnr = st.result?.winner ?? null;
    wins[wnr ? lab(wnr) : "none"] = (wins[wnr ? lab(wnr) : "none"] ?? 0) + 1;
  }
}
console.log("wins", JSON.stringify(wins));
for (const id of RIVAL_IDS) console.log(id.padEnd(10), "acq", JSON.stringify(acq[id] ?? {}), "\n           charters", JSON.stringify(charters[id] ?? {}), "\n           sold via deals to", JSON.stringify(soldTo[id] ?? {}));
