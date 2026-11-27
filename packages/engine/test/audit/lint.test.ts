/**
 * Determinism lint (ECONOMY_MATH §1.3): state-affecting code in the engine and the AI must not
 * use host-dependent maths, clocks, ambient randomness or locale-dependent ordering.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = [join(__dirname, "../../src"), join(__dirname, "../../../ai/src")];

const BANNED: Array<[RegExp, string]> = [
  [/Math\.(random|exp|log|log2|log10|log1p|expm1|pow|sin|cos|tan|tanh|cbrt|hypot)\s*\(/, "host-dependent Math (use detExp/detLn/detPow or the RNG streams)"],
  [/\*\*/, "the ** operator (use detPow / detPowInt)"],
  [/\bDate\b|performance\.now/, "clocks"],
  [/localeCompare|toLocale|Intl\./, "locale-dependent ordering or formatting"],
  [/crypto\.|getRandomValues/, "ambient randomness"],
];

function files(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (p.endsWith(".ts")) out.push(p);
  }
  return out;
}

/** Strip block and line comments (and string contents) so prose mentioning an API does not trip the lint. */
function code(src: string): string[] {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  return noBlock.split("\n").map((l) => l.replace(/\/\/.*$/, "").replace(/(["'`])(?:\\.|(?!\1).)*\1/g, '""'));
}

describe("determinism lint", () => {
  for (const root of ROOTS) {
    it(`no banned APIs under ${root.split("/packages/")[1]}`, () => {
      const hits: string[] = [];
      for (const f of files(root)) {
        code(readFileSync(f, "utf8")).forEach((line, i) => {
          for (const [re, why] of BANNED) if (re.test(line)) hits.push(`${f.split("/packages/")[1]}:${i + 1}: ${why}: ${line.trim()}`);
        });
      }
      expect(hits).toEqual([]);
    });
  }
});
