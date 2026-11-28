// @ts-nocheck
/* The Harbourmaster's matchbook (docs/ui/book-money.html, "small builders"), moved nearly verbatim: the cover, the
   inside with its rows of matches, the back with the pencilled note, the mini for the back pocket. The mock-up's
   world-hatch pattern (#hxl) is not on this page, so its two overlay rects are gone. */
let N = 0;
export function mbCover(mini = false) {
  const id = "bkmR" + ++N;
  const H = mini ? 200 : 164;
  return `<svg viewBox="0 0 330 ${mini ? 210 : 164}" aria-hidden="true">
  <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b8392d"/><stop offset=".45" stop-color="#9c271e"/><stop offset="1" stop-color="#6a1712"/></linearGradient>
  <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3a2414"/><stop offset=".5" stop-color="#5a3a22"/><stop offset="1" stop-color="#3a2414"/></linearGradient></defs>
  <rect x="0" y="0" width="330" height="${H}" rx="5" fill="url(#${id})"/>
  <rect x="0" y="0" width="330" height="6" rx="3" fill="#fff" opacity=".12"/>
  <rect x="11" y="12" width="308" height="${H - 24}" rx="2" fill="none" stroke="#f1ddb5" stroke-width="1.6" opacity=".85"/>
  <rect x="17" y="18" width="296" height="${H - 36}" fill="none" stroke="#f1ddb5" stroke-width=".7" opacity=".55"/>
  <g stroke="#f1ddb5" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round">
    <g transform="translate(0 ${mini ? 0 : -24}) ${mini ? "" : "translate(165 0) scale(.86) translate(-165 0)"}">
    <circle cx="165" cy="${mini ? 62 : 50}" r="7.5"/>
    <path d="M165 ${mini ? 70 : 58} V${mini ? 128 : 108} M149 ${mini ? 82 : 70} H181 M138 ${mini ? 106 : 90} Q144 ${mini ? 130 : 110} 165 ${mini ? 130 : 110} Q186 ${mini ? 130 : 110} 192 ${mini ? 106 : 90}"/>
    <path d="M133 ${mini ? 111 : 95} L138 ${mini ? 103 : 87} L145 ${mini ? 109 : 93} M197 ${mini ? 111 : 95} L192 ${mini ? 103 : 87} L185 ${mini ? 109 : 93}"/></g></g>
  ${mini ? "" : `<text x="165" y="114" text-anchor="middle" font-family="IM Fell English SC, Georgia, serif" font-size="27" fill="#f4e2bd" letter-spacing="1.5">The Anchor &amp; Chain</text>
  <text x="165" y="137" text-anchor="middle" font-family="Special Elite, monospace" font-size="14" fill="#f1ddb5" letter-spacing="3.5" opacity=".9">WHARF STEPS · PORTHAVEN</text>`}
  ${mini ? `<rect x="0" y="160" width="330" height="50" rx="4" fill="#8a2219"/><rect x="0" y="160" width="330" height="3" fill="#000" opacity=".25"/><rect x="14" y="172" width="302" height="24" rx="2" fill="url(#${id}g)"/>` : ""}
  </svg>`;
}
/* struck: how many matches are gone (one for each loan he has made you, at most 13) */
export function mbInside(struck = 2) {
  const id = "bkmI" + ++N;
  const gone = new Set([4, 11, 7, 2, 13, 9, 0, 5, 12, 1, 8, 3, 10].slice(0, Math.max(0, Math.min(13, struck))));
  let m = "";
  for (let k = 0; k < 15; k++) {
    if (gone.has(k)) continue;
    const x = 22 + k * 19.6;
    m += `<rect x="${x}" y="40" width="15" height="122" rx="1.5" fill="#efe3c4" stroke="#b9a983" stroke-width=".8"/><rect x="${x + 10}" y="40" width="5" height="122" fill="#000" opacity=".06"/>
          <rect x="${x - 1}" y="26" width="17" height="22" rx="7" fill="#7e1d16"/><ellipse cx="${x + 5}" cy="32" rx="3.5" ry="2.6" fill="#fff" opacity=".22"/>`;
  }
  return `<svg viewBox="0 0 330 210" aria-hidden="true">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6a1712"/><stop offset="1" stop-color="#4a0f0c"/></linearGradient>
    <linearGradient id="${id}g" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#3a2414"/><stop offset=".5" stop-color="#5a3a22"/><stop offset="1" stop-color="#3a2414"/></linearGradient></defs>
    <rect x="0" y="0" width="330" height="210" rx="5" fill="url(#${id})"/>
    <rect x="8" y="140" width="314" height="30" fill="#cdbb92"/><rect x="8" y="140" width="314" height="3" fill="#000" opacity=".2"/>
    ${m}
    <rect x="0" y="164" width="330" height="46" rx="4" fill="#8a2219"/><rect x="0" y="164" width="330" height="3" fill="#000" opacity=".3"/>
    <rect x="14" y="174" width="302" height="26" rx="2" fill="url(#${id}g)"/>
    <rect x="158" y="166" width="14" height="5" rx="1" fill="#9a9a94"/><rect x="158" y="202" width="14" height="5" rx="1" fill="#9a9a94"/>
  </svg>`;
}
export function mbBack() {
  return `<svg viewBox="0 0 330 164" aria-hidden="true"><rect x="0" y="0" width="330" height="164" rx="5" fill="#ece0c2"/>
    <rect x="12" y="12" width="306" height="140" fill="none" stroke="#a3271f" stroke-width="1" opacity=".35"/>
    <text x="165" y="36" text-anchor="middle" font-family="Special Elite, monospace" font-size="14" fill="#a3271f" opacity=".6" letter-spacing="2">OPEN LATE · NO QUESTIONS</text></svg>`;
}
/* a quiet ledger glyph for empty pages */
export const LEDGER_SVG = `<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="22" y="16" width="76" height="92" rx="3"/><path d="M34 16v92M44 34h42M44 46h42M44 58h42M44 70h30M44 82h36"/><path d="M80 94l8-8 8 8-8 8z"/></svg>`;
