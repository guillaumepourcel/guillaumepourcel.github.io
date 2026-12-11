/* HEL echo animation, the learning part on its own (tutorial/learning/; a copy of ../main/ui/app.js, changed here only):
   one time cursor drives the network, where the output is compared with its target and fed back through the gain eps,
   and one synapse card: its two phase planes, and between them pre x post, the trace and the contrastive trace against
   BPTT over [0, 2T]. Reads only the HELSim interface of SPEC.md. Also served by the website at echo/live/ (a copy). */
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
const fx = (v, d) => (Math.abs(v) < 0.5 * 10 ** -d ? 0 : v).toFixed(d);   // no "-0.000" in readouts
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
/* math-ish text on canvas: "_" starts a subscript run, "^" a superscript run (stacked over a subscript just before it,
   as for integral limits); single letters and Greek are italic */
function mtext(ctx, s, x, y, o = {}) {
  const size = o.size || 14, col = o.color || C.ink, wt = o.weight || 400, al = o.align || 'left';
  const toks = [];
  for (let i = 0; i < s.length;) {
    if (s[i] === '_' || s[i] === '^') { let j = i + 1; while (j < s.length && /[A-Za-z0-9]/.test(s[j])) j++; const t = s.slice(i + 1, j); toks.push({ t, [s[i] === '_' ? 'sub' : 'sup']: 1, it: /^[A-Za-z]$/.test(t) }); i = j; continue; }
    if (/[A-Za-zρεΔ]/.test(s[i])) { let j = i; while (j < s.length && /[A-Za-zρεΔ]/.test(s[j])) j++; const w = s.slice(i, j); toks.push({ t: w, it: w.length === 1 && w !== 'Δ' }); i = j; continue; }
    if (s[i] === '∫') { toks.push({ t: '∫', big: 1 }); i++; continue; }   // a larger sign, its limits set lower and higher
    let j = i; while (j < s.length && !/[A-Za-zρεΔ_^∫]/.test(s[j])) j++; toks.push({ t: s.slice(i, j) }); i = j;
  }
  toks.forEach((k, n) => { if ((k.sub || k.sup) && (toks[n - 1]?.big || toks[n - 2]?.big)) k.lim = 1; });
  const f = k => `${k.it ? 'italic ' : ''}${k.big ? 400 : wt} ${k.big ? Math.round(size * 1.45) : k.sub || k.sup ? Math.round(size * 0.72) : size}px ${/[∝∫]/.test(k.t) ? "'STIX Two Math', 'Cambria Math', 'Times New Roman', serif" : FONT}`;
  // x offset of each token; a superscript right after a subscript starts where the subscript started
  let w = 0, s0 = 0, s1 = 0, prevSub = false; const xs = [];
  for (const k of toks) {
    ctx.font = f(k); const tw = ctx.measureText(k.t).width;
    if (k.sup && prevSub) { xs.push(s0); w = Math.max(s1, s0 + tw) + (k.lim ? size * 0.12 : 0); }
    else { xs.push(w); if (k.sub) { s0 = w; s1 = w + tw; } w += tw; }
    prevSub = !!k.sub;
  }
  if (o.measure) return w;
  const cx = al === 'center' ? x - w / 2 : al === 'right' ? x - w : x;
  ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.textBaseline = o.base || 'middle';
  toks.forEach((k, n) => {
    ctx.font = f(k); const yy = y + (k.sub ? size * (k.lim ? 0.52 : 0.3) : k.sup ? -size * (k.lim ? 0.55 : 0.38) : 0);
    if (o.halo) { ctx.strokeStyle = o.halo; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.strokeText(k.t, cx + xs[n], yy); }
    ctx.fillText(k.t, cx + xs[n], yy);
  });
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
  const ns = (S.nudgeSign ?? 1) < 0 ? -1 : 1, ts = (S.traceSign ?? 1) < 0 ? -1 : 1, us = (S.updateSign ?? 1) < 0 ? -1 : 1;
  const ou = P.outs.length === 1 ? `<i>u</i><sub>${oo}</sub>` : '<i>u<sub>o</sub></i>';
  P.ns = ns;
  $('zoomTitle').innerHTML = `Synapse ${wij}: zoom, trace and gradient`;
  $('subNudge').textContent = ns > 0 ? 'nudged toward its target' : 'nudged away from its target';
  $('legNudge').innerHTML = `nudge: the output is compared with its target <i>y</i> and fed back as ${ns > 0 ? '−' : '+'}<i>ε</i>(<i>u</i> − <i>y</i>)`;
  $('capNet').innerHTML = `<i>x<sub>k</sub></i> drives input neuron <i>k</i>. In the echo the output ${ou} is compared with its target <i>y</i>, and the error is fed back to it alone as the weak force ${ns > 0 ? '−' : '+'}<i>ε</i>(${ou} − <i>y</i>)${epsOn !== null ? `, <i>ε</i> = ${+epsOn.toFixed(2)}` : ''}. The zoomed synapse ${wij} is hidden–hidden: the error reaches it only through <i>W</i>.`;
  P.dw = `${us < 0 ? '−' : ''}ΔW_${lab(pi)}${lab(pj)}`;
  $('capSyn').innerHTML = `Each neuron is an oscillator (<i>u</i>, <i>v</i>); the flip mirrors its phase plane, and the free echo runs back along the mirrored path. The synapse integrates pre × post into its trace, <i>a</i><sub>${lab(pi)}${lab(pj)}</sub>(<i>t</i>) = ∫<sub>0</sub><sup><i>t</i></sup> <i>s</i> <i>ρ</i>(<i>u</i><sub>${lab(pi)}</sub>) <i>ρ</i>(<i>u</i><sub>${lab(pj)}</sub>) d<i>t</i>′, with <i>s</i> = ${ts > 0 ? '+' : '−'}1 during inference and ${ts > 0 ? '−' : '+'}1 during the echo: the free echo (dotted) brings it back to 0, the nudged echo ends <span class="m">∝</span> ${us < 0 ? '−' : ''}Δ${wij}. The bottom row is the contrastive trace <i>a</i> − <i>a</i><sup>0</sup>, nudged minus free echo: it starts at 0 at the flip, follows step by step the BPTT gradient of the same last stretch of inference (scaled by ${us > 0 ? '−' : ''}<i>ε</i>), and at 2<i>T</i> it is the trace's end value, ${us > 0 ? '−' : ''}<i>ε</i> ∂<i>L</i>/∂${wij} to first order in <i>ε</i>.`;
  $('cNet').setAttribute('aria-label', `Network: input neurons ${P.inputs.map(lab).join(', ')} on the left, each driven by one input tape; hidden neurons ${P.hidden.map(lab).join(', ')} in the middle; output neuron ${oo} on the right, compared with its target and fed back through the gain epsilon.`);
  netGeom = null; synL = null; dirty = true; layoutLens();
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
  const pos = new Array(N), tapes = [], ttapes = [], loops = [];
  let hb;
  if (horiz) {          // tapes in a column on the left, target tape(s) on the right
    const y0 = 32, y1 = H - 22, cy = (y0 + y1) / 2, tw = clamp(W * 0.12, 92, 168);
    const th = clamp((y1 - y0 - (K - 1) * 24) / K, 26, 58), sp = K > 1 ? Math.min((y1 - y0 - th) / (K - 1), th + 36) : 0;
    spread(K, cy, sp).forEach((y, k) => { tapes.push({ x: pad, y: y - th / 2, w: tw, h: th }); pos[P.inputs[k]] = [pad + tw + 34 + r + bow * bowq(k, K), y]; });
    // between the output and its target tape: the feedback loop (compare with y, gain eps, back into the output)
    const lw = clamp(W * 0.085, 118, 168), xo = W - pad - tw - lw - r;
    spread(no, cy, sp).forEach((y, m) => {
      const T = { x: W - pad - tw, y: y - th / 2, w: tw, h: th }, x = xo - bow * bowq(m, no);
      ttapes.push(T); pos[P.outs[m]] = [x, y];
      const c = [x + r + 0.58 * (T.x - x - r), y], dy = r + 30;
      loops.push({ o: P.outs[m], horiz: true, c, R: 11, g: [(x + c[0]) / 2, y + dy], dy, T,
        boxes: [{ x: x + r + 2, y: y - 16, w: T.x - x - r - 2, h: 32 }, { x: x - 8, y: y + r + 2, w: c[0] + 20 - x, h: dy - r + 26 }] });
    });
    const xin = Math.max(...P.inputs.map(n => pos[n][0]));
    hb = { x0: xin + 3 * r, x1: xo - 3 * r, y0: y0 - 4, y1 };
  } else {              // tapes in a row on top, target tape(s) at the bottom
    const cx = W / 2, gap = 12, tw = Math.min(168, (W - 2 * pad - (K - 1) * gap) / K), th = clamp(H * 0.08, 32, 50), ty = 28;
    spread(K, cx, tw + gap).forEach((x, k) => { tapes.push({ x: x - tw / 2, y: ty, w: tw, h: th }); pos[P.inputs[k]] = [x, ty + th + 30 + r + bow * bowq(k, K)]; });
    const ow = Math.min(168, tw * 1.3), oy = H - pad - th - 22, lv = 78;
    spread(no, cx, ow + gap).forEach((x, m) => {
      const T = { x: x - ow / 2, y: oy, w: ow, h: th }, yn = oy - lv - r;
      ttapes.push(T); pos[P.outs[m]] = [x, yn];
      const c = [x, yn + r + 0.5 * lv], dx = r + 46;
      loops.push({ o: P.outs[m], horiz: false, c, R: 11, g: [x + dx, (yn + c[1]) / 2], dx, T,
        boxes: [{ x: x - 16, y: yn + r + 2, w: 32, h: oy - yn - r - 2 }, { x: x + r + 2, y: yn - 14, w: dx + 24, h: c[1] - yn + 26 }] });
    });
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
  const G = { horiz, r, pos, tapes, ttapes, loops, lens, W, H };
  G.ctrl = routeEdges(G);
  return G;
}
function routeEdges(G) {
  const N = P.N, { pos, r, lens } = G, nodeR = r + 9, capR = lens.h + 5, pa = pos[P.pi], pb = pos[P.pj], ctrl = {};
  const boxes = [...G.tapes, ...G.ttapes, ...G.loops.flatMap(l => l.boxes)];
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
    const nudging = echo && P.on;
    drawLoop(ctx, G, G.loops[m], f, echo);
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
    if (P.out.has(i)) { const o = { size: 13, color: C.muted, weight: 600, halo: '#FFFFFF' }; if (G.horiz) mtext(ctx, 'output', x, y - r - 20, { ...o, align: 'center' }); else mtext(ctx, 'output', x - r - 14, y, { ...o, align: 'right' }); }
  }
}

/* the nudge as a feedback loop: the output u is compared with its target y (read backward in the echo), and the error
   comes back to the output alone through the gain eps, as the force -nudgeSign eps (u - y). Off during inference. */
function drawLoop(ctx, G, L, f, echo) {
  const o = L.o, p = G.pos[o], r = G.r, on = echo && P.on, [cx, cy] = L.c, R = L.R, T = L.T;
  const mag = on ? Math.abs(P.nudgeAt(f, o)) / P.nMax : 0, col = on ? C.echo : C.zero, lw = on ? 1.6 + 3 * mag : 1.3;
  const y = P.yAt(f, o), u = U(f, o, 0), live = on && Number.isFinite(y);
  const lab0 = { size: 13, halo: '#FFFFFF' }, oL = lab(o);
  // u into the comparator, y from the tape into it
  if (L.horiz) {
    arrowTo(ctx, p[0] + r + 3, cy, cx, cy, R + 2, on ? C.ink : C.muted, 1.5);
    arrowTo(ctx, T.x - 3, cy, cx, cy, R + 2, on ? C.echo : C.muted, 1.5, on ? [] : [4, 3]);
    mtext(ctx, `u_${oL}`, (p[0] + r + cx - R) / 2, cy - 11, { ...lab0, color: C.ink, align: 'center' });
    mtext(ctx, 'y', (cx + R + T.x) / 2, cy - 11, { ...lab0, color: on ? C.echo : C.muted, align: 'center' });
    mtext(ctx, '+', cx - R - 7, cy + 11, { size: 13, color: C.ink, weight: 700, align: 'center' });
    mtext(ctx, '−', cx + R + 7, cy + 11, { size: 13, color: C.ink, weight: 700, align: 'center' });
  } else {
    arrowTo(ctx, p[0], p[1] + r + 3, cx, cy, R + 2, on ? C.ink : C.muted, 1.5);
    arrowTo(ctx, cx, T.y - 3, cx, cy, R + 2, on ? C.echo : C.muted, 1.5, on ? [] : [4, 3]);
    mtext(ctx, `u_${oL}`, cx - 9, (p[1] + r + cy - R) / 2, { ...lab0, color: C.ink, align: 'right' });
    mtext(ctx, 'y', cx - 9, (cy + R + T.y) / 2, { ...lab0, color: on ? C.echo : C.muted, align: 'right' });
    mtext(ctx, '+', cx + 9, cy - R - 7, { size: 13, color: C.ink, weight: 700 });
    mtext(ctx, '−', cx + 9, cy + R + 8, { size: 13, color: C.ink, weight: 700 });
  }
  // the return path: comparator -> gain -> back into the output
  ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.setLineDash(on ? [] : [5, 4]);
  ctx.beginPath();
  let tip;
  if (L.horiz) { ctx.moveTo(cx, cy + R); ctx.lineTo(cx, cy + L.dy); ctx.lineTo(p[0], cy + L.dy); ctx.lineTo(p[0], p[1] + r + 12); tip = [p[0], p[1] + r + 12, p[0], p[1] + r + 2]; }
  else { ctx.moveTo(cx + R, cy); ctx.lineTo(cx + L.dx, cy); ctx.lineTo(cx + L.dx, p[1]); ctx.lineTo(p[0] + r + 12, p[1]); tip = [p[0] + r + 12, p[1], p[0] + r + 2, p[1]]; }
  ctx.stroke(); ctx.setLineDash([]);
  arrowTo(ctx, tip[0], tip[1], tip[2], tip[3], 0, col, lw);
  // the comparator
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, 2 * Math.PI); ctx.fillStyle = on ? '#FFE8EF' : '#FFFFFF'; ctx.fill();
  ctx.strokeStyle = on ? C.echo : C.ink; ctx.lineWidth = 1.6; ctx.stroke();
  ctx.strokeStyle = on ? C.echo : C.ink; ctx.lineWidth = 1.6; ctx.beginPath(); ctx.moveTo(cx - 5, cy); ctx.lineTo(cx + 5, cy); ctx.moveTo(cx, cy - 5); ctx.lineTo(cx, cy + 5); ctx.stroke();
  // the gain
  const gs = `${P.ns > 0 ? '−' : '+'}ε`, gw = mtext(ctx, gs, 0, 0, { size: 14, weight: 700, measure: 1 }) + 16, [gx, gy] = L.g;
  ctx.beginPath(); ctx.roundRect(gx - gw / 2, gy - 12, gw, 24, 6); ctx.fillStyle = on ? C.echo : '#F6F4FB'; ctx.fill();
  ctx.strokeStyle = on ? C.echo : C.zero; ctx.lineWidth = 1.4; ctx.stroke();
  mtext(ctx, gs, gx, gy + 1, { size: 14, weight: 700, color: on ? '#FFFFFF' : C.ink, align: 'center' });
  // what flows: the error and the force, or why nothing does
  const force = live ? -P.ns * P.nudgeAt(f, o) : 0, err = live ? u - y : 0;
  const txt = live ? [`u − y = ${err.toFixed(2)}`, `force ${force.toFixed(2)}`] : !echo ? ['off during inference'] : P.on ? ['no target here'] : ['nudge off (ε = 0)'];
  const tcol = live ? C.echo : C.muted;
  if (L.horiz) {
    mtext(ctx, txt.join('   '), gx, gy + 24, { size: 12.5, color: tcol, weight: 600, align: 'center', halo: '#FFFFFF' });
  } else {
    txt.forEach((t, k) => mtext(ctx, t, gx + gw / 2 + 6, gy - 8 + 16 * k, { size: 12.5, color: tcol, weight: 600, halo: '#FFFFFF' }));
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

/* ---------- one synapse: the two phase planes, and between them the synapse over time ---------- */
/* Rows on one time axis [0, 2T]: pre x post, the synaptic trace a, and the contrastive trace a - a0 (nudged minus free
   echo) for this synapse alone, over the echo: 0 at T, a(2T) at 2T. It is set against BPTT in trace units,
   -updateSign eps x the BPTT gradient of the same last stretch of inference (sim.bpttRunSyn), and the exact end value
   -updateSign eps dL/dW_ij; a(2T) = -updateSign eps dL/dW_ij + O(eps^2) (sim.js). */
let zoomGeom = null, synL = null;
const narrowView = matchMedia('(max-width:1000px)');
function zoomLayout(W, H) {
  // side by side whenever the page is in its grid (laptop), or the card is wide enough; else planes on top
  const pad = 14, wide = W >= 900 || !narrowView.matches;
  let A, B, M, yS;
  if (wide) {
    const s = Math.min(H - 2 * pad - 24, W * 0.2), top = pad + 24 + Math.max(0, (H - 2 * pad - 24 - s) / 2);
    A = { x: pad + 4, y: top, s }; B = { x: W - pad - 4 - s, y: top, s };
    M = { x0: A.x + s + 34, x1: B.x - 26 };
    yS = pad + 44;
  } else {
    const s = Math.min((W - 3 * pad) / 2, 300);
    A = { x: pad, y: pad + 24, s }; B = { x: W - pad - s, y: pad + 24, s };
    M = { x0: pad, x1: W - pad };
    yS = A.y + s + 48;
  }
  return { wide, pad, A, B, M, yS, rTop: yS + 54, rBot: H - pad - 20, W, H };
}
/* height the synapse card's figure needs when the page stacks (narrow screens) */
function zoomNeed(W) {
  if (W >= 900) return 440;
  const s = Math.min((W - 42) / 2, 300);
  return Math.round(14 + 24 + s + 48 + 54 + 3 * 96 + 2 * 14 + 20 + 14);
}
function synRows() {
  const i = lab(P.pi), j = lab(P.pj), us = (S.updateSign ?? 1) < 0 ? -1 : 1;
  const kB = P.on && S.eps ? -us * S.eps : 0;
  return [
    { key: 'pp', lab: 'pre × post', sub: `ρ(u_${i}) ρ(u_${j})`, wt: 0.9, lw: 1.8, fill: 1,
      inf: f => S.pp[f], ech: f => S.pp[f], free: f => S.pp0[f] },
    { key: 'acc', lab: 'synaptic trace', sub: `a_${i}${j}(t)`, wt: 1.05, lw: 2.6,
      inf: f => S.acc[f], ech: f => S.acc[f], free: f => S.acc0[f] },
    // the contrastive trace, in trace units; BPTT scaled into the same units by k = -updateSign eps (none without the nudge)
    { key: 'hel', lab: 'contrastive trace', sub: 'a − a⁰ vs BPTT', wt: 1.05, lw: 2.6, echoOnly: 1,
      ech: f => S.acc[f] - S.acc0[f], bptt: f => kB ? kB * S.bpttRunSyn[f] : NaN,
      grad: kB ? kB * S.bpttRunSyn[P.nF - 1] : NaN, us },
  ];
}
function synGeom(W, H) {
  const g = zoomLayout(W, H), rows = synRows(), gap = 14, mc = document.createElement('canvas').getContext('2d');
  g.labW = Math.max(...rows.map(r => Math.max(mtext(mc, r.lab, 0, 0, { size: 14, weight: 600, measure: 1 }), mtext(mc, r.sub, 0, 0, { size: 12.5, measure: 1 })))) + 14;
  g.x0 = g.M.x0 + g.labW + 12; g.x1 = g.M.x1;
  const tw = rows.reduce((s, r) => s + r.wt, 0), avail = g.rBot - g.rTop - gap * (rows.length - 1);
  let y = g.rTop;
  for (const r of rows) {
    r.h = avail * r.wt / tw; r.y = y; y += r.h + gap;
    let lo = 0, hi = 0;
    const take = v => { if (Number.isFinite(v)) { lo = Math.min(lo, v); hi = Math.max(hi, v); } };
    for (let f = 0; f < P.nF; f++) {
      if (r.inf && f <= P.fF) take(r.inf(f));
      if (f >= P.fF) { take(r.ech(f)); if (r.free) take(r.free(f)); if (r.bptt) take(r.bptt(f)); }
    }
    if (r.grad !== undefined) take(r.grad);   // NaN is skipped
    const pd = (hi - lo) * 0.12 || 0.1; r.lo = lo - pd; r.hi = hi + pd;
    r.Y = v => r.y + r.h - (v - r.lo) / (r.hi - r.lo) * r.h;
  }
  g.rows = rows; g.yAxis = y - gap;
  g.X = f => g.x0 + (g.x1 - g.x0) * S.t[f] / S.t[P.nF - 1];
  return g;
}
function buildSyn(W, H, d) {
  const g = synGeom(W, H), bg = layer(W, H, d), dt = layer(W, H, d), fF = P.fF, nF = P.nF, xT = g.X(fF);
  let c = bg.ctx;
  for (const r of g.rows) {
    c.fillStyle = '#FBFAFE'; c.fillRect(g.x0, r.y, g.x1 - g.x0, r.h);
    c.strokeStyle = C.zero; c.lineWidth = 1; c.setLineDash([5, 4]); c.beginPath(); c.moveTo(g.x0, r.Y(0)); c.lineTo(g.x1, r.Y(0)); c.stroke(); c.setLineDash([]);
    mtext(c, '0', g.x0 - 6, r.Y(0), { size: 12.5, color: C.muted, align: 'right' });
    mtext(c, r.lab, g.M.x0, r.y + r.h / 2 - 17, { size: 14, weight: 600 });
    mtext(c, r.sub, g.M.x0, r.y + r.h / 2, { size: 12.5, color: C.muted });
  }
  // the contrastive trace: BPTT's exact end value as a line over the echo, and a key in the empty inference half
  const rh = g.rows[2], key = { size: 12.5, color: C.ink }, pe = rh.us > 0 ? '−' : '', wl = `∂L/∂W_${lab(P.pi)}${lab(P.pj)}`;
  { if (Number.isFinite(rh.grad)) {
      const y = rh.Y(rh.grad), up = y > rh.y + rh.h / 2;
      c.strokeStyle = C.ink; c.globalAlpha = 0.55; c.lineWidth = 1.3; c.setLineDash([9, 5]); c.beginPath(); c.moveTo(xT, y); c.lineTo(g.x1, y); c.stroke(); c.setLineDash([]); c.globalAlpha = 1;
      const eo = { size: 12.5, color: C.ink, weight: 600, halo: '#FBFAFE' }, el = `exact ${pe}ε ${wl} = ${rh.grad.toFixed(3)}`;
      mtext(c, mtext(c, el, 0, 0, { ...eo, measure: 1 }) <= g.x1 - xT - 14 ? el : `exact ${rh.grad.toFixed(3)}`, xT + 8, y + (up ? -10 : 11), eo);
    }
    const kx = g.x0 + 12, ky = rh.y + 13, room = xT - g.x0 - 24;
    const seg = (y2, col, lw, dash) => { c.strokeStyle = col; c.lineWidth = lw; c.lineCap = 'round'; c.setLineDash(dash); c.beginPath(); c.moveTo(kx, y2); c.lineTo(kx + 22, y2); c.stroke(); c.setLineDash([]); };
    const fitT = (...ts) => ts.find(t => mtext(c, t, 0, 0, { ...key, weight: 600, measure: 1 }) + 30 <= room) || ts[ts.length - 1];
    const k1 = P.on ? ['contrastive trace a − a⁰: nudged minus free echo', 'contrastive trace a − a⁰', 'a − a⁰'] : ['a − a⁰ = 0: without the nudge the two echoes coincide', 'a − a⁰ = 0 (nudge off)', 'a − a⁰ = 0'];
    const k2 = [`BPTT, same last stretch of inference: ${pe}ε ∂L/∂W so far`, `BPTT so far, ${pe}ε ∂L/∂W`, 'BPTT so far'];
    const k3 = [`full BPTT: ${pe}ε ${wl}`, `exact ${pe}ε ${wl}`, 'exact'];
    if (room > 100) {
      const rowsK = P.on ? [k1, k2, k3] : [k1];
      const kw = Math.min(room, 30 + Math.max(...rowsK.map(o => mtext(c, fitT(...o), 0, 0, { ...key, weight: 600, measure: 1 }))) + 10);
      c.fillStyle = '#FFFFFF'; c.strokeStyle = C.line; c.lineWidth = 1; c.beginPath(); c.roundRect(kx - 8, ky - 10, kw + 8, 20 + 17 * (rowsK.length - 1), 6); c.fill(); c.stroke();
      seg(ky, P.on ? C.echo : C.zero, 2.6, []); mtext(c, fitT(...k1), kx + 30, ky, { ...key, color: P.on ? C.echo : C.muted, weight: 600 });
      if (P.on) {
        seg(ky + 17, C.ink, 2, [0.1, 4.4]); mtext(c, fitT(...k2), kx + 30, ky + 17, key);
        seg(ky + 34, C.ink, 1.3, [9, 5]); mtext(c, fitT(...k3), kx + 30, ky + 34, key);
      }
    }
  }
  c.strokeStyle = C.ink; c.lineWidth = 1.4; c.beginPath(); c.moveTo(xT, g.rows[0].y - 6); c.lineTo(xT, g.yAxis + 2); c.stroke();
  const ty = g.yAxis + 13;
  mtext(c, '0', g.x0, ty, { size: 13, align: 'center' });
  mtext(c, 'T', xT, ty, { size: 13, align: 'center' });
  mtext(c, '2T', g.x1, ty, { size: 13, align: 'right' });
  mtext(c, 'inference', (g.x0 + xT) / 2, ty, { size: 13, weight: 600, color: C.muted, align: 'center' });
  mtext(c, 'echo', (xT + g.x1) / 2, ty, { size: 13, weight: 700, color: C.echo, align: 'center' });
  c = dt.ctx; c.lineJoin = 'round'; c.lineCap = 'round';
  const series = (r, get, a, b) => { const o = []; for (let f = a; f <= b; f++) { const v = get(f); if (Number.isFinite(v)) o.push([g.X(f), r.Y(v)]); } return o; };
  for (const r of g.rows) {
    if (r.echoOnly) {
      if (P.on) { c.strokeStyle = C.ink; c.lineWidth = 2; c.setLineDash([0.1, 4.4]); polyline(c, series(r, r.bptt, fF, nF - 1)); c.setLineDash([]); }
      c.strokeStyle = P.on ? C.echo : C.zero; c.lineWidth = r.lw; polyline(c, series(r, r.ech, fF, nF - 1));
      continue;
    }
    const inf = series(r, r.inf, 0, fF), eN = series(r, r.ech, fF, nF - 1), e0 = series(r, r.free, fF, nF - 1);
    if (r.fill) {
      const area = (pts, col, a) => { c.fillStyle = col; c.globalAlpha = a; c.beginPath(); c.moveTo(pts[0][0], r.Y(0)); pts.forEach(p => c.lineTo(p[0], p[1])); c.lineTo(pts[pts.length - 1][0], r.Y(0)); c.fill(); c.globalAlpha = 1; };
      area(inf, C.infer, 0.6); area(P.on ? eN : e0, P.on ? C.echo : C.infer, P.on ? 0.22 : 0.35);
    }
    c.strokeStyle = C.ink; c.lineWidth = r.lw; polyline(c, inf);
    c.setLineDash([0.1, r.lw * 2]); c.lineWidth = r.lw * 0.9; polyline(c, e0); c.setLineDash([]);
    if (P.on) { c.strokeStyle = C.echo; c.lineWidth = r.lw; polyline(c, eN); }
  }
  return { g, bg, dt, W, H };
}
function drawZoom() {
  const fig = $('zoomFig');
  if (narrowView.matches) {   // stacked page: the figure takes the height its layout needs
    const need = zoomNeed(fig.clientWidth) + 'px';
    if (fig.style.height !== need) fig.style.height = need;
  } else if (fig.style.height) fig.style.height = '';
  const { ctx, W, H, d } = fit($('cZoom'));
  if (!synL || synL.W !== W || synL.H !== H) synL = buildSyn(W, H, d);
  const { g } = synL, { A, B } = g;
  ctx.clearRect(0, 0, W, H);
  // the lens connector ends just above the W label of the synapse glyph
  const xm = (g.wide ? A.x + A.s + B.x : g.M.x0 + g.M.x1) / 2, wx = xm, wy = g.yS - 42;
  if (!zoomGeom || zoomGeom.wx !== wx || zoomGeom.wy !== wy) { zoomGeom = { A, wx, wy }; layoutLens(); }
  drawPlane(ctx, A, P.zl); drawPlane(ctx, B, P.zr);
  drawGlyph(ctx, g, xm);
  drawRows(ctx, g);
}
function drawPlane(ctx, bx, n) {
  const f = frame(), fF = P.fF, echo = f > fF, s = bx.s, cy = bx.y + s / 2;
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
function dot(ctx, x, y, col, filled, r = 6) {
  ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI);
  if (filled) { ctx.fillStyle = col; ctx.fill(); ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke(); }
  else { ctx.fillStyle = '#fff'; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash([2, 2.5]); ctx.stroke(); ctx.setLineDash([]); }
}
/* the synapse glyph joining the two planes, its weight, and the rule of the moment */
function drawGlyph(ctx, g, xm) {
  const f = frame(), fF = P.fF, echo = f > fF, { A, B } = g, yS = g.yS;
  ctx.strokeStyle = C.accent; ctx.lineWidth = 2.5;
  const x0 = g.wide ? A.x + A.s + 2 : g.M.x0 + 30, x1 = g.wide ? B.x - 2 : g.M.x1 - 30;
  ctx.beginPath(); ctx.moveTo(x0, yS); ctx.lineTo(xm - 14, yS); ctx.moveTo(xm + 14, yS); ctx.lineTo(x1, yS); ctx.stroke();
  ctx.fillStyle = 'rgba(152,84,241,.15)';
  ctx.beginPath(); ctx.arc(xm - 12, yS, 11, -Math.PI / 2, Math.PI / 2); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.beginPath(); ctx.arc(xm + 20, yS, 11, Math.PI / 2, 3 * Math.PI / 2); ctx.stroke();
  mtext(ctx, `W_${lab(P.pi)}${lab(P.pj)} = ${S.W[P.pi * P.N + P.pj].toFixed(2)}`, xm, yS - 24, { size: 15, weight: 700, color: C.accent, align: 'center', halo: '#FFFFFF' });
  // the trace's sign per phase: traceSign during inference, the opposite during the echo (sim.traceSign, +1 by default)
  const ts = (S.traceSign ?? 1) < 0 ? -1 : 1, atFlip = f === fF && st.flipP > 0;
  const sign = (echo || (atFlip && st.flipP >= 0.5) ? -ts : ts) < 0 ? '−' : '+';
  // the trace integrates s pre x post, s = traceSign during inference and -traceSign during the echo
  const i = lab(P.pi), j = lab(P.pj), fo = { size: 15, weight: 600 }, y = yS + 32;
  const formula = `a_${i}${j}(t) = ∫_0^t s ρ(u_${i}) ρ(u_${j}) dt′`, fw = mtext(ctx, formula, 0, 0, { ...fo, measure: 1 });
  const o = { size: 14, color: echo ? C.echo : atFlip ? C.accent : C.ink, weight: 600 };
  const tails = f === fF ? ['at T, s flips sign with the momenta', 's flips at T', ''] : [`s = ${sign}1 ${echo ? 'during the echo' : 'during inference'}`, `s = ${sign}1`, ''];
  const room = g.M.x1 - g.M.x0, tail = tails.find(t => fw + 22 + 32 + mtext(ctx, t, 0, 0, { ...o, measure: 1 }) <= room) ?? '';
  const tw = tail ? 22 + 32 + mtext(ctx, tail, 0, 0, { ...o, measure: 1 }) : 0, lx = xm - (fw + tw) / 2;
  mtext(ctx, formula, lx, y, fo);
  if (tail) {
    const cx = lx + fw + 22 + 12;
    ctx.fillStyle = o.color; ctx.beginPath(); ctx.arc(cx, y, 12, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = `700 19px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(sign, cx, y + 1);
    mtext(ctx, tail, cx + 20, y, o);
  }
}
function drawRows(ctx, g) {
  const { bg, dt } = synL, W = g.W, H = g.H, f = frame(), fF = P.fF, nF = P.nF, echo = f > fF, end = f === nF - 1;
  ctx.drawImage(bg.c, 0, 0, W, H);
  const xp = g.X(f);
  ctx.save(); ctx.beginPath(); ctx.rect(0, 0, (f === fF && st.flipP < 1) ? xp - 1 : xp + 1, H); ctx.clip();
  ctx.drawImage(dt.c, 0, 0, W, H); ctx.restore();
  // the cursor; in inference it stops above the HEL vs BPTT row, which starts at T (its key sits in that half)
  const yc = f < fF ? g.rows[1].y + g.rows[1].h + 2 : g.yAxis + 2;
  ctx.strokeStyle = C.accent; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(xp, g.rows[0].y - 6); ctx.lineTo(xp, yc); ctx.stroke();
  const col = echo && P.on ? C.echo : C.ink, vy = r => r.y + r.h / 2 + 17, vo = { size: 13, weight: 700 };
  for (const r of g.rows) {
    if (r.echoOnly) {
      if (!echo) continue;
      const h = r.ech(f), b = r.bptt(f);
      if (Number.isFinite(b)) { ctx.beginPath(); ctx.arc(xp, r.Y(b), 5.5, 0, 2 * Math.PI); ctx.strokeStyle = C.ink; ctx.lineWidth = 1.8; ctx.stroke(); }
      ctx.beginPath(); ctx.arc(xp, r.Y(h), end ? 6 : 4, 0, 2 * Math.PI); ctx.fillStyle = P.on ? C.echo : C.zero; ctx.fill();
      if (P.on) {
        mtext(ctx, `BPTT ${Number.isFinite(b) ? fx(b, 3) : '–'}`, g.M.x0, vy(r), { ...vo, color: C.ink, weight: 600 });
        mtext(ctx, `a − a⁰ ${fx(h, 3)}`, g.M.x0, vy(r) + 16, { ...vo, color: C.echo });
      } else mtext(ctx, 'nudge off: 0', g.M.x0, vy(r), { size: 12.5, color: C.muted, weight: 600 });
      continue;
    }
    if (echo) {
      const v0 = r.free(f);
      dot(ctx, xp, r.Y(v0), C.ink, false, 4);
      if (P.on) { ctx.beginPath(); ctx.arc(xp, r.Y(r.ech(f)), end && r.key === 'acc' ? 6 : 4, 0, 2 * Math.PI); ctx.fillStyle = C.echo; ctx.fill(); }
    } else {
      ctx.beginPath(); ctx.arc(xp, r.Y(r.inf(f)), 4, 0, 2 * Math.PI); ctx.fillStyle = C.ink; ctx.fill();
    }
    const v = echo ? (P.on ? r.ech(f) : r.free(f)) : r.inf(f);
    const vw = mtext(ctx, fx(v, r.key === 'acc' ? 3 : 2), g.M.x0, vy(r), { ...vo, color: col });
    if (r.key === 'acc' && end)   // the trace's end value is the weight update
      mtext(ctx, P.on ? `∝ ${P.dw}` : 'back to 0', g.M.x0 + vw + 8, vy(r), { size: 13, weight: 700, color: P.on ? C.echo : C.ink });
  }
}

/* ---------- loop and controls ---------- */
function render() {
  drawNet(); drawZoom();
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
const ro = new ResizeObserver(() => { synL = null; netGeom = null; dirty = true; requestAnimationFrame(layoutLens); });
ro.observe($('main'));
const q = new URLSearchParams(location.search);   // local review hook: ?f=frame&flip=0..1&nudge=0
build();
if (q.get('nudge') === '0') { st.nudge = false; $('nudge').checked = false; build(0); }
if (q.has('f')) setFrame(+q.get('f'), q.has('flip') ? +q.get('flip') : undefined);
else if (reduce) setFrame(P.nF - 1); else play(true);
requestAnimationFrame(tick);
if (document.fonts) document.fonts.ready.then(() => { synL = null; dirty = true; });
window.__hel = { st, get S() { return S; }, get P() { return P; }, setFrame, step, play, render };
})();
