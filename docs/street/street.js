/* =====================================================================
   PORTHAVEN STREET — the 2D side-on street scene of Lien & Ledger.
   A plain-JS, dependency-free renderer. Pixel world at 480 x 270, drawn
   for integer scaling (x4 fills a 1920 x 1080 stage).

     PorthavenStreet.mount(canvas, opts)   -> controller
     PorthavenStreet.setState(state)       (partial states merge)
     PorthavenStreet.destroy()

   state = { ward: 1..8,
             lots: [{ name, level 0..4, owner: "#hex" | null, mortgaged, underConstruction }],
             season: "spring"|"summer"|"autumn"|"winter",
             timeOfDay: "dawn"|"day"|"dusk"|"night",
             weather: "auto"|"clear"|"overcast"|"rain"|"storm"|"fog"|"snow",
             events: [{ type, lot?, progress? }] }
   ===================================================================== */
(function(){
"use strict";

const W=480, H=270;
const GY=196;              // foot of the facades, top of the back pavement
const WALK_B=GY+7;         // feet on the back pavement
const KERB=GY+9;           // back kerb
const ROAD=GY+11;          // road surface starts
const LANE=GY+24;          // wheel line of vehicles parked at the back kerb
const RAIL=GY+35;          // tram wheel line
const KERB_N=GY+44;        // near kerb
const WALK_N=GY+55;        // feet on the near pavement
const FORE=GY+58;          // the ward's own foreground (quay, canal, railings)
const WIRE=GY-46;          // tram wire

let g=null;                // the context currently being drawn into
let reduced=false;

/* ---------- tiny drawing kit ---------- */
function R(x,y,w,h,c){ if(!c||w<=0||h<=0) return; g.fillStyle=c; g.fillRect(Math.round(x),Math.round(y),Math.round(w),Math.round(h)); }
function P(x,y,c){ if(!c) return; g.fillStyle=c; g.fillRect(Math.round(x),Math.round(y),1,1); }
function alpha(a,fn){ const o=g.globalAlpha; g.globalAlpha=o*a; fn(); g.globalAlpha=o; }
function line(x0,y0,x1,y1,c){ x0=Math.round(x0);y0=Math.round(y0);x1=Math.round(x1);y1=Math.round(y1);
  const dx=Math.abs(x1-x0),dy=-Math.abs(y1-y0),sx=x0<x1?1:-1,sy=y0<y1?1:-1; let e=dx+dy, n=0;
  g.fillStyle=c; for(;;){ g.fillRect(x0,y0,1,1); if((x0===x1&&y0===y1)||++n>2000) break; const e2=2*e; if(e2>=dy){e+=dy;x0+=sx;} if(e2<=dx){e+=dx;y0+=sy;} } }
function sag(x0,y0,x1,y1,s,c,step){ step=step||1; const n=Math.max(1,Math.abs(x1-x0)); for(let i=0;i<=n;i+=step){ const t=i/n; P(x0+(x1-x0)*t, y0+(y1-y0)*t+Math.sin(t*Math.PI)*s, c); } }
function disc(cx,cy,r,c){ for(let y=-r;y<=r;y++){ const w=Math.floor(Math.sqrt(r*r-y*y)+.35); R(cx-w,cy+y,w*2+1,1,c);} }
function ell(cx,cy,rx,ry,c){ for(let y=-ry;y<=ry;y++){ const w=Math.floor(rx*Math.sqrt(Math.max(0,1-(y*y)/(ry*ry)))+.35); R(cx-w,cy+y,w*2+1,1,c);} }
function hash(a,b,c,d){let h=Math.imul(a|0,374761393)^Math.imul(b|0,668265263)^Math.imul(c|0,1274126177)^Math.imul(d|0,2246822519);h=Math.imul(h^(h>>>13),3266489917);h^=h>>>16;return (h>>>0)/4294967296;}
function shade(hex,f){ const n=parseInt(hex.slice(1),16); let r=n>>16,gg=(n>>8)&255,b=n&255; r=Math.min(255,Math.max(0,Math.round(r*f))); gg=Math.min(255,Math.max(0,Math.round(gg*f))); b=Math.min(255,Math.max(0,Math.round(b*f))); return "#"+((1<<24)|(r<<16)|(gg<<8)|b).toString(16).slice(1); }
function mix(a,b,t){ const A=parseInt(a.slice(1),16),B=parseInt(b.slice(1),16); const r=Math.round((A>>16)+((B>>16)-(A>>16))*t), gg=Math.round(((A>>8)&255)+(((B>>8)&255)-((A>>8)&255))*t), bb=Math.round((A&255)+((B&255)-(A&255))*t); return "#"+((1<<24)|(r<<16)|(gg<<8)|bb).toString(16).slice(1); }
function pick(arr,h){ return arr[Math.min(arr.length-1,Math.floor(h*arr.length))]; }
function clamp(v,a,b){ return v<a?a:v>b?b:v; }
function ease(t){ t=clamp(t,0,1); return t<.5?2*t*t:1-Math.pow(-2*t+2,2)/2; }
function easeOut(t){ t=clamp(t,0,1); return 1-(1-t)*(1-t); }
function noise1(x,s){ const i=Math.floor(x), f=x-i, a=hash(i,s,7,1), b=hash(i+1,s,7,1); const u=f*f*(3-2*f); return a+(b-a)*u; }

/* ---------- a 3x5 pixel font for signs, placards and notices ---------- */
const FONT={A:"010101111101101",B:"110101110101110",C:"011100100100011",D:"110101101101110",E:"111100110100111",F:"111100110100100",G:"011100101101011",H:"101101111101101",
I:"111010010010111",J:"001001001101010",K:"101101110101101",L:"100100100100111",M:"101111111101101",N:"110101101101101",O:"010101101101010",P:"110101110100100",
Q:"010101101110011",R:"110101110101101",S:"011100010001110",T:"111010010010010",U:"101101101101111",V:"101101101101010",W:"101101111111101",X:"101101010101101",
Y:"101101010010010",Z:"111001010100111","0":"111101101101111","1":"010110010010111","2":"110001010100111","3":"110001010001110","4":"101101111001001",
"5":"111100110001110","6":"011100111101111","7":"111001010010010","8":"111101111101111","9":"111101111001110","!":"010010010000010",".":"000000000000010",
"-":"000000111000000","&":"010101010101011","'":"010010000000000","ƒ":"011010111010110","/":"001001010100100",":":"000010000010000"};
const WIDE={M:"1000111011101011000110001",N:"1000111001101011001110001",W:"1000110001101011101110001"};
function gw(ch){ return ch===" "?2:WIDE[ch]?6:4; }
function textW(s){ let w=0; for(const ch of String(s).toUpperCase()) w+=gw(ch); return Math.max(0,w-1); }
function txt(s,x,y,c,center){ s=String(s).toUpperCase(); if(center) x-=Math.floor(textW(s)/2); g.fillStyle=c;
  for(const ch of s){ if(ch===" "){x+=2;continue;} const wd=WIDE[ch]; if(wd){ for(let i=0;i<25;i++) if(wd[i]==="1") g.fillRect(Math.round(x+i%5),Math.round(y+(i/5|0)),1,1); x+=6; continue; }
    const gl=FONT[ch]; if(gl) for(let i=0;i<15;i++) if(gl[i]==="1") g.fillRect(Math.round(x+i%3),Math.round(y+(i/3|0)),1,1); x+=4; } }
function placard(cx,y,s,bg,fg,border){ const w=textW(s)+4; R(cx-w/2-(border?1:0),y-(border?1:0),w+(border?2:0),9+(border?2:0),border); R(cx-w/2,y,w,9,bg); txt(s,cx-w/2+2,y+2,fg); return w; }

/* ---------- palettes ---------- */
const INK={paper:"#efe6cf",cream:"#e6dcc0",ink:"#2b2a26",soft:"#5a5446",red:"#a3271f",blue:"#2a3f6b",green:"#2f4f3a",brass:"#c9a54a",brassDk:"#8a6a2a",
  glass:"#3e4c56",glassHi:"#7f949a",slate:"#55606a",slateDk:"#434c55",terra:"#a5502f",terraDk:"#8a3f24",copper:"#6fa08c",snow:"#eef1ec",snowSh:"#cfd8e0",
  wood:"#7a5a3a",woodDk:"#5a4028",iron:"#2b2a26",soot:"#231e1b",lamp:"#ffd27a",win:"#f2c45a",winHi:"#f6e3a0"};
const SKIN=["#e3c6a2","#d8b08a","#c4966e","#9c6e4a","#ecd2b4","#b88460"];
const HAIR=["#2b2018","#4a3020","#6a4a2a","#8a6a3a","#1d1c18","#9a9a92"];

/* The eight wards. Colours match the isometric city (porthaven-map.html). */
const WARDS=[null,
 {n:"The Docks",k:"docks",c:"#5d6b74",streets:["Wharf Row","Chandler's Lane"],
   walls:["#9a5b42","#8a6a52","#7e4634","#a8826a","#6f5a4c"],roof:"#55606a",stone:"#b4a78e",tower:"#a8705a",tex:"brick",trim:"#d8cdb0",door:"#3d5a48",
   folk:["docker","sailor","docker","lady","gent","docker","fishwife"]},
 {n:"Tannery Hill",k:"tannery",c:"#8a5a3c",streets:["Tanner's Yard","Hide Street","Lime Kiln Road"],
   walls:["#a05a40","#8f4a36","#b07050","#96654a"],roof:"#5d4038",stone:"#b8a48a",tower:"#b07a5a",tex:"brick",trim:"#cdbf9e",door:"#4a3a2a",
   folk:["tanner","worker","tanner","lady","worker","child"]},
 {n:"Old Market",k:"market",c:"#6b7a3c",streets:["Corn Exchange","Fishmonger's Row","Guildhall Lane"],
   walls:["#d4a24c","#d98c6c","#8fb8ac","#e3cc7e","#cf7f5f"],roof:"#b4563a",stone:"#d8c8a0",tower:"#d8c49a",tex:"stucco",trim:"#efe6cf",door:"#6b2f2a",
   folk:["lady","shopper","gent","shopper","worker","child","lady"]},
 {n:"Foundry Quarter",k:"foundry",c:"#4a4a52",streets:["Bellows Street","Anvil Row","Smelter's Way"],
   walls:["#7e4634","#6e4a3c","#8a5a48","#75503e"],roof:"#3d464e",stone:"#9a8e78",tower:"#8e6a58",tex:"brick",trim:"#b8ab90",door:"#2f3a44",
   folk:["smith","worker","smith","worker","lady","child"]},
 {n:"Canal District",k:"canal",c:"#3c6b6b",streets:["Lock Street","Barge Walk"],
   walls:["#8fb8ac","#e6d8b4","#d98c6c","#c79aa8","#a8c0d0","#9a5b42"],roof:"#7a4a34",stone:"#d4c6a4",tower:"#c9bfa6",tex:"brick",trim:"#f3eedf",door:"#2f4a66",
   folk:["clerk","lady","gent","bargee","lady","clerk"]},
 {n:"University Heights",k:"univ",c:"#5a4a7a",streets:["Scholar's Gate","Observatory Rise","Lyceum Crescent"],
   walls:["#cdb48a","#d8c49a","#c9bea4","#bca983"],roof:"#55606a",stone:"#d2c29c",tower:"#d6c9a8",tex:"stone",trim:"#e8dcc0",door:"#4a3a5a",
   folk:["student","student","don","lady","student","gent"]},
 {n:"Embassy Row",k:"embassy",c:"#7a3c4a",streets:["Consulate Square","Legation Walk","Ambassador's Mile"],
   walls:["#ece4d0","#e6d8b4","#ddd2bc","#f0e8d6","#e2cfc4"],roof:"#55606a",stone:"#e4dcc6",tower:"#e8e0cc",tex:"stucco",trim:"#fbf6e8",door:"#2b2a26",
   folk:["diplomat","lady","diplomat","chauffeur","lady","gent"]},
 {n:"Crown Heights",k:"crown",c:"#9a7a2c",streets:["Crown Terrace","Sovereign Parade"],
   walls:["#e3b878","#e09a74","#ecd5a8","#d4a24c","#efe6cf"],roof:"#b4563a",stone:"#e6d2a8",tower:"#e2cfa4",tex:"stucco",trim:"#fbf6e8",door:"#2f4f3a",
   folk:["nanny","gent","lady","gent","lady","gardener"]}];
const ROMAN=["","I","II","III","IV","V","VI","VII","VIII"];

/* ---------- people ----------
   person(x, footY, o): a 14-pixel figure. Returns {hx, hy} for the forward hand. */
const KIND={
  gent:{hat:"bowler",hatC:"#1d1c18",coat:["#3a3530","#4a4038","#2f3a44","#5a4028"],shirt:"#e6dcc0"},
  clerk:{hat:"bowler",hatC:"#1d1c18",coat:["#3a3a40","#2f3a44","#4a4038"],shirt:"#e6dcc0"},
  diplomat:{hat:"top",hatC:"#141310",coat:["#1d1c18","#24232a","#2a2730"],shirt:"#f3eedf",long:true},
  don:{hat:"mortar",hatC:"#141310",coat:["#1d1c18"],shirt:"#e6dcc0",long:true},
  student:{hat:"mortar",hatC:"#1d1c18",coat:["#24232a","#2b2a30"],shirt:"#e6dcc0",long:true},
  lady:{lady:true,hat:"cloche",hatC:["#a3271f","#2b2a26","#2f6b6b","#6b4a2b","#5a3f7a"],coat:["#2f6b6b","#7a2f45","#5a3f7a","#2a3f6b","#8a6a3a","#6b7a3c"]},
  shopper:{lady:true,hat:"scarf",hatC:["#c8402e","#e3cc7e","#6b7a3c"],coat:["#6b4a2b","#4a5a3a","#7a5a3a"],basket:true},
  fishwife:{lady:true,hat:"scarf",hatC:["#e6dcc0","#a3271f"],coat:["#2a3f6b","#3d5a48"],apron:"#e6dcc0"},
  nanny:{lady:true,hat:"cloche",hatC:["#2b2a26"],coat:["#2a3f6b","#3a3a40"],apron:"#f3eedf",pram:true},
  nurse:{lady:true,hat:"nurse",hatC:"#f3eedf",coat:["#5a6e8a"],apron:"#f3eedf"},
  worker:{hat:"cap",hatC:["#4b3a34","#3a3530","#5a5040"],coat:["#2a3f6b","#4b3a34","#5a5040","#3d4a3a"]},
  docker:{hat:"cap",hatC:["#3a3530","#4b3a34"],coat:["#4a4038","#2a3f6b","#5a4a3a"],sack:true},
  sailor:{hat:"sailor",hatC:"#f3eedf",coat:["#1f2a44"],shirt:"#f3eedf"},
  bargee:{hat:"cap",hatC:["#2b2a26"],coat:["#3d5a48","#6b2f2a"]},
  tanner:{hat:"cap",hatC:["#4b3a34"],coat:["#5a4a3a","#6b5a3a"],apron:"#7a5a3a"},
  smith:{hat:"cap",hatC:["#2b2a26"],coat:["#3a3530","#2b2a26"],apron:"#4a3a2a",sooty:true},
  chauffeur:{hat:"peak",hatC:"#2b2a26",coat:["#2f4f3a","#2b2a26"]},
  gardener:{hat:"cap",hatC:["#6b5a3a"],coat:["#4a5a3a"],apron:"#7a6a4a"},
  police:{hat:"helmet",hatC:"#1a2238",coat:["#1f2a44"],shirt:"#1f2a44",buttons:"#c9c9c0"},
  fireman:{hat:"fire",hatC:"#d2ad58",coat:["#262b3c"],buttons:"#d2ad58",belt:"#d2ad58"},
  doctor:{hat:"top",hatC:"#141310",coat:["#1d1c18"],shirt:"#f3eedf",long:true,bag:true},
  lineman:{hat:"cap",hatC:["#2b2a26"],coat:["#5a6a7a"],belt:"#6b4a2b"},
  inspector:{hat:"fedora",hatC:"#4a4a44",coat:["#6a6a62","#5a5a54"],shirt:"#e6dcc0"},
  raincoat:{hat:"fedora",hatC:"#1d1c18",coat:["#7a6a4a","#6a5e44"],long:true,belt:"#4a3e2a",collar:true},
  guard:{hat:"bearskin",hatC:"#141310",coat:["#a3271f"],belt:"#f3eedf",buttons:"#d2ad58",legs:"#1d1c18"},
  child:{child:true,hat:"cap",hatC:["#4b3a34","#2a3f6b"],coat:["#6b4a2b","#3d5a48","#7a2f45"]},
  striker:{hat:"cap",hatC:["#3a3530","#4b3a34","#2b2a26"],coat:["#4b3a34","#3a3530","#5a4a3a","#2a3f6b","#4a4038"]},
  rioter:{hat:"cap",hatC:["#3a3530","#2b2a26","#4b3a34"],coat:["#4a4038","#3a3530","#5a4a3a","#6b2f2a","#2a3f6b"]},
  royal:{hat:"plume",hatC:"#f3eedf",coat:["#2a3f6b"],buttons:"#d2ad58"},
  queen:{lady:true,hat:"feather",hatC:"#9ab0c8",coat:["#9ab0c8"]}
};
function resolve(kind,seed){ const k=KIND[kind]||KIND.gent; const o={kind}; for(const key in k){ const v=k[key]; o[key]=Array.isArray(v)?pick(v,hash(seed,key.length,3,9)):v; }
  o.skin=pick(SKIN,hash(seed,1,2,3)); o.hair=pick(HAIR,hash(seed,2,2,3)); return o; }
const PEOPLE_CACHE={};
function look(kind,seed){ const key=kind+"|"+seed; return PEOPLE_CACHE[key]||(PEOPLE_CACHE[key]=resolve(kind,seed)); }

function person(x,fy,o){
  x=Math.round(x); fy=Math.round(fy);
  const d=o.dir<0?-1:1, k=o.look, pose=o.pose||"stand", f=o.f||0, coat=o.coat||k.coat, skin=k.skin;
  const walking = pose==="walk"||pose==="run"||pose==="march"||pose==="carry"||pose==="pram";
  const ph = walking ? (f%2) : 0;
  if(k.child){ // a smaller figure, 10 px
    const lc=shade(coat,.7);
    if(ph){ P(x-2,fy-1,lc); P(x+1,fy-1,lc); R(x-1,fy-2,1,1,lc); R(x+1,fy-2,1,1,lc); } else { R(x-1,fy-2,1,2,lc); R(x+1,fy-2,1,2,lc); }
    R(x-1,fy-6,3,4,coat); R(x-1,fy-9,3,3,skin); R(x-1,fy-10,3,1,k.hatC); P(x+d*2,fy-9,k.hatC);
    if(pose==="wave"){ P(x+d*2,fy-7,skin); P(x+d*2,fy-8-(f%2),skin); if(o.flag){ R(x+d*2+(d>0?0:-2),fy-12-(f%2),3,2,o.flag);} }
    return {hx:x+d*2,hy:fy-5};
  }
  const legC=k.legs||shade(coat,.62), shoe="#151410";
  // legs
  if(pose==="sit"){ /* hidden */ }
  else if(k.lady){
    const sk="#b89a80";
    if(ph){ P(x-2,fy-1,shoe); P(x+1,fy-1,shoe); P(x-1,fy-2,sk); P(x+1,fy-2,sk); } else { P(x-1,fy-1,shoe); P(x+1,fy-1,shoe); P(x-1,fy-2,sk); P(x+1,fy-2,sk); }
  } else if(pose==="climb"){
    const a=f%2; R(x-1,fy-3,1,2,legC); R(x+1,fy-3+a,1,2,legC); P(x-1,fy-1,shoe); P(x+1,fy-1+a,shoe);
  } else if(ph){ P(x-1,fy-3,legC); P(x+1,fy-3,legC); P(x-1,fy-2,legC); P(x+1,fy-2,legC); P(x-2,fy-1,shoe); P(x+2,fy-1,shoe); }
  else { R(x-1,fy-3,1,2,legC); R(x+1,fy-3,1,2,legC); P(x-1,fy-1,shoe); P(x+1,fy-1,shoe); P(x+1+(d>0?1:-3),fy-1,null); }
  // body
  if(pose!=="sit"){
    if(k.lady){ R(x-1,fy-9,3,4,coat); R(x-2,fy-5,5,3,coat); P(x-2,fy-3,shade(coat,.8)); P(x+2,fy-3,shade(coat,.8)); if(k.apron){ R(x-1+(d>0?0:0),fy-8,3,5,k.apron); } }
    else { R(x-2,fy-9,5,6,coat); if(k.long){ R(x-2,fy-3,5,1,coat); }
      R(x-2,fy-9,1,5,shade(coat,.85)); if(k.shirt){ P(x,fy-9,k.shirt); P(x,fy-8,k.shirt); if(k.kind==="gent"||k.kind==="clerk"||k.kind==="diplomat") P(x,fy-8,"#7a2f45"); }
      if(k.apron) R(x-1,fy-7,3,4,k.apron); if(k.belt) R(x-2,fy-5,5,1,k.belt); if(k.buttons){ P(x,fy-7,k.buttons); P(x,fy-5,k.buttons); }
      if(k.collar){ P(x-2,fy-10,coat); P(x+2,fy-10,coat); }
      if(k.sooty) P(x+1,fy-6,"#1d1c18"); }
  } else { R(x-2,fy-9,5,4,coat); if(k.shirt){P(x,fy-9,k.shirt);} if(k.buttons) P(x,fy-7,k.buttons); }
  // head
  R(x-1,fy-12,3,3,skin); P(x-d,fy-12,k.hair); P(x-d,fy-11,shade(skin,.86));
  if(o.hanky) { P(x+d,fy-10,"#f3eedf"); P(x,fy-10,"#f3eedf"); }
  if(o.cig){ P(x+d*2,fy-10,o.glowCig?"#ff8a3a":"#d9d2c0"); }
  // hat
  const hc=k.hatC;
  switch(k.hat){
    case "bowler": R(x-1,fy-14,3,1,hc); R(x-2,fy-13,5,1,hc); break;
    case "top": R(x-1,fy-16,3,3,hc); R(x-2,fy-13,5,1,hc); break;
    case "cap": R(x-1,fy-13,3,1,hc); P(x+d*2,fy-13,hc); break;
    case "peak": R(x-1,fy-14,3,1,hc); R(x-1,fy-13,3,1,"#1d1c18"); P(x+d*2,fy-13,"#1d1c18"); break;
    case "fedora": R(x-1,fy-14,3,1,hc); R(x-2,fy-13,5,1,hc); P(x,fy-14,shade(hc,.7)); break;
    case "mortar": R(x-2,fy-14,5,1,hc); R(x-1,fy-13,3,1,hc); P(x+d*2,fy-13,"#c9a54a"); break;
    case "cloche": R(x-1,fy-14,3,1,hc); R(x-2,fy-13,4+(d>0?1:0),1,hc); P(x-d*2,fy-12,hc); break;
    case "scarf": R(x-1,fy-13,3,1,hc); P(x-d,fy-12,hc); P(x-d*2,fy-11,hc); break;
    case "nurse": R(x-1,fy-14,3,2,hc); P(x,fy-14,"#a3271f"); break;
    case "sailor": R(x-1,fy-13,3,1,hc); P(x-d*2,fy-13,"#1f2a44"); break;
    case "helmet": P(x,fy-16,hc); R(x-1,fy-15,3,2,hc); R(x-2,fy-13,5,1,hc); P(x,fy-14,"#c9c9c0"); break;
    case "fire": R(x-1,fy-15,3,2,hc); R(x-2,fy-13,5,1,hc); P(x-d*2,fy-12,hc); P(x,fy-16,shade(hc,.8)); P(x-d,fy-15,"#f0d892"); break;
    case "bearskin": R(x-1,fy-17,3,4,hc); R(x-2,fy-15,5,2,hc); break;
    case "plume": R(x-1,fy-14,3,1,"#e8e0cc"); R(x-2,fy-13,5,1,"#d2ad58"); P(x,fy-15,"#f3eedf"); P(x+d,fy-16,"#a3271f"); break;
    case "feather": R(x-1,fy-14,3,1,hc); R(x-2,fy-13,5,1,hc); P(x-d,fy-15,"#f3eedf"); P(x-d*2,fy-16,"#f3eedf"); break;
  }
  // arms and hands
  const sl=shade(coat,.8); let hx=x+d*2, hy=fy-5;
  switch(pose){
    case "walk": case "march": case "run": { const sw=ph?1:0; P(x+d*(2+sw),fy-5,skin); P(x-d*(2+sw),fy-5,skin); hx=x+d*(2+sw); break; }
    case "wave": { const up=(f%2); P(x+d*3,fy-9,sl); P(x+d*3,fy-10,sl); P(x+d*(3+up),fy-11,skin); hx=x+d*(3+up); hy=fy-11;
        if(o.flag){ P(hx,fy-12,"#5a4028"); P(hx,fy-13,"#5a4028"); R(hx+(d>0?0:-3),fy-15-up,3,2,o.flag); P(hx+(d>0?1:-2),fy-15-up,"#f3eedf"); }
        P(x-d*2,fy-5,skin); break; }
    case "fist": { const up=(f%2); P(x+d*3,fy-9,sl); P(x+d*3,fy-10-up,sl); P(x+d*3,fy-11-up,skin); hx=x+d*3; hy=fy-11-up; break; }
    case "sign": { P(x+d*2,fy-8,skin); P(x-d*1,fy-8,skin); hx=x+d*2; hy=fy-8; break; }
    case "throw": { const ph2=o.throwT||0; if(ph2<.5){ P(x-d*3,fy-10,sl); P(x-d*4,fy-11,skin); hx=x-d*4; hy=fy-11; } else { P(x+d*3,fy-9,sl); P(x+d*4,fy-9,skin); hx=x+d*4; hy=fy-9; } break; }
    case "knock": { const k2=o.knockUp?1:0; P(x+d*3,fy-8,sl); P(x+d*(3+k2),fy-8,skin); hx=x+d*(3+k2); hy=fy-8; break; }
    case "point": { P(x+d*3,fy-8,sl); P(x+d*4,fy-8,skin); hx=x+d*4; hy=fy-8; break; }
    case "hose": { P(x+d*2,fy-7,skin); P(x+d*3,fy-7,skin); hx=x+d*3; hy=fy-7; break; }
    case "climb": { const a=f%2; P(x-1,fy-11-a,skin); P(x+1,fy-11-(1-a),skin); hx=x+1; hy=fy-11; break; }
    case "hammer": { const a=f%2; if(a){ P(x+d*3,fy-10,sl); P(x+d*3,fy-11,skin); R(x+d*3-(d>0?0:1),fy-13,2,1,"#5a5a5a"); P(x+d*3,fy-12,"#6b4a2b"); }
        else { P(x+d*3,fy-7,skin); R(x+d*4-(d>0?0:1),fy-7,2,1,"#5a5a5a"); } hx=x+d*3; hy=fy-8; break; }
    case "carry": { R(x-2,fy-14,5,2,o.load||"#9a7a4a"); P(x-d*2,fy-12,skin); hx=x; hy=fy-14; break; }
    case "write": { R(x+d*2-(d>0?0:1),fy-8,2,3,"#efe6cf"); P(x+d*2,fy-8,"#6b4a2b"); P(x+d*1,fy-7,skin); hx=x+d*2; hy=fy-8; break; }
    case "look": { P(x+d*2,fy-5,skin); P(x+d*1,fy-11,skin); hx=x+d*2; break; }
    case "warm": { P(x+d*3,fy-7,skin); P(x+d*3,fy-6,skin); hx=x+d*3; hy=fy-7; break; }
    case "pram": { P(x+d*3,fy-7,skin); hx=x+d*3; hy=fy-7; break; }
    case "sit": { if(o.wave){ const up=(f%2); P(x+d*3,fy-10,sl); P(x+d*(3+up),fy-11,"#f3eedf"); } break; }
    case "salute": { P(x+d*2,fy-11,skin); P(x+d*2,fy-10,sl); break; }
    case "attention": { P(x-2,fy-5,"#f3eedf"); P(x+2,fy-5,"#f3eedf"); if(k.kind==="guard"){ R(x+d*3,fy-17,1,13,"#2b2a26"); P(x+d*3,fy-18,"#c9c9c0"); } break; }
    default: { P(x+d*2,fy-5,skin); P(x-d*2,fy-5,skin); }
  }
  if(k.basket&&pose!=="sit"){ R(x-d*3-(d>0?1:0),fy-6,3,2,"#9a7a4a"); P(x-d*3,fy-7,"#6b4a2b"); }
  if(k.sack&&(pose==="walk"||pose==="stand")&&hash(o.seed||0,4,4,4)<.5){ R(x-2,fy-15,5,3,"#c9b98a"); P(x-2,fy-15,"#a8986a"); }
  if(k.bag){ R(x+d*2-(d>0?0:1),fy-5,2,2,"#5a3a24"); }
  return {hx,hy};
}

/* a pram, for the nannies of Crown Heights */
function pram(x,fy,d){ R(x-3,fy-7,7,3,"#2b2a30"); R(x-3+(d>0?0:4),fy-9,3,2,"#2b2a30"); disc(x-2,fy-2,1,"#1d1c18"); disc(x+2,fy-2,1,"#1d1c18"); P(x-d*4,fy-7,"#8a8a8a"); P(x-d*5,fy-8,"#8a8a8a"); }

/* ---------- horses ---------- */
function horse(x,by,d,f,col,walking){
  col=col||"#5a3a24"; const dk=shade(col,.75); const m=(dx,y,w,h,c)=>R(d>0?x+dx:x-dx-w+1,y,w,h,c);
  m(-6,by-11,12,5,col); m(-7,by-10,1,3,dk); m(5,by-14,3,4,col); m(7,by-16,3,3,col); m(9,by-15,2,2,col); m(8,by-17,1,1,dk); m(5,by-15,2,1,"#2b2018");
  m(-8,by-11,2,1,"#2b2018"); m(-9,by-10,1,5,"#2b2018");
  const a=walking?(f%2):0; // legs
  m(-5+a,by-6,1,6,dk); m(-3-a,by-6,1,6,col); m(3+a,by-6,1,6,dk); m(5-a,by-6,1,6,col);
  m(-5+a,by-1,1,1,"#1d1c18"); m(-3-a,by-1,1,1,"#1d1c18"); m(3+a,by-1,1,1,"#1d1c18"); m(5-a,by-1,1,1,"#1d1c18");
}

/* ---------- vehicles (drawn facing d: 1 right, -1 left) ---------- */
function mirror(x,len,d){ return (dx,y,w,h,c)=>R(d>0?x+dx:x+len-dx-w,y,w,h,c); }
function wheel(cx,cy,r,f,c){ disc(cx,cy,r,"#151410"); if(r>=3){ disc(cx,cy,r-1,c||"#3a3530"); P(cx,cy,"#a8a8a0"); if(f%2){P(cx-1,cy-1,"#151410");P(cx+1,cy+1,"#151410");} else {P(cx+1,cy-1,"#151410");P(cx-1,cy+1,"#151410");} } else P(cx,cy,"#8a8a8a"); }
/* a 1930s saloon or limousine: len ~30, sits with wheels on by */
function car(x,by,o){
  const d=o.dir||1, len=o.len||30, c=o.col||"#1d1c18", m=mirror(x,len,d), dk=shade(c,.7), hi=shade(c,1.35), f=o.f||0;
  m(1,by-9,len-2,5,c); m(1,by-9,len-2,1,hi);
  m(len-12,by-11,11,2,c); m(len-3,by-11,2,6,"#a8a8a0"); m(len-2,by-10,1,4,"#d8d8d0");           // bonnet & grille
  if(o.open){ m(4,by-12,len-16,3,dk); m(len-14,by-14,1,3,"#8fa2a4"); }
  else { m(3,by-17,len-15,8,c); m(4,by-18,len-17,1,c); m(3,by-17,len-15,1,hi);
    const wc=o.lit?"#e9b85a":"#3e4c56"; m(5,by-16,6,5,wc); m(12,by-16,len-26,5,wc); if(!o.lit){ m(5,by-16,1,1,"#8fa2a4"); } }
  m(2,by-6,len-4,1,dk); m(1,by-4,len-2,1,"#1d1c18");                                              // running board
  m(len-10,by-6,8,1,c); m(3,by-6,8,1,c);
  wheel(d>0?x+7:x+len-8, by-3, 3, f); wheel(d>0?x+len-8:x+7, by-3, 3, f);
  m(len-2,by-8,1,1,o.lights?"#fff2b0":"#d8d0b0"); m(0,by-8,1,1,"#a3271f");
  m(0,by-12,2,5,dk); // spare wheel
  if(o.crest){ m(Math.floor(len/2)-1,by-8,3,2,o.crest); }
  if(o.pennant){ m(len-4,by-15,1,5,"#c9c9c0"); m(len-3,by-15,3,2,o.pennant); }
  if(o.text){ g.fillStyle="#efe6cf"; txt(o.text,(d>0?x+3:x+len-3-textW(o.text)),by-9,o.textC||"#efe6cf"); }
}
function van(x,by,o){
  const d=o.dir||1, len=o.len||34, c=o.col||"#1f2a44", m=mirror(x,len,d), hi=shade(c,1.3), f=o.f||0;
  m(1,by-20,len-10,15,c); m(1,by-20,len-10,1,hi); m(len-9,by-15,8,10,c); m(len-9,by-15,6,4,o.lit?"#e9b85a":"#3e4c56"); m(len-2,by-9,1,3,"#a8a8a0");
  m(1,by-5,len-2,1,"#1d1c18");
  wheel(d>0?x+7:x+len-8,by-3,3,f); wheel(d>0?x+len-7:x+6,by-3,3,f);
  m(len-1,by-8,1,1,o.lights?"#fff2b0":"#d8d0b0");
  if(o.bars) for(let k=0;k<3;k++) m(4+k*5,by-17,3,4,"#151410");
  if(o.text) txt(o.text,(d>0?x+1:x+9)+Math.floor((len-10)/2),by-13,o.textC||"#efe6cf",true);
  if(o.ladder){ m(2,by-22,len-12,1,"#9a7a4a"); m(2,by-23,len-12,1,"#9a7a4a"); for(let k=3;k<len-11;k+=3) m(k,by-23,1,2,"#7a5a3a"); }
  if(o.bell){ m(len-8,by-17,2,2,"#d2ad58"); }
}
/* the Porthaven Fire Brigade engine, len 48 */
function fireEngine(x,by,o){
  const d=o.dir||1, len=48, m=mirror(x,len,d), red="#b02a20", dk="#7a1c16", br="#d2ad58", f=o.f||0;
  m(1,by-12,len-2,7,red); m(1,by-12,len-2,1,"#d84a3a"); m(1,by-6,len-2,1,dk);
  m(len-12,by-18,10,6,red); m(len-11,by-17,6,3,"#3e4c56"); m(len-3,by-12,2,6,br);           // cab
  m(len-13,by-20,2,3,br); m(len-14,by-21,4,1,br);                                         // the bell
  m(2,by-15,len-16,1,"#9a7a4a"); m(2,by-17,len-16,1,"#9a7a4a"); for(let k=3;k<len-14;k+=3) m(k,by-17,1,3,"#7a5a3a"); // ladder
  m(4,by-11,10,4,dk); disc(d>0?x+9:x+len-10,by-9,2,"#c8b890");                            // hose reel
  m(16,by-10,18,1,br); txt("PFB",(d>0?x+19:x+len-19-textW("PFB")),by-10,br);
  m(len-1,by-9,1,1,o.lights?"#fff2b0":"#d8d0b0");
  wheel(d>0?x+8:x+len-9,by-3,3,f,"#5a1a14"); wheel(d>0?x+len-10:x+9,by-3,3,f,"#5a1a14");
  if(o.crew){ for(let k=0;k<3;k++){ const cx=d>0?x+18+k*6:x+len-19-k*6; R(cx-1,by-17,3,2,"#262b3c"); R(cx-1,by-19,3,2,"#e3c6a2"); R(cx-2,by-20,4,1,br); R(cx-1,by-21,3,1,br); } }
  if(o.flash&&((f>>1)%2)) { m(len-12,by-19,1,1,"#ff5a3a"); }
}
/* the doctor's brougham with its horse */
function carriage(x,by,o){
  const d=o.dir||1, f=o.f||0, len=26, c="#1d1c18", m=mirror(x,len,d);
  horse(d>0?x+len+9:x-10,by,d,f,"#4a3020",o.walking);
  m(len-1,by-11,8,1,"#3a2a1e"); // shafts
  m(2,by-20,18,12,c); m(3,by-19,16,1,shade(c,1.6)); m(12,by-18,6,5,o.lit?"#e9b85a":"#3e4c56");
  m(5,by-16,5,5,"#efe6cf"); m(7,by-16,1,5,"#a3271f"); m(5,by-14,5,1,"#a3271f");              // red cross
  m(19,by-17,6,2,"#3a2a1e"); m(20,by-24,4,7,"#1d1c18"); m(20,by-26,4,2,"#e3c6a2"); m(19,by-29,6,1,"#141310"); m(20,by-31,4,2,"#141310"); // coachman
  m(24,by-28,1,6,"#5a4028");
  const wf=(f>>1)%2; disc(d>0?x+6:x+len-7,by-5,5,"#151410"); disc(d>0?x+6:x+len-7,by-5,4,"#3a2a1e"); disc(d>0?x+6:x+len-7,by-5,1,"#a8a8a0");
  for(let a=0;a<4;a++){ const an=a*Math.PI/4+wf*.4; line((d>0?x+6:x+len-7)+Math.cos(an)*4,by-5+Math.sin(an)*4,(d>0?x+6:x+len-7)-Math.cos(an)*4,by-5-Math.sin(an)*4,"#151410"); }
  disc(d>0?x+19:x+len-20,by-4,3,"#151410"); disc(d>0?x+19:x+len-20,by-4,2,"#3a2a1e"); P(d>0?x+19:x+len-20,by-4,"#a8a8a0");
  m(0,by-16,1,2,o.lit?"#ffd27a":"#c8b890");
}
function lorry(x,by,o){
  const d=o.dir||1, len=o.len||40, m=mirror(x,len,d), c=o.col||"#3d5a48", f=o.f||0;
  m(len-11,by-16,10,11,c); m(len-10,by-15,6,4,"#3e4c56"); m(len-2,by-10,1,4,"#a8a8a0");
  m(1,by-8,len-12,3,"#5a4028"); m(1,by-9,len-12,1,"#7a5a3a");
  if(o.load==="bricks") for(let r=0;r<3;r++) for(let k=0;k<5;k++) m(3+k*5+(r%2)*2,by-12-r*3,4,2,r%2?"#a4533a":"#8f4a36");
  if(o.load==="crane"){ m(4,by-14,3,6,"#c9a54a"); for(let k=0;k<22;k++){ const t=k/22; m(5+Math.round(t*20),by-14-Math.round(t*(o.jib||14)),1,1,"#c9a54a"); } }
  if(o.load==="barrels") for(let k=0;k<4;k++){ m(3+k*6,by-14,5,6,"#7a5a3a"); m(3+k*6,by-12,5,1,"#4a3a2a"); }
  m(1,by-5,len-2,1,"#1d1c18");
  wheel(d>0?x+7:x+len-8,by-3,3,f); wheel(d>0?x+len-8:x+7,by-3,3,f);
  if(o.text) txt(o.text,(d>0?x+len-10:x+3),by-10,o.textC||"#efe6cf");
  m(len-1,by-8,1,1,o.lights?"#fff2b0":"#d8d0b0");
}
function motorbike(x,by,o){
  const d=o.dir||1, m=mirror(x,14,d), f=o.f||0;
  wheel(d>0?x+2:x+11,by-2,2,f); wheel(d>0?x+11:x+2,by-2,2,f);
  m(2,by-5,10,2,o.col||"#1d1c18"); m(10,by-8,1,3,"#a8a8a0");
  const lk=look("police",77); person(d>0?x+6:x+7,by-3,{look:lk,dir:d,pose:"sit",f});
  R(d>0?x+4:x+6,by-6,4,2,"#1f2a44");
  if(o.lights) m(13,by-6,1,1,"#fff2b0");
}

/* =====================================================================
   BUILDINGS — kit
   ===================================================================== */
let SC={};           // scene conditions for this frame (night, snow, ...)
let CUR=null;        // the lot being drawn {i, seed, mods, trim, door, top}
let WINS=[], LIGHTS=[], GLOWS=[], CANDLES=[], LAMPS=[], CHIMS=[], DOORS=[];
const NOMODS={};

function win(x,y,w,h,o){
  o=o||NOMODS; const c=CUR, md=c?c.mods:NOMODS, seed=c?c.seed:0;
  const id=hash(seed,x,y,5), id2=hash(seed,x,y,SC.q||1), fr=o.frame||(c&&c.trim)||"#d8cdb0";
  if(!o.noFrame){ R(x-1,y-1,w+2,h+2,fr); if(o.arch) R(x,y-2,w,1,fr); if(o.point){ P(x+(w>>1),y-3,fr); R(x,y-2,w,1,fr); } }
  let st="glass";
  if(md.charred>.6) st="char";
  else if(md.board && id<md.board && !o.keep) st="board";
  else if(md.broken && hash(seed,x,y,9)<md.broken) st="broken";
  else if(o.closed) st="shut";
  if(o.smash) st="broken";
  if(st==="board"){ R(x,y,w,h,"#7a5a3a"); for(let yy=y+1;yy<y+h;yy+=2) R(x,yy,w,1,"#8a6a48"); if(w>2&&h>3) line(x,y+h-1,x+w-1,y,"#5a4028"); }
  else if(st==="char"){ R(x,y,w,h,"#141210"); P(x,y,"#3a3030"); R(x-1,y-3,w+2,2,"#2a2420"); R(x,y-5,w,2,"rgba(30,26,24,.55)"); }
  else if(st==="broken"){ R(x,y,w,h,"#1d2226"); P(x,y,"#8fa2a4"); if(w>2) P(x+w-1,y+1,"#8fa2a4"); if(h>3) P(x+1,y+h-2,"#6a7a80"); }
  else if(st==="shut"){ const sc=o.shutC||"#4f6f5a"; R(x,y,w,h,sc); if(w>=3) R(x+(w>>1),y,1,h,shade(sc,.7)); for(let yy=y+1;yy<y+h;yy+=2) R(x,yy,w,1,shade(sc,.85)); }
  else {
    R(x,y,w,h,INK.glass); if(o.arch){ P(x,y,fr); P(x+w-1,y,fr); } if(o.point){ P(x,y,fr); P(x+w-1,y,fr); }
    P(x+(o.arch?1:0),y+(o.arch?1:0),INK.glassHi);
    if(w>=4&&!o.plain) R(x+(w>>1),y,1,h,fr); if(h>=6&&!o.plain) R(x,y+Math.floor(h/3),w,1,fr);
    // curtains only where there is room for them to read as cloth, not as specks
    const cu=hash(seed,x,y,13); if(cu<.35&&h>=7&&w>=5&&!o.plain){ const cc=cu<.15?"#d8d0bc":cu<.25?"#a3473a":"#c9b98a", ch=Math.min(h-2,Math.max(3,h>>1)); R(x,y+1,1,ch,cc); R(x+w-1,y+1,1,ch,cc); if(w>=7){ P(x+1,y+1,cc); P(x+w-2,y+1,cc); } }
  }
  if(st==="glass"||st==="broken"){
    if(md.dark){ if(!md.vacant&&id2<.22) CANDLES.push([x+(w>>1),y+h-2,seed+x]); }
    else if(!md.vacant&&SC.dim>0&&id2<SC.lightP*(o.lightBias||1)) LIGHTS.push([x,y,w,h,hash(seed,x,y,SC.q+3)<.18?INK.winHi:INK.win,(w>=4&&!o.plain)?fr:null,(h>=6&&!o.plain)?fr:null,o.arch||o.point]);
  }
  if(o.sh&&st!=="board"&&st!=="char"){ const sh=o.sh, ho=md.weather?(hash(seed,x,2,2)<.3):false; R(x-3,y-1,2,h+2,sh); if(!ho) R(x+w+1,y-1,2,h+2,sh); else R(x+w+1,y+1,2,h+1,shade(sh,.8)); R(x-3,y+1,2,1,shade(sh,1.25)); }
  if(o.box&&st!=="char"){ R(x-1,y+h+1,w+2,2,"#6b4a2b");
    if(SC.snow) R(x-1,y+h,w+2,1,INK.snow); else if(!md.board&&SC.season!=="winter") for(let k=0;k<w+2;k++) if((k+x)%2===0) P(x-1+k,y+h,SC.season==="autumn"?"#c88a3a":SC.season==="spring"?(k%4?"#e8b4b8":"#f3eedf"):(k%4?"#c8402e":"#e8b04a")); }
  if(o.bal){ R(x-2,y+h+1,w+4,1,INK.iron); R(x-2,y+h-2,w+4,1,INK.iron); for(let k=0;k<w+4;k+=2) R(x-2+k,y+h-2,1,3,INK.iron); }
  if(o.sill) R(x-1,y+h+1,w+2,1,shade(fr,.85));
  if(o.key){ R(x+(w>>1)-1,y-2,3,2,shade(fr,.9)); }
  WINS.push({x,y,w,h,lot:c?c.i:-1,st});
  return st;
}

function wall(x,y,w,h,c,tex,seed){
  R(x,y,w,h,c); seed=seed||0; const dk=shade(c,.91), lt=shade(c,1.07);
  if(tex==="brick"){ for(let yy=y+2;yy<y+h;yy+=3) R(x,yy,w,1,shade(c,.94)); const n=(w*h/26)|0; for(let k=0;k<n;k++){ const px=x+Math.floor(hash(seed,k,1,7)*w), py=y+Math.floor(hash(seed,k,2,7)*h); R(px,py,2,1,hash(seed,k,3,7)<.5?dk:lt);} }
  else if(tex==="stone"){ for(let yy=y+3,r=0;yy<y+h;yy+=4,r++){ R(x,yy,w,1,shade(c,.9)); for(let xx=x+(r%2?2:5);xx<x+w;xx+=7) R(xx,yy-3,1,3,shade(c,.93)); } }
  else if(tex==="stucco"){ const n=(w*h/40)|0; for(let k=0;k<n;k++) P(x+Math.floor(hash(seed,k,1,8)*w), y+Math.floor(hash(seed,k,2,8)*h), hash(seed,k,3,8)<.5?shade(c,.95):lt); }
  else if(tex==="plank"){ for(let xx=x+2;xx<x+w;xx+=3) R(xx,y,1,h,shade(c,.86)); for(let k=0;k<w/3;k++) P(x+Math.floor(hash(seed,k,4,8)*w), y+Math.floor(hash(seed,k,5,8)*h), shade(c,.75)); }
  else if(tex==="ashlar"){ for(let yy=y+4,r=0;yy<y+h;yy+=5,r++){ R(x,yy,w,1,shade(c,.88)); for(let xx=x+(r%2?3:8);xx<x+w;xx+=10) R(xx,yy-4,1,4,shade(c,.9)); } }
}
function weathering(x,y,w,h,c,seed,amt){
  amt=amt==null?1:amt; const n=Math.floor(w*h/90*amt);
  for(let k=0;k<n;k++){ const px=x+Math.floor(hash(seed,k,21,1)*(w-4)), py=y+Math.floor(hash(seed,k,22,1)*(h-4)), pw=2+Math.floor(hash(seed,k,23,1)*5), ph=1+Math.floor(hash(seed,k,24,1)*3);
    const kind=hash(seed,k,25,1); R(px,py,pw,ph, kind<.4?shade(c,1.14):kind<.75?shade(c,.78):"#9a5a44"); if(kind<.4) P(px+pw,py+ph,shade(c,.7)); }
  for(let k=0;k<n/2;k++){ const px=x+Math.floor(hash(seed,k,26,1)*w); const ln=4+Math.floor(hash(seed,k,27,1)*10); R(px,y+Math.floor(hash(seed,k,28,1)*h*.6),1,ln,"rgba(40,32,24,.22)"); }
  for(let k=0;k<w;k+=2) if(hash(seed,k,29,1)<.5*amt) R(x+k,y+h-1-Math.floor(hash(seed,k,30,1)*4*amt),1,1+Math.floor(hash(seed,k,31,1)*3),hash(seed,k,32,1)<.5?"#5a6a3a":"#4a5a30");
}
function graffiti(x,y,seed){ const cols=["#e3e0d0","#c8402e","#2a2a2a"]; const c=pick(cols,hash(seed,1,1,1)); const s=pick(["RENT!","NO","X","VOTE","ƒ","OUT"],hash(seed,2,2,2)); alpha(.75,()=>txt(s,x,y,c)); }

function snowLine(x,y,w){ if(SC.snow) R(x,y-1,w,1,INK.snow); }
function cornice(x,y,w,c){ R(x-1,y,w+2,2,c); R(x-1,y+2,w+2,1,shade(c,.75)); for(let k=1;k<w;k+=3) P(x+k,y+2,shade(c,.68)); snowLine(x-1,y,w+2); }
function roofPitch(x,yTop,w,h,c,o){ // a side-on pitched roof (ridge parallel to the street), yTop = top of the wall
  o=o||NOMODS; const st=o.step||2;
  for(let r=0;r<h;r++){ const ins=Math.floor(r*st/2); const yy=yTop-1-r; R(x+ins-1,yy,w+2-2*ins,1,r%2?c:shade(c,.9)); if(SC.snow&&r>=h-2) R(x+ins-1,yy,w+2-2*ins,1,INK.snow); else if(SC.snow&&r%3===0){ P(x+ins-1,yy,INK.snow); P(x+w-ins,yy,INK.snow);} }
  if(o.holes&&!SC.snow) for(let k=0;k<o.holes;k++){ const rr=1+Math.floor(hash(o.seed||0,k,1,4)*(h-2)); const ins=Math.floor(rr*st/2); R(x+ins+2+Math.floor(hash(o.seed||0,k,2,4)*(w-2*ins-6)),yTop-1-rr,3,1,"#1d1814"); }
  return yTop-h;
}
function gable(x,yTop,w,h,style,col,trim){ // a street-facing gable on top of a wall
  if(style==="step"){ const st=4; for(let k=0;k<st;k++){ const ins=Math.round(k*w/(2*st+1)), hh=Math.round(h*(k+1)/st); R(x+ins,yTop-hh,w-2*ins,hh,col); R(x+ins,yTop-hh,Math.max(2,Math.round(w/(2*st+1))),1,trim); R(x+w-ins-Math.max(2,Math.round(w/(2*st+1))),yTop-hh,Math.max(2,Math.round(w/(2*st+1))),1,trim); if(SC.snow){R(x+ins,yTop-hh-1,Math.max(2,Math.round(w/(2*st+1))),1,INK.snow);R(x+w-ins-2,yTop-hh-1,2,1,INK.snow);} }
    R(x+(w>>1)-2,yTop-h-2,4,2,trim); }
  else if(style==="bell"){ for(let r=0;r<h;r++){ const t=r/h; const ww=Math.max(4,Math.round(w*(t<.3?1-t*.55:t<.7?.84-(t-.3)*1.3:.32))); R(x+Math.round((w-ww)/2),yTop-1-r,ww,1,col); if(r===h-1||(t>=.3&&t<.34)) R(x+Math.round((w-ww)/2),yTop-1-r,ww,1,trim); }
    R(x+(w>>1)-2,yTop-h-2,4,2,trim); if(SC.snow) R(x+(w>>1)-2,yTop-h-3,4,1,INK.snow); }
  else if(style==="neck"){ for(let r=0;r<h;r++){ const t=r/h; const ww=t<.35?Math.round(w*(1-t*1.6)):Math.round(w*.42); R(x+Math.round((w-ww)/2),yTop-1-r,ww,1,col);} R(x+Math.round(w*.29)-1,yTop-h-1,Math.round(w*.42)+2,1,trim); P(x+(w>>1),yTop-h-2,trim); }
  else { for(let r=0;r<h;r++){ const ww=Math.max(1,Math.round(w*(1-r/h))); R(x+Math.round((w-ww)/2),yTop-1-r,ww,1,col); P(x+Math.round((w-ww)/2),yTop-1-r,trim); P(x+Math.round((w-ww)/2)+ww-1,yTop-1-r,trim); if(SC.snow){ P(x+Math.round((w-ww)/2),yTop-2-r,INK.snow); P(x+Math.round((w-ww)/2)+ww-1,yTop-2-r,INK.snow);} } }
  if(h>9&&style!=="tri") { R(x+(w>>1)-1,yTop-Math.round(h*.55),3,4,INK.glass); P(x+(w>>1)-1,yTop-Math.round(h*.55),INK.glassHi); }
}
function mansard(x,yTop,w,h,c,dormers,seed){
  for(let r=0;r<h;r++){ const ins=r<h*.7?Math.floor(r*.35):Math.floor(h*.7*.35)+(r-Math.floor(h*.7))*2; R(x+ins,yTop-1-r,w-2*ins,1,r%2?c:shade(c,.9)); }
  if(SC.snow) { const ins=Math.floor(h*.7*.35)+(h-1-Math.floor(h*.7))*2; R(x+ins,yTop-h-1,w-2*ins,1,INK.snow); }
  if(dormers){ const n=dormers, sp=Math.floor((w-8)/n); for(let k=0;k<n;k++){ const dx=x+4+k*sp+Math.floor((sp-6)/2); R(dx,yTop-Math.floor(h*.65),6,Math.floor(h*.55),shade(c,1.45)); R(dx-1,yTop-Math.floor(h*.65)-1,8,1,shade(c,.7)); win(dx+1,yTop-Math.floor(h*.65)+2,4,Math.max(3,Math.floor(h*.55)-3),{frame:"#e8dcc0",plain:true}); snowLine(dx-1,yTop-Math.floor(h*.65)-1,8);} }
}
function chimney(x,yBase,h,c,always){ R(x,yBase-h,3,h,c||"#7a3a2a"); R(x-1,yBase-h-1,5,1,shade(c||"#7a3a2a",.7)); R(x,yBase-h-2,1,1,"#9a5a3a"); R(x+2,yBase-h-2,1,1,"#9a5a3a"); snowLine(x-1,yBase-h-1,5);
  if(SC.snow||SC.season==="autumn"&&hash(x,yBase,1,1)<.4||always) CHIMS.push([x+1,yBase-h-3,always||"#c9c4b8"]); }
function dome(cx,yBase,r,c,o){
  o=o||NOMODS; for(let y=0;y<=r;y++){ const ww=Math.floor(Math.sqrt(r*r-y*y)); R(cx-ww,yBase-y,ww*2+1,1,y%3===0?shade(c,.88):c); }
  for(let k=-2;k<=2;k++){ const xx=cx+Math.round(k*r/3); const top=Math.floor(Math.sqrt(Math.max(0,r*r-(xx-cx)*(xx-cx)))); R(xx,yBase-top,1,top,shade(c,.82)); }
  R(cx-r+1,yBase-Math.floor(r*.5),Math.floor(r*.5),1,shade(c,1.18));
  if(SC.snow) for(let x=-r;x<=r;x++){ const top=Math.floor(Math.sqrt(Math.max(0,r*r-x*x))); if(Math.abs(x)<r*.75) P(cx+x,yBase-top-1,INK.snow); }
  if(!o.noLantern){ R(cx-1,yBase-r-4,3,4,o.lc||"#e8dcc0"); P(cx,yBase-r-6,o.fin||INK.brass); P(cx,yBase-r-5,o.fin||INK.brass); }
  R(cx-r-1,yBase+1,r*2+3,1,shade(c,.7));
}
function door(x,y,w,h,c,o){
  o=o||NOMODS; const fr=o.frame||(CUR&&CUR.trim)||"#d8cdb0";
  R(x-1,y-1,w+2,h+1,fr); if(o.arch){ R(x,y-2,w,1,fr); }
  R(x,y,w,h,c); R(x,y,1,h,shade(c,1.2)); if(w>=4){ R(x+1,y+2,w-2,Math.floor(h/2)-2,shade(c,.82)); R(x+1,y+Math.floor(h/2)+1,w-2,Math.floor(h/2)-2,shade(c,.82)); }
  if(o.fan){ R(x,y,w,2,INK.glass); if(SC.dim>0&&!(CUR&&CUR.mods.dark)&&!(CUR&&CUR.mods.vacant)) LIGHTS.push([x,y,w,2,INK.win,null,null,false]); }
  P(x+w-2,y+Math.floor(h*.55),INK.brass);
  if(o.steps){ R(x-2,y+h,w+4,1,shade(fr,.9)); }
  if(o.main&&CUR) CUR.door={x,y,w,h};
  DOORS.push({x,y,w,h,lot:CUR?CUR.i:-1,main:!!o.main});
}
function shopfront(x,y,w,h,awn,o){
  o=o||NOMODS; const md=CUR?CUR.mods:NOMODS;
  R(x,y,w,h,o.frame||"#3a3530"); R(x,y,w,1,shade(o.frame||"#3a3530",1.4));
  const n=o.panes||Math.max(1,Math.floor((w-4)/12)); const pw=Math.floor((w-4-(o.door?8:0))/n);
  for(let k=0;k<n;k++){ const px=x+2+k*pw; if(md.board&&hash(CUR.seed,px,3,3)<md.board*1.3){ R(px,y+3,pw-2,h-4,"#7a5a3a"); for(let yy=y+4;yy<y+h-1;yy+=2) R(px,yy,pw-2,1,"#8a6a48"); continue; }
    const sm=(o.smashed||md.smashed)&&k===0; R(px,y+3,pw-2,h-4,sm?"#1d2226":"#5f7376"); P(px,y+3,"#9ab0b2");
    if(!sm&&!md.dark&&SC.dim>0&&!md.vacant) LIGHTS.push([px,y+3,pw-2,h-4,"#e9b85a",null,null,false]);
    if(!sm&&o.goods&&!md.vacant) for(let j=0;j<pw-3;j+=2) P(px+1+j,y+h-3,pick(o.goods,hash(px,j,4,4))); }
  if(o.door){ const dx=x+w-9; R(dx,y+2,7,h-2,"#2b2520"); P(dx+5,y+Math.floor(h/2),INK.brass); if(o.main&&CUR) CUR.door={x:dx,y:y+2,w:7,h:h-2}; DOORS.push({x:dx,y:y+2,w:7,h:h-2,lot:CUR?CUR.i:-1,main:!!o.main}); }
  if(awn&&!md.board){ for(let k=0;k<Math.ceil(w/2);k++) R(x+k*2,y-3,2,3,k%2?awn:"#e6dcc0"); for(let k=0;k<Math.ceil(w/4);k++) R(x+1+k*4,y,2,1,awn); }
  if(o.sign){ R(x+2,y-8,w-4,5,o.signC||"#2f4f3a"); txt(o.sign,x+(w>>1),y-8+0,o.signT||INK.brass,true); }
}
function flag(x,y,c,half){ const fy=half?y+5:y; R(x,y,1,12,INK.iron); P(x,y-1,INK.brass); const wv=reduced?0:((SC.f>>2)%2); R(x+1,fy,6,4,c); R(x+7,fy+wv,1,3,c); R(x+1,fy+1,6,1,shade(c,1.25)); if(half) R(x+1,y+4,1,1,c); }
function saleBoard(x,y,owner){ // a FOR SALE board on two posts; y = ground
  R(x+4,y-12,1,12,"#4b3a2a"); R(x+19,y-12,1,12,"#4b3a2a"); R(x,y-27,24,16,"#efe6cf"); R(x,y-27,24,1,"#b9ad8c"); R(x,y-12,24,1,"#b9ad8c"); R(x+23,y-26,1,14,"#cfc4a8");
  txt("FOR",x+12,y-25,"#2b2a26",true); txt("SALE",x+12,y-19,INK.red,true);
  if(owner){ R(x+1,y-22,22,7,owner); txt("SOLD",x+12,y-21,"#efe6cf",true); }
  if(SC.snow) R(x,y-28,24,1,INK.snow);
}
function lienNotice(x,y){ R(x,y,19,10,"#f3eedf"); R(x,y,19,1,INK.red); R(x,y+9,19,1,INK.red); txt("LIEN",x+2,y+3,INK.red); disc(x+17,y+8,1,"#8a1f18"); }
function ivy(x,y,w,h,seed,dense){ const n=Math.floor(w*h/(dense?6:14)); for(let k=0;k<n;k++){ const px=x+Math.floor(hash(seed,k,41,2)*w), py=y+h-Math.floor(Math.pow(hash(seed,k,42,2),.7)*h); P(px,py,SC.season==="autumn"?pick(["#a85d2a","#c88a3a","#7a3a2a"],hash(seed,k,43,2)):SC.season==="winter"?pick(["#4a3a2a","#5a4a3a"],hash(seed,k,43,2)):pick(["#3f5a30","#4d6b37","#5f7f42"],hash(seed,k,43,2))); } }
function tree(tx,by,o){
  o=o||NOMODS; const big=o.big?1.4:1, dead=o.dead||SC.blight&&o.blightable;
  R(tx,by-10*big,2,10*big+1,"#4b3a2a"); R(tx-1,by,4,1,"#3a2a1e");
  const P2={spring:["#6f8f4a","#86a35a","#e8b4b8"],summer:["#4d6b37","#5f7f42",null],autumn:["#a85d2a","#c88a3a","#d9a441"],winter:[null,null,null]}[SC.season];
  if(!P2[0]||dead){ const hh=Math.round(10*big); line(tx,by-hh,tx-4,by-hh-5,"#4b3a2a"); line(tx+1,by-hh,tx+5,by-hh-6,"#4b3a2a"); line(tx,by-hh-1,tx,by-hh-8,"#4b3a2a"); line(tx-2,by-hh-3,tx-4,by-hh-2,"#4b3a2a");
    if(SC.snow&&!dead){ P(tx-4,by-hh-6,INK.snow); P(tx+5,by-hh-7,INK.snow); P(tx,by-hh-9,INK.snow); } return; }
  const rows=o.big?[6,10,14,16,18,18,16,14,10,6]:[4,8,10,12,12,10,8,4]; const top=by-Math.round(10*big)-rows.length+2;
  rows.forEach((rw,r)=>R(tx+1-rw/2,top+r,rw,1,r<rows.length/3?shade(P2[0],1.1):r>rows.length*.7?shade(P2[0],.85):P2[0]));
  for(let k=0;k<rows.length;k++){ P(tx-3+Math.floor(hash(tx,k,1,1)*7),top+1+Math.floor(hash(tx,k,2,1)*(rows.length-2)),P2[1]); }
  if(P2[2]) for(let k=0;k<rows.length;k++) P(tx-4+Math.floor(hash(tx,k,3,1)*9),top+1+Math.floor(hash(tx,k,4,1)*(rows.length-2)),P2[2]);
}
function hedge(x,y,w,h,seed){ const c=SC.season==="autumn"?"#5a6a32":SC.season==="winter"?"#4a5a3a":"#3f5a30"; R(x,y-h,w,h,c); for(let k=0;k<w;k+=2) P(x+k,y-h-(hash(seed,k,1,1)<.5?1:0),shade(c,1.15)); for(let k=0;k<w*h/6;k++) P(x+Math.floor(hash(seed,k,2,2)*w),y-h+Math.floor(hash(seed,k,3,2)*h),shade(c,hash(seed,k,4,2)<.5?.85:1.15)); if(SC.snow) R(x,y-h-1,w,1,INK.snow); }
function railings(x,y,w,h){ R(x,y-h,w,1,INK.iron); for(let k=0;k<w;k+=2){ R(x+k,y-h,1,h,INK.iron); P(x+k,y-h-1,INK.iron);} }

/* =====================================================================
   THE LOTS — five levels, eight ward styles
   ===================================================================== */
const LW=104;
function lotPalette(i,st){ const s=CUR.seed; return [pick(st.walls,hash(s,1,1,1)),pick(st.walls,hash(s,2,1,1)),pick(st.walls,hash(s,3,1,1))]; }

/* ---------- level 0: an old, shabby building for sale ---------- */
function lot0(x,st,L){
  const s=CUR.seed, k=st.k, oc=L.owner, w=LW; const [c0,c1]=lotPalette(0,st); const wc=shade(c0,.88), wc2=shade(c1,.86); CUR.mods.weather=true;
  if(k==="docks"||k==="foundry"){
    const hh=k==="docks"?54:44; wall(x+4,GY-hh,w-8,hh,wc,"brick",s);
    weathering(x+4,GY-hh,w-8,hh,wc,s,1.2);
    if(k==="docks"){ roofPitch(x+4,GY-hh,w-8,12,INK.slate,{holes:4,seed:s}); R(x+w/2-6,GY-hh-12,12,1,shade(INK.slate,.8));
      for(let f=0;f<3;f++){ R(x+46,GY-hh+4+f*16,12,11,"#5a4028"); R(x+46,GY-hh+4+f*16,12,1,"#3a2a1e"); for(let yy=0;yy<11;yy+=3) R(x+46,GY-hh+5+f*16+yy,12,1,"#6a4a30"); }
      R(x+51,GY-hh-6,2,6,"#3a2a1e"); R(x+51,GY-hh-6,10,2,"#3a2a1e"); line(x+59,GY-hh-4,x+60,GY-hh+14,"#6b5a3a");
      for(let f=0;f<2;f++) for(let c=0;c<2;c++){ win(x+12+c*14,GY-hh+8+f*16,6,8,{}); win(x+68+c*14,GY-hh+8+f*16,6,8,{}); }
      R(x+14,GY-14,22,14,"#3a2a1e"); for(let xx=x+15;xx<x+36;xx+=3) R(xx,GY-14,1,14,"#4a3424"); line(x+14,GY-14,x+35,GY-1,"#2b2016"); door(x+72,GY-12,7,12,"#3a3530",{main:true});
      graffiti(x+40,GY-10,s); }
    else { for(let kk=0;kk<4;kk++){ const sx=x+4+kk*24; for(let r=0;r<10;r++) R(sx,GY-hh-1-r,Math.max(1,24-r*2.4),1,r%2?INK.slate:shade(INK.slate,.9)); R(sx+22-Math.floor(10*2.4)+2,GY-hh-10,1,10,"#2b3036"); for(let r=1;r<9;r++) if(hash(s,kk,r,3)<.4) P(sx+24-r*2.4-1,GY-hh-r,"#1d2226"); }
      chimney(x+80,GY-hh-10,18,"#5e3a30"); R(x+80,GY-hh-30,3,2,"#4a2a20");
      for(let c=0;c<4;c++) win(x+10+c*22,GY-hh+8,8,12,{}); R(x+38,GY-18,24,18,"#2b2520"); for(let yy=GY-17;yy<GY;yy+=2) R(x+38,yy,24,1,"#3a332c"); door(x+14,GY-12,7,12,"#3a3530",{main:true}); }
    CUR.top=GY-hh-12;
  } else if(k==="tannery"){
    const hh=32; wall(x+6,GY-hh,w-12,hh,"#7a6a52","plank",s); weathering(x+6,GY-hh,w-12,hh,"#7a6a52",s,.9);
    for(let r=0;r<8;r++){ const sagd=Math.round(Math.sin((r/8)*Math.PI)*1); R(x+3+r,GY-hh-1-r+sagd,w-6-2*r,1,r%2?"#8a4a2a":"#7a3e22"); }
    for(let xx=x+8;xx<x+w-8;xx+=5) P(xx,GY-hh-3,"#5a2a16");
    R(x+44,GY-hh-14,14,6,"#6a5a42"); for(let xx=x+45;xx<x+57;xx+=2) R(xx,GY-hh-13,1,4,"#3a2a1e"); for(let r=0;r<3;r++) R(x+43+r,GY-hh-15-r,16-2*r,1,"#5a2a16");
    for(let c=0;c<4;c++) win(x+12+c*22,GY-hh+6,7,6,{}); R(x+38,GY-17,20,17,"#3a2a1e"); line(x+38,GY-17,x+57,GY-1,"#2b2016"); door(x+16,GY-12,7,12,"#3a3530",{main:true});
    [x+66,x+80].forEach(vx=>{ R(vx,GY-9,12,9,"#5a4028"); R(vx-1,GY-10,14,1,"#3a2a1e"); R(vx,GY-6,12,1,"#3a2a1e"); });
    CUR.top=GY-hh-15;
  } else if(k==="market"||k==="canal"){
    for(let j=0;j<2;j++){ const hx=x+4+j*48, hw=k==="canal"?(j?40:34):46, hh=k==="canal"?(j?52:60):48, col=j?wc2:wc;
      const lean=k==="canal"&&j===0?1:0;
      for(let r=0;r<hh;r++) R(hx+(lean?Math.floor(r/22):0),GY-1-r,hw,1,col);
      if(k==="market"){ for(let yy=GY-hh;yy<GY;yy+=12) R(hx,yy,hw,2,"#4a3426"); for(let xx=hx;xx<hx+hw;xx+=9) R(xx,GY-hh,2,hh,"#4a3426"); line(hx+2,GY-hh+12,hx+10,GY-hh+2,"#4a3426"); line(hx+hw-3,GY-hh+12,hx+hw-11,GY-hh+2,"#4a3426");
        for(let r=0;r<14;r++){ const ww=Math.max(2,Math.round((hw+4)*(1-r/14))); R(hx-2+Math.round((hw+4-ww)/2),GY-hh-1-r+(r>6&&j?1:0),ww,1,r%2?"#8a4a30":"#7a3e28"); }
        for(let f=0;f<2;f++) win(hx+6,GY-hh+16+f*12,6,6,{}), win(hx+hw-12,GY-hh+16+f*12,6,6,{});
        R(hx+4,GY-12,hw-8,12,"#4a3e34"); for(let yy=GY-11;yy<GY;yy+=2) R(hx+4,yy,hw-8,1,"#5a4a3c"); if(j===0) door(hx+hw/2-3,GY-12,6,12,"#3a3530",{main:true});
      } else { const lx=lean?Math.floor(hh/22):0; gable(hx+lx,GY-hh,hw,12,j?"step":"bell",col,shade(col,1.15)); for(let f=0;f<4;f++){ if(GY-hh+6+f*13>GY-14) break; win(hx+6+lx,GY-hh+6+f*13,5,8,{sh:"#5a6a5a"}); win(hx+hw-11+lx,GY-hh+6+f*13,5,8,{}); }
        if(j===0) door(hx+hw/2-3,GY-12,7,12,"#3a3530",{main:true}); else { R(hx+6,GY-12,hw-12,10,"#4a3e34"); for(let yy=GY-11;yy<GY-2;yy+=2) R(hx+6,yy,hw-12,1,"#5a4a3c"); } }
      weathering(hx,GY-hh,hw,hh,col,s+j,1.1); }
    CUR.top=GY-74;
  } else if(k==="univ"){
    const hh=58; wall(x+6,GY-hh,w-12,hh,shade(st.stone,.85),"stone",s); weathering(x+6,GY-hh,w-12,hh,shade(st.stone,.85),s,.8);
    roofPitch(x+6,GY-hh,w-12,12,INK.slate,{holes:5,seed:s}); chimney(x+20,GY-hh-6,10,"#8a7a6a"); chimney(x+76,GY-hh-6,10,"#8a7a6a");
    for(let f=0;f<3;f++) for(let c=0;c<5;c++){ if(f===2&&c===2) continue; win(x+12+c*17,GY-hh+6+f*15,6,9,{point:true}); }
    door(x+46,GY-14,9,14,"#3a3530",{main:true,arch:true}); ivy(x+6,GY-hh,30,hh,s,true); ivy(x+70,GY-hh+20,28,hh-20,s+1,false);
    CUR.top=GY-hh-12;
  } else if(k==="embassy"){
    const hh=64; const c=shade(c0,.9); wall(x+4,GY-hh,w-8,hh,c,"stucco",s); weathering(x+4,GY-hh,w-8,hh,c,s,1.4);
    for(let k2=0;k2<10;k2++){ const px=x+8+Math.floor(hash(s,k2,51,1)*84), py=GY-hh+4+Math.floor(hash(s,k2,52,1)*50); R(px,py,5,3,"#9a5a44"); for(let xx=px;xx<px+5;xx+=2) P(xx,py+1,"#7a4434"); }
    cornice(x+4,GY-hh-2,w-8,shade(c,.9)); for(let k2=0;k2<12;k2++) if(hash(s,k2,53,1)<.6) R(x+8+k2*8,GY-hh-6,3,4,shade(c,.86)); R(x+4,GY-hh-7,w-8,1,shade(c,.8));
    for(let f=0;f<3;f++) for(let c2=0;c2<5;c2++) win(x+12+c2*17,GY-hh+8+f*16,6,10,{closed:hash(s,f,c2,3)<.5,shutC:"#5a6a5a",key:true});
    door(x+46,GY-16,10,16,"#2b2a26",{main:true,arch:true,steps:true}); R(x+10,GY-hh+40,82,1,"#2b2a26"); for(let k2=0;k2<82;k2+=3) if(hash(s,k2,54,1)<.75) R(x+10+k2,GY-hh+40,1,4,"#2b2a26");
    CUR.top=GY-hh-8;
  } else { // crown: an overgrown villa
    const hh=40; const c=shade(c0,.9); wall(x+18,GY-hh,68,hh,c,"stucco",s); weathering(x+18,GY-hh,68,hh,c,s,1.3);
    for(let r=0;r<14;r++){ const ins=Math.floor(r*1.6); R(x+15+ins,GY-hh-1-r,74-2*ins,1,r%2?INK.terra:INK.terraDk); } for(let k2=0;k2<6;k2++){ const rr=2+Math.floor(hash(s,k2,1,9)*10); R(x+24+Math.floor(hash(s,k2,2,9)*50),GY-hh-1-rr,3,1,"#3a2a20"); }
    chimney(x+70,GY-hh-10,10,"#8a5a40");
    for(let c2=0;c2<4;c2++) win(x+24+c2*16,GY-hh+8,6,9,{sh:"#5a6a4a"}); win(x+24,GY-18,6,9,{}); win(x+72,GY-18,6,9,{}); door(x+48,GY-14,8,14,"#3a3530",{main:true});
    ivy(x+18,GY-hh,40,hh,s,true);
    for(let k2=0;k2<60;k2++){ const px=x+2+Math.floor(hash(s,k2,61,1)*100); R(px,GY-2-Math.floor(hash(s,k2,62,1)*9),1,2+Math.floor(hash(s,k2,63,1)*4),pick(["#5a6a3a","#6a7a3a","#7a7a44","#4a5a30"],hash(s,k2,64,1))); }
    for(let xx=x;xx<x+w;xx+=4) if(hash(s,xx,65,1)<.7){ const lean=hash(s,xx,66,1)<.3; R(xx+(lean?1:0),GY-8,1,8,"#8a7a5a"); } R(x,GY-6,44,1,"#8a7a5a"); R(x+60,GY-7,44,1,"#8a7a5a");
    CUR.top=GY-hh-14;
  }
  // the agent's board comes down once the builders move in
  if(!CUR.mods.building&&!L.underConstruction){ const bx=x+(k==="crown"?4:k==="docks"?72:66); CUR.posts.push(()=>saleBoard(bx,GY,oc)); }
}

/* ---------- level 1: terrace ---------- */
function lot1(x,st,L){
  const s=CUR.seed, k=st.k, oc=L.owner, w=LW, [c0,c1,c2]=lotPalette(1,st); const door0=oc||st.door;
  if(k==="docks"||k==="foundry"||k==="tannery"){
    const n=k==="docks"?2:3, hw=Math.floor((w-4)/n), hh=k==="foundry"?46:50;
    for(let j=0;j<n;j++){ const hx=x+2+j*hw, col=[c0,c1,c2][j]; wall(hx,GY-hh,hw-1,hh,k==="foundry"?shade(col,.82):col,"brick",s+j);
      if(k==="foundry") weathering(hx,GY-hh,hw-1,hh,col,s+j,.35);
      R(hx,GY-hh,hw-1,2,shade(col,.75));
      win(hx+5,GY-hh+8,6,9,{sill:true,box:k!=="foundry"}); win(hx+hw-12,GY-hh+8,6,9,{sill:true,box:k!=="foundry"});
      win(hx+5,GY-hh+24,6,9,{sill:true});
      door(hx+hw-12,GY-14,7,14,j===0||k!=="docks"?door0:st.door,{main:j===0,fan:true,steps:true});
      if(k==="docks"&&j===1){ shopfront(hx+3,GY-13,hw-18,13,oc||"#3d5a48",{goods:["#c9a54a","#8a6a3a","#efe6cf"],sign:"CHANDLER",signC:"#2f4f3a"}); }
    }
    roofPitch(x+2,GY-hh,w-5,11,k==="tannery"?"#6a4a3a":INK.slate);
    for(let j=0;j<n;j++){ chimney(x+2+j*hw+(j===n-1?hw-12:8),GY-hh-8,8,k==="foundry"?"#5e3a30":"#7a3a2a",k==="foundry"||k==="tannery"?(k==="foundry"?"#7a746e":"#b8b0a0"):false); }
    if(k==="tannery"){ R(x+w/2-3,GY-hh-26,7,26,"#7a3e2a"); R(x+w/2-4,GY-hh-27,9,2,"#5a2a1e"); CHIMS.push([x+w/2,GY-hh-29,"#b8a890"]); }
    if(k==="foundry"){ line(x+6,GY-hh+20,x+w-6,GY-hh+21,"#3a3530"); for(let i=0;i<5;i++) R(x+12+i*18,GY-hh+21,3,4,pick(["#efe6cf","#a3271f","#8a8a92","#c9b98a"],hash(s,i,1,1))); }
    if(oc) flag(x+w-14,GY-hh-24,oc,L.mortgaged);
    CUR.top=GY-hh-12;
  } else if(k==="market"){
    for(let j=0;j<2;j++){ const hx=x+3+j*50, hw=48, hh=48, col=j?c1:c0;
      R(hx,GY-16,hw,16,col); R(hx-2,GY-hh,hw+4,hh-16,shade(col,1.02)); R(hx-2,GY-17,hw+4,1,"#4a3426");
      for(let xx=hx-2;xx<=hx+hw;xx+=8) R(xx,GY-hh,2,hh-16,"#4a3426"); R(hx-2,GY-hh,hw+4,2,"#4a3426"); R(hx-2,GY-hh+15,hw+4,2,"#4a3426");
      for(let xx=hx;xx<hx+hw-6;xx+=16){ line(xx+1,GY-hh+15,xx+7,GY-hh+3,"#4a3426"); line(xx+14,GY-hh+15,xx+8,GY-hh+3,"#4a3426"); }
      win(hx+4,GY-hh+19,6,7,{box:true}); win(hx+hw-10,GY-hh+19,6,7,{box:true}); win(hx+20,GY-hh+5,6,7,{});
      gable(hx-2,GY-hh,hw+4,16,"tri",st.roof,shade(st.roof,.8)); win(hx+hw/2-2,GY-hh-9,4,5,{plain:true});
      shopfront(hx+2,GY-13,hw-4,13,j?(oc||"#6b7a3c"):(oc||"#a3271f"),{door:true,main:j===0,goods:["#c8402e","#e3cc7e","#6f8f4a","#e8a040"]});
      if(oc&&j===0) R(hx+hw-9,GY-11,7,11,oc);
    }
    if(oc) flag(x+52,GY-78,oc,L.mortgaged);
    CUR.top=GY-66;
  } else if(k==="canal"){
    const houses=[[x+2,32,62,"step",c0],[x+35,32,56,"bell",c1],[x+68,34,60,"neck",c2]];
    houses.forEach(([hx,hw,hh,gs,col],j)=>{ wall(hx,GY-hh,hw,hh,col,col==="#9a5b42"?"brick":"stucco",s+j); gable(hx,GY-hh,hw,14,gs,col,"#f3eedf");
      for(let f=0;f<3;f++){ const yy=GY-hh+5+f*15; if(yy>GY-20) break; win(hx+5,yy,6,9,{frame:"#f3eedf",sh:j===1?"#2f4a66":null}); win(hx+hw-11,yy,6,9,{frame:"#f3eedf",sh:j===1?"#2f4a66":null}); }
      door(hx+hw/2-4,GY-14,8,14,j===0?door0:shade(col,.6),{main:j===0,fan:true,frame:"#f3eedf",steps:true}); R(hx+hw/2,GY-hh-12,1,4,INK.iron); R(hx+hw/2-1,GY-hh-12,3,1,INK.iron); });
    if(oc) flag(x+18,GY-90,oc,L.mortgaged);
    CUR.top=GY-78;
  } else if(k==="univ"){
    for(let j=0;j<2;j++){ const hx=x+4+j*50, hw=46, hh=44; wall(hx,GY-hh,hw,hh,j?st.walls[1]:st.walls[0],"stone",s+j);
      roofPitch(hx,GY-hh,hw,12,INK.slate); R(hx+hw/2-5,GY-hh-12,10,9,st.stone); gable(hx+hw/2-6,GY-hh-3,12,8,"tri",INK.slate,INK.slateDk); win(hx+hw/2-2,GY-hh-10,4,6,{point:true});
      win(hx+6,GY-hh+8,6,10,{point:true,frame:"#e8dcc0"}); win(hx+hw-12,GY-hh+8,6,10,{point:true,frame:"#e8dcc0"});
      win(hx+6,GY-20,6,10,{point:true,box:true}); door(hx+hw-14,GY-15,8,15,j===0?door0:"#4a3a5a",{main:j===0,arch:true});
      chimney(hx+4,GY-hh-6,8,"#8a7a6a"); ivy(hx,GY-hh,hw*0.4,hh,s+j,false); }
    if(oc) flag(x+28,GY-82,oc,L.mortgaged);
    CUR.top=GY-70;
  } else if(k==="embassy"){
    for(let j=0;j<2;j++){ const hx=x+3+j*50, hw=48, hh=58, col=j?c1:c0; wall(hx,GY-hh,hw,hh,col,"stucco",s+j); R(hx,GY-16,hw,16,shade(col,.95)); for(let yy=GY-15;yy<GY;yy+=3) R(hx,yy,hw,1,shade(col,.88));
      cornice(hx,GY-hh-2,hw,shade(col,.9)); R(hx+2,GY-hh-6,hw-4,4,col); for(let xx=hx+3;xx<hx+hw-3;xx+=3) R(xx,GY-hh-5,1,3,shade(col,.8));
      for(let c2=0;c2<3;c2++){ win(hx+6+c2*14,GY-hh+6,6,11,{key:true,bal:true,frame:shade(col,1.05)}); win(hx+6+c2*14,GY-hh+24,6,9,{key:true,frame:shade(col,1.05)}); }
      R(hx+28,GY-19,14,2,shade(col,.85)); R(hx+29,GY-17,2,17,"#f3eedf"); R(hx+39,GY-17,2,17,"#f3eedf"); door(hx+32,GY-15,6,15,j===0?door0:"#2b2a26",{main:j===0,fan:true,steps:true});
      win(hx+8,GY-13,6,9,{frame:shade(col,1.05)}); railings(hx,GY,24,6); }
    if(oc) flag(x+50,GY-80,oc,L.mortgaged);
    CUR.top=GY-68;
  } else { // crown: a detached villa in its garden
    const hx=x+20, hw=64, hh=40, col=c0; wall(hx,GY-hh,hw,hh,col,"stucco",s);
    for(let r=0;r<14;r++){ const ins=Math.floor(r*2); R(hx-4+ins,GY-hh-1-r,hw+8-2*ins,1,r%2?INK.terra:INK.terraDk); } snowLine(hx+24,GY-hh-14,16);
    chimney(hx+10,GY-hh-6,12,"#9a5a40"); chimney(hx+52,GY-hh-6,12,"#9a5a40");
    win(hx+6,GY-hh+6,7,10,{sh:"#4f6f5a",box:true}); win(hx+hw-13,GY-hh+6,7,10,{sh:"#4f6f5a",box:true}); win(hx+29,GY-hh+6,6,10,{});
    R(hx+2,GY-17,hw-4,2,"#efe6cf"); for(let xx=hx+3;xx<hx+hw-3;xx+=10) R(xx,GY-15,1,15,"#efe6cf"); win(hx+8,GY-13,8,10,{}); win(hx+hw-16,GY-13,8,10,{});
    door(hx+28,GY-14,8,14,door0,{main:true,fan:true}); tree(x+6,GY,{blightable:true}); tree(x+96,GY,{blightable:true});
    hedge(x,GY,18,5,s); hedge(x+86,GY,18,5,s+1); for(let xx=x+18;xx<x+86;xx+=3) R(xx,GY-5,1,5,"#efe6cf"); R(x+18,GY-4,68,1,"#efe6cf");
    if(oc) flag(hx+40,GY-hh-30,oc,L.mortgaged);
    CUR.top=GY-hh-16;
  }
}

/* ---------- level 2: tenement ---------- */
function lot2(x,st,L){
  const s=CUR.seed, k=st.k, oc=L.owner, w=LW, [c0,c1,c2]=lotPalette(2,st); const aw=oc||"#6b4a2b";
  if(k==="docks"){
    const hh=78; wall(x+2,GY-hh,w-4,hh,c0,"brick",s); R(x+2,GY-hh,w-4,3,shade(c0,.75)); R(x+w-6,GY-hh,4,hh,shade(c0,.82));
    for(let f=0;f<4;f++){ const yy=GY-hh+8+f*15; R(x+44,yy-1,16,12,"#4a3a2a"); R(x+45,yy,14,10,"#5a4028"); for(let r=0;r<10;r+=3) R(x+45,yy+r,14,1,"#6a4a30"); if(f===1){ R(x+45,yy,14,10,INK.glass); } }
    for(let f=0;f<4;f++) for(let c=0;c<2;c++){ win(x+10+c*14,GY-hh+9+f*15,6,9,{sill:true,box:f===1}); win(x+68+c*14,GY-hh+9+f*15,6,9,{sill:true,box:f===1}); }
    R(x+50,GY-hh-8,3,8,"#3a2a1e"); R(x+50,GY-hh-8,14,2,"#3a2a1e"); line(x+62,GY-hh-6,x+62,GY-hh+40+Math.round(Math.sin(SC.t*.8)*3),"#6b5a3a"); R(x+60,GY-hh+40+Math.round(Math.sin(SC.t*.8)*3),5,4,"#9a7a4a");
    roofPitch(x+2,GY-hh,w-4,9,INK.slate); chimney(x+12,GY-hh-6,10); chimney(x+86,GY-hh-6,10);
    shopfront(x+4,GY-14,w-8,14,aw,{door:true,main:true,sign:"THE ANCHOR",signC:"#2f4f3a",goods:["#c9a54a","#8a5a3a"]});
    if(oc) flag(x+80,GY-hh-26,oc,L.mortgaged); CUR.top=GY-hh-10;
  } else if(k==="tannery"||k==="foundry"){
    const hh=k==="foundry"?80:76, col=k==="foundry"?shade(c0,.85):c0; wall(x+2,GY-hh,w-4,hh,col,"brick",s); if(k==="foundry") weathering(x+2,GY-hh,w-4,hh,col,s,.3);
    R(x+2,GY-hh,w-4,3,shade(col,.75)); R(x+w-6,GY-hh,4,hh,shade(col,.82)); R(x+2,GY-18,w-4,18,k==="tannery"?"#c8b898":shade(col,.9)); for(let yy=GY-16;yy<GY;yy+=4) R(x+2,yy,w-4,1,shade(k==="tannery"?"#c8b898":col,.9));
    for(let f=0;f<4;f++){ const yy=GY-hh+8+f*14; R(x+2,yy+11,w-4,1,shade(col,.88)); for(let c=0;c<5;c++) win(x+9+c*18,yy,6,8,{sill:true,bal:k==="foundry"&&(f===1||f===3)&&c%2===0,box:k==="tannery"&&f===2}); }
    if(k==="tannery") for(let f=0;f<2;f++){ const yy=GY-hh+18+f*28; sag(x+15,yy,x+87,yy,3,"#3a3530",1); for(let i=0;i<7;i++) R(x+20+i*10,yy+1+Math.round(Math.sin((i+1)/8*Math.PI)*3),4,4+(i%2),pick(["#efe6cf","#c8402e","#8a9ab0","#e3cc7e","#f3eedf"],hash(s,f,i,1))); }
    if(k==="foundry"){ const fx=x+w-14; for(let f=0;f<4;f++){ const yy=GY-hh+18+f*14; R(fx-4,yy,14,1,INK.iron); line(fx-4,yy,fx+8,yy+13,INK.iron); R(fx-4,yy-3,1,3,INK.iron); R(fx+9,yy-3,1,3,INK.iron); R(fx-4,yy-3,14,1,INK.iron);} }
    roofPitch(x+2,GY-hh,w-4,8,st.roof); chimney(x+20,GY-hh-6,10,"#5e3a30",k==="foundry"?"#7a746e":false); chimney(x+70,GY-hh-6,10,"#5e3a30",k==="foundry"?"#7a746e":false);
    shopfront(x+6,GY-14,52,14,aw,{main:false,goods:["#c9b98a","#8a6a3a"],sign:k==="tannery"?"LEATHER":"IRONMONGER"}); door(x+66,GY-14,8,14,oc||st.door,{main:true,fan:true});
    if(oc) flag(x+44,GY-hh-24,oc,L.mortgaged); CUR.top=GY-hh-10;
  } else if(k==="market"||k==="canal"){
    const gs=k==="canal"?["step","bell","neck"]:["step","tri","step"]; const hh=[70,78,72];
    for(let j=0;j<3;j++){ const hx=x+2+j*34, hw=33, col=[c0,c1,c2][j]; wall(hx,GY-hh[j],hw,hh[j],col,k==="canal"&&col==="#9a5b42"?"brick":"stucco",s+j);
      gable(hx,GY-hh[j],hw,15,gs[j],gs[j]==="tri"?st.roof:col,k==="canal"?"#f3eedf":shade(col,1.15));
      for(let f=0;f<4;f++){ const yy=GY-hh[j]+6+f*13; if(yy>GY-26) break; win(hx+5,yy,6,8,{frame:k==="canal"?"#f3eedf":null,box:f===1&&k==="market"}); win(hx+hw-11,yy,6,8,{frame:k==="canal"?"#f3eedf":null,box:f===1&&k==="market"}); }
      if(k==="canal"){ R(hx+hw/2,GY-hh[j]-13,1,5,INK.iron); R(hx+hw/2-2,GY-hh[j]-13,5,1,INK.iron); door(hx+hw/2-4,GY-15,8,15,j===1?(oc||st.door):shade(col,.55),{main:j===1,fan:true,frame:"#f3eedf",steps:true}); win(hx+4,GY-13,4,8,{frame:"#f3eedf"}); }
      else shopfront(hx+1,GY-14,hw-2,14,j===1?aw:pick(["#a3271f","#2f4f3a","#2a3f6b","#6b4a2b"],hash(s,j,7,7)),{door:true,main:j===1,goods:["#c8402e","#e3cc7e","#6f8f4a","#e8a040","#efe6cf"]});
    }
    if(oc) flag(x+52,GY-hh[1]-30,oc,L.mortgaged); CUR.top=GY-96;
  } else if(k==="univ"){
    const hh=74, col=st.walls[0]; wall(x+2,GY-hh,w-4,hh,col,"ashlar",s);
    for(let b=0;b<5;b++){ const bx=x+2+b*24; R(bx,GY-hh+4,4,hh-4,shade(col,1.06)); R(bx+3,GY-hh+4,1,hh-4,shade(col,.85)); R(bx-1,GY-hh,6,4,shade(col,.95)); P(bx+1,GY-hh-2,shade(col,.9)); P(bx+2,GY-hh-3,shade(col,.9)); }
    for(let c=0;c<4;c++){ win(x+11+c*24,GY-hh+10,8,20,{point:true,frame:"#e8dcc0"}); win(x+11+c*24,GY-hh+40,8,14,{point:true,frame:"#e8dcc0"}); }
    R(x+1,GY-hh-1,w-2,2,shade(col,.8)); for(let xx=x+2;xx<x+w-2;xx+=4) R(xx,GY-hh-4,2,3,shade(col,.9));
    roofPitch(x+3,GY-hh-4,w-6,8,INK.slate); R(x+48,GY-hh-26,8,14,col); for(let r=0;r<8;r++) R(x+48+Math.floor(r/2),GY-hh-27-r,8-r,1,INK.copper); R(x+50,GY-hh-22,4,6,"#2b2a26"); P(x+52,GY-hh-19,INK.brass); P(x+52,GY-hh-36,INK.brass);
    door(x+47,GY-18,10,18,oc||st.door,{main:true,arch:true,frame:"#e8dcc0"});
    if(oc) flag(x+86,GY-hh-24,oc,L.mortgaged); ivy(x+2,GY-hh+20,20,hh-20,s,false); CUR.top=GY-hh-30;
  } else if(k==="embassy"){
    const hh=78, col=c0; wall(x+2,GY-hh,w-4,hh,col,"stucco",s); R(x+2,GY-22,w-4,22,shade(col,.95)); for(let yy=GY-20;yy<GY;yy+=4) R(x+2,yy,w-4,1,shade(col,.86));
    for(let p=0;p<5;p++){ const px=x+4+p*24; R(px,GY-hh+4,3,hh-26,shade(col,1.06)); R(px+2,GY-hh+4,1,hh-26,shade(col,.88)); R(px-1,GY-hh+4,5,2,shade(col,.9)); }
    for(let c=0;c<4;c++){ win(x+13+c*24,GY-hh+8,7,14,{key:true,bal:true,frame:shade(col,1.05)}); win(x+13+c*24,GY-hh+32,7,12,{key:true,frame:shade(col,1.05)}); win(x+13+c*24,GY-hh+50,7,6,{frame:shade(col,1.05)}); }
    cornice(x+2,GY-hh-2,w-4,shade(col,.9)); for(let xx=x+4;xx<x+w-4;xx+=4) R(xx,GY-hh-7,2,5,shade(col,.9)); R(x+2,GY-hh-8,w-4,1,shade(col,.8));
    R(x+38,GY-26,28,3,shade(col,.88)); for(let c=0;c<4;c++) R(x+40+c*7,GY-23,2,23,"#f3eedf"); door(x+47,GY-18,9,18,oc||"#2b2a26",{main:true,fan:true,steps:true});
    railings(x+2,GY,34,7); railings(x+68,GY,34,7);
    if(oc) flag(x+52,GY-hh-22,oc,L.mortgaged); CUR.top=GY-hh-10;
  } else { // crown: a big villa with a corner turret
    const hx=x+6, hw=74, hh=62, col=c0; wall(hx,GY-hh,hw,hh,col,"stucco",s);
    for(let r=0;r<12;r++){ const ins=Math.floor(r*2.4); R(hx-3+ins,GY-hh-1-r,hw-14+6-2*ins,1,r%2?INK.terra:INK.terraDk); }
    const tx=hx+hw-16; R(tx-2,GY-hh-12,20,hh+12,shade(col,1.04)); R(tx+16,GY-hh-12,2,hh+12,shade(col,.82)); for(let r=0;r<20;r++){ const ww=Math.max(1,Math.round(22*(1-r/20))); R(tx+8-Math.floor(ww/2),GY-hh-13-r,ww,1,r%3?INK.terra:INK.terraDk); } P(tx+8,GY-hh-34,INK.brass); P(tx+8,GY-hh-35,INK.brass);
    for(let f=0;f<3;f++){ win(tx+4,GY-hh-6+f*18,8,10,{arch:true}); }
    for(let f=0;f<2;f++){ win(hx+8,GY-hh+8+f*20,7,11,{sh:"#4f6f5a",box:true}); win(hx+26,GY-hh+8+f*20,7,11,{sh:"#4f6f5a",box:true}); }
    R(hx+40,GY-24,8,24,shade(col,.95)); win(hx+41,GY-22,6,10,{}); door(hx+12,GY-16,9,16,oc||st.door,{main:true,fan:true,steps:true});
    chimney(hx+20,GY-hh-6,12,"#9a5a40"); tree(x+92,GY,{big:true,blightable:true}); hedge(x,GY,8,6,s); R(x+86,GY-8,18,8,"#cdbf9e"); R(x+86,GY-9,18,1,"#e6dcc0"); R(x+82,GY-12,4,12,"#e6dcc0");
    if(oc) flag(tx+7,GY-hh-50,oc,L.mortgaged); CUR.top=GY-hh-36;
  }
}

/* ---------- level 3: block ---------- */
function lot3(x,st,L){
  const s=CUR.seed, k=st.k, oc=L.owner, w=LW, [c0]=lotPalette(3,st); const aw=oc||"#6b4a2b";
  const hh=104;
  if(k==="docks"||k==="foundry"||k==="tannery"){
    const col=k==="foundry"?shade(c0,.82):k==="tannery"?"#a8705a":c0; wall(x+1,GY-hh,w-2,hh,col,"brick",s); if(k==="foundry") weathering(x+1,GY-hh,w-2,hh,col,s,.3);
    R(x+w-5,GY-hh,4,hh,shade(col,.8));
    for(let p=0;p<5;p++) R(x+1+p*25,GY-hh,3,hh,shade(col,.9));
    for(let f=0;f<6;f++) for(let c=0;c<4;c++){ if(k==="foundry"&&f===5&&c===0) continue; win(x+9+c*25,GY-hh+12+f*14,9,9,{arch:true,key:true,frame:"#c8b898"}); }
    R(x+1,GY-hh+2,w-2,8,k==="docks"?"#2f4f3a":"#3a3530"); txt(k==="docks"?"BONDED STORES":k==="tannery"?"HIDE & CO":"ANVIL WORKS",x+w/2,GY-hh+4,INK.brass,true);
    cornice(x+1,GY-hh-2,w-2,"#b8a888");
    if(k==="docks"){ R(x+70,GY-hh-20,3,18,"#3a3a40"); R(x+60,GY-hh-20,26,2,"#3a3a40"); line(x+62,GY-hh-18,x+71,GY-hh-10,"#3a3a40"); line(x+82,GY-hh-18,x+82,GY-hh+14+Math.round(Math.sin(SC.t*.6)*6),"#6b5a3a"); R(x+80,GY-hh+14+Math.round(Math.sin(SC.t*.6)*6),5,3,INK.iron); }
    if(k==="tannery"){ for(let kk=0;kk<3;kk++){ const sx=x+6+kk*30; for(let r=0;r<10;r++) R(sx,GY-hh-3-r,Math.max(1,30-r*3),1,r%2?"#6a4a3a":"#5a3e30"); R(sx+28-27+r0(0),GY-hh-12,1,9,"#8fa2a4"); } }
    if(k==="foundry"){ R(x+80,GY-hh-40,8,40,"#5e3a30"); R(x+79,GY-hh-42,10,2,"#3a2a20"); for(let yy=GY-hh-38;yy<GY-hh;yy+=6) R(x+80,yy,8,1,"#4a2a20"); CHIMS.push([x+84,GY-hh-44,"#6a645e",true]); }
    if(k==="foundry"){ // the casting-shop arch: a dark hall, the furnace mouth glowing at the back, a stoker with his rake
      const fx=x+7, fy=GY-20, dkb=shade(col,.62), hall=CUR.mods.dark?"#0e0b0a":"#17110e";
      R(fx-1,fy,26,20,dkb); disc(fx+12,fy,13,dkb); R(fx+1,fy,22,20,hall); disc(fx+12,fy,11,hall);
      for(let a=0;a<11;a++){ const an=Math.PI*(a/10); P(fx+12-Math.round(Math.cos(an)*12),fy-Math.round(Math.sin(an)*12),"#b8a888"); } R(fx+11,fy-13,3,2,"#c8b898");
      R(fx+8,fy+6,10,9,"#2a1610"); R(fx+9,fy+5,8,1,"#2a1610"); R(fx+7,fy+15,12,5,"#241a14"); R(fx+7,fy+15,12,1,"#3a2a20");
      const hot=!CUR.mods.charred; if(hot){ GLOWS.push({x:fx+10,y:fy+8,w:6,h:6,c:"#ff8a2a",pulse:true}); GLOWS.push({x:fx+11,y:fy+11,w:4,h:2,c:"#ffd27a",pulse:true}); GLOWS.push({x:fx+2,y:GY-1,w:20,h:1,c:"#a8401a",pulse:true}); }
      R(fx+3,fy+9,3,9,"#0c0908"); R(fx+3,fy+7,3,2,"#0c0908"); R(fx+2,fy+7,5,1,"#0c0908"); P(fx+3,fy+18,"#0c0908"); P(fx+5,fy+18,"#0c0908"); line(fx+6,fy+12,fx+9,fy+15,"#0c0908");
      R(fx,GY-1,24,1,"#2a1e16"); }
    else shopfront(x+4,GY-16,42,16,aw,{goods:["#c9a54a","#8a5a3a"],sign:k==="docks"?"SHIPPING":"OFFICE"});
    door(x+56,GY-18,12,18,oc||st.door,{main:true,arch:true}); R(x+74,GY-20,24,20,"#4a3a2a"); for(let yy=GY-19;yy<GY;yy+=3) R(x+74,yy,24,1,"#5a4a3a");
    if(oc) flag(x+20,GY-hh-26,oc,L.mortgaged); CUR.top=GY-hh-14;
  } else if(k==="market"){
    const col="#d8c8a0"; wall(x+1,GY-hh,w-2,hh,col,"ashlar",s);
    for(let a=0;a<5;a++){ const ax=x+3+a*20; R(ax,GY-20,18,20,"#3a3530"); R(ax+1,GY-22,16,2,"#3a3530"); R(ax+3,GY-23,12,1,"#3a3530"); R(ax+2,GY-18,14,12,"#5f7376"); if(!CUR.mods.dark&&SC.dim>0) LIGHTS.push([ax+2,GY-18,14,12,"#e9b85a",null,null,false]); R(ax,GY-24,18,1,shade(col,.8)); }
    for(let f=0;f<5;f++) for(let c=0;c<6;c++){ if(f<=1&&(c===2||c===3)) continue; win(x+7+c*16,GY-hh+14+f*14,6,9,{frame:"#efe6cf",box:f===2}); }
    R(x+40,GY-hh+8,24,22,shade(col,1.05)); disc(x+52,GY-hh+19,8,"#efe6cf"); disc(x+52,GY-hh+19,7,"#f3eedf"); R(x+52,GY-hh+13,1,6,INK.ink); R(x+52,GY-hh+19,4,1,INK.ink); for(let a=0;a<12;a++) P(x+52+Math.round(Math.cos(a*Math.PI/6)*6),GY-hh+19+Math.round(Math.sin(a*Math.PI/6)*6),INK.ink);
    if(SC.dim>0&&!SC.outage&&!CUR.mods.dark) GLOWS.push({clock:true,x:x+52,y:GY-hh+19,r:7,c:"#f6e9b8"});
    cornice(x+1,GY-hh-2,w-2,shade(col,.9)); mansard(x+2,GY-hh-3,w-4,14,INK.slate,4,s);
    for(let k2=0;k2<26;k2++) R(x+1+k2*4,GY-27,2,3,k2%2?aw:"#e6dcc0"); txt("EXCHANGE",x+w/2,GY-hh+34,INK.ink,true);
    CUR.door={x:x+45,y:GY-18,w:14,h:18}; DOORS.push({x:x+45,y:GY-18,w:14,h:18,lot:CUR.i,main:true});
    if(oc) flag(x+52,GY-hh-34,oc,L.mortgaged); CUR.top=GY-hh-18;
  } else if(k==="canal"){
    const col=c0; wall(x+1,GY-hh,w-2,hh,col,"brick",s); R(x+1,GY-24,w-2,24,"#d4c6a4"); for(let yy=GY-22;yy<GY;yy+=4) R(x+1,yy,w-2,1,"#bfb090");
    for(let f=0;f<5;f++) for(let c=0;c<5;c++) win(x+9+c*19,GY-hh+8+f*15,7,10,{frame:"#f3eedf",sh:f%2?"#2f4a66":null});
    cornice(x+1,GY-hh-2,w-2,"#f3eedf"); mansard(x+2,GY-hh-3,w-4,16,INK.slate,4,s); R(x+50,GY-hh-24,3,10,INK.iron); R(x+50,GY-hh-24,10,2,INK.iron); line(x+58,GY-hh-22,x+58,GY-hh+40,"#6b5a3a");
    shopfront(x+4,GY-18,40,16,aw,{goods:["#c9a54a","#efe6cf","#2a3f6b"],sign:"MERCHANT"}); door(x+56,GY-20,10,20,oc||st.door,{main:true,arch:true,frame:"#f3eedf",steps:true}); win(x+76,GY-18,8,12,{frame:"#f3eedf"});
    if(oc) flag(x+24,GY-hh-36,oc,L.mortgaged); CUR.top=GY-hh-20;
  } else if(k==="univ"){
    const col=st.walls[1]; wall(x+1,GY-80,w-2,80,col,"ashlar",s); R(x+w-4,GY-80,3,80,shade(col,.82));
    for(let c=0;c<6;c++){ R(x+6+c*17,GY-58,4,48,"#efe6cf"); R(x+9+c*17,GY-58,1,48,"#cfc4a8"); R(x+5+c*17,GY-60,6,2,"#e0d6bc"); R(x+5+c*17,GY-10,6,2,"#e0d6bc"); }
    for(let c=0;c<5;c++){ win(x+13+c*17,GY-52,6,14,{arch:true,frame:"#e8dcc0"}); win(x+13+c*17,GY-32,6,12,{frame:"#e8dcc0"}); }
    R(x+1,GY-80,w-2,16,shade(col,1.05)); txt("LIBRARY",x+w/2,GY-75,shade(col,.6),true); cornice(x+1,GY-82,w-2,shade(col,.9));
    R(x+28,GY-96,48,14,col); for(let c=0;c<6;c++) R(x+31+c*8,GY-96,2,14,"#efe6cf"); R(x+26,GY-97,52,2,shade(col,.85));
    dome(x+52,GY-98,22,INK.copper,{lc:"#e8dcc0"}); door(x+46,GY-18,12,18,oc||st.door,{main:true,arch:true,frame:"#e8dcc0",steps:true});
    if(oc) flag(x+52,GY-134,oc,L.mortgaged); CUR.top=GY-128;
  } else if(k==="embassy"){
    const col=c0; wall(x+1,GY-96,w-2,96,col,"ashlar",s); R(x+w-4,GY-96,3,96,shade(col,.84));
    R(x+28,GY-74,48,4,shade(col,.92)); for(let r=0;r<10;r++) R(x+28+r*2.4,GY-75-r,48-r*4.8,1,shade(col,r%2?.96:1.02)); R(x+50,GY-81,4,3,INK.brass);
    for(let c=0;c<6;c++){ R(x+30+c*8,GY-70,4,52,"#f3eedf"); R(x+33+c*8,GY-70,1,52,"#d8ceb4"); R(x+29+c*8,GY-70,6,2,"#e6dcc8"); }
    for(let f=0;f<4;f++){ win(x+8,GY-90+f*20,8,12,{key:true,bal:f===1,frame:"#fbf6e8"}); win(x+88,GY-90+f*20,8,12,{key:true,bal:f===1,frame:"#fbf6e8"}); }
    for(let f=0;f<2;f++) for(let c=0;c<5;c++) win(x+34+c*8,GY-60+f*18,3,10,{frame:"#fbf6e8",plain:true});
    cornice(x+1,GY-98,w-2,shade(col,.9)); for(let xx=x+2;xx<x+w-2;xx+=4) R(xx,GY-104,2,6,shade(col,.9)); R(x+1,GY-105,w-2,1,shade(col,.8));
    R(x+26,GY-18,52,3,"#e6dcc8"); R(x+24,GY-15,56,2,"#d8ceb4"); R(x+22,GY-13,60,2,"#cfc4a8"); door(x+48,GY-30,10,17,oc||"#2b2a26",{main:true,arch:true,frame:"#fbf6e8"});
    railings(x+1,GY,22,8); railings(x+82,GY,22,8);
    flag(x+20,GY-118,oc||"#7a3c4a",L.mortgaged); flag(x+82,GY-118,pick(["#2a3f6b","#2f4f3a","#c9a54a","#5a3f7a"],hash(s,5,5,5)),L.mortgaged); CUR.top=GY-108;
  } else { // crown: mansion block
    const col=c0; wall(x+1,GY-90,w-2,90,col,"stucco",s); R(x+w-4,GY-90,3,90,shade(col,.84)); R(x+1,GY-20,w-2,20,shade(col,.94)); for(let yy=GY-18;yy<GY;yy+=4) R(x+1,yy,w-2,1,shade(col,.86));
    for(let f=0;f<4;f++){ R(x+1,GY-88+f*17+14,w-2,1,shade(col,.9)); for(let c=0;c<5;c++) win(x+8+c*19,GY-86+f*17,8,11,{bal:f===0||f===2,box:f===1||f===3,frame:"#fbf6e8",sh:f===3?"#4f6f5a":null}); }
    cornice(x+1,GY-92,w-2,shade(col,.9)); mansard(x+2,GY-93,w-4,16,INK.slate,5,s);
    for(let k2=0;k2<3;k2++) for(let j=0;j<10;j++) R(x+8+k2*36+j,GY-22,1,3,j%2?aw:"#e6dcc0");
    door(x+46,GY-18,12,18,oc||st.door,{main:true,arch:true,frame:"#fbf6e8",steps:true}); win(x+12,GY-15,12,10,{}); win(x+80,GY-15,12,10,{});
    tree(x-2,GY,{blightable:true}); if(oc) flag(x+52,GY-128,oc,L.mortgaged); CUR.top=GY-112;
  }
}
function r0(v){ return v; }

/* ---------- level 4: the Art Deco tower ---------- */
// a lettered fascia on its own dark panel with a gilt edge, so the name never fights the window grid
function towerSign(cx,y,s,gold){ const w=textW(s)+8, x=Math.round(cx-w/2); R(x-1,y-1,w+2,11,gold); R(x,y,w,9,"#24211c"); R(x,y+8,w,1,"#1a1814"); txt(s,cx,y+2,gold,true); }
function lot4(x,st,L){
  const s=CUR.seed, k=st.k, oc=L.owner, w=LW, sc=st.tower, dk=shade(sc,.86), gold="#c9a54a";
  const tiers=[[2,w-4,0,60],[14,w-28,60,104],[24,w-48,104,128],[32,w-64,128,140]];
  tiers.forEach(([dx,tw,y0,y1],ti)=>{
    R(x+dx,GY-y1,tw,y1-y0,sc); for(let kk=dx+4;kk<dx+tw-3;kk+=7) R(x+kk,GY-y1,1,y1-y0,dk); R(x+dx+tw-4,GY-y1,4,y1-y0,shade(sc,.8)); R(x+dx,GY-y1,1,y1-y0,shade(sc,1.08));
    R(x+dx-1,GY-y1-1,tw+2,1,ti>=2?gold:shade(sc,.7)); snowLine(x+dx-1,GY-y1-1,tw+2);
    const rows=Math.floor((y1-y0-6)/7), cols=Math.floor((tw-6)/7);
    for(let f=0;f<rows;f++) for(let c=0;c<cols;c++){ if(ti===0&&f>=rows-2) continue; win(x+dx+5+c*7,GY-y1+4+f*7,3,5,{frame:dk,plain:true,lightBias:1.1}); }
  });
  // chevrons and the crown
  for(let kk=0;kk<7;kk++) P(x+w/2-7+kk*2,GY-142+(kk%2),gold);
  const cx=x+w/2;
  if(k==="docks"){ R(cx-1,GY-160,2,18,"#5a5a5a"); for(let yy=GY-158;yy<GY-142;yy+=4) R(cx-3,yy,6,1,"#5a5a5a"); const bl=SC.dim>0&&((SC.f>>3)%2===0); R(cx-1,GY-162,2,2,bl?"#ff4a3a":"#7a2c22"); if(bl) GLOWS.push({x:cx-2,y:GY-163,w:4,h:4,c:"#ff6a5a"}); for(let f=0;f<3;f++) disc(x+10,GY-46+f*12,2,INK.glass); CUR.posts.push(()=>towerSign(cx,GY-58,"PORTHAVEN LINE",gold)); }
  else if(k==="canal"){ for(let r=0;r<22;r++) R(cx-Math.floor((22-r)/5),GY-142-r,Math.max(1,Math.floor((22-r)/2.5)),1,INK.copper); P(cx,GY-166,gold); }
  else if(k==="univ"){ dome(cx,GY-141,12,INK.copper,{noLantern:true}); R(cx-1,GY-150,2,6,INK.ink); R(cx,GY-149,8,2,"#8a8a8a"); }
  else if(k==="embassy"){ for(let f=-1;f<=1;f++) flag(cx+f*14-1,GY-158,f===0?(oc||"#7a3c4a"):f<0?"#2a3f6b":"#2f4f3a",L.mortgaged); }
  else if(k==="crown"){ for(let t=0;t<4;t++){ const tx=x+36+t*9; R(tx,GY-146,1,4,"#4b3a2a"); disc(tx,GY-148,3,SC.season==="winter"?"#5a6a5a":"#4d6b37"); } R(cx-6,GY-154,12,2,gold); for(let t=0;t<5;t++) R(cx-6+t*3,GY-157+(t%2),1,3,gold); }
  else if(k==="foundry"){ for(let r=0;r<26;r++){ const hw=Math.floor((26-r)/6); P(cx-hw,GY-142-r,"#5a5a62"); P(cx+hw,GY-142-r,"#5a5a62"); if(r%4===0) R(cx-hw,GY-142-r,hw*2+1,1,"#5a5a62"); } const bl=SC.dim>0&&((SC.f>>2)%2===0); P(cx,GY-169,bl?"#ff4a3a":"#7a2c22"); if(bl) GLOWS.push({x:cx-1,y:GY-170,w:3,h:3,c:"#ff6a5a"}); }
  else if(k==="market"){ disc(cx,GY-136,6,"#efe6cf"); R(cx,GY-140,1,4,INK.ink); R(cx,GY-136,3,1,INK.ink); if(SC.dim>0&&!SC.outage&&!CUR.mods.dark) GLOWS.push({clock:true,x:cx,y:GY-136,r:6,c:"#f6e9b8"}); CUR.posts.push(()=>towerSign(cx,GY-58,"EMPORIUM",gold)); }
  else { R(cx-1,GY-152,2,10,gold); R(cx-3,GY-146,6,1,gold); }
  // entrance
  R(x+4,GY-16,w-8,16,"#3a3530"); R(cx-9,GY-15,18,15,"#7a5a2a"); R(cx,GY-15,1,15,gold); R(cx-11,GY-19,22,3,gold); for(let kk=0;kk<7;kk++) P(cx-9+kk*3,GY-21+Math.abs(3-kk)%3,gold);
  if(SC.dim>0&&!CUR.mods.dark) GLOWS.push({x:cx-8,y:GY-14,w:16,h:12,c:"#e9c870"});
  CUR.door={x:cx-9,y:GY-15,w:18,h:15}; DOORS.push({x:cx-9,y:GY-15,w:18,h:15,lot:CUR.i,main:true});
  for(let kk=0;kk<2;kk++){ const sx=kk?x+w-38:x+8; R(sx,GY-14,28,10,"#5f7376"); if(!CUR.mods.dark&&SC.dim>0) LIGHTS.push([sx,GY-14,28,10,"#e9b85a",null,null,false]); }
  if(oc){ R(x+6,GY-58,5,30,oc); R(x+w-11,GY-58,5,30,oc); R(x+6,GY-29,5,1,gold); R(x+w-11,GY-29,5,1,gold); R(x+7,GY-56,3,1,gold); R(x+w-10,GY-56,3,1,gold); }
  if(L.mortgaged) flag(cx+10,GY-158,oc||"#6b4a2b",true);
  CUR.top=GY-160;
}

/* scaffolding, a hoist and two workmen around a lot (underConstruction, and the construction event) */
const NEXT_H=[56,70,86,112,150];
function scaffold(x,L,busy,t){
  const lv=Math.min(4,(L.level||0)+1), HT=NEXT_H[lv], w=LW, oc=L.owner;
  const pole="#a8884e", plank="#7a6038";
  for(let px=x-2;px<=x+w+1;px+=9) R(px,GY-HT,1,HT,pole);
  for(let yy=GY-HT;yy<GY;yy+=10){ R(x-3,yy,w+6,1,plank); R(x-3,yy+1,w+6,1,"#5a4628"); }
  for(let yy=GY-HT;yy<GY-10;yy+=20) for(let px=x-2;px<x+w-8;px+=18) line(px,yy+10,px+9,yy,"#8a6a3a");
  if(oc) alpha(.85,()=>{ R(x+4,GY-HT+11,18,Math.min(30,HT-20),shade(oc,1.05)); for(let yy=GY-HT+12;yy<GY-HT+11+Math.min(30,HT-20);yy+=3) R(x+4,yy,18,1,shade(oc,.9)); });
  // hoarding at the foot
  R(x-2,GY-9,w+4,9,"#8a6a48"); for(let px=x;px<x+w;px+=4) R(px,GY-9,1,9,"#7a5a3a"); R(x-2,GY-10,w+4,1,"#5a4028");
  R(x+30,GY-8,44,6,"#efe6cf"); txt(lv===4?"TOWER RISING":"BUILDING",x+52,GY-7,INK.ink,true);
  for(let k=0;k<w;k+=4) R(x+k,GY-1,2,1,k%8?"#e0a020":"#2b2a26");
  // hoist
  const hy=busy?GY-HT+8+Math.round((Math.sin(t*.9)+1)*.5*(HT-24)):GY-HT/2;
  R(x+w-8,GY-HT-14,2,HT+14,"#b08d3c"); R(x+w-30,GY-HT-14,24,2,"#b08d3c"); disc(x+w-28,GY-HT-12,1,"#5a5a5a");
  line(x+w-28,GY-HT-11,x+w-28,hy,"#2b2a26"); R(x+w-31,hy,7,4,"#9a7a4a"); R(x+w-31,hy,7,1,"#b8955a"); if(busy) for(let k=0;k<3;k++) R(x+w-30+k*2,hy-2,2,2,"#a4533a");
  return {HT,hy};
}

/* =====================================================================
   LAYOUT — lots along the street, with the ward's own landmarks between
   ===================================================================== */
function layout(n){
  n=clamp(n,1,4); const free=W-n*LW; const edge=n===1?Math.floor(free/2):clamp(Math.floor(free/(n+1)),26,64); const inner=n>1?(free-2*edge)/(n-1):0;
  const lots=[], gaps=[]; let x=0;
  gaps.push({x:0,w:edge,pos:"L"}); x=edge;
  for(let i=0;i<n;i++){ lots.push({x:Math.round(x),w:LW}); x+=LW; if(i<n-1){ gaps.push({x:Math.round(x),w:Math.round(inner),pos:"M",i}); x+=inner; } }
  gaps.push({x:Math.round(x),w:W-Math.round(x),pos:"R"});
  return {lots,gaps};
}

/* ---------- the ward's landmarks between the lots ---------- */
function gapLandmark(gp,st,ward){
  const x=gp.x, w=gp.w, k=st.k, s=ward*131+gp.x;
  if(w<34){ // a narrow alley: steps, a lamp bracket and a drainpipe
    R(x,GY-40,w,40,"#2b2622"); R(x,GY-40,w,1,"#3a332c"); for(let yy=GY-36;yy<GY;yy+=6) R(x+2,yy,w-4,1,"#35302a"); R(x+w/2-1,GY-30,2,30,"#3a3530");
    R(x+3,GY-24,4,1,INK.iron); R(x+5,GY-24,1,3,INK.iron); R(x+4,GY-21,3,3,"#3a3530"); if(SC.dim>0&&!SC.outage) GLOWS.push({x:x+4,y:GY-21,w:3,h:3,c:"#ffd27a",cone:true}); return; }
  if(k==="docks"){
    R(x,GY-10,w,10,"#6e675a"); for(let xx=x;xx<x+w;xx+=6) R(xx,GY-10,1,10,"#5e584c");
    const cx=x+w/2; R(cx-14,GY-62,3,52,"#3a3a40"); R(cx+11,GY-62,3,52,"#3a3a40"); line(cx-13,GY-30,cx+12,GY-50,"#3a3a40"); line(cx-13,GY-50,cx+12,GY-30,"#3a3a40");
    R(cx-18,GY-66,40,5,"#5a5a62"); R(cx-30,GY-64,60,2,"#4a4a52"); for(let k2=0;k2<15;k2++) P(cx-28+k2*4,GY-63,"#2b2a30");
    const hk=cx+18+Math.round(Math.sin(SC.t*.35)*6), hy=GY-38+Math.round(Math.sin(SC.t*.5)*10); line(hk,GY-62,hk,hy,"#2b2a26"); R(hk-1,hy,3,2,INK.iron); R(hk-4,hy+2,9,5,"#9a7a4a"); R(hk-4,hy+2,9,1,"#b8955a");
    for(let k2=0;k2<4;k2++){ R(x+4+k2*9,GY-8-(k2%2)*7,8,7,k2%2?"#8a6a3a":"#9a7a4a"); R(x+4+k2*9,GY-8-(k2%2)*7,8,1,"#b8955a"); } for(let k2=0;k2<3;k2++){ R(x+w-24+k2*7,GY-8,6,8,"#5a4028"); R(x+w-24+k2*7,GY-6,6,1,"#3a2a1e"); }
    snowLine(cx-18,GY-66,40);
  } else if(k==="tannery"){
    R(x,GY-26,w,26,"#6a5a42"); for(let xx=x;xx<x+w;xx+=3) R(xx,GY-26,1,26,"#5a4a36"); R(x,GY-27,w,1,"#4a3a2a");
    for(let v=0;v<Math.floor(w/22);v++){ const vx=x+4+v*22; R(vx,GY-10,18,10,"#5a4028"); R(vx-1,GY-11,20,1,"#3a2a1e"); R(vx,GY-7,18,1,"#3a2a1e"); R(vx+1,GY-10,16,2,pick(["#8a6a2a","#6a7a3a","#9a5a2a","#7a5a6a"],hash(s,v,1,1)));
      if(!reduced&&hash(v,Math.floor(SC.t*2),3,3)<.3) PARTS.push({x:vx+4+Math.random()*10,y:GY-12,vx:.05,vy:-.25,life:40,max:40,c:"#d8d4c8",t:"steam"}); }
    for(let f=0;f<Math.floor(w/26);f++){ const fx=x+6+f*26; R(fx,GY-44,1,18,"#4a3a2a"); R(fx+18,GY-44,1,18,"#4a3a2a"); R(fx,GY-44,19,1,"#4a3a2a"); R(fx+2,GY-43,15,12,pick(["#c8a878","#a8885a","#d8b888"],hash(s,f,2,2))); R(fx+2,GY-43,15,1,"#8a6a4a"); }
  } else if(k==="market"){
    R(x,GY-2,w,2,"#a5846a");
    const n=Math.max(1,Math.floor(w/32)); for(let i=0;i<n;i++){ const sx=x+Math.round((w-n*32)/2)+i*32+2, col=pick(["#a3271f","#2f4f3a","#2a3f6b","#c9a54a","#6b4a2b"],hash(s,i,3,3));
      R(sx,GY-22,1,22,"#4a3a2a"); R(sx+27,GY-22,1,22,"#4a3a2a"); for(let k2=0;k2<14;k2++) R(sx+k2*2,GY-26,2,4,k2%2?col:"#efe6cf"); for(let k2=0;k2<7;k2++) R(sx+1+k2*4,GY-22,2,1,col);
      R(sx,GY-10,28,2,"#7a5a3a"); R(sx+1,GY-8,26,8,"#5a4028");
      for(let k2=0;k2<12;k2++) P(sx+2+k2*2,GY-11-(k2%2),pick(["#c8402e","#e3cc7e","#6f8f4a","#e8a040","#efe6cf","#8a3a5a"],hash(s,i,k2,4)));
      snowLine(sx,GY-26,28);
      person(sx+14,GY-7,{look:look(i%2?"shopper":"worker",s+i),dir:i%2?-1:1,pose:"stand",f:SC.f}); }
    if(w>80){ const cx=x+w/2; R(cx-3,GY-40,6,30,"#b8a888"); R(cx-5,GY-12,10,4,"#a89878"); R(cx-7,GY-8,14,8,"#a89878"); R(cx-1,GY-48,2,8,"#a89878"); R(cx-3,GY-46,6,2,"#a89878"); }
  } else if(k==="foundry"){
    R(x,GY-30,w,30,"#4a3430"); for(let yy=GY-28;yy<GY;yy+=3) R(x,yy,w,1,"#3e2c28"); R(x+w/2-10,GY-24,20,24,"#2b2520"); for(let xx=x+w/2-9;xx<x+w/2+10;xx+=3) R(xx,GY-24,1,24,"#3a3430");
    GLOWS.push({x:x+w/2-9,y:GY-23,w:18,h:4,c:"#ff8a2a",pulse:true});
    const cx=x+w/2; R(cx-5,GY-150,10,120,"#5e3a30"); R(cx-6,GY-152,12,3,"#3a2a20"); for(let yy=GY-146;yy<GY-30;yy+=8) R(cx-5,yy,10,1,"#4a2a20"); R(cx-5,GY-148,10,1,"#c9a54a");
    CHIMS.push([cx,GY-154,"#5a544e",true]); CHIMS.push([cx+2,GY-154,"#6a645e",true]);
  } else if(k==="canal"){ // a side canal running away from us, with the street humped over it on a bridge
    const wtr=SC.waterC; R(x,GY-28,w,38,wtr); for(let r=0;r<10;r++){ const yy=GY-28+r*4; for(let xx=x+((r*7)%9);xx<x+w;xx+=9) R(xx+Math.round(Math.sin(SC.t*.8+r)*2),yy,4,1,shade(wtr,1.15)); }
    for(let side=0;side<2;side++){ for(let h2=0;h2<4;h2++){ const hx=side?x+w-6-h2*4:x+h2*4, hh=40-h2*8, hw=6-h2; R(side?hx-hw+6:hx,GY-28-hh,hw,hh,shade(SC.farC,1.2-h2*.08)); } }
    R(x,GY-30,w,3,"#8a8272"); // far quay
    // the bridge
    const bx=x, bw=w; for(let i=0;i<bw;i++){ const t=i/bw; const hump=Math.round(Math.sin(t*Math.PI)*5); R(bx+i,GY-4-hump,1,14+hump,"#a89a82"); P(bx+i,GY-4-hump,"#c8bca4"); }
    for(let i=4;i<bw-4;i+=4){ const t=i/bw; const hump=Math.round(Math.sin(t*Math.PI)*5); R(bx+i,GY-10-hump,1,6,"#8a8272"); } for(let i=0;i<bw;i++){ const t=i/bw; P(bx+i,GY-10-Math.round(Math.sin(t*Math.PI)*5),"#7a7262"); }
    ell(bx+bw/2,GY+10,Math.floor(bw*.36),11,wtr); for(let i=-Math.floor(bw*.36);i<=Math.floor(bw*.36);i++){ const yy=GY+10-Math.floor(11*Math.sqrt(Math.max(0,1-(i*i)/((bw*.36)*(bw*.36))))); P(bx+bw/2+i,yy-1,"#7a7262"); }
    R(bx+4,GY-14,2,10,INK.iron); R(bx+bw-6,GY-14,2,10,INK.iron);
    CUR_BRIDGES.push({x:bx,w:bw});
  } else if(k==="univ"){
    const cx=x+w/2, gw=Math.min(w-6,46); wall(cx-gw/2,GY-60,gw,60,st.walls[0],"ashlar",s); R(cx-8,GY-30,16,30,"#2b2622"); disc(cx,GY-30,8,"#2b2622"); for(let r=0;r<10;r++) P(cx-9+Math.round(Math.cos(r*Math.PI/9)*-9)+9,GY-30-Math.round(Math.sin(r*Math.PI/9)*9),"#e8dcc0");
    R(cx-10,GY-100,20,40,st.walls[1]); for(let yy=GY-96;yy<GY-60;yy+=4) R(cx-10,yy,20,1,shade(st.walls[1],.92)); disc(cx,GY-86,6,"#efe6cf"); R(cx,GY-90,1,4,INK.ink); R(cx,GY-86,3,1,INK.ink);
    for(let r=0;r<16;r++) R(cx-Math.floor((16-r)/1.8),GY-101-r,Math.max(1,Math.floor((16-r)/0.9)),1,INK.slate); P(cx,GY-118,INK.brass); R(cx-12,GY-62,24,2,shade(st.walls[1],.8));
    for(let k2=0;k2<4;k2++) R(cx-gw/2+2+k2*((gw-4)/3),GY-63,2,3,shade(st.walls[0],.9));
    if(SC.dim>0&&!SC.outage) GLOWS.push({clock:true,x:cx,y:GY-86,r:6,c:"#f6e9b8"}); ivy(cx-gw/2,GY-60,gw,60,s,false);
    if(w-gw>16){ tree(x+4,GY,{blightable:true}); tree(x+w-6,GY,{blightable:true}); }
  } else if(k==="embassy"){
    R(x,GY-3,w,3,"#d8ceb4"); railings(x+2,GY-3,w-4,12); R(x+2,GY-16,4,16,"#e6dcc8"); R(x+w-6,GY-16,4,16,"#e6dcc8"); R(x+1,GY-18,6,2,"#d8ceb4"); R(x+w-7,GY-18,6,2,"#d8ceb4");
    disc(x+4,GY-20,2,"#d8ceb4"); disc(x+w-4,GY-20,2,"#d8ceb4");
    const nf=Math.max(1,Math.floor((w-16)/16)); const FL=[["#2a3f6b","#efe6cf","#a3271f"],["#2f4f3a","#efe6cf","#c9a54a"],["#c9a54a","#2b2a26"],["#a3271f","#efe6cf"],["#5a3f7a","#c9a54a"],["#2f6b6b","#efe6cf"]];
    for(let i=0;i<nf;i++){ const fx=x+10+i*((w-20)/Math.max(1,nf-1||1)); R(fx,GY-60,1,57,"#d8d8d0"); P(fx,GY-61,INK.brass); const fl=FL[(ward+i)%FL.length]; const wv=reduced?0:Math.sin(SC.t*3+i);
      for(let b=0;b<fl.length;b++) for(let xx=0;xx<9;xx++) R(fx+1+xx,GY-60+b*Math.ceil(6/fl.length)+Math.round(Math.sin(xx*.7+SC.t*4+i)*(xx/9)*1.2*(reduced?0:1)),1,Math.ceil(6/fl.length),fl[b]); }
    if(w>70){ const bx=x+w-26; R(bx,GY-20,9,20,"#2b2a26"); R(bx-1,GY-22,11,2,"#2b2a26"); R(bx+1,GY-18,7,16,"#3a3530"); person(bx+4,GY-1,{look:look("guard",ward),dir:-1,pose:"attention",f:0}); }
  } else { // crown: a garden with a fountain
    hedge(x,GY,w,6,s); R(x,GY-6,w,1,"#2f4a28");
    if(w>40){ const cx=x+w/2; R(cx-10,GY-5,20,4,"#d8ceb4"); R(cx-12,GY-2,24,2,"#c8bca4"); R(cx-2,GY-14,4,9,"#d8ceb4"); R(cx-5,GY-15,10,2,"#d8ceb4"); R(cx-1,GY-19,2,4,"#d8ceb4");
      if(!SC.snow&&!reduced) for(let k2=0;k2<2;k2++) PARTS.push({x:cx+(Math.random()-.5),y:GY-20,vx:(Math.random()-.5)*.5,vy:-.6-Math.random()*.3,g:.06,life:22,max:22,c:"#c8dce8",t:"water"}); }
    tree(x+6,GY,{big:true,blightable:true}); tree(x+w-8,GY,{big:true,blightable:true}); if(w>90) tree(x+w/2-24,GY,{blightable:true});
    R(x+2,GY-16,3,16,"#e6dcc0"); R(x+w-5,GY-16,3,16,"#e6dcc0"); disc(x+3,GY-18,2,"#b8a888"); disc(x+w-4,GY-18,2,"#b8a888");
  }
}
let CUR_BRIDGES=[];

/* =====================================================================
   SKY & BACKDROP (drawn straight onto the frame, already in its light)
   ===================================================================== */
const SKY={dawn:["#4a4a6a","#7a6a88","#c08a8a","#e8b090","#f2d6a8"],day:["#9fb8b6","#aec4bd","#c2d3c6","#d4ddca","#e4e6d0"],dusk:["#2e2a46","#5a3a56","#8a4a5a","#bd6e58","#e6a76a"],night:["#080e1c","#0b1222","#111a2f","#17223b","#1e2b47"]};
const FARC={dawn:"#6a6280",day:"#8fa39b",dusk:"#5d4256",night:"#182036"};
function skyCols(){ let c=SKY[SC.tod].slice(); const wx=SC.weather;
  if(wx==="overcast"||wx==="rain"||wx==="snow") c=c.map(h=>mix(h,SC.tod==="night"?"#101420":"#8a9094",.55));
  if(wx==="storm") c=c.map(h=>mix(h,"#2a3038",.7)); if(wx==="fog") c=c.map(h=>mix(h,SC.tod==="night"?"#2a3038":"#c4c8c2",.6)); return c; }
function drawSky(){
  const c=skyCols(), n=c.length, bh=GY/n;
  for(let i=0;i<n;i++) R(0,i*bh,W,bh+1,c[i]);
  for(let i=1;i<n;i++){ const y0=Math.round(i*bh); for(let x=0;x<W;x+=2){ P(x,y0-1,c[i]); P(x+1,y0,c[i-1]); } }
  const clear=SC.weather==="clear"||SC.weather==="auto";
  if(clear||SC.weather==="snow"&&false){
    if(SC.tod==="day") { disc(402,30,10,"#efe4bc"); alpha(.25,()=>disc(402,30,14,"#f3ecc8")); }
    else if(SC.tod==="dawn") { disc(70,GY-86,15,"#f6c890"); alpha(.3,()=>disc(70,GY-86,20,"#f8d8a8")); }
    else if(SC.tod==="dusk") { disc(410,GY-78,16,"#f3b46c"); alpha(.3,()=>disc(410,GY-78,22,"#f6c88a")); }
  }
  if(SC.tod==="night"&&SC.weather!=="storm"&&SC.weather!=="fog"){ if(clear){ disc(62,26,7,"#e8e4cf"); disc(65,24,6,c[0]); }
    for(let k=0;k<110;k++){ const sx=Math.floor(hash(k,4,4,4)*W), sy=Math.floor(hash(k,5,4,4)*(GY-60)); if(!clear&&(SC.weather!=="overcast"||hash(k,6,6,6)<.8)) continue; P(sx,sy,hash(k,Math.floor(SC.t*2),1,1)<.92?"#cfd4e8":"#6a7290"); } }
  // clouds
  const nC=clear?5:SC.weather==="overcast"||SC.weather==="rain"||SC.weather==="snow"?11:SC.weather==="storm"?13:4;
  for(let k=0;k<nC;k++){ const cw=34+((k*37)%40), cx=((SC.t*(2+k%3*1.2)+k*97)%(W+cw*2))-cw, cy=Math.round(8+((k*23)%(clear?60:44)));
    const T=SC.tod; let cc=T==="day"?"#eef0e4":T==="dusk"?"#d99a8a":T==="dawn"?"#e8b8a8":"#232e48", cs=T==="day"?"#cdd6cc":T==="dusk"?"#a8687a":T==="dawn"?"#b88a98":"#1a2238";
    if(!clear){ cc=mix(cc,"#7a8086",.5); cs=mix(cs,"#5a6066",.5); } if(SC.weather==="storm"){ cc=mix(cc,"#3a4048",.6); cs=mix(cs,"#22282e",.6); }
    R(cx+6,cy,cw-12,3,cc); R(cx,cy+3,cw,4,cc); R(cx+cw*.3,cy-3,cw*.35,3,cc); R(cx+cw*.55,cy-1,cw*.25,2,cc); R(cx+2,cy+7,cw-4,2,cs); }
}

/* a church spire, point at the top: cx, the y of its tip, its height and the width at its foot */
function spire(cx,yTop,h,maxW,col){ for(let r=0;r<h;r++){ let w=Math.max(1,Math.round(1+(maxW-1)*r/Math.max(1,h-1))); if(w%2===0) w++; R(cx-(w>>1),yTop+r,w,1,col); } }
function skyline(seed,base,minH,maxH,col,o){ o=o||NOMODS; let x=-4,k=0; while(x<W){ const fw=8+Math.floor(hash(k,1,seed,1)*(o.wide||12)), fh=minH+Math.floor(hash(k,2,seed,2)*(maxH-minH));
    R(x,base-fh,fw-1,fh,col); const r=hash(k,3,seed,3);
    if(o.gables&&r<.5){ for(let rr=0;rr<Math.floor(fw/2);rr++) R(x+rr,base-fh-rr-1,fw-1-2*rr,1,col); }
    else if(o.steps&&r<.7){ R(x+2,base-fh-3,fw-5,3,col); R(x+Math.floor(fw/2)-1,base-fh-5,2,2,col); }
    else if(r<.12){ for(let rr=0;rr<10;rr++) R(x+Math.floor(fw/2)-Math.floor((10-rr)/4),base-fh-rr,Math.max(1,Math.floor((10-rr)/2)),1,col); }
    if(SC.tod==="night"||SC.tod==="dusk") for(let wy=base-fh+3;wy<base-3;wy+=4) for(let wx=x+1;wx<x+fw-2;wx+=3) if(hash(wx,wy,k,SC.q)<(SC.outage?.02:.13)) P(wx,wy,"#b8954a");
    x+=fw; k++; } }

function drawBackdrop(ward){
  const st=WARDS[ward], k=st.k, fc=SC.farC, mc=shade(fc,.86), T=SC.tod;
  let sea=T==="day"?"#7a9aa0":T==="dawn"?"#8a7a90":T==="dusk"?"#7a5a6a":"#14203a"; const wx=SC.weather;
  if(wx==="overcast"||wx==="rain"||wx==="snow"||wx==="rain-light") sea=mix(sea,T==="night"?"#0e1420":"#6a767c",.45);
  else if(wx==="storm") sea=mix(sea,"#28323a",.62); else if(wx==="fog") sea=mix(sea,T==="night"?"#2a3038":"#b8bcb6",.5);
  // distant hills
  for(let x=0;x<W;x++){ const hh=8+Math.round(5*Math.sin(x/53+ward)+3*Math.sin(x/17+ward*2)); R(x,GY-70-hh,1,hh+2,shade(fc,1.08)); }
  if(k==="docks"||k==="crown"){
    const hz=GY-74; R(0,hz,W,74,sea); R(0,hz,W,6,shade(sea,.94)); R(0,hz+16,W,74-16,shade(sea,1.05)); for(let x=0;x<W;x+=2){ P(x,hz+6,shade(sea,.94)); P(x+1,hz+16,sea); } for(let r=0;r<12;r++) for(let x=((r*13)%17);x<W;x+=17) R(x+Math.round((SC.t*(1+r%3))%17),hz+3+r*5,4+(r%3),1,shade(sea,1.14));
    if(T==="dusk"||T==="dawn") for(let r=0;r<12;r++) R((T==="dusk"?400:60)+Math.floor(hash(r,Math.floor(SC.t*3),1,1)*10)-6,hz+2+r*3,8,1,"#f3b46c");
    if(T==="night") for(let r=0;r<10;r++) R(62+Math.floor(hash(r,Math.floor(SC.t*3),2,1)*6),hz+2+r*3,3,1,"#c9c6b0");
    BOATS.forEach(b=>drawBoat(b,hz));
  }
  if(k==="docks"){
    R(330,GY-78,150,4,T==="night"?"#2a2a36":"#8a8272"); for(let y=GY-110;y<GY-78;y++){ const lw=5+Math.floor((y-(GY-110))/9); const red=((y-(GY-110))>>2)%2; R(452-(lw>>1),y,lw,1,T==="night"?(red?"#4a1a1a":"#6a6a70"):(red?"#a3271f":"#efe6cf")); }
    R(446,GY-111,12,1,INK.ink); R(448,GY-116,8,5,SC.dim>0?"#fff2b0":"#d8d4b8"); R(447,GY-117,10,1,INK.ink); R(450,GY-119,4,2,INK.ink);
    if(SC.dim>0) LIGHTHOUSE.on=true;
    const cc=shade(fc,.75); for(const [cx,hh] of [[300,62],[360,54]]){ R(cx,GY-hh,3,hh,cc); R(cx-30,GY-hh,48,2,cc); for(let q=0;q<12;q++) P(cx-28+q*4,GY-hh+2,cc); line(cx-28,GY-hh+2,cx+1,GY-hh+20,cc); R(cx-20,GY-hh+2,1,16+Math.round(Math.sin(SC.t*.3+cx)*5),cc); }
    // the far side of the harbour: a stone quay the old town stands on, so it never sits in the water
    const qy=GY-34, qc=shade(fc,.84); R(0,qy,W,GY-qy,qc); R(0,qy,W,1,shade(fc,1.12)); R(0,qy+1,W,1,shade(fc,.7)); for(let x=6;x<W;x+=23) R(x,qy-2,1,2,shade(fc,.6));
    alpha(.5,()=>{ for(let x=0;x<W;x+=2) P(x+((x>>1)%2),qy-1,shade(sea,1.2)); });
    const gh=shade(fc,.9); R(30,GY-52,44,52,gh); for(let c2=0;c2<7;c2++) R(30+c2*7,GY-58,1,58,shade(fc,.72)); R(28,GY-58,48,1,shade(fc,.72)); R(28,GY-38,48,1,shade(fc,.72)); R(28,GY-20,48,1,shade(fc,.72));
    skyline(11,GY,18,40,mc,{gables:true});
  } else if(k==="tannery"){
    for(const kx of [70,140,380]){ for(let r=0;r<24;r++){ const ww=Math.round(16*(1-r/30)); R(kx-ww,GY-40-r,ww*2,1,mc); } CHIMS_BG.push([kx,GY-66,"#a89070"]); }
    for(const cx of [210,250,430]){ R(cx,GY-90,5,60,shade(fc,.8)); CHIMS_BG.push([cx+2,GY-92,"#9a8060"]); }
    R(300,GY-60,14,30,mc); spire(307,GY-78,18,12,mc);
    skyline(22,GY,16,36,mc,{});
  } else if(k==="market"){
    skyline(33,GY,24,50,fc,{gables:true,wide:9});
    const cx=300; R(cx-26,GY-80,52,80,mc); R(cx-30,GY-120,12,80,mc); R(cx+18,GY-120,12,80,mc); for(let r=0;r<34;r++){ const ww=Math.max(1,Math.round(7*(1-r/34))); R(cx-24-ww,GY-120-r,ww*2,1,mc); R(cx+24-ww,GY-120-r,ww*2,1,mc); }
    for(let r=0;r<20;r++) R(cx-26+r,GY-81-r,52-2*r,1,mc); disc(cx,GY-100,4,shade(mc,1.25)); if(SC.dim>0&&!SC.outage){ alpha(.22,()=>disc(cx,GY-100,6,"#e8c870")); disc(cx,GY-100,4,"#c9a85a"); P(cx,GY-102,shade(mc,.7)); P(cx+1,GY-100,shade(mc,.7)); }
    R(110,GY-110,12,70,mc); R(108,GY-114,16,4,mc); spire(116,GY-126,12,14,mc);
    skyline(34,GY,14,34,shade(fc,.8),{gables:true,wide:8});
  } else if(k==="foundry"){
    const glow=SC.dim>0; for(const [cx,hh] of [[40,120],[90,104],[170,140],[330,112],[400,130],[450,96]]){ R(cx,GY-hh,6,hh,mc); R(cx-1,GY-hh-2,8,2,shade(mc,.8)); CHIMS_BG.push([cx+3,GY-hh-4,glow?"#4a4048":"#8a847c",true]); }
    R(230,GY-90,40,90,mc); R(238,GY-110,24,20,mc); R(244,GY-124,12,14,mc); for(let r=0;r<6;r++) R(226+r*2,GY-60+r*8,48-4*r,1,shade(mc,.7));
    R(270,GY-70,60,3,mc); for(let q=0;q<15;q++) line(270+q*4,GY-67,274+q*4,GY-62,mc); R(200,GY-30,30,30,mc);
    // the works' glow on its own smoke at night; a brown industrial haze by day
    if(glow) [[1,.07],[.72,.08],[.46,.1],[.24,.12]].forEach(([s2,a])=>alpha(a,()=>ell(252,GY-74,Math.round(86*s2),Math.round(30*s2),"#e0702e")));
    else [[1,.035],[.75,.04],[.5,.045]].forEach(([s2,a])=>alpha(a,()=>ell(250,GY-78,Math.round(130*s2),Math.round(24*s2),"#8a7a6a")));
    skyline(44,GY,22,46,shade(fc,.82),{steps:true});
  } else if(k==="canal"){
    skyline(55,GY,30,56,fc,{steps:true,wide:8});
    const mx=96, my=GY-70; R(mx-6,my,12,40,mc); for(let r=0;r<12;r++) R(mx-6+Math.floor(r/3),my-r,12-2*Math.floor(r/3),1,mc);
    const a=reduced?0.4:SC.t*.5; for(let s2=0;s2<4;s2++){ const an=a+s2*Math.PI/2; for(let l=2;l<26;l++){ const px=mx+Math.cos(an)*l, py=my-8+Math.sin(an)*l; P(px,py,shade(mc,.8)); if(l>8){ P(px+Math.cos(an+Math.PI/2)*2,py+Math.sin(an+Math.PI/2)*2,shade(mc,.9)); } } } disc(mx,my-8,1,shade(mc,.7));
    R(360,GY-118,10,90,mc); spire(365,GY-148,30,11,mc);
    skyline(56,GY,18,36,shade(fc,.82),{gables:true,wide:7});
  } else if(k==="univ"){
    for(let x=0;x<W;x++){ const hh=14+Math.round(6*Math.sin(x/70)); R(x,GY-30-hh,1,hh,shade(fc,1.04)); }
    skyline(66,GY,22,44,fc,{steps:true});
    const dx=360; R(dx-18,GY-74,36,44,mc); for(let y=0;y<=18;y++){ const ww=Math.floor(Math.sqrt(324-y*y)); R(dx-ww,GY-74-y,ww*2,1,mc); } R(dx-2,GY-92,3,16,shade(mc,.7));
    const d2=150; R(d2-22,GY-70,44,40,mc); for(let y=0;y<=14;y++){ const ww=Math.floor(Math.sqrt(196-y*y)); R(d2-ww,GY-70-y,ww*2,1,mc); } R(d2-1,GY-90,2,6,mc);
    for(const sx of [60,250,430]){ R(sx,GY-90,6,60,mc); spire(sx+3,GY-110,20,7,mc); }
    skyline(67,GY,16,30,shade(fc,.82),{});
  } else if(k==="embassy"){
    skyline(77,GY,28,52,fc,{});
    const cx=240; R(cx-50,GY-70,100,70,mc); R(cx-16,GY-96,32,26,mc); for(let y=0;y<=22;y++){ const ww=Math.floor(Math.sqrt(484-y*y)); R(cx-ww,GY-96-y,ww*2,1,shade(mc,1.06)); } R(cx-2,GY-126,4,8,mc); P(cx,GY-128,mc);
    for(let c2=0;c2<10;c2++) R(cx-46+c2*10,GY-66,3,40,shade(mc,1.1));
    R(80,GY-110,5,80,mc); for(let r=0;r<6;r++) R(80+Math.floor(r/2),GY-110-r,5-r,1,mc);
    for(const fx of [140,330,400]){ R(fx,GY-104,1,40,mc); R(fx+1,GY-104,8,5,shade(mc,1.25)); }
    skyline(78,GY,18,36,shade(fc,.82),{});
  } else if(k==="crown"){
    // the headland: green land, not more sea, with villas, cypresses and the summer palace sitting on its crest
    const hillH=x=>40+Math.round(18*Math.sin(x/90+.6)+6*Math.sin(x/23)), land=mix(fc,T==="night"?"#1c2a22":"#6f8a5a",.4);
    for(let x=0;x<300;x++){ const hh=hillH(x); R(x,GY-hh,1,hh,land); P(x,GY-hh,shade(land,1.12)); }
    for(let x=0;x<300;x+=2) P(x+(x>>1)%2,GY-hillH(x)+3,shade(land,.93));
    for(let v=0;v<9;v++){ const vx=20+v*32, vy=GY-Math.min(hillH(vx),hillH(vx+10))+3; R(vx,vy-6,10,8,mc); for(let r=0;r<4;r++) R(vx-1+r,vy-7-r,12-2*r,1,shade(mc,.9)); }
    for(let c2=0;c2<14;c2++){ const cx=10+c2*21+Math.floor(hash(c2,1,1,1)*8); const by=GY-hillH(cx)+4; for(let r=0;r<14;r++) R(cx-Math.floor((r<4?r:14-r)/3),by-r,1+2*Math.floor((r<4?r:14-r)/3),1,shade(land,.72)); }
    const px=180, py=GY-Math.min(hillH(px-20),hillH(px),hillH(px+19))-12; R(px-20,py,40,14,mc); R(px-6,py-10,12,10,mc); for(let r=0;r<8;r++) R(px-6+r*.75,py-11-r,12-r*1.5,1,mc); R(px,py-26,1,8,mc); R(px+1,py-26,5,3,"#a3271f");
    for(let x=300;x<W;x++){ const ch=Math.max(0,40-Math.round((x-300)*.3)+Math.round(3*Math.sin(x/9))); R(x,GY-ch,1,ch,shade(fc,.92)); }
  }
  // the mid row of neighbours, just behind the street
  if(k==="crown"){ const tc=mix(mc,"#2f4a30",.35); for(let v=0;v<6;v++){ const vx=20+v*80+Math.floor(hash(v,3,3,3)*20); R(vx,GY-26,22,26,shade(mc,1.12)); for(let r2=0;r2<7;r2++) R(vx-2+r2*1.5,GY-27-r2,26-r2*3,1,mix(mc,"#8a4a30",.4)); }
    for(let t2=0;t2<26;t2++){ const tx=Math.floor(hash(t2,8,8,8)*W), r=6+Math.floor(hash(t2,9,9,9)*7), ty=GY-8-Math.floor(hash(t2,7,7,7)*14); R(tx-1,ty,2,GY-ty,shade(tc,.8)); ell(tx,ty-r+2,r,r-1,tc); } }
  else skyline(ward*7+3,GY,30,62,mix(mc,"#000000",.08),{gables:k==="canal"||k==="market",steps:k==="canal"||k==="univ",wide:14});
  CHIMS_BG.forEach(([x,y,c,heavy])=>{ if(!reduced&&hash(Math.floor(SC.t*6),x,1,1)<(heavy?.7:.35)) BGPARTS.push({x,y,vx:.18+Math.random()*.1,vy:-.22-Math.random()*.1,life:heavy?110:70,max:heavy?110:70,c,s:heavy?3:2}); });
  CHIMS_BG.length=0;
  BGPARTS=BGPARTS.filter(p=>{ if(!reduced){ p.x+=p.vx*SC.dt; p.y+=p.vy*SC.dt; p.vx*=1+.004*SC.dt; p.life-=SC.dt; } const a=clamp(p.life/p.max,0,1); alpha(a*.85,()=>R(p.x,p.y,p.s+(1-a)*3,p.s+(1-a)*2,p.c)); return p.life>0; });
  if(reduced&&BGPARTS.length===0){ /* a still plume for reduced motion */ }
  if(SC.weather==="fog"){ alpha(.45,()=>R(0,0,W,GY,SC.tod==="night"?"#2a3038":"#c8ccc6")); }
  else if(SC.weather==="rain"||SC.weather==="storm"||SC.weather==="snow"){ alpha(.18,()=>R(0,0,W,GY,SC.tod==="night"?"#1a2030":"#9aa0a4")); }
}
let CHIMS_BG=[], BGPARTS=[];
const LIGHTHOUSE={on:false};
const BOATS=[{x:40,o:10,v:2.2,k:"sail"},{x:210,o:20,v:-1.4,k:"steam"},{x:320,o:4,v:1,k:"sail"},{x:150,o:2,v:-.7,k:"sail"},{x:400,o:28,v:-1.1,k:"tug"}];
function drawBoat(b,hz){
  if(!reduced){ b.x+=b.v*SC.dt/20; if(b.x>W+40)b.x=-40; if(b.x<-40)b.x=W+40; }
  const x=Math.round(b.x), y=hz+b.o+6, dim=SC.tod==="night";
  if(b.k==="sail"){ R(x,y,12,2,dim?"#1d1c18":"#3a2a1e"); R(x+1,y+2,10,1,dim?"#151410":"#2b2016"); R(x+6,y-11,1,11,"#2b2a26");
    for(let r=0;r<9;r++) R(x+7,y-11+r,1+Math.floor(r*.8),1,dim?"#7a7a82":"#efe9d8"); for(let r=0;r<6;r++) R(x+5-Math.floor(r*.6),y-7+r,1+Math.floor(r*.6),1,dim?"#6a6a72":"#e2dcc8"); if(dim) P(x+6,y-12,"#ffd27a"); }
  else if(b.k==="tug"){ R(x,y,16,3,dim?"#151410":"#2b2a26"); R(x+4,y-4,7,4,dim?"#5a5a60":"#e6dcc0"); R(x+6,y-8,3,4,"#a3271f"); R(x+6,y-9,3,1,"#1d1c18"); if(!reduced&&hash(Math.floor(SC.t*5),x,2,2)<.5) BGPARTS.push({x:x+7,y:y-10,vx:-b.v*.03+.05,vy:-.15,life:50,max:50,c:dim?"#3a4058":"#a8a8a0",s:2}); }
  else { R(x,y,30,4,dim?"#151410":"#2b2a26"); R(x+1,y+4,28,1,"#1d1c18"); R(x+6,y-4,14,4,dim?"#6a6a70":"#e6dcc0"); R(x+12,y-10,4,6,"#a3271f"); R(x+12,y-11,4,1,"#1d1c18"); R(x+3,y-8,1,8,"#2b2a26"); R(x+25,y-8,1,8,"#2b2a26");
    if(dim) for(let k=0;k<5;k++) P(x+4+k*5,y+1,"#ffd27a"); if(!reduced&&hash(Math.floor(SC.t*5),x,3,3)<.5) BGPARTS.push({x:x+14,y:y-12,vx:-b.v*.03+.05,vy:-.15,life:60,max:60,c:dim?"#3a4058":"#a8a8a0",s:2}); }
}

/* =====================================================================
   THE STREET: pavements, road, rails, furniture, foreground
   ===================================================================== */
const GROUND={docks:["#a39a86","#6e675a"],tannery:["#9a8e78","#5e5446"],market:["#a5846a","#6a5444"],foundry:["#8a8478","#4a4640"],canal:["#a8a08c","#5e584c"],univ:["#b0a68e","#5e584c"],embassy:["#c8bea6","#56524a"],crown:["#c4b89c","#52504a"]};
function drawGround(st){
  const [pv,rd]=GROUND[st.k], wet=SC.wet, sn=SC.snow;
  const pave=sn?"#d9dcd4":wet?shade(pv,.78):pv, road=sn?"#b8bcb6":wet?shade(rd,.72):rd;
  R(0,GY,W,KERB-GY,pave); for(let x=0;x<W;x+=10) R(x,GY+1,1,KERB-GY-1,shade(pave,.9)); R(0,GY+4,W,1,shade(pave,.94));
  R(0,KERB,W,2,sn?"#e8ebe4":"#8a8272"); R(0,KERB+2,W,1,"#4a4640");
  R(0,ROAD,W,KERB_N-ROAD,road);
  for(let row=0;row<16;row++) for(let x=(row%2)*2;x<W;x+=4) R(x,ROAD+1+row*2,3,1,(x*7+row)%5?shade(road,1.06):shade(road,.94));
  R(0,RAIL-1,W,1,sn?"#9aa0a0":"#9a917f"); R(0,RAIL,W,1,"#3a3630"); R(0,RAIL+4,W,1,sn?"#9aa0a0":"#9a917f"); R(0,RAIL+5,W,1,"#3a3630");
  if(sn) for(let x=0;x<W;x+=3) if(hash(x,1,9,9)<.5) R(x,ROAD+2+Math.floor(hash(x,2,9,9)*28),2,1,"#e6e9e2");
  if(wet){ for(let k=0;k<24;k++){ const px=Math.floor(hash(k,3,3,3)*W), py=ROAD+3+Math.floor(hash(k,4,3,3)*28); R(px,py,6+Math.floor(hash(k,5,3,3)*10),1,shade(road,1.3)); } }
  R(0,KERB_N,W,2,sn?"#e8ebe4":"#8a8272"); R(0,KERB_N+2,W,1,"#4a4640");
  R(0,KERB_N+3,W,FORE-KERB_N-3,pave); for(let x=4;x<W;x+=12) R(x,KERB_N+3,1,FORE-KERB_N-3,shade(pave,.9));
}
function drawForeground(st,ward){
  const k=st.k, y=FORE, sn=SC.snow;
  if(k==="docks"){ R(0,y,W,2,sn?"#f2f3ee":"#8a8272"); R(0,y+2,W,4,"#6e675a"); for(let x=0;x<W;x+=12) R(x+((x/12)%2?6:0),y+2,1,4,"#5e584c");
    const wc=SC.waterC; R(0,y+6,W,H-y-6,wc); for(let r=0;r<3;r++) for(let x=0;x<W;x+=11) R((x+Math.round(SC.t*(3+r)))%W,y+7+r*2,4,1,shade(wc,1.18));
    for(let bx=20;bx<W;bx+=70){ R(bx,y-4,4,5,INK.iron); R(bx-1,y-5,6,1,"#3a3630"); }
    const tx=300; R(tx,y+5,60,6,"#2b2a26"); R(tx+2,y+5,56,1,"#a3271f"); R(tx+20,y,18,5,"#e6dcc0"); R(tx+26,y-6,5,6,"#a3271f"); line(tx+4,y+5,tx-10,y-3,"#c9b98a");
  } else if(k==="canal"){ R(0,y,W,2,sn?"#f2f3ee":"#8a8272"); R(0,y+2,W,2,"#6e675a"); const wc=SC.waterC; R(0,y+4,W,H-y-4,wc);
    for(let r=0;r<4;r++) for(let x=0;x<W;x+=9) R((x+Math.round(SC.t*(2+r)))%W,y+5+r*2,3,1,shade(wc,1.18));
    if(SC.dim>0) LIGHTS.forEach(l=>{ if(l[1]>GY-60&&hash(l[0],l[1],1,1)<.25) alpha(.4,()=>R(l[0],y+5+Math.floor(hash(l[0],2,2,2)*8),l[2],1,"#e9b85a")); });
    for(let x=6;x<W;x+=8) R(x,y-6,1,6,INK.iron); R(0,y-6,W,1,INK.iron);
    BARGE.x+=reduced?0:BARGE.v*SC.dt/20; if(BARGE.x>W+90) BARGE.x=-120; const bx=Math.round(BARGE.x), by=y+8;
    R(bx,by,80,5,"#3a2a1e"); R(bx+2,by,76,1,"#a3271f"); R(bx+50,by-6,20,6,"#2f4f3a"); R(bx+52,by-5,4,3,SC.dim>0?"#e9b85a":"#3e4c56"); R(bx+60,by-10,2,4,INK.iron); R(bx+6,by-3,40,3,"#5a4a3a"); for(let i=0;i<5;i++) R(bx+8+i*8,by-4,6,1,"#4a3a2a");
    if(!reduced&&hash(Math.floor(SC.t*4),3,3,3)<.4) PARTS.push({x:bx+61,y:by-11,vx:-.1,vy:-.2,life:40,max:40,c:"#a8a8a0",t:"smoke"});
  } else if(k==="embassy"){ R(0,y,W,H-y,"#c8bea6"); railings(0,y+8,W,9); for(let x=0;x<W;x+=40){ R(x,y-1,4,10,"#e6dcc8"); disc(x+2,y-3,2,"#d8ceb4"); } }
  else if(k==="crown"){ R(0,y,W,H-y,"#c4b89c"); for(let x=0;x<W;x+=60) hedge(x,H,46,8,x); for(let x=0;x<W;x+=3) if(!sn&&SC.season!=="winter"&&hash(x,4,4,4)<.4) P(x,H-9,pick(["#c8402e","#e3cc7e","#e8b4b8","#efe6cf"],hash(x,5,5,5))); }
  else if(k==="foundry"){ R(0,y,W,H-y,"#3a3632"); R(0,y+4,W,1,"#8a8478"); R(0,y+9,W,1,"#8a8478"); for(let x=0;x<W;x+=6) R(x,y+3,3,8,"#4a3a2a");
    const wx=Math.round(((SC.t*6)%(W+200))-100); for(let i=0;i<3;i++){ R(wx+i*34,y-2,30,9,"#2b2a26"); R(wx+i*34+2,y-4,26,2,"#1d1c18"); wheel(wx+i*34+6,y+8,2,0); wheel(wx+i*34+24,y+8,2,0); } }
  else if(k==="univ"){ R(0,y,W,H-y,"#b0a68e"); R(0,y+2,W,8,"#9a8e76"); for(let x=0;x<W;x+=8) R(x,y+2,1,8,"#8a7e66"); R(0,y+2,W,1,"#c8bca4"); }
  else { R(0,y,W,H-y,k==="market"?"#8a6a54":"#7a7062"); for(let r=0;r<6;r++) for(let x=(r%2)*3;x<W;x+=6) R(x,y+1+r*2,4,1,shade(k==="market"?"#8a6a54":"#7a7062",1.08)); }
  if(sn&&k!=="docks"&&k!=="canal") for(let x=0;x<W;x+=2) if(hash(x,7,7,7)<.6) P(x,y+Math.floor(hash(x,8,8,8)*(H-y)),"#e6e9e2");
}
const BARGE={x:-60,v:4};

/* street lamps, wire poles, pillar box, poster column */
function furniture(st,ward){
  const sn=SC.snow, out=SC.outage, blight=SC.blight;
  [36,200,364].forEach(px=>{ R(px,WIRE,2,GY-WIRE+4,"#3a2a1e"); R(px-5,WIRE,12,1,"#3a2a1e"); P(px-4,WIRE+1,"#efe6cf"); P(px+5,WIRE+1,"#efe6cf"); });
  for(let x=0;x<W;x++) P(x,WIRE+1+Math.round(Math.sin(((x+80)%164)/164*Math.PI)*2),"rgba(43,42,38,.7)");
  const lampsX=[92,272,448]; lampsX.forEach((lx,i)=>{ R(lx-1,KERB-1,3,2,INK.iron); R(lx,KERB-28,1,28,INK.iron); R(lx-2,KERB-28,5,1,INK.iron); R(lx-1,KERB-34,3,5,INK.iron); R(lx,KERB-33,1,3,"#cfc8a0"); R(lx-2,KERB-35,5,1,INK.iron); P(lx,KERB-36,INK.iron);
    if(sn) R(lx-2,KERB-36,5,1,INK.snow);
    const broken=blight&&i===1; if(SC.dim>0&&!out){ if(!broken||hash(Math.floor(SC.t*8),i,2,2)<.4) LAMPS.push([lx,KERB-33]); } });
  // a pillar box and a poster column
  const pb=ward%2?150:318; R(pb,GY-1,5,9,"#a3271f"); R(pb-1,GY-2,7,2,"#8a1f18"); R(pb+1,GY+2,3,1,INK.ink); snowLine(pb-1,GY-2,7);
  const pc=ward%2?330:120; R(pc,GY-14,7,22,"#3d5a48"); R(pc-1,GY-16,9,2,"#2f4a3a"); R(pc+3,GY-19,1,3,"#2f4a3a"); R(pc+1,GY-10,5,10,blight?"#b8a888":"#efe6cf"); R(pc+1,GY-9,5,1,INK.red); R(pc+1,GY-6,5,1,INK.ink); R(pc+1,GY-4,3,1,INK.ink); snowLine(pc-1,GY-16,9);
  if(st.k==="docks") for(let bx=10;bx<W;bx+=96){ R(bx,KERB-4,3,4,INK.iron); R(bx-1,KERB-5,5,1,"#3a3630"); }
  if(st.k==="market"){ R(410,GY-2,16,8,"#7a5a3a"); disc(412,GY+6,2,"#3a2a1e"); disc(424,GY+6,2,"#3a2a1e"); for(let k2=0;k2<6;k2++) P(412+k2*2,GY-3,pick(["#c8402e","#e3cc7e","#6f8f4a"],hash(k2,1,1,1))); }
  if(st.k==="univ"||st.k==="crown"||st.k==="embassy"){ [140,300].forEach(tx=>tree(tx,KERB-1,{blightable:true})); }
  // a bench
  const bnx=ward%2?236:56; R(bnx,GY+1,14,1,"#6b4a2b"); R(bnx,GY-2,14,1,"#6b4a2b"); R(bnx+1,GY+2,1,3,INK.iron); R(bnx+12,GY+2,1,3,INK.iron);
}
function drawLamps(){ // emissive pass
  LAMPS.forEach(([lx,ly])=>{ R(lx-1,ly,3,3,"#ffd27a"); P(lx,ly+1,"#fff4d0");
    for(let r=0;r<34;r++){ const a=.07+.17*(1-r/34); if(a>.01) alpha(a,()=>R(lx-2-Math.floor(r*.5),ly+3+r,5+(Math.floor(r*.5)*2),1,"#ffd27a")); }
    alpha(.12,()=>ell(lx,KERB-2,16,3,"#ffcf6a")); alpha(.12,()=>ell(lx,KERB-2,9,2,"#ffe6a0"));
    alpha(.22,()=>disc(lx,ly+1,4,"#ffe6a0")); alpha(.1,()=>disc(lx,ly+1,7,"#ffd27a"));
    if(SC.wet){ for(let r=0;r<10;r++) alpha(.3*(1-r/10),()=>R(lx-1+((r*3)%3)-1,ROAD+3+r*2,3,1,"#ffd27a")); } });
}

/* =====================================================================
   AMBIENT LIFE: walkers, the tram, birds, a dog
   ===================================================================== */
let WALKERS=[], TRAM={x:-80,next:3}, TRAFFIC=[], BIRDS=[], DOG={x:180,d:1};
function seedLife(ward){
  const st=WARDS[ward]; WALKERS=[];
  for(let i=0;i<10;i++){ const kind=st.folk[i%st.folk.length], near=i%3===2;
    WALKERS.push({x:hash(i,ward,1,1)*W,d:hash(i,ward,2,1)<.5?-1:1,sp:7+hash(i,ward,3,1)*6,look:look(kind,ward*31+i),y:near?WALK_N:WALK_B-Math.floor(hash(i,ward,4,1)*2),seed:i,pram:kind==="nanny"}); }
  BIRDS=[]; const kind=st.k==="docks"||st.k==="canal"||st.k==="crown"?"gull":"pigeon";
  for(let i=0;i<(kind==="gull"?4:3);i++) BIRDS.push({x:hash(i,ward,5,5)*W,y:24+i*9,v:(i%2?-1:1)*(10+i*3),p:i,k:kind});
  TRAFFIC=[]; TRAM={x:-80,next:2+hash(ward,1,1,1)*4};
}
function drawWalkers(filter){
  WALKERS.forEach(p=>{
    if(filter&&!filter(p)) return;
    if(!reduced&&!p.still){ p.x+=p.d*p.sp*SC.dt/20; if(p.x>W+8)p.x=-8; if(p.x<-8)p.x=W+8; }
    let pose=p.pose||"walk"; if(p.still) pose=p.pose||"stand";
    if(SC.weather==="rain"||SC.weather==="storm"){ const uy=p.y-17; R(p.x-4,uy,9,1,"#1d1c18"); R(p.x-3,uy-1,7,1,"#1d1c18"); R(p.x-1,uy-2,3,1,"#1d1c18"); R(p.x,uy+1,1,4,"#3a3530"); }
    if(p.pram){ pram(p.x+p.d*7,p.y,p.d); pose="pram"; }
    person(p.x,p.y,{look:p.look,dir:p.d,pose,f:Math.floor(SC.t*6)+p.seed,seed:p.seed});
  });
}
function drawDog(){ if(!reduced){ const lead=WALKERS[1]; if(lead){ DOG.x=lead.x-lead.d*8; DOG.d=lead.d; DOG.y=lead.y; } }
  const x=Math.round(DOG.x), y=DOG.y||WALK_B, st=Math.floor(SC.t*8)%2; R(x,y-3,5,2,"#7a5a3a"); const hx=DOG.d>0?x+5:x-2; R(hx,y-4,2,2,"#7a5a3a"); P(hx+(DOG.d>0?1:0),y-5,"#5a4028"); P(x+(st?0:1),y-1,"#5a4028"); P(x+(st?4:3),y-1,"#5a4028"); P(DOG.d>0?x-1:x+5,y-4+st,"#7a5a3a"); }
function drawTramSprite(x,by,o){
  o=o||NOMODS; const len=58, red="#8a2f24", cream="#e6dcc0", lit=o.lit;
  R(x+6,by-24,46,1,"#4b3a34"); R(x+2,by-23,54,1,"#5a4a40");
  R(x,by-22,len,9,cream); R(x,by-13,len,9,red); R(x,by-13,len,1,"#c9a54a"); R(x,by-5,len,1,"#5a2018");
  for(let k=0;k<7;k++){ R(x+4+k*7,by-20,5,5,lit?"#f2d27a":INK.glass); if(!lit) P(x+4+k*7,by-20,INK.glassHi); }
  R(x+51,by-20,5,12,"#2b2520"); R(x+52,by-23,5,2,"#1d1c18"); txt(ROMAN[o.ward||1],x+52-((ROMAN[o.ward||1].length-1)*2),by-23+0,"#ffb347");
  R(x+24,by-11,10,4,"#c9a54a"); txt("PT",x+25,by-11,red);
  R(x+57,by-10,1,2,o.lights?"#fff2b0":"#d8cfb0");
  R(x+4,by-4,10,3,"#1d1c18"); R(x+44,by-4,10,3,"#1d1c18"); wheel(x+7,by-2,2,0); wheel(x+11,by-2,2,0); wheel(x+47,by-2,2,0); wheel(x+51,by-2,2,0);
  if(!o.noPole){ for(let s=0;s<(by-24-WIRE);s++) P(x+14-Math.floor(s*.5),by-24-s,"#2b2a26"); }
  if(lit) for(let k=0;k<7;k++) LIGHTS_EMIT.push([x+4+k*7,by-20,5,5,"#f2d27a"]);
  if(o.lights) LIGHTS_EMIT.push(["cone",x+58,by-9,1]);
}
let LIGHTS_EMIT=[];
function drawTram(ward){
  if(SC.noTram) return;
  if(!reduced){ const hold=SC.tramHold;
    if(TRAM.x<-70){ TRAM.next-=SC.dt/20; if(TRAM.next<=0&&!(hold!=null&&hold<-60)){ TRAM.x=-68; } }
    else { let nx=TRAM.x+(SC.tramStop?0:30)*SC.dt/20; if(hold!=null&&TRAM.x<=hold+.01&&nx>hold) nx=hold; TRAM.x=nx; if(TRAM.x>W+10){ TRAM.x=-80; TRAM.next=10+Math.random()*8; } } }
  const x=SC.tramStop?SC.tramStopX:(reduced?(SC.tramHold!=null?Math.round(SC.tramHold):300):Math.round(TRAM.x)); if(x<-70) return;
  drawTramSprite(x,RAIL+1,{ward,lit:SC.dim>0&&!SC.outage,lights:SC.dim>0&&!SC.outage});
  if(!reduced&&!SC.outage&&!SC.tramStop&&hash(Math.floor(SC.t*10),5,5,5)<.06) PARTS.push({x:x+14-Math.floor((RAIL-24-WIRE)*.5),y:WIRE+2,vx:Math.random()-.5,vy:.5,life:6,max:6,c:"#cfe8ff",t:"spark"});
}
/* ambient traffic in the near lane: carts, lorries and motorcars, by ward */
function hcart(x,by,d,f,load){ const len=24, m=mirror(x,len,d); horse(d>0?x+len+8:x-9,by,d,f,"#6a4a2a",true); m(len-2,by-10,9,1,"#4a3a2a");
  m(1,by-12,len-4,6,"#7a5a3a"); m(1,by-12,len-4,1,"#9a7a4a"); m(1,by-7,len-4,1,"#5a4028");
  if(load==="barrels") for(let k=0;k<3;k++){ m(3+k*6,by-17,5,5,"#6b4a2b"); m(3+k*6,by-15,5,1,"#3a2a1e"); }
  else if(load==="hides") { m(2,by-15,len-6,3,"#c8a878"); m(4,by-16,len-10,1,"#a8885a"); }
  else for(let k=0;k<8;k++) m(3+k*2,by-13-(k%2),2,1,pick(["#c8402e","#e3cc7e","#6f8f4a","#e8a040"],hash(k,x|0,1,1)));
  const wx=d>0?x+9:x+len-10; disc(wx,by-4,4,"#3a2a1e"); disc(wx,by-4,3,"#5a4028"); P(wx,by-4,"#a8a8a0"); line(wx-3,by-4,wx+3,by-4,"#3a2a1e"); line(wx,by-7,wx,by-1,"#3a2a1e");
  m(len-8,by-17,3,5,"#3a3530"); m(len-8,by-19,3,2,"#d8b08a"); m(len-9,by-20,4,1,"#3a3530"); }
function drawTraffic(ward){
  if(SC.noTram||SC.hush||SC.festive||SC.outage&&false) { TRAFFIC.length=0; return; }
  const k=WARDS[ward].k;
  if(!reduced){ if(!TRAFFIC.length&&!SC.noTraffic&&Math.random()<.012*SC.dt){ const d=Math.random()<.5?1:-1; const kinds={docks:["lorry","cart","car"],tannery:["cart","cart","lorry"],market:["cart","cart","car"],foundry:["lorry","lorry","cart"],canal:["car","cart","car"],univ:["car","car","cart"],embassy:["car","car","car"],crown:["car","car","cart"]}[k];
      TRAFFIC.push({x:d>0?-60:W+20,d,kind:pick(kinds,Math.random()),col:pick(["#1d1c18","#2f4f3a","#5a1f2a","#2a3f6b","#4a4038"],Math.random()),sp:d>0?24:20,load:pick(["barrels","hides","veg"],Math.random())}); }
    TRAFFIC.forEach(v=>{ v.x+=v.d*v.sp*SC.dt/20; }); for(let i=TRAFFIC.length-1;i>=0;i--) if(TRAFFIC[i].x<-90||TRAFFIC[i].x>W+90) TRAFFIC.splice(i,1); }
  const by=KERB_N-1, f=Math.floor(SC.t*8);
  TRAFFIC.forEach(v=>{ const x=Math.round(v.x);
    if(v.kind==="car") car(x,by,{dir:v.d,col:v.col,len:30,f,lights:SC.dim>0});
    else if(v.kind==="lorry") lorry(x,by,{dir:v.d,col:"#3d5a48",load:k==="docks"?"barrels":"bricks",f,lights:SC.dim>0});
    else hcart(x,by,v.d,f,k==="tannery"?"hides":v.load);
    if(SC.dim>0&&v.kind!=="cart") LIGHTS_EMIT.push(["cone",v.d>0?x+(v.kind==="car"?30:40):x-1,by-8,v.d]); });
}
function drawBirds(){
  if(SC.tod==="night"||SC.weather==="storm") return;
  BIRDS.forEach(b=>{ if(!reduced){ b.x+=b.v*SC.dt/20; if(b.x>W+10)b.x=-10; if(b.x<-10)b.x=W+10; }
    const x=Math.round(b.x), y=Math.round(b.y+Math.sin((SC.t*2+b.p))*3), up=(Math.floor(SC.t*5)+b.p)%2, c=b.k==="gull"?(SC.tod==="day"?"#f3f0e8":"#d8c8c0"):(b.k==="crow"?"#1d1c18":"#5a5a62");
    if(b.k==="gull"){ P(x,y+up,"#3a3a38"); P(x+1,y,c); P(x+2,y+1,c); P(x+3,y,c); P(x+4,y+up,"#3a3a38"); } else { P(x,y+up,c); P(x+1,y,c); P(x+2,y+1,c); P(x+3,y,c); P(x+4,y+up,c); } });
}

/* =====================================================================
   PARTICLES
   ===================================================================== */
let PARTS=[], EPARTS=[], WPARTS=[];
function stepParts(list,limit){
  if(list.length>limit) list.splice(0,list.length-limit);
  const dt=reduced?0:SC.dt;
  for(let i=list.length-1;i>=0;i--){ const p=list[i]; p.x+=p.vx*dt; p.y+=p.vy*dt; if(p.g) p.vy+=p.g*dt; if(p.t==="smoke"||p.t==="steam") p.vx+=.004*dt; p.life-=dt;
    if(p.floor&&p.y>=p.floor){ p.y=p.floor; p.vy=0; p.vx*=.7; }
    if(p.life<=0||p.y>H+4||p.x<-20||p.x>W+20) list.splice(i,1); }
}
function drawParts(list){
  for(const p of list){ const a=clamp(p.life/p.max,0,1);
    switch(p.t){
      case "smoke": { const s=(p.s||2)+(1-a)*(p.grow||4); alpha(a*(p.a||.8),()=>{ if(s<3.5) R(p.x-s/2,p.y-s/2,s,s,p.c); else disc(p.x,p.y,Math.round(s/2),p.c); }); break; }
      case "steam": { const s=2+(1-a)*3; alpha(a*.6,()=>R(p.x-s/2,p.y-s/2,s,s,p.c)); break; }
      case "spark": case "ember": alpha(Math.min(1,a*1.6),()=>P(p.x,p.y,p.c)); break;
      case "rain": { const n=p.len||5; alpha(.4,()=>{ for(let k=0;k<n;k++) P(p.x+p.vx*k/p.vy*1.6,p.y+k,p.c); }); alpha(.22,()=>P(p.x+p.vx*n/p.vy*1.6,p.y+n,p.c)); break; }
      case "splash": alpha(a,()=>{ P(p.x-1,p.y,p.c); P(p.x+1,p.y,p.c); }); break;
      case "snow": P(p.x+Math.sin((p.y+p.seed)/9)*1.5,p.y,p.c); break;
      case "paper": { const fl=Math.floor((p.x+p.y)/4)%2; R(p.x,p.y,fl?3:2,fl?1:2,p.c); break; }
      default: P(p.x,p.y,p.c);
    } }
}

/* =====================================================================
   EVENTS — every city event, played out on the street
   ===================================================================== */
const ALIAS={"tenant-strike":"strike","tenants-strike":"strike",picket:"strike","utility-outage":"outage",blackout:"outage","power-cut":"outage",
  building:"construction",scaffold:"construction","typhoid-scare":"typhoid",quarantine:"typhoid","harbourmaster-visit":"harbourmaster",visit:"harbourmaster",
  "council-inspection":"inspection",inspector:"inspection","tram-derailment":"derailment",derail:"derailment","royal-visit":"royal",motorcade:"royal"};
const EVENT_INFO={
  strike:{title:"Tenants' strike",marker:"a picket sign",dur:0,key:6,actions:["Concede fair rents","Hire strikebreakers, ƒ150","Wait it out"],
    cap:(l,w)=>`Tenants' strike in ${w}: the picket is out in front of ${l}, and the ward pays no rent for one or two rounds.`},
  fire:{title:"Fire",marker:"smoke and flame",dur:44,key:15,actions:["Pay for repairs","Claim on the fire policy"],
    cap:(l,w)=>`Fire on ${l}, ${w}. The brigade is on its way; the building will lose levels.`},
  arson:{title:"Arson",marker:"smoke and flame",dur:44,key:15,actions:["Stay quiet and claim","Complain to the police"],
    cap:(l,w)=>`A "regrettable electrical fault" on ${l}, ${w}. Stay quiet and the policy pays 80%; complain and it pays nothing.`},
  outage:{title:"Utility outage",marker:"a dark bulb",dur:0,key:9,actions:["Pay the upkeep","Wait for the linemen"],
    cap:(l,w)=>`The lights are out across ${w}. Rents fall 30% for a round while the linemen work.`},
  blight:{title:"Blight",marker:"boarded windows",dur:0,key:4,actions:["Fund a clean-up","Buy cheap"],
    cap:(l,w)=>`${w} is blighted: boarded windows, rising crime and falling land values.`},
  construction:{title:"Construction",marker:"a crane",dur:0,key:8,actions:["Inspect the works"],
    cap:(l,w)=>`Scaffolding is up on ${l}, ${w}. The new level opens next quarter.`},
  riot:{title:"Riot",marker:"a crowd",dur:0,key:9.6,actions:["Pay for repairs","Call for calm"],
    cap:(l,w)=>`Riot on ${l}, ${w}. Windows are going in and the police are on their way.`},
  typhoid:{title:"Typhoid scare",marker:"a red cross",dur:0,key:10,actions:["Pay the doctor","Sue the Waterworks"],
    cap:(l,w)=>`Typhoid scare in ${w}. Houses on ${l} are under quarantine notices.`},
  harbourmaster:{title:"The Harbourmaster's visit",marker:"a raincoat silhouette",dur:0,key:14,actions:["Pay in full","Hire bodyguards"],
    cap:(l,w)=>`Two men in raincoats are calling at ${l}, ${w}. Mr. H. trusts this is an oversight.`},
  inspection:{title:"Council inspection",marker:"a clipboard",dur:0,key:5,actions:["Show them round","Offer a consideration"],
    cap:(l,w)=>`Council inspectors are measuring up ${l}, ${w}.`},
  derailment:{title:"Tram derailment",marker:"a tilted tram",dur:0,key:14,actions:["Visit the injured"],
    cap:(l,w)=>`A tram has come off the rails outside ${l}, ${w}. No tram fees for a round.`},
  royal:{title:"Royal visit",marker:"bunting",dur:0,key:9,actions:["Line the route"],
    cap:(l,w)=>`The royal motorcade comes through ${w}. Land values on Embassy Row and in Crown Heights rise 5%, and the city's mood lifts.`}
};
const EVENT_TYPES=Object.keys(EVENT_INFO);

function lotOf(e){ const i=e.lot; return (i!=null&&STATE.lots[i|0])?(i|0):defaultLot(e.type); }
function defaultLot(type,lots){ let best=0; lots=lots||STATE.lots;
  if(type==="construction"){ for(let i=0;i<lots.length;i++) if((lots[i].level|0)<(lots[best].level|0)) best=i; return best; }
  if(type==="fire"||type==="arson"||type==="inspection"){ for(let i=0;i<lots.length;i++) if((lots[i].level|0)>(lots[best].level|0)) best=i; return best; }
  return Math.min(lots.length-1,Math.floor((lots.length-1)/2)); }
const doorOf=lg=>lg.door||{x:lg.x+48,y:GY-14,w:8,h:14};

/* ---------- fire & arson ---------- */
const F={IGN:0,IN:5,STOP:10,HOSE:12.5,OUT:25,CH0:15,CH1:27,LEAVE:36};
function fireI(e,et){ const a=e.type==="arson"?1.6:0; if(et<a) return 0; if(et<a+6) return ease((et-a)/6); if(et<F.HOSE+1.5) return 1; return clamp(1-(et-F.HOSE-1.5)/(F.OUT-F.HOSE-1.5),0,1); }
const EV={};
EV.fire=EV.arson={
  baseBuild:true,   // the charring and the fallen roof belong to the building itself
  // the brigade closes the road: no new traffic, and the tram waits short of the engine
  pre(e,et){ if(et<F.IN-1||et>F.LEAVE+2) return; SC.noTraffic=true; const L=(LAYOUT||layout(STATE.lots.length)).lots[lotOf(e)]; if(L){ const hold=clamp(L.x-14,0,W-50)-64; SC.tramHold=SC.tramHold==null?hold:Math.min(SC.tramHold,hold); } },
  mods(e,et,i,m){ if(i!==e.li) return; m.charred=clamp((et-F.CH0)/(F.CH1-F.CH0),0,1); m.dark=true; if(et>1) m.vacant=true; },
  build(e,et,lg){ const ch=clamp((et-F.CH0)/(F.CH1-F.CH0),0,1); if(ch<=0) return;
    g.save(); g.beginPath(); g.rect(lg.x-3,0,lg.w+6,GY+1); g.clip(); g.globalCompositeOperation="source-atop"; g.fillStyle=`rgba(24,18,16,${(ch*.72).toFixed(3)})`; g.fillRect(lg.x-3,0,lg.w+6,GY+1);
    g.fillStyle=`rgba(10,8,8,${(ch*.5).toFixed(3)})`; for(let k=0;k<14;k++){ const sx=lg.x+Math.floor(hash(k,e.li,3,3)*lg.w); g.fillRect(sx,lg.top,2+Math.floor(hash(k,e.li,4,3)*4),Math.floor((GY-lg.top)*(.3+hash(k,e.li,5,3)*.5))); }
    g.restore();
    if(ch>.7){ const a=(ch-.7)/.3; for(let x=lg.x;x<lg.x+lg.w;x++){ const d=Math.floor((noise1(x/5,e.li)*.8+.2)*22*a); if(d>0) g.clearRect(x,lg.top-14,1,d+14); }
      // charred rafters, each footed on what is left of the wall and snapped off at the top
      const tp=xx=>lg.top+Math.floor((noise1(xx/5,e.li)*.8+.2)*22*a);
      for(let k=0;k<4;k++){ const rx=lg.x+10+k*24+Math.floor(hash(k,e.li,8,8)*6), lean=hash(k,e.li,9,8)<.5?1:-1, x1=rx+lean*9, y0=tp(rx)+1, y1=Math.max(lg.top-6,Math.min(tp(rx),tp(x1))-6-Math.floor(hash(k,e.li,10,8)*5));
        line(rx,y0,x1,y1,"#1a1412"); line(rx+1,y0,x1+1,y1,"#2e241c"); P(x1,y1-1,"#3a2e24"); } }
  },
  back(e,et,lg){
    const f=Math.floor(SC.t*8), stopX=clamp(lg.x-14,0,W-50);
    let ex=null; if(et>=F.IN&&et<F.STOP) ex=-60+(stopX+60)*easeOut((et-F.IN)/(F.STOP-F.IN)); else if(et>=F.STOP&&et<F.LEAVE) ex=stopX; else if(et>=F.LEAVE) ex=stopX+Math.pow(et-F.LEAVE,2)*14;
    const hyd={x:clamp(lg.x+lg.w+4,4,W-6),y:GY+6};
    R(hyd.x,hyd.y-6,3,6,"#a3271f"); R(hyd.x-1,hyd.y-7,5,1,"#8a1f18"); P(hyd.x+3,hyd.y-4,"#8a1f18");
    if(e.type==="arson"&&et<4){ const d=doorOf(lg); const rx=d.x+d.w/2+Math.max(0,et-.6)*44; if(et>.6) person(rx,WALK_B,{look:look("raincoat",404),dir:1,pose:"run",f:f}); R(d.x+d.w+3+Math.min(10,et*20),WALK_B-3,3,3,"#a3271f"); }
    if(e.type==="arson") R(doorOf(lg).x+doorOf(lg).w+12,WALK_B-3,3,3,"#a3271f");
    // onlookers
    if(et>3&&et<34) for(let k=0;k<4;k++){ const ox=lg.x-30+k*10+(k>1?lg.w+40:0); if(ox<2||ox>W-4) continue; person(ox,WALK_B,{look:look(k%2?"lady":"worker",500+k),dir:ox<lg.x+lg.w/2?1:-1,pose:k===1?"point":"look",f}); }
    if(ex!==null){ fireEngine(Math.round(ex),LANE,{dir:1,f:et<F.STOP||et>F.LEAVE?f:0,crew:et<F.STOP+.6||et>F.LEAVE+1,flash:et<F.STOP+3,lights:SC.dim>0});
      if(SC.dim>0&&et<F.STOP+3&&(f>>1)%2) GLOWS.push({x:Math.round(ex)+35,y:LANE-21,w:3,h:3,c:"#ff5a3a"}); }
    if(et>=F.STOP+.6&&et<F.LEAVE){
      const hoseOn=et>F.HOSE&&et<F.OUT+3, I=fireI(e,et);
      // the hydrant man
      person(hyd.x-4,WALK_B,{look:look("fireman",1),dir:1,pose:"stand",f});
      // the ground nozzle man in front of the building
      const n1={x:lg.x+28,y:WALK_B+3}; const rp=easeOut((et-F.STOP-.6)/1.4);
      const n1x=stopX+40+(n1.x-stopX-40)*rp;
      sag(stopX+8,LANE-8,n1x,n1.y-1,4,"#c8b890",1); sag(hyd.x,hyd.y-3,stopX+44,LANE-8,2,"#c8b890",1);
      const h1=person(n1x,n1.y,{look:look("fireman",2),dir:1,pose:hoseOn?"hose":"walk",f});
      const h2=person(n1x+6,n1.y,{look:look("fireman",3),dir:1,pose:"hose",f});
      // the ladder man
      const lx0=lg.x+lg.w-34, ltop=Math.max(lg.top+28,GY-70); if(et>F.HOSE-1){ line(lx0,GY+4,lx0+8,ltop,"#9a7a4a"); line(lx0+4,GY+4,lx0+12,ltop,"#9a7a4a"); for(let r=1;r<10;r++){ const t=r/10; line(lx0+8*t,GY+4-(GY+4-ltop)*t,lx0+4+8*t,GY+4-(GY+4-ltop)*t,"#7a5a3a"); } }
      const lc=clamp((et-F.HOSE+.5)/3,0,1), ly=GY+2-(GY+2-ltop-10)*lc; let h3=null;
      if(et>F.HOSE-.5) h3=person(lx0+2+8*(1-(ly-ltop)/(GY+4-ltop)),ly,{look:look("fireman",4),dir:1,pose:lc<1?"climb":"hose",f});
      if(hoseOn&&!reduced||hoseOn&&reduced){ const tgt=[{x:lg.x+lg.w*.45,y:lg.top+26},{x:lg.x+lg.w*.62,y:lg.top+12}];
        [[h1.hx,h1.hy,tgt[0]],h3?[h3.hx,h3.hy,tgt[1]]:null].forEach(sp=>{ if(!sp) return; const [x0,y0,tg]=sp; const arc=12;
          for(let s=0;s<=1;s+=.03){ const ph=((s*30-SC.t*24)%3+3)%3; const x=x0+(tg.x-x0)*s, y=y0+(tg.y-y0)*s-Math.sin(s*Math.PI)*arc; P(x,y,ph<1?"#e6f2f6":"#9ab8c8"); if(ph<1) P(x,y+1,"#7a9aaa"); }
          if(!reduced){ for(let k=0;k<2;k++) PARTS.push({x:tg.x+(Math.random()-.5)*6,y:tg.y,vx:(Math.random()-.5)*.6,vy:.2,g:.08,life:22,max:22,c:"#b8d0dc",t:"water"}); if(I>0) PARTS.push({x:tg.x+(Math.random()-.5)*10,y:tg.y-4,vx:.1,vy:-.35,life:46,max:46,c:"#e6e6e0",t:"steam"}); } }); }
    }
    if(et>F.OUT+4){ // cordon and puddles
      for(let k=0;k<5;k++){ const px=lg.x+4+k*24; R(px,WALK_B-7,1,8,"#6b4a2b"); } sag(lg.x+4,WALK_B-6,lg.x+100,WALK_B-6,0,"#d8c8a8",1); for(let k=0;k<4;k++) R(lg.x+14+k*24,WALK_B-6,2,2,INK.red);
      alpha(.45,()=>{ ell(lg.x+30,ROAD+4,14,1,"#6a7a88"); ell(lg.x+70,ROAD+7,10,1,"#6a7a88"); ell(lg.x+50,KERB+1,20,1,"#5a6a78"); });
      if(et>F.LEAVE+2) placard(lg.x+lg.w/2,GY-24,"CONDEMNED","#efe6cf",INK.red,INK.ink);
    }
    // smoke
    const I=fireI(e,et), ch=clamp((et-F.CH0)/(F.CH1-F.CH0),0,1);
    if(!reduced){ const n=I*2.2*SC.dt; for(let k=0;k<n||(Math.random()<n-k&&k<1);k++) EPARTS.push({x:lg.x+10+Math.random()*(lg.w-20),y:(e._roof||lg.top)+Math.random()*8,vx:.25+Math.random()*.25,vy:-.55-Math.random()*.3,life:80,max:80,c:SC.dim>0?(Math.random()<.35?"#6a4434":"#3e3634"):(I>.5?"#3a3430":"#5a5450"),t:"smoke",s:3,grow:7,a:.85});
      if(ch>.9&&Math.random()<.25*SC.dt) PARTS.push({x:lg.x+20+Math.random()*(lg.w-40),y:lg.top+12,vx:.12,vy:-.25,life:70,max:70,c:"#8a8682",t:"smoke",s:2,grow:4,a:.6}); }
    else if(I>0){ // a still column of smoke for reduced motion: billows that widen and thin as they drift
      for(let k=0;k<16;k++){ const r=3+Math.floor(k*.55), bx=lg.x+lg.w/2-6+k*5+Math.round(Math.sin(k*1.3)*3), by=(e._roof||lg.top)-6-k*7; alpha((.78-k*.04)*I,()=>{ disc(bx,by,r,k<5?"#3a3430":"#55504c"); disc(bx-r+1,by+2,Math.max(2,r-2),k<5?"#2e2a28":"#4a4644"); }); } }
  },
  glow(e,et,lg){ const I=fireI(e,et); if(I<=0) return;
    const wins=WINS.filter(w=>w.lot===e.li);
    const lowFirst=e.type==="arson"; const order=wins.map((w,k)=>({w,k,r:hash(k,e.li,7,7)+(lowFirst?(w.y-GY)/200:0)})).sort((a,b)=>(lowFirst?b.w.y-a.w.y:a.r-b.r));
    const nb=Math.floor(order.length*Math.min(1,I*.75));
    for(let j=0;j<nb;j++){ const w=order[j].w; const fl=noise1(SC.t*6+j,j);
      R(w.x,w.y,w.w,w.h,fl<.5?"#ff8a2a":"#ffb040"); R(w.x,w.y+w.h-2,w.w,2,"#ffd040");
      const tg=Math.floor(2+fl*6*I); for(let c=0;c<w.w;c++){ const th=Math.floor(tg*(.5+.5*noise1(SC.t*8+c+j*3,c))); R(w.x+c,w.y-th,1,th,"#ff8a2a"); if(th>2) R(w.x+c,w.y-th+2,1,th-2,"#ffc040"); } }
    // the roof is ablaze: flames follow the building's own skyline, traced from its top row of windows
    const top=new Array(lg.w+8).fill(9999); wins.forEach(w=>{ for(let c=w.x-3;c<w.x+w.w+3;c++){ const k=c-lg.x+4; if(k>=0&&k<top.length) top[k]=Math.min(top[k],w.y-5); } });
    let sumY=0,nY=0; for(let k=0;k<top.length;k++){ const x=lg.x-4+k, base=top[k]; if(base>9000) continue; sumY+=base; nY++;
      const n=noise1(x/3+SC.t*5,e.li), n2=noise1(x/2-SC.t*7,e.li+3); const hh=Math.floor(I*(3+n*16+n2*6)); if(hh<=0) continue;
      R(x,base-hh,1,hh,"#c8401e"); if(hh>3) R(x,base-hh+3,1,hh-3,"#ff8a2a"); if(hh>8) R(x,base-hh+8,1,hh-8,"#ffd040"); }
    const gx=lg.x+lg.w/2, gy=nY?Math.round(sumY/nY)+16:lg.top+24; e._roof=nY?Math.min(...top.filter(v=>v<9000)):lg.top; const dayK=SC.dim>0?1:.45; [[1,.05],[.78,.06],[.56,.07],[.36,.08]].forEach(([k,a])=>alpha(a*I*dayK,()=>ell(gx,gy,Math.round(lg.w*.85*k),Math.round(46*k),"#ff8a2a")));
    [[1,.06],[.7,.07],[.42,.08]].forEach(([k,a])=>alpha(a*I*dayK,()=>ell(gx,KERB+2,Math.round((lg.w*.9)*k),Math.round(12*k),"#ff7a2a")));
    if(!reduced&&Math.random()<I*.9*SC.dt) EPARTS.push({x:lg.x+Math.random()*lg.w,y:gy-16,vx:(Math.random()-.3)*.6,vy:-.8-Math.random()*.6,life:30,max:30,c:Math.random()<.5?"#ffd040":"#ff8a2a",t:"ember"});
  },
  sound(e,et,pt){ const I=fireI(e,et); AU.loop("crackle",I*.5,"bandpass",2400,.7); AU.loop("hiss",(et>F.HOSE&&et<F.OUT+3)?.25:0,"highpass",3000,.3);
    if(et>F.IN-.5&&et<F.STOP+2.5) everyCue(et,pt,.55,()=>AU.bell());
    if(e.type==="arson") cue(et,pt,1.7,()=>AU.whump()); cue(et,pt,F.STOP+.4,()=>AU.thunk()); if(et<F.OUT) everyCue(et,pt,3.1,()=>Math.random()<I&&AU.pop()); }
};
function cue(et,pt,at,fn){ if(pt<at&&et>=at) fn(); }
function everyCue(et,pt,per,fn){ if(Math.floor(et/per)!==Math.floor(pt/per)) fn(); }

/* ---------- tenants' strike ---------- */
EV.strike={
  build(e,et,lg){ const by=Math.max(lg.top+18,GY-44), bw=Math.min(lg.w-12,60), bx=lg.x+(lg.w-bw)/2; const wv=reduced?0:Math.sin(SC.t*2)*1;
    line(bx,by-3,bx-2,by-8,INK.ink); line(bx+bw,by-3,bx+bw+2,by-8,INK.ink);
    for(let c=0;c<bw;c++){ const s=Math.round(Math.sin(c/bw*Math.PI)*2+Math.sin(c/7+SC.t*2)*wv*.6); R(bx+c,by+s,1,11,INK.red); }
    txt("RENT STRIKE",bx+bw/2,by+3,"#efe6cf",true); },
  back(e,et,lg){
    const f=Math.floor(SC.t*6), cx=lg.x+lg.w/2, a=lg.w/2+2, cy=(WALK_B+ROAD+5)/2, ry=(ROAD+5-WALK_B)/2, n=9, WORDS=["STRIKE","UNION","NO RENT","FAIR"];
    const ppl=[]; for(let k=0;k<n;k++){ const u=((reduced?0:et*.045)+k/n)%1, th=u*Math.PI*2; ppl.push({k,x:cx-a*Math.cos(th),y:cy-ry*Math.sin(th),d:Math.sin(th)>=0?1:-1}); }
    ppl.sort((p,q)=>p.y-q.y).forEach(p=>{ const sign=p.k%3===0; const h=person(p.x,p.y,{look:look("striker",p.k+40),dir:p.d,pose:sign?"sign":"march",f:f+p.k});
      if(sign){ const bob=(f+p.k)%2; line(h.hx,h.hy,h.hx,h.hy-6-bob,"#6b4a2b"); const word=WORDS[[0,1,2][(p.k/3)|0]]; placard(h.hx,h.hy-15-bob,word,"#efe6cf",word==="UNION"?INK.blue:INK.red,"#6b5a3a"); } });
    // the brazier and the speaker on his soapbox
    const bx=clamp(lg.x+lg.w+8,8,W-12); R(bx,WALK_B-7,7,7,"#3a3530"); R(bx,WALK_B-5,7,1,"#2b2a26"); for(let k=0;k<3;k++) P(bx+1+k*2,WALK_B-4,"#ff8a2a");
    person(bx-5,WALK_B,{look:look("striker",61),dir:1,pose:"warm",f}); person(bx+12,WALK_B,{look:look("striker",62),dir:-1,pose:"warm",f});
    const sx=clamp(lg.x-10,6,W-10); R(sx-4,WALK_B-5,9,5,"#9a7a4a"); R(sx-4,WALK_B-5,9,1,"#b8955a"); txt("U",sx-1,WALK_B-4,"#5a4028");
    person(sx,WALK_B-5,{look:look("striker",63),dir:1,pose:Math.floor(SC.t*1.6)%2?"fist":"point",f:Math.floor(SC.t*3)});
    const px=clamp(lg.x+lg.w+26,10,W-6); person(px,WALK_B,{look:look("police",64),dir:-1,pose:"stand",f:0});
  },
  glow(e,et,lg){ const bx=clamp(lg.x+lg.w+8,8,W-12); for(let c=0;c<7;c++){ const h=2+Math.floor(noise1(SC.t*7+c,c)*5); R(bx+c,WALK_B-7-h,1,h,c%2?"#ff8a2a":"#ffc040"); } alpha(.18,()=>disc(bx+3,WALK_B-8,9,"#ff9a3a"));
    if(!reduced&&Math.random()<.3*SC.dt) EPARTS.push({x:bx+3,y:WALK_B-10,vx:(Math.random()-.5)*.3,vy:-.6,life:20,max:20,c:"#ffd040",t:"ember"}); },
  sound(e,et,pt){ AU.loop("crowd",.18,"bandpass",420,.8); everyCue(et,pt,1.35,()=>AU.chant()); }
};

/* ---------- utility outage ---------- */
EV.outage={
  pre(e){ SC.outage=true; SC.tramStop=true; },
  back(e,et,lg){ const f=Math.floor(SC.t*6), px=clamp(lg.x+lg.w+6,10,W-10), top=GY-84;
    R(px,top,3,GY-top+6,"#5a4028"); R(px+1,top,1,GY-top+6,"#6b5030"); R(px-10,top+4,23,2,"#5a4028"); R(px-7,top+14,17,2,"#5a4028");
    [-9,-4,6,11].forEach(dx=>{ R(px+dx,top+1,1,3,"#d8d0b8"); }); [-6,8].forEach(dx=>R(px+dx,top+11,1,3,"#d8d0b8"));
    R(px+3,top+20,5,8,"#6a6a62"); R(px+3,top+20,5,1,"#8a8a82");
    sag(0,top+2,px-9,top+2,4,"#2b2a26"); sag(px+11,top+2,W,top+2,4,"#2b2a26"); sag(0,top+12,px-6,top+12,5,"#2b2a26"); sag(px+8,top+12,W,top+12,5,"#2b2a26");
    for(let yy=top+24;yy<GY;yy+=4) P(px+(((yy/4)|0)%2?3:-1),yy,"#8a8a8a");
    van(clamp(px-46,0,W-36),LANE,{dir:1,col:"#4a5a3a",text:"G&L",ladder:true,f:0,lit:false});
    const climb=clamp(et/6,0,1), ly=GY+4-(GY+4-(top+20))*climb;
    const h=person(px+(climb<1?-1:-2),ly,{look:look("lineman",7),dir:1,pose:climb<1?"climb":(Math.floor(SC.t*2)%2?"hammer":"point"),f:Math.floor(SC.t*5)});
    person(px-6,WALK_B,{look:look("lineman",8),dir:1,pose:"look",f:0}); R(px-3,WALK_B-7,2,3,"#3a3530");
    const d=doorOf(lg); person(d.x-4,WALK_B,{look:look("lady",9),dir:1,pose:"warm",f}); R(d.x-1,WALK_B-8,2,3,"#3a3530");
    placard(lg.x+lg.w/2,GY-30,"NO POWER","#efe6cf",INK.ink,"#6b5a3a"); e._h=h; e._px=px; },
  glow(e,et,lg){ const px=e._px||lg.x+lg.w; [[px-2,WALK_B-6],[doorOf(lg).x,WALK_B-7]].forEach(([x,y])=>{ const fl=.8+.2*noise1(SC.t*9+x,1); R(x,y,1,1,"#ffe6a0"); alpha(.22*fl,()=>disc(x,y,6,"#ffc870")); alpha(.1*fl,()=>disc(x,y,12,"#ffc870")); });
    if(et>6){ const per=2.6, ph=(et%per); if(ph<.25){ const x=px-8, y=GY-84+1; alpha(1,()=>{ R(x-1,y-1,3,3,"#e8f6ff"); }); alpha(.35,()=>disc(x,y,10,"#bfe0ff")); if(!reduced) for(let k=0;k<3;k++) EPARTS.push({x,y,vx:(Math.random()-.5)*1.4,vy:-Math.random()*.8,g:.06,life:14,max:14,c:Math.random()<.5?"#fff2b0":"#bfe0ff",t:"spark"}); } }
    if(e._h&&et>6) alpha(.5,()=>P(e._h.hx,e._h.hy-1,"#fff2b0")); },
  sound(e,et,pt){ if(et>6) everyCue(et-6,pt-6,2.6,()=>AU.zap()); }
};

/* ---------- blight ---------- */
const CAT={x:120,d:1,sit:0};
EV.blight={
  pre(e){ SC.blight=true; BIRDS.forEach(b=>b.k="crow"); },
  build(e,et,lg){ STATE.lots.forEach((L,i)=>{ const l=LG[i]; if(!l) return; graffiti(l.x+8+Math.floor(hash(i,1,1,1)*30),GY-26,i*7+1); if((L.level|0)>0&&hash(i,2,2,2)<.7) placard(l.x+l.w-22,GY-34,"TO LET","#d8ceb4",INK.ink,"#6b5a3a"); });
    for(let k=0;k<26;k++){ const x=Math.floor(hash(k,5,5,5)*W), y=GY+1+Math.floor(hash(k,6,6,6)*8); R(x,y,1+(k%3===0?1:0),1,["#e6dcc0","#5a4028","#8a8a7a","#a3271f"][k%4]); }
    [lg.x-8,lg.x+lg.w+2].forEach((bx,k)=>{ if(bx<0||bx>W-10) return; R(bx,WALK_B-7,7,7,"#4a4a44"); R(bx-1,WALK_B-8,9,1,"#3a3a34"); if(k){ R(bx+7,WALK_B-3,5,3,"#4a4a44"); for(let j=0;j<6;j++) P(bx+8+j*2,WALK_B-1,["#e6dcc0","#8a7a5a","#5a6a3a"][j%3]); } });
    if(Math.random()<.04*SC.dt&&!reduced) PARTS.push({x:-4,y:WALK_B-2-Math.random()*4,vx:1.4+Math.random(),vy:0,g:0,life:400,max:400,c:"#e6dcc0",t:"paper",wob:Math.random()*6});
    PARTS.forEach(p=>{ if(p.t==="paper"&&!reduced){ p.vy=Math.sin((p.x+p.wob*10)/14)*.35; } });
  },
  back(e,et,lg){ const f=Math.floor(SC.t*5);
    if(!reduced){ CAT.x+=CAT.d*3*SC.dt/20; if(CAT.x>W+6||CAT.x<-6) CAT.d*=-1; } const cx=Math.round(CAT.x), cy=WALK_B; R(cx,cy-3,5,2,"#2b2a26"); R(CAT.d>0?cx+4:cx-1,cy-5,2,2,"#2b2a26"); P(CAT.d>0?cx+4:cx,cy-6,"#2b2a26"); P(CAT.d>0?cx-1:cx+5,cy-4-(f%2),"#2b2a26"); P(cx+(f%2),cy-1,"#2b2a26"); P(cx+3+(f%2),cy-1,"#2b2a26");
    const d=doorOf(lg); person(d.x+d.w+6,GY+9,{look:look("worker",88),dir:-1,pose:"sit",f:0}); R(d.x+d.w+7,GY+6,5,2,"#3a3530"); R(d.x+d.w+2,GY+7,3,2,"#8a8a82");
    for(let k=0;k<3;k++){ const bx=Math.round((lg.x+20+k*30+Math.sin(SC.t*.7+k)*6)), by=KERB_N+6; const hop=Math.floor(SC.t*3+k)%3===0?1:0; R(bx,by-3-hop,3,2,"#1d1c18"); P(bx+(k%2?3:-1),by-3-hop,"#1d1c18"); P(bx+1,by-1-hop,"#3a3a38"); }
  },
  sound(e,et,pt){ AU.loop("wind",.12+.08*Math.sin(et*.4),"bandpass",700,.5); everyCue(et,pt,5.3,()=>Math.random()<.6&&AU.caw()); }
};

/* ---------- construction ---------- */
EV.construction={
  mods(e,et,i,m){ if(i===e.li) m.building=true; },
  build(e,et,lg){ const L=STATE.lots[e.li]; const sc=scaffold(lg.x,L,true,SC.t); const HT=sc.HT, f=Math.floor(SC.t*5);
    // a derrick crane beside the lot
    const mx=clamp(lg.x+lg.w+10,6,W-6), mtop=GY-HT-34; for(let yy=mtop;yy<GY;yy++){ P(mx-2,yy,"#b08d3c"); P(mx+2,yy,"#b08d3c"); if((yy-mtop)%6===0) line(mx-2,yy,mx+2,yy+6,"#9a7a30"); }
    const sw=reduced?.6:Math.cos(SC.t*.25), jl=Math.round(46*sw), jy=mtop+2; line(mx,jy,mx-jl,jy+4,"#c9a54a"); line(mx,jy-4,mx-jl,jy+4,"#9a7a30"); line(mx,jy,mx+12,jy+2,"#c9a54a"); R(mx+10,jy+1,5,6,"#5a5a5a");
    const hk=GY-HT-6+Math.round((Math.sin(SC.t*.5)+1)*.5*(HT-20)); line(mx-jl,jy+4,mx-jl,hk,"#2b2a26"); R(mx-jl-1,hk,3,2,INK.iron); R(mx-jl-5,hk+2,11,3,"#8a6a3a"); for(let k=0;k<4;k++) R(mx-jl-4+k*3,hk-1+3,2,1,"#a4533a");
    // workmen on the planks
    const lv=[GY-HT+10,GY-HT+30,GY-HT+50].filter(y=>y<GY-8);
    lv.forEach((py,k)=>{ const u=(reduced?.3:(SC.t*.08+k*.37))%1; const pxx=lg.x+8+Math.abs(u*2-1)*(lg.w-20); const pose=k%2?"carry":"hammer"; person(pxx,py,{look:look("worker",300+k),dir:u<.5?1:-1,pose:pose==="carry"&&Math.floor(u*20)%5===0?"stand":pose,f:pose==="hammer"?Math.floor(SC.t*3+k):f,load:"#a4533a"}); });
    line(lg.x+4,GY,lg.x+4,GY-HT+10,"#9a7a4a"); line(lg.x+8,GY,lg.x+8,GY-HT+10,"#9a7a4a"); for(let yy=GY-3;yy>GY-HT+10;yy-=3) R(lg.x+4,yy,5,1,"#7a5a3a");
    const cl=(reduced?.5:((SC.t*.12)%1)); person(lg.x+6,GY-(HT-12)*cl,{look:look("worker",310),dir:1,pose:"climb",f:Math.floor(SC.t*5)});
    e._riv={x:lg.x+lg.w*.6,y:GY-HT+12,lv:(L.level|0)};
  },
  back(e,et,lg){ const f=Math.floor(SC.t*5);
    const mx=clamp(lg.x-24,0,W-30); R(mx,WALK_B-9,10,7,"#6a7a5a"); const rot=reduced?0:SC.t*3; ell(mx+5,WALK_B-12,6,4,"#c9a54a"); for(let k=0;k<3;k++){ const a=rot+k*2.1; P(mx+5+Math.round(Math.cos(a)*5),WALK_B-12+Math.round(Math.sin(a)*3),"#7a5a20"); } R(mx+3,WALK_B-17,4,2,"#5a5a5a"); wheel(mx+2,WALK_B-1,1,0); wheel(mx+8,WALK_B-1,1,0);
    lorry(clamp(lg.x+lg.w-44,0,W-42),LANE,{dir:-1,load:"bricks",col:"#3d5a48",f:0});
    person(clamp(lg.x+lg.w+22,6,W-6),WALK_B,{look:look("inspector",320),dir:-1,pose:"write",f:0});
    person(mx+15,WALK_B,{look:look("worker",321),dir:-1,pose:"hammer",f:Math.floor(SC.t*2.5)});
    // a trestle with a lamp at the kerb
    const tx=clamp(lg.x+lg.w/2-8,0,W-16); R(tx,KERB-6,16,2,"#efe6cf"); for(let k=0;k<4;k++) R(tx+k*4,KERB-6,2,2,INK.red); R(tx+1,KERB-4,1,4,"#6b4a2b"); R(tx+14,KERB-4,1,4,"#6b4a2b"); R(tx+7,KERB-9,2,3,"#a3271f");
    e._lamp={x:tx+7,y:KERB-9};
  },
  glow(e,et,lg){ if(e._lamp&&SC.dim>0&&Math.floor(SC.t*2)%2) { R(e._lamp.x,e._lamp.y,2,2,"#ff6a3a"); alpha(.25,()=>disc(e._lamp.x+1,e._lamp.y+1,4,"#ff6a3a")); }
    if(e._riv&&e._riv.lv>=2&&!reduced&&Math.floor(SC.t*3)%3===0&&Math.random()<.5) for(let k=0;k<2;k++) EPARTS.push({x:e._riv.x,y:e._riv.y,vx:(Math.random()-.5)*1.2,vy:-Math.random()*.8,g:.07,life:16,max:16,c:Math.random()<.5?"#ffd040":"#ff8a2a",t:"spark"}); },
  sound(e,et,pt){ everyCue(et,pt,.66,()=>AU.hammer()); AU.loop("rumble",.12,"lowpass",160,.7); everyCue(et,pt,7.3,()=>AU.chain()); }
};

/* ---------- riot ---------- */
EV.riot={
  pre(e){ SC.noTram=true; },
  mods(e,et,i,m){ if(i===e.li&&et>3.2){ m.broken=Math.max(m.broken||0,.35); m.smashed=true; } },
  road(e,et,lg){ const f=Math.floor(SC.t*6), cx=lg.x+lg.w/2;
    // the overturned cart, burning
    const cx2=clamp(lg.x-6,8,W-30); R(cx2,KERB_N-8,22,6,"#6b4a2b"); R(cx2,KERB_N-8,22,1,"#8a6a3a"); disc(cx2+4,KERB_N-12,4,"#3a2a1e"); disc(cx2+4,KERB_N-12,2,"#6b4a2b"); line(cx2+20,KERB_N-8,cx2+28,KERB_N-16,"#5a4028"); e._cart={x:cx2,y:KERB_N-8};
    // debris
    for(let k=0;k<20;k++) R(lg.x-20+Math.floor(hash(k,3,3,3)*(lg.w+40)),ROAD+2+Math.floor(hash(k,4,4,4)*30),k%3?1:2,1,["#8f4a36","#e6dcc0","#cfe0ea","#3a3530"][k%4]);
    // the crowd
    const ppl=[]; for(let k=0;k<17;k++){ const bx=lg.x-14+hash(k,9,1,1)*(lg.w+28), by=ROAD+5+hash(k,9,2,1)*(KERB_N-ROAD-6); const surge=reduced?0:Math.sin(SC.t*1.3+k)*3+noise1(SC.t*2+k,k)*3; ppl.push({k,x:bx+surge,y:by}); }
    ppl.sort((a,b)=>a.y-b.y);
    const per=6.5, cyc=reduced?.4:((et%per)/per); const thrower=ppl[8];
    ppl.forEach(p=>{ const isT=p===thrower; const pose=isT?"throw":(p.k%3===0?"fist":p.k%3===1?"walk":"fist"); person(p.x,p.y,{look:look("rioter",700+p.k),dir:p.k%4===0?-1:1,pose,f:f+p.k,throwT:cyc<.12?cyc/.12*.49:.9}); });
    // the bottle in flight
    if(cyc>=.12&&cyc<.3){ const s=(cyc-.12)/.18, x0=thrower.x+4, y0=thrower.y-10, tw=WINS.filter(w=>w.lot===e.li&&w.y>GY-50); const tg=tw.length?tw[Math.floor(hash(Math.floor(et/per),1,1,1)*tw.length)]:{x:cx,y:GY-20,w:4,h:4};
      const x=x0+(tg.x+tg.w/2-x0)*s, y=y0+(tg.y+tg.h/2-y0)*s-Math.sin(s*Math.PI)*28; R(x,y,1,3,"#3a6a3a"); P(x,y-1,"#cfe0ea"); e._tg=tg; }
    if(!reduced&&e._tg&&cyc>=.3&&cyc<.33&&!e._burst){ e._burst=true; for(let k=0;k<14;k++) PARTS.push({x:e._tg.x+e._tg.w/2,y:e._tg.y+e._tg.h/2,vx:(Math.random()-.5)*1.8,vy:-Math.random()*1.2,g:.12,life:30,max:30,c:Math.random()<.5?"#e6f2f6":"#9ab8c8",t:"glass",floor:WALK_B+Math.random()*3}); }
    if(cyc<.3) e._burst=false;
    // police: a line and a mounted officer
    const pin=clamp((et-3)/6,0,1); for(let k=0;k<5;k++){ const px=W+20-(W+20-(lg.x+lg.w+24+k*9))*easeOut(pin); const py=ROAD+8+k*5; const h=person(px,py,{look:look("police",720+k),dir:-1,pose:pin<1?"run":(k%2?"fist":"point"),f:f+k}); if(pin>=1&&k%2) line(h.hx,h.hy,h.hx-2,h.hy-4,"#2b2a26"); if(k===2) P(px-2,py-10,"#e6e6e0"); }
    const hx=W+40-(W+40-(lg.x+lg.w+70))*easeOut(clamp((et-5)/6,0,1))+(et>11&&!reduced?Math.sin(SC.t*.6)*12:0); horse(hx,KERB_N-1,-1,Math.floor(SC.t*6),"#3a2a1e",et<11||!reduced);
    const rl=look("police",730); R(hx-3,KERB_N-22,5,7,rl.coat); R(hx-2,KERB_N-25,3,3,rl.skin); R(hx-2,KERB_N-27,3,2,rl.hatC); R(hx-3,KERB_N-25,5,1,rl.hatC);
    if(et>8) van(clamp(lg.x+lg.w+56,0,W-36)+Math.max(0,(12-et))*30,LANE,{dir:-1,col:"#1f2a44",text:"POLICE",bars:true,bell:true,f:et<12?f:0,lights:SC.dim>0});
  },
  glow(e,et,lg){ if(!e._cart) return; const c=e._cart, dayK=SC.dim>0?1:.5;
    alpha(.1*dayK,()=>ell(c.x+11,c.y-5,18,11,"#ff8a3a")); alpha(.12*dayK,()=>ell(c.x+11,c.y-3,11,6,"#ffb050")); alpha(.18*dayK,()=>ell(c.x+11,KERB_N-1,16,2,"#ff9a40"));
    for(let k=0;k<22;k++){ const n=noise1(SC.t*6+k*.7,7), n2=noise1(SC.t*9-k*.5,9), h=Math.floor(2+n*9+n2*4*(1-Math.abs(k-11)/11)); if(h<=0) continue;
      R(c.x+k,c.y-h,1,h,"#c8401e"); if(h>3) R(c.x+k,c.y-h+3,1,h-3,"#ff8a2a"); if(h>7) R(c.x+k,c.y-h+7,1,h-7,"#ffd040"); }
    if(!reduced&&Math.random()<.6*SC.dt) PARTS.push({x:c.x+4+Math.random()*16,y:c.y-8,vx:.2,vy:-.5,life:60,max:60,c:"#3a3430",t:"smoke",s:2,grow:5,a:.8}); },
  sound(e,et,pt){ AU.loop("crowd",.42,"bandpass",520,.6); const per=6.5; if(Math.floor((et-1.95)/per)!==Math.floor((pt-1.95)/per)&&et>2) AU.smash(); if(et>3) everyCue(et,pt,1.9,()=>Math.random()<.8&&AU.whistle()); everyCue(et,pt,2.3,()=>Math.random()<.5&&AU.shout()); }
};

/* ---------- typhoid scare ---------- */
EV.typhoid={
  pre(e){ SC.sickly=true; },
  build(e,et,lg){ STATE.lots.forEach((L,i)=>{ const l=LG[i]; if(!l) return; const d=doorOf(l); placard(Math.min(d.x+d.w+18,l.x+l.w-17),Math.max(d.y-2,GY-26),"TYPHOID","#e3cc5a",INK.ink,INK.ink); line(d.x+1,d.y+2,d.x+d.w-2,d.y+8,"#efe6cf"); line(d.x+d.w-2,d.y+2,d.x+1,d.y+8,"#efe6cf");
      const qw=WINS.filter(w=>w.lot===i&&w.y<GY-24); if(qw.length){ const w=qw[Math.floor(hash(i,3,3,3)*qw.length)]; R(w.x+w.w,w.y,1,6,"#5a4028"); R(w.x+w.w+1,w.y,5,4,"#e3c43a"); R(w.x+w.w+1,w.y,5,1,"#f0d860"); } });
    for(let k=0;k<6;k++){ const px=lg.x+4+k*19; R(px,WALK_B-8,1,9,k%2?"#efe6cf":INK.red); } sag(lg.x+4,WALK_B-7,lg.x+99,WALK_B-7,1,"#c8b890",1); },
  back(e,et,lg){ const f=Math.floor(SC.t*6), d=doorOf(lg), stopX=clamp(lg.x+lg.w-30,0,W-60);
    const cx=et<6?-60+(stopX+60)*easeOut(et/6):stopX; carriage(Math.round(cx),LANE,{dir:1,f:et<6?f:0,walking:et<6,lit:SC.dim>0});
    if(et>6.2){ const t2=clamp((et-6.2)/2.6,0,1); const dx=stopX+16+(d.x-8-stopX-16)*t2; person(dx,WALK_B,{look:look("doctor",901),dir:t2<1?-1:1,pose:t2<1?"walk":"point",f}); }
    if(et>7){ const t3=clamp((et-7)/2.6,0,1); const nx=stopX+20+(d.x-16-stopX-20)*t3; person(nx,WALK_B,{look:look("nurse",902),dir:t3<1?-1:1,pose:t3<1?"walk":"stand",f}); if(t3>=1) R(nx+2,WALK_B-7,3,1,"#c8c8c0"); }
    person(d.x+d.w/2,d.y+d.h,{look:look("lady",903),dir:-1,pose:"stand",f:0,hanky:true});
    const sx=lg.x+((reduced?.4:(SC.t*.05))%1)*lg.w; const sh=person(sx,WALK_B,{look:look("worker",904),dir:1,pose:"walk",f}); R(sx-4,WALK_B-12,3,6,"#6a6a62");
    if(!reduced&&Math.random()<.7*SC.dt) PARTS.push({x:sx+4,y:WALK_B-2,vx:.2+Math.random()*.2,vy:-.1,life:30,max:30,c:"#efeee6",t:"steam"});
    const px=clamp(lg.x-20,6,W-12); R(px,WALK_B-14,3,14,"#3a4a3a"); R(px-1,WALK_B-15,5,2,"#2a3a2a"); R(px+3,WALK_B-11,4,1,"#3a4a3a"); placard(px+1,WALK_B-27,"BOIL","#efe6cf",INK.red,INK.ink);
  },
  front(e,et,lg){ alpha(.18,()=>{ for(let b=0;b<3;b++){ for(let x=0;x<W;x+=2){ const y=GY+2+b*14+Math.round(Math.sin(x/30+SC.t*.4+b)*3); R(x,y,2,4,"#a8b888"); } } }); },
  sound(e,et,pt){ if(et<6) everyCue(et,pt,.42,()=>AU.clop()); }
};

/* ---------- the Harbourmaster's visit ---------- */
EV.harbourmaster={
  pre(e){ SC.forceNight=true; SC.noTram=true; SC.hush=true; },
  mods(e,et,i,m){ if(i===e.li) m.dark=true; },
  back(e,et,lg){ const f=Math.floor(SC.t*6), d=doorOf(lg), stopX=clamp(d.x+d.w+4,0,W-32);
    const cx=et<4?W+10-(W+10-stopX)*easeOut(et/4):stopX; car(Math.round(cx),LANE,{dir:-1,col:"#141310",len:32,f:et<4?f:0,lights:true}); e._car=Math.round(cx);
    if(!reduced&&Math.random()<.4*SC.dt) PARTS.push({x:Math.round(cx)+33,y:LANE-4,vx:.25,vy:-.08,life:30,max:30,c:"#8a8a90",t:"smoke",s:1,grow:3,a:.5});
    R(Math.round(cx)+18,LANE-16,3,3,"#1d1c18");
    const t1=clamp((et-5)/3.5,0,1), ax=stopX+4+(d.x-5-stopX-4)*t1, bx=stopX+12+(d.x+d.w+5-stopX-12)*clamp((et-5.3)/3.5,0,1);
    if(et>5){ const knocking=(et>9.2&&et<10.1)||(et>11&&et<11.9); const ku=knocking&&Math.floor((et-9.2)*3.4)%2===0;
      const oa={look:look("raincoat",1),dir:1,pose:t1<1?"walk":"knock",knockUp:ku,f}; person(ax,WALK_B,oa); e._A={x:ax,o:oa}; }
    if(et>5.3){ const t2=clamp((et-5.3)/3.5,0,1); const ob={look:look("raincoat",2),dir:-1,pose:t2<1?"walk":"stand",f,cig:et>14,glowCig:false}; person(bx,WALK_B,ob); e._bx=bx; e._B={x:bx,o:ob}; }
    if(et>12.5){ R(d.x,d.y,Math.min(d.w,Math.ceil((et-12.5)*6)),d.h,"#2a2016"); }
    if(et>15&&et<18){ R(ax+3,WALK_B-8,2,2,"#efe6cf"); }
  },
  glow(e,et,lg){ const d=doorOf(lg);
    const lit=et>12.5?.62:.42; [e._A,e._B].forEach(m=>{ if(m) alpha(lit,()=>person(m.x,WALK_B,m.o)); }); e._A=e._B=null;
    if(e._car!=null){ const hx=e._car; for(let r=0;r<46;r++){ const a=.06+.24*(1-r/46), hh=2+Math.floor(r*.28); alpha(a,()=>R(hx-r,LANE-8-Math.floor(hh/2)+Math.floor(r*.14),1,hh,"#ffe9a8")); } R(hx,LANE-8,1,1,"#fff8d8"); alpha(.16,()=>ell(hx-26,LANE+1,20,2,"#ffe9a8")); alpha(.14,()=>ell(hx-18,LANE+1,10,1,"#fff2c0")); }
    if(et>12.5){ const op=Math.min(d.w,Math.ceil((et-12.5)*6)); R(d.x+d.w-op,d.y,op,d.h,"#ffcf7a"); alpha(.3,()=>{ for(let r=0;r<10;r++) R(d.x+d.w-op-r,d.y+d.h+r,op+r*2,1,"#ffcf7a"); }); if(et>13) { R(d.x+d.w-op+1,d.y+3,3,d.h-3,"#1d1814"); P(d.x+d.w-op+2,d.y+2,"#1d1814"); } }
    if(e._bx&&et>14){ const pulse=(Math.sin(SC.t*2.5)+1)/2; P(e._bx-2,WALK_B-10,pulse>.5?"#ffb060":"#c85a20"); alpha(.25*pulse,()=>disc(e._bx-2,WALK_B-10,2,"#ff9a40")); if(!reduced&&Math.random()<.15*SC.dt) PARTS.push({x:e._bx-2,y:WALK_B-11,vx:.06,vy:-.18,life:50,max:50,c:"#a8a8b0",t:"steam"}); }
    const nb=WINS.find(w=>w.lot!==e.li&&w.lot>=0&&w.y<GY-30&&w.st==="glass"); if(nb&&et<10.5){ R(nb.x,nb.y,nb.w,nb.h,"#f2c45a"); if(et>9.4){ R(nb.x+1,nb.y+1,Math.max(1,nb.w-2),Math.max(1,nb.h-2),"#3a2a1a"); } }
  },
  sound(e,et,pt){ AU.loop("rumble",et<20?.16:.06,"lowpass",110,.9); cue(et,pt,5,()=>AU.thunk()); cue(et,pt,5.4,()=>AU.thunk());
    [9.2,9.5,9.8,11,11.3,11.6].forEach(t=>cue(et,pt,t,()=>AU.knock())); cue(et,pt,12.6,()=>AU.creak()); }
};

/* ---------- council inspection ---------- */
EV.inspection={
  build(e,et,lg){ placard(lg.x+lg.w-20,GY-36,"BY ORDER","#efe6cf",INK.ink,INK.red); disc(lg.x+lg.w-8,GY-26,2,INK.red); },
  back(e,et,lg){ const f=Math.floor(SC.t*6);
    car(clamp(lg.x-36,0,W-32),LANE,{dir:1,col:"#2f4f3a",len:32,crest:INK.brass,f:0,lights:SC.dim>0});
    const per=13, u=reduced?.2:((et%per)/per), stops=[lg.x+14,lg.x+lg.w/2,lg.x+lg.w-18]; let ix, pose="walk", dir=1;
    const seg=u*6; const si=Math.floor(seg), fr=seg-si; if(si%2===0){ ix=stops[si/2]; pose="write"; } else { const a=stops[(si-1)/2], b=stops[Math.min(2,(si+1)/2)]; ix=a+(b-a)*fr; }
    if(si===5) { ix=stops[2]+(stops[0]-stops[2])*fr; dir=-1; pose="walk"; }
    person(ix,WALK_B,{look:look("inspector",11),dir,pose,f});
    const pole=lg.x+lg.w-6; for(let yy=0;yy<26;yy++) P(pole,WALK_B-1-yy,Math.floor(yy/4)%2?"#efe6cf":INK.red); person(pole+4,WALK_B,{look:look("worker",12),dir:-1,pose:"point",f:0});
    const tx=clamp(lg.x+lg.w+22,6,W-6); line(tx,KERB-9,tx-4,KERB,"#6b4a2b"); line(tx,KERB-9,tx+4,KERB,"#6b4a2b"); line(tx,KERB-9,tx,KERB,"#5a4028"); R(tx-2,KERB-12,5,3,INK.brass); P(tx-3,KERB-11,"#2b2a26");
    person(tx+6,KERB,{look:look("clerk",13),dir:-1,pose:"look",f:0});
    line(pole,WALK_B-1,tx-2,KERB-10,"rgba(239,230,207,.5)");
    const L=STATE.lots[e.li]; const d=doorOf(lg); if(L&&L.owner){ const lk=Object.assign({},look("gent",14)); lk.coat=L.owner; person(d.x+d.w/2,d.y+d.h,{look:lk,dir:1,pose:"stand",f:0,coat:L.owner}); }
  },
  sound(e,et,pt){ cue(et,pt,1.5,()=>AU.thunk()); everyCue(et,pt,13,()=>AU.stamp()); }
};

/* ---------- tram derailment ---------- */
let TRAMSPR=null;
EV.derailment={
  pre(e){ SC.noTram=true; },
  road(e,et,lg){ const f=Math.floor(SC.t*6), fx=clamp(lg.x+lg.w/2-29,4,W-64);
    const slide=clamp(et/1.2,0,1), x=fx-70*(1-easeOut(slide));
    if(!TRAMSPR){ TRAMSPR=document.createElement("canvas"); TRAMSPR.width=62; TRAMSPR.height=30; }
    const tg=TRAMSPR.getContext("2d"); tg.clearRect(0,0,62,30); const og=g; g=tg; drawTramSprite(2,28,{ward:STATE.ward,noPole:true,lit:false}); g=og;
    const tilt=.2*easeOut(slide), lift=6*easeOut(slide);
    for(let c=0;c<62;c++){ const dy=Math.round(-c*tilt*.5-lift*(c/62)); g.drawImage(TRAMSPR,c,0,1,30,Math.round(x)+c,RAIL+1-28+dy,1,30); }
    const fy=RAIL+1-Math.round(62*tilt*.5+lift); line(x+50,RAIL,x+62,RAIL-6,"#9a917f"); line(x+52,RAIL+4,x+64,RAIL-3,"#9a917f");
    // the trolley pole, off its wire and swinging
    const sw=reduced?.3:Math.sin(SC.t*1.3)*Math.max(.15,1-et/20); const bx=x+14, by=RAIL-26; const tipx=bx-20+sw*14, tipy=WIRE+6+Math.abs(sw)*10; line(bx,by,tipx,tipy,"#2b2a26"); e._tip={x:tipx,y:tipy,touch:tipy<WIRE+8};
    if(!reduced&&et<1.4) for(let k=0;k<3;k++) EPARTS.push({x:x+8+Math.random()*40,y:RAIL+1,vx:-1-Math.random(),vy:-Math.random()*1.2,g:.08,life:12,max:12,c:"#ffd040",t:"spark"});
    if(!reduced&&et>1.1&&et<1.5) for(let k=0;k<6;k++) PARTS.push({x:x+40+Math.random()*24,y:RAIL-2,vx:(Math.random()-.3)*.8,vy:-.3-Math.random()*.3,life:50,max:50,c:"#b8ae98",t:"smoke",s:2,grow:6,a:.6});
    for(let k=0;k<10;k++) P(x+20+Math.floor(hash(k,1,1,1)*40),RAIL+2+Math.floor(hash(k,2,1,1)*6),"#cfe0ea");
    R(x+70,KERB_N-3,4,2,"#1d1c18"); R(x+71,KERB_N-4,2,1,"#1d1c18");
    // passengers, the conductor and a policeman
    if(et>2){ for(let k=0;k<6;k++){ const t3=clamp((et-2-k*.6)/2,0,1); const px=x+48-k*2+(k*12-24)*t3, py=KERB_N-1-(k%3)*4; person(px,py,{look:look(["gent","lady","clerk","lady","worker","child"][k],950+k),dir:k%2?1:-1,pose:t3<1?"walk":(k===1?"point":"look"),f:f+k,hanky:k===3}); } }
    person(x+62,KERB_N-12,{look:look("chauffeur",960),dir:-1,pose:"wave",f:Math.floor(SC.t*3)});
    const pcx=clamp(x+100,10,W-8); person(pcx,ROAD+16,{look:look("police",961),dir:-1,pose:"wave",f:Math.floor(SC.t*2.5)});
    car(clamp(x-50,0,W),LANE+12,{dir:1,col:"#5a3a2a",len:28,f:0,lights:SC.dim>0});
    // the breakdown crane
    if(et>8){ const cx=W+10-(W+10-(x+76))*easeOut(clamp((et-8)/6,0,1)); lorry(Math.round(cx),LANE,{dir:-1,col:"#6b4a2b",load:"crane",jib:18,text:"PT",f:et<14?f:0}); if(et>14){ line(cx+28,LANE-32,cx+28,fy-10,"#2b2a26"); R(cx+27,fy-10,3,2,INK.iron); } }
  },
  glow(e,et,lg){ if(e._tip&&!reduced&&Math.random()<.08*SC.dt*20/20){ const x=e._tip.x,y=WIRE+1; alpha(1,()=>R(x-1,y-1,3,3,"#e8f6ff")); alpha(.3,()=>disc(x,y,8,"#bfe0ff")); for(let k=0;k<3;k++) EPARTS.push({x,y,vx:(Math.random()-.5)*1.4,vy:Math.random()*.6,g:.06,life:12,max:12,c:"#bfe0ff",t:"spark"}); e._zap=true; } },
  sound(e,et,pt){ if(pt<.05&&et>=.05) AU.screech(); cue(et,pt,1.2,()=>AU.crash()); if(e._zap){ e._zap=false; AU.zap(); } everyCue(et,pt,4.7,()=>et>3&&AU.horn()); }
};

/* ---------- royal visit ---------- */
EV.royal={
  pre(e){ SC.noTram=true; SC.festive=true; },
  build(e,et,lg){ const COLS=["#a3271f","#efe6cf","#2a3f6b","#c9a54a"];
    [[GY-58,5],[GY-74,7],[GY-90,4]].forEach(([yy,sg],r)=>{ for(let x=0;x<W;x+=1){ const t=(x%120)/120, y=yy+Math.round(Math.sin(t*Math.PI)*sg); P(x,y,"#3a3530"); if(x%5===0){ const c=COLS[((x/5)+r)%4|0]; const fl=reduced?0:Math.round(Math.sin(SC.t*4+x*.3));
      R(x,y+1,4,1,c); R(x+1,y+2,2,1,c); P(x+1+(fl>0?1:0),y+3,c); } } });
    STATE.lots.forEach((L,i)=>{ const l=LG[i]; if(!l) return; const bx=l.x+l.w/2-4, by=Math.max(l.top+14,GY-74); R(bx,by,8,22,"#7a2f45"); R(bx,by,8,1,INK.brass); R(bx,by+21,8,1,INK.brass); for(let k=0;k<3;k++) P(bx+2+k*2,by+5+(k%2),INK.brass); R(bx+2,by+7,4,2,INK.brass); });
  },
  back(e,et,lg){ const f=Math.floor(SC.t*(e._near?9:4));
    for(let k=0;k<22;k++){ const x=6+k*21.5+hash(k,1,1,1)*6; const kind=["gent","lady","worker","lady","child","clerk"][k%6]; const h=person(x,WALK_B,{look:look(kind,1000+k),dir:hash(k,2,2,2)<.5?1:-1,pose:"wave",f:f+k,flag:k%3===0?"#a3271f":k%3===1?"#2a3f6b":"#efe6cf"});
      if(k%7===3) person(x,WALK_B-12,{look:look("child",1100+k),dir:1,pose:"wave",f:f+k+1,flag:"#a3271f"}); }
  },
  road(e,et,lg){ const P0=26, u=reduced?.55:((et%P0)/P0), lead=-140+u*(W+340), f=Math.floor(SC.t*8), by=RAIL+2;
    const items=[[0,"bike"],[-18,"bike"],[-56,"car"],[-100,"state"],[-144,"car"],[-176,"bike"],[-194,"bike"]];
    let near=false; items.forEach(([off,kind])=>{ const x=Math.round(lead+off); if(x<-60||x>W+10) return;
      if(kind==="bike") motorbike(x,by,{dir:1,f,lights:SC.dim>0});
      else if(kind==="car") car(x,by,{dir:1,col:"#1d1c18",len:32,f,lights:SC.dim>0});
      else { near=x>-30&&x<W; car(x,by,{dir:1,col:"#5a1f2a",len:40,open:true,f,pennant:"#c9a54a",lights:SC.dim>0});
        person(x+12,by-7,{look:look("queen",1),dir:-1,pose:"sit",wave:true,f:Math.floor(SC.t*3)}); person(x+19,by-7,{look:look("royal",2),dir:-1,pose:"sit",wave:true,f:Math.floor(SC.t*3)+1});
        person(x+31,by-7,{look:look("chauffeur",3),dir:1,pose:"sit",f:0});
        if(!reduced&&Math.random()<1.2*SC.dt) PARTS.push({x:x+Math.random()*40,y:WALK_B-18-Math.random()*8,vx:(Math.random()-.5)*.6,vy:.3+Math.random()*.4,life:60,max:60,c:pick(["#a3271f","#efe6cf","#2a3f6b","#c9a54a","#e8b4b8"],Math.random()),t:"ember",floor:RAIL+3}); } });
    e._near=near; e._enter=lead-100;
  },
  front(e,et,lg){ const f=Math.floor(SC.t*(e._near?9:4));
    for(let k=0;k<10;k++){ const gx=20+k*48; person(gx,KERB_N+8,{look:look("guard",1200+k),dir:k%2?-1:1,pose:"attention",f:0}); }
    for(let k=0;k<20;k++){ const x=10+k*24+hash(k,3,3,3)*8; person(x,WALK_N+1,{look:look(["lady","gent","worker","child","lady"][k%5],1300+k),dir:hash(k,4,4,4)<.5?1:-1,pose:"wave",f:f+k,flag:k%2?"#a3271f":"#2a3f6b"}); }
  },
  sound(e,et,pt){ const P0=26; AU.loop("crowd",e._near?.38:.14,"bandpass",640,.6); const u=(et%P0)/P0, pu=(pt%P0)/P0, ue=200/(W+340); if(pu<ue&&u>=ue) AU.fanfare(); }
};

/* =====================================================================
   AUDIO — all synthesized, started only after the first input
   ===================================================================== */
const AU={ctx:null,master:null,noise:null,want:false,vol:.6,loops:{},
  ensure(){ if(!this.want) return false; if(!this.ctx){ try{ const C=window.AudioContext||window.webkitAudioContext; if(!C) return false; this.ctx=new C(); this.master=this.ctx.createGain(); this.master.gain.value=this.vol; this.master.connect(this.ctx.destination);
      const n=this.ctx.sampleRate*2, b=this.ctx.createBuffer(1,n,this.ctx.sampleRate), d=b.getChannelData(0); for(let i=0;i<n;i++) d[i]=Math.random()*2-1; this.noise=b; }catch(err){ return false; } }
    if(this.ctx.state==="suspended") this.ctx.resume(); return this.ctx.state!=="closed"; },
  live(){ return this.want&&this.ctx&&this.ctx.state==="running"; },
  env(node,t0,a,peak,dec){ const gn=this.ctx.createGain(); gn.gain.setValueAtTime(0,t0); gn.gain.linearRampToValueAtTime(peak,t0+a); gn.gain.exponentialRampToValueAtTime(.0005,t0+a+dec); node.connect(gn); gn.connect(this.master); return gn; },
  tone(type,f,t0,a,peak,dec,f2){ const o=this.ctx.createOscillator(); o.type=type; o.frequency.setValueAtTime(f,t0); if(f2) o.frequency.exponentialRampToValueAtTime(f2,t0+a+dec); this.env(o,t0,a,peak,dec); o.start(t0); o.stop(t0+a+dec+.05); return o; },
  burst(t0,dur,peak,type,freq,q){ const s=this.ctx.createBufferSource(); s.buffer=this.noise; const fl=this.ctx.createBiquadFilter(); fl.type=type||"bandpass"; fl.frequency.value=freq||1000; fl.Q.value=q||1; s.connect(fl); this.env(fl,t0,.004,peak,dur); s.start(t0,Math.random()*1.5); s.stop(t0+dur+.05); return fl; },
  loop(name,level,type,freq,q){ if(!this.live()){ return; } let L=this.loops[name];
    if(!L){ if(level<=0) return; const s=this.ctx.createBufferSource(); s.buffer=this.noise; s.loop=true; const fl=this.ctx.createBiquadFilter(); fl.type=type; fl.frequency.value=freq; fl.Q.value=q; const gn=this.ctx.createGain(); gn.gain.value=0; s.connect(fl); fl.connect(gn); gn.connect(this.master);
      let lfo=null; if(name==="crowd"||name==="crackle"||name==="wind"){ lfo=this.ctx.createOscillator(); const lg2=this.ctx.createGain(); lfo.frequency.value=name==="crackle"?7:name==="wind"?.2:.9; lg2.gain.value=name==="crackle"?600:name==="wind"?200:120; lfo.connect(lg2); lg2.connect(fl.frequency); lfo.start(); }
      s.start(); L=this.loops[name]={s,fl,gn,lfo,level:0,touched:0}; }
    L.touched=performance.now(); L.gn.gain.setTargetAtTime(Math.max(0,level)*.35,this.ctx.currentTime,.25); },
  sweep(){ const now=performance.now(); for(const k in this.loops){ const L=this.loops[k]; if(now-L.touched>250) L.gn.gain.setTargetAtTime(0,this.ctx.currentTime,.3); } },
  stopAll(){ for(const k in this.loops){ const L=this.loops[k]; try{ L.s.stop(); if(L.lfo) L.lfo.stop(); }catch(err){} } this.loops={}; },
  t(){ return this.ctx.currentTime+.01; },
  bell(){ if(!this.live()) return; const t=this.t(); [1,2.76,5.4].forEach((m,i)=>this.tone("sine",880*m,t,.002,.22/(i+1),.9)); },
  whistle(){ if(!this.live()) return; const t=this.t(); const o=this.ctx.createOscillator(); o.type="sine"; o.frequency.value=2900; const lfo=this.ctx.createOscillator(); lfo.frequency.value=38; const lg2=this.ctx.createGain(); lg2.gain.value=180; lfo.connect(lg2); lg2.connect(o.frequency); const gn=this.env(o,t,.02,.12,.55); o.start(t); lfo.start(t); o.stop(t+.7); lfo.stop(t+.7); },
  knock(){ if(!this.live()) return; const t=this.t(); this.tone("triangle",120,t,.002,.5,.12,70); this.burst(t,.05,.3,"lowpass",600,1); },
  thunk(){ if(!this.live()) return; const t=this.t(); this.tone("sine",90,t,.002,.35,.16,50); this.burst(t,.06,.2,"lowpass",400,1); },
  creak(){ if(!this.live()) return; const t=this.t(); const o=this.tone("sawtooth",160,t,.05,.05,.7,230); },
  smash(){ if(!this.live()) return; const t=this.t(); for(let i=0;i<6;i++) this.burst(t+i*.03,.18,.25,"highpass",3500+i*500,2); this.tone("triangle",1800,t,.001,.08,.3,900); },
  hammer(){ if(!this.live()) return; const t=this.t(); this.tone("square",1400+Math.random()*300,t,.001,.05,.07); this.burst(t,.03,.12,"highpass",2500,1); },
  chain(){ if(!this.live()) return; const t=this.t(); for(let i=0;i<8;i++) this.burst(t+i*.05,.04,.08,"bandpass",3000+Math.random()*1500,4); },
  zap(){ if(!this.live()) return; const t=this.t(); this.burst(t,.12,.25,"highpass",4000,1); this.tone("sawtooth",90,t,.001,.08,.15,60); },
  pop(){ if(!this.live()) return; const t=this.t(); this.burst(t,.08,.3,"bandpass",1800,3); },
  whump(){ if(!this.live()) return; const t=this.t(); this.burst(t,.5,.4,"lowpass",300,1); this.tone("sine",70,t,.01,.3,.5,40); },
  clop(){ if(!this.live()) return; const t=this.t(); this.tone("triangle",420+Math.random()*60,t,.001,.12,.05); this.tone("triangle",380,t+.12,.001,.08,.05); },
  caw(){ if(!this.live()) return; const t=this.t(); for(let i=0;i<2;i++){ const o=this.tone("sawtooth",620,t+i*.28,.01,.05,.2,420); } },
  chant(){ if(!this.live()) return; const t=this.t(); [0,.32].forEach((d,i)=>{ const fl=this.burst(t+d,.22,.18,"bandpass",i?650:520,5); this.tone("sawtooth",i?150:130,t+d,.02,.03,.2); }); },
  shout(){ if(!this.live()) return; const t=this.t(); this.burst(t,.3,.15,"bandpass",700+Math.random()*400,6); },
  horn(){ if(!this.live()) return; const t=this.t(); this.tone("square",330,t,.01,.05,.25); this.tone("square",415,t,.01,.04,.25); },
  screech(){ if(!this.live()) return; const t=this.t(); this.tone("sawtooth",2400,t,.05,.06,1.1,1700); this.burst(t,1.1,.12,"bandpass",3200,6); },
  crash(){ if(!this.live()) return; const t=this.t(); this.burst(t,.6,.5,"lowpass",900,1); this.tone("sine",60,t,.005,.4,.5,35); for(let i=0;i<5;i++) this.burst(t+.05+i*.05,.15,.18,"highpass",3000,2); },
  stamp(){ if(!this.live()) return; const t=this.t(); this.tone("sine",150,t,.001,.3,.08,80); },
  fanfare(){ if(!this.live()) return; const t=this.t(); [[392,0],[523,.18],[659,.36],[784,.54],[659,.9],[784,1.05]].forEach(([f,d],i)=>{ const dur=i===5?.8:.16; this.tone("square",f,t+d,.01,.05,dur); this.tone("sawtooth",f/2,t+d,.01,.03,dur); }); },
  thunder(){ if(!this.live()) return; const t=this.t(); this.burst(t,2.4,.5,"lowpass",180,1); this.burst(t+.1,1.6,.25,"lowpass",420,1); }
};

/* =====================================================================
   RENDER
   ===================================================================== */
let STATE=null, CANVAS=null, OUT=null, SCN=null, SG=null, LG=[], LAYOUT=null, RAF=0, START=0, LAST=0, OPTS={}, HILITE=-1, LIGHTNING={next:6,flash:0}, PREV_T=0, LISTENERS=[];
const SEASONS=["spring","summer","autumn","winter"];
function normState(s,prev){
  s=Object.assign({},prev||{},s||{});
  let ward=parseInt(s.ward,10); if(!(ward>=1&&ward<=8)) ward=1; s.ward=ward;
  let season=s.season; if(typeof season==="number") season=SEASONS[(season-1+4)%4]; if(/^q?[1-4]$/i.test(String(season))) season=SEASONS[parseInt(String(season).replace(/q/i,""),10)-1]; if(SEASONS.indexOf(season)<0) season="summer"; s.season=season;
  let tod=String(s.timeOfDay||"day").toLowerCase(); if(tod==="morning"||tod==="noon"||tod==="afternoon") tod="day"; if(tod==="evening") tod="dusk"; if(tod==="sunrise") tod="dawn"; if(["dawn","day","dusk","night"].indexOf(tod)<0) tod="day"; s.timeOfDay=tod;
  let wx=String(s.weather||"auto").toLowerCase(); if(wx==="sun"||wx==="sunny"||wx==="fine") wx="clear"; if(wx==="cloudy") wx="overcast"; if(["auto","clear","overcast","rain","storm","fog","snow"].indexOf(wx)<0) wx="auto"; s.weather=wx;
  const names=WARDS[ward].streets;
  let lots=Array.isArray(s.lots)&&s.lots.length?s.lots.slice(0,4):names.map(n=>({name:n,level:0,owner:null}));
  s.lots=lots.map((L,i)=>({name:L&&L.name||names[i]||("Lot "+(i+1)),level:clamp(parseInt(L&&L.level,10)||0,0,4),owner:L&&typeof L.owner==="string"&&/^#[0-9a-f]{6}$/i.test(L.owner)?L.owner:null,mortgaged:!!(L&&L.mortgaged),underConstruction:!!(L&&L.underConstruction)}));
  const evs=(Array.isArray(s.events)?s.events:[]).map(e=>typeof e==="string"?{type:e}:Object.assign({},e)).map(e=>{ let t=String(e.type||"").toLowerCase(); t=ALIAS[t]||t; e.type=t; return e; }).filter(e=>EVENT_INFO[e.type]);
  s.events=evs; return s;
}
function evKey(e,i){ return e.id!=null?String(e.id):e.type+"@"+(e.lot==null?"d":e.lot); }
let LIVE=[];   // live events with their start times
function syncEvents(now){
  const old={}; LIVE.forEach(l=>old[l.key]=l); const next=[];
  STATE.events.forEach((e,i)=>{ const key=evKey(e,i); const prev=old[key]; next.push({key,e,t0:prev?prev.t0:now,pt:prev?prev.pt:0}); });
  LIVE=next;
}
function eventTime(l,now){ const info=EVENT_INFO[l.e.type]; if(typeof l.e.progress==="number"){ const d=info.dur||30; return clamp(l.e.progress,0,1)*d; } if(reduced) return info.key; return (now-l.t0)/1000; }

function computeSC(now,dtMs){
  const s=STATE; const hm=LIVE.some(l=>l.e.type==="harbourmaster");
  SC={t:now/1000,dt:clamp(dtMs/50,0,3),f:Math.floor(now/1000*12),q:SEASONS.indexOf(s.season)+1,season:s.season,tod:hm?"night":s.timeOfDay,weather:s.weather==="auto"?(s.season==="winter"?"snow":"clear"):s.weather};
  if(hm&&(SC.weather==="clear"||SC.weather==="auto")) SC.weather="rain-light";
  SC.snow=s.season==="winter"||SC.weather==="snow"; SC.wet=(SC.weather==="rain"||SC.weather==="storm"||SC.weather==="rain-light")&&!SC.snow;
  const T=SC.tod; SC.dim=T==="day"?((SC.weather==="storm"||SC.weather==="fog")?.5:0):1; SC.lightP={dawn:.24,day:.14,dusk:.42,night:.64}[T];
  SC.farC=FARC[T]; if(SC.weather==="fog") SC.farC=mix(SC.farC,T==="night"?"#2a3038":"#b8bcb6",.55); else if(SC.weather!=="clear"&&SC.weather!=="auto") SC.farC=mix(SC.farC,T==="night"?"#151a26":"#7a8288",.3);
  SC.waterC=T==="day"?"#6b9298":T==="dawn"?"#7a7090":T==="dusk"?"#7a5a6a":"#101c30";
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.pre) ev.pre(l.e,l.et); });
  if(SC.outage){ SC.tramStopX=Math.round(W*.62); }
}
function drawLotAt(i,L,x,st,filler){
  CUR={i:filler?-1:i,seed:filler?(9000+x*7+STATE.ward):(STATE.ward*97+i*13+7),mods:{},trim:st.trim,door:null,top:GY-60,posts:[]};
  const m=CUR.mods, lv=L.level|0;
  if(lv===0){ m.vacant=!L.owner; m.board=.32; m.broken=.18; m.weather=true; }
  if(SC.blight){ m.board=Math.max(m.board||0,.42); m.broken=Math.max(m.broken||0,.16); m.weather=true; }
  if(SC.outage) m.dark=true;
  if(SC.hush&&!filler) m.dimmer=true;
  if(!filler) LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.mods) ev.mods(l.e,l.et,i,m); });
  [lot0,lot1,lot2,lot3,lot4][lv](x,st,L);
  if(m.weather&&lv>0){ g.save(); g.beginPath(); g.rect(x,0,LW,GY); g.clip(); g.globalCompositeOperation="source-atop"; weathering(x,CUR.top,LW,GY-CUR.top,shade(st.walls[0],.9),CUR.seed+3,.9); g.restore(); }
  if(!filler){
    const door=CUR.door||{x:x+48,y:GY-14,w:8,h:14};
    // things hung on the facade go in the facade pass, in front of the lit windows
    const posts=CUR.posts;
    if(L.underConstruction&&!m.building) posts.push(()=>scaffold(x,L,true,SC.t));
    if(L.mortgaged){ const lx=clamp(door.x+door.w+3,x+2,x+LW-17), ly=Math.max(door.y,GY-24); posts.push(()=>lienNotice(lx,ly)); }
    POSTS.push(...posts);
    LG[i]={x,w:LW,top:CUR.top,door};
  }
}
let POSTS=[];
/* the night/dusk/weather grade, laid over whatever the layer holds */
function grade(){
  g.globalCompositeOperation="source-atop";
  const T=SC.tod; const gc=T==="night"?"rgba(14,22,52,.6)":T==="dusk"?"rgba(110,48,62,.28)":T==="dawn"?"rgba(96,72,120,.2)":null; if(gc){ g.fillStyle=gc; g.fillRect(0,0,W,H); }
  if(SC.weather==="overcast"||SC.weather==="rain"||SC.weather==="snow"){ g.fillStyle="rgba(70,80,92,.14)"; g.fillRect(0,0,W,H); }
  if(SC.weather==="storm"){ g.fillStyle="rgba(28,34,46,.3)"; g.fillRect(0,0,W,H); }
  if(SC.weather==="fog"){ g.fillStyle=T==="night"?"rgba(40,46,56,.25)":"rgba(206,210,204,.22)"; g.fillRect(0,0,W,H); }
  if(SC.sickly){ g.fillStyle="rgba(120,132,60,.07)"; g.fillRect(0,0,W,H); }
  g.globalCompositeOperation="source-over";
}
/* finish a layer: grade it, lay it on the frame, and leave the layer empty for the next pass */
function layDown(){ grade(); g=OUT; g.drawImage(SCN,0,0); g=SG; SG.clearRect(0,0,W,H); }
function drawGlow(gw){ if(gw.clock){ alpha(.2,()=>disc(gw.x,gw.y,gw.r+2,gw.c)); disc(gw.x,gw.y,gw.r,gw.c); R(gw.x,gw.y-gw.r+2,1,gw.r-2,INK.ink); R(gw.x,gw.y,gw.r-3,1,INK.ink); return; }
  const fl=gw.pulse?(.75+.25*noise1(SC.t*5+gw.x,2)):1; alpha(fl,()=>R(gw.x,gw.y,gw.w,gw.h,gw.c)); alpha(.18*fl,()=>R(gw.x-2,gw.y-2,gw.w+4,gw.h+4,gw.c)); if(gw.cone) alpha(.12,()=>{ for(let r=0;r<16;r++) R(gw.x-r*.5,gw.y+3+r,gw.w+r,1,gw.c); }); }
function drawLighthouse(){ if(!(LIGHTHOUSE.on&&STATE.ward===1)) return; const a=(reduced?2.2:SC.t*.9), c=Math.cos(a), s=Math.sin(a);
  if(Math.abs(c)>.12){ const len=330*Math.abs(c), dir=c>0?1:-1, sp=4+9*Math.abs(s);
    // three nested wedges: bright at the lamp, fading out over the bay (behind the street, which hides it)
    [[1,.07],[.62,.07],[.3,.08]].forEach(([k,al])=>{ g.save(); g.fillStyle="#fff1b8"; g.globalAlpha=al*(SC.tod==="night"?1.3:1); g.beginPath(); g.moveTo(452,GY-114); g.lineTo(452+dir*len*k,GY-114-sp*k); g.lineTo(452+dir*len*k,GY-114+sp*k); g.closePath(); g.fill(); g.restore(); }); }
  alpha(.4+.5*Math.max(0,s),()=>disc(452,GY-114,3+Math.round(4*Math.max(0,s)),"#fff1b8")); }
function render(now){
  if(!OUT) return;
  const dtMs=LAST?now-LAST:50; LAST=now;
  LIVE.forEach(l=>{ l.et=eventTime(l,now); });
  computeSC(now-START,dtMs);
  const ward=STATE.ward, st=WARDS[ward];
  WINS=[]; LIGHTS=[]; GLOWS=[]; CANDLES=[]; LAMPS=[]; CHIMS=[]; DOORS=[]; LIGHTS_EMIT=[]; CUR_BRIDGES=[]; POSTS=[]; LIGHTHOUSE.on=false;
  // sky and the far city
  g=OUT; g.imageSmoothingEnabled=false; g.globalAlpha=1; drawSky(); drawBackdrop(ward); drawLighthouse();
  // the street layer
  g=SG; SG.clearRect(0,0,W,H); SG.imageSmoothingEnabled=false; CUR=null;
  LAYOUT=layout(STATE.lots.length);
  LAYOUT.gaps.forEach((gp,j)=>{ if(gp.pos==="M"){ CUR={i:-1,seed:gp.x,mods:{dark:SC.outage},trim:st.trim}; gapLandmark(gp,st,ward); return; }
    const n0={w:WINS.length,l:LIGHTS.length,g:GLOWS.length,c:CHIMS.length,d:DOORS.length,cn:CANDLES.length};
    g.save(); g.beginPath(); g.rect(gp.x,0,gp.w,GY+1); g.clip();
    const fl=[1,2,2,3][Math.floor(hash(ward,j,4,4)*4)]; drawLotAt(-1,{level:fl,owner:null},gp.pos==="L"?gp.x+gp.w-LW:gp.x,st,true);
    g.globalCompositeOperation="source-atop"; g.fillStyle="rgba(28,32,44,.16)"; g.fillRect(gp.x,0,gp.w,GY+1); g.restore();
    const inside=a=>{ const x=Array.isArray(a)?a[0]:a.x; return x>=gp.x-2&&x<gp.x+gp.w+2; };
    LIGHTS.splice(n0.l,LIGHTS.length-n0.l,...LIGHTS.slice(n0.l).filter(inside)); GLOWS.splice(n0.g,GLOWS.length-n0.g,...GLOWS.slice(n0.g).filter(inside));
    CHIMS.splice(n0.c,CHIMS.length-n0.c,...CHIMS.slice(n0.c).filter(inside)); CANDLES.splice(n0.cn,CANDLES.length-n0.cn,...CANDLES.slice(n0.cn).filter(inside)); WINS.length=n0.w; DOORS.length=n0.d; });
  LIVE.forEach(l=>{ l.e.li=lotOf(l.e); });
  LG=[]; STATE.lots.forEach((L,i)=>drawLotAt(i,L,LAYOUT.lots[i].x,st,false));
  CUR=null;
  if(HILITE>=0&&LG[HILITE]){ const l=LG[HILITE]; g.save(); g.beginPath(); g.rect(l.x,0,l.w,GY); g.clip(); g.globalCompositeOperation="source-atop"; g.fillStyle="rgba(255,244,214,.12)"; g.fillRect(l.x,0,l.w,GY); g.restore(); }
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.build&&ev.baseBuild&&LG[l.e.li]) ev.build(l.e,l.et,LG[l.e.li]); });
  // pass 1 done: the buildings go down, then their own light (windows, clock faces, the furnace), then what hangs in front of them
  layDown(); g=OUT; const nB=GLOWS.length;
  LIGHTS.forEach(l=>{ const [x,y,w,h,c,mv,mh]=l; R(x,y,w,h,c); if(mv) R(x+(w>>1),y,1,h,"#6a5432"); if(mh) R(x,y+Math.floor(h/3),w,1,"#6a5432"); alpha(.1,()=>R(x-1,y-1,w+2,h+2,c)); });
  GLOWS.forEach(drawGlow);
  CANDLES.forEach(([x,y,s])=>{ const fl=noise1(SC.t*10+s,s); P(x,y,"#ffe6a0"); if(fl>.4) P(x,y-1,"#fff6c8"); alpha(.25+.15*fl,()=>R(x-1,y-1,3,3,"#ffc870")); });
  g=SG; POSTS.forEach(fn=>fn());
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.build&&!ev.baseBuild&&LG[l.e.li]) ev.build(l.e,l.et,LG[l.e.li]); });
  layDown();
  // chimney smoke
  if(!reduced) CHIMS.forEach(([x,y,c,heavy])=>{ if(Math.random()<(heavy?.5:.18)*SC.dt) PARTS.push({x,y,vx:.15+Math.random()*.08,vy:-.25-Math.random()*.1,life:heavy?90:60,max:heavy?90:60,c:typeof c==="string"?c:"#c9c4b8",t:"smoke",s:heavy?3:2,grow:heavy?6:3,a:.7}); });
  // ground and furniture
  drawGround(st);
  LG.forEach(l=>{ for(let k=0;k<l.w;k+=6) R(l.x+k,KERB,4,2,shade(st.c,1.1)); });
  furniture(st,ward);
  // the back pavement
  const hush=SC.hush, festive=SC.festive;
  if(!festive) drawWalkers(p=>p.y<WALK_N&&(!hush||p.seed===0)&&(!SC.blight||p.seed%2===0)&&!(SC.sickly&&p.seed%3===1));
  if(!festive&&!hush) drawDog();
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.back&&LG[l.e.li]) ev.back(l.e,l.et,LG[l.e.li]); });
  drawTram(ward);
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.road&&LG[l.e.li]) ev.road(l.e,l.et,LG[l.e.li]); });
  drawTraffic(ward);
  if(!festive) drawWalkers(p=>p.y>=WALK_N&&!hush&&(!SC.blight||p.seed%2===0));
  drawForeground(st,ward);
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.front&&LG[l.e.li]) ev.front(l.e,l.et,LG[l.e.li]); });
  // seasonal particles and the street's own smoke
  if(!reduced){ if(SC.season==="autumn"&&Math.random()<.3*SC.dt) PARTS.push({x:Math.random()*W,y:GY-60-Math.random()*40,vx:.4,vy:.3,g:0,life:120,max:120,c:pick(["#c88a3a","#a85d2a","#d9a441"],Math.random()),t:"leaf",floor:WALK_B+Math.random()*30});
    if(SC.season==="spring"&&Math.random()<.2*SC.dt) PARTS.push({x:Math.random()*W,y:GY-50-Math.random()*40,vx:.3,vy:.2,life:140,max:140,c:"#f0c8cc",t:"leaf",floor:WALK_B+Math.random()*30}); }
  stepParts(PARTS,700); drawParts(PARTS);
  // pass 3: the street in front, graded, then the light that falls on it
  const T=SC.tod; layDown(); g=OUT;
  LIGHTS_EMIT.forEach(l=>{ if(l[0]==="cone"){ const d=l[3]<0?-1:1; for(let r=0;r<40;r++){ const a=.05+.22*(1-r/40); const hh=2+Math.floor(r*.25); alpha(a,()=>R(l[1]+d*r,l[2]-Math.floor(hh/2)+Math.floor(r*.12),1,hh,"#ffe9a8")); } }
    else R(l[0],l[1],l[2],l[3],l[4]); });
  drawLamps();
  for(let k=nB;k<GLOWS.length;k++) drawGlow(GLOWS[k]);
  LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.glow&&LG[l.e.li]) ev.glow(l.e,l.et,LG[l.e.li]); });
  stepParts(EPARTS,700); drawParts(EPARTS);
  // weather
  if(!reduced){ const wx=SC.weather;
    if(wx==="rain"||wx==="storm"||wx==="rain-light"){ const n=(wx==="storm"?9:wx==="rain"?5:1.6)*SC.dt; for(let k=0;k<n;k++) WPARTS.push({x:Math.random()*(W+60),y:-6,vx:wx==="storm"?-2.8:-1.6,vy:8+Math.random()*2,len:wx==="storm"?7:wx==="rain"?5:4,life:60,max:60,c:SC.tod==="night"?"#8a9ab8":"#c8d4e0",t:"rain",floor:GY+Math.random()*(H-GY)}); }
    if(wx==="snow"){ for(let k=0;k<2.2*SC.dt;k++) WPARTS.push({x:Math.random()*(W+40),y:-3,vx:-.25,vy:.5+Math.random()*.4,life:600,max:600,c:"#ffffff",t:"snow",seed:Math.random()*99}); } }
  for(let i=WPARTS.length-1;i>=0;i--){ const p=WPARTS[i]; if(p.t==="rain"&&p.y+p.vy*SC.dt>=p.floor){ WPARTS.splice(i,1); if(Math.random()<.5) EPARTS.push({x:p.x,y:p.floor,vx:0,vy:0,life:3,max:3,c:"#c8d4e0",t:"splash"}); } }
  stepParts(WPARTS,900); drawParts(WPARTS);
  if(SC.weather==="fog"){ for(let b=0;b<4;b++){ const y0=GY-80+b*42; alpha(.16,()=>{ for(let x=0;x<W;x+=3){ const hh=10+Math.round(8*Math.sin(x/40+SC.t*.15+b*2)); R(x,y0-hh/2,3,hh,SC.tod==="night"?"#4a5260":"#dfe4e2"); } }); } }
  if(SC.weather==="storm"&&!reduced){ LIGHTNING.next-=dtMs/1000; if(LIGHTNING.next<=0){ LIGHTNING.flash=.5; LIGHTNING.next=7+Math.random()*9; setTimeout(()=>AU.thunder(),600+Math.random()*900); }
    if(LIGHTNING.flash>0){ alpha(LIGHTNING.flash,()=>R(0,0,W,H,"#e8ecf6")); LIGHTNING.flash-=dtMs/700; } }
  // presentation
  const vis=CANVAS.getContext("2d"); if(vis!==OUT){ vis.imageSmoothingEnabled=false; vis.drawImage(OUT.canvas,0,0,CANVAS.width,CANVAS.height); }
  // sound cues
  if(AU.live()){ LIVE.forEach(l=>{ const ev=EV[l.e.type]; if(ev&&ev.sound){ try{ ev.sound(l.e,l.et,l.pt||0); }catch(err){} } l.pt=l.et; }); if(SC.weather==="rain"||SC.weather==="storm") AU.loop("rain",SC.weather==="storm"?.5:.3,"highpass",1200,.4); AU.sweep(); }
  else LIVE.forEach(l=>{ l.pt=l.et; });
}
// The street draws at ~30 fps, so a frame is only asked for when a drawing is due (a timer waits out the gap); a hidden
// page gets no frames, so the loop rests by itself and picks up again when it is shown.
let STM=0;
function loop(now){ RAF=0; if(!OUT) return; if(!document.hidden&&now-LAST>=28){ try{ render(now); }catch(err){ if(window.console) console.error("PorthavenStreet:",err); } }
  STM=setTimeout(()=>{ STM=0; if(OUT) RAF=requestAnimationFrame(loop); },Math.max(0,28-(performance.now()-LAST))); }
function redraw(){ if(!OUT) return; const n=performance.now(); if(reduced) LAST=n-50; try{ render(n); }catch(err){ if(window.console) console.error("PorthavenStreet:",err); } }

/* =====================================================================
   PUBLIC API
   ===================================================================== */
function mount(canvas,opts){
  if(CANVAS) destroy();
  if(!canvas||!canvas.getContext) throw new Error("PorthavenStreet.mount needs a <canvas>");
  OPTS=Object.assign({sound:false,volume:.6},opts||{});
  reduced=OPTS.reducedMotion!=null?!!OPTS.reducedMotion:(window.matchMedia&&matchMedia("(prefers-reduced-motion: reduce)").matches);
  CANVAS=canvas;
  const scale=Math.max(1,parseInt(OPTS.scale,10)||1); canvas.width=W*scale; canvas.height=H*scale; canvas.style.imageRendering="pixelated";
  if(scale===1){ OUT=canvas.getContext("2d"); } else { const oc=document.createElement("canvas"); oc.width=W; oc.height=H; OUT=oc.getContext("2d"); }
  SCN=document.createElement("canvas"); SCN.width=W; SCN.height=H; SG=SCN.getContext("2d");
  if(!canvas.getAttribute("role")) canvas.setAttribute("role","img");
  PARTS=[]; EPARTS=[]; WPARTS=[]; BGPARTS=[]; LIVE=[];
  STATE=normState(OPTS.state||{},null); seedLife(STATE.ward); START=performance.now(); LAST=0;
  AU.want=!!OPTS.sound; AU.vol=OPTS.volume;
  const unlock=()=>{ if(AU.want) AU.ensure(); };
  ["pointerdown","keydown","touchstart"].forEach(t=>{ window.addEventListener(t,unlock,{passive:true}); LISTENERS.push([window,t,unlock]); });
  const click=ev=>{ const i=lotAt(ev.clientX,ev.clientY); if(i>=0&&typeof OPTS.onLotClick==="function") OPTS.onLotClick(i,STATE.lots[i]); };
  const move=ev=>{ if(typeof OPTS.onLotHover==="function"){ const i=lotAt(ev.clientX,ev.clientY); if(i!==move.last){ move.last=i; OPTS.onLotHover(i,i>=0?STATE.lots[i]:null); } } };
  const leave=()=>{ if(move.last!=null&&move.last>=0&&typeof OPTS.onLotHover==="function") OPTS.onLotHover(-1,null); move.last=-1; };
  canvas.addEventListener("click",click); canvas.addEventListener("pointermove",move); canvas.addEventListener("pointerleave",leave); LISTENERS.push([canvas,"click",click],[canvas,"pointermove",move],[canvas,"pointerleave",leave]);
  syncEvents(performance.now()); describeCanvas();
  if(reduced) redraw(); else RAF=requestAnimationFrame(loop);
  return API;
}
function setState(s){
  if(!CANVAS) return API; const prevWard=STATE.ward; STATE=normState(s,STATE);
  if(STATE.ward!==prevWard){ seedLife(STATE.ward); PARTS=[]; EPARTS=[]; BGPARTS=[]; }
  syncEvents(performance.now()); describeCanvas(); redraw(); return API;
}
function destroy(){ cancelAnimationFrame(RAF); RAF=0; clearTimeout(STM); STM=0; LISTENERS.forEach(([el,t,fn])=>el.removeEventListener(t,fn)); LISTENERS=[]; AU.stopAll(); if(AU.ctx){ try{ AU.ctx.close(); }catch(err){} AU.ctx=null; }
  CANVAS=null; OUT=null; SCN=null; SG=null; STATE=null; LIVE=[]; PARTS=[]; EPARTS=[]; WPARTS=[]; return API; }
function replay(type){ const now=performance.now(); LIVE.forEach(l=>{ if(!type||l.e.type===type){ l.t0=now; l.pt=0; } }); PARTS=[]; EPARTS=[]; redraw(); return API; }
function lotAt(cx,cy){ if(!CANVAS||!LG.length) return -1; const r=CANVAS.getBoundingClientRect(); const x=(cx-r.left)/r.width*W, y=(cy-r.top)/r.height*H;
  for(let i=0;i<LG.length;i++){ const l=LG[i]; if(l&&x>=l.x&&x<l.x+l.w&&y>=l.top-6&&y<=KERB+2) return i; } return -1; }
function lotRects(){ return LG.map((l,i)=>({index:i,name:STATE.lots[i].name,x:l.x/W,y:l.top/H,w:l.w/W,h:(GY-l.top)/H,plaqueX:(l.x+l.w/2)/W,plaqueY:(KERB+1)/H,doorX:(l.door.x+l.door.w/2)/W,doorY:(l.door.y)/H})); }
function describe(ev,state){ state=state||STATE; if(typeof ev==="string") ev={type:ev}; if(!ev) return null; let t=String(ev.type||"").toLowerCase(); t=ALIAS[t]||t; const info=EVENT_INFO[t]; if(!info) return null;
  const s=normState(state||{},null); const li=ev.lot!=null&&s.lots[ev.lot]?(ev.lot|0):defaultLot(t,s.lots); const lot=s.lots[li]?s.lots[li].name:"the street", wn=WARDS[s.ward].n;
  return {type:t,title:info.title,marker:info.marker,caption:info.cap(lot,wn),actions:info.actions.slice(),ward:wn,lot}; }
function describeCanvas(){ if(!CANVAS||!STATE) return; const wn=WARDS[STATE.ward]; const evs=STATE.events.map(e=>EVENT_INFO[e.type].title.toLowerCase()); CANVAS.setAttribute("aria-label",`Side-on street in Ward ${ROMAN[STATE.ward]}, ${wn.n}: ${STATE.lots.map(l=>l.name).join(", ")}. ${STATE.season}, ${STATE.timeOfDay}${evs.length?". Now: "+evs.join(", "):""}.`); }
function setSound(on,vol){ AU.want=!!on; if(vol!=null){ AU.vol=vol; if(AU.master) AU.master.gain.value=vol; } if(on) AU.ensure(); else { AU.stopAll(); if(AU.ctx) AU.ctx.suspend(); } return API; }
function setHighlight(i){ HILITE=(i==null?-1:i|0); redraw(); return API; }
function getState(){ return STATE?JSON.parse(JSON.stringify(STATE)):null; }

const API={mount,setState,destroy,replay,lotAt,lotRects,describe,setSound,setHighlight,getState,
  EVENTS:EVENT_TYPES.slice(),EVENT_INFO:Object.freeze(Object.keys(EVENT_INFO).reduce((o,k)=>(o[k]={title:EVENT_INFO[k].title,marker:EVENT_INFO[k].marker,actions:EVENT_INFO[k].actions.slice()},o),{})),
  WARDS:WARDS.slice(1).map((w,i)=>({ward:i+1,roman:ROMAN[i+1],name:w.n,ink:w.c,streets:w.streets.slice()})),WIDTH:W,HEIGHT:H,version:"1.0.0"};
window.PorthavenStreet=API;
})();
