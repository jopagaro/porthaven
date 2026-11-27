/**
 * The browser entry (src/browser.ts) must not reach any Node-only module: the client
 * bundles it for the Web Worker and the page.
 */
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = join(dirname(fileURLToPath(import.meta.url)), "..", "src");

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const out: string[] = [];
  const re = /(?:import|export)\s[^"';]*?from\s*["']([^"']+)["']|import\s*\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;
  for (let m = re.exec(text); m; m = re.exec(text)) out.push((m[1] ?? m[2] ?? m[3])!);
  return out;
}

describe("browser entry", () => {
  it("reaches no node:* module and no ws", () => {
    const seen = new Set<string>();
    const bad: string[] = [];
    const walk = (file: string) => {
      if (seen.has(file)) return;
      seen.add(file);
      for (const spec of importsOf(file)) {
        if (spec.startsWith(".")) walk(resolve(dirname(file), spec.endsWith(".ts") ? spec : `${spec}.ts`));
        else if (spec.startsWith("node:") || spec === "ws" || /^(fs|path|os|url|crypto|http|net|child_process)$/.test(spec)) bad.push(`${file} → ${spec}`);
      }
    };
    walk(join(src, "browser.ts"));
    expect(seen.size).toBeGreaterThan(5);
    expect(bad).toEqual([]);
  });

  it("exports the view builder and save helpers", async () => {
    const b = await import("../src/browser");
    for (const k of ["buildView", "whoMustAct", "answersFor", "redactState", "redactEvent", "updatePrivacyBook", "emptyPrivacyBook", "file", "emptyMailbox", "replaySave", "stateHash"])
      expect(typeof (b as Record<string, unknown>)[k]).toBe("function");
  });
});
