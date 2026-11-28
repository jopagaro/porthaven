// @ts-nocheck
/* The final edition's engraving (docs/ui/pause-end.html, verbatim; its patterns renamed qzSky/qzSea). */
export const ENGRAVING_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
  <pattern id="qzSea" width="10" height="3" patternUnits="userSpaceOnUse"><path d="M0 1.5 Q2.5 0 5 1.5 T10 1.5" fill="none" stroke="#1e1d1a" stroke-width=".55"/></pattern>
  <radialGradient id="qzBrass" cx=".38" cy=".3" r=".8"><stop offset="0" stop-color="#fbe6a2"/><stop offset=".45" stop-color="#d4ae57"/><stop offset="1" stop-color="#8d6a26"/></radialGradient>
  <pattern id="qzSky" width="4" height="2.6" patternUnits="userSpaceOnUse"><rect width="4" height=".55" fill="#1e1d1a" opacity=".7"/></pattern>
</defs></svg>`;
export function engraving(ink = "#a3271f") { return `<svg viewBox="0 0 400 230" preserveAspectRatio="xMidYMid slice" aria-hidden="true" style="width:100%;height:178px;display:block;border:1px solid #1e1d1a">
  <rect width="400" height="230" fill="#e7e0ca"/><rect width="400" height="130" fill="url(#qzSky)"/>
  <circle cx="300" cy="96" r="26" fill="#e7e0ca"/><circle cx="300" cy="96" r="26" fill="url(#qzSky)" opacity=".35"/>
  <path d="M0 128 L18 118 L30 122 L44 106 L58 110 L60 92 L66 92 L68 104 L84 100 L96 112 L110 96 L118 96 L120 84 L126 72 L132 84 L134 96 L150 98 L160 110 L176 104 L190 116 L210 112 L224 120 L240 116 L250 130 L0 130Z" fill="#2a2824"/>
  <path d="M118 84 Q126 60 134 84Z" fill="#2a2824"/><rect x="125" y="56" width="2" height="10" fill="#2a2824"/>
  <g fill="${ink}" stroke="#1e1d1a" stroke-width=".6"><path d="M44 106 V88 L56 92 L44 96"/><path d="M84 100 V82 L96 86 L84 90"/><path d="M126 56 V44 L138 48 L126 52"/><path d="M190 116 V98 L202 102 L190 106"/></g>
  <g stroke="#1e1d1a" stroke-width="1"><path d="M44 106 V88 M84 100 V82 M190 116 V98"/></g>
  <rect y="130" width="400" height="100" fill="url(#qzSea)"/>
  <path d="M250 150 L340 150 L334 158 L256 158Z" fill="#2a2824"/><rect x="262" y="140" width="48" height="10" fill="#2a2824"/><rect x="282" y="120" width="8" height="20" fill="#2a2824"/>
  <path d="M286 118 q-14 -12 -6 -26 q8 -14 -6 -26" fill="none" stroke="#2a2824" stroke-width="5" opacity=".45"/>
  <path d="M340 160 L400 156 L400 166 L344 166Z" fill="#2a2824"/><path d="M360 156 L364 92 L374 92 L378 156Z" fill="#e7e0ca" stroke="#2a2824" stroke-width="1.2"/>
  <path d="M362 122 H376 M361 140 H377" stroke="#2a2824" stroke-width="6"/><rect x="362" y="80" width="14" height="12" fill="#2a2824"/><path d="M360 80 L369 70 L378 80Z" fill="#2a2824"/>
  <path d="M60 170 l16 -26 l2 26Z M78 170 l10 -18 l1 18Z" fill="#2a2824"/><path d="M54 170 L96 170 L90 176 L58 176Z" fill="#2a2824"/>
  <path d="M150 60 q5 -4 10 0 q5 -4 10 0 M190 42 q4 -3 8 0 q4 -3 8 0 M220 70 q3 -2.5 6 0 q3 -2.5 6 0" fill="none" stroke="#2a2824" stroke-width="1.2"/>
  <rect x=".5" y=".5" width="399" height="229" fill="none" stroke="#1e1d1a"/></svg>`; }
