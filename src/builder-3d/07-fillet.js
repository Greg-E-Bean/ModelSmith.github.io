      // ── Edge rounding, part 1: finding edges and building the shapes ────────
      // How it works: every picked edge becomes a thin solid — the sliver between
      // the sharp edge and the round that will replace it. The slivers are cut
      // from the part (outside corners) or added to it (inside corners) by the
      // boolean engine, so the result is always a properly closed solid.
      const V3 = () => new THREE.Vector3();
      function keyOfPoint(p, prec = 3) {
        return `${p.x.toFixed(prec)}_${p.y.toFixed(prec)}_${p.z.toFixed(prec)}`;
      }

      // Weld near-identical points to a single representative. Slicing and
      // booleans can compute one corner twice with a few nanometres' difference;
      // plain rounding splits those whenever they straddle a rounding boundary, so
      // this checks the 27 cells around each point instead.
      function makeWelder(tol = 1e-3) {
        const cells = new Map();
        const cs = tol * 2;
        const ci = (v) => Math.floor(v / cs);
        return function weld(p) {
          const x = ci(p.x), y = ci(p.y), z = ci(p.z);
          for (let dx = -1; dx <= 1; dx++)
            for (let dy = -1; dy <= 1; dy++)
              for (let dz = -1; dz <= 1; dz++) {
                const bucket = cells.get(`${x+dx}_${y+dy}_${z+dz}`);
                if (!bucket) continue;
                for (let i = 0; i < bucket.length; i++) {
                  if (bucket[i].distanceToSquared(p) <= tol * tol) return bucket[i];
                }
              }
          const k = `${x}_${y}_${z}`;
          if (!cells.has(k)) cells.set(k, []);
          const rep = p.clone();
          cells.get(k).push(rep);
          return rep;
        };
      }

      const CREASE_DEG = 20;        // sharper than this counts as an edge: drawn, shaded and roundable alike

      // Work out the edges, corners and faces of a solid, in world space:
      //   edges[]  { ia, ib, a, b, n1, n2, d1, d2, w1, w2, ang, convex, regions }
      //   verts[]  { p, edges:[index], planes:[normal] }
      // d1/d2 point from the edge into its two faces; w1/w2 are how far those flat
      // faces reach, which limits the radius.
      function analyseEdges(mesh) {
        let soup = window.CSGEngine.fromMesh(mesh).soup(), P = soup.P;
        let topo = buildTopology(P);
        if (topo.unpaired) {            // hairline seams: stitch them, then look again
          let C = soup.C, U = soup.U;
          for (let pass = 0; pass < 3; pass++) {
            const r = window.CSGEngine._fixTJunctions(P, C, U);
            P = r.P; C = r.C; U = r.U;
            if (!r.fixed) break;
          }
          topo = buildTopology(P);
        }
        return topo;
      }

      // Cutting a solid leaves needle triangles along the cut, too thin for their own
      // direction to mean anything. Each one is treated as part of a neighbouring face,
      // so the real edge beside it is still found, once and in full.
      function isNeedle(area2, long2) { const long = Math.sqrt(long2); return !(area2 > Math.min(0.005, long * 2e-3) * long); }
      // thin: triangle numbers. around(t): [[neighbour, shared length]]. take(t, from)
      // copies the direction; like(t, from) says how well the two agree (-1 to 1).
      function settleNeedles(thin, around, like, take) {
        let todo = new Set(thin);
        while (todo.size) {
          const done = [];
          todo.forEach(t => {
            let best = -1, score = -Infinity;
            around(t).forEach(([o, len]) => { if (todo.has(o)) return; const s = Math.round(like(t, o) * 10) + len * 1e-3; if (s > score) { score = s; best = o; } });
            if (best >= 0) done.push([t, best]);
          });
          if (!done.length) break;
          done.forEach(([t, o]) => { take(t, o); todo.delete(t); });
        }
        return todo;                                // any that touch nothing usable
      }

      function buildTopology(P) {
        const weld = makeWelder(1e-3), ids = new Map(), pts = [];
        const idOf = (o) => {
          const rep = weld(new THREE.Vector3(P[o], P[o + 1], P[o + 2]));
          let id = ids.get(rep);
          if (id === undefined) { id = pts.length; ids.set(rep, id); pts.push(rep); }
          return id;
        };
        const tv = [], tn = [], e1 = V3(), e2 = V3(), e3 = V3();
        for (let i = 0; i + 8 < P.length; i += 9) {
          const v = [idOf(i), idOf(i + 3), idOf(i + 6)];
          if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
          e1.subVectors(pts[v[1]], pts[v[0]]); e2.subVectors(pts[v[2]], pts[v[0]]); e3.subVectors(pts[v[2]], pts[v[1]]);
          const long2 = Math.max(e1.lengthSq(), e2.lengthSq(), e3.lengthSq());
          const n = V3().crossVectors(e1, e2), L = n.length();
          n.multiplyScalar(1 / (L || 1));
          n.thin = isNeedle(L, long2);
          tv.push(v); tn.push(n);
        }
        const N = pts.length, edgeMap = new Map();
        tv.forEach((v, t) => {
          for (let e = 0; e < 3; e++) {
            const a = v[e], b = v[(e + 1) % 3], k = a < b ? a * N + b : b * N + a;
            const f = { t, c: v[(e + 2) % 3] };
            const hit = edgeMap.get(k);
            if (hit) hit.push(f); else edgeMap.set(k, [f]);
          }
        });
        const nextTo = new Map();
        edgeMap.forEach((faces, k) => {
          if (faces.length < 2 || !faces.some(f => tn[f.t].thin)) return;
          const ia = Math.floor(k / N), len = pts[ia].distanceTo(pts[k - ia * N]);
          faces.forEach(f => { if (tn[f.t].thin) faces.forEach(g => { if (g.t !== f.t) { if (!nextTo.has(f.t)) nextTo.set(f.t, []); nextTo.get(f.t).push([g.t, len]); } }); });
        });
        settleNeedles(nextTo.keys(), t => nextTo.get(t), (t, o) => tn[t].dot(tn[o]), (t, o) => { tn[t].copy(tn[o]); tn[t].thin = false; });
        // Two groupings of triangles: exactly flat faces, and "smooth" faces (the
        // side of a cylinder counts as one, which is what someone clicking expects).
        const uf = (n) => Int32Array.from({ length: n }, (_, i) => i);
        const find = (u, i) => { while (u[i] !== i) i = u[i] = u[u[i]]; return i; };
        const flat = uf(tv.length), smooth = uf(tv.length);
        const cosFlat = Math.cos(0.2 * Math.PI / 180), cosCrease = Math.cos(CREASE_DEG * Math.PI / 180);
        const raw = []; let unpaired = 0;
        edgeMap.forEach((faces, k) => {
          if (faces.length % 2) unpaired++;
          if (faces.length < 2) return;
          let f = faces[0], g = faces[1], dot = tn[f.t].dot(tn[g.t]);
          for (let i = 0; faces.length > 2 && i < faces.length; i++) for (let j = i + 1; j < faces.length; j++) {
            const d = tn[faces[i].t].dot(tn[faces[j].t]);
            if (d < dot) { dot = d; f = faces[i]; g = faces[j]; }
          }
          if (tn[f.t].thin || tn[g.t].thin || dot > cosCrease) smooth[find(smooth, f.t)] = find(smooth, g.t);
          if (dot > cosFlat) flat[find(flat, f.t)] = find(flat, g.t);
          if (dot > cosCrease || tn[f.t].thin || tn[g.t].thin) return;
          const ia = Math.floor(k / N), ib = k - ia * N;
          raw.push({ ia, ib, n1: tn[f.t], n2: tn[g.t], c1: f.c, c2: g.c, t1: f.t, t2: g.t, dead: false, pieces: [{ ia, ib, t1: f.t, t2: g.t }] });
        });

        // Join the pieces of one straight edge back together.
        const at = Array.from({ length: N }, () => []);
        raw.forEach(e => { at[e.ia].push(e); at[e.ib].push(e); });
        const dirOf = (e) => V3().subVectors(pts[e.ib], pts[e.ia]).normalize();
        const inLine = (e, f, v) => {               // does the shared point sit on the straight line between the far ends?
          const a = pts[e.ia === v ? e.ib : e.ia], d = V3().subVectors(pts[f.ia === v ? f.ib : f.ia], a), w = V3().subVectors(pts[v], a), L2 = d.lengthSq();
          const s = L2 ? w.dot(d) / L2 : -1;
          if (s <= 0 || s >= 1) return false;
          const off = w.addScaledVector(d, -s).length();
          return off < 0.004 && (off < 1e-3 * Math.sqrt(L2) || off < 0.0015);
        };
        for (let v = 0; v < N; v++) {
          if (at[v].length !== 2) continue;
          const [e, f] = at[v];
          if (e === f || !inLine(e, f, v)) continue;
          const same = (p, q) => p.dot(q) > 0.99999;
          if (!(same(e.n1, f.n1) && same(e.n2, f.n2)) && !(same(e.n1, f.n2) && same(e.n2, f.n1))) continue;
          const far = f.ia === v ? f.ib : f.ia;
          if (far === e.ia || far === e.ib) continue;
          const turned = !(same(e.n1, f.n1) && same(e.n2, f.n2));
          f.pieces.forEach(q => e.pieces.push(turned ? { ia: q.ia, ib: q.ib, t1: q.t2, t2: q.t1 } : q));
          if (e.ia === v) e.ia = far; else e.ib = far;
          f.dead = true;
          at[far][at[far].indexOf(f)] = e; at[v] = [];
        }

        const flatVerts = new Map();       // flat face -> its corner points, for measuring width
        tv.forEach((v, t) => { const r = find(flat, t); let s = flatVerts.get(r); if (!s) flatVerts.set(r, s = new Set()); v.forEach(i => s.add(i)); });
        const reach = (t, a, d) => { let m = 0; flatVerts.get(find(flat, t)).forEach(i => { m = Math.max(m, (pts[i].x - a.x) * d.x + (pts[i].y - a.y) * d.y + (pts[i].z - a.z) * d.z); }); return m; };

        const verts = pts.map(p => ({ p, edges: [], planes: [] }));
        const edges = raw.filter(e => !e.dead).map((e, i) => {
          const a = pts[e.ia], b = pts[e.ib], dir = V3().subVectors(b, a), len = dir.length(); dir.divideScalar(len);
          const inFace = (c) => { const v = V3().subVectors(pts[c], a); return v.addScaledVector(dir, -v.dot(dir)).normalize(); };
          const d1 = inFace(e.c1), d2 = inFace(e.c2);
          verts[e.ia].edges.push(i); verts[e.ib].edges.push(i);
          return { ia: e.ia, ib: e.ib, a, b, dir, len, n1: e.n1, n2: e.n2, d1, d2, w1: reach(e.t1, a, d1), w2: reach(e.t2, a, d2),
            ang: Math.acos(Math.max(-1, Math.min(1, e.n1.dot(e.n2)))) * 180 / Math.PI,
            convex: d2.dot(e.n1) < 0, pieces: e.pieces, regions: [find(smooth, e.t1), find(smooth, e.t2)] };
        });
        tv.forEach((v, t) => {
          if (tn[t].thin) return;
          v.forEach(i => { const V = verts[i]; if (V.edges.length && !V.planes.some(n => n.dot(tn[t]) > 0.99999)) V.planes.push(tn[t]); });
        });
        const keyOf = (a, b) => a < b ? a * N + b : b * N + a, whose = new Map();
        edges.forEach((e, i) => e.pieces.forEach(q => whose.set(keyOf(q.ia, q.ib), i)));
        const across = (t, a, b) => { const l = edgeMap.get(keyOf(a, b)), r = l && l.length === 2 ? l.find(f => f.t !== t) : null; return r ? r.t : -1; };
        const edgeOf = (a, b) => { const i = whose.get(keyOf(a, b)); return i === undefined ? -1 : i; };
        return { edges, verts, tv, tn, pts, unpaired, across, edgeOf, regionOf: (t) => find(smooth, t) };
      }

      // Every edge around the (smooth) face under a point on the surface.
      function edgesAroundFace(topo, point, normal) {
        let best = -1, bd = 0.05; const q = V3(), tri = new THREE.Triangle();
        topo.tv.forEach((v, t) => {
          if (topo.tn[t].dot(normal) < 0.9) return;
          tri.set(topo.pts[v[0]], topo.pts[v[1]], topo.pts[v[2]]).closestPointToPoint(point, q);
          const d = q.distanceTo(point);
          if (d < bd) { bd = d; best = t; }
        });
        if (best < 0) return [];
        const r = topo.regionOf(best), out = [];
        topo.edges.forEach((e, i) => { if (e.regions.includes(r)) out.push(i); });
        return out;
      }

      // ── The slivers ─────────────────────────────────────────────────────────
      // Everything below treats an inside corner as an outside corner of the empty
      // space around the part (normals flipped), so one set of rules does both.
      const FILLET_E = 0.01;        // how far slivers poke past the surface, so cuts are clean

      // ── Making it fit ───────────────────────────────────────────────────────
      // Cut parts have awkward corners: slivers a hair wide, short edges next to
      // long ones, faces that taper to a point. One of those must not stop the rest
      // being rounded, so every edge gets its own size: the one asked for where
      // there's room, and the largest that fits where there isn't.
      const SMOOTH_TURN = Math.cos(35 * Math.PI / 180);   // runs bending less than this per step are one curve

      // Which of an edge's straight pieces covers the point `f` of the way along it?
      function pieceAt(topo, e, f) {
        const p = e.a.clone().lerp(e.b, f); let best = e.pieces[0], bd = Infinity;
        if (e.pieces.length > 1) e.pieces.forEach(q => {
          const s = V3().subVectors(p, topo.pts[q.ia]).dot(e.dir), u = V3().subVectors(topo.pts[q.ib], topo.pts[q.ia]).dot(e.dir);
          const d = Math.max(0, Math.min(0, u) - s, s - Math.max(0, u));
          if (d < bd) { bd = d; best = q; }
        });
        return { q: best, p };
      }

      // Walk over the surface, square to an edge, from the edge into one of its faces.
      // Gives the outline as 2D points (ex, ey), its length, and the edge it stopped at.
      function walkFace(topo, start, side, dir, d, ex, ey, limit) {
        const { pts, tv, regionOf } = topo, { q, p } = start;
        let t = side === 1 ? q.t1 : q.t2, a = q.ia, b = q.ib;
        const A = pts[a], D = V3().subVectors(pts[b], A), L = D.dot(dir) || 1e-9;
        const f = Math.max(0.02, Math.min(0.98, V3().subVectors(p, A).dot(dir) / L)) + 0.00137;   // never exactly through a corner
        const o = A.clone().addScaledVector(D, f), h = o.dot(dir), region = regionOf(t);
        const line = [[0, 0]]; let len = 0, last = o, hit = -1;
        for (let guard = 0; guard < 400; guard++) {
          const v = tv[t], c = v.find(i => i !== a && i !== b);
          const sa = pts[a].dot(dir) - h, sc = pts[c].dot(dir) - h;
          const na = (sa > 0) === (sc > 0) ? b : a;                                  // leaves between c and na
          const sn = pts[na].dot(dir) - h, k = sn / ((sn - sc) || 1e-12);
          const x = pts[na].clone().lerp(pts[c], Math.max(0, Math.min(1, k))), step = V3().subVectors(x, last), sl = step.length();
          if (sl > 1e-5) {
            const r = V3().subVectors(x, o); line.push([r.dot(ex), r.dot(ey)]); len += sl; last = x;
          }
          if (len >= limit) break;
          const o2 = topo.across(t, na, c);
          if (o2 < 0 || regionOf(o2) !== region) { hit = topo.edgeOf(na, c); break; }
          a = na; b = c; t = o2;
        }
        if (line.length < 2) line.push([d.dot(ex) * 1e-3, d.dot(ey) * 1e-3]);
        return { line, len, hit, ended: len < limit };
      }

      // Nearest point of an outline to c, carrying straight on past its end.
      // side +1/-1: which way is "in". Returns the signed distance as well.
      function nearLine(W, c, side) {
        const L = W.line; let best = null, run = 0;
        for (let i = 0; i + 1 < L.length; i++) {
          const ux = L[i + 1][0] - L[i][0], uy = L[i + 1][1] - L[i][1], l = Math.hypot(ux, uy); if (l < 1e-9) continue;
          const x = ux / l, y = uy / l, wx = c[0] - L[i][0], wy = c[1] - L[i][1];
          let s = Math.max(0, wx * x + wy * y); if (i + 2 < L.length) s = Math.min(s, l);
          const qx = L[i][0] + x * s, qy = L[i][1] + y * s, dx = c[0] - qx, dy = c[1] - qy, dist = Math.hypot(dx, dy);
          if (!best || dist < best.abs - 1e-9) {
            const nx = -y * side, ny = x * side, inside = dx * nx + dy * ny >= 0 ? 1 : -1;
            best = { abs: dist, d: dist * inside, q: [qx, qy], at: run + s, n: dist > 1e-6 ? [dx / dist * inside, dy / dist * inside] : [nx, ny] };
          }
          run += l;
        }
        return best;
      }
      // Rest a ball of radius r against both outlines (or, for a bevel, measure r along each).
      function restBall(W1, W2, r, theta, chamfer) {
        if (chamfer) {
          const along = (W) => { let run = 0; const L = W.line;
            for (let i = 0; i + 1 < L.length; i++) { const ux = L[i+1][0] - L[i][0], uy = L[i+1][1] - L[i][1], l = Math.hypot(ux, uy); if (l < 1e-9) continue;
              if (run + l >= r || i + 2 === L.length) { const s = (r - run) / l; return { q: [L[i][0] + ux * s, L[i][1] + uy * s], u: [ux / l, uy / l], at: r }; } run += l; }
            return null; };
          const a = along(W1), b = along(W2); if (!a || !b) return null;
          return { q1: a.q, q2: b.q, n1: [-a.u[1], a.u[0]], n2: [b.u[1], -b.u[0]], at1: r, at2: r };
        }
        const k = r / Math.sin(theta / 2), c = [Math.cos(theta / 2) * k, Math.sin(theta / 2) * k];
        for (let i = 0; i < 24; i++) {
          const a = nearLine(W1, c, 1), b = nearLine(W2, c, -1); if (!a || !b) return null;
          const ea = r - a.d, eb = r - b.d;
          if (Math.abs(ea) + Math.abs(eb) < 1e-5 * r + 1e-7) return { q1: a.q, q2: b.q, n1: a.n, n2: b.n, at1: a.at, at2: b.at, c };
          const det = a.n[0] * b.n[1] - a.n[1] * b.n[0]; if (Math.abs(det) < 0.02) return null;
          let dx = (ea * b.n[1] - eb * a.n[1]) / det, dy = (a.n[0] * eb - b.n[0] * ea) / det;
          const m = Math.hypot(dx, dy), cap = r * 0.7; if (m > cap) { dx *= cap / m; dy *= cap / m; }
          c[0] += dx; c[1] += dy;
        }
        return null;
      }

      // The cross-section of one edge at one place along it.
      function sectionAt(topo, e, f, size, chamfer) {
        const theta = Math.acos(Math.max(-1, Math.min(1, e.d1.dot(e.d2))));
        const ex = e.d1, ey = V3().copy(e.d2).addScaledVector(ex, -e.d2.dot(ex)).normalize();
        const limit = 2.3 * (chamfer ? size : size / Math.tan(theta / 2)) + size;
        const src = e.from || [e, e];                      // a joined edge borrows a face from each of its two halves
        const W1 = walkFace(topo, pieceAt(topo, src[0], f), src[0] === e ? 1 : e.sides[0], src[0].dir, e.d1, ex, ey, limit);
        const W2 = walkFace(topo, pieceAt(topo, src[1], f), src[1] === e ? 2 : e.sides[1], src[1].dir, e.d2, ex, ey, limit);
        return { theta, ex, ey, W1, W2 };
      }

      // The largest size, up to the one asked for, with room for it on both faces.
      function roomFor(topo, e, size, chamfer, picked) {
        let room = size;
        for (const f of e.len > size * 0.7 ? [0.5, 0.15, 0.85] : [0.5]) {
          const S = sectionAt(topo, e, f, size, chamfer);
          const reach = (W) => {
            if (!W.ended) return Infinity;
            const h = topo.edges[W.hit];
            if (h && [h.ia, h.ib].some(v => e.ends.includes(v))) return Infinity;       // meets it at a corner: handled there
            return W.len * (h && picked.has(W.hit) ? 0.5 : 1) * 0.995;
          };
          const r1 = reach(S.W1), r2 = reach(S.W2);
          const ok = (r) => { const b = restBall(S.W1, S.W2, r, S.theta, chamfer); return b && b.at1 <= r1 && b.at2 <= r2; };
          if (ok(room)) continue;
          let lo = 0, hi = room;
          for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; ok(mid) ? lo = mid : hi = mid; }
          room = lo;
        }
        return room;
      }

      // Leave out details far smaller than the rounding: an edge a fraction of a
      // millimetre long, and the sliver of a face it leaves behind. The two long
      // edges either side of such a sliver become the one edge you'd expect.
      function tidyForSize(topo, picked, size) {
        const E = topo.edges.map((e, i) => ({ ...e, i, ends: [e.ia, e.ib], all: [i] }));
        const tiny = Math.min(0.6, size * 0.35), group = new Map(), root = (v) => { while (group.has(v)) v = group.get(v); return v; };
        const lone = (e, v) => {
          const out = V3().copy(e.dir).multiplyScalar(e.ib === v ? 1 : -1);
          return topo.verts[v].edges.every(j => { const f = topo.edges[j]; if (j === e.i) return true;
            return f.len > e.len * 3 && out.dot(f.dir) * (f.ia === v ? 1 : -1) < SMOOTH_TURN; });
        };
        const gone = new Set();
        E.forEach(e => { if (e.len < tiny && lone(e, e.ia) && lone(e, e.ib)) { gone.add(e.i); const a = root(e.ia), b = root(e.ib); if (a !== b) group.set(b, a); } });
        const verts = topo.verts.map(v => ({ p: v.p, planes: v.planes })), done = { verts, edges: [] };
        if (!gone.size) { done.edges = spaceOut(topo, E.filter(e => picked.has(e.i)), size); return done; }
        const members = new Map();
        group.forEach((_, v) => { const r = root(v); if (!members.has(r)) members.set(r, [r]); members.get(r).push(v); });
        E.forEach(e => { if (!gone.has(e.i)) { e.ia = root(e.ia); e.ib = root(e.ib); } });
        // pairs of edges now lying on top of each other, with the sliver between them
        const byEnds = new Map(), slivers = [];
        E.forEach(e => { if (gone.has(e.i) || e.ia === e.ib) return; const k = Math.min(e.ia, e.ib) + '_' + Math.max(e.ia, e.ib); byEnds.has(k) ? byEnds.get(k).push(e) : byEnds.set(k, [e]); });
        byEnds.forEach(list => {
          if (list.length !== 2) return;
          const [e, f] = list; if (e.convex !== f.convex) return;
          const s = [1, 2].map(x => [1, 2].map(y => [x, y])).flat().find(([x, y]) => e['n' + x].dot(f['n' + y]) > 0.999 && e.regions[x - 1] === f.regions[y - 1]);
          if (!s) return;
          const x = 3 - s[0], y = 3 - s[1], n1 = e['n' + x], n2 = f['n' + y];
          if (n1.dot(n2) > Math.cos(CREASE_DEG * Math.PI / 180) || n1.dot(n2) < -0.98) return;
          slivers.push(e['n' + s[0]]);
          e.joined = { f, x, y, n1, n2 }; f.dead = true;
        });
        members.forEach((list, r) => {
          // the point where the real faces would have met
          const planes = []; list.forEach(v => topo.verts[v].planes.forEach(n => { if (!slivers.some(s => s === n || s.dot(n) > 0.99999) && !planes.some(q => q.n.dot(n) > 0.9999)) planes.push({ n, d: n.dot(topo.pts[v]) }); }));
          const p = V3(); list.forEach(v => p.add(topo.pts[v])); p.divideScalar(list.length);
          for (let i = 0; i < 300; i++) planes.forEach(q => p.addScaledVector(q.n, q.d - q.n.dot(p)));
          if (p.distanceTo(topo.pts[r]) > tiny * 4) p.copy(topo.pts[r]);
          verts[r] = { p, planes: planes.map(q => q.n) };
        });
        E.forEach(e => {
          if (gone.has(e.i) || e.dead) return;
          const j = e.joined;
          if (!picked.has(e.i) && !(j && picked.has(j.f.i))) return;
          const a = verts[e.ia].p, b = verts[e.ib].p, dir = V3().subVectors(b, a), len = dir.length(); if (len < 1e-4) return;
          dir.divideScalar(len);
          const out = { ...e, a, b, dir, len };
          if (j) {
            out.n1 = j.n1; out.n2 = j.n2; out.from = [topo.edges[e.i], topo.edges[j.f.i]]; out.sides = [j.x, j.y]; out.all = [e.i, j.f.i];
            out.ends = [...e.ends, ...j.f.ends]; out.d1 = topo.edges[e.i]['d' + j.x]; out.d2 = topo.edges[j.f.i]['d' + j.y];
          }
          [['d1', 'n1'], ['d2', 'n2']].forEach(([d, n]) => { const w = V3().copy(out[d]); w.addScaledVector(out[n], -w.dot(out[n])).addScaledVector(dir, -w.dot(dir)); out[d] = w.normalize(); });
          done.edges.push(out);
        });
        done.edges = spaceOut(topo, done.edges, size);
        return done;
      }
      // A cut curve can have specks of edge between its proper steps. Hand each one to
      // the step beside it: too short to have a dependable direction of its own.
      function spaceOut(topo, list, size) {
        const at = new Map(); list.forEach(e => [e.ia, e.ib].forEach(v => at.has(v) ? at.get(v).push(e) : at.set(v, [e])));
        const gone = new Set();
        list.filter(e => e.len < size * 0.25).sort((a, b) => a.len - b.len).forEach(e => {
          if (e.len >= size * 0.25 || gone.has(e)) return;
          const nb = [e.ia, e.ib].map(v => { const l = at.get(v); return l.length === 2 && topo.verts[v].edges.length === 2 ? { v, f: l.find(f => f !== e) } : null; })
            .filter(x => x && x.f && e.len < x.f.len * 0.35 && runsOn(e, x.f, x.v) && x.f.ia !== x.f.ib)      // a speck, not one of many even steps
           .sort((a, b) => a.f.len - b.f.len)[0];
          if (!nb) return;
          const { v, f } = nb, far = e.ia === v ? e.ib : e.ia, p = e.ia === v ? e.b : e.a;
          if (far === f.ia || far === f.ib) return;
          if (!f.from) { f.from = [topo.edges[f.i], topo.edges[f.i]]; f.sides = [1, 2]; }
          if (f.ia === v) { f.ia = far; f.a = p; } else { f.ib = far; f.b = p; }
          const dir = V3().subVectors(f.b, f.a); f.len = dir.length(); f.dir = dir.divideScalar(f.len);
          f.all = [...f.all, ...e.all]; f.ends = [...f.ends, ...e.ends];
          const l = at.get(far); l[l.indexOf(e)] = f; gone.add(e);
        });
        return gone.size ? list.filter(e => !gone.has(e)) : list;
      }

      // Decide a size for every picked edge and build the slivers.
      //   { cut, fill, strips, sizes: Map(edge -> size), tight: Set(edges made smaller) }
      function planEdges(topo, picked, size, chamfer) {
        const key = [size, chamfer, [...picked].sort((a, b) => a - b).join()].join('|');
        if (topo.plan && topo.plan.key === key) return topo.plan;
        const T = tidyForSize(topo, picked, size), list = T.edges;
        list.forEach(e => { e.size = roomFor(topo, e, size, chamfer, picked); });
        // neighbours along a curve
        const at = new Map(); list.forEach(e => [e.ia, e.ib].forEach(v => at.has(v) ? at.get(v).push(e) : at.set(v, [e])));
        const next = new Map(list.map(e => [e, []]));
        at.forEach((l, v) => l.forEach(e => l.forEach(f => { if (e !== f && runsOn(e, f, v)) next.get(e).push(f); })));
        list.forEach(e => { e.curved = next.get(e).length > 0; });
        const level = () => {                              // ease from one size to another along a curve
          const todo = [...list].sort((a, b) => a.size - b.size);
          for (let i = 0; i < todo.length; i++) next.get(todo[i]).forEach(f => {
            const most = todo[i].size + 0.18 * (todo[i].len + f.len) * Math.min(1, Math.tan((180 - f.ang) * Math.PI / 360));
            if (f.size > most + 1e-6) { f.size = most; todo.push(f); }
          });
        };
        const least = Math.min(0.04, size * 0.5);
        let built = null;
        for (let pass = 0; pass < 24; pass++) {
          level();
          const use = list.filter(e => e.size >= least);
          built = buildEdgeSolids(T, use, size, chamfer, topo);
          if (!built.bad.size) break;
          const folds = built.folds;
          built.bad.forEach(e => {
            if (folds && !next.get(e).length && pass > 11) { e.apart = true; if (pass > 17) e.size = 0; }     // stop blending its corners instead
            else [e, ...next.get(e)].forEach(f => { f.size *= next.get(e).length || pass > 5 ? 0.85 : 0.94; });
            [e.ia, e.ib].forEach(v => at.get(v).forEach(f => { if (f !== e && !next.get(e).includes(f) && !e.apart) f.size *= 0.97; }));
          });
          built = null;
        }
        const plan = { key, sizes: new Map(), tight: new Set(), cut: [], fill: [], strips: [], ...(built || {}) };
        list.forEach(e => e.all.forEach(i => { if (!picked.has(i)) return; const s = built && e.size >= least ? Math.min(...e.ends2) : 0; plan.sizes.set(i, s); if (s < size * 0.97) plan.tight.add(i); }));
        return topo.plan = plan;
      }
      const runsOn = (e, f, v) => e.convex === f.convex && -e.dir.dot(f.dir) * (e.ia === v ? 1 : -1) * (f.ia === v ? 1 : -1) > SMOOTH_TURN && Math.abs(e.ang - f.ang) < 40;

      // edges: from planEdges, each with its own size. Returns { cut:[soup], fill:[soup],
      // strips, bad: Set(edges that turned inside out, so are still too big) }.
      function buildEdgeSolids(T, edges, size, chamfer, topo) {
        const steps = chamfer ? 1 : Math.max(8, Math.min(24, Math.ceil(Math.PI / 4 / Math.acos(Math.max(0, 1 - 0.01 / Math.max(size, 0.02)))),
          Math.ceil(edges.reduce((m, e) => Math.max(m, e.ang), 0) / 8)));
        const at = new Map(), bad = new Set();             // corner -> picked edges there
        // Edges that share a corner share one size there, the smallest of theirs, and
        // ease out to their own size along the edge. Different sizes meeting head on
        // would leave notches and flaps. (Bevels are flat, so they can simply cross.)
        const sharing = new Map();
        edges.forEach(e => { if (!e.apart) [e.ia, e.ib].forEach(v => { const k = v + (e.convex ? '+' : '-'); sharing.set(k, Math.min(sharing.get(k) ?? Infinity, e.size)); }); });
        // Never so steep a change that the rounding looks pinched.
        if (!chamfer) for (let again = true, n = 0; again && n < 60; n++) {
          again = false;
          edges.forEach(e => {
            if (e.apart) return;
            const [a, b] = [e.ia, e.ib].map(v => v + (e.convex ? '+' : '-')), ra = sharing.get(a), rb = sharing.get(b), lo = Math.min(ra, rb);
            const most = lo + 0.2 * (e.curved ? e.len * 1.8 : Math.max(e.len * 0.15, e.len - 2 * lo));
            if (ra > most + 1e-4) { sharing.set(a, most); again = true; }
            if (rb > most + 1e-4) { sharing.set(b, most); again = true; }
          });
        }
        const sizeAt = (e, v) => chamfer || e.apart ? e.size : sharing.get(v + (e.convex ? '+' : '-'));
        const work = edges.map(e => {
          const s = e.convex ? 1 : -1, S = sectionAt(topo, e, 0.5, e.size, chamfer);
          e.ends2 = [sizeAt(e, e.ia), sizeAt(e, e.ib)];
          const w = { e, s, ring: {}, open: {}, comp: null, end: {} };
          for (const [v, r] of [[e.ia, e.ends2[0]], [e.ib, e.ends2[1]]]) {
            const same = w.end[e.ia]; w.end[v] = same && same.size === r ? same : profileOf(e, s, S, r);
            if (!w.end[v]) { bad.add(e); return null; }
            let l = at.get(v); if (!l) at.set(v, l = []); l.push(w);
          }
          return w;
        }).filter(Boolean);
        // The outline of the sliver at one place along an edge, for a round of size r.
        function profileOf(e, s, S, r) {
          const ball = restBall(S.W1, S.W2, r, S.theta, chamfer);
          if (!ball) return null;
          const flat = V => { const L = V.line, u = L[L.length - 1], l = Math.hypot(u[0], u[1]); return L.every(p => Math.abs(p[0] * u[1] - p[1] * u[0]) < 2e-3 * l); };
          const out = (p) => S.ex.clone().multiplyScalar(p[0]).addScaledVector(S.ey, p[1]);
          const plain = flat(S.W1) && flat(S.W2);
          // N: which way each face looks where the round meets it. up: how far to clear the face.
          const sides = [[ball.q1, ball.n1, S.W1, e.n1, ball.at1], [ball.q2, ball.n2, S.W2, e.n2, ball.at2]].map(([q, n, W, own, far]) => {
            let up = 0, run = 0;
            if (!plain) W.line.forEach((p, i) => { if (i) run += Math.hypot(p[0] - W.line[i-1][0], p[1] - W.line[i-1][1]); if (run <= far) up = Math.max(up, -((p[0] - q[0]) * n[0] + (p[1] - q[1]) * n[1])); });
            return { T: out(q), N: plain ? own.clone().multiplyScalar(s) : out([-n[0], -n[1]]), up: FILLET_E + (plain ? 0 : up + r * 0.02) };
          });
          // a fixed handedness, so neighbouring slivers line up point for point
          if (V3().crossVectors(sides[0].N, sides[1].N).dot(e.dir) < 0) sides.reverse();
          const [A, B] = sides, N1 = A.N, N2 = B.N, dot = N1.dot(N2);
          const prof = [null, A.T];
          if (!chamfer) { const C = out(ball.c); for (let k = 1; k < steps; k++) prof.push(slerpDir(N1, N2, k / steps).multiplyScalar(r).add(C)); }
          prof.push(B.T);
          // On a curved wall the round carries straight on until it's clear of the
          // surface. Stopping dead on it would leave a hairline ledge.
          if (!plain) [[A, 1, 2], [B, prof.length - 1, prof.length - 2]].forEach(([X, k, k2]) => {
            const d = V3().subVectors(X.T, prof[k2]).normalize(), rise = d.dot(X.N), lift = X.up * 0.8;
            prof[k] = X.T.clone().addScaledVector(d, Math.min(r * 0.8, lift / Math.max(rise, 0.02)));
          });
          prof[0] = prof[1].clone().addScaledVector(N1, A.up + A.T.dot(N1) - prof[1].dot(N1));
          const last = prof[prof.length - 1];
          // where the two cleared faces cross, outside the sharp edge
          const g1 = A.T.dot(N1) + A.up, g2 = B.T.dot(N2) + B.up, q = 1 - dot * dot;
          prof.push(last.clone().addScaledVector(N2, B.up + B.T.dot(N2) - last.dot(N2)),
            q > 0.01 ? N1.clone().multiplyScalar((g1 - g2 * dot) / q).addScaledVector(N2, (g2 - g1 * dot) / q)
                     : A.T.clone().add(B.T).multiplyScalar(0.5).addScaledVector(N1.clone().add(N2).normalize(), A.T.distanceTo(B.T) + A.up));
          return { N1, N2, size: r, set: Math.max(A.T.length(), B.T.length()), plain, prof };
        }
        if (bad.size || !work.length) return { cut: [], fill: [], strips: [], bad };
        const m = work[0].end[work[0].e.ia].prof.length;
        const away = (w, v) => w.e.dir.clone().multiplyScalar(w.e.ia === v ? 1 : -1);
        const comps = [];
        work.forEach(w => { w.comp = { s: w.s, P: [] }; comps.push(w.comp); });
        const join = (a, b) => { if (a.comp === b.comp) return; const dead = b.comp, keep = a.comp; work.forEach(w => { if (w.comp === dead) w.comp = keep; }); };
        const cells = [];

        at.forEach((list, v) => {
          const V = T.verts[v], p0 = V.p;
          const same = list.every(w => w.s === list[0].s);
          // Three or more rounded edges meeting at a plain corner: roll a ball into it.
          const P = list.map(w => w.end[v]), r0 = P[0].size;
          if (!chamfer && same && list.length >= 3 && P.every(p => p.plain && Math.abs(p.size - r0) < 1e-6) && list.every(w => !w.e.apart)) {
            const planes = [], side = (n) => { let i = planes.findIndex(q => q.dot(n) > 0.9999); if (i < 0) i = planes.push(n) - 1; return i; };
            const pairs = P.map(p => [side(p.N1), side(p.N2)]);
            if (planes.length === list.length && V.planes.length === planes.length) {
              const c = ballCentre(planes, r0), foot = c && list.map(w => c.dot(away(w, v)));
              const outer = c && ballCentre(planes, -FILLET_E);
              if (outer && foot.every(f => f > -4 * r0)) {       // it can rest a little past the corner of a skewed one
                outer.add(p0);
                list.forEach((w, i) => {
                  // taken from the ball itself, so the two match exactly
                  const [a, b] = pairs[i].map(j => planes[j]), ball = (n, r) => n.clone().multiplyScalar(r).add(c).add(p0);
                  w.ring[v] = P[i].prof.map((_, k) => k === m - 1 ? outer : k === 0 ? ball(a, r0 + FILLET_E) : k === m - 2 ? ball(b, r0 + FILLET_E) : ball(slerpDir(a, b, (k - 1) / steps), r0));
                });
                list.forEach(w => join(list[0], w));
                cells.push({ size: r0, w: list[0], pairs, planes, C: c.add(p0) });
                return;
              }
            }
          }
          // Two edges running into each other meet on the plane between them. On a curve
          // they always do, even beside a third edge or where the size is changing.
          const meet = (i, j) => {
            const ti = away(i, v), tj = away(j, v), mn = V3().subVectors(ti, tj), curve = runsOn(i.e, j.e, v);
            if (mn.length() <= 0.2 || (!curve && (i.e.apart || j.e.apart))) return false;
            mn.normalize();
            const slide = (w, t) => w.end[v].prof.map(q => q.clone().addScaledVector(t, -q.dot(mn) / t.dot(mn)));
            const A = slide(i, ti), B0 = slide(j, tj);
            const flip = (i.e.ib === v) === (j.e.ib === v);        // drawn in opposite directions
            const B = flip ? B0.map((q, k) => k < m - 1 ? B0[m - 2 - k] : q) : B0;
            const tol = curve ? size * 0.6 + 0.05 : size * 0.02 + 0.002;
            if (!A.every((q, k) => q.distanceTo(B[k]) < tol)) return false;
            const R = A.map((q, k) => q.clone().add(B[k]).multiplyScalar(0.5).add(p0));
            i.ring[v] = R;
            j.ring[v] = flip ? R.map((q, k) => k < m - 1 ? R[m - 2 - k] : q) : R;
            join(i, j);
            return true;
          };
          if (same && list.length === 2 && meet(list[0], list[1])) return;
          for (let a = 0; a < list.length && list.length > 2; a++) for (let b = a + 1; b < list.length; b++)
            if (!list[a].ring[v] && !list[b].ring[v] && list[a].s === list[b].s && runsOn(list[a].e, list[b].e, v)) meet(list[a], list[b]);
          // Otherwise each one runs out through whatever face it ends on.
          list.forEach(w => {
            if (w.ring[v]) return;
            const out = away(w, v).negate(), { N1, N2, prof, set, size: r } = w.end[v];
            const ends = V.planes.map(n => n.clone().multiplyScalar(w.s)).filter(n => [N1, N2, w.e.n1, w.e.n2].every((q, k) => n.dot(q) * (k > 1 ? w.s : 1) < 0.94));
            const exits = ends.filter(n => n.dot(out) > 0.2), walls = ends.filter(n => n.dot(out) < -0.2);
            const use = exits.length ? exits : walls, off = exits.length ? FILLET_E : 0;
            const lim = 4 * (set + r);
            w.ring[v] = prof.map(q => {
              let s = use.length ? Infinity : 0;
              use.forEach(n => { s = Math.min(s, (off - q.dot(n)) / out.dot(n)); });
              return q.clone().add(p0).addScaledVector(out, Math.max(-lim, Math.min(lim, s)));
            });
            w.open[v] = true;
          });
        });

        // A sliver that has turned inside out means the radius doesn't fit.
        for (const w of work) {
          const A = w.ring[w.e.ia], B = w.ring[w.e.ib];
          for (let k = 0; k < m; k++) if (V3().subVectors(B[k], A[k]).dot(w.e.dir) < -1e-5) { bad.add(w.e); break; }
        }
        if (bad.size) return { cut: [], fill: [], strips: [], bad, folds: true };
        crossings(work, m).forEach(e => bad.add(e));
        if (bad.size) return { cut: [], fill: [], strips: [], bad };

        const tri = (out, a, b, c) => out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
        const facing = (out, a, b, c, n) => { V3().crossVectors(V3().subVectors(b, a), V3().subVectors(c, a)).dot(n) < 0 ? tri(out, a, c, b) : tri(out, a, b, c); };
        const strips = [];                                 // just the new surface, for the highlight
        work.forEach(w => {
          const A = w.ring[w.e.ia], B = w.ring[w.e.ib], O = w.comp.P;
          for (let k = 0; k < m; k++) {
            const k2 = (k + 1) % m;
            tri(O, A[k], B[k], B[k2]); tri(O, A[k], B[k2], A[k2]);
            if (k > 0 && k < m - 3) { tri(strips, A[k], B[k], B[k2]); tri(strips, A[k], B[k2], A[k2]); }
          }
          [[A, w.e.ia, false], [B, w.e.ib, true]].forEach(([R, v, end]) => {
            if (!w.open[v]) return;
            for (let k = 0; k < m - 2; k++) end ? tri(O, R[m - 1], R[k + 1], R[k]) : tri(O, R[m - 1], R[k], R[k + 1]);
          });
        });
        cells.forEach(cell => {
          const { planes, C, pairs, size: r0 } = cell, O = cell.w.comp.P;
          // the ball: a grid between three directions, matching each edge's steps. With
          // more than three faces it's made of wedges around the middle.
          const patch = (A, B, D) => {
            const row = (i) => { const a = slerpDir(A, B, i / steps), b = slerpDir(A, D, i / steps);
              return Array.from({ length: i + 1 }, (_, j) => (i ? slerpDir(a, b, j / i) : A.clone()).multiplyScalar(r0).add(C)); };
            let prev = row(0);
            for (let i = 1; i <= steps; i++) {
              const cur = row(i);
              for (let j = 0; j < i; j++) {
                const add = (a, b, c) => { const n = V3().addVectors(a, b).add(c).multiplyScalar(-1 / 3).add(C); facing(O, a, b, c, n); facing(strips, a, b, c, n); };
                add(prev[j], cur[j], cur[j + 1]);
                if (j < i - 1) add(prev[j], cur[j + 1], prev[j + 1]);
              }
              prev = cur;
            }
          };
          if (planes.length === 3) patch(...planes);
          else { const mid = V3(); planes.forEach(n => mid.add(n)); mid.normalize(); pairs.forEach(([a, b]) => patch(mid, planes[a], planes[b])); }
        });
        const live = new Set(work.map(w => w.comp));
        const solids = comps.filter(c => live.has(c)).map(c => ({ s: c.s, soup: weldSoup(c.P) }));
        solids.forEach(c => orientOutward(c.soup));
        return { cut: solids.filter(c => c.s > 0).map(c => c.soup), fill: solids.filter(c => c.s < 0).map(c => c.soup), strips, bad };
      }

      // Rounds that run over each other on a face they share, as they can where it
      // narrows to a point. Left alone, the surface would fold over itself there.
      function crossings(work, m) {
        const faces = new Map(), out = new Set();
        work.forEach(w => {
          const A = w.ring[w.e.ia], B = w.ring[w.e.ib], p = w.end[w.e.ia]; if (!p.plain || !w.end[w.e.ib].plain) return;
          [[p.N1, 1], [p.N2, m - 2]].forEach(([n, k]) => {
            const d = n.dot(A[k]), key = [...n.toArray().map(x => Math.round(x * 500)), Math.round(d * 20)].join();
            if (!faces.has(key)) faces.set(key, { n, list: [] });
            faces.get(key).list.push({ w, a: A[k], b: B[k] });
          });
        });
        faces.forEach(({ n, list }) => {
          if (list.length < 2) return;
          const u = V3().set(Math.abs(n.x) < 0.8 ? 1 : 0, Math.abs(n.x) < 0.8 ? 0 : 1, 0).cross(n).normalize(), v = V3().crossVectors(n, u);
          const S = list.map(({ w, a, b }) => { const p = [a.dot(u), a.dot(v)], q = [b.dot(u), b.dot(v)]; return { w, p, q, lo: Math.min(p[0], q[0]), hi: Math.max(p[0], q[0]) }; }).sort((x, y) => x.lo - y.lo);
          const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
          const near = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-4;
          for (let i = 0; i < S.length; i++) for (let j = i + 1; j < S.length && S[j].lo <= S[i].hi; j++) {
            const { p, q, w } = S[i], { p: r, q: s, w: x } = S[j];
            if (w.comp !== x.comp) continue;                              // separate pieces may cross
            if (near(p, r) || near(p, s) || near(q, r) || near(q, s)) continue;               // meet end to end, as they should
            if ([w.e.ia, w.e.ib].some(c => (c === x.e.ia || c === x.e.ib) && (w.open[c] || x.open[c]))) continue;
            if (turn(p, q, r) * turn(p, q, s) < 0 && turn(r, s, p) * turn(r, s, q) < 0) { out.add(w.e); out.add(x.e); }
          }
        });
        return out;
      }

      // Where a ball of radius r rests against every one of these planes through the
      // origin (from behind), or null if no one ball touches them all.
      function ballCentre(planes, r) {
        let best = null, det = 0.05;
        for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) for (let k = j + 1; k < planes.length; k++) {
          const [a, b, c] = [planes[i], planes[j], planes[k]];
          const M = new THREE.Matrix3().set(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z), d = Math.abs(M.determinant());
          if (d > det) { det = d; best = M; }
        }
        if (!best) return null;
        const p = V3().set(-r, -r, -r).applyMatrix3(best.clone().invert());
        return planes.every(n => Math.abs(n.dot(p) + r) < 1e-4 * Math.max(1, Math.abs(r))) ? p : null;
      }

      // Direction between two unit vectors, t of the way round.
      function slerpDir(a, b, t) {
        const w = Math.acos(Math.max(-1, Math.min(1, a.dot(b)))), s = Math.sin(w);
        if (s < 1e-6) return a.clone().lerp(b, t).normalize();
        return a.clone().multiplyScalar(Math.sin((1 - t) * w) / s).addScaledVector(b, Math.sin(t * w) / s);
      }
      // Points computed twice (ball edge and round edge) become exactly equal.
      function weldSoup(P) {
        const weld = makeWelder(1e-5), out = new Float32Array(P.length);
        for (let i = 0; i < P.length; i += 3) { const q = weld(new THREE.Vector3(P[i], P[i + 1], P[i + 2])); out[i] = q.x; out[i + 1] = q.y; out[i + 2] = q.z; }
        return out;
      }
      function orientOutward(P) {
        let v = 0;
        const [ox, oy, oz] = P;
        for (let i = 0; i < P.length; i += 9) {
          const ax = P[i] - ox, ay = P[i+1] - oy, az = P[i+2] - oz, bx = P[i+3] - ox, by = P[i+4] - oy, bz = P[i+5] - oz, cx = P[i+6] - ox, cy = P[i+7] - oy, cz = P[i+8] - oz;
          v += ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx);
        }
        if (v < 0) for (let i = 0; i < P.length; i += 9) for (let j = 0; j < 3; j++) { const t = P[i+3+j]; P[i+3+j] = P[i+6+j]; P[i+6+j] = t; }
      }

      // Two rounds crossing can leave a loose flake behind. Drop any that weren't there before.
      function withoutCrumbs(body, before) {
        const split = (c) => {
          const { P } = c.soup(), weld = makeWelder(1e-4), ids = new Map(), up = [], vol = new Map(), tri = [];
          const find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
          for (let i = 0; i < P.length; i += 9) {
            const v = [0, 3, 6].map(k => { const r = weld(V3().fromArray(P, i + k)); if (!ids.has(r)) { ids.set(r, up.length); up.push(up.length); } return ids.get(r); });
            up[find(v[1])] = find(v[0]); up[find(v[2])] = find(v[0]); tri.push(v[0]);
          }
          const a = V3(), b = V3(), d = V3(), o = V3().fromArray(P);
          tri.forEach((v, t) => { const i = t * 9, r = find(v); a.fromArray(P, i).sub(o); b.fromArray(P, i + 3).sub(o); d.fromArray(P, i + 6).sub(o); vol.set(r, (vol.get(r) || 0) + a.dot(b.cross(d)) / 6); });
          return { vol, of: (t) => find(tri[t]) };
        };
        const now = split(body); if (now.vol.size < 2) return body;
        const had = [...split(before).vol.values()].map(Math.abs), floor = Math.min(...had, before.volume()) * 0.002;
        const S = body.soup(), keep = []; for (let t = 0; t < S.P.length / 9; t++) if (Math.abs(now.vol.get(now.of(t))) > floor) keep.push(t);
        if (!keep.length || keep.length === S.P.length / 9) return body;
        const take = (A, n) => { const out = new Float32Array(keep.length * n); keep.forEach((t, i) => out.set(A.subarray(t * n, t * n + n), i * n)); return out; };
        return window.CSGEngine.fromSoup({ P: take(new Float32Array(S.P), 9), C: take(new Float32Array(S.C), 9), U: take(new Float32Array(S.U), 6), clean: S.clean });
      }

      // Round (or bevel) the picked edges. Returns geometry in the mesh's own
      // space, or throws with a message worth showing.
      function filletGeometry(mesh, topo, picked, size, chamfer) {
        const CSG = window.CSGEngine;
        const tools = planEdges(topo, picked, size, chamfer);
        if (!tools.cut.length && !tools.fill.length) throw new Error('no room');
        const before = CSG.fromMesh(mesh); let body = before;
        const solid = (P) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); return CSG.fromMesh(new THREE.Mesh(g, colourOf)); };
        const colourOf = new THREE.MeshBasicMaterial();
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        if (mat && mat.color && !mat.vertexColors) colourOf.color.copy(mat.color);
        const all = (list) => list.map(solid).reduce((a, b) => a.union(b));
        if (tools.cut.length) body = body.subtract(all(tools.cut));
        if (tools.fill.length) body = body.union(all(tools.fill));
        body = withoutCrumbs(body, before);
        const v0 = before.volume(), v1 = body.volume();
        if (!body.triangleCount || !(v1 > 0) || (!tools.fill.length && v1 > v0 * 1.0001) || (!tools.cut.length && v1 < v0 * 0.9999)) throw new Error('unsafe');
        const geo = CSG.toGeometry(body);
        if (!(mat && mat.vertexColors)) geo.deleteAttribute('color');
        geo.applyMatrix4(mesh.matrixWorld.clone().invert());
        if (mesh.matrixWorld.determinant() < 0) {          // mirrored part: keep it right side out
          for (const k in geo.attributes) { const A = geo.attributes[k], n = A.itemSize, d = A.array;
            for (let i = 0; i < A.count; i += 3) for (let j = 0; j < n; j++) { const t = d[(i+1)*n+j]; d[(i+1)*n+j] = d[(i+2)*n+j]; d[(i+2)*n+j] = t; } }
        }
        geo.computeVertexNormals();
        return geo;
      }
