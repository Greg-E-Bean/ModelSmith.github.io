      // ── The view: pan, zoom, rulers, guides and snapping ────────────────────
      // Artwork is drawn on #paint-canvas at its real size. Handles, outlines and
      // guides are drawn on a second canvas that covers the whole view at screen
      // resolution, so they stay sharp at any zoom and can run past the artwork.
      let panX = 0, panY = 0;
      let overlayCv = null, overlayCtx = null, rulerTop = null, rulerLeft = null;
      const RULER = 18;
      const wideScreen = () => window.matchMedia('(min-width: 901px)').matches;
      const viewOn = (id) => !window.msLayout || msLayout.isOn(id);
      const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim() || '#c2895f';

      function setupView() {
        const vp = $('paint-viewport'); if (!vp) return;
        overlayCv = document.createElement('canvas'); overlayCv.className = 'ps-overlay';
        overlayCtx = overlayCv.getContext('2d');
        rulerTop = document.createElement('canvas'); rulerTop.className = 'ps-ruler top';
        rulerLeft = document.createElement('canvas'); rulerLeft.className = 'ps-ruler left';
        rulerTop.title = rulerLeft.title = 'Drag out a guide. Drag a guide off the picture to remove it.';
        vp.append(overlayCv, rulerTop, rulerLeft);
        // Pointer down anywhere in the view counts, so handles beyond the edge of
        // the artwork can be grabbed and strokes can start outside it.
        vp.addEventListener('pointerdown', viewDown, { passive: false });
        vp.addEventListener('pointermove', viewMove, { passive: false });
        vp.addEventListener('pointerup', viewUp);
        vp.addEventListener('pointercancel', viewUp);
        vp.addEventListener('pointerleave', () => { if (cursorPos) { cursorPos = null; drawOverlay(); } });
        vp.addEventListener('contextmenu', (e) => e.preventDefault());
        vp.addEventListener('wheel', viewWheel, { passive: false });
        window.addEventListener('keydown', (e) => {
          if (e.code !== 'Space' || liveText || Keys.scopeNow() !== 'paint' || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName)) return;
          if (document.querySelector('.menu-drop.open, .mask-dialog.open, .bd-dialog.open, .fx-dialog.open')) return;
          e.preventDefault();
          if (!spaceDown) { spaceDown = true; setCursor('grab'); }
        });
        window.addEventListener('keyup', (e) => { if (e.code === 'Space' && spaceDown) { spaceDown = false; setCursor(); } });
        window.addEventListener('blur', () => { if (spaceDown) { spaceDown = false; setCursor(); } });
        window.matchMedia('(min-width: 901px)').addEventListener('change', placeBars);
        placeBars();
      }

      // On a wide screen the colours sit at the foot of the tool strip and the zoom
      // in the status bar. On a phone both join the bar along the bottom.
      function placeBars() {
        const hud = $('paint-hud'), col = document.querySelector('.hud-group[data-for="colour"]'), z = document.querySelector('.hud-group[data-for="zoom"]');
        if (wideScreen()) { $('paint-rail').append(col); $('ps-status-zoom').append(z); col.style.display = z.style.display = ''; }
        else { hud.prepend(col); hud.append(z); }
        syncHud(); showPaintTab(_userPickedTab);
        if ($('paint-app').style.display !== 'none') fitZoom();
      }

      const CURSORS = { move: 'move', selmove: 'move', objsel: 'default', vedit: 'default', text: 'text', hand: 'grab', zoom: 'zoom-in', picker: 'crosshair' };
      function setCursor(c) {
        const v = c || (spaceDown ? 'grab' : RING_TOOLS.test(tool) ? 'none' : CURSORS[tool] || 'crosshair');
        view.style.cursor = v; const vp = $('paint-viewport'); if (vp) vp.style.cursor = v;
      }

      // ── Drawing the overlay ──
      function drawOverlay() {
        if (!overlayCtx) return;
        const vp = $('paint-viewport'), dpr = Math.min(3, window.devicePixelRatio || 1);
        const vw = vp.clientWidth, vh = vp.clientHeight; if (!vw || !vh) return;
        if (overlayCv.width !== Math.round(vw * dpr) || overlayCv.height !== Math.round(vh * dpr)) {
          overlayCv.width = Math.round(vw * dpr); overlayCv.height = Math.round(vh * dpr);
        }
        const c = overlayCtx, o = viewOrigin();
        c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, overlayCv.width, overlayCv.height);
        c.setTransform(zoom * dpr, 0, 0, zoom * dpr, o.x * dpr, o.y * dpr);
        const keep = vctx; vctx = c;          // the drawing code below all uses vctx
        try {
          drawGuides(); drawAnts(); drawSelDrag(); drawVectorHandles(); drawObjectBox(); drawPenOverlay();
          drawTransformOverlay(); drawCropOverlay(); drawLiveText(); drawPuppetOverlay(); drawSnapLines(); drawBrushCursor();
        } finally { vctx = keep; }
      }
      // Where the artwork's top left corner sits in the view, in screen pixels.
      function viewOrigin() {
        const vp = $('paint-viewport');
        return { x: Math.round((vp.clientWidth - W * zoom) / 2 + panX), y: Math.round((vp.clientHeight - H * zoom) / 2 + panY) };
      }

      // ── Pan and zoom ──
      function clampPan() {
        const vp = $('paint-viewport'), mx = (vp.clientWidth + W * zoom) / 2 - 60, my = (vp.clientHeight + H * zoom) / 2 - 60;
        panX = Math.max(-mx, Math.min(mx, panX)); panY = Math.max(-my, Math.min(my, panY));
      }
      function zoomTo(z, cx, cy) {
        const r = $('paint-viewport').getBoundingClientRect(), o = viewOrigin();
        if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
        const px = (cx - r.left - o.x) / zoom, py = (cy - r.top - o.y) / zoom;
        zoom = Math.max(0.05, Math.min(32, z));
        panX = cx - r.left - px * zoom - (r.width - W * zoom) / 2;
        panY = cy - r.top - py * zoom - (r.height - H * zoom) / 2;
        sizeWrap();
      }
      function viewWheel(e) {
        if (e.target.closest('.ps-ruler') && !e.ctrlKey) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1;
        const dx = e.deltaX * unit, dy = e.deltaY * unit;
        if (e.ctrlKey || e.metaKey || e.altKey) { zoomTo(zoom * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006), e.clientX, e.clientY); return; }
        if (e.shiftKey && !dx) panX -= dy; else { panX -= dx; panY -= dy; }
        sizeWrap();
      }

      // ── Pointers: what belongs to the view, before any tool sees it ──
      let spaceDown = false, panDrag = null, pinch = null, guideDrag = null;
      const fingers = new Map();
      function viewDown(e) {
        endColourTarget();
        const vp = $('paint-viewport');
        if (e.pointerType === 'touch') {
          fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (fingers.size === 2) { abortGesture(e); startPinch(); }
          if (fingers.size > 1) { e.preventDefault(); return; }
        }
        const ruler = e.target.closest('.ps-ruler');
        if (ruler) { vp.setPointerCapture(e.pointerId); guideDrag = { axis: ruler === rulerTop ? 'h' : 'v', i: -1 }; e.preventDefault(); return; }
        if (e.button === 1 || spaceDown || tool === 'hand') {
          e.preventDefault(); vp.setPointerCapture(e.pointerId);
          panDrag = { x: e.clientX, y: e.clientY, px: panX, py: panY }; setCursor('grabbing'); return;
        }
        if (e.button > 1) return;
        if (tool === 'zoom') { zoomTo(e.altKey ? zoom / 1.5 : zoom * 1.5, e.clientX, e.clientY); return; }
        if (tool === 'move' || tool === 'objsel') {
          const g = guideAt(pos(e)); if (g) { vp.setPointerCapture(e.pointerId); guideDrag = g; return; }
        }
        onDown(e);
      }
      function viewMove(e) {
        if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch) { e.preventDefault(); movePinch(); return; }
        if (guideDrag) {
          const p = pos(e), list = guides[guideDrag.axis], v = Math.round(guideDrag.axis === 'h' ? p.y : p.x);
          if (guideDrag.i < 0) { guideDrag.i = list.length; list.push(v); } else list[guideDrag.i] = v;
          drawOverlay(); return;
        }
        if (panDrag) { panX = panDrag.px + e.clientX - panDrag.x; panY = panDrag.py + e.clientY - panDrag.y; sizeWrap(); return; }
        const at = $('ps-status-pos');
        if (at && wideScreen()) { const p = pos(e), inside = p.x >= 0 && p.y >= 0 && p.x < W && p.y < H; at.textContent = inside ? Math.floor(p.x) + ', ' + Math.floor(p.y) : ''; }
        if (tool === 'hand' || tool === 'zoom' || spaceDown) return;
        onMove(e);
      }
      function viewUp(e) {
        fingers.delete(e.pointerId);
        if (pinch) { if (!fingers.size) pinch = null; return; }
        if (guideDrag) {
          const g = guideDrag; guideDrag = null;
          const v = guides[g.axis][g.i], max = g.axis === 'h' ? H : W;
          if (g.i >= 0) { if (v < 0 || v > max) guides[g.axis].splice(g.i, 1); saveSoon(); }
          drawOverlay(); return;
        }
        if (panDrag) { panDrag = null; setCursor(); return; }
        if (tool === 'hand' || tool === 'zoom') return;
        onUp(e);
      }
      function pinchNow() {
        const [a, b] = [...fingers.values()];
        return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
      function startPinch() { pinch = pinchNow(); }
      function movePinch() {
        if (fingers.size < 2) return;
        const n = pinchNow();
        panX += n.x - pinch.x; panY += n.y - pinch.y;
        zoomTo(zoom * n.d / pinch.d, n.x, n.y); pinch = n;
      }
      // A second finger means "move the view", so whatever the first one began is
      // taken back rather than left as a stray mark.
      function abortGesture(e) {
        if (!drawing && !penDrag) return;
        const l = active();
        if (tool === 'pen') { penPts.pop(); penDrag = false; previewShape = null; composite(); return; }
        if (RING_TOOLS.test(tool) && l) {
          drawing = false; last = null; strokeScratch = null;
          if (_strokeRaf) { cancelAnimationFrame(_strokeRaf); _strokeRaf = 0; _strokeLayer = null; }
          const s = history[histIndex] && history[histIndex].layers.find(x => x.id === l.id), masked = maskEditing && l.id === maskEditLayerId;
          const png = s && (masked ? s.mask : s.data);
          if (png) withPixels(png, (img) => {
            if (!img) return;
            l.ctx.setTransform(1, 0, 0, 1, 0, 0); l.ctx.clearRect(0, 0, W, H); l.ctx.drawImage(img, 0, 0);
            if (!masked && l.texts && l.texts.length) renderTextLayer(l);
            touch(l); composite();
          });
          return;
        }
        if (selDrag || DRAG_SHAPES.test(tool) || tool === 'gradient') {
          drawing = false; selDrag = null; previewShape = null; shapeStart = null; gradStart = null; composite(); return;
        }
        onUp(e);
      }

      // ── Rulers ──
      function drawRulers() {
        if (!rulerTop || !wideScreen() || !viewOn('rulers')) return;
        const vp = $('paint-viewport'), dpr = window.devicePixelRatio || 1, o = viewOrigin();
        let step = 1; for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) { step = s; if (s * zoom >= 56) break; }
        const line = cssVar('--s-650'), ink = cssVar('--text-muted'), back = cssVar('--s-850');
        [[rulerTop, vp.clientWidth, o.x, true], [rulerLeft, vp.clientHeight, o.y, false]].forEach(([cv, len, from, across]) => {
          const w = across ? len : RULER, h = across ? RULER : len;
          cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
          const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
          c.fillStyle = back; c.fillRect(0, 0, w, h);
          c.strokeStyle = line; c.fillStyle = ink; c.font = '10px Inter, sans-serif'; c.lineWidth = 1; c.beginPath();
          const small = step / (step % 5 === 0 && step >= 5 ? 5 : 2);
          for (let v = Math.floor(-from / zoom / step) * step; v * zoom + from < len; v += small) {
            const at = Math.round(v * zoom + from) + 0.5, big = Math.abs(v / step - Math.round(v / step)) < 1e-6;
            if (at < RULER) continue;
            const a = big ? 0 : RULER - 5;
            if (across) { c.moveTo(at, a); c.lineTo(at, RULER); } else { c.moveTo(a, at); c.lineTo(RULER, at); }
            if (!big) continue;
            const t = String(Math.round(v));
            if (across) c.fillText(t, at + 3, 10);
            else { c.save(); c.translate(10, at + 3); c.rotate(-Math.PI / 2); c.textAlign = 'right'; c.fillText(t, 0, 0); c.restore(); }
          }
          c.stroke();
        });
      }

      // ── Guides ──
      let guides = { v: [], h: [] };
      function guideAt(p) {
        if (!viewOn('guides')) return null;
        const near = 4 / zoom;
        for (const axis of ['v', 'h']) { const i = guides[axis].findIndex(g => Math.abs(g - (axis === 'v' ? p.x : p.y)) < near); if (i >= 0) return { axis, i }; }
        return null;
      }
      // Long lines across the whole view, not just the artwork.
      function viewSpan() { const vp = $('paint-viewport'), o = viewOrigin(); return { x0: -o.x / zoom, y0: -o.y / zoom, x1: (vp.clientWidth - o.x) / zoom, y1: (vp.clientHeight - o.y) / zoom }; }
      function longLine(axis, v) {
        const s = viewSpan();
        vctx.beginPath();
        if (axis === 'v') { vctx.moveTo(v, s.y0); vctx.lineTo(v, s.y1); } else { vctx.moveTo(s.x0, v); vctx.lineTo(s.x1, v); }
        vctx.stroke();
      }
      function drawGuides() {
        if (!viewOn('guides')) return;
        vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1 / zoom;
        guides.v.forEach(v => longLine('v', v)); guides.h.forEach(v => longLine('h', v));
      }
      function clearGuides() { guides = { v: [], h: [] }; drawOverlay(); saveSoon(); banner('Guides cleared.'); }

      // ── Snapping ──
      // A box being moved (or a single point, as a box with no size) is nudged so an
      // edge or its middle lines up with a guide, the picture, or another object.
      let snapOn = true, snapLines = [];
      try { snapOn = localStorage.getItem('modelsmith_paint_snap') !== '0'; } catch (e) {}
      function toggleSnap() { snapOn = !snapOn; try { localStorage.setItem('modelsmith_paint_snap', snapOn ? '1' : '0'); } catch (e) {} banner(snapOn ? 'Snapping on. Hold Ctrl to move freely.' : 'Snapping off.'); }
      function snapTargets(skip) {
        const t = { v: [0, W / 2, W], h: [0, H / 2, H] };
        if (viewOn('guides')) { t.v.push(...guides.v); t.h.push(...guides.h); }
        layers.forEach(l => {
          if (l.kind !== 'vector' || !effVisible(l)) return;
          l.shapes.forEach(s => { if (skip && skip.includes(s)) return; const b = shapeBounds(s); t.v.push(b.x0, (b.x0 + b.x1) / 2, b.x1); t.h.push(b.y0, (b.y0 + b.y1) / 2, b.y1); });
        });
        return t;
      }
      function snapBox(b, targets, e) {
        snapLines = [];
        if (!snapOn || (e && (e.ctrlKey || e.metaKey))) return { dx: 0, dy: 0 };
        const reach = 6 / zoom;
        const best = (vals, list, axis) => {
          let d = reach, by = 0, at = null;
          vals.forEach(v => list.forEach(t => { if (Math.abs(t - v) < d) { d = Math.abs(t - v); by = t - v; at = t; } }));
          if (at != null) snapLines.push([axis, at]);
          return by;
        };
        return { dx: best([b.x0, (b.x0 + b.x1) / 2, b.x1], targets.v, 'v'), dy: best([b.y0, (b.y0 + b.y1) / 2, b.y1], targets.h, 'h') };
      }
      function snapPoint(p, e, targets) {
        const d = snapBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, targets || snapTargets(), e);
        return { ...p, x: p.x + d.dx, y: p.y + d.dy };
      }
      function drawSnapLines() {
        if (!snapLines.length || !(drawing || penDrag)) return;
        vctx.strokeStyle = '#e8649a'; vctx.lineWidth = 1 / zoom;
        snapLines.forEach(([a, v]) => longLine(a, v));
      }
