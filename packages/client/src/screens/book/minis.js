// @ts-nocheck
/* The Book's pixel miniatures: the city's own lot sprites, standing on their plinths.
   The sprite code below is the Porthaven world engine's, copied nearly verbatim from the board (src/screens/board/city.js,
   itself the mock-up's docs/ingame.html): utilities, palette and ward styles, the raster helpers and Spr, the five building
   levels, trees, and the plinths. Only the factory at the end is new: miniSprite(square, {level, ownColor, season, build}).
   It draws; it never decides anything about the game. */
export function createMinis(){
"use strict";
let PLINTH_NEXT=null;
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

const N=64, TOP=200, OX=N*16;
/* plots of the forty squares (3x3 tiles). "y": street on the plot's +y side; "x": street on its +x side (mirrored sprite) */
const PLOT={};
[[1,44,45],[2,41,45],[3,38,45],[4,35,45],[5,30,43],[6,27,43],[7,24,43],[8,18,43],[9,15,43],
 [21,14,11],[22,17,11],[23,23,11],[24,26,11],[25,29,11],[26,34,13],[27,37,13],[28,40,13],[29,43,13]].forEach(([i,x0,y0])=>PLOT[i]={x0,y0,o:"y"});
[[11,9,43],[12,9,40],[13,9,37],[14,9,34],[15,9,31],[16,9,28],[17,9,25],[18,9,22],[19,9,19],
 [31,46,18],[32,46,21],[33,46,24],[34,46,27],[35,48,33],[36,48,36],[37,48,39],[38,48,42],[39,48,45]].forEach(([i,x0,y0])=>PLOT[i]={x0,y0,o:"x"});
PLOT[0]={x0:53,y0:50,o:"y"};PLOT[10]={x0:9,y0:48,o:"x"};PLOT[20]={x0:9,y0:11,o:"y"};PLOT[30]={x0:51,y0:13,o:"y"};
function plotOf(i){return PLOT[i];}
const CORNER_PT={0:[52,49],10:[13,47],20:[13,15],30:[50,17]};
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
function lotSprite(o){ // o:{lv,style,own,seed,season,cond,build,mir}
  const s=new Spr(3,3,178,o.mir),st=STY[o.style],R=rng(o.seed*7+o.lv*131+1),env=o,oc=o.own>=0&&OWN[o.own]?OWN[o.own].c:null,blight=o.cond==="blight";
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
function oldStock(s,o,st,R,oc,env){const k=st.k,wall=weathered(pick(R,st.walls)),shut=weathered(pick(R,["#4f6f5a","#6b4a2b","#5a5a6a","#7a5a3a"]));
  if(k==="docks"){ // derelict bonded warehouse
    const b=box(s,.1,.25,2.9,2.35,0,30,wall,{noTop:true});brickTex(b.L,0,30,wall);brickTex(b.R,0,30,wall);
    windows(b.L,{cols:5,floors:2,z0:7,fh:11,w:3,h:6,blight:true,R,wall});windows(b.R,{cols:3,floors:2,z0:7,fh:11,w:3,h:6,blight:true,R,wall});
    fwin(b.L,1.15,0,11,14,"#241e1a",false);fwin(b.L,1.2,0,3,14,"#5a4030",false);peel(b.L,2,28,wall,R,22,["#6e6050","#9a8a74"]);
    roofRidgeY(s,.1,2.9,.25,2.35,30,13,C.slate,env,"step",wall);roofHoles(s,.1,2.9,.25,2.35,30,13,R,4);
    const[a,bb]=s.p(1.5,2.35,40);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a-1,bb+1,3,1,"#3a2a1e");}
  else if(k==="tannery"){ // the old tannery shed with its vats
    const b=box(s,.15,.9,2.85,2.35,0,17,wall,{noTop:true});brickTex(b.L,0,17,wall);windows(b.L,{cols:5,floors:1,z0:5,fh:10,w:3,h:6,blight:true,R,wall});fwin(b.L,2.2,0,8,11,"#241e1a",false);
    roofRidgeX(s,.15,2.85,.9,2.35,17,10,"#8a4a2a",env,"tri",wall);roofHoles(s,.15,2.85,.9,2.35,17,0,R,0);
    [[.5,.45],[1.2,.45],[1.9,.45]].forEach(([x,y])=>{cylinder(s,x,y,.26,0,6,"#6b4a2b",env.season==="winter"?C.snow:"#4a3a20");});
    chimney(s,2.4,1.2,24,10,"#6e3a2c",{season:"summer"});s.smoke.length=0;}
  else if(k==="foundry"){ // shut workshop with broken north lights
    const b=box(s,.1,.4,2.9,2.4,0,20,wall,{noTop:true});brickTex(b.L,0,20,wall);brickTex(b.R,0,20,wall);windows(b.L,{cols:6,floors:1,z0:5,fh:10,w:3,h:9,blight:true,R,wall});
    for(let q=0;q<3;q++){const y0=.4+q*.67,rc=roofCol(C.slate,env);poly(s.g,[s.p(.1,y0,20),s.p(2.9,y0,20),s.p(2.9,y0+.67,29),s.p(.1,y0+.67,29)],shade(rc,ROOF_DARK));
      poly(s.g,[s.p(.1,y0+.67,29),s.p(2.9,y0+.67,29),s.p(2.9,y0+.67,20),s.p(.1,y0+.67,20)],"#4a5458");for(let i=0;i<6;i++){const[a,bb]=s.p(.3+R()*2.4,y0+.67,21+R()*7);px(s.g,a,bb,2,2,"#1d1814");}}}
  else if(k==="market"||k==="canal"){ // closed shopfronts / faded canal houses
    for(let i=0;i<3;i++){const w=weathered(pick(R,st.walls)),zE=k==="canal"?32:28;const b=box(s,i,.85,i+1,2.5,0,zE,w,{noTop:true});
      windows(b.L,{cols:2,floors:2,z0:STOREY+2,fh:STOREY,w:3,h:5,R,wall:w,shut,shutP:.7,blight:R()<.3});fwin(b.L,.08,0,12,8,"#5a4a3a",false);fline(b.L,4,"#7a6248",.08,.83);
      if(i===2)windows(b.R,{cols:2,floors:3,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.5,R,wall:w,shut,shutP:.8});
      peel(b.L,1,zE,w,R,14);roofRidgeY(s,i,i+1,.85,2.5,zE,11,st.roof,env,st.gable,w);if(i===1)roofHoles(s,i,i+1,.85,2.5,zE,11,R,1);
      if(k==="canal"){const[a,bb]=s.p(i+.5,2.5,zE+8);px(s.g,a,bb,1,1,"#3a2a1e");px(s.g,a,bb+1,1,4,"#2b2a26");}}}
  else if(k==="embassy"||k==="univ"){ // faded townhouse / old lodging house
    const zT=40,b=box(s,.1,.5,2.9,2.4,0,zT,wall,{noTop:true});
    windows(b.L,{cols:6,floors:4,z0:3,fh:STOREY,w:3,h:6,R,wall,shut,shutP:.65});windows(b.R,{cols:4,floors:4,z0:3,fh:STOREY,w:3,h:6,R,wall,shut,shutP:.65});
    peel(b.L,0,zT,wall,R,30);for(let i=0;i<3;i++){let u=.2+R()*2.4,z=zT-2;for(let j=0;j<10;j++){fwin(b.L,u,z,1,1,shade(wall,.62),false);u+=(R()-.5)/16;z-=1;}}
    if(k==="univ"){ivy(b.L,0,zT*.8,R,90);ivy(b.R,0,zT*.6,R,50);}
    const rc=roofCol(st.roof,env),ii=.3;poly(s.g,[s.p(.05,2.45,zT),s.p(2.95,2.45,zT),s.p(2.95-ii,2.45-ii,zT+10),s.p(.05+ii,2.45-ii,zT+10)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
    poly(s.g,[s.p(2.95,2.45,zT),s.p(2.95,.45,zT),s.p(2.95-ii,.45+ii,zT+10),s.p(2.95-ii,2.45-ii,zT+10)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));flatTop(s,.05+ii,.45+ii,2.95-ii,2.45-ii,zT+10,shade(rc,1.1));
    for(let q=0;q<3;q++)fwin(faceL(s,0,3,2.3),.4+q*.85,zT+2,3,5,R()<.5?"#3a3530":C.glass,false);chimney(s,.5,.8,zT+10,6,shade(wall,.8),{season:env.season});}
  else { // Crown Heights: the overgrown villa
    const b=box(s,.5,.6,2.5,2.2,0,22,wall,{noTop:true});windows(b.L,{cols:4,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});windows(b.R,{cols:3,floors:2,z0:3,fh:10,w:3,h:6,R,wall,shut,shutP:.8});
    ivy(b.L,0,22,R,80);ivy(b.R,0,18,R,40);peel(b.L,0,22,wall,R,16);
    const rc=roofCol(C.terra,env),zE=22,zR=32;poly(s.g,[s.p(.4,.5,zE),s.p(2.6,.5,zE),s.p(1.8,1.4,zR),s.p(1.2,1.4,zR)],shade(rc,ROOF_DARK));poly(s.g,[s.p(.4,2.3,zE),s.p(2.6,2.3,zE),s.p(1.8,1.4,zR),s.p(1.2,1.4,zR)],shade(rc,ROOF_LIT));poly(s.g,[s.p(2.6,.5,zE),s.p(2.6,2.3,zE),s.p(1.8,1.4,zR)],shade(rc,.88));
    roofHoles(s,.4,2.6,.6,2.2,zE,6,R,2);[[.25,.3],[2.75,.4],[.3,2.4]].forEach(([x,y],q)=>treeInto(s,x,y,env,R));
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
function terrace(s,st,R,oc,env,blight){
  for(let i=0;i<3;i++){const x0=i*1,x1=i+1,y0=.85,y1=2.5,zE=(R()<.5?27:24)+(st.k==="canal"?3:0),wall=pick(R,st.walls);
    const b=box(s,x0,y0,x1,y1,0,zE,wall,{noTop:true});
    if(st.k==="docks"||st.k==="tannery"||st.k==="foundry")brickTex(b.L,0,zE,wall);
    windows(b.L,{cols:2,floors:2,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall,shutter:st.k==="crown"||st.k==="market"?shade(wall,.7):null});
    fwin(b.L,.18,0,4,8,oc&&i===1?oc:C.door,false);fwin(b.L,.62,2,3,5,C.glass,true);
    if(i===2)windows(b.R,{cols:2,floors:3,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.5,blight,R,wall});
    fline(b.L,STOREY,shade(wall,1.15));
    roofRidgeY(s,x0,x1,y0,y1,zE,11,st.roof,env,st.gable==="none"?"tri":st.gable,wall);
    chimney(s,x0+.62,y0+.25,zE+5,6,shade(wall,.8),env);
    if(oc&&i===1)flag(s,x0+.5,y1,zE+14,oc,9);}}
function tenement(s,st,R,oc,env,blight,wall){
  const bays=st.k==="market"||st.k==="canal"||st.k==="univ"||st.k==="tannery";
  const laundry=(Y,z)=>{const f=faceL(s,.15,2.85,Y);const n=Math.round(f.len*16);for(let i=0;i<n;i++){const[a,b]=f.pt(i/16,z);const sag=Math.round(Math.sin(Math.PI*i/n)*3);px(s.g,Math.round(a),Math.floor(b+sag+.5),1,1,"#2b2a26");if(i%4===2&&env.season!=="winter")px(s.g,Math.round(a),Math.floor(b+sag+1.5),2,3,pick(R,["#efe6cf","#a3271f","#2a3f6b","#e3cc7e","#ffffff"]));}};
  if(bays){for(let i=0;i<3;i++){const w=pick(R,st.walls),zE=45+(i===1?4:0);const b=box(s,i,.5,i+1,2.5,0,zE,w,{noTop:true});
      windows(b.L,{cols:2,floors:4,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall:w});
      if(i===2)windows(b.R,{cols:3,floors:5,z0:2,fh:STOREY,w:3,h:5,u0:.1,u1:1.9,blight,R,wall:w});
      fwin(b.L,.1,0,13,7,"#3a3530",false);fwin(b.L,.18,1,4,5,"#5f7376",true);fwin(b.L,.55,1,4,5,"#5f7376",true);
      if(oc)awning(s,b.L,.05,.95,8,oc);
      roofRidgeY(s,i,i+1,.5,2.5,zE,12,st.roof,env,st.gable,w);chimney(s,i+.6,.8,zE+5,6,shade(w,.8),env);}
    if(st.k==="market"||st.k==="tannery")laundry(2.62,26);
    if(oc)flag(s,1.5,1.5,61,oc,10);return;}
  const zE=45,b=box(s,.05,.6,2.95,2.5,0,zE,wall,{noTop:true});
  if(st.k!=="embassy"&&st.k!=="crown"&&st.k!=="univ")brickTex(b.L,0,zE,wall),brickTex(b.R,0,zE,wall);
  windows(b.L,{cols:6,floors:4,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall,shutter:st.k==="crown"?"#6b7a3c":null});
  windows(b.R,{cols:4,floors:5,z0:2,fh:STOREY,w:3,h:5,blight,R,wall});
  fwin(b.L,.05,0,44,7,"#3a3530",false);for(let k=0;k<4;k++)fwin(b.L,.15+k*.7,1,7,5,"#5f7376",true);
  if(oc)awning(s,b.L,0,2.9,8,oc);
  if(st.k==="docks"||st.k==="foundry")laundry(2.64,30);
  fline(b.L,STOREY,shade(wall,1.15));fline(b.L,zE-1,shade(wall,.75));
  roofRidgeX(s,.05,2.95,.6,2.5,zE,13,st.roof,env,st.gable==="none"?"tri":st.gable,wall);
  // dormers on the street-side slope
  for(let k=0;k<3;k++){const x=.45+k*.9;box(s,x,1.9,x+.32,2.05,zE+2,zE+8,shade(wall,1.05),{top:roofCol(st.roof,env)});fwin(faceL(s,x,x+.32,2.05),.08,zE+3,3,4,C.glass,true);}
  chimney(s,.3,1.0,zE+8,7,shade(wall,.8),env);chimney(s,2.5,1.0,zE+8,7,shade(wall,.8),env);
  if(oc)flag(s,1.5,1.5,zE+13,oc,10);}
function block(s,st,R,oc,env,blight,wall){
  const stone=st.k==="embassy"||st.k==="univ"||st.k==="crown"||st.k==="market",zT=63,col=stone?st.stone:wall;
  const b=box(s,.05,.3,2.95,2.5,0,zT,col,{noTop:true});
  if(!stone){brickTex(b.L,0,zT,col);brickTex(b.R,0,zT,col);}
  windows(b.L,{cols:7,floors:6,z0:STOREY+2,fh:STOREY,w:3,h:5,blight,R,wall:col});
  windows(b.R,{cols:5,floors:7,z0:2,fh:STOREY,w:3,h:5,blight,R,wall:col});
  for(let f=1;f<7;f++)fline(b.L,f*STOREY,shade(col,1.12));
  fwin(b.L,.04,0,45,8,"#3a3530",false);for(let k=0;k<5;k++)fwin(b.L,.14+k*.56,1,6,6,"#5f7376",true);
  awning(s,b.L,0,2.9,9,oc||shade(col,.6));
  // cornice
  box(s,0,.25,3,2.55,zT,zT+3,shade(col,.92),{noTop:true});
  if(stone){ // mansard roof with dormers
    const rc=roofCol(st.roof,env),i=.3;
    poly(s.g,[s.p(0,2.55,zT+3),s.p(3,2.55,zT+3),s.p(3-i,2.55-i,zT+13),s.p(i,2.55-i,zT+13)],shade(rc,lit(s,"+y")?ROOF_LIT:ROOF_DARK));
    poly(s.g,[s.p(3,2.55,zT+3),s.p(3,.25,zT+3),s.p(3-i,.25+i,zT+13),s.p(3-i,2.55-i,zT+13)],shade(rc,lit(s,"+x")?ROOF_LIT:ROOF_DARK));
    flatTop(s,i,.25+i,3-i,2.55-i,zT+13,shade(rc,1.15));
    for(let k=0;k<4;k++)fwin(faceL(s,0,3,2.4),.3+k*.7,zT+5,3,5,C.glass,true);
    if(st.k==="univ"||st.k==="embassy"){cylinder(s,2.62,2.25,.32,10,zT+6,col,null);dome(s,2.62,2.25,.32,zT+6,9,st.k==="univ"?C.copper:st.roof);}
  } else {
    flatTop(s,0,.25,3,2.55,zT+3,env.season==="winter"?C.snow:"#6a6258");
    // roof sign in owner ink or water tank
    if(oc){const f=faceL(s,.6,2.4,1.2);fwin(f,.1,zT+5,1,9,"#2b2a26",false);fwin(f,1.6,zT+5,1,9,"#2b2a26",false);fwin(f,0,zT+9,30,7,oc,false);fline(f,zT+12,C.cream,.2,1.6);}
    else{box(s,.4,.5,.8,.9,zT+3,zT+9,"#6b4a2b");cylinder(s,.6,.7,.28,zT+9,zT+17,"#6b4a2b");}
  }
  if(oc)flag(s,.4,.5,zT+13,oc,12);}
function tower(s,st,R,oc,env,blight){
  const col=st.tower,tiers=[[.1,2.9,.15,2.55,0,58],[.45,2.55,.45,2.25,58,102],[.85,2.15,.8,1.9,102,126],[1.15,1.85,1.05,1.65,126,138]];
  tiers.forEach(([x0,x1,y0,y1,z0,z1],ti)=>{
    const b=box(s,x0,y0,x1,y1,z0,z1,col,{top:env.season==="winter"?C.snow:shade(col,1.12)});
    // vertical piers & glazing strips (Art Deco)
    [b.L,b.R].forEach(f=>{const n=Math.max(2,Math.floor(f.len*16/5));for(let k=0;k<n;k++){const u=f.len*(k+.5)/n-1/32;
      for(let z=z0+(ti?2:STOREY+2);z<z1-4;z+=STOREY){const board=blight&&R()<.4;fwin(f,u,z,2,6,board?"#7a5a3a":C.glass,!board);}
      fwin(f,u+2/16,z0+1,1,z1-z0-3,shade(fcol(f,col),1.12),false);}});
    fline(b.L,z1-1,shade(col,.75));fline(b.R,z1-1,shade(col,.75));});
  const fL=faceL(s,.1,2.9,2.55);fwin(fL,.06,0,44,9,"#2b2a26",false);fwin(fL,1.1,0,12,9,"#c9a54a",false);fwin(fL,1.2,1,9,7,"#5f7376",true);
  // spire & beacon
  pyramid(s,1.5,1.35,.18,138,166,"#9a8f76");const[bx,by]=s.p(1.5,1.35,167);px(s.g,bx-1,by-1,2,2,"#7a2c22");s.beacons.push([bx,by,"#ff5a4a"]);
  // deco fins on crown
  const fc=faceL(s,1.15,1.85,1.65);for(let k=0;k<3;k++)fwin(fc,.12+k*.22,126,1,16,shade(col,1.18),false);
  if(oc){fwin(fL,.25,14,4,30,oc,false);fwin(fL,2.4,14,4,30,oc,false);flag(s,1.5,1.35,138,oc,10);}}
function scaffold(s,lv,env){const H=[0,40,60,76,140][Math.min(4,lv)],g=s.g;
  const L=faceL(s,-.05,3.05,2.58),Rf=faceR(s,.1,2.58,3.05);
  [L,Rf].forEach(f=>{for(let u=0;u<=f.len;u+=.34)fwin(f,u,0,1,H,"#a8884e",false);for(let z=8;z<H;z+=8)fline(f,z,"#7a6038");});
  const hb=faceL(s,0,3,2.98);for(let u=0;u<3;u+=.125)fwin(hb,u,0,1,6,Math.round(u*8)%2?"#e0a020":"#2b2a26",false);
  if(lv>=3){box(s,.25,.25,.4,.4,0,H+26,"#c9a54a",{top:"#8a6a20"});const[a,b]=s.p(.32,.32,H+26);px(g,a-34,b,62,2,"#c9a54a");px(g,a+20,b+2,1,12,"#2b2a26");}}
function treeInto(s,x,y,env,R){const t=treeSprite(env.season,0,Math.floor(R()*4));const[a,b]=s.p(x,y);s.g.drawImage(t.img,a-t.ax,b-t.ay);}
function planter(s,x,y,env){box(s,x-.15,y-.08,x+.15,y+.08,0,3,"#6b4a2b",{top:env.season==="winter"?C.snow:"#5d7838"});}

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
/* ---------- the factory: one lot's sprite at a level, in an owner's ink (cached) ---------- */
const cache=new Map();
function lotMini(sq,o={}){
  const q=SQ[sq];if(!q||q.ward<0)return null;
  const lv=Math.max(0,Math.min(4,o.level|0)),season=o.season||"summer",col=o.ownColor||null,cond=o.cond||"normal",build=!!o.build;
  const key=[sq,lv,season,col,cond,build].join("|");if(cache.has(key))return cache.get(key);
  OWN.length=0;if(col)OWN.push({n:"owner",c:col});
  PLINTH_NEXT=plinthFor(sq);
  let s;try{s=lotSprite({lv,style:q.ward,own:col?0:-1,seed:sq*977+13,season,cond,build,mir:PLOT[sq].o==="x"});}finally{PLINTH_NEXT=null;}
  cache.set(key,s);return s;}
return {lotMini, WARDS, SQ, ROMAN};
}
