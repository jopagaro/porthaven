/**
 * The HUD's cash odometer (city.js setOdo). The family table saw "ƒ0,000" on the cash plate, and the money "not
 * counting": when the figure changes shape (pence appear or go, a digit more or less), setOdo rebuilds the wheels at zero
 * and rolls them two frames later. That roll used the figure of its own call, so (1) an update in between was rolled back
 * to the older figure, and (2) two changes of shape within two frames (a payment with pence, then a receipt in whole
 * florins: common when a batch's postings play at once) re-zeroed each other every two frames, for ever: the plate read
 * zero and the page rewrote it at the frame rate.
 *
 * Node has no DOM here, so this takes setOdo (and its helpers) out of city.js as text and runs it on a stand-in element
 * whose innerHTML builds the wheels, with requestAnimationFrame stepped by hand.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../src/screens/board/city.js"), "utf8");

/** The text of `function name(...) {...}` in city.js ("" when there is none). */
function grab(name: string): string {
  const i = src.indexOf(`function ${name}(`);
  if (i < 0) return "";
  let depth = 0;
  for (let k = src.indexOf("{", i); k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  return "";
}

interface Wheel { style: { transform: string } }
interface FakeEl {
  dataset: Record<string, string>;
  writes: number;
  innerHTML: string;
  querySelector(s: string): { querySelectorAll(s: string): Wheel[] } | null;
  shown(): string;
}

function makeEl(): FakeEl {
  let html = "";
  let wheels: Wheel[] = [];
  const el: FakeEl = {
    dataset: {},
    writes: 0,
    get innerHTML() {
      return html;
    },
    set innerHTML(h: string) {
      html = h;
      wheels = [...h.matchAll(/<span class="wh"><span style="transform:translateY\(-(\d+)em\)">/g)].map((m) => ({ style: { transform: `translateY(-${m[1]}em)` } }));
      el.writes++;
    },
    querySelector: () => (html ? { querySelectorAll: () => wheels } : null),
    /** What the plate reads: each wheel's digit, the other characters as they are. */
    shown() {
      let k = 0;
      return html
        .replace(/<span class="wh">.*?<\/i><\/span><\/span>/g, () => String(Number(/(\d+)em/.exec(wheels[k++]!.style.transform)![1])))
        .replace(/<\/?span[^>]*>/g, "");
    },
  };
  return el;
}

function harness(instant = false) {
  let queued: Array<() => void> = [];
  const raf = (f: () => void) => void queued.push(f);
  const body = [grab("odoHTML"), grab("setOdo"), grab("sameOdoShape"), grab("rollOdo")].join("\n");
  // INSTANT: city.js's "animations off" flag (html.ll-instant)
  const setOdo = new Function("requestAnimationFrame", "INSTANT", `${body}\nreturn setOdo;`)(raf, instant) as (el: FakeEl, s: string) => void;
  const frames = (n: number) => {
    for (let i = 0; i < n; i++) {
      const f = queued;
      queued = [];
      f.forEach((x) => x());
    }
  };
  return { setOdo, frames, pending: () => queued.length };
}

describe("the cash odometer", () => {
  it("is in city.js", () => {
    expect(grab("setOdo")).toContain("function setOdo(el,str)");
    expect(grab("odoHTML")).toContain("odo");
  });

  it("two changes of shape in one frame end on the newest figure, and the wheels stop being rebuilt", () => {
    const { setOdo, frames, pending } = harness();
    const el = makeEl();
    setOdo(el, "ƒ1,200");
    frames(4);
    expect(el.shown()).toBe("ƒ1,200");
    setOdo(el, "ƒ987.50"); // rent paid, pence appear
    setOdo(el, "ƒ1,150"); // a receipt, whole florins again
    frames(40);
    expect(el.shown()).toBe("ƒ1,150");
    expect(pending()).toBe(0);
    expect(el.writes).toBeLessThan(6);
  });

  it("a figure set in between is not rolled back to the older one", () => {
    const { setOdo, frames } = harness();
    const el = makeEl();
    setOdo(el, "ƒ1,200");
    frames(4);
    setOdo(el, "ƒ987.50");
    setOdo(el, "ƒ912.25"); // same shape: set at once
    frames(4);
    expect(el.shown()).toBe("ƒ912.25");
    expect(el.dataset.s).toBe("ƒ912.25");
  });

  it("with animations off, a new shape is built on the newest figure at once: no wheels at zero, nothing to roll", () => {
    const { setOdo, frames, pending } = harness(true);
    const el = makeEl();
    setOdo(el, "ƒ1,200");
    expect(el.shown()).toBe("ƒ1,200");
    setOdo(el, "ƒ987.50"); // pence appear: a new shape
    expect(el.shown()).toBe("ƒ987.50");
    expect(pending()).toBe(0);
    setOdo(el, "ƒ1,150"); // whole florins again
    setOdo(el, "ƒ1,175"); // same shape: the wheels are set
    expect(el.shown()).toBe("ƒ1,175");
    expect(el.dataset.s).toBe("ƒ1,175");
    frames(10);
    expect(el.shown()).toBe("ƒ1,175");
    expect(pending()).toBe(0);
  });
});
