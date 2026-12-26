// Approved Wave Science apparatus (flat navy, 140 x 170) and mode glyphs
// (16 x 16). The cradle and ripple tank move while audio plays. The forks
// and prism are static for now; they will react to audio later.
(function (root) {
  'use strict';
  const N = '#313043';
  const glyphs = {
    delay: [
      '<path d="M1 12H5V5H11V12H15"/>',
      '<circle cx="4.5" cy="8" r="3"/><circle cx="11.5" cy="8" r="3"/><path d="M4.5 11H11.5"/>',
      '<circle cx="2.5" cy="12" r="1.3"/><circle cx="13.5" cy="12" r="1.3"/><path d="M3.5 10.5L8 4L12.5 10.5"/>'],
    chorus: [
      '<path d="M1 8Q4.5 2 8 8T15 8"/>',
      '<path d="M1 6Q4.5 1 8 6T15 6"/><path d="M1 10Q4.5 5 8 10T15 10" opacity=".7"/><path d="M1 14Q4.5 9 8 14T15 14" opacity=".45"/>',
      '<path d="M1 8Q2.75 4 4.5 8T8 8T11.5 8T15 8"/>'],
    phaser: [
      '<path d="M1 5H5L6.5 11L8 5H15"/>',
      '<path d="M1 5H3L4.5 11L6 5H10L11.5 11L13 5H15"/>',
      '<path d="M1 5L2.5 11L4 5L5.5 11L7 5L8.5 11L10 5L11.5 11L13 5L14.5 11"/>'],
    reverb: [
      '<rect x="4" y="5" width="8" height="8" rx="1"/>',
      '<rect x="1.5" y="6.5" width="13" height="3.5" rx="1"/>',
      '<path d="M2 14V8Q8 1 14 8V14"/>']
  };

  // Each apparatus: svg(colour), then tick(el, dt, s) per frame.
  // s = { x, y, aux, mode, colour, playing, level, mem }
  const map = root.WSProduct.map;
  const apparatus = {
    delay: {
      svg: () => '<rect x="6" y="156" width="128" height="12" rx="3" fill="' + N + '"/>' +
        '<rect x="16" y="36" width="6" height="122" fill="' + N + '"/><rect x="118" y="36" width="6" height="122" fill="' + N + '"/>' +
        '<rect x="14" y="32" width="112" height="8" rx="3" fill="' + N + '"/>' +
        [34, 52, 70, 88, 106].map(x => '<g data-b data-x="' + x + '" transform="translate(' + x + ' 40)"><line y2="82" stroke="' + N +
          '" stroke-width="2.5"/><circle cy="83" r="9" fill="' + N + '"/></g>').join(''),
      // One click per echo: half a swing lasts one delay time. Feedback
      // sets how high it swings.
      tick(el, dt, s) {
        const T = Math.max(0.36, 2 * map.delayMs(s.x) / 1000);
        s.mem.ph = ((s.mem.ph || 0) + dt / T) % 1;
        const want = s.playing && s.y > 0 ? 10 + 32 * s.aux : 0;
        s.mem.a = (s.mem.a || 0) + (want - (s.mem.a || 0)) * Math.min(1, dt * 3);
        const q = s.mem.a * Math.sin(2 * Math.PI * s.mem.ph), b = el.querySelectorAll('[data-b]');
        const set = (i, r) => b[i].setAttribute('transform', 'translate(' + b[i].dataset.x + ' 40) rotate(' + r.toFixed(2) + ')');
        set(0, Math.max(0, q)); set(4, Math.min(0, q));
        const inner = s.mode === 2 ? 0.15 : 0;
        set(1, Math.max(0, q) * inner); set(3, Math.min(0, q) * inner);
      }
    },
    chorus: {
      svg: c => {
        const fork = (cx, top) => '<path fill="none" stroke="' + N + '" stroke-width="8" stroke-linecap="round" d="M' + (cx - 11) + ' ' + top + 'V100Q' +
          (cx - 11) + ' 114 ' + cx + ' 114Q' + (cx + 11) + ' 114 ' + (cx + 11) + ' 100V' + top + 'M' + cx + ' 114V146"/>';
        return '<rect x="12" y="146" width="116" height="22" rx="3" fill="' + N + '"/><circle cx="70" cy="157" r="5" fill="' + c + '"/>' +
          fork(46, 48) + fork(94, 64) +
          '<path d="M18 50Q11 62 18 74M122 66Q129 78 122 90" fill="none" stroke="' + N + '" stroke-width="3" stroke-linecap="round"/>';
      },
      tick() {}
    },
    phaser: {
      svg: () => '<rect x="36" y="146" width="68" height="14" rx="3" fill="' + N + '"/><rect x="58" y="134" width="24" height="14" fill="' + N + '"/>' +
        '<line x1="-4" y1="106" x2="50" y2="98" stroke="' + N + '" stroke-width="4" stroke-linecap="round"/>' +
        '<path d="M70 52L30 130H110Z" fill="' + N + '" stroke="' + N + '" stroke-width="4" stroke-linejoin="round"/><g data-r></g>',
      tick(el, dt, s) {
        if (s.mem.mode === s.mode) return;
        s.mem.mode = s.mode;
        const n = [3, 5, 7][s.mode]; let h = '';
        for (let i = 0; i < n; i++) {
          const k = i / (n - 1) - 0.5, a = (-4 + k * 26) * Math.PI / 180;
          h += '<line x1="92" y1="99" x2="' + (92 + Math.cos(a) * 44).toFixed(1) + '" y2="' + (99 + Math.sin(a) * 44).toFixed(1) +
            '" stroke="' + N + '" stroke-width="3" stroke-linecap="round" opacity="' + (1 - Math.abs(k) * 1.1).toFixed(2) + '"/>';
        }
        el.querySelector('[data-r]').innerHTML = h;
      }
    },
    reverb: {
      svg: () => '<rect x="26" y="138" width="8" height="28" rx="2" fill="' + N + '"/><rect x="106" y="138" width="8" height="28" rx="2" fill="' + N + '"/>' +
        '<rect x="12" y="124" width="116" height="20" fill="' + N + '"/><ellipse cx="70" cy="144" rx="58" ry="7" fill="' + N + '"/>' +
        '<ellipse cx="70" cy="124" rx="58" ry="15" fill="' + N + '"/><clipPath id="tank"><ellipse cx="70" cy="124" rx="53" ry="12"/></clipPath>' +
        '<g data-r clip-path="url(#tank)"></g><rect x="65" y="18" width="10" height="40" rx="3" fill="' + N + '"/>' +
        '<circle cx="70" cy="18" r="10" fill="' + N + '"/><circle data-d cx="70" cy="64" r="4" fill="' + N + '"/>',
      // A hit in the audio releases a drop. Size sets how far the rings
      // spread, decay how long they last.
      tick(el, dt, s) {
        const m = s.mem;
        if (!m.rings) { m.rings = []; m.drop = -1; m.slow = 0; m.wait = 0; }
        m.slow += (s.level - m.slow) * Math.min(1, dt * 4);
        m.wait -= dt;
        if (s.playing && s.y > 0 && m.drop < 0 && m.wait <= 0 && s.level > 0.05 && s.level > m.slow * 1.15) { m.drop = 0; m.wait = 0.45; }
        const d = el.querySelector('[data-d]');
        if (m.drop >= 0) {
          m.drop += dt / 0.22;
          d.setAttribute('cy', (64 + 58 * Math.min(1, m.drop * m.drop)).toFixed(1));
          if (m.drop >= 1) { m.drop = -1; m.rings.push(0); }
        } else d.setAttribute('cy', 64);
        const R = 20 + 40 * s.x, fade = 0.35 + map.decaySec(s.aux) / 4;
        let h = '';
        m.rings = m.rings.map(a => a + dt).filter(a => Math.exp(-a / fade) > 0.04).slice(-7);
        m.rings.forEach(a => {
          const r = R * (1 - Math.exp(-a * 60 / R));
          h += '<ellipse cx="70" cy="124" rx="' + r.toFixed(1) + '" ry="' + (r * 0.24).toFixed(1) + '" fill="none" stroke="' + s.colour +
            '" stroke-width="2.2" opacity="' + Math.exp(-a / fade).toFixed(2) + '"/>';
        });
        if (h || m.had) el.querySelector('[data-r]').innerHTML = h;
        m.had = !!h;
      }
    }
  };
  root.WSIcons = { apparatus: apparatus, glyphs: glyphs };
})(window);
