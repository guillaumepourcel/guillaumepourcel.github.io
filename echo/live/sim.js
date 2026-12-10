/* sim.js: simulation core of the HEL echo animation (no DOM, no drawing).
 *
 * The paper's dense Hopfield-like Hamiltonian network with input:
 *   H(u, v, t) = 1/2 sum_i v_i^2 + 1/2 sum_ij W_ij rho(u_i) rho(u_j) + sum_i b_i rho(u_i)
 *                + sum_ik B_ik rho(u_i) x_k(t),            rho = tanh, W = W^T dense
 *   du/dt = v,   dv/dt = -rho'(u) (W rho(u) + b + B x(t))
 * Leapfrog (kick, drift, kick), input at the step midpoint: symplectic and time-reversible.
 * Roles: each input channel x_k drives one input neuron (B_ik != 0 only for i = inputs[k]);
 * only the output neuron(s) are nudged; the rest are hidden, and the zoomed pair is two hidden
 * neurons, so the error reaches it only through the dense W.
 * Inference on [0, T]; at T the momenta flip, v -> -v; the echo runs on [T, 2T] with the
 * input replayed backward, x(2T - t). The nudged echo adds the force -nudgeSign eps (u_o - y_o)
 * on the output neuron(s) o: toward the target y at the reversed time when nudgeSign = +1.
 * One trace per synapse: traceSign * rho(u_i) rho(u_j) during inference, the opposite during the
 * echo. The end value a_ij = -nudgeSign traceSign eps dL/dW_ij + O(eps^2), so gradient descent
 * is Delta W_ij = (eta / eps) updateSign a_ij with updateSign = nudgeSign traceSign (PHYSICS.md).
 * Defaults (+1, +1): nudge toward the target, + during inference, end value proportional to +Delta W.
 *
 * Contract: SPEC.md. Classic script: defines the global HELSim (works from file://).
 */
(function (root) {
  'use strict';

  var DEFAULTS = {
    seed: 303,          // network, inputs, initial state and target all come from the seed
    eps: 0.3,           // nudge strength shown by default
    N: 8,               // neurons (dense: every pair is coupled)
    K: 3,               // input channels
    T: 10,              // length of each phase
    dt: 0.0025,         // leapfrog step
    stride: 5,          // integration steps per stored frame (801 frames per phase)
    inputs: null,       // input neuron of each channel (left side); null = [0, ..., K-1]
    outputs: null,      // nudged neuron(s) (right side); null = [N-1]
    pair: null,         // zoomed synapse, two hidden neurons [slow, fast]; null = [K, K+1]
    nudgeSign: 1,       // +1: nudge toward the target; -1: away from it (the paper's Eq. echo_general)
    traceSign: 1,       // +1: + pre x post during inference, - during the echo; -1: the paper's s(t)
    fSlow: 0.3,         // natural frequency of pair[0]
    fFast: 0.9,         // natural frequency of pair[1]
    fOut: 0.33,         // natural frequency of the output neuron(s)
    fIn: [1.2, 1.5],    // input neurons: stiffer than every other neuron, so they follow their slow channel
    fMin: 0.25, fMax: 1.1,   // natural frequencies of the other hidden neurons (log-uniform)
    coupling: 0.4,      // spectral radius of the normalised off-diagonal part of W (< 1)
    link: 0.25,         // normalised coupling output <-> pair[0]: the error's path to the zoom (0: off)
    drive: 0.35,        // input strength: B_{inputs[k], k} = -drive W_ii, so rho(u) follows +drive x_k
    bias: 0.05,         // b_i ~ U(-bias, bias) * W_ii
    amp: [0.3, 0.5],    // initial oscillation amplitude of hidden and output neurons (in u)
    ampIn: [0.02, 0.06],     // initial oscillation of input neurons around their channel (their motion is the input's)
    inFreq: [0.03, 0.15],    // input frequency band, below every neuron's own frequency (no resonance)
    target: { lift: 0.6, wobble: 0.35, freq: 0.12 },
  };

  // ---------------------------------------------------------------- random numbers
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function makeRng(seed) {
    var next = mulberry32(seed >>> 0);
    return {
      uniform: function (a, b) { return a + (b - a) * next(); },
      normal: function () {
        var u1 = 1 - next(), u2 = next();
        return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      },
    };
  }

  function resolve(opts) {
    var o = {}, k;
    for (k in DEFAULTS) o[k] = DEFAULTS[k];
    if (opts) for (k in opts) if (opts[k] !== undefined && opts[k] !== null) o[k] = opts[k];
    o.target = Object.assign({}, DEFAULTS.target, (opts && opts.target) || {});
    var N = o.N, K = o.K, i;
    function ints(list) { return Array.from(list, function (x) { return x | 0; }); }
    o.inputs = ints(o.inputs || Array.from({ length: K }, function (_, k) { return k; }));
    o.outputs = ints(o.outputs || [N - 1]);
    o.pair = ints(o.pair || [K, K + 1]);
    var role = new Array(N).fill('hidden');
    function claim(list, name) {
      list.forEach(function (n) {
        if (n < 0 || n >= N || role[n] !== 'hidden') throw new Error('HELSim: neuron ' + n + ' cannot be ' + name);
        role[n] = name;
      });
    }
    if (o.inputs.length !== K) throw new Error('HELSim: inputs must list one neuron per channel');
    claim(o.inputs, 'input'); claim(o.outputs, 'output');
    if (o.pair.length !== 2 || o.pair[0] === o.pair[1] || role[o.pair[0]] !== 'hidden' || role[o.pair[1]] !== 'hidden')
      throw new Error('HELSim: pair must be two different hidden neurons');
    o.hidden = [];
    for (i = 0; i < N; i++) if (role[i] === 'hidden') o.hidden.push(i);
    o.role = role;
    o.nudgeSign = o.nudgeSign < 0 ? -1 : 1;
    o.traceSign = o.traceSign < 0 ? -1 : 1;
    // whole number of frames per phase: adjust dt so that T / dt is a multiple of stride
    var nSteps = Math.round(o.T / o.dt);
    nSteps = Math.max(o.stride, Math.ceil(nSteps / o.stride) * o.stride);
    o.nSteps = nSteps;
    o.dt = o.T / nSteps;
    return o;
  }

  // ---------------------------------------------------------------- the network
  // Everything here depends on the seed and the shape options only, never on eps or dt,
  // so toggling the nudge or refining the step keeps the same network.
  function buildNetwork(o) {
    var N = o.N, K = o.K, r = makeRng(o.seed), i, j, c, m;
    var freq = new Float64Array(N);
    for (i = 0; i < N; i++) {
      var lo = o.role[i] === 'input' ? o.fIn[0] : o.fMin, hi = o.role[i] === 'input' ? o.fIn[1] : o.fMax;
      freq[i] = Math.exp(r.uniform(Math.log(lo), Math.log(hi)));
    }
    o.outputs.forEach(function (n) { freq[n] = o.fOut; });
    freq[o.pair[0]] = o.fSlow;
    freq[o.pair[1]] = o.fFast;
    var kk = new Float64Array(N);
    for (i = 0; i < N; i++) kk[i] = Math.pow(2 * Math.PI * freq[i], 2);

    // W = S (I + C) S with S = diag(sqrt(W_ii)): C dense symmetric with zero diagonal, scaled to
    // spectral radius `coupling` < 1, so W is positive definite with every eigenvalue of
    // S^-1 W S^-1 in [1 - coupling, 1 + coupling]: oscillations around the origin stay stable.
    var C = new Float64Array(N * N);
    for (i = 0; i < N; i++) for (j = i + 1; j < N; j++) { C[i * N + j] = C[j * N + i] = r.normal(); }
    var ev = jacobiEig(C, N), rad = Math.max(Math.abs(ev[0]), Math.abs(ev[N - 1]));
    for (i = 0; i < N * N; i++) C[i] *= o.coupling / rad;
    // the error's path: the output's coupling to the slow neuron of the zoomed pair is set to
    // +-link (sign kept from the draw). Spectral radius of C stays < coupling + 2 link < 1.
    if (o.link) o.outputs.forEach(function (n) {
      var p0 = o.pair[0], sg = C[n * N + p0] < 0 ? -1 : 1;
      C[n * N + p0] = C[p0 * N + n] = sg * o.link;
    });
    var W = new Float64Array(N * N);
    for (i = 0; i < N; i++) for (j = 0; j < N; j++)
      W[i * N + j] = i === j ? kk[i] : C[i * N + j] * Math.sqrt(kk[i] * kk[j]);
    // localized inputs: channel k drives only neuron inputs[k]. The sign makes the neuron follow
    // its channel: alone, its equilibrium is rho(u) = drive * x_k.
    var B = new Float64Array(N * K);
    for (c = 0; c < K; c++) B[o.inputs[c] * K + c] = -o.drive * kk[o.inputs[c]];
    var b = new Float64Array(N);
    for (i = 0; i < N; i++) b[i] = r.uniform(-o.bias, o.bias) * kk[i];

    // band-limited inputs: 7 sinusoids per channel, low frequencies weighted up
    var M = 7, inF = new Float64Array(K * M), inA = new Float64Array(K * M), inP = new Float64Array(K * M);
    for (c = 0; c < K; c++) for (m = 0; m < M; m++) {
      var f = Math.exp(r.uniform(Math.log(o.inFreq[0]), Math.log(o.inFreq[1])));
      inF[c * M + m] = f;
      inA[c * M + m] = r.uniform(0.3, 1.0) / Math.pow(f / o.inFreq[0], 0.25);
      inP[c * M + m] = r.uniform(0, 2 * Math.PI);
    }
    // normalise each channel to max |x_k| = 1 on a fixed grid (independent of dt)
    var inS = new Float64Array(K);
    for (c = 0; c < K; c++) {
      var mx = 0;
      for (var g = 0; g <= 2000; g++) {
        var tg = o.T * g / 2000, val = 0;
        for (m = 0; m < M; m++) val += inA[c * M + m] * Math.sin(2 * Math.PI * inF[c * M + m] * tg + inP[c * M + m]);
        if (Math.abs(val) > mx) mx = Math.abs(val);
      }
      inS[c] = 1 / mx;
    }

    var u0 = new Float64Array(N), v0 = new Float64Array(N);
    // input neurons start on their channel's equilibrium, rho(u) = drive * x_k(0), so they follow it
    // from the first frame instead of ringing around it
    var centre = new Float64Array(N);
    for (c = 0; c < K; c++) {
      var x0 = 0;
      for (m = 0; m < M; m++) x0 += inA[c * M + m] * Math.sin(inP[c * M + m]);
      centre[o.inputs[c]] = atanh(Math.max(-0.95, Math.min(0.95, o.drive * x0 * inS[c])));
    }
    for (i = 0; i < N; i++) {
      var am = o.role[i] === 'input' ? o.ampIn : o.amp;
      var A = r.uniform(am[0], am[1]), ph = r.uniform(0, 2 * Math.PI);
      u0[i] = centre[i] + A * Math.cos(ph);
      v0[i] = -A * 2 * Math.PI * freq[i] * Math.sin(ph);
    }
    var tgtPhase = new Float64Array(o.outputs.length);
    for (i = 0; i < o.outputs.length; i++) tgtPhase[i] = r.uniform(0, 2 * Math.PI);

    return { N: N, K: K, W: W, B: B, b: b, freq: freq, u0: u0, v0: v0, tgtPhase: tgtPhase,
             input: { M: M, f: inF, a: inA, p: inP, s: inS } };
  }

  function atanh(x) { return 0.5 * Math.log((1 + x) / (1 - x)); }

  // x(t) and dx/dt(t) of the analytic inputs
  function inputAt(net, t, out, deriv) {
    var K = net.K, I = net.input, M = I.M;
    for (var c = 0; c < K; c++) {
      var val = 0;
      for (var m = 0; m < M; m++) {
        var w = 2 * Math.PI * I.f[c * M + m], arg = w * t + I.p[c * M + m];
        val += deriv ? I.a[c * M + m] * w * Math.cos(arg) : I.a[c * M + m] * Math.sin(arg);
      }
      out[c] = val * I.s[c];
    }
    return out;
  }

  // ---------------------------------------------------------------- integration
  // One phase of n leapfrog steps from (u0, v0). The drive b + B x_mid of step s is read from
  // D (n rows of N); rev = true reads the rows backward (the echo replays the input in reverse).
  // nudge: null, or {eps, outputs, Y (target rows on the inference grid, n+1 rows of #outputs)};
  // the kick at echo grid point p pulls u_o toward Y at inference grid point n - p.
  // Returns the state at every grid point: U, V of (n+1) rows of N.
  function integrate(W, N, n, dt, D, rev, u0, v0, nudge) {
    var U = new Float64Array((n + 1) * N), V = new Float64Array((n + 1) * N);
    var u = new Float64Array(u0), v = new Float64Array(v0), rr = new Float64Array(N), F = new Float64Array(N);
    var i, j, s, h = 0.5 * dt, no = nudge ? nudge.outputs.length : 0;
    U.set(u, 0); V.set(v, 0);
    for (s = 0; s < n; s++) {
      var row = (rev ? n - 1 - s : s) * N;
      for (var kick = 0; kick < 2; kick++) {
        for (i = 0; i < N; i++) rr[i] = Math.tanh(u[i]);
        for (i = 0; i < N; i++) {
          var acc = D[row + i], wi = i * N;
          for (j = 0; j < N; j++) acc += W[wi + j] * rr[j];
          F[i] = -(1 - rr[i] * rr[i]) * acc;
        }
        if (no) {
          var p = kick === 0 ? s : s + 1, q = (n - p) * no;
          for (var k = 0; k < no; k++) {
            var o = nudge.outputs[k];
            F[o] -= nudge.sign * nudge.eps * (u[o] - nudge.Y[q + k]);
          }
        }
        for (i = 0; i < N; i++) v[i] += h * F[i];
        if (kick === 0) for (i = 0; i < N; i++) u[i] += dt * v[i];
      }
      U.set(u, (s + 1) * N); V.set(v, (s + 1) * N);
    }
    return { U: U, V: V };
  }

  // trapezoid sum over grid points of rho(u_i) rho(u_j), for every (i, j)
  function hebbSums(U, N, n, dt) {
    var S = new Float64Array(N * N), rr = new Float64Array(N);
    for (var m = 0; m <= n; m++) {
      var w = (m === 0 || m === n) ? 0.5 * dt : dt;
      for (var i = 0; i < N; i++) rr[i] = Math.tanh(U[m * N + i]);
      for (i = 0; i < N; i++) {
        var wi = w * rr[i];
        for (var j = 0; j < N; j++) S[i * N + j] += wi * rr[j];
      }
    }
    return S;
  }

  // Hamiltonian at one grid point; x: input row at that time
  function energy(net, U, V, off, x) {
    var N = net.N, K = net.K, W = net.W, B = net.B, b = net.b, H = 0, i, j;
    var rr = new Array(N);
    for (i = 0; i < N; i++) { rr[i] = Math.tanh(U[off + i]); H += 0.5 * V[off + i] * V[off + i]; }
    for (i = 0; i < N; i++) {
      var a = 0.5 * W[i * N + i] * rr[i] + b[i];
      for (j = i + 1; j < N; j++) a += W[i * N + j] * rr[j];
      for (var c = 0; c < K; c++) a += B[i * K + c] * x[c];
      H += a * rr[i];
    }
    return H;
  }

  // ---------------------------------------------------------------- one episode
  function runEpisode(o, net, eps, wantFree) {
    var N = net.N, K = net.K, n = o.nSteps, dt = o.dt, i, c, m;
    // input on the grid, and the drive b + B x at step midpoints
    var X = new Float64Array((n + 1) * K), tmp = new Float64Array(K);
    for (m = 0; m <= n; m++) X.set(inputAt(net, m * dt, tmp, false), m * K);
    var D = new Float64Array(n * N);
    for (m = 0; m < n; m++) for (i = 0; i < N; i++) {
      var d = net.b[i];
      for (c = 0; c < K; c++) d += net.B[i * K + c] * 0.5 * (X[m * K + c] + X[(m + 1) * K + c]);
      D[m * N + i] = d;
    }
    var inf = integrate(net.W, N, n, dt, D, false, net.u0, net.v0, null);

    // targets y_o(t) on the inference grid: a slow curve offset from the output's own mean
    var outs = o.outputs, no = outs.length, Y = new Float64Array((n + 1) * no), tg = o.target;
    for (var k = 0; k < no; k++) {
      var oi = outs[k], mean = 0, sq = 0;
      for (m = 0; m <= n; m++) mean += inf.U[m * N + oi];
      mean /= n + 1;
      for (m = 0; m <= n; m++) sq += Math.pow(inf.U[m * N + oi] - mean, 2);
      var sd = Math.sqrt(sq / (n + 1));
      for (m = 0; m <= n; m++)
        Y[m * no + k] = mean + tg.lift * sd + tg.wobble * sd * Math.sin(2 * Math.PI * tg.freq * m * dt + net.tgtPhase[k]);
    }

    var uT = inf.U.subarray(n * N, (n + 1) * N), vT = new Float64Array(N);
    for (i = 0; i < N; i++) vT[i] = -inf.V[n * N + i];
    var echo = integrate(net.W, N, n, dt, D, true, uT, vT, eps ? { eps: eps, sign: o.nudgeSign, outputs: outs, Y: Y } : null);
    var free = wantFree ? (eps ? integrate(net.W, N, n, dt, D, true, uT, vT, null) : echo) : null;
    return { X: X, D: D, Y: Y, inf: inf, echo: echo, free: free };
  }

  // discrete loss L = sum_m w_m 1/2 sum_o (u_o - y_o)^2 over the inference grid (trapezoid weights)
  function lossOf(o, U, Y, N) {
    var n = o.nSteps, no = o.outputs.length, L = 0;
    for (var m = 0; m <= n; m++) {
      var w = (m === 0 || m === n) ? 0.5 * o.dt : o.dt;
      for (var k = 0; k < no; k++) { var e = U[m * N + o.outputs[k]] - Y[m * no + k]; L += 0.5 * w * e * e; }
    }
    return L;
  }

  // ---------------------------------------------------------------- BPTT: discrete adjoint
  // Exact reverse-mode gradient of the trapezoid loss through the inference leapfrog. Returns NU,
  // (n+1) rows of N: nu_m = dL/dv_m, the sensitivity to the momentum stored at grid point m.
  // Then dL/dW = sum_m w_m nu_m . df(u_m)/dW with the same trapezoid weights w_m as the loss and
  // the trace (each kick contributes dt/2 at the u it reads; PHYSICS.md).
  function adjoint(o, net, ep) {
    var N = net.N, W = net.W, n = o.nSteps, dt = o.dt, h = 0.5 * dt, U = ep.inf.U, D = ep.D, Y = ep.Y;
    var outs = o.outputs, no = outs.length, NU = new Float64Array((n + 1) * N);
    var mu = new Float64Array(N), nu = new Float64Array(N), Kv = new Float64Array(N);
    var rr = new Float64Array(N), rq = new Float64Array(N), i, j, k, m;
    function lossGrad(m, w) { for (k = 0; k < no; k++) mu[outs[k]] += w * (U[m * N + outs[k]] - Y[m * no + k]); }
    // Kv = (df/du) nu at grid point m with the drive of step d; df/du is symmetric (minus the
    // Hessian of the potential): df_i/du_j = 2 rho_i rho'_i a_i delta_ij - rho'_i W_ij rho'_j
    function hess(m, d) {
      for (i = 0; i < N; i++) { rr[i] = Math.tanh(U[m * N + i]); rq[i] = (1 - rr[i] * rr[i]) * nu[i]; }
      for (i = 0; i < N; i++) {
        var a = D[d * N + i], s = 0, wi = i * N, rp = 1 - rr[i] * rr[i];
        for (j = 0; j < N; j++) { a += W[wi + j] * rr[j]; s += W[wi + j] * rq[j]; }
        Kv[i] = 2 * rr[i] * rp * a * nu[i] - rp * s;
      }
    }
    lossGrad(n, h);                                    // nu_n = 0: the last state has no future
    for (m = n - 1; m >= 0; m--) {
      hess(m + 1, m); for (i = 0; i < N; i++) mu[i] += h * Kv[i];   // back through kick 2 of step m
      for (i = 0; i < N; i++) nu[i] += dt * mu[i];                   // back through the drift
      hess(m, m); for (i = 0; i < N; i++) mu[i] += h * Kv[i];       // back through kick 1
      lossGrad(m, m === 0 ? h : dt);
      NU.set(nu, m * N);
    }
    return NU;
  }

  // Running comparison during the echo. At echo grid point k (echo time s = k dt), trapezoid
  // integrals over the last s of inference and the first s of the echo:
  //   hel(k)  = -nudgeSign / eps * [ int_{T-s}^{T} g(u) dt - int_{T}^{T+s} g(u^e) dt ],
  //   bptt(k) = int_{T-s}^{T} nu . df(u)/dW dt   (the part of dL/dW from the last s, by BPTT),
  // with g_ij = dH/dW_ij (rho_i rho_j off the diagonal, rho_i^2 / 2 on it), both N*N in units of
  // dL/dW. For the zoomed synapse, hel = -updateSign (acc - acc0) / eps: the gap between the two
  // traces. each(k, hel, bptt) sees the running arrays in place; returns them at k = n.
  function running(o, net, ep, NU, eps, each) {
    var N = net.N, NN = N * N, n = o.nSteps, h = 0.5 * o.dt, Ui = ep.inf.U, Ue = ep.echo.U, i, j, k, ij;
    var Hr = new Float64Array(NN), Gr = new Float64Array(NN), p = new Float64Array(NN), q = new Float64Array(NN);
    var p0 = new Float64Array(NN), q0 = new Float64Array(NN), ri = new Float64Array(N), re = new Float64Array(N), P = new Float64Array(N);
    var c = eps ? -o.nudgeSign / eps : NaN, sw;
    if (!eps) Hr.fill(NaN);                          // no nudge: no HEL estimate
    for (k = 0; k <= n; k++) {
      var m = n - k;
      for (i = 0; i < N; i++) { ri[i] = Math.tanh(Ui[m * N + i]); re[i] = Math.tanh(Ue[k * N + i]); P[i] = (1 - ri[i] * ri[i]) * NU[m * N + i]; }
      for (i = 0; i < N; i++) for (j = 0; j < N; j++) {
        ij = i * N + j;
        if (i === j) { p[ij] = 0.5 * c * (ri[i] * ri[i] - re[i] * re[i]); q[ij] = -P[i] * ri[i]; }
        else { p[ij] = c * (ri[i] * ri[j] - re[i] * re[j]); q[ij] = -(P[i] * ri[j] + P[j] * ri[i]); }
        if (k) { Hr[ij] += h * (p0[ij] + p[ij]); Gr[ij] += h * (q0[ij] + q[ij]); }
      }
      sw = p0; p0 = p; p = sw; sw = q0; q0 = q; q = sw;
      if (each) each(k, Hr, Gr);
    }
    return { hel: Hr, bptt: Gr };
  }

  // cosine and norms over the off-diagonal synapses i < j
  function offCos(a, b, N) {
    var ab = 0, aa = 0, bb = 0;
    for (var i = 0; i < N; i++) for (var j = i + 1; j < N; j++) {
      var x = a[i * N + j], y = b[i * N + j];
      ab += x * y; aa += x * x; bb += y * y;
    }
    return { cos: ab / Math.sqrt(aa * bb), na: Math.sqrt(aa), nb: Math.sqrt(bb) };
  }

  // ---------------------------------------------------------------- public: create
  function create(opts) {
    var t0 = (typeof performance !== 'undefined' ? performance : Date).now();
    var o = resolve(opts), net = buildNetwork(o);
    var N = net.N, K = net.K, n = o.nSteps, dt = o.dt, st = o.stride, F = n / st;
    var ep = runEpisode(o, net, o.eps, true);
    var inf = ep.inf, echo = ep.echo, free = ep.free, no = o.outputs.length;
    var nFrames = 2 * F + 1, i, f, m, k;

    var sim = {
      N: N, K: K, W: net.W, B: net.B, b: net.b, pair: o.pair.slice(), outputs: o.outputs.slice(),
      inputs: Int32Array.from(o.inputs), hidden: Int32Array.from(o.hidden), role: o.role.slice(),
      nudgeSign: o.nudgeSign, traceSign: o.traceSign,
      T: o.T, dt: dt, stride: st, nFrames: nFrames, fFlip: F, eps: o.eps, seed: o.seed,
      // gradient-descent update from the end value: Delta W_ij = (eta / eps) * updateSign * a_ij
      // (a_ij = -updateSign eps dL/dW_ij + O(eps^2), checked against finite differences; PHYSICS.md)
      updateSign: o.nudgeSign * o.traceSign,
      freq: net.freq, u0init: net.u0, v0init: net.v0, opts: o,
      t: new Float64Array(nFrames), x: new Float64Array(nFrames * K),
      u: new Float64Array(nFrames * N), v: new Float64Array(nFrames * N),
      u0: new Float64Array(nFrames * N), v0: new Float64Array(nFrames * N),
      y: new Float64Array(nFrames * no),
      pp: new Float64Array(nFrames), pp0: new Float64Array(nFrames),
      acc: new Float64Array(nFrames), acc0: new Float64Array(nFrames),
      H: new Float64Array(nFrames),
    };

    // frames: f <= F is inference grid point m = f*st; f > F is echo grid point s = (f-F)*st,
    // at time T + s*dt, which mirrors inference grid point n - s. Frame F holds the state at T
    // before the flip; the echo starts from (u, -v) of that frame.
    var pi = o.pair[0], pj = o.pair[1];
    function srcOf(f) { return f <= F ? { run: 0, m: f * st, xm: f * st } : { run: 1, m: (f - F) * st, xm: n - (f - F) * st }; }
    for (f = 0; f < nFrames; f++) {
      var sr = srcOf(f), A = sr.run === 0 ? inf : echo, A0 = sr.run === 0 ? inf : free, off = sr.m * N;
      sim.t[f] = f * st * dt;
      for (k = 0; k < K; k++) sim.x[f * K + k] = ep.X[sr.xm * K + k];
      for (k = 0; k < no; k++) sim.y[f * no + k] = ep.Y[sr.xm * no + k];
      for (i = 0; i < N; i++) {
        sim.u[f * N + i] = A.U[off + i]; sim.v[f * N + i] = A.V[off + i];
        sim.u0[f * N + i] = A0.U[off + i]; sim.v0[f * N + i] = A0.V[off + i];
      }
      sim.H[f] = energy(net, A.U, A.V, off, ep.X.subarray(sr.xm * K, sr.xm * K + K));
    }

    // the zoomed synapse's trace, integrated on the fine grid (trapezoid), sampled at frames
    var ts = o.traceSign;
    function pairTrace(echoRun, ppOut, accOut) {
      var a = 0, prev = Math.tanh(inf.U[pi]) * Math.tanh(inf.U[pj]);
      ppOut[0] = prev; accOut[0] = 0;
      for (m = 1; m <= n; m++) {
        var cur = Math.tanh(inf.U[m * N + pi]) * Math.tanh(inf.U[m * N + pj]);
        a += ts * 0.5 * dt * (prev + cur); prev = cur;
        if (m % st === 0) { ppOut[m / st] = cur; accOut[m / st] = a; }
      }
      prev = Math.tanh(echoRun.U[pi]) * Math.tanh(echoRun.U[pj]);
      for (var s = 1; s <= n; s++) {
        cur = Math.tanh(echoRun.U[s * N + pi]) * Math.tanh(echoRun.U[s * N + pj]);
        a -= ts * 0.5 * dt * (prev + cur); prev = cur;
        if (s % st === 0) { ppOut[F + s / st] = cur; accOut[F + s / st] = a; }
      }
    }
    pairTrace(echo, sim.pp, sim.acc);
    pairTrace(free, sim.pp0, sim.acc0);

    // end value of every synapse's trace (diagonal: integral of rho(u_i)^2, see PHYSICS.md)
    var Si = hebbSums(inf.U, N, n, dt), Se = hebbSums(echo.U, N, n, dt);
    sim.accAll = new Float64Array(N * N);
    for (i = 0; i < N * N; i++) sim.accAll[i] = ts * (Si[i] - Se[i]);

    // loss of this inference run, and the targets on the fine grid (for checks)
    sim.L = lossOf(o, inf.U, ep.Y, N);

    // the HEL running estimate against the running BPTT gradient, frame by frame during the echo
    // (NaN up to the flip; at the flip both are 0). cosRun and the norms use the off-diagonal
    // synapses i < j; helRunSyn / bpttRunSyn are the zoomed synapse alone, in units of dL/dW.
    var NU = adjoint(o, net, ep), ip = pi * N + pj;
    ['cosRun', 'helRunNorm', 'bpttRunNorm', 'helRunSyn', 'bpttRunSyn'].forEach(function (key) {
      sim[key] = new Float64Array(nFrames).fill(NaN);
    });
    var run = running(o, net, ep, NU, o.eps, function (k, Hr, Gr) {
      if (k % st) return;
      var fr = F + k / st, c = offCos(Hr, Gr, N);
      sim.cosRun[fr] = k ? c.cos : NaN;
      sim.helRunNorm[fr] = c.na; sim.bpttRunNorm[fr] = c.nb;
      sim.helRunSyn[fr] = Hr[ip]; sim.bpttRunSyn[fr] = Gr[ip];
    });
    sim.grad = run.bptt;      // exact dL/dW of the discrete loss (BPTT), N*N
    sim.gradHEL = run.hel;    // its HEL estimate at this eps: -updateSign accAll / eps (diagonal halved)

    // ranges over everything shown (inference, nudged and free echo), per neuron
    sim.uRange = new Float64Array(2 * N); sim.vRange = new Float64Array(2 * N);
    for (i = 0; i < N; i++) { sim.uRange[2 * i] = sim.vRange[2 * i] = Infinity; sim.uRange[2 * i + 1] = sim.vRange[2 * i + 1] = -Infinity; }
    [sim.u, sim.u0].forEach(function (Ua) { for (f = 0; f < nFrames; f++) for (i = 0; i < N; i++) {
      var val = Ua[f * N + i]; if (val < sim.uRange[2 * i]) sim.uRange[2 * i] = val; if (val > sim.uRange[2 * i + 1]) sim.uRange[2 * i + 1] = val; } });
    [sim.v, sim.v0].forEach(function (Va) { for (f = 0; f < nFrames; f++) for (i = 0; i < N; i++) {
      var val = Va[f * N + i]; if (val < sim.vRange[2 * i]) sim.vRange[2 * i] = val; if (val > sim.vRange[2 * i + 1]) sim.vRange[2 * i + 1] = val;
      if (-val < sim.vRange[2 * i]) sim.vRange[2 * i] = -val; if (-val > sim.vRange[2 * i + 1]) sim.vRange[2 * i + 1] = -val; } });

    sim.checks = cheapChecks(o, net, ep, sim);
    sim.checks.createMs = (typeof performance !== 'undefined' ? performance : Date).now() - t0;
    return sim;
  }

  // ---------------------------------------------------------------- checks
  function cheapChecks(o, net, ep, sim) {
    var N = net.N, K = net.K, n = o.nSteps, dt = o.dt, inf = ep.inf, free = ep.free, i, m;
    // (a) the free echo retraces inference: u0(T+s) = u(T-s), v0(T+s) = -v(T-s), at every step
    var rU = 0, rV = 0;
    for (var s = 0; s <= n; s++) for (i = 0; i < N; i++) {
      rU = Math.max(rU, Math.abs(free.U[s * N + i] - inf.U[(n - s) * N + i]));
      rV = Math.max(rV, Math.abs(free.V[s * N + i] + inf.V[(n - s) * N + i]));
    }
    // (b) the free trace returns to 0
    var accMax = 0;
    for (var f = 0; f <= sim.fFlip; f++) accMax = Math.max(accMax, Math.abs(sim.acc0[f]));
    var S0 = hebbSums(free.U, N, n, dt), Si = hebbSums(inf.U, N, n, dt), allRet = 0, allMax = 0;
    for (i = 0; i < N * N; i++) { allRet = Math.max(allRet, Math.abs(Si[i] - S0[i])); allMax = Math.max(allMax, Math.abs(Si[i])); }
    // (c) energy balance along inference: H(t) - H(0) = int_0^t sum_ik B_ik rho(u_i) dx_k/dt
    var eb = energyBalance(o, net, inf.U, inf.V);
    var maxU = 0;
    [inf.U, ep.echo.U, free.U].forEach(function (U) { for (i = 0; i < U.length; i++) maxU = Math.max(maxU, Math.abs(U[i])); });
    return {
      retraceU: rU, retraceV: rV, retrace: Math.max(rU, rV),
      accReturn: Math.abs(sim.acc0[sim.nFrames - 1]), accReturnRel: Math.abs(sim.acc0[sim.nFrames - 1]) / accMax,
      accReturnAll: allRet / allMax,
      energyBalance: eb.maxErr, energyBalanceRel: eb.maxErr / eb.Hspan, energySpan: eb.Hspan,
      maxAbsU: maxU,
    };
  }

  function energyBalance(o, net, U, V) {
    var N = net.N, K = net.K, n = o.nSteps, dt = o.dt, x = new Float64Array(K), xd = new Float64Array(K);
    var H0 = energy(net, U, V, 0, inputAt(net, 0, x, false)), Hmin = H0, Hmax = H0, work = 0, prevP = 0, maxErr = 0;
    for (var m = 0; m <= n; m++) {
      var t = m * dt;
      inputAt(net, t, x, false); inputAt(net, t, xd, true);
      var P = 0;
      for (var i = 0; i < N; i++) {
        var r = Math.tanh(U[m * N + i]), a = 0;
        for (var c = 0; c < K; c++) a += net.B[i * K + c] * xd[c];
        P += r * a;
      }
      if (m > 0) work += 0.5 * dt * (prevP + P);
      prevP = P;
      var H = energy(net, U, V, m * N, x);
      Hmin = Math.min(Hmin, H); Hmax = Math.max(Hmax, H);
      maxErr = Math.max(maxErr, Math.abs(H - H0 - work));
    }
    return { maxErr: maxErr, Hspan: Hmax - Hmin };
  }

  // Heavier verification (not run by create): energy balance against dt, the HEL estimate
  // against finite-difference dL/dW for several eps, and the spectrum of W.
  function verify(opts, vopts) {
    vopts = vopts || {};
    var o = resolve(opts), net = buildNetwork(o), N = net.N, i, j;
    var out = { opts: o };

    // energy balance error for dt, dt/2, dt/4 (should shrink about 4x per halving)
    out.energyVsDt = [1, 0.5, 0.25].map(function (fac) {
      var oo = resolve(Object.assign({}, opts || {}, { dt: o.dt * fac, stride: 1 }));
      var e = runEpisode(oo, net, 0, false), eb = energyBalance(oo, net, e.inf.U, e.inf.V);
      return { dt: oo.dt, maxErr: eb.maxErr, rel: eb.maxErr / eb.Hspan };
    });

    // finite-difference gradient of the discrete loss, symmetric perturbations W_ij = W_ji += h
    var base = runEpisode(o, net, 0, false), Y = base.Y, h = vopts.h || 1e-5;
    function lossWith(Wp) {
      var save = net.W; net.W = Wp;
      var e = runEpisodeFixedTarget(o, net, Y);
      net.W = save;
      return lossOf(o, e.U, Y, N);
    }
    var gFD = new Float64Array(N * N);
    for (i = 0; i < N; i++) for (j = i; j < N; j++) {
      var Wp = new Float64Array(net.W), Wm = new Float64Array(net.W);
      Wp[i * N + j] += h; Wm[i * N + j] -= h;
      if (i !== j) { Wp[j * N + i] += h; Wm[j * N + i] -= h; }
      var g = (lossWith(Wp) - lossWith(Wm)) / (2 * h);
      gFD[i * N + j] = g; gFD[j * N + i] = g;
    }
    out.gradFD = gFD;
    out.loss = lossOf(o, base.inf.U, Y, N);

    // BPTT (discrete adjoint) against finite differences: the same gradient, to rounding
    var NU = adjoint(o, net, base), G = running(o, net, base, NU, 0, null).bptt;
    out.gradBPTT = G;
    out.bpttVsFD = { off: compare(G, gFD, N, false), diag: compare(G, gFD, N, true) };

    // HEL estimates: dL/dW_ij ~ -updateSign a_ij / eps (off-diagonal); dL/dW_ii ~ -updateSign a_ii / (2 eps)
    var us = o.nudgeSign * o.traceSign, ts = o.traceSign;
    var Si = hebbSums(base.inf.U, N, o.nSteps, o.dt);
    var epsList = vopts.epsList || [1e-3, 1e-2, 0.1, 0.5, 1, o.eps];
    out.hel = epsList.map(function (eps) {
      var e = runEpisode(o, net, eps, false), Se = hebbSums(e.echo.U, N, o.nSteps, o.dt);
      var est = new Float64Array(N * N);
      for (i = 0; i < N; i++) for (j = 0; j < N; j++)
        est[i * N + j] = -us * ts * (Si[i * N + j] - Se[i * N + j]) / eps * (i === j ? 0.5 : 1);
      var off = compare(est, gFD, N, false), diag = compare(est, gFD, N, true);
      // running comparison at every echo step k: |hel(k) - bptt(k)| over the 28 synapses, relative
      // to the largest |bptt|; the smallest cosine; and the same for the zoomed synapse alone
      var ip = o.pair[0] * N + o.pair[1], dMax = 0, gMax = 0, sMax = 0, sgMax = 0, cosMin = Infinity, cosMinFrom = Infinity;
      var kFrom = Math.round(0.1 * o.nSteps), ab, aa, bb, dd;
      running(o, net, e, NU, eps, function (k, Hr, Gr) {
        ab = aa = bb = dd = 0;
        for (var a = 0; a < N; a++) for (var b = a + 1; b < N; b++) {
          var x = Hr[a * N + b], y = Gr[a * N + b];
          ab += x * y; aa += x * x; bb += y * y; dd += (x - y) * (x - y);
        }
        dMax = Math.max(dMax, Math.sqrt(dd)); gMax = Math.max(gMax, Math.sqrt(bb));
        sMax = Math.max(sMax, Math.abs(Hr[ip] - Gr[ip])); sgMax = Math.max(sgMax, Math.abs(Gr[ip]));
        if (k) { var cs = ab / Math.sqrt(aa * bb); cosMin = Math.min(cosMin, cs); if (k >= kFrom) cosMinFrom = Math.min(cosMinFrom, cs); }
      });
      return { eps: eps, offCos: off.cos, offRatio: off.ratio, offRelErr: off.relErr,
               diagCos: diag.cos, diagRatio: diag.ratio, pairEst: est[o.pair[0] * N + o.pair[1]],
               pairFD: gFD[o.pair[0] * N + o.pair[1]],
               runRelErr: dMax / gMax, runCosMin: cosMin, runCosMinAfter10pct: cosMinFrom, runPairRelErr: sMax / sgMax };
    });

    // spectrum of W (positive definite: stable oscillations around the origin)
    out.eigW = jacobiEig(net.W, N);
    return out;
  }

  // inference only, with fixed targets (finite differences must not move the target)
  function runEpisodeFixedTarget(o, net, Y) {
    var N = net.N, K = net.K, n = o.nSteps, dt = o.dt, m, i, c;
    var X = new Float64Array((n + 1) * K), tmp = new Float64Array(K);
    for (m = 0; m <= n; m++) X.set(inputAt(net, m * dt, tmp, false), m * K);
    var D = new Float64Array(n * N);
    for (m = 0; m < n; m++) for (i = 0; i < N; i++) {
      var d = net.b[i];
      for (c = 0; c < K; c++) d += net.B[i * K + c] * 0.5 * (X[m * K + c] + X[(m + 1) * K + c]);
      D[m * N + i] = d;
    }
    return integrate(net.W, N, n, dt, D, false, net.u0, net.v0, null);
  }

  function compare(a, b, N, diagonal) {
    var ab = 0, aa = 0, bb = 0, dd = 0;
    for (var i = 0; i < N; i++) for (var j = 0; j < N; j++) {
      if ((i === j) !== diagonal || (!diagonal && j <= i)) continue;
      var x = a[i * N + j], y = b[i * N + j];
      ab += x * y; aa += x * x; bb += y * y; dd += (x - y) * (x - y);
    }
    return { cos: ab / Math.sqrt(aa * bb), ratio: Math.sqrt(aa / bb), relErr: Math.sqrt(dd / bb) };
  }

  function jacobiEig(M0, N) {
    var A = new Float64Array(M0), i, j, k;
    for (var sweep = 0; sweep < 100; sweep++) {
      var off = 0;
      for (i = 0; i < N; i++) for (j = i + 1; j < N; j++) off += A[i * N + j] * A[i * N + j];
      if (off < 1e-24) break;
      for (var p = 0; p < N; p++) for (var q = p + 1; q < N; q++) {
        var apq = A[p * N + q];
        if (Math.abs(apq) < 1e-300) continue;
        var theta = (A[q * N + q] - A[p * N + p]) / (2 * apq);
        var t = (theta >= 0 ? 1 : -1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        var cs = 1 / Math.sqrt(t * t + 1), sn = t * cs;
        for (k = 0; k < N; k++) {
          var akp = A[k * N + p], akq = A[k * N + q];
          A[k * N + p] = cs * akp - sn * akq; A[k * N + q] = sn * akp + cs * akq;
        }
        for (k = 0; k < N; k++) {
          var apk = A[p * N + k], aqk = A[q * N + k];
          A[p * N + k] = cs * apk - sn * aqk; A[q * N + k] = sn * apk + cs * aqk;
        }
      }
    }
    var ev = [];
    for (i = 0; i < N; i++) ev.push(A[i * N + i]);
    return ev.sort(function (x, y) { return x - y; });
  }

  root.HELSim = {
    version: '1.0',
    defaults: DEFAULTS,
    create: create,
    verify: verify,
    rho: Math.tanh,
    // for check pages: raw pieces
    _internal: { resolve: resolve, buildNetwork: buildNetwork, runEpisode: runEpisode, inputAt: inputAt, adjoint: adjoint, running: running },
  };
})(typeof window !== 'undefined' ? window : globalThis);
