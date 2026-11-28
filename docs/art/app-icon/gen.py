import math, random
random.seed(7)
SQ = 'M 285 100 H 739 C 840 100 924 184 924 285 V 739 C 924 840 840 924 739 924 H 285 C 184 924 100 840 100 739 V 285 C 100 184 184 100 285 100 Z'
def wrap(name, defs, body):
    svg = f'''<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
<defs>
<clipPath id="sq"><path d="{SQ}"/></clipPath>
<filter id="drop" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur in="SourceAlpha" stdDeviation="14"/><feOffset dy="12"/><feComponentTransfer><feFuncA type="linear" slope="0.45"/></feComponentTransfer><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>
<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="3" seed="3"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0.22 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
<filter id="soft"><feGaussianBlur stdDeviation="6"/></filter>
{defs}
</defs>
<g filter="url(#drop)"><g clip-path="url(#sq)">{body}</g>
<path d="{SQ}" fill="none" stroke="rgba(255,255,255,0.18)" stroke-width="3"/></g>
</svg>'''
    html = f'''<!doctype html><html><head><meta charset="utf-8"><style>html,body{{margin:0;width:1024px;height:1024px;overflow:hidden}}svg{{display:block}}</style>
<script>document.documentElement.style.background=(location.search.match(/bg=(\\w+)/)||[0,'888'])[1].replace(/^/,'#')</script></head><body>{svg}</body></html>'''
    open(name + '.html', 'w').write(html)

def blob(cx, cy, r, amp, n=28, seed=1):
    rnd = random.Random(seed); pts = []
    for i in range(n):
        a = 2*math.pi*i/n
        rr = r + rnd.uniform(-amp, amp) + (amp*1.6 if rnd.random() < .18 else 0)
        pts.append((cx + rr*math.cos(a), cy + rr*math.sin(a)))
    # smooth closed catmull-rom → bezier
    d = f'M {pts[0][0]:.1f} {pts[0][1]:.1f} '
    for i in range(n):
        p0, p1, p2, p3 = pts[i-1], pts[i], pts[(i+1)%n], pts[(i+2)%n]
        c1 = (p1[0]+(p2[0]-p0[0])/6, p1[1]+(p2[1]-p0[1])/6)
        c2 = (p2[0]-(p3[0]-p1[0])/6, p2[1]-(p3[1]-p1[1])/6)
        d += f'C {c1[0]:.1f} {c1[1]:.1f} {c2[0]:.1f} {c2[1]:.1f} {p2[0]:.1f} {p2[1]:.1f} '
    return d + 'Z'

def ring_dots(cx, cy, r, n, rad, fill):
    return ''.join(f'<circle cx="{cx+r*math.cos(2*math.pi*i/n):.1f}" cy="{cy+r*math.sin(2*math.pi*i/n):.1f}" r="{rad}" fill="{fill}"/>' for i in range(n))

FLORIN = '<text x="{x}" y="{y}" text-anchor="middle" font-family="Bodoni 72, Didot, serif" font-style="italic" font-weight="400" font-size="{s}" fill="{f}" {extra}>ƒ</text>'

# ---------- A: the wax seal on a ledger page
lines = ''.join(f'<line x1="100" x2="924" y1="{y}" y2="{y}" stroke="#7d93b5" stroke-opacity=".45" stroke-width="3"/>' for y in range(178, 924, 58))
A_defs = '''
<linearGradient id="pA" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f7f1df"/><stop offset="1" stop-color="#e2d3ad"/></linearGradient>
<radialGradient id="waxA" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="#d2493a"/><stop offset=".55" stop-color="#a3271f"/><stop offset="1" stop-color="#5e1210"/></radialGradient>
<radialGradient id="waxB" cx=".6" cy=".7" r=".75"><stop offset="0" stop-color="#b8352a"/><stop offset="1" stop-color="#7c1a15"/></radialGradient>
<linearGradient id="ribA" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#22402e"/><stop offset=".5" stop-color="#3d6b4c"/><stop offset="1" stop-color="#1d3627"/></linearGradient>
<radialGradient id="vig" cx=".5" cy=".45" r=".75"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#5a3a12" stop-opacity=".35"/></radialGradient>'''
seal = blob(512, 470, 262, 14, 30, 4)
A = f'''<rect width="1024" height="1024" fill="url(#pA)"/>{lines}
<line x1="232" x2="232" y1="100" y2="924" stroke="#c2453a" stroke-width="4"/><line x1="244" x2="244" y1="100" y2="924" stroke="#c2453a" stroke-width="2"/>
<rect width="1024" height="1024" fill="#fff" filter="url(#grain)" opacity=".5"/>
<rect width="1024" height="1024" fill="url(#vig)"/>
<g>
 <path d="M 440 640 L 360 960 L 410 925 L 445 975 L 520 660 Z" fill="url(#ribA)"/>
 <path d="M 584 640 L 664 960 L 614 925 L 579 975 L 504 660 Z" fill="url(#ribA)"/>
</g>
<path d="{seal}" transform="translate(6 16)" fill="#3a0806" opacity=".35" filter="url(#soft)"/>
<path d="{seal}" fill="url(#waxA)"/>
<circle cx="512" cy="470" r="192" fill="url(#waxB)"/>
<circle cx="512" cy="470" r="192" fill="none" stroke="#5e1210" stroke-width="10" opacity=".55"/>
<circle cx="512" cy="470" r="200" fill="none" stroke="#e56a55" stroke-width="5" opacity=".55" transform="translate(-3 -4)"/>
{ring_dots(512,470,166,36,6,"#6e1511")}
{ring_dots(511,468,166,36,3.5,"#e0735e")}
{FLORIN.format(x=518,y=592,s=330,f="#5e1210",extra='transform="translate(5 6)"')}
{FLORIN.format(x=518,y=592,s=330,f="#e8806a",extra='transform="translate(-3 -4)"')}
{FLORIN.format(x=518,y=592,s=330,f="#9b231b",extra='')}
<ellipse cx="420" cy="340" rx="80" ry="34" fill="#fff" opacity=".18" transform="rotate(-35 420 340)"/>'''
wrap('A', A_defs, A)

# ---------- B: the florin coin on green leather
ticks = ''.join(f'<line x1="{512+300*math.cos(a):.1f}" y1="{512+300*math.sin(a):.1f}" x2="{512+322*math.cos(a):.1f}" y2="{512+322*math.sin(a):.1f}" stroke="#6b4e1a" stroke-width="5"/>' for a in [2*math.pi*i/120 for i in range(120)])
B_defs = '''
<radialGradient id="lea" cx=".45" cy=".35" r=".85"><stop offset="0" stop-color="#3f6a4d"/><stop offset=".7" stop-color="#24412f"/><stop offset="1" stop-color="#14261a"/></radialGradient>
<radialGradient id="gold" cx=".38" cy=".3" r=".85"><stop offset="0" stop-color="#fbe9a8"/><stop offset=".45" stop-color="#ddb85e"/><stop offset=".8" stop-color="#a7812f"/><stop offset="1" stop-color="#6e5018"/></radialGradient>
<linearGradient id="rim" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff0b8"/><stop offset=".5" stop-color="#b08d3c"/><stop offset="1" stop-color="#5b4114"/></linearGradient>
<linearGradient id="rimIn" x1="1" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#fff0b8"/><stop offset=".5" stop-color="#b08d3c"/><stop offset="1" stop-color="#5b4114"/></linearGradient>
<linearGradient id="gF" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff3c4"/><stop offset=".5" stop-color="#e2bd62"/><stop offset="1" stop-color="#9c7529"/></linearGradient>'''
B = f'''<rect width="1024" height="1024" fill="url(#lea)"/>
<rect width="1024" height="1024" fill="#000" filter="url(#grain)" opacity=".9"/>
<rect x="138" y="138" width="748" height="748" rx="150" fill="none" stroke="#d9b866" stroke-width="7" opacity=".85"/>
<rect x="158" y="158" width="708" height="708" rx="132" fill="none" stroke="#d9b866" stroke-width="2.5" stroke-dasharray="2 10" stroke-linecap="round" opacity=".8"/>
<circle cx="520" cy="532" r="330" fill="#000" opacity=".5" filter="url(#soft)"/>
<circle cx="512" cy="512" r="324" fill="url(#rim)"/>
{ticks}
<circle cx="512" cy="512" r="298" fill="url(#rim)"/>
<circle cx="512" cy="512" r="272" fill="url(#gold)"/>
<circle cx="512" cy="512" r="272" fill="none" stroke="url(#rimIn)" stroke-width="10"/>
{ring_dots(512,512,246,72,5.5,"#8a6824")}
{ring_dots(511,511,246,72,3,"#fff1c0")}
<circle cx="512" cy="512" r="222" fill="none" stroke="#8a6824" stroke-width="3" opacity=".7"/>
{FLORIN.format(x=522,y=650,s=400,f="#5b4114",extra='transform="translate(6 8)" opacity=".85"')}
{FLORIN.format(x=522,y=650,s=400,f="#fff6d0",extra='transform="translate(-3 -4)"')}
{FLORIN.format(x=522,y=650,s=400,f="url(#gF)",extra='')}
<path d="M 300 360 A 250 250 0 0 1 560 268" fill="none" stroke="#fff" stroke-width="14" stroke-linecap="round" opacity=".35"/>'''
wrap('B', B_defs, B)

# ---------- C: the ledger book
def corner(x, y, sx, sy):
    return f'<g transform="translate({x} {y}) scale({sx} {sy})"><path d="M 0 0 L 120 0 L 0 120 Z" fill="url(#brass)"/><path d="M 0 0 L 120 0 L 0 120 Z" fill="none" stroke="#3d2b0e" stroke-width="4"/><path d="M 14 14 L 96 14 L 14 96 Z" fill="none" stroke="#fff3c0" stroke-width="2" opacity=".6"/><circle cx="34" cy="34" r="8" fill="#5b4114"/><circle cx="32" cy="32" r="5" fill="#ffeaa0"/></g>'
C_defs = '''
<linearGradient id="wal" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4a3424"/><stop offset="1" stop-color="#1a120b"/></linearGradient>
<linearGradient id="cla" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8a2f2a"/><stop offset=".6" stop-color="#5e1f1a"/><stop offset="1" stop-color="#3a110d"/></linearGradient>
<linearGradient id="spine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#2a0b08"/><stop offset=".5" stop-color="#6e2620"/><stop offset="1" stop-color="#3a110d"/></linearGradient>
<linearGradient id="brass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fbe3a0"/><stop offset=".45" stop-color="#c9a24c"/><stop offset="1" stop-color="#6e5018"/></linearGradient>
<linearGradient id="gilt" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1bd"/><stop offset=".5" stop-color="#d9b866"/><stop offset="1" stop-color="#8f6d25"/></linearGradient>
<linearGradient id="silk" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#1d3627"/><stop offset=".5" stop-color="#4b7d5a"/><stop offset="1" stop-color="#1d3627"/></linearGradient>
<linearGradient id="pages" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#f3eedf"/><stop offset="1" stop-color="#cdbb92"/></linearGradient>'''
pagelines = ''.join(f'<line x1="268" x2="806" y1="{y}" y2="{y}" stroke="#a89466" stroke-width="1.5"/>' for y in range(842, 864, 5))
C = f'''<rect width="1024" height="1024" fill="url(#wal)"/>
<rect width="1024" height="1024" fill="#000" filter="url(#grain)"/>
<rect x="250" y="190" width="580" height="680" rx="14" fill="#000" opacity=".55" filter="url(#soft)" transform="translate(10 18)"/>
<rect x="262" y="820" width="552" height="52" rx="6" fill="url(#pages)"/>{pagelines}
<rect x="228" y="160" width="590" height="680" rx="18" fill="url(#cla)"/>
<rect x="228" y="160" width="590" height="680" rx="18" fill="#000" filter="url(#grain)" opacity=".8"/>
<rect x="228" y="160" width="74" height="680" rx="18" fill="url(#spine)"/>
<line x1="302" y1="160" x2="302" y2="840" stroke="#1f0806" stroke-width="5" opacity=".7"/>
<rect x="340" y="206" width="434" height="588" rx="6" fill="none" stroke="url(#gilt)" stroke-width="6"/>
<rect x="356" y="222" width="402" height="556" rx="4" fill="none" stroke="url(#gilt)" stroke-width="2"/>
<ellipse cx="557" cy="500" rx="150" ry="190" fill="#3a110d" opacity=".55"/>
<ellipse cx="557" cy="500" rx="150" ry="190" fill="none" stroke="url(#gilt)" stroke-width="5"/>
<text x="560" y="590" text-anchor="middle" font-family="Big Caslon, Baskerville, serif" font-style="italic" font-size="290" fill="#2a0b08" transform="translate(4 6)">&amp;</text>
<text x="560" y="590" text-anchor="middle" font-family="Big Caslon, Baskerville, serif" font-style="italic" font-size="290" fill="url(#gilt)">&amp;</text>
{corner(818,160,-1,1)}{corner(818,840,-1,-1)}
<path d="M 640 836 L 640 975 L 668 948 L 696 975 L 696 836 Z" fill="url(#silk)"/>
<rect x="228" y="160" width="590" height="680" rx="18" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="3"/>'''
wrap('C', C_defs, C)

# ---------- D: harbour light
sky = ''.join(f'<line x1="100" x2="924" y1="{y}" y2="{y}" stroke="#c9d6f0" stroke-opacity="{0.05+0.08*(y-100)/560:.3f}" stroke-width="2"/>' for y in range(104, 660, 9))
waves = ''
for k, y in enumerate(range(690, 930, 22)):
    d = f'M 80 {y} ' + ' '.join(f'q 26 {-9 if (i+k)%2 else 9} 52 0' for i in range(18))
    waves += f'<path d="{d}" fill="none" stroke="#9fb6dd" stroke-opacity="{0.55-0.03*k:.2f}" stroke-width="3"/>'
D_defs = '''
<linearGradient id="night" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0d1730"/><stop offset=".65" stop-color="#22355f"/><stop offset="1" stop-color="#101a33"/></linearGradient>
<linearGradient id="beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffe7a0" stop-opacity=".85"/><stop offset="1" stop-color="#ffe7a0" stop-opacity="0"/></linearGradient>
<linearGradient id="beamL" x1="1" y1="0" x2="0" y2="0"><stop offset="0" stop-color="#ffe7a0" stop-opacity=".7"/><stop offset="1" stop-color="#ffe7a0" stop-opacity="0"/></linearGradient>
<linearGradient id="tower" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#cfc6ad"/><stop offset=".45" stop-color="#f6f0dc"/><stop offset="1" stop-color="#9c937c"/></linearGradient>
<linearGradient id="towerR" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7c1a15"/><stop offset=".45" stop-color="#c2392c"/><stop offset="1" stop-color="#5e1210"/></linearGradient>
<radialGradient id="glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff4c8"/><stop offset=".35" stop-color="#ffd76a" stop-opacity=".8"/><stop offset="1" stop-color="#ffd76a" stop-opacity="0"/></radialGradient>
<linearGradient id="giltD" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff1bd"/><stop offset=".5" stop-color="#d9b866"/><stop offset="1" stop-color="#8f6d25"/></linearGradient>'''
def band(y0, y1, w0, w1, fill):
    return f'<path d="M {604-w0/2} {y0} L {604+w0/2} {y0} L {604+w1/2} {y1} L {604-w1/2} {y1} Z" fill="{fill}"/>'
tw = lambda y: 64 + (y-330)*0.17
D = f'''<rect width="1024" height="1024" fill="url(#night)"/>{sky}
<circle cx="300" cy="250" r="56" fill="#f3eedf" opacity=".9"/><circle cx="322" cy="238" r="52" fill="#16224a"/>
<path d="M 604 318 L 1000 196 L 1000 420 Z" fill="url(#beam)"/>
<path d="M 604 318 L 120 220 L 120 400 Z" fill="url(#beamL)"/>
<circle cx="604" cy="318" r="120" fill="url(#glow)"/>
<path d="M 470 700 Q 520 640 600 650 Q 690 630 760 700 Z" fill="#141d33"/>
{band(380,450,tw(380),tw(450),"url(#towerR)")}{band(450,520,tw(450),tw(520),"url(#tower)")}{band(520,590,tw(520),tw(590),"url(#towerR)")}{band(590,660,tw(590),tw(660),"url(#tower)")}
<rect x="560" y="362" width="88" height="20" fill="#2b2a26"/>
<rect x="574" y="290" width="60" height="72" fill="#ffe08a"/>
<path d="M 566 290 L 642 290 L 604 248 Z" fill="#2b2a26"/><rect x="574" y="290" width="60" height="72" fill="none" stroke="#2b2a26" stroke-width="6"/>
<line x1="594" y1="290" x2="594" y2="362" stroke="#2b2a26" stroke-width="3"/><line x1="614" y1="290" x2="614" y2="362" stroke="#2b2a26" stroke-width="3"/>
<rect x="80" y="660" width="880" height="300" fill="#0f1a35"/>{waves}
<path d="M 604 690 L 560 960 L 648 960 Z" fill="#ffe08a" opacity=".18"/>
<path d="M 330 650 l 60 0 l -8 18 l -48 0 z M 358 650 l 0 -64 l 26 52 z" fill="#0a1022"/>
<rect x="132" y="132" width="760" height="760" rx="155" fill="none" stroke="url(#giltD)" stroke-width="6" opacity=".9"/>
<g transform="translate(262 772)"><circle r="78" fill="#0d1730" stroke="url(#giltD)" stroke-width="6"/>
{FLORIN.format(x=6,y=48,s=150,f="url(#giltD)",extra='')}</g>'''
wrap('D', D_defs, D)
print('ok')
