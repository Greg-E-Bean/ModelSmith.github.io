      // ── Adjustment layers ───────────────────────────────────────────────────
      // A layer with no pixels of its own that changes how everything beneath it
      // looks. The artwork is untouched, so it can be retuned or removed any time.
      // A mask, the layer's opacity and clipping all limit it.
      //
      // Each kind gives a colour matrix `m` (3 rows of r, g, b, add) and/or a
      // lookup `lut` applied to every channel.
      const clampByte = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
      const curve256 = (f) => { const t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) t[i] = f(i); return t; };
      const LUM = [0.2126, 0.7152, 0.0722];
      const ADJUST = {
        bright: { name: 'Brightness and contrast', ctl: [['b', 'Brightness', -100, 100, 0], ['c', 'Contrast', -100, 100, 0]],
          make: (p) => { const k = p.c < 0 ? 1 + p.c / 100 : 1 + p.c / 50; return { lut: curve256(v => (v - 128) * k + 128 + p.b * 1.28) }; } },
        levels: { name: 'Levels', ctl: [['b', 'Black point', 0, 254, 0], ['g', 'Midtones', 10, 300, 100, 100], ['w', 'White point', 1, 255, 255]],
          make: (p) => { const w = Math.max(p.b + 1, p.w); return { lut: curve256(v => 255 * Math.pow(Math.max(0, Math.min(1, (v - p.b) / (w - p.b))), 100 / p.g)) }; } },
        hue: { name: 'Hue and saturation', ctl: [['h', 'Hue', -180, 180, 0], ['s', 'Saturation', -100, 100, 0], ['l', 'Lightness', -100, 100, 0]],
          make: (p) => {
            const a = p.h * Math.PI / 180, c = Math.cos(a), n = Math.sin(a), [r, g, b] = LUM, s = p.s < 0 ? 1 + p.s / 100 : 1 + p.s / 50;
            const hue = [[r + c * (1 - r) - n * r, g - c * g - n * g, b - c * b + n * (1 - b)], [r - c * r + n * 0.143, g + c * (1 - g) + n * 0.140, b - c * b - n * 0.283], [r - c * r - n * (1 - r), g - c * g + n * g, b + c * (1 - b) + n * b]];
            const sat = [0, 1, 2].map(i => LUM.map((w, j) => w * (1 - s) + (i === j ? s : 0)));
            const k = 1 - Math.abs(p.l) / 100, add = p.l > 0 ? p.l * 2.55 : 0;
            return { m: sat.flatMap(row => [0, 1, 2].map(j => k * (row[0] * hue[0][j] + row[1] * hue[1][j] + row[2] * hue[2][j])).concat(add)) };
          } },
        balance: { name: 'Colour balance', ctl: [['r', 'Cyan to red', -100, 100, 0], ['g', 'Magenta to green', -100, 100, 0], ['b', 'Yellow to blue', -100, 100, 0]],
          make: (p) => ({ luts: ['r', 'g', 'b'].map(k => curve256(v => v + p[k] * 1.2 * Math.sin(Math.PI * (v / 255) * 0.8 + 0.3))) }) },
        photo: { name: 'Warm or cool filter', ctl: [['t', 'Cool to warm', -100, 100, 35]],
          make: (p) => { const t = p.t / 100; return { m: [1 + 0.18 * t, 0, 0, 0, 0, 1 + 0.03 * t, 0, 0, 0, 0, 1 - 0.3 * t, 0] }; } },
        bw: { name: 'Black and white', ctl: [['r', 'Reds', 0, 200, 40], ['g', 'Greens', 0, 200, 60], ['b', 'Blues', 0, 200, 20]],
          make: (p) => { const n = Math.max(1, p.r + p.g + p.b), k = Math.max(1, n / 120), w = [p.r / 100 / k, p.g / 100 / k, p.b / 100 / k, 0]; return { m: [...w, ...w, ...w] }; } },
        invert: { name: 'Invert', ctl: [], make: () => ({ lut: curve256(v => 255 - v) }) },
        threshold: { name: 'Threshold', ctl: [['t', 'Level', 1, 254, 128]], make: (p) => ({ m: [...LUM, 0, ...LUM, 0, ...LUM, 0], lut: curve256(v => v >= p.t ? 255 : 0) }) },
        posterise: { name: 'Posterise', ctl: [['n', 'Steps', 2, 16, 4]], make: (p) => ({ lut: curve256(v => Math.round(v / 255 * (p.n - 1)) / (p.n - 1) * 255) }) }
      };
      function addAdjustment(type) {
        if (liveText) commitText();
        const l = makeLayer(ADJUST[type].name, 'adjust');
        l.adj = { type, p: Object.fromEntries(ADJUST[type].ctl.map(c => [c[0], c[4]])) };
        if (sel) {                      // a selection becomes the adjustment's mask
          ensureMask(l); l.maskCtx.fillStyle = '#000'; l.maskCtx.fillRect(0, 0, W, H); l.maskCtx.drawImage(selMaskToCanvas(), 0, 0); l._maskRev++;
          clearSelection();
        }
        insertLayer(l); pushHistory('Added ' + ADJUST[type].name.toLowerCase());
        showPaintTab('tool', true); syncProps();
        banner(ADJUST[type].name + ' added as a layer. Change it in Properties.');
      }
      function runAdjustment(d, adj, amount, maskD, clipD) {
        const { m, lut, luts } = ADJUST[adj.type].make(adj.p), L = luts || (lut && [lut, lut, lut]);
        for (let i = 0; i < d.length; i += 4) {
          if (!d[i + 3]) continue;
          let k = amount; if (maskD) k *= maskD[i + 3] / 255; if (clipD) k *= clipD[i + 3] / 255; if (!k) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2]; let x = r, y = g, z = b;
          if (m) { x = clampByte(m[0] * r + m[1] * g + m[2] * b + m[3]); y = clampByte(m[4] * r + m[5] * g + m[6] * b + m[7]); z = clampByte(m[8] * r + m[9] * g + m[10] * b + m[11]); }
          if (L) { x = L[0][x | 0]; y = L[1][y | 0]; z = L[2][z | 0]; }
          d[i] = r + (x - r) * k; d[i + 1] = g + (y - g) * k; d[i + 2] = b + (z - b) * k;
        }
      }
      function drawAdjustment(c, l) {
        const img = c.getImageData(0, 0, W, H), base = l.clip ? clipBase(l) : null;
        if (l.clip && (!base || !effVisible(base))) return;
        const px = (cv) => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        runAdjustment(img.data, l.adj, effOpacity(l), l.mask ? px(maskAlpha(l)) : null, base ? px(shownPixels(base, 'adjclip')) : null);
        c.putImageData(img, 0, 0);
      }

      // ── Clipping: a layer that only shows where the one beneath it does ──────
      function clipBase(l) {
        for (let i = layers.indexOf(l) - 1; i >= 0; i--) { const b = layers[i]; if (b.kind === 'group' || b.kind === 'adjust') continue; if (!b.clip) return b; }
        return null;
      }
      function toggleClip() {
        const l = active(); if (!l || l.kind === 'group') return banner('Pick a layer, not a group.');
        if (!l.clip && !clipBase(l)) return banner('There’s no layer beneath this one to clip it to.');
        l.clip = !l.clip; composite(); renderLayerList(); pushHistory(l.clip ? 'Clipped layer' : 'Unclipped layer');
        banner(l.clip ? 'Now only shows where “' + clipBase(l).name + '” does.' : 'No longer clipped.');
      }
      function toggleLock() {
        const l = active(); if (!l) return; l.locked = !l.locked; renderLayerList(); saveSoon(); pushHistory(l.locked ? 'Locked layer' : 'Unlocked layer');
        banner(l.locked ? 'Layer locked.' : 'Layer unlocked.');
      }

      // The mask as see-through-ness: black hides, white shows. Worked out once and
      // kept until the mask changes.
      function maskAlpha(l) {
        const editing = maskEditing && l.id === maskEditLayerId;
        if (editing && drawing) l._maskRev = (l._maskRev || 0) + 1;        // show the mask change as it's painted
        if (l._maskAlphaCanvas == null || l._maskAlphaRev !== l._maskRev) {
          const ma = l._maskAlphaCanvas || (l._maskAlphaCanvas = document.createElement('canvas'));
          ma.width = W; ma.height = H;
          const x = ma.getContext('2d', { willReadFrequently: true });
          x.drawImage(editing ? l.canvas : l.mask, 0, 0);
          const img = x.getImageData(0, 0, W, H), d = img.data;
          for (let i = 0; i < d.length; i += 4) { const lum = LUM[0] * d[i] + LUM[1] * d[i + 1] + LUM[2] * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = lum * (d[i + 3] / 255); }
          x.putImageData(img, 0, 0); l._maskAlphaRev = l._maskRev;
        }
        return l._maskAlphaCanvas;
      }
      // A layer's pixels with its mask applied (no effects). `key` names the canvas
      // to work in, so two layers can be prepared at once.
      function shownPixels(l, key) {
        const src = maskEditing && l.id === maskEditLayerId ? l._realCanvas : l.canvas;
        if (!l.mask) return src;
        const { c, x } = fxCanvas(key);
        x.drawImage(src, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(maskAlpha(l), 0, 0); x.globalCompositeOperation = 'source-over';
        return c;
      }

      // ── Changing the size of the whole picture ──────────────────────────────
      // Every layer follows: pixels, masks, shapes, text and guides. Shapes and text
      // stay editable.
      function remakePicture(nw, nh, draw, point, scale, label, opt = {}) {
        if (liveText) commitText();
        if (floatSel) dropSelection();
        if (xform) commitTransform();
        exitMaskEdit();
        const conv = (src, white) => { const t = document.createElement('canvas'); t.width = nw; t.height = nh; const c = t.getContext('2d', { willReadFrequently: true });
          if (white) { c.fillStyle = '#fff'; c.fillRect(0, 0, nw, nh); } c.imageSmoothingQuality = 'high'; draw(c, src); return t; };
        const old = layers.filter(l => l.kind !== 'group'), done = old.map(l => ({ l, canvas: conv(l.canvas), paint: l._paint && conv(l._paint), mask: l.mask && conv(l.mask, true) }));
        W = nw; H = nh; view.width = W; view.height = H; sel = null; selBounds = null; vSel = null; osel = [];
        done.forEach(({ l, canvas, paint, mask }) => {
          l.canvas = canvas; l.ctx = canvas.getContext('2d', { willReadFrequently: true }); l._paint = paint || null;
          if (mask) { l.mask = mask; l.maskCtx = mask.getContext('2d', { willReadFrequently: true }); l._maskRev = (l._maskRev || 0) + 1; }
          if (l.kind === 'vector') { l.shapes.forEach(s => {
            if (opt.mirror && /^(triangle|polygon|star)$/.test(s.type)) { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); }
            placeShape(s, copyOf(s), point, scale, scale, opt.turn); if (opt.mirror && s.rot) s.rot = -s.rot; if (scale !== 1) { s.width = (s.width || 2) * scale; if (s.radius) s.radius *= scale; } }); renderVector(l); }
          if (opt.bakeText) { l.texts = []; l._paint = null; }       // turned or mirrored letters can only be pixels
          else if (l.texts && l.texts.length) { l.texts.forEach(t => { const q = point(t.x, t.y); t.x = q.x; t.y = q.y; t.size *= scale; }); renderTextLayer(l); }
        });
        guides = { v: guides.v.map(v => point(v, 0).x), h: guides.h.map(v => point(0, v).y) };
        ['w', 'h'].forEach(k => { const e = $('pi-' + k), v = k === 'w' ? W : H; if (e) { e.value = v; $('pi-' + k + '-val').textContent = v + ' px'; } });
        touchAll(); fitZoom(); composite(); pushHistory(label); renderLayerList(); syncProps();
        banner(label + `. The picture is now ${W} × ${H}.`);
      }
      function cropToRect(x0, y0, w, h, label) {
        x0 = Math.round(x0); y0 = Math.round(y0); w = Math.round(w); h = Math.round(h);
        if (w < 1 || h < 1) return banner('Nothing to crop to.');
        if (w > 8192 || h > 8192) return banner('That is too big. The limit is 8192 px each way.');
        remakePicture(w, h, (c, src) => c.drawImage(src, -x0, -y0), (x, y) => ({ x: x - x0, y: y - y0 }), 1, label);
      }
      function resizeImage(nw, nh) {
        nw = Math.round(nw); nh = Math.round(nh);
        if (!(nw >= 1 && nh >= 1 && nw <= 8192 && nh <= 8192)) return banner('Use sizes from 1 to 8192 px.');
        const kx = nw / W, ky = nh / H;
        remakePicture(nw, nh, (c, src) => c.drawImage(src, 0, 0, nw, nh), (x, y) => ({ x: x * kx, y: y * ky }), Math.sqrt(kx * ky), 'Image resized');
      }

      // ── Crop tool ───────────────────────────────────────────────────────────
      let crop = null;      // { cx, cy, w, h, a: 0, drag }
      function startCrop() {
        const b = sel ? { x0: selBounds.x0, y0: selBounds.y0, x1: selBounds.x1 + 1, y1: selBounds.y1 + 1 } : { x0: 0, y0: 0, x1: W, y1: H };
        setCrop(b); if (sel) clearSelection(); drawOverlay();
      }
      function setCrop(b) { crop = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0, a: 0, drag: null }; cropInfo(); }
      const cropRect = () => ({ x0: Math.round(crop.cx - crop.w / 2), y0: Math.round(crop.cy - crop.h / 2), x1: Math.round(crop.cx + crop.w / 2), y1: Math.round(crop.cy + crop.h / 2) });
      function cropInfo() { const e = $('ps-crop-size'); if (e && crop) { const r = cropRect(); e.textContent = (r.x1 - r.x0) + ' × ' + (r.y1 - r.y0) + ' px'; } }
      const cropRatio = () => { const v = $('ps-crop-ratio').value; if (v === 'free') return 0; if (v === 'same') return W / H; const [a, b] = v.split(':'); return a / b; };
      function cropShape() {        // fit the frame to the chosen shape
        const r = cropRatio(); if (!crop || !r) return;
        const k = Math.min(crop.w / r, crop.h); crop.w = k * r; crop.h = k; cropInfo(); drawOverlay();
      }
      function cropDown(e, p) { if (!crop) startCrop(); let hit = gizHit(crop, p); if (hit && hit.mode === 'move' && crop.w === W && crop.h === H) hit = null;   // still the whole picture: draw a new frame
        crop.drag = { hit: hit && hit.mode !== 'rotate' ? hit : { mode: 'new' }, p, g: { ...crop } }; drawing = true; }
      function cropMove(e, p) {
        if (!crop) return;
        const d = crop.drag; if (!d) { const h = gizHit(crop, p); setCursor(h && h.mode !== 'rotate' ? gizCursor(crop, h) : 'crosshair'); return; }
        const r = cropRatio(), q = snapPoint(p, e, d.snap || (d.snap = snapTargets()));
        if (d.hit.mode === 'move') { crop.cx = d.g.cx + p.x - d.p.x; crop.cy = d.g.cy + p.y - d.p.y; }
        else if (d.hit.mode === 'new') {
          if (Math.hypot(p.x - d.p.x, p.y - d.p.y) * zoom < 4) return;
          let w = q.x - d.p.x, h = q.y - d.p.y; const k = r || (e.shiftKey ? 1 : 0);
          if (k) { const n = Math.max(Math.abs(w) / k, Math.abs(h)); w = Math.sign(w || 1) * n * k; h = Math.sign(h || 1) * n; }
          Object.assign(crop, { cx: d.p.x + w / 2, cy: d.p.y + h / 2, w: Math.abs(w), h: Math.abs(h) });
        } else {
          const s = gizScale(d.g, d.hit.hx, d.hit.hy, q, !!r || e.shiftKey, e.altKey);
          Object.assign(crop, { cx: s.cx, cy: s.cy, w: d.g.w * Math.abs(s.kx), h: d.g.h * Math.abs(s.ky) });
          if (r && d.hit.hx * d.hit.hy === 0) { if (d.hit.hx) crop.h = crop.w / r; else crop.w = crop.h * r; }
        }
        crop.w = Math.max(1, crop.w); crop.h = Math.max(1, crop.h); cropInfo(); drawOverlay();
      }
      function cropUp() { if (crop) crop.drag = null; drawing = false; snapLines = []; drawOverlay(); }
      function applyCrop() {
        if (!crop) return; const r = cropRect(); crop = null;
        if (r.x0 || r.y0 || r.x1 !== W || r.y1 !== H) cropToRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 'Cropped');
        setTool('move');
      }
      function drawCropOverlay() {
        if (tool !== 'crop' || !crop) return;
        const s = viewSpan(), r = cropRect(), w = r.x1 - r.x0, h = r.y1 - r.y0;
        vctx.save(); vctx.beginPath(); vctx.rect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0); vctx.rect(r.x0, r.y0, w, h);
        vctx.fillStyle = 'rgba(12,10,9,.62)'; vctx.fill('evenodd');
        vctx.strokeStyle = 'rgba(255,255,255,.4)'; vctx.lineWidth = 1 / zoom; vctx.beginPath();
        for (const t of [1 / 3, 2 / 3]) { vctx.moveTo(r.x0 + w * t, r.y0); vctx.lineTo(r.x0 + w * t, r.y1); vctx.moveTo(r.x0, r.y0 + h * t); vctx.lineTo(r.x1, r.y0 + h * t); }
        vctx.stroke(); vctx.restore(); gizDraw(crop);
      }
