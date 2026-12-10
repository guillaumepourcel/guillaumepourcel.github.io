/* HEL echo animation: one time cursor drives the network, the synapse zoom and the traces.
   Reads only the HELSim interface of SPEC.md. */
(() => {
'use strict';
const $ = id => document.getElementById(id);
if (!window.HELSim) { $('main').innerHTML = '<p style="padding:24px">The simulation file sim.js did not load.</p>'; return; }
const C = {
  ink: '#1A1B26', muted: '#565F89', line: '#DAD5EA', zero: '#8A8FA8', echo: '#F52A65', accent: '#9854F1',
  infer: '#B8BCCF', fan: '#6E7396', neg: [61, 89, 161], mid: [243, 241, 249], pos: [255, 158, 100],
};
const FONT = 'Inter, system-ui, sans-serif', HFONT = "'Space Grotesk', Inter, sans-serif";
const RUN_SEC = 26, FLIP_SEC = 1.3;
const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

let S = null, P = null, epsOn = null;
const st = { fc: 0, flipP: 0, playing: false, speed: 1, nudge: true, pauseFlip: true };
let dirty = true;

/* ---------- small helpers ---------- */
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const ease = p => p < 0.5 ? 2 * p * p : 1 - ((-2 * p + 2) ** 2) / 2;
function rgbA(r) { const t = clamp(r, -1, 1), a = t < 0 ? C.neg : C.pos, w = Math.abs(t); return a.map((c, k) => Math.round(C.mid[k] + (c - C.mid[k]) * w)); }
function rgb(r) { return `rgb(${rgbA(r).join(',')})`; }
const lum = c => (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
function fit(cv) {
  const r = cv.getBoundingClientRect(), d = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
  if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  const ctx = cv.getContext('2d');
  ctx.setTransform(d, 0, 0, d, 0, 0);
  return { ctx, W: r.width, H: r.height, d };
}
function layer(W, H, d) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W * d)); c.height = Math.max(1, Math.round(H * d));
  const ctx = c.getContext('2d'); ctx.setTransform(d, 0, 0, d, 0, 0);
  return { c, ctx };
}
/* math-ish text on canvas: "_" starts a subscript run; single letters and Greek are italic */
function mtext(ctx, s, x, y, o = {}) {
  const size = o.size || 14, col = o.color || C.ink, wt = o.weight || 400, al = o.align || 'left';
  const toks = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === '_') { let j = i + 1; while (j < s.length && /[A-Za-z0-9]/.test(s[j])) j++; toks.push({ t: s.slice(i + 1, j), sub: 1 }); i = j; continue; }
    if (/[A-Za-zρεΔ]/.test(s[i])) { let j = i; while (j < s.length && /[A-Za-zρεΔ]/.test(s[j])) j++; const w = s.slice(i, j); toks.push({ t: w, it: w.length === 1 && w !== 'Δ' }); i = j; continue; }
    let j = i; while (j < s.length && !/[A-Za-zρεΔ_]/.test(s[j])) j++; toks.push({ t: s.slice(i, j) }); i = j;
  }
  const f = k => `${k.it ? 'italic ' : ''}${wt} ${k.sub ? Math.round(size * 0.72) : size}px ${/∝/.test(k.t) ? "'STIX Two Math', 'Cambria Math', 'Times New Roman', serif" : FONT}`;
  let w = 0; for (const k of toks) { ctx.font = f(k); w += ctx.measureText(k.t).width; }
  if (o.measure) return w;
  let cx = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
  ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = o.base || 'middle';
  for (const k of toks) {
    ctx.font = f(k); const yy = y + (k.sub ? size * 0.28 : 0);
    if (o.halo) { ctx.strokeStyle = o.halo; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeText(k.t, cx, yy); }
    ctx.fillText(k.t, cx, yy); cx += ctx.measureText(k.t).width;
  }
  return w;
}
function polyline(ctx, pts) { ctx.beginPath(); pts.forEach((p, k) => k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])); ctx.stroke(); }
function fadeTrail(ctx, pts, col, lw, dotted) {
  const n = pts.length; if (n < 2) return;
  const chunks = Math.min(24, n - 1), per = (n - 1) / chunks;
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.setLineDash(dotted ? [0.1, lw * 2.2] : []);
  for (let c = 0; c < chunks; c++) {
    const a = Math.round(c * per), b = Math.round((c + 1) * per);
    ctx.globalAlpha = 0.08 + 0.92 * ((c + 1) / chunks) ** 1.4;
    polyline(ctx, pts.slice(a, b + 1));
  }
  ctx.globalAlpha = 1; ctx.setLineDash([]);
}

/* ---------- sim access ---------- */
const lab = n => n + 1;
function frame() { return Math.min(P.nF - 1, Math.floor(st.fc)); }
function phaseOf(f) { return f < P.fF ? 'inference' : f === P.fF ? 'flip' : 'echo'; }
/* state of neuron n at frame f; z = 1 for the echo without nudge; echo = read with the echo's (flipped) momentum at fFlip */
function U(f, n, z) { return (z ? S.u0 : S.u)[f * P.N + n]; }
function V(f, n, z, echo) { const v = (z ? S.v0 : S.v)[f * P.N + n]; return echo && f === P.fF ? -v : v; }

function build(eps) {
  S = HELSim.create(eps === undefined ? {} : { eps });
  if (epsOn === null) epsOn = typeof S.eps === 'number' ? S.eps : null;
  const N = S.N, K = S.K, nF = S.nFrames, fF = S.fFlip, [pi, pj] = S.pair;
  P = { N, K, nF, fF, pi, pj, out: new Set(S.outputs || []), L: Math.max(24, Math.round(0.24 * fF)) };
  P.on = eps === undefined ? true : eps > 0;
  // roles (SPEC "Roles and layout"): x_k drives neuron inputs[k] (left), outputs are nudged (right), hidden in between
  P.outs = [...(S.outputs || [])];
  const used = new Set([pi, pj, ...P.outs]);
  P.inputs = S.inputs ? [...S.inputs] : [...Array(N).keys()].filter(n => !used.has(n)).slice(0, K);
  P.hidden = S.hidden ? [...S.hidden] : [...Array(N).keys()].filter(n => !used.has(n) && !P.inputs.includes(n)).concat([pi, pj]);
  P.speed = n => S.freq ? (S.freq[n] <= S.freq[n === pi ? pj : pi] ? 'slow' : 'fast') : '';
  const am = (a, from = 0, to = a.length) => { let m = 0; for (let k = from; k < to; k++) m = Math.max(m, Math.abs(a[k])); return m; };
  const nm = (arr, n) => { let m = 0; for (let f = 0; f < nF; f++) m = Math.max(m, Math.abs(arr[f * N + n])); return m; };
  P.uMax = {}; P.vMax = {};
  P.uLo = {}; P.uHi = {}; P.Ln = {};
  for (const n of [pi, pj]) {
    let lo = 0, hi = 0;
    for (let f = 0; f < nF; f++) for (const a of [S.u, S.u0]) { lo = Math.min(lo, a[f * N + n]); hi = Math.max(hi, a[f * N + n]); }
    const pad = 0.08 * (hi - lo || 1); P.uLo[n] = lo - pad; P.uHi[n] = hi + pad;
    P.vMax[n] = Math.max(nm(S.v, n), nm(S.v0, n)) * 1.08 || 1;
    P.Ln[n] = S.freq ? clamp(Math.round(1 / (S.freq[n] * S.stride * S.dt)), 30, 0.5 * fF) : P.L;   // about one period
  }
  P.accMax = Math.max(am(S.acc), am(S.acc0)) * 1.1 || 1;
  // edges show the normalised coupling W_ij / sqrt(W_ii W_jj): raw W is dominated by the stiff fast neurons
  P.cn = (i, j) => S.W[i * N + j] / Math.sqrt(Math.abs(S.W[i * N + i] * S.W[j * N + j]) || 1);
  P.wMax = 1e-9; for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i !== j) P.wMax = Math.max(P.wMax, Math.abs(P.cn(i, j)));
  // left and right neuron of the pair, in the network and in the zoom: the one more strongly coupled to the output sits
  // nearer it, so the error's path reads output -> that neuron -> W_ij -> the other
  const link = n => P.outs.reduce((s, o) => s + Math.abs(P.cn(n, o)), 0);
  [P.zl, P.zr] = link(pi) > link(pj) ? [pj, pi] : [pi, pj];
  P.xMax = []; for (let k = 0; k < K; k++) { let m = 0; for (let f = 0; f <= fF; f++) m = Math.max(m, Math.abs(S.x[f * K + k])); P.xMax.push(m || 1); }
  const no = (S.outputs || []).length, e = typeof S.eps === 'number' ? S.eps : (P.on ? 1 : 0);
  P.nudgeAt = (f, o) => { const q = S.outputs.indexOf(o); const y = S.y[f * no + q]; return Number.isFinite(y) ? e * (U(f, o, 0) - y) : 0; };
  P.yAt = (f, o) => { const q = S.outputs.indexOf(o); return S.y[f * no + q]; };
  P.nMax = 1e-9; if (P.on) for (const o of P.out) for (let f = fF + 1; f < nF; f++) P.nMax = Math.max(P.nMax, Math.abs(P.nudgeAt(f, o)));
  P.oLo = {}; P.oHi = {};   // range of each output's u and target, for its target tape
  for (const o of P.outs) {
    let lo = Infinity, hi = -Infinity;
    for (let f = 0; f < nF; f++) for (const v of [S.u[f * N + o], S.u0[f * N + o], P.yAt(f, o)]) if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    const pad = 0.1 * (hi - lo || 1); P.oLo[o] = lo - pad; P.oHi[o] = hi + pad;
  }
  let bz = true; for (let i = 0; i < N; i++) if (S.b && S.b[i] !== 0) bz = false;
  $('bias').hidden = bz;
  if (bz) $('eqH').setAttribute('aria-label', $('eqH').getAttribute('aria-label').replace(', plus sum over i of b i times rho of u i', ''));
  $('scrub').max = nF - 1;
  $('epsv').innerHTML = epsOn !== null ? `<i>ε</i> = ${+epsOn.toFixed(2)}` : '';
  const wij = `<i>W</i><sub>${lab(pi)}${lab(pj)}</sub>`, oo = P.outs.map(lab).join(', ');
  $('zoomTitle').innerHTML = `Zoom on the hidden–hidden synapse ${wij}`;
  $('capNet').innerHTML = `<i>x<sub>k</sub></i> drives input neuron <i>k</i>; only the output is nudged; the zoomed synapse ${wij} is hidden–hidden, so its error arrives only through <i>W</i>.`;
  P.dw = `${(S.updateSign ?? 1) < 0 ? '−' : ''}ΔW_${lab(pi)}${lab(pj)}`;
  $('capTr').innerHTML = `The output (top) is pulled toward its target in the echo. The synapse ${(S.traceSign ?? 1) < 0 ? 'subtracts' : 'adds'} <i>ρ</i>(<i>u</i><sub>${lab(pi)}</sub>) <i>ρ</i>(<i>u</i><sub>${lab(pj)}</sub>) ${(S.traceSign ?? 1) < 0 ? 'from' : 'to'} its trace during inference and ${(S.traceSign ?? 1) < 0 ? 'adds' : 'subtracts'} it during the echo: back to 0 in the free echo, <span class="m">∝</span> ${(S.updateSign ?? 1) < 0 ? '−' : ''}Δ${wij} with the nudge (the weight update).`;
  // the card plots dL/dW; the trace ends at a ~ -updateSign eps dL/dW (sim.js), i.e. proportional to updateSign ΔW
  if ($('capCos')) $('capCos').innerHTML = `Δ${wij} = −<i>η</i> ∂<i>L</i>/∂${wij}, so the trace ends with the ${(S.updateSign ?? 1) < 0 ? 'same' : 'opposite'} sign.`;
  $('cNet').setAttribute('aria-label', `Network: input neurons ${P.inputs.map(lab).join(', ')} on the left, each driven by one input tape; hidden neurons ${P.hidden.map(lab).join(', ')} in the middle; output neuron ${oo} on the right with its target.`);
  // HEL vs BPTT card: grey while the BPTT norm is under 1% of its final value; range of the zoomed synapse's row
  const fin = S.bpttRunNorm ? S.bpttRunNorm[nF - 1] : 0;
  P.gEnd = fF + 1; if (fin) while (P.gEnd < nF - 1 && !(S.bpttRunNorm[P.gEnd] >= 0.01 * fin)) P.gEnd++;
  P.syn = null;
  if (S.helRunSyn && S.bpttRunSyn) {
    let lo = 0, hi = 0;
    for (let f = fF; f < nF; f++) for (const a of [S.helRunSyn, S.bpttRunSyn]) { const v = a[f]; if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const pad = 0.12 * (hi - lo || 0.01); P.syn = { lo: lo - pad, hi: hi + pad };
  }
  netGeom = null; trLayers = null; dirty = true; layoutLens();
}

/* ---------- network ---------- */
/* Reads left to right: input tapes -> input neurons | hidden neurons, the zoomed pair in the middle | output -> target tape.
   Narrow cards read top to bottom instead. Every W edge is drawn; an edge that would pass through a node it does not join,
   or through the zoom lens, is bent into a gentle curve around it. */
let netGeom = null;
const spread = (n, c, sp) => Array.from({ length: n }, (_, m) => c + (m - (n - 1) / 2) * sp);
const bowq = (m, n) => n > 2 ? ((m - (n - 1) / 2) / ((n - 1) / 2)) ** 2 : 0;
function segDist(px, py, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
  const t = clamp(((px - a[0]) * dx + (py - a[1]) * dy) / L2, 0, 1);
  return Math.hypot(px - a[0] - t * dx, py - a[1] - t * dy);
}
function rectDist(x, y, R) {
  const dx = Math.max(R.x - x, 0, x - R.x - R.w), dy = Math.max(R.y - y, 0, y - R.y - R.h);
  return dx || dy ? Math.hypot(dx, dy) : -1;
}
const isPair = (i, j) => (i === P.pi && j === P.pj) || (i === P.pj && j === P.pi);
function netLayout(W, H) {
  const N = P.N, K = P.K, no = P.outs.length, pad = 14, horiz = W >= 1.3 * H && W >= 560;
  const r = clamp(Math.min(W * 0.5, H) * 0.058, 11, 19), bow = 2.4 * r;
  const pos = new Array(N), tapes = [], ttapes = [];
  let hb;
  if (horiz) {          // tapes in a column on the left, target tape(s) on the right
    const y0 = 32, y1 = H - 22, cy = (y0 + y1) / 2, tw = clamp(W * 0.12, 92, 168);
    const th = clamp((y1 - y0 - (K - 1) * 24) / K, 26, 58), sp = K > 1 ? Math.min((y1 - y0 - th) / (K - 1), th + 36) : 0;
    spread(K, cy, sp).forEach((y, k) => { tapes.push({ x: pad, y: y - th / 2, w: tw, h: th }); pos[P.inputs[k]] = [pad + tw + 34 + r + bow * bowq(k, K), y]; });
    const xo = W - pad - tw - 34 - r;
    spread(no, cy, sp).forEach((y, m) => { ttapes.push({ x: W - pad - tw, y: y - th / 2, w: tw, h: th }); pos[P.outs[m]] = [xo - bow * bowq(m, no), y]; });
    const xin = Math.max(...P.inputs.map(n => pos[n][0]));
    hb = { x0: xin + 3 * r, x1: xo - 3 * r, y0: y0 - 4, y1 };
  } else {              // tapes in a row on top, target tape(s) at the bottom
    const cx = W / 2, gap = 12, tw = Math.min(168, (W - 2 * pad - (K - 1) * gap) / K), th = clamp(H * 0.08, 32, 50), ty = 28;
    spread(K, cx, tw + gap).forEach((x, k) => { tapes.push({ x: x - tw / 2, y: ty, w: tw, h: th }); pos[P.inputs[k]] = [x, ty + th + 30 + r + bow * bowq(k, K)]; });
    const ow = Math.min(168, tw * 1.3), oy = H - pad - th - 16;
    spread(no, cx, ow + gap).forEach((x, m) => { ttapes.push({ x: x - ow / 2, y: oy, w: ow, h: th }); pos[P.outs[m]] = [x, oy - 30 - r]; });
    const yin = Math.max(...P.inputs.map(n => pos[n][1])), yo = Math.min(...P.outs.map(n => pos[n][1]));
    hb = { x0: pad + r, x1: W - pad - r, y0: yin + 2 * r, y1: yo - 2.5 * r };
  }
  // hidden: the other hidden neurons in a row at the top of the middle region, the pair below them, centred
  const hx = (hb.x0 + hb.x1) / 2, hw = hb.x1 - hb.x0, hh = hb.y1 - hb.y0;
  const d = clamp(hw * 0.17, 2 * r + 18, 88), lensH = r + 12;
  const others = P.hidden.filter(n => n !== P.pi && n !== P.pj);
  const step = others.length > 1 ? Math.min((hw - 2 * r) / (others.length - 1), 2 * (d + 34)) : 0;
  // the pair sits at the vertical middle, the other hidden neurons in a row above it
  const ymid = horiz ? (hb.y0 + hb.y1) / 2 : hb.y0 + hh * 0.62, gv = clamp(hh * 0.42, 3 * r + 20, 150);
  const rowY = Math.max(hb.y0 + r + 16, ymid + hh * 0.06 - gv);
  spread(others.length, hx, step).forEach((x, m) => { pos[others[m]] = [x, rowY + (others.length > 2 ? 10 * (m % 2) : 0)]; });
  // the pair: as close to the middle as possible, clear of the straight edges between the other neurons
  const fixed = [...Array(N).keys()].filter(n => n !== P.pi && n !== P.pj);
  const segs = []; for (let a = 0; a < fixed.length; a++) for (let b = a + 1; b < fixed.length; b++) segs.push([pos[fixed[a]], pos[fixed[b]]]);
  const py0 = horiz ? ymid + hh * 0.06 : ymid;
  let best = null;
  for (let ox = -0.06; ox <= 0.0601; ox += 0.02) for (let oy = -0.06; oy <= 0.0601; oy += 0.02) {
    const px = hx + ox * hw, py = py0 + oy * hh;
    if (py - lensH < hb.y0 + 2 * r + 20 || py + lensH > hb.y1 + r) continue;
    const a = [px - d, py], b = [px + d, py];
    let c = Infinity;
    for (const [s0, s1] of segs) for (let t = 0; t <= 1.0001; t += 1 / 40) {
      const x = s0[0] + t * (s1[0] - s0[0]), y = s0[1] + t * (s1[1] - s0[1]);
      c = Math.min(c, segDist(x, y, a, b) - lensH);
    }
    const score = Math.min(c, 16) - 0.25 * Math.hypot(ox * hw, oy * hh);
    if (!best || score > best.score) best = { score, px, py };
  }
  pos[P.zl] = [best.px - d, best.py]; pos[P.zr] = [best.px + d, best.py];
  const lens = { x: best.px, y: best.py, hl: d + lensH, h: lensH, bx: best.px, by: best.py + lensH };
  const G = { horiz, r, pos, tapes, ttapes, lens, W, H };
  G.ctrl = routeEdges(G);
  return G;
}
function routeEdges(G) {
  const N = P.N, { pos, r, lens } = G, nodeR = r + 9, capR = lens.h + 5, pa = pos[P.pi], pb = pos[P.pj], ctrl = {};
  const boxes = [...G.tapes, ...G.ttapes];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    if (isPair(i, j)) continue;
    const a = pos[i], b = pos[j], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L, mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    const touches = i === P.pi || i === P.pj || j === P.pi || j === P.pj;
    const clear = h => {
      const qx = mx + nx * h, qy = my + ny * h; let m = Infinity;
      for (let s = 1; s < 60; s++) {
        const t = s / 60, u = 1 - t, x = u * u * a[0] + 2 * u * t * qx + t * t * b[0], y = u * u * a[1] + 2 * u * t * qy + t * t * b[1];
        for (let k = 0; k < N; k++) if (k !== i && k !== j) m = Math.min(m, Math.hypot(x - pos[k][0], y - pos[k][1]) - nodeR);
        if (!touches) m = Math.min(m, segDist(x, y, pa, pb) - capR);
        for (const R of boxes) m = Math.min(m, rectDist(x, y, R) - 6);
        m = Math.min(m, x - 2, G.W - 2 - x, y - 2, G.H - 2 - y);
      }
      return m;
    };
    // smallest bend that clears every obstacle; failing that, the bend with the most clearance
    let h = 0, bc = clear(0);
    const dh = Math.max(6, L * 0.025);
    for (let s = 1; s <= 30 && bc < 0; s++) {
      const cp = clear(s * dh), cm = clear(-s * dh), [hh, cc] = cp >= cm ? [s * dh, cp] : [-s * dh, cm];
      if (cc > bc) { bc = cc; h = hh; }
    }
    ctrl[i * N + j] = h ? [mx + nx * h, my + ny * h] : null;
  }
  return ctrl;
}
function arrowTo(ctx, ax, ay, bx, by, gap, col, lw, dash) {
  const L = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / L, uy = (by - ay) / L, ex = bx - ux * gap, ey = by - uy * gap, hs = 5 + lw * 1.4;
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = lw; ctx.setLineDash(dash || []);
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(ex - ux * hs * 0.8, ey - uy * hs * 0.8); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(ex - ux * hs - uy * hs * 0.6, ey - uy * hs + ux * hs * 0.6); ctx.lineTo(ex - ux * hs + uy * hs * 0.6, ey - uy * hs - ux * hs * 0.6); ctx.fill();
}
/* a tape: a small plot over the first phase [0, T] with a read head at tau (moving backward in the echo) */
function tapeBox(ctx, T) {
  ctx.fillStyle = '#F7F5FC'; ctx.strokeStyle = C.line; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(T.x, T.y, T.w, T.h, 6); ctx.fill(); ctx.stroke();
}
function tapeHead(ctx, T, hx, col, echo) {
  ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(hx, T.y - 3); ctx.lineTo(hx, T.y + T.h + 3); ctx.stroke();
  ctx.fillStyle = col; ctx.beginPath();
  const dir = echo ? -1 : 1; ctx.moveTo(hx + dir * 7, T.y - 3); ctx.lineTo(hx, T.y - 8); ctx.lineTo(hx, T.y + 2); ctx.fill();
}
function drawNet() {
  const { ctx, W, H } = fit($('cNet'));
  if (!netGeom || netGeom.W !== W || netGeom.H !== H) { netGeom = netLayout(W, H); layoutLens(); }
  const G = netGeom, N = P.N, K = P.K, f = frame(), echo = f > P.fF, z = P.on ? 0 : 1, r = G.r;
  const col = echo ? C.echo : C.ink, tau = echo ? 2 * P.fF - f : f;
  ctx.clearRect(0, 0, W, H);
  // every coupling W_ij but the zoomed one
  const errPath = [];
  for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
    if (isPair(i, j)) continue;
    const w = P.cn(i, j), q = Math.abs(w) / P.wMax, a = G.pos[i], b = G.pos[j], c = G.ctrl[i * N + j];
    ctx.strokeStyle = C.muted; ctx.globalAlpha = 0.2 + 0.5 * q; ctx.lineWidth = 0.8 + 3.2 * q;
    ctx.setLineDash(w < 0 ? [5, 4] : []);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); c ? ctx.quadraticCurveTo(c[0], c[1], b[0], b[1]) : ctx.lineTo(b[0], b[1]); ctx.stroke();
    // nudged echo: the error enters at the output and spreads through its couplings W (drawn above the lens, below)
    const o = P.out.has(i) ? i : P.out.has(j) ? j : -1;
    if (o >= 0 && echo && P.on) {
      const e = { a, b, c, lw: ctx.lineWidth, al: (0.15 + 0.85 * q) * (0.25 + 0.75 * Math.abs(P.nudgeAt(f, o)) / P.nMax) };
      if (c && (i === P.pi || i === P.pj || j === P.pi || j === P.pj)) { ctx.strokeStyle = C.echo; ctx.globalAlpha = e.al; ctx.setLineDash([]); ctx.stroke(); }   // bends through the lens: stays under the glass
      else errPath.push(e);
    }
  }
  ctx.globalAlpha = 1; ctx.setLineDash([]);
  // input tapes, each feeding its own input neuron
  const t0 = G.tapes[0];
  if (G.horiz) mtext(ctx, echo ? 'inputs, replayed backward' : 'inputs x_k(t)', t0.x, t0.y - 15, { size: 13, color: echo ? C.echo : C.muted, weight: 600 });
  else mtext(ctx, echo ? 'inputs, replayed backward' : 'inputs x_k(t)', W / 2, t0.y - 15, { size: 13, color: echo ? C.echo : C.muted, weight: 600, align: 'center' });
  for (let k = 0; k < K; k++) {
    const T = G.tapes[k], n = P.inputs[k], xv = S.x[f * K + k], p = G.pos[n];
    const [ax, ay] = G.horiz ? [T.x + T.w + 4, T.y + T.h / 2] : [T.x + T.w / 2, T.y + T.h + 4];
    arrowTo(ctx, ax, ay, p[0], p[1], r + 4, C.fan, 1.3 + 1.6 * Math.abs(xv) / P.xMax[k]);
    tapeBox(ctx, T);
    ctx.strokeStyle = C.zero; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(T.x + 4, T.y + T.h / 2); ctx.lineTo(T.x + T.w - 4, T.y + T.h / 2); ctx.stroke(); ctx.setLineDash([]);
    const X = q => T.x + 4 + (T.w - 8) * q / P.fF, Y = v => T.y + T.h / 2 - (T.h / 2 - 4) * v / P.xMax[k];
    ctx.strokeStyle = C.muted; ctx.lineWidth = 1.3; ctx.beginPath();
    for (let q = 0; q <= P.fF; q += 2) { const px = X(q), py = Y(S.x[q * K + k]); q ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke();
    tapeHead(ctx, T, X(tau), col, echo);
    ctx.fillStyle = col; ctx.beginPath(); ctx.arc(X(tau), Y(xv), 3.5, 0, 2 * Math.PI); ctx.fill();
    mtext(ctx, `x_${k + 1}`, T.x + 2, T.y + T.h + 11, { size: 13, color: C.muted });
  }
  // target tape(s): the output's own inference run and its target, read backward in the echo, where the nudge pulls u toward y
  P.outs.forEach((o, m) => {
    const T = G.ttapes[m], p = G.pos[o], lo = P.oLo[o], hi = P.oHi[o];
    const nudging = echo && P.on, mag = nudging ? Math.abs(P.nudgeAt(f, o)) / P.nMax : 0;
    const [ax, ay] = G.horiz ? [T.x - 4, T.y + T.h / 2] : [T.x + T.w / 2, T.y - 4];
    if (nudging) arrowTo(ctx, ax, ay, p[0], p[1], r + 11, C.echo, 1.4 + 3.2 * mag);
    else { ctx.strokeStyle = C.zero; ctx.lineWidth = 1.2; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(p[0] + (ax - p[0]) * (r + 10) / Math.hypot(ax - p[0], ay - p[1]), p[1] + (ay - p[1]) * (r + 10) / Math.hypot(ax - p[0], ay - p[1])); ctx.stroke(); ctx.setLineDash([]); }
    tapeBox(ctx, T);
    const X = q => T.x + 4 + (T.w - 8) * q / P.fF, Y = v => T.y + T.h - 4 - (T.h - 8) * (v - lo) / (hi - lo);
    ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.5; ctx.lineWidth = 1.2; ctx.beginPath();
    for (let q = 0; q <= P.fF; q += 2) { const px = X(q), py = Y(U(q, o, 0)); q ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke(); ctx.globalAlpha = 1;
    ctx.strokeStyle = C.echo; ctx.lineWidth = 1.5; ctx.setLineDash([4, 3]); ctx.beginPath();
    for (let q = 0; q <= P.fF; q += 2) { const y = P.yAt(q, o); if (!Number.isFinite(y)) continue; const px = X(q), py = Y(y); q ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.stroke(); ctx.setLineDash([]);
    const hx = X(tau), yv = P.yAt(f, o);
    tapeHead(ctx, T, hx, col, echo);
    if (nudging && Number.isFinite(yv)) { ctx.strokeStyle = C.echo; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(hx, Y(U(f, o, 0))); ctx.lineTo(hx, Y(yv)); ctx.stroke(); }
    if (Number.isFinite(yv)) { ctx.beginPath(); ctx.arc(hx, Y(yv), 3.5, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = C.echo; ctx.lineWidth = 1.6; ctx.stroke(); }
    ctx.beginPath(); ctx.arc(hx, Y(U(f, o, z)), 3.5, 0, 2 * Math.PI); ctx.fillStyle = nudging ? C.echo : C.ink; ctx.fill();
    const lab2 = echo ? 'target, replayed backward' : 'target y(t)';
    const lc = nudging ? C.echo : C.muted;
    if (G.horiz) mtext(ctx, lab2, T.x + T.w, T.y - 15, { size: 13, color: lc, weight: 600, align: 'right' });
    else mtext(ctx, lab2, T.x + T.w / 2, T.y + T.h + 12, { size: 13, color: lc, weight: 600, align: 'center' });
  });
  // the zoom lens: a glass over the middle synapse, so edges passing behind it fade
  const Lz = G.lens;
  ctx.beginPath(); ctx.roundRect(Lz.x - Lz.hl, Lz.y - Lz.h, 2 * Lz.hl, 2 * Lz.h, Lz.h);
  ctx.fillStyle = 'rgba(255,255,255,.82)'; ctx.fill(); ctx.fillStyle = 'rgba(152,84,241,.07)'; ctx.fill();
  ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5; ctx.setLineDash([5, 4]); ctx.stroke(); ctx.setLineDash([]);
  ctx.strokeStyle = C.echo;
  for (const e of errPath) {
    ctx.globalAlpha = e.al; ctx.lineWidth = e.lw;
    ctx.beginPath(); ctx.moveTo(e.a[0], e.a[1]); e.c ? ctx.quadraticCurveTo(e.c[0], e.c[1], e.b[0], e.b[1]) : ctx.lineTo(e.b[0], e.b[1]); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  { const a = G.pos[P.pi], b = G.pos[P.pj], w = S.W[P.pi * N + P.pj];
    ctx.strokeStyle = C.accent; ctx.lineWidth = 2.3 + 3.2 * Math.abs(P.cn(P.pi, P.pj)) / P.wMax;
    ctx.setLineDash(w < 0 ? [7, 5] : []);
    ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); ctx.setLineDash([]);
    mtext(ctx, `W_${lab(P.pi)}${lab(P.pj)}`, Lz.x, Lz.y - 15, { size: 14, color: C.accent, weight: 700, align: 'center', halo: '#FBF9FE' });
  }
  // neurons
  for (let i = 0; i < N; i++) {
    const [x, y] = G.pos[i], u = U(f, i, z), inPair = i === P.pi || i === P.pj;
    if (P.out.has(i)) {
      if (P.on && echo) {
        const m = Math.abs(P.nudgeAt(f, i)) / P.nMax;
        ctx.strokeStyle = C.echo; ctx.lineWidth = 1.5 + 5 * m; ctx.beginPath(); ctx.arc(x, y, r + 8, 0, 2 * Math.PI); ctx.stroke();
      }
      ctx.strokeStyle = C.ink; ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(x, y, r + 4, 0, 2 * Math.PI); ctx.stroke();
    }
    const fc = rgbA(Math.tanh(u));
    ctx.fillStyle = `rgb(${fc.join(',')})`; ctx.strokeStyle = inPair ? C.accent : C.ink; ctx.lineWidth = inPair ? 3 : 1.4;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.fill(); ctx.stroke();
    // the neuron's number inside it; "out" next to the output
    ctx.fillStyle = lum(fc) < 0.5 ? '#FFFFFF' : C.ink; ctx.font = `700 ${Math.round(clamp(r * 0.72, 10, 14))}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(String(lab(i)), x, y + 1);
    if (P.out.has(i)) { const o = { size: 13, color: C.muted, weight: 600, halo: '#FFFFFF' }; if (G.horiz) mtext(ctx, 'output', x, y + r + 20, { ...o, align: 'center' }); else mtext(ctx, 'output', x + r + 12, y, o); }
  }
}

/* lens connector from the zoom lens down to the synapse in the zoom card (grid layout only) */
function layoutLens() {
  const svg = $('lens');
  if (!netGeom || !zoomGeom || getComputedStyle(svg).display === 'none') { svg.innerHTML = ''; return; }
  const m = $('main').getBoundingClientRect(), n = $('cNet').getBoundingClientRect(), zc = $('cZoom').getBoundingClientRect();
  const sx = n.left - m.left + netGeom.lens.bx, sy = n.top - m.top + netGeom.lens.by;
  const ex = zc.left - m.left + zoomGeom.wx, ey = zc.top - m.top + zoomGeom.wy, k = Math.max(24, (ey - sy) * 0.55);
  svg.innerHTML = `<path d="M${sx} ${sy} C${sx} ${sy + k} ${ex} ${ey - k} ${ex} ${ey}" fill="none" stroke="${C.accent}" stroke-width="2" stroke-dasharray="5 4"/><circle cx="${ex}" cy="${ey}" r="4.5" fill="${C.accent}"/>`;
}

/* ---------- synapse zoom ---------- */
let zoomGeom = null;
function drawZoom() {
  const { ctx, W, H } = fit($('cZoom'));
  ctx.clearRect(0, 0, W, H);
  const wide = W >= 1.5 * H, pad = 14;
  let A, B, Sy;
  if (wide) {
    const side = Math.min(H - 2 * pad - 22, (W - 210 - 2 * pad - 32) / 2);
    const synW = clamp(W - 2 * side - 2 * pad - 32, 210, 480), x0 = (W - 2 * side - synW - 32) / 2;
    const top = pad + 22 + (H - 2 * pad - 22 - side) / 2;
    A = { x: x0, y: top, s: side }; B = { x: x0 + side + 32 + synW, y: top, s: side };
    Sy = { x: A.x + side + 16, y: top, w: synW, h: side };
  } else {
    const side = Math.min((W - 3 * pad) / 2, H * 0.52);
    A = { x: pad, y: pad + 22, s: side }; B = { x: W - pad - side, y: pad + 22, s: side };
    Sy = { x: pad, y: A.y + side + 14, w: W - 2 * pad, h: H - (A.y + side + 14) - pad };
  }
  // the lens connector ends just above the W label of the synapse glyph (see drawSyn)
  const wx = wide ? (A.x + A.s + B.x) / 2 : Sy.x + Sy.w / 2, wy = (wide ? A.y + A.s * 0.2 : Sy.y + 16) - 44;
  if (!zoomGeom || zoomGeom.wx !== wx || zoomGeom.wy !== wy) { zoomGeom = { A, wx, wy }; layoutLens(); }
  drawPlane(ctx, A, P.zl); drawPlane(ctx, B, P.zr); drawSyn(ctx, Sy, A, B, wide);
}
function drawPlane(ctx, bx, n) {
  const f = frame(), fF = P.fF, echo = f > fF, s = bx.s, cx = bx.x + s / 2, cy = bx.y + s / 2;
  const fs = f === fF ? 1 - 2 * ease(st.flipP) : 1;
  const X = u => bx.x + 6 + (s - 12) * (u - P.uLo[n]) / (P.uHi[n] - P.uLo[n]), Y = v => cy - (s / 2 - 6) * v / P.vMax[n], x0 = X(0);
  ctx.fillStyle = '#FBFAFE'; ctx.strokeStyle = C.line; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(bx.x, bx.y, s, s, 10); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = C.zero; ctx.setLineDash([4, 4]);
  ctx.beginPath(); ctx.moveTo(bx.x + 6, cy); ctx.lineTo(bx.x + s - 6, cy); ctx.moveTo(x0, bx.y + 6); ctx.lineTo(x0, bx.y + s - 6); ctx.stroke(); ctx.setLineDash([]);
  const sp = P.speed(n);
  const nw = mtext(ctx, `neuron ${lab(n)}`, bx.x, bx.y - 12, { size: 14, weight: 700 });
  mtext(ctx, `hidden${sp ? ', ' + sp : ''}`, bx.x + nw + 8, bx.y - 12, { size: 13, color: C.muted });
  mtext(ctx, `u_${lab(n)}`, bx.x + s - 8, cy - 11, { size: 14, align: 'right', color: C.muted });
  mtext(ctx, `v_${lab(n)}`, x0 + 8, bx.y + 14, { size: 14, color: C.muted });
  ctx.save(); ctx.beginPath(); ctx.rect(bx.x + 1, bx.y + 1, s - 2, s - 2); ctx.clip();
  const pts = (a, b, z, ec, sign = 1) => { const o = []; for (let k = Math.max(0, a); k <= b; k++) o.push([X(U(k, n, z)), Y(sign * V(k, n, z, ec))]); return o; };
  if (!echo) {
    ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.13; ctx.lineWidth = 1.2; polyline(ctx, pts(0, f, 0, false, fs)); ctx.globalAlpha = 1;
    fadeTrail(ctx, pts(f - P.Ln[n], f, 0, false, fs), C.ink, 2.4, false);
    const u = U(f, n, 0), v = V(f, n, 0, false);
    if (f === fF && st.flipP > 0) {
      ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(X(u), Y(v)); ctx.lineTo(X(u), Y(-v)); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = C.accent; ctx.beginPath(); ctx.arc(X(u), Y(v), 3, 0, 2 * Math.PI); ctx.fill();
    }
    dot(ctx, X(u), Y(fs * v), C.ink, true);
  } else {
    ctx.strokeStyle = C.ink; ctx.globalAlpha = 0.13; ctx.lineWidth = 1.2; polyline(ctx, pts(0, fF, 0, false, -1)); ctx.globalAlpha = 1;
    if (P.out.has(n) && P.on) {
      const y = P.yAt(f, n);
      if (Number.isFinite(y)) {
        ctx.strokeStyle = C.echo; ctx.lineWidth = 1.5; ctx.setLineDash([2, 3]);
        ctx.beginPath(); ctx.moveTo(X(y), bx.y + 8); ctx.lineTo(X(y), bx.y + s - 8); ctx.stroke(); ctx.setLineDash([]);
        mtext(ctx, 'target', X(y) + 4, bx.y + s - 14, { size: 13, color: C.echo, halo: '#FBFAFE' });
      }
    }
    fadeTrail(ctx, pts(Math.max(fF, f - P.Ln[n]), f, 1, true), C.ink, 2.4, true);
    dot(ctx, X(U(f, n, 1)), Y(V(f, n, 1, true)), C.ink, false);
    if (P.on) { fadeTrail(ctx, pts(Math.max(fF, f - P.Ln[n]), f, 0, true), C.echo, 2.6, false); dot(ctx, X(U(f, n, 0)), Y(V(f, n, 0, true)), C.echo, true); }
  }
  ctx.restore();
  if (f === fF && st.flipP > 0) {
    const u = U(f, n, 0), v = V(f, n, 0, false);
    const rt = X(u) > bx.x + s * 0.7;
    mtext(ctx, 'v → −v', X(u) + (rt ? -10 : 10), Y(v), { size: 14, color: C.accent, weight: 700, align: rt ? 'right' : 'left', halo: '#FBFAFE' });
  }
}
function dot(ctx, x, y, col, filled) {
  ctx.beginPath(); ctx.arc(x, y, 6, 0, 2 * Math.PI);
  if (filled) { ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
  else { ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([2, 2.5]); ctx.stroke(); ctx.setLineDash([]); }
}
function meter(ctx, x, y, w, val, max, col, ghost, endMark) {
  const h = 14, c = x + w / 2, k = (w / 2 - 2) / max;
  ctx.fillStyle = '#F1EEF8'; ctx.beginPath(); ctx.roundRect(x, y - h / 2, w, h, h / 2); ctx.fill();
  ctx.fillStyle = col; const vx = clamp(c + k * val, x + 2, x + w - 2);
  ctx.beginPath(); ctx.roundRect(Math.min(c, vx), y - h / 2 + 2, Math.abs(vx - c), h - 4, 3); ctx.fill();
  ctx.strokeStyle = C.ink; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(c, y - h / 2 - 4); ctx.lineTo(c, y + h / 2 + 4); ctx.stroke();
  if (ghost !== null) {
    const gx = clamp(c + k * ghost, x + 2, x + w - 2);
    ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.setLineDash([0.1, 4]); ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(gx, y - h / 2 - 6); ctx.lineTo(gx, y + h / 2 + 6); ctx.stroke(); ctx.setLineDash([]);
  }
  if (endMark) { ctx.beginPath(); ctx.arc(vx, y, 6, 0, 2 * Math.PI); ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
  return vx;
}
function drawSyn(ctx, b, A, B, wide) {
  const f = frame(), fF = P.fF, echo = f > fF, end = f === P.nF - 1, N = P.N;
  const col = echo ? (P.on ? C.echo : C.ink) : C.ink, i = lab(P.pi), j = lab(P.pj);
  const w = S.W[P.pi * N + P.pj];
  const yS = wide ? A.y + A.s * 0.2 : b.y + 16;
  // synapse glyph joining the two planes
  ctx.strokeStyle = C.accent; ctx.lineWidth = 2.5;
  const x0 = wide ? A.x + A.s + 2 : b.x + 30, x1 = wide ? B.x - 2 : b.x + b.w - 30, xm = (x0 + x1) / 2;
  ctx.beginPath(); ctx.moveTo(x0, yS); ctx.lineTo(xm - 14, yS); ctx.moveTo(xm + 14, yS); ctx.lineTo(x1, yS); ctx.stroke();
  ctx.fillStyle = 'rgba(152,84,241,.15)';
  ctx.beginPath(); ctx.arc(xm - 12, yS, 11, -Math.PI / 2, Math.PI / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(xm + 20, yS, 11, Math.PI / 2, 3 * Math.PI / 2); ctx.stroke();
  mtext(ctx, `W_${i}${j} = ${w.toFixed(2)}`, xm, yS - 26, { size: 15, weight: 700, color: C.accent, align: 'center' });
  // pre x post
  const mw = Math.min(b.w, 460), mx0 = b.x + (b.w - mw) / 2;
  let y = yS + (wide ? 52 : 40);
  const pp = (P.on || !echo ? S.pp : S.pp0)[f];
  mtext(ctx, mw < 330 ? 'pre × post' : `pre × post  ρ(u_${i}) ρ(u_${j})`, mx0, y - 18, { size: 14, color: C.ink });
  mtext(ctx, pp.toFixed(2), mx0 + mw, y - 18, { size: 14, color: col, align: 'right', weight: 600 });
  meter(ctx, mx0, y, mw, pp, 1, col, echo && P.on ? S.pp0[f] : null, false);
  // the rule
  y += 40;
  // the trace's sign per phase: traceSign during inference, the opposite during the echo (sim.traceSign, +1 by default)
  const ts = (S.traceSign ?? 1) < 0 ? -1 : 1, atFlip = f === fF && st.flipP > 0;
  const sign = (echo || (atFlip && st.flipP >= 0.5) ? -ts : ts) < 0 ? '−' : '+';
  ctx.fillStyle = echo ? C.echo : atFlip ? C.accent : C.ink; ctx.beginPath(); ctx.arc(mx0 + 13, y, 13, 0, 2 * Math.PI); ctx.fill();
  ctx.fillStyle = '#fff'; ctx.font = `700 20px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(sign, mx0 + 13, y + 1);
  const verb = s => s > 0 ? 'add' : 'subtract';
  mtext(ctx, echo ? `echo: ${verb(-ts)} pre × post` : (f === fF ? 'at T the sign flips with the momenta' : `inference: ${verb(ts)} pre × post`), mx0 + 34, y, { size: 14, color: echo ? C.echo : C.ink, weight: 600 });
  // trace meter
  y += 42;
  const acc = (P.on || !echo ? S.acc : S.acc0)[f];
  mtext(ctx, 'synaptic trace', mx0, y - 18, { size: 14, color: C.ink });
  mtext(ctx, acc.toFixed(3), mx0 + mw, y - 18, { size: 14, color: col, align: 'right', weight: 600 });
  meter(ctx, mx0, y, mw, acc, P.accMax, col, echo && P.on ? S.acc0[f] : null, end);
  if (end) {
    y += 26;
    mtext(ctx, P.on ? `end value ∝ ${P.dw}` : 'free echo: back to 0', mx0 + mw / 2, y, { size: 15, color: P.on ? C.echo : C.ink, weight: 700, align: 'center' });
  }
}

/* ---------- traces ---------- */
let trLayers = null;
function rowsDef(short) {
  const i = P.zl, j = P.zr;
  const mk = (lab, wt, get, opt = {}) => ({ lab, wt, get, ...opt });
  const a = short ? '' : 'activity ', m = short ? '' : 'momentum ', o = P.outs[0];
  const outRow = o === undefined || o === i || o === j ? [] :
    [mk(short ? `u_${lab(o)} out` : `output u_${lab(o)}`, 0.9, (f, z) => U(f, o, z), { zero: 1, lw: 2, tgt: o, gapAfter: 16 })];
  return [
    ...outRow,
    mk(`${a}u_${lab(i)}`, 1, (f, z, ec) => U(f, i, z), { zero: 1, lw: 2.2, tgt: P.out.has(i) ? i : -1 }),
    mk(`${m}v_${lab(i)}`, 0.72, (f, z, ec) => V(f, i, z, ec), { lw: 1.6, muted: 1, mom: 1 }),
    mk(`${a}u_${lab(j)}`, 1, (f, z, ec) => U(f, j, z), { zero: 1, lw: 2.2, tgt: P.out.has(j) ? j : -1 }),
    mk(`${m}v_${lab(j)}`, 0.72, (f, z, ec) => V(f, j, z, ec), { lw: 1.6, muted: 1, mom: 1 }),
    mk('pre × post', 1, (f, z) => (z ? S.pp0 : S.pp)[f], { zero: 1, lw: 1.8, fill: 1 }),
    mk(short ? 'trace' : 'synaptic trace', 1.1, (f, z) => (z ? S.acc0 : S.acc)[f], { zero: 1, lw: 2.6, trace: 1 }),
  ];
}
function trGeom(W, H) {
  const rows = rowsDef(W < 520), gap = 6, tw = rows.reduce((s, r) => s + r.wt, 0);
  const mc = document.createElement('canvas').getContext('2d');
  const labW = Math.max(...rows.map(r => mtext(mc, r.lab, 0, 0, { size: 14, weight: r.trace ? 600 : 400, measure: 1 }))) + 26;
  const x0 = labW + 14, x1 = W - 18, top = 10, bot = 64;
  const avail = H - top - bot - gap * (rows.length - 1) - rows.reduce((s, r) => s + (r.gapAfter || 0), 0);
  let y = top;
  for (const r of rows) {
    r.h = avail * r.wt / tw; r.y = y; y += r.h + gap + (r.gapAfter || 0);
    let lo = r.zero ? 0 : Infinity, hi = r.zero ? 0 : -Infinity;
    for (let f = 0; f < P.nF; f++) for (const z of [0, 1]) { const v = r.get(f, z, f > P.fF); lo = Math.min(lo, v); hi = Math.max(hi, v); }
    if (r.tgt >= 0 && P.on) for (let f = P.fF; f < P.nF; f++) { const y = P.yAt(f, r.tgt); if (Number.isFinite(y)) { lo = Math.min(lo, y); hi = Math.max(hi, y); } }
    const pad = (hi - lo) * 0.1 || 1; r.lo = lo - pad; r.hi = hi + pad;
    r.Y = v => r.y + r.h - (v - r.lo) / (r.hi - r.lo) * r.h;
  }
  const X = f => x0 + (x1 - x0) * S.t[f] / S.t[P.nF - 1];
  return { labW, x0, x1, rows, X, yAxis: y - gap, W, H };
}
function buildTrLayers(W, H, d) {
  const g = trGeom(W, H), bg = layer(W, H, d), dt = layer(W, H, d), fF = P.fF, nF = P.nF;
  let c = bg.ctx;
  for (const r of g.rows) {
    c.strokeStyle = C.line; c.lineWidth = 1; c.beginPath(); c.moveTo(g.x0, r.y + r.h + 2); c.lineTo(g.x1, r.y + r.h + 2); c.stroke();
    if (r.zero) {
      c.strokeStyle = C.zero; c.setLineDash([5, 4]); c.beginPath(); c.moveTo(g.x0, r.Y(0)); c.lineTo(g.x1, r.Y(0)); c.stroke(); c.setLineDash([]);
      mtext(c, '0', g.x0 - 6, r.Y(0), { size: 13, color: C.muted, align: 'right' });
    }
    const lt = r.tgt >= 0 && P.on ? 9 : 0;   // a row with a target: its label, then a pink dashed "target" key under it
    mtext(c, r.lab, g.x0 - 22, r.y + r.h / 2 - lt, { size: 14, color: r.muted ? C.muted : C.ink, align: 'right', weight: r.trace ? 600 : 400 });
    if (lt) {
      const tw = mtext(c, 'target', 0, 0, { size: 13, measure: 1 }), ly = r.y + r.h / 2 + 11;
      mtext(c, 'target', g.x0 - 22, ly, { size: 13, color: C.echo, align: 'right' });
      c.strokeStyle = C.echo; c.lineWidth = 1.4; c.setLineDash([4, 3]); c.beginPath(); c.moveTo(g.x0 - 22 - tw - 22, ly); c.lineTo(g.x0 - 22 - tw - 5, ly); c.stroke(); c.setLineDash([]);
    }
  }
  const xT = g.X(fF);
  c.strokeStyle = C.ink; c.lineWidth = 1.4; c.beginPath(); c.moveTo(xT, g.rows[0].y); c.lineTo(xT, g.yAxis + 2); c.stroke();
  const ty = g.yAxis + 14;
  mtext(c, '0', g.x0, ty, { size: 13, color: C.ink, align: 'center' });
  mtext(c, 'T', xT, ty, { size: 13, color: C.ink, align: 'center' });
  mtext(c, '2T', g.x1, ty, { size: 13, color: C.ink, align: 'right' });
  c = dt.ctx; c.lineJoin = 'round'; c.lineCap = 'round';
  const series = (r, a, b, z, ec) => { const o = []; for (let f = a; f <= b; f++) o.push([g.X(f), r.Y(r.get(f, z, ec))]); return o; };
  for (const r of g.rows) {
    const inf = series(r, 0, fF, 0, false), eN = series(r, fF, nF - 1, 0, true), e0 = series(r, fF, nF - 1, 1, true);
    if (r.fill) {
      const area = (pts, col, a) => { c.fillStyle = col; c.globalAlpha = a; c.beginPath(); c.moveTo(pts[0][0], r.Y(0)); pts.forEach(p => c.lineTo(p[0], p[1])); c.lineTo(pts[pts.length - 1][0], r.Y(0)); c.fill(); c.globalAlpha = 1; };
      area(inf, C.infer, 0.6); area(P.on ? eN : e0, P.on ? C.echo : C.infer, P.on ? 0.22 : 0.35);
    }
    if (r.tgt >= 0 && P.on) {   // target the nudge pulls the output toward, at the reversed time
      const ty = []; for (let f = fF; f < nF; f++) { const y = P.yAt(f, r.tgt); if (Number.isFinite(y)) ty.push([g.X(f), r.Y(y)]); }
      c.strokeStyle = C.echo; c.lineWidth = 1.4; c.globalAlpha = 0.8; c.setLineDash([5, 4]); polyline(c, ty); c.setLineDash([]); c.globalAlpha = 1;
    }
    c.strokeStyle = C.ink; c.lineWidth = r.lw; polyline(c, inf);
    c.setLineDash([0.1, r.lw * 2]); c.lineWidth = r.lw * 0.9; polyline(c, e0); c.setLineDash([]);
    if (P.on) { c.strokeStyle = C.echo; c.lineWidth = r.lw; polyline(c, eN); }
  }
  return { g, bg, dt, W, H };
}
function drawTraces() {
  const { ctx, W, H, d } = fit($('cTr'));
  if (!trLayers || trLayers.W !== W || trLayers.H !== H) trLayers = buildTrLayers(W, H, d);
  const { g, bg, dt } = trLayers, f = frame(), fF = P.fF, nF = P.nF, echo = f > fF, end = f === nF - 1;
  ctx.clearRect(0, 0, W, H);
  ctx.drawImage(bg.c, 0, 0, W, H);
  const xp = g.X(f);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, (f === fF && st.flipP < 1) ? xp - 1 : xp + 1, H); ctx.clip();
  ctx.drawImage(dt.c, 0, 0, W, H); ctx.restore();
  ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xp, g.rows[0].y - 4); ctx.lineTo(xp, g.yAxis + 2); ctx.stroke();
  for (const r of g.rows) {
    if (echo) {
      const v0 = r.get(f, 1, true);
      ctx.beginPath(); ctx.arc(xp, r.Y(v0), end && r.trace ? 6 : 3.5, 0, 2 * Math.PI); ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2; ctx.stroke();
      if (P.on) { ctx.beginPath(); ctx.arc(xp, r.Y(r.get(f, 0, true)), end && r.trace ? 6.5 : 4, 0, 2 * Math.PI); ctx.fillStyle = C.echo; ctx.fill(); }
    } else {
      const v = r.get(f, 0, false) * (r.mom && f === fF ? 1 - 2 * ease(st.flipP) : 1);
      ctx.beginPath(); ctx.arc(xp, r.Y(v), 4, 0, 2 * Math.PI); ctx.fillStyle = C.ink; ctx.fill();
    }
  }
  // phase bar
  const by = H - 22, xT = g.X(fF), gp = Math.max(46, (g.x1 - g.x0) * 0.06), hh = 9;
  const arrow = (a, b2, col, alpha) => {
    ctx.globalAlpha = alpha; ctx.fillStyle = col; ctx.beginPath();
    ctx.moveTo(a, by - hh); ctx.lineTo(b2 - 14, by - hh); ctx.lineTo(b2 - 14, by - hh - 5); ctx.lineTo(b2, by); ctx.lineTo(b2 - 14, by + hh + 5); ctx.lineTo(b2 - 14, by + hh); ctx.lineTo(a, by + hh); ctx.fill(); ctx.globalAlpha = 1;
  };
  arrow(g.x0, xT - gp, C.infer, f < fF ? 1 : 0.45);
  arrow(xT + gp, g.x1, C.echo, echo ? 1 : 0.35);
  mtext(ctx, 'inference', (g.x0 + xT - gp) / 2, by, { size: 13.5, weight: 600, align: 'center', color: C.ink });
  mtext(ctx, 'echo', (xT + gp + g.x1) / 2, by, { size: 13.5, weight: 700, align: 'center', color: '#fff' });
  const fl = mtext(ctx, 'momentum flip', 0, 0, { size: 13, weight: 700, measure: 1 }) + 10 > 2 * gp ? 'flip' : 'momentum flip';
  mtext(ctx, fl, xT, by, { size: 13, weight: f === fF ? 700 : 400, align: 'center', color: f === fF ? C.accent : C.ink });
}

/* ---------- HEL vs BPTT: the running cosine, on the traces' time axis ---------- */
function drawCos() {
  const cv = $('cCos');
  if (!S.cosRun) { $('cosCard').hidden = true; return; }
  const { ctx, W, H } = fit(cv);
  ctx.clearRect(0, 0, W, H);
  if (!trLayers) return;
  const g = trLayers.g, f = frame(), fF = P.fF, nF = P.nF, X = g.X, xT = X(fF), xp = X(f), live = f > fF;
  const two = !!P.syn, top = 26, gap = two ? 30 : 0, bot = 8, avail = H - top - gap - bot;
  const r1 = { t: top, b: top + (two ? avail * 0.38 : avail) }, r2 = two ? { t: r1.b + gap, b: H - bot } : null, rl = r2 || r1;
  const Y1 = v => r1.b - clamp(v, 0, 1) * (r1.b - r1.t);
  const Y2 = two ? v => r2.b - (v - P.syn.lo) / (P.syn.hi - P.syn.lo) * (r2.b - r2.t) : null;
  const on = P.on && Number.isFinite(S.cosRun[nF - 1]), gEnd = P.gEnd;
  const dashed = y => { ctx.strokeStyle = C.zero; ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(g.x0, y); ctx.lineTo(g.x1, y); ctx.stroke(); ctx.setLineDash([]); };
  const path = (arr, a, b, Y) => { const o = []; for (let k = a; k <= b; k++) if (Number.isFinite(arr[k])) o.push([X(k), Y(arr[k])]); return o; };
  const stroke = (pts, col, lw, dots) => { if (pts.length < 2) return; ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.setLineDash(dots ? [0.1, lw * 2.2] : []); polyline(ctx, pts); ctx.setLineDash([]); };
  const offMsg = (r, list, y) => {
    const room = g.x1 - xT - 16, o = { size: 13, color: C.muted, align: 'center', weight: 600, halo: '#FFFFFF' };
    mtext(ctx, list.find(t => mtext(ctx, t, 0, 0, { ...o, measure: 1 }) <= room) || '', (xT + g.x1) / 2, y ?? (r.t + r.b) / 2, o);
  };
  // vertical marks (T, cursor) run within each row, so the readout between the rows stays clear
  const vline = (x, col, lw) => { ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(x, r1.t - 8); ctx.lineTo(x, r1.b + 2); if (r2) { ctx.moveTo(x, r2.t - 4); ctx.lineTo(x, r2.b + 2); } ctx.stroke(); };
  // grey while the gradients are still ~0 (BPTT norm under 1% of its final value): exact, but it means little yet
  if (on && live) { ctx.fillStyle = '#F1EEF8'; for (const r of [r1, r2]) if (r) ctx.fillRect(xT, r.t, X(Math.min(f, gEnd)) - xT, r.b - r.t); }
  // row 1: the cosine over the 28 synapses
  mtext(ctx, 'cosine', g.x0 - 22, (r1.t + r1.b) / 2, { size: 14, align: 'right', weight: 600 });
  for (const v of [0, 1]) { dashed(Y1(v)); mtext(ctx, String(v), g.x0 - 6, Y1(v), { size: 13, color: C.muted, align: 'right' }); }
  // row 2: the zoomed synapse alone, its running HEL estimate on its running BPTT gradient (units of dL/dW)
  if (two) {
    const lm = (r2.t + r2.b) / 2, kx = g.x0 - 22;
    // the gradient, not the trace: the trace ends with the sign of updateSign ΔW = −updateSign η ∂L/∂W (caption)
    mtext(ctx, `∂L/∂W_${lab(P.pi)}${lab(P.pj)}`, kx, lm - 25, { size: 14, align: 'right', weight: 600 });
    mtext(ctx, 'so far', kx, lm - 9, { size: 12.5, align: 'right', color: C.muted });
    const kw = mtext(ctx, 'BPTT', 0, 0, { size: 12.5, measure: 1 });
    mtext(ctx, 'HEL', kx, lm + 9, { size: 12.5, align: 'right', color: on ? C.echo : C.muted, weight: 600 });
    mtext(ctx, 'BPTT', kx, lm + 25, { size: 12.5, align: 'right', color: C.ink });
    stroke([[kx - kw - 24, lm + 9], [kx - kw - 6, lm + 9]], on ? C.echo : C.zero, 2.4, false);
    stroke([[kx - kw - 24, lm + 25], [kx - kw - 6, lm + 25]], C.ink, 2, true);
    dashed(Y2(0)); mtext(ctx, '0', g.x0 - 6, Y2(0), { size: 13, color: C.muted, align: 'right' });
  }
  vline(xT, C.ink, 1.4);
  const no = { size: 13, color: C.muted, align: 'center' };
  mtext(ctx, ['starts with the echo', 'echo only'].find(t => mtext(ctx, t, 0, 0, { ...no, measure: 1 }) <= xT - g.x0 - 16) || '', (g.x0 + xT) / 2, (rl.t + rl.b) / 2, no);   // in the last row: the gap above holds the readout
  let cs = NaN, hv = NaN, bv = NaN;
  if (!on) offMsg(r1, ['no estimate with the nudge off (ε = 0)', 'nudge off: no estimate', 'ε = 0']);
  else if (live) {
    stroke(path(S.cosRun, fF + 1, Math.min(f, gEnd), Y1), C.zero, 2.2);
    if (f > gEnd) stroke(path(S.cosRun, gEnd, f, Y1), C.echo, 2.6);
    cs = S.cosRun[f];
    if (Number.isFinite(cs)) { ctx.beginPath(); ctx.arc(xp, Y1(cs), 4.5, 0, 2 * Math.PI); ctx.fillStyle = f > gEnd ? C.echo : C.zero; ctx.fill(); }
  }
  if (two && live) {
    // HEL (pink, grey while the gradient is still ~0) under BPTT (dotted ink), so both show where they coincide
    if (on) {
      stroke(path(S.helRunSyn, fF, Math.min(f, gEnd), Y2), C.zero, 2.2);
      if (f > gEnd) stroke(path(S.helRunSyn, gEnd, f, Y2), C.echo, 2.6);
      hv = S.helRunSyn[f];
    }
    stroke(path(S.bpttRunSyn, fF, f, Y2), C.ink, 2, true);
    bv = S.bpttRunSyn[f];
    if (Number.isFinite(hv)) { ctx.beginPath(); ctx.arc(xp, Y2(hv), 4, 0, 2 * Math.PI); ctx.fillStyle = f > gEnd ? C.echo : C.zero; ctx.fill(); }
    if (Number.isFinite(bv)) { ctx.beginPath(); ctx.arc(xp, Y2(bv), 5.5, 0, 2 * Math.PI); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.8; ctx.stroke(); }
  }
  if (two && !on) offMsg(r2, ['no estimate (ε = 0)', 'ε = 0'], r2.t + 12);
  // readouts
  mtext(ctx, Number.isFinite(cs) ? `cos = ${cs.toFixed(4)}` : 'cos = –', g.x1, 12, { size: 14, align: 'right', weight: 700, color: Number.isFinite(cs) ? C.echo : C.muted });
  if (two) {
    const ry = r1.b + 16, bt = `BPTT ${Number.isFinite(bv) ? bv.toFixed(3) : '–'}`;
    let xr = g.x1 - mtext(ctx, bt, g.x1, ry, { size: 13, align: 'right', weight: 600, color: C.ink }) - 14;
    if (on) xr -= mtext(ctx, `HEL ${Number.isFinite(hv) ? hv.toFixed(3) : '–'}`, xr, ry, { size: 13, align: 'right', weight: 700, color: Number.isFinite(hv) ? C.echo : C.muted }) + 14;
    const q = { size: 13, align: 'right', weight: 600, color: C.muted }, qs = `∂L/∂W_${lab(P.pi)}${lab(P.pj)}`;
    const qt = [`${qs} so far:`, `${qs}:`].find(t => xr - mtext(ctx, t, 0, 0, { ...q, measure: 1 }) >= g.x0);
    if (qt) mtext(ctx, qt, xr, ry, q);
  }
  vline(xp, C.accent, 1.5);
}

/* ---------- loop and controls ---------- */
function render() {
  drawNet(); drawZoom(); drawTraces(); drawCos();
  const f = frame(), ph = phaseOf(f);
  $('scrub').value = f;
  $('time').textContent = `t = ${S.t[f].toFixed(2)}`;
  const chip = $('phase'); chip.textContent = ph === 'flip' ? 'momentum flip' : ph; chip.className = 'chip' + (ph === 'echo' ? ' echo' : ph === 'flip' ? ' flip' : '');
  $('hint').hidden = !(f === P.fF && st.flipP >= 1 && !st.playing);
  $('icoPlay').style.display = st.playing ? 'none' : ''; $('icoPause').style.display = st.playing ? '' : 'none';
  $('play').setAttribute('aria-label', st.playing ? 'Pause' : 'Play');
}
let last = null;
function tick(ts) {
  const dtR = last === null ? 0 : Math.min(0.05, (ts - last) / 1000); last = ts;
  if (st.playing) {
    if (st.fc === P.fF && st.flipP < 1) {
      st.flipP = reduce ? 1 : Math.min(1, st.flipP + dtR / FLIP_SEC);
      if (st.flipP >= 1 && st.pauseFlip) st.playing = false;
    } else {
      let nf = st.fc + dtR * (P.nF - 1) / RUN_SEC * st.speed;
      if (st.fc < P.fF && nf >= P.fF) { nf = P.fF; st.flipP = 0; }
      if (nf >= P.nF - 1) { nf = P.nF - 1; st.playing = false; }
      st.fc = nf;
    }
    dirty = true;
  }
  if (dirty) { render(); dirty = false; }
  requestAnimationFrame(tick);
}
function setFrame(f, flipP) { st.fc = clamp(f, 0, P.nF - 1); st.flipP = flipP !== undefined ? flipP : (st.fc > P.fF ? 1 : 0); dirty = true; }
function play(on) {
  if (on && frame() === P.nF - 1) setFrame(0);
  st.playing = on; dirty = true;
}
function step(dir, n = 1) {
  st.playing = false;
  const f = frame();
  if (dir > 0) {
    if (f === P.fF && st.flipP < 1) setFrame(f, 1);
    else { const g = Math.min(P.nF - 1, f + n); setFrame(g, g === P.fF ? 0 : undefined); if (f < P.fF && g > P.fF) setFrame(P.fF, 0); }
  } else {
    if (f === P.fF && st.flipP > 0) setFrame(f, 0);
    else { const g = Math.max(0, f - n); setFrame(g, g === P.fF ? 1 : undefined); if (f > P.fF && g < P.fF) setFrame(P.fF, 1); }
  }
}
$('play').addEventListener('click', () => play(!st.playing));
$('restart').addEventListener('click', () => { setFrame(0); play(true); });
$('back').addEventListener('click', () => step(-1));
$('fwd').addEventListener('click', () => step(1));
$('scrub').addEventListener('input', e => { st.playing = false; setFrame(+e.target.value); });
$('speed').addEventListener('change', e => { st.speed = +e.target.value; });
$('pflip').addEventListener('change', e => { st.pauseFlip = e.target.checked; });
$('nudge').addEventListener('change', e => {
  st.nudge = e.target.checked;
  const keep = { fc: st.fc, flipP: st.flipP };
  build(st.nudge ? undefined : 0);
  setFrame(keep.fc, keep.flipP);
});
document.addEventListener('keydown', e => {
  if (e.target.tagName === 'SELECT' || (e.target.type === 'range' && e.key.startsWith('Arrow'))) return;
  if (e.key === ' ') { e.preventDefault(); play(!st.playing); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); step(1, e.shiftKey ? 10 : 1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1, e.shiftKey ? 10 : 1); }
  else if (e.key === 'Home' || e.key === 'r') { e.preventDefault(); setFrame(0); }
});
document.addEventListener('keyup', e => { if (e.key === ' ') e.preventDefault(); });
const ro = new ResizeObserver(() => { trLayers = null; netGeom = null; dirty = true; requestAnimationFrame(layoutLens); });
ro.observe($('main'));
const q = new URLSearchParams(location.search);   // local review hook: ?f=frame&flip=0..1&nudge=0
build();
if (q.get('nudge') === '0') { st.nudge = false; $('nudge').checked = false; build(0); }
if (q.has('f')) setFrame(+q.get('f'), q.has('flip') ? +q.get('flip') : undefined);
else if (reduce) setFrame(P.nF - 1); else play(true);
requestAnimationFrame(tick);
if (document.fonts) document.fonts.ready.then(() => { trLayers = null; dirty = true; });
window.__hel = { st, get S() { return S; }, get P() { return P; }, setFrame, step, play, render };
})();
