      // ── Pen ─────────────────────────────────────────────────────────────────
      // Click for a corner, press and drag for a curve. Click the first point to
      // close the shape; double-click, Enter or Finish leaves it open.
      let penPts = [], penDrag = false, penHover = null;
      const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) * zoom < px;
      function penDown(e, p) {
        if (penPts.length > 1 && near(penPts[0], p, coarse() ? 20 : 10)) { finishPen(true); return; }
        const lock = vSnapEnabled || aspectLock || e.shiftKey, q = penPts.length && lock ? snapAngle(penPts[penPts.length - 1], p, 'line', e.shiftKey) : snapPoint(p, e);
        penPts.push({ x: q.x, y: q.y }); penDrag = true; penHover = null; syncHud(); penPreview();
      }
      function penMove(e, p) {
        const l = penPts[penPts.length - 1]; if (!l) return;
        if (penDrag) {
          if (l.ox == null && near(l, p, 4)) return;
          l.ox = p.x; l.oy = p.y; l.ix = 2 * l.x - p.x; l.iy = 2 * l.y - p.y; l.smooth = true;
        } else penHover = (vSnapEnabled || aspectLock || e.shiftKey) ? snapAngle(l, p, 'line', e.shiftKey) : p;
        penPreview();
      }
      function penUp() { penDrag = false; penPreview(); }
      function penPreview() {
        const pts = penPts.concat(penHover && !penDrag ? [{ x: penHover.x, y: penHover.y }] : []);
        const st = shapeStyle('path');
        previewShape = { type: 'path', pts, ...st, fill: 'transparent', strokeOn: true, stroke: st.strokeOn ? st.stroke : st.fill };
        drawPreview();
      }
      function finishPen(close) {
        // The second click of a double-click leaves a point on top of the last one.
        while (penPts.length > 1 && near(penPts[penPts.length - 1], penPts[penPts.length - 2], 3)) penPts.pop();
        const pts = penPts; penPts = []; penDrag = false; penHover = null; previewShape = null; snapLines = []; syncHud();
        if (pts.length < 2) { composite(); return; }
        const closed = close === true, st = shapeStyle('path');
        // An open path with only a fill would show as a stray wedge: draw it as a line.
        if (!closed && !st.strokeOn) { st.strokeOn = true; st.stroke = st.fill; st.fill = 'transparent'; }
        addShape({ type: 'path', pts, closed, ...st }, 'Path');
      }
      function cancelPen() { penPts = []; penDrag = false; penHover = null; previewShape = null; syncHud(); composite(); }
      function drawPenOverlay() {
        if (tool !== 'pen' || !penPts.length) return;
        penPts.forEach((p, i) => pointMarks(p, i === penPts.length - 1, i === 0));
      }
      function pointMarks(p, on, big) {
        const px = 1 / zoom, r = (coarse() ? 5.5 : 3.5) * px * (big ? 1.25 : 1);
        vctx.save(); vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1.2 * px;
        if (p.ox != null || p.ix != null) {
          vctx.beginPath();
          [[p.ix, p.iy], [p.ox, p.oy]].forEach(([x, y]) => { if (x != null) { vctx.moveTo(p.x, p.y); vctx.lineTo(x, y); } });
          vctx.stroke(); vctx.fillStyle = '#4fb8d8';
          [[p.ix, p.iy], [p.ox, p.oy]].forEach(([x, y]) => { if (x != null) { vctx.beginPath(); vctx.arc(x, y, r * 0.95, 0, 7); vctx.fill(); } });
        }
        vctx.fillStyle = on ? '#4fb8d8' : '#fff'; vctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r); vctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r); vctx.restore();
      }

      // ── Shape styles ────────────────────────────────────────────────────────
      // What the next shape will look like. While objects are selected the same
      // controls change them instead.
      const pen0 = { fillOn: true, fill: '#c2895f', strokeOn: false, stroke: '#1a1613', radius: 0, dash: 0 };
      function shapeStyle(type) {
        const s = { fill: pen0.fillOn ? pen0.fill : 'transparent', stroke: pen0.stroke, strokeOn: pen0.strokeOn, width: toolSizes.shape };
        if (!pen0.fillOn && !pen0.strokeOn) s.strokeOn = true;
        if (type === 'line') { if (!pen0.strokeOn && pen0.fillOn) s.stroke = pen0.fill; s.strokeOn = true; s.fill = 'transparent'; }
        if (type === 'rect' && pen0.radius) s.radius = pen0.radius;
        if (pen0.dash) s.dash = pen0.dash;
        return s;
      }
      function addShape(s, name) {
        const l = layerForShape(); if (!l || blockedLayer(l)) { composite(); return; }
        if (l.kind === 'vector') { l.shapes.push(s); renderVector(l); vSel = null; osel = [s]; }
        else if (l.kind === 'raster') withSelection(l, (c) => paintShape(c, s));
        else { composite(); return banner('Pick a layer to draw on first.'); }
        composite(); pushHistory(name || labelForTool()); renderLayerList();
      }

      // ── Edit points (vedit) ─────────────────────────────────────────────────
      // One shape at a time shows its points. vSel = { shapeIndex, handleIndex,
      // contour, part: 'point' | 'in' | 'out' }.
      const vShape = () => { const l = objLayer(); return l && vSel ? l.shapes[vSel.shapeIndex] : null; };
      function shapeHandles(s) {
        if (s.type === 'path') return contours(s).flatMap((c, ci) => c.pts.map((p, i) => ({ x: p.x, y: p.y, p, ci, i })));
        const q = [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }];
        return s.rot ? q.map(p => turned(p.x, p.y, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, s.rot)) : q;
      }
      function setHandle(s, i, x, y) {
        if (s.type === 'path') { const h = shapeHandles(s)[i]; if (h) Object.assign(h.p, mapPt(h.p, (a, b) => ({ x: a + x - h.x, y: b + y - h.y }))); return; }
        if (!s.rot) { if (i === 0) { s.x1 = x; s.y1 = y; } else { s.x2 = x; s.y2 = y; } return; }
        const far = shapeHandles(s)[1 - i], cx = (far.x + x) / 2, cy = (far.y + y) / 2, a = turned(far.x, far.y, cx, cy, -s.rot), b = turned(x, y, cx, cy, -s.rot);
        const [p, q] = i === 0 ? [b, a] : [a, b]; s.x1 = p.x; s.y1 = p.y; s.x2 = q.x; s.y2 = q.y;
      }
      function hitHandle(l, p) {
        const s = vShape(), r = (coarse() ? 20 : 9) / zoom; if (!s) return null;
        const hs = shapeHandles(s); let best = null, bd = r;
        hs.forEach((h, i) => {
          const d = Math.hypot(h.x - p.x, h.y - p.y); if (d < bd) { bd = d; best = { shapeIndex: vSel.shapeIndex, handleIndex: i, part: 'point' }; }
          if (h.p) [['in', h.p.ix, h.p.iy], ['out', h.p.ox, h.p.oy]].forEach(([part, x, y]) => { if (x == null) return; const k = Math.hypot(x - p.x, y - p.y); if (k < bd) { bd = k; best = { shapeIndex: vSel.shapeIndex, handleIndex: i, part }; } });
        });
        return best;
      }
      function pointsDown(e, p) {
        let l = objLayer();
        const h = l && hitHandle(l, p);
        if (h) { vSel = { ...h, mode: 'handle', from: copyOf(vShape()), grab: p, pull: e.altKey && h.part === 'point' }; drawing = true; composite(); return; }
        const o = objectAt(p);
        if (!o) { vSel = null; syncProps(); composite(); return; }
        if (o.l !== l) { exitMaskEdit(); activeId = o.l.id; renderLayerList(); }
        vSel = { shapeIndex: o.i, mode: 'shape', grab: p, orig: copyOf(o.s) }; osel = [o.s]; drawing = true; syncProps(); composite();
      }
      function pointsMove(e, p) {
        const l = objLayer(), s = vShape();
        if (!drawing || !vSel || !s) {
          const h = l && hitHandle(l, p), changed = JSON.stringify(h) !== JSON.stringify(vHover); vHover = h;
          setCursor(h ? 'pointer' : objectAt(p) ? 'move' : 'default'); if (changed) drawOverlay(); return;
        }
        if (vSel.mode === 'shape') { Object.assign(s, copyOf(vSel.orig)); moveShape(s, p.x - vSel.grab.x, p.y - vSel.grab.y); vSel.moved = true; }
        else {
          vSel.moved = true;
          const h = shapeHandles(s)[vSel.handleIndex], a = h && h.p;
          if (a && (vSel.pull || vSel.part !== 'point')) {
            const out = vSel.pull || vSel.part === 'out', both = vSel.pull || (a.smooth && !e.altKey);
            if (e.altKey && !vSel.pull) a.smooth = false; if (vSel.pull) a.smooth = true;
            const m = { x: 2 * a.x - p.x, y: 2 * a.y - p.y };
            if (out) { a.ox = p.x; a.oy = p.y; if (both) { a.ix = m.x; a.iy = m.y; } } else { a.ix = p.x; a.iy = p.y; if (both) { a.ox = m.x; a.oy = m.y; } }
          } else { const q = snapPoint(p, e, vSel.snap || (vSel.snap = snapTargets([s]))); setHandle(s, vSel.handleIndex, q.x, q.y); }
        }
        renderVector(l); composite(); syncProps(true);
      }
      function pointsUp() {
        const moved = drawing && vSel && vSel.moved; drawing = false; snapLines = [];
        if (vSel) { vSel.mode = null; vSel.moved = false; vSel.snap = null; }
        if (moved) { pushHistory('Edited points'); renderLayerList(); }
        composite(); syncProps();
      }
      // Double-click a point to switch it between corner and curve, or the outline
      // to add a point there.
      function pointsDouble(p) {
        const l = objLayer(); let s = vShape(); if (!l || !s || l.locked) return;
        const h = hitHandle(l, p);
        if (s.type !== 'path') { if (h) return; const q = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, q); }
        if (h && h.part === 'point') {
          const a = shapeHandles(s)[h.handleIndex], c = contours(s)[a.ci].pts, i = a.i, q = a.p;
          if (q.ix != null || q.ox != null) { delete q.ix; delete q.iy; delete q.ox; delete q.oy; delete q.smooth; }
          else {
            const b = c[(i - 1 + c.length) % c.length], n = c[(i + 1) % c.length], dx = (n.x - b.x) / 5, dy = (n.y - b.y) / 5;
            Object.assign(q, { ix: q.x - dx, iy: q.y - dy, ox: q.x + dx, oy: q.y + dy, smooth: true });
          }
        } else if (!addPointAt(s, p)) { renderVector(l); composite(); return; }
        renderVector(l); composite(); pushHistory('Edited points'); renderLayerList();
      }
      function addPointAt(s, p) {
        let best = null, bd = (coarse() ? 20 : 10) / zoom;
        contours(s).forEach((c, ci) => { for (let i = 0; i < c.pts.length - (c.closed ? 0 : 1); i++) {
          const a = c.pts[i], b = c.pts[(i + 1) % c.pts.length], cv = [a, { x: a.ox ?? a.x, y: a.oy ?? a.y }, { x: b.ix ?? b.x, y: b.iy ?? b.y }, b];
          for (let k = 1; k < 40; k++) { const t = k / 40, u = 1 - t, straight = a.ox == null && b.ix == null;
            const q = straight ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : { x: u*u*u*cv[0].x + 3*u*u*t*cv[1].x + 3*u*t*t*cv[2].x + t*t*t*cv[3].x, y: u*u*u*cv[0].y + 3*u*u*t*cv[1].y + 3*u*t*t*cv[2].y + t*t*t*cv[3].y };
            const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = { ci, i, t, cv, a, b, straight }; } }
        } });
        if (!best) return false;
        const { ci, i, t, cv, a, b, straight } = best, mid = (m, n) => ({ x: m.x + (n.x - m.x) * t, y: m.y + (n.y - m.y) * t });
        let n;
        if (straight) n = mid(a, b);
        else {       // split the curve so its shape doesn't change
          const q0 = mid(cv[0], cv[1]), q1 = mid(cv[1], cv[2]), q2 = mid(cv[2], cv[3]), r0 = mid(q0, q1), r1 = mid(q1, q2), m = mid(r0, r1);
          a.ox = q0.x; a.oy = q0.y; b.ix = q2.x; b.iy = q2.y; n = { x: m.x, y: m.y, ix: r0.x, iy: r0.y, ox: r1.x, oy: r1.y, smooth: true };
        }
        const at = shapeHandles(s).findIndex(h => h.ci === ci && h.i === i);
        (ci ? s.more[ci - 1] : s.pts).splice(i + 1, 0, n); vSel.handleIndex = at + 1; vSel.part = 'point'; return true;
      }
      function deletePoint() {
        const l = objLayer(), s = vShape(); if (!l || !s || blockedLayer(l)) return false;
        const h = vSel.handleIndex != null && s.type === 'path' ? shapeHandles(s)[vSel.handleIndex] : null, c = h && (h.ci ? s.more[h.ci - 1] : s.pts);
        if (h && c.length > 2) { c.splice(h.i, 1); vSel.handleIndex = null; }
        else if (h && h.ci) { s.more.splice(h.ci - 1, 1); vSel.handleIndex = null; }
        else { l.shapes.splice(vSel.shapeIndex, 1); vSel = null; osel = []; }
        renderVector(l); composite(); pushHistory(h ? 'Deleted point' : 'Deleted object'); renderLayerList(); syncProps(); return true;
      }
      function drawVectorHandles() {
        if (tool !== 'vedit') return;
        const l = objLayer(), s = vShape(); if (!l || !s) return;
        vctx.save(); vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1.2 / zoom; vctx.beginPath(); shapePath(vctx, s); vctx.stroke(); vctx.restore();
        shapeHandles(s).forEach((h, i) => {
          const on = vSel.handleIndex === i, hov = vHover && vHover.handleIndex === i;
          // On a busy path only the chosen point shows its curve handles.
          pointMarks(h.p && (on || shapeHandles(s).length < 24) ? h.p : { x: h.x, y: h.y }, on, hov);
        });
      }
