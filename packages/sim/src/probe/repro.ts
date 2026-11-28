/** Dev probe: replay a balance job and dump the state where it stops. vite-node src/probe/repro.ts seed who@diff,... */
import { MODULES, createEngine, makeConfig, type SeatId } from "@lien/engine";
import { DIFFICULTIES, RIVALS, createAiDriver, type RivalId, type Brain } from "../../../ai/src/index";
declare const process: { argv: string[] };
const seed = Number(process.argv[2]);
const seats = process.argv[3]!.split(",").map((x) => x.split("@") as [RivalId, keyof typeof DIFFICULTIES]);
const eng = createEngine(MODULES);
let st = eng.newGame(makeConfig({ seed, seatCount: seats.length, instantVictories: ["mayor", "monopolist"], seats: seats.map(([w]) => ({ kind: "ai" as const, name: RIVALS[w].name, personality: RIVALS[w].configPersonality })) }));
const brains: Partial<Record<SeatId, Brain>> = {};
seats.forEach(([w, d], i) => (brains[`s${i}` as SeatId] = { personality: RIVALS[w], difficulty: DIFFICULTIES[d] }));
const drv = createAiDriver(eng, brains);
let n = 0;
const last: string[] = [];
try {
  while (st.status === "playing" && n++ < 2_000_000) {
    const r = drv.step(st)!;
    last.push(`${r.seat} ${JSON.stringify(r.action).slice(0, 160)} | ${r.events.map((e) => e.type).join(",").slice(0, 200)}`);
    if (last.length > 25) last.shift();
    st = r.state;
  }
  console.log("ended", st.result);
} catch (e) {
  console.log("ERROR", (e as Error).message);
  console.log(last.join("\n"));
  console.log("pending", JSON.stringify(st.pending, null, 1));
  for (const s of st.seats) console.log(s.id, s.status, st.ledger.cash[s.id], JSON.stringify(eng.docket(st, s.id).map((d) => d.action.type)));
  console.log("phase", st.turn, st.clock);
  for (const p of st.pending) for (const seat of p.seats) {
    try { eng.apply(st, { type: "banking/sealedBid", seat, auction: p.id, bids: {} } as never); console.log("would apply", seat, p.id); }
    catch (e2) { console.log("refused", seat, p.id, (e2 as Error).message); }
  }
}
