/**
 * Diagnostic for the chairs' levers the rivals leave unused (AI tuning, not a measurement round):
 * plays rotated 4-seat edition-3 games and counts, at each chair's desk turns, whether the lever
 * could have been pulled (the Docket lists it) and what the chair did instead.
 *
 *   npx esbuild packages/sim/src/ai4-diag.ts --bundle --platform=node --format=esm --outfile=/tmp/x.mjs && node /tmp/x.mjs 40001 20
 */
import { MODULES, createEngine, makeConfig, type GameState, type SeatId } from "@lien/engine";
import { chairOf } from "@lien/engine/src/modules/politics/index";
import { createAiDriver, rivalBrain, RIVAL_IDS, type Brain, type RivalId } from "../../ai/src/index";

const engine = createEngine(MODULES);
const [seed0, n] = [Number(process.argv[2] ?? 40001), Number(process.argv[3] ?? 10)];
const c: Record<string, number> = {};
const add = (k: string, d = 1) => (c[k] = (c[k] ?? 0) + d);
const seenQ = new Set<string>();
for (let g = 0; g < n; g++) {
  const seed = seed0 + g;
  const ids = (process.argv[4] === "h2h" ? (g % 2 ? ["brask", "ashgrove", "brask", "ashgrove"] : ["ashgrove", "brask", "ashgrove", "brask"]) : Array.from({ length: 4 }, (_, k) => RIVAL_IDS[(k + seed) % 7]!)) as RivalId[];
  let state: GameState = engine.newGame({ ...makeConfig({ seed, seatCount: 4, seats: ids.map((id, i) => ({ kind: "ai" as const, name: `${id}-${i}` })) }), rulesVersion: 3 });
  const brains: Partial<Record<SeatId, Brain>> = {};
  state.seats.forEach((s, i) => (brains[s.id] = rivalBrain(ids[i]!, "normal")));
  const driver = createAiDriver(engine, brains);
  const t0 = Date.now();
  // Per game: levers the chair could pull at some desk turn ("open"), and pulled.
  const open = new Set<string>();
  const pulled = new Set<string>();
  while (state.status === "playing" && state.clock.quarter <= 40) {
    const seat = state.turn.active;
    const q = state.clock.quarter;
    if (state.pending.length === 0 && state.turn.phase === "desk") {
      const tmp = ids[state.seats.findIndex((s) => s.id === seat)]!;
      for (const t of ["PGZ", "FSI", "HSL"]) {
        if (chairOf(state, t) !== seat) continue;
        const k = `${seed}|${q}|${t}`;
        const d = engine.docket(state, seat).filter((x) => x.action.type === "politics/lever" && (x.action as { ticker: string }).ticker === t);
        const pol = state.modules.politics as unknown as { agenda: Array<{ id: string; spec: { kind: string } }> };
        if (!seenQ.has(k)) {
          seenQ.add(k);
          add(`${t}:chairQ`);
          add(`${t}:chairQ:${tmp}`);
          if (t === "PGZ" && pol.agenda.some((m) => m.spec.kind !== "noConfidence")) add(`PGZ:quarterWithMotion`);
          if (t !== "PGZ") add(`${t}:cash<100 ${(state.ledger.cash[t] ?? 0) < 10000}`);
        }
        if (t === "PGZ" && pol.agenda.some((m) => m.spec.kind !== "noConfidence")) open.add("PGZ:slant");
        open.add(`${t}:held`);
        for (const x of d) open.add(`${t}:${(x.action as { lever: string }).lever}`);
        for (const x of d) {
          const kk = `${k}|${(x.action as { lever: string }).lever}`;
          if (!seenQ.has(kk)) (seenQ.add(kk), add(`${t}:${(x.action as { lever: string }).lever}:listedQ`));
        }
      }
    }
    const r = driver.step(state);
    if (!r) break;
    const a = r.action as { type: string; ticker?: string; lever?: string };
    const who = ids[state.seats.findIndex((s) => s.id === r.seat)]!;
    if (a.type === "politics/lever") (add(`used ${a.ticker}:${a.lever} by ${who}`), pulled.add(`${a.ticker}:${a.lever}`));
    // Spending by rival and kind: the seat's cash change on its own actions.
    const dc = (r.state.ledger.cash[r.seat] ?? 0) - (state.ledger.cash[r.seat] ?? 0);
    if (dc < 0) {
      const kind = a.type === "bourse/buy" ? (["PGZ", "PWW", "GLC", "PTC", "FSI", "HSL", "MBP", "CHR"].includes(String(a.ticker)) ? "buyLeverCo" : "buyStock") : a.type;
      add(`spend ${who} ${kind}`, -dc / 100);
      const why = (r.decision?.reason ?? "?").replace(/[0-9ƒ,.%()]+/g, "").split(" ").slice(0, 3).join(" ");
      if (a.type.startsWith("politics/") || a.type === "bourse/buy") add(`why ${who} ${why}`, -dc / 100);
    }
    if (a.type === "politics/editorial") add(`used editorial`);
    for (const e of r.events as Array<{ type: string; ward?: number; cause?: string }>) if (e.type === "events/strikeStarted") add(`strike ward ${e.ward}`);
    state = r.state;
  }
  add("ms", Date.now() - t0);
  for (const k of open) add(`game open ${k}`);
  for (const k of pulled) add(`game pulled ${k}`);
  ids.forEach((id) => add(`seatGames ${id}`));
  const w = state.status === "over" ? state.seats.findIndex((s) => s.id === state.result?.winner) : -1;
  if (w >= 0) add(`win ${ids[w]}`);
  add("games");
}
console.log(JSON.stringify(c, Object.keys(c).sort(), 1));
