/**
 * Baked textures: a fine CSS pattern that WebKit paints slowly, drawn once into a bitmap and used in its place.
 *
 * The Book's leather (kit-v2.css .ll-book) carries two repeating-radial-gradients, rings 3 px and 4 px apart over the
 * whole 1480×848 binding. WebKit draws such a gradient ring by ring every time the binding is painted, which made opening
 * the Book cost ~200 ms more than everything else on it together (measured off screen at 2× scale). Here the same rings
 * are stroked once onto a canvas, and the Book's background takes the bitmap in their place. The leather looks the same;
 * the two soft ellipses above the rings stay CSS gradients (they are cheap).
 *
 * Only for play.html; the title never loads it. If anything fails, the CSS gradients stay as they are.
 */

interface Rings {
  /** Centre, as a fraction of the box. */
  cx: number;
  cy: number;
  /** The ring's colour, its width and the distance between rings, CSS px (`color 0 on, transparent on period`). */
  color: string;
  on: number;
  period: number;
}

/** The Book's leather, kit-v2.css .ll-book: the rings in the order CSS paints them (bottom layer first). */
const LEATHER: Rings[] = [
  { cx: 0.71, cy: 0.23, color: "rgba(255,220,180,.025)", on: 1, period: 4 },
  { cx: 0.37, cy: 0.61, color: "rgba(0,0,0,.05)", on: 1, period: 3 },
];
/** The layers kept as CSS, above the baked rings (kit-v2.css .ll-book). */
const LEATHER_TOP =
  "radial-gradient(120% 80% at 30% 20%, rgba(255,190,140,.10), transparent 60%), radial-gradient(90% 70% at 80% 90%, rgba(0,0,0,.35), transparent 70%)";

/** Stroke repeating rings onto a w×h box at `k` device pixels per CSS px. */
export function drawRings(ctx: CanvasRenderingContext2D, w: number, h: number, k: number, layers: Rings[]): void {
  ctx.setTransform(k, 0, 0, k, 0, 0);
  for (const L of layers) {
    const cx = L.cx * w;
    const cy = L.cy * h;
    const far = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
    ctx.strokeStyle = L.color;
    ctx.lineWidth = L.on;
    // the band [n·period, n·period + on): a ring of width `on` centred half a ring out; the centre is a filled dot
    ctx.fillStyle = L.color;
    ctx.beginPath();
    ctx.arc(cx, cy, L.on, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    for (let r = L.period + L.on / 2; r < far + L.period; r += L.period) {
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
}

function px(v: string): number | null {
  const m = /^([\d.]+)px$/.exec(v.trim());
  return m ? Number(m[1]) : null;
}

/** A canvas as an object URL (a PNG). */
function toUrl(cv: HTMLCanvasElement): Promise<string | null> {
  return new Promise((res) => {
    try {
      cv.toBlob((b) => res(b ? URL.createObjectURL(b) : null), "image/png");
    } catch {
      res(null);
    }
  });
}

/** Bake the Book's leather once the page has drawn its first frames. */
export async function bakeTextures(doc: Document = document): Promise<boolean> {
  try {
    const book = doc.getElementById("llBook");
    if (!book) return false;
    const cs = getComputedStyle(book);
    const w = px(cs.width);
    const h = px(cs.height);
    if (!w || !h || !/repeating-radial-gradient/.test(cs.backgroundImage)) return false;
    // the stage is 1920×1080 CSS px scaled to the window; 2 device px per CSS px covers a Retina screen
    const k = Math.min(2, Math.max(1, Math.ceil(window.devicePixelRatio || 1)));
    const cv = doc.createElement("canvas");
    cv.width = Math.round(w * k);
    cv.height = Math.round(h * k);
    const ctx = cv.getContext("2d");
    if (!ctx) return false;
    drawRings(ctx, w, h, k, LEATHER);
    const url = await toUrl(cv);
    if (!url) return false;
    const style = doc.createElement("style");
    style.id = "llBakedTextures";
    style.textContent = `#llBook.ll-book{background-image:${LEATHER_TOP}, url("${url}"); background-size:auto, auto, 100% 100%; background-repeat:repeat, repeat, no-repeat}`;
    doc.head.appendChild(style);
    return true;
  } catch (e) {
    console.warn("[textures] kept the CSS gradients", e);
    return false;
  }
}
