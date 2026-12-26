// Wave Science slot stages.
//
// Mirrors src/core/interfaces/SlotStage.h and src/product/dsp/ in the JUCE
// repo. Each stage translates method for method into a C++ SlotStage:
//
//   prepare(sampleRate, maxBlockSize)  only place a stage may allocate
//   reset()
//   setPosition(x, y)                  smoothed 0..1 pad position
//   setAux(a)                          smoothed 0..1 small slider (WS only)
//   setMode(mode)                      0..2, must switch without a click
//   process(left, right, n, sidechain) in place, right is null on mono
//   getLatencyFrames() / getMaxLatencyFrames() / getTailSeconds()

(function (root) {
  'use strict';

  const TAU = 2 * Math.PI;

  class SlotStage {
    prepare(sampleRate, maxBlockSize) {}
    reset() {}
    setPosition(x, y) {}
    setAux(a) {}
    setMode(mode) {}
    process(left, right, numFrames, sidechain) {}
    getLatencyFrames() { return 0; }
    getMaxLatencyFrames() { return this.getLatencyFrames(); }
    getTailSeconds() { return 0; }
  }

  // ---------------------------------------------------------------------
  // Shared helpers

  // 4-point Hermite read from a circular buffer. delay in samples (>= 1).
  function hermiteRead(buf, mask, writeIdx, delay) {
    const d = Math.floor(delay), f = delay - d;
    const i0 = (writeIdx - d) & mask;
    const x0 = buf[i0];
    if (f === 0) return x0;
    const xm1 = buf[(i0 + 1) & mask], x1 = buf[(i0 - 1) & mask], x2 = buf[(i0 - 2) & mask];
    const c1 = 0.5 * (x1 - xm1);
    const c2 = xm1 - 2.5 * x0 + 2 * x1 - 0.5 * x2;
    const c3 = 0.5 * (x2 - xm1) + 1.5 * (x0 - x1);
    return ((c3 * f + c2) * f + c1) * f + x0;
  }

  function pow2AtLeast(n) { let s = 1; while (s < n) s <<= 1; return s; }
  function finite(v) { return Number.isFinite(v) ? v : 0; }

  // Transparent below 1, bends smoothly toward 2 above. Keeps a long
  // feedback loop from running away without colouring normal levels.
  function softLimit(v) {
    const a = Math.abs(v);
    if (a <= 1) return v;
    const o = 1 + Math.tanh(a - 1);
    return v < 0 ? -o : o;
  }

  // Send law for the Delay and Reverb amount axis. Bottom half: the effect
  // comes up under a full dry signal. Top half: the dry fades out, so the
  // very top is wet only, which is what a send bus wants.
  function sendGain(y) { return Math.min(1, 2 * y); }
  function dryGain(y) { return Math.min(1, 2 - 2 * y); }

  // Block-rate morph of a mode's settings, ~60 ms.
  function morph(cur, target, n, sr) {
    const k = 1 - Math.exp(-n / (0.060 * sr));
    for (let j = 0; j < cur.length; j++) {
      cur[j] += (target[j] - cur[j]) * k;
      if (Math.abs(target[j] - cur[j]) < 1e-6 * (1 + Math.abs(target[j]))) cur[j] = target[j];
    }
  }

  // ---------------------------------------------------------------------
  // DelayStage  (slot 1)  ->  src/product/dsp/DelayStage.h/.cpp
  //
  // X = time, 20 ms .. 1.2 s, log taper.
  // Y = amount (send law above). It feeds the delay line, so pulling the
  //     puck down stops new echoes but lets the old ones ring out.
  // Aux = feedback, 0 .. 95%.
  // At y = 0 with no tail left the stage is a bit-exact bypass.
  //
  // Modes (settings morph over ~60 ms):
  //   0  digital    clean repeats. A time change crossfades to the new tap.
  //   1  tape       repeats get darker and dirtier, a little wow. A time
  //                 change glides, so the pitch bends like a real tape echo.
  //   2  ping-pong  repeats bounce left, right, left.
  const DELAY_MODES = [
    //  color  lpHz   hpHz  sat  wowDev   ping
    [   0,    12000,   40,  0,   0,       0 ],
    [   1,     3600,  110,  1,   0.0016,  0 ],
    [   0.6,   9000,   60,  0,   0,       1 ]
  ];

  class DelayStage extends SlotStage {
    constructor() {
      super();
      this.x = 0.55; this.y = 0; this.a = 0.4; this.mode = 0;
      this.m = DELAY_MODES[0].slice();
      this.prepare(44100, 128);
    }
    prepare(sampleRate, maxBlockSize) {
      this.sr = sampleRate;
      const size = pow2AtLeast(Math.ceil(1.25 * sampleRate) + 8);
      this.bufL = new Float32Array(size);
      this.bufR = new Float32Array(size);
      this.mask = size - 1;
      this.fadeStep = 1 / (0.030 * sampleRate);
      this.reset();
    }
    reset() {
      this.bufL.fill(0); this.bufR.fill(0);
      this.w = 0;
      this.tapA = this.targetDelay(); this.tapB = this.tapA; this.fade = 0;
      this.lpL = this.lpR = this.hpL = this.hpR = 0;
      this.wowPh = 0; this.flPh = 0; this.wowDev = this.m[4];
      this.cy = this.y; this.cfb = root.WSProduct.map.feedback(this.a);
      this.quiet = this.mask + 1;   // samples since the line last held sound
    }
    targetDelay() { return root.WSProduct.map.delayMs(this.x) * 0.001 * this.sr; }
    setPosition(x, y) { this.x = x; this.y = y; }
    setAux(a) { this.a = a; }
    setMode(mode) { this.mode = mode; }
    getTailSeconds() { return 20; }

    process(left, right, n, sidechain) {
      const sr = this.sr, m = this.m, mask = this.mask;
      const color0 = m[0], sat0 = m[3], ping0 = m[5];
      morph(m, DELAY_MODES[this.mode], n, sr);
      const target = this.targetDelay();
      const y0 = this.cy, y1 = this.y;
      const fb0 = this.cfb, fb1 = root.WSProduct.map.feedback(this.a);
      this.cy = y1; this.cfb = fb1;

      if (y0 === 0 && y1 === 0 && this.quiet > mask) {
        this.tapA = target; this.fade = 0;
        this.lpL = this.lpR = this.hpL = this.hpR = 0;
        return;
      }

      const lpK = 1 - Math.exp(-TAU * m[1] / sr);
      const hpK = 1 - Math.exp(-TAU * m[2] / sr);
      const glide = this.mode === 1;
      const glideK = 1 - Math.exp(-1 / (0.120 * sr));
      const wow0 = this.wowDev, wow1 = m[4];
      this.wowDev = wow1;
      const wowScale = sr / (TAU * 0.6), flScale = 0.35 * sr / (TAU * 6.3);

      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n;
        const y = y0 + (y1 - y0) * t;
        const fb = fb0 + (fb1 - fb0) * t;
        const wow = wow0 + (wow1 - wow0) * t;
        const color = color0 + (m[0] - color0) * t;
        const sat = sat0 + (m[3] - sat0) * t;
        const ping = ping0 + (m[5] - ping0) * t;
        const inL = left[i], inR = right ? right[i] : inL;

        // Where to read. Tape glides, the others crossfade between taps.
        if (this.fade === 0) {
          if (glide) this.tapA += (target - this.tapA) * glideK;
          else if (Math.abs(target - this.tapA) > 0.01) { this.tapB = target; this.fade = this.fadeStep; }
        }
        let mod = 0;
        if (wow > 0) {
          this.wowPh += 0.6 / sr; if (this.wowPh >= 1) this.wowPh -= 1;
          this.flPh += 6.3 / sr; if (this.flPh >= 1) this.flPh -= 1;
          mod = wow * (wowScale * Math.sin(TAU * this.wowPh) + flScale * Math.sin(TAU * this.flPh));
        }
        let eL = hermiteRead(this.bufL, mask, this.w, this.tapA + mod);
        let eR = hermiteRead(this.bufR, mask, this.w, this.tapA + mod);
        if (this.fade > 0) {
          const f = this.fade;
          eL += (hermiteRead(this.bufL, mask, this.w, this.tapB + mod) - eL) * f;
          eR += (hermiteRead(this.bufR, mask, this.w, this.tapB + mod) - eR) * f;
          this.fade += this.fadeStep;
          if (this.fade >= 1) { this.fade = 0; this.tapA = this.tapB; }
        }

        // What goes back in.
        const g = sendGain(y);
        const sL = inL * g, sR = inR * g;
        const mono = 0.5 * (sL + sR);
        // Straight: each side feeds itself. Ping: left feeds right, right
        // feeds left, and only the left hears the input.
        let wL = (1 - ping) * (sL + fb * eL) + ping * (1.4 * mono + fb * eR);
        let wR = (1 - ping) * (sR + fb * eR) + ping * ((0.55 + 0.45 * fb) * eL);
        // Tone of the loop, so each repeat is darker than the last.
        this.lpL += (wL - this.lpL) * lpK; this.lpR += (wR - this.lpR) * lpK;
        this.hpL += (this.lpL - this.hpL) * hpK; this.hpR += (this.lpR - this.hpR) * hpK;
        wL += color * (this.lpL - this.hpL - wL);
        wR += color * (this.lpR - this.hpR - wR);
        if (sat > 0) {
          wL += sat * (Math.tanh(1.4 * wL) / 1.4 - wL);
          wR += sat * (Math.tanh(1.4 * wR) / 1.4 - wR);
        }
        wL = finite(softLimit(wL)); wR = finite(softLimit(wR));
        this.bufL[this.w] = wL; this.bufR[this.w] = wR;
        this.w = (this.w + 1) & mask;
        if (Math.abs(wL) + Math.abs(wR) > 1e-5) this.quiet = 0; else if (this.quiet <= mask) this.quiet++;

        const d = dryGain(y);
        left[i] = finite(inL * d + eL);
        if (right) right[i] = finite(inR * d + eR);
      }
    }
  }

  // ---------------------------------------------------------------------
  // ChorusStage  (slot 2)  ->  src/product/dsp/ChorusStage.h/.cpp
  //
  // X = rate, 0.05 .. 5 Hz, log taper.
  // Y = depth. Pitch movement and blend rise together.
  // At y = 0 the stage is a bit-exact bypass.
  //
  // Depth is set by pitch deviation, not milliseconds, so a fast rate does
  // not turn sour. maxMs caps the swing at slow rates.
  //
  // Modes (settings morph over ~60 ms):
  //   0  classic   one voice per side, the two sides moving in opposition.
  //   1  ensemble  three voices, a third of a cycle apart, plus a faster
  //                shimmer, spread wide. String machine style.
  //   2  vibrato   wet only, both sides together. Pure pitch wobble.
  const CHORUS_MODES = [
    //  baseMs maxMs  dev     v1    v2    v3   spread  shimmer  dry   wet
    [   7.5,   4.0,  0.010,  1.0,  0.0,  0.0,  0.50,   0,       0.80, 0.70 ],
    [  11.0,   5.0,  0.008,  0.62, 0.62, 0.62, 0.25,   0.0012,  0.62, 0.80 ],
    [   7.5,   6.0,  0.030,  1.0,  0.0,  0.0,  0.00,   0,       0.00, 1.00 ]
  ];

  class ChorusStage extends SlotStage {
    constructor() {
      super();
      this.x = 0.55; this.y = 0; this.mode = 0;
      this.m = CHORUS_MODES[0].slice();
      this.prepare(44100, 128);
    }
    prepare(sampleRate, maxBlockSize) {
      this.sr = sampleRate;
      const size = pow2AtLeast(Math.ceil(0.030 * sampleRate) + 8);
      this.bufL = new Float32Array(size);
      this.bufR = new Float32Array(size);
      this.mask = size - 1;
      this.reset();
    }
    reset() {
      this.bufL.fill(0); this.bufR.fill(0);
      this.w = 0; this.ph = 0; this.shPh = 0;
      this.cy = this.y;
      this.p = null;     // last block's derived settings, for ramps
    }
    setPosition(x, y) { this.x = x; this.y = y; }
    setMode(mode) { this.mode = mode; }
    getTailSeconds() { return 0.03; }

    process(left, right, n, sidechain) {
      const sr = this.sr, m = this.m, mask = this.mask;
      morph(m, CHORUS_MODES[this.mode], n, sr);
      const y0 = this.cy, y1 = this.y;
      this.cy = y1;
      if (y0 === 0 && y1 === 0) {
        for (let i = 0; i < n; i++) {
          this.bufL[this.w] = left[i]; this.bufR[this.w] = right ? right[i] : left[i];
          this.w = (this.w + 1) & mask;
        }
        return;
      }
      const hz = root.WSProduct.map.chorusHz(this.x);
      const swing = Math.min(m[1] * 0.001 * sr, m[2] * sr / (TAU * hz));
      const cur = [m[0] * 0.001 * sr, swing, m[3], m[4], m[5], m[6], m[7] * sr / (TAU * 5.6), m[8], m[9]];
      const last = this.p || cur;
      this.p = cur;
      const inc = hz / sr, shInc = 5.6 / sr;

      for (let i = 0; i < n; i++) {
        const t = (i + 1) / n;
        const y = y0 + (y1 - y0) * t;
        const base = last[0] + (cur[0] - last[0]) * t;
        const sw = (last[1] + (cur[1] - last[1]) * t) * y;
        const spread = last[5] + (cur[5] - last[5]) * t;
        const shim = (last[6] + (cur[6] - last[6]) * t) * y;
        const inL = left[i], inR = right ? right[i] : inL;
        this.bufL[this.w] = inL; this.bufR[this.w] = inR;
        this.ph += inc; if (this.ph >= 1) this.ph -= 1;
        this.shPh += shInc; if (this.shPh >= 1) this.shPh -= 1;

        let oL = 0, oR = 0;
        for (let v = 0; v < 3; v++) {
          const g = last[2 + v] + (cur[2 + v] - last[2 + v]) * t;
          if (g <= 0) continue;
          const pL = this.ph + v / 3;
          const s = shim > 0 ? shim * Math.sin(TAU * (this.shPh + v / 3)) : 0;
          oL += g * hermiteRead(this.bufL, mask, this.w, base + sw * Math.sin(TAU * pL) + s);
          oR += g * hermiteRead(this.bufR, mask, this.w, base + sw * Math.sin(TAU * (pL + spread)) + s);
        }
        this.w = (this.w + 1) & mask;

        // Blend reaches the mode's full mix a quarter of the way up.
        const b = Math.min(1, y * 4);
        const dry = 1 + (last[7] + (cur[7] - last[7]) * t - 1) * b;
        const wet = (last[8] + (cur[8] - last[8]) * t) * b;
        left[i] = finite(inL * dry + oL * wet);
        if (right) right[i] = finite(inR * dry + oR * wet);
      }
    }
  }

  // ---------------------------------------------------------------------
  // PhaserStage  (slot 3)  ->  src/product/dsp/PhaserStage.h/.cpp
  //
  // X = rate, 0.02 .. 5 Hz, log taper.
  // Y = depth. Sweep width, blend and resonance rise together.
  // At y = 0 the stage is a bit-exact bypass.
  //
  // One chain of 12 first order allpasses. The mode picks where the chain
  // is tapped, so switching is a 60 ms crossfade between taps.
  //   0   4 stage   two notches. Soft and wide.
  //   1   8 stage   four notches. Vocal.
  //   2  12 stage   six notches. Thick and liquid.
  const PHASER_MODES = [
    //  tap4 tap8 tap12  fb    centerHz
    [   1,   0,   0,     0.35,  700 ],
    [   0,   1,   0,     0.45,  800 ],
    [   0,   0,   1,     0.50,  900 ]
  ];

  class PhaserStage extends SlotStage {
    constructor() {
      super();
      this.x = 0.45; this.y = 0; this.mode = 1;
      this.m = PHASER_MODES[1].slice();
      this.zL = new Float64Array(12);
      this.zR = new Float64Array(12);
      this.prepare(44100, 128);
    }
    prepare(sampleRate, maxBlockSize) { this.sr = sampleRate; this.reset(); }
    reset() {
      this.zL.fill(0); this.zR.fill(0);
      this.fbL = this.fbR = 0; this.ph = 0.75; this.cy = this.y;
      this.cL = this.cR = null;
    }
    setPosition(x, y) { this.x = x; this.y = y; }
    setMode(mode) { this.mode = mode; }
    getTailSeconds() { return 0.1; }

    // Allpass coefficient for an LFO phase and depth. Sweep is +-2 octaves.
    coeff(phase, y) {
      const f = Math.min(0.45 * this.sr, this.m[4] * Math.pow(2, 2 * y * Math.sin(TAU * phase)));
      const k = Math.tan(Math.PI * f / this.sr);
      return (k - 1) / (k + 1);
    }

    process(left, right, n, sidechain) {
      const m = this.m;
      const a0 = m[0], b0 = m[1], c0 = m[2], f0 = m[3];
      morph(m, PHASER_MODES[this.mode], n, this.sr);
      const y0 = this.cy, y1 = this.y;
      this.cy = y1;
      if (y0 === 0 && y1 === 0) {
        this.zL.fill(0); this.zR.fill(0); this.fbL = this.fbR = 0; this.cL = null;
        this.ph = (this.ph + n * root.WSProduct.map.phaserHz(this.x) / this.sr) % 1;
        return;
      }
      const inc = root.WSProduct.map.phaserHz(this.x) / this.sr;
      const zL = this.zL, zR = this.zR;
      const SUB = 32;    // coefficients every 32 samples, ramped between
      for (let o = 0; o < n; o += SUB) {
        const len = Math.min(SUB, n - o);
        this.ph += inc * len; if (this.ph >= 1) this.ph -= 1;
        const yEnd = y0 + (y1 - y0) * (o + len) / n;
        const cL1 = this.coeff(this.ph, yEnd), cR1 = this.coeff(this.ph + 0.25, yEnd);
        const cL0 = this.cL === null ? cL1 : this.cL, cR0 = this.cL === null ? cR1 : this.cR;
        this.cL = cL1; this.cR = cR1;
        for (let j = 0; j < len; j++) {
          const i = o + j, t = (j + 1) / len;
          const y = y0 + (y1 - y0) * (i + 1) / n;
          const aL = cL0 + (cL1 - cL0) * t, aR = cR0 + (cR1 - cR0) * t;
          const inL = left[i], inR = right ? right[i] : inL;
          const u = (i + 1) / n;
          const t4 = a0 + (m[0] - a0) * u, t8 = b0 + (m[1] - b0) * u, t12 = c0 + (m[2] - c0) * u;
          const fb = (f0 + (m[3] - f0) * u) * y;
          let l = inL + fb * this.fbL, r = inR + fb * this.fbR;
          let wL = 0, wR = 0;
          for (let s = 0; s < 12; s++) {
            const pl = aL * l + zL[s]; zL[s] = l - aL * pl; l = pl;
            const pr = aR * r + zR[s]; zR[s] = r - aR * pr; r = pr;
            if (s === 3) { wL += t4 * l; wR += t4 * r; }
            else if (s === 7) { wL += t8 * l; wR += t8 * r; }
            else if (s === 11) { wL += t12 * l; wR += t12 * r; }
          }
          this.fbL = finite(wL); this.fbR = finite(wR);
          const b = 0.5 * Math.min(1, y * 4);
          left[i] = finite(inL * (1 - b) + wL * b);
          if (right) right[i] = finite(inR * (1 - b) + wR * b);
        }
      }
      for (let s = 0; s < 12; s++) {
        if (!(Math.abs(zL[s]) > 1e-20)) zL[s] = 0;
        if (!(Math.abs(zR[s]) > 1e-20)) zR[s] = 0;
      }
    }
  }

  // ---------------------------------------------------------------------
  // ReverbStage  (slot 4)  ->  src/product/dsp/ReverbStage.h/.cpp
  //
  // X = size, scales every delay length from 0.5x to 1.5x of the mode.
  // Y = amount (send law above). It feeds the reverb, so pulling the puck
  //     down lets the tail ring out.
  // Aux = decay, RT60 of 0.2 .. 12 s.
  // At y = 0 with no tail left the stage is a bit-exact bypass.
  //
  // Predelay -> high pass -> 4 series allpass diffusers per side -> 8 line
  // feedback delay network with a Hadamard mix and a damping low pass in
  // every line. Four of the lines are gently modulated.
  //
  // A mode change crossfades every line from its old length to its new one
  // over 60 ms, so the tail carries on in the new space.
  const REVERB_LINES = [
    [11.3, 13.7, 17.1, 19.9, 23.3, 26.9, 30.1, 33.7],   // room, ms
    [17.9, 20.3, 23.1, 26.7, 29.9, 33.1, 37.3, 41.9],   // plate
    [41.3, 47.9, 53.9, 61.7, 69.1, 77.3, 86.9, 97.1]    // hall
  ];
  const REVERB_PRE_MS = [2, 0, 18];
  const REVERB_MODES = [
    //  dampHz  hpHz  diff   modMs  gain
    [   6500,   90,  0.60,  0.06,  1.20 ],   // room: short, natural damping
    [  12000,  160,  0.72,  0.12,  0.95 ],   // plate: dense, bright, instant
    [   4800,   70,  0.66,  0.16,  1.30 ]    // hall: a gap, then long and dark
  ];
  const DIFF_L = [3.1, 4.7, 7.3, 10.9], DIFF_R = [3.7, 5.3, 6.7, 11.7];
  const OUT_L = [1, -1, 1, 1, -1, 1, -1, 1], OUT_R = [1, 1, -1, 1, 1, -1, -1, -1];
  const MOD_HZ = [0.31, 0, 0.47, 0, 0.59, 0, 0.73, 0];

  class ReverbStage extends SlotStage {
    constructor() {
      super();
      this.x = 0.6; this.y = 0; this.a = 0.5;
      this.mode = 2; this.active = 2;
      this.m = REVERB_MODES[2].slice();
      this.prepare(44100, 128);
    }
    prepare(sampleRate, maxBlockSize) {
      const sr = this.sr = sampleRate;
      const size = pow2AtLeast(Math.ceil(0.150 * sr) + 16);
      this.mask = size - 1;
      this.lines = []; this.ap = [];
      for (let k = 0; k < 8; k++) {
        this.lines.push(new Float32Array(size));
        this.ap.push(new Float32Array(Math.round((k < 4 ? DIFF_L[k] : DIFF_R[k - 4]) * 0.001 * sr)));
      }
      const pre = pow2AtLeast(Math.ceil(0.030 * sr) + 8);
      this.preL = new Float32Array(pre); this.preR = new Float32Array(pre); this.preMask = pre - 1;
      this.len = new Float64Array(8);      // current length, glides with size
      this.oldLen = new Float64Array(8);   // length being faded out of
      this.target = new Float64Array(8);
      this.g = new Float64Array(8); this.dg = new Float64Array(8);
      this.v = new Float64Array(8); this.lp = new Float64Array(8);
      this.modPh = new Float64Array(8);
      this.apPos = new Int32Array(8);
      this.fadeStep = 1 / (0.060 * sr);
      this.reset();
    }
    reset() {
      this.lines.forEach(b => b.fill(0)); this.ap.forEach(b => b.fill(0));
      this.preL.fill(0); this.preR.fill(0);
      this.apPos.fill(0);
      for (let k = 0; k < 8; k++) this.modPh[k] = k / 8;
      this.w = 0; this.pw = 0;
      this.cy = this.y;
      this.quiet = 1e9;
      this.settle();
    }
    // Jump straight to the current settings. Only used while silent.
    settle() {
      this.active = this.mode; this.fade = 0;
      const M = REVERB_MODES[this.active];
      for (let j = 0; j < M.length; j++) this.m[j] = M[j];
      this.computeTargets();
      for (let k = 0; k < 8; k++) { this.len[k] = this.target[k]; this.g[k] = this.gainFor(k); this.lp[k] = 0; }
      this.pre = this.oldPre = Math.round(REVERB_PRE_MS[this.active] * 0.001 * this.sr);
      this.hpL = this.hpR = 0;
      this.inGain = this.inputGain();
    }
    computeTargets() {
      const size = 0.001 * this.sr * 0.5 * Math.pow(3, this.x);
      for (let k = 0; k < 8; k++) this.target[k] = REVERB_LINES[this.active][k] * size;
    }
    gainFor(k) { return Math.pow(10, -3 * this.target[k] / (root.WSProduct.map.decaySec(this.a) * this.sr)); }
    // A long tail stacks up energy. Take most of it back at the input.
    inputGain() {
      let mean = 0;
      for (let k = 0; k < 8; k++) mean += this.gainFor(k) / 8;
      return this.m[4] * Math.pow(1 - mean * mean, 0.4);
    }
    setPosition(x, y) { this.x = x; this.y = y; }
    setAux(a) { this.a = a; }
    setMode(mode) { this.mode = mode; }
    getTailSeconds() { return 1.2 * root.WSProduct.map.decaySec(this.a); }

    process(left, right, n, sidechain) {
      const sr = this.sr, mask = this.mask;
      const y0 = this.cy, y1 = this.y;
      this.cy = y1;
      if (y0 === 0 && y1 === 0 && this.quiet > 0.3 * sr) { this.settle(); return; }

      const v = this.v, lp = this.lp, len = this.len, old = this.oldLen, target = this.target;
      const g = this.g, dg = this.dg, L = this.lines, m = this.m;

      if (this.active !== this.mode && this.fade === 0) {
        old.set(len); this.oldPre = this.pre;
        this.active = this.mode;
        this.computeTargets();
        len.set(target);
        this.pre = Math.round(REVERB_PRE_MS[this.active] * 0.001 * sr);
        this.fade = 1;                       // 1 = all old, runs down to 0
      }
      this.computeTargets();
      const diff0 = m[2], mod0 = m[3];
      morph(m, REVERB_MODES[this.active], n, sr);
      const dampK = 1 - Math.exp(-TAU * m[0] / sr), hpK = 1 - Math.exp(-TAU * m[1] / sr);
      const dDiff = (m[2] - diff0) / n, dMod = (m[3] - mod0) / n;
      let diff = diff0, modMs = mod0;
      const slew = 1 - Math.exp(-n / (0.030 * sr));
      for (let k = 0; k < 8; k++) dg[k] = (this.gainFor(k) - g[k]) * slew / n;
      const dIn = (this.inputGain() - this.inGain) * slew / n;
      const lenK = 1 - Math.exp(-1 / (0.150 * sr));

      for (let i = 0; i < n; i++) {
        const y = y0 + (y1 - y0) * (i + 1) / n;
        const inL = left[i], inR = right ? right[i] : inL;
        diff += dDiff; modMs += dMod; this.inGain += dIn;
        const mod = modMs * 0.001 * sr;
        // Raised cosine, so the crossfade has no corners.
        const f = this.fade > 0 ? 0.5 - 0.5 * Math.cos(Math.PI * this.fade) : 0;

        // Send, predelay, high pass.
        const s = sendGain(y) * this.inGain;
        this.preL[this.pw] = inL * s; this.preR[this.pw] = inR * s;
        let a = this.preL[(this.pw - this.pre) & this.preMask], b = this.preR[(this.pw - this.pre) & this.preMask];
        if (f > 0) {
          a += (this.preL[(this.pw - this.oldPre) & this.preMask] - a) * f;
          b += (this.preR[(this.pw - this.oldPre) & this.preMask] - b) * f;
        }
        this.pw = (this.pw + 1) & this.preMask;
        this.hpL += (a - this.hpL) * hpK; this.hpR += (b - this.hpR) * hpK;
        a -= this.hpL; b -= this.hpR;

        // Diffusers.
        for (let k = 0; k < 4; k++) {
          let buf = this.ap[k], p = this.apPos[k];
          let d = buf[p], u = a - diff * d;
          buf[p] = u; a = d + diff * u;
          this.apPos[k] = p + 1 === buf.length ? 0 : p + 1;
          buf = this.ap[k + 4]; p = this.apPos[k + 4];
          d = buf[p]; u = b - diff * d;
          buf[p] = u; b = d + diff * u;
          this.apPos[k + 4] = p + 1 === buf.length ? 0 : p + 1;
        }

        // Read the lines, damp, scale for the decay time.
        let oL = 0, oR = 0;
        for (let k = 0; k < 8; k++) {
          len[k] += (target[k] - len[k]) * lenK;
          let wob = 0;
          if (MOD_HZ[k] > 0) {
            this.modPh[k] += MOD_HZ[k] / sr; if (this.modPh[k] >= 1) this.modPh[k] -= 1;
            wob = mod * Math.sin(TAU * this.modPh[k]);
          }
          let rd = hermiteRead(L[k], mask, this.w, len[k] + wob);
          if (f > 0) rd += (hermiteRead(L[k], mask, this.w, old[k] + wob) - rd) * f;
          lp[k] += (rd - lp[k]) * dampK;
          g[k] += dg[k];
          oL += OUT_L[k] * lp[k]; oR += OUT_R[k] * lp[k];
          v[k] = lp[k] * g[k];
        }
        if (this.fade > 0) this.fade = Math.max(0, this.fade - this.fadeStep);

        // Fast Hadamard, 8 points.
        for (let h = 1; h < 8; h <<= 1) {
          for (let k = 0; k < 8; k += h << 1) {
            for (let j = k; j < k + h; j++) {
              const p = v[j], q = v[j + h];
              v[j] = p + q; v[j + h] = p - q;
            }
          }
        }
        for (let k = 0; k < 8; k++) L[k][this.w] = finite(v[k] * 0.35355339059327373 + (k & 1 ? b : a));
        this.w = (this.w + 1) & mask;

        oL *= 0.5; oR *= 0.5;
        if (Math.abs(oL) + Math.abs(oR) + Math.abs(a) + Math.abs(b) > 1e-6) this.quiet = 0; else this.quiet++;
        const d = dryGain(y);
        left[i] = finite(inL * d + oL);
        if (right) right[i] = finite(inR * d + oR);
      }
      for (let k = 0; k < 8; k++) if (!(Math.abs(lp[k]) > 1e-20)) lp[k] = 0;
    }
  }

  // ProductSlots.cpp createStage()
  function createStage(index) {
    return [() => new DelayStage(), () => new ChorusStage(), () => new PhaserStage(), () => new ReverbStage()][index]();
  }

  root.WSStages = {
    SlotStage: SlotStage, DelayStage: DelayStage, ChorusStage: ChorusStage,
    PhaserStage: PhaserStage, ReverbStage: ReverbStage, createStage: createStage
  };
})(globalThis);
