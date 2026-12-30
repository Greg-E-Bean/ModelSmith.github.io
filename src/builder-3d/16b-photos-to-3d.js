      // ══ Photos to 3D ════════════════════════════════════════════════════════
      // Makes a solid from several photos of one object, on this device.
      //  1. cutOut() separates the object from a plain background in each photo.
      //  2. photoViews() works out where each photo was taken from, and its scale.
      //  3. carve() keeps only what lies inside every outline, as a field of
      //     distances (above zero is inside), and skinField() turns it into a mesh.
      //  4. colourFrom() paints each point from the photos that face it.
      // Outlines can't show a dent or a hollow, so those come out filled in.
      const PHOTO_PX = 560;                      // photos are worked on at this size
      const PHOTO_SIDES = [['0', 'Front'], ['90', 'Right side'], ['180', 'Back'], ['270', 'Left side'], ['top', 'Top'], ['bottom', 'Underneath'],
        ['45', 'Front right corner'], ['135', 'Back right corner'], ['225', 'Back left corner'], ['315', 'Front left corner']];
      const photos = [];                         // { name, img, turn, side, level, W, H, rgb, mask, sd, box, thumb, issue }
      let photoStamp = 0, photoWay = 'sides', photoReading = 0, photoMatch = null, settled = null;

      // Squared distance from each pixel to the nearest one where on(i) is true.
      function distanceTo(on, W, H) {
        const n = Math.max(W, H), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), out = new Float64Array(W * H);
        for (let i = 0; i < W * H; i++) out[i] = on(i) ? 0 : 1e12;
        const line = (from, step, len) => {
          for (let q = 0; q < len; q++) f[q] = out[from + q * step];
          let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
          for (let q = 1; q < len; q++) {
            let s;
            do { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
            k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
          }
          k = 0;
          for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const d = q - v[k]; out[from + q * step] = d * d + f[v[k]]; }
        };
        for (let x = 0; x < W; x++) line(x, W, H);
        for (let y = 0; y < H; y++) line(y * W, 1, W);
        return out;
      }
      // Connected areas of pixels: [{ list, edge }], where edge means it touches the border.
      function pixelAreas(on, W, H) {
        const seen = new Uint8Array(W * H), out = [];
        for (let s = 0; s < W * H; s++) {
          if (seen[s] || !on(s)) continue;
          const list = [s]; seen[s] = 1; let edge = false;
          for (let i = 0; i < list.length; i++) {
            const p = list[i], x = p % W, y = (p / W) | 0;
            if (!x || !y || x === W - 1 || y === H - 1) edge = true;
            const go = (q) => { if (!seen[q] && on(q)) { seen[q] = 1; list.push(q); } };
            if (x) go(p - 1); if (x < W - 1) go(p + 1); if (y) go(p - W); if (y < H - 1) go(p + W);
          }
          out.push({ list, edge });
        }
        return out;
      }

      // Fit a smooth colour surface to the background, so uneven light is allowed for.
      function fitBackground(ch, W, H, use) {
        const N = 6, A = new Float64Array(N * N), B = [0, 1, 2].map(() => new Float64Array(N)), b = new Float64Array(N);
        const basis = (i) => { const x = (i % W) / W - 0.5, y = ((i / W) | 0) / H - 0.5; b[0] = 1; b[1] = x; b[2] = y; b[3] = x * x; b[4] = x * y; b[5] = y * y; };
        for (const i of use) { basis(i); for (let r = 0; r < N; r++) { for (let c = 0; c < N; c++) A[r * N + c] += b[r] * b[c]; for (let k = 0; k < 3; k++) B[k][r] += b[r] * ch[k][i]; } }
        for (let r = 0; r < N; r++) A[r * N + r] += use.length * 1e-6;
        for (let p = 0; p < N; p++) for (let r = 0; r < N; r++) {
          if (r === p) continue;
          const m = A[r * N + p] / A[p * N + p];
          for (let c = 0; c < N; c++) A[r * N + c] -= m * A[p * N + c];
          for (let k = 0; k < 3; k++) B[k][r] -= m * B[k][p];
        }
        const co = B.map(q => q.map((v, r) => v / A[r * N + r]));
        return (i, k) => { basis(i); let s = 0; for (let r = 0; r < N; r++) s += co[k][r] * b[r]; return s; };
      }

      // Which pixels belong to the object? level above 1 keeps more of the photo.
      function cutOut(px, W, H, level, gaps) {
        const n = W * H, mask = new Uint8Array(n);
        let clear = 0; for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 16) clear++;
        if (clear > n * 0.02) for (let i = 0; i < n; i++) mask[i] = px[i * 4 + 3] >= 128 ? 1 : 0;      // already cut out
        else {
          const ch = [0, 1, 2].map(() => new Float32Array(n));          // brightness, then two of colour
          for (let i = 0; i < n; i++) { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]; ch[0][i] = (r + g + b) / 3; ch[1][i] = r - g; ch[2][i] = (r + g) / 2 - b; }
          const apart = (bg, i) => {
            let l = ch[0][i] - bg(i, 0); const a = ch[1][i] - bg(i, 1), b = ch[2][i] - bg(i, 2);
            if (l < 0 && Math.hypot(a, b) < 14) l *= 0.5;                // darker but the same colour is mostly shadow
            return Math.hypot(l, a, b);
          };
          const rim = Math.max(3, Math.round(Math.min(W, H) * 0.04)), edge = [];
          for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (x < rim || y < rim || x >= W - rim || y >= H - rim) edge.push(y * W + x);
          let use = edge, bg = fitBackground(ch, W, H, use);
          for (let t = 0; t < 4; t++) {                                  // leave out whatever isn't background
            const d = edge.map(i => apart(bg, i)), mid = d.slice().sort((a, b) => a - b)[d.length >> 1];
            use = edge.filter((_, k) => d[k] <= Math.max(6, mid * 1.8)); bg = fitBackground(ch, W, H, use);
          }
          let far = new Float32Array(n), T = 20;
          for (let t = 0; t < 3; t++) {
            const raw = new Float32Array(n); for (let i = 0; i < n; i++) raw[i] = apart(bg, i);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
              let s = 0, c = 0;
              for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) { s += raw[v * W + u]; c++; }
              far[y * W + x] = s / c;
            }
            // the split that best separates near from far
            const hist = new Float64Array(160); for (let i = 0; i < n; i++) hist[Math.min(159, far[i] | 0)]++;
            let total = 0; hist.forEach((c, k) => { total += c * k; });
            let w = 0, sum = 0, top = -1;
            hist.forEach((c, k) => { w += c; sum += c * k; if (!w || w === n) return; const m0 = sum / w, m1 = (total - sum) / (n - w), s = w * (n - w) * (m0 - m1) ** 2; if (s > top) { top = s; T = k + 1; } });
            T = Math.max(9, Math.min(34, T * 0.6));
            if (t < 2) { const more = []; for (let i = 0; i < n; i += 5) if (far[i] < T * 0.8) more.push(i); if (more.length > 200) bg = fitBackground(ch, W, H, more); }
          }
          T /= level;
          mask.fill(1);
          pixelAreas(i => far[i] < T, W, H).forEach(a => {
            let s = 0; a.list.forEach(i => { s += far[i]; });
            if (a.edge || (gaps && a.list.length > n * 0.0012 && s / a.list.length < T * 0.6)) a.list.forEach(i => { mask[i] = 0; });
          });
        }
        // Wipe specks and hairs, then keep the main object.
        const out = distanceTo(i => !mask[i], W, H), core = new Uint8Array(n); for (let i = 0; i < n; i++) core[i] = out[i] > 2.5 ? 1 : 0;
        const back = distanceTo(i => !!core[i], W, H); for (let i = 0; i < n; i++) mask[i] = mask[i] && back[i] <= 4 ? 1 : 0;
        const areas = pixelAreas(i => !!mask[i], W, H).sort((a, b) => b.list.length - a.list.length);
        areas.forEach((a, k) => { if (k && a.list.length < areas[0].list.length * 0.15) a.list.forEach(i => { mask[i] = 0; }); });
        return { mask, cropped: areas.length > 0 && areas[0].edge, share: areas.length ? areas[0].list.length / n : 0 };
      }

      function readPhoto(p) {
        const iw = p.img.naturalWidth, ih = p.img.naturalHeight, side = p.turn % 2, k = Math.min(1, PHOTO_PX / Math.max(iw, ih));
        const w = Math.max(8, Math.round(iw * k)), h = Math.max(8, Math.round(ih * k)), W = p.W = side ? h : w, H = p.H = side ? w : h;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
        g.translate(W / 2, H / 2); g.rotate(p.turn * Math.PI / 2); g.drawImage(p.img, -w / 2, -h / 2, w, h);
        const data = g.getImageData(0, 0, W, H), px = data.data, cut = cutOut(px, W, H, p.level, document.getElementById('ph-gaps').checked), n = W * H;
        p.stamp = ++photoStamp; p.mask = cut.mask; p.ok = cut.share > 0.004 && cut.share < 0.97;
        p.issue = !p.ok ? 'Couldn\'t find the object. Move the slider, or use a plainer background.' : cut.cropped ? 'The object touches the edge of this photo.' : '';
        p.box = null; p.sd = null; p.rgb = null;
        if (p.ok) {
          const inn = distanceTo(i => !p.mask[i], W, H), out = distanceTo(i => !!p.mask[i], W, H);
          p.sd = new Float32Array(n); for (let i = 0; i < n; i++) p.sd[i] = p.mask[i] ? Math.min(1e4, Math.sqrt(inn[i])) - 0.5 : 0.5 - Math.sqrt(out[i]);
          let x0 = W, y0 = H, x1 = 0, y1 = 0;
          for (let i = 0; i < n; i++) if (p.mask[i]) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          p.box = { x0, y0, x1: x1 + 1, y1: y1 + 1 };
          // Colours a little way in from the outline, spread outwards, so no background gets on the object.
          const rgb = p.rgb = new Uint8Array(n * 3), seen = new Uint8Array(n), list = [];
          for (let i = 0; i < n; i++) if (p.sd[i] > 2.5) { seen[i] = 1; list.push(i); rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
          for (let k2 = 0; k2 < list.length; k2++) {
            const i = list[k2], x = i % W, y = (i / W) | 0;
            const go = (q) => { if (seen[q]) return; seen[q] = 1; list.push(q); for (let c2 = 0; c2 < 3; c2++) rgb[q * 3 + c2] = rgb[i * 3 + c2]; };
            if (x) go(i - 1); if (x < W - 1) go(i + 1); if (y) go(i - W); if (y < H - 1) go(i + W);
          }
        }
        for (let i = 0; i < n; i++) if (!p.mask[i]) { px[i * 4] = px[i * 4] * 0.16 + 14; px[i * 4 + 1] = px[i * 4 + 1] * 0.14 + 11; px[i * 4 + 2] = px[i * 4 + 2] * 0.14 + 9; px[i * 4 + 3] = 255; }
        g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(data, 0, 0); p.thumb = c;
        photoMatch = null;
      }

      // Where each photo looks from. The object stands on z = 0, front facing -Y.
      function photoViews(height) {
        const use = photos.filter(p => p.ok), wide = (p) => p.box.x1 - p.box.x0, tall = (p) => p.box.y1 - p.box.y0, mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
        const base = (p) => ({ p, cx: (p.box.x0 + p.box.x1) / 2, off: 0 });
        const around = (p, deg) => { const a = deg * Math.PI / 180; return { ...base(p), ux: Math.cos(a), uy: Math.sin(a), dir: new THREE.Vector3(Math.sin(a), -Math.cos(a), 0), cy: p.box.y1, sy: tall(p) / height, sx: tall(p) / height, free: true }; };
        const views = [];
        let hx, hy;
        if (photoWay === 'sides') {
          const of = (...k) => use.filter(p => k.includes(p.side)), fb = of('0', '180'), lr = of('90', '270'), tb = of('top', 'bottom');
          const ratio = (l) => mean(l.map(p => wide(p) / tall(p)));
          let w = fb.length ? ratio(fb) * height : 0, d = lr.length ? ratio(lr) * height : 0;
          if (!w && !d) throw new Error('Add a photo of the front or a side as well.');
          if (!w) w = tb.length ? ratio(tb) * d : d; if (!d) d = tb.length ? w / ratio(tb) : w;
          hx = w / 2; hy = d / 2;
          use.forEach(p => {
            if (p.side === 'top' || p.side === 'bottom') {
              const s = p.side === 'top' ? 1 : -1;
              views.push({ ...base(p), ux: 1, uy: 0, flat: s, dir: new THREE.Vector3(0, 0, s), cy: (p.box.y0 + p.box.y1) / 2, sx: wide(p) / w, sy: tall(p) / d });
            } else {
              const v = around(p, +p.side), a = +p.side % 180;
              if (a === 0) { v.sx = wide(p) / w; v.free = false; } else if (a === 90) { v.sx = wide(p) / d; v.free = false; }
              views.push(v);
            }
          });
        } else {
          const turn = +document.getElementById('ph-turn').value, all = photos.length, highs = use.map(tall), high = mean(highs);
          // Same size in every photo means the camera stayed put, so the middle of
          // the turn is the average of where the object sits.
          const still = use.every(p => Math.abs(tall(p) / high - 1) < 0.03 && p.W === use[0].W);
          const axis = mean(use.map(p => (p.box.x0 + p.box.x1) / 2));
          photos.forEach((p, i) => { if (!p.ok) return; const v = around(p, turn * i * 360 / all); if (still) { v.sx = high / height; v.off = (axis - v.cx) / v.sx; } views.push(v); });
        }
        settleViews(views, height);
        if (photoWay !== 'sides') { hx = 0; views.forEach(v => { hx = Math.max(hx, wide(v.p) / 2 / v.sx + Math.abs(v.off)); }); hy = hx; }
        views.forEach(v => { v.px = v.cx + v.off * v.sx; v.py = v.flat ? v.cy : v.cy - height / 2 * v.sy; v.near = 0; });
        const set = { views, hx, hy, height };
        // Six square-on photos can't show whether a face is flat or bulging, so they
        // are taken as if from far away, which keeps flat faces flat.
        return photoWay === 'round' ? allowForDistance(set) : set;
      }
      // Where a point lands in a photo. near is 1 / the camera's distance: things
      // closer to the camera look bigger. Zero means so far away it makes no odds.
      const across = (v, x, y, k) => v.px + (x * v.ux + y * v.uy) * k * v.sx;
      const down = (v, y, z, k) => v.py - (v.flat ? v.flat * y : z) * k * v.sy;       // z from the middle of the object
      const swell = (v, x, y, z) => 1 / (1 - (x * v.dir.x + y * v.dir.y + z * v.dir.z) * v.near);

      // Photos taken close up are distorted. Try some camera distances and keep the
      // one where the outlines agree best.
      function allowForDistance(set) {
        const size = Math.hypot(set.hx * 2, set.hy * 2, set.height), start = set.views, px = start.map(v => v.p.box.y1 - v.p.box.y0);
        const avg = px.reduce((s, v) => s + v, 0) / px.length, sameLens = start.every(v => v.p.W === start[0].p.W);
        const score = (s) => { const m = matchOf(s, carve(s, 44)); return m.reduce((t, q) => t + (1 - q.share), 0) / m.length; };
        let best = set, low = score(set);
        for (const far of [6, 4, 3, 2.2, 1.7]) {
          // a photo where the object looks smaller was taken from further back
          let views = start.map((v, i) => ({ ...v, near: 1 / (size * far) * (sameLens ? Math.max(0.6, Math.min(1.6, px[i] / avg)) : 1) }));
          for (let t = 0; t < 4; t++) {
            const g = carve({ ...set, views }, 36), ext = views.map(() => [Infinity, -Infinity, Infinity, -Infinity]);
            for (let k = 0, q = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, q++) {
              if (g.F[q] <= -g.cell / 2 || g.F[q] > g.cell) continue;       // the skin is enough
              const x = g.ox + i * g.cell, y = g.oy + j * g.cell, z = g.oz + k * g.cell - set.height / 2, l = Math.hypot(x, y, z) || 1, m = 1 + g.F[q] / l;
              views.forEach((v, n) => {
                const s = swell(v, x, y, z) * m, a = (x * v.ux + y * v.uy) * s, b = -z * s, e = ext[n];
                if (a < e[0]) e[0] = a; if (a > e[1]) e[1] = a; if (b < e[2]) e[2] = b; if (b > e[3]) e[3] = b;
              });
            }
            if (ext.some(e => !(e[1] > e[0] && e[3] > e[2]))) { views = null; break; }
            views = views.map((v, n) => {        // rescale so the solid fills the same frame as the object in the photo
              const e = ext[n], w = e[1] - e[0], h = e[3] - e[2], B = v.p.box, s = (w * (B.x1 - B.x0) + h * (B.y1 - B.y0)) / (w * w + h * h);
              return { ...v, sx: s, sy: s, px: (B.x0 + B.x1) / 2 - (e[0] + e[1]) / 2 * s, py: (B.y0 + B.y1) / 2 - (e[2] + e[3]) / 2 * s };
            });
          }
          if (!views) continue;
          const next = { ...set, views, far }, s = score(next);
          if (s < low - 0.002) { low = s; best = next; }
        }
        return best;
      }

      // Slide photos sideways until the outlines agree: a good fit leaves none of
      // an outline without some solid behind it.
      function settleViews(views, height) {
        const side = views.filter(v => !v.flat), free = side.filter(v => v.free);
        if (side.length < 3 || !free.length) return;
        const S = 16, R = 64, reach = Math.max(...side.map(v => (v.p.box.x1 - v.p.box.x0) / 2 / v.sx + Math.abs(v.off))) * 1.1, cell = 2 * reach / R, B = Math.ceil(reach * 1.5 / cell) * 2;
        const inside = (v, u, z) => { const x = Math.floor(v.cx + (u + v.off) * v.sx), y = Math.floor(v.cy - z * v.sy); return x >= 0 && y >= 0 && x < v.p.W && y < v.p.H && v.p.mask[y * v.p.W + x] === 1; };
        const bins = side.map(() => new Uint8Array(B)), at = new Int32Array(side.length), on = side.map(() => new Uint8Array(B));
        const bad = () => {
          let miss = 0, all = 0;
          for (let s = 0; s < S; s++) {
            const z = (s + 0.5) / S * height;
            side.forEach((v, k) => { bins[k].fill(0); for (let b = 0; b < B; b++) on[k][b] = inside(v, (b - B / 2 + 0.5) * cell * 1.5, z) ? 1 : 0; });
            for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
              const x = -reach + (i + 0.5) * cell, y = -reach + (j + 0.5) * cell; let k = 0;
              for (; k < side.length; k++) { const v = side[k], b = at[k] = Math.floor((x * v.ux + y * v.uy) / (cell * 1.5) + B / 2); if (b < 0 || b >= B || !on[k][b]) break; }
              if (k === side.length) for (k = 0; k < side.length; k++) bins[k][at[k]] = 1;
            }
            for (let k = 0; k < side.length; k++) for (let b = 0; b < B; b++) if (on[k][b]) { all++; if (!bins[k][b]) miss++; }
          }
          return all ? miss / all : 1;
        };
        let best = bad();
        for (const step of [0.12, 0.06, 0.03, 0.015]) for (let again = 0; again < 3; again++) {
          let moved = false;
          for (const v of free) for (const s of [step * reach, -step * reach]) {
            const was = v.off; v.off = was + s; const now = bad();
            if (now < best - 0.0004) { best = now; moved = true; } else v.off = was;
          }
          if (!moved) break;
        }
      }

      function carve(set, detail, room = 0) {
        const { views, hx, hy, height } = set, cell = Math.max(hx * 2, hy * 2, height) / detail, pad = 2 + room;
        const nx = Math.ceil(hx * 2 / cell) + pad * 2 + 1, ny = Math.ceil(hy * 2 / cell) + pad * 2 + 1, nz = Math.ceil(height / cell) + pad * 2 + 1;
        const ox = -(nx - 1) / 2 * cell, oy = -(ny - 1) / 2 * cell, oz = -pad * cell - 0.37 * cell, F = new Float32Array(nx * ny * nz);
        for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) {
          const z = oz + k * cell; F[q] = Math.min(z, height - z, hx - Math.abs(ox + i * cell), hy - Math.abs(oy + j * cell));
        }
        const far = (8 + room * 2) * cell;                    // no need to be exact well outside
        const look = (p, u, v) => {              // distance to the outline in pixels, blended between pixels
          u -= 0.5; v -= 0.5;
          const cu = Math.max(0, Math.min(p.W - 1.001, u)), cv = Math.max(0, Math.min(p.H - 1.001, v)), i = cu | 0, j = cv | 0, a = cu - i, b = cv - j, q = j * p.W + i, d = p.sd;
          const s = (d[q] * (1 - a) + d[q + 1] * a) * (1 - b) + (d[q + p.W] * (1 - a) + d[q + p.W + 1] * a) * b, out = Math.hypot(u - cu, v - cv);
          return out > 0.01 ? Math.min(s, 0) - out : s;
        };
        views.forEach(v => {
          const s = 2 / (v.sx + v.sy);
          for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
            const y = oy + j * cell, z = oz + k * cell - height / 2; let q = (k * ny + j) * nx;
            for (let i = 0; i < nx; i++, q++) { if (F[q] < -far) continue; const x = ox + i * cell, m = swell(v, x, y, z), d = look(v.p, across(v, x, y, m), down(v, y, z, m)) * s / m; if (d < F[q]) F[q] = d; }
          }
        });
        return { F, nx, ny, nz, ox, oy, oz, cell };
      }

      // How much of each outline the finished solid accounts for, 0 to 1.
      function matchOf(set, g) {
        return set.views.map(v => {
          const size = g.cell * 1.6 * (1 + v.near * Math.hypot(set.hx, set.hy, set.height / 2)), W = Math.ceil(v.p.W / v.sx / size) + 2, H = Math.ceil(v.p.H / v.sy / size) + 2, hit = new Uint8Array(W * H);
          for (let k = 0, q = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, q++) {
            if (g.F[q] <= -g.cell * 0.5) continue;
            const x = g.ox + i * g.cell, y = g.oy + j * g.cell, z = g.oz + k * g.cell - set.height / 2, m = swell(v, x, y, z);
            const a = Math.floor(across(v, x, y, m) / v.sx / size), b = Math.floor(down(v, y, z, m) / v.sy / size);
            if (a >= 0 && b >= 0 && a < W && b < H) hit[b * W + a] = 1;
          }
          let all = 0, got = 0;
          for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
            const x = Math.floor((a + 0.5) * size * v.sx), y = Math.floor((b + 0.5) * size * v.sy);
            if (x < v.p.W && y < v.p.H && v.p.mask[y * v.p.W + x]) { all++; got += hit[b * W + a]; }
          }
          return { p: v.p, share: all ? got / all : 0 };
        });
      }

      // Round off the edges where outlines meet. Averaging the distances leaves flat
      // and gently curved areas where they are, and only eases the corners.
      function softenField(g, reach) {
        const r = Math.round(reach); if (r < 1) return;
        const { nx, ny, nz } = g, n = Math.max(nx, ny, nz), line = new Float32Array(n);
        const run = (from, step, len) => {
          let sum = 0; const at = (i) => line[i < 0 ? 0 : i >= len ? len - 1 : i];
          for (let i = 0; i < len; i++) line[i] = g.F[from + i * step];
          for (let i = -r; i <= r; i++) sum += at(i);
          for (let i = 0; i < len; i++) { g.F[from + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
        };
        for (let t = 0; t < 2; t++) {
          for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) run((k * ny + j) * nx, 1, nx);
          for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) run(k * ny * nx + i, nx, ny);
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) run(j * nx + i, nx * ny, nz);
        }
      }

      // The surface where the field crosses zero. Each cube is split into six
      // tetrahedra, which can't leave holes however awkward the shape.
      function skinField(g) {
        const { F, nx, ny, nz, ox, oy, oz, cell } = g, V = [], T = [], made = new Map(), tiny = cell * 1e-3;
        for (let i = 0; i < F.length; i++) if (Math.abs(F[i]) < tiny) F[i] = F[i] < 0 ? -tiny : tiny;
        const step = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
        const tets = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
        const point = (q, a, b) => {
          if (a > b) { const t = a; a = b; b = t; }
          const lo = q + step[a], key = lo * 8 + (b - a); let id = made.get(key);
          if (id !== undefined) return id;
          const hi = q + step[b], t = F[lo] / (F[lo] - F[hi]), d = b - a, x = lo % nx, y = ((lo / nx) | 0) % ny, z = (lo / (nx * ny)) | 0;
          id = V.length / 3; made.set(key, id);
          V.push(ox + (x + (d & 1 ? t : 0)) * cell, oy + (y + (d & 2 ? t : 0)) * cell, oz + (z + (d & 4 ? t : 0)) * cell);
          return id;
        };
        for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          const q = (k * ny + j) * nx + i; let c = 0; for (let m = 0; m < 8; m++) if (F[q + step[m]] > 0) c++;
          if (!c || c === 8) continue;
          for (const t of tets) {
            const inn = [], out = []; t.forEach((m, at) => (F[q + step[m]] > 0 ? inn : out).push(at));
            if (!inn.length || !out.length) continue;
            const P = (a, b) => point(q, t[a], t[b]);
            // whether the corners, in this order, are an even shuffle of the tetrahedron
            const order = [...inn, ...out]; let odd = false; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) if (order[a] > order[b]) odd = !odd;
            const tri = (a, b, d) => { if (odd) T.push(a, d, b); else T.push(a, b, d); };
            const [a, b, d, e] = order;
            if (inn.length === 1) tri(P(a, b), P(a, d), P(a, e));
            else if (inn.length === 3) tri(P(a, e), P(b, e), P(d, e));
            else { const p = P(a, d), r = P(a, e), s = P(b, e), u = P(b, d); tri(p, r, s); tri(p, s, u); }
          }
        }
        // Turn it the right way out if need be, and lose loose specks.
        let vol = 0; for (let i = 0; i < T.length; i += 3) { const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3; vol += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) + V[a + 1] * (V[b + 2] * V[c] - V[b] * V[c + 2]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]); }
        if (vol < 0) for (let i = 0; i < T.length; i += 3) { const t = T[i + 1]; T[i + 1] = T[i + 2]; T[i + 2] = t; }
        const uf = joiner(V.length / 3), count = new Map(); for (let i = 0; i < T.length; i += 3) { uf.join(T[i], T[i + 1]); uf.join(T[i], T[i + 2]); }
        for (let i = 0; i < T.length; i += 3) { const r = uf.find(T[i]); count.set(r, (count.get(r) || 0) + 1); }
        const most = Math.max(0, ...count.values()), keep = [];
        for (let i = 0; i < T.length; i += 3) if (count.get(uf.find(T[i])) > most * 0.02) keep.push(T[i], T[i + 1], T[i + 2]);
        return { V: new Float32Array(V), T: keep };
      }

      // Take off the fine ripple left by the pixels without shrinking the shape.
      function relax(V, T, times) {
        const n = V.length / 3;
        for (let r = 0; r < times * 2; r++) {
          const sum = new Float32Array(V.length), num = new Uint16Array(n), k = r % 2 ? -0.53 : 0.5;
          for (let i = 0; i < T.length; i += 3) for (let e = 0; e < 3; e++) {
            const a = T[i + e], b = T[i + (e + 1) % 3]; num[a]++; for (let c = 0; c < 3; c++) sum[a * 3 + c] += V[b * 3 + c];
          }
          for (let i = 0; i < n; i++) if (num[i]) for (let c = 0; c < 3; c++) V[i * 3 + c] += k * (sum[i * 3 + c] / num[i] - V[i * 3 + c]);
        }
      }

      function colourFrom(set, g, V, T) {
        const n = V.length / 3, N = new Float32Array(V.length), out = new Float32Array(V.length);
        for (let i = 0; i < T.length; i += 3) {
          const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], wx = V[c] - V[a], wy = V[c + 1] - V[a + 1], wz = V[c + 2] - V[a + 2];
          const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; for (const p of [a, b, c]) { N[p] += x; N[p + 1] += y; N[p + 2] += z; }
        }
        const solidAt = (x, y, z) => { const i = Math.round((x - g.ox) / g.cell), j = Math.round((y - g.oy) / g.cell), k = Math.round((z - g.oz) / g.cell);
          return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? null : g.F[(k * g.ny + j) * g.nx + i] > g.cell * 0.3; };
        for (let q = 0; q < n; q++) {
          const x = V[q * 3], y = V[q * 3 + 1], z = V[q * 3 + 2], l = Math.hypot(N[q * 3], N[q * 3 + 1], N[q * 3 + 2]) || 1, a = N[q * 3] / l, b = N[q * 3 + 1] / l, c = N[q * 3 + 2] / l;
          let w = 0, best = -2; const rgb = [0, 0, 0], spare = [0.7, 0.7, 0.7];
          for (const v of set.views) {
            const f = a * v.dir.x + b * v.dir.y + c * v.dir.z; if (f <= 0.05 && f <= best) continue;
            const p = v.p, zm = z - set.height / 2, m2 = swell(v, x, y, zm), px = Math.max(0, Math.min(p.W - 1, Math.floor(across(v, x, y, m2)))), py = Math.max(0, Math.min(p.H - 1, Math.floor(down(v, y, zm, m2)))), o = (py * p.W + px) * 3;
            if (f > best) { best = f; for (let k = 0; k < 3; k++) spare[k] = p.rgb[o + k] / 255; }
            if (f <= 0.05) continue;
            let hidden = false;                  // is another part of the object in the way?
            for (let s = 2.5; s < 400; s++) { const h = solidAt(x + (a + v.dir.x * s) * g.cell, y + (b + v.dir.y * s) * g.cell, z + (c + v.dir.z * s) * g.cell); if (h === null) break; if (h) { hidden = true; break; } }
            if (hidden) continue;
            const m = f * f * f * f; w += m; for (let k = 0; k < 3; k++) rgb[k] += m * p.rgb[o + k] / 255;
          }
          for (let k = 0; k < 3; k++) out[q * 3 + k] = w > 1e-4 ? rgb[k] / w : spare[k];
        }
        return out;
      }

      // Lining the photos up is the slow part, so it's done once and kept until a
      // photo, its order or the way round changes. Always worked out at 50 mm tall;
      // the finished shape is scaled to the height asked for.
      function settledPhotos() {
        const key = [photoWay, photoWay === 'round' && document.getElementById('ph-turn').value, ...photos.map(p => p.stamp + (photoWay === 'sides' ? p.side : ''))].join();
        if (!settled || settled.key !== key) settled = { key, set: photoViews(50) };
        return settled.set;
      }
      function buildFromPhotos(detail, colour) {
        const ready = photos.filter(p => p.ok);
        if (ready.length < 3) throw new Error(photos.length > 2 ? 'The object couldn\'t be found in enough of the photos. Use a plainer background, or move the cut-out sliders.' : 'Add at least 3 photos. 6 or more gives a much better shape.');
        const height = +document.getElementById('ph-height').value;
        if (!(height >= 1 && height <= 1000)) throw new Error('The height must be between 1 and 1000 mm.');
        const set = settledPhotos(), reach = +document.getElementById('ph-smooth').value / 100 * detail, g = carve(set, detail, Math.round(reach) * 2);
        photoMatch = matchOf(set, g);
        softenField(g, reach);
        const { V, T } = skinField(g);
        if (T.length < 90) throw new Error('These photos don\'t fit together. Check which side each one shows, and the cut-outs.');
        relax(V, T, 3);
        let z0 = Infinity, z1 = -Infinity; for (let i = 2; i < V.length; i += 3) { if (V[i] < z0) z0 = V[i]; if (V[i] > z1) z1 = V[i]; }
        const C = colour ? colourFrom(set, g, V, T) : null, pos = new Float32Array(T.length * 3), col = C && new Float32Array(T.length * 3);
        T.forEach((v, i) => { for (let k = 0; k < 3; k++) { pos[i * 3 + k] = V[v * 3 + k]; if (C) col[i * 3 + k] = C[v * 3 + k]; } });
        let geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (C) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        else geo = CSGEngine.simplify(geo, g.cell * 0.04);   // flat areas don't need thousands of triangles
        geo.scale(height / (z1 - z0), height / (z1 - z0), height / (z1 - z0));       // exactly the height asked for
        geo.computeVertexNormals();
        return geo;
      }

      // ── The panel ───────────────────────────────────────────────────────────
      const photoColour = () => document.getElementById('ph-colour').checked;
      function photosChanged() {
        photoMatch = null; renderPhotos();
        if (photos.filter(p => p.ok).length < 3 || photoReading) { if (window.MS_PREVIEW_REFRESH) MS_PREVIEW_REFRESH(); return; }
        document.getElementById('ph-note').textContent = 'Working out the shape…';
        clearTimeout(photoWait); photoWait = setTimeout(() => { if (window.MS_PREVIEW_REFRESH) MS_PREVIEW_REFRESH(); }, 60);
      }
      let photoWait = 0;
      const breathe = () => new Promise(r => setTimeout(r, 0));

      async function addPhotos(files) {
        const list = Array.from(files).filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|heic)$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const failed = [];
        photoReading += list.length; renderPhotos();
        for (const f of list) {
          if (photos.length >= 36) { photoReading--; continue; }
          const url = URL.createObjectURL(f), img = new Image();
          try {
            await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
            const p = { name: f.name, img, turn: 0, level: 1, side: nextSide(f.name) };
            readPhoto(p); photos.push(p);
          } catch (e) { failed.push(f.name); }
          URL.revokeObjectURL(url);
          photoReading--; renderPhotos(); await breathe();
        }
        photosChanged();
        if (failed.length) banner('⚠️ Couldn\'t read ' + failed.join(', ') + '. Save as JPG or PNG and try again.');
        else if (photos.length >= 36) banner('That\'s the most photos it can use (36).');
      }
      // Go by the file name if it says, otherwise the next side without a photo.
      function nextSide(name) {
        const used = new Set(photos.map(p => p.side)), said = [['front', '0'], ['back', '180'], ['rear', '180'], ['left', '270'], ['right', '90'], ['top', 'top'], ['bottom', 'bottom'], ['under', 'bottom']].filter(([w]) => name.toLowerCase().includes(w));
        if (said.length === 1) return said[0][1];
        return (PHOTO_SIDES.find(([v]) => !used.has(v)) || PHOTO_SIDES[0])[0];
      }

      function renderPhotos() {
        const box = document.getElementById('ph-list'), round = photoWay === 'round';
        document.getElementById('ph-turn-row').style.display = round ? '' : 'none';
        document.getElementById('ph-help').textContent = round
          ? 'Take 8 to 12 photos at even steps in one full circle, starting at the front, and add them in order. If you turned the object instead, turning it clockwise (seen from above) counts as moving to the right.'
          : 'Take the front, back, both sides, top and underneath, square on. Then check each photo below says the right side.';
        box.textContent = '';
        photos.forEach((p, i) => {
          const row = document.createElement('div'); row.className = 'ph-row';
          const pic = document.createElement('div'); pic.className = 'ph-pic'; pic.appendChild(p.thumb); pic.title = p.name;
          const main = document.createElement('div'); main.className = 'ph-main';
          const press = (text, title, fn, off) => { const b = document.createElement('button'); b.className = 'mini-btn'; b.textContent = text; b.title = title; b.setAttribute('aria-label', title); b.disabled = !!off; b.onclick = fn; return b; };
          const line = document.createElement('div'); line.className = 'ph-line';
          if (round) {
            const at = document.createElement('span'); at.textContent = (i + 1) + '. ' + (i ? Math.round(i * 360 / photos.length) + '°' : 'Front');
            const swap = (d) => () => { [photos[i], photos[i + d]] = [photos[i + d], photos[i]]; photosChanged(); };
            line.append(at, press('↑', 'Move earlier', swap(-1), !i), press('↓', 'Move later', swap(1), i === photos.length - 1));
          } else {
            const pick = document.createElement('select'); PHOTO_SIDES.forEach(([v, t]) => pick.add(new Option(t, v))); pick.value = p.side; pick.setAttribute('aria-label', 'Which side this photo shows');
            pick.onchange = () => { p.side = pick.value; photosChanged(); }; line.appendChild(pick);
          }
          line.append(press('⟳', 'Turn this photo', () => { p.turn = (p.turn + 1) % 4; readPhoto(p); photosChanged(); }), press('✕', 'Remove this photo', () => { photos.splice(i, 1); photosChanged(); }));
          const cut = document.createElement('label'); cut.className = 'ph-cut'; cut.append('Cut-out');
          const bar = document.createElement('input'); Object.assign(bar, { type: 'range', min: -1.5, max: 1.5, step: 0.1, value: Math.log(p.level) }); bar.title = 'Left removes more background, right keeps more of the object';
          bar.onchange = () => { p.level = Math.exp(+bar.value); readPhoto(p); photosChanged(); }; cut.appendChild(bar);
          main.append(line, cut);
          const m = photoMatch && photoMatch.find(q => q.p === p), issue = p.issue || (m && m.share < 0.88 ? 'Doesn\'t fit the others. Check ' + (round ? 'the order' : 'which side it shows') + ' and the cut-out.' : '');
          if (issue) { const s = document.createElement('div'); s.className = 'ph-issue'; s.textContent = issue; main.appendChild(s); }
          row.append(pic, main); box.appendChild(row);
        });
        const n = photos.length, note = document.getElementById('ph-note');
        note.textContent = photoReading ? 'Reading photos, ' + photoReading + ' to go…' : !n ? '' : n < 3 ? 'Add ' + (3 - n) + ' more to see a shape. 6 or more is best.' : n < 6 ? n + ' photos. 6 or more gives a better shape.' : n + ' photos.';
      }

      function wirePhotos() {
        const $p = (id) => document.getElementById(id), drop = $p('ph-drop'), input = $p('ph-input');
        drop.onclick = () => input.click();
        drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
        input.onchange = () => { addPhotos(Array.from(input.files)); input.value = ''; };
        ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('dragover'); }));
        ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('dragover'); }));
        drop.addEventListener('drop', e => addPhotos(e.dataTransfer.files));
        document.querySelectorAll('#ph-way .toggle-btn').forEach(b => { b.onclick = () => { photoWay = b.dataset.way; document.querySelectorAll('#ph-way .toggle-btn').forEach(x => x.classList.toggle('active', x === b)); photosChanged(); }; });
        $p('ph-turn').onchange = photosChanged;
        $p('ph-gaps').onchange = () => { photos.forEach(readPhoto); photosChanged(); };
        // The preview also says which photos don't fit.
        window.MS_PREVIEW.photos = () => {
          if (photoReading || photos.filter(p => p.ok).length < 3) return null;
          const note = $p('ph-note');
          try { const g = buildFromPhotos(56, photoColour()); renderPhotos(); return g; }
          catch (e) { renderPhotos(); note.textContent = e.message; return null; }
        };
        $p('bld-photo3d-run').onclick = () => {
          if (photoReading) return banner('Still reading the photos. Try again in a moment.');
          banner('Making the 3D object…');
          setTimeout(() => {
            try {
              const colour = photoColour(), geo = buildFromPhotos(+$p('ph-detail').value, colour);
              const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial(colour ? { color: 0xffffff, vertexColors: true, roughness: 0.75 } : { color: 0xb0b8c8, roughness: 0.45 }));
              recenterMeshTransform(mesh);
              placeNewSolid(mesh, 'Object from photos');
              const poor = photos.filter(p => p.issue || photoMatch.some(m => m.p === p && m.share < 0.88)).length;
              banner(poor ? `Made from ${photos.length} photos, but ${poor} of them may be wrong. Open Photos to 3D to check them.` : `Made a 3D object from ${photos.length} photos.`);
            } catch (e) { console.warn('Photos to 3D:', e); banner('⚠️ ' + e.message); }
          }, 40);
        };
        renderPhotos();
      }

