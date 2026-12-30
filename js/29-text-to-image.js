
    // ── Text to image (built in, fully offline) ───────────────────────────────
    // Turns a short description into a picture with ordinary drawing code. It is
    // NOT an AI model: it knows a fixed list of things, places, colours, patterns
    // and styles, arranges them, and says which words it didn't understand. That
    // is what lets it work instantly with no download and no connection.
    //
    //   TextToImage.generate('three red flowers at sunset', { width, height, style, seed })
    //     -> { canvas, unknown: ['words', 'it', 'skipped'], drew: 'three flowers, sunset' }
    //
    // To teach it a new thing, add an entry to THINGS. Each draws itself in a box
    // from -50 to 50 with its feet at y = 50, using the pen `p`:
    //   p.fill(colour, path => {...})   a part of the thing
    //   p.cut(colour, path => {...})    a detail on top (eyes, windows); knocked out
    //                                   of silhouettes so it survives as a hole
    //   p.line(colour, width, path => {...})
    (function () {
      const TAU = Math.PI * 2;
      function rng(seed) {
        let a = seed >>> 0;
        return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
      }
      const hash = (s) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

      // ── Colours ───────────────────────────────────────────────────────────
      const COLOURS = { red: '#d8433b', orange: '#ec8a2e', yellow: '#f4c93c', green: '#4c9f50', blue: '#3b7dd8', purple: '#8250c4', violet: '#8250c4',
        pink: '#ee86ae', brown: '#8a5a3a', black: '#23262b', white: '#f6f4ee', grey: '#8d949d', gray: '#8d949d', gold: '#d9a635', golden: '#d9a635',
        silver: '#b9c1ca', teal: '#2a9d8f', turquoise: '#3cc0b8', cyan: '#3ec3dd', navy: '#26406f', lime: '#9ccc3c', cream: '#f1e6c8', copper: '#c2895f',
        maroon: '#7d2a35', magenta: '#cf3f9b', beige: '#dfcfae', tan: '#c8a377', indigo: '#4b4fae', lavender: '#b7a4de', peach: '#f6b48f' };
      const rgb = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
      const hex = (c) => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
      const mix = (a, b, t) => { const x = rgb(a), y = rgb(b); return hex(x.map((v, i) => v + (y[i] - v) * t)); };
      const dark = (c, t) => mix(c, '#10131a', t == null ? 0.28 : t), light = (c, t) => mix(c, '#ffffff', t == null ? 0.35 : t);

      // ── Path helpers ──────────────────────────────────────────────────────
      const circle = (x, y, r) => (c) => { c.moveTo(x + r, y); c.arc(x, y, r, 0, TAU); };
      const oval = (x, y, rx, ry, rot) => (c) => { c.moveTo(x + rx * Math.cos(rot || 0), y + rx * Math.sin(rot || 0)); c.ellipse(x, y, rx, ry, rot || 0, 0, TAU); };
      // Always wound the same way, so overlapping pieces add up instead of cancelling out.
      const poly = (...pts) => (c) => { if (pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) < 0) pts.reverse(); pts.forEach((p, i) => i ? c.lineTo(p[0], p[1]) : c.moveTo(p[0], p[1])); c.closePath(); };
      const box = (x, y, w, h, r) => (c) => { r ? c.roundRect(x, y, w, h, r) : c.rect(x, y, w, h); };
      const all = (...f) => (c) => f.forEach(g => g(c));
      const curve = (d) => { const p = new Path2D(d); return (c) => c.addPath(p); };
      const spikes = (n, R, r, a0) => poly(...Array.from({ length: n * 2 }, (_, i) => { const a = (a0 == null ? -Math.PI / 2 : a0) + i * Math.PI / n, q = i % 2 ? r : R; return [Math.cos(a) * q, Math.sin(a) * q]; }));
      const petals = (p, col, n, d, rx, ry, y) => { for (let i = 0; i < n; i++) { const a = i / n * TAU; p.fill(col, oval(Math.cos(a) * d, y + Math.sin(a) * d, rx, ry, a)); } };
      const eyes = (p, x, y, r) => p.cut('#1d2026', all(circle(-x, y, r), circle(x, y, r)));

      // size: height relative to a person (1). place: 'sky' | 'water' | ground.
      const THINGS = {
        tree: { size: 1.7, col: 'green', draw(p, c) { p.fill('#7a5135', poly([-6, 50], [6, 50], [4, 5], [-4, 5])); p.fill(c, all(circle(-17, 0, 19), circle(17, 0, 19), circle(0, -22, 25), circle(0, 0, 20))); } },
        pine: { size: 1.8, col: '#2f7150', draw(p, c) { p.fill('#7a5135', box(-5, 34, 10, 16)); [[36, 38, 5], [30, 17, -14], [22, -5, -48]].forEach(([w, b, t], i) => p.fill(i % 2 ? light(c, .1) : c, poly([-w, b], [w, b], [0, t]))); } },
        palm: { size: 1.7, col: 'green', draw(p, c) { p.fill('#98704a', curve('M-7 50Q0 10 2 -18L8 -18Q9 15 5 50Z')); [-2.9, -2.3, -1.2, -.4, .1, 3.3].forEach(a => p.fill(c, (k) => { const x = 5 + Math.cos(a) * 40, y = -20 + Math.sin(a) * 26 + 10; k.moveTo(5, -20); k.quadraticCurveTo(5 + Math.cos(a) * 22, -40 + Math.sin(a) * 16, x, y); k.quadraticCurveTo(5 + Math.cos(a) * 18, -24 + Math.sin(a) * 12, 5, -20); })); } },
        cactus: { size: 1, col: 'green', draw(p, c) { p.fill(c, all(box(-9, -45, 18, 95, 9), box(-33, -18, 12, 34, 6), box(-30, 6, 26, 11, 5), box(21, -28, 12, 34, 6), box(4, -4, 27, 11, 5))); } },
        flower: { size: .55, col: 'red', draw(p, c) { p.line('#3f8a48', 4, k => { k.moveTo(0, 50); k.quadraticCurveTo(5, 20, 0, -15); }); p.fill('#4c9f50', oval(12, 28, 13, 5, -.5)); petals(p, c, 6, 17, 14, 9, -20); p.cut('#f4c93c', circle(0, -20, 9)); } },
        sunflower: { size: .9, col: 'yellow', draw(p, c) { p.line('#3f8a48', 5, k => { k.moveTo(0, 50); k.lineTo(0, -10); }); p.fill('#4c9f50', oval(14, 26, 14, 6, -.5)); petals(p, c, 14, 21, 11, 5, -20); p.cut('#6b4226', circle(0, -20, 15)); } },
        tulip: { size: .55, col: 'pink', draw(p, c) { p.line('#3f8a48', 4, k => { k.moveTo(0, 50); k.lineTo(0, -8); }); p.fill('#4c9f50', curve('M0 48Q-26 30 -20 0Q-4 20 0 48Z')); p.fill(c, curve('M-19 -44L-8 -30L0 -48L8 -30L19 -44Q24 -6 0 -6Q-24 -6 -19 -44Z')); } },
        leaf: { size: .5, col: 'green', draw(p, c) { p.fill(c, curve('M0 50Q-46 10 0 -48Q46 10 0 50Z')); p.cut(dark(c), curve('M-1.5 46L-1.5 -34L1.5 -34L1.5 46Z')); } },
        mushroom: { size: .45, col: 'red', draw(p, c) { p.fill('#f1e6c8', curve('M-11 0Q-8 25 -14 50L14 50Q8 25 11 0Z')); p.fill(c, curve('M-44 6Q-42 -46 0 -46Q42 -46 44 6Q0 16 -44 6Z')); p.cut('#f6f4ee', all(circle(-20, -14, 7), circle(8, -28, 8), circle(24, -8, 5))); } },
        sun: { size: .9, col: 'yellow', place: 'sky', draw(p, c) { p.fill(light(c, .2), spikes(14, 48, 33)); p.fill(c, circle(0, 0, 29)); } },
        moon: { size: .8, col: '#f1e6c8', place: 'sky', draw(p, c) { p.fill(c, curve('M12 -44A45 45 0 1 0 40 26A36 36 0 0 1 12 -44Z')); } },
        star: { size: .35, col: 'yellow', place: 'sky', draw(p, c) { p.fill(c, spikes(5, 48, 20)); } },
        cloud: { size: .6, col: 'white', place: 'sky', draw(p, c) { p.fill(c, all(circle(-24, 8, 17), circle(-4, -8, 23), circle(22, 4, 19), box(-28, 4, 54, 21, 10))); } },
        rainbow: { size: 2, col: null, place: 'sky', draw(p, c) { ['#d8433b', '#ec8a2e', '#f4c93c', '#4c9f50', '#3b7dd8', '#8250c4'].forEach((k, i) => p.line(c || k, 5.2, q => q.arc(0, 30, 48 - i * 5, Math.PI, 0))); } },
        lightning: { size: .9, col: 'yellow', place: 'sky', draw(p, c) { p.fill(c, poly([8, -50], [-26, 6], [-3, 6], [-12, 50], [28, -12], [4, -12], [22, -50])); } },
        snowflake: { size: .35, col: '#bfe3f5', place: 'sky', draw(p, c) { for (let i = 0; i < 6; i++) { const a = i * TAU / 6, u = (r, w) => [Math.cos(a + w) * r, Math.sin(a + w) * r]; p.line(c, 6, k => { k.moveTo(0, 0); k.lineTo(...u(46, 0)); k.moveTo(...u(24, 0)); k.lineTo(...u(38, .38)); k.moveTo(...u(24, 0)); k.lineTo(...u(38, -.38)); }); } } },
        mountain: { size: 2.6, col: '#6d7f95', back: true, draw(p, c) { p.fill(c, poly([-60, 50], [-10, -46], [8, -18], [22, -34], [62, 50])); p.cut('#f6f4ee', poly([-10, -46], [-22, -22], [-12, -27], [-6, -18], [0, -27], [3, -25])); } },
        house: { size: 1.6, col: 'cream', draw(p, c) { p.fill('#8a5a3a', box(18, -40, 10, 24)); p.fill(c, box(-36, -6, 72, 56)); p.fill('#b5483c', poly([-46, -4], [0, -46], [46, -4])); p.cut('#6b4226', box(-8, 18, 16, 32)); p.cut('#8cc6e8', all(box(-29, 6, 14, 14), box(15, 6, 14, 14))); } },
        castle: { size: 2.2, col: 'grey', draw(p, c) { p.fill(c, all(box(-46, -30, 20, 80), box(26, -30, 20, 80), box(-28, -4, 56, 54))); p.fill(c, k => { for (let i = 0; i < 5; i++) k.rect(-28 + i * 12.5, -12, 7, 9); }); p.fill('#b5483c', all(poly([-50, -30], [-36, -50], [-22, -30]), poly([22, -30], [36, -50], [50, -30]))); p.cut('#4a3527', curve('M-10 50L-10 28A10 10 0 0 1 10 28L10 50Z')); p.cut('#2b3340', all(box(-39, -14, 6, 14, 3), box(33, -14, 6, 14, 3))); } },
        lighthouse: { size: 2, col: 'red', draw(p, c) { p.fill('#f6f4ee', poly([-17, 50], [17, 50], [10, -24], [-10, -24])); p.fill(c, all(poly([-16, 38], [16, 38], [14.5, 20], [-14.5, 20]), poly([-13, 2], [13, 2], [11.5, -12], [-11.5, -12]))); p.fill('#f4c93c', box(-8, -38, 16, 14)); p.fill(dark(c), poly([-12, -38], [12, -38], [0, -50])); } },
        car: { size: .8, wide: 1.5, col: 'red', draw(p, c) { p.fill(c, curve('M-50 30L-50 12Q-49 4 -36 2L-22 -16Q-19 -19 -14 -19L14 -19Q20 -19 24 -15L36 2Q50 4 50 14L50 30Z')); p.cut('#bfe0f2', all(poly([-28, 1], [-17, -13], [-3, -13], [-3, 1]), poly([3, 1], [3, -13], [15, -13], [27, 1]))); p.fill('#23262b', all(circle(-28, 32, 12), circle(28, 32, 12))); p.cut('#b9c1ca', all(circle(-28, 32, 5), circle(28, 32, 5))); } },
        boat: { size: 1.2, col: 'red', place: 'water', draw(p, c) { p.fill('#7a5135', box(-2, -46, 4, 70)); p.fill('#f6f4ee', poly([4, -42], [4, 14], [40, 14])); p.fill('#dfe6ec', poly([-4, -34], [-4, 14], [-32, 14])); p.fill(c, curve('M-48 20L48 20Q40 46 24 46L-26 46Q-42 44 -48 20Z')); } },
        plane: { size: .8, wide: 1.4, col: 'white', place: 'sky', draw(p, c) { p.fill(dark(c, .15), poly([-6, -4], [-24, -40], [-12, -40], [16, -4])); p.fill(dark(c, .2), poly([-44, -4], [-50, -26], [-40, -26], [-28, -4])); p.fill(c, curve('M-48 -6L26 -12Q48 -10 50 0Q46 10 26 10L-34 8Q-46 4 -48 -6Z')); p.fill(dark(c, .15), poly([-2, 4], [-20, 36], [-8, 36], [22, 4])); p.cut('#6fb1da', all(circle(30, -3, 3.5), circle(19, -3, 3), circle(9, -3, 3), circle(-1, -3, 3))); } },
        rocket: { size: 1.4, col: 'red', place: 'sky', draw(p, c) { p.fill('#ec8a2e', poly([-9, 32], [9, 32], [0, 52])); p.fill(c, all(poly([-14, 6], [-32, 36], [-12, 30]), poly([14, 6], [32, 36], [12, 30]))); p.fill('#eef1f4', curve('M0 -50Q20 -22 14 32L-14 32Q-20 -22 0 -50Z')); p.fill(c, curve('M0 -50Q9 -38 12.5 -24L-12.5 -24Q-9 -38 0 -50Z')); p.cut('#3b7dd8', circle(0, -6, 7)); } },
        balloon: { size: 1, col: 'red', place: 'sky', draw(p, c) { p.line('#8d949d', 1.6, k => { k.moveTo(0, 16); k.quadraticCurveTo(8, 32, 0, 50); }); p.fill(c, all(oval(0, -16, 26, 32), poly([-5, 20], [5, 20], [0, 13]))); p.cut(light(c, .5), oval(-10, -28, 4, 8, .4)); } },
        robot: { size: 1, col: 'silver', draw(p, c) { p.line('#8d949d', 3, k => { k.moveTo(0, -38); k.lineTo(0, -48); }); p.fill('#d8433b', circle(0, -47, 4)); p.fill(dark(c, .15), all(box(-35, -4, 10, 32, 4), box(25, -4, 10, 32, 4), box(-16, 34, 11, 16, 2), box(5, 34, 11, 16, 2))); p.fill(c, all(box(-21, -38, 42, 30, 6), box(-23, -5, 46, 41, 5))); p.cut('#3ec3dd', all(circle(-9, -25, 5), circle(9, -25, 5))); p.cut('#2b3340', box(-10, -16, 20, 3)); p.cut('#f4c93c', box(-11, 6, 22, 14, 2)); } },
        person: { size: 1, col: 'blue', draw(p, c) { p.fill('#3a4252', all(box(-12, 18, 10, 32, 3), box(2, 18, 10, 32, 3))); p.fill(c, curve('M-13 -18Q0 -24 13 -18L26 10L19 14L12 0L13 22L-13 22L-12 0L-19 14L-26 10Z')); p.fill('#e3b38d', circle(0, -34, 13)); p.fill('#5b3a27', curve('M-14 -33Q-14 -50 0 -50Q14 -50 14 -33Q4 -42 -14 -33Z')); } },
        cat: { size: .5, col: 'orange', draw(p, c) { p.line(c, 7, k => { k.moveTo(20, 42); k.quadraticCurveTo(46, 36, 38, 6); }); p.fill(c, oval(0, 26, 23, 24)); p.fill(c, all(poly([-24, -22], [-21, -50], [-3, -36]), poly([24, -22], [21, -50], [3, -36]), oval(0, -18, 25, 21))); eyes(p, 9, -20, 3.6); p.cut('#e98b9a', poly([-3.5, -11], [3.5, -11], [0, -7])); } },
        dog: { size: .6, col: 'brown', draw(p, c) { p.line(c, 7, k => { k.moveTo(20, 34); k.quadraticCurveTo(40, 26, 38, 8); }); p.fill(c, oval(0, 27, 22, 23)); p.fill(c, oval(0, -18, 22, 23)); p.fill(dark(c), all(oval(-23, -16, 8, 19, .2), oval(23, -16, 8, 19, -.2))); p.fill(light(c, .45), oval(0, -6, 11, 9)); eyes(p, 8, -22, 3.4); p.cut('#1d2026', oval(0, -10, 4.5, 3.2)); } },
        rabbit: { size: .5, col: 'white', draw(p, c) { p.fill(c, all(oval(-10, -34, 6, 18, -.15), oval(10, -34, 6, 18, .15))); p.fill(c, oval(0, 28, 21, 22)); p.fill(c, circle(0, -8, 18)); eyes(p, 7, -10, 3); p.cut('#e98b9a', circle(0, -3, 2.6)); } },
        fish: { size: .5, wide: 1.3, col: 'orange', place: 'water', draw(p, c) { p.fill(dark(c, .15), poly([22, 0], [48, -24], [42, 0], [48, 24])); p.fill(dark(c, .15), curve('M-8 -18Q6 -40 18 -14Z')); p.fill(c, oval(-8, 0, 38, 23)); p.cut('#f6f4ee', circle(-28, -5, 6)); p.fill('#1d2026', circle(-29, -5, 3)); } },
        bird: { size: .4, col: 'blue', place: 'sky', draw(p, c) { p.fill('#ec8a2e', poly([-32, -14], [-50, -7], [-31, -4])); p.fill(dark(c, .2), poly([20, 6], [50, -4], [44, 20])); p.fill(c, all(oval(0, 8, 28, 19), circle(-20, -11, 14))); p.fill(dark(c, .22), curve('M-6 2Q14 -34 30 -30Q28 6 4 12Z')); p.cut('#1d2026', circle(-24, -13, 2.8)); } },
        butterfly: { size: .35, col: 'purple', place: 'sky', draw(p, c) { p.fill(c, all(oval(-22, -16, 23, 19, .5), oval(22, -16, 23, 19, -.5))); p.fill(light(c, .3), all(oval(-17, 18, 16, 14, -.5), oval(17, 18, 16, 14, .5))); p.fill('#2b3340', oval(0, 0, 4, 28)); p.cut('#f6f4ee', all(circle(-26, -18, 6), circle(26, -18, 6))); } },
        snowman: { size: 1, col: 'white', draw(p, c) { p.fill(c, circle(0, 28, 23)); p.fill(c, circle(0, -4, 17)); p.fill(c, circle(0, -28, 13)); p.fill('#23262b', all(box(-17, -41, 34, 4), box(-10, -56, 20, 16))); eyes(p, 5, -31, 2); p.cut('#ec8a2e', poly([0, -28], [14, -25], [0, -24])); p.fill('#d8433b', box(-13, -19, 26, 6, 3)); p.cut('#23262b', all(circle(0, -6, 2.2), circle(0, 4, 2.2))); } },
        heart: { size: .7, col: 'red', free: true, draw(p, c) { p.fill(c, curve('M0 46C-60 6 -52 -40 -24 -40C-10 -40 -2 -30 0 -22C2 -30 10 -40 24 -40C52 -40 60 6 0 46Z')); } },
        apple: { size: .4, col: 'red', draw(p, c) { p.fill(c, curve('M0 -18C-14 -28 -42 -22 -40 10C-38 38 -18 54 0 46C18 54 38 38 40 10C42 -22 14 -28 0 -18Z')); p.line('#6b4226', 5, k => { k.moveTo(0, -16); k.quadraticCurveTo(0, -32, 7, -42); }); p.fill('#4c9f50', oval(17, -34, 13, 6, -.4)); } },
        cake: { size: .6, col: 'pink', draw(p, c) { p.fill('#dfcfae', box(-40, 4, 80, 46, 5)); p.fill(c, curve('M-42 2Q-42 -10 -30 -10L30 -10Q42 -10 42 2L42 16Q34 28 26 16Q17 28 8 16Q0 28 -9 16Q-18 28 -27 16Q-36 28 -42 16Z')); p.fill('#3b7dd8', box(-3, -34, 6, 24)); p.fill('#f4c93c', curve('M0 -52Q9 -40 0 -36Q-9 -40 0 -52Z')); } },
        cup: { size: .4, col: 'blue', draw(p, c) { p.line(c, 7, k => k.arc(26, 8, 15, -1.4, 1.4)); p.fill(c, curve('M-34 -22L28 -22L24 40Q23 48 14 48L-20 48Q-29 48 -30 40Z')); p.cut('#6b4226', oval(-3, -20, 27, 5)); } },
        gift: { size: .5, col: 'red', draw(p, c) { p.fill(c, all(box(-36, -4, 72, 54, 3), box(-41, -18, 82, 16, 3))); p.cut('#f4c93c', box(-6, -18, 12, 68)); p.fill('#f4c93c', all(oval(-14, -30, 15, 9, .5), oval(14, -30, 15, 9, -.5))); } },
        umbrella: { size: .8, col: 'red', draw(p, c) { p.line('#6b4226', 4, k => { k.moveTo(0, -40); k.lineTo(0, 38); k.arc(8, 38, 8, Math.PI, 0, true); }); p.fill(c, curve('M-48 -2A48 44 0 0 1 48 -2Q36 -12 25 -2Q12 -12 0 -2Q-12 -12 -25 -2Q-36 -12 -48 -2Z')); } },
        crown: { size: .5, col: 'gold', free: true, draw(p, c) { p.fill(c, poly([-44, 34], [-46, -26], [-22, 4], [0, -40], [22, 4], [46, -26], [44, 34])); p.cut('#d8433b', all(circle(-22, 21, 5), circle(0, 21, 6), circle(22, 21, 5))); } },
        key: { size: .5, col: 'gold', free: true, draw(p, c) { p.fill(c, all(circle(0, -28, 20), box(-5, -12, 10, 62), box(4, 24, 16, 8), box(4, 38, 12, 8))); p.cut('#20242b', circle(0, -28, 9)); } },
        anchor: { size: .8, col: 'navy', free: true, draw(p, c) { p.line(c, 6, circle(0, -38, 8)); p.line(c, 9, k => { k.moveTo(0, -28); k.lineTo(0, 42); k.moveTo(-20, -16); k.lineTo(20, -16); k.moveTo(-38, 10); k.quadraticCurveTo(-32, 42, 0, 44); k.quadraticCurveTo(32, 42, 38, 10); }); } },
        gear: { size: .6, col: 'silver', free: true, draw(p, c) { p.fill(c, k => { for (let i = 0; i < 10; i++) { const a = i * TAU / 10; [[38, -.2], [48, -.12], [48, .12], [38, .2]].forEach(([r, w], j) => { const x = Math.cos(a + w) * r, y = Math.sin(a + w) * r; i || j ? k.lineTo(x, y) : k.moveTo(x, y); }); } k.closePath(); }); p.cut('#20242b', circle(0, 0, 15)); } },
        diamond: { size: .5, col: 'cyan', free: true, draw(p, c) { p.fill(c, poly([-28, -34], [28, -34], [48, -8], [0, 46], [-48, -8])); p.cut(light(c, .5), poly([-14, -8], [14, -8], [0, 38])); } },
        skull: { size: .6, col: 'cream', free: true, draw(p, c) { p.fill(c, all(circle(0, -10, 36), box(-19, 14, 38, 30, 6))); p.cut('#20242b', all(oval(-14, -6, 9, 10), oval(14, -6, 9, 10), poly([0, 7], [-5, 17], [5, 17]))); p.cut('#20242b', all(box(-9, 28, 2.5, 14), box(-1, 28, 2.5, 14), box(7, 28, 2.5, 14))); } },
        foot: { size: .8, col: '#e3b38d', free: true, draw(p, c) { p.fill(c, curve('M-6 50C-24 50 -22 26 -17 8C-13 -8 -30 -14 -27 -26C-22 -36 18 -40 26 -22C32 -6 20 6 18 22C17 38 10 50 -6 50Z')); p.fill(c, all(oval(-20, -38, 9, 11), circle(-4, -44, 6), circle(8, -42, 5.2), circle(18, -37, 4.6), circle(26, -30, 4))); } },
        shoe: { size: .4, wide: 1.4, col: 'blue', draw(p, c) { p.fill(c, curve('M-46 30L-46 -26Q-32 -18 -18 -28L6 -4Q22 8 40 10Q50 14 49 30Z')); p.fill('#f6f4ee', box(-48, 30, 98, 10, 4)); p.line('#f6f4ee', 3.5, k => { [[-12, -18], [-3, -9], [7, -1]].forEach(([x, y]) => { k.moveTo(x, y); k.lineTo(x - 10, y + 8); }); }); } },
        fire: { size: .7, col: 'orange', draw(p, c) { p.fill(c, curve('M0 -50C10 -24 36 -12 30 20C27 42 12 50 0 50C-16 50 -32 38 -30 16C-28 0 -16 -6 -14 -22C-6 -16 -2 -10 -2 0C6 -14 6 -32 0 -50Z')); p.cut('#f4c93c', curve('M2 6C12 18 17 26 13 36C10 46 -10 46 -13 35C-15 24 -2 22 2 6Z')); } }
      };
      const SYNONYMS = { trees: 'tree', oak: 'tree', forest: '@forest', wood: '@wood', pinetree: 'pine', fir: 'pine', christmas: 'pine', palmtree: 'palm', rose: 'flower', daisy: 'flower', blossom: 'flower',
        toadstool: 'mushroom', bolt: 'lightning', hill: 'mountain', home: 'house', cottage: 'house', hut: 'house', building: '@city', truck: 'car', vehicle: 'car', van: 'car', ship: 'boat', sailboat: 'boat', yacht: 'boat',
        aeroplane: 'plane', airplane: 'plane', jet: 'plane', aircraft: 'plane', spaceship: 'rocket', android: 'robot', man: 'person', woman: 'person', people: 'person', boy: 'person', girl: 'person', child: 'person', children: 'person', kid: 'person', men: 'person', women: 'person',
        kitten: 'cat', puppy: 'dog', bunny: 'rabbit', hare: 'rabbit', mug: 'cup', coffee: 'cup', tea: 'cup', present: 'gift', parcel: 'gift', cog: 'gear', gem: 'diamond', jewel: 'diamond', feet: 'foot', footprint: 'foot', insole: 'foot', sole: 'foot',
        trainer: 'shoe', sneaker: 'shoe', boot: 'shoe', flame: 'fire', campfire: 'fire', leaves: 'leaf', fishes: 'fish', cacti: 'cactus', butterflies: 'butterfly', love: 'heart', birthday: 'cake', cupcake: 'cake',
        sunset: '@sunset', sunrise: '@sunset', dawn: '@sunset', dusk: '@sunset', evening: '@sunset', night: '@night', midnight: '@night', starry: '@night', dark: '@night', space: '@space', galaxy: '@space', planet: '@space', cosmos: '@space',
        underwater: '@underwater', reef: '@underwater', beach: '@beach', island: '@beach', seaside: '@beach', sea: '@sea', ocean: '@sea', lake: '@sea', river: '@sea', water: '@sea', harbour: '@sea', harbor: '@sea', desert: '@desert', sand: '@desert', snow: '@snow', snowy: '@snow', winter: '@snow', ice: '@snow',
        city: '@city', town: '@city', skyline: '@city', street: '@city', woods: '@forest', jungle: '@forest', field: '@day', meadow: '@day', garden: '@day', park: '@day', grass: '@day', countryside: '@day', landscape: '@day', sky: '@day', day: '@day', sunny: '@day', scenery: '@day' };
      const PATTERNS = { stripe: 'stripes', striped: 'stripes', check: 'checks', checked: 'checks', checkerboard: 'checks', chequered: 'checks', chess: 'checks', dot: 'dots', dotted: 'dots', polka: 'dots', spot: 'dots', spotted: 'dots', hexagon: 'hexagons', honeycomb: 'hexagons',
        wave: 'waves', wavy: 'waves', brick: 'bricks', marble: 'marble', wood: 'wood', wooden: 'wood', timber: 'wood', camo: 'camo', camouflage: 'camo', abstract: 'abstract', mandala: 'mandala', geometric: 'triangles', triangle: 'triangles', gradient: 'gradient' };
      const STYLE_WORDS = { pixel: 'pixel', pixelated: 'pixel', '8bit': 'pixel', retro: 'pixel', sketch: 'line', outline: 'line', lineart: 'line', colouring: 'line', coloring: 'line', neon: 'neon', glowing: 'neon', watercolour: 'watercolour', watercolor: 'watercolour', painting: 'watercolour', painted: 'watercolour',
        silhouette: 'silhouette', stencil: 'silhouette', logo: 'silhouette', icon: 'silhouette', cartoon: 'cartoon', comic: 'cartoon', sticker: 'cartoon', relief: 'relief', embossed: 'relief', carved: 'relief', heightmap: 'relief' };
      const NUMBERS = { a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, dozen: 12, few: 3, several: 5, some: 4, many: 9, lots: 9 };
      const SIZES = { tiny: .45, little: .65, small: .65, big: 1.4, large: 1.4, tall: 1.4, huge: 1.8, giant: 2, massive: 2 };
      const FILLER = new Set(('the of in on at with and by to is are its it for from over under near next behind beside above below into through across around picture image drawing photo illustration pattern texture background style art ' +
        'view scene showing very nice beautiful pretty cute lovely happy simple basic bright colourful colorful light new old please draw make create me my i want design graphic up down top bottom front there that this some full side').split(' '));

      function lookup(w) {
        for (const c of [w, w.replace(/ies$/, 'y'), w.replace(/es$/, ''), w.replace(/s$/, '')]) {
          const s = SYNONYMS[c] || (THINGS[c] ? c : null);
          if (s) return { name: s, plural: c !== w || ['people', 'children', 'men', 'women', 'feet', 'leaves', 'trees'].includes(w) };
        }
        return null;
      }
      const single = (dict, w) => dict[w] || dict[w.replace(/s$/, '')] || dict[w.replace(/es$/, '')];

      function parse(prompt) {
        const words = prompt.toLowerCase().replace(/pine tree/g, 'pinetree').replace(/palm tree/g, 'palmtree').replace(/8[- ]bit/g, '8bit').replace(/line[- ]art/g, 'lineart')
          .replace(/hot air /g, '').replace(/[^a-z0-9\s-]/g, ' ').split(/[\s-]+/).filter(Boolean);
        const out = { items: [], scenes: [], patterns: [], colours: [], style: null, unknown: [] };
        const wantsPattern = /pattern|texture|background/.test(prompt.toLowerCase());
        let mod = {};
        for (const w of words) {
          const thing = lookup(w), pat = single(PATTERNS, w);
          if (/^\d+$/.test(w)) mod.count = Math.min(40, parseInt(w, 10));
          else if (NUMBERS[w]) mod.count = NUMBERS[w] === 1 && mod.count ? mod.count : NUMBERS[w];
          else if (COLOURS[w]) { out.colours.push(COLOURS[w]); mod.colour = COLOURS[w]; }
          else if (SIZES[w]) mod.scale = SIZES[w];
          else if (STYLE_WORDS[w]) out.style = STYLE_WORDS[w];
          else if (w === 'left' || w === 'right') { const last = out.items[out.items.length - 1]; if (last) last.side = w; }
          else if (pat && (wantsPattern || !thing || thing.name[0] === '@')) { out.patterns.push(pat); mod = {}; }
          else if (thing && thing.name[0] === '@') { out.scenes.push(thing.name.slice(1)); mod = {}; }
          else if (thing) {
            out.items.push({ name: thing.name, count: Math.max(1, mod.count || (thing.plural ? 3 : 1)), colour: mod.colour, scale: mod.scale || 1 });
            mod = {};
          } else if (!FILLER.has(w)) out.unknown.push(w);
        }
        return out;
      }

      // ── Pens: the same drawing in different styles ────────────────────────
      function makePen(ctx, style, rand) {
        let cur = null;                         // the outline being drawn
        const path = (f) => { cur = new Path2D(); f(cur); };
        const strokeOf = (col, w) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke(cur); };
        const solid = (col) => (/^#/.test(col) ? col : COLOURS[col] || '#888888');
        if (style === 'silhouette') return {
          fill: (c, f) => { path(f); ctx.fillStyle = '#000'; ctx.fill(cur); },
          cut: (c, f) => { path(f); ctx.fillStyle = '#fff'; ctx.fill(cur); },
          line: (c, w, f) => { path(f); strokeOf('#000', Math.max(w, 4)); } };
        if (style === 'line') return {
          fill: (c, f) => { path(f); strokeOf('#1d2026', 4.4); ctx.fillStyle = '#fff'; ctx.fill(cur); },     // stroke first, so joined parts read as one shape
          cut: (c, f) => { path(f); ctx.fillStyle = '#fff'; ctx.fill(cur); strokeOf('#1d2026', 1.8); },
          line: (c, w, f) => { path(f); strokeOf('#1d2026', w + 3.6); strokeOf('#fff', Math.max(.6, w - .8)); } };
        if (style === 'neon') return {
          fill: (c, f) => { const k = mix(solid(c), '#ffffff', .15); path(f); ctx.save(); ctx.fillStyle = 'rgba(8,8,20,.75)'; ctx.fill(cur); ctx.shadowColor = k; ctx.shadowBlur = 22; strokeOf(k, 2.6); ctx.shadowBlur = 6; strokeOf(light(k, .65), 1.1); ctx.restore(); },
          cut: (c, f) => { path(f); strokeOf(light(solid(c), .3), 1.5); },
          line: (c, w, f) => { const k = light(solid(c), .15); path(f); ctx.save(); ctx.shadowColor = k; ctx.shadowBlur = 18; strokeOf(k, 2.4); ctx.restore(); } };
        if (style === 'relief') {
          // Height map: each part swells towards its middle, so it prints rounded.
          return {
            fill: (c, f) => { path(f); ctx.save(); ctx.clip(cur); for (let i = 0; i < 8; i++) { const v = Math.round(225 - i * 16); path(f); if (!i) { ctx.fillStyle = `rgb(${v},${v},${v})`; ctx.fill(cur); } else strokeOf(`rgb(${v},${v},${v})`, 18 * (1 - i / 8)); } ctx.restore(); },
            cut: (c, f) => { path(f); ctx.fillStyle = '#5a5a5a'; ctx.fill(cur); },
            line: (c, w, f) => { path(f); strokeOf('#808080', w + 1); strokeOf('#c8c8c8', w * .5); } };
        }
        const wash = style === 'watercolour', ink = style === 'cartoon';
        return {
          fill: (c, f) => {
            c = solid(c); path(f);
            if (ink) { strokeOf('#20232a', 5.6); }
            if (wash) {
              ctx.save(); ctx.globalAlpha = .5; ctx.fillStyle = c; ctx.fill(cur);
              for (let i = 0; i < 3; i++) { ctx.save(); ctx.translate((rand() - .5) * 3, (rand() - .5) * 3); ctx.globalAlpha = .22; path(f); ctx.fillStyle = mix(c, '#ffffff', rand() * .25); ctx.fill(cur); ctx.restore(); }
              ctx.globalAlpha = .35; path(f); strokeOf(dark(c, .3), .9); ctx.restore(); return;
            }
            const g = ctx.createLinearGradient(-30, -50, 30, 50);
            g.addColorStop(0, light(c, .16)); g.addColorStop(1, dark(c, .1));
            ctx.fillStyle = g; ctx.fill(cur);
          },
          cut: (c, f) => { path(f); ctx.save(); if (wash) ctx.globalAlpha = .75; ctx.fillStyle = solid(c); ctx.fill(cur); ctx.restore(); },
          line: (c, w, f) => { path(f); if (ink) strokeOf('#20232a', w + 5); ctx.save(); if (wash) ctx.globalAlpha = .7; strokeOf(solid(c), w); ctx.restore(); } };
      }

      // ── Places ────────────────────────────────────────────────────────────
      const SCENES = {
        day: { sky: ['#6fb6e6', '#d8eef8'], land: ['#8cc265', '#5d9a49'], extras: ['cloud', 'cloud'] },
        sunset: { sky: ['#4a3a72', '#e2725b', '#f8c471'], land: ['#5d5560', '#3b3547'], sun: true },
        night: { sky: ['#0b1330', '#26386b'], land: ['#24395a', '#16253d'], stars: 90 },
        space: { sky: ['#070816', '#1b1440', '#0a0a1e'], stars: 220, planet: true },
        underwater: { sky: ['#2fa5c4', '#0d4d7a'], land: ['#d9c08c', '#b69a66'], bubbles: true },
        beach: { sky: ['#63b7e8', '#d9f1f8'], water: ['#2f93bf', '#5fc3d3'], land: ['#efdba6', '#dcc083'] },
        sea: { sky: ['#6fb6e6', '#dff1f8'], water: ['#2c7fb0', '#184f7d'], extras: ['cloud'] },
        desert: { sky: ['#e9a15c', '#f8dfae'], land: ['#e0b56c', '#c08f4b'], dunes: true },
        snow: { sky: ['#a9c4da', '#e8f0f6'], land: ['#f8fbfd', '#d3e0ea'], flakes: 90 },
        city: { sky: ['#7b9dc4', '#dbe4ec'], land: ['#6c727b', '#4b5058'], towers: true },
        forest: { sky: ['#9fcbd8', '#e2efdc'], land: ['#6c9a55', '#41693a'], woods: true }
      };
      function gradient(ctx, x0, y0, x1, y1, cols) { const g = ctx.createLinearGradient(x0, y0, x1, y1); cols.forEach((c, i) => g.addColorStop(cols.length < 2 ? 0 : i / (cols.length - 1), c)); return g; }

      function drawScene(ctx, W, H, names, rand, stamp, hasSky) {
        // Two places at once ("beach at sunset") share: the sky of one, the ground of the other.
        const s = Object.assign({}, ...names.map(n => SCENES[n]));
        const mood = names.find(n => ['sunset', 'night', 'space'].includes(n));
        if (mood) s.sky = SCENES[mood].sky;
        const place = names.find(n => SCENES[n].land && !['day', 'sunset', 'night'].includes(n)) || names.find(n => SCENES[n].water);
        if (place) s.land = SCENES[place].land;
        const tint = (c) => mood === 'night' && place ? mix(c, '#10203f', .6) : mood === 'sunset' && place ? mix(c, '#6b3350', .35) : c;
        const horizon = s.land || s.water ? H * (names.includes('underwater') ? .84 : .64) : H;
        ctx.fillStyle = gradient(ctx, 0, 0, 0, horizon, s.sky); ctx.fillRect(0, 0, W, H);
        if (s.stars) for (let i = 0; i < s.stars; i++) { ctx.globalAlpha = .3 + rand() * .7; ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(rand() * W, rand() * horizon, (.4 + rand() * 1.3) * W / 700, 0, TAU); ctx.fill(); }
        ctx.globalAlpha = 1;
        if (s.planet) { const r = W * .11, x = W * .8, y = H * .24; ctx.fillStyle = gradient(ctx, x - r, y - r, x + r, y + r, ['#e8a876', '#7a3f6d']); ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); ctx.strokeStyle = 'rgba(240,215,180,.75)'; ctx.lineWidth = r * .13; ctx.beginPath(); ctx.ellipse(x, y, r * 1.7, r * .42, -.35, -.35, Math.PI + .35); ctx.stroke(); }
        if (s.sun && !hasSky) { const x = W * .5, y = horizon - H * .05, r = W * .09; const g = ctx.createRadialGradient(x, y, r * .5, x, y, r * 4); g.addColorStop(0, 'rgba(255,226,150,.85)'); g.addColorStop(1, 'rgba(255,200,120,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, W, horizon); ctx.fillStyle = '#ffe9b0'; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); }
        if (s.towers) for (let layer = 0; layer < 2; layer++) for (let x = -10; x < W;) { const w = W * (.05 + rand() * .06), h = H * (.14 + rand() * .3) * (layer ? .7 : 1); ctx.fillStyle = tint(layer ? '#56667d' : '#8497ae'); ctx.fillRect(x, horizon - h, w + 1, h); ctx.fillStyle = mood ? '#f7d774' : 'rgba(225,238,248,.65)'; const q = W / 95; for (let yy = horizon - h + q; yy < horizon - q; yy += q * 1.9) for (let xx = x + q * .7; xx < x + w - q; xx += q * 1.7) if (rand() < .6) ctx.fillRect(xx, yy, q * .8, q); x += w; }
        const band = (y0, y1, cols, wob) => { ctx.beginPath(); ctx.moveTo(0, H); ctx.lineTo(0, y0); const f = rand() * 6; for (let i = 0; i <= 48; i++) ctx.lineTo(i / 48 * W, y0 + Math.sin(i / 8 + f) * wob); ctx.lineTo(W, H); ctx.closePath(); ctx.fillStyle = gradient(ctx, 0, y0, 0, y1, cols.map(tint)); ctx.fill(); };
        if (s.woods) for (let i = 0; i < 16; i++) stamp(i % 3 ? 'pine' : 'tree', (i + rand()) / 16 * W, horizon + H * .02, H * (.2 + rand() * .14), tint(i % 2 ? '#2f6147' : '#4a7f52'));
        if (s.water) { band(horizon, H, s.water, 0); ctx.strokeStyle = 'rgba(255,255,255,.3)'; ctx.lineWidth = Math.max(1, H / 340); ctx.lineCap = 'round'; for (let i = 0; i < 34; i++) { const y = horizon + H * .02 + rand() * (H - horizon), x = rand() * W, l = W * (.02 + rand() * .06); ctx.beginPath(); ctx.moveTo(x, y); ctx.quadraticCurveTo(x + l / 2, y - H * .008, x + l, y); ctx.stroke(); } }
        if (s.land) { const y = s.water ? H * .8 : horizon; if (s.dunes) band(y - H * .05, H, [mix(s.land[0], '#ffffff', .2), s.land[1]], H * .035); band(y, H, s.land, H * (s.water ? .014 : .012)); }
        if (s.extras && !hasSky) s.extras.forEach((n, i) => stamp(n, W * (.2 + i * .52 + rand() * .1), H * (.17 + rand() * .1), H * .15, tint('#ffffff')));
        if (s.bubbles) for (let i = 0; i < 30; i++) { ctx.strokeStyle = 'rgba(255,255,255,.45)'; ctx.lineWidth = W / 500; ctx.beginPath(); ctx.arc(rand() * W, rand() * H * .85, W * (.004 + rand() * .012), 0, TAU); ctx.stroke(); }
        return { horizon, floor: s.water && s.land ? H * .84 : horizon, water: s.water ? horizon : null, flakes: s.flakes };
      }

      // ── Patterns ──────────────────────────────────────────────────────────
      function noise2(rand) {
        const N = 64, t = Float32Array.from({ length: N * N }, rand), at = (x, y) => t[((y % N + N) % N) * N + ((x % N + N) % N)];
        const one = (x, y) => { const i = Math.floor(x), j = Math.floor(y), s = (v) => v * v * (3 - 2 * v), u = s(x - i), v = s(y - j); return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v; };
        return (x, y, oct) => { let v = 0, a = .5, sum = 0; for (let i = 0; i < (oct || 4); i++) { v += one(x, y) * a; sum += a; a /= 2; x = x * 2 + 11; y = y * 2 + 7; } return v / sum; };
      }
      function drawPattern(ctx, W, H, kind, cols, rand, style) {
        const mono = style === 'silhouette' || style === 'line' || style === 'relief';
        const pal = mono ? ['#000000', '#ffffff'] : cols.length > 1 ? cols : cols.length ? [cols[0], light(cols[0], .72)] : { bricks: ['#a9503c', '#d9cbbb'], marble: ['#4f5964', '#f3f1ec'], wood: ['#8a5a36', '#c89562'], camo: ['#4b5a37', '#7d7a4c', '#2f3626', '#a59a70'] }[kind] || (() => { const k = Object.values(COLOURS), a = k[Math.floor(rand() * 9)]; return [a, light(a, .7), k[Math.floor(rand() * k.length)], dark(a)]; })();
        const u = Math.min(W, H) / 10, A = pal[0], B = pal[1];
        ctx.fillStyle = B; ctx.fillRect(0, 0, W, H); ctx.fillStyle = A;
        const pixels = (f) => { const im = ctx.createImageData(W, H), P = pal.map(rgb); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) { const c = f(x / u, y / u, P); im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; im.data[i + 3] = 255; } ctx.putImageData(im, 0, 0); };
        const blend = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
        const n = noise2(rand);
        if (kind === 'stripes') for (let i = 0, x = 0; x < W; i++, x += u) { ctx.fillStyle = pal[i % pal.length]; ctx.fillRect(x, 0, u + 1, H); }
        else if (kind === 'checks') { for (let y = 0; y * u < H; y++) for (let x = y % 2; x * u < W; x += 2) ctx.fillRect(x * u, y * u, u, u); }
        else if (kind === 'dots') { for (let y = 0; y * u <= H + u; y++) for (let x = 0; x * u <= W + u; x++) { ctx.beginPath(); ctx.arc((x + (y % 2) / 2) * u, y * u, u * .28, 0, TAU); ctx.fill(); } }
        else if (kind === 'hexagons') { const r = u * .62; for (let y = 0; y * r * 1.5 < H + r * 2; y++) for (let x = 0; x * r * 1.732 < W + r * 2; x++) { ctx.fillStyle = mono ? A : pal[Math.floor(rand() * pal.length)] === B ? A : mix(A, B, rand() * .4); ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = TAU * i / 6 + TAU / 12; ctx.lineTo((x + (y % 2) / 2) * r * 1.732 + Math.cos(a) * r * .9, y * r * 1.5 + Math.sin(a) * r * .9); } ctx.fill(); } }
        else if (kind === 'waves') { ctx.strokeStyle = A; ctx.lineWidth = u * .28; for (let y = -u; y < H + u; y += u * .8) { ctx.beginPath(); for (let x = 0; x <= W; x += 4) ctx.lineTo(x, y + Math.sin(x / u * 2.1) * u * .25); ctx.stroke(); } }
        else if (kind === 'bricks') { const h = u * .6, w = u * 1.4, g = u * .07; for (let y = 0; y * h < H; y++) for (let x = -1; x * w < W; x++) { ctx.fillStyle = mono ? A : mix(A, rand() < .5 ? '#000000' : '#ffffff', rand() * .14); ctx.fillRect((x + (y % 2) / 2) * w + g, y * h + g, w - g * 2, h - g * 2); } }
        else if (kind === 'triangles') { for (let y = 0; y * u < H; y++) for (let x = 0; x * u < W; x++) [[0, 0, 1, 0, 0, 1], [1, 0, 1, 1, 0, 1]].forEach(t => { ctx.fillStyle = mono ? (rand() < .5 ? A : B) : mix(pal[Math.floor(rand() * pal.length)], '#ffffff', rand() * .25); ctx.beginPath(); for (let i = 0; i < 6; i += 2) ctx.lineTo((x + t[i]) * u, (y + t[i + 1]) * u); ctx.fill(); }); }
        else if (kind === 'marble') pixels((x, y, P) => blend(P[1], P[0], Math.pow(1 - Math.abs(Math.sin((x + y * .6) * .55 + n(x * .5, y * .5, 5) * 9)), 5) * .85));
        else if (kind === 'wood') pixels((x, y, P) => { const g = Math.hypot((x - 5) * .32, (y - 12) * 1.5) + n(x * .16, y * .9) * 2.4; return blend(P[0], P[1], .5 + .4 * Math.sin(g * 5) * .8 + (n(x * .6, y * 14, 2) - .5) * .35); });
        else if (kind === 'camo') pixels((x, y, P) => P[Math.min(P.length - 1, Math.max(0, Math.floor((n(x * .45, y * .6, 3) - .25) * 2 * P.length)))]);
        else if (kind === 'gradient') { ctx.fillStyle = gradient(ctx, 0, 0, W, H, pal.slice(0, 3)); ctx.fillRect(0, 0, W, H); }
        else if (kind === 'mandala') { ctx.translate(W / 2, H / 2); for (let ring = 7; ring > 0; ring--) { const k = 6 + Math.floor(rand() * 4) * 2, R = Math.min(W, H) * .065 * ring; ctx.fillStyle = mono ? (ring % 2 ? A : B) : pal[ring % pal.length]; for (let i = 0; i < k; i++) { ctx.save(); ctx.rotate(i * TAU / k); ctx.beginPath(); ctx.ellipse(R * .72, 0, R * .34, R * .2 + u * .1, 0, 0, TAU); ctx.fill(); ctx.restore(); } } ctx.setTransform(1, 0, 0, 1, 0, 0); }
        else pixels((x, y, P) => { const a = n(x * .28, y * .28, 4), v = n(x * .3 + a * 5, y * .3 + a * 5, 4), t = Math.max(0, Math.min(.999, (v - .22) * 1.8)) * (P.length - 1), i = Math.floor(t); return blend(P[i], P[i + 1] || P[i], t - i); });
      }

      // ── Putting it together ───────────────────────────────────────────────
      function generate(prompt, opt) {
        const o = Object.assign({ width: 1024, height: 1024, seed: 1, style: 'auto' }, opt);
        const want = parse(prompt), rand = rng(hash(prompt.trim().toLowerCase()) + o.seed * 7919);
        const style = o.style && o.style !== 'auto' ? o.style : want.style || 'flat';
        const px = style === 'pixel' ? 8 : 1;                      // pixel art is drawn small, then enlarged
        const W = Math.max(16, Math.round(o.width / px)), H = Math.max(16, Math.round(o.height / px));
        let cv = document.createElement('canvas'); cv.width = W; cv.height = H;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        const paper = { silhouette: '#ffffff', line: '#ffffff', relief: '#000000', neon: '#0b0b1a' }[style];
        const plain = !!paper;                                     // these styles are about the subject, not a backdrop

        const stamp = (name, x, y, h, colour) => {
          const t = THINGS[name], s = h / 100;
          ctx.save(); ctx.translate(x, y - (t.place === 'sky' ? 0 : h / 2)); ctx.scale(s, s);
          t.draw(makePen(ctx, style === 'pixel' ? 'flat' : style, rand), colour === undefined ? (t.col && COLOURS[t.col]) || t.col : colour);
          ctx.restore();
        };

        const list = [];
        want.items.forEach(it => { for (let i = 0; i < it.count && list.length < 60; i++) list.push(it); });
        const scenes = want.scenes.slice();
        const kinds = new Set(list.map(it => THINGS[it.name].place || (THINGS[it.name].free ? 'free' : 'ground')));
        if (!scenes.length && !want.patterns.length && want.items.length > 1 && kinds.size > 1 && !kinds.has('free')) scenes.push(kinds.has('water') ? 'sea' : 'day');
        // Fish belong under the surface unless told otherwise.
        if (list.some(it => it.name === 'fish') && scenes.every(s => s === 'sea') && !list.some(it => it.name === 'boat')) scenes.splice(0, scenes.length, 'underwater');

        const known = list.length || scenes.length || want.patterns.length;
        if (paper) { ctx.fillStyle = paper; ctx.fillRect(0, 0, W, H); }
        if (want.patterns.length || !known) drawPattern(ctx, W, H, want.patterns[0] || 'abstract', want.colours.filter(c => !want.items.some(i => i.colour === c)), rand, style);

        const skyish = list.some(it => ['sun', 'moon', 'cloud'].includes(it.name));
        if (scenes.length && (!plain || !list.length)) {
          const sc = drawScene(ctx, W, H, scenes, rand, stamp, skyish);
          const groups = { sky: [], water: [], ground: [], back: [] };
          list.forEach(it => { const t = THINGS[it.name]; groups[t.back ? 'back' : t.place === 'sky' ? 'sky' : t.place === 'water' && (sc.water != null || scenes.includes('underwater')) ? 'water' : 'ground'].push(it); });
          const row = (arr, yOf, hOf) => {
            const placed = arr.map((it, i) => {
              const slot = (i + .5) / arr.length, x = it.side === 'left' ? .2 : it.side === 'right' ? .8 : arr.length === 1 ? .5 : slot + (rand() - .5) * .35 / arr.length;
              const d = rand(), h = hOf(it, d), edge = Math.min(W / 2, h * .55 * (THINGS[it.name].wide || 1));   // keep it all in the picture
              return { it, h, d, x: Math.max(edge, Math.min(W - edge, x * W)) };
            });
            placed.sort((a, b) => a.d - b.d).forEach(q => stamp(q.it.name, q.x, yOf(q.d), q.h, q.it.colour));
          };
          const fit = (arr) => Math.min(1, 3.4 / Math.sqrt(arr.length * 2.4));
          row(groups.back, () => sc.horizon + H * .02, it => H * .16 * THINGS[it.name].size * it.scale);
          row(groups.sky, d => H * (.12 + d * .26), it => H * .24 * Math.max(.4, THINGS[it.name].size) * it.scale * fit(groups.sky));
          if (scenes.includes('underwater')) row(groups.water, d => H * (.3 + d * .5), it => H * .34 * THINGS[it.name].size * it.scale * fit(groups.water) * 1.3);
          else row(groups.water, d => sc.horizon + H * (.05 + d * .1), it => H * .24 * THINGS[it.name].size * it.scale * fit(groups.water));
          const deep = sc.floor;
          // With only small things in the scene, move closer so they aren't specks.
          const zoom = Math.min(2.2, Math.max(1, .95 / Math.max(.1, ...groups.ground.map(it => THINGS[it.name].size * it.scale))));
          row(groups.ground, d => deep + (H * .97 - deep) * (.25 + d * .7), (it, d) => H * .29 * THINGS[it.name].size * it.scale * (.75 + d * .4) * fit(groups.ground) * zoom);
          if (sc.flakes) for (let i = 0; i < sc.flakes; i++) { ctx.fillStyle = 'rgba(255,255,255,.85)'; ctx.beginPath(); ctx.arc(rand() * W, rand() * H, W * (.002 + rand() * .004), 0, TAU); ctx.fill(); }
        } else if (list.length) {
          if (!plain && !want.patterns.length) {
            const tint = rgb(COLOURS.cream), base = hex(tint.map((v, i) => v * (.96 + .04 * Math.sin(i + o.seed))));
            const g = ctx.createRadialGradient(W / 2, H * .45, 0, W / 2, H / 2, Math.max(W, H) * .75); g.addColorStop(0, light(base, .5)); g.addColorStop(1, dark(base, .08)); ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
          }
          const wide = Math.max(...list.map(it => THINGS[it.name].wide || 1));
          let cols = 1; while (Math.ceil(list.length / cols) * W / H > cols * 1.35 && cols < list.length) cols++;
          const rows = Math.ceil(list.length / cols), cw = W * .92 / cols, ch = H * .92 / rows, unit = Math.min(cw / (wide > 1 ? 1.12 : 1.05), ch) * .84;
          list.forEach((it, i) => {
            const r = Math.floor(i / cols), inRow = r === rows - 1 ? list.length - r * cols : cols;
            const h = unit * Math.min(1, .72 + it.scale * .28), x = W / 2 + (i % cols - (inRow - 1) / 2) * cw, y = H * .04 + (r + .5) * ch;
            stamp(it.name, x, THINGS[it.name].place === 'sky' ? y : y + h / 2, h, it.colour);
          });
        }

        if (px > 1) { const big = document.createElement('canvas'); big.width = o.width; big.height = o.height; const b = big.getContext('2d'); b.imageSmoothingEnabled = false; b.drawImage(cv, 0, 0, o.width, o.height); cv = big; }
        if (style === 'watercolour') { const im = ctx.getImageData(0, 0, W, H), n = noise2(rand); for (let y = 0, i = 0; y < H; y++) for (let x = 0; x < W; x++, i += 4) { const g = 1 + (n(x / 60, y / 60, 3) - .5) * .22 + (rand() - .5) * .05; for (let k = 0; k < 3; k++) im.data[i + k] = im.data[i + k] * g + 8; } ctx.putImageData(im, 0, 0); }
        const drew = want.items.map(i => (i.count > 1 ? i.count + ' × ' : '') + i.name).concat(scenes, want.patterns).join(', ');
        return { canvas: cv, style, unknown: [...new Set(want.unknown)], drew, recognised: !!known };
      }

      window.TextToImage = { generate, things: () => Object.keys(THINGS), places: () => Object.keys(SCENES), patterns: () => [...new Set(Object.values(PATTERNS))],
        styles: [['auto', 'Automatic'], ['flat', 'Flat colour'], ['cartoon', 'Cartoon'], ['watercolour', 'Watercolour'], ['line', 'Line art'], ['pixel', 'Pixel art'], ['neon', 'Neon'], ['silhouette', 'Silhouette (for cut-outs)'], ['relief', 'Relief map (for raised 3D)']] };
    })();
