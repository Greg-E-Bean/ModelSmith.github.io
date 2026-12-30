      // ── Edge rounding, part 2: picking edges, live preview, applying ────────
      // Tap an edge to pick it (a curved rim counts as one edge). Tap a face to
      // pick every edge around it. The part shows the result straight away; Apply
      // makes it permanent.
      const filletPickOpts = { connected: true, tol: 40 };
      function filletTolerances() {
        const t = Math.max(0, Math.min(100, filletPickOpts.tol)) / 100;
        return { dihedral: 3 + t * 40, turn: 6 + t * 60 };     // degrees
      }
      const filletSize = () => Math.max(0.05, parseFloat(document.getElementById('bld-fillet-rad').value) || 2);
      const filletIsChamfer = () => filletState.profile === 'chamfer';

      function beginFilletEdgePicking() {
        resetFillet();
        const mesh = selected[0];
        if (!mesh || mesh.userData.isSketch || !mesh.geometry) { filletSay('Tap a solid to start.'); return; }
        mesh.updateMatrixWorld(true);
        filletState.mesh = mesh;
        filletState.topo = analyseEdges(mesh);
        filletState.edges = filletState.topo.edges;
        if (!filletState.lineGroup) { filletState.lineGroup = new THREE.Group(); scene.add(filletState.lineGroup); }
        renderFilletEdges(); updateFilletCount();
        if (!filletState.edges.length) filletSay('This solid has no sharp edges to round.');
      }
      function resetFillet() {
        clearFilletPreview();
        filletState.mesh = null; filletState.topo = null; filletState.edges = [];
        filletState.picked = new Set(); filletState.hovered = -1; filletState.hoverSet = null;
        clearFilletHighlights(); updateFilletCount();
      }
      function clearFilletHighlights() { if (filletState.lineGroup) emptyGroup(filletState.lineGroup); }
      function filletSay(msg, warn) {
        ['fillet-hint', 't3-fillet-info'].forEach(id => { const el = document.getElementById(id); if (el) { el.textContent = msg; el.classList.toggle('warn', !!warn); } });
      }

      function renderFilletEdges() {
        const g = filletState.lineGroup; if (!g) return;
        emptyGroup(g);
        const base = [], hov = [], pick = [];
        filletState.edges.forEach((e, i) => {
          const list = filletState.hoverSet && filletState.hoverSet.has(i) ? hov : filletState.picked.has(i) ? pick : base;
          list.push(e.a.x, e.a.y, e.a.z, e.b.x, e.b.y, e.b.z);
        });
        // Edges you can see are solid; ones round the back are only hinted at.
        if (base.length) g.add(fatLines(base, { color: 0x2c343c, width: 1.6, opacity: .9 }), fatLines(base, { color: 0x2c343c, width: 1, opacity: .18, onTop: true }));
        if (pick.length) g.add(fatLines(pick, { color: 0xff8a2b, width: filletState.preview ? 1.6 : 3.6, onTop: true, order: 996 }));
        if (hov.length) g.add(fatLines(hov, { color: 0xffd166, width: 4.4, onTop: true, order: 997 }));
        if (window.invalidate3D) window.invalidate3D();
      }

      // Smooth runs, so a 96-sided rim reads as "1 edge".
      function filletRunCount(of) {
        const left = new Set(of || filletState.picked); let n = 0;
        while (left.size) { const s = left.values().next().value; filletGrowChain(s, true).forEach(i => left.delete(i)); left.delete(s); n++; }
        return n;
      }
      function updateFilletCount() {
        const n = filletState.picked.size ? filletRunCount() : 0;
        const el = document.getElementById('fillet-count'); if (el) el.textContent = n;
        ['bld-fillet-run', 't3-fillet-run', 'bld-fillet-clear', 't3-fillet-clear'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !n; });
        ['bld-fillet-all', 't3-fillet-all'].forEach(id => { const b = document.getElementById(id); if (b) b.disabled = !filletState.edges.length; });
        if (!filletState.mesh || !filletState.edges.length) { if (!filletState.mesh) filletSay('Tap a solid to start.'); return; }
        if (!n) { filletState.max = 0; filletSay('Tap an edge, or a face for all its edges.'); return; }
        const fit = filletFit();
        filletSay(`${n} edge${n > 1 ? 's' : ''} · ${fit.note || filletSize().toFixed(1) + ' mm'}`, !!fit.note);
      }
      // What the size asked for turns into on the edges that are picked.
      function filletFit() {
        const plan = planEdges(filletState.topo, filletState.picked, filletSize(), filletIsChamfer());
        const tight = [...plan.tight].map(i => plan.sizes.get(i)), got = tight.filter(s => s > 0);
        filletState.max = got.length || !tight.length ? Math.min(filletSize(), ...got) : 0;     // smallest size in use
        if (!tight.length) return { plan, note: '' };
        if (!got.length && tight.length === plan.sizes.size) return { plan, note: 'no room to round these', none: true };
        const n = filletRunCount(plan.tight), all = n === filletRunCount(), lo = Math.min(...got), hi = Math.max(...got);
        const who = all ? (n > 1 ? 'they get' : 'it gets') : `${n} tight one${n > 1 ? 's' : ''} get${n > 1 ? '' : 's'}`;
        const what = !got.length ? 'left sharp' : hi - lo < 0.1 ? `${lo.toFixed(lo < 1 ? 2 : 1)} mm` : `${lo.toFixed(1)}–${hi.toFixed(1)} mm`;
        return { plan, note: got.length ? `${who} ${what}` : `${n} tight one${n > 1 ? 's' : ''} left sharp` };
      }
      function filletPicksChanged() {
        updateFilletCount(); renderFilletEdges(); scheduleFilletPreview();
      }
      function clearFilletPicks() { filletState.picked = new Set(); filletState.hovered = -1; filletState.hoverSet = null; filletPicksChanged(); }
      function pickAllFilletEdges() { filletState.edges.forEach((e, i) => { if (e.convex) filletState.picked.add(i); }); filletPicksChanged(); }

      // ── Hit test, in screen pixels ──────────────────────────────────────────
      const _fpA = new THREE.Vector3(), _fpB = new THREE.Vector3(), _fpRay = new THREE.Raycaster();
      function pickFilletEdgeUnderCursor() {
        if (!filletState.edges.length) return -1;
        const el = renderer.domElement, W = el.clientWidth, H = el.clientHeight;
        const mx = (mouse.x + 1) / 2 * W, my = (1 - mouse.y) / 2 * H, tol = pickPx(11, 22);
        const near = [], from = [];      // from: pixel offset from the pointer to each edge
        filletState.edges.forEach((e, idx) => {
          _fpA.copy(e.a).project(camera); _fpB.copy(e.b).project(camera);
          if (_fpA.z > 1 || _fpB.z > 1) return;
          const ax = (_fpA.x + 1) / 2 * W, ay = (1 - _fpA.y) / 2 * H, bx = (_fpB.x + 1) / 2 * W, by = (1 - _fpB.y) / 2 * H;
          const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
          const s = Math.max(0, Math.min(1, L2 > 1e-9 ? ((mx - ax) * dx + (my - ay) * dy) / L2 : 0));
          const ox = ax + dx * s - mx, oy = ay + dy * s - my, d = Math.hypot(ox, oy);
          from[idx] = { ox, oy, d };
          if (d < tol) near.push({ idx, d, s });
        });
        near.sort((a, b) => a.d - b.d);
        // Edges hidden behind the part can't be picked through it.
        let best = -1, score = Infinity;
        near.slice(0, 8).forEach(c => {
          const e = filletState.edges[c.idx], p = e.a.clone().lerp(e.b, c.s), dir = p.clone().sub(camera.position), len = dir.length();
          _fpRay.set(camera.position, dir.normalize()); _fpRay.far = len * 0.998 - 0.02;
          const hidden = _fpRay.intersectObject(filletState.mesh, false).length > 0;
          if (!hidden && c.d < score) { score = c.d; best = c.idx; }
        });
        if (best < 0 || from[best].d < 6) return best;
        // On a small face every edge is within reach. Near its middle, mean the face.
        const hit = raycaster.intersectObject(filletState.mesh, false)[0]; if (!hit) return best;
        const b = from[best], n = hit.face.normal.clone().transformDirection(filletState.mesh.matrixWorld);
        let opposite = Infinity;
        edgesAroundFace(filletState.topo, hit.point, n).forEach(i => { const f = from[i]; if (f && f.ox * b.ox + f.oy * b.oy < -0.5 * f.d * b.d) opposite = Math.min(opposite, f.d); });
        return b.d > opposite * 0.55 ? -1 : best;
      }

      // Follow a run of edges that carries on smoothly with a similar crease.
      function filletGrowChain(seed, onlyPicked) {
        const { edges, topo } = filletState;
        if (!topo || seed < 0 || (!filletPickOpts.connected && !onlyPicked)) return [seed];
        const { dihedral, turn } = filletTolerances(), cosTurn = Math.cos(THREE.MathUtils.degToRad(turn));
        const out = new Set([seed]), stack = [seed], s0 = edges[seed];
        while (stack.length) {
          const i = stack.pop(), e = edges[i];
          [e.ia, e.ib].forEach(v => {
            const dirIn = e.dir.clone().multiplyScalar(e.ib === v ? 1 : -1);
            topo.verts[v].edges.forEach(j => {
              if (out.has(j) || (onlyPicked && !filletState.picked.has(j))) return;
              const f = edges[j], dirOut = f.dir.clone().multiplyScalar(f.ia === v ? 1 : -1);
              if (dirIn.dot(dirOut) < cosTurn || f.convex !== s0.convex || Math.abs(f.ang - s0.ang) > dihedral) return;
              out.add(j); stack.push(j);
            });
          });
        }
        return [...out];
      }

      function filletHover() {
        if (activeTool !== 'fillet' || !filletState.edges.length) return;
        const idx = pickFilletEdgeUnderCursor();
        if (idx === filletState.hovered) return;
        filletState.hovered = idx;
        filletState.hoverSet = idx >= 0 ? new Set(filletGrowChain(idx)) : null;
        renderer.domElement.style.cursor = idx >= 0 ? 'pointer' : '';
        renderFilletEdges();
      }

      // Returns true when the tap was used up here (rather than choosing a new solid).
      function filletClickPick() {
        if (!filletState.edges.length) return false;
        const idx = pickFilletEdgeUnderCursor();
        let set = idx >= 0 ? filletGrowChain(idx) : null;
        if (!set) {
          const hit = raycaster.intersectObjects(objects.filter(o => o.visible && !o.userData.isSketch), true)[0];
          if (!hit) return filletState.picked.size > 0;       // a stray tap shouldn't lose the picks
          if (hit.object !== filletState.mesh) return false;
          const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
          set = edgesAroundFace(filletState.topo, hit.point, n);
          if (!set.length) return true;
        }
        const removing = set.every(i => filletState.picked.has(i));
        set.forEach(i => removing ? filletState.picked.delete(i) : filletState.picked.add(i));
        filletState.hoverSet = null; filletState.hovered = -1;
        filletPicksChanged();
        return true;
      }

      // ── Live preview ────────────────────────────────────────────────────────
      // The real part is left untouched: a stand-in with the new shape is drawn,
      // and the original is masked only for the moment it is being painted, so
      // nothing about it can end up in a save, an export or the undo history.
      const LIVE_LIMIT = 60000;           // triangles; bigger parts update on Apply only
      let _filletTimer = null;
      const filletKey = () => [filletSize(), filletState.profile, [...filletState.picked].sort((a, b) => a - b).join()].join('|');
      function scheduleFilletPreview() {
        clearTimeout(_filletTimer);
        if (!filletState.picked.size) { clearFilletPreview(); renderFilletEdges(); return; }
        _filletTimer = setTimeout(showFilletPreview, 30);
      }
      function showFilletPreview() {
        const { mesh, topo, picked } = filletState;
        if (!mesh || !picked.size) return;
        clearFilletPreview();
        if (!window.CSGEngine.isFast() || topo.tv.length > LIVE_LIMIT) { renderFilletEdges(); return; }
        try {
          const geo = filletGeometry(mesh, topo, picked, filletSize(), filletIsChamfer());
          creaseNormals(geo, CREASE_DEG);
          const pm = new THREE.Mesh(geo, mesh.material);
          pm.raycast = () => {}; pm.matrixAutoUpdate = false; pm.matrix.copy(mesh.matrixWorld); pm.castShadow = true; pm.receiveShadow = true;
          const lines = new THREE.LineSegments(new THREE.BufferGeometry(), _edgeMat);
          lines.geometry.setAttribute('position', new THREE.BufferAttribute(featureEdgePositions(geo, CREASE_DEG), 3)); lines.raycast = () => {};
          pm.add(lines); scene.add(pm);
          let kept = null;
          mesh.onBeforeRender = (r, s, c, g, m) => { kept = [m.colorWrite, m.depthWrite]; m.colorWrite = false; m.depthWrite = false; };
          mesh.onAfterRender = (r, s, c, g, m) => { if (kept) { m.colorWrite = kept[0]; m.depthWrite = kept[1]; kept = null; } };
          filletState.preview = { mesh: pm, of: mesh, geo, key: filletKey() };
        } catch (err) { if (err.message !== 'no room' && err.message !== 'unsafe') console.warn('Edge preview:', err); }
        renderFilletEdges();
      }
      function clearFilletPreview() {
        clearTimeout(_filletTimer);
        const p = filletState.preview; if (!p) return;
        filletState.preview = null;
        scene.remove(p.mesh); p.mesh.children[0].geometry.dispose();
        if (p.geo !== p.of.geometry) p.geo.dispose();
        delete p.of.onBeforeRender; delete p.of.onAfterRender;
        if (window.invalidate3D) window.invalidate3D();
      }

      function filletPickedEdges() {
        const { mesh, topo, picked } = filletState;
        if (!mesh) return banner('Tap a solid first, then pick its edges.');
        if (!picked.size) return banner('Pick at least one edge first.');
        const size = filletSize(), chamfer = filletIsChamfer(), n = filletRunCount();
        const fit = filletFit();
        if (fit.none) return banner('There\'s no room to round these edges.');
        const run = () => {
          let geo;
          if (filletState.preview && filletState.preview.key === filletKey()) geo = filletState.preview.geo;
          else try { geo = filletGeometry(mesh, topo, picked, size, chamfer); }
          catch (err) {
            console.warn('Edge rounding:', err);
            return banner('⚠️ That didn\'t come out cleanly, so nothing was changed. Try a smaller size or fewer edges, or Modify → Fix model first.');
          }
          const old = mesh.geometry; mesh.geometry = geo;
          clearFilletPreview(); old.dispose();
          geo.computeBoundingBox(); geo.computeBoundingSphere();
          const what = `${chamfer ? 'Bevelled' : 'Rounded'} ${n} edge${n > 1 ? 's' : ''}`;
          saveHistory(what); updateFloatingHUD(); updateStatus();
          banner(`${what} at ${size.toFixed(1)} mm${fit.note ? ' — ' + fit.note : ''}.`);
          beginFilletEdgePicking();
        };
        if (filletState.preview) run(); else { banner(chamfer ? 'Bevelling…' : 'Rounding…'); setTimeout(run, 30); }
      }
