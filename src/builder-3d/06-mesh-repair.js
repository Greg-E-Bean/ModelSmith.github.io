      // ── Mesh check and repair ───────────────────────────────────────────────
      // checkMesh() finds what stops a part being a proper solid: holes, seams
      // that don't meet, faces the wrong way round, parts that are inside out and
      // extra faces. healMesh() puts those right. Both work in the part's own
      // space on flat arrays, so big scans stay quick. The buttons and the red
      // markings are in 06b-fix-model.js.
      const MESH_CHECK_MAX = 1500000;            // triangles; beyond this a check would stall the app

      // Give points closer than tol the same number.
      function weldPoints(P, tol) {
        const n = P.length / 3, cell = tol * 4, ids = new Int32Array(n), V = [];
        let size = 1024; while (size < n * 2) size *= 2;
        const head = new Int32Array(size).fill(-1), next = new Int32Array(n);
        const slot = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & (size - 1);
        const near = (f, b) => f - b < 0.25 ? -1 : f - b > 0.75 ? 1 : 0;      // which neighbour cell is within reach
        let nv = 0;
        for (let i = 0; i < n; i++) {
          const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2];
          const fx = x / cell, fy = y / cell, fz = z / cell, bx = Math.floor(fx), by = Math.floor(fy), bz = Math.floor(fz);
          const sx = near(fx, bx), sy = near(fy, by), sz = near(fz, bz);
          let id = -1;
          for (let k = 0; k < 8 && id < 0; k++) {
            if ((k & 1 && !sx) || (k & 2 && !sy) || (k & 4 && !sz)) continue;
            for (let j = head[slot(k & 1 ? bx + sx : bx, k & 2 ? by + sy : by, k & 4 ? bz + sz : bz)]; j >= 0; j = next[j]) {
              if (Math.abs(V[j * 3] - x) <= tol && Math.abs(V[j * 3 + 1] - y) <= tol && Math.abs(V[j * 3 + 2] - z) <= tol) { id = j; break; }
            }
          }
          if (id < 0) { id = nv++; V.push(x, y, z); const h = slot(bx, by, bz); next[id] = head[h]; head[h] = id; }
          ids[i] = id;
        }
        return { ids, V };
      }

      // Calls each(order, from, to) once per edge. order[from..to] are the triangle
      // corners (triangle * 3 + corner) whose outgoing side lies on that edge.
      function eachEdge(T, nv, each) {
        const n = T.length, lo = new Int32Array(n), hi = new Int32Array(n);
        for (let h = 0; h < n; h++) { const a = T[h], b = T[h % 3 === 2 ? h - 2 : h + 1]; lo[h] = a < b ? a : b; hi[h] = a < b ? b : a; }
        const sort = (key, from) => {
          const at = new Int32Array(nv + 1), out = new Int32Array(n);
          for (let i = 0; i < n; i++) at[key[i] + 1]++;
          for (let i = 0; i < nv; i++) at[i + 1] += at[i];
          for (let i = 0; i < n; i++) { const h = from ? from[i] : i; out[at[key[h]]++] = h; }
          return out;
        };
        const order = sort(lo, sort(hi, null));
        for (let i = 0; i < n;) {
          let j = i + 1;
          while (j < n && lo[order[j]] === lo[order[i]] && hi[order[j]] === hi[order[i]]) j++;
          each(order, i, j); i = j;
        }
      }
      const headOf = (T, h) => T[h % 3 === 2 ? h - 2 : h + 1];

      function joiner(n) {
        const p = new Int32Array(n); for (let i = 0; i < n; i++) p[i] = i;
        const find = (a) => { while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; };
        return { find, join: (a, b) => { a = find(a); b = find(b); if (a !== b) p[a] = b; } };
      }
      function faceArea(V, a, b, c) {
        a *= 3; b *= 3; c *= 3;
        const ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], wx = V[c] - V[a], wy = V[c + 1] - V[a + 1], wz = V[c + 2] - V[a + 2];
        return Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
      }

      // Triangles grouped into pieces joined along edges.
      function meshPieces(V, T) {
        const nt = T.length / 3, uf = joiner(nt), openAt = [], nv = V.length / 3;
        eachEdge(T, nv, (o, i, j) => {
          let net = 0;
          for (let k = i; k < j; k++) { net += T[o[k]] < headOf(T, o[k]) ? 1 : -1; if (k > i) uf.join((o[i] / 3) | 0, (o[k] / 3) | 0); }
          if (net) openAt.push((o[i] / 3) | 0);
        });
        const byRoot = new Map(), of = new Int32Array(nt), list = [];
        for (let t = 0; t < nt; t++) {
          const r = uf.find(t); let c = byRoot.get(r);
          if (c === undefined) { c = list.length; byRoot.set(r, c); list.push({ tris: [], area: 0, vol: 0, closed: true, min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }); }
          of[t] = c;
          const q = list[c], a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, d = T[t * 3 + 2] * 3;
          q.tris.push(t); q.area += faceArea(V, a / 3, b / 3, d / 3);
          for (const p of [a, b, d]) for (let k = 0; k < 3; k++) { const v = V[p + k]; if (v < q.min[k]) q.min[k] = v; if (v > q.max[k]) q.max[k] = v; }
          // measured from the first corner of the mesh, to keep the sums small
          const ax = V[a] - V[0], ay = V[a + 1] - V[1], az = V[a + 2] - V[2], bx = V[b] - V[0], by = V[b + 1] - V[1], bz = V[b + 2] - V[2], cx = V[d] - V[0], cy = V[d + 1] - V[1], cz = V[d + 2] - V[2];
          q.vol += (ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx)) / 6;
        }
        openAt.forEach(t => { list[of[t]].closed = false; });
        return { of, list };
      }

      // Closed pieces whose faces point into the material. A piece that faces
      // inwards is right when it is the wall of a hollow inside another piece.
      function insideOutPieces(V, T, pieces) {
        const list = pieces.list;
        if (!list.some(p => p.closed && p.vol < 0)) return [];
        let work = 0;
        const around = (p) => {                  // how many times the other pieces wrap round p
          const s = T[p.tris[0] * 3] * 3, x = V[s], y = V[s + 1], z = V[s + 2];
          let w = 0;
          for (const q of list) {
            if (q === p || !q.closed || x < q.min[0] || x > q.max[0] || y < q.min[1] || y > q.max[1] || z < q.min[2] || z > q.max[2]) continue;
            if ((work += q.tris.length) > 4e7) return null;
            for (const t of q.tris) {
              const a = T[t * 3] * 3, b = T[t * 3 + 1] * 3, c = T[t * 3 + 2] * 3;
              const ax = V[a] - x, ay = V[a + 1] - y, az = V[a + 2] - z, bx = V[b] - x, by = V[b + 1] - y, bz = V[b + 2] - z, cx = V[c] - x, cy = V[c + 1] - y, cz = V[c + 2] - z;
              const la = Math.hypot(ax, ay, az), lb = Math.hypot(bx, by, bz), lc = Math.hypot(cx, cy, cz);
              w += Math.atan2(ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx),
                la * lb * lc + (ax * bx + ay * by + az * bz) * lc + (bx * cx + by * cy + bz * cz) * la + (cx * ax + cy * ay + cz * az) * lb);
            }
          }
          return w / (2 * Math.PI);
        };
        return list.filter(p => {
          const thin = p.area * 1e-6;
          if (!p.closed || Math.abs(p.vol) < thin) return false;
          const w = around(p);
          return w !== null && (p.vol < 0 ? w < 0.5 : w < -0.5);
        });
      }

      // Turn faces so neighbours agree. The larger area on each surface wins.
      // Returns which faces need turning, or null when all agree already.
      function facesToTurn(V, T) {
        const nt = T.length / 3, nb = new Int32Array(nt * 3).fill(-1);
        let clash = false;
        eachEdge(T, V.length / 3, (o, i, j) => {
          if (j - i !== 2) return;
          nb[o[i]] = o[i + 1]; nb[o[i + 1]] = o[i];
          if (T[o[i]] === T[o[i + 1]]) clash = true;
        });
        if (!clash) return null;
        const side = new Int8Array(nt).fill(-1), turn = new Uint8Array(nt);
        for (let s = 0; s < nt; s++) {
          if (side[s] >= 0) continue;
          const seen = [s], area = [0, 0]; side[s] = 0;
          for (let i = 0; i < seen.length; i++) {
            const t = seen[i]; area[side[t]] += faceArea(V, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]);
            for (let h = t * 3; h < t * 3 + 3; h++) {
              if (nb[h] < 0) continue;
              const u = (nb[h] / 3) | 0; if (side[u] >= 0) continue;
              side[u] = T[h] === T[nb[h]] ? 1 - side[t] : side[t]; seen.push(u);
            }
          }
          const lose = area[1] > area[0] ? 0 : 1;
          for (const t of seen) if (side[t] === lose) turn[t] = 1;
        }
        return turn;
      }

      function flatPoints(geometry) {
        const p = geometry.attributes.position, ix = geometry.index, n = ix ? ix.count : p.count - p.count % 3;
        if (!ix && p.array instanceof Float32Array && !p.isInterleavedBufferAttribute) return p.array.subarray(0, n * 3);
        const out = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { const j = ix ? ix.getX(i) : i; out[i * 3] = p.getX(j); out[i * 3 + 1] = p.getY(j); out[i * 3 + 2] = p.getZ(j); }
        return out;
      }
      function spanOf(P) {
        const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
        for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < a[k]) a[k] = P[i]; if (P[i] > b[k]) b[k] = P[i]; }
        const s = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        return { size: Math.hypot(...s) || 1, thin: Math.min(...s) };
      }
      // How close two points must be to count as one: first as good as exact, then
      // with a little slack. Cuts can leave real points a ten-thousandth of a
      // millimetre apart, and merging those would look like damage.
      const weldTols = (size) => [Math.max(1e-6, size * 1e-7), Math.max(1e-4, size * 2e-6)];

      // { ok, holes, gaps, turned, inside, extra, lines }. lines holds the edges at
      // fault, two points each, ready to draw.
      function checkMesh(geometry) {
        const good = { ok: true, holes: 0, gaps: 0, turned: 0, inside: 0, extra: 0, open: 0, lines: null };
        const P = flatPoints(geometry), n = P.length / 9;
        if (!n) return good;
        if (n > MESH_CHECK_MAX) return { ...good, skipped: true };
        const span = spanOf(P);
        if (!(span.size < Infinity)) return good;
        if (span.thin < span.size * 1e-5) return { ...good, flat: true };     // a flat picture isn't meant to be a solid
        let best = null;
        for (const tol of weldTols(span.size)) {
          const r = checkPoints(P, tol, good);
          if (r.ok) return r;
          if (!best || r.score < best.score) best = r;
        }
        return best;
      }
      function checkPoints(P, tol, good) {
        const { ids, V } = weldPoints(P, tol), T = [];
        for (let i = 0; i < ids.length; i += 3) if (ids[i] !== ids[i + 1] && ids[i + 1] !== ids[i + 2] && ids[i] !== ids[i + 2]) T.push(ids[i], ids[i + 1], ids[i + 2]);
        if (!T.length) return good;

        const open = [], clash = [], extra = [];                               // from, to, from, to…
        eachEdge(T, V.length / 3, (o, i, j) => {
          const a = T[o[i]], b = headOf(T, o[i]);
          if (j - i === 1) { open.push(a, b); return; }
          let net = 0; for (let k = i; k < j; k++) net += T[o[k]] === a ? 1 : -1;
          if (!net) return;
          (j - i === 2 ? clash : extra).push(a, b);
        });
        const r = { ...good, open: open.length / 2, extra: extra.length / 2 };

        // Sort open edges into separate openings: a real hole, or a seam that doesn't quite meet?
        if (open.length) {
          const num = new Map(), at = (v) => { let i = num.get(v); if (i === undefined) { i = num.size; num.set(v, i); } return i; };
          open.forEach(at);
          const uf = joiner(num.size), rings = new Map();
          for (let i = 0; i < open.length; i += 2) uf.join(at(open[i]), at(open[i + 1]));
          for (let i = 0; i < open.length; i += 2) {
            const k = uf.find(at(open[i])), a = open[i] * 3, b = open[i + 1] * 3;
            let g = rings.get(k); if (!g) rings.set(k, g = { o: a, x: 0, y: 0, z: 0, len: 0 });
            const ax = V[a] - V[g.o], ay = V[a + 1] - V[g.o + 1], az = V[a + 2] - V[g.o + 2], bx = V[b] - V[g.o], by = V[b + 1] - V[g.o + 1], bz = V[b + 2] - V[g.o + 2];
            g.x += ay * bz - az * by; g.y += az * bx - ax * bz; g.z += ax * by - ay * bx; g.len += Math.hypot(ax - bx, ay - by, az - bz);
          }
          rings.forEach(g => { if (Math.hypot(g.x, g.y, g.z) / 2 < g.len * g.len * 0.0003) r.gaps++; else r.holes++; });
        }
        if (clash.length) facesToTurn(V, T).forEach(t => { r.turned += t; });
        r.inside = insideOutPieces(V, T, meshPieces(V, T)).length;
        r.ok = !(r.open || r.extra || clash.length || r.inside);
        const bad = open.concat(clash, extra).slice(0, 60000);
        if (bad.length) { r.lines = new Float32Array(bad.length * 3); bad.forEach((v, i) => { for (let k = 0; k < 3; k++) r.lines[i * 3 + k] = V[v * 3 + k]; }); }
        r.score = r.open + r.extra + clash.length / 2 + r.inside;
        return r;
      }

      // Repair: weld, close seams, drop stray and doubled faces, turn faces the
      // right way, fill holes. Colour and artwork positions are kept.
      function healMesh(geometry, before) {
        const P = flatPoints(geometry), ix = geometry.index, col = geometry.attributes.color, uv = geometry.attributes.uv;
        const span = spanOf(P), [exact, base] = weldTols(span.size);
        // Welding harder than needed would lose detail, so only step up when it
        // closes a good share of what is still open.
        let tol = exact, least = Infinity, kept = 0;
        for (const t of [exact, base, base * 10, base * 50]) {
          if (t > Math.min(0.05, span.size / 1000) && t > base) break;
          const { ids, V } = weldPoints(P, t), T = [];
          for (let i = 0; i < ids.length; i += 3) if (ids[i] !== ids[i + 1] && ids[i + 1] !== ids[i + 2] && ids[i] !== ids[i + 2]) T.push(ids[i], ids[i + 1], ids[i + 2]);
          let open = 0; eachEdge(T, V.length / 3, (o, i, j) => { if ((j - i) & 1) open++; });
          if (t !== exact && T.length < kept * 0.98) break;
          if (open < least * 0.7) { least = open; tol = t; }
          if (t === exact) kept = T.length;
          if (!open) break;
        }
        let best = null;
        for (const t of new Set([tol, base, exact, base * 10])) {
          const g = healAt(t), after = checkMesh(g);
          if (!best || after.ok || after.score < best.after.score) { if (best) best.geometry.dispose(); best = { geometry: g, after }; }
          if (after.ok) break;
        }
        // Never hand back something worse than we were given.
        if (!best.after.ok && before && best.after.score >= before.score) { best.geometry.dispose(); return { geometry, after: before }; }
        return best;

        function healAt(tol) {
          const w = weldPoints(P, tol), V = w.V;
          let T = [], K = [];                    // corner -> point, corner -> colour and artwork source
          const more = [];                       // sources made here: [a, b, share]
          for (let i = 0; i < w.ids.length; i += 3) {
            const a = w.ids[i], b = w.ids[i + 1], c = w.ids[i + 2];
            if (a !== b && b !== c && a !== c) { T.push(a, b, c); K.push(i, i + 1, i + 2); }
          }
          const nv = () => V.length / 3;
          const keepOnly = (drop) => {
            const t2 = [], k2 = [];
            for (let t = 0; t < T.length / 3; t++) if (!drop[t]) for (let h = t * 3; h < t * 3 + 3; h++) { t2.push(T[h]); k2.push(K[h]); }
            T = t2; K = k2;
          };
          const turnFace = (t) => { let x = T[t * 3 + 1]; T[t * 3 + 1] = T[t * 3 + 2]; T[t * 3 + 2] = x; x = K[t * 3 + 1]; K[t * 3 + 1] = K[t * 3 + 2]; K[t * 3 + 2] = x; };

          // Where one long edge faces several short ones, give the long one the same points.
          const meetSeams = () => {
            const edges = [];
            eachEdge(T, nv(), (o, i, j) => { if (j - i === 1) edges.push(o[i]); });
            if (!edges.length || edges.length > 200000) return;
            const pts = [...new Set(edges.flatMap(h => [T[h], headOf(T, h)]))];
            const a = [0, 1, 2].map(k => { let lo = Infinity, hi = -Infinity; for (const v of pts) { const x = V[v * 3 + k]; if (x < lo) lo = x; if (x > hi) hi = x; } return hi - lo; });
            const ax = a.indexOf(Math.max(...a)); pts.sort((p, q) => V[p * 3 + ax] - V[q * 3 + ax]);
            const cut = new Map();
            for (const h of edges) {
              const u = T[h], v = headOf(T, h), ux = V[u * 3], uy = V[u * 3 + 1], uz = V[u * 3 + 2], ex = V[v * 3] - ux, ey = V[v * 3 + 1] - uy, ez = V[v * 3 + 2] - uz, l2 = ex * ex + ey * ey + ez * ez;
              const lo = Math.min(V[u * 3 + ax], V[v * 3 + ax]) - tol, hi = Math.max(V[u * 3 + ax], V[v * 3 + ax]) + tol;
              let i = 0, j = pts.length; while (i < j) { const m = (i + j) >> 1; if (V[pts[m] * 3 + ax] < lo) i = m + 1; else j = m; }
              const got = [];
              for (; i < pts.length && V[pts[i] * 3 + ax] <= hi; i++) {
                const p = pts[i]; if (p === u || p === v) continue;
                const px = V[p * 3] - ux, py = V[p * 3 + 1] - uy, pz = V[p * 3 + 2] - uz, s = (px * ex + py * ey + pz * ez) / l2;
                if (s > 1e-7 && s < 1 - 1e-7 && Math.hypot(px - ex * s, py - ey * s, pz - ez * s) <= tol) got.push([s, p]);
              }
              if (got.length) cut.set(h, got.sort((p, q) => p[0] - q[0]));
            }
            if (!cut.size) return;
            const drop = new Uint8Array(T.length / 3), nT = [], nK = [];
            for (const t of new Set([...cut.keys()].map(h => (h / 3) | 0))) {
              const ring = []; let clear = -1;
              if (new Set([0, 1, 2].flatMap(e => [T[t * 3 + e], ...(cut.get(t * 3 + e) || []).map(c => c[1])])).size < 3 + [0, 1, 2].reduce((s, e) => s + (cut.get(t * 3 + e) || []).length, 0)) continue;   // a sliver whose sides meet the same point
              drop[t] = 1;
              for (let e = 0; e < 3; e++) {
                const h = t * 3 + e, to = t * 3 + (e + 1) % 3;
                if (!cut.has(h) && !cut.has(t * 3 + (e + 2) % 3)) clear = ring.length;
                ring.push([T[h], K[h]]);
                (cut.get(h) || []).forEach(([s, p]) => { more.push([K[h], K[to], s]); ring.push([p, P.length / 3 + more.length - 1]); });
              }
              const tri = (a, b, c) => { nT.push(a[0], b[0], c[0]); nK.push(a[1], b[1], c[1]); };
              if (clear >= 0) for (let i = 1; i < ring.length - 1; i++) tri(ring[clear], ring[(clear + i) % ring.length], ring[(clear + i + 1) % ring.length]);
              else {
                const q = nv(); for (let k = 0; k < 3; k++) V.push((V[T[t * 3] * 3 + k] + V[T[t * 3 + 1] * 3 + k] + V[T[t * 3 + 2] * 3 + k]) / 3);
                more.push([K[t * 3], K[t * 3 + 1], 0.5]); more.push([P.length / 3 + more.length - 1, K[t * 3 + 2], 1 / 3]);
                const mid = [q, P.length / 3 + more.length - 1];
                ring.forEach((r, i) => tri(mid, r, ring[(i + 1) % ring.length]));
              }
            }
            keepOnly(drop); for (let i = 0; i < nT.length; i++) { T.push(nT[i]); K.push(nK[i]); }
          };

          // The same triangle more than once.
          const dropDoubles = () => {
            const n = nv(), uses = new Map(), same = new Map(), drop = new Uint8Array(T.length / 3);
            eachEdge(T, n, (o, i, j) => { if (j - i > 2) for (let k = i; k < j; k++) uses.set(o[k], j - i); });
            if (!uses.size) return;
            for (let t = 0; t < T.length / 3; t++) {
              if (!uses.has(t * 3) && !uses.has(t * 3 + 1) && !uses.has(t * 3 + 2)) continue;
              const k = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]].sort((a, b) => a - b).join();
              if (same.has(k)) same.get(k).push(t); else same.set(k, [t]);
            }
            same.forEach(g => {
              if (g.length < 2) return;
              // An inner wall between two solids goes altogether; otherwise one copy stays.
              const spare = g.length % 2 === 0 && [0, 1, 2].every(e => (uses.get(g[0] * 3 + e) || 0) - g.length >= 2);
              g.forEach((t, i) => { if (spare || i) drop[t] = 1; });
            });
            keepOnly(drop);
          };

          // Surfaces that hang off, or divide, the real skin.
          const dropFlaps = () => {
            for (let round = 0; round < 12; round++) {
              const nt = T.length / 3, uf = joiner(nt), odd = [], rim = [];
              eachEdge(T, nv(), (o, i, j) => {
                const f = Array.from(o.subarray(i, j), h => (h / 3) | 0);
                if (f.length === 2) uf.join(f[0], f[1]); else if (f.length === 1) rim.push(f[0]); else if (f.length & 1) odd.push(f);
              });
              if (!odd.length) return;
              const info = new Map(), get = (t) => { const r = uf.find(t); let q = info.get(r); if (!q) info.set(r, q = { r, area: 0, open: 0, odd: [] }); return q; };
              let all = 0;
              for (let t = 0; t < nt; t++) { const a = faceArea(V, T[t * 3], T[t * 3 + 1], T[t * 3 + 2]); get(t).area += a; all += a; }
              rim.forEach(t => { get(t).open++; }); odd.forEach((f, i) => f.forEach(t => get(t).odd.push(i)));
              const done = new Set(), gone = new Set();
              [...info.values()].filter(q => q.odd.length && q.area < all / 2).sort((a, b) => (b.open > 0) - (a.open > 0) || a.area - b.area)
                .forEach(q => { if (q.odd.some(i => done.has(i))) return; q.odd.forEach(i => done.add(i)); gone.add(q.r); });
              if (!gone.size) return;
              const drop = new Uint8Array(nt); for (let t = 0; t < nt; t++) if (gone.has(uf.find(t))) drop[t] = 1;
              keepOnly(drop);
            }
          };

          // Loose specks and single stray faces that belong to nothing.
          const dropCrumbs = () => {
            const { of, list } = meshPieces(V, T);
            if (list.length < 2) return;
            const all = list.reduce((s, q) => s + q.area, 0);
            const crumbs = list.filter(q => !q.closed && q.area < all * 0.2 && (q.tris.length < 3 || Math.hypot(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]) < span.size * 0.005 ||
              Math.min(q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]) <= tol));
            if (!crumbs.length || crumbs.reduce((s, q) => s + q.area, 0) > all * 0.25) return;
            const drop = new Uint8Array(T.length / 3); crumbs.forEach(q => q.tris.forEach(t => { drop[t] = 1; }));
            keepOnly(drop);
          };

          const settleFacing = () => { const turn = facesToTurn(V, T); if (turn) turn.forEach((x, t) => { if (x) turnFace(t); }); };

          const fillHoles = () => {
            const next = new Map(); let any = false;
            eachEdge(T, nv(), (o, i, j) => {
              const a = T[o[i]], b = headOf(T, o[i]); let net = 0;
              for (let k = i; k < j; k++) net += T[o[k]] === a ? 1 : -1;
              const from = net > 0 ? b : a, to = net > 0 ? a : b;              // the missing face runs the other way
              for (let k = Math.abs(net); k > 0; k--) { any = true; if (next.has(from)) next.get(from).push(to); else next.set(from, [to]); }
            });
            if (!any) return false;
            // Follow the rim. Coming back to a point already passed closes a loop there,
            // so openings that touch at a corner are filled one by one.
            const loops = [];
            for (const start of [...next.keys()]) while (next.get(start).length) {
              const path = [start], where = new Map([[start, 0]]);
              for (let v = start; ;) {
                const out = next.get(v); if (!out || !out.length) break;
                v = out.pop();
                if (where.has(v)) { const loop = path.splice(where.get(v)); loop.forEach(q => where.delete(q)); if (loop.length > 2) loops.push(loop); if (!path.length && !(next.get(v) || []).length) break; }
                where.set(v, path.length); path.push(v);
              }
            }
            const source = new Map(); for (let h = 0; h < T.length; h++) source.set(T[h], K[h]);
            const add = (a, b, c) => { if (a === b || b === c || a === c) return; T.push(a, b, c); K.push(source.get(a), source.get(b), source.get(c)); };
            const at = (v) => new THREE.Vector3(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]);
            const rims = loops.map(ids => {
              const p = ids.map(at), n = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3();
              for (let i = 1; i < p.length - 1; i++) n.add(t1.subVectors(p[i], p[0]).cross(t2.subVectors(p[i + 1], p[0])));
              const area = n.length() / 2, mid = p.reduce((s, q) => s.add(q), new THREE.Vector3()).divideScalar(p.length);
              n.normalize();
              return { ids, p, n, area, mid, off: Math.max(...p.map(q => Math.abs(t1.subVectors(q, mid).dot(n)))), inner: [], used: false };
            }).sort((a, b) => b.area - a.area);
            const axes = (n) => { const u = new THREE.Vector3(Math.abs(n.x) > 0.9 ? 0 : 1, Math.abs(n.x) > 0.9 ? 1 : 0, 0); u.addScaledVector(n, -u.dot(n)).normalize(); return [u, new THREE.Vector3().crossVectors(n, u)]; };
            const flat = (r, o, ax) => r.p.map(q => { const d = q.clone().sub(o); return new THREE.Vector2(d.dot(ax[0]), d.dot(ax[1])); });
            const inside = (q, ring) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) if ((ring[i].y > q.y) !== (ring[j].y > q.y) && q.x < (ring[j].x - ring[i].x) * (q.y - ring[i].y) / (ring[j].y - ring[i].y) + ring[i].x) c = !c; return c; };
            const level = (r) => r.ids.length > 3 ? r.off <= Math.max(tol * 2, Math.sqrt(r.area) * 0.002) : r.area > tol * tol;
            // An opening with another inside it, like the end of a tube, is filled as a ring.
            if (rims.length < 400) rims.forEach((r, i) => {
              if (r.used || !level(r)) return;
              const ax = axes(r.n), out = flat(r, r.mid, ax);
              rims.slice(i + 1).forEach(q => {
                if (q.used || !level(q) || q.n.dot(r.n) > -0.999 || Math.abs(q.mid.clone().sub(r.mid).dot(r.n)) > Math.max(tol * 2, Math.sqrt(r.area) * 0.002)) return;
                if (flat(q, r.mid, ax).every(x => inside(x, out))) { r.inner.push(q); q.used = true; }
              });
            });
            // Cover a flat outline. False when the outline crosses itself.
            const cover = (r) => {
              const ax = axes(r.n), out = flat(r, r.mid, ax), inner = r.inner.map(q => flat(q, r.mid, ax));
              const pts = [out, ...inner].flat(), ids = [r, ...r.inner].flatMap(q => q.ids);
              const want = r.area - r.inner.reduce((s, q) => s + q.area, 0);
              let f; try { f = THREE.ShapeUtils.triangulateShape(out, inner); } catch (e) { return false; }
              const size = f.map(([a, b, c]) => (pts[b].x - pts[a].x) * (pts[c].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[c].x - pts[a].x));
              const net = size.reduce((s, x) => s + x, 0) / 2, gross = size.reduce((s, x) => s + Math.abs(x), 0) / 2;
              if (Math.abs(Math.abs(net) - want) > want * 0.002 + 1e-9 || gross > want * 1.002 + 1e-9) return false;
              f.forEach(([a, b, c]) => net > 0 ? add(ids[a], ids[b], ids[c]) : add(ids[a], ids[c], ids[b]));
              return true;
            };
            // Curved rims: the covering with the least area.
            const stretch = (r) => {
              const n = r.ids.length, cost = new Float64Array(n * n), via = new Int32Array(n * n), id = r.ids;
              for (let g = 2; g < n; g++) for (let i = 0; i + g < n; i++) {
                let low = Infinity, m = i + 1;
                for (let k = i + 1; k < i + g; k++) { const c = cost[i * n + k] + cost[k * n + i + g] + faceArea(V, id[i], id[k], id[i + g]); if (c < low) { low = c; m = k; } }
                cost[i * n + i + g] = low; via[i * n + i + g] = m;
              }
              const todo = [[0, n - 1]];
              while (todo.length) { const [i, j] = todo.pop(); if (j - i < 2) continue; const m = via[i * n + j]; add(id[i], id[m], id[j]); todo.push([i, m], [m, j]); }
            };
            const spokes = (r) => {
              const q = nv(); V.push(r.mid.x, r.mid.y, r.mid.z); source.set(q, source.get(r.ids[0]));
              r.ids.forEach((v, i) => add(q, v, r.ids[(i + 1) % r.ids.length]));
            };
            const plain = (r) => { if (r.ids.length === 3) add(...r.ids); else if (level(r) && cover(r)) return; else if (r.ids.length <= 120) stretch(r); else if (!cover(r)) spokes(r); };
            rims.forEach(r => {
              if (r.used) return;
              if (r.inner.length) { if (cover(r)) return; r.inner.forEach(q => { q.inner = []; plain(q); }); r.inner = []; }
              plain(r);
            });
            return true;
          };

          dropDoubles(); meetSeams(); dropFlaps(); dropCrumbs(); settleFacing();
          for (let i = 0; i < 3 && fillHoles(); i++) meetSeams();
          insideOutPieces(V, T, meshPieces(V, T)).forEach(q => q.tris.forEach(turnFace));

          // Parts painted with several materials keep them.
          const groups = [];
          if (geometry.groups.length > 1) {
            const origin = (c) => { while (c >= P.length / 3) c = more[c - P.length / 3][0]; return c; };
            const mat = (t) => { const c = origin(K[t * 3]), g = geometry.groups.find(q => c >= q.start && c < q.start + q.count); return g ? g.materialIndex : 0; };
            const order = Array.from({ length: T.length / 3 }, (_, t) => [mat(t), t]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
            const t2 = [], k2 = [];
            order.forEach(([m, t]) => {
              const last = groups[groups.length - 1];
              if (last && last.materialIndex === m) last.count += 3; else groups.push({ start: t2.length, count: 3, materialIndex: m });
              for (let h = t * 3; h < t * 3 + 3; h++) { t2.push(T[h]); k2.push(K[h]); }
            });
            T = t2; K = k2;
          }
          const n = T.length, pos = new Float32Array(n * 3), out = new THREE.BufferGeometry();
          for (let h = 0; h < n; h++) for (let k = 0; k < 3; k++) pos[h * 3 + k] = V[T[h] * 3 + k];
          out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          const carry = (attr, size) => {
            const made = [], read = (c, k) => c < P.length / 3 ? attr.array[(ix ? ix.getX(c) : c) * attr.itemSize + k] : made[(c - P.length / 3) * size + k];
            more.forEach(([a, b, s]) => { for (let k = 0; k < size; k++) { const x = read(a, k); made.push(x + (read(b, k) - x) * s); } });
            const a = new attr.array.constructor(n * size);
            for (let h = 0; h < n; h++) for (let k = 0; k < size; k++) a[h * size + k] = read(K[h], k);
            return new THREE.BufferAttribute(a, size, attr.normalized);
          };
          if (col) out.setAttribute('color', carry(col, col.itemSize));
          if (uv) out.setAttribute('uv', carry(uv, uv.itemSize));
          for (let i = 0; i < groups.length; i++) out.addGroup(groups[i].start, groups[i].count, groups[i].materialIndex);
          out.computeVertexNormals();
          return out;
        }
      }

      // Push a quad (p0,p1,p2,p3 in order around the perimeter) as two triangles,
      // automatically flipping the winding so the face renders/prints outward-facing
      // regardless of what order the caller passed the corners in.
      function pushQuadOutward(out, p0, p1, p2, p3, desiredNormal) {
        const n = new THREE.Vector3().crossVectors(p1.clone().sub(p0), p2.clone().sub(p0));
        if (n.dot(desiredNormal) < 0) {
          out.push([p0.clone(), p3.clone(), p2.clone()]);
          out.push([p0.clone(), p2.clone(), p1.clone()]);
        } else {
          out.push([p0.clone(), p1.clone(), p2.clone()]);
          out.push([p0.clone(), p2.clone(), p3.clone()]);
        }
      }

      // Builds a wedge (ramp) primitive: a rectangular base that tapers from full
      // height along the back edge down to a thin edge along the front, centred on
      // the origin like the other primitives.
      function makeWedgeGeometry(width, depth, height) {
        const w = width/2, d = depth/2, h = height/2;
        const P0 = new THREE.Vector3(-w, -h, -d), P1 = new THREE.Vector3( w, -h, -d);
        const P2 = new THREE.Vector3( w, -h,  d), P3 = new THREE.Vector3(-w, -h,  d);
        const P4 = new THREE.Vector3(-w,  h, -d), P5 = new THREE.Vector3( w,  h, -d);
        const out = [];
        pushQuadOutward(out, P0, P1, P2, P3, new THREE.Vector3(0,-1,0));   // bottom
        pushQuadOutward(out, P0, P4, P5, P1, new THREE.Vector3(0,0,-1));   // back (tall) face
        pushQuadOutward(out, P4, P3, P2, P5, new THREE.Vector3(0,1,1));    // sloped ramp face
        // side triangles
        const nL = new THREE.Vector3().crossVectors(P3.clone().sub(P0), P4.clone().sub(P0));
        out.push(nL.dot(new THREE.Vector3(-1,0,0)) >= 0 ? [P0.clone(),P3.clone(),P4.clone()] : [P0.clone(),P4.clone(),P3.clone()]);
        const nR = new THREE.Vector3().crossVectors(P5.clone().sub(P1), P2.clone().sub(P1));
        out.push(nR.dot(new THREE.Vector3(1,0,0)) >= 0 ? [P1.clone(),P5.clone(),P2.clone()] : [P1.clone(),P2.clone(),P5.clone()]);

        const arr = new Float32Array(out.length * 9);
        out.forEach((t,i) => { for (let j=0;j<3;j++){ arr[i*9+j*3]=t[j].x; arr[i*9+j*3+1]=t[j].y; arr[i*9+j*3+2]=t[j].z; } });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        g.computeVertexNormals();
        return g;
      }

      // Subdivides a (non-indexed) geometry by splitting any triangle whose longest
      // edge exceeds maxEdge into 4 via midpoints, repeated up to maxPasses times.
      // Extruded profiles come out with a few huge flat triangles; the sculpt brush
      // moves vertices, so without this it has nothing to grab on flat faces.
      function tessellateGeometry(geometry, maxEdge = 4, maxPasses = 6) {
        let pos = (geometry.index ? geometry.toNonIndexed() : geometry).attributes.position;
        let verts = [];
        for (let i = 0; i < pos.count; i++) verts.push(new THREE.Vector3().fromBufferAttribute(pos, i));

        for (let pass = 0; pass < maxPasses; pass++) {
          let out = [];
          let didSplit = false;
          for (let i = 0; i < verts.length; i += 3) {
            const a = verts[i], b = verts[i+1], c = verts[i+2];
            const ab = a.distanceTo(b), bc = b.distanceTo(c), ca = c.distanceTo(a);
            const longest = Math.max(ab, bc, ca);
            if (longest <= maxEdge) { out.push(a, b, c); continue; }
            didSplit = true;
            // split the longest edge at its midpoint -> two triangles
            if (ab >= bc && ab >= ca) {
              const m = a.clone().add(b).multiplyScalar(0.5);
              out.push(a, m, c,  m, b, c);
            } else if (bc >= ab && bc >= ca) {
              const m = b.clone().add(c).multiplyScalar(0.5);
              out.push(a, b, m,  a, m, c);
            } else {
              const m = c.clone().add(a).multiplyScalar(0.5);
              out.push(a, b, m,  m, b, c);
            }
          }
          verts = out;
          if (!didSplit) break;
        }

        const arr = new Float32Array(verts.length * 3);
        verts.forEach((v, i) => { arr[i*3] = v.x; arr[i*3+1] = v.y; arr[i*3+2] = v.z; });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        g.computeVertexNormals();
        return g;
      }

