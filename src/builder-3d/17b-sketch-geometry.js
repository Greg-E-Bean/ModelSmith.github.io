      // ── Sketch geometry ─────────────────────────────────────────────────────
      // A sketch is a list of straight segments. Pieces of one arc, circle or
      // curve share an id (`c`), so they behave as one thing when you hover,
      // trim or move them.
      let _curveId = Date.now() % 1e9;
      const newCurveId = () => ++_curveId;
      function addSketchPath(pts, curved) {
        const c = curved ? newCurveId() : undefined;
        for (let i = 0; i + 1 < pts.length; i++) injectRawSegment(pts[i], pts[i + 1], c);
      }
      function injectRawSegment(p1, p2, c) {
        if (p1.distanceTo(p2) < 1e-3) return;
        const s = { p1: p1.clone(), p2: p2.clone() };
        if (c) s.c = c;
        activeSketch.segments.push(s);
      }

      // Cut lines where they cross or touch, so every junction is a shared point.
      function splitAllIntersections() {
        const segs = activeSketch.segments, tol = 1e-3;
        const boxes = segs.map(s => [Math.min(s.p1.x, s.p2.x) - tol, Math.min(s.p1.y, s.p2.y) - tol, Math.max(s.p1.x, s.p2.x) + tol, Math.max(s.p1.y, s.p2.y) + tol]);
        const cuts = segs.map(() => []);
        const onSeg = (p, s, list) => {           // p lies along s, away from its ends
          const dx = s.p2.x - s.p1.x, dy = s.p2.y - s.p1.y, L2 = dx * dx + dy * dy;
          const t = ((p.x - s.p1.x) * dx + (p.y - s.p1.y) * dy) / L2;
          if (t <= 0 || t >= 1 || p.distanceTo(s.p1) < tol || p.distanceTo(s.p2) < tol) return;
          if (Math.abs((p.x - s.p1.x) * dy - (p.y - s.p1.y) * dx) / Math.sqrt(L2) < tol) list.push({ t, p });
        };
        for (let i = 0; i < segs.length; i++) for (let j = i + 1; j < segs.length; j++) {
          const A = boxes[i], B = boxes[j];
          if (A[0] > B[2] || B[0] > A[2] || A[1] > B[3] || B[1] > A[3]) continue;
          const s = segs[i], q = segs[j];
          onSeg(q.p1, s, cuts[i]); onSeg(q.p2, s, cuts[i]); onSeg(s.p1, q, cuts[j]); onSeg(s.p2, q, cuts[j]);
          const ax = s.p2.x - s.p1.x, ay = s.p2.y - s.p1.y, bx = q.p2.x - q.p1.x, by = q.p2.y - q.p1.y, d = ax * by - ay * bx;
          if (Math.abs(d) < 1e-9) continue;
          const t = ((q.p1.x - s.p1.x) * by - (q.p1.y - s.p1.y) * bx) / d, u = ((q.p1.x - s.p1.x) * ay - (q.p1.y - s.p1.y) * ax) / d;
          if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
          const p = new THREE.Vector2(s.p1.x + ax * t, s.p1.y + ay * t);
          if ([s.p1, s.p2, q.p1, q.p2].some(e => e.distanceTo(p) < tol)) continue;
          cuts[i].push({ t, p }); cuts[j].push({ t: u, p });
        }
        const out = [], seen = new Set(), key = (p) => Math.round(p.x * 500) + ',' + Math.round(p.y * 500);
        segs.forEach((s, i) => {
          const pts = [s.p1, ...cuts[i].sort((a, b) => a.t - b.t).map(c => c.p), s.p2];
          for (let k = 0; k + 1 < pts.length; k++) {
            if (pts[k].distanceTo(pts[k + 1]) < tol) continue;
            const a = key(pts[k]), b = key(pts[k + 1]), id = a < b ? a + '|' + b : b + '|' + a;
            if (seen.has(id)) continue;           // the same line drawn twice
            seen.add(id);
            const n = { p1: pts[k].clone(), p2: pts[k + 1].clone() }; if (s.c) n.c = s.c;
            out.push(n);
          }
        });
        activeSketch.segments = out;
      }

      // Points and what joins them.
      function sketchGraph(segs) {
        const ids = new Map(), pts = [], at = [];
        const id = (p) => {
          const x = Math.round(p.x * 200), y = Math.round(p.y * 200);
          for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const h = ids.get((x + i) + ',' + (y + j)); if (h !== undefined && pts[h].distanceTo(p) < 0.006) return h; }
          ids.set(x + ',' + y, pts.length); pts.push(p); at.push([]); return pts.length - 1;
        };
        const ends = segs.map((s, i) => { const a = id(s.p1), b = id(s.p2); if (a !== b) { at[a].push(i); at[b].push(i); } return [a, b]; });
        return { pts, at, ends };
      }

      // The closed areas of a drawing. A loop inside another is a hole; a loop
      // inside a hole is solid again. Loose ends are ignored.
      function sketchRegions(segs) {
        const { pts, at, ends } = sketchGraph(segs);
        const alive = segs.map((_, i) => ends[i][0] !== ends[i][1]), deg = at.map(l => l.length);
        const loose = []; deg.forEach((d, v) => { if (d === 1) loose.push(v); });
        const openEnds = loose.map(v => pts[v]);
        while (loose.length) {
          const v = loose.pop(), i = at[v].find(i => alive[i]); if (i === undefined) continue;
          alive[i] = false; const o = ends[i][0] === v ? ends[i][1] : ends[i][0];
          deg[v]--; if (--deg[o] === 1) loose.push(o);
        }
        // walk the outside of each connected piece
        const seen = new Set(), loops = [];
        for (let s = 0; s < pts.length; s++) {
          if (seen.has(s) || !at[s].some(i => alive[i])) continue;
          const comp = [], stack = [s]; seen.add(s);
          while (stack.length) { const v = stack.pop(); comp.push(v); at[v].forEach(i => { if (!alive[i]) return; const o = ends[i][0] === v ? ends[i][1] : ends[i][0]; if (!seen.has(o)) { seen.add(o); stack.push(o); } }); }
          const start = comp.reduce((m, v) => pts[v].x < pts[m].x || (pts[v].x === pts[m].x && pts[v].y < pts[m].y) ? v : m);
          // from the leftmost point, always take the most clockwise turn available
          const loop = [start]; let v = start, back = Math.PI, first = null;
          for (let guard = 0; guard < segs.length * 2 + 4; guard++) {
            let best = null, ba = Infinity;
            at[v].forEach(i => {
              if (!alive[i]) return;
              const o = ends[i][0] === v ? ends[i][1] : ends[i][0], a = Math.atan2(pts[o].y - pts[v].y, pts[o].x - pts[v].x);
              let turn = a - back; while (turn <= 1e-9) turn += Math.PI * 2; while (turn > Math.PI * 2 + 1e-9) turn -= Math.PI * 2;
              if (turn < ba) { ba = turn; best = o; }
            });
            if (best === null) break;
            if (first === null) first = best; else if (v === start && best === first) break;
            back = Math.atan2(pts[v].y - pts[best].y, pts[v].x - pts[best].x);
            loop.push(best); v = best;
          }
          if (loop[loop.length - 1] === start) loop.pop();
          // a piece pinched at one point is several loops: peel them apart
          const st = [], pos = new Map();
          const emit = (l) => { if (l.length < 3) return; const p = l.map(i => pts[i]), a = THREE.ShapeUtils.area(p); if (Math.abs(a) > 1e-3) loops.push({ p: a < 0 ? p.reverse() : p, a: Math.abs(a) }); };
          loop.forEach(x => { if (pos.has(x)) { const k = pos.get(x); const sub = st.splice(k); sub.forEach(y => pos.delete(y)); emit(sub); } pos.set(x, st.length); st.push(x); });
          emit(st);
        }
        const inside = (q, poly) => { let r = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const a = poly[i], b = poly[j]; if ((a.y > q.y) !== (b.y > q.y) && q.x < (b.x - a.x) * (q.y - a.y) / (b.y - a.y) + a.x) r = !r; } return r; };
        loops.sort((a, b) => b.a - a.a);
        loops.forEach((l, i) => { l.up = -1; const q = l.p[0].clone().lerp(l.p[1], 0.5); for (let j = 0; j < i; j++) if (inside(q, loops[j].p)) l.up = j; l.depth = l.up < 0 ? 0 : loops[l.up].depth + 1; });
        const shapes = [];
        loops.forEach((l) => { if (l.depth % 2) return; l.shape = new THREE.Shape(l.p.map(p => p.clone())); shapes.push(l.shape); });
        loops.forEach((l) => { if (l.depth % 2) loops[l.up].shape.holes.push(new THREE.Path(l.p.slice().reverse().map(p => p.clone()))); });
        return { shapes, openEnds, holes: loops.filter(l => l.depth % 2).length };
      }

      // ── Curves ──────────────────────────────────────────────────────────────
      const arcSteps = (r, sweep) => Math.max(4, Math.min(160, Math.ceil(Math.abs(sweep) / (2 * Math.acos(Math.max(0, 1 - 0.01 / Math.max(r, 0.02)))))));
      function circlePoints(c, r) {
        const n = Math.max(32, Math.min(160, Math.ceil(arcSteps(r, Math.PI * 2) / 4) * 4));
        const out = Array.from({ length: n }, (_, i) => new THREE.Vector2(c.x + Math.cos(i / n * Math.PI * 2) * r, c.y + Math.sin(i / n * Math.PI * 2) * r));
        out.push(out[0].clone());
        return out;
      }
      // A true circular arc from a to b that passes through m.
      function arcThrough(a, m, b) {
        const d = 2 * (a.x * (m.y - b.y) + m.x * (b.y - a.y) + b.x * (a.y - m.y));
        if (Math.abs(d) < 1e-4 * a.distanceTo(b)) return { pts: [a.clone(), b.clone()], r: Infinity };
        const A = a.lengthSq(), M = m.lengthSq(), B = b.lengthSq();
        const c = new THREE.Vector2((A * (m.y - b.y) + M * (b.y - a.y) + B * (a.y - m.y)) / d, (A * (b.x - m.x) + M * (a.x - b.x) + B * (m.x - a.x)) / d);
        const r = c.distanceTo(a), ang = (p) => Math.atan2(p.y - c.y, p.x - c.x), T = Math.PI * 2, wrap = (x) => ((x % T) + T) % T;
        const a0 = ang(a); let sweep = wrap(ang(b) - a0); if (wrap(ang(m) - a0) > sweep) sweep -= T;
        const n = arcSteps(r, sweep), pts = [a.clone()];
        for (let i = 1; i < n; i++) pts.push(new THREE.Vector2(c.x + Math.cos(a0 + sweep * i / n) * r, c.y + Math.sin(a0 + sweep * i / n) * r));
        pts.push(b.clone());
        return { pts, r, c };
      }
      // A smooth curve through every point, without the bulges and loops the old
      // one made when points were unevenly spaced.
      function smoothCurve(points) {
        const p = points.filter((q, i) => !i || q.distanceTo(points[i - 1]) > 1e-3);
        if (p.length < 3) return p.map(q => q.clone());
        const closed = p.length > 3 && p[0].distanceTo(p[p.length - 1]) < 1e-3;
        const src = (closed ? p.slice(0, -1) : p).map(q => new THREE.Vector3(q.x, q.y, 0));
        const out = new THREE.CatmullRomCurve3(src, closed, 'centripetal').getPoints(src.length * 14).map(q => new THREE.Vector2(q.x, q.y));
        if (closed) out[out.length - 1].copy(out[0]);
        return out;
      }

      // ── Rounding a sketch corner (line to line, line to arc, anything) ──────
      // Returns null if there's no corner there, or if the radius doesn't fit.
      function sketchCorner(v, radius) {
        const g = sketchGraph(activeSketch.segments), segs = activeSketch.segments;
        const id = g.pts.findIndex(p => p.distanceTo(v) < 0.01);
        if (id < 0 || g.at[id].length !== 2) return null;
        const run = (first) => {                  // follow one side: a line, or a whole curve
          const list = [first], pts = [g.pts[id]]; let at = id, i = first;
          for (;;) {
            at = g.ends[i][0] === at ? g.ends[i][1] : g.ends[i][0]; pts.push(g.pts[at]);
            if (!segs[i].c || at === id || g.at[at].length !== 2) break;
            const n = g.at[at].find(j => j !== i); if (segs[n].c !== segs[i].c) break;
            i = n; list.push(i);
          }
          return { list, pts };
        };
        const [ia, ib] = g.at[id], A = run(ia), B = run(ib);
        if (A.list.includes(ib)) return null;
        const dir = (R) => R.pts[1].clone().sub(R.pts[0]).normalize(), da = dir(A), db = dir(B);
        const turn = Math.acos(Math.max(-1, Math.min(1, -da.dot(db)))) * 180 / Math.PI;
        if (turn < 12 || turn > 175) return null;
        const side = Math.sign(da.x * db.y - da.y * db.x);
        const len = [0]; for (let i = 1; i < A.pts.length; i++) len.push(len[i - 1] + A.pts[i].distanceTo(A.pts[i - 1]));
        const total = len[len.length - 1];
        const segN = (i) => { const d = A.pts[i + 1].clone().sub(A.pts[i]).normalize(); return new THREE.Vector2(-d.y * side, d.x * side); };
        const on = (s) => {                       // the ball touching side A at distance s
          let i = 0; while (i < A.pts.length - 2 && len[i + 1] < s) i++;
          const t = (s - len[i]) / (len[i + 1] - len[i]), p = A.pts[i].clone().lerp(A.pts[i + 1], t);
          const mid = segN(i), n0 = i ? mid.clone().add(segN(i - 1)).normalize() : mid, n1 = i < A.pts.length - 2 ? mid.clone().add(segN(i + 1)).normalize() : mid;
          return { i, p, c: p.clone().addScaledVector(n0.clone().lerp(n1, t).normalize(), radius) };
        };
        const touch = (c) => {
          let best = Infinity, hit = null;
          for (let i = 0; i + 1 < B.pts.length; i++) {
            const a = B.pts[i], b = B.pts[i + 1], d = b.clone().sub(a), t = Math.max(0, Math.min(1, c.clone().sub(a).dot(d) / d.lengthSq())), p = a.clone().addScaledVector(d, t), q = p.distanceTo(c);
            if (q < best) { best = q; hit = { i, p, end: i === B.pts.length - 2 && t > 1 - 1e-9 }; }
          }
          hit.d = best; return hit;
        };
        const N = Math.max(60, A.pts.length * 6); let lo = 0, s = null;
        for (let k = 1; k <= N; k++) { const x = total * k / N; if (touch(on(x).c).d >= radius - 1e-9) { let a = lo, b = x; for (let q = 0; q < 40; q++) { const m = (a + b) / 2; touch(on(m).c).d >= radius ? b = m : a = m; } s = b; break; } lo = x; }
        if (s === null) return { fits: false };
        const P = on(s), Q = touch(P.c);
        if (Q.end && Q.p.distanceTo(P.c) > radius + 1e-6) return { fits: false };
        const a0 = Math.atan2(P.p.y - P.c.y, P.p.x - P.c.x), T = Math.PI * 2;
        let sweep = Math.atan2(Q.p.y - P.c.y, Q.p.x - P.c.x) - a0; sweep = ((sweep % T) + T * 1.5) % T - Math.PI;
        const n = arcSteps(radius, sweep), arc = [P.p.clone()];
        for (let i = 1; i < n; i++) arc.push(new THREE.Vector2(P.c.x + Math.cos(a0 + sweep * i / n) * radius, P.c.y + Math.sin(a0 + sweep * i / n) * radius));
        arc.push(Q.p.clone());
        return { fits: true, arc, apply() {
          const drop = new Set(), keep = [];
          [[A, P.i, P.p], [B, Q.i, Q.p]].forEach(([R, i, p]) => {
            for (let k = 0; k <= i; k++) drop.add(R.list[k]);
            if (p.distanceTo(R.pts[i + 1]) > 1e-3) { const o = { p1: p.clone(), p2: R.pts[i + 1].clone() }; if (segs[R.list[i]].c) o.c = segs[R.list[i]].c; keep.push(o); }
          });
          activeSketch.segments = segs.filter((_, i) => !drop.has(i)).concat(keep);
          addSketchPath(arc, true);
        } };
      }
