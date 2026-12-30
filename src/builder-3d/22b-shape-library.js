      // ══ Shape library and My objects ════════════════════════════════════════
      // Ready-made parts you size by typing dimensions, plus a personal shelf of
      // anything you've made and want to reuse.
      //
      // To add a shape, add an entry to SHAPES: a label, its fields as
      // [key, label, default, min, max, step], or [key, label, default, [[value, label], …]]
      // for a choice, and a build(v) that returns geometry
      // standing on Z (the plate). Everything else — the picker, the form, the live
      // preview, validation — comes from that entry.
      const _shapeOf = (pts) => new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
      const _ring = (n, r, a0) => Array.from({ length: n }, (_, i) => {
        const a = (a0 || 0) + i / n * Math.PI * 2; return [Math.cos(a) * r, Math.sin(a) * r];
      });
      const _hole = (x, y, r, n) => new THREE.Path(_ring(n || 48, r).map(p => new THREE.Vector2(p[0] + x, p[1] + y)));
      const _extrude = (shape, h) => new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, steps: 1 });
      // Spin an [radius, height] outline round Z. List it from the bottom up, on the outside.
      const _spin = (pts, seg) => new THREE.LatheGeometry(pts.map(p => new THREE.Vector2(p[0], p[1])), seg || 72).rotateX(Math.PI / 2);
      const _need = (ok, msg) => { if (!ok) throw new Error(msg); };

      function _roundedBox(w, d, h, r) {
        const s = 5, n = s * 2 + 1;                       // s steps round each corner, flat between
        const g = new THREE.BoxGeometry(1, 1, 1, n, n, n), p = g.attributes.position;
        const half = [w / 2 - r, d / 2 - r, h / 2 - r], v = new THREE.Vector3();
        for (let i = 0; i < p.count; i++) {
          const o = [], c = [];
          [p.getX(i), p.getY(i), p.getZ(i)].forEach((q, k) => {
            const t = Math.round((q + 0.5) * n);
            o[k] = t <= s ? t / s - 1 : (t - s - 1) / s;
            c[k] = t <= s ? -half[k] : half[k];
          });
          v.set(...o).normalize().multiplyScalar(r);
          p.setXYZ(i, c[0] + v.x, c[1] + v.y, c[2] + v.z);
        }
        return g;
      }
      function _gearShape(v) {
        const pitch = v.teeth * v.module / 2, tip = pitch + v.module, root = pitch - 1.25 * v.module;
        _need(root > 0 && v.bore / 2 < root - 0.5, 'The bore is too big for this gear — add teeth or raise the tooth size.');
        const pts = [], step = Math.PI * 2 / v.teeth;
        // Tooth widths (as a fraction of the pitch) at root, pitch circle and tip.
        for (let i = 0; i < v.teeth; i++) {
          const a = i * step;
          [[root, -0.31], [pitch, -0.24], [tip, -0.12], [tip, 0.12], [pitch, 0.24], [root, 0.31]]
            .forEach(([r, f]) => pts.push([Math.cos(a + f * step) * r, Math.sin(a + f * step) * r]));
        }
        const s = _shapeOf(pts);
        if (v.bore > 0) s.holes.push(_hole(0, 0, v.bore / 2));
        return s;
      }

      const SHAPES = {
        box: { label: 'Box', fields: [['w', 'Width', 30, .5, 500, .5], ['d', 'Depth', 20, .5, 500, .5], ['h', 'Height', 10, .5, 500, .5]],
          build: v => new THREE.BoxGeometry(v.w, v.d, v.h) },
        rbox: { label: 'Rounded box', fields: [['w', 'Width', 30, 1, 500, .5], ['d', 'Depth', 20, 1, 500, .5], ['h', 'Height', 12, 1, 500, .5], ['r', 'Corner radius', 3, .2, 100, .1]],
          build: v => { _need(v.r * 2 < Math.min(v.w, v.d, v.h), 'Corner radius must be less than half the smallest side.'); return _roundedBox(v.w, v.d, v.h, v.r); } },
        cyl: { label: 'Cylinder', fields: [['dia', 'Diameter', 20, .5, 500, .5], ['h', 'Height', 20, .5, 500, .5]],
          build: v => _extrude(_shapeOf(_ring(96, v.dia / 2)), v.h) },
        tube: { label: 'Tube / ring', fields: [['od', 'Outer diameter', 24, 1, 500, .5], ['id', 'Inner diameter', 18, .5, 499, .5], ['h', 'Height', 20, .5, 500, .5]],
          build: v => { _need(v.id < v.od, 'The inner diameter must be smaller than the outer.'); const s = _shapeOf(_ring(96, v.od / 2)); s.holes.push(_hole(0, 0, v.id / 2, 96)); return _extrude(s, v.h); } },
        cone: { label: 'Cone / taper', fields: [['b', 'Bottom diameter', 24, .5, 500, .5], ['t', 'Top diameter', 8, 0, 500, .5], ['h', 'Height', 24, .5, 500, .5]],
          build: v => _spin([[0, 0], [v.b / 2, 0], [v.t / 2, v.h], [0, v.h]], 96) },
        sphere: { label: 'Sphere', fields: [['dia', 'Diameter', 24, .5, 500, .5]],
          build: v => new THREE.SphereGeometry(v.dia / 2, 64, 40) },
        dome: { label: 'Dome', fields: [['dia', 'Diameter', 30, .5, 500, .5], ['h', 'Height', 15, .5, 500, .5]],
          build: v => _spin([[0, 0], ...Array.from({ length: 25 }, (_, i) => { const a = i / 24 * Math.PI / 2; return [i === 24 ? 0 : Math.cos(a) * v.dia / 2, Math.sin(a) * v.h]; })]) },
        capsule: { label: 'Capsule', fields: [['dia', 'Diameter', 12, .5, 300, .5], ['len', 'Overall length', 36, 1, 500, .5]],
          build: v => { const r = v.dia / 2; _need(v.len > v.dia, 'Length must be more than the diameter.');
            const arc = (a, z) => Array.from({ length: 17 }, (_, i) => { const t = a + i / 16 * Math.PI / 2; return [Math.max(0, Math.cos(t) * r) < 1e-9 ? 0 : Math.cos(t) * r, z + Math.sin(t) * r]; });
            return _spin([...arc(-Math.PI / 2, r), ...arc(0, v.len - r)]); } },
        torus: { label: 'Torus', fields: [['dia', 'Overall diameter', 36, 2, 500, .5], ['t', 'Thickness', 8, .5, 200, .5]],
          build: v => { _need(v.t * 2 < v.dia, 'Thickness must be less than half the diameter.'); return new THREE.TorusGeometry((v.dia - v.t) / 2, v.t / 2, 32, 96); } },
        prism: { label: 'Prism (3–12 sides)', fields: [['n', 'Sides', 6, 3, 12, 1], ['dia', 'Across corners', 24, .5, 500, .5], ['h', 'Height', 12, .5, 500, .5]],
          build: v => _extrude(_shapeOf(_ring(v.n, v.dia / 2, Math.PI / v.n)), v.h) },
        pyramid: { label: 'Pyramid', fields: [['n', 'Sides', 4, 3, 12, 1], ['dia', 'Across corners', 30, .5, 500, .5], ['h', 'Height', 22, .5, 500, .5]],
          build: v => _spin([[0, 0], [v.dia / 2, 0], [0, v.h]], v.n) },
        star: { label: 'Star', fields: [['n', 'Points', 5, 3, 24, 1], ['dia', 'Diameter', 32, 1, 500, .5], ['inner', 'Inner size (%)', 45, 10, 95, 1], ['h', 'Height', 6, .5, 500, .5]],
          build: v => { const o = _ring(v.n, v.dia / 2, Math.PI / 2), i = _ring(v.n, v.dia / 2 * v.inner / 100, Math.PI / 2 + Math.PI / v.n); return _extrude(_shapeOf(o.flatMap((p, k) => [p, i[k]])), v.h); } },
        heart: { label: 'Heart', fields: [['w', 'Width', 30, 2, 500, .5], ['h', 'Height', 6, .5, 500, .5]],
          build: v => _extrude(_shapeOf(Array.from({ length: 80 }, (_, i) => { const t = i / 80 * Math.PI * 2, k = v.w / 32;
            return [-16 * Math.sin(t) ** 3 * k, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) * k]; }).reverse()), v.h) },
        gear: { label: 'Gear', fields: [['teeth', 'Teeth', 18, 6, 120, 1], ['module', 'Tooth size (module)', 2, .3, 20, .1], ['h', 'Thickness', 6, .5, 200, .5], ['bore', 'Bore diameter', 5, 0, 300, .5]],
          build: v => _extrude(_gearShape(v), v.h) },
        plate: { label: 'Plate with holes', fields: [['w', 'Width', 50, 4, 500, .5], ['d', 'Depth', 30, 4, 500, .5], ['h', 'Thickness', 4, .4, 200, .2], ['hole', 'Hole diameter', 4, .5, 200, .1], ['inset', 'Hole centre from edge', 6, .5, 200, .5]],
          build: v => { const r = v.hole / 2, x = v.w / 2 - v.inset, y = v.d / 2 - v.inset;
            _need(v.inset > r + 0.2, 'The holes break out of the edge — move them further in.'); _need(x > r && y > r, 'The holes overlap — use a smaller hole or inset.');
            const s = _shapeOf([[-v.w / 2, -v.d / 2], [v.w / 2, -v.d / 2], [v.w / 2, v.d / 2], [-v.w / 2, v.d / 2]]);
            [[-x, -y], [x, -y], [x, y], [-x, y]].forEach(c => s.holes.push(_hole(c[0], c[1], r))); return _extrude(s, v.h); } },
        bracket: { label: 'L-bracket', fields: [['l', 'Leg length', 30, 2, 500, .5], ['h', 'Leg height', 30, 2, 500, .5], ['w', 'Width', 20, .5, 500, .5], ['t', 'Thickness', 4, .4, 200, .2]],
          build: v => { _need(v.t < Math.min(v.l, v.h), 'Thickness must be less than both legs.'); return _extrude(_shapeOf([[0, 0], [v.l, 0], [v.l, v.t], [v.t, v.t], [v.t, v.h], [0, v.h]]), v.w).rotateX(Math.PI / 2); } },
        tray: { label: 'Open box / tray', fields: [['w', 'Width', 60, 2, 500, .5], ['d', 'Depth', 40, 2, 500, .5], ['h', 'Height', 25, 1, 500, .5], ['t', 'Wall & floor', 2, .4, 50, .1]],
          build: v => { _need(v.t * 2 < Math.min(v.w, v.d) && v.t < v.h, 'The walls are too thick for this size.'); const C = window.CSGEngine;
            const solid = (w, d, h, z) => C.fromMesh(new THREE.Mesh(new THREE.BoxGeometry(w, d, h).translate(0, 0, z + h / 2), new THREE.MeshBasicMaterial()));
            const g = C.toGeometry(solid(v.w, v.d, v.h, 0).subtract(solid(v.w - v.t * 2, v.d - v.t * 2, v.h, v.t))); g.deleteAttribute('color'); return g; } },
        thread: { label: 'Screw thread', fields: [['kind', 'Type', 'bolt', [['bolt', 'Bolt (outside)'], ['nut', 'Nut (cutting tool)']]],
            ['dia', 'Diameter', 10, 2, 100, .1], ['pitch', 'Pitch (turn spacing)', 1.5, .3, 10, .05], ['len', 'Length', 20, 1, 200, .5],
            ['hand', 'Direction', 'right', [['right', 'Right-hand'], ['left', 'Left-hand']]]],
          note: v => (v.kind === 'nut' ? 'Place this where the threaded hole goes, then select it with your part and use Modify → Cut one from another.' : 'A threaded rod, like a bolt or screw.') +
            ' Standard pitches: M6 1.0, M8 1.25, M10 1.5.',
          build: v => { _need(v.pitch < v.len, 'The pitch must be smaller than the length.'); _need(v.len / v.pitch <= 120, 'That is over 120 turns. Use a shorter length or a bigger pitch.');
            return buildThreadGeometry({ diameter: v.dia, pitch: v.pitch, length: v.len, handedness: v.hand }); } }
      };

      let shapeKey = 'box';
      const shapeValues = {};       // key -> { field: number }, remembered while the app is open
      Object.keys(SHAPES).forEach(k => { shapeValues[k] = Object.fromEntries(SHAPES[k].fields.map(f => [f[0], f[2]])); });

      function buildShape(key, values) {
        const def = SHAPES[key], v = {};
        def.fields.forEach(([k, label, , min, max, step]) => {
          const n = values[k];
          if (Array.isArray(min)) { v[k] = n; return; }
          _need(isFinite(n) && n >= min && n <= max, `${label} must be between ${min} and ${max}.`);
          v[k] = step === 1 ? Math.round(n) : n;
        });
        const g = makeGeometryCSGReady(dropDegenerateTriangles(def.build(v)));
        g.computeBoundingBox();
        const c = g.boundingBox.getCenter(new THREE.Vector3());
        g.translate(-c.x, -c.y, -c.z);
        return g;
      }

      // Put a new solid on the plate beside what's already there, selected.
      function placeNewSolid(mesh, name) {
        detachGroupPivot();
        mesh.geometry.computeBoundingBox();
        mesh.userData.name = name;
        const spot = freeSpotOnPlate(new THREE.Box3().setFromObject(mesh));
        mesh.position.add(spot);
        mesh.castShadow = true; mesh.receiveShadow = true;
        scene.add(mesh); objects.push(mesh);
        selected = [mesh];
        refreshSelectionVisual(); attachGizmoToSelection();
        saveHistory('Added ' + name); updateStatus(); updateFloatingHUD();
      }
      // How far to move something with these bounds so it stands on the plate in
      // the clear: the middle if that's free, otherwise just right of everything.
      function freeSpotOnPlate(box) {
        const c = box.getCenter(new THREE.Vector3());
        const move = new THREE.Vector3(-c.x, -c.y, -box.min.z);
        const want = box.clone().translate(move).expandByScalar(-0.01);
        const all = new THREE.Box3(); let clash = false;
        objects.forEach(o => {
          if (!o.visible) return;
          const b = new THREE.Box3().setFromObject(o);
          all.union(b); clash = clash || b.intersectsBox(want);
        });
        if (clash) move.x += all.max.x + 5 - (box.min.x + move.x);
        return move;
      }

      function renderShapeForm() {
        const pick = document.getElementById('shape-pick'), form = document.getElementById('shape-fields');
        pick.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.shape === shapeKey));
        form.textContent = '';
        SHAPES[shapeKey].fields.forEach(([k, label, , min, max, step]) => {
          const row = document.createElement('label'); row.className = 'shape-field';
          const name = document.createElement('span'); name.textContent = label;
          if (Array.isArray(min)) {
            const list = document.createElement('select');
            min.forEach(([value, text]) => list.add(new Option(text, value)));
            list.value = shapeValues[shapeKey][k]; list.dataset.field = k;
            list.onchange = () => { shapeValues[shapeKey][k] = list.value; checkShape(); };
            row.append(name, list); form.appendChild(row); return;
          }
          const input = document.createElement('input');
          Object.assign(input, { type: 'number', min, max, step, value: shapeValues[shapeKey][k] });
          input.dataset.field = k;
          input.oninput = () => { shapeValues[shapeKey][k] = parseFloat(input.value); checkShape(); };
          row.append(name, input); form.appendChild(row);
        });
        checkShape();
      }
      function checkShape() {
        const err = document.getElementById('shape-error'), note = SHAPES[shapeKey].note;
        document.getElementById('shape-note').textContent = note ? note(shapeValues[shapeKey]) : '';
        try { buildShape(shapeKey, shapeValues[shapeKey]).dispose(); err.textContent = ''; return true; }
        catch (e) { err.textContent = e.message; return false; }
      }
      function setupShapeLibrary() {
        const pick = document.getElementById('shape-pick');
        Object.keys(SHAPES).forEach(k => {
          const b = document.createElement('button');
          b.className = 'mini-btn'; b.dataset.shape = k; b.textContent = SHAPES[k].label;
          b.onclick = () => { shapeKey = k; renderShapeForm(); if (window.MS_PREVIEW_REFRESH) MS_PREVIEW_REFRESH(); };
          pick.appendChild(b);
        });
        renderShapeForm();
        window.MS_PREVIEW.shapes = () => { try { return buildShape(shapeKey, shapeValues[shapeKey]); } catch (e) { return null; } };
        document.getElementById('bld-shape-add').onclick = () => {
          try {
            const mesh = new THREE.Mesh(buildShape(shapeKey, shapeValues[shapeKey]), new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.38, metalness: 0.05 }));
            const name = SHAPES[shapeKey].label;
            placeNewSolid(mesh, name);
            banner(`${name} added — type exact sizes in the Scale box, or drag the gizmo.`);
          } catch (e) { banner('⚠️ ' + e.message); }
        };

        // ── My objects ────────────────────────────────────────────────────────
        const nameBox = document.getElementById('lib-name');
        document.getElementById('lib-save').onclick = () => {
          saveToLibrary(nameBox.value.trim()).then(ok => { if (ok) nameBox.value = ''; });
        };
        window.msLibrary = { refresh: renderLibrary, save: saveToLibrary };
      }

      const LIB_PREFIX = 'lib:';
      const libReady = () => window.Store && Store.available;
      async function saveToLibrary(name) {
        if (!libReady()) { banner('⚠️ This browser cannot store objects.'); return false; }
        if (!selected.length) { banner('Select the object you want to keep first.'); return false; }
        const wasMany = selected.length > 1;
        detachGroupPivot();                       // so positions are read in world space
        const items = selected.slice();
        const rec = {
          id: LIB_PREFIX + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
          name: name || (wasMany ? 'Set of ' + items.length : obLabel(items[0], 0)),
          savedAt: Date.now(), thumb: obThumb(items[0]), objects: serializeScene(items)
        };
        if (wasMany) attachGizmoToSelection();
        try { await Store.set(rec.id, rec); }
        catch (e) { console.error(e); banner('⚠️ Could not save that object — the device may be out of space.'); return false; }
        banner(`“${rec.name}” saved to My objects.`);
        renderLibrary();
        return true;
      }
      function insertFromLibrary(rec) {
        const made = rec.objects.map(objectFromRecord);
        detachGroupPivot();
        const box = new THREE.Box3();
        made.forEach(o => { o.visible = true; o.updateMatrixWorld(true); box.expandByObject(o); });
        const move = freeSpotOnPlate(box);
        made.forEach(o => { o.position.add(move); scene.add(o); objects.push(o); });
        if (made.length === 1 && !made[0].userData.name) made[0].userData.name = rec.name;
        selected = made;
        refreshSelectionVisual(); attachGizmoToSelection();
        saveHistory('Added ' + rec.name); updateStatus(); updateFloatingHUD();
        banner(`Added “${rec.name}”.`);
      }
      async function renderLibrary() {
        const list = document.getElementById('lib-list');
        if (!libReady()) { list.textContent = 'Not available in this browser.'; return; }
        let recs = [];
        try { recs = await Store.all(LIB_PREFIX); } catch (e) { console.error(e); }
        list.textContent = '';
        if (!recs.length) {
          const e = document.createElement('div'); e.className = 'hint'; e.style.textAlign = 'left';
          e.textContent = 'Nothing saved yet. Select something on the plate, give it a name above and press Save.';
          list.appendChild(e); return;
        }
        recs.sort((a, b) => b.savedAt - a.savedAt).forEach(rec => {
          const row = document.createElement('div'); row.className = 'lib-row';
          const img = document.createElement('img'); img.alt = ''; if (rec.thumb) img.src = rec.thumb;
          const label = document.createElement('span'); label.textContent = rec.name;
          const add = document.createElement('button'); add.className = 'mini-btn primary'; add.textContent = 'Add';
          add.onclick = () => insertFromLibrary(rec);
          const del = document.createElement('button'); del.className = 'mini-btn danger'; del.textContent = 'Delete';
          del.onclick = () => { msAsk({ title: 'Delete “' + rec.name + '”?', text: 'It will be removed from My objects. Parts already on the plate stay.', yes: 'Delete', danger: true }).then(yes => { if (yes) Store.del(rec.id).then(renderLibrary); }); };
          row.append(img, label, add, del); list.appendChild(row);
        });
      }

