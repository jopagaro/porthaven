/* Lien & Ledger: engraved banknote portraits.
 * window.PorthavenPortraits.draw(ctx, id, size, {ink, paper, frame:'oval'|'card'|'chip', ring, label})
 * Everything is drawn procedurally on a 2D canvas: swelling intaglio lines whose
 * width follows a lit tone field, cross-hatching in the shadows, stipple in the lights.
 * Portrait space is 100 x 125 units (the oval vignette); the frame decides the crop. */
(function (global) {
  'use strict';

  /* ------------------------------------------------------------------ light */
  const LV = (function () { const v = [-0.52, -0.6, 0.62], m = Math.hypot(v[0], v[1], v[2]); return [v[0] / m, v[1] / m, v[2] / m]; })();
  const OV = { cx: 50, cy: 62.5, rx: 46, ry: 58.5 };
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const lerp = (a, b, t) => a + (b - a) * t;

  /* --------------------------------------------------------------- geometry */
  // Catmull-Rom through points; a point [x,y,1] is a sharp corner.
  function cr(pts, closed, seg) {
    seg = seg || 10;
    const n = pts.length, out = [];
    if (n < 2) return pts.map(p => [p[0], p[1]]);
    const get = i => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
    const last = closed ? n : n - 1;
    for (let i = 0; i < last; i++) {
      const p0 = get(i - 1), p1 = get(i), p2 = get(i + 1), p3 = get(i + 2);
      const k1 = p1[2] ? 0 : 1, k2 = p2[2] ? 0 : 1;
      const c1x = p1[0] + (p2[0] - p0[0]) / 6 * k1, c1y = p1[1] + (p2[1] - p0[1]) / 6 * k1;
      const c2x = p2[0] - (p3[0] - p1[0]) / 6 * k2, c2y = p2[1] - (p3[1] - p1[1]) / 6 * k2;
      const s = (p1[2] && p2[2]) ? 1 : seg;
      for (let j = 0; j < s; j++) {
        const t = j / s, u = 1 - t;
        out.push([u * u * u * p1[0] + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * p2[0],
          u * u * u * p1[1] + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * p2[1]]);
      }
    }
    if (!closed) out.push([pts[n - 1][0], pts[n - 1][1]]);
    return out;
  }
  function shp(poly) {
    const p = new Path2D();
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < poly.length; i++) {
      const q = poly[i];
      if (i) p.lineTo(q[0], q[1]); else p.moveTo(q[0], q[1]);
      if (q[0] < x0) x0 = q[0]; if (q[0] > x1) x1 = q[0]; if (q[1] < y0) y0 = q[1]; if (q[1] > y1) y1 = q[1];
    }
    p.closePath();
    return { p, bb: [x0, y0, x1, y1], poly };
  }
  const S = pts => shp(cr(pts, true));
  const Lp = pts => shp(pts.map(q => [q[0], q[1]]));
  function E(cx, cy, rx, ry, rot) {
    rot = rot || 0; const c = Math.cos(rot), s = Math.sin(rot), pts = [];
    for (let i = 0; i < 56; i++) { const a = i / 56 * Math.PI * 2, x = Math.cos(a) * rx, y = Math.sin(a) * ry; pts.push([cx + x * c - y * s, cy + x * s + y * c]); }
    return shp(pts);
  }
  function U() {
    const p = new Path2D(); let bb = [1e9, 1e9, -1e9, -1e9];
    for (const s of arguments) { if (!s) continue; p.addPath(s.p); bb = [Math.min(bb[0], s.bb[0]), Math.min(bb[1], s.bb[1]), Math.max(bb[2], s.bb[2]), Math.max(bb[3], s.bb[3])]; }
    return { p, bb };
  }
  // mirror a right-hand half outline (top centre -> bottom centre) about x = ax
  function sym(ax, half) {
    const back = half.slice(1, -1).reverse().map(q => [2 * ax - q[0], q[1], q[2]]);
    return half.concat(back);
  }
  const mir = (ax, pts) => pts.map(q => [2 * ax - q[0], q[1], q[2]]);

  /* ------------------------------------------------------------------- tone */
  // tone field: base + k*(1 - lambert on an ellipsoid) + gaussian blobs + extra fn
  function T(o) {
    const e = o.e, bl = o.bl || [], b = o.b || 0, k = o.k || 0, f = o.f;
    return function (x, y) {
      let t = b;
      if (e) {
        let nx = (x - e[0]) / e[2], ny = (y - e[1]) / e[3];
        let r2 = nx * nx + ny * ny;
        if (r2 > 1) { const r = Math.sqrt(r2); nx /= r; ny /= r; r2 = 1; }
        const nz = Math.sqrt(1 - r2);
        const l = nx * LV[0] + ny * LV[1] + nz * LV[2];
        t += k * (1 - (l > 0 ? l : 0));
      }
      for (let i = 0; i < bl.length; i++) {
        const q = bl[i], dx = x - q[0], dy = y - q[1];
        t += q[3] * Math.exp(-(dx * dx + dy * dy) / (q[2] * q[2]));
      }
      if (f) t += f(x, y);
      return t;
    };
  }

  /* ---------------------------------------------------------------- drawing */
  // parallel swelling lines across a bounding box (clip is set by the caller).
  // o.wrap = [cx, cy, r, _, amp] bows every line by the same amount over a dome centred
  // on (cx, cy), so the lines turn round a cheek without bunching up on one side.
  const FADE = [0.12, 0.3, 0.52, 0.76, 1];
  function hatch(R, bb, tone, o) {
    const sp = R.sp * (o.sp || 1);
    const a = (o.a || 0) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
    const x0 = bb[0] - sp, y0 = bb[1] - sp, x1 = bb[2] + sp, y1 = bb[3] + sp;
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const bend = o.bend || 0, wr = o.wrap;
    const R0 = Math.hypot(x1 - x0, y1 - y0) / 2 + Math.abs(bend) + (wr ? Math.abs(wr[4]) : 0);
    const step = Math.max(sp * 0.45, R.dev * 1.5);
    const th = o.th || 0, span = 1 - th, wmax = (o.wmax || 0.9) * sp, g = o.g || 1;
    const minW = R.dev * 0.55, NB = FADE.length - 1;
    const paths = FADE.map(() => new Path2D());
    let up = [], dn = [], bk = NB, cur = -1;
    function flush() {
      if (up.length >= 4) {
        const path = paths[cur];
        path.moveTo(up[0], up[1]);
        for (let i = 2; i < up.length; i += 2) path.lineTo(up[i], up[i + 1]);
        for (let i = dn.length - 2; i >= 0; i -= 2) path.lineTo(dn[i], dn[i + 1]);
        path.closePath();
      }
      up = []; dn = []; cur = -1;
    }
    // a point on line v at parameter u, with the bend and the dome wrap applied
    const P = (u, v, out) => {
      const q = u / R0, vv = v + bend * (1 - q * q);
      let x = cx + u * dx + vv * nx, y = cy + u * dy + vv * ny;
      if (wr) { const eu = ((x - wr[0]) * dx + (y - wr[1]) * dy) / wr[2]; if (eu > -1 && eu < 1) { const k = 1 - eu * eu, d = wr[4] * k * k; x += nx * d; y += ny * d; } }
      out[0] = x; out[1] = y;
    };
    const p = [0, 0], pa = [0, 0], pb = [0, 0], hstep = step * 0.5;
    const phase = ((o.ph || 0) % 1) * sp;
    for (let v = -R0 + phase; v <= R0; v += sp) {
      for (let u = -R0; u <= R0 + 1e-6; u += step) {
        P(u, v, p); const x = p[0], y = p[1];
        if (x < x0 || x > x1 || y < y0 || y > y1) { flush(); continue; }
        let t = (tone(x, y) - th) / span;
        if (t <= 0.01) { flush(); continue; }
        if (t > 1) t = 1;
        let w = wmax * (g === 1 ? t : Math.pow(t, g));
        // below a device pixel, keep the line at minimum width and fade it instead
        bk = NB;
        if (w < minW) { bk = Math.min(NB - 1, Math.floor(w / minW * NB)); w = minW; }
        if (cur !== -1 && bk !== cur) {
          // continue the stroke into the new bucket from the same point
          const lx = up[up.length - 2], ly = up[up.length - 1], mx = dn[dn.length - 2], my = dn[dn.length - 1];
          flush(); up.push(lx, ly); dn.push(mx, my);
        }
        cur = bk;
        P(u - hstep, v, pa); P(u + hstep, v, pb);
        let tx = pb[0] - pa[0], ty = pb[1] - pa[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        const hx = -ty * w / 2, hy = tx * w / 2;
        up.push(x + hx, y + hy); dn.push(x - hx, y - hy);
      }
      flush();
    }
    const c = R.ctx, ga = c.globalAlpha;
    for (let i = 0; i <= NB; i++) { c.globalAlpha = ga * FADE[i]; c.fill(paths[i]); }
    c.globalAlpha = ga;
  }
  // a family of strands (hair, beards): curveAt(e) gives the control points of the strand
  // at e in 0..1; each strand swells with the tone and never grows wider than the gap
  // to its neighbours, so converging locks darken without clotting into a blot
  function strands(R, clip, curveAt, n, tone, o) {
    o = o || {};
    const c = R.ctx; c.save(); if (clip) c.clip(clip.p); c.fillStyle = o.col || R.ink;
    if (o.alpha) c.globalAlpha = o.alpha;
    const wmax = (o.wmax || 0.85) * R.sp, minW = R.dev * 0.55, NB = FADE.length - 1, seg = o.seg || 12;
    const paths = FADE.map(() => new Path2D()), lines = [];
    for (let j = 0; j <= n + 1; j++) lines.push(cr(curveAt(j / (n + 1)), false, seg));
    for (let j = 1; j <= n; j++) {
      const L = lines[j], A = lines[j - 1], B = lines[j + 1], m = L.length;
      let up = [], dn = [], cur = -1;
      const flush = () => {
        if (up.length >= 4) { const pa = paths[cur]; pa.moveTo(up[0], up[1]); for (let i = 2; i < up.length; i += 2) pa.lineTo(up[i], up[i + 1]); for (let i = dn.length - 2; i >= 0; i -= 2) pa.lineTo(dn[i], dn[i + 1]); pa.closePath(); }
        up = []; dn = []; cur = -1;
      };
      for (let i = 0; i < m; i++) {
        const x = L[i][0], y = L[i][1];
        let t = tone(x, y) * Math.min(1, (i + 1) / (m * 0.1), (m - i) / (m * 0.14));
        if (t <= 0.02) { flush(); continue; }
        const gap = Math.min(Math.hypot(A[i][0] - x, A[i][1] - y), Math.hypot(B[i][0] - x, B[i][1] - y));
        let w = Math.min(wmax * Math.min(t, 1.1), gap * 0.78), bk = NB;
        if (w < minW) { bk = Math.min(NB - 1, Math.floor(w / minW * NB)); w = minW; }
        if (cur !== -1 && bk !== cur) { const lx = up[up.length - 2], ly = up[up.length - 1], mx = dn[dn.length - 2], my = dn[dn.length - 1]; flush(); up.push(lx, ly); dn.push(mx, my); }
        cur = bk;
        const p0 = L[Math.max(0, i - 1)], p1 = L[Math.min(m - 1, i + 1)];
        let tx = p1[0] - p0[0], ty = p1[1] - p0[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
        up.push(x - ty * w / 2, y + tx * w / 2); dn.push(x + ty * w / 2, y - tx * w / 2);
      }
      flush();
    }
    const ga = c.globalAlpha;
    for (let i = 0; i <= NB; i++) { c.globalAlpha = ga * FADE[i]; c.fill(paths[i]); }
    c.restore();
  }
  // how many strands fit across a span (in portrait units) at this size
  const strandCount = (R, span, k) => Math.round(clamp(span / (R.sp * (k || 1)), 3, 40));
  // stipple dots between lines for the lightest flesh tones
  function stipple(R, bb, tone, o) {
    if (!R.lod) return;
    const sp = R.sp * (o.sp || 1);
    const a = (o.a || 0) * Math.PI / 180, dx = Math.cos(a), dy = Math.sin(a), nx = -dy, ny = dx;
    const x0 = bb[0], y0 = bb[1], x1 = bb[2], y1 = bb[3], cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    const R0 = Math.hypot(x1 - x0, y1 - y0) / 2 + Math.abs(o.bend || 0), bend = o.bend || 0;
    const path = new Path2D(), lo = o.lo || 0.05, hi = o.hi || 0.3;
    for (let v = -R0 + sp / 2; v <= R0; v += sp) {
      let k = 0;
      for (let u = -R0; u <= R0; u += sp * 0.9, k++) {
        const q = u / R0, uu = u + ((k + (v / sp | 0)) % 2) * sp * 0.45;
        const x = cx + uu * dx + (v + bend * (1 - q * q)) * nx, y = cy + uu * dy + (v + bend * (1 - q * q)) * ny;
        if (x < x0 || x > x1 || y < y0 || y > y1) continue;
        const t = tone(x, y);
        if (t < lo || t > hi) continue;
        const r = Math.max(R.dev * 0.42, sp * 0.16 * Math.sqrt((t - lo) / (hi - lo)));
        path.moveTo(x + r, y); path.arc(x, y, r, 0, Math.PI * 2);
      }
    }
    R.ctx.fill(path);
  }
  // a shaded region: knock out to paper, then hatch layers
  function region(R, s, o) {
    const c = R.ctx;
    c.save();
    if (o.knock !== false) { c.fillStyle = R.paper; c.fill(s.p); }
    c.clip(s.p);
    c.fillStyle = R.ink;
    const tone = o.t;
    if (o.solid) { c.globalAlpha = o.solid; c.fill(s.p); c.globalAlpha = 1; }
    hatch(R, s.bb, tone, { a: o.a || 0, bend: o.bend || 0, sp: o.sp, wmax: o.wmax, g: o.g, wrap: o.wrap });
    if (o.x !== undefined && o.x !== null) hatch(R, s.bb, tone, { a: o.x, bend: o.xb !== undefined ? o.xb : -(o.bend || 0) * 0.6, th: o.xt || 0.45, sp: (o.sp || 1) * (o.xs || 1), wmax: 0.7, ph: 0.5, wrap: o.xwrap || null });
    if (o.x2 !== undefined && o.x2 !== null && R.lod) hatch(R, s.bb, tone, { a: o.x2, th: o.x2t || 0.72, sp: o.sp, wmax: 0.6, ph: 0.25 });
    if (o.dots) stipple(R, s.bb, tone, { a: o.a || 0, bend: o.bend || 0, sp: o.sp, lo: o.dlo, hi: o.dhi });
    if (o.after) o.after(c);
    c.restore();
    if (o.edge) { c.save(); c.strokeStyle = R.ink; c.lineJoin = 'round'; c.lineWidth = Math.max(o.edge, R.dev * 0.6); c.stroke(s.p); c.restore(); }
  }
  // an overlay of extra lines (cast shadows); no knock-out
  function shade(R, s, tone, a, o) {
    o = o || {};
    const c = R.ctx; c.save(); c.clip(s.p); c.fillStyle = R.ink;
    hatch(R, s.bb, tone, { a: a, bend: o.bend || 0, sp: o.sp, wmax: o.wmax || 0.7, th: o.th || 0, ph: o.ph === undefined ? 0.5 : o.ph });
    c.restore();
  }
  function paperFill(R, s) { R.ctx.fillStyle = R.paper; R.ctx.fill(s.p); }
  function inkFill(R, s, alpha) { const c = R.ctx; c.save(); c.globalAlpha = alpha || 1; c.fillStyle = R.ink; c.fill(s.p); c.restore(); }
  // tapered stroke along a smooth curve; w = number | [w0, wmid, w1]
  function line(R, pts, w, o) {
    o = o || {};
    const poly = cr(pts, false, 12);
    if (poly.length < 2) return;
    const ws = Array.isArray(w) ? w : [w * 0.35, w, w * 0.35];
    const min = (o.min !== undefined ? o.min : 0.8) * R.dev * (R.fpx || 1);
    const len = [0];
    for (let i = 1; i < poly.length; i++) len.push(len[i - 1] + Math.hypot(poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]));
    const L = len[len.length - 1] || 1;
    const A = [], B = [];
    for (let i = 0; i < poly.length; i++) {
      const s = len[i] / L;
      const ww = s < 0.5 ? lerp(ws[0], ws[1], Math.sin(s * Math.PI)) : lerp(ws[2], ws[1], Math.sin(s * Math.PI));
      const hw = Math.max(ww * R.fw, min) / 2;
      const p0 = poly[Math.max(0, i - 1)], p1 = poly[Math.min(poly.length - 1, i + 1)];
      let tx = p1[0] - p0[0], ty = p1[1] - p0[1]; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
      A.push([poly[i][0] - ty * hw, poly[i][1] + tx * hw]); B.push([poly[i][0] + ty * hw, poly[i][1] - tx * hw]);
    }
    const p = new Path2D(); p.moveTo(A[0][0], A[0][1]);
    for (let i = 1; i < A.length; i++) p.lineTo(A[i][0], A[i][1]);
    for (let i = B.length - 1; i >= 0; i--) p.lineTo(B[i][0], B[i][1]);
    p.closePath();
    const c = R.ctx; c.save(); c.fillStyle = o.col || R.ink; if (o.alpha) c.globalAlpha = o.alpha; c.fill(p); c.restore();
  }
  function dot(R, x, y, r, col) { const c = R.ctx; c.beginPath(); c.arc(x, y, Math.max(r, R.dev * 0.5), 0, Math.PI * 2); c.fillStyle = col || R.ink; c.fill(); }
  // concentric/flow lines inside a clip: draw a family of curves
  function flow(R, s, curves, w, o) {
    o = o || {};
    const c = R.ctx; c.save(); if (s) c.clip(s.p);
    for (const cv of curves) line(R, cv, w, o);
    c.restore();
  }

  /* -------------------------------------------------------------- the head */
  function mkHead(h) {
    const th = h.turn || 0, cs = Math.cos(th), sn = Math.sin(th), rl = h.roll || 0, rc = Math.cos(rl), rs = Math.sin(rl);
    const pcx = h.cx, pcy = h.cy + h.ry * 0.9;
    const rot = (x, y) => { if (!rl) return [x, y]; const dx = x - pcx, dy = y - pcy; return [pcx + dx * rc - dy * rs, pcy + dx * rs + dy * rc]; };
    // feature on the face surface (rotated sphere)
    const F = (xn, yn, zx, zo) => {
      const z = zo !== undefined ? zo : Math.sqrt(Math.max(0, 1 - xn * xn - 0.45 * yn * yn));
      return rot(h.cx + (xn * cs + (z + (zx || 0)) * sn) * h.rx, h.cy + yn * h.ry);
    };
    // point for outlines: silhouette keeps width, the face part shifts with the turn
    const O = (xn, yn, zf) => rot(h.cx + (xn + (zf || 0) * sn) * h.rx, h.cy + yn * h.ry);
    const Hd = (xn, yn, c) => { const p = O(xn, yn, 0); if (c) p.push(1); return p; };
    return Object.assign({}, h, { F, O, Hd, cs, sn, rot });
  }

  // the right half of the face silhouette as [xn, yn, zf] (zf: how far the point rides the turn)
  function jawR(H) {
    const jw = H.jaw || 0.86, cw = H.chin || 0.55, jl = H.jowl || 0, cl = H.chinLen || 0;
    return [[0, -1, 0], [0.52, -0.91, 0], [0.84, -0.62, 0], [0.96, -0.24, 0], [1, 0.02, 0.02], [0.965 + jl * 0.05, 0.24, 0.06], [0.85 * jw + jl * 0.1, 0.55 + jl * 0.06, 0.24],
      [0.32 + 0.42 * cw + jl * 0.12, 0.84 + jl * 0.05 + cl * 0.6, 0.44], [0.1 + 0.3 * cw, 0.98 + cl, 0.56], [0, 1.01 + cl, 0.6]];
  }
  function faceOutline(H) {
    const R = jawR(H);
    const half = R.map(q => H.O(q[0], q[1], q[2]));
    const left = R.slice(1, -1).reverse().map(q => H.O(-q[0], q[1], q[2]));
    return S(half.concat(left));
  }

  function faceTone(H, extra) {
    const F = H.F, sg = 1, rx = H.rx, age = H.age || 0;
    const bl = [
      [...F(-0.37, -0.06), rx * 0.26, 0.26], [...F(0.37, -0.06), rx * 0.26, 0.34], [...F(0, -0.1, 0.15), rx * 0.14, -0.1],      // sockets
      [...F(-0.36, -0.26), rx * 0.2, -0.12], [...F(0.36, -0.26), rx * 0.2, -0.06],     // brow ridge light
      [...F(0.15 * sg, 0.2, 0.3), rx * 0.13, 0.34], [...F(0.3, 0.34, 0.1), rx * 0.14, 0.14],                                   // nose shadow side
      [...F(-0.07, 0.12, 0.35), rx * 0.08, -0.14],                                       // nose bridge light
      [...F(0.03, 0.44, 0.25), rx * 0.13, 0.28],                                            // under nose
      [...F(0, 0.69, 0.2), rx * 0.15, 0.24],                                           // under lip
      [...F(0.58, 0.38), rx * 0.3, 0.1 + age * 0.12], [...F(-0.58, 0.38), rx * 0.3, 0.04 + age * 0.08], // cheek hollows
      [...F(-0.25, -0.55), rx * 0.35, -0.12],                                          // forehead light
      [...F(-0.5, 0.08), rx * 0.24, -0.08],                                           // cheekbone light
      [...F(0.86, -0.32), rx * 0.22, 0.12], [...F(-0.86, -0.32), rx * 0.22, 0.05],    // temples
      [...F(0, 0.97), rx * 0.3, 0.05]
    ];
    if (extra) bl.push(...extra);
    return T({ b: (H.skin || 0.0), k: 0.54 + (H.contrast || 0), e: [H.cx + H.sn * H.rx * 0.3, H.cy - H.ry * 0.05, H.rx * 1.0, H.ry * 1.08], bl, f: H.toneF });
  }

  function drawEar(R, H, side) {
    // side -1 = viewer's left ear
    const ex = side * (side * H.sn > 0 ? H.cs : 1) * 0.98, F = H.O;
    const o = side;
    const pts = [[ex - o * 0.03, -0.12], [ex + o * 0.1, -0.18], [ex + o * 0.18, -0.06], [ex + o * 0.17, 0.1], [ex + o * 0.12, 0.24], [ex + o * 0.04, 0.32], [ex - o * 0.04, 0.27]].map(q => F(q[0], q[1] + (H.earY || 0), 0));
    const s = S(pts);
    region(R, s, { t: T({ b: 0.1 + (side * H.sn < 0 ? 0.15 : 0), k: 0.3, e: [s.bb[0] / 2 + s.bb[2] / 2, (s.bb[1] + s.bb[3]) / 2, H.rx * 0.2, H.ry * 0.3], bl: [[...F(ex + o * 0.07, 0.06, 0), H.rx * 0.08, 0.4]] }), a: 70, x: -20, xt: 0.4 });
    line(R, [F(ex + o * 0.02, -0.12, 0), F(ex + o * 0.1, -0.18, 0), F(ex + o * 0.18, -0.06, 0), F(ex + o * 0.17, 0.1, 0), F(ex + o * 0.12, 0.24, 0), F(ex + o * 0.04, 0.32, 0)], [0.05, 0.3, 0.1], { min: 0.45 });
    line(R, [F(ex + o * 0.12, -0.08, 0), F(ex + o * 0.12, 0.08, 0), F(ex + o * 0.06, 0.16, 0)], [0.05, 0.22, 0.05], { min: 0.4 });
  }

  function drawNeck(R, H, nk) {
    nk = nk || {};
    const w = nk.w || 0.64, top = H.cy + H.ry * 0.55, bot = nk.bot || (H.cy + H.ry * 1.5);
    const x = H.cx + H.sn * H.rx * 0.2;
    const s = S([[x - H.rx * w, top, 1], [x + H.rx * w, top, 1], [x + H.rx * (w + 0.04), bot - 3], [x + H.rx * (w + 0.2), bot, 1], [x - H.rx * (w + 0.2), bot, 1], [x - H.rx * (w + 0.04), bot - 3]]);
    region(R, s, {
      t: T({ b: 0.12, k: 0.45, e: [x, (top + bot) / 2, H.rx * w * 1.15, (bot - top)], bl: [[x + H.rx * 0.15, H.cy + H.ry * 1.05, H.rx * 0.55, 0.42], [x + H.rx * w, (top + bot) / 2, H.rx * 0.3, 0.2]].concat(nk.bl || []) }),
      a: -8, bend: 1.2, x: 60, xt: 0.4, dots: true
    });
    if (nk.adam && R.lod) line(R, [[x + 0.5, top + (bot - top) * 0.45], [x + 1.1, top + (bot - top) * 0.6], [x + 0.6, top + (bot - top) * 0.72]], [0.05, 0.25, 0.05], { min: 0.4 });
  }

  function drawFace(R, H) {
    const F = H.F, rx = H.rx, fem = !!H.fem, age = H.age || 0;
    const s = faceOutline(H);
    const dome = [H.cx + H.sn * rx * 0.35, H.cy + H.ry * 0.08, rx * 1.12, H.ry * 1.18];
    const fT = faceTone(H, H.bl), small = R.scale * 100 < 90, fTone = small && !H.skin ? (x, y) => fT(x, y) * 0.72 : fT;
    region(R, s, { t: fTone, a: H.ha !== undefined ? H.ha : -32 + (H.turn || 0) * 40, bend: rx * 0.16, wrap: dome.concat(rx * 0.24), x: 38, xb: -rx * 0.1, xwrap: dome.concat(-rx * 0.16), xt: 0.4, x2: -75, x2t: 0.66, dots: true, sp: 0.86, g: 1.35 });
    R.faceShape = s;
    // contour: jaw on the shadow side, softer on the light side
    const cw = H.chin || 0.55, jl = H.jowl || 0, cl = H.chinLen || 0, J = jawR(H), Jp = (q, sd) => H.O(sd * q[0], q[1], q[2]);
    line(R, [H.O(1, -0.15, 0)].concat(J.slice(5, 9).map(q => Jp(q, 1)), [H.O(-0.1, 1.01 + cl, 0.6)]), [0.15, 0.42, 0.25], { min: 0.55 });
    line(R, [H.O(-0.1, 1.01 + cl, 0.6), Jp(J[8], -1), Jp(J[7], -1), Jp(J[6], -1)], [0.25, 0.3, 0.12], { min: 0.5 });
    line(R, [Jp(J[6], -1), Jp(J[5], -1), H.O(-1, -0.15, 0)], [0.12, 0.2, 0.02], { min: 0.45 });
    const ey = H.eyeY !== undefined ? H.eyeY : -0.02, es = H.eyeSp || 0.39, ew = (H.eyeW || 1);
    const open = H.eyeOpen !== undefined ? H.eyeOpen : 1;
    // brows
    const bt = H.brow || 'plain', bw = H.browW || 1, by = ey - 0.16 - (H.browLift || 0);
    for (const sd of [-1, 1]) {
      const ex = sd * es;
      const arch = bt === 'arched' ? 0.07 : bt === 'heavy' ? 0.02 : bt === 'raised' && sd === 1 ? 0.11 : 0.04;
      const st = bt === 'stern' ? 0.05 : 0;
      const inner = F(ex - sd * 0.2, by + 0.03 + st), m1 = F(ex - sd * 0.04, by - arch * 0.75 + st * 0.4), m2 = F(ex + sd * 0.11, by - arch), outer = F(ex + sd * 0.25, by + 0.05);
      const pts = sd < 0 ? [outer, m2, m1, inner] : [inner, m1, m2, outer];
      if (bt === 'bushy') {
        for (let i = 0; i < 9; i++) { const t = i / 8; const a = F(ex - sd * 0.22 + sd * t * 0.48, by + 0.04 - Math.sin(t * Math.PI) * 0.06 + 0.03); const b = F(ex - sd * 0.18 + sd * t * 0.48 + sd * 0.04, by - 0.06 - Math.sin(t * Math.PI) * 0.07); line(R, [a, b], [0.15, 0.4 * bw, 0.1], { min: 0.5 }); }
        if (H.browTone === 'white') continue;
      }
      const wv = (fem ? 0.34 : bt === 'heavy' ? 0.85 : bt === 'thin' ? 0.3 : bt === 'arched' ? 0.42 : 0.55) * bw;
      line(R, pts, sd < 0 ? [wv * 0.15, wv, wv * 0.75] : [wv * 0.75, wv, wv * 0.15], { min: 0.7, col: H.browTone === 'white' ? R.paper : null });
    }
    // eyes
    const look = H.look || 0;
    for (const sd of [-1, 1]) {
      const ex = sd * es;
      const hw = 0.2 * ew, op = 0.088 * open;
      const iL = F(ex - sd * hw, ey + 0.01), iR = F(ex + sd * hw, ey + 0.015), top = F(ex + sd * 0.01, ey - op), bot = F(ex, ey + op * 0.55);
      const lidPts = sd < 0 ? [iR, top, iL] : [iL, top, iR];
      // iris (clipped to the eye opening)
      const eyeS = S([iL, top, iR, bot].map((p, i) => i % 2 === 0 ? [p[0], p[1], 1] : p));
      const c = R.ctx;
      c.save(); paperFill(R, eyeS); c.clip(eyeS.p);
      const ir = F(ex + look, ey - op * 0.12);
      // a shaded white of the eye, then the iris tucked under the lid
      shade(R, eyeS, () => 0.35, 0, { wmax: 0.6 });
      const irr = rx * 0.082 * (H.iris || 1);
      c.beginPath(); c.arc(ir[0], ir[1], irr, 0, 6.283); c.fillStyle = R.ink; c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1;
      dot(R, ir[0], ir[1], irr * 0.5);
      if (R.lod) dot(R, ir[0] - irr * 0.35, ir[1] - irr * 0.35, irr * 0.24, R.paper);
      c.restore();
      if (H.squint) line(R, [F(ex - hw, ey + 0.035), F(ex, ey + 0.05), F(ex + hw, ey + 0.035)], [0.1, 0.3, 0.1], { min: 0.5 });
      line(R, lidPts, [0.2, fem ? 0.62 : 0.55, 0.28], { min: 0.9 });
      if (fem && R.lod) for (let i = 0; i < 4; i++) { const t = 0.55 + i * 0.12; const p = F(ex + sd * hw * (t * 2 - 1) * 0.9, ey - op * (1 - (t * 2 - 1) ** 2)); line(R, [p, [p[0] + sd * rx * 0.04, p[1] - rx * 0.05]], [0.15, 0.18, 0.04], { min: 0.35 }); }
      line(R, [F(ex - hw * 0.8, ey + op * 0.5), bot, F(ex + hw * 0.8, ey + op * 0.5)], [0.04, 0.16, 0.04], { min: 0.35 });
      // lid crease
      const cy2 = ey - op - 0.06 + (H.hooded ? 0.035 : 0);
      line(R, [F(ex - sd * hw * 0.9, cy2 + 0.04), F(ex, cy2), F(ex + sd * hw * 1.05, cy2 + 0.045)].sort((a, b) => a[0] - b[0]), [0.05, 0.22, 0.08], { min: 0.4 });
      if (age > 0.3 && R.lod) { // bags and crow's feet
        line(R, [F(ex - hw * 0.7, ey + 0.11), F(ex, ey + 0.15), F(ex + hw * 0.8, ey + 0.1)], [0.03, 0.15 * age, 0.03], { min: 0.35 });
        if (age > 0.5) for (let i = -1; i <= 1; i++) line(R, [F(ex + sd * (hw + 0.03), ey + i * 0.05), F(ex + sd * (hw + 0.14), ey + i * 0.08)], [0.12, 0.1, 0.02], { min: 0.35 });
      }
    }
    // nose
    const nt = H.nose || 'straight', nl = H.noseL || 1, ntY = 0.3 * nl + 0.02, sg = H.sn >= 0 ? 1 : -1;
    const hook = nt === 'hook' ? 0.07 : 0, bulb = nt === 'bulb' ? 1.35 : nt === 'button' ? 0.85 : 1;
    line(R, [F(0.12 * sg, 0.06 - hook, 0.2), F((0.11 + hook * 0.6) * sg, 0.17, 0.3 + hook), F((0.1 + hook) * sg, ntY - 0.06, 0.38 + hook), F(0.07 * sg, ntY, 0.42)], [0.02, 0.22, 0.28], { min: 0.45 });
    const nw = 0.17 * bulb * (H.noseW || 1);
    line(R, [F(-nw, ntY - 0.02, 0.18), F(-nw * 1.06, ntY + 0.06, 0.18), F(-nw * 0.55, ntY + 0.09, 0.2)], [0.08, 0.4, 0.15], { min: 0.6 });
    line(R, [F(nw, ntY - 0.02, 0.18), F(nw * 1.06, ntY + 0.06, 0.18), F(nw * 0.55, ntY + 0.09, 0.2)], [0.08, 0.45, 0.15], { min: 0.6 });
    line(R, [F(-nw * 0.4, ntY + 0.08, 0.3), F(0, ntY + 0.1, 0.38), F(nw * 0.4, ntY + 0.08, 0.3)], [0.05, 0.3, 0.05], { min: 0.45 });
    { const p = F(-nw * 0.55, ntY + 0.07, 0.25), q = F(nw * 0.55, ntY + 0.07, 0.25); dot(R, p[0], p[1], rx * 0.03); dot(R, q[0], q[1], rx * 0.034); }
    // mouth
    const my = H.mouthY !== undefined ? H.mouthY : 0.56, mw = (H.mouthW || 1) * 0.31, mt = H.mouth || 'set';
    const curve = { set: 0, smile: -0.05, grin: -0.08, frown: 0.06, thin: 0.01, smirk: 0, pout: 0.02, kind: -0.035 }[mt] || 0;
    const smirk = mt === 'smirk' ? -0.07 : 0;
    const mL = F(-mw, my + curve), mR = F(mw, my + curve + smirk), mC = F(0, my + 0.02, 0.2);
    if (mt === 'grin') {
      const tS = S([mL, F(-mw * 0.5, my + 0.005), F(0, my, 0.2), F(mw * 0.5, my + 0.005), mR, F(mw * 0.5, my + 0.08), F(0, my + 0.1, 0.2), F(-mw * 0.5, my + 0.08)]);
      region(R, tS, { t: () => 0.02, a: 90, knock: true, edge: 0.3 });
      for (let i = -2; i <= 2; i++) { const a = F(i * mw * 0.22, my + 0.004, 0.2), b = F(i * mw * 0.22, my + 0.045, 0.2); line(R, [a, b], [0.12, 0.12, 0.12], { min: 0.35 }); }
      line(R, [mL, F(-mw * 0.5, my + 0.005), F(0, my, 0.2), F(mw * 0.5, my + 0.005), mR], [0.25, 0.45, 0.25], { min: 0.8 });
      line(R, [mL, F(-mw * 0.5, my + 0.08), F(0, my + 0.1, 0.2), F(mw * 0.5, my + 0.08), mR], [0.15, 0.35, 0.15], { min: 0.6 });
    } else {
      line(R, [mL, F(-mw * 0.45, my + 0.012 + curve * 0.3), mC, F(mw * 0.45, my + 0.012 + curve * 0.3 + smirk * 0.4), mR], [0.18, mt === 'thin' ? 0.42 : 0.55, 0.18], { min: 0.85 });
    }
    // lips
    const lipT = H.lips || (fem ? 0.5 : 0.18);
    if (lipT > 0.1 && mt !== 'grin') {
      const ul = S([mL, F(-mw * 0.5, my - 0.045 * (fem ? 1.4 : 1)), F(-0.04, my - 0.03), F(0, my - 0.025, 0.2), F(0.04, my - 0.03), F(mw * 0.5, my - 0.045 * (fem ? 1.4 : 1)), mR, F(mw * 0.45, my + 0.012 + curve * 0.3), mC, F(-mw * 0.45, my + 0.012 + curve * 0.3)]);
      region(R, ul, { t: T({ b: lipT * 0.9 }), a: 75, knock: false, wmax: 0.8 });
      const ll = S([mL, F(-mw * 0.45, my + 0.012 + curve * 0.3), mC, F(mw * 0.45, my + 0.012 + curve * 0.3), mR, F(mw * 0.5, my + 0.07), F(0, my + 0.09, 0.2), F(-mw * 0.5, my + 0.07)]);
      region(R, ll, { t: T({ b: lipT * 0.45, bl: [[...F(-0.1, my + 0.04), rx * 0.1, -lipT * 0.4]] }), a: -70, knock: false, wmax: 0.7 });
    }
    if (mt !== 'grin') line(R, [F(-mw * 0.45, my + 0.1), F(0, my + 0.115, 0.2), F(mw * 0.45, my + 0.1)], [0.02, 0.2, 0.02], { min: 0.4 });
    // philtrum and folds
    if (R.lod) line(R, [F(0.04, ntY + 0.12, 0.3), F(0.035, my - 0.035, 0.25)], [0.05, 0.14, 0.05], { min: 0.35 });
    const fold = (mt === 'smile' || mt === 'grin' || mt === 'kind') ? 0.55 : 0.25 + age * 0.4;
    for (const sd of [-1, 1]) {
      if (fold < 0.3 && !R.lod) continue;
      line(R, [F(sd * (nw + 0.03), ntY + 0.03, 0.12), F(sd * (mw + 0.06), my - 0.05, 0.05), F(sd * (mw + 0.07), my + 0.06 + age * 0.06)], [0.05, 0.32 * fold * (sd > 0 ? 1.2 : 0.9), 0.02], { min: 0.4 });
      if (mt === 'smile' || mt === 'grin' || mt === 'kind') line(R, [F(sd * (mw + 0.02), my + curve - 0.02), F(sd * (mw + 0.06), my + curve + 0.03)], [0.25, 0.25, 0.05], { min: 0.45 });
    }
    // age
    if (age > 0.25 && R.lod) {
      for (let i = 0; i < (age > 0.6 ? 3 : 2); i++) line(R, [F(-0.42, -0.5 - i * 0.1), F(0, -0.54 - i * 0.1), F(0.42, -0.5 - i * 0.1)], [0.02, 0.18 * age, 0.02], { min: 0.35 });
      line(R, [F(-0.06, by + 0.06), F(-0.05, by + 0.16)], [0.05, 0.18, 0.02], { min: 0.35 });
      line(R, [F(0.06, by + 0.06), F(0.05, by + 0.16)], [0.05, 0.18, 0.02], { min: 0.35 });
    }
    if (H.jowl && R.lod) for (const sd of [-1, 1]) line(R, [F(sd * (mw + 0.08), my + 0.08), F(sd * (mw + 0.14), my + 0.25), F(sd * 0.42, 0.88)], [0.04, 0.3 * H.jowl, 0.04], { min: 0.4 });
    if (H.dimple) line(R, [F(-0.06, 0.86 + (H.chinLen || 0)), F(0, 0.9 + (H.chinLen || 0), 0.3), F(0.06, 0.86 + (H.chinLen || 0))], [0.05, 0.22, 0.05], { min: 0.4 });
    if (H.doubleChin) line(R, [H.O(-0.5, 1.05 + cl, 0.4), H.O(0, 1.2 + cl, 0.5), H.O(0.55, 1.04 + cl, 0.4)], [0.06, 0.45, 0.1], { min: 0.5 });
    if (H.scar && R.lod) line(R, [F(0.5, 0.1), F(0.62, 0.32)], [0.1, 0.22, 0.05], { min: 0.4 });
    if (H.rouge) shade(R, s, T({ bl: [[...F(-0.5, 0.25), rx * 0.25, 0.25], [...F(0.5, 0.25), rx * 0.25, 0.25]] }), 30, { th: 0.05, wmax: 0.5 });
  }

  /* ------------------------------------------------------------------ hair */
  function drawHair(R, H, hr, layer) {
    if (!hr) return;
    const D = H.Hd, ty = hr.type, tone = hr.tone !== undefined ? hr.tone : 0.6;
    const sn = H.sn;
    const sides = (ty === 'parted' || ty === 'swept' || ty === 'crop') ? (x, y) => { const xn = Math.abs((x - H.cx) / H.rx), yn = (y - H.cy) / H.ry; return -tone * 0.55 * clamp((xn - 0.72) / 0.25, 0, 1) * clamp((yn + 0.6) / 0.3, 0, 1); } : null;
    const ht = (bl) => T({ b: tone * 0.65, k: 0.55, e: [H.cx, H.cy - H.ry * 0.4, H.rx * 1.15, H.ry * 0.9], bl: bl || [], f: hr.f || sides });
    if (layer === 'back') {
      if (ty === 'bun') { const b = E(...D(0.12, -1.08 - (hr.vol || 0) * 0.92), H.rx * 0.56, H.ry * 0.25, 0.08); region(R, b, { t: ht([[...D(-0.15, -1.18), H.rx * 0.3, -0.35]]), a: -25, bend: 2, x: 40, xt: 0.55, edge: 0.18 }); if (R.lod) { const c0 = D(0.12, -1.08 - (hr.vol || 0) * 0.92); for (let i = 0; i < 5; i++) { const c = R.ctx; c.save(); c.clip(b.p); c.beginPath(); c.ellipse(c0[0], c0[1], H.rx * (0.15 + i * 0.1), H.ry * (0.06 + i * 0.045), 0.08, 3.4, 6.0); c.lineWidth = Math.max(R.dev * 0.6, 0.2); c.strokeStyle = R.paper; c.globalAlpha = 0.7; c.stroke(); c.restore(); } } }
      if (ty === 'bob' || ty === 'waves') {
        const s = S([D(-1.12, -0.4), D(-1.2, 0.2), D(-1.15, 0.55), D(-0.95, 0.72, 1), D(0.95, 0.72, 1), D(1.15, 0.55), D(1.2, 0.2), D(1.12, -0.4), D(0, -1.05)]);
        region(R, s, { t: T({ b: tone * 0.9, k: 0.3 }), a: 85, x: 20, xt: 0.6 });
      }
      if (ty === 'chignon') { const b = E(...D(0.05, 0.78), H.rx * 0.62, H.ry * 0.22); region(R, b, { t: ht(), a: 0, bend: 1.5, x: 70, xt: 0.55, edge: 0.15 }); }
      return;
    }
    const hx = sn * 0.28; // hairline follows the turn
    let s;
    if (ty === 'parted' || ty === 'slick' || ty === 'swept' || ty === 'crop') {
      const part = hr.part !== undefined ? hr.part : -0.38;
      const lift = ty === 'swept' ? 0.12 : ty === 'crop' ? -0.05 : 0;
      s = S([D(-1.03, -0.05), D(-1.07, -0.45), D(-0.82, -0.93 - lift), D(-0.2, -1.12 - lift), D(0.38, -1.11 - lift * 1.2), D(0.88, -0.88 - lift), D(1.06, -0.42), D(1.03, -0.04, 1), D(0.94 + hx * 0.2, -0.25), D(0.84 + hx, -0.46), D(0.4 + hx, -0.6), ...(hr.peak ? [D(0.12 + hx, -0.6), [...D(hx, -0.47), 1], D(-0.12 + hx, -0.6)] : [D(part + hx, -0.63, 1)]), D(-0.72 + hx, -0.5), D(-0.92 + hx * 0.4, -0.26)]);
      const gloss = ty === 'slick' ? [[...D(-0.2, -0.95), H.rx * 0.32, -0.55], [...D(0.55, -0.82), H.rx * 0.22, -0.35]] : [[...D(-0.45, -0.9), H.rx * 0.3, -0.15]];
      const hTone = ht(gloss);
      paperFill(R, s);
      line(R, [D(-1.03, -0.05), D(-1.07, -0.45), D(-0.82, -0.93 - lift), D(-0.2, -1.12 - lift), D(0.38, -1.11 - lift * 1.2), D(0.88, -0.88 - lift), D(1.06, -0.42), D(1.03, -0.04)], [0.05, 0.22, 0.05], { min: 0.4, alpha: 0.85 });
      // the hair itself is engraved as comb lines: nested strands from the parting,
      // interpolated between the hairline (the front lock) and the silhouette (the back)
      {
        const lk = lift, pk = hr.peak ? 0.1 : 0;
        const P = (a, b, t) => lerp(a, b, t);
        const big = [
          [[part + hx, -0.64 + pk], [P(part, 0.9, 0.35) + hx, -0.63], [P(part, 0.9, 0.72) + hx, -0.54], [0.88 + hx * 0.5, -0.38], [0.97, -0.18]],
          [[part + 0.02, -1.17 - lk], [P(part, 1, 0.42), -1.15 - lk * 1.2], [0.92, -0.9 - lk], [1.1, -0.44], [1.08, -0.04]]
        ];
        const small = [
          [[part + hx, -0.64 + pk], [P(part, -0.95, 0.42) + hx * 0.8, -0.6], [P(part, -0.95, 0.8) + hx * 0.5, -0.44], [-0.95 + hx * 0.3, -0.2]],
          [[part - 0.04, -1.17 - lk], [P(part, -1, 0.45), -1.08 - lk], [-1.04, -0.64], [-1.1, -0.04]]
        ];
        const fam = (f0, f1) => e => f0.map((q, j) => D(lerp(q[0], f1[j][0], e), lerp(q[1], f1[j][1], e)));
        const span = (f0, f1) => Math.hypot(...[0, 1].map(k => (D(...f0[1])[k] - D(...f1[1])[k])));
        const hs = q => (x, y) => q(x, y) * 0.98 + 0.04;
        strands(R, s, fam(...big), strandCount(R, span(...big), 1.0), hs(hTone), { wmax: 0.78 });
        strands(R, s, fam(...small), strandCount(R, span(...small), 1.0), hs(hTone), { wmax: 0.78 });
        // the deepest shadow at the back of the head takes a crossing tint
        shade(R, s, hTone, 52, { th: 0.62, wmax: 0.55 });
      }
    } else if (ty === 'bald' || ty === 'fringe' || ty === 'tufts') {
      // a crescent of hair at the sides and back
      for (const sd of [-1, 1]) {
        const f = S([D(sd * 1.04, -0.08), D(sd * 1.08, -0.38), D(sd * 0.98, -0.62), D(sd * 0.86, -0.56), D(sd * 0.9, -0.3), D(sd * 0.96, -0.02, 1)]);
        region(R, f, { t: T({ b: tone, k: 0.3 }), a: sd * 70, x: sd * -10, xt: 0.55, edge: 0.1 });
        if (ty === 'tufts' && R.lod) for (let i = 0; i < 7; i++) { const t = i / 6, a = D(sd * (0.95 + t * 0.06), -0.55 + t * 0.4), b = D(sd * (1.18 + Math.sin(t * 9) * 0.06), -0.7 + t * 0.42); line(R, [a, [lerp(a[0], b[0], 0.5) + sd * 0.5, lerp(a[1], b[1], 0.5) - 0.8], b], [0.1, 0.28, 0.02], { min: 0.35 }); }
      }
      // dome highlight
      if (R.lod) { line(R, [D(-0.5, -0.86), D(-0.15, -0.97), D(0.1, -0.98)], [0.02, 0.2, 0.02], { min: 0.35 }); }
      return;
    } else if (ty === 'waves' || ty === 'bob') {
      s = S([D(-1.1, 0.1), D(-1.16, -0.45), D(-0.85, -0.98), D(-0.1, -1.15), D(0.6, -1.08), D(1.04, -0.75), D(1.16, -0.3), D(1.1, 0.12), D(0.98 + hx * 0.2, -0.1), D(0.85 + hx, -0.45), D(0.42 + hx, -0.7), D(-0.2 + hx, -0.75), D(-0.7 + hx, -0.6), D(-0.95, -0.25)]);
      region(R, s, { t: ht([[...D(-0.4, -0.9), H.rx * 0.3, -0.25]]), a: 20, bend: H.rx * 0.2, x: -45, xt: 0.55, edge: 0.15 });
      // marcel waves: undulating highlight ridges
      if (ty === 'waves') {
        const c = R.ctx; c.save(); c.clip(s.p);
        for (let k = 0; k < 5; k++) {
          const pts = []; for (let i = 0; i <= 10; i++) { const t = i / 10; pts.push(D(-1.15 + t * 2.3, -1.05 + k * 0.24 + Math.sin(t * 7 + k) * 0.07 + Math.abs(t - 0.5) * 0.5)); }
          line(R, pts, [0.1, 0.55, 0.1], { col: R.paper, alpha: 0.85, min: 0.5 });
        }
        c.restore();
      }
      return;
    } else if (ty === 'bun') {
      // swept up and back off the face; hr.vol raises it into a pompadour roll
      const v = hr.vol || 0;
      s = S([D(-1.05, 0.0), D(-1.1 - v * 0.12, -0.45 - v * 0.3), D(-0.82 - v * 0.12, -0.95 - v * 0.75), D(0, -1.12 - v), D(0.82 + v * 0.12, -0.95 - v * 0.75), D(1.1 + v * 0.12, -0.45 - v * 0.3), D(1.05, 0, 1), D(0.92 + hx * 0.2, -0.2), D(0.62 + hx, -0.52), D(0.02 + hx, -0.64, 1), D(-0.62 + hx, -0.52), D(-0.92 + hx * 0.2, -0.2)]);
      const bT = ht([[...D(-0.35, -0.95 - v * 0.7), H.rx * 0.35, -0.22]]);
      paperFill(R, s);
      // strands drawn up from the hairline and gathered into the bun
      const at = e => { const sx = -1.06 + 2.12 * e, w = Math.max(0, 1 - sx * sx); return [D(sx * 0.93 + hx * w, -0.2 - 0.44 * w + (Math.abs(sx) > 1 ? 0.2 : 0)), D(sx * (1.08 + v * 0.1), -0.66 - (0.5 + v * 0.8) * w), D(0.06 + sx * 0.34, -1.16 - v * 1.05)]; };
      strands(R, s, at, strandCount(R, H.rx * 2.6, 1.0), (x, y) => bT(x, y) * 0.85 + 0.12, { wmax: 0.72 });
      shade(R, s, bT, 50, { th: 0.6, wmax: 0.55 });
      line(R, [D(-1.05, 0.0), D(-1.1 - v * 0.12, -0.45 - v * 0.3), D(-0.82 - v * 0.12, -0.95 - v * 0.75), D(0, -1.12 - v), D(0.82 + v * 0.12, -0.95 - v * 0.75), D(1.1 + v * 0.12, -0.45 - v * 0.3), D(1.05, 0)], [0.05, 0.2, 0.05], { min: 0.4, alpha: 0.85 });
      return;
    } else if (ty === 'curls') {
      s = S([D(-1.12, 0.3), D(-1.18, -0.45), D(-0.85, -1.0), D(0, -1.16), D(0.85, -1.0), D(1.18, -0.45), D(1.12, 0.3), D(0.95, -0.2), D(0.5 + hx, -0.68), D(-0.5 + hx, -0.68), D(-0.95, -0.2)]);
      region(R, s, { t: ht(), a: 30, x: -40, xt: 0.5 });
      if (R.lod) { const c = R.ctx; c.save(); c.clip(s.p); for (let i = 0; i < 26; i++) { const a = i / 26 * Math.PI * 1.6 - Math.PI * 1.3, rr = 1 + (i % 3) * 0.06; const p = D(Math.cos(a) * rr * 0.98, Math.sin(a) * rr * 0.95 - 0.1); c.beginPath(); c.arc(p[0], p[1], H.rx * 0.13, 0.3, 4.6); c.strokeStyle = R.paper; c.globalAlpha = 0.7; c.lineWidth = Math.max(R.dev, 0.25); c.stroke(); } c.restore(); }
      return;
    }
  }

  /* ------------------------------------------------------- facial hair */
  function drawBeard(R, H, bd) {
    if (!bd) return;
    const F = H.F, ty = bd.type, tone = bd.tone !== undefined ? bd.tone : 0.7, my = H.mouthY !== undefined ? H.mouthY : 0.56, rx = H.rx;
    const white = tone < 0.3;
    const bt = (bl) => T({ b: tone * 0.7, k: 0.45, e: [H.cx + H.sn * rx * 0.3, H.cy + H.ry * 0.5, rx * 0.9, H.ry * 0.7], bl: bl || [] });
    const stache = (style) => {
      let pts;
      if (style === 'walrus') pts = [F(-0.02, 0.43, 0.3), F(-0.3, 0.42), F(-0.48, 0.58), F(-0.46, 0.7, 0, 0.5), F(-0.22, 0.6), F(0, 0.58, 0.2), F(0.22, 0.6), F(0.46, 0.7, 0, 0.5), F(0.48, 0.58), F(0.3, 0.42), F(0.02, 0.43, 0.3)];
      else if (style === 'pencil') pts = [F(0, my - 0.07, 0.25), F(-0.26, my - 0.055), F(-0.32, my - 0.025), F(-0.2, my - 0.045), F(0, my - 0.04, 0.25), F(0.2, my - 0.045), F(0.32, my - 0.025), F(0.26, my - 0.055)];
      else if (style === 'handlebar') { const tip = (x, y) => { const q = F(x, y, 0, 0.35); return [q[0], q[1], 1]; }; pts = [F(0, my - 0.15, 0.25), F(-0.3, my - 0.15), F(-0.55, my - 0.1), F(-0.74, my - 0.2, 0, 0.35), F(-0.8, my - 0.33, 0, 0.3), tip(-0.72, my - 0.4), F(-0.7, my - 0.3, 0, 0.3), F(-0.62, my - 0.0), F(-0.3, my + 0.02), F(0, my - 0.03, 0.25), F(0.3, my + 0.02), F(0.62, my - 0.0), F(0.7, my - 0.3, 0, 0.3), tip(0.72, my - 0.4), F(0.8, my - 0.33, 0, 0.3), F(0.74, my - 0.2, 0, 0.35), F(0.55, my - 0.1), F(0.3, my - 0.15)]; }
      else pts = [F(0, my - 0.12, 0.25), F(-0.25, my - 0.12), F(-0.4, my - 0.02), F(-0.3, my - 0.01), F(0, my - 0.03, 0.25), F(0.3, my - 0.01), F(0.4, my - 0.02), F(0.25, my - 0.12)];
      const s = S(pts);
      region(R, s, { t: bt([[...F(-0.15, my - 0.1), rx * 0.15, -0.2]]), a: 80, bend: -0.6, x: white ? null : 20, xt: 0.5, edge: white ? 0.15 : 0.1, sp: 0.8 });
      if (R.lod) { const cv = []; for (let i = 0; i < 8; i++) { const t = (i + 0.5) / 8 * 2 - 1; cv.push([F(t * 0.12, my - 0.1, 0.2), F(t * (style === 'walrus' ? 0.45 : 0.36), my + (style === 'walrus' ? 0.1 : 0) - 0.01 + Math.abs(t) * 0.04)]); } flow(R, s, cv, [0.04, 0.16, 0.02], { col: white ? R.ink : R.paper, alpha: white ? 0.7 : 0.5, min: 0.35 }); }
    };
    if (ty === 'stubble') {
      const s = R.faceShape; if (!s) return;
      const st = T({ f: (x, y) => { const yn = (y - H.cy) / H.ry, xn = (x - H.cx) / rx; const inJaw = yn > 0.42 && !(yn < my + 0.1 && Math.abs(xn) < 0.34 && yn > my - 0.15); return inJaw ? 0.22 + 0.12 * Math.max(0, (yn - 0.5)) : 0; } });
      const c = R.ctx; c.save(); c.clip(s.p); c.fillStyle = R.ink; stippleDense(R, s.bb, st); c.restore();
      return;
    }
    if (ty === 'full' || ty === 'spade' || ty === 'mutton' || ty === 'chops' || ty === 'goatee' || ty === 'vandyke') {
      let pts;
      if (ty === 'full' || ty === 'spade') {
        const ln = ty === 'spade' ? 0.62 : 0.32;
        pts = [F(-0.98, 0.0, 0, 0), F(-0.92, 0.45, 0, 0.2), F(-0.62, 0.9 + ln * 0.5, 0, 0.42), [F(0, 1.05 + ln, 0, 0.6)[0], F(0, 1.05 + ln, 0, 0.6)[1], ty === 'spade' ? 1 : 0], F(0.62, 0.9 + ln * 0.5, 0, 0.42), F(0.92, 0.45, 0, 0.2), F(0.98, 0.0, 0, 0), F(0.78, 0.18), F(0.5, my + 0.12), F(0, my + 0.13, 0.2), F(-0.5, my + 0.12), F(-0.78, 0.18)];
      } else if (ty === 'mutton' || ty === 'chops') {
        for (const sd of [-1, 1]) {
          const ch = S([F(sd * 0.99, -0.12, 0, 0), F(sd * 0.98, 0.3, 0, 0.1), F(sd * 0.82, 0.68, 0, 0.3), F(sd * (ty === 'mutton' ? 0.45 : 0.62), my + 0.02), F(sd * 0.62, 0.3), F(sd * 0.82, -0.12)]);
          region(R, ch, { t: bt(), a: sd * 75, bend: sd, x: white ? null : sd * -20, xt: 0.5, edge: 0.12, sp: 0.85 });
          if (R.lod) { const cv = []; for (let i = 0; i < 7; i++) { const t = i / 6; cv.push([F(sd * lerp(0.86, 0.96, t), -0.1 + t * 0.1), F(sd * lerp(0.62, 0.93, t), 0.5 + t * 0.1)]); } flow(R, ch, cv, [0.04, 0.18, 0.02], { col: white ? R.ink : R.paper, alpha: 0.6, min: 0.35 }); }
        }
        if (ty === 'mutton') stache(bd.stache || 'plain');
        return;
      } else if (ty === 'goatee' || ty === 'vandyke') {
        pts = [F(-0.2, my + 0.1), F(-0.24, 0.85), [F(0, ty === 'vandyke' ? 1.2 : 1.08, 0, 0.6)[0], F(0, ty === 'vandyke' ? 1.2 : 1.08, 0, 0.6)[1], 1], F(0.24, 0.85), F(0.2, my + 0.1), F(0, my + 0.15, 0.2)];
      }
      const s = S(pts);
      if (ty === 'full' || ty === 'spade') {
        // a beard engraved as locks falling from the cheeks and gathering at the chin
        const ln = ty === 'spade' ? 0.62 : 0.32, bT = bt([[...F(-0.3, 0.7), rx * 0.3, -0.15]]);
        const yTop = a => a < 0.5 ? lerp(my + 0.13, my + 0.12, a / 0.5) : a < 0.78 ? lerp(my + 0.12, 0.18, (a - 0.5) / 0.28) : lerp(0.18, -0.02, (a - 0.78) / 0.22);
        const at = e => { const sx = -1.04 + 2.08 * e, a = Math.min(1, Math.abs(sx)), y0 = yTop(a), y1 = 1.05 + ln - (ty === 'spade' ? 0.12 : 0.35) * sx * sx;
          return [F(sx * 0.97, y0 - 0.03), F(sx * 0.9, lerp(y0, y1, 0.45)), F(sx * (ty === 'spade' ? 0.22 : 0.55), y1 + 0.06, 0, 0.5)]; };
        paperFill(R, s);
        strands(R, s, at, strandCount(R, rx * 2.2, 0.95), (x, y) => bT(x, y) * 0.78 + 0.03, { wmax: 0.7 });
        if (!white) shade(R, s, bT, -30, { th: 0.6, wmax: 0.55 });
        R.ctx.save(); R.ctx.strokeStyle = R.ink; R.ctx.lineWidth = Math.max(0.15, R.dev * 0.6); R.ctx.globalAlpha = 0.7; R.ctx.stroke(s.p); R.ctx.restore();
      } else region(R, s, { t: bt([[...F(-0.3, 0.7), rx * 0.3, -0.15]]), a: 82, bend: -1, x: white ? null : 30, xt: 0.5, x2: white ? null : -30, edge: 0.15, sp: 0.85 });
      if (R.lod && ty !== 'full' && ty !== 'spade') { const cv = []; const n = 6; for (let i = 0; i < n; i++) { const t = (i + 0.5) / n * 2 - 1; cv.push([F(t * 0.8, 0.5, 0), F(t * 0.55, 0.85), F(t * 0.2, 1.05 + (ty === 'spade' ? 0.5 : ty === 'vandyke' ? 0.15 : 0.2))]); } flow(R, s, cv, [0.03, 0.2, 0.02], { col: white ? R.ink : R.paper, alpha: white ? 0.75 : 0.5, min: 0.35 }); }
      if (ty === 'vandyke' || ty === 'goatee' || ty === 'full' || ty === 'spade') stache(bd.stache || (ty === 'vandyke' ? 'pencil' : 'plain'));
      return;
    }
    if (ty === 'moustache' || ty === 'walrus' || ty === 'pencil' || ty === 'handlebar') stache(ty === 'moustache' ? 'plain' : ty);
  }
  function stippleDense(R, bb, tone) {
    const sp = R.sp * 0.7, path = new Path2D(); let k = 0;
    for (let y = bb[1]; y < bb[3]; y += sp) { k++; for (let x = bb[0] + (k % 2) * sp / 2; x < bb[2]; x += sp) { const t = tone(x, y); if (t < 0.05) continue; const r = Math.max(R.dev * 0.45, sp * 0.22 * t * 2.2); path.moveTo(x + r, y); path.arc(x + Math.sin(x * 9.1 + y * 3.7) * sp * 0.2, y, r, 0, 6.283); } }
    R.ctx.fill(path);
  }

  /* -------------------------------------------------------------------- hats */
  function drawHat(R, H, ht, part) {
    if (!ht) return;
    const D = H.Hd, ty = ht.type, rx = H.rx;
    const silk = (hl) => T({ b: ht.tone !== undefined ? ht.tone : 0.82, k: 0.35, f: (x, y) => { const xn = (x - H.cx) / rx; return -(ht.gloss || 0.55) * Math.exp(-((xn - (hl || -0.45)) ** 2) / 0.05) - 0.25 * Math.exp(-((xn - 0.62) ** 2) / 0.02); } });
    if (ty === 'top') {
      const by = ht.y || -0.8;
      const crown = S([D(-0.93, by + 0.02, 1), D(-0.96, by - 0.6), D(-1.02, by - 1.38, 1), D(1.02, by - 1.38, 1), D(0.96, by - 0.6), D(0.93, by + 0.02, 1)]);
      region(R, crown, { t: silk(), a: 90, x: 20, xt: 0.72, edge: 0.2 });
      const band = Lp([D(-0.94, by - 0.02), D(-0.95, by - 0.27), D(0.95, by - 0.27), D(0.94, by - 0.02)]);
      region(R, band, { t: T({ b: 0.92 }), a: 0, wmax: 1 });
      const top = E(...D(0, by - 1.38), rx * 1.02, rx * 0.16);
      region(R, top, { t: T({ b: 0.55, f: (x) => -0.3 * Math.exp(-(((x - H.cx) / rx + 0.4) ** 2) / 0.1) }), a: 0, edge: 0.25 });
      const brim = S([D(-1.42, by - 0.12), D(-1.25, by + 0.04), D(0, by + 0.1), D(1.25, by + 0.04), D(1.42, by - 0.12), D(1.2, by + 0.12), D(0, by + 0.2), D(-1.2, by + 0.12)]);
      region(R, brim, { t: T({ b: 0.85, f: (x) => -0.35 * Math.exp(-(((x - H.cx) / rx + 0.6) ** 2) / 0.08) }), a: 4, edge: 0.25 });
      castBrim(R, H, by + 0.15, 0.3);
    } else if (ty === 'bowler') {
      const by = ht.y || -0.72;
      const crown = S([D(-0.97, by + 0.02, 1), D(-0.98, by - 0.45), D(-0.65, by - 0.95), D(0, by - 1.08), D(0.65, by - 0.95), D(0.98, by - 0.45), D(0.97, by + 0.02, 1)]);
      region(R, crown, { t: T({ b: 0.62, k: 0.55, e: [H.cx, H.cy + (by - 0.3) * H.ry, rx * 1.0, rx * 0.9], bl: [[...D(-0.38, by - 0.7), rx * 0.25, -0.45]] }), a: 30, bend: 2, x: -50, xt: 0.5, edge: 0.2 });
      const band = Lp([D(-0.97, by), D(-0.98, by - 0.2), D(0.98, by - 0.2), D(0.97, by)]);
      region(R, band, { t: T({ b: 0.92 }), a: 0, wmax: 1 });
      const brim = S([D(-1.3, by - 0.14), D(-1.1, by + 0.06), D(0, by + 0.12), D(1.1, by + 0.06), D(1.3, by - 0.14), D(1.08, by + 0.16), D(0, by + 0.24), D(-1.08, by + 0.16)]);
      region(R, brim, { t: T({ b: 0.82, f: (x) => -0.3 * Math.exp(-(((x - H.cx) / rx + 0.6) ** 2) / 0.08) }), a: 2, edge: 0.25 });
      castBrim(R, H, by + 0.2, 0.32);
    } else if (ty === 'fedora' || ty === 'homburg' || ty === 'trilby') {
      const by = ht.y || -0.66, low = ht.low || 0;
      const isH = ty === 'homburg';
      const crown = S([D(-0.97, by + 0.03, 1), D(-0.98, by - 0.5), D(-0.82, by - 1.02), D(-0.35, by - (isH ? 1.06 : 0.96)), [D(0, by - (isH ? 0.98 : 0.82))[0], D(0, by - (isH ? 0.98 : 0.82))[1]], D(0.35, by - (isH ? 1.06 : 0.98)), D(0.84, by - 1.04), D(0.99, by - 0.5), D(0.97, by + 0.03, 1)]);
      const tn = ht.tone !== undefined ? ht.tone : 0.5;
      region(R, crown, { t: T({ b: tn, k: 0.5, e: [H.cx, H.cy + (by - 0.4) * H.ry, rx * 1.0, rx * 0.9], bl: [[...D(-0.45, by - 0.6), rx * 0.3, -0.3], [...D(0, by - 0.75), rx * 0.18, 0.35]] }), a: 25, bend: 1.5, x: -60, xt: 0.45, edge: 0.2 });
      // pinch dents
      line(R, [D(-0.35, by - 0.93), D(-0.12, by - 0.55), D(-0.05, by - 0.3)], [0.05, 0.35, 0.05], { min: 0.45 });
      line(R, [D(0.35, by - 0.95), D(0.15, by - 0.55), D(0.08, by - 0.3)], [0.05, 0.3, 0.05], { min: 0.45 });
      const band = Lp([D(-0.97, by + 0.02), D(-0.98, by - 0.24), D(0.99, by - 0.24), D(0.97, by + 0.02)]);
      region(R, band, { t: T({ b: 0.9 }), a: 0, wmax: 1 });
      if (ty !== 'trilby') { const bow = S([D(0.62, by - 0.24), D(0.86, by - 0.36), D(0.9, by - 0.05), D(0.66, by)]); region(R, bow, { t: T({ b: 0.95 }), a: 0, wmax: 1, edge: 0.15 }); }
      const bw = ty === 'trilby' ? 1.2 : 1.42;
      const brim = isH ? S([D(-1.32, by - 0.25), D(-1.15, by + 0.08), D(0, by + 0.14), D(1.15, by + 0.08), D(1.32, by - 0.25), D(1.12, by + 0.2), D(0, by + 0.27), D(-1.12, by + 0.2)])
        : S([D(-bw, by + 0.05 + low), D(-0.9, by - 0.04), D(0, by + 0.0), D(0.9, by - 0.04), D(bw, by + 0.0 - low * 0.3), D(bw * 0.92, by + 0.12), D(0.6, by + 0.24 + low), D(0, by + 0.3 + low * 1.3), D(-0.7, by + 0.28 + low * 1.2), D(-bw * 0.95, by + 0.2 + low)]);
      region(R, brim, { t: T({ b: tn + 0.15, k: 0.3, bl: [[...D(-0.7, by + 0.1), rx * 0.4, -0.25]] }), a: 4, bend: -1, x: 70, xt: 0.55, edge: 0.25 });
      castBrim(R, H, by + 0.26 + low, 0.4 + low * 0.5);
    } else if (ty === 'cap') {
      const by = ht.y || -0.6;
      const s = S([D(-1.0, by + 0.05, 1), D(-1.05, by - 0.4), D(-0.6, by - 0.82), D(0.3, by - 0.9), D(1.05, by - 0.65), D(1.2, by - 0.3), D(1.0, by + 0.05, 1)]);
      region(R, s, { t: T({ b: 0.42, k: 0.5, e: [H.cx, H.cy + (by - 0.3) * H.ry, rx * 1.1, rx * 0.8] }), a: 45, x: -45, xt: 0.3, x2: 0, x2t: 0.55, edge: 0.2 });
      line(R, [D(-0.2, by - 0.88), D(0.05, by - 0.4), D(0.1, by)], [0.05, 0.3, 0.05], { min: 0.45 });
      const peak = S([D(-0.95, by + 0.02), D(0, by + 0.0), D(0.95, by + 0.02), D(0.8, by + 0.25), D(0, by + 0.33), D(-0.8, by + 0.25)]);
      region(R, peak, { t: T({ b: 0.65, k: 0.3 }), a: 0, x: 80, xt: 0.5, edge: 0.25 });
      castBrim(R, H, by + 0.3, 0.32);
    } else if (ty === 'cloche') {
      const by = ht.y || -0.42;
      const s = S([D(-1.12, by + 0.3), D(-1.15, by - 0.3), D(-0.85, by - 0.95), D(0, by - 1.12), D(0.85, by - 0.95), D(1.15, by - 0.3), D(1.12, by + 0.3), D(0.9, by + 0.12), D(0, by + 0.0), D(-0.9, by + 0.12)]);
      region(R, s, { t: T({ b: 0.4, k: 0.5, e: [H.cx, H.cy + (by - 0.4) * H.ry, rx * 1.1, rx], bl: [[...D(-0.45, by - 0.6), rx * 0.3, -0.3]] }), a: 10, bend: 2, x: -55, xt: 0.45, edge: 0.2 });
      const band = S([D(-1.12, by - 0.12), D(0, by - 0.3), D(1.12, by - 0.12), D(1.12, by + 0.05), D(0, by - 0.12), D(-1.12, by + 0.05)]);
      region(R, band, { t: T({ b: 0.88 }), a: 0, wmax: 1 });
      const fl = E(...D(0.75, by - 0.2), rx * 0.2, rx * 0.2); region(R, fl, { t: T({ b: 0.15, k: 0.4, e: [...D(0.75, by - 0.2), rx * 0.2, rx * 0.2] }), a: 45, edge: 0.2 });
      castBrim(R, H, by + 0.12, 0.3);
    } else if (ty === 'widow') {
      const by = ht.y || -0.7;
      // a low round crown and a broad brim swept down over one eye
      const crown = S([D(-0.9, by + 0.02, 1), D(-0.92, by - 0.4), D(-0.55, by - 0.72), D(0.1, by - 0.8), D(0.7, by - 0.66), D(0.95, by - 0.35), D(0.92, by + 0.02, 1)]);
      region(R, crown, { t: T({ b: 0.72, k: 0.4, e: [...D(0, by - 0.35), rx, rx * 0.6], bl: [[...D(-0.4, by - 0.45), rx * 0.3, -0.4]] }), a: 70, bend: 1, x: 10, xt: 0.6, edge: 0.2 });
      const band = S([D(-0.92, by + 0.02), D(-0.92, by - 0.2), D(0, by - 0.26), D(0.93, by - 0.2), D(0.93, by + 0.02), D(0, by - 0.04)]);
      region(R, band, { t: T({ b: 0.95 }), a: 0, wmax: 1 });
      const brim = S([D(-2.15, by + 0.42), D(-1.6, by + 0.02), D(-0.8, by - 0.12), D(0.2, by - 0.14), D(1.2, by - 0.1), D(2.05, by + 0.08), D(2.2, by + 0.3), D(1.7, by + 0.34), D(0.8, by + 0.3), D(0, by + 0.34), D(-0.9, by + 0.46), D(-1.7, by + 0.62)]);
      region(R, brim, { t: T({ b: 0.66, k: 0.4, e: [...D(0, by + 0.1), rx * 2.2, rx * 0.5], bl: [[...D(-1.1, by + 0.05), rx * 0.6, -0.3], [...D(0.6, by + 0.28), rx * 0.6, 0.25]] }), a: 4, bend: -1.5, x: 62, xt: 0.55, edge: 0.25 });
      line(R, [D(-2.15, by + 0.42), D(-1.7, by + 0.62), D(-0.9, by + 0.46), D(0, by + 0.34), D(0.8, by + 0.3), D(1.7, by + 0.34), D(2.2, by + 0.3)], [0.3, 0.45, 0.3], { min: 0.6 });
      // a black ostrich plume curling off the crown
      const fp = [D(0.5, by - 0.5), D(1.0, by - 1.05), D(1.65, by - 1.25), D(2.05, by - 0.95), D(1.95, by - 0.6)];
      const pl = cr(fp, false, 10);
      line(R, fp, [0.35, 0.55, 0.15], { min: 0.6 });
      for (let i = 0; i < pl.length; i += (R.lod ? 1 : 3)) { const q = pl[i], t = i / pl.length; const ang = -1.2 + t * 2.6; line(R, [q, [q[0] + Math.cos(ang) * (1.6 + Math.sin(t * 3.1) * 1.2), q[1] + Math.sin(ang) * (1.6 + Math.sin(t * 3.1) * 1.2) - 0.6]], [0.18, 0.22, 0.03], { min: 0.4 }); line(R, [q, [q[0] + Math.cos(ang + 1.6) * 1.5, q[1] + Math.sin(ang + 1.6) * 1.5 + 0.3]], [0.15, 0.18, 0.03], { min: 0.35 }); }
      castBrim(R, H, by + 0.5, 0.45);
    } else if (ty === 'eyeshade') {
      const by = ht.y || -0.52;
      // a celluloid clerk's visor: a dark headband, and a translucent shade tilted forward
      const band = S([D(-1.02, by + 0.04), D(-0.98, by - 0.16), D(0, by - 0.22), D(0.98, by - 0.16), D(1.02, by + 0.04), D(0, by - 0.02)]);
      region(R, band, { t: T({ b: 0.82 }), a: 0, wmax: 1, edge: 0.15 });
      const vis = S([D(-1.12, by + 0.02), D(0, by - 0.04), D(1.12, by + 0.02), D(1.22, by + 0.22), D(0, by + 0.32), D(-1.22, by + 0.22)]);
      const c = R.ctx; c.save(); c.globalAlpha = 0.8;
      region(R, vis, { t: T({ b: 0.3, f: (x, y) => 0.3 * clamp(((y - H.cy) / H.ry - by) / 0.3, 0, 1) - 0.25 * Math.exp(-(((x - H.cx) / rx + 0.5) ** 2) / 0.08) }), a: -3, bend: -1, knock: false });
      c.restore();
      line(R, [D(-1.22, by + 0.22), D(0, by + 0.32), D(1.22, by + 0.22)], [0.35, 0.55, 0.35], { min: 0.7 });
      line(R, [D(-1.12, by + 0.02), D(-1.22, by + 0.22)], [0.25, 0.3, 0.25], { min: 0.5 });
      line(R, [D(1.12, by + 0.02), D(1.22, by + 0.22)], [0.25, 0.3, 0.25], { min: 0.5 });
      castBrim(R, H, by + 0.3, 0.22);
    } else if (ty === 'chapeau') { // Mayor's ceremonial bicorne, worn fore-and-aft
      const by = ht.y || -0.8;
      const s = S([D(-1.6, by + 0.05), D(-1.0, by - 0.4), D(-0.4, by - 1.1), D(0, by - 1.25), D(0.4, by - 1.1), D(1.0, by - 0.4), D(1.6, by + 0.05), D(0, by + 0.15)]);
      region(R, s, { t: T({ b: 0.7, k: 0.35, bl: [[...D(-0.5, by - 0.5), rx * 0.4, -0.35]] }), a: 30, x: -40, xt: 0.55, edge: 0.25 });
      const trim = [D(-1.55, by + 0.02), D(-0.9, by - 0.42), D(-0.38, by - 1.06), D(0, by - 1.2), D(0.38, by - 1.06), D(0.9, by - 0.42), D(1.55, by + 0.02)];
      line(R, trim, [0.4, 0.6, 0.4], { col: R.paper, min: 0.7 });
      const ck = E(...D(-0.55, by - 0.45), rx * 0.2, rx * 0.2); region(R, ck, { t: T({ b: 0.1, f: (x, y) => 0.3 * Math.sin(Math.atan2(y, x) * 12) }), a: 45, edge: 0.2 });
      castBrim(R, H, by + 0.15, 0.25);
    }
  }
  function castBrim(R, H, yn, depth) {
    const s = R.faceShape; if (!s) return;
    const y0 = H.cy + yn * H.ry, d = depth * H.ry;
    shade(R, s, (x, y) => { const k = (y - y0) / d; return k < -0.15 ? 0 : k < 0 ? 0.85 : k > 1 ? 0 : 0.85 * (1 - k) * (1 - k); }, 28, { wmax: 0.7, th: 0.02 });
  }

  /* ------------------------------------------------------------- clothing */
  function drawBody(R, H, b) {
    const cx = 50 + (b.dx || 0), ny = b.ny || (H.cy + H.ry * (b.nk || 1.19)), sw = b.sw || 40, sy = b.sy || ny + 7;
    const ty = b.type || 'suit', tone = b.tone !== undefined ? b.tone : 0.55;
    const coatT = (bl) => T({ b: tone * 0.6, k: 0.55, e: [cx - 4, ny + 34, sw * 1.15, 52], bl: (bl || []).concat([[cx + sw * 0.75, ny + 30, 16, 0.18]]) });
    const torso = S(sym(cx, [[cx, ny - 2, 1], [cx + 9, ny - 2], [cx + sw * 0.55, sy - 1], [cx + sw * 0.85, sy + 4], [cx + sw * 0.98, sy + 16], [cx + sw + 2, 127, 1], [cx, 127, 1]]));
    const vy = b.vy || ny + 26;
    if (ty === 'robe') {
      region(R, torso, { t: coatT(), a: 75, bend: 3, x: -15, xt: 0.45, x2: 30, x2t: 0.75 });
      // ermine shoulder cape: white fur with black tails
      const cape = S(sym(cx, [[cx, ny + 2, 1], [cx + 10, ny - 1], [cx + sw * 0.6, sy], [cx + sw * 0.92, sy + 10], [cx + sw * 0.96, sy + 22], [cx + sw * 0.7, sy + 26], [cx + 18, sy + 22], [cx + 6, ny + 22], [cx, ny + 24, 1]]));
      region(R, cape, { t: T({ b: 0.06, k: 0.3, e: [cx - 5, sy + 10, sw, 26] }), a: 80, bend: 1, dots: true, dhi: 0.4, edge: 0.25 });
      if (R.lod || R.scale > 0.6) { const c = R.ctx; c.save(); c.clip(cape.p); for (let i = 0; i < 26; i++) { const x = cx - sw + (i * 37 % 100) / 100 * sw * 2, y = sy - 4 + ((i * 53) % 29); const p = Lp([[x - 0.7, y - 1.8], [x + 0.7, y - 1.8], [x + 0.25, y + 1.8], [x, y + 2.4], [x - 0.25, y + 1.8]]); inkFill(R, p); } c.restore(); }
    } else {
      region(R, torso, { t: coatT(), a: 72, bend: 3, x: -18, xt: 0.42, x2: 20, x2t: 0.78, sp: b.sp || 1 });
    }
    if (b.pin && R.lod) { const c = R.ctx; c.save(); c.clip(torso.p); for (let i = -10; i <= 10; i++) line(R, [[cx + i * 4.2 - 1, ny + 2], [cx + i * 4.2 + (i * 0.25), 128]], [0.12, 0.14, 0.12], { col: R.paper, alpha: 0.55, min: 0.35 }); c.restore(); }
    return { cx, ny, sw, sy, vy, torso };
  }
  function drawDress(R, H, B, b) {
    const { cx, ny, vy } = B;
    const ty = b.type || 'suit';
    // shirt / blouse front
    if (ty === 'suit' || ty === 'frock' || ty === 'robe' || ty === 'waistcoat' || ty === 'trench' || ty === 'overcoat') {
      const sh = S([[cx - 7, ny - 2, 1], [cx + 7, ny - 2, 1], [cx + 4.5, ny + 14], [cx, vy, 1], [cx - 4.5, ny + 14]]);
      region(R, sh, { t: T({ b: b.shirt || 0.04, k: 0.18, e: [cx - 2, ny + 8, 10, 20], bl: [[cx + 4, ny + 3, 4, 0.25]] }), a: -4, x: 60, xt: 0.5 });
      if (ty === 'waistcoat') {
        for (const sd of [-1, 1]) { const w = S([[cx + sd * 3.5, ny + 12, 1], [cx + sd * 8, ny + 6], [cx + sd * 15, ny + 30], [cx + sd * 15, 127, 1], [cx, 127, 1], [cx, vy - 6, 1]]); region(R, w, { t: T({ b: 0.35, k: 0.4, e: [cx + sd * 6, ny + 30, 14, 30] }), a: sd * 30, x: sd * -60, xt: 0.4, edge: 0.2 }); }
        for (let i = 0; i < 3; i++) dot(R, cx + 0.5, vy + 1 + i * 6, 0.7, R.paper), R.ctx.strokeStyle = R.ink;
      }
    }
    // collar
    const col = b.collar || 'turn';
    if (col === 'wing') {
      const band = S([[cx - 6.5, ny - 6], [cx, ny - 5.2], [cx + 6.5, ny - 6], [cx + 6.8, ny + 1], [cx + 1.2, ny + 2.5, 1], [cx - 1.2, ny + 2.5, 1], [cx - 6.8, ny + 1]]);
      region(R, band, { t: T({ b: 0.03, k: 0.3, e: [cx - 1, ny - 2, 8, 5] }), a: 0, edge: 0.25 });
      for (const sd of [-1, 1]) { const w = Lp([[cx + sd * 1.2, ny + 0.5], [cx + sd * 4.5, ny + 1.5], [cx + sd * 2.2, ny + 4.2]]); region(R, w, { t: T({ b: 0.08 }), a: 45, edge: 0.25 }); }
    } else if (col === 'turn') {
      for (const sd of [-1, 1]) { const w = S([[cx + sd * 0.4, ny + 5.5, 1], [cx + sd * 7, ny - 3.5], [cx + sd * 8.5, ny + 0.5], [cx + sd * 5.8, ny + 9, 1]]); region(R, w, { t: T({ b: 0.05, k: 0.25, e: [cx + sd * 4, ny + 2, 5, 6] }), a: sd * 40, edge: 0.25 }); }
    } else if (col === 'high') {
      // a boned lace collar right up under the jaw, its frill catching the light
      const hw = b.collarW || 9;
      const band = S([[cx - hw, ny - 11], [cx, ny - 9.6], [cx + hw, ny - 11], [cx + hw + 0.9, ny + 2], [cx, ny + 3.4], [cx - hw - 0.9, ny + 2]]);
      region(R, band, { t: T({ b: 0.06, k: 0.5, e: [cx - 1.5, ny - 4, hw + 1.5, 9], bl: [[cx + 1.5, ny - 10.5, hw * 0.75, 0.32]] }), a: 90, bend: 0.6, x: 8, xt: 0.5, edge: 0.25 });
      for (let i = -3; i <= 3; i++) if (i) line(R, [[cx + i * hw / 3.7, ny - 10.2 + Math.abs(i) * 0.25], [cx + i * hw / 3.5, ny - 4], [cx + i * hw / 3.3, ny + 2.6]], [0.06, 0.2, 0.06], { min: 0.35, alpha: 0.85 });
      for (let i = 0; i <= 12; i++) { const x = cx - hw + i * hw / 6, y = ny - 10.6 + Math.abs(i - 6) * 0.24; dot(R, x, y, 0.5, R.paper); R.ctx.beginPath(); R.ctx.arc(x, y, 0.72, Math.PI, 0); R.ctx.lineWidth = Math.max(0.15, R.dev * 0.6); R.ctx.strokeStyle = R.ink; R.ctx.stroke(); }
    }
    // neckwear
    const tie = b.tie || 'four';
    const tt = b.tieTone !== undefined ? b.tieTone : 0.55;
    if (tie === 'four') {
      const knot = Lp([[cx - 2.2, ny + 2.6], [cx + 2.2, ny + 2.6], [cx + 1.4, ny + 6.8], [cx - 1.4, ny + 6.8]]);
      region(R, knot, { t: T({ b: tt + 0.1 }), a: 60, edge: 0.2 });
      const bl = S([[cx - 1.4, ny + 6.8, 1], [cx + 1.4, ny + 6.8, 1], [cx + 3.4, ny + 22], [cx + 0.4, vy + 2, 1], [cx - 2.8, ny + 22]]);
      const stripes = b.tieStripe ? (x, y) => (Math.sin((x + y) * 2.2) > 0.3 ? -0.4 : 0.1) : null;
      region(R, bl, { t: T({ b: tt, k: 0.3, e: [cx - 1, ny + 14, 4, 12], f: stripes }), a: 75, x: b.tieStripe ? null : -10, xt: 0.5, edge: 0.2 });
    } else if (tie === 'bow') {
      const bw = S([[cx, ny + 3.2, 1], [cx - 5, ny + 0.6], [cx - 5.4, ny + 6.2], [cx, ny + 3.8, 1], [cx + 5.4, ny + 6.2], [cx + 5, ny + 0.6]]);
      region(R, bw, { t: T({ b: tt + 0.2, k: 0.3, bl: [[cx - 3, ny + 2, 2, -0.3]] }), a: 0, x: 80, xt: 0.5, edge: 0.2 });
      const k = E(cx, ny + 3.5, 1.3, 1.6); region(R, k, { t: T({ b: tt + 0.3 }), a: 90, edge: 0.15 });
    } else if (tie === 'cravat') {
      const cv = S([[cx - 4.5, ny + 0], [cx + 4.5, ny + 0], [cx + 5.2, ny + 8], [cx + 2.5, ny + 18], [cx, ny + 20], [cx - 2.5, ny + 18], [cx - 5, ny + 8]]);
      region(R, cv, { t: T({ b: 0.18, k: 0.4, e: [cx - 1, ny + 8, 6, 12] }), a: 20, bend: 1, x: -50, xt: 0.45, edge: 0.2 });
      if (R.lod) for (let i = 0; i < 5; i++) line(R, [[cx - 4 + i * 1.8, ny + 1], [cx - 3 + i * 1.4, ny + 10], [cx - 1.5 + i * 0.8, ny + 18]], [0.05, 0.25, 0.05], { min: 0.35 });
      if (b.pinStone) { const st = E(cx, ny + 7, 1.2, 1.5); region(R, st, { t: T({ b: 0.5, bl: [[cx - 0.4, ny + 6.5, 0.5, -0.5]] }), a: 45, edge: 0.2 }); }
    } else if (tie === 'scarf') {
      const sc = S([[cx - 9, ny - 2], [cx + 9, ny - 2], [cx + 10, ny + 6], [cx + 4, ny + 9], [cx + 6, ny + 26], [cx + 1, ny + 27], [cx - 1, ny + 9], [cx - 9, ny + 6]]);
      region(R, sc, { t: T({ b: 0.3, k: 0.4, e: [cx, ny + 8, 10, 12], f: (x, y) => (Math.floor((x - y * 0.3) / 2.2) % 2 ? 0.2 : -0.05) }), a: 40, x: -40, xt: 0.4, edge: 0.22 });
    }
    // lapels
    const lp = b.lapel || (ty === 'suit' ? 'notch' : ty === 'frock' ? 'silk' : null);
    if (lp && lp !== 'none') {
      for (const sd of [-1, 1]) {
        const peak = lp === 'peak';
        const pts = [[cx + sd * 7.2, ny - 2.4, 1], [cx + sd * 12, ny + 1], [cx + sd * (peak ? 16.5 : 14.2), ny + (peak ? 5 : 8), 1], [cx + sd * (peak ? 12.4 : 11.6), ny + (peak ? 8.5 : 9.6), 1], [cx + sd * 13.6, ny + 12, 1], [cx + sd * 8, vy - 4], [cx + sd * 1.2, vy + 5, 1], [cx + sd * 1.0, vy + 1, 1], [cx + sd * 4.6, ny + 14], [cx + sd * 6.8, ny + 2]];
        const s = S(sd < 0 ? pts.reverse() : pts);
        const lt = lp === 'silk' ? T({ b: 0.55, k: 0.4, bl: [[cx + sd * 9, ny + 10, 6, sd < 0 ? -0.45 : -0.1]] }) : T({ b: (b.tone !== undefined ? b.tone : 0.55) * 0.65, k: 0.5, e: [cx + sd * 8, ny + 16, 10, 18] });
        region(R, s, { t: lt, a: sd * (lp === 'silk' ? 85 : 62), bend: sd, x: lp === 'silk' ? null : sd * -30, xt: 0.5, edge: 0.22 });
      }
    }
    if (b.lapel === 'fur') {
      for (const sd of [-1, 1]) {
        const base = [[cx + sd * 6, ny - 4], [cx + sd * 14, ny - 2], [cx + sd * 25, ny + 5], [cx + sd * 22, ny + 22], [cx + sd * 13, 127, 1], [cx + sd * 4, 127, 1], [cx + sd * 4.5, ny + 18]];
        // a ragged pelt edge
        const poly = cr(base, true, 14).map((q, i) => { const n = Math.sin(i * 2.7) * 0.9 + Math.sin(i * 7.3) * 0.5; return [q[0] + n * sd * 0.8, q[1] + n * 0.4]; });
        const s2 = shp(poly);
        region(R, s2, { t: T({ b: 0.38, k: 0.55, e: [cx + sd * 13, ny + 14, 15, 22] }), a: sd * 78, bend: sd * 1.5, x: sd * 15, xt: 0.45, sp: 0.85 });
        const c = R.ctx; c.save(); c.clip(s2.p);
        const n = R.lod ? 150 : 60;
        for (let i = 0; i < n; i++) {
          const fx = ((i * 0.6180339) % 1), fy = ((i * 0.7548776) % 1);
          const x = cx + sd * (4 + fx * 21), y = ny - 4 + fy * 54, ln = 1.6 + (i % 3) * 0.5;
          const pts = [[x, y], [x + sd * ln * 0.5, y + ln * 0.6], [x + sd * ln * 0.2, y + ln * 1.2]];
          line(R, pts, [0.05, 0.3, 0.02], { col: i % 2 ? R.paper : R.ink, alpha: i % 2 ? 0.8 : 0.75, min: 0.35 });
        }
        c.restore();
      }
    }
    if (b.trench) {
      for (const sd of [-1, 1]) {
        const s = S([[cx + sd * 5, ny - 12], [cx + sd * 16, ny - 8], [cx + sd * 24, ny + 4], [cx + sd * 18, ny + 20], [cx + sd * 4, 127, 1], [cx + sd * 1, 127, 1], [cx + sd * 3, ny + 10]]);
        region(R, s, { t: T({ b: 0.55, k: 0.45, e: [cx + sd * 12, ny, 14, 18], bl: [[cx + sd * 7, ny - 4, 6, sd > 0 ? 0.3 : -0.1]] }), a: sd * 70, x: sd * -25, xt: 0.45, edge: 0.25 });
      }
    }
    // chest extras
    if (b.square) { const ps = Lp([[cx + 17, ny + 23], [cx + 19, ny + 19.5], [cx + 20.5, ny + 22], [cx + 22.5, ny + 19.8], [cx + 23.5, ny + 23.5]]); region(R, ps, { t: T({ b: 0.06 }), a: 45, edge: 0.22 }); line(R, [[cx + 16, ny + 24], [cx + 25, ny + 23.6]], [0.3, 0.3, 0.3], { min: 0.6 }); }
    if (b.flower) { const fx = cx - 15, fy = ny + 10; for (let i = 0; i < 7; i++) { const a = i / 7 * Math.PI * 2; const p = E(fx + Math.cos(a) * 1.4, fy + Math.sin(a) * 1.4, 1.3, 1.1, a); region(R, p, { t: T({ b: 0.15, bl: [[fx, fy, 1.5, 0.3]] }), a: a * 57, edge: 0.15 }); } dot(R, fx, fy, 0.8); }
    if (b.rosette) { const fx = cx - 16, fy = ny + 12; for (const sd of [-1, 1]) { const rb = Lp([[fx + sd * 0.6, fy + 1], [fx + sd * 2.6, fy + 9], [fx + sd * 1.4, fy + 8], [fx + sd * 0.4, fy + 9.5]]); region(R, rb, { t: T({ b: 0.7 }), a: 90, edge: 0.15 }); } const o = E(fx, fy, 3.4, 3.4); region(R, o, { t: (x, y) => 0.2 + 0.5 * (Math.sin(Math.atan2(y - fy, x - fx) * 14) > 0 ? 1 : 0), a: 45, edge: 0.2 }); const ii = E(fx, fy, 1.4, 1.4); region(R, ii, { t: T({ b: 0.9 }), a: 0, wmax: 1 }); }
    if (b.chain) { const p = [[cx + 3, vy + 10], [cx + 9, vy + 14], [cx + 16, vy + 12]]; const poly = cr(p, false, 20); for (let i = 0; i < poly.length; i += 2) { const q = poly[i]; const c = R.ctx; c.beginPath(); c.ellipse(q[0], q[1], 0.55, 0.38, i * 0.4, 0, Math.PI * 2); c.lineWidth = Math.max(0.18, R.dev * 0.6); c.strokeStyle = R.ink; c.stroke(); } }
    if (b.pearls) { const n = b.pearls === 'choker' ? 13 : 15; for (let row = 0; row < (b.pearls === 'choker' ? 2 : 1); row++) for (let i = 0; i < n; i++) { const t = i / (n - 1); const a = Math.PI * (0.1 + 0.8 * t); const x = cx - Math.cos(a) * (b.pearls === 'choker' ? 6.6 : 9), y = (b.pearls === 'choker' ? ny - 4.5 + row * 2.1 : ny + 3) + Math.sin(a) * (b.pearls === 'choker' ? 1.6 : 7); const p = E(x, y, 0.95, 0.95); region(R, p, { t: T({ b: 0.05, k: 0.7, e: [x, y, 0.95, 0.95] }), a: 45, edge: 0.18 }); } }
    if (b.brooch) { const bx = cx, by = b.broochY || (col === 'high' ? ny + 0.8 : ny + 4); const o = E(bx, by, 3.2, 4); region(R, o, { t: T({ b: 0.7 }), a: 0, wmax: 1, edge: 0.2 }); const i2 = E(bx, by, 2.3, 3); region(R, i2, { t: T({ b: 0.06, k: 0.3, e: [bx, by, 2.3, 3] }), a: 0, edge: 0.15 }); const prof = S([[bx - 0.4, by - 2], [bx + 0.8, by - 1.6], [bx + 0.9, by - 0.6], [bx + 1.4, by + 0.2], [bx + 0.6, by + 0.6], [bx + 0.8, by + 1.6], [bx - 0.2, by + 2.4, 1], [bx - 1.2, by + 2.4, 1], [bx - 1.4, by]]); region(R, prof, { t: T({ b: 0.35 }), a: 90, knock: false }); }
    if (b.lace && R.lod) { const c = R.ctx; c.save(); c.clip(b.laceClip ? b.laceClip.p : B.torso.p); for (let i = 0; i < 40; i++) { const a = i * 2.4, rr = 4 + (i % 7) * 2; const x = cx + Math.cos(a) * rr * 1.3, y = ny + 8 + Math.sin(a) * rr * 0.7; c.beginPath(); c.arc(x, y, 0.8, 0, 6.283); c.lineWidth = Math.max(0.15, R.dev * 0.5); c.strokeStyle = R.paper; c.stroke(); } c.restore(); }
    if (b.office) officeChain(R, cx, ny);
    if (b.medal) { const mx = cx - 13, my = ny + 18; const rb = Lp([[mx - 2, my - 6], [mx + 2, my - 6], [mx + 2, my - 1], [mx - 2, my - 1]]); region(R, rb, { t: (x) => Math.sin(x * 5) > 0 ? 0.8 : 0.15, a: 90, edge: 0.15 }); const m = E(mx, my + 1.5, 2.4, 2.4); region(R, m, { t: T({ b: 0.12, k: 0.6, e: [mx, my + 1.5, 2.4, 2.4] }), a: 45, edge: 0.2 }); }
  }
  function officeChain(R, cx, ny) {
    const links = [];
    for (let sd of [-1, 1]) for (let i = 0; i < 9; i++) { const t = i / 8; links.push([cx + sd * (19 - t * 13 + Math.sin(t * 3) * 2), ny + 2 + t * 22 + Math.sin(t * 3.1) * 2]); }
    for (const [x, y] of links) { const l = E(x, y, 1.6, 1.25); region(R, l, { t: T({ b: 0.15, k: 0.7, e: [x, y, 1.6, 1.25] }), a: 45, edge: 0.18 }); dot(R, x, y, 0.35); }
    // badge of the Free City: a shield with a ship
    const bx = cx, by = ny + 30;
    const sh = S([[bx - 5.5, by - 5, 1], [bx + 5.5, by - 5, 1], [bx + 5.2, by + 2], [bx, by + 7.5, 1], [bx - 5.2, by + 2]]);
    region(R, sh, { t: T({ b: 0.12, k: 0.55, e: [bx, by, 6, 7] }), a: 0, edge: 0.3 });
    line(R, [[bx - 3.5, by + 0.8], [bx, by + 2.2], [bx + 3.5, by + 0.8]], [0.4, 0.5, 0.4], { min: 0.6 });
    line(R, [[bx, by - 3.6], [bx, by + 1]], [0.25, 0.3, 0.25], { min: 0.5 });
    const sail = Lp([[bx + 0.4, by - 3.4], [bx + 3, by + 0.2], [bx + 0.4, by + 0.2]]); region(R, sail, { t: T({ b: 0.6 }), a: 90 });
    const cr2 = Lp([[bx - 4, by - 9], [bx - 2.5, by - 12], [bx - 1, by - 9.5], [bx, by - 12.5], [bx + 1, by - 9.5], [bx + 2.5, by - 12], [bx + 4, by - 9], [bx + 3.5, by - 6], [bx - 3.5, by - 6]]);
    region(R, cr2, { t: T({ b: 0.2, k: 0.5, e: [bx, by - 9, 4, 3] }), a: 0, edge: 0.25 });
  }

  /* ------------------------------------------------------------ face extras */
  function drawAcc(R, H, acc) {
    if (!acc) return;
    const F = H.F, rx = H.rx, ey = H.eyeY !== undefined ? H.eyeY : -0.02, es = H.eyeSp || 0.39, my = H.mouthY !== undefined ? H.mouthY : 0.56;
    for (const a of acc) {
      if (a === 'monocle') {
        const c = F(es, ey + 0.01); const r = rx * 0.27;
        const ring = R.ctx; ring.save(); ring.beginPath(); ring.arc(c[0], c[1], r, 0, 6.283); ring.lineWidth = Math.max(0.55, R.dev); ring.strokeStyle = R.ink; ring.stroke();
        ring.beginPath(); ring.arc(c[0], c[1], r + 0.35, 0, 6.283); ring.lineWidth = Math.max(0.2, R.dev * 0.5); ring.stroke();
        ring.beginPath(); ring.arc(c[0] - r * 0.25, c[1] - r * 0.25, r * 0.55, 3.6, 4.6); ring.lineWidth = Math.max(0.25, R.dev * 0.7); ring.strokeStyle = R.paper; ring.stroke(); ring.restore();
        line(R, [[c[0] + r * 0.9, c[1] + r * 0.4], [c[0] + r * 1.6, c[1] + r * 2.5], [c[0] + r * 1.2, c[1] + r * 5.5], [c[0] + r * 1.9, c[1] + r * 8.5]], [0.12, 0.16, 0.12], { min: 0.4 });
      }
      if (a === 'specs' || a === 'pince' || a === 'halfmoon' || a === 'horn') {
        const c = R.ctx; c.save(); c.strokeStyle = R.ink;
        const w = a === 'horn' ? 0.75 : 0.35, rr = a === 'horn' ? 0.22 : 0.2;
        for (const sd of [-1, 1]) {
          const p = F(sd * es, ey + 0.02 + (a === 'halfmoon' ? 0.06 : 0));
          c.beginPath();
          if (a === 'halfmoon') c.ellipse(p[0], p[1], rx * rr * 1.05, rx * rr * 0.7, 0, 0, Math.PI);
          else c.ellipse(p[0], p[1], rx * rr * (a === 'horn' ? 1.12 : 1), rx * rr * (a === 'horn' ? 0.88 : 0.95), 0, 0, Math.PI * 2);
          c.lineWidth = Math.max(w, R.dev * (a === 'horn' ? 1.4 : 0.9)); c.stroke();
          if (R.lod) { c.beginPath(); c.ellipse(p[0] - rx * 0.05, p[1] - rx * 0.05, rx * rr * 0.6, rx * rr * 0.5, 0, 3.5, 4.4); c.lineWidth = Math.max(0.2, R.dev * 0.6); c.strokeStyle = R.paper; c.stroke(); c.strokeStyle = R.ink; }
          if (a !== 'pince') { const t0 = F(sd * (es + rr * 1.05), ey), t1 = F(sd * 0.98, ey - 0.04, 0, 0); line(R, [t0, t1], [w, w * 0.8, w * 0.6], { min: 0.5 }); }
        }
        const b0 = F(-es + rx * 0 + 0.19, ey - 0.01), b1 = F(es - 0.19, ey - 0.01), bm = F(0, ey - 0.06, 0.25);
        line(R, [b0, bm, b1], [w, w * 0.9, w], { min: 0.55 });
        if (a === 'pince' || a === 'halfmoon') {
          // the safety chain loops off the outer lens, clear of the cheek, and falls to the lapel
          const p = F(-es - rr * 0.95, ey + 0.04 + (a === 'halfmoon' ? 0.06 : 0)), ex = H.O(-1.0, 0.3, 0)[0];
          line(R, [p, [ex - 0.6, p[1] + 3], [ex - 1.6, p[1] + 10], [ex - 1.2, p[1] + 19], [ex + 1.5, p[1] + 27]], [0.1, 0.16, 0.1], { min: 0.4 });
        }
        c.restore();
      }
      if (a === 'cigar') {
        const m = F(0.22, my + 0.03);
        const s = S([[m[0], m[1] - 1.2, 1], [m[0] + 11, m[1] + 1.6], [m[0] + 11.6, m[1] + 3.2, 1], [m[0] + 10.6, m[1] + 4.8, 1], [m[0] - 0.4, m[1] + 1.6, 1]]);
        region(R, s, { t: T({ b: 0.62, bl: [[m[0] + 5, m[1], 2, -0.3]] }), a: 15, x: 100, xt: 0.5, edge: 0.2 });
        const band = Lp([[m[0] + 3, m[1] - 0.5], [m[0] + 4.6, m[1] - 0.1], [m[0] + 4.2, m[1] + 2.9], [m[0] + 2.6, m[1] + 2.4]]); region(R, band, { t: T({ b: 0.06 }), a: 0, edge: 0.15 });
        const ash = Lp([[m[0] + 11.2, m[1] + 1.7], [m[0] + 12.8, m[1] + 2.2], [m[0] + 12.2, m[1] + 5.2], [m[0] + 10.6, m[1] + 4.8]]); region(R, ash, { t: T({ b: 0.15 }), a: 70, dots: true, edge: 0.15 });
        smoke(R, m[0] + 12.5, m[1] + 2, 1);
      }
      if (a === 'cigarette') {
        const m = F(0.25, my + 0.03);
        const s = Lp([[m[0], m[1] - 0.35], [m[0] + 7, m[1] + 1.6], [m[0] + 6.8, m[1] + 2.5], [m[0] - 0.2, m[1] + 0.5]]);
        region(R, s, { t: T({ b: 0.04 }), a: 15, edge: 0.18 });
        dot(R, m[0] + 7.1, m[1] + 2, 0.6, R.glow || R.ink);
        smoke(R, m[0] + 7.4, m[1] + 1.4, 0.8);
      }
      if (a === 'pipe') {
        const m = F(0.2, my + 0.04);
        line(R, [[m[0], m[1]], [m[0] + 5, m[1] + 2.6], [m[0] + 8, m[1] + 3]], [0.8, 0.9, 0.9], { min: 0.8 });
        const bw = S([[m[0] + 7, m[1] + 0.5], [m[0] + 11, m[1] + 0.5], [m[0] + 10.6, m[1] + 6], [m[0] + 8.8, m[1] + 7.2], [m[0] + 7.2, m[1] + 6]]);
        region(R, bw, { t: T({ b: 0.5, k: 0.5, e: [m[0] + 9, m[1] + 3.5, 2, 3.5] }), a: 80, x: -10, xt: 0.5, edge: 0.25 });
        smoke(R, m[0] + 9, m[1], 1);
      }
      if (a === 'holder') {
        const m = F(0.25, my + 0.02);
        line(R, [[m[0], m[1]], [m[0] + 14, m[1] - 4]], [0.6, 0.55, 0.5], { min: 0.7 });
        const s = Lp([[m[0] + 13.6, m[1] - 4.6], [m[0] + 18.6, m[1] - 6.2], [m[0] + 18.9, m[1] - 5.3], [m[0] + 13.9, m[1] - 3.5]]); region(R, s, { t: T({ b: 0.04 }), a: 0, edge: 0.18 });
        smoke(R, m[0] + 19, m[1] - 6, 0.8);
      }
      if (a === 'pen') {
        const p = H.Hd(-1.0, -0.15);
        const s = Lp([[p[0] - 1, p[1] - 9], [p[0] + 0.3, p[1] - 9.3], [p[0] + 2.6, p[1] + 5.5], [p[0] + 2, p[1] + 7.5], [p[0] + 1.2, p[1] + 5.8]]);
        region(R, s, { t: T({ b: 0.45, k: 0.4, e: [p[0], p[1], 2, 9] }), a: 80, edge: 0.2 });
      }
      if (a === 'veil') {
        const c = R.ctx; c.save();
        const v = S([H.Hd(-1.3, -0.5), H.Hd(0, -0.65), H.Hd(1.4, -0.5), H.Hd(1.25, 0.2), H.Hd(0.6, 0.32), H.Hd(0, 0.3), H.Hd(-0.6, 0.32), H.Hd(-1.2, 0.2)]);
        c.clip(v.p); c.strokeStyle = R.ink; c.lineWidth = Math.max(0.13, R.dev * 0.55); c.globalAlpha = 0.85;
        const g = R.lod ? 1.6 : 2.4;
        c.beginPath();
        for (let k = -40; k < 40; k++) { c.moveTo(v.bb[0] + k * g, v.bb[1]); c.lineTo(v.bb[0] + k * g + 30, v.bb[1] + 30); c.moveTo(v.bb[2] - k * g, v.bb[1]); c.lineTo(v.bb[2] - k * g - 30, v.bb[1] + 30); }
        c.stroke();
        if (R.lod) { c.globalAlpha = 1; for (let i = 0; i < 9; i++) { const p = [v.bb[0] + ((i * 37) % 100) / 100 * (v.bb[2] - v.bb[0]), v.bb[1] + ((i * 61) % 100) / 100 * (v.bb[3] - v.bb[1])]; dot(R, p[0], p[1], 0.45); } }
        c.restore();
        line(R, [H.Hd(-1.2, 0.2), H.Hd(-0.6, 0.32), H.Hd(0, 0.3), H.Hd(0.6, 0.32), H.Hd(1.25, 0.2)], [0.15, 0.22, 0.15], { min: 0.4, alpha: 0.8 });
      }
      if (a === 'carnation') { /* handled by body.flower */ }
      if (a === 'toothpick') { const m = F(-0.25, my + 0.02); line(R, [[m[0], m[1]], [m[0] - 5, m[1] + 2.4]], [0.3, 0.3, 0.2], { min: 0.45 }); }
    }
  }
  function smoke(R, x, y, k) {
    if (!R.lod) return;
    for (let j = 0; j < 2; j++) {
      const pts = []; for (let i = 0; i < 7; i++) pts.push([x + Math.sin(i * 1.3 + j * 2) * (1.5 + i * 0.5) * k + j * 1.2, y - i * 3.2 * k]);
      line(R, pts, [0.25, 0.22, 0.02], { min: 0.35, alpha: 0.7 });
    }
  }

  /* ----------------------------------------------------------- backgrounds */
  function background(R, bg) {
    bg = bg || {};
    const o = E(OV.cx, OV.cy, OV.rx + 2, OV.ry + 2);
    const b = (bg.b !== undefined ? bg.b : 0.2) + 0.14;
    const head = bg.head || [50, 48];
    const tone = T({ b: b, f: (x, y) => {
      let t = (bg.grad === undefined ? 0.16 : bg.grad) * (bg.cc === false ? clamp((x - 25) / 70, 0, 1) : clamp((70 - x) / 60, 0, 1)) + 0.1 * clamp((y - 20) / 100, 0, 1);
      t -= (bg.shadow === undefined ? 0.12 : bg.shadow) * Math.exp(-(((x - head[0] - 22) / 18) ** 2 + ((y - head[1] + 4) / 26) ** 2));
      t -= (bg.halo === undefined ? 0 : bg.halo) * Math.exp(-(((x - head[0]) / 22) ** 2 + ((y - head[1]) / 26) ** 2));
      const ex = (x - OV.cx) / OV.rx, ey = (y - OV.cy) / OV.ry, r = Math.sqrt(ex * ex + ey * ey);
      t += (bg.rim === undefined ? 0.14 : bg.rim) * clamp((r - 0.78) / 0.22, 0, 1);
      if (bg.fog) t += bg.fog(x, y);
      return R.scale < 0.9 ? t * (bg.smallK || 0.72) : t;
    } });
    region(R, o, { t: tone, a: bg.a || 0, x: bg.x === undefined ? 62 : bg.x, xt: bg.xt || 0.42, sp: bg.sp || 1.05, x2: bg.x2, x2t: bg.x2t });
    if (bg.rays) { const c = R.ctx; c.save(); c.clip(o.p); c.strokeStyle = R.ink; for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; c.beginPath(); c.moveTo(bg.rays[0] + Math.cos(a) * 8, bg.rays[1] + Math.sin(a) * 8); c.lineTo(bg.rays[0] + Math.cos(a) * 80, bg.rays[1] + Math.sin(a) * 80); c.lineWidth = Math.max(0.15, R.dev * 0.5); c.globalAlpha = 0.45; c.stroke(); } c.restore(); }
  }

  /* ------------------------------------------------------- a whole sitter */
  function drawPerson(R, P) {
    const hd = Object.assign({ cx: 50, cy: 47, rx: 14, ry: 18 }, P.head);
    const k = P.k || 1.16; hd.rx *= k; hd.ry *= k; hd.cy = 47 + (hd.cy - 47) - (k - 1) * 9;
    const H = mkHead(hd);
    R.faceShape = null;
    background(R, Object.assign({ head: [H.cx, H.cy] }, P.bg));
    if (P.pre) P.pre(R, H);
    drawHair(R, H, P.hair, 'back');
    const B = drawBody(R, H, P.body || {});
    drawNeck(R, H, P.neck);
    drawDress(R, H, B, P.body || {});
    if (P.hat && P.hat.type === 'widow') { /* brim drawn later */ }
    for (const sd of [-1, 1]) if (!P.noEars && !(P.hair && P.hair.hideEars)) drawEar(R, H, sd);
    drawFace(R, H);
    drawBeard(R, H, P.beard);
    drawHair(R, H, P.hair, 'front');
    drawHat(R, H, P.hat);
    drawAcc(R, H, P.acc);
    if (P.post) P.post(R, H);
  }

  /* --------------------------------------------------------------- sitters */
  const RIVAL = 'Rival', CIVIC = 'Civic', COUNCIL = 'Council', AVATAR = 'Avatar';
  const SIT = {};
  function def(id, meta, spec) { SIT[id] = Object.assign({ id }, meta, { spec }); }

  def('baron-ashgrove', { name: 'Baron Ashgrove', group: RIVAL, line: 'Land hoarder. Never sells a deed; borrows heavily to build.', motto: 'TERRA FIRMA' }, {
    head: { cx: 50, cy: 49, rx: 14.6, ry: 18.6, turn: -0.3, jaw: 0.95, chin: 0.62, jowl: 0.9, age: 0.75, brow: 'heavy', eyeW: 0.95, eyeOpen: 0.7, hooded: true, nose: 'bulb', noseL: 1.05, mouth: 'frown', doubleChin: true, look: -0.03 },
    hair: { type: 'parted', tone: 0.12, part: 0.3 },
    beard: { type: 'mutton', tone: 0.18, stache: 'walrus' },
    hat: { type: 'top', y: -0.6 },
    body: { type: 'frock', tone: 0.75, collar: 'wing', tie: 'cravat', pinStone: true, lapel: 'fur', sw: 42, chain: true },
    acc: ['monocle'],
    bg: { b: 0.24, grad: 0.26 },
    chip: { cy: 46, r: 35 }
  });
  def('mrs-vell', { name: 'Mrs. Henrietta Vell', group: RIVAL, line: 'Value investor. Buys stocks in the busts and loathes debt.', motto: 'PATIENTIA' }, {
    head: { cx: 50, cy: 51, rx: 12.6, ry: 17.4, turn: 0.32, fem: true, jaw: 0.8, chin: 0.46, age: 0.5, brow: 'raised', browW: 0.85, eyeW: 0.92, eyeOpen: 0.72, hooded: true, nose: 'long', noseL: 1.08, noseW: 0.82, mouth: 'smirk', mouthW: 0.85, lips: 0.28, chinLen: 0.04, look: 0.03 },
    hair: { type: 'bun', tone: 0.74, vol: 0.2 },
    body: { type: 'blouse', tone: 0.62, collar: 'high', tie: 'none', lapel: 'notch', sw: 31, sy: 84, brooch: true },
    acc: ['pince'],
    neck: { w: 0.48 },
    chip: { cy: 49, r: 33 },
    bg: { b: 0.2 }
  });
  def('lucky-corran', { name: '\u201cLucky\u201d Corran', group: RIVAL, line: "Speculator. Margin, momentum, and a regular at the Harbourmaster's.", motto: 'FORTES FORTUNA' }, {
    head: { cx: 51, cy: 50, rx: 13.6, ry: 17.6, turn: 0.26, roll: 0.07, jaw: 0.9, chin: 0.58, age: 0.2, brow: 'raised', eyeOpen: 0.85, squint: true, nose: 'straight', mouth: 'grin', dimple: true, look: 0.03 },
    hair: { type: 'slick', tone: 0.85 },
    beard: { type: 'pencil', tone: 0.9 },
    hat: { type: 'fedora', y: -0.68, low: 0.1, tone: 0.3 },
    body: { type: 'suit', tone: 0.5, collar: 'turn', tie: 'four', tieStripe: true, tieTone: 0.5, lapel: 'peak', pin: true, square: true, flower: true, sw: 41 },
    acc: ['cigar'],
    bg: { b: 0.22 }
  });
  def('councillor-brask', { name: 'Councillor Brask', group: RIVAL, line: 'Political. Buys influence and tables motions against the leader.', motto: 'VOX POPULI' }, {
    head: { cx: 50, cy: 50, rx: 16, ry: 18.4, turn: 0.12, jaw: 1.02, chin: 0.68, jowl: 1, age: 0.55, brow: 'heavy', eyeW: 0.9, eyeOpen: 0.75, nose: 'bulb', noseW: 1.1, mouth: 'set', doubleChin: true, mouthW: 1.05 },
    hair: { type: 'bald', tone: 0.6 },
    beard: { type: 'handlebar', tone: 1.1 },
    neck: { w: 0.72 },
    body: { type: 'suit', tone: 0.45, collar: 'turn', tie: 'bow', tieTone: 0.6, lapel: 'notch', rosette: true, sw: 44, chain: true },
    bg: { b: 0.2 }
  });
  def('hollis-trust', { name: 'The Hollis Trust', group: RIVAL, line: 'Conservative bond-buyer. Lends to everyone, at a high rate.', motto: 'SECURITAS' }, {
    head: { cx: 50, cy: 48, rx: 12.4, ry: 18.8, turn: -0.18, jaw: 0.78, chin: 0.48, age: 0.95, brow: 'stern', browW: 0.9, eyeW: 0.85, eyeOpen: 0.75, hooded: true, nose: 'hook', noseL: 1.12, noseW: 0.85, mouth: 'frown', lips: 0.1, contrast: 0.06, bl: [] },
    hair: { type: 'tufts', tone: 0.12 },
    beard: { type: 'spade', tone: 0.12, stache: 'plain' },
    body: { type: 'frock', tone: 0.85, collar: 'wing', tie: 'cravat', lapel: 'silk', sw: 37, chain: true },
    acc: ['pince'],
    bg: { b: 0.26, grad: 0.3 }
  });
  def('dmitri-sol', { name: 'Dmitri Sol', group: RIVAL, line: 'Litigator. Writes tricky contracts and sues often.', motto: 'CAVEAT EMPTOR' }, {
    head: { cx: 50, cy: 48, rx: 12.8, ry: 18.6, turn: -0.34, jaw: 0.8, chin: 0.45, chinLen: 0.05, age: 0.3, brow: 'arched', eyeW: 0.95, eyeOpen: 0.65, hooded: true, nose: 'long', noseL: 1.1, noseW: 0.85, mouth: 'smirk', look: -0.04 },
    hair: { type: 'slick', tone: 0.92, part: 0.0, peak: true },
    beard: { type: 'vandyke', tone: 0.9 },
    body: { type: 'suit', tone: 0.78, collar: 'wing', tie: 'bow', tieTone: 0.7, lapel: 'silk', sw: 38, square: true },
    bg: { b: 0.22, grad: 0.3 }
  });
  def('widow-marchetti', { name: 'Widow Marchetti', group: RIVAL, line: 'Utility collector. Files a rate case every single year.', motto: 'LUX ET AQUA' }, {
    head: { cx: 50, cy: 51, rx: 13, ry: 17.2, turn: 0.22, fem: true, jaw: 0.8, chin: 0.5, age: 0.6, brow: 'arched', eyeOpen: 0.7, hooded: true, nose: 'hook', noseL: 1.0, mouth: 'set', lips: 0.6 },
    hair: { type: 'waves', tone: 0.75, hideEars: true },
    hat: { type: 'widow', y: -0.66 },
    body: { type: 'dress', tone: 0.9, collar: 'high', tie: 'none', sw: 33, sy: 84, pearls: 'choker', lace: true },
    acc: ['veil'],
    chip: { cy: 48, r: 35 },
    neck: { w: 0.48 },
    bg: { b: 0.2, grad: 0.24 }
  });

  def('pemberton', { name: 'Mr. Pemberton', group: CIVIC, line: 'The Clerk. Forty years at the Bureau of Deeds; nothing is locked to him.', motto: 'IN TRIPLICATE' }, {
    head: { cx: 50, cy: 50, rx: 13.8, ry: 17.8, turn: 0.2, jaw: 0.88, chin: 0.6, age: 0.9, brow: 'bushy', browTone: 'white', eyeW: 0.9, eyeOpen: 0.8, nose: 'bulb', noseL: 1.0, mouth: 'kind', look: 0.02, jowl: 0.35 },
    hair: { type: 'tufts', tone: 0.08 },
    beard: { type: 'walrus', tone: 0.1 },
    hat: { type: 'eyeshade', y: -0.44 },
    body: { type: 'waistcoat', tone: 0.3, collar: 'turn', tie: 'four', tieTone: 0.6, lapel: 'none', sw: 38, chain: true },
    acc: ['halfmoon', 'pen'],
    bg: { b: 0.18 }
  });
  def('harbourmaster', { name: 'The Harbourmaster', group: CIVIC, line: 'Runs the harbour after dark. Sends his regards.', motto: 'NOX' }, {
    head: { cx: 50, cy: 50, rx: 13.8, ry: 18, turn: -0.15, jaw: 0.95, chin: 0.62, skin: 0.62, contrast: 0.2, eyeOpen: 0.5, brow: 'heavy', mouth: 'set', iris: 0.5 },
    hair: { type: 'crop', tone: 0.95 },
    hat: { type: 'fedora', y: -0.5, low: 0.28, tone: 0.82 },
    body: { type: 'trench', tone: 0.92, collar: 'none', tie: 'four', tieTone: 0.95, shirt: 0.62, lapel: 'none', trench: true, sw: 44 },
    acc: ['cigarette'],
    chip: { cy: 50, r: 34 },
    bg: { b: 0.46, grad: 0.08, halo: 0.4, shadow: 0, rim: 0.3, fog: (x, y) => 0.12 * Math.sin(x * 0.12 + y * 0.03) * Math.exp(-(((y - 95) / 22) ** 2)) - 0.18 * Math.exp(-(((x - 18) / 14) ** 2 + ((y - 30) / 18) ** 2)) },
    post: (R, H) => {
      // the face is lost in shadow under the brim: a deep veil of cross lines, the eyes two glints
      const s = R.faceShape;
      // a touch of reflected fog models the jaw and chin, so the face is a head and not a hole
      const fogLift = (x, y) => { const xn = (x - H.cx) / H.rx, yn = (y - H.cy) / H.ry; return 0.22 * clamp((yn - 0.35) / 0.45, 0, 1) * clamp(0.6 - xn, 0, 1); };
      shade(R, s, (x, y) => 0.78 + 0.18 * ((x - H.cx) / H.rx) - fogLift(x, y), -40, { wmax: 0.85 });
      shade(R, s, (x, y) => 0.62 - fogLift(x, y) * 1.4, 50, { wmax: 0.75 });
      const ey = H.F(-0.37, -0.02), ey2 = H.F(0.37, -0.02);
      if (R.lod) { dot(R, ey[0], ey[1], 0.32, R.paper); dot(R, ey2[0], ey2[1], 0.28, R.paper); }
      // rim light along the jaw on the lit side
      line(R, [H.O(-1.0, -0.12, 0), H.O(-0.97, 0.22, 0.05), H.O(-0.84, 0.56, 0.24), H.O(-0.52, 0.86, 0.44), H.O(-0.16, 0.99, 0.56)], [0.05, 0.55, 0.05], { col: R.paper, alpha: 0.95, min: 0.55 });
      line(R, [H.O(-0.42, 0.5, 0.3), H.O(-0.3, 0.62, 0.35), H.O(-0.12, 0.66, 0.4)], [0.03, 0.22, 0.03], { col: R.paper, alpha: 0.5, min: 0.35 });
      const m = H.F(0.25, 0.59); dot(R, m[0] + 7.1, m[1] + 2, 0.9, R.paper); dot(R, m[0] + 7.1, m[1] + 2, 0.45, R.ink);
      // rim light: the fog lamp behind catches the hat and the collar
      const D = H.Hd, by = -0.5, low = 0.28;
      line(R, [D(-0.97, by - 0.05), D(-0.98, by - 0.5), D(-0.82, by - 1.02), D(-0.35, by - 0.96)], [0.05, 0.45, 0.05], { col: R.paper, min: 0.5 });
      line(R, [D(-1.38, by + 0.08 + low), D(-0.9, by - 0.02), D(-0.2, by - 0.02)], [0.05, 0.4, 0.05], { col: R.paper, min: 0.5 });
      line(R, [D(0.25, by - 0.97), D(0.84, by - 1.03), D(0.99, by - 0.6)], [0.05, 0.25, 0.03], { col: R.paper, min: 0.4, alpha: 0.7 });
      // ...and runs down the turned-up trench collar and the near shoulder
      const ny = H.cy + H.ry * 1.19, cx = 50, sw = 44, sy = ny + 7;
      line(R, [[cx - 6, ny - 11.5], [cx - 15.5, ny - 8], [cx - 23.4, ny + 3.6], [cx - 22, ny + 9]], [0.05, 0.42, 0.05], { col: R.paper, min: 0.45, alpha: 0.95 });
      line(R, [[cx - 24.5, sy - 0.6], [cx - sw * 0.85 + 0.6, sy + 4.4], [cx - sw * 0.98 + 0.7, sy + 16], [cx - sw - 1.2, 118]], [0.05, 0.5, 0.08], { col: R.paper, min: 0.5 });
    }
  });
  def('mayor', { name: 'The Mayor', group: CIVIC, line: 'Elected by the council. Breaks ties, wields one veto a year, grants pardons.', motto: 'CIVITAS LIBERA' }, {
    head: { cx: 50, cy: 47, rx: 13.6, ry: 18, turn: -0.22, jaw: 0.92, chin: 0.6, age: 0.62, brow: 'plain', eyeOpen: 0.85, nose: 'straight', noseL: 1.05, mouth: 'set', dimple: true },
    hair: { type: 'parted', tone: 0.36, part: 0.3 },
    beard: { type: 'full', tone: 0.34 },
    body: { type: 'robe', tone: 0.7, collar: 'wing', tie: 'bow', tieTone: -0.15, lapel: 'none', sw: 44, office: true },
    bg: { b: 0.2, rays: null }
  });

  const CNC = [
    ['councillor-reformer', 'Councillor, Reformer', 'Clean books and open ballots. Votes for every investigation.',
      { head: { cx: 50, cy: 50, rx: 12.6, ry: 17, turn: 0.28, fem: true, jaw: 0.76, chin: 0.45, age: 0.15, brow: 'arched', nose: 'button', mouth: 'set', lips: 0.45 }, hair: { type: 'bob', tone: 0.82, hideEars: true }, hat: { type: 'cloche', y: -0.45 }, body: { type: 'suit', tone: 0.4, collar: 'turn', tie: 'none', lapel: 'notch', sw: 34, pearls: true }, neck: { w: 0.48 } }],
    ['councillor-machine', 'Councillor, Machine', 'Votes as the Mayor votes, and remembers who asked.',
      { head: { cx: 50, cy: 50, rx: 15.4, ry: 18, turn: -0.15, jaw: 1, chin: 0.66, jowl: 0.8, age: 0.6, brow: 'heavy', eyeOpen: 0.6, hooded: true, nose: 'bulb', mouth: 'set', doubleChin: true }, hair: { type: 'parted', tone: 0.55 }, hat: { type: 'homburg', y: -0.7, tone: 0.55 }, body: { type: 'suit', tone: 0.6, collar: 'turn', tie: 'four', lapel: 'notch', sw: 44, pin: true, chain: true }, acc: ['cigar'], neck: { w: 0.7 } }],
    ['councillor-populist', 'Councillor, Populist', 'Speaks for the tram depots and the fish market.',
      { head: { cx: 50, cy: 50, rx: 14, ry: 17.6, turn: 0.2, jaw: 0.98, chin: 0.62, age: 0.4, brow: 'heavy', nose: 'straight', noseW: 1.1, mouth: 'smile', scar: true }, hair: { type: 'crop', tone: 0.6 }, hat: { type: 'cap', y: -0.62 }, beard: { type: 'walrus', tone: 0.7 }, body: { type: 'suit', tone: 0.4, collar: 'none', tie: 'scarf', lapel: 'notch', sw: 43 }, neck: { w: 0.66, adam: true } }],
    ['councillor-developer', 'Councillor, Developer', 'Never met a zoning variance he did not like.',
      { head: { cx: 50, cy: 48, rx: 13, ry: 18, turn: -0.25, jaw: 0.86, chin: 0.52, age: 0.1, brow: 'plain', nose: 'straight', mouth: 'smile', look: -0.02 }, hair: { type: 'parted', tone: 0.75, part: -0.45 }, body: { type: 'suit', tone: 0.35, collar: 'turn', tie: 'bow', tieTone: 0.5, lapel: 'notch', sw: 39, pin: true, square: true }, acc: ['horn'] }],
    ['councillor-corrupt', 'Councillor, Corrupt', 'Open to persuasion, at a price per vote.',
      { head: { cx: 50, cy: 49, rx: 13.4, ry: 18.4, turn: 0.3, jaw: 0.84, chin: 0.5, age: 0.45, brow: 'arched', eyeOpen: 0.55, hooded: true, nose: 'hook', mouth: 'smirk', look: 0.05 }, hair: { type: 'slick', tone: 0.7, part: -0.3 }, beard: { type: 'pencil', tone: 0.85 }, hat: { type: 'bowler', y: -0.72 }, body: { type: 'suit', tone: 0.55, collar: 'wing', tie: 'four', tieTone: 0.75, lapel: 'peak', sw: 40, flower: true }, acc: ['toothpick'] }]
  ];
  CNC.forEach((c, i) => def(c[0], { name: c[1], group: COUNCIL, line: c[2], motto: 'SENATVS ' + ['I', 'II', 'III', 'IV', 'V'][i], variant: i + 1 }, c[3]));

  /* ----------------------------------------------------- player emblems */
  // identity-neutral avatars: engraved emblems a magnate might put on a banknote
  function emblemBg(R, o) { background(R, Object.assign({ head: [50, 60], halo: 0.22, shadow: 0.06, grad: 0.12, smallK: 0.3 }, o || {})); }
  const ball = (cx, cy, rx, ry, b, k) => T({ b: b || 0.05, k: k || 0.55, e: [cx, cy, rx, ry] });
  const EMB = {
    topper(R) {
      emblemBg(R);
      // cane
      line(R, [[24, 112], [50, 60], [72, 18]], [1.4, 1.5, 1.3]);
      line(R, [[24.4, 111], [50.2, 60.5], [72, 19]], [0.2, 0.3, 0.2], { col: R.paper, alpha: 0.8 });
      const knob = E(73, 16, 3.6, 3.6); region(R, knob, { t: ball(73, 16, 3.6, 3.6, 0.05, 0.7), a: 45, x: -45, xt: 0.5, edge: 0.25 });
      // gloves draped
      const gl = S([[58, 98], [70, 95], [80, 97], [86, 101], [80, 104], [70, 103], [62, 106], [56, 103]]);
      region(R, gl, { t: T({ b: 0.3, k: 0.5, e: [70, 100, 14, 6], bl: [[64, 99, 4, -0.25]] }), a: 10, x: 70, xt: 0.55, edge: 0.3 });
      for (let i = 0; i < 4; i++) line(R, [[74 + i * 2.4, 98], [79 + i * 2.2, 101.5]], [0.15, 0.3, 0.15], { min: 0.45 });
      // the hat
      const H = mkHead({ cx: 50, cy: 88, rx: 20, ry: 19 });
      const by = -0.05;
      const crown = S([H.Hd(-0.93, by + 0.02, 1), H.Hd(-0.96, by - 1.0), H.Hd(-1.02, by - 2.4, 1), H.Hd(1.02, by - 2.4, 1), H.Hd(0.96, by - 1.0), H.Hd(0.93, by + 0.02, 1)]);
      region(R, crown, { t: T({ b: 0.82, k: 0.3, f: (x) => { const xn = (x - 50) / 17; return -0.6 * Math.exp(-((xn + 0.45) ** 2) / 0.04) - 0.25 * Math.exp(-((xn - 0.6) ** 2) / 0.015); } }), a: 90, x: 10, xt: 0.7, edge: 0.3 });
      const band = Lp([H.Hd(-0.94, by - 0.02), H.Hd(-0.95, by - 0.4), H.Hd(0.95, by - 0.4), H.Hd(0.94, by - 0.02)]); region(R, band, { t: T({ b: 0.95 }), a: 0, wmax: 1 });
      const top = E(50, 88 + (by - 2.4) * 19, 20.4, 3); region(R, top, { t: T({ b: 0.5, f: (x) => -0.3 * Math.exp(-(((x - 50) / 17 + 0.4) ** 2) / 0.1) }), a: 0, edge: 0.3 });
      const brim = S([H.Hd(-1.5, by - 0.12), H.Hd(-1.25, by + 0.06), H.Hd(0, by + 0.12), H.Hd(1.25, by + 0.06), H.Hd(1.5, by - 0.12), H.Hd(1.25, by + 0.2), H.Hd(0, by + 0.28), H.Hd(-1.25, by + 0.2)]);
      region(R, brim, { t: T({ b: 0.85, f: (x) => -0.4 * Math.exp(-(((x - 50) / 17 + 0.6) ** 2) / 0.08) }), a: 3, edge: 0.3 });
      // table shadow
      const sh = E(50, 95, 38, 5); shade(R, sh, T({ b: 0.5, e: [50, 95, 38, 5], k: 0.3 }), 0, { th: 0 });
    },
    ledger(R) {
      emblemBg(R);
      // open ledger in perspective
      const L = S([[16, 92, 1], [48, 98], [50, 99, 1], [52, 98], [84, 92, 1], [80, 62, 1], [52, 66], [50, 67, 1], [48, 66], [20, 62, 1]]);
      region(R, L, { t: T({ b: 0.04, k: 0.2, e: [50, 80, 36, 22], f: (x, y) => 0.42 * Math.exp(-(((x - 50) / 2.6) ** 2)) * clamp((y - 62) / 8, 0.3, 1) }), a: 80, edge: 0.35 });
      for (let i = 0; i < 9; i++) { const t = i / 8; line(R, [[21 + t * 0.8 - t * 3, 66 + t * 24], [48, 69 + t * 26]], [0.1, 0.12, 0.1], { min: 0.35 }); line(R, [[52, 69 + t * 26], [79 - t * 0.8 + t * 3, 66 + t * 24]], [0.1, 0.12, 0.1], { min: 0.35 }); }
      line(R, [[38, 66], [39.5, 96]], [0.18, 0.2, 0.18], { min: 0.4 }); line(R, [[62, 66], [60.5, 96]], [0.18, 0.2, 0.18], { min: 0.4 });
      for (let i = 0; i < 6; i++) { line(R, [[24, 69 + i * 4], [24 + 8 + (i * 3 % 5), 70 + i * 4.1]], [0.25, 0.3, 0.2], { min: 0.45 }); line(R, [[64, 70 + i * 4], [64 + 9 - (i * 2 % 4), 70.6 + i * 4.1]], [0.25, 0.3, 0.2], { min: 0.45 }); }
      const cover = S([[14, 93, 1], [50, 101], [86, 93, 1], [86, 96], [50, 104.5], [14, 96]]); region(R, cover, { t: T({ b: 0.75 }), a: 0, edge: 0.3 });
      // inkwell
      const iw = S([[66, 60, 1], [80, 60, 1], [82, 54], [79, 44], [76, 42, 1], [70, 42, 1], [67, 44], [64, 54]]);
      region(R, iw, { t: T({ b: 0.32, k: 0.5, e: [73, 52, 9, 9], bl: [[69, 50, 2.6, -0.4], [77, 56, 3, 0.25]] }), a: 80, x: -10, xt: 0.5, edge: 0.3 });
      // a cut-glass inkwell: facet lines, a brass collar and a glint
      line(R, [[69.2, 44.5], [67.6, 53], [68.6, 59.4]], [0.05, 0.2, 0.05], { min: 0.35, col: R.paper, alpha: 0.9 }); line(R, [[76.8, 44.5], [78.6, 53], [77.6, 59.4]], [0.05, 0.18, 0.05], { min: 0.35 });
      { const col = Lp([[68.6, 42.6], [77.4, 42.6], [77, 39.6], [69, 39.6]]); region(R, col, { t: T({ b: 0.25, f: (x) => 0.45 * clamp((x - 70) / 7, 0, 1) }), a: 90, x: 0, xt: 0.5, edge: 0.25 }); }
      // quill
      const q = [[72, 43], [60, 28], [46, 16], [36, 11]];
      const vane = S([[72, 43], [62, 30], [50, 18], [36, 11], [44, 13], [48, 12], [56, 16], [62, 22], [70, 34]]);
      region(R, vane, { t: T({ b: 0.08, k: 0.35, e: [55, 25, 20, 12] }), a: -50, edge: 0.25 });
      line(R, q, [0.5, 0.55, 0.2]);
      if (R.lod) for (let i = 0; i < 16; i++) { const t = i / 15; const p = cr(q, false, 10)[Math.floor(t * 30)]; line(R, [p, [p[0] + 3 + t * 2, p[1] + 1 - t]], [0.1, 0.12, 0.03], { min: 0.35 }); }
    },
    steamer(R) {
      emblemBg(R, { head: [50, 50] });
      const sea = Lp([[0, 82], [100, 82], [100, 125], [0, 125]]);
      region(R, sea, { t: T({ b: 0.35, f: (x, y) => 0.25 * Math.sin(x * 0.6 + y * 1.4) * 0.5 + (y - 82) / 120 }), a: 0, sp: 0.9 });
      const hull = S([[14, 70, 1], [86, 70, 1], [80, 84], [74, 86, 1], [24, 86, 1], [18, 80]]);
      region(R, hull, { t: T({ b: 0.7, k: 0.3, e: [50, 76, 36, 8] }), a: 0, x: 90, xt: 0.6, edge: 0.3 });
      line(R, [[18, 79], [80, 79]], [0.4, 0.4, 0.4], { col: R.paper });
      for (let i = 0; i < 8; i++) dot(R, 26 + i * 6.5, 74, 0.8, R.paper);
      const sup = Lp([[28, 70], [72, 70], [70, 62], [30, 62]]); region(R, sup, { t: T({ b: 0.08, k: 0.4, e: [50, 66, 22, 4] }), a: 90, edge: 0.3 });
      for (let i = 0; i < 6; i++) { const w = Lp([[33 + i * 6.5, 64], [36.5 + i * 6.5, 64], [36.5 + i * 6.5, 67.5], [33 + i * 6.5, 67.5]]); region(R, w, { t: T({ b: 0.8 }), a: 0, wmax: 1 }); }
      const br = Lp([[40, 62], [58, 62], [57, 55], [41, 55]]); region(R, br, { t: T({ b: 0.15, k: 0.4, e: [49, 58, 9, 4] }), a: 90, edge: 0.3 });
      for (const fx of [46, 60]) { const f = Lp([[fx - 3.5, 55], [fx + 3.5, 55], [fx + 3, 36], [fx - 3, 36]]); region(R, f, { t: T({ b: 0.4, k: 0.6, e: [fx, 46, 4, 12] }), a: 90, x: 0, xt: 0.6, edge: 0.3 }); const bnd = Lp([[fx - 3.2, 40], [fx + 3.2, 40], [fx + 3.1, 43], [fx - 3.1, 43]]); region(R, bnd, { t: T({ b: 0.9 }), a: 0, wmax: 1 }); }
      line(R, [[30, 62], [30, 30]], [0.4, 0.4, 0.4]); line(R, [[72, 62], [72, 34]], [0.4, 0.4, 0.4]);
      line(R, [[30, 31], [72, 35]], [0.12, 0.14, 0.12], { min: 0.4 }); line(R, [[30, 31], [16, 70]], [0.12, 0.14, 0.12], { min: 0.4 }); line(R, [[72, 35], [86, 70]], [0.12, 0.14, 0.12], { min: 0.4 });
      // smoke billow
      const sm = S([[46, 36], [42, 28], [46, 20], [56, 16], [70, 14], [86, 18], [92, 24], [80, 24], [66, 26], [56, 30], [52, 36]]);
      region(R, sm, { t: T({ b: 0.18, k: 0.45, e: [64, 22, 24, 10] }), a: -15, bend: 2, x: 40, xt: 0.45, dots: true });
      // waves
      for (let k = 0; k < 6; k++) { const y = 88 + k * 5.5; const pts = []; for (let i = 0; i <= 12; i++) pts.push([i * 9 - 4 + k * 3, y + Math.sin(i * 1.7 + k) * 1.4]); line(R, pts, [0.2, 0.45, 0.2], { col: R.paper, alpha: 0.9 }); }
      const wake = S([[20, 84], [30, 86], [24, 89], [12, 88]]); region(R, wake, { t: () => 0.02, a: 0 });
    },
    beacon(R) {
      emblemBg(R, { head: [50, 30], halo: 0.3 });
      // beams
      const c = R.ctx; c.save(); c.globalAlpha = 1;
      for (const sd of [-1, 1]) { const b = Lp([[50, 28], [50 + sd * 60, 14], [50 + sd * 60, 34]]); c.fillStyle = R.paper; c.fill(b.p); }
      c.restore();
      const rocks = S([[4, 125, 1], [6, 100], [20, 96], [30, 90], [44, 92], [60, 90], [74, 95], [90, 98], [97, 125, 1]]);
      region(R, rocks, { t: T({ b: 0.55, k: 0.5, e: [50, 108, 46, 18], f: (x, y) => 0.15 * Math.sin(x * 0.9) * Math.sin(y * 0.7) }), a: 35, x: -40, xt: 0.4, x2: 90, x2t: 0.7, edge: 0.3 });
      const tower = Lp([[40, 94], [60, 94], [56, 36], [44, 36]]);
      region(R, tower, { t: T({ b: 0.06, k: 0.6, e: [50, 66, 10, 40], f: (x, y) => Math.floor((y - 36) / 9.5) % 2 ? 0.5 : 0 }), a: 90, x: 0, xt: 0.6, edge: 0.3 });
      const gal = Lp([[40, 37], [60, 37], [61.5, 34], [38.5, 34]]); region(R, gal, { t: T({ b: 0.85 }), a: 0, wmax: 1 });
      for (let i = 0; i < 6; i++) line(R, [[40 + i * 4, 34], [40 + i * 4, 31]], [0.25, 0.25, 0.25]);
      line(R, [[38.5, 31], [61.5, 31]], [0.35, 0.35, 0.35]);
      const lamp = Lp([[44, 31], [56, 31], [56, 22], [44, 22]]); region(R, lamp, { t: () => 0.02, a: 0, edge: 0.3 });
      for (let i = 0; i < 3; i++) line(R, [[45 + i * 5, 31], [45 + i * 5, 22]], [0.2, 0.2, 0.2]);
      const roof = Lp([[42.5, 22.5], [57.5, 22.5], [50, 13]]); region(R, roof, { t: T({ b: 0.6, k: 0.5, e: [50, 18, 8, 6] }), a: 60, edge: 0.3 });
      line(R, [[50, 13], [50, 8]], [0.3, 0.3, 0.2]);
      const door = S([[47.5, 94, 1], [52.5, 94, 1], [52.5, 86], [50, 84], [47.5, 86]]); region(R, door, { t: T({ b: 0.85 }), a: 0, wmax: 1 });
      for (const y of [56, 72]) { const w = E(50, y, 1.6, 2.4); region(R, w, { t: T({ b: 0.85 }), a: 0, wmax: 1 }); }
      for (let k = 0; k < 4; k++) { const pts = []; for (let i = 0; i <= 10; i++) pts.push([i * 10, 112 + k * 4 + Math.sin(i * 1.9 + k) * 1.3]); line(R, pts, [0.2, 0.4, 0.2], { col: R.paper, alpha: 0.8 }); }
      // gulls
      for (const [gx, gy, s] of [[22, 46, 1], [78, 52, 0.8], [70, 44, 0.6]]) line(R, [[gx - 4 * s, gy], [gx - 1.5 * s, gy - 1.8 * s], [gx, gy], [gx + 1.5 * s, gy - 1.8 * s], [gx + 4 * s, gy]], [0.1, 0.4, 0.1]);
    },
    key(R) {
      emblemBg(R);
      // a rolled deed lying across, a heavy door key over it
      const sc = Lp([[16, 84], [84, 84], [84, 100], [16, 100]]);
      region(R, sc, { t: T({ b: 0.04, k: 0.55, e: [50, 92, 40, 9] }), a: 90, x: 0, xt: 0.5, edge: 0.3 });
      for (const ex of [16, 84]) { const r = E(ex, 92, 3.2, 8); region(R, r, { t: ball(ex, 92, 3.2, 8, 0.1, 0.7), a: 90, x: 0, xt: 0.5, edge: 0.3 }); const r2 = E(ex, 92, 1.4, 3.6); region(R, r2, { t: T({ b: 0.7 }), a: 0 }); }
      for (let i = 0; i < 4; i++) line(R, [[24, 87.5 + i * 3], [76, 87.5 + i * 3]], [0.1, 0.16, 0.1], { min: 0.35, alpha: 0.6 });
      const rb = S([[60, 98], [64, 98], [63, 116, 1], [61, 112], [59, 116, 1]]); region(R, rb, { t: T({ b: 0.62 }), a: 80, edge: 0.25 });
      const rb2 = S([[64, 98], [67, 98], [71, 114, 1], [68, 111], [66, 115, 1]]); region(R, rb2, { t: T({ b: 0.5 }), a: 70, edge: 0.25 });
      const seal = E(64, 96, 6.5, 6.5); region(R, seal, { t: (x, y) => 0.55 + 0.2 * Math.sin(Math.atan2(y - 96, x - 64) * 11) - 0.35 * Math.exp(-(((x - 62) ** 2 + (y - 94) ** 2) / 10)), a: 45, x: -45, xt: 0.5, edge: 0.3 });
      line(R, [[61, 96], [64, 93], [67, 96], [64, 99], [61, 96]], [0.3, 0.35, 0.3], { col: R.paper });
      const c = R.ctx; c.save(); c.translate(50, 52); c.rotate(-0.62); c.translate(-50, -52);
      // bow with three pierced lobes
      const bow = S([[50, 6], [58, 9], [61, 16], [58, 23], [53, 26], [50, 27], [47, 26], [42, 23], [39, 16], [42, 9]]);
      region(R, bow, { t: T({ b: 0.08, f: (x, y) => 0.55 * clamp((x - 45) / 14, 0, 1) + 0.15 * clamp((y - 18) / 9, 0, 1) }), a: 45, x: -45, xt: 0.5, edge: 0.35 });
      for (const [x, y, r] of [[50, 11.2, 3.1], [45.2, 18.6, 3.1], [54.8, 18.6, 3.1]]) { const h = E(x, y, r, r); region(R, h, { t: T({ b: 0.3, f: (xx, yy) => 0.22 * clamp((y - yy) / r + 0.2, 0, 1) }), a: 0, sp: 1.05, edge: 0.25 }); }
      const coll = S([[45, 27, 1], [55, 27, 1], [55, 32, 1], [45, 32, 1]]); region(R, coll, { t: T({ b: 0.2, f: (x) => 0.5 * clamp((x - 48) / 7, 0, 1) }), a: 90, x: 0, xt: 0.5, edge: 0.3 });
      const shaft = Lp([[47.6, 32], [52.4, 32], [52.4, 90], [47.6, 90]]); region(R, shaft, { t: T({ b: 0.05, f: (x) => 0.75 * clamp((x - 49.3) / 3.1, 0, 1) }), a: 90, x: 0, xt: 0.5, edge: 0.35 });
      const ring = S([[46.5, 40, 1], [53.5, 40, 1], [53.5, 43, 1], [46.5, 43, 1]]); region(R, ring, { t: T({ b: 0.3, f: (x) => 0.5 * clamp((x - 48) / 6, 0, 1) }), a: 90, edge: 0.25 });
      const bit = Lp([[52.4, 74], [63, 74], [63, 78], [59, 78], [59, 81], [63, 81], [63, 86], [57, 86], [57, 90], [52.4, 90]]); region(R, bit, { t: T({ b: 0.18, f: (x, y) => 0.45 * clamp((y - 74) / 16, 0, 1) }), a: 0, x: 90, xt: 0.4, edge: 0.35 });
      c.restore();
    },
    tram(R) {
      emblemBg(R, { head: [50, 50] });
      // rails converging
      const gr = Lp([[0, 96], [100, 96], [100, 125], [0, 125]]); region(R, gr, { t: T({ b: 0.3, f: (x, y) => (y - 96) / 80 }), a: 0, sp: 0.9 });
      for (const sd of [-1, 1]) { line(R, [[50 + sd * 13, 96], [50 + sd * 34, 125]], [0.6, 0.9, 1.4], { col: R.paper }); line(R, [[50 + sd * 14.5, 96], [50 + sd * 37, 125]], [0.3, 0.4, 0.6]); }
      for (let i = 0; i < 5; i++) { const y = 98 + i * i * 1.3 + i * 2; const w = 16 + (y - 96) * 0.8; line(R, [[50 - w, y], [50 + w, y]], [0.4, 0.6, 0.4]); }
      // overhead wire and pole
      line(R, [[4, 10], [96, 14]], [0.18, 0.2, 0.18]);
      const body = S([[26, 96, 1], [74, 96, 1], [76, 40], [70, 32], [30, 32], [24, 40]]);
      region(R, body, { t: T({ b: 0.35, k: 0.5, e: [50, 66, 26, 36] }), a: 90, x: 0, xt: 0.55, edge: 0.35 });
      const band = Lp([[25, 66], [75, 66], [75, 72], [25, 72]]); region(R, band, { t: T({ b: 0.06, k: 0.3, e: [50, 69, 26, 3] }), a: 0, edge: 0.25 });
      const ws = S([[30, 62, 1], [70, 62, 1], [71, 42], [66, 37], [34, 37], [29, 42]]); region(R, ws, { t: T({ b: 0.15, f: (x, y) => 0.3 * clamp((x - 30) / 40, 0, 1) - 0.1 * Math.exp(-((x - 38) ** 2 + (y - 45) ** 2) / 30) }), a: -50, x: 40, xt: 0.4, edge: 0.3 });
      line(R, [[50, 37], [50, 62]], [0.6, 0.6, 0.6]);
      const dest = Lp([[38, 33], [62, 33], [62, 28], [38, 28]]); region(R, dest, { t: () => 0.03, a: 0, edge: 0.3 });
      for (let i = 0; i < 5; i++) line(R, [[41 + i * 4, 29.5], [43 + i * 4, 31.5]], [0.3, 0.35, 0.3], { min: 0.5 });
      line(R, [[50, 28], [44, 12], [56, 12]], [0.35, 0.35, 0.35]);
      const lamp = E(50, 82, 4, 4); region(R, lamp, { t: (x, y) => 0.08 + 0.6 * clamp((Math.hypot(x - 50, y - 82) - 2.5) / 1.5, 0, 1), a: 0, edge: 0.3 });
      for (const sd of [-1, 1]) { const l2 = E(50 + sd * 17, 88, 2, 2); region(R, l2, { t: () => 0.06, a: 0, edge: 0.3 }); }
      const fender = Lp([[24, 92], [76, 92], [78, 98], [22, 98]]); region(R, fender, { t: T({ b: 0.8 }), a: 0, wmax: 1 });
      const num = Lp([[42, 74], [58, 74], [58, 79], [42, 79]]); region(R, num, { t: () => 0.02, a: 0, edge: 0.25 });
      // route No. 3 to the Ring Boulevard
      line(R, [[48.5, 75.3], [49.7, 74.75], [51, 75.05], [51.15, 75.85], [50.05, 76.4]], [0.3, 0.36, 0.3], { min: 0.5 }); line(R, [[50.05, 76.4], [51.35, 76.85], [51.35, 77.85], [49.9, 78.3], [48.4, 77.8]], [0.3, 0.36, 0.3], { min: 0.5 });
    },
    anchor(R) {
      emblemBg(R);
      const ring = E(50, 20, 6.5, 6.5); region(R, ring, { t: ball(50, 20, 6.5, 6.5, 0.2, 0.6), a: 45, edge: 0.3 }); const hole = E(50, 20, 3.6, 3.6); region(R, hole, { t: T({ b: 0.3, f: (x) => 0.25 * (x - 46) / 8 }), a: 0, x: 90, xt: 0.3 });
      const stock = Lp([[24, 32], [76, 32], [76, 37], [24, 37]]); region(R, stock, { t: T({ b: 0.15, f: (x, y) => 0.5 * clamp((y - 33) / 4, 0, 1) }), a: 0, x: 90, xt: 0.5, edge: 0.3 });
      for (const sd of [-1, 1]) { const k = E(50 + sd * 27, 34.5, 2.4, 3.6); region(R, k, { t: ball(50 + sd * 27, 34.5, 2.4, 3.6, 0.2, 0.6), a: 90, edge: 0.3 }); }
      const shank = Lp([[47, 26], [53, 26], [53.8, 98], [46.2, 98]]); region(R, shank, { t: T({ b: 0.08, f: (x) => 0.7 * clamp((x - 49) / 4.5, 0, 1) }), a: 90, x: 0, xt: 0.55, edge: 0.3 });
      // arms: a thick crescent tapering to the flukes
      const outer = [], inner = [];
      for (let i = 0; i <= 24; i++) { const a = Math.PI * (0.12 + 0.76 * i / 24), th = 3.4 - 1.8 * Math.abs(i / 24 - 0.5) * 2; outer.push([50 - Math.cos(a) * (30 + th), 76 + Math.sin(a) * (30 + th)]); inner.push([50 - Math.cos(a) * (30 - th), 76 + Math.sin(a) * (30 - th)]); }
      const arms = Lp(outer.concat(inner.reverse()));
      region(R, arms, { t: T({ b: 0.22, k: 0.6, e: [50, 96, 32, 14] }), a: 20, bend: 2, x: -50, xt: 0.45, edge: 0.3 });
      for (const sd of [-1, 1]) { const tx = 50 + sd * Math.cos(Math.PI * 0.12) * 30, ty = 76 + Math.sin(Math.PI * 0.12) * 30; const fl = Lp([[tx - sd * 1, ty + 6], [tx + sd * 6.5, ty - 2], [tx + sd * 1.5, ty - 11], [tx - sd * 3.5, ty + 1]]); region(R, fl, { t: T({ b: 0.25, k: 0.55, e: [tx, ty - 2, 6, 8] }), a: sd * 60, x: sd * -30, xt: 0.5, edge: 0.3 }); }
      const crown = S([[46, 98, 1], [54, 98, 1], [55.5, 103], [50, 109, 1], [44.5, 103]]); region(R, crown, { t: T({ b: 0.2, f: (x) => 0.55 * clamp((x - 49) / 6, 0, 1) }), a: 90, x: 0, xt: 0.5, edge: 0.3 });
      // a rope wound round the shank: behind it at the middle turn, in front at the others
      const rope = [[52, 22], [64, 28], [58, 44], [40, 50], [42, 62], [60, 66], [62, 78], [44, 84], [34, 96], [38, 110], [52, 112]];
      const rp = cr(rope, false, 10);
      const ropeSeg = pts => {
        if (pts.length < 2) return;
        line(R, pts, [1.25, 1.45, 1.15], { min: 0.8 });
        if (R.lod || R.scale > 0.5) for (let i = 0; i < pts.length - 1; i += 2) { const a = pts[i], b = pts[i + 1]; const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; line(R, [[a[0] - dy / l * 0.55 - dx / l * 0.4, a[1] + dx / l * 0.55 - dy / l * 0.4], [a[0] + dy / l * 0.55 + dx / l * 0.4, a[1] - dx / l * 0.55 + dy / l * 0.4]], [0.18, 0.22, 0.18], { col: R.paper, min: 0.35, alpha: 0.85 }); }
      };
      const behind = q => q[1] > 56 && q[1] < 72;
      // the turn behind the shank is drawn first, then the shank is redrawn over it
      ropeSeg(rp.filter(behind));
      region(R, shank, { t: T({ b: 0.08, f: (x) => 0.7 * clamp((x - 49) / 4.5, 0, 1) }), a: 90, x: 0, xt: 0.55, edge: 0.3 });
      ropeSeg(rp.filter(q => q[1] <= 56.5)); ropeSeg(rp.filter(q => q[1] >= 71.5));
    },
    scales(R) {
      emblemBg(R);
      const base = S([[34, 106, 1], [66, 106, 1], [62, 100], [54, 97], [46, 97], [38, 100]]); region(R, base, { t: T({ b: 0.2, k: 0.6, e: [50, 102, 16, 6] }), a: 0, x: 90, xt: 0.5, edge: 0.3 });
      const post = Lp([[48.4, 98], [51.6, 98], [51, 26], [49, 26]]); region(R, post, { t: T({ b: 0.1, f: (x) => 0.6 * clamp((x - 49.5) / 2, 0, 1) }), a: 90, edge: 0.3 });
      const fin = E(50, 22, 3, 3.6); region(R, fin, { t: ball(50, 22, 3, 3.6, 0.1, 0.6), a: 45, edge: 0.3 });
      const tilt = (x, y) => [x, y + (50 - x) * 0.088];
      const beam = S([[18, 34], [50, 28.5], [82, 34], [82, 36], [50, 31], [18, 36]].map(q => tilt(q[0], q[1]))); region(R, beam, { t: T({ b: 0.2, f: (x, y) => 0.4 * clamp((y - 31) / 4, 0, 1) }), a: 0, edge: 0.3 });
      const piv = E(50, 30.5, 2.4, 2.4); region(R, piv, { t: ball(50, 30.5, 2.4, 2.4, 0.1, 0.7), a: 45, edge: 0.3 });
      for (const [sx, py] of [[20, 70], [80, 64]]) {
        for (const d of [-9, 0, 9]) line(R, [tilt(sx, 35), [sx + d, py]], [0.12, 0.16, 0.12], { min: 0.4 });
        const pan = S([[sx - 13, py], [sx + 13, py], [sx + 9, py + 6], [sx, py + 7.5], [sx - 9, py + 6]]);
        region(R, pan, { t: T({ b: 0.15, k: 0.6, e: [sx, py + 3, 13, 5] }), a: 0, x: 80, xt: 0.5, edge: 0.3 });
        const rim = E(sx, py, 13, 1.8); region(R, rim, { t: T({ b: 0.5 }), a: 0, edge: 0.25 });
      }
      // coins in the heavier pan, a deed in the lighter
      for (let i = 0; i < 4; i++) { const c = E(20 - 3 + (i % 2) * 6, 67.5 - i * 1.6, 5, 1.4); region(R, c, { t: T({ b: 0.2, k: 0.6, e: [20, 66 - i * 1.6, 5, 1.4] }), a: 90, edge: 0.25 }); }
      const deed = Lp([[73, 63], [87, 63], [86, 56], [74, 57]]); region(R, deed, { t: () => 0.04, a: 0, edge: 0.3 });
      line(R, [[76, 59], [84, 58.6]], [0.15, 0.2, 0.15]); line(R, [[76, 61], [84, 60.6]], [0.15, 0.2, 0.15]);
      const plinth = Lp([[26, 106], [74, 106], [78, 112], [22, 112]]); region(R, plinth, { t: T({ b: 0.3, k: 0.4, e: [50, 109, 28, 4] }), a: 0, x: 90, xt: 0.5, edge: 0.3 });
      line(R, [[30, 109], [70, 109]], [0.2, 0.25, 0.2], { col: R.paper });
    }
  };
  const EMBLEM_META = [
    ['topper', 'The Topper', 'A silk hat and cane: old money, or new money in a hurry.'],
    ['ledger', 'The Ledger', 'Every florin entered, every debt in red.'],
    ['steamer', 'The Steamer', 'Cargo, coal and a captain who asks no questions.'],
    ['beacon', 'The Beacon', 'The harbour light: steady when the market is not.'],
    ['key', 'The Key', 'Title, deed and the door it opens.'],
    ['tram', 'The Tram', 'Number 3 to the Ring Boulevard, every seven minutes.'],
    ['anchor', 'The Anchor', 'Holds fast in any weather; Porthaven\'s oldest arms.'],
    ['scales', 'The Scales', 'Florins against deeds, weighed at the Exchequer.']
  ];
  EMBLEM_META.forEach((m, i) => { SIT['avatar-' + m[0]] = { id: 'avatar-' + m[0], name: m[1], group: AVATAR, line: m[2], motto: 'No. ' + (i + 1), emblem: m[0] }; });

  /* ---------------------------------------------------------- frames */
  function guillocheRing(R, cx, cy, rx, ry, w, n, k) {
    const c = R.ctx; c.save(); c.strokeStyle = R.ink; c.lineWidth = Math.max(0.12, R.dev * 0.55);
    for (let j = 0; j < (k || 3); j++) {
      c.beginPath();
      for (let i = 0; i <= 720; i++) {
        const a = i / 720 * Math.PI * 2, wob = Math.sin(a * n + j * Math.PI * 2 / (k || 3)) * w / 2;
        const x = cx + Math.cos(a) * (rx + wob), y = cy + Math.sin(a) * (ry + wob);
        if (i) c.lineTo(x, y); else c.moveTo(x, y);
      }
      c.stroke();
    }
    c.restore();
  }
  function ovalFrame(R, ring) {
    const c = R.ctx; c.save();
    c.strokeStyle = R.ink;
    c.beginPath(); c.ellipse(OV.cx, OV.cy, OV.rx + 2, OV.ry + 2, 0, 0, Math.PI * 2); c.lineWidth = Math.max(0.9, R.dev * 1.4); c.stroke();
    if (R.scale > 1.2) {
      guillocheRing(R, OV.cx, OV.cy, OV.rx + 3.6, OV.ry + 3.6, 1.8, 64, 2);
    }
    c.beginPath(); c.ellipse(OV.cx, OV.cy, OV.rx + 5.2, OV.ry + 5.2, 0, 0, Math.PI * 2); c.lineWidth = Math.max(0.3, R.dev * 0.7); if (ring) c.strokeStyle = ring; c.stroke();
    c.restore();
  }

  /* ---------------------------------------------------------------- render */
  function paintSitter(R, meta) {
    if (meta.emblem) EMB[meta.emblem](R);
    else drawPerson(R, meta.spec);
  }
  function makeR(ctx, scale, o) {
    const m = ctx.getTransform ? ctx.getTransform() : { a: 1, b: 0 };
    const dpr = Math.hypot(m.a, m.b) || 1;
    const cssPerUnit = scale; // CSS px per unit
    const dev = 1 / (cssPerUnit * dpr); // units per device pixel
    const spPx = clamp(1.1 + cssPerUnit * 100 / 160, 1.5, 3.1); // line pitch in CSS px
    return {
      ctx, ink: o.ink || '#2a1f16', paper: o.paper || '#f1e8d0', glow: o.glow,
      scale: cssPerUnit, dev, sp: spPx / cssPerUnit,
      lod: cssPerUnit * 100 >= 96 ? 1 : 0,
      fw: cssPerUnit * 100 < 70 ? 1.7 : cssPerUnit * 100 < 150 ? 1.45 : cssPerUnit * 100 < 280 ? 1.25 : 1,
      fpx: cssPerUnit * 100 < 70 ? 1.2 : 1
    };
  }
  const CARD_H = 1.42;
  function dims(size, frame) {
    frame = frame || 'oval';
    if (frame === 'chip') return { w: size, h: size };
    if (frame === 'card') return { w: size, h: Math.round(size * CARD_H) };
    return { w: size, h: Math.round(size * 1.25) };
  }
  function fontsReady() { return (document.fonts && document.fonts.ready) || Promise.resolve(); }

  function draw(ctx, id, size, opts) {
    const o = Object.assign({ frame: 'oval' }, opts || {});
    const meta = SIT[id];
    if (!meta) throw new Error('PorthavenPortraits: unknown id ' + id);
    const fr = o.frame;
    ctx.save();
    if (fr === 'chip') {
      // a tight round medallion on the head
      const cf = (meta.spec && meta.spec.chip) || (meta.emblem ? { cy: 62, r: 50 } : {}), rr = cf.r || 31, sc = size / 2 / rr, cx = 50, cy = cf.cy || (meta.emblem ? 60 : 52);
      const R = makeR(ctx, sc, o);
      ctx.save();
      ctx.translate(size / 2, size / 2); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
      ctx.beginPath(); ctx.arc(cx, cy, rr, 0, Math.PI * 2); ctx.fillStyle = R.paper; ctx.fill(); ctx.clip();
      paintSitter(R, meta);
      ctx.restore();
      ctx.save(); ctx.translate(size / 2, size / 2); ctx.scale(size / 62, size / 62);
      ctx.beginPath(); ctx.arc(0, 0, 30.2, 0, Math.PI * 2); ctx.lineWidth = Math.max(1.6, R.dev * 2); ctx.strokeStyle = o.ring || R.ink; ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, 28.6, 0, Math.PI * 2); ctx.lineWidth = Math.max(0.35, R.dev * 0.8); ctx.strokeStyle = R.ink; ctx.stroke();
      ctx.restore();
    } else if (fr === 'card') {
      const W = size, Hh = size * CARD_H, u = W / 100;
      const R0 = makeR(ctx, u, o);
      ctx.save(); ctx.scale(u, u);
      // card stock with a fine guilloche underprint
      ctx.fillStyle = R0.paper; ctx.fillRect(0, 0, 100, 142);
      ctx.save(); ctx.globalAlpha = 0.28; ctx.strokeStyle = R0.ink; ctx.lineWidth = Math.max(0.1, R0.dev * 0.5);
      for (let j = 0; j < 22; j++) { ctx.beginPath(); for (let x = 0; x <= 100; x += 1) { const y = 6 + j * 6.2 + Math.sin(x * 0.19 + j * 0.7) * 2.2; if (x) ctx.lineTo(x, y); else ctx.moveTo(x, y); } ctx.stroke(); }
      ctx.restore();
      ctx.strokeStyle = R0.ink; ctx.lineWidth = Math.max(1.1, R0.dev * 1.5); ctx.strokeRect(2.2, 2.2, 95.6, 137.6);
      ctx.lineWidth = Math.max(0.3, R0.dev * 0.7); ctx.strokeRect(4.2, 4.2, 91.6, 133.6);
      if (o.ring) { ctx.strokeStyle = o.ring; ctx.lineWidth = Math.max(0.9, R0.dev * 1.2); ctx.strokeRect(5.6, 5.6, 88.8, 130.8); ctx.strokeStyle = R0.ink; }
      for (const [x, y] of [[4.2, 4.2], [95.8, 4.2], [4.2, 137.8], [95.8, 137.8]]) { ctx.save(); ctx.translate(x, y); ctx.beginPath(); for (let i = 0; i <= 120; i++) { const a = i / 120 * Math.PI * 2, r = 2.4 + Math.sin(a * 6) * 0.8; if (i) ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r); else ctx.moveTo(r, 0); } ctx.fillStyle = R0.paper; ctx.fill(); ctx.stroke(); ctx.restore(); }
      ctx.restore();
      // the portrait oval
      const ow = 78, ox = 11, oy = 10, us = u * ow / 100;
      const R = makeR(ctx, us, o);
      ctx.save(); ctx.translate(ox * u, oy * u); ctx.scale(us, us);
      ctx.save(); ctx.beginPath(); ctx.ellipse(OV.cx, OV.cy, OV.rx + 2, OV.ry + 2, 0, 0, Math.PI * 2); ctx.clip();
      paintSitter(R, meta); ctx.restore();
      ovalFrame(R, null);
      ctx.restore();
      // the name tablet
      ctx.save(); ctx.scale(u, u);
      const ty = 117;
      ctx.fillStyle = R0.paper; ctx.fillRect(12, ty - 8.6, 76, 20);
      ctx.lineWidth = Math.max(0.3, R0.dev * 0.7); ctx.strokeStyle = R0.ink; ctx.strokeRect(12, ty - 8.6, 76, 20);
      ctx.beginPath(); ctx.moveTo(20, ty + 3.2); ctx.lineTo(80, ty + 3.2); ctx.stroke();
      const label = (o.label || meta.name).toUpperCase();
      ctx.fillStyle = R0.ink; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      let fs = 7.2; ctx.font = `${fs}px 'IM Fell English SC', 'Libre Caslon Text', Georgia, serif`;
      while (ctx.measureText(label).width > 70 && fs > 4) { fs -= 0.2; ctx.font = `${fs}px 'IM Fell English SC', 'Libre Caslon Text', Georgia, serif`; }
      ctx.fillText(label, 50, ty);
      ctx.font = `3.6px 'Special Elite', 'Courier New', monospace`;
      const sub = o.sub !== undefined ? o.sub : (meta.group === AVATAR ? 'MAGNATE · ' + meta.motto.toUpperCase() : meta.group === RIVAL ? 'RIVAL · ' + meta.motto : meta.group === COUNCIL ? 'CITY COUNCIL · ' + meta.motto : meta.motto);
      ctx.fillText(sub, 50, ty + 8.4);
      ctx.restore();
    } else {
      const sc = size / 100;
      const R = makeR(ctx, sc, o);
      ctx.save(); ctx.scale(sc, sc);
      ctx.save(); ctx.beginPath(); ctx.ellipse(OV.cx, OV.cy, OV.rx + 2, OV.ry + 2, 0, 0, Math.PI * 2); ctx.clip();
      ctx.fillStyle = R.paper; ctx.fill();
      paintSitter(R, meta); ctx.restore();
      ovalFrame(R, o.ring);
      ctx.restore();
    }
    ctx.restore();
  }

  function render(id, size, opts) {
    const o = opts || {}, d = dims(size, o.frame);
    const dpr = o.dpr || global.devicePixelRatio || 1;
    const cv = document.createElement('canvas');
    cv.width = Math.round(d.w * dpr); cv.height = Math.round(d.h * dpr);
    cv.style.width = d.w + 'px'; cv.style.height = d.h + 'px';
    const ctx = cv.getContext('2d'); ctx.scale(dpr, dpr);
    draw(ctx, id, size, o);
    const m = SIT[id];
    cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Engraved portrait: ' + m.name);
    return cv;
  }

  const ids = Object.keys(SIT);
  global.PorthavenPortraits = {
    version: '1.1',
    draw, render, dims, fontsReady,
    ids: ids.slice(),
    list: group => ids.filter(i => !group || SIT[i].group === group).map(i => ({ id: i, name: SIT[i].name, group: SIT[i].group, line: SIT[i].line, motto: SIT[i].motto })),
    meta: id => SIT[id] ? { id, name: SIT[id].name, group: SIT[id].group, line: SIT[id].line, motto: SIT[id].motto } : null,
    groups: { RIVAL, CIVIC, COUNCIL, AVATAR },
    rivals: ['baron-ashgrove', 'mrs-vell', 'lucky-corran', 'councillor-brask', 'hollis-trust', 'dmitri-sol', 'widow-marchetti'],
    avatars: EMBLEM_META.map(m => 'avatar-' + m[0]),
    councillors: CNC.map(c => c[0])
  };
})(typeof window !== 'undefined' ? window : globalThis);
