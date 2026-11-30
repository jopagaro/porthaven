/**
 * The board's markup: docs/ingame.html's own elements for the city (world, atmosphere, event markers, the street
 * view, the dice tray) and for the HUD (the plates, the rival chips, the action key, the Route Ribbon, the doors).
 * The Book, Post, menu and moment cards are other screens now, so their elements are not here.
 */
export const BOARD_HTML = `
<svg class="sr" aria-hidden="true" focusable="false">
  <defs>
    <linearGradient id="pa-lthr" x1="0" x2="1"><stop offset="0" stop-color="#3a2010"/><stop offset=".35" stop-color="#8a5a32"/><stop offset=".6" stop-color="#6e4224"/><stop offset="1" stop-color="#2a160a"/></linearGradient>
    <radialGradient id="pa-cupmouth" cx=".5" cy=".5" r=".6"><stop offset="0" stop-color="#120a05"/><stop offset="1" stop-color="#3a2010"/></radialGradient>
  </defs>
</svg>
<div id="world" aria-label="The city of Porthaven. Drag to pan, scroll to zoom." role="img"><canvas id="worldCv"></canvas></div>
<div id="mist"></div>
<div id="vig"></div>
<div id="spot"></div>
<div id="evLayer" role="group" aria-label="City events: click one to see the street"></div>
<h1 class="sr">Lien &amp; Ledger: in game, Porthaven</h1>
<section id="street" aria-label="Street view" role="dialog" aria-hidden="true">
  <canvas id="stCv" width="480" height="270"></canvas>
  <div id="stTags" class="stui" aria-hidden="true"></div>
  <button type="button" class="ll-sec ll-sec--m stui" id="stBack" aria-label="Back to the city (Esc)" data-tag="Back to the city" data-tag-key="Esc"><svg class="ll-glyph ll-sec__i" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-back"/></svg><span class="ll-sec__t">Back to the city</span><span class="ll-keycap">Esc</span></button>
  <div id="stCardHost"></div>
</section>
<div id="juice"></div>
<span id="tagAnchor" data-tag=""></span>
<div id="loadveil" aria-hidden="true"><span>Porthaven</span></div>
<div id="mutePip">SOUND OFF · M</div>
`;

export const HUD_HTML = `
<div class="plate" id="youPlate" role="group" aria-label="You: cash and credit grade" data-tag="You" data-tag-d="Cash in hand and your credit grade.">
  <div class="face">
    <span class="youpor" id="youPor" aria-hidden="true"></span>
    <div class="who"><span class="nm">You · <i id="youName"></i></span><span class="cash" id="cash"></span></div>
    <div class="rating" id="rating" aria-label="Credit grade"><b></b></div>
  </div>
</div>
<div class="plate" id="datePlate" data-tag="Q1 · Year 1" data-tag-d="The quarter, the year and the round within the quarter. The dial is the Exchequer’s base rate.">
  <div class="face">
    <div class="date"><b id="dateLine"></b><span id="turnLine"></span></div>
    <div class="baro" id="baro" role="img" aria-label="Exchequer base rate"></div>
  </div>
</div>
<button type="button" class="ll-ibtn ll-ibtn--l" id="menuBtn" aria-label="Menu" aria-expanded="false" data-tag="Menu" data-tag-d="Save, settings (the rivals' pace) and the way back to the title." data-tag-key="Esc"><svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-menu"/></svg></button>
<div class="ll-zoom" id="zoomgrp" role="group" aria-label="Map zoom" data-max="4">
  <button type="button" class="ll-ibtn ll-ibtn--z" id="zIn" data-zoom="in" aria-label="Zoom in" data-tag="Zoom in" data-tag-key="+"><svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-plus"/></svg></button>
  <button type="button" class="ll-ibtn ll-ibtn--z" id="zOut" data-zoom="out" aria-label="Zoom out" data-tag="Zoom out" data-tag-key="−"><svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-minus"/></svg></button>
  <span class="ll-zoom__sep" aria-hidden="true"></span>
  <button type="button" class="ll-ibtn ll-ibtn--z" id="zFind" data-zoom="find" aria-label="Find my token" data-tag="Find my token" data-tag-key="F"><svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-find"/></svg></button>
  <button type="button" class="ll-ibtn ll-ibtn--z" id="zFit" data-zoom="whole" aria-label="Show the whole board" data-tag="Whole board" data-tag-key="0"><svg class="ll-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-whole"/></svg></button>
  <span class="ll-zoom__win" aria-live="polite">1:1</span>
</div>
<div id="rivals"></div>
<div class="rollgroup" id="rollgroup">
  <div class="plate" id="prompt"><div class="face"><div class="say" id="say" aria-live="polite"></div></div></div>
  <button class="ll-act ll-act--xl ll-act--lever" id="act" type="button" data-ll-primary></button>
</div>
<div class="plate" id="dicePlate" role="status" aria-label="The throw" hidden><div class="face"><div class="dw-win"><div class="dw-strip"></div></div><div class="dw-win"><div class="dw-strip"></div></div><div class="dw-sum"><span class="dw-lbl"></span><span class="dw-tot"></span><span class="dw-note"></span></div></div></div>
<div class="plate" id="ribbon" role="group" aria-label="Route Ribbon: the forty squares in order"><div class="face"><div class="row" id="ribbonRow"></div></div></div>
<span id="doorsHost"></span>
`;
