/**
 * The board's own kit v2 controls are live. The kit wires the .ll-sec / .ll-ibtn / .ll-door / ... controls it finds in
 * the page once, at DOMContentLoaded; the board's markup (src/screens/board/markup.ts) is built when the game starts. A
 * solo game starts before DOMContentLoaded, but a room game starts after the lobby, long after it, so city.js must wire
 * every such control itself (LB.init on the element that holds it). In room games the street view's "Back to the city"
 * plaque (#stBack) was left unwired: its press never committed, and Back did nothing.
 *
 * Node has no DOM here, so this reads the markup and city.js as text: every kit-wired control in the board's markup must
 * sit inside a root city.js passes to LB.init.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BOARD_HTML, HUD_HTML } from "../src/screens/board/markup";

/** The classes kit v2's buttons family wires (docs/ui/kit-v2.js, LL2 `SEL`). */
const KIT_WIRED = ["ll-sec", "ll-ibtn", "ll-arrowplate", "ll-door", "ll-chip__slip", "ll-link"];
const city = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/screens/board/city.js"), "utf8");

/** The ids of the kit-wired controls in a piece of markup, each with the ids of the elements around it. */
function controls(html: string): Array<{ id: string; within: string[] }> {
  const out: Array<{ id: string; within: string[] }> = [];
  const open: Array<{ tag: string; id: string }> = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  const VOID = new Set(["br", "img", "input", "meta", "link", "hr", "use", "stop", "path", "circle", "rect"]);
  for (let m; (m = re.exec(html)); ) {
    const [, close, tag, attrs, self] = m;
    if (close) {
      const i = open.map((o) => o.tag).lastIndexOf(tag!);
      if (i >= 0) open.length = i;
      continue;
    }
    const id = /\bid="([^"]+)"/.exec(attrs!)?.[1] ?? "";
    const cls = (/\bclass="([^"]+)"/.exec(attrs!)?.[1] ?? "").split(/\s+/);
    if (cls.some((c) => KIT_WIRED.includes(c))) out.push({ id, within: open.map((o) => o.id).filter(Boolean) });
    if (!self && !VOID.has(tag!.toLowerCase())) open.push({ tag: tag!, id });
  }
  return out;
}

/** The element ids city.js hands to LB.init, directly or through a const that holds it. */
function wiredRoots(): string[] {
  const roots: string[] = [];
  for (const m of city.matchAll(/LB\.init\((\$\("#[\w-]+"\)|[\w$]+)\)/g)) {
    const arg = m[1]!.trim();
    const direct = /^\$\("#([\w-]+)"\)$/.exec(arg);
    if (direct) roots.push(direct[1]!);
    else {
      const held = new RegExp(`\\b${arg}=\\$\\("#([\\w-]+)"\\)`).exec(city);
      if (held) roots.push(held[1]!);
    }
  }
  return roots;
}

describe("the board's kit controls", () => {
  it("every kit-wired control in the board's markup is wired by city.js", () => {
    const roots = wiredRoots();
    expect(roots).toContain("hud");
    // the HUD's markup is the whole of #hud
    const all = [...controls(BOARD_HTML), ...controls(HUD_HTML).map((c) => ({ ...c, within: ["hud", ...c.within] }))];
    expect(all.map((c) => c.id)).toContain("stBack");
    const unwired = all.filter((c) => !c.within.some((w) => roots.includes(w)) && !roots.includes(c.id)).map((c) => c.id || "(no id)");
    expect(unwired).toEqual([]);
  });

  it("the street's Back plaque leaves the street", () => {
    expect(city).toMatch(/\$\("#stBack"\)\.addEventListener\("ll-commit",\(\)=>exitStreet\(\)\)/);
    expect(wiredRoots()).toContain("street");
  });
});
