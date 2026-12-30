      // ── Vector objects: geometry ────────────────────────────────────────────
      // Two sorts of shape live in a vector layer's list:
      //   box shapes   x1,y1,x2,y2 and an optional turn `rot` about their middle
      //   point shapes 'line' and 'arrow' (two ends) and 'path'
      // A path point is {x,y} with optional curve handles ix,iy (coming in) and
      // ox,oy (going out). `more` holds further outlines, such as holes.
      const BOXY = /^(rect|ellipse|triangle|hexagon|polygon|star)$/;
      const contours = (s) => [{ pts: s.pts || [], closed: !!s.closed }, ...(s.more || []).map(pts => ({ pts, closed: true }))];
      const mapPt = (p, f) => {
        const q = f(p.x, p.y), r = { ...p, x: q.x, y: q.y };
        if (p.ix != null) { const a = f(p.ix, p.iy); r.ix = a.x; r.iy = a.y; }
        if (p.ox != null) { const a = f(p.ox, p.oy); r.ox = a.x; r.oy = a.y; }
        return r;
      };
      const turned = (x, y, cx, cy, a) => { const c = Math.cos(a), s = Math.sin(a); return { x: cx + (x - cx) * c - (y - cy) * s, y: cy + (x - cx) * s + (y - cy) * c }; };

      // The shape's own box, before any turn.
      function shapeBox(s) {
        if (s.type !== 'path') return { x0: Math.min(s.x1, s.x2), y0: Math.min(s.y1, s.y2), x1: Math.max(s.x1, s.x2), y1: Math.max(s.y1, s.y2) };
        const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        contours(s).forEach(c => flattenContour(c.pts, c.closed, 8).forEach(p => { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }));
        return b;
      }
      // The upright box around the shape as it is seen.
      function shapeBounds(s) {
        const b = shapeBox(s); if (!s.rot) return b;
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        const q = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => turned(x, y, cx, cy, s.rot));
        return { x0: Math.min(...q.map(p => p.x)), y0: Math.min(...q.map(p => p.y)), x1: Math.max(...q.map(p => p.x)), y1: Math.max(...q.map(p => p.y)) };
      }
      const joinBounds = (list) => list.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));

      // Curves as a run of straight steps. Pass `n` steps for speed, or leave it out
      // for steps short enough not to show.
      function flattenContour(pts, closed, n) {
        const out = []; if (!pts.length) return out;
        out.push({ x: pts[0].x, y: pts[0].y });
        for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
          const a = pts[i - 1], b = pts[i % pts.length];
          if (a.ox == null && b.ix == null) { if (i < pts.length) out.push({ x: b.x, y: b.y }); continue; }
          const c1x = a.ox ?? a.x, c1y = a.oy ?? a.y, c2x = b.ix ?? b.x, c2y = b.iy ?? b.y;
          const len = Math.hypot(c1x - a.x, c1y - a.y) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(b.x - c2x, b.y - c2y);
          const k = n || Math.max(6, Math.min(64, Math.ceil(Math.sqrt(len) * 1.6)));
          for (let j = 1; j <= k; j++) {
            if (j === k && i === pts.length) break;
            const t = j / k, u = 1 - t;
            out.push({ x: u*u*u*a.x + 3*u*u*t*c1x + 3*u*t*t*c2x + t*t*t*b.x, y: u*u*u*a.y + 3*u*u*t*c1y + 3*u*t*t*c2y + t*t*t*b.y });
          }
        }
        return out;
      }

      function moveShape(s, dx, dy) {
        if (s.type === 'path') { const f = (x, y) => ({ x: x + dx, y: y + dy }); s.pts = s.pts.map(p => mapPt(p, f)); if (s.more) s.more = s.more.map(c => c.map(p => mapPt(p, f))); }
        else { s.x1 += dx; s.x2 += dx; s.y1 += dy; s.y2 += dy; }
      }
      // Rebuild `s` from an earlier copy `o`, with every point moved by `f`. A box
      // shape can't hold a slant, so it takes its new middle, size and turn.
      function placeShape(s, o, f, kx, ky, turn) {
        if (s.type === 'path') { s.pts = o.pts.map(p => mapPt(p, f)); if (o.more) s.more = o.more.map(c => c.map(p => mapPt(p, f))); return; }
        if (!BOXY.test(s.type)) { const a = f(o.x1, o.y1), b = f(o.x2, o.y2); s.x1 = a.x; s.y1 = a.y; s.x2 = b.x; s.y2 = b.y; return; }
        const c = f((o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2), hw = (o.x2 - o.x1) / 2 * Math.abs(kx), hh = (o.y2 - o.y1) / 2 * Math.abs(ky);
        s.x1 = c.x - hw; s.x2 = c.x + hw; s.y1 = c.y - hh; s.y2 = c.y + hh;
        s.rot = (o.rot || 0) + (turn || 0); if (Math.abs(s.rot) < 1e-9) delete s.rot;
      }

      // Any shape as a path with points and curves you can edit.
      function toPath(s) {
        if (s.type === 'path') return copyOf(s);
        const p = { ...copyOf(s), type: 'path', closed: s.type !== 'line' };
        ['x1', 'y1', 'x2', 'y2', 'rot', 'radius', 'sides', 'points', 'inner'].forEach(k => delete p[k]);
        const b = shapeBox(s), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2, K = 0.5522847498;
        if (s.type === 'ellipse') {
          p.pts = [[0, -1, 1, 0], [1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1]].map(([x, y, tx, ty]) => ({ smooth: true,
            x: cx + x * rx, y: cy + y * ry, ox: cx + (x + tx * K) * rx, oy: cy + (y + ty * K) * ry, ix: cx + (x - tx * K) * rx, iy: cy + (y - ty * K) * ry }));
        } else if (s.type === 'rect' && s.radius) {
          const r = Math.min(s.radius, rx, ry), k = r * (1 - K);
          p.pts = [
            { x: b.x0 + r, y: b.y0, ix: b.x0 + k, iy: b.y0 }, { x: b.x1 - r, y: b.y0, ox: b.x1 - k, oy: b.y0 },
            { x: b.x1, y: b.y0 + r, ix: b.x1, iy: b.y0 + k }, { x: b.x1, y: b.y1 - r, ox: b.x1, oy: b.y1 - k },
            { x: b.x1 - r, y: b.y1, ix: b.x1 - k, iy: b.y1 }, { x: b.x0 + r, y: b.y1, ox: b.x0 + k, oy: b.y1 },
            { x: b.x0, y: b.y1 - r, ix: b.x0, iy: b.y1 - k }, { x: b.x0, y: b.y0 + r, ox: b.x0, oy: b.y0 + k }];
        } else {
          p.pts = [];
          const rec = { moveTo: (x, y) => p.pts.push({ x, y }), lineTo: (x, y) => p.pts.push({ x, y }), closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
            rect: (x, y, w, h) => p.pts.push({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }) };
          shapePath(rec, { ...s, rot: 0 });
        }
        if (s.rot) p.pts = p.pts.map(q => mapPt(q, (x, y) => turned(x, y, cx, cy, s.rot)));
        return p;
      }

      // ── The box with handles, shared by objects and Transform ──
      // g = { cx, cy, w, h, a }. Handles are named by side: hx, hy in -1, 0, 1.
      const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      const coarse = () => window.matchMedia('(pointer: coarse)').matches;
      const gizPoint = (g, hx, hy) => turned(g.cx + hx * g.w / 2, g.cy + hy * g.h / 2, g.cx, g.cy, g.a);
      function gizHit(g, p, anywhere) {
        const r = (coarse() ? 18 : 9) / zoom;
        let best = null, bd = r;
        HANDLES.forEach(([hx, hy]) => {
          if (hx * hy === 0 && Math.min(g.w, g.h) * zoom < 40) return;      // too small for side handles
          const q = gizPoint(g, hx, hy), d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bd) { bd = d; best = { mode: 'scale', hx, hy }; }
        });
        if (best) return best;
        const l = turned(p.x, p.y, g.cx, g.cy, -g.a);
        if (Math.abs(l.x - g.cx) <= g.w / 2 && Math.abs(l.y - g.cy) <= g.h / 2) return { mode: 'move' };
        const near = HANDLES.some(([hx, hy]) => { if (!hx || !hy) return false; const q = gizPoint(g, hx, hy); return Math.hypot(q.x - p.x, q.y - p.y) < (coarse() ? 44 : 28) / zoom; });
        return near || anywhere ? { mode: 'rotate' } : null;
      }
      // The far side stays put (or the middle does, with Alt).
      function gizScale(g, hx, hy, p, keep, fromMiddle) {
        const l = turned(p.x, p.y, g.cx, g.cy, -g.a), lx = l.x - g.cx, ly = l.y - g.cy, hw = Math.max(0.5, g.w / 2), hh = Math.max(0.5, g.h / 2);
        const ax = fromMiddle ? 0 : -hx * hw, ay = fromMiddle ? 0 : -hy * hh;
        let kx = hx ? (lx - ax) / (hx * hw - ax) : 1, ky = hy ? (ly - ay) / (hy * hh - ay) : 1;
        if (keep && hx && hy) { const dx = hx * hw - ax, dy = hy * hh - ay; kx = ky = ((lx - ax) * dx + (ly - ay) * dy) / (dx * dx + dy * dy); }
        const safe = (k) => Math.abs(k) < 0.01 ? (k < 0 ? -0.01 : 0.01) : k;
        kx = safe(kx); ky = safe(ky);
        const c = turned(g.cx + ax * (1 - kx), g.cy + ay * (1 - ky), g.cx, g.cy, g.a);
        return { cx: c.x, cy: c.y, kx, ky };
      }
      function gizDraw(g) {
        const px = 1 / zoom, col = '#4fb8d8';
        vctx.save(); vctx.strokeStyle = col; vctx.lineWidth = 1.25 * px; vctx.beginPath();
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => { const q = gizPoint(g, a, b); i ? vctx.lineTo(q.x, q.y) : vctx.moveTo(q.x, q.y); });
        vctx.closePath(); vctx.stroke();
        const r = (coarse() ? 6 : 4) * px;
        HANDLES.forEach(([hx, hy]) => {
          if (hx * hy === 0 && Math.min(g.w, g.h) * zoom < 40) return;
          const q = gizPoint(g, hx, hy);
          vctx.save(); vctx.translate(q.x, q.y); vctx.rotate(g.a); vctx.fillStyle = '#fff'; vctx.fillRect(-r, -r, 2 * r, 2 * r); vctx.strokeRect(-r, -r, 2 * r, 2 * r); vctx.restore();
        });
        vctx.restore();
      }
      function gizCursor(g, hit) {
        if (!hit) return 'default';
        if (hit.mode === 'move') return 'move';
        if (hit.mode === 'rotate') return 'alias';
        const a = Math.atan2(hit.hy * g.h, hit.hx * g.w) + g.a, k = ((Math.round(a / (Math.PI / 4)) % 4) + 4) % 4;
        return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][k];
      }

      // ── Selecting objects ───────────────────────────────────────────────────
      let osel = [];           // the selected shapes, all in the active layer
      let objDrag = null;
      const scratchCtx = document.createElement('canvas').getContext('2d');
      function overShape(s, p, inside) {
        const c = scratchCtx; c.beginPath(); shapePath(c, s);
        c.lineWidth = Math.max(s.strokeOn !== false ? s.width || 2 : 0, (coarse() ? 18 : 8) / zoom);
        if (s.type !== 'line' && (inside || (s.fill && s.fill !== 'transparent')) && c.isPointInPath(p.x, p.y)) return true;
        return (s.strokeOn !== false || !s.fill || s.fill === 'transparent' || inside) && c.isPointInStroke(p.x, p.y);
      }
      // The object under the pointer, topmost first, in any vector layer that shows.
      // Painted parts win; the empty middle of an outline counts if nothing else does.
      function objectAt(p, only) {
        for (const inside of [false, true]) for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i];
          if (l.kind !== 'vector' || l.locked || !effVisible(l) || (only && l !== only)) continue;
          for (let k = l.shapes.length - 1; k >= 0; k--) if (overShape(l.shapes[k], p, inside)) return { l, s: l.shapes[k], i: k };
        }
        return null;
      }
      const objLayer = () => { const l = active(); return l && l.kind === 'vector' ? l : null; };
      const withGroup = (l, list) => { const g = new Set(list.map(s => s.gid).filter(Boolean)); return l.shapes.filter(s => list.includes(s) || g.has(s.gid)); };
      function objGizmo() {
        const l = objLayer(); if (!l) return null;
        osel = osel.filter(s => l.shapes.includes(s)); if (!osel.length) return null;
        const one = osel.length === 1 ? osel[0] : null, b = one ? shapeBox(one) : joinBounds(osel.map(shapeBounds));
        return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0, a: one && one.rot || 0 };
      }
      function setObjects(list) { osel = list; vSel = null; syncProps(); drawOverlay(); }
      function selectAllObjects() { const l = objLayer(); if (l) setObjects(l.shapes.slice()); }

      function objDown(e, p) {
        const g = objGizmo(), hit = g && gizHit(g, p);
        const start = (mode, extra) => {
          objDrag = { mode, p, g: objGizmo(), orig: osel.map(copyOf), snap: snapTargets(osel), moved: false, ...extra }; drawing = true;
        };
        if (hit && hit.mode !== 'move' && !e.shiftKey) { start(hit.mode, hit); return; }
        const o = objectAt(p);
        if (!o && !(hit && hit.mode === 'move')) {
          objDrag = { mode: 'marquee', p, q: p, add: e.shiftKey ? osel.slice() : [] }; drawing = true;
          if (!e.shiftKey) setObjects([]);
          return;
        }
        if (o) {
          if (o.l !== active()) { exitMaskEdit(); activeId = o.l.id; osel = []; renderLayerList(); }
          const mates = withGroup(o.l, [o.s]);
          if (e.shiftKey) { setObjects(osel.includes(o.s) ? osel.filter(s => !mates.includes(s)) : [...osel, ...mates]); if (!osel.includes(o.s)) return; }
          else if (!osel.includes(o.s)) setObjects(mates);
        }
        start('move', { copy: e.altKey });
      }
      function objMove(e, p) {
        if (!objDrag) { const g = objGizmo(), h = g && gizHit(g, p); setCursor(h && h.mode !== 'move' ? gizCursor(g, h) : objectAt(p) ? 'move' : 'default'); return; }
        const d = objDrag, l = active();
        if (d.mode === 'marquee') {
          d.q = p; const b = { x0: Math.min(d.p.x, p.x), y0: Math.min(d.p.y, p.y), x1: Math.max(d.p.x, p.x), y1: Math.max(d.p.y, p.y) };
          const v = l && l.kind === 'vector' ? l : layers.slice().reverse().find(x => x.kind === 'vector' && effVisible(x) && !x.locked);
          if (v) {
            const got = v.shapes.filter(s => { const q = shapeBounds(s); return q.x0 <= b.x1 && q.x1 >= b.x0 && q.y0 <= b.y1 && q.y1 >= b.y0; });
            if (got.length && v !== l) { activeId = v.id; renderLayerList(); d.add = []; }
            if (v === active()) osel = withGroup(v, [...new Set([...d.add, ...got])]);
          }
          drawOverlay(); return;
        }
        if (!d.moved && Math.hypot(p.x - d.p.x, p.y - d.p.y) * zoom < 3) return;
        if (!d.moved && d.copy) {            // Alt-drag leaves the original behind
          const news = osel.map(copyOf); regroup(news); l.shapes.push(...news); osel = news;
        }
        d.moved = true;
        const g = d.g;
        if (d.mode === 'move') {
          let dx = p.x - d.p.x, dy = p.y - d.p.y;
          if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
          const b = joinBounds(d.orig.map(shapeBounds)), s = snapBox({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy }, d.snap, e);
          osel.forEach((o, i) => { Object.assign(o, copyOf(d.orig[i])); moveShape(o, dx + s.dx, dy + s.dy); });
        } else if (d.mode === 'scale') {
          const q = g.a ? p : snapPoint(p, e, d.snap);
          scaleObjects(d.orig, g, gizScale(g, d.hx, d.hy, q, e.shiftKey || aspectLock || (d.orig.length > 1 && d.orig.some(s => s.rot)), e.altKey));
        } else {
          let a = Math.atan2(p.y - g.cy, p.x - g.cx) - Math.atan2(d.p.y - g.cy, d.p.x - g.cx);
          if (e.shiftKey) a = Math.round((a + g.a) / (Math.PI / 12)) * (Math.PI / 12) - g.a;
          turnObjects(d.orig, g, a);
        }
        renderVector(l); composite(); syncProps(true);
      }
      function objUp() {
        const d = objDrag; objDrag = null; drawing = false; snapLines = [];
        if (d && d.mode !== 'marquee' && d.moved) objChanged({ move: d.copy ? 'Copied object' : 'Moved object', scale: 'Resized object', rotate: 'Turned object' }[d.mode]);
        else { composite(); syncProps(); }
      }
      function scaleObjects(orig, g, r) {
        const f = (x, y) => { const q = turned(x, y, g.cx, g.cy, -g.a), k = turned(r.cx + (q.x - g.cx) * r.kx, r.cy + (q.y - g.cy) * r.ky, r.cx, r.cy, g.a); return k; };
        osel.forEach((s, i) => placeShape(s, orig[i], f, r.kx, r.ky, 0));
      }
      function turnObjects(orig, g, a) { osel.forEach((s, i) => placeShape(s, orig[i], (x, y) => turned(x, y, g.cx, g.cy, a), 1, 1, a)); }

      function objChanged(label) {
        const l = objLayer(); if (!l) return;
        renderVector(l); composite(); pushHistory(label); renderLayerList(); syncProps();
      }
      // For sliders and the colour picker: show each change, record one step.
      let objTimer = null;
      function objChanging(label) {
        const l = objLayer(); if (!l) return;
        renderVector(l); composite(); clearTimeout(objTimer);
        objTimer = setTimeout(() => { objTimer = null; touch(l); pushHistory(label); renderLayerList(); }, 450);
      }
      function drawObjectBox() {
        if (tool !== 'objsel') return;
        const px = 1 / zoom;
        if (objDrag && objDrag.mode === 'marquee') {
          const { p, q } = objDrag;
          vctx.fillStyle = 'rgba(79,184,216,.12)'; vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = px;
          vctx.fillRect(p.x, p.y, q.x - p.x, q.y - p.y); vctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
        }
        const g = objGizmo(); if (!g) return;
        vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = px;
        osel.forEach(s => { vctx.beginPath(); shapePath(vctx, s); vctx.stroke(); });
        gizDraw(g);
      }

      // ── What you can do to the selected objects ─────────────────────────────
      const needObjects = (n) => { const l = objLayer(); if (l && l.locked) { banner('This layer is locked.'); return true; } if (l) osel = osel.filter(s => l.shapes.includes(s)); if (l && osel.length >= n) return false; banner(n > 1 ? 'Select two or more objects first, with the Select objects tool.' : 'Select an object first, with the Select objects tool.'); return true; };
      let gidSeq = 1;
      const newGid = () => 'g' + Date.now().toString(36) + (gidSeq++);
      function regroup(list) { const m = {}; list.forEach(s => { if (s.gid) s.gid = m[s.gid] || (m[s.gid] = newGid()); }); }
      function groupObjects(on) {
        if (needObjects(on ? 2 : 1)) return;
        const id = newGid(); osel.forEach(s => { if (on) s.gid = id; else delete s.gid; });
        objChanged(on ? 'Grouped objects' : 'Ungrouped objects'); banner(on ? 'Grouped. They now move as one.' : 'Ungrouped.');
      }
      function deleteObjects() { const l = objLayer(); if (needObjects(1)) return; l.shapes = l.shapes.filter(s => !osel.includes(s)); osel = []; objChanged('Deleted object'); }
      function duplicateObjects() {
        if (needObjects(1)) return;
        const l = objLayer(), news = osel.map(copyOf); regroup(news); news.forEach(s => moveShape(s, 16, 16)); l.shapes.push(...news); osel = news; objChanged('Duplicated object');
      }
      function arrangeObjects(to) {
        if (needObjects(1)) return;
        const l = objLayer(), a = l.shapes, is = (s) => osel.includes(s), rest = a.filter(s => !is(s)), mine = a.filter(is);
        if (to === 'front') l.shapes = [...rest, ...mine];
        else if (to === 'back') l.shapes = [...mine, ...rest];
        else if (to === 'up') { for (let i = a.length - 2; i >= 0; i--) if (is(a[i]) && !is(a[i + 1])) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
        else for (let i = 1; i < a.length; i++) if (is(a[i]) && !is(a[i - 1])) [a[i], a[i - 1]] = [a[i - 1], a[i]];
        objChanged('Arranged objects');
      }
      function flipObjects(across) {
        if (needObjects(1)) return;
        const b = joinBounds(osel.map(shapeBounds)), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        const f = (x, y) => across ? { x: 2 * cx - x, y } : { x, y: 2 * cy - y };
        osel.forEach(s => {
          // Shapes that aren't the same both ways round have to become paths.
          if (/^(triangle|polygon|star)$/.test(s.type)) { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); }
          const o = copyOf(s); placeShape(s, o, f, 1, 1, 0); if (o.rot) s.rot = -o.rot;
        });
        objChanged('Flipped objects');
      }
      function objectsToPaths() {
        if (needObjects(1)) return;
        osel.forEach(s => { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); });
        objChanged('Turned into paths'); banner('Now paths. Use Edit points to change them.');
      }
      // Line up with each other, or with the picture when there's only one.
      // Works on objects, or on whole layers with the Move tool.
      function alignTo(how) {
        const objects = tool === 'objsel' || tool === 'vedit', l = active();
        if (objects && needObjects(1)) return;
        if (!objects && (!l || blockedLayer(l))) return;
        const units = objects ? unitsOf(osel) : null;
        const boxes = objects ? units.map(u => joinBounds(u.map(shapeBounds))) : [layerBounds(l)];
        if (boxes.some(b => !b)) return banner('This layer is empty.');
        const page = boxes.length < 2, b = page ? { x0: 0, y0: 0, x1: W, y1: H } : joinBounds(boxes);
        const shift = boxes.map(q => ({ left: [b.x0 - q.x0, 0], centre: [(b.x0 + b.x1 - q.x0 - q.x1) / 2, 0], right: [b.x1 - q.x1, 0],
          top: [0, b.y0 - q.y0], middle: [0, (b.y0 + b.y1 - q.y0 - q.y1) / 2], bottom: [0, b.y1 - q.y1] })[how]);
        if (objects) { units.forEach((u, i) => u.forEach(s => moveShape(s, ...shift[i]))); objChanged('Lined up'); }
        else { layerMover(l)(Math.round(shift[0][0]), Math.round(shift[0][1])); composite(); pushHistory('Lined up'); renderLayerList(); }
      }
      function unitsOf(list) { const m = new Map(); list.forEach(s => { const k = s.gid || s; if (!m.has(k)) m.set(k, []); m.get(k).push(s); }); return [...m.values()]; }
      function spreadObjects(across) {
        if (needObjects(3)) return;
        const u = unitsOf(osel).map(list => ({ list, b: joinBounds(list.map(shapeBounds)) })), a = across ? 'x' : 'y';
        if (u.length < 3) return banner('Select three or more to space out.');
        u.sort((p, q) => p.b[a + 0] + p.b[a + 1] - q.b[a + 0] - q.b[a + 1]);
        const size = u.reduce((n, q) => n + q.b[a + 1] - q.b[a + 0], 0), span = u[u.length - 1].b[a + 1] - u[0].b[a + 0], gap = (span - size) / (u.length - 1);
        let at = u[0].b[a + 0];
        u.forEach(q => { const d = at - q.b[a + 0]; q.list.forEach(s => moveShape(s, across ? d : 0, across ? 0 : d)); at += q.b[a + 1] - q.b[a + 0] + gap; });
        objChanged('Spaced out');
      }
      // Unite, cut, overlap and leave-out, on the real outlines: the result is a
      // path you can still edit and recolour.
      function combineObjects(how) {
        if (needObjects(2)) return;
        const l = objLayer(), list = l.shapes.filter(s => osel.includes(s));       // back to front
        if (list.some(s => s.type === 'line' || (s.type === 'path' && !s.closed))) return banner('Lines and open paths have no inside to combine. Leave them out, or close them first.');
        const outline = (s) => contours(toPath(s)).map(c => flattenContour(c.pts, true).map(p => [p.x, p.y]));
        const res = window.CSGEngine && CSGEngine.flat && CSGEngine.flat(how, list.map(outline));
        if (!res) return banner('Combining needs a part that hasn’t loaded. Try again in a moment.');
        if (!res.length) return banner(how === 'intersect' ? 'Those objects don’t overlap.' : 'Nothing would be left.');
        const style = how === 'subtract' ? list[0] : list[list.length - 1], s = { ...toPath(style), closed: true };
        const path = res.map(c => c.map(([x, y]) => ({ x, y })));
        s.pts = path[0]; delete s.more; if (path.length > 1) s.more = path.slice(1); delete s.gid;
        const at = l.shapes.indexOf(style); l.shapes.splice(at, 1, s); l.shapes = l.shapes.filter(x => !list.includes(x));
        osel = [s]; objChanged({ unite: 'United', subtract: 'Cut out', intersect: 'Kept the overlap', exclude: 'Left out the overlap' }[how]);
      }

      // ── Moving whole layers ─────────────────────────────────────────────────
      function layerBounds(l) {
        if (l.kind === 'vector') return l.shapes.length ? joinBounds(l.shapes.map(shapeBounds)) : null;
        const src = l._realCanvas || l.canvas, d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (d[i] > 4) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
      }
      // Returns a function that puts the layer (dx, dy) from where it is now. Shapes
      // and text move as shapes and text, so they stay editable; a mask goes along.
      function layerMover(l) {
        const dup = (cv) => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(cv, 0, 0); return c; };
        const put = (x, cv, dx, dy) => { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.drawImage(cv, dx, dy); };
        const mask = l.mask && dup(l.mask), texts = copyOf(l.texts) || [], shapes = l.kind === 'vector' ? copyOf(l.shapes) : null, refs = shapes && l.shapes.slice();
        const base = shapes ? null : dup(texts.length && l._paint ? l._paint : l.canvas);
        return (dx, dy) => {
          if (shapes) { refs.forEach((s, i) => { Object.assign(s, copyOf(shapes[i])); moveShape(s, dx, dy); }); renderVector(l); }
          else {
            if (texts.length && l._paint) put(l._paint.getContext('2d'), base, dx, dy); else put(l.ctx, base, dx, dy);
            if (texts.length) { l.texts = texts.map(t => ({ ...t, x: t.x + dx, y: t.y + dy })); renderTextLayer(l); }
          }
          if (mask) { put(l.maskCtx, mask, dx, dy); if (l.maskCtx) { l.maskCtx.save(); l.maskCtx.globalCompositeOperation = 'destination-over'; l.maskCtx.fillStyle = '#fff'; l.maskCtx.fillRect(0, 0, W, H); l.maskCtx.restore(); } l._maskRev = (l._maskRev || 0) + 1; }
          touch(l);
        };
      }
      const blockedLayer = (l) => { if (l && l.locked) { banner('This layer is locked. Unlock it in the Layers panel first.'); return true; } return false; };
      // Topmost layer with something painted under the pointer.
      function layerAt(p) {
        const x = Math.floor(p.x), y = Math.floor(p.y); if (x < 0 || y < 0 || x >= W || y >= H) return null;
        for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i]; if (l.kind === 'group' || l.kind === 'adjust' || l.locked || !effVisible(l)) continue;
          if (l.ctx.getImageData(x, y, 1, 1).data[3] > 20) return l;
        }
        return null;
      }
      let moveJob = null, nudgeTimer = null;
      function moveDown(e, p, l) {
        const auto = $('ps-autosel');
        if (auto && auto.checked) { const u = layerAt(p); if (u && u.id !== activeId) { activeId = u.id; l = u; renderLayerList(); } }
        const list = l.kind === 'group' ? layers.filter(x => x.groupId === l.id && !x.locked) : [l];
        if (l.kind !== 'group' && blockedLayer(l)) return;
        if (!list.length) return banner('This group is empty.');
        const boxes = list.filter(x => x.kind !== 'adjust').map(layerBounds).filter(Boolean);
        moveJob = { p, go: list.map(layerMover), box: boxes.length ? joinBounds(boxes) : null, snap: snapTargets(list.flatMap(x => x.shapes || [])), moved: false };
        drawing = true;
      }
      function moveDragged(e, p) {
        const j = moveJob; let dx = p.x - j.p.x, dy = p.y - j.p.y;
        if (!j.moved && Math.hypot(dx, dy) * zoom < 3) return;
        j.moved = true;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        if (j.box) { const s = snapBox({ x0: j.box.x0 + dx, y0: j.box.y0 + dy, x1: j.box.x1 + dx, y1: j.box.y1 + dy }, j.snap, e); dx += s.dx; dy += s.dy; }
        dx = Math.round(dx); dy = Math.round(dy); j.go.forEach(f => f(dx, dy)); _sc = null; composite();
      }
      function moveEnd() { const j = moveJob; moveJob = null; drawing = false; snapLines = []; composite(); if (j.moved) { pushHistory('Moved layer'); renderLayerList(); } }
      // Arrow keys: objects, lifted pixels, or the layer.
      function nudge(dx, dy, e) {
        if (liveText || xform || crop) return false;
        const k = e.shiftKey ? 10 : 1; dx *= k; dy *= k;
        if (tool === 'objsel' && osel.length) { if (needObjects(1)) return; osel.forEach(s => moveShape(s, dx, dy)); objChanging('Moved object'); syncProps(true); return; }
        if (tool !== 'move' && tool !== 'selmove') return false;
        const l = active(); if (!l) return;
        if (sel && l.kind === 'raster') {
          if (blockedLayer(l)) return;
          if (!floatSel) liftSelection(l);
          floatSel.x += dx; floatSel.y += dy; syncFloatMask(); composite();
        } else {
          const list = l.kind === 'group' ? layers.filter(x => x.groupId === l.id && !x.locked) : [l];
          if (l.kind !== 'group' && blockedLayer(l)) return;
          list.forEach(x => layerMover(x)(dx, dy)); composite();
        }
        clearTimeout(nudgeTimer); nudgeTimer = setTimeout(() => { nudgeTimer = null; pushHistory('Moved layer'); renderLayerList(); }, 450);
      }

      // ── Cut, copy and paste ─────────────────────────────────────────────────
      // Objects copy as objects; otherwise the selected pixels (or the whole layer).
      const CLIP_MARK = 'ModelSmith artwork';
      let clip = null;
      function copyArt(cut, merged) {
        if ((tool === 'objsel' || tool === 'vedit') && !merged) {
          if (tool === 'vedit' && vSel && objLayer()) osel = [objLayer().shapes[vSel.shapeIndex]].filter(Boolean);
          if (needObjects(1)) return false;
          clip = { shapes: objLayer().shapes.filter(s => osel.includes(s)).map(copyOf), n: 0 };
          if (cut) deleteObjects(); banner(cut ? 'Cut.' : 'Copied.'); return true;
        }
        const l = active(); if (!l || (!merged && (l.kind === 'group' || l.kind === 'adjust'))) { banner('Pick a layer to copy from.'); return false; }
        if (floatSel) dropSelection();
        const b = sel ? { ...selBounds, x1: selBounds.x1 + 1, y1: selBounds.y1 + 1 } : { x0: 0, y0: 0, x1: W, y1: H };
        const c = document.createElement('canvas'); c.width = b.x1 - b.x0; c.height = b.y1 - b.y0; const x = c.getContext('2d');
        x.drawImage(merged ? flatten() : l.canvas, -b.x0, -b.y0);
        if (sel) { x.globalCompositeOperation = 'destination-in'; x.drawImage(selMaskToCanvas(), -b.x0, -b.y0); }
        clip = { canvas: c, x: b.x0, y: b.y0 };
        if (cut && !clearPixels('Cut')) return false;
        banner(cut ? 'Cut.' : 'Copied.'); return true;
      }
      function pasteArt() {
        if (!clip) return banner('Nothing copied yet.');
        if (clip.shapes) {
          const l0 = objLayer(), l = l0 && !l0.locked ? l0 : addLayer('vector', 'Shape'), news = clip.shapes.map(copyOf);
          clip.n++; regroup(news); news.forEach(s => moveShape(s, 16 * clip.n, 16 * clip.n)); l.shapes.push(...news);
          setTool('objsel'); osel = news; objChanged('Pasted'); return;
        }
        clearSelection();
        const l = makeLayer('Pasted', 'raster'); l.ctx.drawImage(clip.canvas, clip.x, clip.y); insertLayer(l); pushHistory('Pasted'); banner('Pasted as a new layer.');
      }
      function insertLayer(l) {
        exitMaskEdit();
        const i = layers.findIndex(x => x.id === activeId), near = layers[i];
        if (near && near.kind !== 'group') l.groupId = near.groupId || null;
        layers.splice(i < 0 ? layers.length : i + 1, 0, l); activeId = l.id; renderLayerList(); composite();
      }
      // A pixel layer you may paint on, or null with a word about why not.
      function pixelLayer() {
        const l = active();
        if (!l || l.kind === 'group' || l.kind === 'vector' || l.kind === 'adjust') { banner('Pick a pixel layer first.'); return null; }
        return blockedLayer(l) ? null : l;
      }
      function clearPixels(label) {
        const l = pixelLayer(); if (!l) return false;
        if (floatSel) { floatSel = null; } else {
          l.ctx.save(); l.ctx.setTransform(1, 0, 0, 1, 0, 0); l.ctx.globalCompositeOperation = 'destination-out';
          if (sel) l.ctx.drawImage(selMaskToCanvas(), 0, 0); else l.ctx.fillRect(0, 0, W, H); l.ctx.restore();
        }
        if (!sel) { l.texts = []; l._paint = null; }
        touch(l); composite(); pushHistory(label || 'Cleared'); renderLayerList(); return true;
      }
      function fillPixels(col) {
        const l = pixelLayer(); if (!l) return;
        if (floatSel) dropSelection();
        withSelection(l, (x) => { x.save(); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.fillStyle = toRGBA(col); x.fillRect(0, 0, W, H); x.restore(); });
        touch(l); composite(); pushHistory('Filled'); renderLayerList();
      }
      // Ctrl+J: the selected pixels as a new layer, or a copy of the whole layer.
      function layerViaCopy() {
        const l = active();
        if (tool === 'objsel' && osel.length) return duplicateObjects();
        if (!sel || !l || l.kind !== 'raster') return $('pl-dup').click();
        const c = clip; if (!copyArt(false)) return; const mine = clip; clip = c;
        clearSelection(); const n = makeLayer(l.name + ' copy', 'raster'); n.ctx.drawImage(mine.canvas, mine.x, mine.y); insertLayer(n); pushHistory('Layer from selection'); banner('Selection copied to a new layer.');
      }
      function wireClipboard() {
        const here = () => Keys.scopeNow() === 'paint' && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !document.querySelector('.mask-dialog.open, .bd-dialog.open, .fx-dialog.open');
        ['copy', 'cut'].forEach(ev => document.addEventListener(ev, (e) => {
          if (!here() || String(getSelection()) || !copyArt(ev === 'cut')) return;
          e.preventDefault(); e.clipboardData.setData('text/plain', CLIP_MARK);
        }));
        document.addEventListener('paste', (e) => {
          if (!here()) return;
          const img = [...(e.clipboardData.items || [])].find(i => /^image\//.test(i.type));
          // Whatever was copied last wins: a picture from elsewhere replaces ours.
          if (img) { placeImage(img.getAsFile()); banner('Pasted picture as a new layer.'); }
          else if (clip) pasteArt();
          else return;
          e.preventDefault();
        });
      }
