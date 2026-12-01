/**
 * The Post's and the deal sheet's drawings, ported from docs/ui/post-deals.html: the postmark ring, the wax seal,
 * the swap arrows, the hold-to-stamp, the engraved portrait slot and the ward swatch.
 */
import { BOARD } from "@lien/engine";
import { esc } from "./model";
import { kitIcon } from "./kitx";

const hexToRgb = (h: string) => {
  const n = parseInt(h.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255] as const;
};
const rgbToHex = (r: number, g: number, b: number) =>
  "#" + ((1 << 24) | (Math.max(0, Math.min(255, Math.round(r))) << 16) | (Math.max(0, Math.min(255, Math.round(g))) << 8) | Math.max(0, Math.min(255, Math.round(b)))).toString(16).slice(1);
export function shade(hex: string, f: number): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(r * f, g * f, b * f);
}

let pmN = 0;
/** A circular postmark with its word around the rim and a kit icon in the middle. */
export function postmark(word: string, icon: string): string {
  const n = ++pmN;
  const rep = (word + " · ").repeat(3).slice(0, 44);
  const ic = kitIcon(icon).replace("<svg ", `<svg x="27" y="27" width="26" height="26" `);
  return `<svg viewBox="0 0 80 80" aria-hidden="true"><defs><path id="dlpm${n}" d="M40 40 m-28.5 0 a28.5 28.5 0 1 1 57 0 a28.5 28.5 0 1 1 -57 0"/></defs>
    <g fill="none" stroke="currentColor"><circle cx="40" cy="40" r="37.5" stroke-width="2.6"/><circle cx="40" cy="40" r="34.5" stroke-width=".8" opacity=".6"/><circle cx="40" cy="40" r="20" stroke-width="1.3"/></g>
    <text font-family="Special Elite, monospace" font-size="8.6" letter-spacing="1.1" fill="currentColor"><textPath href="#dlpm${n}">${esc(rep)}</textPath></text>${ic}</svg>`;
}

let wxN = 0;
/** A blob of sealing wax with a ring and an icon pressed into it. */
export function wax(color: string, icon: string): string {
  const n = ++wxN;
  const ic = kitIcon(icon).replace("<svg ", `<svg x="18" y="18" width="24" height="24" `).replace('stroke="currentColor"', `stroke="${shade(color, 1.9)}"`);
  return `<svg viewBox="0 0 60 60" aria-hidden="true"><defs><radialGradient id="dlwx${n}" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="${shade(color, 1.55)}"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="${shade(color, 0.55)}"/></radialGradient></defs>
    <path d="M30 3 C38 2 44 7 50 10 C56 14 58 22 57 30 C59 38 54 45 49 50 C43 56 36 58 29 57 C21 58 14 54 9 49 C4 43 2 36 3 29 C2 21 6 14 11 9 C16 5 23 3 30 3Z" fill="url(#dlwx${n})"/>
    <circle cx="30" cy="30" r="17" fill="none" stroke="${shade(color, 0.6)}" stroke-width="2"/><circle cx="30" cy="30" r="14.5" fill="none" stroke="${shade(color, 1.4)}" stroke-width=".8" opacity=".6"/>${ic}</svg>`;
}

/** Envelope kinds: the postmark class, the word on the rim, the icon, the wax colour. */
export const ENVELOPE: Record<string, { pm: string; word: string; icon: string; wax: string; k: string }> = {
  offer: { pm: "pm-offer", word: "BUREAU OF DEEDS", icon: "memo", wax: "#8a1f18", k: "Offer" },
  outgoing: { pm: "pm-offer", word: "BUREAU OF DEEDS", icon: "memo", wax: "#2a3f6b", k: "Your offer" },
  due: { pm: "pm-summons", word: "OBLIGATION DUE", icon: "column", wax: "#8a1f18", k: "Due from you" },
  contract: { pm: "pm-offer", word: "BUREAU OF DEEDS", icon: "column", wax: "#8a1f18", k: "In force" },
  ended: { pm: "pm-note", word: "BUREAU OF DEEDS", icon: "column", wax: "#5a5048", k: "Ended" },
  court: { pm: "pm-council", word: "COURT OF CHANCERY", icon: "gavel", wax: "#5a3f7a", k: "Court" },
  statement: { pm: "pm-bank", word: "MERCHANTS’ BANK", icon: "bourse", wax: "#2f5a3e", k: "Statement" },
  harbourmaster: { pm: "pm-note", word: "BY HAND", icon: "anchor", wax: "#2a2622", k: "Note" },
  tip: { pm: "pm-note", word: "IN CONFIDENCE", icon: "bourse", wax: "#2a2622", k: "Tip" },
  margin: { pm: "pm-summons", word: "MARGIN CALL", icon: "bourse", wax: "#8a1f18", k: "Margin call" },
  decision: { pm: "pm-council", word: "CITY HALL", icon: "column", wax: "#5a3f7a", k: "Notice" },
  notice: { pm: "pm-council", word: "CITY HALL", icon: "column", wax: "#5a3f7a", k: "Notice" },
  crisis: { pm: "pm-summons", word: "CITY HALL", icon: "column", wax: "#8a1f18", k: "Needs an answer" },
};

export const SWAP = `<svg viewBox="0 0 40 40" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 14 H32 M26 8 L32 14 L26 20"/><path d="M34 26 H8 M14 20 L8 26 L14 32"/></svg>`;
export const CLOSE = `<svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-close"/></svg>`;
export const XSVG = `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>`;

/** The hold-to-stamp: a rubber stamp on a brass handle (accepting, signing: irreversible, so it is held). */
export function holdHTML(id: string, word: string, ink: "green" | "blue" | "red", label: string, off?: string | null): string {
  return `<button type="button" class="dl-hold dl-hold--${ink}" id="${id}" aria-label="${esc(label)}: press and hold"
      data-tag="${esc(label)}" data-tag-d="Hold it until the ink fills the face. Let go early and nothing happens."${off ? ` aria-disabled="true" data-tag-why="${esc(off)}"` : ""}>
    <span class="dl-hold__lab">${esc(label)}<small>${off ? esc(off) : "press and hold"}</small></span>
    <span class="dl-hold__st" aria-hidden="true"><span class="dl-hold__knob"></span><span class="dl-hold__neck"></span><span class="dl-hold__block"></span><span class="dl-hold__face"><b>${esc(word)}</b></span></span></button>`;
}

/** The left swatch of a deed: its ward colour (kit v2 [data-ward]), or a tram / utility icon. */
export function swatch(sq: number): string {
  const b = BOARD[sq];
  if (b && b.kind === "street") return `<span class="dl-sw" data-ward="${(b as { ward: number }).ward - 1}"></span>`;
  const icon = b?.kind === "tram" ? "tram" : /gas/i.test(b?.name ?? "") ? "gas" : /water/i.test(b?.name ?? "") ? "water" : "phone";
  return `<span class="dl-sw is-icon">${kitIcon(icon)}</span>`;
}
export const wardAttr = (sq: number) => {
  const b = BOARD[sq];
  return b && b.kind === "street" ? `data-ward="${(b as { ward: number }).ward - 1}"` : "";
};

/** An engraved portrait slot (docs/art/portraits.js fills [data-por]). */
export const por = (id: string, cls: string, size = 56) => (id ? `<span class="${cls}" data-por="${esc(id)}" data-size="${size}"></span>` : `<span class="${cls}"></span>`);
