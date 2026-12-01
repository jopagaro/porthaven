// @ts-nocheck
/* The city board, ported from docs/ingame.html (the approved mock-up). Sections 0-10 (the Porthaven world engine) and the
   board layer are the mock-up's code, moved here nearly verbatim. The sample game is gone: everything the board shows comes
   from the model the board screen (index.ts) builds from the engine's view, and every animation is called from an engine event. */
export function createCity(H){
"use strict";
const BOARD_LAYER=true; let PLINTH_NEXT=null;
/* ====== PORTHAVEN WORLD ENGINE, copied from porthaven-map.html (sections 0-10), patched again for the in-game board layer: plinths under the forty squares, no pixel plaques (the board layer draws brass discs) ====== */
/* =====================================================================
   0. UTILITIES
   ===================================================================== */
let reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const $ = s => document.querySelector(s);
function hash(a,b,c,d){let h=Math.imul(a|0,374761393)^Math.imul(b|0,668265263)^Math.imul(c|0,1274126177)^Math.imul(d|0,2246822519);h=Math.imul(h^(h>>>13),3266489917);h^=h>>>16;return (h>>>0)/4294967296;}
function rng(seed){let a=seed>>>0||1;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296;};}
function hexToRgb(h){const n=parseInt(h.slice(1),16);return[n>>16,(n>>8)&255,n&255];}
function rgbToHex(r,g,b){return"#"+((1<<24)|(Math.max(0,Math.min(255,Math.round(r)))<<16)|(Math.max(0,Math.min(255,Math.round(g)))<<8)|Math.max(0,Math.min(255,Math.round(b)))).toString(16).slice(1);}
const _shadeCache=new Map();
function shade(hex,f){const k=hex+f;let v=_shadeCache.get(k);if(v)return v;const[r,g,b]=hexToRgb(hex);v=rgbToHex(r*f,g*f,b*f);_shadeCache.set(k,v);return v;}
function mix(a,b,t){const A=hexToRgb(a),B=hexToRgb(b);return rgbToHex(A[0]+(B[0]-A[0])*t,A[1]+(B[1]-A[1])*t,A[2]+(B[2]-A[2])*t);}
const pick=(R,arr)=>arr[Math.floor(R()*arr.length)%arr.length];

/* =====================================================================
   1. BOARD DATA  (identical to art-direction.html)
   ===================================================================== */
const WARDS=[
 {n:"The Docks",c:"#5d6b74"},{n:"Tannery Hill",c:"#8a5a3c"},{n:"Old Market",c:"#6b7a3c"},{n:"Foundry Quarter",c:"#4a4a52"},
 {n:"Canal District",c:"#3c6b6b"},{n:"University Heights",c:"#5a4a7a"},{n:"Embassy Row",c:"#7a3c4a"},{n:"Crown Heights",c:"#9a7a2c"}];
const SQ=["Customs House","Wharf Row|0","Gazette","Chandler's Lane|0","Assessor's Office","Harbour Tramway","Tanner's Yard|1","Ministry Memo","Hide Street|1","Lime Kiln Road|1",
"Debtors' Gaol","Corn Exchange|2","Waterworks","Fishmonger's Row|2","Guildhall Lane|2","Market Tramway","Bellows Street|3","Gazette","Anvil Row|3","Smelter's Way|3",
"The Bourse","Lock Street|4","Ministry Memo","Barge Walk|4","Gas & Light Co.","Canal Tramway","Scholar's Gate|5","Observatory Rise|5","Telephone Exchange","Lyceum Crescent|5",
"Court of Chancery","Consulate Square|6","Legation Walk|6","Gazette","Ambassador's Mile|6","Heights Tramway","Ministry Memo","Crown Terrace|7","Luxury Levy","Sovereign Parade|7"].map((s,i)=>{const[n,w]=s.split("|");return{i,name:n,ward:w===undefined?-1:+w};});
const OWN=[]; /* the seats (and, last, the city as a holder): {n,c}, filled by sync() from the engine's seats and inks */
/* prices, rents and the ladder are the engine's (H.board): the board draws, it never prices */
const LEVELS=["Empty lot","Terrace","Tenement","Block","Tower"];
const ROMAN=["I","II","III","IV","V","VI","VII","VIII"];

/* =====================================================================
   2. PALETTE & WARD STYLES
   ===================================================================== */
const C={outline:"#231a14",glass:"#34434b",glassHi:"#8aa0a4",door:"#3a2a1e",stone:"#c4b89c",stoneDk:"#8f846c",slate:"#55606a",terra:"#b4563a",copper:"#6fa08c",brass:"#c9a54a",cream:"#ece2c4",snow:"#eef1ec",snowSh:"#cfd8e0",wood:"#7a5a3a",lamp:"#2b2a26"};
const STY=[
 {k:"docks",   walls:["#9a5b42","#8a6a52","#7e4634","#a8826a","#6f5a4c"],roof:"#55606a",gable:"tri", stone:"#b4a78e",tower:"#a8705a"},
 {k:"tannery", walls:["#a05a40","#8f4a36","#b07050","#96654a"],roof:"#5d4038",gable:"step",stone:"#b8a48a",tower:"#b07a5a"},
 {k:"market",  walls:["#d4a24c","#d98c6c","#8fb8ac","#e3cc7e","#cf7f5f"],roof:"#b4563a",gable:"step",stone:"#d8c8a0",tower:"#d8c49a"},
 {k:"foundry", walls:["#7e4634","#6e4a3c","#8a5a48","#75503e"],roof:"#3d464e",gable:"tri", stone:"#9a8e78",tower:"#8e6a58"},
 {k:"canal",   walls:["#8fb8ac","#e6d8b4","#d98c6c","#c79aa8","#a8c0d0"],roof:"#7a4a34",gable:"bell",stone:"#d4c6a4",tower:"#c9bfa6"},
 {k:"univ",    walls:["#cdb48a","#d8c49a","#c9bea4","#bca983"],roof:"#6fa08c",gable:"step",stone:"#d2c29c",tower:"#d6c9a8"},
 {k:"embassy", walls:["#ece4d0","#e6d8b4","#ddd2bc","#f0e8d6"],roof:"#55606a",gable:"none",stone:"#e4dcc6",tower:"#e8e0cc"},
 {k:"crown",   walls:["#e3b878","#e09a74","#ecd5a8","#d4a24c"],roof:"#b4563a",gable:"tri", stone:"#e6d2a8",tower:"#e2cfa4"}];

/* =====================================================================
   3. ISO MATH & WORLD DIMENSIONS
   ===================================================================== */
/* Canonical geography: grid +y is SOUTH (the sea lies along the lower-left edge of the screen),
   grid -y is NORTH (upper right), -x is WEST (upper left), +x is EAST (lower right). */
const N=64, TOP=200;
const WW=N*32, WH=TOP+N*16+44;
const OX=N*16;
function P(x,y,z=0){return[(x-y)*16+OX,(x+y)*8+TOP-z];}
/* The Ring Boulevard: centre-line waypoints, clockwise from the south-east corner (Customs House).
   The jogs let it follow the waterfront, the canal and the hills, so it never reads as a square board. */
const RING=[[52,49],[34,49],[34,47],[13,47],[13,15],[33,15],[33,17],[50,17],[50,32],[52,32],[52,49]];
const SEG=[];let PER=0;
for(let i=0;i<RING.length-1;i++){const a=RING[i],b=RING[i+1],dx=Math.sign(b[0]-a[0]),dy=Math.sign(b[1]-a[1]),len=Math.abs(b[0]-a[0])+Math.abs(b[1]-a[1]);SEG.push({a,b,dx,dy,len,s0:PER,nx:dy,ny:-dx});PER+=len;}
function segIdx(s){s=((s%PER)+PER)%PER;for(let i=0;i<SEG.length;i++)if(s<SEG[i].s0+SEG[i].len)return[i,s-SEG[i].s0];return[SEG.length-1,SEG[SEG.length-1].len];}
function posAt(s){const[i,t]=segIdx(s),g=SEG[i];return[g.a[0]+g.dx*t,g.a[1]+g.dy*t];}
/* a lane parallel to the centre line; off>0 is toward the outside of the Ring (mitred at corners) */
function laneAt(s,off){const[i,t]=segIdx(s),g=SEG[i],p=SEG[(i-1+SEG.length)%SEG.length],n=SEG[(i+1)%SEG.length];
  const sx=g.a[0]+(p.nx+g.nx)*off,sy=g.a[1]+(p.ny+g.ny)*off,ex=g.b[0]+(g.nx+n.nx)*off,ey=g.b[1]+(g.ny+n.ny)*off,f=t/g.len;return[sx+(ex-sx)*f,sy+(ey-sy)*f];}
function axisAt(s){const[i]=segIdx(s);return SEG[i].dx?"x":"y";}
/* plots of the forty squares (3x3 tiles). "y": street on the plot's +y side; "x": street on its +x side (mirrored sprite) */
const PLOT={};
[[1,44,45],[2,41,45],[3,38,45],[4,35,45],[5,30,43],[6,27,43],[7,24,43],[8,18,43],[9,15,43],
 [21,14,11],[22,17,11],[23,23,11],[24,26,11],[25,29,11],[26,34,13],[27,37,13],[28,40,13],[29,43,13]].forEach(([i,x0,y0])=>PLOT[i]={x0,y0,o:"y"});
[[11,9,43],[12,9,40],[13,9,37],[14,9,34],[15,9,31],[16,9,28],[17,9,25],[18,9,22],[19,9,19],
 [31,46,18],[32,46,21],[33,46,24],[34,46,27],[35,48,33],[36,48,36],[37,48,39],[38,48,42],[39,48,45]].forEach(([i,x0,y0])=>PLOT[i]={x0,y0,o:"x"});
PLOT[0]={x0:53,y0:50,o:"y"};PLOT[10]={x0:9,y0:48,o:"x"};PLOT[20]={x0:9,y0:11,o:"y"};PLOT[30]={x0:51,y0:13,o:"y"};
function plotOf(i){return PLOT[i];}
const CORNER_PT={0:[52,49],10:[13,47],20:[13,15],30:[50,17]};
function stopPt(i){if(i%10===0)return CORNER_PT[i];const p=PLOT[i];return p.o==="y"?[p.x0+1.5,p.y0+4]:[p.x0+4,p.y0+1.5];}
function sOfPt([x,y]){for(const g of SEG){const x0=Math.min(g.a[0],g.b[0]),x1=Math.max(g.a[0],g.b[0]),y0=Math.min(g.a[1],g.b[1]),y1=Math.max(g.a[1],g.b[1]);
  if(x>=x0-1e-6&&x<=x1+1e-6&&y>=y0-1e-6&&y<=y1+1e-6)return g.s0+Math.abs(x-g.a[0])+Math.abs(y-g.a[1]);}return 0;}
const S_OF=Array.from({length:40},(_,i)=>sOfPt(stopPt(i)));
function sOf(i){return S_OF[i];}

/* =====================================================================
   4. PIXEL RASTER HELPERS (no anti-aliasing anywhere)
   ===================================================================== */
function poly(g,pts,col){g.fillStyle=col;let y0=1e9,y1=-1e9;for(const p of pts){if(p[1]<y0)y0=p[1];if(p[1]>y1)y1=p[1];}
  const n=pts.length;for(let y=Math.floor(y0);y<Math.ceil(y1);y++){const yc=y+.5,xs=[];
    for(let i=0;i<n;i++){const a=pts[i],b=pts[(i+1)%n];if((a[1]<=yc&&b[1]>yc)||(b[1]<=yc&&a[1]>yc))xs.push(a[0]+(yc-a[1])*(b[0]-a[0])/(b[1]-a[1]));}
    xs.sort((p,q)=>p-q);for(let i=0;i+1<xs.length;i+=2){const xa=Math.round(xs[i]),xb=Math.round(xs[i+1]);if(xb>xa)g.fillRect(xa,y,xb-xa,1);}}}
function px(g,x,y,w,h,c){g.fillStyle=c;g.fillRect(Math.round(x),Math.round(y),w,h);}
const DIAMOND=[];for(let y=0;y<16;y++){const r=y<8?y:15-y;DIAMOND.push([14-2*r,4+4*r]);}
function diamondFill(g,x,y,col){g.fillStyle=col;for(let r=0;r<16;r++)g.fillRect(x+DIAMOND[r][0],y+r,DIAMOND[r][1],1);}
function inDiamond(dx,dy){if(dy<0||dy>15)return false;const[a,w]=DIAMOND[dy];return dx>=a&&dx<a+w;}

/* Sprite: a cached offscreen canvas built in a canonical frame, optionally mirrored */
class Spr{
  constructor(fx,fy,maxZ,mir){const PL=PLINTH_NEXT;PLINTH_NEXT=null;if(PL)maxZ+=PL.h;this.w=(fx+fy)*16+8;this.ox=fy*16+4;this.oy=maxZ+6;this.h=this.oy+(fx+fy)*8+8;
    this.c=document.createElement("canvas");this.c.width=this.w;this.c.height=this.h;this.g=this.c.getContext("2d");this.mir=!!mir;this.win=[];this.smoke=[];this.beacons=[];if(PL)plinthInit(this,fx,fy,PL);}
  p(x,y,z=0){return[this.ox+(x-y)*16,this.oy+(x+y)*8-z];}
  finish(outline=true){if(this.plinth)plinthEdge(this);
    let c=this.c;
    if(this.mir){const m=document.createElement("canvas");m.width=this.w;m.height=this.h;const g=m.getContext("2d");g.translate(this.w,0);g.scale(-1,1);g.drawImage(c,0,0);c=m;
      this.win=this.win.map(([x,y,h])=>[this.w-1-x,y,h]);this.smoke=this.smoke.map(([x,y,k])=>[this.w-x,y,k]);this.beacons=this.beacons.map(([x,y,c2])=>[this.w-x,y,c2]);}
    this.ax=this.mir?this.w-this.ox:this.ox;this.ay=this.oy;
    if(outline){const o=document.createElement("canvas");o.width=this.w+2;o.height=this.h+2;const g=o.getContext("2d");
      for(const[dx,dy]of[[0,1],[2,1],[1,0],[1,2]])g.drawImage(c,dx,dy);
      g.globalCompositeOperation="source-in";g.fillStyle=C.outline;g.fillRect(0,0,o.width,o.height);g.globalCompositeOperation="source-over";g.drawImage(c,1,1);
      c=o;this.ax+=1;this.ay+=1;this.win=this.win.map(([x,y,h])=>[x+1,y+1,h]);this.smoke=this.smoke.map(([x,y,k])=>[x+1,y+1,k]);this.beacons=this.beacons.map(([x,y,c2])=>[x+1,y+1,c2]);}
    this.img=c;this.iw=c.width;this.ih=c.height;
    this.alpha=null;return this;}
  hit(x,y){if(x<0||y<0||x>=this.iw||y>=this.ih)return false;if(!this.alpha){this.alpha=this.img.getContext("2d").getImageData(0,0,this.iw,this.ih).data;}return this.alpha[(Math.floor(y)*this.iw+Math.floor(x))*4+3]>40;}
}
function lit(s,normal){const left=(normal==="-x"||normal==="+y");return left!==s.mir;}
const WALL_DARK=.74, ROOF_LIT=1.06, ROOF_DARK=.78;
function faceL(s,x0,x1,Y){return{s,len:x1-x0,pt:(u,z)=>s.p(x0+u,Y,z),slope:.5,n:"+y"};}
function faceR(s,y0,y1,X){return{s,len:y1-y0,pt:(u,z)=>s.p(X,y1-u,z),slope:-.5,n:"+x"};}
function fcol(f,base){return lit(f.s,f.n)?base:shade(base,WALL_DARK);}
/* a rectangle painted onto a face, column by column (windows, doors, signs) */
function fwin(f,u,z,wpx,hpx,col,light){const[fx,fy]=f.pt(u,z+hpx);const g=f.s.g;g.fillStyle=col;const x0=Math.round(fx);
  for(let i=0;i<wpx;i++){const y=Math.floor(fy+f.slope*(i+.5));g.fillRect(x0+i,y,1,hpx);if(light)f.s.win.push([x0+i,y,hpx]);}}
function fline(f,z,col,u0=0,u1=f.len){const[ax,ay]=f.pt(u0,z),[bx]=f.pt(u1,z);const g=f.s.g;g.fillStyle=col;const x0=Math.round(ax),n=Math.round(bx)-x0;
  for(let i=0;i<n;i++)g.fillRect(x0+i,Math.floor(ay+f.slope*(i+.5)),1,1);}
function fpoly(f,pts,col){poly(f.s.g,pts.map(([u,z])=>f.pt(u,z)),col);}
/* window grid with glazing bar + sill; returns nothing */
function windows(f,o){ // o:{cols,floors,z0,fh,w,h,u0,u1,skip,blight,R,shutter}
  const n=o.cols,span=(o.u1??f.len)-(o.u0??0),u0=o.u0??0;
  for(let fl=0;fl<o.floors;fl++)for(let c=0;c<n;c++){
    if(o.skip&&o.skip(fl,c))continue;
    const u=u0+span*(c+.5)/n-(o.w/32), z=o.z0+fl*o.fh;
    if(o.shut&&o.R()<o.shutP){fwin(f,u,z,o.w,o.h,o.shut,false);fwin(f,u+Math.floor(o.w/2)/16,z,1,o.h,shade(o.shut,.7),false);continue;}
    const board=o.blight&&o.R()<.45;
    if(board){fwin(f,u,z,o.w,o.h,"#7a5a3a",false);fline(f,z+Math.floor(o.h/2),"#5a4028",u,u+o.w/16);continue;}
    fwin(f,u,z,o.w,o.h,C.glass,true);
    if(o.h>3) fwin(f,u,z+o.h-1,1,1,C.glassHi,false);
    fline(f,z-1,shade(fcol(f,o.wall||"#cccccc"),1.18),u-1/16,u+(o.w+1)/16);
    if(o.shutter){fwin(f,u-1/16,z,1,o.h,o.shutter,false);fwin(f,u+o.w/16,z,1,o.h,o.shutter,false);}
  }}
function brickTex(f,z0,z1,col,step=3){for(let z=z0+step;z<z1;z+=step)fline(f,z,shade(col,.9));}
/* axis-aligned box: draws visible faces (+y left, +x right) and top */
function box(s,x0,y0,x1,y1,z0,z1,col,o={}){
  const L=faceL(s,x0,x1,y1),R=faceR(s,y0,y1,x1);
  poly(s.g,[s.p(x0,y1,z0),s.p(x1,y1,z0),s.p(x1,y1,z1),s.p(x0,y1,z1)],fcol(L,col));
  poly(s.g,[s.p(x1,y1,z0),s.p(x1,y0,z0),s.p(x1,y0,z1),s.p(x1,y1,z1)],fcol(R,col));
  if(!o.noTop)poly(s.g,[s.p(x0,y0,z1),s.p(x1,y0,z1),s.p(x1,y1,z1),s.p(x0,y1,z1)],o.top||shade(col,1.12));
  return{L,R};}
function flatTop(s,x0,y0,x1,y1,z,col){poly(s.g,[s.p(x0,y0,z),s.p(x1,y0,z),s.p(x1,y1,z),s.p(x0,y1,z)],col);}
function roofCol(base,env){return env.season==="winter"?C.snow:base;}
/* gable roof, ridge along y (gable end faces +y, the street) */
function roofRidgeY(s,x0,x1,y0,y1,zE,rise,col,env,gable,wall){
  const xm=(x0+x1)/2,zR=zE+rise,ov=.07,rc=roofCol(col,env);
  poly(s.g,[s.p(x0-ov,y0-ov,zE-1),s.p(xm,y0-ov,zR),s.p(xm,y1+ov,zR),s.p(x0-ov,y1+ov,zE-1)],shade(rc,lit(s,"-x")?ROOF_LIT:ROOF_DARK));
  poly(s.g,[s.p(xm,y0-ov,zR),s.p(x1+ov,y0-ov,zE-1),s.p(x1+ov,y1+ov,zE-1),s.p(xm,y1+ov,zR)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));
  if(env.season==="winter"){const f=faceL(s,x0-ov,x1+ov,y1+ov);fline(f,zE-1,shade(col,.8));}
  gableFace(s,faceL(s,x0,x1,y1),zE,rise,gable,wall,env);}
/* gable roof, ridge along x (gable end faces +x) */
function roofRidgeX(s,x0,x1,y0,y1,zE,rise,col,env,gable,wall){
  const ym=(y0+y1)/2,zR=zE+rise,ov=.07,rc=roofCol(col,env);
  poly(s.g,[s.p(x0-ov,y0-ov,zE-1),s.p(x1+ov,y0-ov,zE-1),s.p(x1+ov,ym,zR),s.p(x0-ov,ym,zR)],shade(rc,lit(s,"-y")?ROOF_LIT:ROOF_DARK));
  poly(s.g,[s.p(x0-ov,ym,zR),s.p(x1+ov,ym,zR),s.p(x1+ov,y1+ov,zE-1),s.p(x0-ov,y1+ov,zE-1)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
  if(env.season==="winter"){fline(faceL(s,x0-ov,x1+ov,y1+ov),zE-1,shade(col,.8));}
  gableFace(s,faceR(s,y0,y1,x1),zE,rise,gable==="none"?"tri":gable,wall,env);}
function gableFace(s,f,zE,rise,style,wall,env){
  const L=f.len,col=fcol(f,wall);let pts;
  if(style==="step"){const st=3;pts=[[0,zE]];for(let k=1;k<=st;k++){const z=zE+rise*k/(st+.4)+2,u=L/2*(k-1)/st*.92+.02;pts.push([u,z-rise/(st+.4)]);pts.push([u,z]);pts.push([u+L/2/st*.92,z]);}
    const top=zE+rise+3;pts.push([L/2-.1,top],[L/2+.1,top]);const left=pts.slice(1,-2);for(let i=left.length-1;i>=0;i--)pts.push([L-left[i][0],left[i][1]]);pts.push([L,zE]);}
  else if(style==="bell"){pts=[[0,zE],[0,zE+rise*.18],[L*.12,zE+rise*.3],[L*.2,zE+rise*.52],[L*.26,zE+rise*.78],[L*.3,zE+rise+1],[L*.36,zE+rise+3],[L*.64,zE+rise+3],[L*.7,zE+rise+1],[L*.74,zE+rise*.78],[L*.8,zE+rise*.52],[L*.88,zE+rise*.3],[L,zE+rise*.18],[L,zE]];}
  else pts=[[0,zE],[L/2,zE+rise],[L,zE]];
  fpoly(f,pts,col);
  if(style!=="tri"){/* coping highlight */ if(env.season==="winter"){const top=pts.reduce((m,p)=>p[1]>m?p[1]:m,0);fwin(f,L/2-.12,top-1,4,1,C.snow,false);}}
  if(rise>=9) fwin(f,L/2-.08,zE+rise*.28,2,3,C.glass,true);}
function chimney(s,x,y,z,h,col,env){box(s,x,y,x+.16,y+.16,z,z+h,col,{top:"#2b2a26"});if(env.season==="winter")flatTop(s,x,y,x+.16,y+.16,z+h,C.snow);
  const[cx,cy]=s.p(x+.08,y+.08,z+h);s.smoke.push([cx,cy,0]);}
function flag(s,x,y,z,col,h=12){const[a,b]=s.p(x,y,z);px(s.g,a,b-h,1,h,"#2b2a26");px(s.g,a+1,b-h,6,4,col);px(s.g,a+1,b-h+4,4,1,shade(col,.8));}
function awning(s,f,u0,u1,z,col){ // striped awning projecting from face f
  const n=Math.max(2,Math.round((u1-u0)*16/3));const g=s.g;
  for(let i=0;i<n;i++){const ua=u0+(u1-u0)*i/n,ub=u0+(u1-u0)*(i+1)/n;const c=i%2?C.cream:col;
    const a=f.pt(ua,z),b=f.pt(ub,z);const dy=3;poly(g,[[a[0],a[1]],[b[0],b[1]],[b[0]-(f.n==="+y"?2:-2),b[1]+dy],[a[0]-(f.n==="+y"?2:-2),a[1]+dy]],shade(c,lit(s,f.n)?1:.84));}}
function cylinder(s,cx,cy,r,z0,z1,col,topCol){const[sx,sy]=s.p(cx,cy,0);const a=r*22.6,b=a/2,g=s.g;
  for(let x=-Math.floor(a);x<=Math.floor(a);x++){const t=(x+a)/(2*a),tt=s.mir?1-t:t;const dy=b*Math.sqrt(Math.max(0,1-(x/a)**2));
    g.fillStyle=shade(col,1.12-.42*tt);g.fillRect(sx+x,Math.round(sy-z1),1,Math.round(z1-z0+dy));}
  if(topCol!==null){for(let x=-Math.floor(a);x<=Math.floor(a);x++){const dy=b*Math.sqrt(Math.max(0,1-(x/a)**2));px(g,sx+x,sy-z1-dy,1,Math.max(1,Math.round(2*dy)),topCol||shade(col,1.15));}}}
function dome(s,cx,cy,r,z,hgt,col){const[sx,sy]=s.p(cx,cy,0);const a=r*22.6,b=a/2,g=s.g;
  for(let x=-Math.floor(a);x<=Math.floor(a);x++){const q=Math.sqrt(Math.max(0,1-(x/a)**2));const top=sy-z-hgt*q,bot=sy-z+b*q;
    for(let y=Math.floor(top);y<Math.ceil(bot);y++){const v=(y-top)/(bot-top+.01);const t=(x+a)/(2*a),tt=s.mir?1-t:t;const f=1.18-.35*tt-.18*v;g.fillStyle=shade(col,f);g.fillRect(sx+x,y,1,1);}}}
function pyramid(s,cx,cy,w,z0,z1,col){poly(s.g,[s.p(cx-w,cy+w,z0),s.p(cx+w,cy+w,z0),s.p(cx,cy,z1)],shade(col,lit(s,"+y")?1:WALL_DARK));
  poly(s.g,[s.p(cx+w,cy+w,z0),s.p(cx+w,cy-w,z0),s.p(cx,cy,z1)],shade(col,lit(s,"+x")?1:WALL_DARK));}
function clockFace(f,u,z){fwin(f,u,z,5,5,"#2b2a26",false);fwin(f,u+1/16,z+1,3,3,C.cream,false);fwin(f,u+2/16,z+2,1,1,"#2b2a26",false);}
function columns(f,u0,u1,z0,z1,col,n){for(let i=0;i<n;i++){const u=u0+(u1-u0)*i/(n-1);fwin(f,u-1/16,z0,2,z1-z0,shade(col,1.12),false);fwin(f,u+1/16,z0,1,z1-z0,shade(col,.82),false);}}
function groundPatch(s,x0,y0,x1,y1,col){if(s.plinth&&x0===0&&y0===0)col=s.plinth.top;poly(s.g,[s.p(x0,y0),s.p(x1,y0),s.p(x1,y1),s.p(x0,y1)],col);}
function pavement(s,x0,x1,y0,y1,env){groundPatch(s,x0,y0,x1,y1,env.season==="winter"?"#dfe3e0":"#bdb29a");
  const f=faceL(s,x0,x1,y1);fline(f,0,env.season==="winter"?"#c3cad0":"#9b9078");}

/* =====================================================================
   5. BUILDINGS — the five levels of a street lot, by ward style
   ===================================================================== */
const STOREY=9;
/* brick wards build in brick at every level; the others in stucco and dressed stone (no pastel brick office blocks) */
const BRICK={docks:1,tannery:1,foundry:1};
/* a street's variant (0-2): its place in its ward, so the two or three streets of a ward never put up the same building
   side by side. Each builder reads s.v to vary its massing (widths, heights, roofs, crowns), not just its colours. */
const SPLIT=[[0,1,2,3],[0,1.2,2.1,3],[0,.9,2.1,3]];
function lotSprite(o){ // o:{lv,style,own,seed,season,cond,build,mir,v}
  const s=new Spr(3,3,178,o.mir),st=STY[o.style],R=rng(o.seed*7+o.lv*131+1),env=o,oc=o.own>=0&&OWN[o.own]?OWN[o.own].c:null,blight=o.cond==="blight";
  s.v=(o.v??o.seed)%3;
  const yard=env.season==="winter"?C.snow:(env.season==="autumn"?"#8c8a46":"#6e8a42");
  groundPatch(s,0,0,3,3,yard);
  pavement(s,0,3,2.5,3,env);
  const wall=pick(R,st.walls);
  if(o.lv===0) oldStock(s,o,st,R,oc,env);
  else if(o.lv===1) terrace(s,st,R,oc,env,blight);
  else if(o.lv===2) tenement(s,st,R,oc,env,blight,wall);
  else if(o.lv===3) block(s,st,R,oc,env,blight,wall);
  else tower(s,st,R,oc,env,blight);
  if(o.cond==="gentry"){[.35,2.65].forEach(x=>treeInto(s,x,2.78,env,R));planter(s,1.5,2.75,env);}
  if(blight){const g=s.g;for(let i=0;i<14;i++){const[a,b]=s.p(R()*3,2.55+R()*.4);px(g,a,b,1,1,pick(R,["#e6dcc0","#5a4028","#8a8a7a","#3a3530"]));}}
  if(o.build) scaffold(s,o.lv+1,env);
  return s.finish();}
/* Level 0: existing old buildings on the market — shabby, shuttered or vacant, by ward */
const weathered=c=>mix(c,"#8a8478",.38);
function peel(f,z0,z1,col,R,n,cols){for(let i=0;i<n;i++){const u=R()*f.len*.94,z=z0+R()*(z1-z0);fwin(f,u,z,1+Math.floor(R()*2),1+Math.floor(R()*2),cols?pick(R,cols):shade(col,1.14+R()*.08),false);}}
function ivy(f,z0,z1,R,n){peel(f,z0,z1,"#4d6b37",R,n,["#4d6b37","#5f7f42","#3f5a30"]);}
function roofHoles(s,x0,x1,y0,y1,zE,rise,R,n){const xm=(x0+x1)/2;for(let i=0;i<n;i++){const x=x0+R()*(xm-x0)*.9,y=y0+.15+R()*(y1-y0-.3),z=zE+(x-x0)/(xm-x0)*rise;const[a,b]=s.p(x,y,z);px(s.g,a,b,3,2,"#1d1814");px(s.g,a+1,b+2,1,1,"#1d1814");}}
function forSale(s,oc,env){const sign=faceL(s,1.0,2.0,2.72);fwin(sign,.15,0,1,10,"#4b3a2a",false);fwin(sign,.8,0,1,10,"#4b3a2a",false);
  fwin(sign,0,7,16,9,"#efe6cf",false);fline(sign,15,"#a3271f",.06,.94);fline(sign,13,"#2b2a26",.1,.85);fline(sign,11,"#2b2a26",.1,.7);fline(sign,9,C.brass,.1,.55);
  if(oc){for(let i=0;i<15;i++){const[a,b]=sign.pt(.04+i/16,8+i*.55);px(s.g,Math.round(a),Math.round(b),1,1,"#a3271f");}flag(s,2.75,.35,0,oc,16);}
  if(env.season==="winter")fline(sign,16,C.snow,0,1);}
function weeds(s,R,env,n=18){if(env.season==="winter")return;for(let i=0;i<n;i++){const[a,b]=s.p(R()*3,2.3+R()*.4);px(s.g,a,b-1,1,1+Math.floor(R()*2),pick(R,["#5f7f42","#6f8f4a","#4d6b37","#8a8a48"]));}}
/* north-light (sawtooth) roof over x0..x1: n teeth of depth d from y0, glazing facing +y; the +x end of every tooth is
   walled up in the shed's own brick (the gable ends were left open before, so the plinth showed through the roof) */
function sawtooth(s,x0,x1,y0,n,d,zE,rise,wall,glass,env,R,broken){const rc=roofCol(C.slate,env),fR=faceR(s,0,1,x1);
  for(let q=0;q<n;q++){const ya=y0+q*d,yb=ya+d;
    poly(s.g,[s.p(x0,ya,zE),s.p(x1,ya,zE),s.p(x1,yb,zE+rise),s.p(x0,yb,zE+rise)],shade(rc,lit(s,"-y")?ROOF_LIT:ROOF_DARK));
    poly(s.g,[s.p(x0,yb,zE+rise),s.p(x1,yb,zE+rise),s.p(x1,yb,zE),s.p(x0,yb,zE)],glass);
    const gf=faceL(s,x0,x1,yb);for(let u=.12;u<x1-x0-.05;u+=.25)fwin(gf,u,zE,1,rise,shade(glass,.72),false);
    poly(s.g,[s.p(x1,ya,zE),s.p(x1,yb,zE+rise),s.p(x1,yb,zE)],fcol(fR,wall));
    if(broken)for(let i=0;i<6;i++){const[a,bb]=s.p(x0+.2+R()*(x1-x0-.4),yb,zE+1+R()*(rise-3));px(s.g,a,bb,2,2,"#1d1814");}}}
function vat(s,x,y,env){cylinder(s,x,y,.26,0,6,"#6b4a2b",env.season==="winter"?C.snow:"#4a3a20");}
function oldStock(s,o,st,R,oc,env){const k=st.k,v=s.v,wall=weathered(pick(R,st.walls)),shut=weathered(pick(R,["#4f6f5a","#6b4a2b","#5a5a6a","#7a5a3a"]));
  if(k==="docks"){ // derelict bonded warehouse: gable to the quay (v0 stepped, v2 plain and taller) or its long side (v1)
    const zT=[30,26,34][v],b=box(s,.1,.25,2.9,2.35,0,zT,wall,{noTop:true});brickTex(b.L,0,zT,wall);brickTex(b.R,0,zT,wall);
    windows(b.L,{cols:5,floors:2,z0:7,fh:11,w:3,h:6,blight:true,R,wall});windows(b.R,{cols:3,floors:2,z0:7,fh:11,w:3,h:6,blight:true,R,wall});
    fwin(b.L,1.15,0,11,14,"#241e1a",false);fwin(b.L,1.2,0,3,14,"#5a4030",false);peel(b.L,2,zT-2,wall,R,22,["#6e6050","#9a8a74"]);
    if(v===1){roofRidgeX(s,.1,2.9,.25,2.35,zT,12,C.slate,env,"tri",wall);
      box(s,1.22,2.05,1.78,2.35,zT-3,zT+7,wall,{top:roofCol(C.slate,env)});fwin(faceL(s,1.22,1.78,2.35),.12,zT-3,5,8,"#241e1a",false);
      const[a,bb]=s.p(1.5,2.35,zT+5);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a-1,bb+1,3,1,"#3a2a1e");}
    else{roofRidgeY(s,.1,2.9,.25,2.35,zT,13,C.slate,env,v===2?"tri":"step",wall);roofHoles(s,.1,2.9,.25,2.35,zT,13,R,4);
      const[a,bb]=s.p(1.5,2.35,zT+10);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a-1,bb+1,3,1,"#3a2a1e");}}
  else if(k==="tannery"){ // the old tannery: a long shed with its vats behind (v0), a louvred drying loft (v1), a gabled shed with its vats beside it (v2)
    if(v===0){const b=box(s,.15,.9,2.85,2.35,0,17,wall,{noTop:true});brickTex(b.L,0,17,wall);windows(b.L,{cols:5,floors:1,z0:5,fh:10,w:3,h:6,blight:true,R,wall});fwin(b.L,2.2,0,8,11,"#241e1a",false);
      roofRidgeX(s,.15,2.85,.9,2.35,17,10,"#8a4a2a",env,"tri",wall);
      [[.5,.45],[1.2,.45],[1.9,.45]].forEach(([x,y])=>vat(s,x,y,env));
      chimney(s,2.4,1.2,24,10,"#6e3a2c",{season:"summer"});s.smoke.length=0;}
    else if(v===1){[[.45,1.0],[.45,1.75]].forEach(([x,y])=>vat(s,x,y,env));const b=box(s,.95,.45,2.85,1.8,0,26,wall,{noTop:true});brickTex(b.L,0,13,wall);brickTex(b.R,0,13,wall);
      windows(b.L,{cols:3,floors:1,z0:4,fh:10,w:3,h:6,blight:true,R,wall});fwin(b.L,1.35,0,7,10,"#241e1a",false);
      [b.L,b.R].forEach(f=>{fline(f,13,shade(wall,.7));fpoly(f,[[.06,14],[f.len-.06,14],[f.len-.06,25],[.06,25]],fcol(f,"#7a6448"));for(let z=15;z<25;z+=2)fline(f,z,fcol(f,"#4e3e2c"),.06,f.len-.06);});
      roofRidgeY(s,.95,2.85,.45,1.8,26,10,"#8a4a2a",env,"tri",wall);
      vat(s,1.25,2.15,env);}
    else{const b=box(s,.15,.5,1.95,2.35,0,18,wall,{noTop:true});brickTex(b.L,0,18,wall);brickTex(b.R,0,18,wall);
      windows(b.R,{cols:3,floors:1,z0:5,fh:10,w:3,h:6,blight:true,R,wall});fwin(b.L,.6,0,9,12,"#241e1a",false);
      roofRidgeY(s,.15,1.95,.5,2.35,18,11,"#8a4a2a",env,"tri",wall);roofHoles(s,.15,1.95,.5,2.35,18,11,R,2);
      chimney(s,.5,.9,24,8,"#6e3a2c",{season:"summer"});s.smoke.length=0;
      [[2.45,.65],[2.45,1.35],[2.45,2.05]].forEach(([x,y])=>vat(s,x,y,env));}}
  else if(k==="foundry"){ // shut workshops: north lights (v0), a short north-light shed under its cold stack (v1), a gabled smithy (v2)
    if(v===2){const b=box(s,.2,.4,2.8,2.4,0,22,wall,{noTop:true});brickTex(b.L,0,22,wall);brickTex(b.R,0,22,wall);
      windows(b.R,{cols:4,floors:1,z0:6,fh:10,w:3,h:9,blight:true,R,wall});fwin(b.L,.45,0,24,16,"#241e1a",false);fwin(b.L,.55,0,8,15,"#5a4030",false);
      roofRidgeY(s,.2,2.8,.4,2.4,22,12,C.slate,env,"tri",wall);roofHoles(s,.2,2.8,.4,2.4,22,12,R,3);}
    else{const y0=v===1?.95:.4,n=v===1?2:3,d=(2.4-y0)/n;
      if(v===1){cylinder(s,2.35,.45,.24,0,64,"#6e4a3c",null);cylinder(s,2.35,.45,.27,60,64,"#2b2a26",null);}
      const b=box(s,.1,y0,2.9,2.4,0,20,wall,{noTop:true});brickTex(b.L,0,20,wall);brickTex(b.R,0,20,wall);windows(b.L,{cols:6,floors:1,z0:5,fh:10,w:3,h:9,blight:true,R,wall});
      sawtooth(s,.1,2.9,y0,n,d,20,9,wall,"#4a5458",env,R,true);}}
  else if(k==="market"||k==="canal"){ // closed shopfronts / faded canal houses, three to a lot, never the same three twice
    const X=SPLIT[v],dz=[[0,4,0],[4,0,-2],[-2,0,4]][v];
    for(let i=0;i<3;i++){const w=weathered(pick(R,st.walls)),zE=(k==="canal"?32:28)+dz[i],x0=X[i],x1=X[i+1];const b=box(s,x0,.85,x1,2.5,0,zE,w,{noTop:true});
      windows(b.L,{cols:2,floors:2,z0:STOREY+2,fh:STOREY,w:3,h:5,R,wall:w,shut,shutP:.7,blight:R()<.3});fwin(b.L,.08,0,12,8,"#5a4a3a",false);fline(b.L,4,"#7a6248",.08,.83);
      if(i===2)windows(b.R,{cols:2,floors:3,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.5,R,wall:w,shut,shutP:.8});
      peel(b.L,1,zE,w,R,14);roofRidgeY(s,x0,x1,.85,2.5,zE,11,st.roof,env,st.gable,w);if(i===1)roofHoles(s,x0,x1,.85,2.5,zE,11,R,1);
      if(k==="canal"){const[a,bb]=s.p((x0+x1)/2,2.5,zE+8);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a,bb+1,1,4,"#2b2a26");}}}
  else if(k==="embassy"||k==="univ"){ // faded townhouse / old lodging house: four storeys, a long low three (v1) or a tall five (v2)
    const zT=[40,31,49][v],fl=Math.floor((zT-9)/STOREY)+1,b=box(s,.1,.5,2.9,2.4,0,zT,wall,{noTop:true});
    windows(b.L,{cols:6,floors:fl,z0:3,fh:STOREY,w:3,h:6,R,wall,shut,shutP:.65});windows(b.R,{cols:4,floors:fl,z0:3,fh:STOREY,w:3,h:6,R,wall,shut,shutP:.65});
    peel(b.L,0,zT,wall,R,30);for(let i=0;i<3;i++){let u=.2+R()*2.4,z=zT-2;for(let j=0;j<10;j++){fwin(b.L,u,z,1,1,shade(wall,.62),false);u+=(R()-.5)/16;z-=1;}}
    if(k==="univ"){ivy(b.L,0,zT*.8,R,90);ivy(b.R,0,zT*.6,R,50);}
    const rc=roofCol(st.roof,env),ii=.3;poly(s.g,[s.p(.05,2.45,zT),s.p(2.95,2.45,zT),s.p(2.95-ii,2.45-ii,zT+10),s.p(.05+ii,2.45-ii,zT+10)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
    poly(s.g,[s.p(2.95,2.45,zT),s.p(2.95,.45,zT),s.p(2.95-ii,.45+ii,zT+10),s.p(2.95-ii,2.45-ii,zT+10)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));flatTop(s,.05+ii,.45+ii,2.95-ii,2.45-ii,zT+10,shade(rc,1.1));
    for(let q=0;q<3;q++)fwin(faceL(s,0,3,2.3),.4+q*.85,zT+2,3,5,R()<.5?"#3a3530":C.glass,false);chimney(s,v===1?2.3:.5,.8,zT+10,6,shade(wall,.8),{season:env.season});}
  else { // Crown Heights: the overgrown villa, hipped (v0) or gabled and set back (v1); the trees behind it are planted first
    const back=v===1?[[.3,.3],[1.4,.25]]:[[.25,.3],[2.75,.4]];back.forEach(([x,y])=>treeInto(s,x,y,env,R));
    const rc=roofCol(C.terra,env);
    if(v===1){const b=box(s,.35,.8,2.65,2.15,0,22,wall,{noTop:true});windows(b.L,{cols:5,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});windows(b.R,{cols:2,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});
      ivy(b.L,0,22,R,80);ivy(b.R,0,22,R,30);peel(b.L,0,22,wall,R,16);roofRidgeX(s,.35,2.65,.8,2.15,22,10,C.terra,env,"tri",wall);}
    else{const b=box(s,.5,.6,2.5,2.2,0,22,wall,{noTop:true});windows(b.L,{cols:4,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});windows(b.R,{cols:3,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});
      ivy(b.L,0,22,R,80);ivy(b.R,0,18,R,40);peel(b.L,0,22,wall,R,16);
      const zE=22,zR=32;poly(s.g,[s.p(.4,.5,zE),s.p(2.6,.5,zE),s.p(1.8,1.4,zR),s.p(1.2,1.4,zR)],shade(rc,ROOF_DARK));poly(s.g,[s.p(.4,2.3,zE),s.p(2.6,2.3,zE),s.p(1.8,1.4,zR),s.p(1.2,1.4,zR)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));poly(s.g,[s.p(2.6,.5,zE),s.p(2.6,2.3,zE),s.p(1.8,1.4,zR)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));
      roofHoles(s,.4,2.6,.6,2.2,zE,6,R,2);}
    treeInto(s,.3,2.4,env,R);
    for(let i=0;i<12;i++){box(s,.05+i*.24,2.38,.2+i*.24,2.5,0,4+Math.floor(R()*3),"#4d6b37",{top:env.season==="winter"?C.snow:"#5f7f42"});}}
  weeds(s,R,env);forSale(s,oc,env);}
function emptyLot(s,o,R,oc,env){
  groundPatch(s,.2,.2,2.8,2.4,env.season==="winter"?"#e3e7e2":"#8a7656");
  const g=s.g;for(let i=0;i<26;i++){const[a,b]=s.p(.3+R()*2.4,.3+R()*2);px(g,a,b,1,1,env.season==="winter"?"#cdd6dc":pick(R,["#6f7f45","#7d6c4e","#9a8a66"]));}
  const fF=faceL(s,.1,2.9,2.45),fB=faceR(s,.1,2.45,2.9);
  for(let u=0;u<=2.8;u+=.25)fwin(fF,u,0,1,5,"#6b5a42",false);fline(fF,4,"#8a7558");fline(fF,2,"#8a7558");
  for(let u=0;u<=2.35;u+=.25)fwin(fB,u,0,1,5,"#6b5a42",false);fline(fB,4,"#8a7558");fline(fB,2,"#8a7558");
  const sign=faceL(s,1,2,2.6);fwin(sign,.15,0,1,9,"#4b3a2a",false);fwin(sign,.8,0,1,9,"#4b3a2a",false);
  fwin(sign,0,7,16,8,"#efe6cf",false);fline(sign,13,"#2b2a26",.12,.85);fline(sign,10,C.brass,.12,.6);fline(sign,8,"#a3271f",.12,.7);
  if(env.season==="winter")fline(sign,15,C.snow,0,1);
  if(oc)flag(s,2.7,.4,0,oc,16);
  if(o.cond==="blight"){box(s,.5,.6,.9,1,0,3,"#8a6a52");box(s,1.1,.5,1.4,.8,0,2,"#7a7a6a");}}
/* hipped roof, ridge along x (no gable end: the street sees slopes on both visible sides) */
function hipRoofX(s,x0,x1,y0,y1,zE,rise,col,env){const ym=(y0+y1)/2,d=(y1-y0)/2,zR=zE+rise,ov=.07,rc=roofCol(col,env);
  poly(s.g,[s.p(x0-ov,y0-ov,zE-1),s.p(x1+ov,y0-ov,zE-1),s.p(x1-d,ym,zR),s.p(x0+d,ym,zR)],shade(rc,lit(s,"-y")?ROOF_LIT:ROOF_DARK));
  poly(s.g,[s.p(x0+d,ym,zR),s.p(x1-d,ym,zR),s.p(x1+ov,y1+ov,zE-1),s.p(x0-ov,y1+ov,zE-1)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
  poly(s.g,[s.p(x1+ov,y0-ov,zE-1),s.p(x1+ov,y1+ov,zE-1),s.p(x1-d,ym,zR)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));
  if(env.season==="winter")fline(faceL(s,x0-ov,x1+ov,y1+ov),zE-1,shade(col,.8));}
/* a pedimented centre bay standing up from the street face above the eaves (cross-gable / frontispiece) */
function frontGable(s,f,u0,u1,z0,h,rise,wall,roof,env){const um=(u0+u1)/2,rc=roofCol(roof,env);
  fpoly(f,[[u0-1/16,z0],[u0-1/16,z0+h],[um,z0+h+rise+1],[u1+1/16,z0+h],[u1+1/16,z0]],shade(rc,lit(s,f.n)?ROOF_LIT:ROOF_DARK));
  fpoly(f,[[u0,z0],[u0,z0+h],[um,z0+h+rise],[u1,z0+h],[u1,z0]],fcol(f,wall));
  fwin(f,um-2/16,z0+Math.max(1,h-1),3,5,C.glass,true);}
function terrace(s,st,R,oc,env,blight){const v=s.v,X=SPLIT[v],HT=[[24,27,24],[27,24,33],[33,27,24]][v];
  for(let i=0;i<3;i++){const x0=X[i],x1=X[i+1],y0=.85,y1=2.5,zE=HT[i]+(st.k==="canal"?3:0),fl=zE>=32?3:2,wall=pick(R,st.walls);
    let gab=st.gable==="none"?"tri":st.gable;if(v===1&&i===1&&gab!=="tri")gab="tri";
    const b=box(s,x0,y0,x1,y1,0,zE,wall,{noTop:true});
    if(BRICK[st.k])brickTex(b.L,0,zE,wall);
    windows(b.L,{cols:2,floors:fl,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall,shutter:st.k==="crown"||st.k==="market"?shade(wall,.7):null});
    fwin(b.L,.18,0,4,8,oc&&i===1?oc:C.door,false);fwin(b.L,.62,2,3,5,C.glass,true);
    if(i===2)windows(b.R,{cols:2,floors:fl+1,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.5,blight,R,wall});
    fline(b.L,STOREY,shade(wall,1.15));
    roofRidgeY(s,x0,x1,y0,y1,zE,11,st.roof,env,gab,wall);
    chimney(s,x0+.62*(x1-x0),y0+.25,zE+5,6,shade(wall,.8),env);
    /* the owner's flag stands on the middle house's gable, foot on the apex */
    if(oc&&i===1)flag(s,(x0+x1)/2,y1,zE+(gab==="tri"?11:14),oc,9);}}
function tenement(s,st,R,oc,env,blight,wall){const v=s.v;
  const bays=st.k==="market"||st.k==="canal"||st.k==="univ"||st.k==="tannery";
  const laundry=(Y,z)=>{const f=faceL(s,.15,2.85,Y);const n=Math.round(f.len*16);for(let i=0;i<n;i++){const[a,b]=f.pt(i/16,z);const sag=Math.round(Math.sin(Math.PI*i/n)*3);px(s.g,Math.round(a),Math.floor(b+sag+.5),1,1,"#2b2a26");if(i%4===2&&env.season!=="winter")px(s.g,Math.round(a),Math.floor(b+sag+1.5),2,3,pick(R,["#efe6cf","#a3271f","#2a3f6b","#e3cc7e","#ffffff"]));}};
  if(bays){const X=SPLIT[v],HZ=[[45,49,45],[49,45,42],[42,45,49]][v];let top=0;
    for(let i=0;i<3;i++){const w=pick(R,st.walls),zE=HZ[i],x0=X[i],x1=X[i+1];const b=box(s,x0,.5,x1,2.5,0,zE,w,{noTop:true});
      if(st.k==="tannery")brickTex(b.L,0,zE,w);
      windows(b.L,{cols:2,floors:4,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall:w});
      if(i===2)windows(b.R,{cols:3,floors:5,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.9,blight,R,wall:w});
      fwin(b.L,.1,0,13,7,"#3a3530",false);fwin(b.L,.18,1,4,5,"#5f7376",true);fwin(b.L,.55,1,4,5,"#5f7376",true);
      if(oc)awning(s,b.L,.05,x1-x0-.05,8,oc);
      roofRidgeY(s,x0,x1,.5,2.5,zE,12,st.roof,env,st.gable,w);chimney(s,x0+.6*(x1-x0),.8,zE+5,6,shade(w,.8),env);
      if(zE>HZ[top])top=i;}
    if(st.k==="market"||st.k==="tannery")laundry(2.62,26);
    if(oc)flag(s,(X[top]+X[top+1])/2,1.5,HZ[top]+12,oc,10);return;}
  const zE=45,b=box(s,.05,.6,2.95,2.5,0,zE,wall,{noTop:true});
  if(BRICK[st.k])brickTex(b.L,0,zE,wall),brickTex(b.R,0,zE,wall);
  windows(b.L,{cols:6,floors:4,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall,shutter:st.k==="crown"?"#6b7a3c":null});
  windows(b.R,{cols:4,floors:5,z0:2,fh:STOREY,w:3,h:5,blight,R,wall});
  fwin(b.L,.05,0,44,7,"#3a3530",false);for(let k=0;k<4;k++)fwin(b.L,.15+k*.7,1,7,5,"#5f7376",true);
  if(oc)awning(s,b.L,0,2.9,8,oc);
  if(st.k==="docks"||st.k==="foundry")laundry(2.64,30);
  fline(b.L,STOREY,shade(wall,1.15));fline(b.L,zE-1,shade(wall,.75));
  const dormer=x=>{box(s,x,1.9,x+.32,2.05,zE+2,zE+8,shade(wall,1.05),{top:roofCol(st.roof,env)});fwin(faceL(s,x,x+.32,2.05),.08,zE+3,3,4,C.glass,true);};
  if(v===2){ // hipped, two dormers and one central stack
    hipRoofX(s,.05,2.95,.6,2.5,zE,13,st.roof,env);[.8,1.85].forEach(dormer);chimney(s,1.42,1.0,zE+8,7,shade(wall,.8),env);}
  else{roofRidgeX(s,.05,2.95,.6,2.5,zE,13,st.roof,env,st.gable==="none"?"tri":st.gable,wall);
    if(v===1){[.3,2.33].forEach(dormer);frontGable(s,faceL(s,.05,2.95,2.5),1.0,1.9,zE-1,4,9,wall,st.roof,env);}
    else for(let k=0;k<3;k++)dormer(.45+k*.9);
    chimney(s,.3,1.0,zE+8,7,shade(wall,.8),env);chimney(s,2.5,1.0,zE+8,7,shade(wall,.8),env);}
  if(oc)flag(s,1.5,1.55,zE+13,oc,10);}
function block(s,st,R,oc,env,blight,wall){const v=s.v;
  /* stucco or dressed stone outside the brick wards: Canal District blocks are pale stucco under a mansard, not pastel brick */
  const stone=!BRICK[st.k],zT=[63,54,72][v],col=stone?(st.k==="canal"?mix(wall,"#efe6cf",.35):st.stone):wall;
  const flL=Math.floor((zT-16)/STOREY)+1,flR=Math.floor((zT-7)/STOREY)+1;
  const b=box(s,.05,.3,2.95,2.5,0,zT,col,{noTop:true});
  if(!stone){brickTex(b.L,0,zT,col);brickTex(b.R,0,zT,col);}
  windows(b.L,{cols:7,floors:flL,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall:col});
  windows(b.R,{cols:5,floors:flR,z0:2,fh:STOREY,w:3,h:5,blight,R,wall:col});
  for(let z=STOREY;z<zT-4;z+=STOREY)fline(b.L,z,shade(col,1.12));
  fwin(b.L,.04,0,45,8,"#3a3530",false);for(let k=0;k<5;k++)fwin(b.L,.14+k*.56,1,6,6,"#5f7376",true);
  awning(s,b.L,0,2.9,9,oc||shade(col,.6));
  // cornice
  box(s,0,.25,3,2.55,zT,zT+3,shade(col,.92),{noTop:true});
  if(stone){ // mansard roof with dormers
    const rc=roofCol(st.roof,env),i=.3,hasDome=st.k==="univ"||st.k==="embassy";
    poly(s.g,[s.p(0,2.55,zT+3),s.p(3,2.55,zT+3),s.p(3-i,2.55-i,zT+13),s.p(i,2.55-i,zT+13)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
    poly(s.g,[s.p(3,2.55,zT+3),s.p(3,.25,zT+3),s.p(3-i,.25+i,zT+13),s.p(3-i,2.55-i,zT+13)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));
    flatTop(s,i,.25+i,3-i,2.55-i,zT+13,shade(rc,1.15));
    for(let k=0;k<4;k++){if(v===1&&(k===1||k===2))continue;fwin(faceL(s,0,3,2.4),.3+k*.7,zT+5,3,5,C.glass,true);}
    if(v===1)frontGable(s,faceL(s,0,3,2.55),1.05,1.95,zT+3,8,8,col,st.roof,env);
    else if(v===0&&hasDome){cylinder(s,2.62,2.25,.32,10,zT+6,col,null);dome(s,2.62,2.25,.32,zT+6,9,st.k==="univ"?C.copper:st.roof);}
    else if(v===2){const bv=box(s,1.2,.95,1.8,1.55,zT+13,zT+21,col,{noTop:true});fwin(bv.L,.2,zT+15,3,4,C.glass,true);fwin(bv.R,.2,zT+15,3,4,C.glass,true);pyramid(s,1.5,1.25,.34,zT+21,zT+29,rc);}
    if(oc)flag(s,.45,.7,zT+13,oc,12);
  } else {
    const rz=v===2?zT+12:zT+3,deck=env.season==="winter"?C.snow:"#6a6258";
    flatTop(s,0,.25,3,2.55,zT+3,deck);
    if(v===2){ // a set-back attic storey
      const a=box(s,.35,.55,2.65,2.25,zT+3,zT+12,shade(col,1.04),{top:deck});
      windows(a.L,{cols:6,floors:1,z0:zT+5,fh:9,w:2,h:4,R,wall:col});windows(a.R,{cols:4,floors:1,z0:zT+5,fh:9,w:2,h:4,R,wall:col});}
    if(v===1)box(s,2.1,.45,2.6,.95,zT+3,zT+10,shade(col,.9),{top:deck});
    // roof sign in owner ink, its posts standing on the roof, or the water tank
    if(oc){const f=faceL(s,.6,2.4,1.2);fwin(f,.1,rz,1,9,"#2b2a26",false);fwin(f,1.6,rz,1,9,"#2b2a26",false);fwin(f,0,rz+4,30,7,oc,false);fline(f,rz+7,C.cream,.2,1.6);
      flag(s,v===2?.5:.3,v===2?.7:.45,rz,oc,12);}
    else{box(s,.5,.65,.9,1.05,rz,rz+6,"#6b4a2b");cylinder(s,.7,.85,.28,rz+6,rz+14,"#6b4a2b");}
  }}
function tower(s,st,R,oc,env,blight){const v=s.v;
  /* three crowns so a ward's towers never match: the spire (v0), a stepped crown with a lantern and mast (v1), a drum and dome (v2) */
  const col=[st.tower,mix(st.tower,BRICK[st.k]?st.walls[0]:st.stone,.3),mix(st.tower,"#f4efe2",.25)][v];
  const tiers=[[[.1,2.9,.15,2.55,0,58],[.45,2.55,.45,2.25,58,102],[.85,2.15,.8,1.9,102,126],[1.15,1.85,1.05,1.65,126,138]],
    [[.1,2.9,.15,2.55,0,66],[.35,2.65,.35,2.35,66,104],[.7,2.3,.65,2.05,104,128],[1.0,2.0,.9,1.8,128,140]],
    [[.1,2.9,.15,2.55,0,50],[.35,2.65,.35,2.35,50,98],[.75,2.25,.7,2.0,98,124]]][v];
  tiers.forEach(([x0,x1,y0,y1,z0,z1],ti)=>{
    const b=box(s,x0,y0,x1,y1,z0,z1,col,{top:env.season==="winter"?C.snow:shade(col,1.12)});
    // vertical piers & glazing strips (Art Deco)
    [b.L,b.R].forEach(f=>{const n=Math.max(2,Math.floor(f.len*16/5));for(let k=0;k<n;k++){const u=f.len*(k+.5)/n-1/32;
      for(let z=z0+(ti?2:STOREY+2);z<z1-4;z+=STOREY){const board=blight&&R()<.4;fwin(f,u,z,2,6,board?"#7a5a3a":C.glass,!board);}
      fwin(f,u+2/16,z0+1,1,z1-z0-3,shade(fcol(f,col),1.12),false);}});
    fline(b.L,z1-1,shade(col,.75));fline(b.R,z1-1,shade(col,.75));});
  const fL=faceL(s,.1,2.9,2.55);fwin(fL,.06,0,44,9,"#2b2a26",false);fwin(fL,1.1,0,12,9,"#c9a54a",false);fwin(fL,1.2,1,9,7,"#5f7376",true);
  const top=tiers[tiers.length-1],zTop=top[5];const fx=top[1]-.1,fy=top[2]+.1;
  if(v===0){ // spire & beacon, deco fins on the crown
    pyramid(s,1.5,1.35,.18,138,166,"#9a8f76");const[bx,by]=s.p(1.5,1.35,167);px(s.g,bx-1,by-1,2,2,"#7a2c22");s.beacons.push([bx,by,"#ff5a4a"]);
    const fc=faceL(s,1.15,1.85,1.65);for(let k=0;k<3;k++)fwin(fc,.12+k*.22,126,1,16,shade(col,1.18),false);}
  else if(v===1){ // glazed lantern, cap and mast with its aviation lamp
    const ln=box(s,1.3,1.15,1.7,1.55,zTop,zTop+10,col,{noTop:true});[ln.L,ln.R].forEach(f=>{fwin(f,.06,zTop+2,2,6,C.glass,true);fwin(f,.25,zTop+2,2,6,C.glass,true);});
    box(s,1.25,1.1,1.75,1.6,zTop+10,zTop+12,shade(col,.85),{top:env.season==="winter"?C.snow:shade(col,.95)});
    const[mx,my]=s.p(1.5,1.35,zTop+12);px(s.g,mx,my-16,1,16,"#2b2a26");px(s.g,mx-2,my-10,5,1,"#2b2a26");px(s.g,mx-1,my-17,2,2,"#7a2c22");s.beacons.push([mx,my-16,"#ff5a4a"]);}
  else{ // drum and dome with a finial
    const dc=st.k==="embassy"?C.slate:C.copper;cylinder(s,1.5,1.35,.42,zTop,zTop+10,col,null);fline(faceL(s,1.08,1.92,1.35),zTop+9,shade(col,.8),.1,.74);
    dome(s,1.5,1.35,.46,zTop+10,14,env.season==="winter"?C.snow:dc);const[dx,dy]=s.p(1.5,1.35,zTop+24);px(s.g,dx,dy-5,1,6,C.brass);px(s.g,dx-1,dy-3,3,1,C.brass);s.beacons.push([dx,dy-5,"#ff5a4a"]);}
  /* the owner's banners down the street front, and the flag on a corner of the crown (it used to hang across the spire) */
  if(oc){fwin(fL,.25,14,4,30,oc,false);fwin(fL,2.4,14,4,30,oc,false);flag(s,fx,fy,zTop,oc,10);}}
function scaffold(s,lv,env){const H=[0,40,60,76,140][Math.min(4,lv)],g=s.g;
  const L=faceL(s,-.05,3.05,2.58),Rf=faceR(s,.1,2.58,3.05);
  [L,Rf].forEach(f=>{for(let u=0;u<=f.len;u+=.34)fwin(f,u,0,1,H,"#a8884e",false);for(let z=8;z<H;z+=8)fline(f,z,"#7a6038");});
  const hb=faceL(s,0,3,2.98);for(let u=0;u<3;u+=.125)fwin(hb,u,0,1,6,Math.round(u*8)%2?"#e0a020":"#2b2a26",false);
  if(lv>=3){box(s,.25,.25,.4,.4,0,H+26,"#c9a54a",{top:"#8a6a20"});const[a,b]=s.p(.32,.32,H+26);px(g,a-34,b,62,2,"#c9a54a");px(g,a+20,b+2,1,12,"#2b2a26");}}
function treeInto(s,x,y,env,R){const t=treeSprite(env.season,0,Math.floor(R()*4));const[a,b]=s.p(x,y);s.g.drawImage(t.img,a-t.ax,b-t.ay);}
function planter(s,x,y,env){box(s,x-.15,y-.08,x+.15,y+.08,0,3,"#6b4a2b",{top:env.season==="winter"?C.snow:"#5d7838"});}

/* ---------- landmarks ---------- */
function L_customs(env){const s=new Spr(3,3,96,false),c="#e2d6b6";groundPatch(s,0,0,3,3,"#b2a78f");
  box(s,.1,.2,2.9,2.6,0,4,"#a99f8a");const b=box(s,.25,.35,2.75,2.45,4,34,c,{noTop:true});
  windows(b.L,{cols:6,floors:2,z0:8,fh:12,w:3,h:7,R:Math.random,wall:c});windows(b.R,{cols:4,floors:2,z0:8,fh:12,w:3,h:7,R:Math.random,wall:c});
  box(s,.2,.3,2.8,2.5,34,37,shade(c,.9),{top:env.season==="winter"?C.snow:shade(c,1.1)});
  // portico
  box(s,.9,2.45,2.1,2.85,4,30,c,{noTop:true});const pf=faceL(s,.9,2.1,2.85);columns(pf,.12,1.08,4,28,c,5);
  pf.s.g&&fpoly(pf,[[0,30],[1.2,30],[.6,40]],fcol(pf,shade(c,1.05)));
  cylinder(s,1.5,1.4,.55,37,48,c,null);dome(s,1.5,1.4,.55,48,18,C.copper);box(s,1.44,1.34,1.56,1.46,66,72,C.copper,{});
  flag(s,1.5,1.4,72,"#a3271f",14);clockFace(faceL(s,1.2,1.8,1.95),.18,40);return s.finish();}
function L_gaol(env){const s=new Spr(3,3,70,true),c="#8e8a80";groundPatch(s,0,0,3,3,env.season==="winter"?C.snow:"#7d7a6e");
  const b=box(s,.1,.1,2.9,2.9,0,22,c,{top:"#6f6b62"});brickTex(b.L,0,22,c,4);brickTex(b.R,0,22,c,4);
  for(let u=.05;u<2.8;u+=.3){box(s,.1+u,2.78,.1+u+.15,2.9,22,26,c,{});box(s,2.78,.1+u,2.9,.1+u+.15,22,26,c,{});}
  for(let k=0;k<5;k++){fwin(b.L,.3+k*.5,10,2,5,"#1d1c18",false);}fwin(b.L,1.25,0,8,12,"#2b2a26",false);fwin(b.L,1.3,1,6,10,"#4a4038",false);
  cylinder(s,.6,.6,.5,0,44,shade(c,1.05),null);cylinder(s,.6,.6,.56,44,48,c);pyramid(s,.6,.6,.42,48,66,C.slate);
  cylinder(s,2.45,2.45,.42,0,36,shade(c,1.05),null);cylinder(s,2.45,2.45,.48,36,40,c);
  const[a,bb]=s.p(2.45,2.45,40);for(let i=-9;i<=9;i+=4)px(s.g,a+i,bb-4,2,4,c);
  flag(s,2.45,2.45,40,"#2b2a26",12);return s.finish();}
function L_bourse(env){const s=new Spr(3,3,64,false),c="#e8dfc8";groundPatch(s,0,0,3,3,"#c2b59a");
  box(s,.05,.05,2.95,2.95,0,3,"#b8ab92");box(s,.15,.15,2.85,2.85,3,6,"#c4b89e");
  const b=box(s,.45,.35,2.55,2.45,6,34,c,{noTop:true});
  columns(b.L,.08,2.02,6,32,c,8);columns(b.R,.08,2.02,6,32,c,7);
  box(s,.35,.25,2.65,2.6,34,39,shade(c,.95),{noTop:true});fline(faceL(s,.35,2.65,2.6),36,"#2f4f3a");
  roofRidgeY(s,.35,2.65,.25,2.6,39,9,"#8a8270",env,"tri",c);
  flag(s,1.5,1.4,49,"#2f4f3a",14);return s.finish();}
function L_court(env){const s=new Spr(3,3,92,false),c="#d9cfb8";groundPatch(s,0,0,3,3,"#c2b59a");
  box(s,.05,.05,2.95,2.95,0,4,"#b8ab92");const b=box(s,.2,.2,2.8,2.6,4,40,c,{noTop:true});
  windows(b.L,{cols:7,floors:3,z0:8,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:6,floors:3,z0:8,fh:10,w:3,h:6,R:Math.random,wall:c});
  box(s,.9,2.5,2.1,2.9,4,34,c,{noTop:true});columns(faceL(s,.9,2.1,2.9),.1,1.1,4,32,c,5);fpoly(faceL(s,.9,2.1,2.9),[[0,34],[1.2,34],[.6,42]],fcol(faceL(s,.9,2.1,2.9),c));
  box(s,.15,.15,2.85,2.65,40,44,shade(c,.92),{top:env.season==="winter"?C.snow:"#8a8270"});
  cylinder(s,1.5,1.4,.6,44,56,c,null);clockFace(faceL(s,1.1,1.9,2.0),.3,48);dome(s,1.5,1.4,.6,56,20,C.slate);
  box(s,1.43,1.33,1.57,1.47,76,82,c,{});flag(s,1.5,1.4,82,"#7a3c4a",12);return s.finish();}
function L_townhall(env){const s=new Spr(4,4,150,false),c="#9a5b42";groundPatch(s,0,0,4,4,"#c2b59a");
  const b=box(s,.3,.4,3.7,3.4,0,34,c,{noTop:true});brickTex(b.L,0,34,c);brickTex(b.R,0,34,c);
  windows(b.L,{cols:8,floors:2,z0:7,fh:13,w:3,h:9,R:Math.random,wall:c});windows(b.R,{cols:6,floors:2,z0:7,fh:13,w:3,h:9,R:Math.random,wall:c});
  roofRidgeX(s,.3,3.7,.4,3.4,34,18,C.slate,env,"step",c);
  // belfry tower on the plaza corner
  const tx0=2.55,ty0=2.35,tx1=3.55,ty1=3.35;const t=box(s,tx0,ty0,tx1,ty1,0,96,c,{noTop:true});brickTex(t.L,0,96,c);brickTex(t.R,0,96,c);
  for(let z=10;z<80;z+=14){fwin(t.L,.42,z,3,7,C.glass,true);fwin(t.R,.42,z,3,7,C.glass,true);}
  fwin(t.L,.15,0,8,12,C.door,false);
  box(s,tx0-.06,ty0-.06,tx1+.06,ty1+.06,96,100,shade(c,.85),{noTop:true});
  const bel=box(s,tx0+.1,ty0+.1,tx1-.1,ty1-.1,100,116,C.cream,{noTop:true});fwin(bel.L,.25,104,6,9,"#2b2a26",false);fwin(bel.R,.25,104,6,9,"#2b2a26",false);
  clockFace(t.L,.34,84);clockFace(t.R,.34,84);
  pyramid(s,(tx0+tx1)/2,(ty0+ty1)/2,.46,116,150,C.copper);flag(s,(tx0+tx1)/2,(ty0+ty1)/2,150,"#a3271f",10);return s.finish();}
function L_cathedral(env){const s=new Spr(4,4,140,false),c="#d8cfb8",W=env.season==="winter";groundPatch(s,0,0,4,4,W?C.snow:"#6e8a42");
  /* St. Aldric's: a square west tower standing on the ground, its spire seated inside a parapet with corner pinnacles
     (the old tower was a deep open-topped slab with the spire floating in it), then the nave, transept and chancel */
  const tx0=.25,tx1=1.25,ty0=1.35,ty1=2.35,zT=74;
  const t=box(s,tx0,ty0,tx1,ty1,0,zT,c,{top:shade(c,.86)});
  [t.L,t.R].forEach(f=>{fline(f,24,shade(fcol(f,c),.82));fline(f,48,shade(fcol(f,c),.82));
    fwin(f,.36,54,2,12,"#2b2a26",false);fwin(f,.56,54,2,12,"#2b2a26",false);for(let z=56;z<66;z+=3)fline(f,z,shade(fcol(f,c),.7),.36,.68);});
  fwin(t.L,.38,0,6,14,"#3a2a1e",false);fwin(t.L,.42,15,4,2,shade(c,.8),false);
  fwin(t.L,.33,27,8,11,"#2b2a26",false);fwin(t.L,.37,28,6,9,"#7a5aa8",true);fwin(t.R,.44,30,3,10,C.glass,true);
  clockFace(t.L,.34,40);
  box(s,tx0-.05,ty0-.05,tx1+.05,ty1+.05,zT,zT+3,shade(c,.9),{top:W?C.snow:shade(c,.8)});
  const pin=(x,y)=>pyramid(s,x,y,.07,zT+3,zT+12,shade(c,.95));
  pin(tx0+.02,ty0+.02);pin(tx1-.02,ty0+.02);
  pyramid(s,(tx0+tx1)/2,(ty0+ty1)/2,.4,zT+3,zT+58,C.slate);
  pin(tx0+.02,ty1-.02);pin(tx1-.02,ty1-.02);
  const[a,b]=s.p((tx0+tx1)/2,(ty0+ty1)/2,zT+58);px(s.g,a,b-6,1,6,C.brass);px(s.g,a-1,b-4,3,1,C.brass);
  // nave (west of the crossing), buttressed along the south side
  const nave=box(s,tx1,1.3,2.75,2.4,0,30,c,{noTop:true});for(let k=0;k<3;k++)fwin(nave.L,.16+k*.5,8,2,14,C.glass,true);
  [1.45,1.95,2.45].forEach(x=>{box(s,x,2.4,x+.1,2.55,0,14,shade(c,.95),{top:shade(c,.8)});});
  roofRidgeX(s,tx1,2.75,1.3,2.4,30,16,C.slate,env,"tri",c);
  // transept, its gable and rose window to the south
  const tr=box(s,2.75,.85,3.35,2.85,0,30,c,{noTop:true});fwin(tr.L,.14,8,6,14,"#2b2a26",false);fwin(tr.L,.18,9,4,12,"#7a5aa8",true);fwin(tr.R,.5,8,2,14,C.glass,true);
  roofRidgeY(s,2.75,3.35,.85,2.85,30,14,C.slate,env,"tri",c);
  // lower chancel to the east
  const ch=box(s,3.35,1.4,3.85,2.3,0,24,c,{noTop:true});fwin(ch.L,.2,7,2,12,C.glass,true);fwin(ch.R,.38,7,2,12,C.glass,true);
  roofRidgeX(s,3.35,3.85,1.4,2.3,24,12,C.slate,env,"tri",c);
  return s.finish();}
function L_library(env){const s=new Spr(3,3,92,false),c="#d6c39a";groundPatch(s,0,0,3,3,"#c2b59a");
  const b=box(s,.2,.3,2.8,2.6,0,30,c,{noTop:true});columns(b.L,.15,2.45,2,28,c,8);windows(b.R,{cols:5,floors:2,z0:6,fh:11,w:2,h:7,R:Math.random,wall:c});
  box(s,.15,.25,2.85,2.65,30,33,shade(c,.9),{top:env.season==="winter"?C.snow:"#9a8f76"});
  cylinder(s,1.5,1.45,.7,33,44,c,null);for(let k=0;k<6;k++){}dome(s,1.5,1.45,.7,44,26,C.copper);
  cylinder(s,1.5,1.45,.14,70,78,C.cream,null);pyramid(s,1.5,1.45,.12,78,86,C.copper);return s.finish();}
function L_gazette(env,mir){const s=new Spr(3,3,70,mir),c="#7e4634";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.1,.5,2.9,2.5,0,44,c,{noTop:true});brickTex(b.L,0,44,c);brickTex(b.R,0,44,c);
  windows(b.L,{cols:6,floors:4,z0:4,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:4,floors:4,z0:4,fh:10,w:3,h:6,R:Math.random,wall:c});
  fwin(b.L,.2,38,38,5,"#a3271f",false);for(let k=0;k<7;k++)fwin(b.L,.32+k*.33,39,2,3,C.cream,false);
  flatTop(s,.1,.5,2.9,2.5,44,env.season==="winter"?C.snow:"#5a5248");
  box(s,.4,.8,1.6,1.6,44,50,"#8a8270",{top:"#a8c0c8"});chimney(s,2.3,.9,44,14,"#6e3a2c",env);return s.finish();}
function L_ministry(env,mir){const s=new Spr(3,3,80,mir),c="#e4dcc6";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.15,.4,2.85,2.5,0,40,c,{noTop:true});windows(b.L,{cols:7,floors:3,z0:9,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:5,floors:4,z0:2,fh:10,w:3,h:6,R:Math.random,wall:c});
  columns(b.L,.9,1.9,0,8,c,4);fwin(b.L,1.32,0,4,7,C.door,false);
  box(s,.1,.35,2.9,2.55,40,43,shade(c,.92),{top:env.season==="winter"?C.snow:"#8a8270"});
  flag(s,1.5,2.0,43,"#a3271f",18);const[a,bb]=s.p(1.5,2.0,43);px(s.g,a+3,bb-16,2,2,C.brass);return s.finish();}
function L_assessor(env,mir){const s=new Spr(3,3,60,mir),c="#c4b89c";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.4,.8,2.6,2.5,0,24,c,{noTop:true});windows(b.L,{cols:4,floors:2,z0:3,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:3,floors:2,z0:3,fh:10,w:3,h:6,R:Math.random,wall:c});
  roofRidgeX(s,.4,2.6,.8,2.5,24,10,C.slate,env,"tri",c);frontGable(s,b.L,.75,1.45,23,3,8,c,C.slate,env);clockFace(b.L,.94,25);return s.finish();}
function L_levy(env,mir){const s=new Spr(3,3,70,mir),c="#ecd5a8";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.1,.6,2.9,2.5,0,36,c,{noTop:true});windows(b.L,{cols:6,floors:2,z0:13,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:4,floors:3,z0:3,fh:10,w:3,h:6,R:Math.random,wall:c});
  for(let k=0;k<4;k++){fwin(b.L,.18+k*.68,0,8,9,"#3a3530",false);fwin(b.L,.24+k*.68,1,6,6,"#f2d27a",true);}awning(s,b.L,0,2.8,10,C.brass);
  roofRidgeX(s,.1,2.9,.6,2.5,36,10,C.terra,env,"none",c);return s.finish();}
/* the tram lines' four stops. 5 is the Harbour line's car depot; 15, 25 and 35 are stations, each in its line's colour:
   a stone platform along the track, a canopy on iron posts, a booking hall behind, and the overhead-wire masts */
const TRAM_LINE={5:"#7f2e24",15:"#2f4f3a",25:"#2a4f6b",35:"#6b2a3a"};
function wireMast(s,x,y,h){const[a,b]=s.p(x,y);px(s.g,a,b-h,1,h,"#2b2a26");px(s.g,a-1,b-2,3,2,"#2b2a26");
  for(let i=0;i<8;i++)px(s.g,a-i,b-h+2+Math.floor(i/2),1,1,"#2b2a26");px(s.g,a-8,b-h+6,1,2,"#5a5048");}
function tramTrack(s,y0,y1,x0,x1,col){for(const y of[y0,y1]){const f=faceL(s,x0,x1,y);fline(f,0,col);}
  for(let x=x0+.06;x<x1;x+=.19){const[a,b]=s.p(x,y0),[c2,d]=s.p(x,y1);const n=Math.max(1,Math.round(Math.abs(c2-a)));for(let i=0;i<=n;i++)px(s.g,Math.round(a+(c2-a)*i/n),Math.round(b+(d-b)*i/n)+1,1,1,"#6b5a44");}}
function L_tram(env,mir,sq){const s=new Spr(3,3,64,mir),W=env.season==="winter",lc=TRAM_LINE[sq]||"#2f4f3a";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const rail=W?"#9aa0a4":"#4a4038";
  if(sq===5){ // the car depot: three road doors with their tracks out to the Ring, a lantern on the ridge, the line's board
    const c="#9a5b42",b=box(s,.1,.3,2.9,2.3,0,30,c,{noTop:true});brickTex(b.L,0,30,c);brickTex(b.R,0,30,c);
    for(let k=0;k<3;k++){fwin(b.L,.25+k*.9,0,10,18,"#2b2a26",false);fwin(b.L,.3+k*.9,18,8,2,"#2b2a26",false);fwin(b.L,.35+k*.9,0,6,6,lc,false);}
    windows(b.R,{cols:4,floors:1,z0:12,fh:10,w:3,h:8,R:rng(5),wall:c});
    roofRidgeX(s,.1,2.9,.3,2.3,30,11,C.slate,env,"tri",c);
    box(s,.5,1.15,2.5,1.45,38,46,"#8a8270",{top:W?C.snow:C.slate});fwin(faceL(s,.5,2.5,1.45),.1,41,28,3,C.glassHi,false);
    fwin(b.L,.9,23,16,5,C.brass,false);fline(b.L,25,"#2b2a26",1.0,1.8);
    for(let k=0;k<3;k++){const x=.25+k*.9+.17;for(const dx of[0,.24]){const[a1,b1]=s.p(x+dx,2.3),[a2,b2]=s.p(x+dx,3);const n=Math.round(Math.abs(a2-a1));for(let i=0;i<=n;i++)px(s.g,Math.round(a1+(a2-a1)*i/n),Math.round(b1+(b2-b1)*i/n),1,1,rail);}}
    wireMast(s,.7,2.88,30);wireMast(s,2.3,2.88,30);return s.finish();}
  const v=sq===15?0:sq===25?1:2,stone="#cfc4a8";
  // booking hall at the back: brick and hipped slate (Market line), stucco with a clock (Canal line), stone with a stepped gable (Heights line)
  const hc=["#8a5a48","#e6d8b4","#c9b48a"][v],hall=box(s,.25,.35,2.05,1.45,0,v===2?24:20,hc,{noTop:true});const zH=v===2?24:20;
  if(v===0){brickTex(hall.L,0,zH,hc);brickTex(hall.R,0,zH,hc);}
  windows(hall.L,{cols:4,floors:1,z0:5,fh:10,w:3,h:8,R:rng(sq),wall:hc,skip:(f,c2)=>c2===1});fwin(hall.L,.58,0,5,12,lc,false);fwin(hall.L,.62,1,3,10,"#2b2a26",false);
  windows(hall.R,{cols:2,floors:1,z0:5,fh:10,w:3,h:8,R:rng(sq+1),wall:hc});
  if(v===0)hipRoofX(s,.25,2.05,.35,1.45,zH,10,C.slate,env);
  else if(v===1){hipRoofX(s,.25,2.05,.35,1.45,zH,9,"#4f7a5a",env);const f=faceL(s,.25,2.05,1.45);clockFace(f,.78,zH-7);}
  else roofRidgeY(s,.25,2.05,.35,1.45,zH,12,"#5d4038",env,"step",hc);
  chimney(s,1.7,.7,zH+4,6,shade(hc,.8),env);
  // the platform, a bench, the canopy on its iron posts with the line's valance and name board
  box(s,.1,1.75,2.9,2.38,0,3,stone,{top:W?C.snow:shade(stone,1.08)});fline(faceL(s,.1,2.9,2.38),2,"#efe6cf");
  box(s,1.3,1.85,1.75,1.95,3,6,"#6b4a2b",{top:"#8a6a4a"});
  const postX=[.35,1.05,1.75,2.55];postX.forEach(x=>{const[a,b]=s.p(x,2.2,3);px(s.g,a,b-14,1,14,"#2b2a26");});
  const cz=17,cp=W?C.snow:(v===0?"#8aa0a4":shade(lc,1.25));
  poly(s.g,[s.p(.15,1.65,cz+3),s.p(2.85,1.65,cz+3),s.p(2.85,2.4,cz),s.p(.15,2.4,cz)],cp);
  if(v===0)for(let x=.3;x<2.85;x+=.3){const[a1,b1]=s.p(x,1.65,cz+3),[a2,b2]=s.p(x,2.4,cz);const n=Math.round(Math.abs(b2-b1)+Math.abs(a2-a1));for(let i=0;i<=n;i+=1)px(s.g,Math.round(a1+(a2-a1)*i/n),Math.round(b1+(b2-b1)*i/n),1,1,"#5f7376");}
  const val=faceL(s,.15,2.85,2.4);fwin(val,0,cz-2,Math.round(2.7*16),2,lc,false);for(let u=0;u<2.7;u+=.125)fwin(val,u,cz-3,1,1,lc,false);
  fwin(val,.95,cz,13,3,C.cream,false);fline(val,cz+1,"#2b2a26",1.0,1.65);
  // the track along the platform edge and the wire masts at the kerb
  tramTrack(s,2.5,2.66,0,3,rail);
  wireMast(s,.7,2.9,30);wireMast(s,2.3,2.9,30);s.smoke.length=0;
  return s.finish();}
function L_waterworks(env,mir){const s=new Spr(3,3,90,mir),c="#9a5b42";groundPatch(s,0,0,3,3,env.season==="winter"?C.snow:"#6e8a42");
  /* the water tower stands behind the pump house: drawn first, so its legs no longer cross the pump house roof */
  const g=s.g;[[.5,.3],[1.3,.3],[.5,1.0],[1.3,1.0]].forEach(([x,y])=>{const[a,bb]=s.p(x,y);px(g,a,bb-52,2,52,"#5a4a3a");});
  cylinder(s,.9,.65,.62,52,74,"#6b5a4a",null);cylinder(s,.9,.65,.62,52,53,"#4a3a2a",null);pyramid(s,.9,.65,.5,74,86,"#4a5560");
  const b=box(s,.2,1.2,2.8,2.6,0,22,c,{noTop:true});brickTex(b.L,0,22,c);windows(b.L,{cols:5,floors:1,z0:6,fh:10,w:3,h:9,R:Math.random,wall:c});
  roofRidgeX(s,.2,2.8,1.2,2.6,22,9,C.slate,env,"tri",c);return s.finish();}
function L_gas(env,mir){const s=new Spr(3,3,70,mir),c="#7a8a80";groundPatch(s,0,0,3,3,"#8a8272");
  /* a column-guided gasholder: the guide columns stand on a ring round the tank, the back row behind it and the front row
     in front, tied by girders at two heights (before, every column was drawn across the tank) */
  const[sx,sy]=s.p(1.4,1.3),g=s.g,rr=1.05*22.6+4,rb=rr/2,H=54,col="#3d464e",N=10;
  const ring=(z,back,colr)=>{for(let x=-Math.floor(rr);x<=Math.floor(rr);x++){const q=Math.sqrt(Math.max(0,1-(x/rr)**2))*rb;px(g,sx+x,Math.round(sy+(back?-q:q)-z),1,1,colr);}};
  const cols=[];for(let k=0;k<N;k++){const a=(k+.5)/N*Math.PI*2;cols.push([Math.round(Math.cos(a)*rr),Math.sin(a)*rb]);}
  cols.forEach(([dx,dy])=>{if(dy<0)px(g,sx+dx,Math.round(sy+dy-H),2,H,shade(col,.8));});
  ring(H,true,shade(col,.8));ring(30,true,shade(col,.8));
  cylinder(s,1.4,1.3,1.05,0,38,c,shade(c,1.12));
  const[tx,ty]=s.p(1.4,1.3,38);dome(s,1.4,1.3,.5,38,4,shade(c,1.05));
  cols.forEach(([dx,dy])=>{if(dy>=0)px(g,sx+dx,Math.round(sy+dy-H),2,Math.round(H),col);});
  ring(H,false,col);ring(30,false,col);
  box(s,2.3,2.1,2.9,2.8,0,14,"#9a5b42",{top:env.season==="winter"?C.snow:C.slate});return s.finish();}
function L_phone(env,mir){const s=new Spr(3,3,92,mir),c="#8a5a48";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.2,.6,2.8,2.5,0,38,c,{noTop:true});brickTex(b.L,0,38,c);brickTex(b.R,0,38,c);windows(b.L,{cols:6,floors:3,z0:6,fh:10,w:3,h:6,R:Math.random,wall:c});windows(b.R,{cols:4,floors:3,z0:6,fh:10,w:3,h:6,R:Math.random,wall:c});
  flatTop(s,.2,.6,2.8,2.5,38,env.season==="winter"?C.snow:"#5a5248");
  const[a,bb]=s.p(1.5,1.4,38);const g=s.g;for(let i=0;i<46;i++){const w=Math.max(1,Math.round((46-i)/12));px(g,a-Math.floor(w/2),bb-i,w,1,i%6===0?"#c9a54a":"#3d464e");}
  [12,22,32].forEach(h=>px(g,a-6,bb-h,13,1,"#3d464e"));s.beacons.push([a,bb-46,"#ff5a4a"]);return s.finish();}
function L_power(env){const s=new Spr(4,4,120,false),c="#7e4634";groundPatch(s,0,0,4,4,"#7d7a6e");
  const b=box(s,.2,1.4,3.8,3.6,0,34,c,{noTop:true});brickTex(b.L,0,34,c);brickTex(b.R,0,34,c);
  for(let k=0;k<6;k++){fwin(b.L,.25+k*.58,6,5,20,C.glass,true);fwin(b.L,.3+k*.58,26,3,2,C.glass,false);}
  roofRidgeX(s,.2,3.8,1.4,3.6,34,10,C.slate,env,"tri",c);
  [[.8,.7],[1.8,.7],[2.8,.7]].forEach(([x,y],i)=>{cylinder(s,x,y,.3,0,100-i*6,"#8a5a48",null);cylinder(s,x,y,.33,96-i*6,100-i*6,"#2b2a26",null);const[a,bb]=s.p(x,y,100-i*6);s.smoke.push([a,bb,1]);});
  return s.finish();}
function L_factory(env,seed){const s=new Spr(3,3,96,false),c="#6e4a3c";const R=rng(seed);groundPatch(s,0,0,3,3,"#7d7a6e");
  const b=box(s,.1,.2,2.9,2.6,0,20,c,{noTop:true});brickTex(b.L,0,20,c);brickTex(b.R,0,20,c);windows(b.L,{cols:6,floors:1,z0:5,fh:10,w:3,h:9,R,wall:c});
  sawtooth(s,.1,2.9,.2,4,.6,20,10,c,"#7d959e",env,R,false);
  cylinder(s,2.3,.6,.26,20,92,"#7e4634",null);cylinder(s,2.3,.6,.29,88,92,"#2b2a26",null);const[a,bb]=s.p(2.3,.6,92);s.smoke.push([a,bb,1]);return s.finish();}
/* hinterland houses: hipped villas, gabled cottages, L-shaped farmhouses and gable-fronted houses, standing straight on the
   ground (no tile of their own) with chimneys and porches; walls and roofs from the ward they overlook */
function L_villa(env,seed,ward){const s=new Spr(2,2,54,false),R=rng(seed),W=env.season==="winter",st=STY[ward??7];
  const c=pick(R,st.walls),roof=pick(R,ward===5?["#5d4038",C.slate,"#7a4a34"]:[C.terra,C.terra,"#7a4a34"]),t=Math.floor(R()*4),sh=pick(R,["#4f6f3a","#2f4f3a","#6b4a2b","#55606a"]);
  if(R()<.6)treeInto(s,.2,.25,env,R);
  if(t===0){ // hipped two-storey villa with a porch
    const b=box(s,.35,.4,1.65,1.45,0,18,c,{noTop:true});windows(b.L,{cols:3,floors:2,z0:2,fh:9,w:3,h:5,R,wall:c,shutter:sh});windows(b.R,{cols:2,floors:2,z0:2,fh:9,w:3,h:5,R,wall:c,shutter:sh});
    hipRoofX(s,.35,1.65,.4,1.45,18,9,roof,env);chimney(s,1.25,.75,22,6,shade(c,.8),env);
    box(s,.85,1.45,1.15,1.65,0,9,c,{top:roofCol(roof,env)});fwin(faceL(s,.85,1.15,1.65),.08,0,3,7,C.door,false);}
  else if(t===1){ // gabled cottage, a dormer on the front slope
    const b=box(s,.3,.6,1.7,1.4,0,12,c,{noTop:true});windows(b.L,{cols:3,floors:1,z0:3,fh:9,w:3,h:5,R,wall:c,shutter:sh,skip:(f,k)=>k===1});fwin(b.L,.62,0,4,8,C.door,false);
    windows(b.R,{cols:1,floors:1,z0:3,fh:9,w:3,h:5,R,wall:c});
    roofRidgeX(s,.3,1.7,.6,1.4,12,11,roof,env,"tri",c);
    box(s,.85,1.12,1.15,1.25,13,19,c,{top:roofCol(roof,env)});fwin(faceL(s,.85,1.15,1.25),.08,14,3,4,C.glass,true);
    chimney(s,.45,.95,18,7,shade(c,.8),env);}
  else if(t===2){ // L-shaped farmhouse: the long house and a gabled wing to the front
    const b=box(s,.25,.4,1.75,1.15,0,15,c,{noTop:true});windows(b.L,{cols:4,floors:1,z0:4,fh:9,w:3,h:5,R,wall:c,shutter:sh,skip:(f,k)=>k===3});
    windows(b.R,{cols:1,floors:2,z0:2,fh:8,w:3,h:4,R,wall:c});
    roofRidgeX(s,.25,1.75,.4,1.15,15,10,roof,env,"tri",c);chimney(s,.55,.65,20,6,shade(c,.8),env);
    const w=box(s,1.15,1.15,1.75,1.7,0,13,c,{noTop:true});fwin(w.L,.2,0,4,8,C.door,false);fwin(w.R,.2,4,3,5,C.glass,true);
    roofRidgeY(s,1.15,1.75,1.15,1.7,13,9,roof,env,"tri",c);}
  else{ // gable-fronted two-storey house with a bay window
    const b=box(s,.55,.35,1.45,1.5,0,19,c,{noTop:true});windows(b.L,{cols:2,floors:1,z0:11,fh:9,w:3,h:5,R,wall:c,shutter:sh});
    windows(b.R,{cols:3,floors:2,z0:2,fh:9,w:3,h:5,R,wall:c});fwin(b.L,.62,0,4,8,C.door,false);
    box(s,.62,1.5,.95,1.62,0,8,c,{top:roofCol(roof,env)});fwin(faceL(s,.62,.95,1.62),.06,2,4,5,C.glass,true);
    roofRidgeY(s,.55,1.45,.35,1.5,19,11,roof,env,"tri",c);chimney(s,.75,.55,26,5,shade(c,.8),env);}
  s.smoke.length=0; /* no new chimney smoke in the hinterland: idle stays cheap */
  return s.finish();}
function L_stall(env,seed){const s=new Spr(1,1,24,false),R=rng(seed),col=pick(R,["#a3271f","#2a3f6b","#2f4f3a","#c9a54a","#7a3c4a"]);
  box(s,.15,.2,.85,.8,0,6,"#8a6a4a",{top:pick(R,["#d9a43c","#a8482a","#6f8f4a","#e6dcc0"])});
  const[a,b]=s.p(.15,.8);px(s.g,a,b-14,1,14,"#3a2a1e");
  const rc=env.season==="winter"?C.snow:col;poly(s.g,[s.p(.05,.1,14),s.p(.95,.1,14),s.p(.95,.95,11),s.p(.05,.95,11)],rc);
  const f=faceL(s,.05,.95,.95);for(let u=0;u<.9;u+=.25)fwin(f,u,9,2,2,rc===C.snow?"#cfd8e0":C.cream,false);
  return s.finish();}
function L_fountain(env){const s=new Spr(2,2,30,false);
  cylinder(s,1,1,.85,0,4,"#c4b89c","#7fa8b0");
  if(env.season==="winter")cylinder(s,1,1,.7,3,4,"#dfe8ec","#dfe8ec");
  cylinder(s,1,1,.14,4,14,"#b4a88c",null);cylinder(s,1,1,.32,14,16,"#c4b89c","#7fa8b0");cylinder(s,1,1,.06,16,24,"#b4a88c",null);
  return s.finish();}
function L_crane(env){const s=new Spr(1,2,90,false),c="#a3271f";
  const g=s.g;[[.1,.1],[.9,.1],[.1,1.9],[.9,1.9]].forEach(([x,y])=>{const[a,b]=s.p(x,y);px(g,a,b-40,2,40,shade(c,.85));});
  box(s,.05,.05,.95,1.95,40,46,c,{});box(s,.35,.6,.75,1.3,46,58,"#c9a54a",{top:"#e6dcc0"});
  const[a,b]=s.p(.55,.9,52);px(g,a,b,46,2,c);px(g,a-26,b,26,2,c);px(g,a+40,b+2,1,22,"#2b2a26");return s.finish();}
function L_lighthouse(env){const s=new Spr(2,2,118,false);
  cylinder(s,1,1,.8,0,6,"#9a917f","#b4a88c");
  for(let z=6,k=0;z<90;z+=12,k++){const r=.5-z/900;cylinder(s,1,1,r,z,z+12,k%2?"#e6dcc0":"#a3271f",null);}
  cylinder(s,1,1,.56,90,93,"#2b2a26","#3a3530");cylinder(s,1,1,.32,93,104,"#f2d27a",null);
  for(let i=-6;i<=6;i+=3){const[a,b]=s.p(1,1,104);px(s.g,a+i,b,1,11,"#2b2a26");}
  dome(s,1,1,.38,104,10,"#a3271f");const[a,b]=s.p(1,1,99);s.beacons.push([a,b,"lighthouse"]);return s.finish();}
function L_bridge(env,axis){const s=new Spr(axis==="x"?2:1,axis==="x"?1:2,20,false),c="#b4a88c";
  if(axis==="x"){box(s,0,0,2,1,-6,3,c,{top:"#a39a86"});const f=faceL(s,0,2,1);fpoly(f,[[.55,-6],[1.45,-6],[1.45,-3],[1.3,0],[1,1],[.7,0],[.55,-3]],"#1f3440");
    box(s,0,0,2,.12,3,7,c,{});box(s,0,.88,2,1,3,7,c,{});}
  else{box(s,0,0,1,2,-6,3,c,{top:"#a39a86"});const f=faceR(s,0,2,1);fpoly(f,[[.55,-6],[1.45,-6],[1.45,-3],[1.3,0],[1,1],[.7,0],[.55,-3]],"#1f3440");
    box(s,0,0,.12,2,3,7,c,{});box(s,.88,0,1,2,3,7,c,{});}
  return s.finish();}
function L_windmill(env){const s=new Spr(2,2,76,false),c="#e6dcc0";
  cylinder(s,1,1,.6,0,34,c,null);cylinder(s,1,1,.42,34,44,shade(c,.95),null);dome(s,1,1,.46,44,10,env.season==="winter"?C.snow:"#5d4038");
  const f=faceL(s,.6,1.4,1.45);fwin(f,.3,0,4,8,C.door,false);fwin(f,.35,18,3,5,C.glass,true);
  /* the four lattice sails on their stock, facing the viewer (drawn once: the sails are still, the mill costs nothing) */
  const[hx,hy]=s.p(1.22,1.4,46),g=s.g;
  for(let k=0;k<4;k++){const a=Math.PI/4+k*Math.PI/2,dx=Math.cos(a),dy=Math.sin(a),qx=-dy,qy=dx;
    for(let r=0;r<=27;r++)px(g,Math.round(hx+dx*r),Math.round(hy+dy*r),1,1,"#4b3a2a");
    for(let r=5;r<=26;r++)for(let w=1;w<=5;w++){const x=Math.round(hx+dx*r+qx*w),y=Math.round(hy+dy*r+qy*w);px(g,x,y,1,1,(r%4===0||w===5)?"#6b5a44":"#efe6cf");}}
  px(g,hx-1,hy-1,3,3,"#2b2a26");return s.finish();}
function L_barn(env,seed){const s=new Spr(2,2,40,false),R=rng(seed),c=pick(R,["#a8482a","#8a5a3c","#e6d8b4"]);
  groundPatch(s,0,0,2,2,env.season==="winter"?C.snow:"#7d9752");
  const b=box(s,.3,.4,1.7,1.6,0,14,c,{noTop:true});fwin(b.L,.5,0,8,10,"#3a2a1e",false);roofRidgeX(s,.3,1.7,.4,1.6,14,11,"#5d4038",env,"tri",c);return s.finish();}
function L_house(env,seed,styleIdx,lv,mir){return lotSprite({lv,style:styleIdx,own:-1,seed,season:env.season,cond:"normal",build:false,mir,v:seed%3});}
function L_kiosk(env,mir,i){const s=new Spr(3,3,48,mir),W=env.season==="winter";groundPatch(s,0,0,3,3,W?"#dfe3e0":"#c9bc9f");
  const g=s.g;for(let y=0;y<3;y+=.5)for(let x=0;x<3;x+=.5){const[a,b]=s.p(x,y);px(g,a,b,1,1,W?"#c5ccd2":"#b3a68b");}
  treeInto(s,.55,.6,env,rng(i));treeInto(s,2.45,.55,env,rng(i+1));
  // the round newspaper kiosk
  cylinder(s,1.5,1.55,.42,0,15,"#3f5a3a",null);
  const[cx,cy]=s.p(1.5,1.55);const posters=["#efe6cf","#a3271f","#e3cc7e","#efe6cf","#2a3f6b","#efe6cf"];for(let k=-7;k<=6;k+=3){px(g,cx+k,cy-12,2,6,posters[(k+7)%posters.length]);px(g,cx+k,cy-11,2,1,"#2b2a26");}
  cylinder(s,1.5,1.55,.5,15,17,"#2f4a34",null);dome(s,1.5,1.55,.46,17,7,W?C.snow:"#4f7a5a");const[fx,fy]=s.p(1.5,1.55,24);px(g,fx,fy-4,1,4,C.brass);px(g,fx-1,fy-4,3,1,C.brass);
  // news board & stacked papers
  const nb=faceL(s,.5,1.1,2.55);fwin(nb,.05,0,1,7,"#3a2a1e",false);fwin(nb,.5,0,1,7,"#3a2a1e",false);fwin(nb,0,3,10,5,"#efe6cf",false);fline(nb,7,"#a3271f",.05,.55);fline(nb,5,"#2b2a26",.05,.5);
  box(s,1.9,2.1,2.3,2.4,0,3,"#efe6cf",{top:"#e6dcc0"});box(s,2.4,.9,2.7,1.9,0,3,"#6b4a2b",{top:"#8a6a4a"});
  return s.finish();}
function L_post(env,mir){const s=new Spr(3,3,70,mir),c="#e2d6b6";groundPatch(s,0,0,3,3,"#bdb29a");pavement(s,0,3,2.5,3,env);
  const b=box(s,.15,.5,2.85,2.5,0,30,c,{noTop:true});windows(b.L,{cols:6,floors:2,z0:4,fh:12,w:3,h:7,R:Math.random,wall:c});windows(b.R,{cols:4,floors:2,z0:4,fh:12,w:3,h:7,R:Math.random,wall:c});
  fwin(b.L,.1,24,42,5,"#e3b23c",false);for(let k=0;k<4;k++)fwin(b.L,1.0+k*.12,25,1,3,"#2b2a26",false);fwin(b.L,.3,25,3,3,"#a3271f",false);
  fwin(b.L,1.25,0,7,10,"#7a2c22",false);fwin(b.L,1.31,1,5,8,"#5a2018",false);
  roofRidgeX(s,.15,2.85,.5,2.5,30,11,C.slate,env,"step",c);flag(s,1.5,1.5,41,"#a3271f",12);
  cylinder(s,.5,2.75,.1,0,9,"#a3271f",null);dome(s,.5,2.75,.11,9,2,"#2b2a26");
  box(s,2.05,2.6,2.75,2.95,1,7,"#a3271f",{top:"#7a2c22"});box(s,2.55,2.62,2.75,2.93,7,9,C.glass,{});
  return s.finish();}
function L_observatory(env){const s=new Spr(2,2,40,false);
  box(s,.2,.3,1.8,1.7,0,8,"#d6c9a8",{top:env.season==="winter"?C.snow:"#c4b89c"});cylinder(s,1,1,.55,8,20,"#e6dcc0",null);dome(s,1,1,.55,20,13,"#b8c0c4");
  const[a,b]=s.p(1,1,20);px(s.g,a-1,b-13,3,13,"#2b2a26");fwin(faceL(s,.2,1.8,1.7),.7,0,4,6,C.door,false);return s.finish();}
function L_warehouse(env,k){const s=new Spr(2,2,48,false),R=rng(k+50),c=pick(R,["#8a5a48","#7e4634","#9a6a52","#6f5a4c"]);
  const b=box(s,.05,.1,1.95,1.9,0,24,c,{noTop:true});brickTex(b.L,0,24,c);brickTex(b.R,0,24,c);
  fwin(b.L,.6,0,9,12,"#3a2a1e",false);fwin(b.L,.62,14,8,5,"#3a2a1e",false);fwin(b.R,.2,2,3,5,C.glass,true);fwin(b.R,1.2,2,3,5,C.glass,true);
  roofRidgeY(s,.05,1.95,.1,1.9,24,12,C.slate,env,R()<.5?"step":"tri",c);
  const[a,bb]=s.p(1,1.9,33);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a-1,bb+1,3,1,"#3a2a1e");px(s.g,a,bb+2,1,6,"#2b2a26");
  if(R()<.6){const f=faceL(s,.05,1.95,1.9);fwin(f,.1,17,6,4,pick(R,["#a3271f","#2a3f6b","#c9a54a"]),false);}
  return s.finish();}
const propCache=new Map();
function propSpr(pk,season){const key=pk+season;if(propCache.has(key))return propCache.get(key);const W=season==="winter";let s;
  if(pk==="statue"){s=new Spr(1,1,34,false);box(s,.2,.2,.8,.8,0,9,"#c4b89c",{top:W?C.snow:"#d6cbb0"});box(s,.15,.15,.85,.85,0,2,"#a99f8a",{});
    const[a,b]=s.p(.5,.5,9),g=s.g,br="#4f7f6c";px(g,a-1,b-6,1,6,br);px(g,a+1,b-6,1,6,shade(br,.8));px(g,a-2,b-12,4,6,br);px(g,a+1,b-12,1,6,shade(br,.75));px(g,a-1,b-15,3,3,br);px(g,a+2,b-18,1,7,br);px(g,a+2,b-19,2,1,C.brass);
    if(W)px(g,a-1,b-16,3,1,C.snow);}
  else if(pk==="bench"){s=new Spr(1,1,10,false);box(s,.15,.45,.85,.6,2,3,"#7a5a3a",{top:"#8a6a4a"});box(s,.15,.38,.85,.45,3,6,"#6b4a2b",{});
    const g=s.g;[[.2,.55],[.8,.55]].forEach(([x,y])=>{const[a,b]=s.p(x,y);px(g,a,b-2,1,2,"#2b2a26");});if(W)flatTop(s,.15,.45,.85,.6,3,C.snow);}
  else if(pk==="postbox"){s=new Spr(1,1,14,false);cylinder(s,.5,.5,.11,0,9,"#a3271f",null);dome(s,.5,.5,.12,9,2,W?C.snow:"#2b2a26");const[a,b]=s.p(.5,.5,7);px(s.g,a-1,b,2,1,"#2b2a26");}
  else if(pk==="adcol"){s=new Spr(1,1,24,false);cylinder(s,.5,.5,.2,0,15,"#3f5a3a",null);const[a,b]=s.p(.5,.5);const R=rng(3);
    for(let k=-4;k<=3;k+=2)px(s.g,a+k,b-12,2,6,pick(R,["#efe6cf","#a3271f","#e3cc7e","#2a3f6b","#c9a54a"]));
    cylinder(s,.5,.5,.24,15,16,"#2f4a34",null);dome(s,.5,.5,.22,16,4,W?C.snow:"#2f4a34");}
  else if(pk==="hedge"){s=new Spr(1,1,10,false);box(s,.1,.3,.9,.7,0,4,"#4d6b37",{top:W?C.snow:"#5f7f42"});}
  else if(pk==="flowers"){s=new Spr(1,1,6,false);const R=rng(7);groundPatch(s,.15,.15,.85,.85,W?"#e3e7e2":"#5a7a38");
    if(!W)for(let i=0;i<14;i++){const[a,b]=s.p(.2+R()*.6,.2+R()*.6);px(s.g,a,b-1,1,1,pick(R,season==="autumn"?["#c0642c","#d9a43c"]:["#e8b4c8","#f2e27a","#ffffff","#c0483a","#8a6ab0"]));}
    s.finish(false);propCache.set(key,s);return s;}
  else if(pk.startsWith("wagon")){const v=+pk.slice(5);s=new Spr(2,1,16,false);const col=["#7a4a34","#5d4038","#4a4a52"][v];
    box(s,.05,.15,1.75,.55,2,9,col,{top:v===2?"#1d1c18":shade(col,1.1)});if(v===1){box(s,.15,.2,1.65,.5,9,11,"#2b2a26",{});}
    const g=s.g;[[.3,.55],[1.5,.55]].forEach(([x,y])=>{const[a,b]=s.p(x,y,1);px(g,a-1,b-1,3,2,"#1d1c18");});if(W)flatTop(s,.05,.15,1.75,.55,9,C.snow);}
  s.finish();propCache.set(key,s);return s;}

/* ---------- trees & small props ---------- */
const treeCache=new Map();
function treeSprite(season,kind,v){const key=season+kind+v;if(treeCache.has(key))return treeCache.get(key);
  const s=new Spr(1,1,40,false),g=s.g,[cx,cy]=s.p(.5,.5),R=rng(v*97+kind*13+7);
  if(kind===1){ // cypress / poplar
    const h=24+v*2,col=season==="winter"?"#3f5a3a":"#3f5f36";px(g,cx-1,cy-3,2,4,"#4b3a2a");
    for(let y=0;y<h;y++){const t=y/h,w=Math.max(1,Math.round(5*Math.sin(Math.PI*Math.min(1,t*1.1+.05))));px(g,cx-Math.floor(w/2),cy-3-y,w,1,y%3===0?shade(col,1.2):col);px(g,cx+Math.ceil(w/2)-1,cy-3-y,1,1,shade(col,.75));}
    if(season==="winter")for(let y=4;y<h;y+=5)px(g,cx-1,cy-3-y,2,1,C.snow);
  }else if(kind===2){ // pine
    const col="#2f4a34";px(g,cx-1,cy-4,2,5,"#4b3a2a");for(let k=0;k<4;k++){const w=13-k*3,y0=cy-5-k*6;for(let r=0;r<7;r++){const ww=Math.round(w*r/7)+1;px(g,cx-Math.floor(ww/2),y0-7+r,ww,1,r<2?shade(col,1.2):col);}
      if(season==="winter")px(g,cx-Math.floor(w/3),y0-4,Math.max(2,Math.floor(w/1.6)),1,C.snow);}
  }else{ // deciduous
    px(g,cx-1,cy-8,2,9,"#5a4030");px(g,cx,cy-8,1,9,"#3e2c20");
    if(season==="winter"){[[-4,-15,1,6],[3,-16,1,7],[-2,-18,1,4],[1,-13,3,1],[-5,-12,3,1]].forEach(([dx,dy,w,h])=>px(g,cx+dx,cy+dy,w,h,"#5a4030"));
      [[-4,-16],[3,-17],[-2,-19],[1,-14]].forEach(([dx,dy])=>px(g,cx+dx,cy+dy,2,1,C.snow));}
    else{const pal={spring:["#7fa35a","#9cbd6a","#5f8040"],summer:["#5a7a38","#6f9246","#45612c"],autumn:[pick(R,["#c0642c","#d9a43c","#b0482a"]),"#e0b04a","#8e4422"]}[season];
      const r=6+(v%2);for(let y=-r;y<=r;y++)for(let x=-r;x<=r;x++){const d=x*x/(r*r)+y*y/((r-.5)*(r-.5));if(d>1)continue;const lx=(x+y*.8)/r;let c=pal[0];if(lx<-.45)c=pal[1];else if(lx>.45||y>r*.55)c=pal[2];if(R()<.08)c=pal[R()<.5?1:2];px(g,cx+x,cy-14+y,1,1,c);}
      if(season==="spring")for(let i=0;i<10;i++)px(g,cx+Math.round((R()-.5)*11),cy-14+Math.round((R()-.5)*10),1,1,pick(R,["#f2c4d4","#ffffff","#f6d6e0"]));}
  }
  s.finish();treeCache.set(key,s);return s;}
const lampSpr=(()=>{const s=new Spr(1,1,26,false),[cx,cy]=s.p(.5,.5);px(s.g,cx,cy-18,1,18,C.lamp);px(s.g,cx-1,cy-21,3,3,C.lamp);px(s.g,cx,cy-20,1,1,"#d8c070");s.lampAt=[cx,cy-20];s.finish(false);return s;})();
function crateSpr(v){const key="crate"+v;if(treeCache.has(key))return treeCache.get(key);const s=new Spr(1,1,14,false);
  if(v===0){box(s,.2,.2,.7,.7,0,5,"#8a6a3a",{});box(s,.25,.25,.6,.6,5,9,"#7a5a2a",{});}
  else if(v===1){cylinder(s,.5,.5,.2,0,7,"#6b4a2b",null);}
  else if(v===2){box(s,.1,.3,.9,.8,0,7,"#2a3f6b",{top:"#3d5a8a"});}
  else if(v===3){const g=s.g;[[.3,.4],[.6,.45],[.45,.65],[.45,.45]].forEach(([x,y],k)=>{const[a,b]=s.p(x,y,k===3?4:0);px(g,a-3,b-4,6,4,"#c9b48a");px(g,a-3,b-4,6,1,"#e0cfa4");px(g,a+2,b-4,1,4,"#9a8660");});}
  else{cylinder(s,.5,.5,.32,0,2,"#8a6a3a","#6b4a2b");box(s,.6,.2,.9,.5,0,6,"#7a5a2a",{});}
  s.finish();treeCache.set(key,s);return s;}

/* =====================================================================
   6. TERRAIN TILES
   ===================================================================== */
const TILE_PAL={
  grass:{spring:["#7f9a4c","#91ac5a","#6c8740"],summer:["#6e8a42","#7f9b4c","#5d7838"],autumn:["#8a8644","#9e9150","#757139"],winter:["#e9ece6","#f7f8f4","#cfd6dc"]},
  field:{spring:["#8aa354","#6e8a42","#a6b864"],summer:["#c9b45a","#a99a48","#d9c870"],autumn:["#9a7a44","#7d6236","#b0904e"],winter:["#e9ece6","#cfd6dc","#f2f4ef"]},
  park:{spring:["#78a04e","#8ab85c","#689040"],summer:["#628f40","#72a04c","#527c34"],autumn:["#888a44","#9a9a4e","#70723a"],winter:["#e9ece6","#f7f8f4","#cfd6dc"]},
};
const tileCache=new Map();
function tileImg(type,season,v){const key=type+season+v;if(tileCache.has(key))return tileCache.get(key);
  const c=document.createElement("canvas");c.width=32;c.height=16;const g=c.getContext("2d"),R=rng(v*31+type.length*7+season.length);
  const W=season==="winter";
  const dots=(cols,n)=>{for(let i=0;i<n;i++){const x=Math.floor(R()*32),y=Math.floor(R()*16);if(inDiamond(x,y))px(g,x,y,1,1,pick(R,cols));}};
  if(type==="grass"||type==="park"){const p=TILE_PAL[type][season];diamondFill(g,0,0,p[0]);dots([p[1],p[2]],46);
    if(season==="spring")dots(["#f2e27a","#f2c4d4","#ffffff"],5);if(season==="autumn")dots(["#c0642c","#d9a43c"],7);}
  else if(type==="field"){const p=TILE_PAL.field[season];diamondFill(g,0,0,p[0]);for(let y=0;y<16;y++)for(let x=0;x<32;x++){if(!inDiamond(x,y))continue;if(((x>>1)+y*1)%4===0)px(g,x,y,1,1,p[1]);}dots([p[2]],12);}
  else if(type==="ring"){ // the Ring Boulevard: warm granite setts in a fan pattern with a pale kerb line
    diamondFill(g,0,0,W?"#d9d2c8":"#a5846a");
    for(let y=0;y<16;y++)for(let x=0;x<32;x++){if(!inDiamond(x,y))continue;const fan=((x>>1)+y*2)%6;if(fan===0)px(g,x,y,1,1,W?"#bfb6aa":"#8e6f58");else if(fan===3&&(x+y)%3===0)px(g,x,y,1,1,W?"#ece8e2":"#b9977a");}
    if(W)dots(["#f2f0ec","#c8beb2"],18);}
  else if(type==="yard"){diamondFill(g,0,0,W?"#d9ddd9":"#8f8878");dots([W?"#bfc6cc":"#7a7466","#a39c8c"],40);}
  else if(type==="garden"){const p=TILE_PAL.park[season];diamondFill(g,0,0,p[0]);dots([p[1],p[2]],40);if(!W)dots(season==="autumn"?["#c0642c","#d9a43c"]:["#f2c4d4","#f2e27a","#ffffff","#c0483a"],6);}
  else if(type==="road"||type==="street"){const base=type==="road"?"#857d70":"#958d7e";diamondFill(g,0,0,W?"#c8ccc8":base);
    for(let y=0;y<16;y++)for(let x=(y%2)*2;x<32;x+=4)if(inDiamond(x,y))px(g,x,y,1,1,W?"#aeb5ba":shade(base,.86));
    if(W)dots(["#e6eae6","#9aa0a4"],22);else dots([shade(base,1.12)],10);}
  else if(type==="plaza"){diamondFill(g,0,0,W?"#dfe3e0":"#c9bc9f");for(let y=0;y<16;y++)for(let x=0;x<32;x++)if(inDiamond(x,y)&&((x+2*y)%8===0||(x-2*y+64)%8===0))px(g,x,y,1,1,W?"#c5ccd2":"#b3a68b");}
  else if(type==="quay"){diamondFill(g,0,0,W?"#d9ddd9":"#a99f8a");for(let y=0;y<16;y++)for(let x=0;x<32;x++)if(inDiamond(x,y)&&((x+2*y)%12===0))px(g,x,y,1,1,W?"#bfc6cc":"#8f8674");dots([W?"#f2f4f0":"#b7ad98"],10);}
  else if(type==="sand"){diamondFill(g,0,0,W?"#e6e6dc":"#d9c99c");dots(["#c8b888","#e6d8ae"],24);}
  else if(type==="lot"){diamondFill(g,0,0,W?"#e3e7e2":"#a89c80");dots([W?"#cfd6dc":"#968a6e"],20);}
  else if(type==="water"){diamondFill(g,0,0,"#3f6d7a");dots(["#4a7a87","#386472"],30);}
  else if(type==="ice"){diamondFill(g,0,0,"#cfe0e6");dots(["#e9f2f4","#b6ccd4"],24);}
  tileCache.set(key,c);return c;}

/* =====================================================================
   7. WORLD GENERATION — the board laid out as a city
   ===================================================================== */
const tType=new Array(N*N).fill("grass"), tH=new Array(N*N).fill(0);
const I=(x,y)=>y*N+x, inb=(x,y)=>x>=0&&y>=0&&x<N&&y<N;
const TT=(x,y)=>inb(x,y)?tType[I(x,y)]:"void", TH=(x,y)=>inb(x,y)?tH[I(x,y)]:-24;
const reserved=new Uint8Array(N*N);
const setT=(x,y,t)=>{if(inb(x,y))tType[I(x,y)]=t;};
function isWaterXY(x,y){
  if(x===6||x===7)return true;                              // the River Aal, west of the city
  if((y===6||y===7)&&x>=8&&x<=22)return true;              // the Hoofd canal leaves the river...
  if((x===21||x===22)&&y>=6)return true;                    // ...and runs south through the city to the harbour
  if(y===57&&x>=24&&x<=44)return false;                     // breakwater
  if(x>=53&&x<=56&&y>=50&&y<=53)return false;               // customs pier
  if(y>=52&&x>=8)return true;                               // the harbour basin
  if(x<=5&&y>=56)return true;                               // the western strand
  if(x>=57&&y>=50)return true;                              // open sea below the cliffs
  if(x+y>=114)return true;
  return false;}
function genWorld(){
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){let t="grass";
    if(isWaterXY(x,y))t="water";
    else if(y===57)t="quay";
    else if(x<=5&&y>=50)t="sand";
    else if(y>=48&&y<=51&&x>=8)t="quay";
    else if(x>=53&&x<=56&&y>=50)t="quay";
    else if(y<=4&&x<=27)t=(hash(x>>2,y>>1,3,1)<.7)?"field":"grass";
    else if(x<=4&&y<=49)t=(hash(x>>1,y>>2,5,2)<.65)?"field":"grass";
    setT(x,y,t);
    let h=0;
    if(t==="water")h=-6;
    else{
      if(y<=4&&x<=27)h=Math.max(h,(5-y)*3);
      if(x<=4)h=Math.max(h,(5-x)*3);
      if(x>=28&&y<=10)h=Math.max(h,Math.round(Math.min(22,(11-y)*2.6)/2)*2);    // University hills (north-east)
      if(x>=54&&y<=49)h=Math.max(h,Math.round(Math.min(26,(x-53)*2.6)/2)*2);    // Crown Heights cliffs (south-east)
      if((x>=8&&x<=53&&y>=11&&y<=53)||(x>=8&&x<28&&y>=8))h=0;}
    tH[I(x,y)]=h;}
  // the Ring Boulevard (its own warm granite setts so it reads as THE route)
  SEG.forEach(g=>{const x0=Math.min(g.a[0],g.b[0])-1,x1=Math.max(g.a[0],g.b[0]),y0=Math.min(g.a[1],g.b[1])-1,y1=Math.max(g.a[1],g.b[1]);
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++){if(g.dx&&y!==g.a[1]-1&&y!==g.a[1])continue;if(g.dy&&x!==g.a[0]-1&&x!==g.a[0])continue;setT(x,y,TT(x,y)==="water"?"rbridge":"ring");tH[I(x,y)]=0;}});
  const road=(x,y,kind)=>{if(!inb(x,y))return;const t=TT(x,y);if(t==="ring"||t==="rbridge")return;setT(x,y,t==="water"?"bridge":kind);tH[I(x,y)]=0;};
  for(let y=16;y<=46;y++){road(33,y,"road");road(34,y,"road");}           // Exchange Avenue, north–south between the two jogs
  for(let x=14;x<=49;x++){road(x,31,"road");road(x,32,"road");}           // Harbour Avenue, east–west to the eastern jog
  for(let y=16;y<=42;y++){road(20,y,"street");road(23,y,"street");road(42,y,"street");}   // canal walks & Scholars' Lane
  for(let x=14;x<=45;x++)road(x,22,"street");
  for(let x=14;x<=47;x++)road(x,40,"street");
  for(let x=0;x<=11;x++)road(x,17,"street");                              // the west road over the Aal
  for(let y=0;y<=10;y++)road(15,y,"street");                              // north road over the canal
  for(let y=0;y<=12;y++)road(27,y,"street");
  for(let y=18;y<=49;y++)road(53,y,"street");                             // the Esplanade under the cliffs
  for(let x=53;x<N;x++){road(x,25,"street");road(x,40,"street");}
  for(let x=8;x<=19;x++)for(let y=8;y<=10;y++)setT(x,y,"yard");          // Foundry rail yard
  road(15,8,"street");road(15,9,"street");road(15,10,"street");
  // squares
  for(const k in PLOT){const p=PLOT[k];for(let y=p.y0;y<p.y0+3;y++)for(let x=p.x0;x<p.x0+3;x++){if(!inb(x,y))continue;setT(x,y,"lot");tH[I(x,y)]=0;}}
  for(let y=26;y<=37;y++)for(let x=28;x<=39;x++)setT(x,y,"plaza");         // the Grand Plaza
  for(let y=14;y<=18;y++)for(let x=8;x<=11;x++)setT(x,y,"plaza");          // Bourse Square
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const t=TT(x,y);if(t!=="grass"&&t!=="field"&&t!=="sand")reserved[I(x,y)]=1;}
}
genWorld();

/* static objects (drawables) */
const statics=[];
function addStatic(o){o.cx=(o.x0+o.x1)/2;o.cy=(o.y0+o.y1)/2;o.hgt=o.hgt||0;statics.push(o);return o;}
function reserve(x0,y0,w,d){for(let y=y0;y<y0+d;y++)for(let x=x0;x<x0+w;x++)if(inb(x,y))reserved[I(x,y)]=1;}
function free(x0,y0,w,d){const h0=TH(x0,y0);for(let y=y0;y<y0+d;y++)for(let x=x0;x<x0+w;x++){if(!inb(x,y)||reserved[I(x,y)]||TH(x,y)!==h0)return false;}return true;}
const LANDMARK_INFO={};
function landmark(id,x0,y0,w,d,make,info,keepTile){reserve(x0,y0,w,d);if(!keepTile)for(let y=y0;y<y0+d;y++)for(let x=x0;x<x0+w;x++)if(inb(x,y)&&TT(x,y)!=="water"&&TT(x,y)!=="plaza")setT(x,y,"lot");
  LANDMARK_INFO[id]=info;return addStatic({id,kind:"sprite",x0,y0,x1:x0+w,y1:y0+d,make,maxZ:160});}
// ---- the forty squares
const lots=[];
const WARD_RANK={};SQ.forEach(q=>{if(q.ward>=0)WARD_RANK[q.i]=SQ.filter(r=>r.ward===q.ward).indexOf(q);});
SQ.forEach(q=>{const p=PLOT[q.i],mir=p.o==="x";
  if(q.ward>=0){lots.push(addStatic({id:"sq"+q.i,kind:"lot",sq:q.i,x0:p.x0,y0:p.y0,x1:p.x0+3,y1:p.y0+3,mir,maxZ:180}));return;}
  const nm=q.name;let make;
  if(nm==="Customs House")make=env=>L_customs(env);
  else if(nm==="Debtors' Gaol")make=env=>L_gaol(env);
  else if(nm==="The Bourse")make=env=>L_bourse(env);
  else if(nm==="Court of Chancery")make=env=>L_court(env);
  else if(nm==="Gazette")make=env=>L_kiosk(env,mir,q.i);
  else if(nm==="Ministry Memo")make=env=>L_post(env,mir);
  else if(nm==="Assessor's Office")make=env=>L_assessor(env,mir);
  else if(nm==="Luxury Levy")make=env=>L_levy(env,mir);
  else if(/Tramway/.test(nm))make=env=>L_tram(env,mir,q.i);
  else if(nm==="Waterworks")make=env=>L_waterworks(env,mir);
  else if(nm==="Gas & Light Co.")make=env=>L_gas(env,mir);
  else if(nm==="Telephone Exchange")make=env=>L_phone(env,mir);
  addStatic({id:"sq"+q.i,kind:"sprite",sq:q.i,x0:p.x0,y0:p.y0,x1:p.x0+3,y1:p.y0+3,make,maxZ:120});});
// ---- civic landmarks of the old town
landmark("townhall",28,26,4,4,env=>L_townhall(env),{t:"Town Hall",s:"Seat of the City Council",p:"Thirteen councillors sit here at the close of every quarter to vote on zoning, the land tax, utility tariffs and the bills that change the map."},true);
landmark("fountain",33,31,2,2,env=>L_fountain(env),{t:"The Grand Plaza",s:"Fountain of the Founders",p:"The heart of the city. Rallies, strikes and election crowds gather here."},true);
landmark("cathedral",15,34,4,4,env=>L_cathedral(env),{t:"St. Aldric's",s:"Cathedral of Porthaven",p:"A landmark only. It is not on the board, but the bells ring for every Council sitting."});
landmark("library",43,24,3,3,env=>L_library(env),{t:"Athenaeum Library",s:"University Heights",p:"The university's domed reading room. Lots near it carry a prestige premium on their land value."});
landmark("observatory",43,3,2,2,env=>L_observatory(env),{t:"Royal Observatory",s:"On the north-east hills",p:"Above University Heights. The astronomers also time the Bourse's opening bell."},true);
[[14,16],[14,23]].forEach(([x,y],k)=>landmark("factory"+k,x,y,3,3,env=>L_factory(env,40+k),{t:k?"Harrow Ironworks":"Porthaven Foundry",s:"Foundry Quarter industry",p:"Every building raised in the city buys steel from here, so the smoke rises with the building boom."}));
[[29,34],[30,35],[29,36],[31,36],[36,27],[37,28],[38,35],[37,36],[35,36]].forEach(([x,y],k)=>{reserve(x,y,1,1);addStatic({id:"stall"+k,kind:"sprite",x0:x,y0:y,x1:x+1,y1:y+1,make:env=>L_stall(env,k+3),maxZ:30,info:"stall"});});
LANDMARK_INFO.stall={t:"Market Stalls",s:"Grand Plaza",p:"Old Market traders spill onto the plaza. Their takings rise and fall with the economic cycle."};
// statues
[[36.5,33.5,"Admiral Vos"],[10.5,16.5,"The Merchant Prince"],[31.5,30.5,"Justice"]].forEach(([x,y,n],k)=>{addStatic({id:"statue"+k,kind:"prop",pk:"statue",x0:x-.35,y0:y-.35,x1:x+.35,y1:y+.35,tx:x,ty:y,maxZ:30,info:"statue"+k});LANDMARK_INFO["statue"+k]={t:n,s:"Public statue",p:"Bronze, green with sea air. The pigeons have opinions."};});
// ---- harbour & coast
landmark("lighthouse",44,57,1,1,env=>L_lighthouse(env),{t:"Breakwater Light",s:"Porthaven Roads",p:"It guides the steamers in past the breakwater, and at night its beam sweeps the whole harbour."});
[[27,50],[37,50],[45,50],[15,50]].forEach(([x,y],k)=>landmark("crane"+k,x,y,1,2,env=>L_crane(env),{t:"Harbour Crane",s:"The Docks",p:"Cargo through the Docks drives Harbour Shipping Line's earnings."}));
[[14,48],[16,48],[18,48],[24,48],[26,48],[28,48],[30,48]].forEach(([x,y],k)=>{reserve(x,y,2,2);addStatic({id:"wh"+k,kind:"sprite",x0:x,y0:y,x1:x+2,y1:y+2,make:env=>L_warehouse(env,k),maxZ:50,info:"warehouse"});});
LANDMARK_INFO.warehouse={t:"Bonded Warehouse",s:"The Docks",p:"Goods wait here for the Customs House to clear them. Fires here are the Gazette's favourite story."};
// countryside
landmark("mill0",1,2,2,2,env=>L_windmill(env),{t:"Northgate Mill",s:"The countryside",p:"Grain for the Old Market. The sails turn in any weather."},true);
landmark("mill1",23,1,2,2,env=>L_windmill(env),{t:"Sluice Mill",s:"The countryside",p:"Grain for the Old Market. The sails turn in any weather."},true);
[[10,1],[18,2],[1,25],[1,34],[2,43]].forEach(([x,y],k)=>{if(free(x,y,2,2))landmark("barn"+k,x,y,2,2,env=>L_barn(env,k),{t:"Farmstead",s:"The countryside",p:"Outside the city's jurisdiction, at least until the Council annexes it."});});
const powerObj=landmark("power",0,10,4,4,env=>L_power(env),{t:"Municipal Power Station",s:"Built under the Power Station Act",p:"Off the board until the Council passes the Act. Then it becomes a fourth utility franchise."});
powerObj.onlyPower=true;
// rail yard wagons
[[9,8.5],[11.2,8.5],[13.4,8.5],[16.5,9.6],[18.6,9.6]].forEach(([x,y],k)=>addStatic({id:"wagon"+k,kind:"prop",pk:"wagon"+(k%3),x0:x,y0:y-.3,x1:x+1.8,y1:y+.3,tx:x,ty:y-.3,maxZ:16,info:"yard"}));
LANDMARK_INFO.yard={t:"Foundry Rail Yard",s:"Foundry Quarter",p:"Ore in, steel out. Wagon counts here are an early sign of the building cycle."};
// villas on the Crown Heights cliffs and the University hills
{const R=rng(77);for(let y=1;y<=47;y+=3)for(let x=55;x<=61;x+=3){if(R()<.8&&free(x,y,2,2)){const xx=x,yy=y;reserve(xx,yy,2,2);addStatic({id:"villa"+x+"_"+y,kind:"sprite",x0:xx,y0:yy,x1:xx+2,y1:yy+2,make:env=>L_villa(env,xx*7+yy,7),maxZ:60,info:"villa"});}}
 for(let y=1;y<=8;y+=3)for(let x=30;x<=51;x+=3){if(R()<.55&&free(x,y,2,2)){const xx=x,yy=y;reserve(xx,yy,2,2);addStatic({id:"villa"+x+"_"+y,kind:"sprite",x0:xx,y0:yy,x1:xx+2,y1:yy+2,make:env=>L_villa(env,xx*5+yy*3,5),maxZ:60,info:"villa"});}}}
LANDMARK_INFO.villa={t:"Hillside Villa",s:"Above the city",p:"Private villas. Not on the board, but their owners vote, and they complain about towers."};
// old-town housing: greedy 3x3 lots in ward style, leftovers become gardens
function nearestWardStyle(x,y){let best=0,bd=1e9;for(const o of lots){const d=(o.cx-x)**2+(o.cy-y)**2;if(d<bd){bd=d;best=SQ[o.sq].ward;}}return best;}
{const R=rng(5);const zones=[[14,16,49,45],[23,8,48,10],[8,19,11,47]];
 for(const[ax,ay,bx,by]of zones)for(let y=ay;y<=by;y++)for(let x=ax;x<=bx;x++){
  if(free(x,y,3,3)){reserve(x,y,3,3);const st=nearestWardStyle(x+1.5,y+1.5),lv=1+Math.floor(R()*2.6),seed=Math.floor(R()*1e6),mir=R()<.5;
    for(let yy=y;yy<y+3;yy++)for(let xx=x;xx<x+3;xx++)setT(xx,yy,"lot");
    addStatic({id:"house"+x+"_"+y,kind:"sprite",x0:x,y0:y,x1:x+3,y1:y+3,make:env=>L_house(env,seed,st,lv,mir),maxZ:180,info:"house"});}}
 for(let y=14;y<=47;y++)for(let x=14;x<=52;x++){if(!reserved[I(x,y)]&&TT(x,y)==="grass")setT(x,y,"garden");}}
LANDMARK_INFO.house={t:"Private Housing",s:"Not on the board",p:"Homes of ordinary Porthaveners. Their rents feed the land values of the wards around them."};
// trees, hedges and gardens
function addTree(x,y,kind,v){addStatic({id:"t"+x+"_"+y+"_"+kind,kind:"tree",x0:x-.15,y0:y-.15,x1:x+.15,y1:y+.15,tx:x,ty:y,tk:kind,tv:v,maxZ:40});}
{const R=rng(11);
  for(let y=0;y<N;y++)for(let x=0;x<N;x++){const t=TT(x,y);if(reserved[I(x,y)]&&t!=="garden")continue;if(t==="water")continue;
    let p=0;if(t==="grass")p=x>=54?.36:(y<=5||x<=5)?.18:(y<=10&&x>=28)?.4:.3;if(t==="garden")p=.5;if(t==="field")p=.015;
    if(R()<p){const kind=x>=54?(R()<.65?1:0):(y<=3||x<=3)?(R()<.5?2:0):(R()<.14?1:0);addTree(x+.3+R()*.4,y+.3+R()*.4,kind,Math.floor(R()*4));reserve(x,y,1,1);}
    else if(t==="garden"&&R()<.4){addStatic({id:"hedge"+x+"_"+y,kind:"prop",pk:R()<.5?"hedge":"flowers",x0:x+.1,y0:y+.1,x1:x+.9,y1:y+.9,tx:x+.5,ty:y+.5,maxZ:10});}}
  // avenue trees
  for(let a=17;a<=45;a+=2){[[32.85,a+.5],[35.15,a+.5]].forEach(([x,y])=>{if(y>25.5&&y<38.5)return;if(TT(Math.floor(x),Math.floor(y))!=="road"&&TT(Math.floor(x),Math.floor(y))!=="lot"&&TT(Math.floor(x),Math.floor(y))!=="garden")return;addTree(x,y,0,(a>>1)%4);});}
  for(let a=15;a<=48;a+=2){[[a+.5,30.85],[a+.5,33.15]].forEach(([x,y])=>{if(x>27.5&&x<40.5)return;if(x>20&&x<24)return;addTree(x,y,0,(a>>1)%4);});}
  for(let y=17;y<=41;y+=3){addTree(19.8,y+.5,0,y%4);addTree(23.2,y+.5,0,(y+1)%4);}
}
// street lamps, benches, post boxes and poster columns
const lampsAt=[];
for(let s=1;s<PER;s+=3.5){const[x,y]=laneAt(s,1.1);lampsAt.push([x,y]);}
for(let a=26;a<=38;a+=4){lampsAt.push([a,25.9],[a,38.1],[27.9,a],[40.1,a]);}
for(let x=24;x<=52;x+=4)lampsAt.push([x+.5,51.6]);
lampsAt.forEach(([x,y],k)=>addStatic({id:"lamp"+k,kind:"lamp",x0:x-.1,y0:y-.1,x1:x+.1,y1:y+.1,tx:x,ty:y,maxZ:26}));
[[30.5,27.2],[33.5,27.2],[36.5,37.8],[29.5,37.8],[38.6,29.5],[38.6,33.5],[20.2,30],[23.6,36],[9.4,15.5]].forEach(([x,y],k)=>addStatic({id:"bench"+k,kind:"prop",pk:"bench",x0:x-.3,y0:y-.1,x1:x+.3,y1:y+.1,tx:x,ty:y,maxZ:8}));
[[35.4,30.4],[14.4,46.4],[45.6,17.6],[12.4,30.4],[52.6,33.6],[24.4,40.6]].forEach(([x,y],k)=>addStatic({id:"pbox"+k,kind:"prop",pk:"postbox",x0:x-.1,y0:y-.1,x1:x+.1,y1:y+.1,tx:x,ty:y,maxZ:12}));
[[32.6,24.6],[35.4,39.4],[19.6,22.6],[41.6,22.6],[24.6,32.6],[41.6,39.4]].forEach(([x,y],k)=>addStatic({id:"adcol"+k,kind:"prop",pk:"adcol",x0:x-.2,y0:y-.2,x1:x+.2,y1:y+.2,tx:x,ty:y,maxZ:22}));
// quay cargo: crates, barrels, sacks, nets
{const R=rng(9);for(let x=9;x<=55;x++){if(x>=20&&x<=23)continue;for(const yb of[50.2,51.1]){if(R()<.42){const y=yb+R()*.4;if([15,27,37,45].some(c=>x===c))continue;const v=Math.floor(R()*5);
  addStatic({id:"crate"+x+"_"+yb,kind:"crate",x0:x,y0:y-.3,x1:x+.6,y1:y+.3,tx:x+.3,ty:y,v,maxZ:16});}}}}

/* =====================================================================
   8. DRAW ORDER — topological sort of the static scene (computed once)
   ===================================================================== */
function bboxOf(o){const a=P(o.x0,o.y1,o.hgt),b=P(o.x1,o.y0,o.hgt),t=P(o.x0,o.y0,o.hgt+(o.maxZ||40)),f=P(o.x1,o.y1,o.hgt);return[a[0]-4,t[1]-4,b[0]+4,f[1]+4];}
function behind(A,B){return A.x1<=B.x0+1e-6||A.y1<=B.y0+1e-6;}
function before(A,B){const ab=behind(A,B),ba=behind(B,A);if(ab&&!ba)return true;if(ba&&!ab)return false;if(!ab&&!ba)return(A.cx+A.cy)<(B.cx+B.cy);return null;}
statics.forEach(o=>{o.hgt=tH[I(Math.min(N-1,Math.floor(o.x0)),Math.min(N-1,Math.floor(o.y0)))]||0;if(o.hgt<0)o.hgt=0;o.bb=bboxOf(o);});
const order=(()=>{const n=statics.length,indeg=new Int32Array(n),adj=Array.from({length:n},()=>[]);
  const ov=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
  for(let i=0;i<n;i++)for(let j=i+1;j<n;j++){const A=statics[i],B=statics[j];if(!ov(A.bb,B.bb))continue;const r=before(A,B);if(r===true){adj[i].push(j);indeg[j]++;}else if(r===false){adj[j].push(i);indeg[i]++;}}
  const out=[],ready=[];for(let i=0;i<n;i++)if(!indeg[i])ready.push(i);const done=new Uint8Array(n);
  const key=i=>statics[i].cx+statics[i].cy;
  while(out.length<n){if(!ready.length){let b=-1;for(let i=0;i<n;i++)if(!done[i]&&(b<0||key(i)<key(b)))b=i;ready.push(b);indeg[b]=0;}
    ready.sort((a,b)=>key(b)-key(a));const i=ready.pop();if(done[i])continue;done[i]=1;out.push(statics[i]);for(const j of adj[i]){if(--indeg[j]===0&&!done[j])ready.push(j);}}
  out.forEach((o,k)=>o.ord=k);return out;})();


/* =====================================================================
   9. GAME STATE: the board's picture of the game. Filled from the engine's view by sync() (no sample data, no rules)
   ===================================================================== */
const state={q:1,year:1,season:"spring",time:"day",weather:"fair",power:false,ward:new Array(8).fill("normal"),selWard:0,
  lot:{},tokens:[],active:0,walk:null,dice:[1,1],follow:true,msg:"",view:"iso",preview:null};
lots.forEach(o=>{state.lot[o.sq]={lv:0,own:-1,build:0,mort:0};});
const SEASONS=["spring","summer","autumn","winter"];
/* moving things: the 1930s board keeps only quiet harbour life that stays on the water (steamers, sail, a tug, moored
   boats that bob) and a few gulls; chimney smoke rises from the stacks. No motor cars, carts, trams or walkers: they ran
   through buildings and cost a redraw every frame. (Pickets still stand at a struck ward's lots: that is the game's state.) */
const boats=[{x:10,y:53.3,v:.02,kind:"steamer",c:"#7a2c22"},{x:44,y:54.7,v:-.016,kind:"steamer",c:"#2a3f6b"},{x:5,y:59.6,v:.03,kind:"sail"},{x:30,y:61,v:-.025,kind:"sail"},
  {x:24,y:52.15,v:0,kind:"moored",c:"#4a4a52"},{x:31,y:52.15,v:0,kind:"moored",c:"#7a2c22"},{x:39,y:52.15,v:0,kind:"moored",c:"#2a3f6b"},{x:47,y:52.15,v:0,kind:"fish",c:"#2f4f3a"},{x:13,y:52.2,v:0,kind:"fish",c:"#7a3c4a"},
  {x:18,y:55.6,v:.035,kind:"tug",c:"#1d1c18"}];
const gulls=[];{const R=rng(8);for(let i=0;i<4;i++)gulls.push({cx:14+R()*38,cy:53+R()*5,r:1.5+R()*2.5,a:R()*6,v:.02+R()*.02,h:30+R()*30});}
let particles=[],floaters=[];
function stepMovers(f=1){
  boats.forEach(b=>{if(!b.v)return;if(b.kind==="row"){b.x+=b.v*f;if(b.x>20)b.v=-Math.abs(b.v);if(b.x<9)b.v=Math.abs(b.v);}else if(b.kind==="rowy"){b.y+=b.v*f;if(b.y>44)b.v=-Math.abs(b.v);if(b.y<16)b.v=Math.abs(b.v);}else{b.x+=b.v*f;if(b.x>66)b.x=-6;if(b.x<-6)b.x=66;}});
  gulls.forEach(gl=>gl.a+=gl.v*f);}

/* =====================================================================
   10. RENDERING — drawWorld(state) is the boundary the game client will reuse
   ===================================================================== */
let terrainCanvas=null,terrainKey="";
const DIG={0:"111101101101111",1:"010110010010111",2:"111001111100111",3:"111001111001111",4:"101101111001001",5:"111100111001111",6:"111100111101111",7:"111001001001001",8:"111101111101111",9:"111101111001111"};
function plaquePt(i){if(i%10===0)return{0:[52.7,49.7],10:[12.3,47.7],20:[12.3,14.3],30:[50.7,16.3]}[i];const p=PLOT[i];return p.o==="y"?[p.x0+1.5,p.y0+3.28]:[p.x0+3.28,p.y0+1.5];}
function buildTerrain(){
  const key=state.season+"|"+state.power;if(key===terrainKey&&terrainCanvas)return;terrainKey=key;
  const c=terrainCanvas||document.createElement("canvas");c.width=WW;c.height=WH;const g=c.getContext("2d");g.clearRect(0,0,WW,WH);terrainCanvas=c;
  const W=state.season==="winter";
  const gline=(x0,y0,x1,y1,col,z=0,th=1)=>{const[a,b]=P(x0,y0,z),[c2,d2]=P(x1,y1,z);const n=Math.max(Math.abs(c2-a),Math.abs(d2-b),1);g.fillStyle=col;for(let i=0;i<=n;i++)g.fillRect(Math.round(a+(c2-a)*i/n),Math.round(b+(d2-b)*i/n),1,th);};
  const isWet=(x,y)=>{const t=TT(x,y);return t==="water";};
  for(let d=0;d<=2*N-2;d++)for(let x=Math.max(0,d-N+1);x<=Math.min(N-1,d);x++){const y=d-x;let t=TT(x,y);const h=TH(x,y);
    if(t==="water"&&W){const near=[[1,0],[-1,0],[0,1],[0,-1]].some(([dx,dy])=>{const tt=TT(x+dx,y+dy);return tt!=="water"&&tt!=="void";});if(near||x===6||x===7||x===21||x===22||y===6||y===7)t="ice";}
    const img=t==="bridge"?"road":t==="rbridge"?"ring":t;
    const[sx,sy]=P(x,y,h);g.drawImage(tileImg(img,state.season,(x*7+y*13)%4),sx-16,sy);
    const bridge=t==="bridge"||t==="rbridge";
    const sideCol=(t==="water"||t==="ice")?null:(bridge||t==="quay"||t==="road"||t==="street"||t==="plaza"||t==="lot"||t==="ring"||t==="yard")?["#8a8170","#6e6656"]:["#8a7a5c","#6e5f46"];
    if(sideCol){const hl=TH(x,y+1),hr=TH(x+1,y);
      if(hl<h){const dd=h-hl;for(let i=0;i<16;i++){const ty=sy+8+Math.floor((i+.5)/2);g.fillStyle=i%4===0?shade(sideCol[0],.88):sideCol[0];g.fillRect(sx-16+i,ty,1,dd);for(let z=3;z<dd;z+=4){g.fillStyle=shade(sideCol[0],.9);g.fillRect(sx-16+i,ty+z,1,1);}}
        if(bridge&&isWet(x,y+1))for(let i=3;i<13;i++){const hh=Math.round(5.2*Math.sqrt(Math.max(0,1-((i-7.5)/5.5)**2)));g.fillStyle="#1f3440";g.fillRect(sx-16+i,sy+8+Math.floor((i+.5)/2)+dd-hh,1,hh);}
        if(W)for(let i=0;i<16;i++)px(g,sx-16+i,sy+8+Math.floor((i+.5)/2),1,1,C.snow);}
      if(hr<h){const dd=h-hr;for(let i=0;i<16;i++){const ty=sy+15-Math.floor((i+.5)/2);g.fillStyle=sideCol[1];g.fillRect(sx+i,ty,1,dd);for(let z=3;z<dd;z+=4){g.fillStyle=shade(sideCol[1],.9);g.fillRect(sx+i,ty+z,1,1);}}
        if(bridge&&isWet(x+1,y))for(let i=3;i<13;i++){const hh=Math.round(5.2*Math.sqrt(Math.max(0,1-((i-7.5)/5.5)**2)));g.fillStyle="#172a33";g.fillRect(sx+i,sy+15-Math.floor((i+.5)/2)+dd-hh,1,hh);}}}
    // bridge parapets on every edge that meets water
    if(bridge){const pc=W?"#e6e8e4":"#c4b89c";
      if(isWet(x,y-1))gline(x,y,x+1,y,pc,2,2);if(isWet(x-1,y))gline(x,y,x,y+1,pc,2,2);
      if(isWet(x,y+1)){gline(x,y+1,x+1,y+1,shade(pc,.8),0,3);gline(x,y+1,x+1,y+1,pc,3,1);}
      if(isWet(x+1,y)){gline(x+1,y,x+1,y+1,shade(pc,.7),0,3);gline(x+1,y,x+1,y+1,pc,3,1);}}}
  // tram rails on the inner lane of the Ring (mitred round every corner)
  const railCol=W?"#9aa0a4":"#5f5146";g.fillStyle=railCol;
  for(const off of[-.4,-.62]){for(let s=0;s<PER;s+=.03){const[x,y]=laneAt(s,off);const[a,b]=P(x,y);g.fillRect(Math.round(a),Math.round(b),1,1);}}
  // rail yard tracks with sleepers
  for(const yy of[8.4,8.7,9.5,9.8]){gline(8,yy,20,yy,W?"#9aa0a4":"#4a4540");}
  for(let x=8;x<20;x+=.25){gline(x,8.3,x,8.8,"#5a4a3a");gline(x,9.4,x,9.9,"#5a4a3a");}
  // painted direction arrows (clockwise round the board)
  const paint=W?"#8a8070":"#e8dcc0";
  for(let s=1.5;s<PER;s+=4.5){const[i]=segIdx(s),sg=SEG[i];const[x,y]=laneAt(s,.5);const dx=sg.dx,dy=sg.dy,nx=sg.nx,ny=sg.ny;
    const tip=[x+dx*.3,y+dy*.3],w1=[x-dx*.14+nx*.24,y-dy*.14+ny*.24],w2=[x-dx*.14-nx*.24,y-dy*.14-ny*.24];
    gline(tip[0],tip[1],w1[0],w1[1],paint,0,1);gline(tip[0],tip[1],w2[0],w2[1],paint,0,1);
    const t2=[tip[0]-dx*.12,tip[1]-dy*.12];gline(t2[0],t2[1],w1[0]-dx*.12,w1[1]-dy*.12,paint);gline(t2[0],t2[1],w2[0]-dx*.12,w2[1]-dy*.12,paint);}
  // kerbstones in the ward's ink along each street's frontage
  SQ.forEach(q=>{if(q.ward<0)return;const p=PLOT[q.i],col=WARDS[q.ward].c;
    const[a,b]=p.o==="y"?[[p.x0,p.y0+3],[p.x0+3,p.y0+3]]:[[p.x0+3,p.y0],[p.x0+3,p.y0+3]];
    gline(a[0],a[1],b[0],b[1],shade(col,.75),0,3);gline(a[0],a[1],b[0],b[1],col,1,1);gline(a[0],a[1],b[0],b[1],shade(col,1.35),2,1);});
  // brass plaques with the square numbers
  (BOARD_LAYER?[]:SQ).forEach(q=>{const[x,y]=plaquePt(q.i);const[cx,cy]=P(x,y);const txt=String(q.i),w=txt.length*4+3;
    g.fillStyle="#2b2a26";g.fillRect(cx-Math.floor(w/2)-1,cy-4,w+2,9);g.fillStyle=C.brass;g.fillRect(cx-Math.floor(w/2),cy-3,w,7);g.fillStyle="#e8cf8a";g.fillRect(cx-Math.floor(w/2),cy-3,w,1);
    for(let k=0;k<txt.length;k++){const dg=DIG[txt[k]];for(let r=0;r<5;r++)for(let cc=0;cc<3;cc++)if(dg[r*3+cc]==="1"){g.fillStyle="#2b2a26";g.fillRect(cx-Math.floor(w/2)+2+k*4+cc,cy-2+r,1,1);}}});
  // map edge: the cut-away sides of a surveyor's model
  for(let i=0;i<N;i++){[[i,N-1,"L"],[N-1,i,"R"]].forEach(([x,y,side])=>{const h=TH(x,y),[sx,sy]=P(x,y,h);const isW=TT(x,y)==="water";if(isW)return;const dd=h+6;
    if(side==="L")for(let k=0;k<16;k++){g.fillStyle=isW?"#2b4a55":"#6e5f46";g.fillRect(sx-16+k,sy+8+Math.floor((k+.5)/2),1,dd);g.fillStyle=isW?"#223c45":"#5a4c38";g.fillRect(sx-16+k,sy+8+Math.floor((k+.5)/2)+dd-6,1,6);}
    else for(let k=0;k<16;k++){g.fillStyle=isW?"#213b44":"#574a36";g.fillRect(sx+k,sy+15-Math.floor((k+.5)/2),1,dd);}});}
}
const spriteCache=new Map();
function envFor(o){const w=o.sq!==undefined&&SQ[o.sq].ward>=0?SQ[o.sq].ward:-1;return{season:state.season,cond:w>=0?state.ward[w]:"normal"};}
function spriteFor(o){
  if(o.kind==="lot"){const L=state.lot[o.sq],w=SQ[o.sq].ward,cond=state.ward[w];
    const key=`lot${o.sq}|${L.lv}|${L.own}|${L.build}|${state.season}|${cond}`;let s=spriteCache.get(key);
    if(!s){s=lotSprite({lv:L.lv,style:w,own:L.own,seed:o.sq*977+13,season:state.season,cond:cond==="blight"||cond==="gentry"?cond:"normal",build:L.build,mir:o.mir,v:WARD_RANK[o.sq]});spriteCache.set(key,s);}return s;}
  if(o.kind==="sprite"){const key=o.id+"|"+state.season;let s=spriteCache.get(key);if(!s){s=o.make({season:state.season});spriteCache.set(key,s);}return s;}
  if(o.kind==="tree")return treeSprite(state.season,o.tk,o.tv);
  if(o.kind==="lamp")return lampSpr;
  if(o.kind==="crate")return crateSpr(o.v);
  if(o.kind==="prop")return propSpr(o.pk,state.season);
  return null;}
function placeOf(o,s){const small=o.kind==="tree"||o.kind==="lamp"||o.kind==="crate"||(o.kind==="prop"&&!o.pk.startsWith("wagon"));const[x,y]=small?P(o.tx-.5,o.ty-.5,o.hgt):o.kind==="prop"?P(o.tx,o.ty,o.hgt):P(o.x0,o.y0,o.hgt);return[x-s.ax,y-s.ay];}

/* dynamic drawables built each frame */
function boatSpr(kind,c,dir){const key="boat"+kind+c+dir;let s=spriteCache.get(key);if(s)return s;
  if(kind==="sail"){s=new Spr(2,1,30,dir<0);const hull=[[.2,.3],[1.5,.3],[1.85,.5],[1.5,.7],[.2,.7]];
    poly(s.g,hull.map(([x,y])=>s.p(x,y,0)),"#6b4a2b");poly(s.g,hull.map(([x,y])=>s.p(x,y,3)),"#a8825a");
    const[a,b]=s.p(1,.5,3);px(s.g,a,b-22,1,22,"#3a2a1e");poly(s.g,[[a+1,b-21],[a+1,b-2],[a+13,b-3]],"#f3eedf");poly(s.g,[[a-1,b-17],[a-1,b-3],[a-8,b-3]],"#e6dcc0");}
  else if(kind==="fish"||kind==="tug"){s=new Spr(2,1,26,false);const hull=[[.15,.3],[1.4,.3],[1.85,.5],[1.4,.7],[.15,.7]];poly(s.g,hull.map(([x,y])=>s.p(x,y,-1)),"#1d1c18");for(let z=0;z<4;z++)poly(s.g,hull.map(([x,y])=>s.p(x,y,z)),z<3?c:"#b4a88c");
    if(kind==="tug"){box(s,.5,.38,1.1,.62,4,10,"#a3271f",{top:"#7a2c22"});cylinder(s,.8,.5,.1,10,16,"#2b2a26",null);const[a,b]=s.p(.8,.5,16);s.smoke.push([a,b,1]);}
    else{box(s,.3,.38,.7,.62,4,9,C.cream,{top:"#d9cfb8"});const[a,b]=s.p(1.2,.5,4);px(s.g,a,b-14,1,14,"#3a2a1e");px(s.g,a-6,b-12,6,1,"#3a2a1e");for(let i=0;i<5;i++)px(s.g,a-6+i,b-11+i,1,1,"#8a7a5a");}}
  else if(kind==="row"||kind==="rowy"){s=new Spr(1,1,10,kind==="rowy");poly(s.g,[[.15,.35],[.85,.35],[.95,.5],[.85,.65],[.15,.65]].map(([x,y])=>s.p(x,y,1)),"#8a5a3a");const[a,b]=s.p(.5,.5,2);px(s.g,a-1,b-4,2,3,"#2a3f6b");}
  else{const L=kind==="moored"?3.4:3;s=new Spr(4,1,40,dir<0);
    const hull=[[.2,.25],[L-.6,.25],[L,.5],[L-.6,.75],[.2,.75],[.1,.5]];poly(s.g,hull.map(([x,y])=>s.p(x,y,-2)),"#1d1c18");
    for(let z=-1;z<6;z++)poly(s.g,hull.map(([x,y])=>s.p(x,y,z)),z<5?(z<1?"#7a2c22":"#2b2a26"):"#b4a88c");
    box(s,1,.35,2.1,.65,6,13,C.cream,{top:"#d9cfb8"});fwin(faceL(s,1,2.1,.65),.1,8,14,2,C.glass,true);
    cylinder(s,1.75,.5,.14,13,24,c||"#7a2c22",null);cylinder(s,1.75,.5,.15,21,24,"#2b2a26","#1d1c18");const[a,b]=s.p(1.75,.5,24);s.smoke.push([a,b,1]);
    if(kind==="moored"){box(s,.35,.3,.8,.7,6,11,"#a3271f",{});box(s,2.3,.3,2.7,.7,6,10,"#2a3f6b",{});}
    const[mx,my]=s.p(.6,.5,6);px(s.g,mx,my-16,1,16,"#2b2a26");s.beacons.push([mx,my-16,"#ffd27a"]);}
  s.finish();spriteCache.set(key,s);return s;}
function personDraw(g,x,y,coat,hat,step,dress){px(g,x,y,2,2,"#d9bd98");px(g,x-1,y-1,4,1,hat);px(g,x,y-2,2,1,hat);px(g,x,y+2,2,3,coat);if(dress){px(g,x-1,y+4,4,2,coat);}else px(g,x+(step?0:1),y+5,1,1,"#2b2a26");}
function tokenDraw(g,x,y,col,hop,active){ // a magnate in a top hat
  px(g,x-3,y+1,7,2,"rgba(0,0,0,.28)");const Y=y-hop;
  px(g,x-2,Y-6,5,6,shade(col,.8));px(g,x-2,Y-6,2,6,col);px(g,x-2,Y-1,5,1,"#2b2a26");
  px(g,x-1,Y-9,3,3,"#e6c9a0");px(g,x-1,Y-8,1,1,"#2b2a26");
  px(g,x-3,Y-10,7,1,"#1d1c18");px(g,x-2,Y-15,5,5,"#1d1c18");px(g,x-2,Y-12,5,1,col);px(g,x-2,Y-15,1,5,"#3a3530");
  if(active){const b=reduced||INSTANT?0:Math.round(Math.sin(AT/180)*1.5);px(g,x-2,Y-22+b,5,1,C.brass);px(g,x-1,Y-21+b,3,1,C.brass);px(g,x,Y-20+b,1,1,C.brass);}}
function dynamics(){const D=[],now=AT;
  state.ward.forEach((st,w)=>{if(st!=="strike")return;lots.filter(o=>SQ[o.sq].ward===w).forEach(o=>{const s0=sOf(o.sq);const p=PLOT[o.sq];for(let k=0;k<5;k++){const ss=s0-1.2+k*.6+Math.sin(now/900+k)*.25;const[si]=segIdx(ss),off=-(p.o==="y"?SEG[si].ny:SEG[si].nx)*1.05;const[x,y]=laneAt(ss,off);
    D.push({x0:x-.1,x1:x+.1,y0:y-.1,y1:y+.1,cx:x,cy:y,tall:true,draw:(g)=>{const[a,b]=P(x,y);personDraw(g,a,b-7,"#4b3a34","#2b2a26",(Math.floor(now/300+k))%2);px(g,a+2,b-16,1,9,"#4b3a2a");px(g,a-1,b-19,7,5,"#efe6cf");px(g,a,b-17,5,1,"#a3271f");}});}});});
  boats.forEach((bt,bid)=>{const sp=boatSpr(bt.kind,bt.c,bt.v<0?-1:1);const x=bt.x,y=bt.y;const L=bt.kind==="sail"?2:bt.kind.startsWith("row")?1:(bt.kind==="fish"||bt.kind==="tug")?2:3.4;
    const fp=bt.kind==="rowy"?{x0:x,x1:x+1,y0:y,y1:y+1}:{x0:x,x1:x+L,y0:y,y1:y+1};
    D.push({...fp,cx:(fp.x0+fp.x1)/2,cy:(fp.y0+fp.y1)/2,draw:(g)=>{const bob=Math.round(Math.sin(now/700+x)*.6);const[a,b]=P(x,y,-6);g.drawImage(sp.img,a-sp.ax,b-sp.ay+bob);},boatSp:sp,boatXY:[x,y],bid});});
  state.tokens.forEach((t,k)=>{if(t.gone)return;let s=t.s,hop=0;if(state.walk&&state.walk.k===k){s=state.walk.cur;hop=state.walk.hop;}
    const[x,y]=laneAt(s,laneOff(k));const act=k===state.active;
    D.push({x0:x-.12,x1:x+.12,y0:y-.12,y1:y+.12,cx:x,cy:y,token:k,hop,act,draw:(g)=>{const[a,b]=P(x,y);if(landedOn(k))landMark(g,a,b,OWN[k].c);if(act)youAreHere(g,a,b,OWN[k].c,AT);tokenDraw(g,a,b-2,OWN[k].c,Math.round(hop),act&&!state.walk);}});});
  return D;}
function youAreHere(g,a,b,col,now){const pulse=reduced||INSTANT?0:Math.round((Math.sin(now/260)+1)*1.5),rx=9+pulse,ry=Math.round(rx/2);
  for(let i=0;i<48;i++){const t=i/48*Math.PI*2;const x=Math.round(a+Math.cos(t)*rx),y=Math.round(b+Math.sin(t)*ry);g.fillStyle=i%2?C.brass:col;g.fillRect(x,y,1,1);}}
function insertDynamics(D){ // place each moving thing just after the last static it must be drawn in front of
  const slots=new Map();const ov=(a,b)=>a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3];
  D.forEach(d=>{const[a]=P(d.x0,d.y1),[b]=P(d.x1,d.y0),[,t]=P(d.x0,d.y0,40),[,f]=P(d.x1,d.y1);d.bb=[a-30,t-10,b+30,f+10];let idx=-1;
    for(const o of order){if(o.onlyPower&&!state.power)continue;if(o.ord<=idx)continue;if(!ov(o.bb,d.bb))continue;const r=before(o,d);if(r===true||(r===null&&o.cx+o.cy<d.cx+d.cy))idx=o.ord;}
    if(!slots.has(idx))slots.set(idx,[]);slots.get(idx).push(d);});
  slots.forEach(arr=>arr.sort((a,b)=>(a.cx+a.cy)-(b.cx+b.cy)));return slots;}

const TINT={dusk:"rgb(236,178,156)",night:"rgb(64,78,128)"};
function drawWorld(g,view){ // view:{x,y,w,h,scale}  (world-pixel rect)
  buildTerrain();
  const now=performance.now();
  g.setTransform(1,0,0,1,0,0);g.fillStyle="#2f5560";g.fillRect(0,0,g.canvas.width,g.canvas.height);
  g.setTransform(view.scale,0,0,view.scale,-view.x*view.scale,-view.y*view.scale);g.imageSmoothingEnabled=view.scale<1;
  drawBackdrop(g,view);g.drawImage(terrainCanvas,0,0);
  const vis=(bb)=>bb[2]>view.x&&bb[0]<view.x+view.w&&bb[3]>view.y&&bb[1]<view.y+view.h;
  // water glints
  if(!reduced||true){const T=Math.floor(now/400);for(let y=Math.max(0,Math.floor(view.y/8)-60);y<N;y++)for(let x=0;x<N;x++){if(TT(x,y)!=="water")continue;if(state.season==="winter"&&(y<=8||x<=7))continue;const h2=hash(x,y,T,1);if(h2>.35)continue;const[sx,sy]=P(x,y,-6);if(sx<view.x-20||sx>view.x+view.w+20||sy<view.y-20||sy>view.y+view.h+20)continue;
      const ox=Math.floor(hash(x,y,T,2)*20)-10,oy=Math.floor(hash(x,y,T,3)*8)+4;g.fillStyle=h2<.12?"#9ec4c8":"#5e8e9a";g.fillRect(sx+ox,sy+oy,3,1);}}
  const D=dynamics().filter(d=>{const[a]=P(d.x0,d.y1),[b]=P(d.x1,d.y0),[,t]=P(d.x0,d.y0,70),[,f]=P(d.x1,d.y1);return b+40>view.x&&a-40<view.x+view.w&&f+30>view.y&&t-30<view.y+view.h;}),slots=insertDynamics(D);LASTDYN=D;
  const drawDyn=arr=>{if(arr)arr.forEach(d=>{if(vis(d.bb))d.draw(g);});};
  drawDyn(slots.get(-1));
  const visibleSprites=[];
  for(const o of order){if(o.onlyPower&&!state.power){drawDyn(slots.get(o.ord));continue;}
    if(vis(o.bb)){const s=spriteFor(o);if(s){const[x,y]=placeOf(o,s);g.drawImage(s.img,x,y);visibleSprites.push([o,s,x,y]);}}
    drawDyn(slots.get(o.ord));}
  // power lines
  if(state.power){g.fillStyle="#2b2a26";const pyl=[[3,23],[8.6,23],[14,22.5]];pyl.forEach(([x,y])=>{const[a,b]=P(x,y,TH(Math.floor(x),Math.floor(y))||0);for(let i=0;i<30;i++){const w=Math.max(1,Math.round((30-i)/6));g.fillRect(a-Math.floor(w/2),b-i,w,1);}g.fillRect(a-6,b-26,13,1);g.fillRect(a-4,b-20,9,1);});
    for(let k=0;k<pyl.length-1;k++){const[a,b]=P(pyl[k][0],pyl[k][1],30),[c2,d2]=P(pyl[k+1][0],pyl[k+1][1],30);for(const dx of[-6,6])for(let i=0;i<=40;i++){const t=i/40;g.fillRect(Math.round(a+dx+(c2-a)*t),Math.round(b+4+(d2-b)*t+Math.sin(Math.PI*t)*6),1,1);}}}
  // smoke particles (drawn before the time-of-day grade so they get tinted)
  particles.forEach(p=>{if(p.t==="smoke"||p.t==="fsmoke"){g.globalAlpha=Math.min(.75,p.life/60);g.fillStyle=p.c;g.fillRect(Math.round(p.x),Math.round(p.y),p.sz,p.sz);}});g.globalAlpha=1;
  // fire
  const fires=[];state.ward.forEach((st,w)=>{if(st!=="fire")return;let best=null;lots.forEach(o=>{if(SQ[o.sq].ward!==w)return;if(!best||state.lot[o.sq].lv>state.lot[best.sq].lv)best=o;});if(best)fires.push(best);});
  fires.forEach(o=>{const lv=state.lot[o.sq].lv,top=[10,34,56,72,130][lv];const[a,b]=P(o.x0+1.5,o.y0+1.5,top);for(let k=0;k<34;k++){const fx=a-22+Math.floor(hash(k,Math.floor(now/90),2,2)*44),fy=b+Math.floor(hash(k,Math.floor(now/90),3,3)*Math.min(top,40));g.fillStyle=hash(k,Math.floor(now/70),1,1)<.5?"#ff8a2a":"#ffd040";g.fillRect(fx,fy-2,2,3);}
    if(!reduced&&Math.random()<.6)particles.push({t:"fsmoke",x:a-14+Math.random()*28,y:b-4,vx:.25,vy:-.45,life:90,c:"#4a4440",sz:3});});
  // time-of-day grade
  const vx0=view.x,vy0=view.y;
  if(state.time!=="day"||state.weather!=="fair"){g.globalCompositeOperation="multiply";
    if(state.time!=="day"){g.fillStyle=TINT[state.time];g.fillRect(vx0,vy0,view.w,view.h);if(NIGHTMIX>0){g.globalAlpha=NIGHTMIX;g.fillStyle=TINT.night;g.fillRect(vx0,vy0,view.w,view.h);g.globalAlpha=1;}}
    if(state.weather==="rain"){g.fillStyle="rgb(200,206,214)";g.fillRect(vx0,vy0,view.w,view.h);}
    g.globalCompositeOperation="source-over";}
  // lights
  const night=state.time==="night",dusk=state.time==="dusk";
  if(night||dusk){const p=LIGHTS;
    visibleSprites.forEach(([o,s,x,y])=>{const w=o.sq!==undefined&&SQ[o.sq].ward>=0?SQ[o.sq].ward:-1;const pp=w>=0&&state.ward[w]==="blight"?.06:p;
      const id=o.ord;for(let i=0;i<s.win.length;i++){const wv=s.win[i];if(hash(id,i>>2,state.q,7)<pp){g.fillStyle=hash(id,i>>2,state.q,9)<.18?"#f6e3a0":"#f2c45a";g.fillRect(x+wv[0],y+wv[1],1,wv[2]);}}
      s.beacons.forEach(([bx,by,c])=>{if(c==="lighthouse")return;if(Math.floor(now/600)%2===0||c!=="#ff5a4a"){g.fillStyle=c;g.fillRect(x+bx-1,y+by-1,2,2);}});});
    // street lamps
    g.fillStyle="#ffd27a";order.forEach(o=>{if(o.kind!=="lamp"||!vis(o.bb))return;if(hash(o.ord,3,1,7)>LAMPS)return;const[a,b]=P(o.tx,o.ty);g.fillRect(a-1,b-21,3,3);g.globalAlpha=.13;for(let r=0;r<10;r++)g.fillRect(a-3-r,b-17+r*1.6,7+r*2,2);g.globalAlpha=1;});
    D.forEach(d=>{if(d.lights)d.lights().forEach(([a,b,c])=>{g.fillStyle=c;g.fillRect(a-1,b-1,3,2);});if(d.sp&&d.sp.win&&d.boat!==undefined||d.sp){}});
    fires.forEach(o=>{const[a,b]=P(o.x0+1.5,o.y0+1.5,20);g.globalAlpha=.22;g.fillStyle="#ff8a2a";for(let r=0;r<5;r++){g.beginPath();g.ellipse(a,b,60-r*10,30-r*5,0,0,7);g.fill();}g.globalAlpha=1;});}
  // lighthouse beam
  if(night||dusk||state.weather==="fog"){const lo=order.find(o=>o.id==="lighthouse");const s=spriteFor(lo),[x,y]=placeOf(lo,s);const bc=s.beacons[0];const lx=x+bc[0],ly=y+bc[1];const ang=now/1600;
    g.globalCompositeOperation="lighter";g.fillStyle="rgba(255,226,150,.16)";for(const off of[0,Math.PI]){const a1=ang+off-.12,a2=ang+off+.12,L=420;g.beginPath();g.moveTo(lx,ly);g.lineTo(lx+Math.cos(a1)*L,ly+Math.sin(a1)*L*.5);g.lineTo(lx+Math.cos(a2)*L,ly+Math.sin(a2)*L*.5);g.closePath();g.fill();}
    g.fillStyle="rgba(255,230,160,.9)";g.fillRect(lx-2,ly-2,5,4);g.globalCompositeOperation="source-over";}
  // weather
  particles.forEach(p=>{if(p.t==="snow"){g.fillStyle="#ffffff";g.fillRect(Math.round(p.x),Math.round(p.y),1,1);}else if(p.t==="rain"){g.fillStyle="rgba(190,205,220,.6)";g.fillRect(Math.round(p.x),Math.round(p.y),1,3);}else if(p.t==="leaf"){g.fillStyle=p.c;g.fillRect(Math.round(p.x),Math.round(p.y),1,1);}});
  if(state.weather==="fog"){g.globalAlpha=.5;g.fillStyle="#dfe4e2";for(let k=0;k<6;k++){const fx=((now/60+k*380)%(WW+600))-300,fy=820+k*40+(k%2)*60;g.beginPath();g.ellipse(fx,fy,360,46,0,0,7);g.fill();}
    g.globalAlpha=.18;g.fillRect(vx0,vy0,view.w,view.h);g.globalAlpha=1;}
  // gulls
  gulls.forEach(gl=>{const x=gl.cx+Math.cos(gl.a)*gl.r,y=gl.cy+Math.sin(gl.a)*gl.r*.6;const[a,b]=P(x,y,gl.h);const f=Math.floor(now/180+gl.r)%2;g.fillStyle=night?"#9aa0b0":"#f3eedf";g.fillRect(a-2,b+(f?0:-1),2,1);g.fillRect(a+1,b+(f?0:-1),2,1);g.fillRect(a,b,1,1);});
  // floating texts
  floaters.forEach(f=>{g.globalAlpha=Math.min(1,f.life/30);g.font="8px 'Special Elite', monospace";g.fillStyle="#2b2a26";g.fillText(f.t,f.x+1,f.y+1);g.fillStyle=f.c;g.fillText(f.t,f.x,f.y);});g.globalAlpha=1;
  g.setTransform(1,0,0,1,0,0);
  return visibleSprites;}
/* ====== END OF COPIED ENGINE ====== */
/* =====================================================================
   IN-GAME: the city is the board (INGAME_UI §1, §2, §3 shell, §6)
   ===================================================================== */
let LIGHTS=0, LAMPS=0, NIGHTMIX=0, LASTDYN=[];
const QS=new URLSearchParams(location.search), DEBUG=QS.has("debug");
const $$=(s,r=document)=>Array.from(r.querySelectorAll(s));
const esc=s=>String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const later=(fn,ms)=>setTimeout(fn,ms);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const smooth=(a,b,x)=>{const t=clamp((x-a)/(b-a),0,1);return t*t*(3-2*t);};
const easeIO=k=>k<.5?4*k*k*k:1-Math.pow(-2*k+2,3)/2;
const fl=c=>H.florins(c);                     // integer cents in, "ƒ1,234" out (display only)
const store={get(k,d){try{const v=localStorage.getItem(k);return v==null?d:JSON.parse(v);}catch(e){return d;}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}};
/* kit v2 owns calm motion (html.ll-rm, LL.calm()), the paper grain (--grain) and the stage letterbox */
const LLK=window.LL, PA=LLK.actions, LB=LLK.buttons, LST=LLK.stamps;
reduced=LLK.calm();
document.addEventListener("ll-calm",e=>{reduced=!!(e.detail&&e.detail.calm);});
/* animations off (the play setting; src/game/motion.ts sets html.ll-instant): nothing on the desk moves. The dice show
   their faces at once, a token is put down on its square (and its landing marked), the camera stays put unless what it
   must show is off the screen (then it cuts there), the cash plate is set at once. The ambient city (boats, smoke,
   flags) and the street views keep their motion. */
let INSTANT=document.documentElement.classList.contains("ll-instant");
document.addEventListener("ll-anim",e=>{INSTANT=!(e.detail&&e.detail.on);kick();});
const MS=ms=>INSTANT?0:ms;


/* ---------- 1. the game as the board sees it (filled by sync() from the engine's view; nothing here is a rule) ---------- */
let NAMES=[],SHORT=[],PCOL=[],ME=0,NSEAT=0;           // by seat index; the player's seat is ME
const SOWN={};                                       // tram lines and utilities: square -> owner index
const LOTX={};                                       // every ownable square: {own, lv, mort, build}
const G={q:1,year:1,turn:1,turns:4,phase:"boot",cash:[],grade:[],baseBp:0,portraits:[],seatIds:[],gone:[]};
/* a token resting on a corner stands just past it, on the road out, so the corner's brass disc is never covered */
const CORNER_REST={0:.62,10:-1,20:.62,30:.62};     // 10 rests on the road in, clear of lot 11's disc
const restOf=sq=>((sOf(sq)+(CORNER_REST[sq]||0))%PER+PER)%PER;
/* tokens share the lane: spread across it whatever the table size */
function laneOff(k){const n=Math.max(1,NSEAT),sp=n>1?Math.min(.28,1.2/(n-1)):0;return sp*(k-(n-1)/2);}
state.active=0; state.walk=null;

/* the board's own facts (which squares can be owned) come from the engine's board, passed in as H.board */
const KIND=H.board.map(b=>b.kind);
const isStreet=i=>KIND[i]==="street", isTram=i=>KIND[i]==="tram", isUtil=i=>KIND[i]==="utility";
const ownable=i=>isStreet(i)||isTram(i)||isUtil(i);
const ownerOf=i=>LOTX[i]?LOTX[i].own:-1;
const levelOf=i=>isStreet(i)&&LOTX[i]?LOTX[i].lv:0;
const mortOf=i=>!!(LOTX[i]&&LOTX[i].mort);
const sqName=i=>H.board[i].name;
const wardStreets=w=>SQ.filter(q=>q.ward===w).map(q=>q.i);
const holdings=p=>SQ.filter(q=>ownable(q.i)&&ownerOf(q.i)===p).map(q=>q.i);
/* rivals' cash is shown as a range on their chip (INGAME_UI §2): display only */
function cashBand(c){c=c/100;if(c<0)return"in debt";if(c<500)return"under ƒ500";if(c<1000)return"ƒ0.5–1k";const k=Math.floor(c/1000);return`ƒ${k}–${k+1}k`;}
const whoName=o=>o===ME?"You":(NAMES[o]||"The city");

/* ---------- 2. plinths: every board square stands on the same stone plinth, edged in its ward's ink ---------- */
const PH=6;
function plinthFor(i){if(SQ[i].ward>=0){const c=WARDS[SQ[i].ward].c;return{h:PH,ink:shade(c,1.08),top:"#d8ceb2",edge:mix(c,"#f6ecd2",.5),cap:mix(c,"#ffffff",.3)};}
  return{h:PH,ink:"#857860",top:"#d4c9ad",edge:"#d8b862",cap:"#b3a47c"};}
function plinthInit(s,fx,fy,PL){s.plinth=PL;s.pfx=fx;s.pfy=fy;const ox=s.ox,oy=s.oy,h=PL.h,g=s.g;
  const p0=(x,y,z=0)=>[ox+(x-y)*16,oy+(x+y)*8-z];const litL=!s.mir;
  poly(g,[p0(0,fy,0),p0(fx,fy,0),p0(fx,fy,h),p0(0,fy,h)],litL?PL.ink:shade(PL.ink,.74));
  poly(g,[p0(fx,fy,0),p0(fx,0,0),p0(fx,0,h),p0(fx,fy,h)],litL?shade(PL.ink,.74):PL.ink);
  poly(g,[p0(0,0,h),p0(fx,0,h),p0(fx,fy,h),p0(0,fy,h)],PL.top);
  fline(faceL(s,0,fx,fy),h-1,PL.cap);fline(faceR(s,0,fy,fx),h-1,shade(PL.cap,.86));
  s.p=function(x,y,z=0){return[this.ox+(x-y)*16,this.oy+(x+y)*8-z-h];};}
function plinthEdge(s){const PL=s.plinth;fline(faceL(s,0,s.pfx,s.pfy),0,PL.edge);fline(faceR(s,0,s.pfy,s.pfx),0,shade(PL.edge,.88));}
function spr(o){if(o.sq===undefined)return spriteFor(o);PLINTH_NEXT=plinthFor(o.sq);try{return spriteFor(o);}finally{PLINTH_NEXT=null;}}

/* ---------- 3. static city layers, cached offscreen: vivid, and the quiet "board emphasis" version ---------- */
const PAD=200, LW=WW+PAD*2, LH=WH+PAD*2;
const mk=(w,h)=>{const c=document.createElement("canvas");c.width=w;c.height=h;return c;};
const SAT=.5, HZ=[236,233,222], HA=.36;
/* the old town inside the Ring is quieter still at the default zoom, so the forty squares read first */
const SAT_IN=.34, HA_IN=.5, CON_IN=.8;
function muteData(d,deep){const sa=deep?SAT_IN:SAT,ha=deep?HA_IN:HA,co=deep?CON_IN:1;
  for(let i=0;i<d.length;i+=4){if(!d[i+3])continue;let r=d[i],g=d[i+1],b=d[i+2];const l=.3*r+.59*g+.11*b,lm=128+(l-128)*co;
  r=lm+(r-l)*sa;g=lm+(g-l)*sa;b=lm+(b-l)*sa;d[i]=r+(HZ[0]-r)*ha;d[i+1]=g+(HZ[1]-g)*ha;d[i+2]=b+(HZ[2]-b)*ha;}}
const muteMap=new Map(),muteMapIn=new Map();
function muted(src,deep){const M=deep?muteMapIn:muteMap;let m=M.get(src);if(m)return m;m=mk(src.width,src.height);const g=m.getContext("2d",{willReadFrequently:true});g.drawImage(src,0,0);
  const im=g.getImageData(0,0,m.width,m.height);muteData(im.data,deep);g.putImageData(im,0,0);M.set(src,m);return m;}
const INNER_KEEP=/^(townhall|fountain|cathedral|library|statue)/;
function isInner(o){return o.sq===undefined&&!INNER_KEEP.test(o.id||"")&&o.cx>14.2&&o.cx<50.8&&o.cy>16.2&&o.cy<46.8;}
/* sea beyond the survey edge and countryside beyond it (from title.html) */
function drawBackdrop(g,v){
  const inv=(wx,wy)=>{const a=(wx-OX)/16,b=(wy-TOP)/8;return[(a+b)/2,(b-a)/2];};
  const cs=[inv(v.x,v.y),inv(v.x+v.w,v.y),inv(v.x,v.y+v.h+40),inv(v.x+v.w,v.y+v.h+40)];
  const x0=Math.floor(Math.min(...cs.map(c=>c[0])))-2,x1=Math.ceil(Math.max(...cs.map(c=>c[0])))+2,y0=Math.floor(Math.min(...cs.map(c=>c[1])))-2,y1=Math.ceil(Math.max(...cs.map(c=>c[1])))+2;
  const vis=(sx,sy)=>sx>v.x-40&&sx<v.x+v.w+40&&sy>v.y-60&&sy<v.y+v.h+40;
  for(let d=x0+y0;d<=x1+y1;d++)for(let x=x0;x<=x1;x++){const y=d-x;if(y<y0||y>y1)continue;if(x>=0&&y>=0&&x<N&&y<N)continue;
    if(x>=N||y>=N){const[sx,sy]=P(x,y,-6);if(!vis(sx,sy))continue;g.drawImage(tileImg("water",state.season,((x*7+y*13)%4+4)%4),sx-16,sy);continue;}
    const ex=Math.max(0,Math.min(N-1,x)),ey=Math.max(0,Math.min(N-1,y));let t=TT(ex,ey);const h=t==="water"?-6:TH(ex,ey);
    if(!["water","grass","field","street","road","sand"].includes(t))t="grass";if(t==="grass"&&hash(x,y,5,5)<.45)t="field";
    const[sx,sy]=P(x,y,h);if(!vis(sx,sy))continue;
    if(h>0){g.fillStyle="#6e5f46";g.fillRect(sx-16,sy+8,32,h+6);}
    g.drawImage(tileImg(t,state.season,((x*5+y*11)%4+4)%4),sx-16,sy);}}
/* the Ring as a raised boulevard band: granite setts, tram rails, painted arrows, a pale kerb and a drop shadow */
function buildRing(){const c=mk(WW,WH),g=c.getContext("2d");const isR=(x,y)=>{const t=TT(x,y);return t==="ring"||t==="rbridge";};
  const cells=[];for(let d=0;d<=2*N-2;d++)for(let x=Math.max(0,d-N+1);x<=Math.min(N-1,d);x++){const y=d-x;if(isR(x,y))cells.push([x,y]);}
  cells.forEach(([x,y])=>{const[sx,sy]=P(x,y,0);g.drawImage(tileImg("ring",state.season,(x*7+y*13)%4),sx-16,sy);});
  const line=(x0,y0,x1,y1,col,dy=0,th=1)=>{const[a,b]=P(x0,y0),[c2,d2]=P(x1,y1);const n=Math.max(Math.abs(c2-a),Math.abs(d2-b),1);g.fillStyle=col;for(let i=0;i<=n;i++)g.fillRect(Math.round(a+(c2-a)*i/n),Math.round(b+(d2-b)*i/n)+dy,1,th);};
  g.fillStyle="#5f5146";for(const off of[-.4,-.62]){for(let s=0;s<PER;s+=.03){const[x,y]=laneAt(s,off);const[a,b]=P(x,y);g.fillRect(Math.round(a),Math.round(b),1,1);}}
  const paint="#eadfc4";
  for(let s=1.5;s<PER;s+=4.5){const[i]=segIdx(s),sg=SEG[i];const[x,y]=laneAt(s,.5);const dx=sg.dx,dy=sg.dy,nx=sg.nx,ny=sg.ny;
    const tip=[x+dx*.3,y+dy*.3],w1=[x-dx*.14+nx*.24,y-dy*.14+ny*.24],w2=[x-dx*.14-nx*.24,y-dy*.14-ny*.24];
    line(tip[0],tip[1],w1[0],w1[1],paint);line(tip[0],tip[1],w2[0],w2[1],paint);}
  cells.forEach(([x,y])=>{
    if(!isR(x,y-1))line(x,y,x+1,y,"#ecdcbc");
    if(!isR(x-1,y))line(x,y,x,y+1,"#ecdcbc");
    if(!isR(x+1,y)){line(x+1,y,x+1,y+1,"#e6d4b0");line(x+1,y,x+1,y+1,"#4e3c2e",1,2);}
    if(!isR(x,y+1)){line(x,y+1,x+1,y+1,"#e6d4b0");line(x,y+1,x+1,y+1,"#4e3c2e",1,2);}});
  return c;}
let groundV,groundM,ringL,layerV,layerM;const boardO=[];let emitters=[];
function buildGround(){buildTerrain();LAYV++;
  groundV=mk(LW,LH);const g=groundV.getContext("2d");g.fillStyle="#2f5560";g.fillRect(0,0,LW,LH);
  g.setTransform(1,0,0,1,PAD,PAD);drawBackdrop(g,{x:-PAD,y:-PAD,w:LW,h:LH});g.drawImage(terrainCanvas,0,0);g.setTransform(1,0,0,1,0,0);
  groundM=mk(LW,LH);const gm=groundM.getContext("2d",{willReadFrequently:true});gm.drawImage(groundV,0,0);const im=gm.getImageData(0,0,LW,LH);muteData(im.data);gm.putImageData(im,0,0);
  ringL=buildRing();}
function place(o){const s=spr(o);if(!s)return null;const[x,y]=placeOf(o,s);o.sp=s;o.rx=x;o.ry=y;o.rw=s.iw;o.rh=s.ih;return s;}
function paintLayer(layer,mute,rect){const g=layer.getContext("2d");g.save();g.setTransform(1,0,0,1,PAD,PAD);
  if(rect){g.beginPath();g.rect(rect[0],rect[1],rect[2],rect[3]);g.clip();}
  g.drawImage(mute?groundM:groundV,-PAD,-PAD);g.drawImage(ringL,0,0);
  for(const o of order){if(o.onlyPower&&!state.power)continue;const s=o.sp;if(!s)continue;
    if(rect&&(o.rx>rect[0]+rect[2]||o.rx+o.rw<rect[0]||o.ry>rect[1]+rect[3]||o.ry+o.rh<rect[1]))continue;
    g.drawImage(mute&&o.sq===undefined?muted(s.img,o.inner):s.img,o.rx,o.ry);}
  g.restore();}
/* chimney smoke, kept sparse: every works stack (k 1), one house chimney in five (k 0) */
function buildEmitters(){emitters=[];order.forEach(o=>{if(!o.sp||(o.onlyPower&&!state.power))return;o.sp.smoke.forEach(([sx,sy,k])=>{const x=o.rx+sx,y=o.ry+sy;if(k===0&&hash(x|0,y|0,7,3)>.2)return;emitters.push([x,y,k]);});});}
const CELL=64;let grid=new Map();
function buildGrid(){grid=new Map();order.forEach(o=>{if(!o.sp||(o.onlyPower&&!state.power))return;
  for(let gy=Math.floor(o.ry/CELL);gy<=Math.floor((o.ry+o.rh)/CELL);gy++)for(let gx=Math.floor(o.rx/CELL);gx<=Math.floor((o.rx+o.rw)/CELL);gx++){const k=gx*4096+gy;let a=grid.get(k);if(!a){a=[];grid.set(k,a);}a.push(o);}});}
function staticsIn(r){const set=new Set();for(let gy=Math.floor(r[1]/CELL);gy<=Math.floor((r[1]+r[3])/CELL);gy++)for(let gx=Math.floor(r[0]/CELL);gx<=Math.floor((r[0]+r[2])/CELL);gx++){const a=grid.get(gx*4096+gy);if(a)for(const o of a)set.add(o);}
  const out=[];for(const o of set){if(o.rx>r[0]+r[2]||o.rx+o.rw<r[0]||o.ry>r[1]+r[3]||o.ry+o.rh<r[1])continue;out.push(o);}return out.sort((a,b)=>a.ord-b.ord);}
function buildStatic(){
  order.forEach(o=>{o.inner=isInner(o);if(o.onlyPower&&!state.power)return;place(o);if(o.sq!==undefined)boardO[o.sq]=o;});
  layerV=mk(LW,LH);layerM=mk(LW,LH);paintLayer(layerV,false);paintLayer(layerM,true);buildGrid();buildEmitters();LAYV++;}
/* a deed changed hands or was built: repaint only that corner of both cached layers */
function refreshSquare(i){const o=boardO[i];if(!o)return;o.topY=null;const r0=[o.rx,o.ry,o.rw,o.rh];place(o);
  const x0=Math.min(r0[0],o.rx),y0=Math.min(r0[1],o.ry),x1=Math.max(r0[0]+r0[2],o.rx+o.rw),y1=Math.max(r0[1]+r0[3],o.ry+o.rh);
  const rect=[x0-2,y0-2,x1-x0+4,y1-y0+4];paintLayer(layerV,false,rect);paintLayer(layerM,true,rect);buildGrid();buildEmitters();LAYV++;}

/* ---------- 4. the stage and the camera ---------- */
const stageEl=$("#stage");let stageK=1,DS=1;
const wcv=$("#worldCv"),dg=wcv.getContext("2d");const buf=wcv,bg=dg;   // the pixel buffer is the world canvas itself (section 5)
let INSPECT=false;
function fit(){if(INSPECT)return;const W=innerWidth,H=innerHeight,s=Math.min(W/1920,H/1080);stageK=s;stageEl.style.transform=`translate(${Math.round((W-1920*s)/2)}px,${Math.round((H-1080*s)/2)}px) scale(${s})`;
  /* device pixels per stage pixel: the stage's on-screen size at a pixel ratio of at most 2 (the buffer is sized from it) */
  DS=Math.min(4096/1920,s*Math.min(2,window.devicePixelRatio||1));}
addEventListener("resize",()=>{fit();kick();});fit();
const cam={cx:WW/2,cy:WH/2,z:1};let camTw=null,FOLLOW=null;const FIT={cx:0,cy:0,z:1};let EMPH=1;
const BOARD_RECT={x:396,y:34,w:1410,h:836};
function computeFit(){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;
  boardO.forEach(o=>{if(!o)return;const s=o.sp;let top=0;const a=s.alpha||(s.hit(0,0),s.alpha);
    outer:for(let y=0;y<s.ih;y++)for(let x=0;x<s.iw;x+=2)if(a[(y*s.iw+x)*4+3]>40){top=y;break outer;}
    x0=Math.min(x0,o.rx);x1=Math.max(x1,o.rx+o.rw);y0=Math.min(y0,o.ry+top);y1=Math.max(y1,o.ry+o.rh);});
  y1+=14;const R=BOARD_RECT,z=Math.min(R.w/(x1-x0),R.h/(y1-y0));FIT.z=z;FIT.cx=(x0+x1)/2-(R.x+R.w/2-960)/z;FIT.cy=(y0+y1)/2-(R.y+R.h/2-540)/z;}
const Z_MAX=4.2;
function clampCam(c=cam){const vw=1920/c.z,vh=1080/c.z;const mx0=-PAD+vw/2,mx1=WW+PAD-vw/2,my0=-PAD+vh/2,my1=WH+PAD-vh/2;
  c.cx=mx0>mx1?WW/2:clamp(c.cx,mx0,mx1);c.cy=my0>my1?WH/2:clamp(c.cy,my0,my1);return c;}
function camTo(cx,cy,z,ms=900,keep){z=clamp(z,FIT.z,Z_MAX);const b=clampCam({cx,cy,z});if(reduced||!ms||(INSTANT&&!keep)){Object.assign(cam,b);camTw=null;kick();return;}camTw={a:{...cam},b,t0:performance.now(),ms};kick();}
function camHome(ms=1000){FOLLOW=null;camTo(FIT.cx,FIT.cy,FIT.z,ms);}
function updateCam(now,dt){
  if(camTw){const k=clamp((now-camTw.t0)/camTw.ms,0,1),e=easeIO(k);const a=camTw.a,b=camTw.b;cam.z=a.z*Math.pow(b.z/a.z,e);cam.cx=lerp(a.cx,b.cx,e);cam.cy=lerp(a.cy,b.cy,e);if(k>=1)camTw=null;}
  else if(FOLLOW){const[tx,ty]=FOLLOW();const f=1-Math.exp(-dt/260);const t=clampCam({cx:tx,cy:ty,z:cam.z});cam.cx+=(t.cx-cam.cx)*f;cam.cy+=(t.cy-cam.cy)*f;}
  EMPH=1-smooth(FIT.z*1.18,FIT.z*1.95,cam.z);}
const view=()=>{const vw=1920/cam.z,vh=1080/cam.z;return{x:cam.cx-vw/2,y:cam.cy-vh/2,w:vw,h:vh};};
const w2s=(wx,wy)=>{const v=view();return[(wx-v.x)*cam.z,(wy-v.y)*cam.z];};
const s2w=(sx,sy)=>{const v=view();return[v.x+sx/cam.z,v.y+sy/cam.z];};
function sqWorld(i,z=24){const p=PLOT[i];return P(p.x0+1.5,p.y0+1.5,z);}
function tokenWorld(k){const t=state.tokens[k];const s=state.walk&&state.walk.k===k?state.walk.cur:t.s;const[x,y]=laneAt(s,laneOff(k));return P(x,y,10);}

/* ---------- 5. rendering: the pixel city into an integer-scaled buffer, then the board layer in crisp vector ----------
   The buffer IS the world canvas: it is drawn at k device pixels per world pixel (k an integer, never more pixels than the
   display shows) and the compositor scales it onto the stage (CSS transform), so no frame pays for a full-screen resample.
   The whole picture is drawn only when something static changes (the camera, a deed, the hover, a season: see
   staticSig). Everything else is repainted in place, only in the small rectangles where it was and is: the tokens (a walk,
   whose turn it is), a flag going up, and on an ambient tick the living city (a boat, smoke, a gull, a flag in the wind,
   the glints on the water, the "you are here" ring). Each rectangle is repainted whole from the cached layers up, so the
   result is the picture a full redraw would give. The ambient city does not move while the window is not focused. */
let hoverSq=-1, focusSq=-1, flagRise={}, lastFrame=performance.now();
let LAYV=0, glT=0;                                   // the cached layers' version; the water glints' clock
/* the ambient clock: the time the living city (waves of the flags, bobbing boats, the gulls' wings, the "you are here" ring)
   is drawn at. It runs only while the ambient city does, so a redraw for something else never moves them */
let AT=performance.now();
function inFront(o,d){const r=before(o,d);if(r===true)return false;if(r===false)return true;return!(o.cx+o.cy<d.cx+d.cy);}
function drawStatic(o,e){const img=o.sp.img;if(o.sq!==undefined||e<=0){bg.drawImage(img,o.rx,o.ry);return;}const m=muted(img,o.inner);if(e>=1){bg.drawImage(m,o.rx,o.ry);return;}
  bg.drawImage(img,o.rx,o.ry);bg.globalAlpha=e;bg.drawImage(m,o.rx,o.ry);bg.globalAlpha=1;}
function dynRect(d){const H=d.boatSp?44:d.tall?26:(d.x1-d.x0>1||d.y1-d.y0>1)?26:16;const[a]=P(d.x0,d.y1),[b]=P(d.x1,d.y0),[,t]=P(d.x0,d.y0,H),[,f]=P(d.x1,d.y1);return[a-3,t-3,b-a+6,f-t+6];}
function emitP(v,f){if(reduced||!f)return;
  if(particles.length<140){const rate=EMPH>.5?.55:1;
    for(const[x,y,k]of emitters){if(x<v.x-30||x>v.x+v.w+30||y<v.y-60||y>v.y+v.h+20)continue;if((k===1&&Math.random()<.22*f*rate)||(k===0&&Math.random()<.02*f*rate))particles.push({t:"smoke",x:x-1,y:y-2,vx:.12+Math.random()*.1,vy:-.28-Math.random()*.15,life:110,c:k?"#8a8480":"#cbc6ba",sz:k?3:2});}
    LASTDYN.forEach(d=>{const sp=d.boatSp;if(!sp||!sp.smoke.length)return;const[bx,by]=d.boatXY;const[a,b]=P(bx,by,-6);sp.smoke.forEach(([sx,sy])=>{if(Math.random()<.25*f)particles.push({t:"smoke",x:a-sp.ax+sx-1,y:b-sp.ay+sy-2,vx:-.06+Math.random()*.14,vy:-.32-Math.random()*.15,life:120,c:"#6f6a66",sz:3});});});
    emitEventSmoke(f);}
  particles=particles.filter(p=>{p.x+=p.vx*f;p.y+=p.vy*f;const before=p.life;p.life-=f;if(p.t==="smoke"){p.vx*=Math.pow(1.01,f);if(Math.floor(before/20)!==Math.floor(p.life/20)&&p.sz<5)p.sz++;}
    return p.life>0&&p.y<v.y+v.h+40&&p.x>v.x-80&&p.x<v.x+v.w+80&&p.y>v.y-120;});}
/* the water tiles, once: the glints are a hash of the tile and the glint clock */
const WATER=[];for(let y=0;y<N;y++)for(let x=0;x<N;x++)if(TT(x,y)==="water"){const[gx,gy]=P(x,y,-6);WATER.push([x,y,gx,gy]);}
function glintsFor(T,v){const out=[];for(const[x,y,gx,gy]of WATER){const h2=hash(x,y,T,1);if(h2>.35)continue;if(gx<v.x-20||gx>v.x+v.w+20||gy<v.y-20||gy>v.y+v.h+20)continue;
  out.push([gx+Math.floor(hash(x,y,T,2)*20)-10,gy+Math.floor(hash(x,y,T,3)*8)+4,h2<.12?"#9ec4c8":"#5e8e9a"]);}return out;}
/* the frame: where the buffer sits in the world and what lives on it */
const FR={k:0,ox:0,oy:0,bw:0,bh:0,v:null,tf:1,sig:"",prev:[],glT:-1,glints:[],live:[],toks:[],flagBoxes:[],glowBoxes:[],css:""};
/* everything a full redraw depends on, apart from the ambient things a tick repaints */
function staticSig(now){let s=cam.cx.toFixed(2)+","+cam.cy.toFixed(2)+","+cam.z.toFixed(4)+"|"+DS+"|"+LAYV+"|"+hoverSq+"|"+focusSq+"|"+(reduced?1:0)+"|"+state.ward.join()+"|"+PCOL.join()+"|"+state.tokens.length+"|";
  for(let i=0;i<40;i++)s+=ownable(i)?ownerOf(i)+"."+levelOf(i)+(mortOf(i)?"m":"")+";":";";
  return s;}
/* where the tokens stand and whose turn it is: these are repainted in place, not by a full redraw */
function tokSig(){let s=state.active+"|"+(LANDED&&performance.now()<LANDED.until?"L"+LANDED.k:"")+"|";for(const t of state.tokens)s+=t.s.toFixed(3)+(t.gone?"g":"")+",";if(state.walk)s+="w"+state.walk.cur.toFixed(3)+":"+state.walk.hop.toFixed(2);return s;}
function prepare(){const D=dynamics(),live=[],toks=[],v=FR.v;LASTDYN=D;
  for(const d of D){if(d.token!==undefined){toks.push(d);continue;}const r=dynRect(d);if(!(r[0]+r[2]>v.x&&r[0]<v.x+v.w&&r[1]+r[3]>v.y&&r[1]<v.y+v.h))continue;d.r=r;live.push(d);}
  live.sort((a,b)=>(a.cx+a.cy)-(b.cx+b.cy));toks.sort((a,b)=>(a.cx+a.cy)-(b.cx+b.cy));FR.live=live;FR.toks=toks;}
function tokRect(d){const[a,b]=P(d.cx,d.cy),t=FR.tf;return[a-18*t,b-34*t,36*t,44*t];}
/* the camera is under way (a flight, a drag, following a token); a canvas left bigger than the view once it rests is refitted */
const camMoving=()=>!!(camTw||(drag&&drag.moved)||FOLLOW);
const oversized=()=>!camMoving()&&(wcv.width>FR.bw+8||wcv.height>FR.bh+8);
/* paint the picture, or only the buffer rectangle R (buffer pixels) of it */
function paintStack(now,R){const g=bg,k=FR.k,ox=FR.ox,oy=FR.oy,z=cam.z,e=EMPH,v=FR.v;
  const W=R?[ox+R[0]/k,oy+R[1]/k,R[2]/k,R[3]/k]:[v.x-2,v.y-2,v.w+4,v.h+4];
  const hit=r=>r[0]<W[0]+W[2]&&r[0]+r[2]>W[0]&&r[1]<W[1]+W[3]&&r[1]+r[3]>W[1];
  g.setTransform(1,0,0,1,0,0);g.imageSmoothingEnabled=false;g.globalAlpha=1;
  if(R){g.save();g.beginPath();g.rect(R[0],R[1],R[2],R[3]);g.clip();}
  g.fillStyle="#2f5560";if(R)g.fillRect(R[0],R[1],R[2],R[3]);else g.fillRect(0,0,FR.bw,FR.bh);
  /* the cached layers: the whole buffer, or only R's part of them (R is snapped to whole world pixels, so the part is
     sampled exactly as the whole would be) */
  const B=R||[0,0,FR.bw,FR.bh],sx=ox+PAD+B[0]/k,sy=oy+PAD+B[1]/k,sw=B[2]/k,sh=B[3]/k;
  if(e<1)g.drawImage(layerV,sx,sy,sw,sh,B[0],B[1],B[2],B[3]);
  if(e>0){g.globalAlpha=e<1?e:1;g.drawImage(layerM,sx,sy,sw,sh,B[0],B[1],B[2],B[3]);g.globalAlpha=1;}
  g.setTransform(k,0,0,k,-ox*k,-oy*k);
  // water glints
  for(const[gx,gy,c]of FR.glints){if(R&&(gx+3<W[0]||gx>W[0]+W[2]||gy+1<W[1]||gy>W[1]+W[3]))continue;g.fillStyle=c;g.fillRect(gx,gy,3,1);}
  // the living city, drawn over the cache with occlusion repaired against the statics in front
  for(const d of FR.live){if(R&&!hit(d.r))continue;d.draw(g);const list=staticsIn(d.r);let clip=false;
    for(const o of list){if(!inFront(o,d))continue;if(!clip){g.save();g.beginPath();g.rect(d.r[0],d.r[1],d.r[2],d.r[3]);g.clip();clip=true;}drawStatic(o,e);}
    if(clip)g.restore();}
  for(const p of particles){if(R&&(p.x+6<W[0]||p.x>W[0]+W[2]||p.y+6<W[1]||p.y>W[1]+W[3]))continue;
    if(p.t==="smoke"){g.globalAlpha=Math.min(.7,p.life/60);g.fillStyle=p.c;g.fillRect(Math.round(p.x),Math.round(p.y),p.sz,p.sz);}else if(p.t==="ember"){g.globalAlpha=Math.min(1,p.life/14);g.fillStyle=p.c;g.fillRect(Math.round(p.x),Math.round(p.y),1,1);}}g.globalAlpha=1;
  for(const gl of gulls){const x=gl.cx+Math.cos(gl.a)*gl.r,y=gl.cy+Math.sin(gl.a)*gl.r*.6;const[a,b]=P(x,y,gl.h);if(R&&!hit([a-3,b-2,7,4]))continue;const f=Math.floor(AT/180+gl.r)%2;g.fillStyle="#f3eedf";g.fillRect(a-2,b+(f?0:-1),2,1);g.fillRect(a+1,b+(f?0:-1),2,1);g.fillRect(a,b,1,1);}
  // the board's pieces (discs, flags, pips) and the tokens: always on top of the city
  const BR=R||[0,0,FR.bw,FR.bh];
  g.setTransform(1,0,0,1,0,0);g.imageSmoothingEnabled=true;drawPieces(g,(wx,wy)=>[(wx-ox)*k,(wy-oy)*k],k/z,now,R?BR:null,R?null:FR.flagBoxes);
  g.setTransform(k,0,0,k,-ox*k,-oy*k);g.imageSmoothingEnabled=false;
  const tf=FR.tf;
  for(const d of FR.toks){if(R&&!hit(tokRect(d)))continue;const[a,b2]=P(d.cx,d.cy);g.save();g.translate(a,b2);g.scale(tf,tf);g.translate(-a,-b2);d.draw(g);g.restore();}
  g.setTransform(1,0,0,1,0,0);
  drawBoardLayer(g,(wx,wy)=>[(wx-ox)*k,(wy-oy)*k],k/z,now,R?BR:null,R?null:FR.glowBoxes);
  if(R)g.restore();}
/* the things a tick repaints, each with an identity, a key that changes only when its drawn pixels do, and its buffer
   rectangle: an item is repainted (where it was and where it is) only when its key changed */
let PID=0;
function animItems(now){const out=[],k=FR.k,ox=FR.ox,oy=FR.oy;const wb=r=>[(r[0]-ox)*k-2,(r[1]-oy)*k-2,r[2]*k+4,r[3]*k+4];
  for(const d of FR.live){if(d.boatSp){const[a,b]=P(d.boatXY[0],d.boatXY[1],-6),bob=Math.round(Math.sin(AT/700+d.boatXY[0])*.6);out.push(["b"+d.bid,Math.round(a*k)+","+Math.round((b+bob)*k),wb(d.r)]);}
    else out.push(["d"+out.length,AT,wb(d.r)]);}
  for(const p of particles){if(!p.id)p.id=++PID;const a=p.t==="smoke"?Math.min(.7,p.life/60):Math.min(1,p.life/14);out.push([p.id,Math.round(p.x)+","+Math.round(p.y)+","+p.sz+","+Math.round(a*20),wb([p.x-1,p.y-1,(p.sz||1)+2,(p.sz||1)+2])]);}
  gulls.forEach((gl,n)=>{const[a,b]=P(gl.cx+Math.cos(gl.a)*gl.r,gl.cy+Math.sin(gl.a)*gl.r*.6,gl.h);out.push(["g"+n,Math.round(a)+","+Math.round(b)+","+Math.floor(AT/180+gl.r)%2,wb([a-3,b-2,7,4])]);});
  for(const f of FR.flagBoxes){const r0=flagRise[f.i],rise=r0?clamp((now-r0)/650,0,1):1;out.push(["f"+f.i,(reduced?0:Math.round(Math.sin(AT/520+f.X*.013)*1.3*f.s*2))+","+rise.toFixed(3),f.r]);}
  for(const d of FR.toks){const[a,b]=P(d.cx,d.cy),ring=d.act&&!reduced&&!INSTANT;
    out.push(["t"+d.token,Math.round(a*k)+","+Math.round(b*k)+","+Math.round(d.hop)+","+(d.act?1:0)+(landedOn(d.token)?"L":"")+(state.walk?"w":"")+(ring?","+Math.round((Math.sin(AT/260)+1)*1.5)+","+(state.walk?0:Math.round(Math.sin(AT/180)*1.5)):""),wb(tokRect(d))]);}
  if(focusSq>=0)for(const r of FR.glowBoxes)out.push(["h"+r[0],INSTANT?40:Math.round((.75+.25*Math.sin(AT/320))*40),r]);
  return out;}
/* the changed rectangles, snapped to 32-pixel cells and merged into a few larger ones */
const CB=48;let dcell=new Uint8Array(0);
function dirtyRects(rects){const cw=Math.ceil(FR.bw/CB),ch=Math.ceil(FR.bh/CB),n=cw*ch;if(dcell.length<n)dcell=new Uint8Array(n);else dcell.fill(0,0,n);
  for(const r of rects){if(r[0]+r[2]<0||r[1]+r[3]<0||r[0]>FR.bw||r[1]>FR.bh)continue;
    const x0=Math.max(0,Math.floor(r[0]/CB)),y0=Math.max(0,Math.floor(r[1]/CB)),x1=Math.min(cw-1,Math.floor((r[0]+r[2])/CB)),y1=Math.min(ch-1,Math.floor((r[1]+r[3])/CB));
    for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)dcell[y*cw+x]=1;}
  const out=[];let open=new Map();
  for(let y=0;y<ch;y++){const next=new Map();let x=0;
    while(x<cw){if(!dcell[y*cw+x]){x++;continue;}let e=x;while(e+1<cw&&dcell[y*cw+e+1])e++;const key=x*65536+e;let r=open.get(key);
      if(r){r[3]+=CB;open.delete(key);}else{r=[x*CB,y*CB,(e-x+1)*CB,CB];out.push(r);}next.set(key,r);x=e+1;}
    open=next;}
  const k=FR.k;for(const r of out){const x1=Math.ceil((r[0]+r[2])/k)*k,y1=Math.ceil((r[1]+r[3])/k)*k;r[0]=Math.floor(r[0]/k)*k;r[1]=Math.floor(r[1]/k)*k;r[2]=x1-r[0];r[3]=y1-r[1];}
  return out;}
function renderFull(now){
  const z=cam.z,v=view(),eff=z*DS;
  /* k: device pixels per world pixel, an integer no larger than the display needs (a buffer is never drawn bigger and scaled down) */
  let k=Math.max(1,Math.floor(eff+.1));while(k>1&&((v.w+2)*k>4096||(v.h+2)*k>2600))k--;
  const ox=Math.floor(v.x*k)/k,oy=Math.floor(v.y*k)/k,bw=Math.ceil((v.w+2)*k),bh=Math.ceil((v.h+2)*k);
  /* the canvas grows while the camera moves (no reallocation mid-flight) and fits itself again once it is at rest */
  const moving=camMoving();
  if(wcv.width<bw||wcv.height<bh)(wcv.width=Math.max(wcv.width,bw),wcv.height=Math.max(wcv.height,bh));
  else if(!moving&&(wcv.width>bw+8||wcv.height>bh+8))(wcv.width=bw,wcv.height=bh);
  const css=`${wcv.width}|${wcv.height}|${((ox-v.x)*z).toFixed(3)}|${((oy-v.y)*z).toFixed(3)}|${(z/k).toFixed(5)}`;
  if(css!==FR.css){FR.css=css;const st=wcv.style;st.width=wcv.width+"px";st.height=wcv.height+"px";st.transform=`translate(${((ox-v.x)*z).toFixed(3)}px,${((oy-v.y)*z).toFixed(3)}px) scale(${(z/k).toFixed(5)})`;}
  Object.assign(FR,{k,ox,oy,bw,bh,v,tf:Math.max(1,Math.round(clamp(1.7*FIT.z/z,1,1.7)*k)/k)});
  FR.glints=glintsFor(glT,v);FR.glT=glT;FR.flagBoxes=[];FR.glowBoxes=[];
  prepare();paintStack(now,null);FR.prev=new Map(animItems(now).map(a=>[a[0],a]));FR.tok=tokSig();
  const mo=(.25+.75*EMPH).toFixed(3);if(mo!==mistO){mistO=mo;mistEl.style.opacity=mo;}}
function renderPartial(now){const rects=[];
  if(FR.glT!==glT){const gb=gl=>[(gl[0]-FR.ox)*FR.k-1,(gl[1]-FR.oy)*FR.k-1,3*FR.k+2,FR.k+2];FR.glints.forEach(gl=>rects.push(gb(gl)));FR.glints=glintsFor(glT,FR.v);FR.glT=glT;FR.glints.forEach(gl=>rects.push(gb(gl)));}
  prepare();const cur=new Map();
  for(const it of animItems(now)){cur.set(it[0],it);const was=FR.prev.get(it[0]);if(was&&was[1]===it[1])continue;rects.push(it[2]);if(was)rects.push(was[2]);}
  for(const[id,was]of FR.prev)if(!cur.has(id))rects.push(was[2]);
  FR.prev=cur;if(!rects.length)return false;
  for(const R of dirtyRects(rects))paintStack(now,R);
  return true;}
const mistEl=$("#mist");let mistO="";

/* the board layer: brass number discs on the Ring, owner flags and level pips on the plinths, the hover glow */
function frontOf(i){const p=PLOT[i];return p.o==="y"?{A:[p.x0,p.y0+3],B:[p.x0+3,p.y0+3],out:[0,1]}:{A:[p.x0+3,p.y0+3],B:[p.x0+3,p.y0],out:[1,0]};}
const DISC_AT={0:[52.55,49.55],10:[12.45,47.55],20:[12.45,14.45],30:[50.55,16.45]};
function boardPts(i){if(i%10===0)return{disc:DISC_AT[i]};const f=frontOf(i),A=f.A,B=f.B,o=f.out;const at=(u,d=0)=>[A[0]+(B[0]-A[0])*u+o[0]*d,A[1]+(B[1]-A[1])*u+o[1]*d];
  /* the disc stands beside the tokens resting mid-lot, never behind their heads: on the x-facing sides "along" runs up the screen,
     so there the disc takes the low end and the flag the high end (which also keeps 39's flag off the Customs House dome) */
  return PLOT[i].o==="x"?{disc:at(.14,.58),mark:at(.8,0)}:{disc:at(.86,.58),mark:at(.2,0)};}
const hitB=(R,b)=>!R||(b[0]<R[0]+R[2]&&b[0]+b[2]>R[0]&&b[1]<R[1]+R[3]&&b[1]+b[3]>R[1]);
/* the hover / focus glow on a plinth; unit: buffer pixels per stage pixel. R limits it to a rectangle; boxes collects its extent */
function drawBoardLayer(g,toD,unit,now,R,boxes){
  [[focusSq,INSTANT?1:.75+.25*Math.sin(AT/320)],[hoverSq,1]].forEach(([i,a])=>{if(i<0)return;const p=PLOT[i],x0=p.x0,y0=p.y0,x1=x0+3,y1=y0+3;
    const c=(x,y,zz)=>toD(...P(x,y,zz));const T=[c(x0,y0,PH),c(x1,y0,PH),c(x1,y1,PH),c(x0,y1,PH)],Bm=[c(x0,y1,0),c(x1,y1,0),c(x1,y0,0)];
    const xs=T.concat(Bm).map(q=>q[0]),ys=T.concat(Bm).map(q=>q[1]),m=30*unit,bb=[Math.min(...xs)-m,Math.min(...ys)-m,Math.max(...xs)-Math.min(...xs)+2*m,Math.max(...ys)-Math.min(...ys)+2*m];
    if(boxes&&i===focusSq)boxes.push(bb);if(!hitB(R,bb))return;
    g.save();g.globalAlpha=a;g.lineJoin="round";
    g.beginPath();g.moveTo(...T[0]);T.slice(1).forEach(q=>g.lineTo(...q));g.closePath();g.fillStyle="rgba(255,226,150,.16)";g.fill();
    g.moveTo(...T[3]);g.lineTo(...Bm[0]);g.lineTo(...Bm[1]);g.lineTo(...Bm[2]);g.lineTo(...T[1]);g.moveTo(...T[2]);g.lineTo(...Bm[1]);
    g.shadowColor="rgba(255,200,96,.95)";g.shadowBlur=18*unit;g.lineWidth=3*unit;g.strokeStyle="rgba(255,222,140,.9)";g.stroke();g.shadowBlur=0;g.lineWidth=1.4*unit;g.strokeStyle="#fff4cc";g.stroke();g.restore();});}
/* R limits the pieces to a rectangle (buffer pixels); flags collects each owner flag's box (they wave) */
function drawPieces(g,toD,unit,now,R,flags){const piece=unit*clamp(.92+.22*(cam.z/FIT.z-1),.92,1.5);       // game pieces grow a little as you zoom
  for(let i=0;i<40;i++){const pts=boardPts(i);
    const own=ownable(i)?ownerOf(i):-1;
    if(own>=0&&pts.mark){const[mx,my]=toD(...P(pts.mark[0],pts.mark[1],PH*.5));const bb=[mx-19*piece,my-31*piece,44*piece,41*piece];if(flags)flags.push({i,r:bb,X:isStreet(i)?mx-(7*piece*4+2*piece)/2+(9*piece)/2:mx,s:piece});
      if(hitB(R,bb)){const r0=flagRise[i];const rise=r0?clamp((now-r0)/650,0,1):1;
      if(isStreet(i)){const cw=7*piece*4+2*piece,ch=5*piece+4*piece;flagV(g,mx-cw/2+ch/2,my-ch/2+1*piece,piece,PCOL[own],rise,now);pipsV(g,mx,my,piece,levelOf(i));if(mortOf(i))mortV(g,mx+cw/2+3*piece,my,piece);}
      else{flagV(g,mx,my,piece,PCOL[own],rise,now);if(mortOf(i))mortV(g,mx+7*piece,my-2*piece,piece);}}}
    const[dx,dy]=toD(...P(pts.disc[0],pts.disc[1],0)),rx=unit*clamp(6.6*cam.z/1.1,11.5,20);
    if(hitB(R,[dx-rx*1.2,dy-rx*1.2,rx*2.4,rx*2.4]))discV(g,dx,dy,rx,i,i===hoverSq||i===focusSq);}}
function discV(g,X,Y,rx,n,hi){const ry=rx*.74;g.save();
  g.fillStyle="rgba(24,16,8,.38)";g.beginPath();g.ellipse(X,Y+rx*.2,rx*1.04,ry*1.02,0,0,7);g.fill();
  const gr=g.createLinearGradient(0,Y-ry,0,Y+ry);if(hi){gr.addColorStop(0,"#fff0b8");gr.addColorStop(.5,"#e2bc62");gr.addColorStop(1,"#a5802f");}else{gr.addColorStop(0,"#e2c985");gr.addColorStop(.5,"#b89443");gr.addColorStop(1,"#7f6127");}
  g.fillStyle=gr;g.beginPath();g.ellipse(X,Y,rx,ry,0,0,7);g.fill();g.lineWidth=Math.max(1,rx*.1);g.strokeStyle="#33240c";g.stroke();
  g.lineWidth=Math.max(.6,rx*.05);g.strokeStyle="rgba(255,240,190,.5)";g.beginPath();g.ellipse(X,Y,rx*.78,ry*.74,0,0,7);g.stroke();
  g.fillStyle="#24180a";g.font=`${(rx*1.16).toFixed(1)}px "IM Fell English SC", Georgia, serif`;g.textAlign="center";g.textBaseline="middle";g.fillText(String(n),X,Y+rx*.07);g.restore();}
function flagV(g,X,Y,s,col,rise,now){const h=21*s*(.2+.8*rise),w=15*s,fh=10*s,wv=reduced?0:Math.sin(AT/520+X*.013)*1.3*s;g.save();
  g.fillStyle="rgba(20,14,8,.35)";g.beginPath();g.ellipse(X+1*s,Y+1*s,3.2*s,1.6*s,0,0,7);g.fill();
  g.strokeStyle="#231a14";g.lineWidth=2.2*s;g.lineCap="round";g.beginPath();g.moveTo(X,Y);g.lineTo(X,Y-h);g.stroke();
  g.strokeStyle="#7a5e2a";g.lineWidth=1*s;g.beginPath();g.moveTo(X-.4*s,Y-1*s);g.lineTo(X-.4*s,Y-h+1*s);g.stroke();
  if(rise>.15){const t=Y-h+1*s,sc=Math.min(1,(rise-.15)/.6);g.translate(X,t);g.scale(sc,1);
    g.beginPath();g.moveTo(0,0);g.quadraticCurveTo(w*.5,-1.6*s+wv,w,wv*.6);g.lineTo(w*.72,fh*.5+wv*.7);g.lineTo(w,fh+wv);g.quadraticCurveTo(w*.5,fh-1.2*s+wv*.6,0,fh);g.closePath();
    g.fillStyle=col;g.fill();g.lineWidth=1.1*s;g.strokeStyle="rgba(18,12,6,.9)";g.stroke();
    g.beginPath();g.moveTo(1.5*s,1.8*s);g.quadraticCurveTo(w*.5,.4*s+wv,w*.86,1.6*s+wv*.6);g.strokeStyle="rgba(255,255,255,.28)";g.lineWidth=1*s;g.stroke();g.setTransform(1,0,0,1,0,0);}
  g.fillStyle="#e2c375";g.strokeStyle="#3d2b0e";g.lineWidth=.8*s;g.beginPath();g.arc(X,Y-h-1.2*s,2.1*s,0,7);g.fill();g.stroke();g.restore();}
/* a mortgaged deed: a small red wax seal beside its flag (the deed is pledged to the bank) */
function mortV(g,X,Y,s){const r=4.6*s;g.save();g.fillStyle="rgba(20,14,8,.35)";g.beginPath();g.arc(X+.8*s,Y+1*s,r,0,7);g.fill();
  const gr=g.createRadialGradient(X-r*.35,Y-r*.4,r*.1,X,Y,r);gr.addColorStop(0,"#d4574a");gr.addColorStop(.55,"#a3271f");gr.addColorStop(1,"#5e140e");
  g.fillStyle=gr;g.beginPath();for(let k=0;k<12;k++){const a=k/12*Math.PI*2,rr=r*(k%2?.9:1);g.lineTo(X+Math.cos(a)*rr,Y+Math.sin(a)*rr);}g.closePath();g.fill();
  g.lineWidth=.7*s;g.strokeStyle="#3a0c08";g.stroke();g.fillStyle="#f1e5c4";g.font=`${(r*1.15).toFixed(1)}px "IM Fell English SC", Georgia, serif`;g.textAlign="center";g.textBaseline="middle";g.fillText("M",X,Y+r*.08);g.restore();}
function pipsV(g,X,Y,s,lv){const r=2.5*s,sp=7*s,w=sp*4+2*s,h=r*2+4*s;g.save();
  g.fillStyle="rgba(28,20,12,.82)";g.beginPath();g.roundRect(X-w/2,Y-h/2,w,h,h/2);g.fill();g.lineWidth=.8*s;g.strokeStyle="rgba(232,205,131,.55)";g.stroke();
  for(let k=0;k<4;k++){const cx=X-sp*1.5+k*sp;g.beginPath();g.arc(cx,Y,r,0,7);if(k<lv){g.fillStyle="#f0d27e";g.fill();}else{g.lineWidth=1*s;g.strokeStyle="rgba(240,220,170,.5)";g.stroke();}}g.restore();}

/* ---------- 6. the frame loop ---------- */
/* Every frame while something the player follows moves (the camera, a token's walk, a drag, a flag going up, the hover):
   each of those changes the static picture, which is then drawn whole. Otherwise, while the window has the focus, the
   living city (boats, smoke, gulls, glints, flags in the wind) ticks at an ambient rate and repaints only where it lives;
   its motion is scaled by the elapsed time. Without the focus, under reduced motion, or when nothing changed, the loop only
   checks now and then whether the picture changed and draws nothing. A hidden page draws nothing; a walk or a camera move
   still finishes on a slow timer. kick() wakes the loop at once. */
const AMBIENT_MS=125, AMBIENT_NEAR_MS=125, IDLE_MS=400, REST_MS=250, HIDDEN_MS=250;
let rafId=0, tmId=0, hotUntil=0, camPrev="", viaHot=false, lastLoop=0;
function kick(ms=0){if(ms>0)hotUntil=Math.max(hotUntil,performance.now()+ms);wake();}
function wake(){if(rafId||!booted)return;if(tmId){clearTimeout(tmId);tmId=0;}if(document.hidden){tmId=setTimeout(hiddenTick,0);return;}rafId=requestAnimationFrame(loop);}
function flagsRising(now){for(const k in flagRise)if(now-flagRise[k]<700)return true;return false;}
function hot(now){if(camTw||WALK||(drag&&drag.moved)||now<hotUntil||flagsRising(now))return true;
  const c=cam.cx.toFixed(2)+","+cam.cy.toFixed(2)+","+cam.z.toFixed(4);const moved=c!==camPrev;camPrev=c;return moved;}
/* the ambient city lives only while the player can be looking at it */
function ambientOn(){return!reduced&&!document.hidden&&!ST.full&&document.hasFocus();}
function schedule(now){if(rafId||tmId)return;
  if(document.hidden){tmId=setTimeout(hiddenTick,HIDDEN_MS);return;}
  if(!ST.full&&hot(now)){viaHot=true;rafId=requestAnimationFrame(loop);return;}
  if(ST.full){tmId=setTimeout(()=>{tmId=0;if(document.hidden){hiddenTick();return;}rafId=requestAnimationFrame(loop);},REST_MS);return;}
  if(ambientOn()){const gap=(focusSq>=0||cam.z>FIT.z*1.6)?AMBIENT_NEAR_MS:AMBIENT_MS;
    tmId=setTimeout(()=>{tmId=0;if(document.hidden){hiddenTick();return;}rafId=requestAnimationFrame(loop);},Math.max(0,gap-(performance.now()-now)-12));return;}
  tmId=setTimeout(idleTick,IDLE_MS);}
/* at rest: nothing is drawn unless the picture changed (a missed kick, the fonts) or the ambient city may live again */
function idleTick(){tmId=0;const now=performance.now();
  if(document.hidden){hiddenTick();return;}
  if(ambientOn()||hot(now)||staticSig(now)!==FR.sig||tokSig()!==FR.tok||oversized()){lastFrame=now;rafId=requestAnimationFrame(loop);return;}
  lastFrame=now;try{updateWalk(now);}catch(e){console.error(e);}schedule(now);}
function hiddenTick(){tmId=0;const now=performance.now(),dt=Math.min(100,now-lastFrame);lastFrame=now;
  try{updateWalk(now);updateCam(now,dt);}catch(e){console.error(e);}schedule(now);}
/* the event markers' little glyph animations rest with the city */
function restUI(){stageEl.classList.toggle("ll-asleep",document.hidden||!document.hasFocus());}
document.addEventListener("visibilitychange",()=>{restUI();if(!document.hidden){lastFrame=performance.now();if(tmId){clearTimeout(tmId);tmId=0;}wake();}});
addEventListener("focus",()=>{restUI();lastFrame=performance.now();wake();});
addEventListener("blur",()=>{restUI();});
restUI();
/* draw counters for the perf probe (the play-through reads window.__boardPerf): frames drawn (whole or in part), ms spent in
   the frame loop, backing sizes */
const PERF=window.__boardPerf={frames:0,full:0,partial:0,ms:0,hotFrames:0,hotMs:0,reset(){this.frames=this.full=this.partial=this.ms=this.hotFrames=this.hotMs=0;},size(){return{canvas:wcv.width+"x"+wcv.height,k:FR.k,css:wcv.style.transform};}};
function loop(now){rafId=0;if(viaHot&&lastLoop){PERF.hotFrames++;PERF.hotMs+=now-lastLoop;}viaHot=false;lastLoop=now;const t0=performance.now();try{loopBody(now);}catch(e){if(DEBUG)window.__err=String(e&&e.stack||e);console.error(e);}PERF.ms+=performance.now()-t0;schedule(now);}
function loopBody(now){const dt=Math.min(100,now-lastFrame);lastFrame=now;const f=dt/66.7;
  updateWalk(now);updateCam(now,dt);
  if(ST.full)return;                       // the street covers the city: let the city rest
  const amb=ambientOn();
  if(amb){AT=now;stepMovers(f);glT=Math.floor(now/400);}
  emitP(view(),amb?f:0);
  const sig=staticSig(now);
  if(sig!==FR.sig||!FR.k||oversized()){renderFull(now);FR.sig=sig;PERF.frames++;PERF.full++;}
  else{FR.tok=tokSig();if(renderPartial(now)){PERF.frames++;PERF.partial++;}}
  placeMarkers();}

/* ---------- 7. input on the city: drag to pan, wheel to zoom, hover to highlight, click to fly ---------- */
const worldEl=$("#world");let drag=null;
function stagePtOf(e){const r=stageEl.getBoundingClientRect();return[(e.clientX-r.left)/stageK,(e.clientY-r.top)/stageK];}
function pickSq(sx,sy){const[wx,wy]=s2w(sx,sy);
  for(let n=order.length-1;n>=0;n--){const o=order[n];if(o.sq===undefined||!o.sp)continue;if(wx<o.rx||wy<o.ry||wx>=o.rx+o.rw||wy>=o.ry+o.rh)continue;if(o.sp.hit(wx-o.rx,wy-o.ry))return o.sq;}
  // the brass discs on the Ring count too
  let best=-1,bd=1e9;for(let i=0;i<40;i++){const[dx,dy]=w2s(...P(...boardPts(i).disc,0));const d=(dx-sx)**2+(dy-sy)**2;if(d<bd){bd=d;best=i;}}return bd<16*16?best:-1;}
worldEl.addEventListener("pointerdown",e=>{if(e.button!==0)return;const[sx,sy]=stagePtOf(e);drag={x:sx,y:sy,cx:cam.cx,cy:cam.cy,moved:false,id:e.pointerId};});
addEventListener("pointermove",e=>{const[sx,sy]=stagePtOf(e);
  if(drag){const dx=sx-drag.x,dy=sy-drag.y;if(!drag.moved&&dx*dx+dy*dy>25){drag.moved=true;worldEl.classList.add("drag");try{worldEl.setPointerCapture(drag.id);}catch(_){};camTw=null;FOLLOW=null;setHover(-1);}
    if(drag.moved){cam.cx=drag.cx-dx/cam.z;cam.cy=drag.cy-dy/cam.z;clampCam();zoomUI();kick(120);}return;}
  if(e.target===worldEl||e.target===wcv){const i=pickSq(sx,sy);setHover(i,"city");worldEl.classList.toggle("overlot",i>=0);}});
addEventListener("pointerup",e=>{if(!drag)return;const d=drag;drag=null;worldEl.classList.remove("drag");
  if(!d.moved&&(e.target===worldEl||e.target===wcv)){const[sx,sy]=stagePtOf(e);const i=pickSq(sx,sy);if(i>=0){LLK.play("click",.7);flyTo(i);}}});
worldEl.addEventListener("pointerleave",()=>{if(!drag)setHover(-1);});
worldEl.addEventListener("wheel",e=>{e.preventDefault();const[sx,sy]=stagePtOf(e);zoomAt(sx,sy,Math.exp(-clamp(e.deltaY,-120,120)*.0022));},{passive:false});
function zoomAt(sx,sy,f){camTw=null;FOLLOW=null;const[wx,wy]=s2w(sx,sy);const z=clamp(cam.z*f,FIT.z,Z_MAX);cam.z=z;cam.cx=wx-(sx-960)/z;cam.cy=wy-(sy-540)/z;clampCam();zoomUI();kick(120);}
function zoomStep(f){const z=clamp(cam.z*f,FIT.z,Z_MAX);const c=view();camTo(c.x+c.w/2,c.y+c.h/2,z,380);later(zoomUI,MS(400));}
/* the kit's zoom group: its scale window and the disabled-with-a-reason ends; "whole board" stays live while the city is panned */
function zoomUI(){const g=$("#zoomgrp"),z=cam.z/FIT.z,tw=camTw?camTw.b.z/FIT.z:z;g.dataset.max=(Z_MAX/FIT.z).toFixed(2);LB.zoom(g,tw);
  const at=Math.abs(tw-1)<.01&&Math.abs(cam.cx-FIT.cx)<4&&Math.abs(cam.cy-FIT.cy)<4,fz=$("#zFit");
  if(!at){fz.removeAttribute("aria-disabled");delete fz.dataset.reason;}else{fz.setAttribute("aria-disabled","true");fz.dataset.reason="Already showing the whole board";}}
function findMe(){if(!state.tokens[ME])return;const[x,y]=tokenWorld(ME);camTo(x,y,Math.max(cam.z,FIT.z*2.25),900);later(zoomUI,MS(950));focusSq=state.tokens[ME].sq;later(()=>{if(focusSq===state.tokens[ME].sq){focusSq=-1;kick();}},2400);}
function flyTo(i){const[x,y]=sqWorld(i,30);camTo(x,y,Math.max(cam.z,FIT.z*2.25),900);later(zoomUI,MS(950));}
$("#zIn").addEventListener("ll-commit",()=>zoomStep(1.45));$("#zOut").addEventListener("ll-commit",()=>zoomStep(1/1.45));
$("#zFit").addEventListener("ll-commit",()=>{camHome(800);later(zoomUI,MS(850));});$("#zFind").addEventListener("ll-commit",findMe);

/* ---------- 8. tags: the kit v2 hang tag (hover 300 ms, at once on Tab, ⌥ for the working) ---------- */
/* an element trigger carries data-tag plus a live _tagSrc getter; a point on the city canvas borrows #tagAnchor */
const tagAnchor=$("#tagAnchor");
function liveTag(el,fn){el.setAttribute("data-tag",el.getAttribute("data-tag")||"");Object.defineProperty(el,"_tagSrc",{configurable:true,get:fn});}
function tagAt(src,x,y,w=2,h=2){const a=tagAnchor;a.style.left=(x-w/2)+"px";a.style.top=(y-h/2)+"px";a.style.width=w+"px";a.style.height=h+"px";a._tagSrc=src;
  if(LLK.tag.current()===a)LLK.tag.hide();LLK.tag.show(a,true);}
function hideTag(){if(LLK.tag.current())LLK.tag.hide();}
function sqTagSrc(i){const q=SQ[i],B=H.board[i];let v="",d="";const LV=["Lot","Terrace","Tenement","Block","Tower"];
  if(ownable(i)){const o=ownerOf(i);d=isStreet(i)?`Ward ${ROMAN[q.ward]} · ${WARDS[q.ward].n}`:isTram(i)?"Tram line":"Utility franchise";
    if(o<0)v=`For sale · ${fl(B.price)}`;else{v=o===ME?"Yours":`${whoName(o)}’s`;if(isStreet(i))v+=` · ${LV[levelOf(i)]}`;}
    const L=LOTX[i]||{};if(L.build)d+=" · building";if(L.mort)d+=" · mortgaged";}
  else d=B.kind==="corner"?({0:"Start: the stipend is paid on passing",10:"The Debtors’ Gaol",20:"The Bourse floor",30:"The Court of Chancery"}[i]||""):B.kind==="card"?(B.deck==="gazette"?"Draw a Gazette card":"Draw a Ministry Memo"):B.kind==="tax"?"A tax square":"";
  const here=state.tokens.map((t,k)=>!t.gone&&t.sq===i&&!(state.walk&&state.walk.k===k)?whoName(k):null).filter(Boolean);
  return{t:`${i} · ${sqName(i)}`,v,d:d+(here.length?` · Here: ${here.join(", ")}`:"")};}
function setHover(i,src){if(i===hoverSq&&src!=="ribbon")return;hoverSq=i;kick(120);$$(".tile.hl").forEach(t=>t.classList.remove("hl"));
  if(i<0){if(LLK.tag.current()===tagAnchor)hideTag();return;}const t=$("#rt"+i);if(t&&src!=="ribbon")t.classList.add("hl");
  if(src==="city"){const p=PLOT[i];const[x,y]=w2s(...P(p.x0+1.5,p.y0+1.5,PH));const top=w2s(boardO[i].rx+boardO[i].rw/2,boardO[i].ry)[1];const ty=Math.max(150,Math.min(y-40,top+40));tagAt(sqTagSrc(i),x,ty+20,40,40);}}

/* ---------- 9. the HUD ---------- */
function odoHTML(str){return`<span class="odo">${[...str].map(ch=>/\d/.test(ch)?`<span class="wh"><span style="transform:translateY(-${+ch}em)">${[0,1,2,3,4,5,6,7,8,9].map(d=>`<i>${d}</i>`).join("")}</span></span>`:`<span>${ch}</span>`).join("")}</span>`;}
function setOdo(el,str){const cur=el.querySelector(".odo");const old=el.dataset.s||"";el.dataset.want=str;
  /* a new shape of number (more digits, pence appearing, a minus sign): new wheels in the new shape, starting at 0, then roll
     to the newest figure asked for (not this call's: another may have landed in between) */
  if(!cur||!sameOdoShape(old,str)){el.innerHTML=odoHTML(cur&&!INSTANT?str.replace(/\d/g,"0"):str);el.dataset.s=str;
    if(INSTANT)return; /* animations off: built on the figure itself, nothing to roll */
    requestAnimationFrame(()=>requestAnimationFrame(()=>{const w=el.dataset.want;if(w&&sameOdoShape(el.dataset.s||"",w))rollOdo(el,w);}));return;}
  rollOdo(el,str);}
function sameOdoShape(a,b){return a.length===b.length&&a.replace(/\d/g,"0")===b.replace(/\d/g,"0");}
function rollOdo(el,str){const cur=el.querySelector(".odo");if(!cur)return;const wh=[...cur.querySelectorAll(".wh > span")];let k=0;[...str].forEach(ch=>{if(/\d/.test(ch)){if(wh[k])wh[k].style.transform=`translateY(-${+ch}em)`;k++;}});el.dataset.s=str;}
function setCash(p,v,kind){G.cash[p]=v;if(p===ME){const el=$("#cash");setOdo(el,fl(v));if(kind){el.classList.remove("flash","gain");void el.offsetWidth;el.classList.add(kind==="minus"?"flash":"gain");}}else renderRivals();}
/* the Exchequer base rate on the date plate: the one public fact of the money market (the cycle's phase is hidden information,
   so the dial reads the rate on a 0–20% scale, not a phase) */
function baroSVG(){const cx=59,cy=56,r=44,bp=G.baseBp||0,MAXBP=2000;
  let s=`<svg viewBox="0 0 118 62" aria-hidden="true"><path d="M${cx-r-6} ${cy} A${r+6} ${r+6} 0 0 1 ${cx+r+6} ${cy}" fill="none" stroke="rgba(107,74,43,.35)" stroke-width="1"/>`;
  const a0=Math.PI-.04,a1=.04,p0=[cx+Math.cos(a0)*r,cy-Math.sin(a0)*r],p1=[cx+Math.cos(a1)*r,cy-Math.sin(a1)*r];
  s+=`<path d="M${p0[0].toFixed(1)} ${p0[1].toFixed(1)} A${r} ${r} 0 0 1 ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}" fill="none" stroke="#2f4f3a" stroke-width="6" opacity=".45"/>`;
  for(let i=0;i<=20;i++){const a=Math.PI*(1-i/20);s+=`<path d="M${(cx+Math.cos(a)*(r-7)).toFixed(1)} ${(cy-Math.sin(a)*(r-7)).toFixed(1)} L${(cx+Math.cos(a)*(r-(i%5?10:13))).toFixed(1)} ${(cy-Math.sin(a)*(r-(i%5?10:13))).toFixed(1)}" stroke="#5a5446" stroke-width="${i%5?.7:1.2}"/>`;}
  const ang=180-clamp(bp/MAXBP,0,1)*180;
  s+=`<g class="needle" style="transform:rotate(${90-ang}deg)"><path d="M${cx} ${cy} L${cx-2.4} ${cy-6} L${cx} ${cy-r+4} L${cx+2.4} ${cy-6}Z" fill="#2b2a26"/></g><circle cx="${cx}" cy="${cy}" r="5" fill="#b08d3c" stroke="#3d2b0e" stroke-width="1.2"/></svg>`;
  return s+`<small>Base rate ${(bp/100).toFixed(2)}%</small>`;}
function renderBaro(){const b=$("#baro");if(!b)return;const k=String(G.baseBp);if(b.dataset.k===k)return;b.dataset.k=k;b.innerHTML=baroSVG();b.setAttribute("aria-label",`Exchequer base rate ${(G.baseBp/100).toFixed(2)}%`);}
/* the round within this quarter, as the engine's clock keeps it */
let dateSig="";
function renderDate(){const ds=G.q+"|"+G.year+"|"+G.turn+"|"+G.turns;if(ds===dateSig){renderBaro();return;}dateSig=ds;$("#dateLine").textContent=`Q${G.q} · Year ${G.year}`;$("#turnLine").textContent=G.turn>G.turns?"At the close":`Round ${G.turn} of ${G.turns}`;$("#datePlate").dataset.tag=`Q${G.q} · Year ${G.year}`;renderBaro();}
/* engraved portraits (art/portraits.js): each sitter is cut once into a canvas and the canvas is reused.
   Several people at a LAN table share the player's portrait (each chip gets its own copy of the cut). */
const POR=new Map();
function portraitCanvas(id,size,frame,ring){const key=id+"|"+size+"|"+frame+"|"+(ring||"");let c=POR.get(key);const PP=window.PorthavenPortraits;
  if(!c&&PP){try{c=PP.render(id,size,{frame,ink:"#2a1f16",ring,dpr:Math.max(2,window.devicePixelRatio||1)});c.setAttribute("aria-hidden","true");POR.set(key,c);}catch(e){c=null;}}
  if(c&&c.parentNode){ // the cached cut is already on a chip (several people share the player's portrait): hand out a copy
    const d=document.createElement("canvas");d.width=c.width;d.height=c.height;d.style.cssText=c.style.cssText;d.className=c.className;d.setAttribute("aria-hidden","true");
    try{d.getContext("2d").drawImage(c,0,0);}catch(e){}return d;}
  return c||null;}
const rivalsOf=()=>G.seatIds.map((_,k)=>k).filter(k=>k!==ME);
function renderRivals(){const host=$("#rivals");if(!host)return;const R=rivalsOf();
  if(host.dataset.n!==String(R.length)){host.dataset.n=String(R.length);host.classList.toggle("many",R.length>4);
    host.innerHTML=R.map(k=>`<button class="plate chip" type="button" id="chip${k}" aria-label="${esc(NAMES[k])}"><div class="face"><span class="por" id="por${k}"></span>
    <span><span class="nm"><i style="background:${PCOL[k]}"></i>${esc(NAMES[k])}</span><span class="band"></span></span><span class="gr"></span></div></button>`).join("");
    R.forEach(k=>{const el=$("#chip"+k),c=G.portraits[k]?portraitCanvas(G.portraits[k],52,"oval"):null;if(c)$("#por"+k).appendChild(c);
      liveTag(el,()=>dossier(k));
      LLK.press(el,{sound:"click",onCommit:()=>{hideTag();H.onChip(k,el);}});});}
  /* (a text written again unchanged still repaints the chip: only what changed is written) */
  const put=(e,t)=>{if(e&&e.textContent!==t)e.textContent=t;};
  R.forEach(k=>{const el=$("#chip"+k);if(!el)return;put(el.querySelector(".band"),G.gone[k]?"bankrupt":`cash ${cashBand(G.cash[k]||0)}`);put(el.querySelector(".gr"),G.grade[k]||"");
    el.classList.toggle("turn",state.active===k&&!G.gone[k]);el.classList.toggle("gone",!!G.gone[k]);});}
/* a rival's dossier on the hang tag: facts only (grade, cash band, what they hold) */
function dossier(k){const h=holdings(k).map(sqName);
  return{t:NAMES[k],v:`${G.grade[k]||""} · cash ${cashBand(G.cash[k]||0)}`,d:`Holds ${h.length?h.join(", "):"no deeds"}.`};}
/* the Route Ribbon */
const GLYPH={
  anchor:`<path d="M12 4 V19 M7 8 H17 M5 14 Q6 20 12 20 Q18 20 19 14" fill="none" stroke="#5a3d22" stroke-width="2"/><circle cx="12" cy="4" r="2" fill="none" stroke="#5a3d22" stroke-width="1.6"/>`,
  paper:`<rect x="4" y="5" width="16" height="14" rx="1" fill="none" stroke="#5a3d22" stroke-width="1.8"/><path d="M7 9 H17 M7 12 H17 M7 15 H13" stroke="#5a3d22" stroke-width="1.4"/>`,
  scales:`<path d="M12 4 V19 M6 19 H18 M5 8 H19" stroke="#5a3d22" stroke-width="1.8" fill="none"/><path d="M5 8 L3 13 H8Z M19 8 L16 13 H21Z" fill="#5a3d22"/>`,
  tram:`<rect x="5" y="6" width="14" height="11" rx="2" fill="none" stroke="#5a3d22" stroke-width="1.8"/><path d="M5 11 H19 M9 17 L7 20 M15 17 L17 20 M12 6 L12 3 M9 3 H15" stroke="#5a3d22" stroke-width="1.6"/>`,
  seal:`<rect x="4" y="6" width="16" height="12" rx="1" fill="none" stroke="#5a3d22" stroke-width="1.8"/><path d="M4 7 L12 13 L20 7" fill="none" stroke="#5a3d22" stroke-width="1.6"/>`,
  bars:`<rect x="4" y="4" width="16" height="16" rx="1" fill="none" stroke="#5a3d22" stroke-width="1.8"/><path d="M8 4 V20 M12 4 V20 M16 4 V20" stroke="#5a3d22" stroke-width="1.6"/>`,
  drop:`<path d="M12 3 Q18 11 18 14 A6 6 0 0 1 6 14 Q6 11 12 3Z" fill="none" stroke="#5a3d22" stroke-width="1.8"/>`,
  cols:`<path d="M3 9 L12 4 L21 9Z" fill="#5a3d22"/><path d="M6 10 V18 M10 10 V18 M14 10 V18 M18 10 V18 M3 20 H21" stroke="#5a3d22" stroke-width="1.8"/>`,
  flame:`<path d="M12 3 Q17 9 16 14 Q15 19 12 20 Q8 19 8 14 Q8 11 11 9 Q10 13 12 14 Q14 10 12 3Z" fill="none" stroke="#5a3d22" stroke-width="1.7"/>`,
  phone:`<path d="M7 4 Q4 7 6 11 Q9 17 15 19 Q18 20 20 17 L17 14 L14 16 Q10 14 8 10 L10 7Z" fill="none" stroke="#5a3d22" stroke-width="1.7"/>`,
  gavel:`<path d="M5 19 H15 M14 4 L20 10 M11 7 L17 13 M12.5 8.5 L5 16" stroke="#5a3d22" stroke-width="2" fill="none"/>`,
  coin:`<circle cx="12" cy="12" r="8" fill="none" stroke="#5a3d22" stroke-width="1.8"/><path d="M14 7 Q11 6 10.5 9 L9.5 17 Q9 19 7.5 18 M8 12 H14" stroke="#5a3d22" stroke-width="1.5" fill="none"/>`};
function glyphOf(i){const n=SQ[i].name;if(i===0)return"anchor";if(i===10)return"bars";if(i===20)return"cols";if(i===30)return"gavel";if(/Gazette/.test(n))return"paper";if(/Memo/.test(n))return"seal";if(/Tramway/.test(n))return"tram";
  if(i===4)return"scales";if(i===38)return"coin";if(i===12)return"drop";if(i===24)return"flame";if(i===28)return"phone";return"paper";}
const tileX=[];
function buildRibbon(){const row=$("#ribbonRow");let h="";
  for(let i=0;i<40;i++){const q=SQ[i],st=q.ward>=0,corner=i%10===0;
    h+=`<button type="button" class="tile${corner?" corner":""}${st?"":" sp"}${i%10===9?" side-end":""}" id="rt${i}" aria-label="${i}: ${esc(q.name)}" style="${st?`--wc:${WARDS[q.ward].c}`:""}">`+
      (st?`<span class="wb"></span>`:`<svg class="gl" viewBox="0 0 24 24" aria-hidden="true">${GLYPH[glyphOf(i)]}</svg>`)+`<span class="own"></span>`+(st?`<span class="pips"><i></i><i></i><i></i><i></i></span>`:"")+`</button>`;}
  row.innerHTML=h;
  for(let i=0;i<40;i++){const t=$("#rt"+i);tileX[i]=t.offsetLeft+t.offsetWidth/2;
    t.addEventListener("pointerenter",()=>{setHover(i,"ribbon");});t.addEventListener("pointerleave",()=>setHover(-1));
    t.addEventListener("focus",()=>setHover(i,"ribbon"));t.addEventListener("blur",()=>setHover(-1));
    liveTag(t,()=>sqTagSrc(i));LLK.press(t,{sound:"click",onCommit:()=>flyTo(i)});}
  for(let i=0;i<40;i++)updateTile(i);}
function updateTile(i,pop){const t=$("#rt"+i);if(!t)return;const o=ownable(i)?ownerOf(i):-1;t.classList.toggle("owned",o>=0);t.classList.toggle("mort",o>=0&&mortOf(i));t.classList.toggle("bld",!!(LOTX[i]&&LOTX[i].build));
  const own=t.querySelector(".own");if(o>=0){own.style.setProperty("--oc",PCOL[o]);own.className="own pat"+(o%4);}
  $$(".pips i",t).forEach((p,k)=>p.classList.toggle("on",k<levelOf(i)));
  if(pop){t.classList.remove("pop");void t.offsetWidth;t.classList.add("pop");}}
let ribbonPos=[];
function ribbonTokens(){const row=$("#ribbonRow");if(!row)return;$$(".rtok",row).forEach(e=>e.parentNode.removeChild(e));
  row.insertAdjacentHTML("beforeend",G.seatIds.map((_,k)=>`<span class="rtok" id="rtok${k}" style="--tc:${PCOL[k]}"></span>`).join(""));}
function placeRibbonTokens(){const at={};state.tokens.forEach((t,k)=>{const el=$("#rtok"+k);if(!el)return;el.style.display=t.gone?"none":"";if(t.gone)return;let f=t.sq;if(WALK&&WALK.k===k)f=WALK.f;ribbonPos[k]=f;const key=Math.round(f*10)%400;(at[key]=at[key]||[]).push(k);});
  Object.values(at).forEach(list=>list.forEach((k,j)=>{const f=ribbonPos[k],i0=Math.floor(f)%40,i1=(i0+1)%40,fr=f-Math.floor(f);let x0=tileX[i0],x1=tileX[i1];if(i1===0)x1=tileX[39]+30;
    const x=lerp(x0,x1,fr)+(j-(list.length-1)/2)*9;const hop=WALK&&WALK.k===k?Math.sin(Math.PI*fr)*7:0;const el=$("#rtok"+k);el.style.transform=`translate(${x.toFixed(1)}px,${(-hop).toFixed(1)}px)`;el.classList.toggle("act",k===state.active);el.style.zIndex=k===state.active?3:2;}));}
/* ---------- 10. sound: the game's sounds come from audio/audio.js (PorthavenAudio), the controls' from kit v2.
   Both start on the first input and never before. One mute: the kit's (M, any kit mute knob) mutes them all. ---------- */
const PAU=window.PorthavenAudio||null;
const snd=(name,o)=>{if(PAU)try{return PAU.sfx(name,o);}catch(e){}return null;};
const sfx={
  stamp:()=>snd("stamp"), clunk:()=>snd("plaque"), paper:()=>snd("paper-slide",{volume:.8}), page:()=>snd("page-turn"),
  rattle:()=>snd("dice-rattle",{duration:2.2}), tumble:()=>snd("dice-bounce"), hop:k=>snd("token-hop",{step:k}),
  cashIn:()=>snd("cash-in"), cashOut:()=>snd("cash-out"), rent:()=>snd("thud"), deed:()=>snd("chime"), build:()=>{snd("hammer");later(()=>snd("chime"),420);},
  quarter:()=>snd("printing-press",{duration:1.8}), dive:()=>snd("paper-slide",{volume:.6})};
/* the desk music keeps one mood: the cycle's phase is hidden information, so the music never follows it */
const cycleKey=()=>"expansion";
/* the city bed (harbour and market) and the desk music */
function cityAudio(level=1){if(!PAU)return;PAU.ambience({harbour:.7*level,market:.32*level});PAU.music("desk",cycleKey());}
function muteUI(m){const p=$("#mutePip");if(p)p.classList.toggle("on",m);}
function applyMute(m){if(PAU)PAU.mute(m);if(UIO.street&&PS){try{PS.setSound(!m,.5);}catch(e){}}muteUI(m);}
const UIO={street:false};
const anyOpen=()=>UIO.street||H.panelOpen();
LLK.audio.adopt("ingame",{setMuted:applyMute});

/* ---------- 11. juice: notes fly, numbers float, stamps thunk, slips drop ---------- */
const fxEl=$("#juice");
function stagePt(el){const r=el.getBoundingClientRect(),s=stageEl.getBoundingClientRect();return[(r.left+r.width/2-s.left)/stageK,(r.top+r.height/2-s.top)/stageK];}
function lotStagePt(i){const[x,y]=w2s(...sqWorld(i,20));return[x,y];}
function flyNotes(a,b,n){if(reduced||INSTANT)return;for(let k=0;k<n;k++){const el=document.createElement("div");el.className="note-fly";fxEl.appendChild(el);
  const mx=(a[0]+b[0])/2+(Math.random()-.5)*160,my=Math.min(a[1],b[1])-110-Math.random()*80,r0=(Math.random()-.5)*40,r1=(Math.random()-.5)*30;
  const an=el.animate([{transform:`translate(${a[0]-37}px,${a[1]-18}px) rotate(${r0}deg) scale(.6)`,opacity:0},{offset:.15,opacity:1},{transform:`translate(${mx-37}px,${my-18}px) rotate(${(r0+r1)/2+180}deg) scale(1)`,opacity:1},{transform:`translate(${b[0]-37}px,${b[1]-18}px) rotate(${r1+360}deg) scale(.45)`,opacity:.15}],{duration:620+k*40,delay:k*65,easing:"cubic-bezier(.3,.6,.3,1)",fill:"both"});
  an.onfinish=()=>el.parentNode&&el.parentNode.removeChild(el);}}
function floatNum(txt,pt,plus){const el=document.createElement("div");el.className="floatnum "+(plus?"plus":"minus");el.textContent=txt;el.style.left=pt[0]+"px";el.style.top=(pt[1]-24)+"px";fxEl.appendChild(el);later(()=>el.parentNode&&el.parentNode.removeChild(el),1600);}
let slipT=null;function slip(msg,ms=3600){$$(".slip").forEach(s=>s.parentNode.removeChild(s));const el=document.createElement("div");el.className="slip";el.innerHTML=msg;stageEl.appendChild(el);sfx.paper();
  clearTimeout(slipT);slipT=later(()=>{el.classList.add("out");later(()=>el.parentNode&&el.parentNode.removeChild(el),320);},ms);}
/* decisions are stamped: the twelve canonical impressions (kit v2 stamps family), or a free-text one from the cards family */
const INKC={red:"red",green:"green",blue:"blue"};
function impress(target,word,color="red",x=50,y=50,rot){const k=String(word).toLowerCase(),at={x:x+"%",y:y+"%"};
  if(LST.KINDS&&LST.KINDS[k])return LST.impress(target,k,{at,tilt:rot});
  return LLK.cards.impress(target,{text:String(word).toUpperCase(),color:INKC[color]||"red",shape:"rect",at,tilt:rot});}
const notesFor=c=>Math.min(7,2+Math.round(c/6000));
/* money arriving: notes fly from where it came from into your cash plate, then the odometer turns (the amounts are the engine's) */
/* the view's figures already hold the money: a view synced before the notes land is not added to again */
let cashGen=0;
function moneyIn(p,cents,fromPt,quick){if(p===ME){const cp=stagePt($("#cash"));if(!quick)flyNotes(fromPt,cp,notesFor(cents));const gen=cashGen;
    const land=()=>{if(gen===cashGen)setCash(ME,(G.cash[ME]||0)+cents,"plus");floatNum("+"+fl(cents),[cp[0],cp[1]+80],true);if(!quick)sfx.cashIn();};
    /* animations off: the figure is set now, before the batch's view (which then agrees) */
    if(INSTANT)land();else later(land,reduced||quick?0:560);}
  else{G.cash[p]=(G.cash[p]||0)+cents;renderRivals();}}
function moneyOut(p,cents,toPt,quick){if(p===ME){const cp=stagePt($("#cash"));if(!quick)flyNotes(cp,toPt,notesFor(cents));setCash(ME,(G.cash[ME]||0)-cents,"minus");floatNum("−"+fl(cents),[cp[0],cp[1]+80],false);if(!quick)sfx.cashOut();}
  else{G.cash[p]=(G.cash[p]||0)-cents;renderRivals();}}
const chipPt=k=>{const c=$("#chip"+k);return c?stagePt(c):[960,540];};

/* ---------- 12. the one action, the dice, the walk ---------- */
const sayEl=$("#say"),actEl=$("#act"),hudEl=$("#hud"),grp=$("#rollgroup");
/* the one action is the kit v2 big key (PA): roll · throw · moving · end · waiting. Press shows on the way down with
   its sound; holding the Roll key rattles the cup; the action commits on release inside. null hides it (a moment card is up).
   The key only ever offers a line of the engine's Docket: the board screen (index.ts) chooses the phase from it. */
function setPrompt(html,phase,o={}){if(sayEl.dataset.h!==html){sayEl.dataset.h=html;sayEl.innerHTML=html;sayEl.classList.remove("swap");void sayEl.offsetWidth;sayEl.classList.add("swap");}
  /* a hang tag left up for the key (a refused press shows why) would go on telling the old phase: it goes when the phase does */
  if(actEl.dataset.phase!==phase){try{const T=window.LL&&window.LL.tag;if(T&&T.current&&T.current()===actEl)T.hide();}catch(e){}}
  /* "waiting" is said again on every rival's batch: the key is rebuilt only when what it says changes (each rebuild repaints it) */
  if(phase){actEl.style.display="";const sig=phase+"\u0001"+JSON.stringify(o);
    if(actEl.dataset.phase!==phase||o.force||(phase==="waiting"&&actEl._pSig!==sig)){PA.primary(actEl,phase,o);actEl._pSig=sig;}}else actEl.style.display="none";}
function quiet(on){hudEl.classList.toggle("quiet",on);}
/* End Turn pressed and the table has not answered yet (a quarter's close can take seconds on the server): the key stays
   seated with the kit's busy dots and "Filing…" under its label, and takes no second press (aria-busy: the kit's press
   cycle and Space ignore it) until the board shows the answer. index.ts turns it on at the press and off when it next
   decides the key from the view (or on a refusal). */
let keyHeld=false;
function pending(on,html){
  if(on){if(keyHeld||actEl.dataset.phase!=="end")return;keyHeld=true;if(html!=null)setPrompt(html,"end");
    PA.primary(actEl,"end",{busy:true,ready:false,instant:true,sub:"Filing…",aria:"End Turn: filing, waiting for the table"});actEl._pSig=null;actEl.classList.add("is-dots");return;}
  if(!keyHeld)return;keyHeld=false;
  // the key may have moved on meanwhile (a rival's turn, a card): only a key still showing the pending state is put back
  if(actEl.dataset.phase==="end"&&actEl.getAttribute("aria-busy")==="true"){actEl.classList.remove("is-dots");PA.primary(actEl,"end",{instant:true});actEl._pSig=null;}}
let rattleV=null;const rattleStop=()=>{if(rattleV&&rattleV.stop)try{rattleV.stop();}catch(e){}rattleV=null;};
/* the Roll key's own cup rattle and throw are replaced by the game's: these listeners run before the kit's and keep the roll for the page */
actEl.addEventListener("ll-press",e=>{if(actEl.dataset.phase!=="roll")return;e.stopImmediatePropagation();
  actEl.classList.toggle("is-shaking",!reduced&&!INSTANT);PA.lever(actEl,22,150,"cubic-bezier(.2,.8,.2,1)");rattleStop();if(!INSTANT)rattleV=sfx.rattle();});
actEl.addEventListener("ll-cancel",()=>{rattleStop();actEl.classList.remove("is-shaking");});
actEl.addEventListener("ll-commit",e=>{const ph=actEl.dataset.phase;
  if(ph==="roll"){e.stopImmediatePropagation();rattleStop();actEl.classList.remove("is-shaking");PA.lever(actEl,0,240,"cubic-bezier(.34,1.32,.64,1)");primary("roll");}
  else if(ph==="end")primary("end");});
/* a card the player may put aside (the rescue sheet, an offer slip, a note) gives way to the key: pressing Roll or End
   Turn puts it aside and acts, instead of doing nothing while the key looks live */
function primary(ph){if(anyOpen()&&!(H.yieldPanel&&H.yieldPanel()))return;hideTag();setHover(-1);
  if(ph==="roll"){setPrompt("Rolling…","throw");}
  H.onPrimary(ph);}
/* Space anywhere on the board works the big key: down seats it (and rattles the cup), up commits it */
let spaceHeld=false;
const quietHud=()=>hudEl.classList.contains("quiet");
function keyLive(){const ph=actEl.dataset.phase;return actEl.style.display!=="none"&&(ph==="roll"||ph==="end")&&!quietHud()&&!anyOpen();}
function spaceDown(){if(!keyLive())return false;spaceHeld=PA.press(actEl);return true;}
/* ---------- the dice: two flat reels in a brass plate above the Roll lever (#dicePlate), the latest throw and its total.
   The reels always spin down to their faces, with animations on or off (the player asked for the roll to be seen):
   the left reel stops at 1.3 s, the right at 1.8 s, a transform only. Reduced motion or spin false: set at once.
   Driven by the engine's core/diceRolled (a, b): the plate only shows it. */
const PIPXY={1:[[50,50]],2:[[28,28],[72,72]],3:[[28,28],[50,50],[72,72]],4:[[28,28],[72,28],[28,72],[72,72]],
  5:[[28,28],[72,28],[50,50],[28,72],[72,72]],6:[[28,26],[72,26],[28,50],[72,50],[28,74],[72,74]]};
const dieSvg=n=>`<svg class="dw-face" viewBox="0 0 100 100" aria-hidden="true"><rect x="6" y="6" width="88" height="88" rx="14" fill="#f6efdc" stroke="#3a2a17" stroke-width="3"/><rect x="11" y="11" width="78" height="78" rx="10" fill="none" stroke="rgba(107,74,43,.28)" stroke-width="1.5"/>${
  PIPXY[n].map(([x,y])=>n===1?`<circle cx="${x}" cy="${y}" r="11" fill="#9b2b1f"/>`:`<circle cx="${x}" cy="${y}" r="8.5" fill="#2b2118"/>`).join("")}</svg>`;
const DW_STEP=70, DW_TOP=18; /* a face is 64 px with 6 px between; the face in the 100 px window sits 18 px down, its neighbours peek above and below */
const dwPrev=n=>(n+4)%6+1, dwNext=n=>n%6+1;
let DICEN=0;
/* o.who: a rival's name ("Ashgrove’s throw"); o.spin false: set the faces at once; o.sound false: silent */
function throwDice(a,b,o={}){return new Promise(res=>{const pl=$("#dicePlate");if(!pl){res();return;}DICEN++;const my=DICEN;
  const wins=$$(".dw-win",pl),lbl=$(".dw-lbl",pl),tot=$(".dw-tot",pl),note=$(".dw-note",pl);
  const spin=!reduced&&o.spin!==false;
  const dbl=a===b;
  lbl.textContent=o.who?`${o.who}’s throw`:"Your throw";
  pl.setAttribute("aria-label",`${o.who?o.who+"’s":"Your"} throw: ${a} and ${b}, ${a+b}${dbl?", doubles":""}`);
  const sum=()=>{tot.textContent=String(a+b);note.textContent=dbl?"Doubles":"squares";note.classList.toggle("is-dbl",dbl);};
  pl.hidden=false;
  if(!spin){wins.forEach((w,k)=>{const n=k?b:a,s=w.firstElementChild;s.getAnimations().forEach(x=>x.cancel());
      s.innerHTML=dieSvg(dwPrev(n))+dieSvg(n)+dieSvg(dwNext(n));s.style.transform=`translateY(${DW_TOP-DW_STEP}px)`;});
    sum();if(o.sound!==false)snd("dice",{volume:.6});res();return;}
  tot.textContent="";note.textContent="";note.classList.remove("is-dbl");
  if(o.sound!==false)sfx.tumble();
  const R=rng((my*977+a*31+b*7)>>>0);let left=wins.length;
  wins.forEach((w,k)=>{const n=k?b:a,s=w.firstElementChild,len=16+k*6;s.getAnimations().forEach(x=>x.cancel());
    /* the reel: faces counting up to n, one more below it */
    let f=(n+Math.floor(R()*6))%6+1;const seq=[];for(let i=0;i<len;i++){seq.push(f);f=dwNext(f);}
    seq[len-1]=dwPrev(n);seq.push(n,dwNext(n));
    s.innerHTML=seq.map(dieSvg).join("");
    const from=`translateY(${DW_TOP-DW_STEP}px)`,to=`translateY(${DW_TOP-DW_STEP*len}px)`;s.style.transform=to;
    const an=s.animate([{transform:from},{transform:to}],{duration:1300+k*500,easing:"cubic-bezier(.12,.55,.22,1.02)"});
    const fin=()=>{if(--left>0)return;if(my===DICEN)sum();res();};
    an.onfinish=fin;an.oncancel=fin;
    /* a page the system has hidden may hold its animations: the reels still land, on a timer */
    later(()=>{if(an.playState==="running"||an.playState==="paused")an.finish();},1300+k*500+700);});});}
/* the plate keeps the latest throw until the next one: nothing to take off the table */
function clearDice(){const sp=$("#spot");try{if(sp&&framed<0)sp.classList.remove("on");}catch(e){}}
let WALK=null;
/* a token walks the Ring square by square (the engine's move: from, steps). speed scales the step (rivals at the fast pace);
   opt.force walks with animations off too, opt.step sets the ms a square; finishWalk() lands it at once (Space skips to your turn) */
function walk(k,from,n,opt={}){return new Promise(res=>{const t=state.tokens[k];if(!t){res();return;}
  if(WALK)finishWalk();
  if(reduced||(INSTANT&&!opt.force)||opt.instant||n<=0){t.sq=(from+Math.max(0,n))%40;t.s=restOf(t.sq);placeRibbonTokens();if(INSTANT&&n>0)markLanding(k);kick();res();return;}
  const sp=Math.max(.2,opt.speed||1),step=(opt.step||(opt.fast?200:300)*sp)*(n>12?.6:1);
  t.sq=from;WALK={k,from,n,t0:performance.now()+120*sp,step,i:0,res,f:from};state.walk={k,cur:restOf(from),hop:0};kick();
  if(opt.follow){FOLLOW=()=>tokenWorld(k);const[x,y]=tokenWorld(k);camTo(x,y,FIT.z*1.42,700);later(()=>{if(WALK)camTw=null;},720);}});}
/* animations off: a token is put down on its square at once (a jump or a walk alike), and where it landed is marked */
function putDown(k,sq){const t=state.tokens[k];if(!t)return;if(WALK)finishWalk();t.sq=sq;t.s=restOf(sq);placeRibbonTokens();markLanding(k);kick();}
/* the landing mark: a still diamond round the token's square, in its ink, for a moment (no motion; it just appears) */
let LANDED=null,landT=0;const LAND_MS=1800;
function markLanding(k){LANDED={k,until:performance.now()+LAND_MS};clearTimeout(landT);landT=later(()=>{LANDED=null;kick();},LAND_MS+20);kick();}
const landedOn=k=>!!LANDED&&LANDED.k===k&&performance.now()<LANDED.until;
function landMark(g,a,b,col){const rx=15,ry=7;for(let i=-rx;i<=rx;i++){const dy=Math.round((rx-Math.abs(i))*ry/rx);
    for(const y of[b-dy,b+dy]){g.fillStyle="#1d1c18";g.fillRect(a+i,y+1,1,1);g.fillStyle=col;g.fillRect(a+i,y,1,1);}}
  g.fillStyle=C.brass;[[0,-ry],[0,ry],[-rx,0],[rx,0]].forEach(([x,y])=>g.fillRect(a+x-1,b+y-1,2,2));}
function finishWalk(){const W=WALK;if(!W)return;const t=state.tokens[W.k];t.sq=(W.from+W.n)%40;t.s=restOf(t.sq);state.walk=null;WALK=null;placeRibbonTokens();W.res();}
function updateWalk(now){const W=WALK;if(!W)return;if(now<W.t0)return;const el=(now-W.t0)/W.step;const i=Math.floor(el),f=el-i;
  if(i>=W.n){finishWalk();return;}
  if(i>W.i){W.i=i;if(W.k===ME)sfx.hop(i);else LLK.sfx.room(()=>sfx.hop(i));}
  const a=restOf((W.from+i)%40);let b=restOf((W.from+i+1)%40);if(b<a)b+=PER;const e=f<.5?2*f*f:1-2*(1-f)*(1-f);
  state.walk.cur=(a+(b-a)*e)%PER;state.walk.hop=Math.sin(Math.PI*f)*6;W.f=W.from+i+e;placeRibbonTokens();}

/* ---------- 13. focus on a lot: the camera frames it, the room dims round it (for the moment cards) ---------- */
function miniPlinth(wc,own,lv,opt={}){const W=opt.w||64,sc=W/120,h=Math.round(92*sc);const top="#d8ceb2",ink=wc,dk=shade(wc,.72);
  const bh=[0,14,24,34,46][lv]||0;let b="";
  if(bh){b=`<path d="M40 ${60-bh} L60 ${69-bh} L80 ${60-bh} L60 ${51-bh}Z" fill="#efe6cf" stroke="#2b2a26" stroke-width="1.4"/><path d="M40 ${60-bh} L60 ${69-bh} L60 69 L40 60Z" fill="#cfc2a0" stroke="#2b2a26" stroke-width="1.4"/><path d="M60 ${69-bh} L80 ${60-bh} L80 60 L60 69Z" fill="#a89a78" stroke="#2b2a26" stroke-width="1.4"/>`;}
  const flag=own>=0?`<path d="M30 58 V24" stroke="#231a14" stroke-width="2.4" stroke-linecap="round"/><path d="M30 25 Q40 22 48 26 L43 31 L48 36 Q40 33 30 35Z" fill="${PCOL[own]}" stroke="#18100a" stroke-width="1.2"/><circle cx="30" cy="23" r="2.4" fill="#e2c375" stroke="#3d2b0e"/>`:"";
  const hl=opt.hl?`<path d="M60 38 L110 61 L60 84 L10 61Z" fill="none" stroke="#e2b04e" stroke-width="3" stroke-dasharray="6 4"/>`:"";
  return`<svg viewBox="0 0 120 92" width="${W}" height="${h}" aria-hidden="true"><path d="M60 40 L108 62 L60 84 L12 62Z" fill="${top}" stroke="#2b2a26" stroke-width="1.4"/><path d="M12 62 L60 84 L60 91 L12 69Z" fill="${ink}" stroke="#2b2a26" stroke-width="1.4"/><path d="M60 84 L108 62 L108 69 L60 91Z" fill="${dk}" stroke="#2b2a26" stroke-width="1.4"/>${b}${flag}${hl}</svg>`;}
function spotOn(i){const[x,y]=lotStagePt(i);const s=$("#spot");s.style.setProperty("--sx",x+"px");s.style.setProperty("--sy",y+"px");s.classList.add("on");}
function spotOff(){$("#spot").classList.remove("on");}
function frameLot(i,cardSide=true){const z=FIT.z*1.62,[x,y]=sqWorld(i,30);camTo(x-(cardSide?620-960:0)/z,y-(560-540)/z,z,900);}
let framed=-1;
/* animations off: is a lot on the screen? (At the whole-board camera every lot is; only a zoomed-in camera loses one.) */
function lotInSight(i){const[x,y]=lotStagePt(i);return x>=24&&x<=1896&&y>=24&&y<=1056;}
let cutTo=false;
function focusLot(i){framed=i;focusSq=i;
  if(INSTANT){clearDice(true);if(!lotInSight(i)){frameLot(i);cutTo=true;}zoomUI();spotOn(i);kick();return;}
  frameLot(i);later(()=>{if(framed===i)spotOn(i);},reduced?0:620);}
function unfocus(){if(framed<0&&focusSq<0)return;framed=-1;focusSq=-1;spotOff();
  if(INSTANT){if(cutTo)camHome(0);cutTo=false;zoomUI();kick();return;}
  camHome(1000);later(zoomUI,1050);}
/* animations off: the camera shows square i, cutting home only if it is out of sight */
function reveal(i){if(!INSTANT){camHome(1000);return;}if(!lotInSight(i)){camHome(0);zoomUI();}}

/* ---------- 17. doors, keys ---------- */
/* the three doors are kit v2 .ll-door: the Book's ledger edge, the Post's letter slot and seal, the Bourse's live tape */
$("#doorsHost").outerHTML=LB.tpl.door({id:"doorBook",kind:"book",cls:"door",attrs:'data-key="B"'})+LB.tpl.door({id:"doorPost",kind:"post",cls:"door",attrs:'data-key="P"'})+
  LB.tpl.door({id:"doorBourse",kind:"bourse",cls:"door",attrs:'data-key="T"',body:"The day’s quotes from the Bourse floor."});
LB.init($("#hud"));
$("#menuBtn").addEventListener("ll-commit",()=>{hideTag();H.openMenu($("#menuBtn"));});
$("#doorBook").addEventListener("ll-commit",()=>{hideTag();H.openBook($("#doorBook"));});
$("#doorPost").addEventListener("ll-commit",()=>{hideTag();H.openPost($("#doorPost"));});
$("#doorBourse").addEventListener("ll-commit",()=>{hideTag();H.openBourse($("#doorBourse"));});
/* keyboard grammar: M (mute), Esc and the focus voice belong to the kit; the screen keys are this page's */
const pressKey=el=>{if(el)LB.press(el,"key");};
addEventListener("keydown",e=>{if(e.metaKey||e.ctrlKey||e.altKey)return;const k=e.key;const t=e.target;
  if(t&&(t.tagName==="INPUT"||t.tagName==="TEXTAREA"||t.isContentEditable))return;
  if(H.panelOpen())return;                         /* a panel (moment card, Book, Post) owns the keys while it is up */
  if(e.repeat&&/^[bptBPT+=\-_0fF]$/.test(k))return;
  if(UIO.street){if(k==="-"||k==="_"||k==="0"||k==="Home")exitStreet();return;}
  if(k==="b"||k==="B"){e.preventDefault();pressKey($("#doorBook"));return;}
  if(k==="p"||k==="P"){e.preventDefault();pressKey($("#doorPost"));return;}
  if(k==="t"||k==="T"){pressKey($("#doorBourse"));return;}
  if(k===" "){const a=document.activeElement;if(a&&a!==document.body&&a!==actEl&&a.matches&&a.matches("button,[role=button],[role=tab]")&&!a.classList.contains("tile"))return;
    if(!keyLive())return;                          /* not the player's move: the game's Space skips the rivals' turns */
    e.preventDefault();if(e.repeat)return;spaceDown();return;}
  if(k==="+"||k==="="){pressKey($("#zIn"));return;}if(k==="-"||k==="_"){pressKey($("#zOut"));return;}if(k==="0"||k==="Home"){pressKey($("#zFit"));return;}if(k==="f"||k==="F"){pressKey($("#zFind"));return;}});
/* a HUD control can keep the focus (the Book door, when the Book closes and hands focus back to its opener): Space is still
   the big key's while the key is live, so Space after closing the Book rolls instead of opening the Book again. The same
   for an event marker: leaving the street hands the focus back to its marker, and Space there must roll, not dive into
   the street again (Enter and a click still open it) */
addEventListener("keydown",e=>{if(e.key!==" "||e.metaKey||e.ctrlKey||e.altKey)return;const a=document.activeElement;
  if(!a||a===document.body||a===actEl||!(hudEl.contains(a)||evLayer.contains(a)))return;
  if(!keyLive())return;e.preventDefault();e.stopImmediatePropagation();if(e.repeat)return;spaceDown();},true);
addEventListener("keyup",e=>{if(e.key!==" "||!spaceHeld)return;e.preventDefault();spaceHeld=false;PA.release(actEl,true);});
/* ---------- 19. city events: brass markers over the wards, and the street view (INGAME_UI §4.1) ---------- */
const PS=window.PorthavenStreet||null;
/* engraved glyphs, 34 x 34; each moves a little, and stops under reduced motion */
const EV_ICON={
  picket:`<path class="ev-ink" d="M6 31 H28" style="opacity:.45"/><g class="a-bob"><path class="ev-ink" d="M17 30 V14" style="stroke-width:2.2"/><rect class="ev-paper" x="6.5" y="4.5" width="21" height="11.5" rx="1"/><path class="ev-ink" d="M10 8.6 H24 M10 12.2 H20.5" style="stroke-width:1.5"/></g>`,
  flame:`<g class="a-puff"><circle cx="21" cy="8" r="3.4" fill="#5f5650"/></g><g class="a-puff d2"><circle cx="14" cy="9" r="2.8" fill="#7d746c"/></g>
    <g transform="translate(17 31) scale(1.16) translate(-17 -31)"><path class="a-flick" d="M17 31 C10 30.4 7.6 24 10.8 18.6 C11.8 21.4 13.8 21.6 14 19.4 C13.4 14.4 16.6 11.2 19 8.4 C19 13.6 25.4 15.6 24.4 22.8 C23.8 27.6 21 31 17 31Z" fill="#a3271f" stroke="#2a1c0a" stroke-width="1.4" stroke-linejoin="round"/>
    <path class="a-flick" d="M17 29.6 C14.2 29.2 13.6 25.8 15.6 23.2 C16.1 24.8 17.6 24.8 17.6 22.6 C19.2 24.2 21.1 26.2 20.2 28.2 C19.6 29.2 18.4 29.6 17 29.6Z" fill="#f2c55c"/></g>`,
  bulb:`<path d="M17 4.5 C11 4.5 7.8 9 7.8 13.4 C7.8 17 10.4 19 11.8 21 V24.2 H22.2 V21 C23.6 19 26.2 17 26.2 13.4 C26.2 9 23 4.5 17 4.5Z" fill="#2c2219" stroke="#2a1c0a" stroke-width="1.5"/>
    <path d="M12.6 8.6 Q14.4 6.8 17 6.6" stroke="#8a7a5a" stroke-width="1.1" fill="none" stroke-linecap="round"/>
    <path class="ev-ink" d="M12.4 26.6 H21.6 M13.6 29.4 H20.4"/><path class="a-blink" d="M13.6 15.4 L16.6 11.6 L15.8 15.8 L20.2 13.2" stroke="#f6dc8c" stroke-width="1.5" fill="none" stroke-linejoin="round"/>`,
  boards:`<rect x="7.5" y="5.5" width="19" height="23" rx="1" fill="#3a2a1e" stroke="#2a1c0a" stroke-width="1.5"/><path d="M17 5.5 V28.5 M7.5 17 H26.5" stroke="#6b5a44" stroke-width="1"/>
    <rect x="4.5" y="18.5" width="25" height="4.6" rx="1" fill="#b98a55" stroke="#2a1c0a" stroke-width="1.1" transform="rotate(17 17 20.8)"/>
    <g class="a-swing"><rect x="5" y="9.5" width="24" height="4.6" rx="1" fill="#c99a62" stroke="#2a1c0a" stroke-width="1.1" transform="rotate(-14 7 11.8)"/></g>
    <circle cx="7.4" cy="11.6" r="1" fill="#2a1c0a"/><circle cx="7.6" cy="17.6" r="1" fill="#2a1c0a"/>`,
  crane:`<path class="ev-ink" d="M10 31 V5.5 M5.5 6 H29 M10 11 L16 6 M10 11 L5.5 6 M7 31 H13" style="stroke-width:1.9"/><path class="ev-ink" d="M10 15 L12.6 12.4 M10 19 L12.6 16.4 M10 23 L12.6 20.4 M10 27 L12.6 24.4" style="stroke-width:1.1"/>
    <rect x="5" y="6.4" width="3.6" height="3.4" class="ev-fill"/><g class="a-hook"><path class="ev-ink" d="M24 6 V17" style="stroke-width:1.1"/><rect x="21.4" y="17" width="5.2" height="4.2" rx=".6" fill="#b98a55" stroke="#2a1c0a" stroke-width="1"/></g>`,
  crowd:`<g class="a-jos1"><circle cx="8" cy="15" r="3.2" class="ev-fill"/><path d="M2.6 30 C3 22.4 13 22.4 13.4 30Z" class="ev-fill"/></g>
    <g class="a-jos3"><circle cx="26" cy="15" r="3.2" class="ev-fill"/><path d="M20.6 30 C21 22.4 31 22.4 31.4 30Z" class="ev-fill"/></g>
    <g class="a-jos2"><path d="M20.6 25 L23.2 13.6 L24.6 9.4" fill="none" stroke="#4a3a2a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><circle cx="24.8" cy="8.4" r="2.3" fill="#4a3a2a" stroke="#2a1c0a" stroke-width=".9"/><circle cx="17" cy="16.4" r="3.8" fill="#4a3a2a" stroke="#2a1c0a" stroke-width="1"/><path d="M10.4 31.5 C10.8 22.6 23.2 22.6 23.6 31.5Z" fill="#4a3a2a" stroke="#2a1c0a" stroke-width="1"/></g>`,
  cross:`<circle cx="17" cy="17" r="12.6" fill="#f1e8d0" stroke="#2a1c0a" stroke-width="1.4"/><path class="a-pulse" d="M14 8.6 H20 V14 H25.4 V20 H20 V25.4 H14 V20 H8.6 V14 H14Z" fill="#a3271f" stroke="#5e140e" stroke-width=".9"/>`,
  coat:`<path d="M11.2 10.8 Q11.6 5.4 17 5.4 Q22.4 5.4 22.8 10.8Z" class="ev-fill"/><path d="M6.8 11.6 Q17 8.4 27.2 11.6 Q17 13.4 6.8 11.6Z" class="ev-fill"/><path d="M11.6 10 Q17 8.8 22.4 10" stroke="#8a7a5a" stroke-width=".9" fill="none"/>
    <path d="M13 12.6 Q17 16.4 21 12.6 L21.6 15 Q17 17.6 12.4 15Z" fill="#3a2f26"/><path d="M11.4 15.4 Q17 18.6 22.6 15.4 L26.4 31.5 H7.6Z" class="ev-fill"/>
    <path d="M17 18 V31 M13 18 L15.4 23 M21 18 L18.6 23 M9.6 25.6 H14 M20 25.6 H24.4" stroke="#7a6a4a" stroke-width=".9" fill="none"/><circle class="a-glow" cx="24.4" cy="15.2" r="1.4" fill="#f0a040"/>`};
const SCENE={
  strike:l=>`The picket is out in front of ${l}: placards, a brazier, a speaker on a soapbox, and a constable watching.`,
  fire:l=>`Smoke pours from ${l}. The brigade’s engine is on its way, bell ringing.`,
  arson:l=>`A figure runs from the door of ${l}; then the smoke. The brigade is on its way.`,
  outage:l=>`The lights are out on ${l}: windows dark, the tram stalled, and the Gas & Light linemen up the poles.`,
  blight:l=>`Boarded windows and TO LET boards along ${l}. Litter blows down the gutter.`,
  construction:l=>`Scaffolding is up on ${l}: a crane, a cement mixer and a lorry of bricks.`,
  riot:l=>`A crowd fills the street outside ${l}. A bottle flies, a cart burns, and police whistles sound.`,
  typhoid:l=>`Yellow flags and TYPHOID notices on ${l}. The doctor’s carriage waits at the kerb.`,
  harbourmaster:l=>`A black car idles outside ${l}. Two men in raincoats knock, and the street goes quiet.`};
const EV_KIND={strike:{t:"Tenants’ strike",i:"picket"},fire:{t:"Fire",i:"flame"},arson:{t:"Arson",i:"flame"},outage:{t:"Utility outage",i:"bulb"},blight:{t:"Blight",i:"boards"},
  construction:{t:"Construction",i:"crane"},riot:{t:"Riot",i:"crowd"},typhoid:{t:"Typhoid scare",i:"cross"},harbourmaster:{t:"The Harbourmaster’s visit",i:"coat"}};
/* three kinds of fact come with each marker, all from the engine's view (index.ts builds them):
     ev = {id, type, sq, ward (0-based), seen}   where it is
     H.eventFacts(ev) -> {line, facts:[html]}    what is true now (dates, lots, holders), never what it will cost you
     H.eventLines(ev) -> Docket lines            the actions the engine offers here, greyed ones with its reason */
let EVS=[];
const evWard=ev=>ev.ward;
const nameList=a=>a.length>1?a.slice(0,-1).join(", ")+" and "+a[a.length-1]:(a[0]||"");
function touchesYou(ev){const w=evWard(ev);return wardStreets(w).some(j=>ownerOf(j)===ME)||(ev.sq!=null&&ownerOf(ev.sq)===ME);}
function evInfo(ev){const K=EV_KIND[ev.type]||{t:ev.type,i:"crowd"};const F=H.eventFacts(ev)||{line:"",facts:[]};return{title:K.t,line:F.line,facts:F.facts};}
function blinkSquares(list){if(!list.length)return;const pts=list.map(i=>sqWorld(i,20));const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length,cy=pts.reduce((a,p)=>a+p[1],0)/pts.length;
  camTo(cx,cy,FIT.z*2.1,1000);later(zoomUI,1050);let n=0;const blink=()=>{focusSq=list[n%list.length];n++;kick();if(n<list.length*2+1)later(blink,520);else{focusSq=-1;kick();}};later(blink,700);}

/* the markers float over the event's lot, pinned to its roof */
const evLayer=$("#evLayer");
function spriteTop(o){if(o.topY!=null)return o.topY;const s=o.sp,a=s.alpha||(s.hit(0,0),s.alpha);let top=0;
  outer:for(let y=0;y<s.ih;y++)for(let x=0;x<s.iw;x+=2)if(a[(y*s.iw+x)*4+3]>40){top=y;break outer;}return o.topY=top;}
function evAnchor(ev){const o=boardO[ev.sq],p=PLOT[ev.sq];return[P(p.x0+1.5,p.y0+1.5)[0],o.ry+spriteTop(o)];}
let evKey="";
function buildMarkers(){evKey=EVS.map(e=>e.id+(e.seen?"s":"")).join("|");
  evLayer.innerHTML=EVS.map(ev=>{const K=EV_KIND[ev.type]||{t:ev.type,i:"crowd"},w=evWard(ev),you=touchesYou(ev);
  return`<button class="evm" type="button" id="evm-${ev.id}" aria-label="${esc(K.t)} in ${esc(WARDS[w].n)}${you?", which touches your deeds":""}: see the street"><span class="bob">${you&&!ev.seen?`<span class="ring"></span>`:""}<span class="md"><svg viewBox="0 0 34 34" aria-hidden="true">${EV_ICON[K.i]}</svg></span>${you?`<span class="you" aria-hidden="true" style="background:${PCOL[ME]}"></span>`:""}<span class="pin"></span></span></button>`;}).join("");
  EVS.forEach(ev=>{const el=$("#evm-"+ev.id);ev.el=el;ev.px=null;
    liveTag(el,()=>{if(anyOpen()||ST.busy||ST.quiet)return{};const I=evInfo(ev);return{t:I.title,v:`${WARDS[evWard(ev)].n} · ${sqName(ev.sq)}`,d:`${I.line}${I.line?". ":""}Press to see the street.`};});
    LLK.press(el,{sound:"click",onCommit:()=>{hideTag();enterStreet(ev.id);}});});
  placeMarkers(true);}
function placeMarkers(force){for(const ev of EVS){const el=ev.el;if(!el)continue;const[wx,wy]=evAnchor(ev);let[sx,sy]=w2s(wx,wy+9);
  const k=Math.round(sx*2)+":"+Math.round(sy*2);if(!force&&k===ev.px)continue;ev.px=k;
  const off=sx<-40||sx>1960||sy<20||sy>1140;el.classList.toggle("off",off);el.style.setProperty("--t",`translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`);el.style.transform=`translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px)`;}}
/* the burning lot smokes in the city, too */
function emitEventSmoke(f){for(const ev of EVS){if(ev.type!=="fire"&&ev.type!=="arson")continue;const[x,y]=evAnchor(ev);
  if(Math.random()<.42*f)particles.push({t:"smoke",x:x-5+Math.random()*10,y:y+6+Math.random()*6,vx:.08+Math.random()*.12,vy:-.34-Math.random()*.16,life:120,c:Math.random()<.5?"#5a514b":"#776e66",sz:3});
  if(Math.random()<.3*f)particles.push({t:"ember",x:x-4+Math.random()*8,y:y+10,vx:(Math.random()-.5)*.2,vy:-.45-Math.random()*.3,life:26,c:Math.random()<.5?"#f0a040":"#e0582c"});}}

/* the street view: the ward side-on, with the event playing out (street/street.js), its lots in their real state */
const streetEl=$("#street"),stCv=$("#stCv");const ST={on:false,full:false,busy:false,ev:null,w:-1,wheel:0,hov:-1,lots:[]};
function lotFor(j){const o=ownerOf(j);return{name:sqName(j),level:levelOf(j),owner:o>=0?PCOL[o]:null,mortgaged:mortOf(j),underConstruction:!!(LOTX[j]&&LOTX[j].build)};}
function streetState(w){const ws=wardStreets(w);
  return{ward:w+1,lots:ws.map(lotFor),season:state.season,timeOfDay:({morning:"day",evening:"dusk"})[state.time]||state.time||"day",weather:state.weather==="fair"?"auto":(state.weather||"auto"),
    events:EVS.filter(e=>evWard(e)===w).map(e=>({type:e.type,lot:ws.indexOf(e.sq),id:e.id}))};}
function enterStreet(id){const ev=EVS.find(e=>e.id===id);if(!ev||ST.busy||UIO.street)return;
  if(!PS){slip("The street view could not be loaded.");return;}
  if(H.busy()){slip("Finish this move first; then the street.");return;}
  hideTag();setHover(-1);ST.busy=true;ST.busyAt=performance.now();ST.wantOut=false;ST.ev=ev;ST.w=evWard(ev);ST.wheel=0;UIO.street=true;H.seen(ev);
  sfx.dive();cityAudio(.3);H.streetOpened(streetEl);
  FOLLOW=null;const[x,y]=evAnchor(ev);camTo(x,y+60,Math.min(Z_MAX,FIT.z*5.2),reduced?0:1150,true);
  stageEl.classList.add("diving");hudEl.inert=true;evLayer.inert=true;
  later(()=>{mountStreet(ev);streetEl.setAttribute("aria-hidden","false");streetEl.classList.add("on");},reduced?0:640);
  later(()=>{ST.full=true;},reduced?0:1300);
  // (the card is built in a try: whatever goes wrong drawing it, the way back to the city must stay open)
  later(()=>{try{streetEl.classList.add("ready");showStreetCard(ev);}catch(e){console.error("[board] the street card",e);}finally{ST.busy=false;ST.busyAt=0;ST.on=true;if(ST.wantOut){ST.wantOut=false;later(()=>exitStreet(),0);}}},reduced?0:1050);}
function mountStreet(ev){const w=evWard(ev),st=streetState(w);ST.lots=wardStreets(w);
  PS.mount(stCv,{state:st,sound:!LLK.audio.muted,volume:.5,onLotHover:i=>stHover(i),onLotClick:i=>stHover(i,true)});PS.setState({});
  const rects=PS.lotRects(),k=ST.lots.indexOf(ev.sq);ST.focalX=rects[k]?rects[k].plaqueX:.5;stCv.style.setProperty("--ox",(ST.focalX*100).toFixed(1)+"%");
  stTags(ev,rects);}
function stTags(ev,rects){const w=evWard(ev);rects=rects||PS.lotRects();
  $("#stTags").innerHTML=rects.map((r,n)=>{const j=ST.lots[n],o=ownerOf(j),lv=levelOf(j);
    return`<div class="stag${j===ev.sq?" focal":""}" id="stag${n}" data-x="${(r.plaqueX*1920).toFixed(0)}" data-y="${Math.max(70,r.y*1080-14).toFixed(0)}" style="left:${(r.plaqueX*1920).toFixed(0)}px;top:${Math.max(70,r.y*1080-14).toFixed(0)}px;--wc:${WARDS[w].c}"><b>${esc(sqName(j))}</b><span>${o>=0?`<i class="sw" style="background:${PCOL[o]}"></i>${o===ME?"Yours":esc(whoName(o))}${mortOf(j)?" · mortgaged":""}`:"For sale · "+fl(H.board[j].price)}<span class="pp">${[0,1,2,3].map(q=>`<i class="${q<lv?"on":""}"></i>`).join("")}</span></span></div>`;}).join("");
  placeStreetTags();}
function stHover(i,click){if(i===ST.hov&&!click)return;ST.hov=i;$$(".stag.hov").forEach(t=>t.classList.remove("hov"));if(i>=0){const t=$("#stag"+i);t&&t.classList.add("hov");}try{PS.setHighlight(i);}catch(e){}}
let stCard=null;
/* the card's buttons are the engine's Docket lines for this ward and lot (greyed lines keep the engine's reason),
   plus the offer slip for a rival's lot (the moments screen) and the way back */
function stCardHTML(ev,I,lines,CX,PH){const w=evWard(ev),ws=wardStreets(w);
  const minis=ws.map(j=>`<span title="${esc(sqName(j))}">${miniPlinth(WARDS[w].c,ownerOf(j),levelOf(j),{w:50,hl:j===ev.sq})}</span>`).join("");
  const scene=SCENE[ev.type]?SCENE[ev.type](sqName(ev.sq)):"";
  const o=ownerOf(ev.sq),offer=o>=0&&o!==ME&&o<NSEAT&&H.canOffer(o);
  /* edition 3: CX, the crisis card's answers (each key beside its terms, index.ts builds them); PH, the telephone key */
  const btns=(CX?[CX.html]:lines.map((d,n)=>actHTML({id:"sta-"+n,label:d.label+(d.cost?` · ${fl(d.cost)}`:""),cls:n?"ll-act--sec ll-act--sm":(lines.length>2?"ll-act--sm":""),tag:d.label,d:d.available===false?(d.reason||""):(d.hint||"")})))
    .concat(offer?[actHTML({id:"sta-offer",label:`Make ${whoName(o)} an offer`,cls:"ll-act--sec ll-act--sm",tag:`An offer for ${sqName(ev.sq)}`,d:`Opens the deal sheet for ${whoName(o)}.`})]:[])
    .concat(PH?[actHTML({id:"sta-phone",label:PH.label,cls:"ll-act--sec ll-act--sm",tag:PH.tag,d:PH.d})]:[])
    .concat([actHTML({id:"sta-back",label:CX?CX.close:"Back to the city",cls:"ll-act--sec ll-act--sm",key:"Esc"})]);
  return`<div class="ek"><span>Ward ${ROMAN[w]} · ${esc(WARDS[w].n)} · ${esc(cap(state.season))}</span><span class="hold">You hold<span id="stCash"></span></span></div><h2 id="stTitle">${esc(I.title)}</h2><p class="scene">${esc(scene)}</p>
    <div class="foryou"><span class="pl">${minis}</span><p>${I.facts.join(" ")}</p></div>
    <div class="preview" id="stPv"></div>
    <div class="cardbtns">${btns.join("")}</div>
    <div class="ll-target" id="stTarget"><span class="ll-target__cap">Stamp here</span></div>
    <div class="inner"></div>`;}
function tagAttrs(o){return[o.tag&&`data-tag="${esc(o.tag)}"`,o.d&&`data-tag-d="${esc(o.d)}"`].filter(Boolean).join(" ");}
function actHTML(o){const ic=o.icon&&PA.icons[o.icon]?PA.icons[o.icon].replace("<svg",'<svg class="ll-act__icon"'):"";
  const kc=o.key?`<kbd class="ll-keycap">${o.key==="ret"?PA.icons.ret:esc(o.key)}</kbd>`:"";
  return`<button type="button" class="ll-act${o.cls?" "+o.cls:""}" id="${o.id}" ${tagAttrs(o)}>${ic}<span class="ll-act__label">${esc(o.label)}</span>${kc}</button>`;}
const cap=s=>s?s[0].toUpperCase()+s.slice(1):s;
function setPv(html){const p=$("#stPv");if(p)p.innerHTML=html;}
function showStreetCard(ev){const CX=H.crisisCard?H.crisisCard(ev):null,PH=H.phoneFor?H.phoneFor(ev):null;const I=evInfo(ev),lines=CX?CX.lines:(H.eventLines(ev)||[]);if(stCard&&stCard.parentNode)stCard.parentNode.removeChild(stCard);
  stCard=document.createElement("div");stCard.className="card stui"+(ST.focalX>.56?" lft":"");stCard.id="stCard";if(lines.length>1)stCard.classList.add("acts3");stCard.dataset.surface="paper";stCard.setAttribute("data-focal","");stCard.setAttribute("role","group");stCard.setAttribute("aria-labelledby","stTitle");
  if(CX)stCard.classList.add("has-cx");
  stCard.innerHTML=stCardHTML(ev,I,lines,CX,PH);$("#stCardHost").appendChild(stCard);sfx.paper();$("#stCash").dataset.s="";setOdo($("#stCash"),fl(G.cash[ME]||0));
  setPv(lines[0]?esc(lines[0].available===false?(lines[0].reason||""):(lines[0].hint||"")):"");
  lines.forEach((d,n)=>{const b=$("#sta-"+n);if(!b)return;PA.build(b);const pv=()=>setPv(esc(d.available===false?(d.reason||""):(d.hint||"")));b.addEventListener("pointerenter",pv);b.addEventListener("focus",pv);
    if(d.phone){b.addEventListener("ll-commit",()=>H.phone(d.phone,b));return;}
    if(d.available===false){PA.disable(b,d.reason||"Not available now");return;}
    b.addEventListener("ll-commit",async()=>{if(ST.busy||stCard.dataset.running)return;stCard.dataset.running="1";$$("#stCard .cardbtns .ll-act").forEach(x=>PA.disable(x,"One thing at a time: the last decision is still being filed."));
      const r=await H.propose(d.action);
      if(stCard){delete stCard.dataset.running;if(r&&r.ok){impress(stCard,"Filed","green",72,82,-6);sfx.stamp();}else{setPv(esc(r&&r.message||"Refused"));}
        later(()=>{if(UIO.street&&ST.ev===ev&&ST.on)refreshStreet();},reduced?0:700);}});});
  const of=$("#sta-offer");if(of){PA.build(of);of.addEventListener("ll-commit",()=>{const o=ownerOf(ev.sq);H.offer(o,ev.sq,of);});}
  const ph=$("#sta-phone");if(ph&&PH){PA.build(ph);ph.addEventListener("ll-commit",()=>H.phone(PH.arg,ph));}
  const bk=$("#sta-back");if(bk){PA.build(bk);bk.addEventListener("ll-commit",()=>exitStreet());}
  placeStreetTags();
  later(()=>{const f=$("#stCard .cardbtns button.ll-act:not([aria-disabled=true])")||$("#sta-back");f&&f.focus({preventScroll:true});},reduced?0:420);}
/* the view moved on while the street was open: the lots, the card and its Docket lines follow it */
function refreshStreet(){if(!UIO.street||!ST.on||!ST.ev)return;const ev=EVS.find(e=>e.id===ST.ev.id);
  try{PS.setState({lots:ST.lots.map(lotFor),events:EVS.filter(e=>evWard(e)===ST.w).map(e=>({type:e.type,lot:ST.lots.indexOf(e.sq),id:e.id}))});}catch(e){}
  stTags(ST.ev);
  if(!ev){if(stCard){stCard.dataset.done="1";$("#stTitle").textContent="The street is quiet again";stCard.querySelector(".scene").textContent="";const fy=stCard.querySelector(".foryou");if(fy)fy.style.display="none";setPv("");
      stCard.querySelector(".cardbtns").innerHTML=actHTML({id:"staBack",label:"Back to the city",key:"Esc"});const b=$("#staBack");PA.build(b);b.addEventListener("ll-commit",()=>exitStreet());b.focus({preventScroll:true});}return;}
  ST.ev=ev;showStreetCard(ev);}
/* a name tag that would sit under the caption card drops to just below it */
function placeStreetTags(){if(!stCard)return;const cw=stCard.offsetWidth,ch=stCard.offsetHeight,L=stCard.classList.contains("lft"),cx0=L?48:1920-48-cw,cx1=cx0+cw,cy1=(L?136:48)+ch;
  $$(".stag").forEach(t=>{const x=+t.dataset.x,y=+t.dataset.y,w=t.offsetWidth,h=t.offsetHeight;let ty=y;
    if(x+w/2>cx0-12&&x-w/2<cx1+12&&y-h<cy1+12)ty=cy1+16+h;t.style.top=ty+"px";});}
function exitStreet(then){const L=(window.__stLog=window.__stLog||[]);L.push("exit "+(performance.now()|0)+" street="+UIO.street+" busy="+ST.busy+" at="+(ST.busyAt|0));if(L.length>40)L.shift();if(!UIO.street)return;
  // already on the way out
  if(ST.busy&&!ST.busyAt)return;
  // Back or Esc while the dive is still under way: remembered, and the street closes as soon as the dive lands (a dive
  // that never finished, a timer lost, must not keep the street shut either)
  if(ST.busy&&performance.now()-ST.busyAt<2500){ST.wantOut=true;return;}
  ST.wantOut=false;
  ST.busy=true;ST.busyAt=0;ST.on=false;ST.full=false;hideTag();sfx.dive();cityAudio(1);
  if(stCard){stCard.classList.add("out");}streetEl.classList.remove("ready");streetEl.classList.add("leaving");streetEl.classList.remove("on");
  FOLLOW=null;camTo(FIT.cx,FIT.cy,FIT.z,reduced?0:1150,true);later(()=>{stageEl.classList.remove("diving");hudEl.inert=false;evLayer.inert=false;},reduced?0:520);
  later(()=>{try{PS.destroy();}catch(e){}if(stCard){if(stCard.parentNode)stCard.parentNode.removeChild(stCard);stCard=null;}$("#stTags").innerHTML="";streetEl.classList.remove("leaving");streetEl.setAttribute("aria-hidden","true");
    const ev=ST.ev;UIO.street=false;ST.busy=false;ST.ev=null;ST.hov=-1;H.streetClosed(streetEl);buildMarkers();later(zoomUI,reduced?0:520);
    if(typeof then==="function")then();else{const m=ev&&EVS.find(e=>e.id===ev.id);const el=m&&m.el;ST.quiet=true;(el||actEl).focus({preventScroll:true});ST.quiet=false;}},reduced?0:720);}
streetEl.addEventListener("wheel",e=>{e.preventDefault();if(!ST.on)return;if(e.deltaY>0){ST.wheel+=e.deltaY;if(ST.wheel>90)exitStreet();}else ST.wheel=0;},{passive:false});
/* the plaque is a kit v2 .ll-sec: the kit wires the ones in the page at DOMContentLoaded. A solo game builds the board
   before that, but a room game builds it after the lobby, so there the plaque was never wired: its press never
   committed and Back did nothing. It is wired here, whenever the board is built */
LB.init(streetEl);
$("#stBack").addEventListener("ll-commit",()=>exitStreet());

/* ---------- 20. sync: the board takes the engine's view (the model index.ts builds from it). No rule is decided here ---------- */
const CITY_INK="#857860";
let seatSig="",tapeSig="",lastSeason="",sealN=-1;
const sameLot=(a,b)=>a&&b&&a.own===b.own&&a.lv===b.lv&&!!a.mort===!!b.mort&&!!a.build===!!b.build;
function sync(M,opt={}){
  const sig=M.seats.map(s=>s.id+s.ink+s.name+s.portrait).join("|")+"/"+M.me;
  NSEAT=M.seats.length;ME=M.me;
  NAMES=M.seats.map(s=>s.name);SHORT=M.seats.map(s=>s.short||s.name);PCOL=M.seats.map(s=>s.ink).concat([CITY_INK]);
  OWN.length=0;M.seats.forEach(s=>OWN.push({n:s.name,c:s.ink}));OWN.push({n:"The city",c:CITY_INK});
  G.seatIds=M.seats.map(s=>s.id);G.portraits=M.seats.map(s=>s.portrait);G.grade=M.seats.map(s=>s.grade);G.gone=M.seats.map(s=>!!s.gone);
  if(!opt.keepCash){G.cash=M.seats.map(s=>s.cash);cashGen++;}
  while(state.tokens.length<NSEAT){const k=state.tokens.length;state.tokens.push({k,s:restOf(0),sq:0});}
  state.tokens.length=NSEAT;
  M.seats.forEach((s,k)=>{const t=state.tokens[k];t.gone=!!s.gone;if(!(WALK&&WALK.k===k)&&t.sq!==s.pos){t.sq=s.pos;t.s=restOf(s.pos);}});
  state.active=M.active;
  // the season follows the engine's quarter; a new season repaints the city
  const season=SEASONS[(M.quarterOfYear||1)-1]||"spring";
  const wardSig=state.ward.join(",");
  M.wardCond.forEach((c,w)=>{state.ward[w]=c||"normal";});
  const repaint=booted&&(season!==lastSeason||sig!==seatSig);
  state.season=season;
  // the lots: owner, level, mortgage, construction (the scaffold), each repainted only when it changed
  const changed=[];
  for(let i=0;i<40;i++){if(!ownable(i))continue;const n=M.lots[i]||{own:-1,lv:0,mort:false,build:false},o=LOTX[i];
    if(sameLot(o,n))continue;const newOwner=!o||o.own!==n.own;LOTX[i]={own:n.own,lv:n.lv,mort:!!n.mort,build:!!n.build};
    if(isStreet(i))state.lot[i]={lv:n.lv,own:n.own,build:n.build?1:0,mort:n.mort?1:0};
    if(newOwner&&n.own>=0&&booted&&opt.animate!==false&&!INSTANT)flagRise[i]=performance.now();
    changed.push([i,newOwner&&n.own>=0&&booted]);}
  if(wardSig!==state.ward.join(","))for(let i=0;i<40;i++)if(isStreet(i)&&!changed.some(c=>c[0]===i))changed.push([i,false]);
  if(booted){
    if(repaint){lastSeason=season;seatSig=sig;buildGround();order.forEach(o=>{o.topY=null;});buildStatic();changed.forEach(([i,pop])=>updateTile(i,pop));}
    else changed.forEach(([i,pop])=>{if(isStreet(i))refreshSquare(i);updateTile(i,pop&&opt.animate!==false);});
  }else{lastSeason=season;seatSig=sig;}
  G.q=M.quarterOfYear;G.year=M.year;G.turn=M.round;G.turns=M.rounds;G.baseBp=M.baseBp;
  EVS=M.events.map(e=>{const old=EVS.find(x=>x.id===e.id);return Object.assign(old||{},e);});
  if(!booted)return;
  renderDate();
  if(!opt.keepCash)setOdo($("#cash"),fl(G.cash[ME]||0));
  const me=M.seats[ME];
  if($("#rating b").textContent!==(me.grade||"")){$("#rating b").textContent=me.grade||"";$("#rating").dataset.len=String((me.grade||"").length);$("#rating").setAttribute("aria-label",`Credit grade ${me.grade||""}`);}
  if(sig!==plateSig)youPlate(M);
  renderRivals();
  if($$(".rtok").length!==NSEAT){ribbonTokens();}
  placeRibbonTokens();
  const ek=EVS.map(e=>e.id+(e.seen?"s":"")).join("|");if(ek!==evKey&&!UIO.street)buildMarkers();
  if(sealN!==(M.unread||0)){sealN=M.unread||0;LB.seal($("#doorPost"),sealN);}
  const ts=JSON.stringify(M.quotes);if(ts!==tapeSig&&M.quotes.length){tapeSig=ts;LB.tape($("#doorBourse"),M.quotes);}
  if(UIO.street)refreshStreet();
  kick();}
let plateSig="";
function youPlate(M){plateSig=M.seats.map(s=>s.id+s.ink+s.name+s.portrait).join("|")+"/"+M.me;const me=M.seats[ME];
  const plate=$("#youPlate");plate.style.setProperty("--p0",me.ink);
  $("#youName").textContent=me.name;$("#youName").style.color=me.ink;
  liveTag(plate,()=>({t:`You · ${NAMES[ME]}`,v:`${fl(G.cash[ME]||0)} · grade ${G.grade[ME]||""}`,d:"Cash in hand and your credit grade."}));
  const host=$("#youPor");host.innerHTML="";const c=portraitCanvas(me.portrait||"avatar-topper",72,"chip",me.ink);if(c)host.appendChild(c);}

/* ---------- 18. boot ---------- */
let booted=false;
function boot(M){
  sync(M);
  buildGround();buildStatic();computeFit();Object.assign(cam,{cx:FIT.cx,cy:FIT.cy,z:FIT.z});clampCam();booted=true;
  buildRibbon();ribbonTokens();sync(M);
  applyMute(LLK.audio.muted);buildMarkers();cityAudio();
  setPrompt("","roll",{instant:true});actEl.style.display="none";zoomUI();
  kick();
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{LAYV++;kick();for(let i=0;i<40;i++)tileX[i]=$("#rt"+i).offsetLeft+$("#rt"+i).offsetWidth/2;placeRibbonTokens();});
  const v=$("#loadveil");if(v){v.classList.add("out");later(()=>v.parentNode&&v.parentNode.removeChild(v),700);}}

return{
  boot,sync,
  get booted(){return booted;},
  setPrompt,quiet,pending,get pendingKey(){return keyHeld;},
  throwDice,clearDice,
  walk,finishWalk,putDown,reveal,get walking(){return!!WALK;},
  moneyIn,moneyOut,chipPt,lotStagePt,stagePt,cashPt:()=>stagePt($("#cash")),slip,floatNum,
  /* the engine's event says a deed changed: show it now, before the view (the view then agrees) */
  setLot(i,n,o={}){const old=LOTX[i];LOTX[i]={own:n.own,lv:n.lv,mort:!!n.mort,build:!!n.build};if(isStreet(i)){state.lot[i]={lv:n.lv,own:n.own,build:n.build?1:0,mort:n.mort?1:0};refreshSquare(i);}
    const nu=(!old||old.own!==n.own)&&n.own>=0;if(nu&&o.flag!==false&&!INSTANT)flagRise[i]=performance.now();updateTile(i,nu||!!o.build);kick();},
  adjustCash(k,d){if(!d)return;if(k===ME)setCash(ME,(G.cash[ME]||0)+d,d<0?"minus":"plus");else{G.cash[k]=(G.cash[k]||0)+d;renderRivals();}},
  room(fn){try{LLK.sfx.room(fn);}catch(e){}},
  sfx,snd,
  focusLot,unfocus,get framed(){return framed;},camHome,flyTo,blinkSquares,
  follow(k){if(k==null){FOLLOW=null;return;}FOLLOW=()=>tokenWorld(k);},
  setActive(k){state.active=k;renderRivals();placeRibbonTokens();kick();},
  get streetOpen(){return UIO.street;},exitStreet,enterStreet,
  /* for the play-through's diagnostics: the street view's own state */
  streetState(){return{street:UIO.street,busy:ST.busy,busyAt:ST.busyAt||0,wantOut:!!ST.wantOut,on:ST.on,ev:ST.ev&&ST.ev.id,now:performance.now()|0,log:(window.__stLog||[]).slice(-8)};},
  impress,
  debug:{state,cam,FIT,G,LOTX,get EVS(){return EVS;},boardO,w2s,sqWorld,
    /* for an off-screen art audit: the cached vivid layer and its origin, the plots, the world-to-pixel map, the static scene */
    get layerV(){return layerV;},PAD,PLOT,P,statics},
};
}
