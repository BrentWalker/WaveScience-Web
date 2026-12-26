// node tools/test.js : checks every stage without a browser.
require('../product/slots.js'); require('../product/stages.js'); require('../engine/engine-worklet.js');
const S = globalThis.WSStages, P = globalThis.WSProduct, B = 128;
let fails = 0;
const ok = (n, c, info) => { if (!c) fails++; console.log((c ? 'ok   ' : 'FAIL ') + n + (info !== undefined ? '  ' + info : '')); };
function run(st, L, R, hook) {
  for (let o = 0; o + B <= L.length; o += B) { if (hook) hook(o); st.process(L.subarray(o, o + B), R.subarray(o, o + B), B, { left: null }); }
}
const rms = (a, s, e) => { let x = 0; for (let i = s; i < e; i++) x += a[i] * a[i]; return Math.sqrt(x / (e - s)); };
const db = v => 20 * Math.log10(v + 1e-12);
const names = ['delay', 'chorus', 'phaser', 'reverb'];
let seed = 1; const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };

for (const sr of [44100, 48000, 96000]) {
  console.log('--- ' + sr);
  for (let s = 0; s < 4; s++) {
    // Bypass at y = 0
    let st = S.createStage(s); st.prepare(sr, B);
    const src = Float32Array.from({ length: B * 200 }, rnd), l = src.slice(), r = src.slice();
    st.setPosition(0.5, 0); run(st, l, r);
    ok(names[s] + ' bypass exact', l.every((v, i) => v === src[i]));
    // Torture: loud noise, jumping controls, all modes
    st = S.createStage(s); st.prepare(sr, B);
    const N = B * Math.floor(sr * 4 / B), tl = Float32Array.from({ length: N }, rnd), tr = Float32Array.from({ length: N }, rnd);
    let c = 0; run(st, tl, tr, () => { if (c++ % 7 === 0) { st.setPosition(Math.abs(rnd()), Math.abs(rnd())); st.setAux(1); st.setMode(c % 3); } });
    let pk = 0, bad = 0; for (const v of tl) { if (!Number.isFinite(v)) bad++; pk = Math.max(pk, Math.abs(v)); }
    ok(names[s] + ' torture finite', !bad && pk < 30, 'peak ' + pk.toFixed(2));
    // Level and mode-switch clicks. 220 Hz sine; biggest second difference
    // around the switch against steady state.
    for (let m = 0; m < 3; m++) {
      st = S.createStage(s); st.prepare(sr, B); st.setMode(m); st.setAux(P.slots[s].aux ? P.slots[s].aux.def : 0); st.setPosition(0.5, 0.5);
      const n2 = B * Math.floor(sr * 3 / B), f = 220, a = new Float32Array(n2), b = new Float32Array(n2);
      for (let i = 0; i < n2; i++) a[i] = b[i] = 0.25 * Math.sin(2 * Math.PI * f * i / sr);
      const sw = B * Math.floor(sr * 2 / B);
      run(st, a, b, o => { if (o === sw) st.setMode((m + 1) % 3); });
      const d2 = (s0, e) => { let q = 0; for (let i = s0; i < e; i++) q = Math.max(q, Math.abs(a[i] - 2 * a[i - 1] + a[i - 2])); return q; };
      const at = d2(sw, sw + sr * 0.3 | 0), sine = 0.25 * Math.pow(2 * Math.PI * f / sr, 2);
      ok(names[s] + ' mode ' + m + '->' + (m + 1) % 3 + ' click free', at < 0.0025, 'peak curvature ' + at.toFixed(5) + ' (sine alone ' + sine.toFixed(5) + ')');
    }
  }
  // Echo timing and feedback, digital
  let st = S.createStage(0); st.prepare(sr, B); st.setAux(0.5 / 0.95); st.setPosition(Math.log(12.5) / Math.log(60), 0.5); st.reset();
  let l = new Float32Array(B * Math.ceil(sr / B)), r = l.slice(); l[0] = r[0] = 0.5; run(st, l, r);
  const e1 = l.subarray(sr * 0.2 | 0, sr * 0.3 | 0), e2 = l.subarray(sr * 0.45 | 0, sr * 0.55 | 0);
  const argmax = a => a.reduce((b, v, i) => Math.abs(v) > Math.abs(a[b]) ? i : b, 0);
  const t1 = ((sr * 0.2 | 0) + argmax(e1)) / sr;
  ok('delay 250 ms echo', Math.abs(t1 - 0.25) < 0.0002, (t1 * 1000).toFixed(2) + ' ms, second/first ' + (Math.max(...e2) / Math.max(...e1)).toFixed(2));
  // Ping-pong sides
  st = S.createStage(0); st.prepare(sr, B); st.setMode(2); st.setAux(0.5); st.setPosition(Math.log(12.5) / Math.log(60), 0.5); st.reset();
  const settle = new Float32Array(B * Math.ceil(sr / B)); run(st, settle, settle.slice());
  l = new Float32Array(B * Math.ceil(sr / B)); r = l.slice(); for (let i = 0; i < 200; i++) l[i] = r[i] = 0.4 * Math.sin(i / 5); run(st, l, r);
  const w = (a, t) => rms(a, sr * t | 0, sr * (t + 0.03) | 0);
  ok('ping-pong bounces', w(l, 0.249) > 20 * w(r, 0.249) && w(r, 0.499) > 20 * w(l, 0.499));
  // Reverb RT60 from the -5..-35 dB slope
  for (let m = 0; m < 3; m++) for (const a of [0.3, 0.5, 0.75]) {
    st = S.createStage(3); st.prepare(sr, B); st.setMode(m); st.setAux(a); st.setPosition(0.5, 1); st.reset();
    const rt = P.map.decaySec(a), N = B * Math.ceil(sr * Math.max(1, rt * 1.2) / B);
    l = new Float32Array(N); r = l.slice(); for (let i = 0; i < 0.01 * sr; i++) l[i] = r[i] = 0.5 * rnd(); run(st, l, r);
    const E = new Float64Array(N + 1); for (let i = N - 1; i >= 0; i--) E[i] = E[i + 1] + l[i] * l[i];
    const find = d => { let i = 0; while (i < N && 10 * Math.log10(E[i] / E[0]) > d) i++; return i / sr; };
    const got = 2 * (find(-35) - find(-5));
    ok('reverb ' + ['room', 'plate', 'hall'][m] + ' decay', got > rt * 0.5 && got < rt * 1.25, 'set ' + rt.toFixed(2) + ' s, measured ' + got.toFixed(2) + ' s');
  }
  // Wet level against dry on steady noise
  for (let s = 0; s < 4; s++) for (let m = 0; m < 3; m++) {
    st = S.createStage(s); st.prepare(sr, B); st.setMode(m); st.setAux(0.45); st.setPosition(0.5, s === 0 || s === 3 ? 1 : 0.7); st.reset();
    const N = B * Math.floor(sr * 4 / B); l = new Float32Array(N); r = l.slice(); for (let i = 0; i < N; i++) { l[i] = 0.2 * rnd(); r[i] = 0.7 * l[i] + 0.06 * rnd(); }
    const d = rms(l, N / 2, N); run(st, l, r);
    console.log('     level ' + names[s] + ' ' + m + '  ' + (db(rms(l, N / 2, N)) - db(d)).toFixed(1) + ' / ' + (db(rms(r, N / 2, N)) - db(d)).toFixed(1) + ' dB');
  }
  // Whole engine CPU
  const en = new WSEngine(sr); en.params.slots.forEach(p => { p.y = 0.5; });
  const iL = Float32Array.from({ length: B }, () => 0.3 * rnd()), oL = new Float32Array(B), oR = new Float32Array(B);
  const t0 = process.hrtime.bigint(); for (let i = 0; i < 5 * sr / B; i++) en.process(iL, iL, null, null, oL, oR, B);
  const cpu = Number(process.hrtime.bigint() - t0) / 5e9 * 100;
  ok('engine cpu', cpu < 40, cpu.toFixed(1) + '% of real time');
}
console.log(fails ? fails + ' FAILED' : 'all passed'); process.exit(fails ? 1 : 0);
