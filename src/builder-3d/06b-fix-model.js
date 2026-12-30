      // ── Fault markings and "Fix model" ──────────────────────────────────────
      // Every part is checked shortly after it changes. A part with a fault gets
      // its bad edges drawn in red, a label with a Fix model button in the view,
      // and a mark in the object list. The checking itself is in 06-mesh-repair.js.
      const _checks = new WeakMap();             // geometry -> { stamp, result }
      const _faults = { list: [], layer: null, timer: 0, run: 0 };
      const FAULT_RED = 0xff5a4a;

      const checkStamp = (g) => { const p = g.attributes.position; return p.count + '|' + (p.version || 0) + '|' + (g.index ? g.index.count : 0); };
      function checkedBefore(g) { const c = _checks.get(g); return c && c.stamp === checkStamp(g) ? c.result : null; }
      function checkNow(g) {
        let r = checkedBefore(g);
        if (!r) {
          try { r = checkMesh(g); } catch (e) { console.warn('Mesh check skipped:', e); r = { ok: true, skipped: true }; }
          _checks.set(g, { stamp: checkStamp(g), result: r });
        }
        return r;
      }
      // The solid meshes that make up one object.
      function partMeshes(o) {
        const out = [];
        const visit = (x) => {
          if (!x.visible || x.userData.isSketch || x.userData.isImagePlane || x.userData.isHelper) return;
          if (x.isMesh && x.geometry && x.geometry.attributes.position) out.push(x);
          x.children.forEach(visit);
        };
        visit(o); return out;
      }
      function faultWords(results) {
        const n = (k) => results.reduce((s, r) => s + (r[k] || 0), 0), some = (c, one, many) => c ? [c === 1 ? one : c.toLocaleString() + ' ' + many] : [];
        return [
          ...some(n('holes'), '1 hole', 'holes'),
          ...some(n('gaps'), '1 open seam', 'open seams'),
          ...some(n('turned'), '1 face the wrong way round', 'faces the wrong way round'),
          ...(n('inside') ? ['inside out'] : []),
          ...(n('extra') ? ['faces that overlap'] : [])
        ].join(', ') || 'a damaged surface';
      }

      // Check whatever hasn't been checked yet, one mesh at a time so the app
      // stays responsive, then update the markings.
      function checkPartsSoon() {
        clearTimeout(_faults.timer);
        const run = ++_faults.run;
        const step = () => {
          if (run !== _faults.run) return;
          const next = objects.flatMap(partMeshes).find(m => !checkedBefore(m.geometry));
          if (next && !transformControl.dragging) checkNow(next.geometry);
          if (next) _faults.timer = setTimeout(step, 10); else showFaults();
        };
        // A very dense part takes a moment to check, so wait for a proper pause in the work.
        const dense = objects.some(o => partMeshes(o).some(m => m.geometry.attributes.position.count > 600000 && !checkedBefore(m.geometry)));
        _faults.timer = setTimeout(step, dense ? 1200 : 150);
      }

      function faultyParts() {
        return objects.map(o => {
          const meshes = partMeshes(o).filter(m => { const r = checkedBefore(m.geometry); return r && !r.ok; });
          const shapes = meshes.map(m => checkedBefore(m.geometry));
          return meshes.length ? { o, meshes, shapes, text: faultWords(shapes) } : null;
        }).filter(Boolean);
      }

      function showFaults() {
        const list = faultyParts(), old = _faults.list;
        const same = list.length === old.length && list.every((f, i) => f.o === old[i].o && f.text === old[i].text && f.shapes.length === old[i].shapes.length &&
          f.shapes.every((r, k) => r === old[i].shapes[k] && f.meshes[k] === old[i].meshes[k]));
        if (same && _faults.layer) { tellFaults(); return; }
        if (!_faults.layer) {
          _faults.layer = document.createElement('div'); _faults.layer.className = 'fault-layer';
          document.getElementById('bld-viewport').appendChild(_faults.layer);
        }
        clearFaultMarks();
        _faults.list = list;
        list.forEach(f => {
          f.marks = f.meshes.flatMap(m => {
            const r = checkedBefore(m.geometry), out = [];
            if (r.lines) out.push(fatLines(r.lines, { color: FAULT_RED, width: 2.5, opacity: 0.95, onTop: true, order: 994 }));
            if (r.inside) {                      // nothing to outline, so tint the whole part
              const tint = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ color: FAULT_RED, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
              tint.raycast = () => {}; tint.userData.borrowed = true; out.push(tint);
            }
            out.forEach(x => { x.matrixAutoUpdate = false; x.userData.isHelper = true; x.userData.follows = m; scene.add(x); });
            return out;
          });
          const tag = f.tag = document.createElement('div'); tag.className = 'fault-tag';
          const mark = document.createElement('button'); mark.className = 'fault-mark'; mark.textContent = '!';
          mark.title = 'This part has a fault: ' + f.text; mark.setAttribute('aria-label', mark.title);
          mark.onclick = () => { selectOnly(f.o); updateStatus(); updateFloatingHUD(); };
          const what = document.createElement('span'); what.textContent = f.text.charAt(0).toUpperCase() + f.text.slice(1);
          const fix = document.createElement('button'); fix.className = 'fault-fix'; fix.textContent = 'Fix model';
          fix.onclick = () => fixModel([f.o]);
          tag.append(mark, what, fix);
          _faults.layer.appendChild(tag);
        });
        tellFaults(); renderObjectBrowser();
        if (window.invalidate3D) invalidate3D();
      }
      function clearFaultMarks() {
        _faults.list.forEach(f => {
          (f.marks || []).forEach(x => { scene.remove(x); if (!x.userData.borrowed) x.geometry.dispose(); x.material.dispose(); });
          if (f.tag) f.tag.remove();
        });
      }
      // The line above the object list, and the button in the bottom bar.
      function tellFaults() {
        const n = _faults.list.length, box = document.getElementById('ob-faults'), btn = document.getElementById('bld-fix');
        if (box) { box.hidden = !n; box.querySelector('span').textContent = n === 1 ? '1 part has a fault' : n + ' parts have faults'; }
        if (btn) btn.classList.toggle('has-fault', !!n);
      }
      const faultOf = (o) => _faults.list.find(f => f.o === o);

      // Called every frame: keep the red edges and labels on their parts.
      const _fb = new THREE.Box3(), _fb1 = new THREE.Box3(), _ft = new THREE.Vector3();
      function syncFaults() {
        const list = _faults.list; if (!list.length) return;
        const on = display.faults && activeTool === 'select' && currentMode === 'select';
        _faults.layer.style.display = on ? '' : 'none';
        const w = renderer.domElement.clientWidth, h = renderer.domElement.clientHeight;
        list.forEach(f => {
          const live = on && f.o.visible && objects.includes(f.o);
          f.marks.forEach(x => { x.visible = live; if (live) { x.matrix.copy(x.userData.follows.matrixWorld); x.matrixWorld.copy(x.matrix); } });
          if (!live) { f.tag.style.display = 'none'; return; }
          _fb.makeEmpty();
          f.meshes.forEach(m => { if (!m.geometry.boundingBox) m.geometry.computeBoundingBox(); _fb.union(_fb1.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)); });
          _ft.set((_fb.min.x + _fb.max.x) / 2, (_fb.min.y + _fb.max.y) / 2, _fb.max.z).project(camera);
          const off = _ft.z > 1 || Math.abs(_ft.x) > 1.1 || Math.abs(_ft.y) > 1.1, sel = selected.includes(f.o);
          f.tag.style.display = off ? 'none' : '';
          if (off) return;
          f.tag.classList.toggle('open', sel || list.length === 1);
          // stay clear of the size label, and inside the view
          const tw = f.tag.offsetWidth / 2 + 8, th = f.tag.offsetHeight, lift = sel && display.sizebox ? 44 : 12;
          const x = Math.max(tw, Math.min(w - tw, (_ft.x + 1) / 2 * w)), y = Math.max(th + 60, Math.min(h - 70, (1 - _ft.y) / 2 * h - lift));
          f.tag.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-100%)`;
        });
      }

      // Fix the parts given; otherwise the selected ones with a fault; otherwise
      // every part with a fault.
      function fixModel(only) {
        const parts = (only || objects).filter(o => objects.includes(o) && partMeshes(o).length);
        if (!parts.length) return banner('There\'s nothing on the plate to fix.');
        banner('Checking the model…');
        setTimeout(() => {
          const bad = (o) => partMeshes(o).filter(m => !checkNow(m.geometry).ok);
          let todo = parts.filter(o => bad(o).length);
          if (!only && todo.some(o => selected.includes(o))) todo = todo.filter(o => selected.includes(o));
          if (!todo.length) {
            showFaults();
            const big = parts.some(o => partMeshes(o).some(m => checkNow(m.geometry).skipped));
            return banner(big ? 'No faults found, but one part is too detailed to check.' : '✓ No faults found. Nothing to fix.');
          }
          const was = [], left = []; let changed = false;
          todo.forEach(o => bad(o).forEach(m => {
            const before = checkNow(m.geometry); let res;
            try { res = healMesh(m.geometry, before); } catch (e) { console.warn('Fix model:', e); res = { geometry: m.geometry, after: before }; }
            was.push(before); if (!res.after.ok) left.push(res.after);
            if (res.geometry === m.geometry) return;
            m.geometry = res.geometry; changed = true;
            m.geometry.computeBoundingBox(); m.geometry.computeBoundingSphere();
            _checks.set(m.geometry, { stamp: checkStamp(m.geometry), result: res.after });
          }));
          if (changed) {
            saveHistory('Fixed model'); updateStatus(); updateFloatingHUD();
            if (activeTool === 'fillet') beginFilletEdgePicking();
          }
          showFaults();
          const n = todo.length, who = n === 1 ? 'the model' : n + ' parts';
          if (!left.length) banner(`✓ Fixed ${who}: ${faultWords(was)}.`);
          else if (changed) banner(`Fixed some of it. Still wrong: ${faultWords(left)}, shown in red.`);
          else banner(`⚠️ Couldn't fix this one automatically: ${faultWords(left)}. Nothing was changed.`);
        }, 30);
      }
