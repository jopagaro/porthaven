import type { Action, SeatId } from "@lien/engine";
import { inProcessWorker } from "../src/source/inprocess";
import { LocalSource } from "../src/source/local";
import type { Batch, NewGameSpec, SeatView } from "../src/source/types";
import { configFromCharter, type CharterHandoff } from "../src/game/charter";

export function localSource(opts: { window?: number } = {}) {
  const worker = inProcessWorker({ slice: 16, ...(opts.window !== undefined ? { window: opts.window } : {}) });
  const source = new LocalSource({ worker });
  return { source, host: worker.host, worker };
}

export const SOLO: CharterHandoff = {
  mode: "solo",
  seats: 4,
  mortgageRule: "modern",
  chairs: [
    { chair: 2, kind: "ai", rival: "Baron Ashgrove", difficulty: "Broker" },
    { chair: 3, kind: "ai", rival: "Mrs. Vell", difficulty: "Clerk" },
    { chair: 4, kind: "ai", rival: "“Lucky” Corran", difficulty: "Magnate" },
  ],
  bg: "old",
  perks: [],
  vices: [],
  victory: { lastStanding: true, mayor: true, monopolist: true },
  name: "Test Magnate",
  ink: 2,
  seed: "24680",
  rules: { harbour: true, bribery: true, mortgage: false, clean: false },
};

export function soloSpec(seed = "24680"): NewGameSpec {
  return configFromCharter({ ...SOLO, seed });
}

/** Every seat an AI rival. */
export function allAiSpec(seed: number): NewGameSpec {
  const spec = configFromCharter({ ...SOLO, seed: String(seed) });
  spec.config.seats[0]!.kind = "ai";
  spec.config.seats[0]!.personality = "hollis";
  spec.config.seats[0]!.background = null;
  spec.ai.s0 = { personality: "hollis", difficulty: "normal" };
  return spec;
}

/** A plain bot that plays from the view, as a screen would: answer cheaply, roll, end the turn. */
export function botAction(view: SeatView): Action | null {
  const seat = view.seat as SeatId;
  if (!view.waitingOn.includes(seat)) return null;
  if (view.answers.length) {
    const cents = (a: Action) => {
      const v = (a as { cents?: unknown }).cents;
      return typeof v === "number" ? v : 0;
    };
    const safe = view.answers.find((a) => /decline|pass/.test(a.type));
    return safe ?? [...view.answers].sort((a, b) => cents(a) - cents(b))[0]!;
  }
  const line = (t: string) => view.docket.find((d) => d.action.type === t && d.available !== false);
  return (line("core/roll") ?? line("core/endTurn"))?.action ?? view.docket.find((d) => d.available !== false)?.action ?? null;
}

export function collect(source: LocalSource): Batch[] {
  const out: Batch[] = [];
  source.subscribe((b) => out.push(b));
  return out;
}

/** Resolves when the worker reports the rivals have stopped. */
export function untilIdle(source: LocalSource): Promise<string> {
  return new Promise((r) => {
    const off = source.onIdle((stop) => {
      off();
      r(stop);
    });
  });
}
