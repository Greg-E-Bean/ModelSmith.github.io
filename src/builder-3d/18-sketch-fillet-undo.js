      // ── Drawing on the sketch plane ─────────────────────────────────────────
      const sketchSize = () => Math.max(0.05, parseFloat(document.getElementById('sk-fillet-rad').value) || 5);
      // How many millimetres one screen pixel covers at the pointer.
      function sketchPx() {
        const p = pt3D(0, 0); const q = activeSketch.liveCursor ? pt3D(activeSketch.liveCursor.x, activeSketch.liveCursor.y) : p;
        const d = Math.max(0.1, q.sub(camera.position).dot(camera.getWorldDirection(new THREE.Vector3())));
        return 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / renderer.domElement.clientHeight;
      }
      function nearestSegment(pt) {
        let best = -1, bd = pickPx(10, 20) * sketchPx();
        activeSketch.segments.forEach((s, i) => { const d = distanceToSegment(pt, s.p1, s.p2); if (d < bd) { bd = d; best = i; } });
        return best;
      }
      // The whole piece a segment belongs to: a line, or a curve up to its junctions.
      function sketchPiece(i) {
        const segs = activeSketch.segments; if (i < 0) return [];
        if (!segs[i].c) return [i];
        const g = sketchGraph(segs), out = new Set([i]), stack = [i];
        while (stack.length) { const k = stack.pop(); g.ends[k].forEach(v => { if (g.at[v].length !== 2) return; g.at[v].forEach(j => { if (!out.has(j) && segs[j].c === segs[i].c) { out.add(j); stack.push(j); } }); }); }
        return [...out];
      }
      function nearestCorner(pt) {
        const g = sketchGraph(activeSketch.segments); let best = null, bd = pickPx(16, 28) * sketchPx();
        g.pts.forEach((p, i) => { const d = p.distanceTo(pt); if (d < bd && isSketchNode(g, i)) { bd = d; best = p; } });
        return best;
      }
      // A real corner or end, not just a facet inside a curve.
      function isSketchNode(g, i) {
        if (g.at[i].length !== 2) return true;
        const [a, b] = g.at[i].map(k => activeSketch.segments[k].c);
        return !(a && a === b);
      }

      function filletCornerAt(pt) {
        const v = nearestCorner(pt); if (!v) { banner('Tap a corner to round it.'); return; }
        const c = sketchCorner(v, sketchSize());
        if (!c) { banner('That isn\'t a corner between two lines.'); return; }
        if (!c.fits) { banner(`${sketchSize()} mm is too big for that corner — try a smaller radius.`); return; }
        sketchSnapshot(); c.apply(); renderSegments();
        banner(`Corner rounded at ${sketchSize()} mm.`);
      }
      function roundAllCorners() {
        const g = sketchGraph(activeSketch.segments), pts = g.pts.filter((p, i) => g.at[i].length === 2 && isSketchNode(g, i)).map(p => p.clone());
        let done = 0, missed = 0; sketchSnapshot();
        pts.forEach(p => { const c = sketchCorner(p, sketchSize()); if (!c) return; if (c.fits) { c.apply(); done++; } else missed++; });
        if (!done) activeSketch.undoStack.pop();
        renderSegments();
        banner(done ? `Rounded ${done} corner${done > 1 ? 's' : ''}${missed ? ` — ${missed} too tight for this radius` : ''}.` : missed ? 'That radius is too big for these corners.' : 'No corners to round yet.');
      }

      // ── Sketch-level undo (per drawn element) ─────────────────────────────
      function cloneSegments(segs) {
        return segs.map(s => { const n = { p1: s.p1.clone(), p2: s.p2.clone() }; if (s.c) n.c = s.c; return n; });
      }
      function sketchSnapshot() {
        activeSketch.undoStack.push(cloneSegments(activeSketch.segments));
        if (activeSketch.undoStack.length > 60) activeSketch.undoStack.shift();
        activeSketch.redoStack.length = 0;   // a new action clears the redo branch
      }
      function sketchStep(from, to, word) {
        if (!from.length) { banner(`Nothing to ${word} in this sketch.`); return; }
        to.push(cloneSegments(activeSketch.segments));
        activeSketch.segments = from.pop();
        resetSketchInput(); banner(word === 'undo' ? 'Undo (sketch)' : 'Redo (sketch)');
      }
      const sketchUndo = () => sketchStep(activeSketch.undoStack, activeSketch.redoStack, 'undo');
      const sketchRedo = () => sketchStep(activeSketch.redoStack, activeSketch.undoStack, 'redo');
      function clearSketchHistory() {
        activeSketch.undoStack.length = 0;
        activeSketch.redoStack.length = 0;
      }
      function resetSketchInput() {
        activeSketch.tempPoints = []; activeSketch.arcStage = 0; activeSketch.drag = null; activeSketch.isSnapped = false;
        renderSegments(); hideDimOverlay();
      }
      // Stop the line or curve being drawn. A curve is kept as drawn so far.
      function finishSketchPath() {
        const t = activeSketch.tempPoints;
        if (activeSketch.tool === 'spline' && t.length >= 2) {
          sketchSnapshot(); addSketchPath(smoothCurve(t), true); splitAllIntersections();
        }
        const was = t.length > 0; resetSketchInput();
        return was;
      }
      function setSketchTool(tool) {
        finishSketchPath();
        activeSketch.tool = tool;
        document.querySelectorAll('.bld-sketch-tool').forEach(b => b.classList.toggle('active', b.dataset.stool === tool));
        const opt = document.getElementById('sk-round-opts'); if (opt) opt.style.display = tool === 'fillet' ? '' : 'none';
        renderSegments();
        banner(SKETCH_TIPS[tool] || '');
      }
      const SKETCH_TIPS = {
        line: 'Line — tap each point. Tap the first point again to close the shape, or press Done.',
        arc3: 'Arc — tap the start, then the end, then a point the arc should pass through.',
        spline: 'Curve — tap points along the way, then double-tap or press Done.',
        rect: 'Rectangle — tap one corner, then the opposite one.',
        circle: 'Circle — tap the centre, then the edge.',
        fillet: 'Round corner — set the radius, then tap a corner.',
        move: 'Move — drag a point, or drag a line or curve to shift it.',
        erase: 'Trim — tap a line or curve to remove it, up to where it meets another.'
      };

      function handleSketchDown() {
        let pt = getSketchPt2D(); if (!pt) return;
        activeSketch.liveCursor = pt.clone();
        const tool = activeSketch.tool, tmp = activeSketch.tempPoints;
        if (!tool) { banner('Choose a drawing tool first.'); return; }

        if (tool === 'erase') {
          const piece = new Set(sketchPiece(nearestSegment(pt)));
          if (!piece.size) return;
          sketchSnapshot();
          activeSketch.segments = activeSketch.segments.filter((_, i) => !piece.has(i));
          renderSegments(); return;
        }
        if (tool === 'fillet') { filletCornerAt(pt); return; }
        if (tool === 'move') { startSketchDrag(pt); return; }

        pt = constrainSketchPt(snapPoint(pt));
        if (tool === 'line') {
          if (!tmp.length) { activeSketch.tempPoints = [pt]; activeSketch.pathStart = pt.clone(); focusDimEntry(); }
          else {
            const last = tmp[tmp.length - 1];
            if (last.distanceTo(pt) < 1e-3) { finishSketchPath(); return; }   // second tap of a double-tap
            sketchSnapshot(); injectRawSegment(last, pt); splitAllIntersections();
            if (pt.distanceTo(activeSketch.pathStart) < 1e-3) { resetSketchInput(); banner('Shape closed.'); return; }
            activeSketch.tempPoints = [pt]; focusDimEntry();
          }
        } else if (tool === 'spline') {
          if (tmp.length && tmp[tmp.length - 1].distanceTo(pt) < 1e-3) { finishSketchPath(); return; }
          tmp.push(pt);
          if (tmp.length > 3 && pt.distanceTo(tmp[0]) < 1e-3) { finishSketchPath(); banner('Curve closed.'); return; }
        } else if (tool === 'arc3') {
          if (tmp.length && tmp[tmp.length - 1].distanceTo(pt) < 1e-3) return;
          tmp.push(pt); activeSketch.arcStage = tmp.length;
          if (tmp.length === 3) {
            sketchSnapshot(); addSketchPath(arcThrough(tmp[0], tmp[2], tmp[1]).pts, true); splitAllIntersections();
            activeSketch.tempPoints = []; activeSketch.arcStage = 0; hideDimOverlay();
          }
        } else if (tool === 'rect' || tool === 'circle') {
          if (!tmp.length) { tmp.push(pt); focusDimEntry(); }
          else {
            tool === 'rect' ? buildRect(tmp[0], pt) : buildCircle(tmp[0], tmp[0].distanceTo(pt));
            activeSketch.tempPoints = []; hideDimOverlay();
          }
        }
        renderSegments(pt);
      }
      function constrainSketchPt(pt) {
        return activeSketch.tool === 'rect' && activeSketch.tempPoints.length === 1 && (shiftHeld || aspectLock3D) ? squareSketchPt(activeSketch.tempPoints[0], pt) : pt;
      }

      // Drag a point (and whatever joins it), or a whole line or curve.
      function startSketchDrag(pt) {
        const segs = activeSketch.segments, v = nearestCorner(pt), eps = 0.006;
        const ends = [];
        if (v) {
          segs.forEach((s, i) => ['p1', 'p2'].forEach(k => { if (s[k].distanceTo(v) < eps) ends.push(s.c ? { curve: sketchPiece(i), k: [i, k] } : { i, k }); }));
        } else {
          const i = nearestSegment(pt); if (i < 0) return;
          const pts = []; sketchPiece(i).forEach(j => pts.push(segs[j].p1, segs[j].p2));
          segs.forEach((s, j) => ['p1', 'p2'].forEach(k => { if (pts.some(p => p.distanceTo(s[k]) < eps)) ends.push({ i: j, k }); }));
        }
        activeSketch.drag = { from: (v || pt).clone(), orig: cloneSegments(segs), ends, moved: false, point: !!v };
      }
      function moveSketchDrag(pt) {
        const d = activeSketch.drag;
        if (!d.moved) { if (pt.distanceTo(d.from) < 2 * sketchPx()) return; sketchSnapshot(); d.moved = true; }
        const by = pt.clone().sub(d.from), segs = cloneSegments(d.orig);
        d.ends.forEach(e => {
          if (!e.curve) { segs[e.i][e.k].add(by); return; }
          // the end of a curve: turn and stretch it about its other end
          const all = []; e.curve.forEach(j => all.push(d.orig[j].p1, d.orig[j].p2));
          const other = all.reduce((m, p) => p.distanceTo(d.from) > m.distanceTo(d.from) ? p : m), g = sketchGraph(e.curve.map(j => d.orig[j]));
          const tip = g.pts.filter((p, i) => g.at[i].length === 1 && p.distanceTo(d.from) > 0.01)[0] || other;
          const a = d.from.clone().sub(tip), b = pt.clone().sub(tip), L = a.lengthSq() || 1, re = a.dot(b) / L, im = (a.x * b.y - a.y * b.x) / L;
          e.curve.forEach(j => ['p1', 'p2'].forEach(k => { const q = d.orig[j][k].clone().sub(tip); segs[j][k].set(tip.x + q.x * re - q.y * im, tip.y + q.x * im + q.y * re); }));
        });
        activeSketch.segments = segs;
      }
      function handleSketchUp() {
        const d = activeSketch.drag; if (!d) return;
        activeSketch.drag = null;
        if (d.moved) { splitAllIntersections(); }
        renderSegments();
      }

      // Reusable geometry builders (shared by drag-to-size and typed entry).
      function buildRect(n0, n1) {
        if (Math.abs(n0.x - n1.x) < 1e-3 || Math.abs(n0.y - n1.y) < 1e-3) return;
        sketchSnapshot();
        addSketchPath([n0, new THREE.Vector2(n1.x, n0.y), n1, new THREE.Vector2(n0.x, n1.y), n0]);
        splitAllIntersections();
      }
      function buildCircle(center, radius) {
        if (radius < 1e-3) return;
        sketchSnapshot(); addSketchPath(circlePoints(center, radius), true); splitAllIntersections();
      }

      // Force a sketch point to make a square relative to the anchor (equal |dx|,|dy|),
      // used when Shift is held or the aspect-lock toggle is on while drawing a rect.
      function squareSketchPt(anchor, pt) {
        const dx = pt.x - anchor.x, dy = pt.y - anchor.y;
        const s = Math.max(Math.abs(dx), Math.abs(dy));
        return new THREE.Vector2(anchor.x + Math.sign(dx || 1) * s, anchor.y + Math.sign(dy || 1) * s);
      }
      function handleSketchMove() {
        let pt = getSketchPt2D(); if (!pt) return;
        activeSketch.liveCursor = pt.clone();
        if (activeSketch.drag) { moveSketchDrag(activeSketch.drag.point ? snapPoint(pt, true) : pt); renderSegments(pt); return; }
        if (!activeSketch.tool) return;
        if (!['erase', 'move', 'fillet'].includes(activeSketch.tool)) pt = constrainSketchPt(snapPoint(pt));
        renderSegments(pt);
        updateDimOverlay(pt);
      }

      // Live dimension readout while sketching. The box is docked (bottom-center)
      // so it can be clicked and typed into. It shows the field(s) for the active
      // tool:  line → length · circle → radius · rect → width × height · arc → radius.
      function updateDimOverlay(cursor) {
        const box    = document.getElementById('dim-entry');
        const input  = document.getElementById('dim-entry-input');
        const input2 = document.getElementById('dim-entry-input2');
        const lead   = document.getElementById('dim-lead');
        const sep    = document.getElementById('dim-sep');
        const unit2  = document.getElementById('dim-unit2');

        const tool = activeSketch.tool;
        const started = activeSketch.tempPoints.length > 0;
        const drawingLine   = (tool === 'line'   && started);
        const drawingCircle = (tool === 'circle' && started);
        const drawingRect   = (tool === 'rect'   && started);
        const drawingArc    = (tool === 'arc3'   && started);

        if (!(drawingLine || drawingCircle || drawingRect || drawingArc)) { box.classList.remove('show'); setViewBadgeSketch(null); return; }

        // Remember the live cursor so a typed value knows which direction to grow.
        activeSketch.liveCursor = cursor.clone ? cursor.clone() : new THREE.Vector2(cursor.x, cursor.y);

        const anchor = activeSketch.tempPoints[0];
        const showSecond = drawingRect;
        sep.style.display    = showSecond ? '' : 'none';
        input2.style.display = showSecond ? '' : 'none';
        unit2.style.display  = showSecond ? '' : 'none';

        if (drawingRect) {
          lead.textContent = 'W';
          const w = Math.abs(cursor.x - anchor.x), h = Math.abs(cursor.y - anchor.y);
          if (document.activeElement !== input)  input.value  = w.toFixed(1);
          if (document.activeElement !== input2) input2.value = h.toFixed(1);
          setViewBadgeSketch(`${w.toFixed(1)} × ${h.toFixed(1)} mm`);
        } else if (drawingCircle) {
          lead.textContent = 'Radius';
          const r = anchor.distanceTo(cursor);
          if (document.activeElement !== input) input.value = r.toFixed(1);
          setViewBadgeSketch(`r ${r.toFixed(1)} mm · ⌀ ${(r*2).toFixed(1)} mm`);
        } else {
          const arc = drawingArc && activeSketch.tempPoints.length === 2 ? arcThrough(anchor, cursor, activeSketch.tempPoints[1]) : null;
          lead.textContent = arc ? 'Radius' : 'Length';
          const from = activeSketch.tempPoints[activeSketch.tempPoints.length - 1];
          const len = arc ? arc.r : from.distanceTo(cursor);
          if (document.activeElement !== input) input.value = len.toFixed(1);
          // For a running polyline, also show the total length drawn so far.
          if (drawingArc) {
            setViewBadgeSketch(arc ? (isFinite(len) ? `r ${len.toFixed(1)} mm` : 'straight') : `${len.toFixed(1)} mm`);
          } else {
            const total = sketchPathLength() + len;
            setViewBadgeSketch(activeSketch.tempPoints.length > 1
              ? `seg ${len.toFixed(1)} mm · total ${total.toFixed(1)} mm`
              : `${len.toFixed(1)} mm`);
          }
        }
        box.classList.add('show');
      }

      // Sum the length of the segments already placed in the current polyline draw.
      function sketchPathLength() {
        const pts = activeSketch.tempPoints;
        let total = 0;
        for (let i = 1; i < pts.length; i++) total += pts[i-1].distanceTo(pts[i]);
        return total;
      }

      // Swap the top-right badge between its idle "mm · Z-up" label and a live
      // measurement while sketching. Passing null restores the idle label.
      function setViewBadgeSketch(text) {
        const el = document.getElementById('view-badge-text');
        if (!el) return;
        el.textContent = text || 'mm · Z-up';
        const badge = document.getElementById('view-badge');
        if (badge) badge.classList.toggle('measuring', !!text);
      }

      function hideDimOverlay() {
        const box = document.getElementById('dim-entry');
        box.classList.remove('show');
        const i1 = document.getElementById('dim-entry-input');
        const i2 = document.getElementById('dim-entry-input2');
        if (document.activeElement === i1 || document.activeElement === i2) { i1.blur(); i2.blur(); }
        dimTypedActive = false;
        setViewBadgeSketch(null);   // restore the idle "mm · Z-up" label
      }

      // Show the dimension box when a shape starts. On desktop we also focus the
      // field so you can type a size right away. On touch devices we DON'T auto-focus
      // — that would pop the on-screen keyboard up every time you pick a tool; instead
      // the box just appears and you tap it when you actually want to type a value.
      const IS_TOUCH = (typeof window !== 'undefined') &&
        ('ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0);
      function focusDimEntry() {
        const box = document.getElementById('dim-entry');
        box.classList.add('show');
        if (IS_TOUCH) return;   // leave the keyboard closed on phones/tablets
        const input = document.getElementById('dim-entry-input');
        // slight delay so the box is visible/laid out before focusing
        setTimeout(() => { input.focus(); input.select(); }, 0);
      }

      // Commit typed dimensions for whichever tool is active.
      function commitTypedDimension() {
        const input  = document.getElementById('dim-entry-input');
        const input2 = document.getElementById('dim-entry-input2');
        const tool = activeSketch.tool;
        if (activeSketch.tempPoints.length === 0) return;

        const anchor = activeSketch.tempPoints[0];
        const cursor = activeSketch.liveCursor || getSketchPt2D() || new THREE.Vector2(anchor.x + 1, anchor.y);

        if (tool === 'arc3') {                     // typed radius (or the straight-line length first)
          const val = parseFloat(input.value), t = activeSketch.tempPoints; if (isNaN(val) || val <= 0) return;
          if (t.length === 1) { const d = cursor.clone().sub(t[0]); t.push(t[0].clone().addScaledVector(d.length() < 1e-6 ? new THREE.Vector2(1, 0) : d.normalize(), val)); activeSketch.arcStage = 2; renderSegments(cursor); focusDimEntry(); return; }
          const half = t[0].distanceTo(t[1]) / 2;
          if (val < half) { banner(`The radius has to be at least ${half.toFixed(1)} mm to reach both ends.`); return; }
          const mid = t[0].clone().add(t[1]).multiplyScalar(0.5), d = t[1].clone().sub(t[0]).normalize(), n = new THREE.Vector2(-d.y, d.x);
          if (cursor.clone().sub(mid).dot(n) < 0) n.negate();
          const far = cursor.distanceTo(mid) > val, rise = far ? val + Math.sqrt(val * val - half * half) : val - Math.sqrt(val * val - half * half);
          sketchSnapshot(); addSketchPath(arcThrough(t[0], mid.addScaledVector(n, rise), t[1]).pts, true); splitAllIntersections();
          resetSketchInput(); banner(`Arc: radius ${val.toFixed(1)} mm`);
          return;
        }
        if (tool === 'line') {
          const val = parseFloat(input.value);
          if (isNaN(val) || val <= 0) return;
          const last = activeSketch.tempPoints[activeSketch.tempPoints.length - 1];
          let dir = new THREE.Vector2(cursor.x - last.x, cursor.y - last.y);
          if (dir.length() < 1e-6) dir.set(1, 0);
          dir.normalize();
          const next = new THREE.Vector2(last.x + dir.x * val, last.y + dir.y * val);
          sketchSnapshot();
          injectRawSegment(last, next);
          activeSketch.tempPoints = [next];
          splitAllIntersections(); renderSegments(next);
          banner(`Line: ${val.toFixed(1)} mm`);
          // keep drawing the chain: refocus for the next segment
          focusDimEntry();
          return;
        }
        if (tool === 'circle') {
          const r = parseFloat(input.value);
          if (isNaN(r) || r <= 0) return;
          buildCircle(anchor, r);
          activeSketch.tempPoints = [];
          renderSegments(); hideDimOverlay();
          banner(`Circle: radius ${r.toFixed(1)} mm`);
          return;
        }
        if (tool === 'rect') {
          const w = parseFloat(input.value), h = parseFloat(input2.value);
          if (isNaN(w) || isNaN(h) || w <= 0 || h <= 0) return;
          const dirX = (cursor.x < anchor.x) ? -1 : 1;
          const dirY = (cursor.y < anchor.y) ? -1 : 1;
          buildRect(anchor, new THREE.Vector2(anchor.x + dirX * w, anchor.y + dirY * h));
          activeSketch.tempPoints = [];
          renderSegments(); hideDimOverlay();
          banner(`Rectangle: ${w.toFixed(1)} × ${h.toFixed(1)} mm`);
          return;
        }
      }

      function distanceToSegment(p, a, b) {
        let l2 = a.distanceToSquared(b); if (l2 === 0) return p.distanceTo(a);
        let l = Math.max(0, Math.min(1, ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / l2));
        return p.distanceTo(new THREE.Vector2(a.x + l * (b.x - a.x), a.y + l * (b.y - a.y)));
      }

      // Draw the sketch: closed areas are tinted, loose ends are flagged, and the
      // piece under the pointer lights up for Trim and Move.
      function renderSegments(cursor = null) {
        const g = activeSketch.visualizerGroup, tool = activeSketch.tool, segs = activeSketch.segments; emptyGroup(g);
        if (window.invalidate3D) window.invalidate3D();
        const px = sketchPx(), w3 = (p) => pt3D(p.x, p.y);
        const flat = (pts, o) => { const a = []; for (let i = 0; i + 1 < pts.length; i++) { const p = w3(pts[i]), q = w3(pts[i + 1]); a.push(p.x, p.y, p.z, q.x, q.y, q.z); } if (a.length) g.add(fatLines(a, Object.assign({ onTop: true }, o))); };
        const many = (list, o) => { const a = []; list.forEach(s => { const p = w3(s.p1), q = w3(s.p2); a.push(p.x, p.y, p.z, q.x, q.y, q.z); }); if (a.length) g.add(fatLines(a, Object.assign({ onTop: true }, o))); };
        const basis = new THREE.Matrix4().makeBasis(activeSketch.u, activeSketch.v, activeSketch.n);
        const dot = (p, sizePx, color, sides) => {
          const m = new THREE.Mesh(new THREE.CircleGeometry(sizePx * px, sides || 20, sides === 4 ? Math.PI / 4 : sides === 3 ? Math.PI / 2 : 0), new THREE.MeshBasicMaterial({ color, depthTest: false, side: THREE.DoubleSide, transparent: true }));
          m.userData.ownMaterial = true; m.quaternion.setFromRotationMatrix(basis); m.position.copy(w3(p)); m.renderOrder = 998; m.raycast = () => {}; g.add(m);
        };

        const info = segs.length < 6000 ? sketchRegions(segs) : { shapes: [], openEnds: [], holes: 0 };
        activeSketch.closed = info.shapes.length;
        info.shapes.forEach(sh => {
          const m = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: 0x2dd4a0, transparent: true, opacity: .16, depthTest: false, side: THREE.DoubleSide }));
          m.userData.ownMaterial = true; m.quaternion.setFromRotationMatrix(basis); m.position.copy(activeSketch.origin); m.renderOrder = 985; m.raycast = () => {}; g.add(m);
        });
        const hot = new Set(cursor && !activeSketch.drag && (tool === 'erase' || (tool === 'move' && !nearestCorner(cursor))) ? sketchPiece(nearestSegment(cursor)) : []);
        many(segs.filter((_, i) => !hot.has(i)), { color: 0x35e0ab, width: 2.8 });
        many(segs.filter((_, i) => hot.has(i)), { color: tool === 'erase' ? 0xff5d5d : 0xffd166, width: 4.2, order: 995 });
        const graph = sketchGraph(segs);
        graph.pts.forEach((p, i) => { if (graph.at[i].length !== 1 && isSketchNode(graph, i)) dot(p, 3.2, 0xffffff); });
        info.openEnds.forEach(p => { dot(p, 5.5, 0xff8a2b); dot(p, 2.4, 0x14181e); });

        const st = document.getElementById('t3-sketch-info');
        if (st) st.textContent = !segs.length ? 'Draw a closed shape' : info.openEnds.length ? `${info.openEnds.length} loose end${info.openEnds.length > 1 ? 's' : ''} (orange)` : info.shapes.length ? `${info.shapes.length} closed shape${info.shapes.length > 1 ? 's' : ''}${info.holes ? `, ${info.holes} hole${info.holes > 1 ? 's' : ''}` : ''}` : '';
        const fin = document.getElementById('t3-sketch-finish'); if (fin) fin.disabled = !info.shapes.length;
        const done = document.getElementById('t3-sketch-done'); if (done) done.style.display = activeSketch.tempPoints.length ? '' : 'none';
        if (!cursor) return;

        const t = activeSketch.tempPoints, o = { color: 0xd6ff8a, width: 2.2, opacity: .95, order: 994 };
        if (tool === 'fillet') {
          const v = nearestCorner(cursor), c = v && sketchCorner(v, sketchSize());
          if (c && c.fits) flat(c.arc, { color: 0xffd166, width: 3.6 }); else if (c) dot(v, 7, 0xff5d5d);
          return;
        }
        if (tool === 'move') { const v = nearestCorner(cursor); if (v) dot(v, 7, 0xffd166); return; }
        if (tool === 'erase') return;
        if (t.length) {
          const last = t[t.length - 1];
          if (activeSketch.guide) flat([activeSketch.guide.from, cursor.clone().addScaledVector(activeSketch.guide.dir, 60 * px)], { color: 0x5aa9ff, width: 1.2, opacity: .7 });
          if (tool === 'line') flat([last, cursor], o);
          else if (tool === 'rect') flat([t[0], new THREE.Vector2(cursor.x, t[0].y), cursor, new THREE.Vector2(t[0].x, cursor.y), t[0]], o);
          else if (tool === 'circle') flat(circlePoints(t[0], Math.max(1e-3, t[0].distanceTo(cursor))), o);
          else if (tool === 'arc3') flat(t.length === 2 ? arcThrough(t[0], cursor, t[1]).pts : [t[0], cursor], o);
          else if (tool === 'spline') flat(smoothCurve([...t, cursor]), o);
          t.forEach(p => dot(p, 4, 0xd6ff8a));
        }
        // the marker's shape says what it has snapped to
        const k = activeSketch.isSnapped && activeSketch.snapKind;
        dot(cursor, k ? 6 : 3.5, k ? 0xff4d8d : 0x5aa9ff, k === 'end' ? 4 : k === 'middle' ? 3 : 20);
      }

      function extractClosedShapes() { return sketchRegions(activeSketch.segments).shapes; }

      // The on-screen form of a baked sketch: a translucent face and outline per
      // closed loop. Used when baking, and when a saved scene is reopened.
      function buildSketchGroup(data) {
        const group = new THREE.Group();
        data.shapes.forEach(shape => {
          const face = new THREE.ShapeGeometry(shape);
          face.applyMatrix4(data.projectionMatrix);
          group.add(
            new THREE.Mesh(face, new THREE.MeshStandardMaterial({ color: 0xa8ff78, roughness: 0.4, side: THREE.DoubleSide, transparent: true, opacity: 0.3 })),
            new THREE.LineSegments(new THREE.EdgesGeometry(face), new THREE.LineBasicMaterial({ color: 0x2dd4a0 })));
        });
        group.userData = data;
        // Put the group's origin on the shape (not the plane centre) so the
        // move/scale/rotate gizmo appears on the geometry.
        recenterSketchGroup(group);
        return group;
      }

      function bakeSketch() {
        finishSketchPath();
        let loops = extractClosedShapes();
        if (loops.length === 0) return banner('There\'s no closed shape yet — join up the ends marked in orange.');

        sketchLayerCount++;
        const tf = new THREE.Matrix4().makeBasis(activeSketch.u, activeSketch.v, activeSketch.n).setPosition(activeSketch.origin);

        const bakeGroup = buildSketchGroup({
          isSketch: true,
          shapes: loops,
          projectionMatrix: tf.clone(),
          // Everything needed to re-open this sketch for editing later:
          segments: cloneSegments(activeSketch.segments),
          planeOrigin: activeSketch.origin.clone(),
          planeU: activeSketch.u.clone(),
          planeV: activeSketch.v.clone(),
          planeN: activeSketch.n.clone()
        });
        bakeGroup.name = `Sketch Layer ${sketchLayerCount}`;
        scene.add(bakeGroup); objects.push(bakeGroup);
        activeSketch.gridVisual.visible = false;
        emptyGroup(activeSketch.visualizerGroup);
        document.getElementById('sketch-tools').style.display = 'none';
        currentMode = 'select';
        activeSketch.arcStage = 0;
        
        activeSketch.segments = [];
        saveHistory('Finished sketch'); updateStatus();
        // Pulling it into a solid is nearly always the next step.
        setActiveTool('pushpull'); selectOnly(bakeGroup); updateStatus(); updateFloatingHUD();
        banner('Sketch finished. Set a distance and press Apply to make it solid.');
      }

      // Reopen a previously baked sketch layer for editing: restore its plane and
      // segments into the live sketch, remove the baked mesh, and re-enter drawing
      // mode. Re-baking creates a fresh layer with the edited profile.
      function editBakedSketch(grp) {
        if (!grp || !grp.userData.isSketch) return;
        if (!grp.userData.segments) { banner("This sketch was made before edit support — redraw it to enable editing."); return; }

        // Switch to the Sketch tool so the panel/tools are visible.
        setActiveTool('sketch');

        // Restore the plane basis this sketch was drawn on.
        activeSketch.origin.copy(grp.userData.planeOrigin);
        activeSketch.u.copy(grp.userData.planeU);
        activeSketch.v.copy(grp.userData.planeV);
        activeSketch.n.copy(grp.userData.planeN);
        activeSketch.plane.setFromNormalAndCoplanarPoint(activeSketch.n, activeSketch.origin);

        activeSketch.gridVisual.position.copy(activeSketch.origin);
        activeSketch.gridVisual.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), activeSketch.n);
        activeSketch.gridVisual.visible = true;

        // Restore the segments to edit.
        activeSketch.segments = cloneSegments(grp.userData.segments);
        activeSketch.tempPoints = []; activeSketch.arcStage = 0; activeSketch.tool = null;
        clearSketchHistory();
        document.getElementById('floating-hud').style.display = 'flex';

        // Remove the old baked layer (the edit replaces it on re-bake).
        detachGroupPivot && detachGroupPivot();
        scene.remove(grp);
        objects = objects.filter(o => o !== grp);
        if (selected.includes(grp)) { selected = []; transformControl.detach(); }

        currentMode = 'sketching';
        transformControl.detach();
        document.getElementById('sketch-tools').style.display = 'block';
        saveHistory(); updateStatus();
        setSketchTool('move');
        banner('Editing the sketch — drag points to adjust it, then press Finish.');
      }

