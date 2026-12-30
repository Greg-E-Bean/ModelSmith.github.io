      // ══ Moulds ══════════════════════════════════════════════════════════════
      // Three ways to turn a model into something you can cast copies from. All work
      // in the app's Z-up world (Z is height, the build plate is the XY plane). The
      // builders these replace assumed Y was up, so their "pour funnel on top" came
      // out of the model's side and the casting box's "floor" was a side wall.
      //
      //  • Print-and-pour mould (buildPourMould): a printed block with the model's
      //    shape left as a hollow. _mPlan turns the model so it lifts straight out:
      //    a base plus a flat lid if it has a suitable flat side, otherwise two
      //    halves meeting at the widest part. The top piece has the funnel and vents.
      //
      //  • Silicone mould, open (buildSiliconeTray) for parts with a flat side, or
      //    closed (buildSiliconeBox): an open-top box, plus a lid that
      //    holds the model suspended inside the box by its pour funnel, leaving an
      //    even gap all round — underneath too — to fill with silicone through the
      //    lid's pour hole. Once cured, lift the lid away (the funnel leaves a pour
      //    channel in the rubber), take the block out, cut it open to free the model,
      //    and cast copies in the rubber.
      //
      //  • Open tray mould (buildTrayMould): one block with the model's shape sunk
      //    into its top, flat side open, repeated in a grid if you like. For
      //    flat-backed things — soap, chocolate, candles, badges, tiles.
      //
      // All lay their parts out ready to print: on the plate, in the orientation
      // that needs no supports for the mould itself.

      // A solid box spanning the given world-space bounds.
      const _mBox = (minX, minY, minZ, maxX, maxY, maxZ) => {
        const m = new THREE.Mesh(new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ), new THREE.MeshStandardMaterial());
        m.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
        m.updateMatrixWorld(true);
        return m;
      };
      // A vertical (Z) cone or cylinder from z0 at radius r0 up to z1 at radius r1.
      const _mCone = (x, y, z0, z1, r0, r1, seg) => {
        const g = new THREE.CylinderGeometry(r1, r0, Math.max(0.1, z1 - z0), seg || 32);
        g.rotateX(Math.PI / 2);                         // its axis was Y; make it Z (top stays on top)
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
        m.position.set(x, y, (z0 + z1) / 2);
        m.updateMatrixWorld(true);
        return m;
      };
      // An alignment peg: wide end on the parting plane at p, tapering along +axis
      // into the other half. Truncated rather than pointed — a true apex is a
      // degenerate vertex that collapses the BSP solver (and prints as a needle).
      const _mPeg = (axis, p, r, len) => {
        const g = new THREE.CylinderGeometry(r * 0.55, r, len, 20);
        if (axis === 'x') g.rotateZ(-Math.PI / 2);      // +Y -> +X
        else if (axis === 'z') g.rotateX(Math.PI / 2);  // +Y -> +Z
        g.translate(axis === 'x' ? len / 2 : 0, axis === 'y' ? len / 2 : 0, axis === 'z' ? len / 2 : 0);
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial());
        m.position.copy(p);
        m.updateMatrixWorld(true);
        return m;
      };
      const _mWorldGeo = (mesh) => {
        mesh.updateMatrixWorld(true);
        const g = mesh.geometry.clone();
        g.applyMatrix4(mesh.matrixWorld);
        g.computeBoundingBox();
        return g;
      };
      // ── Working out how a part comes out of its mould ─────────────────────
      // A copy of the mesh turned by q, for building in "mould space": Z is the
      // direction the two parts pull apart, and up when casting.
      function _mTurned(mesh, q) {
        mesh.updateMatrixWorld(true);
        const m = new THREE.Mesh(mesh.geometry, mesh.material);
        m.matrixAutoUpdate = false;
        m.matrix.makeRotationFromQuaternion(q).multiply(mesh.matrixWorld);
        m.updateMatrixWorld(true);
        return m;
      }
      // Directions worth trying: the three axes, then square to the biggest flat faces.
      function _mDirections(P) {
        const bins = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let i = 0; i < P.length; i += 9) {
          a.set(P[i], P[i + 1], P[i + 2]); b.set(P[i + 3], P[i + 4], P[i + 5]).sub(a); c.set(P[i + 6], P[i + 7], P[i + 8]).sub(a);
          b.cross(c); const L = b.length(); if (L < 1e-9) continue;
          const k = [b.x, b.y, b.z].map(v => Math.round(v / L * 100)).join();
          const e = bins.get(k); if (e) e.add(b); else bins.set(k, b.clone());
        }
        const dirs = [new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)];
        [...bins.values()].sort((p, q) => q.lengthSq() - p.lengthSq()).slice(0, 8).forEach(n => { n.normalize(); if (!dirs.some(d => Math.abs(d.dot(n)) > 0.9995)) dirs.push(n); });
        return dirs;
      }
      // Try every seam height along d. "Undercut" is surface that would hook the
      // casting: facing up below the seam, or down above it.
      function _mTryDirection(P, d) {
        const T = [], step = 9 * Math.max(1, Math.floor(P.length / 9 / 40000));
        let lo = Infinity, hi = -Infinity, all = 0, sides = 0, plan = 0;
        for (let i = 0; i < P.length; i += 9) for (let k = 0; k < 9; k += 3) { const z = P[i + k] * d.x + P[i + k + 1] * d.y + P[i + k + 2] * d.z; if (z < lo) lo = z; if (z > hi) hi = z; }
        for (let i = 0; i < P.length; i += step) {
          const ux = P[i + 3] - P[i], uy = P[i + 4] - P[i + 1], uz = P[i + 5] - P[i + 2], vx = P[i + 6] - P[i], vy = P[i + 7] - P[i + 1], vz = P[i + 8] - P[i + 2];
          const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, area = Math.hypot(nx, ny, nz) / 2; if (area < 1e-9) continue;
          const s = (nx * d.x + ny * d.y + nz * d.z) / 2;
          all += area; if (Math.abs(s) < area * 0.02) { sides += area; continue; }
          const z = [0, 3, 6].map(k => P[i + k] * d.x + P[i + k + 1] * d.y + P[i + k + 2] * d.z);
          T.push([Math.min(...z), Math.max(...z), s]); plan += Math.abs(s);
        }
        const H = hi - lo, eps = Math.max(1e-3, H * 0.002), levels = [];
        for (let i = 0; i <= 40; i++) levels.push(lo + H * i / 40);
        const flats = new Map(); T.forEach(t => { if (t[1] - t[0] < eps) { const k = Math.round(t[0] / eps); flats.set(k, (flats.get(k) || 0) + Math.abs(t[2])); } });
        [...flats].sort((p, q) => q[1] - p[1]).slice(0, 10).forEach(([k]) => levels.push(Math.min(hi, Math.max(lo, k * eps))));
        const openAt = (z, sign) => T.reduce((n, t) => n + (t[2] * sign > 0 && Math.abs(t[0] - z) < eps && Math.abs(t[1] - z) < eps ? Math.abs(t[2]) : 0), 0);
        const open = { lo: openAt(lo, -1), hi: openAt(hi, 1) };
        const out = levels.sort((p, q) => p - q).map(h => {
          let u = 0;
          for (const [z0, z1, s] of T) {
            const span = Math.max(z1 - z0, 1e-9);
            u += s > 0 ? s * Math.min(1, Math.max(0, (h - eps - z0) / span)) : -s * Math.min(1, Math.max(0, (z1 - h - eps) / span));
          }
          u /= plan || 1;
          const end = h - lo < eps ? 'lo' : hi - h < eps ? 'hi' : null;
          return { h, under: u < 0.004 ? 0 : u, end: end && open[end] > plan * 0.03 ? end : null, open: end ? open[end] : 0 };
        });
        return { lo, hi, H, plan, sides: sides / (all || 1), levels: out };
      }
      // Pick the direction and seam. want: 'any', or 'open' for one flat open side.
      // axis: 'auto' or 'x' | 'y' | 'z'. Returns null if nothing suits.
      function _mPlan(mesh, axis, want) {
        const P = window.CSGEngine.fromMesh(mesh).soup().P;
        const dirs = { x: [new THREE.Vector3(1, 0, 0)], y: [new THREE.Vector3(0, 1, 0)], z: [new THREE.Vector3(0, 0, 1)] }[axis] || _mDirections(P);
        let best = null;
        dirs.forEach((d, di) => {
          const t = _mTryDirection(P, d);
          if (!(t.H > 1e-6)) return;
          let run = [];
          const offer = (l, cost) => { if (!best || cost < best.cost - 1e-6) best = { cost, d: d.clone(), h: l.h, end: l.end, under: l.under, sides: t.sides, lo: t.lo, hi: t.hi }; };
          t.levels.forEach((l, i) => {
            if (want === 'open' && !l.end) return;
            const deep = (l.end ? t.H : Math.max(l.h - t.lo, t.hi - l.h)) / Math.sqrt(Math.max(1e-6, l.end ? l.open : t.plan / 2));
            const cost = l.under * 100 + (l.end ? 0 : 1.5) + deep * 0.5 + Math.max(0, deep - 1.5) * 1.5 + (di ? 0.3 : 0) + (l.end === 'hi' ? 0.02 : 0);
            // a run of equally good seams: use the middle one
            if (!l.end) {
              if (run.length && Math.abs(run[0].l.under - l.under) < 1e-6) run.push({ l, cost }); else run = [{ l, cost }];
              const mid = run[run.length >> 1]; offer(mid.l, mid.cost);
              if (best.d.equals(d) && !best.end && Math.abs(best.under - l.under) < 1e-6) { best.h = mid.l.h; }
            } else offer(l, cost);
          });
        });
        if (!best) return null;
        const up = best.d.clone();
        // The open side goes on top, where the lid and the pour hole are.
        if (best.end === 'lo') { up.negate(); best.h = -best.h; }
        else if (!best.end && (up.z < -1e-6)) { up.negate(); best.h = -best.h; }
        const Z = new THREE.Vector3(0, 0, 1);
        best.q = up.z < -0.999999 ? new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI) : new THREE.Quaternion().setFromUnitVectors(up, Z);
        best.flat = !!best.end;
        return best;
      }

      // ── Where to pour, and where air gets trapped ─────────────────────────
      // A height map of the model seen from above, on a fine grid.
      function _mHeights(P, bb) {
        const s = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y) / 90, nx = Math.ceil((bb.max.x - bb.min.x) / s) + 2, ny = Math.ceil((bb.max.y - bb.min.y) / s) + 2;
        const x0 = bb.min.x - s, y0 = bb.min.y - s, H = new Float32Array(nx * ny).fill(-Infinity);
        for (let i = 0; i < P.length; i += 9) {
          const ax = P[i], ay = P[i + 1], az = P[i + 2], bx = P[i + 3], by = P[i + 4], bz = P[i + 5], cx = P[i + 6], cy = P[i + 7], cz = P[i + 8];
          const D = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); if (Math.abs(D) < 1e-10) continue;
          const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - x0) / s - 0.5)), i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, bx, cx) - x0) / s));
          const j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - y0) / s - 0.5)), j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, by, cy) - y0) / s));
          for (let j = j0; j <= j1; j++) for (let k = i0; k <= i1; k++) {
            const x = x0 + (k + 0.5) * s, y = y0 + (j + 0.5) * s;
            const v = ((x - ax) * (cy - ay) - (y - ay) * (cx - ax)) / D, w = ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / D;
            if (v < -1e-6 || w < -1e-6 || v + w > 1 + 1e-6) continue;
            const z = az + v * (bz - az) + w * (cz - az), o = j * nx + k; if (z > H[o]) H[o] = z;
          }
        }
        return { s, nx, ny, H, x: (o) => x0 + (o % nx + 0.5) * s, y: (o) => y0 + (Math.floor(o / nx) + 0.5) * s };
      }
      // For each cell at or above `level`: how far to the nearest one that isn't.
      function _mRoom(m, level) {
        const { nx, ny, H, s } = m, D = new Float32Array(nx * ny);
        for (let i = 0; i < D.length; i++) D[i] = H[i] >= level ? 1e6 : 0;
        const see = (i, j, w) => { if (D[j] + w < D[i]) D[i] = D[j] + w; }, q = Math.SQRT2;
        for (let j = 1; j < ny - 1; j++) for (let k = 1; k < nx - 1; k++) { const i = j * nx + k; see(i, i - 1, 1); see(i, i - nx, 1); see(i, i - nx - 1, q); see(i, i - nx + 1, q); }
        for (let j = ny - 2; j > 0; j--) for (let k = nx - 2; k > 0; k--) { const i = j * nx + k; see(i, i + 1, 1); see(i, i + nx, 1); see(i, i + nx + 1, q); see(i, i + nx - 1, q); }
        for (let i = 0; i < D.length; i++) D[i] = Math.max(0, (D[i] - 0.7) * s);
        return D;
      }
      // The funnel goes as high as it can while its whole foot still lands on the
      // model, as near the middle as possible. Returns { x, y, z (foot), r }.
      function _mPourSpot(m, bb, want, least) {
        const H = bb.max.z - bb.min.z, need = Math.min(want, 2), tol = Math.max(0.1, H * 0.01), cx = (bb.min.x + bb.max.x) / 2, cy = (bb.min.y + bb.max.y) / 2;
        let best = null;
        for (const drop of [tol, 0.5, 1, 1.5, 2.5, 4, 6, 8, 11, 15, 20, 26, 35]) {
          if (drop > tol && drop > H * 0.5) break;
          const D = _mRoom(m, bb.max.z - drop); let o = -1, sc = -Infinity;
          for (let i = 0; i < D.length; i++) if (D[i] > 0) { const v = Math.min(D[i], want * 1.2) - 0.01 * Math.hypot(m.x(i) - cx, m.y(i) - cy); if (v > sc) { sc = v; o = i; } }
          if (o >= 0 && (!best || D[o] > best.room)) best = { x: m.x(o), y: m.y(o), room: D[o], drop };
          if (best && best.room >= need) break;
        }
        if (!best) best = { x: cx, y: cy, room: want, drop: H * 0.3 };
        return { x: best.x, y: best.y, z: bb.max.z - best.drop - Math.min(0.8, H * 0.25), r: Math.max(least, Math.min(want, best.room * 0.9)) };
      }
      // Air gathers at every high spot the funnel doesn't reach. One vent for each.
      function _mVentSpots(m, bb, pour, clear, r) {
        const { nx, ny, H } = m, tol = Math.max(0.12, (bb.max.z - bb.min.z) * 0.01), rise = Math.max(0.5, (bb.max.z - bb.min.z) * 0.03);
        const order = []; for (let i = 0; i < H.length; i++) if (H[i] > -Infinity) order.push(i);
        order.sort((a, b) => H[b] - H[a]);
        const root = new Int32Array(H.length).fill(-1), find = (i) => { while (root[i] !== i) i = root[i] = root[root[i]]; return i; }, peaks = [];
        order.forEach(i => {
          root[i] = i; const k = i % nx, j = (i - k) / nx;
          for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
            const x = k + a, y = j + b; if ((!a && !b) || x < 0 || y < 0 || x >= nx || y >= ny) continue;
            const n = y * nx + x; if (root[n] < 0) continue;
            const p = find(n), q = find(i); if (p === q) continue;
            const hiP = H[p] >= H[q] ? p : q, loP = hiP === p ? q : p;
            if (H[loP] - H[i] > rise) peaks.push(loP);
            root[loP] = hiP;
          }
        });
        order.forEach(i => { if (find(i) === i) peaks.push(i); });
        const out = [];
        peaks.sort((a, b) => H[b] - H[a]).forEach(p => {
          if (out.length >= 4) return;
          const D = _mRoom(m, H[p] - tol), seen = new Set([p]), st = [p]; let best = null, sc = -Infinity;
          while (st.length) {
            const i = st.pop(), x = m.x(i), y = m.y(i), far = Math.hypot(x - pour.x, y - pour.y);
            if (far >= clear && out.every(v => Math.hypot(v.x - x, v.y - y) > r * 4)) { const v = Math.min(D[i], r + 0.4) * 50 + far; if (v > sc) { sc = v; best = { x, y, z: H[i] }; } }
            [i - 1, i + 1, i - nx, i + nx].forEach(n => { if (n >= 0 && n < H.length && !seen.has(n) && H[n] >= H[p] - tol) { seen.add(n); st.push(n); } });
          }
          if (best) out.push(best);
        });
        return out;
      }

      // Try a CSG step; keep the result only if it didn't collapse.
      const _mTry = (base, fn) => {
        try { const r = fn(base); return (r && r.triangleCount > 12) ? r : base; } catch (e) { return base; }
      };

      // The BSP boolean engine is numerically fragile: whether it survives depends
      // on exact coplanar coincidences between the block, the cavity and the funnel.
      // Nudging dimensions by a fraction of a millimetre breaks the coincidence
      // without meaningfully changing the mould, so a retry almost always succeeds.
      function _mRetry(build) {
        const jitters = [0, 0.37, -0.29, 0.63, -0.51, 0.91];
        let lastErr = null;
        for (const j of jitters) {
          try { return build(j); } catch (err) { lastErr = err; }
        }
        throw lastErr || new Error('the mould could not be built.');
      }

      // ── Print-and-pour mould ──────────────────────────────────────────────
      // Built in mould space (see _mPlan). If one side of the part is flat, the
      // whole hollow goes in the base and the other piece is a plain flat lid;
      // otherwise the seam goes round the widest part of the model.
      // o: { wall, sprue, vent, pegR, pegLenMul, pegClear }
      function buildPourMould(src, plan, o) {
        const CSG = window.CSGEngine, mesh = _mTurned(src, plan.q), model = CSG.fromMesh(mesh);
        const P = model.soup().P, bb = new THREE.Box3().setFromArray(P), size = bb.getSize(new THREE.Vector3()), w = o.wall;
        if (!(size.x > 0 && size.y > 0 && size.z > 0)) throw new Error('that object has no volume to cast.');
        const seam = plan.flat ? bb.max.z : plan.h, topZ = bb.max.z + w;
        const X0 = bb.min.x - w, X1 = bb.max.x + w, Y0 = bb.min.y - w, Y1 = bb.max.y + w, Z0 = bb.min.z - w;

        // Pour funnel, straight up through the top piece and widening all the way, so
        // the set funnel always pulls out with the lid.
        const map = _mHeights(P, bb), pour = _mPourSpot(map, bb, Math.max(0.8, Math.min(o.sprue, Math.min(size.x, size.y) * 0.22)), 0.8);
        const room = Math.min(X1 - pour.x, pour.x - X0, Y1 - pour.y, pour.y - Y0) - 2;
        const rTop = Math.max(pour.r * 1.15, Math.min(pour.r * 1.5, room));
        const ways = [CSG.fromMesh(_mCone(pour.x, pour.y, pour.z, topZ + 1, pour.r, rTop, 48))];
        let vents = 0;
        if (o.vent) {
          const vr = Math.max(0.8, Math.min(1.25, pour.r * 0.35));
          _mVentSpots(map, bb, pour, rTop + vr + 0.9, vr).forEach(v => {
            ways.push(CSG.fromMesh(_mCone(v.x, v.y, v.z - Math.min(0.8, size.z * 0.2), topZ + 1, vr, vr * 1.25, 20))); vents++;
          });
        }
        const channels = CSG.combine(ways);

        // With a flat lid the base stops a hair short, so the hollow always breaks through.
        let base = CSG.fromMesh(_mBox(X0, Y0, Z0, X1, Y1, plan.flat ? seam - 0.02 : seam));
        let top = CSG.fromMesh(_mBox(X0, Y0, seam, X1, Y1, topZ));

        // Pegs in the corners of the wall, clear of the hollow. One is set in from its
        // corner so the pieces only go together the right way round.
        const pegR = Math.min(o.pegR, w / 2 / 1.3); let pegs = 0, pegNote = '';
        const pegLen = Math.min(pegR * o.pegLenMul, topZ - seam - 1.5);
        if (pegR < 0.8 || pegLen < 1) pegNote = 'the wall is too thin for them: raise Wall thickness';
        else [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([sx, sy], i) => {
          const shift = i === 3 ? Math.min(pegR * 3, size.x * 0.3) : 0;
          const at = new THREE.Vector3(sx < 0 ? bb.min.x - w / 2 : bb.max.x + w / 2 - shift, sy < 0 ? bb.min.y - w / 2 : bb.max.y + w / 2, seam - 0.5);
          try {
            const grown = base.union(CSG.fromMesh(_mPeg('z', at, pegR, pegLen + 0.5))), cut = top.subtract(CSG.fromMesh(_mPeg('z', at, pegR + o.pegClear, pegLen + 0.5 + Math.max(0.3, o.pegClear))));
            if (grown.triangleCount > 6 && cut.triangleCount > 6) { base = grown; top = cut; pegs++; }     // a peg and its socket, or neither
          } catch (e) { pegNote = 'they could not be added'; }
        });
        // Two slots in the seam for a screwdriver, to get the pieces apart again.
        const sd = Math.min(4, w * 0.45), sw = Math.min(12, size.y * 0.5), sh = Math.min(2, (seam - Z0) * 0.3), my = (Y0 + Y1) / 2;
        [[X0 - 1, X0 + sd], [X1 - sd, X1 + 1]].forEach(([a, b]) => { base = _mTry(base, c => c.subtract(CSG.fromMesh(_mBox(a, my - sw / 2, seam - sh, b, my + sw / 2, seam + 1)))); });

        const solidBase = base.volume(), solidTop = top.volume();
        base = base.subtract(model);
        if (!plan.flat) { base = _mTry(base, c => c.subtract(channels)); top = top.subtract(model); }
        top = top.subtract(channels);
        if (base.triangleCount < 24 || top.triangleCount < 24 || base.volume() > solidBase * 0.999 || top.volume() > solidTop * 0.9999 || base.volume() < solidBase * 0.05 || top.volume() < solidTop * 0.05)
          throw new Error('the hollow did not form. Try a slightly different wall thickness.');
        return { base, top, flat: plan.flat, pegs, pegNote, vents, castVolume: model.volume() };
      }

      // ── Silicone mould, open style ────────────────────────────────────────
      // For parts with a flat side: the part stands on the floor of an open box, all
      // one print with no supports. Pour silicone over it, then peel the block out.
      function buildSiliconeTray(src, plan, o) {
        const CSG = window.CSGEngine, flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
        const model = CSG.fromMesh(_mTurned(src, flip.multiply(plan.q))), bb = new THREE.Box3().setFromArray(model.soup().P), g = o.gap, t = o.wall;
        const box = CSG.fromMesh(_mBox(bb.min.x - g - t, bb.min.y - g - t, bb.min.z - o.floor, bb.max.x + g + t, bb.max.y + g + t, bb.max.z + g))
          .subtract(CSG.fromMesh(_mBox(bb.min.x - g, bb.min.y - g, bb.min.z + 0.03, bb.max.x + g, bb.max.y + g, bb.max.z + g + 5)));
        const out = box.union(model);
        if (box.triangleCount < 24 || out.volume() < box.volume() + model.volume() * 0.5) throw new Error('the box did not form. Try a slightly different wall thickness.');
        const inside = (bb.max.x - bb.min.x + 2 * g) * (bb.max.y - bb.min.y + 2 * g) * (bb.max.z - bb.min.z + g);
        return { box: out, silicone: inside - model.volume(), castVolume: model.volume() };
      }

      // ── Silicone mould box ────────────────────────────────────────────────
      // o: { gap, wall, floor, lid, sprue, clear }
      function buildSiliconeBox(mesh, o) {
        const CSG = window.CSGEngine;
        const geo = _mWorldGeo(mesh);
        const bb = geo.boundingBox;
        const size = bb.getSize(new THREE.Vector3());
        if (!(size.x > 0 && size.y > 0 && size.z > 0)) throw new Error('that object has no volume to cast.');

        // Inside of the box = the block of silicone: the model plus the gap on
        // every side, including underneath (the model hangs, it doesn't stand).
        const g = o.gap, t = o.wall;
        const I = { x0: bb.min.x - g, y0: bb.min.y - g, z0: bb.min.z - g, x1: bb.max.x + g, y1: bb.max.y + g, z1: bb.max.z + g };

        // Box: floor and walls, open top.
        let box = CSG.fromMesh(_mBox(I.x0 - t, I.y0 - t, I.z0 - o.floor, I.x1 + t, I.y1 + t, I.z1))
          .subtract(CSG.fromMesh(_mBox(I.x0, I.y0, I.z0, I.x1, I.y1, I.z1 + 5)));

        // Lid: a plate resting on the walls, with a locating rim underneath that
        // drops just inside the walls so the lid — and the model hanging from it —
        // always sits centred.
        const c = o.clear;
        const rimW = Math.max(1, Math.min(2, g - c - 1)), rimD = Math.min(3, g * 0.5);
        let lid = CSG.fromMesh(_mBox(I.x0 - t, I.y0 - t, I.z1, I.x1 + t, I.y1 + t, I.z1 + o.lid));
        const rim = CSG.fromMesh(_mBox(I.x0 + c, I.y0 + c, I.z1 - rimD, I.x1 - c, I.y1 - c, I.z1 + 0.5))
          .subtract(CSG.fromMesh(_mBox(I.x0 + c + rimW, I.y0 + c + rimW, I.z1 - rimD - 1, I.x1 - c - rimW, I.y1 - c - rimW, I.z1 + 1)));
        lid = _mTry(lid, l => l.union(rim));

        // Pour funnel: from the model's top point up into the lid. This is what holds
        // the model up, and once the silicone cures it leaves the channel you pour
        // the final casting through.
        const spot = _mPourSpot(_mHeights(CSG.fromMesh(mesh).soup().P, bb), bb, Math.max(1.2, Math.min(o.sprue, Math.min(size.x, size.y) * 0.3)), 1.2);
        const top = spot, rBot = spot.r;
        const roomTop = Math.min(I.x1 - top.x, top.x - I.x0, I.y1 - top.y, top.y - I.y0) - c - rimW - 1;
        const rTop = Math.max(rBot, Math.min(rBot * 1.7, roomTop));

        // Pour and vent holes through the lid, in the corners furthest from the
        // funnel so silicone runs down the gap beside the model rather than onto it.
        const inset = c + rimW + 1;
        const rPour = Math.max(3, Math.min(8, Math.min(I.x1 - I.x0, I.y1 - I.y0) * 0.12));
        const rVent = Math.max(1.5, rPour * 0.4);
        const corners = [[I.x0, I.y0, 1, 1], [I.x1, I.y0, -1, 1], [I.x0, I.y1, 1, -1], [I.x1, I.y1, -1, -1]]
          .sort((a, b) => Math.hypot(b[0] - top.x, b[1] - top.y) - Math.hypot(a[0] - top.x, a[1] - top.y));
        const hole = (cn, r) => {
          const hx = cn[0] + cn[2] * (inset + r), hy = cn[1] + cn[3] * (inset + r);
          if (Math.hypot(hx - top.x, hy - top.y) < rTop + r + 1) return null;   // would cut into the funnel
          return _mCone(hx, hy, I.z1 - rimD - 1, I.z1 + o.lid + 1, r, r, 24);
        };
        const pourHole = hole(corners[0], rPour), ventHole = hole(corners[1], rVent);
        if (pourHole) lid = _mTry(lid, l => l.subtract(CSG.fromMesh(pourHole)));
        if (ventHole) lid = _mTry(lid, l => l.subtract(CSG.fromMesh(ventHole)));

        const funnel = _mCone(top.x, top.y, top.z, I.z1 + Math.min(1, o.lid * 0.5), rBot, rTop);
        let assembly = _mTry(lid, l => l.union(CSG.fromMesh(funnel)));
        const withFunnel = assembly !== lid;
        const withModel = _mTry(assembly, a => a.union(CSG.fromMesh(mesh)));
        if (!withFunnel || withModel === assembly) {
          throw new Error('the model could not be joined to its pour funnel — try a slightly different funnel size.');
        }
        assembly = withModel;
        if (box.triangleCount < 24) throw new Error('the box did not form — try a slightly different wall thickness.');
        geo.dispose();
        return { box, lid: assembly, holes: !!pourHole };
      }

      // ── Open tray mould ───────────────────────────────────────────────────
      // o: { wall, floor, cols, rows }
      // Built upside down: the model's flat underside becomes the opening, and the
      // finished block is turned over when it's laid out on the plate.
      function buildTrayMould(mesh, o) {
        const CSG = window.CSGEngine;
        const geo = _mWorldGeo(mesh), bb = geo.boundingBox;
        const size = bb.getSize(new THREE.Vector3());
        if (!(size.x > 0 && size.y > 0 && size.z > 0)) throw new Error('that object has no volume to cast.');

        // How much of the underside is flat on the plate (that's the opening), and
        // how much other surface faces down (undercuts, which grip the casting).
        const p = geo.attributes.position, idx = geo.index, n = idx ? idx.count : p.count;
        const at = (i, v) => v.fromBufferAttribute(p, idx ? idx.getX(i) : i);
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        const flatTol = Math.max(0.05, size.z * 0.005);
        let open = 0, under = 0;
        for (let i = 0; i < n; i += 3) {
          at(i, a); at(i + 1, b); at(i + 2, c);
          const down = -((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;   // plan area, if it faces down
          if (down <= 0) continue;
          if (Math.max(a.z, b.z, c.z) < bb.min.z + flatTol) open += down; else under += down;
        }
        geo.dispose();
        if (open < size.x * size.y * 0.05) {
          throw new Error('a tray mould needs a flat underside to pour through. Turn the flat side down with Modify → Lay flat on face, or slice the model in half first.');
        }

        const stepX = size.x + o.wall, stepY = size.y + o.wall;
        const copies = [];
        for (let i = 0; i < o.cols; i++) for (let j = 0; j < o.rows; j++) {
          const m = new THREE.Mesh(mesh.geometry, mesh.material);
          m.applyMatrix4(new THREE.Matrix4().makeTranslation(i * stepX, j * stepY, 0).multiply(mesh.matrixWorld));
          copies.push(CSG.fromMesh(m));
        }
        // The block starts a hair above the model's underside so the cut always breaks through.
        const block = CSG.fromMesh(_mBox(bb.min.x - o.wall, bb.min.y - o.wall, bb.min.z + 0.02,
          bb.max.x + o.wall + (o.cols - 1) * stepX, bb.max.y + o.wall + (o.rows - 1) * stepY, bb.max.z + o.floor));
        const tray = block.subtract(CSG.combine(copies));
        const full = block.volume(), left = tray.volume();
        if (tray.triangleCount < 24 || left < full * 0.02 || left > full * 0.999) throw new Error('the hollow did not form — try a slightly different wall thickness.');
        return { tray, undercut: under / (open + under) };
      }

      // Lay parts out ready to print: rotate each so `up` (its outward face normal,
      // in world space) points +Z, then stand them on the plate in a row along X,
      // centred where the original model was.
      function _mLayout(parts, anchor) {
        const Z = new THREE.Vector3(0, 0, 1);
        parts.forEach(({ mesh, up }) => {
          mesh.quaternion.premultiply(new THREE.Quaternion().setFromUnitVectors(up.clone().normalize(), Z));
          mesh.updateMatrixWorld(true);
        });
        const boxes = parts.map(({ mesh }) => new THREE.Box3().setFromObject(mesh));
        const gapX = 10;
        const total = boxes.reduce((s, b) => s + (b.max.x - b.min.x), 0) + gapX * (parts.length - 1);
        let x = anchor.x - total / 2;
        parts.forEach(({ mesh }, i) => {
          const b = boxes[i];
          mesh.position.x += x - b.min.x;
          mesh.position.y += anchor.y - (b.min.y + b.max.y) / 2;
          mesh.position.z += -b.min.z;
          mesh.updateMatrixWorld(true);
          x += (b.max.x - b.min.x) + gapX;
        });
      }

      // Build the selected kind of mould from the selected solid and drop its parts
      // into the scene, print-ready.
      function generateMold() {
        if (selected.length !== 1) return banner('⚠️ Select exactly one solid to make a mould of.');
        const src = selected[0];
        if (src.userData.isSketch) return banner('⚠️ Moulds need a solid — extrude the sketch first.');
        const meshes = collectSolidMeshes(src);
        if (!meshes.length) return banner('⚠️ That selection has no solid geometry.');
        if (meshes.length > 1) return banner('⚠️ Combine the group into one solid first (Modify → Merge).');
        const mesh = meshes[0];
        const tris = mesh.geometry.index ? mesh.geometry.index.count / 3 : mesh.geometry.attributes.position.count / 3;
        if (tris > 16000 && !window.CSGEngine.fromMesh(mesh).isFastReady) banner('Working — that is a dense mesh, so this may take a moment…');

        // NOTE: document.getElementById directly — the `$` shorthand lives in the
        // Paint module, not this one.
        const el = (id) => document.getElementById(id);
        const num = (id, d) => { const e = el(id); const v = e ? parseFloat(e.value) : NaN; return isFinite(v) ? v : d; };
        if (el('mold-steps-box')) el('mold-steps-box').style.display = 'none';
        const kind = window.currentMoldKind ? window.currentMoldKind() : 'block';
        const sprue = num('mold-sprue', 6);

        let res, plan = null, style = 'closed', turned = mesh;
        const FLIP = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.PI);
        try {
          if (kind === 'tray') {
            // Turn the part so its best flat side is the opening.
            plan = _mPlan(mesh, 'auto', 'open');
            if (plan) turned = _mTurned(mesh, FLIP.clone().multiply(plan.q));
            res = _mRetry(j => buildTrayMould(turned, {
              wall: num('tray-wall', 4) + j * 0.3, floor: num('tray-floor', 3) + Math.abs(j) * 0.3,
              cols: Math.round(num('tray-cols', 1)), rows: Math.round(num('tray-rows', 1))
            }));
          } else if (kind === 'cast') {
            const gap = num('cast-gap', 10);
            const pick = (el('cast-style') && el('cast-style').value) || 'auto';
            plan = pick === 'closed' ? null : _mPlan(mesh, 'auto', 'open');
            // Silicone stretches, so it copes with some undercut.
            if (plan && (pick === 'open' || plan.under < 0.12)) style = 'open';
            if (pick === 'open' && !plan) throw new Error('an open box needs a part with a flat side to stand on. Choose the closed box.');
            res = _mRetry(j => style === 'open'
              ? buildSiliconeTray(mesh, plan, { gap: gap + j * 0.4, wall: num('cast-wall', 3), floor: num('cast-base', 3) })
              : buildSiliconeBox(mesh, {
                gap: gap + j * 0.4, wall: num('cast-wall', 3), floor: num('cast-base', 3), lid: num('cast-lid', 3),
                sprue: Math.max(1.2, sprue + j * 0.3), clear: num('cast-clear', 0.4)
              }));
          } else {
            const wall = num('mold-wall', 8);
            plan = _mPlan(mesh, (el('mold-axis') && el('mold-axis').value) || 'auto', 'any');
            if (!plan) throw new Error('that object has no volume to cast.');
            res = _mRetry(j => buildPourMould(mesh, plan, {
              wall: wall + j * 0.5, sprue: Math.max(0.8, sprue + j * 0.4),
              vent: el('mold-vent') ? el('mold-vent').checked : true,
              pegR: num('mold-peg', 3), pegLenMul: num('mold-peglen', 2), pegClear: num('mold-clear', 0.15)
            }));
          }
        } catch (err) {
          console.error('Mould build failed:', err);
          return banner('⚠️ Couldn\'t build that ' + ({ cast: 'silicone mould box', tray: 'tray mould' }[kind] || 'mould') + ': ' + (err.message || err));
        }

        const baseName = src.userData.name || src.name || 'Object';
        const mk = (csg, label) => {
          const m = csgToRecenteredMesh(csg, mesh.material);
          m.userData.name = baseName + ' ' + label;
          m.userData.isMoldHalf = true;
          m.castShadow = true; m.receiveShadow = true;
          scene.add(m); objects.push(m);
          return m;
        };
        const anchor = new THREE.Box3().setFromObject(src).getCenter(new THREE.Vector3());
        const ml = (v) => (v / 1000 < 10 ? (v / 1000).toFixed(1) : Math.round(v / 1000)) + ' ml';
        const UP = new THREE.Vector3(0, 0, 1), DOWN = new THREE.Vector3(0, 0, -1);
        const hooks = plan && plan.under > 0.03, straight = plan && plan.sides > 0.3;
        let made, msg, steps;
        if (kind === 'tray') {
          const t = mk(res.tray, 'tray mould');
          _mLayout([{ mesh: t, up: new THREE.Vector3(0, 0, -1) }], anchor);
          made = [t];
          msg = 'Tray mould made, ready to print as it lies.';
          steps = ['Print it as it lies, open side up. No supports needed.', 'Brush or spray on a release agent.', 'Pour level with the top and let it set.',
            res.undercut > 0.02 ? 'This shape has undercuts that grip the casting: print the tray in a flexible filament (TPU).' : 'Turn it over and tap or flex it to release.'];
        } else if (kind === 'cast' && style === 'open') {
          const boxM = mk(res.box, 'silicone mould box');
          _mLayout([{ mesh: boxM, up: UP }], anchor);
          made = [boxM];
          msg = 'Silicone mould box made in one piece, ready to print as it lies.';
          steps = ['Print it as it lies. The part stands on the floor of the box, so it needs no supports.', `Pour in about ${ml(res.silicone)} of silicone, up to the rim.`, 'When it has cured, pull the rubber block out of the box.', `Turn the block over: the flat side is the opening. Each casting takes about ${ml(res.castVolume)}.`];
        } else if (kind === 'cast') {
          const boxM = mk(res.box, 'mould box');
          const lidM = mk(res.lid, 'lid + pattern');
          // Box prints as it stands; the lid prints upside down — lid flat on the
          // plate, funnel and model pointing up.
          _mLayout([{ mesh: boxM, up: new THREE.Vector3(0, 0, 1) }, { mesh: lidM, up: new THREE.Vector3(0, 0, -1) }], anchor);
          made = [boxM, lidM];
          msg = 'Silicone mould box and lid made, ready to print as they lie.';
          steps = ['Print both as they lie. The model may need supports.', 'Turn the lid over and drop it on the box: the model hangs inside with an even gap all round.',
            res.holes ? 'Pour silicone through the larger hole. The small one lets air out.' : 'The box is too small for pour holes: fill it before fitting the lid, or raise Silicone thickness.',
            'When it has cured, lift off the lid, take out the block and cut it open to free the model.', 'The funnel has left a channel in the rubber: pour your castings through it.'];
        } else {
          const a = mk(res.base, res.flat ? 'mould base' : 'mould bottom half');
          const b = mk(res.top, res.flat ? 'mould lid' : 'mould top half');
          // The base prints hollow side up. A flat lid prints face down, which gives the
          // casting a smooth back; a hollow top half is turned over so nothing overhangs.
          _mLayout([{ mesh: a, up: UP }, { mesh: b, up: res.flat ? UP : DOWN }], anchor);
          made = [a, b];
          msg = res.flat ? 'Mould made: a base with the whole shape in it, and a flat lid with the pour hole.' : 'Mould made: two halves that meet at the widest part of the model.';
          steps = ['Print both as they lie. No supports needed.',
            hooks ? 'Release agent on both faces. Parts of this shape hook into the mould, so print it in a flexible filament (TPU), or use the silicone mould instead.'
              : straight ? 'Release agent on both faces. The straight sides grip a little, so be generous.' : 'Release agent on both faces.',
            (res.flat ? 'Put the lid on the base' : 'Turn the top half over onto the bottom') + (res.pegs === 4 ? ' (one peg is offset, so it only fits one way)' : '') + ' and clamp.',
            `Pour about ${ml(res.castVolume)} through the big hole${res.vents ? ' until it shows in the small vent' + (res.vents > 1 ? 's' : '') : ''}.`,
            'When it has set, twist a screwdriver in the side slots to open it, then trim off the funnel.'];
          if (res.pegs < 4) steps[2] += ' There are no alignment pegs: ' + (res.pegNote || 'no room for them') + '.';
        }

        // Keep the original around but out of the way — you may want to re-make the
        // mould with different settings. Unhide it from the object list.
        src.visible = false;
        selected = made;
        refreshSelectionVisual();
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        const list = el('mold-steps');
        if (list) { list.innerHTML = ''; steps.forEach(t => { const li = document.createElement('li'); li.textContent = t; list.appendChild(li); }); el('mold-steps-box').style.display = ''; }
        banner(msg + (hooks && kind === 'block' ? ' ⚠️ This shape has undercuts: see the steps in the Mould panel.' : ' The original is hidden.'));
      }

      function performSlice() {
        if (selected.length !== 1) return banner("⚠️ Select exactly one solid (or group) to slice.");
        if (selected[0].userData.isSketch) return banner("⚠️ Slicing works on solids — extrude the sketch first.");
        const root = selected[0];
        // A group has no geometry of its own — slice each solid inside it.
        const meshes = collectSolidMeshes(root);
        if (!meshes.length) return banner("⚠️ That selection has no solid geometry to slice.");
        const { point, normal } = computeSlicePoint();

        const created = [];
        let crossedAny = false;

        meshes.forEach(mesh => {
          mesh.updateMatrixWorld(true);
          // Closed solids go through the solid engine, which always gives closed parts.
          const quick = sliceSolid(mesh, point, normal);
          if (quick) {
            if (quick.crossed) crossedAny = true;
            quick.pieces.forEach(p => { const parts = splitDisconnectedShells(p); if (parts) parts.forEach(x => created.push(x)); else created.push(p); });
            return;
          }
          // Open meshes (rough scans) are clipped triangle by triangle.
          const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
          geo.applyMatrix4(mesh.matrixWorld);
          const pos = geo.attributes.position;
          const colAttr = geo.attributes.color;
          const posT=[], negT=[], cutSeg=[];
          const readV = (i) => ({
            p: new THREE.Vector3().fromBufferAttribute(pos, i),
            c: colAttr ? new THREE.Vector3(colAttr.getX(i), colAttr.getY(i), colAttr.getZ(i)) : null
          });
          for (let i=0;i<pos.count;i+=3){
            const a = readV(i), b = readV(i+1), c = readV(i+2);
            // Skip zero-area triangles for the same reason the boolean engine does:
            // a cone's apex is a fan of ~24 collapsed slivers, and feeding those to
            // the clipper produced meaningless cut segments that left the cap loop
            // full of holes. This is why slicing a cone was unreliable.
            const e1 = b.p.clone().sub(a.p), e2 = c.p.clone().sub(a.p);
            if (e1.cross(e2).lengthSq() < 1e-16) continue;
            clipTri(a, b, c, normal, point, posT, negT, cutSeg);
          }
          // This body may sit entirely on one side — that's fine when slicing a group;
          // keep it whole rather than aborting the whole operation.
          if (posT.length === 0 || negT.length === 0) {
            const keepIt = (posT.length && sliceState.keep !== 'negative') || (negT.length && sliceState.keep !== 'positive');
            if (keepIt) {
              const whole = mesh.clone();
              whole.geometry = mesh.geometry.clone();
              whole.material = Array.isArray(mesh.material) ? mesh.material.map(m=>m.clone()) : mesh.material.clone();
              created.push(whole);
            }
            return;
          }
          crossedAny = true;
          let capColor = null;
          const mat0 = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
          if (colAttr && mat0 && mat0.color) { const bc = mat0.color; capColor = new THREE.Vector3(bc.r, bc.g, bc.b); }
          addSliceCaps(cutSeg, normal, point, posT, negT, capColor);

          const baseMat = mat0;
          const pieces = [];
          if (sliceState.keep !== 'negative') pieces.push(trisToWorldMesh(posT, baseMat.clone()));
          if (sliceState.keep !== 'positive') pieces.push(trisToWorldMesh(negT, baseMat.clone()));
          // A single cut can leave loose bodies (e.g. slicing a tube inside a block) —
          // hand each disconnected shell back as its own object.
          pieces.forEach(p => {
            const parts = splitDisconnectedShells(p);
            if (parts) parts.forEach(x => created.push(x)); else created.push(p);
          });
        });

        if (!crossedAny) return banner("⚠️ Plane doesn't cross the object — adjust offset or tilt.");
        if (!created.length) return banner("⚠️ Nothing left after the slice — check which side you're keeping.");

        transformControl.detach();
        scene.remove(root); objects = objects.filter(o => o !== root);
        const name = root.userData.name || root.name;
        if (name) created.forEach((m, i) => { m.userData.name = created.length > 1 ? `${name} part ${i + 1}` : name; });
        created.forEach(m => { setEmissive(m, 0x000000); m.castShadow = true; m.receiveShadow = true; scene.add(m); objects.push(m); });

        // Leave the user in a clean, movable state: disarm the slicer, switch back to
        // the Select tool (there is no 'move' tool — Select is the mode where the gizmo
        // drags objects), force the gizmo into translate mode, and attach it to the
        // first new piece so it can be dragged straight away.
        sliceState.armed = false; sliceState.planeHelper.visible = false;
        document.getElementById('bld-slice-arm').classList.remove('active');
        selected = [created[0]];
        refreshSelectionVisual();
        setActiveTool('select');
        if (transformControl.setMode) transformControl.setMode('translate');
        ['gizmo-translate','gizmo-rotate','gizmo-scale'].forEach(id => {
          const el = document.getElementById(id); if (el) el.classList.toggle('active', id === 'gizmo-translate');
        });
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Slice complete — ${created.length} piece(s) created.`);
      }

