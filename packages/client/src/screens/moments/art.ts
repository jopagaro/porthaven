/**
 * The moment cards' small engravings, ported from docs/ui/moments.html (the approved look): the ward plinth, the
 * auction paddle, the wax seal, the guilloché rosette and the card corners. Pure markup builders; no rules.
 */

/** The eight wards' inks (docs/ui/moments.html WARDS, the same palette the city uses), by engine ward id 1..8. */
export const WARD_INK = ["#5d6b74", "#8a5a3c", "#6b7a3c", "#4a4a52", "#3c6b6b", "#5a4a7a", "#7a3c4a", "#9a7a2c"];
export const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

function hexToRgb(h: string): [number, number, number] {
  const n = parseInt(h.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
function rgbToHex(r: number, g: number, b: number): string {
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return "#" + ((1 << 24) | (c(r) << 16) | (c(g) << 8) | c(b)).toString(16).slice(1);
}
export function shade(hex: string, f: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * f, g * f, b * f);
}

/** An isometric plinth for a street: the ward's ink, its building (by level), an owner's flag, the M seal. */
export function plinthSVG(wardId: number, o: { own?: string | null; lv?: number; mort?: boolean; hl?: boolean } = {}): string {
  const wc = WARD_INK[wardId - 1] ?? "#857860";
  const dk = shade(wc, 0.7);
  const lv = o.lv ?? 0;
  const bh = [0, 12, 20, 30, 42][lv] || 0;
  let b = "";
  if (bh)
    b = `<path d="M26 ${44 - bh} L38 ${50 - bh} L50 ${44 - bh} L38 ${38 - bh}Z" fill="#efe6cf" stroke="#2b2a26" stroke-width="1.1"/><path d="M26 ${44 - bh} L38 ${50 - bh} L38 50 L26 44Z" fill="#cfc2a0" stroke="#2b2a26" stroke-width="1.1"/><path d="M38 ${50 - bh} L50 ${44 - bh} L50 44 L38 50Z" fill="#a89a78" stroke="#2b2a26" stroke-width="1.1"/>`;
  const flag = o.own
    ? `<path d="M18 44 V18" stroke="#231a14" stroke-width="2" stroke-linecap="round"/><path d="M18 19 Q25 16 31 20 L27 24 L31 28 Q25 25 18 27Z" fill="${o.own}" stroke="#18100a" stroke-width="1"/><circle cx="18" cy="17" r="2" fill="#e2c375" stroke="#3d2b0e" stroke-width=".8"/>`
    : "";
  const hl = o.hl ? `<path d="M38 26 L72 42 L38 58 L4 42Z" fill="rgba(255,226,150,.25)" stroke="#c9952e" stroke-width="2.2" stroke-dasharray="5 3.5"/>` : "";
  const m = o.mort
    ? `<g transform="translate(52 20) rotate(-12)"><rect x="-8" y="-8" width="16" height="16" rx="2" fill="#f3eedf" stroke="#a3271f" stroke-width="1.4"/><text x="0" y="5" text-anchor="middle" font-family="Special Elite, monospace" font-size="12" fill="#a3271f">M</text></g>`
    : "";
  return `<svg viewBox="0 0 76 64" width="76" height="64" aria-hidden="true"><path d="M38 28 L70 43 L38 58 L6 43Z" fill="#d8ceb2" stroke="#2b2a26" stroke-width="1.1"/><path d="M6 43 L38 58 L38 63 L6 48Z" fill="${wc}" stroke="#2b2a26" stroke-width="1.1"/><path d="M38 58 L70 43 L70 48 L38 63Z" fill="${dk}" stroke="#2b2a26" stroke-width="1.1"/>${hl}${b}${flag}${m}</svg>`;
}

/** A bidder's paddle in the seat's ink, with its number. */
export function paddleSVG(ink: string, no: number | string): string {
  return `<svg viewBox="0 0 64 96" aria-hidden="true"><rect x="28" y="52" width="8" height="42" rx="3" fill="#6b4a2b" stroke="#2a1c0a" stroke-width="1.2"/><rect x="29.5" y="54" width="2" height="38" fill="#9a7048" opacity=".7"/>
    <circle cx="32" cy="30" r="28" fill="${ink}" stroke="#18100a" stroke-width="1.6"/><circle cx="32" cy="30" r="22" fill="none" stroke="#f1e8d0" stroke-width="1.4" opacity=".8"/>
    <ellipse cx="23" cy="18" rx="9" ry="5" fill="#fff" opacity=".16" transform="rotate(-30 23 18)"/>
    <text x="32" y="38" text-anchor="middle" font-family="IM Fell English SC, Georgia, serif" font-size="24" fill="#f6ecd2">${no}</text></svg>`;
}

let sealN = 0;
export function waxSeal(letter: string, col = "#8a1f18"): string {
  const id = `mowx${letter}${++sealN}`;
  return `<svg class="cback__seal seal-wax" viewBox="0 0 150 150" aria-hidden="true"><defs><radialGradient id="${id}" cx=".38" cy=".32" r=".75"><stop offset="0" stop-color="${shade(col, 1.5)}"/><stop offset=".55" stop-color="${col}"/><stop offset="1" stop-color="${shade(col, 0.55)}"/></radialGradient></defs>
    <path d="M75 8 C92 6 104 16 116 22 C130 30 142 44 142 62 C146 80 138 94 132 108 C122 126 104 140 84 142 C64 146 46 138 32 126 C16 114 8 96 8 76 C6 56 14 40 26 28 C40 14 56 10 75 8Z" fill="url(#${id})"/>
    <circle cx="75" cy="75" r="46" fill="none" stroke="${shade(col, 0.6)}" stroke-width="3"/><circle cx="75" cy="75" r="40" fill="none" stroke="${shade(col, 1.35)}" stroke-width="1" opacity=".6"/>
    <text x="75" y="93" text-anchor="middle" font-family="IM Fell English SC, Georgia, serif" font-size="52" fill="${shade(col, 0.5)}">${letter}</text>
    <text x="74" y="91" text-anchor="middle" font-family="IM Fell English SC, Georgia, serif" font-size="52" fill="${shade(col, 1.7)}" opacity=".8">${letter}</text></svg>`;
}

let rosette: string | null = null;
export function rosetteSVG(): string {
  if (rosette) return rosette;
  let s = `<svg viewBox="0 0 300 300" aria-hidden="true"><g fill="none" stroke="currentColor">`;
  for (let i = 0; i < 30; i++) s += `<ellipse cx="150" cy="150" rx="122" ry="44" stroke-width=".6" opacity=".55" transform="rotate(${(i * 6).toFixed(1)} 150 150)"/>`;
  const wave = (r: number, a: number, k: number, w: number, op: number) => {
    let d = "";
    for (let t = 0; t <= 960; t++) {
      const th = (t / 960) * Math.PI * 2,
        rr = r + a * Math.sin(k * th);
      d += (t ? "L" : "M") + (150 + rr * Math.cos(th)).toFixed(1) + " " + (150 + rr * Math.sin(th)).toFixed(1);
    }
    return `<path d="${d}Z" stroke-width="${w}" opacity="${op}"/>`;
  };
  s += wave(140, 5, 60, 0.8, 0.8) + wave(134, 5, 60, 0.6, 0.55) + wave(76, 4, 36, 0.7, 0.7) + `<circle cx="150" cy="150" r="146" stroke-width="1.4" opacity=".8"/><circle cx="150" cy="150" r="70" stroke-width="1" opacity=".6"/>`;
  rosette = s + `</g></svg>`;
  return rosette;
}

const CORNER = `<svg viewBox="0 0 46 46" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.2"><path d="M2 44 V10 Q2 2 10 2 H44"/><path d="M8 44 V14 Q8 8 14 8 H44" opacity=".6"/><circle cx="16" cy="16" r="4"/><path d="M16 12 Q24 4 32 10 M12 16 Q4 24 10 32" opacity=".7"/></g></svg>`;
export const corners = () => ["tl", "tr", "bl", "br"].map((c) => `<span class="cback__c ${c}">${CORNER}</span>`).join("");

/** An envelope for a sealed bid (the reveal). */
export function envelopeSVG(ink: string): string {
  return `<svg viewBox="0 0 90 60" aria-hidden="true"><rect x="2" y="2" width="86" height="56" rx="2" fill="#efe4c4" stroke="#6b4a2b" stroke-width="1.4"/><path d="M2 4 L45 34 L88 4" fill="none" stroke="#6b4a2b" stroke-width="1.4"/><circle cx="45" cy="34" r="8" fill="${ink}" stroke="#18100a" stroke-width="1"/></svg>`;
}
