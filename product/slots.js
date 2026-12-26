// Wave Science product layer: what each pad means.
//
// Mirrors src/product/ProductSlots.cpp in the JUCE repo. Loaded twice: by the
// page (labels, readouts) and inside the audio worklet (defaults), so the two
// can never drift.
//
// Positions are 0..1 on both axes. X = 0 is the left edge, Y = 0 the bottom.
// "aux" is the one addition to the shared slot contract: the small slider
// under the mode switch (delay feedback, reverb decay). Slots without one
// leave it null.

(function (root) {
  'use strict';

  function log(v, a, b) { return a * Math.pow(b / a, v); }
  function pct(v) { return Math.round(v * 100) + '%'; }

  function delayMs(x) { return log(x, 20, 1200); }
  function feedback(a) { return 0.95 * a; }
  function chorusHz(x) { return log(x, 0.05, 5); }
  function phaserHz(x) { return log(x, 0.02, 5); }
  function decaySec(a) { return log(a, 0.2, 12); }

  function fmtMs(x) {
    var ms = delayMs(x);
    return ms >= 1000 ? (ms / 1000).toFixed(2) + ' s' : Math.round(ms) + ' ms';
  }

  var slots = [
    {
      key: 'delay', name: 'Delay', title: 'Delay', colour: '#3E7BA3',
      xAxisName: 'time', yAxisName: 'amount',
      defaultX: 0.55, defaultY: 0, defaultMode: 0,
      bipolarX: false, bipolarY: false,
      modeNames: ['digital delay', 'tape delay', 'ping-pong'],
      formatX: fmtMs, formatY: pct,
      aux: { name: 'feedback', def: 0.4, format: function (a) { return Math.round(feedback(a) * 100) + '%'; } }
    },
    {
      key: 'chorus', name: 'Chorus', title: 'Chorus', colour: '#5797BE',
      xAxisName: 'rate', yAxisName: 'depth',
      defaultX: 0.55, defaultY: 0, defaultMode: 0,
      bipolarX: false, bipolarY: false,
      modeNames: ['classic chorus', 'ensemble', 'vibrato'],
      formatX: function (x) { return chorusHz(x).toFixed(2) + ' Hz'; }, formatY: pct,
      aux: null
    },
    {
      key: 'phaser', name: 'Phaser', title: 'Phaser', colour: '#7EB3D2',
      xAxisName: 'rate', yAxisName: 'depth',
      defaultX: 0.45, defaultY: 0, defaultMode: 1,
      bipolarX: false, bipolarY: false,
      modeNames: ['4 stage phase', '8 stage phase', '12 stage phase'],
      formatX: function (x) { return phaserHz(x).toFixed(2) + ' Hz'; }, formatY: pct,
      aux: null
    },
    {
      key: 'reverb', name: 'Reverb', title: 'Reverb', colour: '#A4D0E0',
      xAxisName: 'size', yAxisName: 'amount',
      defaultX: 0.6, defaultY: 0, defaultMode: 2,
      bipolarX: false, bipolarY: false,
      modeNames: ['room verb', 'plate verb', 'hall verb'],
      formatX: pct, formatY: pct,
      aux: { name: 'decay', def: 0.5, format: function (a) { return decaySec(a).toFixed(1) + ' s'; } }
    }
  ];

  // Factory presets: [x, y, mode, aux] per slot. null = init.
  var presets = [
    { name: 'init', slots: null },
    { name: 'dub throw', slots: [[0.786, 0.42, 1, 0.68], [0.3, 0, 0, null], [0.2, 0, 0, null], [0.5, 0.2, 1, 0.52]] },
    { name: 'wide air', slots: [[0.55, 0, 0, 0.4], [0.5, 0.7, 1, null], [0.3, 0.35, 2, null], [0.85, 0.36, 2, 0.68]] },
    { name: 'slapback', slots: [[0.42, 0.32, 0, 0.12], [0.5, 0, 0, null], [0.4, 0, 0, null], [0.3, 0.18, 0, 0.25]] }
  ];

  root.WSProduct = {
    name: 'Wave Science',
    subtitle: 'wave motion send bus',
    version: 'web 0.1',
    SlotsReorderable: false,
    HasSidechain: false,
    slots: slots,
    presets: presets,
    map: { delayMs: delayMs, feedback: feedback, chorusHz: chorusHz, phaserHz: phaserHz, decaySec: decaySec }
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
