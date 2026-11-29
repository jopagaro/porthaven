/* ============================================================================
   Lien & Ledger: Porthaven Audio            docs/audio/audio.js
   ----------------------------------------------------------------------------
   Every sound in the game, synthesized live with the Web Audio API. No files.

     PorthavenAudio.init()                      create/resume the context (call from a user gesture;
                                                the library also starts itself on the first input)
     PorthavenAudio.sfx(name, opts)             one-shot UI / world sound. Returns {stop(), variant, end} or null
     PorthavenAudio.ambience(name, level)       fade a bed to level 0..1 (0 = off). name 'off' stops all.
                                                Also ambience({harbour:.8, rain:.4}).
     PorthavenAudio.music(theme, phase)         theme: title | desk | council | court | gazette | off
                                                phase: recovery | expansion | boom | overheating | contraction | bust
     PorthavenAudio.setVolumes({master, music, ambience, sfx})   slider positions 0..1 (perceptual curve)
     PorthavenAudio.mute(bool)

   sfx opts: { variant, volume, pitch, pan, delay, reverb, count, duration, rings, step, press, up,
               space, duck }
   Extras: list(), getState(), meter(), duck(dB, seconds), stopAll(), analyse(spec) (offline level check).

   Mix: buses (music / ambience / sfx) -> ducker -> master -> 28 Hz high-pass -> 12.5 kHz shelf
   -> soft safety compressor -> output. A shared synthesized room reverb takes per-bus sends.
   ========================================================================== */
(function (global) {
'use strict';

const AC  = global.AudioContext || global.webkitAudioContext;
const OAC = global.OfflineAudioContext || global.webkitOfflineAudioContext;

let C = null;      // the context that node-building helpers use (swapped during offline analysis)
let R = null;      // the rig (buses, reverb, noise) for C
let LIVE = null;   // the live rig
const VOL = { master: 0.85, music: 0.7, ambience: 0.65, sfx: 0.8 };
let MUTED = false;
const WANT = { theme: null, phase: 'expansion', beds: {} };   // desired state, applied when audio starts

/* ---------------------------------------------------------------- utilities */
const rnd = Math.random;
const rr = (a, b) => a + (b - a) * rnd();
const pick = a => a[(rnd() * a.length) | 0];
const jit = (x, amt) => x * (1 + (rnd() * 2 - 1) * amt);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const dB = d => Math.pow(10, d / 20);
const norm = s => String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]/g, '');
const pc = m => ((m % 12) + 12) % 12;
const curve = v => { v = clamp(+v || 0, 0, 1); return v * v; };   // slider -> gain

/* ---------------------------------------------------------------- rig */
function makeNoise(ctx) {
  const sr = ctx.sampleRate, len = (sr * 3) | 0;
  const mk = () => ctx.createBuffer(1, len, sr);
  const w = mk(), p = mk(), b = mk();
  const wd = w.getChannelData(0), pd = p.getChannelData(0), bd = b.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, last = 0;
  for (let i = 0; i < len; i++) {
    const x = rnd() * 2 - 1;
    wd[i] = x * 0.5;
    b0 = 0.99886 * b0 + x * 0.0555179; b1 = 0.99332 * b1 + x * 0.0750759; b2 = 0.969 * b2 + x * 0.153852;
    b3 = 0.8665 * b3 + x * 0.3104856; b4 = 0.55 * b4 + x * 0.5329522; b5 = -0.7616 * b5 - x * 0.016898;
    pd[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + x * 0.5362) * 0.11; b6 = x * 0.115926;
    last = (last + 0.02 * x) / 1.02; bd[i] = last * 3.5;
  }
  // soften loop seams
  const f = Math.min(2000, len >> 3);
  for (const d of [wd, pd, bd]) for (let i = 0; i < f; i++) { const k = i / f; d[i] = d[i] * k + d[len - f + i] * (1 - k); }
  return { white: w, pink: p, brown: b };
}

function makeIR(ctx, secs, decay) {
  const sr = ctx.sampleRate, len = (sr * secs) | 0, buf = ctx.createBuffer(2, len, sr);
  const pre = (0.011 * sr) | 0;
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const t = (i - pre) / sr, a = 0.85 - 0.72 * Math.min(1, t / secs);   // darker as it decays
      lp += a * ((rnd() * 2 - 1) - lp);
      d[i] = lp * Math.exp(-t * decay) * (t < 0.004 ? t / 0.004 : 1);
    }
    // a few early reflections (wood-panelled room)
    for (const [ms, amp] of [[17, .5], [23, .35], [31, .3], [43, .22], [59, .16]]) {
      const k = pre + ((ms + (c ? 3 : 0)) * sr / 1000) | 0; if (k < len) d[k] += amp * (c ? -1 : 1);
    }
  }
  return buf;
}

function mkWave(amps) {
  const re = new Float32Array(amps.length), im = new Float32Array(amps.length);
  for (let i = 1; i < amps.length; i++) im[i] = amps[i];
  return C.createPeriodicWave(re, im);
}

function makeRig(ctx, live) {
  C = ctx;
  const rig = { ctx, live, noise: makeNoise(ctx) };
  R = rig;
  rig.master = ctx.createGain();
  rig.buses = {}; rig.sends = {}; rig.duck = {};
  rig.verbIn = ctx.createGain();
  const vhp = filt('highpass', 240, 0.6), vlp = filt('lowpass', 6500, 0.5);
  const conv = ctx.createConvolver(); conv.buffer = makeIR(ctx, 2.6, 2.7);
  const vret = g(0.5);
  rig.verbIn.connect(vhp); vhp.connect(vlp); vlp.connect(conv); conv.connect(vret); vret.connect(rig.master);
  for (const k of ['music', 'ambience', 'sfx']) {
    const duck = g(1), bus = g(1), send = g(1);
    bus.connect(duck); duck.connect(rig.master); send.connect(rig.verbIn);
    rig.buses[k] = bus; rig.sends[k] = send; rig.duck[k] = duck;
  }
  // the music bus gets a little gramophone warmth
  const mIn = g(1), warm = filt('lowshelf', 180, null, 1.5), soft = filt('highshelf', 5200, null, -3.5);
  mIn.connect(warm); warm.connect(soft); soft.connect(rig.buses.music);
  rig.musicIn = mIn;
  if (live) {
    const hp = filt('highpass', 28, 0.7), tame = filt('highshelf', 12500, null, -4);
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10; comp.knee.value = 8; comp.ratio.value = 6; comp.attack.value = 0.004; comp.release.value = 0.25;
    const trim = g(0.95);
    rig.master.connect(hp); hp.connect(tame); tame.connect(comp); comp.connect(trim); trim.connect(ctx.destination);
    rig.analyser = ctx.createAnalyser(); rig.analyser.fftSize = 2048; trim.connect(rig.analyser);
    rig.comp = comp;
  }
  rig.waves = {
    piano: mkWave([0, 1, 0.52, 0.3, 0.2, 0.12, 0.08, 0.05, 0.035, 0.02, 0.012]),
    reed:  mkWave([0, 1, 0.75, 0.58, 0.45, 0.4, 0.3, 0.26, 0.2, 0.16, 0.12, 0.09, 0.07, 0.05]),
    bass:  mkWave([0, 1, 0.5, 0.26, 0.14, 0.08, 0.04]),
    hollow: mkWave([0, 1, 0, 0.33, 0, 0.18, 0, 0.1, 0, 0.05])
  };
  return rig;
}

function applyVolumes(ramp) {
  if (!LIVE) return;
  const ctx = LIVE.ctx, t = ctx.currentTime, tau = ramp == null ? 0.05 : ramp;
  LIVE.master.gain.setTargetAtTime(MUTED ? 0 : curve(VOL.master), t, tau);
  for (const k of ['music', 'ambience', 'sfx']) {
    const v = curve(VOL[k]);
    LIVE.buses[k].gain.setTargetAtTime(v, t, tau);
    LIVE.sends[k].gain.setTargetAtTime(v, t, tau);
  }
  rest();
}
/* Silence costs nothing: muted (or the master at 0), the context is suspended once the fade is done, so the music,
   the beds and the reverb stop being computed; sound brought back resumes it (the faders and the mute are presses). */
const silent = () => MUTED || !(VOL.master > 0);
let restT = 0;
function rest() {
  if (!LIVE) return;
  clearTimeout(restT); restT = 0;
  const ctx = LIVE.ctx;
  if (silent()) { restT = setTimeout(() => { restT = 0; if (silent() && ctx.state === 'running') ctx.suspend().catch(() => {}); }, 600); return; }
  if (ctx.state === 'suspended') { resumeAsked = Date.now(); ctx.resume().catch(() => {}); }
}

/* ---------------------------------------------------------------- primitives */
function g(v) { const n = C.createGain(); n.gain.value = v == null ? 1 : v; return n; }
function filt(type, f, q, gain) {
  const b = C.createBiquadFilter(); b.type = type; b.frequency.value = f;
  if (q != null) b.Q.value = q; if (gain != null) b.gain.value = gain; return b;
}
function panNode(p) {
  if (!p || !C.createStereoPanner) return null;
  const n = C.createStereoPanner(); n.pan.value = clamp(p, -1, 1); return n;
}
function envPerc(param, t, a, peak, d) {
  param.setValueAtTime(0.0001, t); param.linearRampToValueAtTime(peak, t + a);
  param.setTargetAtTime(0.0001, t + a, d / 5); return t + a + d * 1.25;
}
function envHold(param, t, a, peak, hold, r) {
  param.setValueAtTime(0.0001, t); param.linearRampToValueAtTime(peak, t + a);
  param.setValueAtTime(peak, t + a + hold); param.setTargetAtTime(0.0001, t + a + hold, r / 5);
  return t + a + hold + r * 1.25;
}
function free(node, end) {   // disconnect after a voice ends (live only)
  if (!LIVE || C !== LIVE.ctx) return;
  const ms = Math.max(0, (end - C.currentTime + 0.6) * 1000);
  setTimeout(() => { try { node.disconnect(); } catch (e) { /* already gone */ } }, ms);
}
/* sine/periodic tone with optional glide: o = {type, wave, a, d, hold, gain, fEnd, fTime, detune} */
function tone(t, dest, f, o) {
  o = o || {};
  const os = C.createOscillator();
  if (o.wave) os.setPeriodicWave(o.wave); else os.type = o.type || 'sine';
  os.frequency.setValueAtTime(f, t);
  if (o.fEnd) os.frequency.exponentialRampToValueAtTime(Math.max(1, o.fEnd), t + (o.fTime || 0.08));
  if (o.detune) os.detune.value = o.detune;
  const gn = C.createGain(); gn.gain.value = 0;
  const end = o.hold != null ? envHold(gn.gain, t, o.a || 0.005, o.gain || 0.2, o.hold, o.d || 0.1)
                             : envPerc(gn.gain, t, o.a || 0.002, o.gain || 0.2, o.d || 0.2);
  os.connect(gn); gn.connect(dest); os.start(t); os.stop(end + 0.02);
  return end;
}
/* filtered noise burst: o = {kind, type, f, q, fEnd, fTime, type2, f2, q2, a, d, hold, gain, rate} */
function burst(t, dest, o) {
  o = o || {};
  const s = C.createBufferSource(); s.buffer = R.noise[o.kind || 'white']; s.loop = true;
  if (o.rate) s.playbackRate.value = o.rate;
  const bq = filt(o.type || 'bandpass', o.f || 1000, o.q == null ? 1 : o.q);
  bq.frequency.setValueAtTime(o.f || 1000, t);
  if (o.fEnd) bq.frequency.exponentialRampToValueAtTime(o.fEnd, t + (o.fTime || o.d || 0.1));
  s.connect(bq);
  let node = bq;
  if (o.type2) { const b2 = filt(o.type2, o.f2, o.q2 == null ? 0.707 : o.q2); node.connect(b2); node = b2; }
  const gn = C.createGain(); gn.gain.value = 0; node.connect(gn); gn.connect(dest);
  const a = o.a == null ? 0.002 : o.a, d = o.d == null ? 0.1 : o.d;
  const end = o.hold ? envHold(gn.gain, t, a, o.gain || 0.2, o.hold, d) : envPerc(gn.gain, t, a, o.gain || 0.2, d);
  s.start(t, rnd() * 2.5); s.stop(end + 0.02);
  return end;
}
/* modal resonator (bells, coins, wood): modes = [[ratio, amp, decay], ...] */
function modal(t, dest, f0, modes, o) {
  o = o || {};
  const out = g(o.gain == null ? 0.2 : o.gain); out.connect(dest);
  let end = t;
  for (const [r, a, d] of modes) {
    const f = f0 * r; if (f > C.sampleRate * 0.45 || f < 20) continue;
    const os = C.createOscillator(); os.frequency.value = f;
    if (o.detune) os.detune.value = (rnd() * 2 - 1) * o.detune;
    const gg = C.createGain(); gg.gain.value = 0;
    const e = envPerc(gg.gain, t, o.a || 0.001, a, d);
    os.connect(gg); gg.connect(out); os.start(t); os.stop(e + 0.02); end = Math.max(end, e);
  }
  free(out, end);
  return end;
}
/* a bell that keeps ringing while a clapper re-strikes it: one oscillator per mode, the envelope re-excited per strike */
function struckBell(dest, f0, modes, strikes, o) {
  o = o || {};
  if (!strikes.length) return 0;
  const out = g(o.gain == null ? 0.2 : o.gain); out.connect(dest);
  const t0 = strikes[0][0], last = strikes[strikes.length - 1][0];
  let end = t0;
  for (const [r, a, d] of modes) {
    const f = f0 * r; if (f > C.sampleRate * 0.45) continue;
    const os = C.createOscillator(); os.frequency.value = f; if (o.detune) os.detune.value = (rnd() * 2 - 1) * o.detune;
    const gg = C.createGain(); gg.gain.value = 0; gg.gain.setValueAtTime(0, t0);
    for (let i = 0; i < strikes.length; i++) {
      const [st, amp] = strikes[i], tail = i === strikes.length - 1 ? (o.tail || 3) : 1;
      gg.gain.linearRampToValueAtTime(a * amp, st + 0.0015);
      gg.gain.setTargetAtTime(0.0001, st + 0.0015, d * tail / 5);
    }
    const e = last + d * (o.tail || 3) * 1.25 + 0.05;
    os.connect(gg); gg.connect(out); os.start(t0); os.stop(e); end = Math.max(end, e);
  }
  free(out, end);
  return end;
}
function thump(t, dest, f0, f1, d, gain) { return tone(t, dest, f0, { fEnd: f1, fTime: d * 0.55, a: 0.002, d, gain }); }
function bufSrc(buf, loop) { const s = C.createBufferSource(); s.buffer = buf; s.loop = !!loop; return s; }
function renderBuf(secs, fill) {
  const sr = C.sampleRate, n = (secs * sr) | 0, b = C.createBuffer(1, n, sr);
  fill(b.getChannelData(0), sr, n); return b;
}
/* a voice-out chain with pan and reverb send, into a given bus */
function chainOut(bus, gain, pan, verb, extraDest) {
  const o = g(gain);
  const p = panNode(pan);
  if (p) { o.connect(p); p.connect(extraDest || R.buses[bus]); } else o.connect(extraDest || R.buses[bus]);
  if (verb > 0) { const s = g(verb); o.connect(s); s.connect(R.sends[bus]); }
  return o;
}

/* ------------------------------------------------------- voice (formant) synthesis */
const VOWELS = {
  a: [760, 1150, 2500], A: [680, 1050, 2450], e: [470, 1900, 2550], E: [620, 1680, 2450],
  i: [300, 2250, 2950], o: [520, 880, 2400], u: [340, 820, 2250], '@': [520, 1450, 2450]
};
const DIPH = { ai: ['a', 'i'], au: ['a', 'u'], ei: ['e', 'i'], oi: ['o', 'i'], ou: ['o', 'u'] };
/* utter(t, dest, {f0, fscale, gain, syl:[{t, d, v, c, s}], fall, breath})  returns end time */
function utter(t, dest, o) {
  const fs = o.fscale || 1, f0 = o.f0 || 140, peak = o.gain || 0.3;
  const src = C.createOscillator(); src.type = 'sawtooth';
  const fa = filt('bandpass', 520 * fs, 6), fb = filt('bandpass', 1450 * fs, 8), fc = filt('bandpass', 2450 * fs, 10);
  const ga = g(1), gb = g(0.5), gc = g(0.2), amp = g(0);
  src.connect(fa); src.connect(fb); src.connect(fc);
  fa.connect(ga); fb.connect(gb); fc.connect(gc); ga.connect(amp); gb.connect(amp); gc.connect(amp);
  amp.connect(dest);
  const setF = (time, F, tau) => {
    fa.frequency.setTargetAtTime(F[0] * fs, time, tau); fb.frequency.setTargetAtTime(F[1] * fs, time, tau);
    fc.frequency.setTargetAtTime(F[2] * fs, time, tau);
  };
  src.frequency.setValueAtTime(f0, t); amp.gain.setValueAtTime(0, t);
  let last = t;
  for (const s of o.syl) {
    const st = t + s.t, d = s.d, str = s.s || 1;
    const vs = DIPH[s.v] || [s.v];
    setF(Math.max(t, st - 0.02), VOWELS[vs[0]] || VOWELS['@'], 0.015);
    if (vs[1]) setF(st + d * 0.45, VOWELS[vs[1]] || VOWELS['@'], d * 0.16);
    if (s.c) consonant(st, dest, s.c, peak * str);
    const soft = /^[nmwrlj]/.test(s.c || '');
    amp.gain.setTargetAtTime(peak * str, st, soft ? 0.02 : 0.008);
    amp.gain.setTargetAtTime(peak * str * 0.72, st + 0.07, d * 0.6);
    amp.gain.setTargetAtTime(0, st + d * 0.82, 0.03);
    const pf = f0 * (1 + (str - 1) * 0.7) * (s.p || 1);
    src.frequency.setTargetAtTime(pf, Math.max(t, st - 0.01), 0.025);
    if (d > 0.35) src.frequency.setTargetAtTime(pf * (o.fall || 0.88), st + d * 0.45, d * 0.3);
    last = Math.max(last, st + d);
  }
  const vib = C.createOscillator(); vib.frequency.value = rr(4.5, 6.5);
  const vg = g(f0 * 0.014); vib.connect(vg); vg.connect(src.frequency);
  vib.start(t); vib.stop(last + 0.3); src.start(t); src.stop(last + 0.3);
  free(amp, last + 0.3);
  return last + 0.3;
}
function consonant(t, dest, c, peak) {
  if (/^(f|th|h)/.test(c)) burst(t - 0.07, dest, { type: 'highpass', f: 1800, q: 0.5, a: 0.03, d: 0.06, gain: peak * 0.35, kind: 'pink' });
  if (/^(s|sh)/.test(c)) burst(t - 0.09, dest, { type: 'bandpass', f: c === 'sh' ? 3000 : 5200, q: 1.2, a: 0.03, d: 0.07, gain: peak * 0.5 });
  if (/t$|^t|k|p|b|d/.test(c)) burst(t - 0.012, dest, { type: 'bandpass', f: 2600, q: 0.8, a: 0.001, d: 0.025, gain: peak * 0.45 });
}

/* ================================================================== SFX BANK */
const SFX = {};
const ALIAS = {};
/* gain is in dB (calibrated so the loudest sounds peak near -10 dBFS on a unity bus; clicks sit lower) */
function def(name, group, desc, n, gainDb, verb, fn, aliases) {
  SFX[name] = { name, group, desc, n, gain: dB(gainDb), verb, fn, last: -1, lastT: -9 };
  ALIAS[norm(name)] = name;
  (aliases || []).forEach(a => { ALIAS[norm(a)] = name; });
}
function sub(name, t, out, o, v) {        // play another sfx's recipe into this voice, at its own calibrated level
  const d = SFX[name]; const s = g(d.gain); s.connect(out);
  const vv = v == null ? (rnd() * d.n) | 0 : v % d.n;
  return d.fn(t, s, vv, o);
}

/* ---- desk & paper ---- */
def('stamp', 'Desk & paper', 'Rubber stamp onto paper on a walnut desk', 5, -8.8, 0.12, (t, out, v, o) => {
  const P = [[118, 950, 212], [104, 820, 188], [132, 1100, 240], [96, 760, 176], [124, 1010, 226]][v];
  const k = o.k;
  burst(t, out, { type: 'bandpass', f: 2400 * k, q: 2, a: 0.001, d: 0.02, gain: 0.04 });            // handle knock
  const ti = t + 0.006;
  thump(ti, out, P[0] * 1.7 * k, P[0] * 0.55 * k, 0.17, 0.6);                                        // desk body
  burst(ti, out, { type: 'bandpass', f: P[1] * k, q: 0.9, a: 0.001, d: 0.07, gain: 0.32, kind: 'pink' }); // paper slap
  modal(ti, out, P[2] * k, [[1, 0.2, 0.13], [2.31, 0.07, 0.07], [3.93, 0.03, 0.04]], { gain: 1 });  // wood ring
  burst(t + 0.12, out, { type: 'bandpass', f: 1500 * k, q: 1.4, a: 0.02, d: 0.06, gain: 0.035, kind: 'pink' }); // lift-off
  return t + 0.3;
});
def('brass-click', 'Desk & paper', 'A small brass button: press and release (opts.press = press only)', 5, -7, 0.05, (t, out, v, o) => {
  const k = o.k, f = [3100, 3400, 2900, 3650, 3250][v] * k;
  const one = (tt, up, amt) => {
    const ff = f * (up ? 1.13 : 1);
    burst(tt, out, { type: 'highpass', f: 2600, q: 0.7, a: 0.0005, d: 0.012, gain: 0.12 * amt });
    modal(tt, out, ff, [[1, 0.12, 0.05], [1.53, 0.06, 0.035], [2.41, 0.03, 0.02]], { gain: amt });
    tone(tt, out, 210 * k, { fEnd: 120, fTime: 0.02, a: 0.001, d: 0.035, gain: 0.22 * amt });
  };
  if (o.up) { one(t, true, 0.7); return t + 0.1; }
  one(t, false, 1);
  if (!o.press) one(t + rr(0.07, 0.09), true, 0.55);
  return t + 0.2;
}, ['button', 'click', 'brass']);
def('tick', 'Desk & paper', 'Feather-light brass tick for hover and focus', 3, -13, 0, (t, out, v, o) => {
  const f = [3600, 3900, 3300][v] * o.k;
  modal(t, out, f, [[1, 0.2, 0.03], [1.6, 0.08, 0.02]], { gain: 1 });
  burst(t, out, { type: 'highpass', f: 4000, a: 0.0005, d: 0.006, gain: 0.06 });
  return t + 0.06;
}, ['hover', 'focus']);
def('plaque', 'Desk & paper', 'A heavy brass plaque or lever clunking home', 5, -9, 0.15, (t, out, v, o) => {
  const k = o.k, f = [430, 480, 520, 390, 560][v] * k;
  thump(t, out, 170 * k, 85 * k, 0.16, 0.5);
  burst(t, out, { type: 'bandpass', f: 1300 * k, q: 1.3, a: 0.001, d: 0.04, gain: 0.18 });
  modal(t, out, f, [[1, 0.16, 0.34], [1.59, 0.1, 0.24], [2.14, 0.07, 0.18], [2.65, 0.05, 0.12], [3.6, 0.03, 0.08]], { gain: 1, detune: 4 });
  return t + 0.5;
}, ['lever', 'clunk']);
def('paper-rustle', 'Desk & paper', 'A handful of paper crinkles', 5, 7, 0.06, (t, out, v, o) => {
  const n = [5, 4, 6, 3, 5][v], spread = [0.26, 0.2, 0.32, 0.16, 0.24][v];
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 2000 * o.k, q: 0.6, a: 0.06, d: spread, gain: 0.05 });
  for (let i = 0; i < n; i++) {
    const tt = t + (i / n) * spread + rr(0, 0.03);
    burst(tt, out, { type: 'bandpass', f: rr(2200, 5200) * o.k, q: rr(0.8, 2), a: 0.001, d: rr(0.015, 0.05), gain: rr(0.08, 0.2) });
  }
  return t + spread + 0.12;
}, ['rustle', 'paper']);
def('page-turn', 'Desk & paper', 'A page or card flipped over', 4, -1.5, 0.08, (t, out, v, o) => {
  const k = o.k, dur = [0.26, 0.22, 0.32, 0.2][v] * (o.duration || 1);
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 700 * k, fEnd: 2600 * k, fTime: dur, q: 0.9, a: dur * 0.6, hold: 0, d: dur * 0.6, gain: 0.22 });
  burst(t + dur * 0.15, out, { type: 'bandpass', f: 4200 * k, q: 1.5, a: 0.002, d: 0.02, gain: 0.06 });
  // the flap down
  burst(t + dur * 0.82, out, { kind: 'pink', type: 'lowpass', f: 1200 * k, q: 0.7, a: 0.002, d: 0.05, gain: 0.22 });
  thump(t + dur * 0.82, out, 260 * k, 150 * k, 0.05, 0.12);
  return t + dur + 0.15;
}, ['page', 'flip', 'card-flip']);
def('paper-slide', 'Desk & paper', 'A document sliding across the desk into view', 3, 4, 0.06, (t, out, v, o) => {
  const k = o.k, dur = [0.34, 0.28, 0.42][v] * (o.duration || 1);
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 1500 * k, fEnd: 900 * k, fTime: dur, q: 0.7, a: dur * 0.25, hold: dur * 0.35, d: dur * 0.4, gain: 0.24 });
  burst(t + dur * 0.85, out, { kind: 'pink', type: 'lowpass', f: 900, a: 0.003, d: 0.04, gain: 0.1 });
  return t + dur + 0.1;
}, ['slide', 'document']);
def('deny', 'Desk & paper', 'Two soft wooden knocks: not allowed', 3, -10, 0.06, (t, out, v, o) => {
  const f = [330, 300, 360][v] * o.k;
  for (let i = 0; i < 2; i++) {
    const tt = t + i * 0.11, a = i ? 0.75 : 1;
    modal(tt, out, f * (i ? 0.94 : 1), [[1, 0.35, 0.07], [2.6, 0.12, 0.04]], { gain: a });
    burst(tt, out, { type: 'bandpass', f: 900, q: 2, a: 0.001, d: 0.03, gain: 0.12 * a });
  }
  return t + 0.3;
}, ['error', 'invalid', 'knock']);

/* ---- money ---- */
def('banknote-count', 'Money', 'A clerk flicking through a stack of notes (opts.count)', 4, 4.5, 0.05, (t, out, v, o) => {
  const n = clamp(o.count || [6, 5, 8, 4][v], 1, 20), dt = [0.066, 0.075, 0.058, 0.085][v];
  const crisp = [4200, 3600, 4600, 3200][v] * o.k;
  for (let i = 0; i < n; i++) {
    const tt = t + i * dt + rr(-0.006, 0.006), a = rr(0.8, 1);
    burst(tt, out, { type: 'highpass', f: crisp, q: 0.7, a: 0.002, d: 0.018, gain: 0.14 * a });
    burst(tt + 0.006, out, { type: 'bandpass', f: 1300 * o.k, q: 1.6, a: 0.001, d: 0.03, gain: 0.12 * a });
  }
  burst(t + n * dt, out, { kind: 'pink', type: 'bandpass', f: 900, q: 0.9, a: 0.002, d: 0.05, gain: 0.12 });
  return t + n * dt + 0.12;
}, ['count', 'notes', 'banknotes']);
const COIN = [[1, 0.5, 0.42], [1.41, 0.32, 0.3], [2.06, 0.22, 0.22], [2.64, 0.12, 0.16], [3.34, 0.07, 0.1]];
def('coin', 'Money', 'A coin dropped on the counter (opts.count for a few)', 5, -11, 0.1, (t, out, v, o) => {
  const n = clamp(o.count || 1, 1, 8); let end = t;
  for (let c = 0; c < n; c++) {
    const t0 = t + c * rr(0.07, 0.13), f = [2500, 2850, 3200, 2300, 3500][(v + c) % 5] * o.k * rr(0.98, 1.02);
    end = Math.max(end, modal(t0, out, f, COIN, { gain: 0.6, detune: 6 }));
    burst(t0, out, { type: 'highpass', f: 5000, a: 0.0005, d: 0.006, gain: 0.06 });
    const t1 = t0 + rr(0.06, 0.09);   // bounce
    modal(t1, out, f * 1.003, COIN.map(m => [m[0], m[1], m[2] * 0.5]), { gain: 0.28 });
    modal(t1 + rr(0.04, 0.06), out, f, COIN.map(m => [m[0], m[1], m[2] * 0.3]), { gain: 0.12 });
    tone(t0, out, 240, { a: 0.001, d: 0.03, gain: 0.1 });   // counter wood
  }
  return end + 0.1;
}, ['coins', 'clink']);
const BELL_SMALL = [[1, 0.5, 1.3], [2.01, 0.13, 0.8], [2.76, 0.16, 0.6], [5.4, 0.05, 0.25], [8.93, 0.02, 0.12]];
def('till-bell', 'Money', 'The cash register: key, drawer and bell', 4, -5.5, 0.15, (t, out, v, o) => {
  const k = o.k, f = [2050, 1900, 2200, 1800][v] * k;
  for (let i = 0; i < 3; i++) burst(t + i * 0.018, out, { type: 'bandpass', f: 3000, q: 3, a: 0.0005, d: 0.01, gain: 0.08 });
  thump(t + 0.05, out, 180, 110, 0.06, 0.14);
  burst(t + 0.08, out, { kind: 'brown', type: 'bandpass', f: 320, q: 0.8, a: 0.03, hold: 0.12, d: 0.12, gain: 0.3 });   // drawer roll
  const bf = filt('lowpass', 6000, 0.5); bf.connect(out);
  modal(t + 0.07, bf, f, BELL_SMALL, { gain: 0.55, detune: 3 });
  thump(t + 0.3, out, 140, 80, 0.08, 0.2);   // drawer stop
  return t + 1.5;
}, ['till', 'register', 'ka-ching']);
def('cash-in', 'Money', 'Cash in: paper rustle and the till bell', 3, 0, 0.1, (t, out, v, o) => {
  sub('paper-rustle', t, out, o, v);
  return sub('till-bell', t + 0.12, out, o, v);
}, ['income']);
def('cash-out', 'Money', 'Cash out: a counting flutter of notes', 3, 1, 0.06, (t, out, v, o) => sub('banknote-count', t, out, Object.assign({}, o, { count: o.count || 5 }), v), ['expense', 'pay']);

/* ---- typewriter ---- */
def('type-key', 'Typewriter', 'One typewriter keystroke (opts.space for the space bar)', 5, -9, 0.04, (t, out, v, o) => {
  const k = o.k;
  if (o.space) {
    burst(t, out, { type: 'bandpass', f: 1100 * k, q: 1.2, a: 0.001, d: 0.03, gain: 0.25 });
    thump(t, out, 220 * k, 130, 0.05, 0.22);
    return t + 0.1;
  }
  const P = [[3800, 340, 1400], [3500, 310, 1300], [4100, 370, 1550], [3300, 290, 1200], [3950, 355, 1480]][v];
  burst(t, out, { type: 'bandpass', f: P[0] * k, q: 1.5, a: 0.0005, d: 0.012, gain: 0.2 });       // key top
  const ts = t + rr(0.018, 0.026);
  thump(ts, out, P[1] * k, 170, 0.045, 0.32);                                                     // type bar on platen
  burst(ts, out, { type: 'bandpass', f: P[2] * k, q: 2.4, a: 0.0005, d: 0.03, gain: 0.26 });
  burst(ts + 0.022, out, { type: 'highpass', f: 5000, a: 0.0005, d: 0.008, gain: 0.05 });         // escapement
  return t + 0.12;
}, ['type', 'key', 'typewriter']);
def('type-return', 'Typewriter', 'Carriage return: ratchet, slide and thunk', 3, -10, 0.08, (t, out, v, o) => {
  const k = o.k, dur = [0.36, 0.3, 0.44][v];
  burst(t, out, { type: 'bandpass', f: 1800 * k, q: 2, a: 0.001, d: 0.03, gain: 0.25 });   // lever
  const n = 12;
  for (let i = 0; i < n; i++) {   // line-space ratchet then carriage teeth, fast in the middle
    const x = i / (n - 1), tt = t + 0.04 + dur * (x - 0.15 * Math.sin(Math.PI * x));
    burst(tt, out, { type: 'bandpass', f: 2700 * k, q: 3, a: 0.0005, d: 0.008, gain: 0.07 });
  }
  burst(t + 0.04, out, { kind: 'pink', type: 'bandpass', f: 900 * k, q: 0.7, a: dur * 0.3, hold: dur * 0.4, d: dur * 0.3, gain: 0.08 });
  const te = t + 0.05 + dur;
  thump(te, out, 170 * k, 90, 0.1, 0.45);
  modal(te, out, 640 * k, [[1, 0.12, 0.12], [2.3, 0.06, 0.06]], { gain: 1 });
  burst(te, out, { type: 'bandpass', f: 1200, q: 1.2, a: 0.001, d: 0.04, gain: 0.2 });
  return te + 0.25;
}, ['carriage', 'return']);
def('type-bell', 'Typewriter', 'The little end-of-line bell', 4, -11, 0.12, (t, out, v, o) => {
  const f = [2650, 2800, 2950, 3100][v] * o.k;
  burst(t, out, { type: 'bandpass', f: 3000, q: 3, a: 0.0005, d: 0.008, gain: 0.05 });
  return modal(t + 0.004, out, f, [[1, 0.5, 0.9], [2.12, 0.12, 0.5], [3.0, 0.08, 0.35], [4.5, 0.04, 0.2]], { gain: 0.6, detune: 2 });
}, ['ding', 'margin-bell']);

/* ---- board ---- */
function diceHit(t, out, a, k) {
  burst(t, out, { type: 'bandpass', f: rr(1100, 1700) * k, q: 2, a: 0.0005, d: 0.03, gain: 0.3 * a });
  thump(t, out, rr(380, 460) * k, 240, 0.03, 0.22 * a);
  burst(t, out, { type: 'highpass', f: 3500, a: 0.0005, d: 0.005, gain: 0.06 * a });
}
def('dice-rattle', 'Board', 'Two ivory dice shaken in a leather cup (opts.duration)', 4, 4.5, 0.06, (t, out, v, o) => {
  const dur = clamp(o.duration || [0.6, 0.5, 0.75, 0.9][v], 0.2, 3), rate = [7, 6, 7.5, 6.5][v];
  const strokes = Math.max(2, Math.round(dur * rate));
  for (let s = 0; s < strokes; s++) {
    const ts = t + (s / strokes) * dur;
    thump(ts, out, 220 * o.k, 160, 0.05, 0.08);   // cup body
    const hits = 3 + ((rnd() * 4) | 0);
    for (let h = 0; h < hits; h++) {
      const th = ts + rr(0, 0.6 / rate);
      burst(th, out, { type: 'bandpass', f: rr(1800, 3600) * o.k, q: rr(2, 4), a: 0.0005, d: rr(0.012, 0.03), gain: rr(0.06, 0.18) });
    }
  }
  return t + dur + 0.1;
}, ['shake', 'cup']);
def('dice-bounce', 'Board', 'The dice tumbling out across the felt', 4, -1, 0.08, (t, out, v, o) => {
  let end = t;
  for (let d = 0; d < 2; d++) {
    let tt = t + d * rr(0.025, 0.07), dt = rr(0.12, 0.16) * [1, 0.9, 1.1, 0.95][v], a = 1;
    const bounces = 4 + ((rnd() * 2) | 0);
    for (let b = 0; b < bounces; b++) { diceHit(tt, out, a, o.k * (d ? 1.07 : 1)); tt += dt; dt *= 0.62; a *= 0.55; }
    for (let r = 0; r < 4; r++) { tt += rr(0.02, 0.04); burst(tt, out, { type: 'bandpass', f: 2400, q: 3, a: 0.0005, d: 0.01, gain: 0.03 * a }); }
    end = Math.max(end, tt);
  }
  return end + 0.1;
}, ['roll', 'tumble']);
def('dice', 'Board', 'The whole throw: rattle, then the tumble', 4, 1, 0.07, (t, out, v, o) => {
  const dur = o.duration || 0.6;
  sub('dice-rattle', t, out, Object.assign({}, o, { duration: dur }), v);
  return sub('dice-bounce', t + dur + 0.05, out, o, v);
}, ['throw']);
const HOP_STEPS = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
def('token-hop', 'Board', 'A pewter token hopping one square (opts.step rises along a scale)', 5, -9, 0.06, (t, out, v, o) => {
  const k = o.k * (o.step != null ? Math.pow(2, HOP_STEPS[(o.step | 0) % HOP_STEPS.length] / 24) : 1);
  const f = [620, 560, 690, 520, 740][v] * k;
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 900 * k, fEnd: 2000 * k, fTime: 0.06, q: 1, a: 0.03, d: 0.04, gain: 0.04 });
  const tl = t + 0.075;
  thump(tl, out, f, f * 0.72, 0.05, 0.4);
  burst(tl, out, { type: 'bandpass', f: 1700 * k, q: 2, a: 0.0005, d: 0.02, gain: 0.14 });
  modal(tl, out, f * 3.1, [[1, 0.06, 0.08], [1.5, 0.03, 0.05]], { gain: 1 });
  return tl + 0.15;
}, ['hop', 'token', 'move']);

/* ---- civic machinery ---- */
def('gavel', 'Civic', 'The chairman\'s gavel on the block (opts.count)', 4, -9.3, 0.28, (t, out, v, o) => {
  const n = clamp(o.count || 1, 1, 5), f = [420, 380, 470, 520][v] * o.k;
  for (let i = 0; i < n; i++) {
    const tt = t + i * 0.3, a = i ? 0.8 : 1;
    burst(tt, out, { type: 'bandpass', f: f * 2, q: 3.5, a: 0.0005, d: 0.06, gain: 0.35 * a });
    modal(tt, out, f, [[1, 0.4, 0.1], [2.72, 0.15, 0.06], [4.2, 0.07, 0.04]], { gain: a });
    thump(tt, out, 150 * o.k, 70, 0.13, 0.5 * a);
  }
  return t + n * 0.3 + 0.3;
});
def('printing-press', 'Civic', 'The Gazette press spinning up and running (opts.duration)', 3, -7.5, 0.12, (t, out, v, o) => {
  const dur = clamp(o.duration || 3.2, 1, 10), rate0 = 1.3, rate1 = [2.5, 2.2, 2.8][v];
  // motor
  const m = C.createOscillator(); m.type = 'sawtooth'; m.frequency.setValueAtTime(28, t); m.frequency.linearRampToValueAtTime(46, t + 1.1);
  const ml = filt('lowpass', 240, 1), mg = g(0); m.connect(ml); ml.connect(mg); mg.connect(out);
  envHold(mg.gain, t, 0.6, 0.06, dur - 0.9, 0.8); m.start(t); m.stop(t + dur + 0.4);
  let tt = t + 0.15, i = 0;
  while (tt < t + dur - 0.2) {
    const x = clamp((tt - t) / 1.2, 0, 1), rate = rate0 + (rate1 - rate0) * x, per = 1 / rate;
    thump(tt, out, 72, 40, 0.14, 0.45);
    burst(tt, out, { kind: 'brown', type: 'bandpass', f: 380, q: 1, a: 0.002, d: 0.08, gain: 0.5 });
    modal(tt + per * 0.48, out, [900, 820, 980][v], [[1, 0.14, 0.06], [2.3, 0.08, 0.04], [3.7, 0.04, 0.03]], { gain: 1 });
    burst(tt + per * 0.48, out, { type: 'highpass', f: 3200, a: 0.0005, d: 0.014, gain: 0.06 });
    burst(tt + per * 0.7, out, { kind: 'pink', type: 'bandpass', f: 2400, q: 0.9, a: 0.03, d: 0.1, gain: 0.07 });   // sheet
    tt += per; i++;
  }
  return t + dur + 0.5;
}, ['press', 'gazette-press']);
def('tube', 'Civic', 'Pneumatic tube: a canister whooshes in and lands', 4, -9.7, 0.1, (t, out, v, o) => {
  const k = o.k, dur = [0.7, 0.6, 0.85, 0.75][v];
  const p = panNode(-0.6);
  const head = g(1);
  if (p) { head.connect(p); p.connect(out); p.pan.setValueAtTime(-0.6, t); p.pan.linearRampToValueAtTime(0.25, t + dur); }
  else head.connect(out);
  burst(t, head, { kind: 'pink', type: 'bandpass', f: 280 * k, fEnd: 1700 * k, fTime: dur * 0.75, q: 1.3, a: dur * 0.7, hold: 0.02, d: dur * 0.35, gain: 0.32 });
  burst(t + dur * 0.3, head, { type: 'bandpass', f: 3500 * k, q: 2, a: dur * 0.4, d: dur * 0.3, gain: 0.04 });
  const tl = t + dur;
  thump(tl, out, 190 * k, 80, 0.11, 0.5);
  modal(tl, out, 680 * k, [[1, 0.2, 0.2], [1.7, 0.1, 0.12], [2.6, 0.06, 0.08]], { gain: 1, detune: 5 });
  burst(tl, out, { type: 'bandpass', f: 2000, q: 1.5, a: 0.0005, d: 0.02, gain: 0.15 });
  burst(tl + 0.06, out, { type: 'highpass', f: 2500, a: 0.04, d: 0.25, gain: 0.03 });   // hiss of the release valve
  free(head, tl + 0.5);
  return tl + 0.4;
}, ['pneumatic', 'memo']);
def('telephone', 'Civic', 'Candlestick telephone bell (opts.rings)', 3, -10.5, 0.12, (t, out, v, o) => {
  const pat = [[[0, 0.4], [0.6, 0.4], 3], [[0, 1.0], 4.5], [[0, 0.35], [0.55, 0.35], 2.8]][v];
  const segs = pat.slice(0, -1), period = pat[pat.length - 1], rings = clamp(o.rings || 2, 1, 6);
  const f = [1180, 1020, 1350][v] * o.k;
  const lp = filt('lowpass', 4800, 0.5); lp.connect(out);
  const A = [], B = [];
  for (let r = 0; r < rings; r++) for (const [s, len] of segs) {
    const t0 = t + r * period + s;
    for (let x = 0, n = 0; x < len; x += 1 / 19, n++) (n % 2 ? B : A).push([t0 + x, 0.6 + 0.4 * Math.sin(Math.PI * Math.min(1, x / len))]);
  }
  const modes = [[1, 0.3, 0.22], [2.76, 0.1, 0.1], [5.4, 0.035, 0.05]];
  struckBell(lp, f, modes, A, { gain: 0.5, tail: 2 });
  return struckBell(lp, f * 1.065, modes, B, { gain: 0.5, tail: 2 });
}, ['phone', 'ring']);
def('ticker', 'Civic', 'Stock ticker chattering out tape (opts.duration)', 3, -1, 0.06, (t, out, v, o) => {
  const dur = clamp(o.duration || 1.6, 0.3, 8);
  const m = C.createOscillator(); m.type = 'square'; m.frequency.value = [118, 124, 112][v];
  const ml = filt('lowpass', 380, 0.7), mg = g(0); m.connect(ml); ml.connect(mg); mg.connect(out);
  envHold(mg.gain, t, 0.08, 0.025, dur - 0.1, 0.1); m.start(t); m.stop(t + dur + 0.2);
  let tt = t + 0.03;
  while (tt < t + dur) {
    const group = 3 + ((rnd() * 7) | 0);
    for (let i = 0; i < group && tt < t + dur; i++) {
      burst(tt, out, { type: 'bandpass', f: rr(2800, 4200), q: 3, a: 0.0005, d: 0.008, gain: rr(0.1, 0.18) });
      burst(tt + 0.003, out, { type: 'bandpass', f: 900, q: 2, a: 0.0005, d: 0.01, gain: 0.05 });
      tt += rr(0.038, 0.055);
    }
    burst(tt, out, { type: 'bandpass', f: 1600, q: 2, a: 0.0005, d: 0.025, gain: 0.2 });   // print strike
    thump(tt, out, 320, 200, 0.03, 0.12);
    tt += rr(0.07, 0.16);
  }
  return t + dur + 0.2;
}, ['tape', 'stock-ticker']);
def('alarm-bell', 'Civic', 'Margin call: an electric bell in the in-tray (opts.duration)', 3, -2.3, 0.15, (t, out, v, o) => {
  const dur = clamp(o.duration || [1.5, 1.2, 1.8][v], 0.3, 6), f = [820, 900, 760][v] * o.k, rate = [21, 24, 18][v];
  const lp = filt('lowpass', 4500, 0.5); lp.connect(out);
  const modes = [[1, 0.25, 0.38], [2.32, 0.1, 0.22], [4.25, 0.04, 0.12], [6.8, 0.015, 0.06]];
  const strikes = [];
  for (let x = 0; x < dur; x += 1 / rate) strikes.push([t + x, Math.min(1, x / 0.08 + 0.3) * (0.85 + 0.15 * rnd())]);
  return struckBell(lp, f, modes, strikes, { gain: 0.45, tail: 3 });
}, ['alarm', 'margin-call', 'bell']);

/* ---- crowds & fire ---- */
const VLIST = ['a', 'e', 'i', 'o', 'u', '@', 'E', 'A', 'ai', 'au', 'ei'];
function babble(t, dest, o) {   // one stranger's utterance
  const n = o.syl || (3 + ((rnd() * 5) | 0)), syl = []; let x = 0;
  for (let i = 0; i < n; i++) {
    const d = rr(0.09, 0.2) * (o.slow || 1);
    syl.push({ t: x, d, v: pick(VLIST), c: rnd() < 0.3 ? pick(['s', 't', 'n', 'f', 'k', 'm', 'l']) : '', s: rr(0.7, 1.1), p: rr(0.9, 1.15) });
    x += d + (rnd() < 0.15 ? rr(0.05, 0.15) : 0.01);
  }
  const fem = rnd() < 0.45;
  return utter(t, dest, { f0: fem ? rr(185, 245) : rr(95, 145), fscale: fem ? 1.14 : 1, gain: o.gain || 0.3, syl, fall: 0.9 });
}
def('crowd-murmur', 'Crowds & fire', 'A roomful of townsfolk murmuring (opts.duration)', 3, -2, 0.35, (t, out, v, o) => {
  const dur = clamp(o.duration || [3, 2.2, 4][v], 1, 12);
  const lp = filt('lowpass', 2600, 0.5), hp = filt('highpass', 140, 0.6); lp.connect(hp); hp.connect(out);
  burst(t, lp, { kind: 'pink', type: 'bandpass', f: 650, q: 0.7, a: dur * 0.3, hold: dur * 0.4, d: dur * 0.3, gain: 0.08 });
  burst(t, lp, { kind: 'pink', type: 'bandpass', f: 1800, q: 1.2, a: dur * 0.3, hold: dur * 0.4, d: dur * 0.3, gain: 0.03 });
  const voices = Math.round(dur * [4, 5, 3.5][v]);
  for (let i = 0; i < voices; i++) {
    const tt = t + rr(0, dur - 0.6), p = panNode(rr(-0.8, 0.8)), vg = g(rr(0.5, 1));
    if (p) { vg.connect(p); p.connect(lp); } else vg.connect(lp);
    free(babble(tt, vg, { gain: 0.25 }), tt + 2);
  }
  return t + dur + 0.4;
}, ['murmur', 'crowd']);
function crackleBuffer(secs, density) {
  return renderBuf(secs, (d, sr, n) => {
    const count = density * secs;
    for (let k = 0; k < count; k++) {           // tiny crackles
      const pos = (rnd() * n) | 0, dec = rr(0.0004, 0.003) * sr, amp = Math.pow(rnd(), 2.5) * 0.9, len = Math.min(n - pos, dec * 6);
      for (let i = 0; i < len; i++) d[pos + i] += amp * (rnd() * 2 - 1) * Math.exp(-i / dec);
    }
    const pops = secs * 1.6;
    for (let k = 0; k < pops; k++) {            // resin pops
      const pos = (rnd() * n) | 0, f = rr(350, 900), dec = rr(0.006, 0.02) * sr, amp = rr(0.25, 0.6), len = Math.min(n - pos, dec * 6);
      for (let i = 0; i < len; i++) d[pos + i] += amp * (Math.sin(2 * Math.PI * f * i / sr) * 0.7 + (rnd() * 2 - 1) * 0.3) * Math.exp(-i / dec);
    }
  });
}
def('fire-crackle', 'Crowds & fire', 'A building fire: roar, hiss and crackle (opts.duration)', 3, -5.3, 0.2, (t, out, v, o) => {
  const dur = clamp(o.duration || 3, 0.8, 12);
  burst(t, out, { kind: 'brown', type: 'lowpass', f: 380, q: 0.6, a: 0.5, hold: dur - 1.1, d: 0.6, gain: 0.35 });
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 1600, q: 0.5, a: 0.6, hold: dur - 1.2, d: 0.6, gain: 0.05 });
  const s = bufSrc(crackleBuffer(dur, [26, 18, 34][v]), false);
  const hp = filt('highpass', [900, 1200, 700][v], 0.6), lp = filt('lowpass', 6500, 0.5), sg = g(0);
  s.connect(hp); hp.connect(lp); lp.connect(sg); sg.connect(out);
  envHold(sg.gain, t, 0.3, 0.45, dur - 0.7, 0.4); s.start(t); s.stop(t + dur + 0.1);
  return t + dur + 0.2;
}, ['fire', 'crackle', 'arson']);
const CHANTS = [
  { bpm: 104, beats: 4, stomp: [0, 1, 2], syl: [[0, 0.8, 'E', 'f', 1], [1, 0.45, 'ei', 'w', 0.85], [1.5, 0.45, 'i', 'j', 0.7], [2, 1.5, 'au', 'n', 1.12]] },   // "Fair wa-ges NOW!"
  { bpm: 96, beats: 4, stomp: [0, 1, 2], syl: [[0, 0.8, 'o', 'n', 1], [1, 0.8, 'E', 'r', 0.95], [2, 1.4, 'ai', 'r', 1.15]] },                                   // "No rent rise!"
  { bpm: 112, beats: 4, stomp: [0, 1, 2, 3], syl: [[0, 0.7, 'ai', 'st', 1], [1, 0.7, 'ai', 'st', 1], [2, 1.2, 'ai', 'st', 1.15]] }                            // "Strike! Strike! Strike!"
];
def('picket-chant', 'Crowds & fire', 'Tenants on the picket line chanting, with stamping feet (opts.count repeats)', 3, -5.7, 0.3, (t, out, v, o) => {
  const ch = CHANTS[v], beat = 60 / ch.bpm, reps = clamp(o.count || 2, 1, 6);
  const bus = g(1), lp = filt('lowpass', 3000, 0.5), hp = filt('highpass', 110, 0.6);
  bus.connect(lp); lp.connect(hp); hp.connect(out);
  const voices = 9; let end = t;
  for (let n = 0; n < voices; n++) {
    const fem = n % 3 === 0, syl = [];
    for (let r = 0; r < reps; r++) for (const [b, l, vv, c, s] of ch.syl) {
      syl.push({ t: (r * ch.beats + b) * beat + rr(-0.03, 0.04), d: l * beat, v: vv, c, s, p: 1 });
    }
    const p = panNode(rr(-0.7, 0.7)), vg = g(rr(0.6, 1));
    if (p) { vg.connect(p); p.connect(bus); } else vg.connect(bus);
    end = Math.max(end, utter(t, vg, { f0: (fem ? rr(210, 250) : rr(135, 175)), fscale: fem ? 1.12 : rr(0.96, 1.04), gain: 0.3, syl, fall: 0.82 }));
  }
  for (let r = 0; r < reps; r++) for (const b of ch.stomp) {
    const tt = t + (r * ch.beats + b) * beat;
    thump(tt, bus, 95, 50, 0.12, 0.28);
    for (let c = 0; c < 4; c++) burst(tt + rr(0, 0.025), bus, { type: 'bandpass', f: rr(1100, 1600), q: 1.2, a: 0.001, d: 0.04, gain: 0.08 });
  }
  free(bus, end + 0.5);
  return end + 0.3;
}, ['picket', 'chant', 'strike']);

/* ---- stings & build ---- */
def('thud', 'Stings', 'A big rent hit: the invoice slams down', 3, -8.3, 0.12, (t, out, v, o) => {
  const k = o.k * [1, 0.9, 1.1][v];
  thump(t, out, 84 * k, 36 * k, 0.45, 0.7);
  burst(t, out, { kind: 'brown', type: 'lowpass', f: 220, q: 0.7, a: 0.003, d: 0.3, gain: 0.6 });
  burst(t, out, { kind: 'pink', type: 'bandpass', f: 700 * k, q: 0.8, a: 0.001, d: 0.1, gain: 0.25 });
  if (o.duck !== false) duckNow(-5, 0.6);
  return t + 0.6;
}, ['slam', 'rent-hit']);
def('sting-low', 'Stings', 'A low muted-brass sting for a painful bill', 3, -6.4, 0.35, (t, out, v, o) => {
  const chords = [[46, 53, 58, 61], [45, 52, 57, 60], [43, 50, 55, 58]][v];
  chords.forEach((m, i) => brassNote(t + i * 0.012, out, m, 0.75, 0.75, { fall: true }));
  if (o.duck !== false) duckNow(-5, 1.1);
  return t + 1.4;
}, ['sting', 'brass-sting']);
def('sting-minor', 'Stings', 'A minor-key sting for a downgrade', 3, -9.5, 0.35, (t, out, v, o) => {
  const sets = [[67, 63, [48, 55, 63]], [69, 65, [50, 57, 65]], [64, 60, [45, 52, 60]]][v];
  pianoNote(t, out, sets[0], 0.3, 0.6); pianoNote(t + 0.22, out, sets[1], 1.2, 0.6);
  sets[2].forEach(m => pianoNote(t + 0.22, out, m, 1.2, 0.45));
  brassNote(t + 0.22, out, sets[2][0] + 12, 1.0, 0.45, {});
  if (o.duck !== false) duckNow(-4, 1.2);
  return t + 2;
}, ['downgrade']);
def('sting-up', 'Stings', 'A bright brass lift for an upgrade or a win', 3, -7.3, 0.35, (t, out, v, o) => {
  const sets = [[60, 64, 67, 72], [62, 66, 69, 74], [65, 69, 72, 77]][v];
  sets.forEach((m, i) => brassNote(t + i * 0.09, out, m, 0.9 - i * 0.12, 0.6, {}));
  if (o.duck !== false) duckNow(-4, 1);
  return t + 1.4;
}, ['upgrade', 'win', 'fanfare']);
def('chime', 'Stings', 'A soft celesta reveal (the new building pops up)', 4, -11.4, 0.3, (t, out, v, o) => {
  const sets = [[84, 88, 91], [86, 89, 93], [79, 84, 88], [88, 91, 96]][v];
  let end = t;
  sets.forEach((m, i) => { end = modal(t + i * 0.07, out, mtof(m) * o.k, [[1, 0.4, 1.1], [4, 0.05, 0.3], [10.1, 0.01, 0.08]], { gain: 0.6 }); });
  return end;
}, ['reveal', 'celesta']);
def('hammer', 'Stings', 'Builders\' hammering on the scaffold (opts.count)', 3, -7.6, 0.15, (t, out, v, o) => {
  const n = clamp(o.count || 3, 1, 8), gap = [0.28, 0.24, 0.33][v];
  for (let i = 0; i < n; i++) {
    const tt = t + i * gap * rr(0.92, 1.08), a = rr(0.8, 1);
    modal(tt, out, rr(1700, 2000) * o.k, [[1, 0.16, 0.06], [1.48, 0.08, 0.04], [2.7, 0.04, 0.03]], { gain: a });
    burst(tt, out, { type: 'bandpass', f: 620 * o.k, q: 1.6, a: 0.0005, d: 0.05, gain: 0.3 * a });
    thump(tt, out, 160, 90, 0.07, 0.3 * a);
  }
  return t + n * gap + 0.2;
}, ['build', 'hammering']);

/* ---- dispatcher ---- */
function resolveSfx(name) { return SFX[name] || SFX[ALIAS[norm(name)]] || null; }
const warned = {};
function playSfx(name, o, when) {
  const d = resolveSfx(name);
  if (!d) { if (!warned[name]) { warned[name] = 1; console.warn('[PorthavenAudio] unknown sfx:', name); } return null; }
  o = Object.assign({}, o || {});
  const now = C.currentTime;
  if (!o.force && now - d.lastT < 0.018) return null;   // the same sound twice in one frame: drop
  d.lastT = now;
  const t = (when == null ? now + 0.004 : when) + Math.max(0, +o.delay || 0);
  let v;
  if (o.variant != null) v = (((o.variant | 0) % d.n) + d.n) % d.n;
  else { v = (rnd() * d.n) | 0; if (d.n > 1 && v === d.last) v = (v + 1) % d.n; }
  d.last = v;
  o.k = (o.pitch || 1) * jit(1, 0.022);
  const out = chainOut('sfx', d.gain * (o.volume == null ? 1 : clamp(+o.volume, 0, 2)), o.pan, o.reverb == null ? d.verb : o.reverb);
  const end = d.fn(t, out, v, o) || t + 2;
  free(out, end);
  return { variant: v, end, stop() { try { out.gain.setTargetAtTime(0, C.currentTime, 0.03); } catch (e) { /* closed */ } } };
}
function duckNow(db, hold) {
  if (!R || !R.duck) return;
  const t = C.currentTime;
  for (const k of ['music', 'ambience']) {
    const p = R.duck[k].gain; p.cancelScheduledValues(t); p.setTargetAtTime(dB(db), t, 0.03); p.setTargetAtTime(1, t + (hold || 0.6), 0.35);
  }
}

/* ================================================================ INSTRUMENTS */
function pianoNote(t, dest, m, dur, vel) {
  const f = mtof(m); vel = vel == null ? 0.5 : vel;
  const out = g(0), lp = filt('lowpass', Math.min(12000, f * (3 + vel * 9)), 0.4);
  lp.frequency.setTargetAtTime(Math.max(600, f * 2.2), t + 0.01, 0.3);
  lp.connect(out); out.connect(dest);
  const o1 = C.createOscillator(), o2 = C.createOscillator();
  o1.setPeriodicWave(R.waves.piano); o2.setPeriodicWave(R.waves.piano);
  o1.frequency.value = f; o2.frequency.value = f; o1.detune.value = -1.8; o2.detune.value = 2.2;
  o1.connect(lp); o2.connect(lp);
  const pk = vel * 0.16, rel = t + Math.max(dur, 0.15), tau = clamp(2.2 - (m - 48) * 0.035, 0.45, 2.8);
  out.gain.setValueAtTime(0.0001, t); out.gain.linearRampToValueAtTime(pk, t + 0.004);
  out.gain.setTargetAtTime(pk * 0.42, t + 0.004, 0.09);
  out.gain.setTargetAtTime(0.0001, t + 0.13, tau);
  out.gain.setTargetAtTime(0.0001, rel, 0.08);
  const end = rel + 0.5;
  o1.start(t); o2.start(t); o1.stop(end); o2.stop(end);
  burst(t, dest, { type: 'bandpass', f: Math.min(7000, f * 3), q: 0.9, a: 0.0008, d: 0.018, gain: vel * 0.02 });
  free(out, end);
  return end;
}
function reedNote(t, dest, m, dur, vel, o) {   // accordion: musette-tuned reeds through a bellows envelope
  const f = mtof(m); vel = vel == null ? 0.5 : vel; o = o || {};
  const out = g(0), lp = filt('lowpass', Math.min(3400, f * 5.5), 0.7), nas = filt('peaking', 1150, 1.1, 3.5);
  lp.connect(nas); nas.connect(out); out.connect(dest);
  const det = o.musette == null ? 9 : o.musette, end = envHold(out.gain, t, o.a || 0.032, vel * 0.075, Math.max(0.02, dur - 0.03), 0.12);
  for (const dt of [-det, det]) {
    const os = C.createOscillator(); os.setPeriodicWave(R.waves.reed); os.frequency.value = f; os.detune.value = dt;
    os.connect(lp); os.start(t); os.stop(end + 0.02);
  }
  free(out, end);
  return end;
}
function bassNote(t, dest, m, dur, vel) {     // upright bass, pizzicato
  const f = mtof(m); vel = vel == null ? 0.6 : vel;
  const out = g(0), lp = filt('lowpass', 1100, 0.8);
  lp.frequency.setTargetAtTime(420, t + 0.01, 0.12);
  lp.connect(out); out.connect(dest);
  const os = C.createOscillator(); os.setPeriodicWave(R.waves.bass); os.frequency.value = f;
  const sub2 = C.createOscillator(); sub2.frequency.value = f; const sg = g(0.5);
  os.connect(lp); sub2.connect(sg); sg.connect(out);
  out.gain.setValueAtTime(0.0001, t); out.gain.linearRampToValueAtTime(vel * 0.34, t + 0.007);
  out.gain.setTargetAtTime(0.0001, t + 0.01, 0.34);
  const rel = t + Math.min(Math.max(dur, 0.1), 1.6); out.gain.setTargetAtTime(0.0001, rel, 0.06);
  const end = rel + 0.4; os.start(t); sub2.start(t); os.stop(end); sub2.stop(end);
  burst(t, dest, { type: 'bandpass', f: 900, q: 1.5, a: 0.0005, d: 0.02, gain: vel * 0.04 });
  free(out, end);
  return end;
}
function brassNote(t, dest, m, dur, vel, o) {  // muted trumpet / trombone (cup mute)
  const f = mtof(m); vel = vel == null ? 0.5 : vel; o = o || {};
  const out = g(0), lp = filt('lowpass', f * 1.5, 0.9), mute = filt('peaking', 1350, 1.8, 7), hp = filt('highpass', 170, 0.7);
  lp.frequency.setValueAtTime(f * 1.5, t);
  lp.frequency.linearRampToValueAtTime(Math.min(f * 6, 3600), t + 0.05);
  lp.frequency.setTargetAtTime(Math.min(f * 3.6, 2600), t + 0.06, 0.12);
  lp.connect(mute); mute.connect(hp); hp.connect(out); out.connect(dest);
  const end = envHold(out.gain, t, 0.045, vel * 0.07, Math.max(0.03, dur - 0.04), 0.12);
  const oscs = [];
  for (const dt of [-4, 4]) {
    const os = C.createOscillator(); os.type = 'sawtooth'; os.frequency.setValueAtTime(f, t); os.detune.value = dt;
    if (o.fall) { os.frequency.setValueAtTime(f, t + dur * 0.55); os.frequency.exponentialRampToValueAtTime(f * 0.84, t + dur + 0.15); }
    os.connect(lp); os.start(t); os.stop(end + 0.02); oscs.push(os);
  }
  if (dur > 0.55) {   // delayed vibrato
    const vib = C.createOscillator(); vib.frequency.value = 5.3; const vg = g(0);
    vg.gain.setValueAtTime(0, t); vg.gain.linearRampToValueAtTime(0, t + 0.25); vg.gain.linearRampToValueAtTime(9, t + 0.7);
    vib.connect(vg); oscs.forEach(os => vg.connect(os.detune)); vib.start(t); vib.stop(end);
  }
  free(out, end);
  return end;
}
function stringNote(t, dest, m, dur, vel, vib) {   // a small string section pad
  const f = mtof(m); vel = vel == null ? 0.5 : vel;
  const out = g(0), lp = filt('lowpass', Math.min(2800, f * 7), 0.5), hp = filt('highpass', 150, 0.6);
  lp.connect(hp); hp.connect(out); out.connect(dest);
  const end = envHold(out.gain, t, 0.28, vel * 0.045, Math.max(0.05, dur - 0.2), 0.45);
  for (const dt of [-7, 6]) {
    const os = C.createOscillator(); os.type = 'sawtooth'; os.frequency.value = f; os.detune.value = dt;
    os.connect(lp); os.start(t); os.stop(end + 0.02);
    if (vib) { vib.connect(os.detune); os.onended = () => { try { vib.disconnect(os.detune); } catch (e) { /* gone */ } }; }
  }
  free(out, end);
  return end;
}
function brush(t, dest, vel, len) { return burst(t, dest, { type: 'bandpass', f: 4600, q: 0.6, a: 0.03, d: len || 0.14, gain: vel * 0.15 }); }
function tap(t, dest, vel) {
  burst(t, dest, { type: 'bandpass', f: 2600, q: 0.9, a: 0.001, d: 0.06, gain: vel * 0.2 });
  return tone(t, dest, 190, { a: 0.001, d: 0.05, gain: vel * 0.1 });
}
function clockTick(t, dest, vel, hi) {
  burst(t, dest, { type: 'highpass', f: 3000, a: 0.0005, d: 0.006, gain: vel * 0.04 });
  return modal(t, dest, hi ? 2500 : 2000, [[1, 1, 0.03], [2.4, 0.4, 0.02]], { gain: vel * 0.05 });
}
function timp(t, dest, m, vel) {
  tone(t, dest, mtof(m), { a: 0.004, d: 1.3, gain: vel * 0.22 });
  tone(t, dest, mtof(m) * 1.5, { a: 0.004, d: 0.5, gain: vel * 0.06 });
  return burst(t, dest, { kind: 'brown', type: 'lowpass', f: 300, a: 0.002, d: 0.2, gain: vel * 0.08 });
}
function tubeBell(t, dest, m, vel) {
  return modal(t, dest, mtof(m), [[1, 0.5, 3], [2.76, 0.22, 1.6], [5.4, 0.1, 0.8], [8.93, 0.04, 0.4], [0.5, 0.14, 2.6]], { gain: vel * 0.07, detune: 2 });
}

/* ================================================================= MUSIC */
const PHASES = ['recovery', 'expansion', 'boom', 'overheating', 'contraction', 'bust'];
const STEMS = ['piano', 'accordion', 'bass', 'brass', 'strings', 'perc'];
const PHASE_MIX = {
  recovery:    { piano: 0.85, accordion: 0.55, bass: 0.75, brass: 0,    strings: 0,    perc: 0.25, mood: 'bright', tempo: 0.97, busy: 0.4 },
  expansion:   { piano: 0.7,  accordion: 0.9,  bass: 0.9,  brass: 0.25, strings: 0,    perc: 0.55, mood: 'bright', tempo: 1,    busy: 0.6 },
  boom:        { piano: 0.7,  accordion: 1,    bass: 1,    brass: 0.85, strings: 0.85, perc: 0.75, mood: 'bright', tempo: 1.03, busy: 0.8 },
  overheating: { piano: 0.75, accordion: 1,    bass: 1,    brass: 1,    strings: 0.9,  perc: 0.9,  mood: 'bright', tempo: 1.07, busy: 1, tense: true },
  contraction: { piano: 0.85, accordion: 0.5,  bass: 0.7,  brass: 0,    strings: 0.35, perc: 0.15, mood: 'dark',   tempo: 0.96, busy: 0.45 },
  bust:        { piano: 1,    accordion: 0,    bass: 0,    brass: 0,    strings: 0,    perc: 0,    mood: 'dark',   tempo: 0.88, busy: 0.3 }
};
const STEM_BASE = { piano: 1, accordion: 1.1, bass: 0.45, brass: 1.05, strings: 1, perc: 1 };   // calibrated so each stem's RMS sits within ~2 dB in Boom
const STEM_VERB = { piano: 0.22, accordion: 0.16, bass: 0.05, brass: 0.26, strings: 0.32, perc: 0.12 };
const THEMES = {
  title: {
    title: 'The Harbour Waltz', desc: 'Title and main menu: a quiet accordion-and-brass waltz', style: 'waltz', meter: 3, bpm: 126,
    key: { bright: 65, dark: 62 }, mode: { bright: 'major', dark: 'minor' },
    prog: {
      bright: { A: ['I', 'vi', 'ii', 'V7', 'I', 'I7', 'IV', 'V7'], B: ['IV', 'iv6', 'I', 'VI7', 'ii', 'V7', 'I', 'V7'] },
      dark:   { A: ['i', 'iv', 'V7', 'i', 'i', 'bVI', 'iiø', 'V7'], B: ['iv', 'i', 'bVII', 'bIII', 'bVI', 'iv6', 'V7', 'V7'] }
    },
    lead: ['accordion', 'piano'], lead2: ['piano', 'accordion'], mul: { perc: 0.5, brass: 0.85 }
  },
  desk: {
    title: 'Café Ledger Foxtrot', desc: 'The desk and the city: an easy café foxtrot', style: 'foxtrot', meter: 4, bpm: 104, swing: 0.16,
    key: { bright: 67, dark: 64 }, mode: { bright: 'major', dark: 'minor' },
    prog: {
      bright: { A: ['Imaj7', 'vi7', 'ii7', 'V7', 'iii7 VI7', 'ii7 V7', 'I6', 'ii7 V7'], B: ['III7', 'III7', 'VI7', 'VI7', 'II7', 'II7', 'ii7', 'V7'] },
      dark:   { A: ['i6', 'i6', 'iv6', 'i6', 'bVI7', 'V7', 'i6', 'iiø V7'], B: ['iv6', 'iv6', 'i6', 'i6', 'bVI7', 'bVI7', 'iiø', 'V7'] }
    },
    lead: ['accordion', 'piano'], lead2: ['brass', 'piano', 'accordion'], mul: {}
  },
  council: {
    title: 'Civic Processional', desc: 'The council chamber: a stately brass-and-harmonium procession', style: 'march', meter: 4, bpm: 80,
    key: { bright: 70, dark: 67 }, mode: { bright: 'major', dark: 'minor' },
    prog: {
      bright: { A: ['I', 'IV', 'I', 'V', 'vi', 'IV', 'I V', 'I'], B: ['IV', 'I', 'ii', 'V', 'IV', 'I', 'ii V7', 'I'] },
      dark:   { A: ['i', 'iv', 'i', 'V', 'bVI', 'iv', 'i V', 'i'], B: ['bIII', 'bVII', 'iv', 'V', 'bVI', 'iv', 'iiø V7', 'i'] }
    },
    lead: ['brass', 'accordion', 'piano'], lead2: ['accordion', 'brass', 'piano'], mul: { perc: 0.7, piano: 0.8 }, bells: true, melShift: -12
  },
  court: {
    title: 'Sitting of the Bench', desc: 'The court: sober D minor, a clock ticking under the evidence', style: 'court', meter: 4, bpm: 64,
    key: { bright: 62, dark: 62 }, mode: { bright: 'minor', dark: 'minor' },
    prog: {
      bright: { A: ['i', 'i', 'iv', 'V', 'i', 'bVI', 'iv V', 'i'], B: ['bVI', 'bIII', 'iv', 'V7', 'i', 'iv', 'iiø V7', 'i'] },
      dark:   { A: ['i', '#ivo7', 'iv', 'V7', 'i', 'bII', 'iiø V7', 'i'], B: ['bVI', 'iv', 'bII', 'V7', 'i', 'iv6', 'V7', 'i'] }
    },
    lead: ['piano', 'strings', 'accordion'], lead2: ['strings', 'piano'], mul: { perc: 0.7, brass: 0.45, accordion: 0.55 }
  },
  gazette: {
    title: 'Extra! Extra! Galop', desc: 'Quarter end: the Gazette spins in on a brisk newsreel galop', style: 'galop', meter: 2, bpm: 144,
    key: { bright: 60, dark: 57 }, mode: { bright: 'major', dark: 'minor' },
    prog: {
      bright: { A: ['I', 'I', 'V7', 'V7', 'V7', 'V7', 'I', 'I'], B: ['IV', 'IV', 'I', 'I', 'II7', 'V7', 'I', 'V7'] },
      dark:   { A: ['i', 'i', 'V7', 'V7', 'V7', 'V7', 'i', 'i'], B: ['iv', 'iv', 'i', 'i', 'bVI', 'V7', 'i', 'V7'] }
    },
    lead: ['brass', 'accordion', 'piano'], lead2: ['accordion', 'brass', 'piano'], mul: { perc: 1.1 }, intro: 1
  }
};
const THEME_ALIAS = { menu: 'title', city: 'desk', office: 'desk', game: 'desk', chamber: 'council', vote: 'council', trial: 'court', quarter: 'gazette', quarterend: 'gazette', news: 'gazette', newspaper: 'gazette' };
const FORM = ['A', 'A', 'B', 'A'];
const NOTE_NAMES = ['C', 'D♭', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

const DEG = [0, 2, 4, 5, 7, 9, 11];
const NUMS = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii'];
const QUAL = { M: [0, 4, 7], m: [0, 3, 7], 7: [0, 4, 7, 10], m7: [0, 3, 7, 10], maj7: [0, 4, 7, 11], 6: [0, 4, 7, 9], m6: [0, 3, 7, 9], dim: [0, 3, 6], dim7: [0, 3, 6, 9], hd: [0, 3, 6, 10], aug: [0, 4, 8] };
const chordCache = {};
function parseChord(sym) {
  if (chordCache[sym]) return chordCache[sym];
  const mm = /^([b#]?)(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(.*)$/.exec(sym);
  if (!mm) throw new Error('bad chord ' + sym);
  const acc = mm[1] === 'b' ? -1 : mm[1] === '#' ? 1 : 0, num = mm[2], suf = mm[3];
  const up = num === num.toUpperCase();
  let q;
  if (suf === 'maj7') q = 'maj7';
  else if (suf === '7') q = up ? '7' : 'm7';
  else if (suf === '6') q = up ? '6' : 'm6';
  else if (suf === 'o') q = 'dim';
  else if (suf === 'o7') q = 'dim7';
  else if (suf === 'ø') q = 'hd';
  else if (suf === '+') q = 'aug';
  else q = up ? 'M' : 'm';
  const c = { sym, root: DEG[NUMS.indexOf(num.toLowerCase())] + acc, tones: QUAL[q], q };
  chordCache[sym] = c;
  return c;
}
function chordPcs(tonic, ch) { return ch.tones.map(x => pc(tonic + ch.root + x)); }
function inRange(pcs, lo, hi) { const r = []; for (let m = lo; m <= hi; m++) if (pcs.indexOf(pc(m)) >= 0) r.push(m); return r; }
function chordScalePcs(tonic, mode, ch) {
  let sc = (mode === 'major' ? [0, 2, 4, 5, 7, 9, 11] : [0, 2, 3, 5, 7, 8, 10]).map(x => pc(tonic + x));
  for (const c of chordPcs(tonic, ch)) if (sc.indexOf(c) < 0) {
    sc = sc.filter(s => { const dd = Math.abs(s - c) % 12; return Math.min(dd, 12 - dd) > 1; }); sc.push(c);
  }
  return sc;
}
function nearest(list, m) { let b = list[0], bd = 1e9; for (const x of list) { const dd = Math.abs(x - m); if (dd < bd) { bd = dd; b = x; } } return b; }
function voicing(tonic, ch, lo, n) {
  let ts = ch.tones;
  if (ts.length > 3 && (n || 3) === 3) ts = [ts[1], ts[3], ts[0]];   // shell: 3rd, 7th, root
  return ts.map(x => { let m = lo + pc(tonic + ch.root + x - lo); return m; }).sort((a, b) => a - b);
}
function bassPitch(tonic, ch, off) { const p = pc(tonic + ch.root + (off || 0)); return 35 + pc(p - 35); }

const MOTIFS = {
  3: { calm: [[[0, 2], [2, 1]], [[0, 3]], [[0, 1], [1, 2]], [[0, 1.5], [1.5, 0.5], [2, 1]]],
       busy: [[[0, 1], [1, 1], [2, 1]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 1]], [[0, 1.5], [1.5, 0.5], [2, 1]]],
       half: [[[0, 2], [2, 1]], [[0, 3]]], cad: [[[0, 3]], [[0, 2]]] },
  4: { calm: [[[0, 2], [2, 2]], [[0, 3], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 2]], [[0, 1], [1, 1], [2, 2]]],
       busy: [[[0, 1], [1, 1], [2, 1], [3, 1]], [[0, 1.5], [1.5, 0.5], [2, 1], [3, 1]], [[0, 0.5], [0.5, 0.5], [1, 1], [2, 1.5], [3.5, 0.5]], [[0.5, 0.5], [1, 1], [2, 0.5], [2.5, 1.5]], [[0, 1], [1, 0.5], [1.5, 0.5], [2, 2]]],
       half: [[[0, 3]], [[0, 2], [2, 2]]], cad: [[[0, 2]], [[0, 1], [1, 2]]] },
  2: { calm: [[[0, 1], [1, 1]], [[0, 2]], [[0, 1.5], [1.5, 0.5]]],
       busy: [[[0, 0.5], [0.5, 0.5], [1, 0.5], [1.5, 0.5]], [[0, 0.75], [0.75, 0.25], [1, 1]], [[0, 1], [1, 0.5], [1.5, 0.5]], [[0, 0.5], [0.5, 0.5], [1, 1]]],
       half: [[[0, 1], [1, 1]], [[0, 2]]], cad: [[[0, 1.5]], [[0, 1]]] }
};
function genSection(th, mood, letter, busy) {
  const meter = th.meter, tonic = th.key[mood], mode = th.mode[mood];
  const syms = th.prog[mood][letter] || th.prog[mood].A;
  const bars = syms.map(s => { const parts = s.split(/\s+/), len = meter / parts.length; return parts.map((p, i) => ({ ch: parseChord(p), b: i * len, len })); });
  const P = MOTIFS[meter];
  const pool = th.style === 'court' ? P.calm : busy >= 0.6 ? P.busy.concat([P.calm[0]]) : P.calm.concat([P.busy[0]]);
  const mA = pick(pool), mB = pick(pool), mC = pick(pool);
  const plan = [mA, mB, mA, pick(P.half), mA, mB, mC, pick(P.cad)];
  const sh = th.melShift || 0, lo = tonic - 5 + sh, hi = tonic + 14 + sh, centre = tonic + 4 + sh;
  let prev = centre, dir = 0; const refs = [];
  const out = bars.map((segs, i) => {
    const rh = plan[i], notes = [];
    const ref = i === 2 || i === 4 ? refs[0] : i === 5 ? refs[1] : null;
    rh.forEach(([b, d], j) => {
      const seg = segs.filter(s => s.b <= b + 1e-6).pop() || segs[0];
      const ct = inRange(chordPcs(tonic, seg.ch), lo, hi), cs = inRange(chordScalePcs(tonic, mode, seg.ch), lo, hi);
      const strong = b === 0 || (meter === 4 && b === 2) || d >= 1.5;
      const pos = ((i % 4) + b / meter) / 4;
      const target = centre + (letter === 'B' ? 3 : 0) + 7 * Math.sin(Math.PI * pos) - (i % 4 === 3 ? 3 : 0);
      let m;
      if (ref && j > 0 && ref[j] != null && ref[j - 1] != null) m = nearest(strong ? ct : cs, prev + (ref[j] - ref[j - 1]));
      else {
        const cands = strong ? ct : cs.filter(c => Math.abs(c - prev) <= 4);
        let best = null, bs = 1e9;
        for (const c of (cands.length ? cands : ct)) {
          const iv = c - prev, a = Math.abs(iv);
          let s = a * 0.6 + Math.abs(c - target) * 0.5 + rnd() * 1.8;
          if (a === 0) s += j === 0 ? 1.4 : 3.2;                    // avoid repeated notes inside a bar
          if (a > 7) s += 3;                                          // no wide leaps
          if (dir && a > 2 && Math.sign(iv) !== dir) s += 0.9;       // keep a line's momentum
          if (a >= 1 && a <= 2 && !strong) s -= 0.6;                  // passing steps on weak beats
          if (s < bs) { bs = s; best = c; }
        }
        m = best;
      }
      if (i === bars.length - 1 && j === rh.length - 1) { const roots = inRange([pc(tonic + seg.ch.root)], lo, hi); m = nearest(roots.length ? roots : ct, prev); }
      if (m !== prev) dir = Math.sign(m - prev);
      notes.push({ b, d, m }); prev = m;
    });
    refs[i] = notes.map(n => n.m);
    return { segs, notes };
  });
  return { bars: out, tonic, mode };
}

function createDeck(themeKey, phaseKey, startAt) {
  const th = THEMES[themeKey];
  const deck = {
    key: themeKey, th, phase: phaseKey, mix: PHASE_MIX[phaseKey], mood: PHASE_MIX[phaseKey].mood,
    bar: 0, secIdx: 0, barInSec: 0, nextT: startAt, song: {}, intro: th.intro == null ? 2 : th.intro,
    timeline: [], stopped: false, levels: {}
  };
  deck.out = g(0); deck.out.connect(R.musicIn);
  deck.out.gain.setValueAtTime(0, C.currentTime); deck.out.gain.linearRampToValueAtTime(1, startAt + 0.4);
  deck.stems = {};
  for (const s of STEMS) {
    const sg = g(0), send = g(STEM_VERB[s]);
    sg.connect(deck.out); sg.connect(send); send.connect(R.sends.music);
    deck.stems[s] = sg;
  }
  // bellows tremolo on the accordion, vibrato for the strings
  deck.trem = g(1); deck.trem.connect(deck.stems.accordion);
  deck.lfo1 = C.createOscillator(); deck.lfo1.frequency.value = 5.2; const tg = g(0.07); deck.lfo1.connect(tg); tg.connect(deck.trem.gain);
  deck.lfo2 = C.createOscillator(); deck.lfo2.frequency.value = 5.6; deck.vib = g(8); deck.lfo2.connect(deck.vib);
  deck.lfo1.start(); deck.lfo2.start();
  deck.setPhase = (p, immediate) => {
    deck.phase = p; deck.mix = PHASE_MIX[p];
    const t = C.currentTime;
    for (const s of STEMS) {
      const lv = deck.mix[s] * (th.mul[s] == null ? 1 : th.mul[s]);
      deck.levels[s] = lv;
      const gp = deck.stems[s].gain;
      if (immediate) gp.setValueAtTime(lv * STEM_BASE[s], t); else gp.setTargetAtTime(lv * STEM_BASE[s], t, 1.1);
    }
    if (immediate || deck.intro > 0) deck.mood = deck.mix.mood;
  };
  deck.setPhase(phaseKey, true);
  deck.schedule = horizon => {
    if (deck.stopped) return;
    if (deck.nextT < C.currentTime - 0.05) deck.nextT = C.currentTime + 0.05;   // resumed after a stall: don't catch up
    while (deck.nextT < horizon) {
      const barDur = 60 / (th.bpm * deck.mix.tempo) * th.meter;
      scheduleBar(deck, deck.nextT, barDur / th.meter);
      deck.nextT += barDur;
    }
  };
  deck.stop = fade => {
    deck.stopped = true;
    const t = C.currentTime;
    deck.out.gain.cancelScheduledValues(t); deck.out.gain.setValueAtTime(deck.out.gain.value, t);
    deck.out.gain.setTargetAtTime(0, t, (fade || 1.5) / 4);
    const until = t + (fade || 1.5) + 5;
    try { deck.lfo1.stop(until); deck.lfo2.stop(until); } catch (e) { /* stopped */ }
    free(deck.out, until);
  };
  return deck;
}
function act(deck, s) { return deck.levels[s] > 0.05; }
function scheduleBar(deck, t0, beat) {
  const th = deck.th, meter = th.meter, mix = deck.mix, S = deck.stems;
  const T = b => t0 + (b + (th.swing && Math.abs((b % 1) - 0.5) < 0.01 ? th.swing : 0)) * beat;
  if (deck.barInSec === 0) {
    deck.mood = mix.mood;
    if (deck.secIdx >= 8) { deck.song = {}; deck.secIdx = 0; }
  }
  const mood = deck.mood, tonic = th.key[mood];
  let bar, letter = FORM[deck.secIdx % 4], intro = deck.intro > 0;
  if (intro) {
    const ch = parseChord(mood === 'bright' || th.mode[mood] === 'major' ? 'I' : 'i');
    bar = { segs: [{ ch, b: 0, len: meter }], notes: [] };
  } else {
    const ck = mood + letter;
    if (!deck.song[ck]) deck.song[ck] = genSection(th, mood, letter, mix.busy);
    bar = deck.song[ck].bars[deck.barInSec];
  }
  const round = Math.floor(deck.secIdx / 4) % 2;
  const order = round && th.lead2 ? th.lead2 : th.lead;
  const lead = order.find(s => deck.levels[s] > 0.3) || order.find(s => act(deck, s)) || 'piano';
  const nextBar = intro ? null : (deck.song[mood + letter].bars[deck.barInSec + 1] || null);
  const bi = deck.barInSec;

  for (const seg of bar.segs) accompany(deck, th.style, seg, T, beat, tonic, bi, lead, nextBar, intro);
  if (th.bells && !intro && bi === 0 && act(deck, 'perc') && (act(deck, 'brass') || act(deck, 'accordion'))) tubeBell(T(0), S.perc, tonic, 0.8);

  // the tune
  const LV = { piano: (m, d, v, t) => pianoNote(t, S.piano, m, d * 1.1, v * 0.95),
               accordion: (m, d, v, t) => reedNote(t, deck.trem, m, d * 0.94, v),
               brass: (m, d, v, t) => brassNote(t, S.brass, m, d * 0.92, v, {}),
               strings: (m, d, v, t) => stringNote(t, S.strings, m, d * 1.02, v * 1.2, deck.vib) };
  for (const n of bar.notes) {
    const t = T(n.b), d = n.d * beat, v = (n.b === 0 ? 0.62 : 0.5) + rr(-0.04, 0.04);
    if (mix.tense && lead === 'accordion' && n.d >= 1 && rnd() < 0.35) reedNote(t - 0.06, deck.trem, n.m - 1, 0.07, v * 0.7);
    LV[lead](n.m, d, v, t);
    if (lead !== 'strings' && act(deck, 'strings') && mix.busy >= 0.8) stringNote(t, S.strings, n.m - 12, d, 0.35, deck.vib);
  }
  // brass counter-line: guide tones under a held tune
  if (!intro && lead !== 'brass' && act(deck, 'brass') && bi % 2 === 1 && th.style !== 'march') {
    const seg = bar.segs[0], gt = inRange([pc(tonic + seg.ch.root + seg.ch.tones[1])], 55, 67);
    brassNote(T(meter >= 3 ? 1 : 0.5), S.brass, gt[gt.length - 1], beat * (meter - 1) * 0.9, 0.38, {});
  }
  deck.timeline.push({ t: t0, bar: deck.bar, letter: intro ? 'intro' : letter, chord: bar.segs.map(s => s.ch.sym).join(' '), lead, mood, phase: deck.phase,
    key: NOTE_NAMES[pc(tonic)] + (th.mode[mood] === 'major' ? ' major' : ' minor'), bpm: Math.round(th.bpm * mix.tempo) });
  if (deck.timeline.length > 12) deck.timeline.shift();
  deck.bar++;
  if (intro) { deck.intro--; return; }
  deck.barInSec++;
  if (deck.barInSec >= deck.song[mood + letter].bars.length) { deck.barInSec = 0; deck.secIdx++; }
}
function accompany(deck, style, seg, T, beat, tonic, bi, lead, nextBar, intro) {
  const S = deck.stems, mix = deck.mix, ch = seg.ch, b0 = seg.b, L = seg.len;
  const A = s => act(deck, s);
  const bassOn = A('bass'), accOn = A('accordion'), pnOn = A('piano');
  const root = bassPitch(tonic, ch, 0), fifth = bassPitch(tonic, ch, ch.tones[2]);
  const comp = voicing(tonic, ch, 55, 3), padV = voicing(tonic, ch, 60, 3);
  const lowBass = (b, m, d, v) => {     // bass, or the pianist's left hand when the band has gone home
    if (bassOn) bassNote(T(b), S.bass, m, d * beat, v);
    else if (pnOn) pianoNote(T(b), S.piano, m + 12, d * beat, v * 0.8);
  };
  if (A('strings') && lead !== 'strings') padV.forEach(m => stringNote(T(b0), S.strings, m, L * beat * 1.02, style === 'court' ? 0.55 : 0.45, deck.vib));
  if (style === 'waltz') {
    lowBass(b0, deck.bar % 2 ? fifth : root, 1.2, 0.8);
    for (const b of [1, 2]) {
      if (accOn && lead !== 'accordion') comp.forEach(m => reedNote(T(b), deck.trem, m, beat * 0.42, b === 1 ? 0.44 : 0.36, { a: 0.02 }));
      else if (accOn) comp.forEach(m => reedNote(T(b), deck.trem, m, beat * 0.38, b === 1 ? 0.3 : 0.25, { a: 0.02 }));
      if (pnOn && (!accOn || lead === 'accordion')) comp.forEach(m => pianoNote(T(b), S.piano, m, beat * 0.5, accOn ? 0.22 : 0.33));
    }
    if (A('brass') && bi % 4 === 3 && !intro) voicing(tonic, ch, 53, 3).forEach(m => brassNote(T(0), S.brass, m, beat * 2.6, 0.42, {}));
    if (A('perc')) { brush(T(0), S.perc, 0.6, 0.2); tap(T(1), S.perc, 0.3); tap(T(2), S.perc, 0.25); }
  } else if (style === 'foxtrot') {
    if (mix.busy >= 0.55 && L >= 4 && bassOn) {
      const nr = nextBar ? bassPitch(tonic, nextBar.segs[0].ch, 0) : root;
      const third = bassPitch(tonic, ch, ch.tones[1]);
      const walk = [root, third < root ? third + 12 : third, fifth < root ? fifth + 12 : fifth, nr + (rnd() < 0.5 ? 1 : -1)];
      walk.forEach((m, i) => bassNote(T(i), S.bass, clamp(m, 31, 52), beat * 0.9, i ? 0.62 : 0.78));
    } else {
      lowBass(b0, root, Math.min(L, 2) * 0.9, 0.78);
      if (L >= 4) lowBass(b0 + 2, fifth, 1.8, 0.6);
    }
    for (let b = b0; b < b0 + L; b++) if (b % 2 === 1) {
      if (pnOn) comp.forEach(m => pianoNote(T(b), S.piano, m, beat * 0.55, lead === 'piano' ? 0.22 : 0.3));
    }
    if (accOn && lead !== 'accordion') comp.forEach(m => reedNote(T(b0), deck.trem, m, L * beat * 0.96, 0.26, { a: 0.08 }));
    if (A('brass') && lead !== 'brass' && bi % 2 === 1 && !intro) {
      const gt = voicing(tonic, ch, 58, 3);
      brassNote(T(b0 + L - 1.5), S.brass, gt[1], beat * 0.45, 0.4, {});
      brassNote(T(b0 + L - 1), S.brass, gt[0], beat * 0.9, 0.36, {});
    }
    if (A('perc')) for (let b = b0; b < b0 + L; b++) { brush(T(b), S.perc, b % 2 ? 0.55 : 0.4, 0.22); if (b % 2 === 1) tap(T(b), S.perc, 0.3); }
  } else if (style === 'march') {
    lowBass(b0, root, Math.min(L, 2) * 0.85, 0.8);
    if (L >= 4) lowBass(b0 + 2, fifth, 1.7, 0.66);
    if (accOn && lead !== 'accordion') voicing(tonic, ch, 55, 4).forEach(m => reedNote(T(b0), deck.trem, m, L * beat * 0.97, 0.3, { a: 0.09, musette: 3 }));
    if (pnOn) for (let b = b0; b < b0 + L; b += 2) comp.forEach(m => pianoNote(T(b), S.piano, m, beat * 1.6, lead === 'piano' ? 0.2 : 0.27));
    if (A('brass') && lead !== 'brass' && !intro) voicing(tonic, ch, 50, 3).forEach(m => brassNote(T(b0), S.brass, m, L * beat * 0.95, 0.4, {}));
    if (A('perc')) {
      if (bi % 4 === 0 && b0 === 0) timp(T(0), S.perc, bassPitch(tonic, ch, 0), 0.7);
      for (let b = b0; b < b0 + L; b++) if (b % 2 === 1) tap(T(b), S.perc, 0.22);
    }
  } else if (style === 'court') {
    lowBass(b0, root, Math.min(L, 2) * 0.75, 0.75);
    if (mix.busy > 0.5 && L >= 4) lowBass(b0 + 2, fifth, 1.4, 0.55);
    if (pnOn && lead !== 'piano') comp.forEach(m => pianoNote(T(b0), S.piano, m, L * beat * 0.9, 0.26));
    else if (pnOn) comp.forEach(m => pianoNote(T(b0 + (L >= 4 ? 2 : 0)), S.piano, m, beat * 1.8, 0.2));
    if (accOn) voicing(tonic, ch, 50, 3).forEach(m => reedNote(T(b0), deck.trem, m, L * beat * 0.97, 0.2, { a: 0.2, musette: 2 }));
    if (A('strings')) stringNote(T(b0), S.strings, bassPitch(tonic, ch, 0) + 12, L * beat, 0.5, deck.vib);
    if (A('brass') && bi % 4 === 3 && !intro) voicing(tonic, ch, 48, 3).forEach(m => brassNote(T(b0), S.brass, m, L * beat * 0.9, 0.35, {}));
    if (A('perc')) for (let b = b0; b < b0 + L; b++) clockTick(T(b), S.perc, 0.6, b % 2 === 0);
  } else if (style === 'galop') {
    lowBass(b0, root, 0.45, 0.8);
    if (L >= 2) lowBass(b0 + 1, fifth, 0.45, 0.66);
    for (const b of [b0 + 0.5, b0 + 1.5]) {
      if (b >= b0 + L) continue;
      if (accOn && lead !== 'accordion') comp.forEach(m => reedNote(T(b), deck.trem, m, beat * 0.3, 0.36, { a: 0.012 }));
      if (pnOn && (!accOn || lead === 'accordion')) comp.forEach(m => pianoNote(T(b), S.piano, m, beat * 0.3, 0.3));
    }
    if (A('brass') && lead !== 'brass' && (bi === 0 || bi === 4) && !intro) voicing(tonic, ch, 55, 3).forEach(m => brassNote(T(0), S.brass, m, beat * 0.4, 0.45, {}));
    if (A('perc')) {
      brush(T(b0 + 0.5), S.perc, 0.5, 0.1); brush(T(b0 + 1.5), S.perc, 0.5, 0.1);
      if (bi === 7) for (let x = 1; x < 2; x += 0.125) tap(T(x), S.perc, 0.12 + (x - 1) * 0.3);
    }
  }
}

/* ================================================================ AMBIENCE */
const BEDS = {};
const BED_INFO = {
  harbour: 'Waves on the quay, gulls, rigging, a distant tram bell and the foghorn',
  market: 'Market crowd: babble, a costermonger\'s call, hooves and a shop bell',
  factory: 'Foundry Quarter: machine drone, a drop press, distant anvils, steam',
  rain: 'Rain on slate roofs, a dripping gutter and far-off thunder',
  night: 'Night: wind, soft lapping, crickets, an owl and the cathedral bell'
};
const BED_BASE = { harbour: 0.53, market: 4.4, factory: 0.81, rain: 1.1, night: 1.95 };   // calibrated: each bed's raw RMS near -27 dBFS (night -32)
function createBed(name) {
  const bed = { name, events: [], srcs: [], level: 0 };
  bed.out = g(0); bed.out.connect(R.buses.ambience);
  bed.wetOut = g(0); bed.wetOut.connect(R.sends.ambience);
  bed.wet = g(1); bed.wet.connect(bed.wetOut);
  bed.every = (lo, hi, fn, first) => bed.events.push({ next: C.currentTime + (first == null ? rr(lo, hi) * 0.5 : first), lo, hi, fn });
  bed.loop = (kind, type, f, q, gain, wet) => {      // continuous filtered noise layer
    const s = bufSrc(R.noise[kind], true), bq = filt(type, f, q), gn = g(gain);
    s.connect(bq); bq.connect(gn); gn.connect(bed.out);
    if (wet) { const w = g(wet); gn.connect(w); w.connect(bed.wet); }
    s.start(C.currentTime, rnd() * 2.5); bed.srcs.push(s);
    return { src: s, filter: bq, gain: gn };
  };
  bed.emit = (pan, lp, wet, gain) => {               // a per-event chain: gain -> lowpass (distance) -> pan
    const head = g(gain == null ? 1 : gain);
    let n = head;
    if (lp) { const f = filt('lowpass', lp, 0.5); n.connect(f); n = f; }
    const p = panNode(pan); if (p) { n.connect(p); n = p; }
    n.connect(bed.out);
    if (wet) { const w = g(wet); n.connect(w); w.connect(bed.wet); }
    free(head, C.currentTime + 14);
    return head;
  };
  bed.setLevel = (lv, fade) => {
    bed.level = lv; const t = C.currentTime, tau = (fade == null ? 1.6 : fade) / 3, v = lv * (BED_BASE[name] || 1);
    bed.out.gain.setTargetAtTime(v, t, tau); bed.wetOut.gain.setTargetAtTime(v, t, tau);
  };
  bed.schedule = horizon => {
    const now = C.currentTime;
    for (const ev of bed.events) {
      if (ev.next < now - 0.2) ev.next = now + rr(ev.lo, ev.hi) * 0.3;
      while (ev.next < horizon) { const tt = Math.max(ev.next, now); ev.fn(tt); ev.next += rr(ev.lo, ev.hi); }
    }
  };
  bed.stop = fade => {
    bed.stopped = true; bed.setLevel(0, fade);
    const end = C.currentTime + (fade || 1.6) * 2 + 0.2;
    bed.srcs.forEach(s => { try { s.stop(end); } catch (e) { /* done */ } });
    free(bed.out, end + 1); free(bed.wetOut, end + 1);
  };
  BEDS[name](bed);
  return bed;
}
function gullCry(t, dest, k) {
  const n = 1 + ((rnd() * 4) | 0); let tt = t;
  for (let i = 0; i < n; i++) {
    const f0 = rr(1050, 1300) * k, d = rr(0.22, 0.38);
    const os = C.createOscillator(); os.type = 'sawtooth';
    os.frequency.setValueAtTime(f0, tt); os.frequency.linearRampToValueAtTime(f0 * 1.7, tt + 0.04);
    os.frequency.setValueAtTime(f0 * 1.7, tt + 0.07); os.frequency.exponentialRampToValueAtTime(f0 * 1.02, tt + d);
    const bp = filt('bandpass', 2100, 1.1), am = g(0.6), amo = C.createOscillator(), amg = g(0.4);
    amo.frequency.value = rr(48, 70); amo.connect(amg); amg.connect(am.gain);
    const gn = g(0); os.connect(bp); bp.connect(am); am.connect(gn); gn.connect(dest);
    const end = envPerc(gn.gain, tt, 0.025, i === 0 ? 0.5 : 0.36, d);
    os.start(tt); amo.start(tt); os.stop(end); amo.stop(end);
    tt += d + rr(0.05, 0.18);
  }
}
function foghorn(t, dest, gain) {
  const f = rr(84, 92), dur = rr(2.2, 3);
  const lp = filt('lowpass', 340, 1.4), gn = g(0); lp.connect(gn); gn.connect(dest);
  for (const r of [1, 1.006, 0.5]) {
    const os = C.createOscillator(); os.type = 'sawtooth';
    os.frequency.setValueAtTime(f * r, t); os.frequency.setValueAtTime(f * r, t + dur - 0.3); os.frequency.exponentialRampToValueAtTime(f * r * 0.8, t + dur + 0.2);
    os.connect(lp); os.start(t); os.stop(t + dur + 1.6);
  }
  envHold(gn.gain, t, 0.5, gain, dur - 0.5, 1.2);
}
function lap(t, dest, gain) {
  burst(t, dest, { kind: 'pink', type: 'bandpass', f: rr(260, 620), q: 1.2, a: rr(0.04, 0.1), d: rr(0.18, 0.4), gain });
  if (rnd() < 0.3) tone(t + 0.05, dest, rr(500, 700), { fEnd: rr(800, 1100), fTime: 0.03, a: 0.002, d: 0.04, gain: gain * 0.25 });
}
BEDS.harbour = bed => {
  const water = bed.loop('brown', 'lowpass', 420, 0.4, 0.38, 0.2);
  const wash = bed.loop('pink', 'bandpass', 900, 0.5, 0.04, 0.3);
  bed.every(3.5, 7, t => {
    const up = rr(1.2, 2), pk = rr(0.45, 0.72);
    water.gain.gain.setTargetAtTime(pk, t, up / 3); water.gain.gain.setTargetAtTime(0.3, t + up, 1.4);
    wash.gain.gain.setTargetAtTime(rr(0.06, 0.1), t + up * 0.7, 0.3); wash.gain.gain.setTargetAtTime(0.035, t + up + 0.4, 0.9);
    wash.filter.frequency.setTargetAtTime(rr(1100, 1600), t + up * 0.7, 0.3); wash.filter.frequency.setTargetAtTime(850, t + up + 0.6, 1);
  }, 0.2);
  bed.every(0.8, 2.6, t => lap(t, bed.emit(rr(-0.8, 0.8), 0, 0.15), rr(0.05, 0.1)));
  bed.every(6, 16, t => gullCry(t, bed.emit(rr(-0.9, 0.9), 3600, 0.55, rr(0.035, 0.07)), rr(0.92, 1.1)));
  bed.every(4, 10, t => {   // halyards tapping a mast
    const out = bed.emit(rr(-0.6, 0.6), 4000, 0.3, 0.02), n = 2 + ((rnd() * 3) | 0), f = rr(2300, 2900);
    for (let i = 0; i < n; i++) modal(t + i * rr(0.25, 0.4), out, f, [[1, 0.4, 0.35], [1.83, 0.2, 0.22], [2.9, 0.08, 0.1]], { gain: rr(0.5, 1) });
  });
  bed.every(24, 48, t => {  // a tram passes on the Ring, bell first
    const out = bed.emit(rr(-0.7, 0.7), 2600, 0.5, 0.06);
    modal(t, out, 1320, BELL_SMALL, { gain: 0.6 }); modal(t + 0.32, out, 1320, BELL_SMALL, { gain: 0.5 });
    burst(t + 0.4, out, { kind: 'brown', type: 'lowpass', f: 170, a: 2, hold: 1.5, d: 2.5, gain: 0.8 });
  }, 9);
  bed.every(45, 90, t => foghorn(t, bed.emit(rr(-0.3, 0.3), 0, 0.75, 1), 0.06), 18);
};
BEDS.market = bed => {
  const b1 = bed.loop('pink', 'bandpass', 700, 0.6, 0.05, 0.3);
  bed.loop('pink', 'bandpass', 1900, 1.2, 0.016, 0.3);
  bed.every(2, 5, t => b1.gain.gain.setTargetAtTime(rr(0.035, 0.065), t, 1));
  bed.every(0.22, 0.65, t => babble(t, bed.emit(rr(-0.9, 0.9), rr(2000, 3200), 0.4, rr(0.06, 0.14)), {}));
  bed.every(7, 16, t => {   // a costermonger's cry
    const out = bed.emit(rr(-0.7, 0.7), 3400, 0.45, 0.22), f0 = rr(150, 200);
    utter(t, out, { f0, gain: 0.3, fall: 0.8, syl: [{ t: 0, d: 0.32, v: 'i', c: 'f', s: 1 }, { t: 0.36, d: 0.7, v: 'e', c: 'sh', s: 1.1, p: 1.12 }, { t: 1.2, d: 0.5, v: 'i', c: 'f', s: 0.9, p: 0.92 }] });
  }, 3);
  bed.every(18, 36, t => {  // a cart and horse go by
    const p = panNode(-0.9), head = g(0.05), lp = filt('lowpass', 2800, 0.5);
    head.connect(lp); if (p) { lp.connect(p); p.connect(bed.out); p.pan.setValueAtTime(-0.9, t); p.pan.linearRampToValueAtTime(0.9, t + 5); } else lp.connect(bed.out);
    const w = g(0.3); lp.connect(w); w.connect(bed.wet);
    for (let i = 0; i < 18; i++) {
      const tt = t + i * 0.27 + (i % 2 ? 0.07 : 0), a = Math.sin(Math.PI * (i + 0.5) / 18);
      modal(tt, head, rr(700, 900), [[1, 0.5, 0.05], [2.3, 0.2, 0.03]], { gain: a });
      burst(tt, head, { type: 'bandpass', f: 1800, q: 1.5, a: 0.0005, d: 0.02, gain: 0.3 * a });
    }
    burst(t, head, { kind: 'brown', type: 'lowpass', f: 220, a: 2.2, d: 2.6, hold: 0.4, gain: 1.4 });
    free(head, t + 7);
  }, 6);
  bed.every(20, 40, t => {  // a shop door bell
    const out = bed.emit(rr(-0.8, 0.8), 5000, 0.35, 0.025);
    for (let i = 0; i < 4; i++) modal(t + i * rr(0.06, 0.1), out, rr(2100, 2400), BELL_SMALL, { gain: rr(0.4, 0.8) });
  }, 12);
};
BEDS.factory = bed => {
  bed.loop('brown', 'bandpass', 95, 2.5, 0.42, 0.1);
  bed.loop('pink', 'bandpass', 2600, 0.8, 0.008, 0.2);
  const drone = C.createOscillator(); drone.type = 'sawtooth'; drone.frequency.value = 49;
  const dl = filt('lowpass', 170, 0.8), dg = g(0.018); drone.connect(dl); dl.connect(dg); dg.connect(bed.out);
  drone.start(); bed.srcs.push(drone);
  bed.every(1.58, 1.62, t => {  // the drop press
    const out = bed.emit(0.25, 2400, 0.35, 0.5);
    thump(t, out, 62, 34, 0.26, 0.5);
    modal(t + 0.01, out, 420, [[1, 0.12, 0.22], [2.4, 0.07, 0.13], [3.7, 0.03, 0.08]], { gain: 1 });
  }, 0.3);
  bed.every(0.39, 0.41, t => burst(t, bed.emit(-0.3, 3000, 0.1, 0.25), { type: 'bandpass', f: 1500, q: 2, a: 0.001, d: 0.02, gain: 0.05 }));
  bed.every(3, 8, t => {   // a smith at the anvil, across the yard
    const out = bed.emit(rr(-0.8, 0.8), 3200, 0.55, 0.035), f = rr(950, 1250), n = 2 + ((rnd() * 3) | 0);
    for (let i = 0; i < n; i++) modal(t + i * 0.42, out, f, [[1, 0.3, 0.6], [2.76, 0.14, 0.4], [5.4, 0.05, 0.2], [8.9, 0.02, 0.1]], { gain: i === n - 1 ? 1 : 0.7 });
  });
  bed.every(12, 26, t => burst(t, bed.emit(rr(-0.5, 0.5), 7000, 0.3, 0.03), { type: 'highpass', f: 3200, q: 0.5, a: 0.3, hold: rr(0.6, 1.4), d: 1, gain: 0.5 }));
  bed.every(70, 140, t => {   // the shift whistle, far off
    const out = bed.emit(rr(-0.4, 0.4), 2400, 0.8, 0.012), dur = rr(1.6, 2.4);
    for (const f of [440, 554, 659]) {
      const os = C.createOscillator(); os.type = 'triangle'; os.frequency.setValueAtTime(f * 0.97, t); os.frequency.linearRampToValueAtTime(f, t + 0.25);
      const gn = g(0); os.connect(gn); gn.connect(out); const e = envHold(gn.gain, t, 0.25, 0.3, dur, 0.6); os.start(t); os.stop(e);
    }
  }, 25);
};
function dropsBuffer(secs, rate) {
  return renderBuf(secs, (d, sr, n) => {
    for (let k = 0; k < rate * secs; k++) {
      const pos = (rnd() * n) | 0, f = rr(1600, 5200), dec = rr(0.002, 0.009) * sr, amp = Math.pow(rnd(), 2.2) * 0.45, len = dec * 5;
      for (let i = 0; i < len; i++) d[(pos + i) % n] += amp * Math.sin(2 * Math.PI * f * (1 - 0.15 * i / len) * i / sr) * Math.exp(-i / dec);
    }
  });
}
BEDS.rain = bed => {
  const body = bed.loop('pink', 'highpass', 480, 0.5, 0.15, 0.25);
  const lp = filt('lowpass', 7000, 0.5); body.gain.disconnect(); body.gain.connect(lp); lp.connect(bed.out);
  bed.loop('brown', 'lowpass', 320, 0.5, 0.16, 0.1);
  for (const [pan, rate] of [[-0.6, 1], [0.6, 0.93]]) {
    const s = bufSrc(dropsBuffer(5, 55), true); s.playbackRate.value = rate;
    const gn = g(0.22), p = panNode(pan); s.connect(gn); if (p) { gn.connect(p); p.connect(bed.out); } else gn.connect(bed.out);
    s.start(C.currentTime, rnd() * 4); bed.srcs.push(s);
  }
  bed.every(3, 7, t => body.gain.gain.setTargetAtTime(rr(0.11, 0.19), t, 1.5));
  bed.every(0.6, 1.4, t => {
    const out = bed.emit(-0.45, 0, 0.3, 0.035), f = rr(900, 1300);
    tone(t, out, f, { fEnd: f * 0.68, fTime: 0.03, a: 0.001, d: 0.06, gain: 0.5 });
  });
  bed.every(35, 80, t => {    // thunder rolling round the hills
    const out = bed.emit(rr(-0.5, 0.5), 0, 0.5, 0.4), dur = rr(3, 5);
    burst(t, out, { kind: 'brown', type: 'lowpass', f: 160, q: 0.6, a: 0.9, hold: dur * 0.4, d: dur * 0.6, gain: 0.5 });
    burst(t + rr(0.3, 0.8), out, { kind: 'brown', type: 'lowpass', f: 240, q: 0.6, a: 0.4, d: 1.4, gain: 0.3 });
  }, 14);
};
BEDS.night = bed => {
  const wind = bed.loop('pink', 'bandpass', 500, 1.3, 0.03, 0.3);
  bed.every(4, 9, t => { wind.filter.frequency.setTargetAtTime(rr(260, 900), t, 2); wind.gain.gain.setTargetAtTime(rr(0.015, 0.05), t, 2); });
  bed.every(1.2, 3.2, t => lap(t, bed.emit(rr(-0.8, 0.8), 1800, 0.2), rr(0.03, 0.06)));
  for (const [f, per, pan] of [[3900, 0.82, -0.5], [4250, 0.95, 0.55]]) {
    const os = C.createOscillator(); os.frequency.value = f; const gn = g(0), p = panNode(pan);
    os.connect(gn); if (p) { gn.connect(p); p.connect(bed.out); } else gn.connect(bed.out);
    os.start(); bed.srcs.push(os);
    let quiet = 0;
    bed.every(per * 0.97, per * 1.03, t => {
      if (quiet > 0) { quiet--; return; }
      if (rnd() < 0.06) { quiet = 3 + ((rnd() * 6) | 0); return; }
      for (let i = 0; i < 3; i++) { const tt = t + i * 0.045; gn.gain.setValueAtTime(0, tt); gn.gain.linearRampToValueAtTime(0.0055, tt + 0.008); gn.gain.linearRampToValueAtTime(0, tt + 0.03); }
    });
  }
  bed.every(45, 90, t => {   // St. Aldric's strikes
    const out = bed.emit(rr(-0.3, 0.3), 1800, 0.7, 0.06), n = 1 + ((rnd() * 3) | 0);
    for (let i = 0; i < n; i++) modal(t + i * 2.4, out, 196, [[0.5, 0.25, 4], [1, 0.35, 3], [1.19, 0.2, 2.5], [1.5, 0.12, 2], [2, 0.1, 1.5], [2.5, 0.05, 1], [3, 0.04, 0.8]], { gain: 1, detune: 2 });
  }, 8);
  bed.every(25, 60, t => {    // a tawny owl on the cathedral roof
    const out = bed.emit(rr(-0.7, 0.7), 1500, 0.55, 0.03);
    const hoot = (tt, d, f) => tone(tt, out, f, { fEnd: f * 0.94, fTime: d, a: 0.05, hold: d * 0.5, d: d * 0.5, gain: 0.5 });
    hoot(t, 0.45, 380); hoot(t + 1.3, 0.18, 400); hoot(t + 1.6, 0.6, 385);
  }, 15);
  bed.every(60, 120, t => foghorn(t, bed.emit(0.2, 0, 0.8, 1), 0.035), 30);
};

/* ================================================================ LIVE CONTROL */
const MUS = { deck: null, theme: null, phase: 'expansion' };
const LIVE_BEDS = {};
let timer = null;
function tick() {
  if (!LIVE || LIVE.ctx.state !== 'running') return;
  C = LIVE.ctx; R = LIVE;
  const la = (typeof document !== 'undefined' && document.hidden) ? 1.6 : 0.3, h = C.currentTime + la;
  try {
    if (MUS.deck) MUS.deck.schedule(h);
    for (const k in LIVE_BEDS) LIVE_BEDS[k].schedule(h);
  } catch (e) { console.error('[PorthavenAudio]', e); }
}
let resumeAsked = 0;
function ready() { return !!(LIVE && LIVE.ctx.state === 'running'); }
function sfxReady() {   // also allow the click that started the audio to be heard (context still resuming)
  if (!LIVE) return false;
  const s = LIVE.ctx.state;
  return s === 'running' || (s === 'suspended' && Date.now() - resumeAsked < 400);
}
function init() {
  if (!AC) return Promise.resolve('unsupported');
  if (!LIVE) {
    let ctx;
    try { ctx = new AC({ latencyHint: 'interactive' }); } catch (e) { ctx = new AC(); }
    LIVE = makeRig(ctx, true);
    applyVolumes(0.01);
    timer = setInterval(tick, 50);
    ctx.onstatechange = () => { if (ctx.state === 'running') applyWanted(); };
  }
  C = LIVE.ctx; R = LIVE;
  if (silent()) return Promise.resolve(LIVE.ctx.state);   // nothing to hear: the context rests until sound comes back
  if (LIVE.ctx.state !== 'running') resumeAsked = Date.now();
  const p = LIVE.ctx.state === 'running' ? Promise.resolve() : LIVE.ctx.resume();
  return Promise.resolve(p).catch(() => {}).then(() => { if (LIVE.ctx.state === 'running') applyWanted(); return LIVE.ctx.state; });
}
function applyWanted() {
  C = LIVE.ctx; R = LIVE;
  if ((WANT.theme || null) !== (MUS.theme || null) || (MUS.deck && MUS.deck.phase !== WANT.phase)) setMusic(WANT.theme, WANT.phase);
  for (const k in WANT.beds) setBed(k, WANT.beds[k]);
}
function resolveTheme(t) {
  if (t == null || t === false) return null;
  const n = norm(t); if (!n || n === 'off' || n === 'none' || n === 'stop') return null;
  if (THEMES[n]) return n; if (THEME_ALIAS[n]) return THEME_ALIAS[n];
  console.warn('[PorthavenAudio] unknown theme:', t); return undefined;
}
function resolvePhase(p) { const n = norm(p); return PHASES.indexOf(n) >= 0 ? n : null; }
function setMusic(theme, phase) {
  if (!ready()) return;
  C = LIVE.ctx; R = LIVE;
  if (theme === MUS.theme && MUS.deck) { if (MUS.deck.phase !== phase) MUS.deck.setPhase(phase); return; }
  const had = MUS.deck;
  if (had) { had.stop(theme ? 1.4 : 2.4); }
  MUS.deck = null; MUS.theme = theme;
  if (theme) {
    MUS.deck = createDeck(theme, phase, C.currentTime + (had ? 0.9 : 0.08));
    MUS.deck.schedule(C.currentTime + 0.3);
  }
}
function setBed(name, level) {
  if (!ready()) return;
  C = LIVE.ctx; R = LIVE;
  let bed = LIVE_BEDS[name];
  if (level <= 0.001) { if (bed) { bed.stop(1.8); delete LIVE_BEDS[name]; } return; }
  if (!bed) { bed = LIVE_BEDS[name] = createBed(name); }
  bed.setLevel(level);
}

/* ---- auto-start on the first input in the page ---- */
if (typeof document !== 'undefined') {
  const first = () => { init(); };
  ['pointerdown', 'keydown', 'touchend'].forEach(ev => document.addEventListener(ev, first, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && LIVE && !silent() && LIVE.ctx.state !== 'running' && LIVE.ctx.state !== 'closed') LIVE.ctx.resume().catch(() => {}); });
}

/* ================================================================ OFFLINE ANALYSIS (dev tool) */
/* analyse({kind:'sfx'|'music'|'ambience', name, opts, phase, secs, solo}) -> {peakDb, rmsDb, hfDb, secs}
   Renders without the safety compressor, at unity bus gain, so levels are the raw mix. hfDb is the
   level of everything above 4 kHz relative to the whole (a harshness check). */
function analyse(spec) {
  if (!OAC) return Promise.reject(new Error('no OfflineAudioContext'));
  spec = spec || {};
  const sr = 44100, secs = spec.secs || (spec.kind === 'sfx' || !spec.kind ? 4 : 20);
  const off = new OAC(2, Math.ceil(secs * sr), sr);
  const pc0 = C, pr0 = R;
  try {
    const rig = makeRig(off, false);
    const merger = off.createChannelMerger(2), hp = off.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 4000; hp.Q.value = 0.7;
    const hp2 = off.createBiquadFilter(); hp2.type = 'highpass'; hp2.frequency.value = 4000; hp2.Q.value = 0.7;
    rig.master.connect(merger, 0, 0); rig.master.connect(hp); hp.connect(hp2); hp2.connect(merger, 0, 1); merger.connect(off.destination);
    if (spec.kind === 'music') {
      const deck = createDeck(resolveTheme(spec.name) || 'desk', resolvePhase(spec.phase) || 'expansion', 0.05);
      if (spec.solo) for (const s of STEMS) if (s !== spec.solo) { const p = deck.stems[s].gain; p.cancelScheduledValues(0); p.setValueAtTime(0, 0); }
      deck.intro = 0; deck.schedule(secs);
    } else if (spec.kind === 'ambience') {
      const bed = createBed(spec.name); bed.out.gain.value = BED_BASE[spec.name] || 1; bed.wetOut.gain.value = BED_BASE[spec.name] || 1; bed.schedule(secs);
    } else {
      const d = resolveSfx(spec.name); if (!d) throw new Error('unknown sfx ' + spec.name);
      d.lastT = -9; playSfx(d.name, Object.assign({ force: true }, spec.opts || {}), 0.02);
    }
  } finally { C = pc0; R = pr0; }
  return off.startRendering().then(buf => {
    const a = buf.getChannelData(0), h = buf.getChannelData(1);
    let pk = 0, s = 0, sh = 0, n = 0, lastLoud = 0;
    for (let i = 0; i < a.length; i++) { const x = Math.abs(a[i]); if (x > pk) pk = x; if (x > 0.001) { s += a[i] * a[i]; sh += h[i] * h[i]; n++; lastLoud = i; } }
    const tdb = x => x > 0 ? Math.round(20 * Math.log10(x) * 10) / 10 : -120;
    return { name: spec.name, peakDb: tdb(pk), rmsDb: tdb(Math.sqrt(s / Math.max(1, n))), hfDb: s > 0 ? tdb(Math.sqrt(sh / s)) : -120, secs: Math.round(lastLoud / sr * 100) / 100 };
  });
}

/* ================================================================ PUBLIC API */
const API = {
  init,
  sfx(name, opts) {
    if (!sfxReady()) return null;  // UI sounds before the first input are dropped, not queued
    C = LIVE.ctx; R = LIVE;
    try { return playSfx(name, opts); } catch (e) { console.error('[PorthavenAudio] sfx', name, e); return null; }
  },
  ambience(name, level) {
    if (name && typeof name === 'object') { for (const k in name) API.ambience(k, name[k]); return; }
    const n = norm(name);
    if (!n || n === 'off' || n === 'none' || n === 'stop') { for (const k in WANT.beds) WANT.beds[k] = 0; for (const k in LIVE_BEDS) setBed(k, 0); return; }
    if (!BEDS[n]) { console.warn('[PorthavenAudio] unknown ambience:', name); return; }
    const lv = level == null ? 1 : clamp(+level || 0, 0, 1);
    WANT.beds[n] = lv; setBed(n, lv);
  },
  music(theme, phase) {
    const th = resolveTheme(theme); if (th === undefined) return;
    const ph = phase == null ? WANT.phase : resolvePhase(phase);
    if (phase != null && !ph) console.warn('[PorthavenAudio] unknown phase:', phase);
    WANT.theme = th; WANT.phase = ph || WANT.phase;
    setMusic(WANT.theme, WANT.phase);
  },
  setVolumes(v) {
    v = v || {};
    for (const k of ['master', 'music', 'ambience', 'sfx']) if (v[k] != null && isFinite(+v[k])) VOL[k] = clamp(+v[k], 0, 1);
    applyVolumes();
    return Object.assign({}, VOL);
  },
  mute(on) { MUTED = on == null ? !MUTED : !!on; applyVolumes(0.08); return MUTED; },
  duck(db, secs) { if (ready()) { C = LIVE.ctx; R = LIVE; duckNow(db == null ? -6 : db, secs); } },
  stopAll() { API.music(null); API.ambience('off'); },
  list() {
    return {
      sfx: Object.keys(SFX).map(k => ({ name: k, group: SFX[k].group, desc: SFX[k].desc, variants: SFX[k].n })),
      ambience: Object.keys(BEDS).map(k => ({ name: k, desc: BED_INFO[k] })),
      themes: Object.keys(THEMES).map(k => ({ name: k, title: THEMES[k].title, desc: THEMES[k].desc, meter: THEMES[k].meter, bpm: THEMES[k].bpm })),
      phases: PHASES.slice(), stems: STEMS.slice(),
      phaseMix: JSON.parse(JSON.stringify(PHASE_MIX))
    };
  },
  getState() {
    const st = { context: LIVE ? LIVE.ctx.state : 'none', sampleRate: LIVE ? LIVE.ctx.sampleRate : 0, muted: MUTED, volumes: Object.assign({}, VOL),
      music: { theme: WANT.theme, phase: WANT.phase, now: null, stems: null }, ambience: {} };
    for (const k in WANT.beds) if (WANT.beds[k] > 0) st.ambience[k] = WANT.beds[k];
    const d = MUS.deck;
    if (d && LIVE) {
      const now = LIVE.ctx.currentTime; let cur = null;
      for (const e of d.timeline) if (e.t <= now) cur = e;
      st.music.now = cur; st.music.stems = Object.assign({}, d.levels);
    }
    return st;
  },
  meter() {
    if (!LIVE || !LIVE.analyser) return { peakDb: -120, rmsDb: -120, reductionDb: 0 };
    const a = LIVE.analyser, buf = new Float32Array(a.fftSize); a.getFloatTimeDomainData(buf);
    let pk = 0, s = 0; for (let i = 0; i < buf.length; i++) { const x = Math.abs(buf[i]); if (x > pk) pk = x; s += buf[i] * buf[i]; }
    const r = LIVE.comp ? (typeof LIVE.comp.reduction === 'number' ? LIVE.comp.reduction : (LIVE.comp.reduction && LIVE.comp.reduction.value) || 0) : 0;
    return { peakDb: pk > 0 ? 20 * Math.log10(pk) : -120, rmsDb: s > 0 ? 10 * Math.log10(s / buf.length) : -120, reductionDb: r };
  },
  analyse,
  version: '1.0'
};
global.PorthavenAudio = API;
})(typeof window !== 'undefined' ? window : this);
