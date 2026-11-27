/**
 * Who must act next, and the AI that plays empty or abandoned seats.
 *
 * The server prefers the real AI package (`@lien/ai`, packages/ai) when it can be
 * loaded and exposes a recognisable chooser. Otherwise, or whenever the AI package
 * returns nothing usable, a cautious random-legal fallback plays: it answers
 * decisions, rolls, and ends turns, and only now and then takes a safe desk action.
 *
 * AI choices are made outside the engine (they are inputs, like a person's clicks),
 * and every choice is appended to the action log, so replaying the log reproduces
 * the game exactly whichever AI made the choices.
 *
 * This file is the Node side (it loads the AI package from disk). The pure parts live
 * in act.ts (who must act) and choosers.ts (the fallback and the adapter), which the
 * browser client can import through `@lien/server/browser`.
 */
import { fileURLToPath } from "node:url";
import { adaptAiModule, type LoadedAi } from "./choosers";

export * from "./act";
export * from "./choosers";

/** Set by the bundled build (scripts/build.mjs) when packages/ai is compiled in. */
let bundledAi: Record<string, unknown> | null = null;
export function setBundledAi(mod: Record<string, unknown>): void {
  bundledAi = mod;
}

/**
 * Load the AI package: the copy compiled into the bundle, else the workspace package
 * `@lien/ai`, else the sibling folder's source (packages/ai/src/index.ts, which works
 * under vite-node / vitest). Returns null when it is missing or exposes nothing usable.
 */
export async function loadAiPackage(log: (msg: string) => void = () => {}, difficulty = "normal"): Promise<LoadedAi | null> {
  if (bundledAi) {
    const ai = adaptAiModule(bundledAi, "@lien/ai (bundled)", difficulty);
    if (ai) return ai;
  }
  const specs = ["@lien/ai"];
  try {
    // vite-node wants a plain path (spaces and all); Node wants a file URL.
    const sibling = new URL("../../ai/src/index.ts", import.meta.url);
    specs.push(fileURLToPath(sibling), sibling.href);
  } catch {
    // no import.meta.url (a CommonJS bundle): only the bundled copy or the package name
  }
  for (const spec of specs) {
    try {
      const mod = (await import(/* @vite-ignore */ spec)) as Record<string, unknown>;
      const ai = adaptAiModule(mod, spec.startsWith("@") ? spec : "packages/ai", difficulty);
      if (ai) return ai;
      log(`AI package at ${spec} loaded, but no chooser export was recognised`);
    } catch {
      // not there (yet): try the next spec
    }
  }
  return null;
}
