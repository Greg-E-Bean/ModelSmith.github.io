      // ── Saving scenes ───────────────────────────────────────────────────
      // One format serves the autosave, named versions and My objects. Meshes are
      // stored as raw typed arrays, which IndexedDB copies directly — turning
      // every coordinate into text used to stall the page on dense models.
      //
      // Record kinds: a mesh (the default), 'group' (children nested) and 'sketch'
      // (the drawing itself, so it can still be edited or extruded after loading).
      const SESSION_KEY = 'modelsmith_session_v1';
      let sessionSaveTimer = null;

      function serializeScene(list) {
        return withoutXray(() => (list || objects).map(serializeObject).filter(Boolean));
      }
      function serializeObject(o) {
        o.updateMatrixWorld(true);
        const rec = { name: o.name || '', label: o.userData.name || '', hidden: !o.visible };
        if (o.userData.isSketch) {
          const { msId, ...data } = o.userData;      // ids are per-visit
          return Object.assign(rec, { kind: 'sketch', m: o.matrixWorld.toArray(), data: encodePlain(data) });
        }
        const pos = o.geometry && o.geometry.attributes && o.geometry.attributes.position;
        if (!pos) {
          const kids = (o.children || []).map(serializeObject).filter(Boolean);
          return kids.length ? Object.assign(rec, { kind: 'group', children: kids }) : null;
        }
        if (!o.isMesh) return null;
        const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry;
        const mat = Array.isArray(o.material) ? o.material[0] : o.material;
        return Object.assign(rec, {
          m: o.matrixWorld.toArray(),
          p: g.attributes.position.array,
          c: g.attributes.color ? g.attributes.color.array : null,
          color: mat && mat.color ? mat.color.getHex() : 0xb0b8c8,
          vColors: !!(mat && mat.vertexColors),
          rough: mat && mat.roughness, metal: mat && mat.metalness
        });
      }

      // Sketch data holds THREE vectors, matrices and shapes. Tag them so they
      // come back as the same types rather than as dead plain objects.
      function encodePlain(v) {
        if (v == null || typeof v !== 'object') return v;
        if (v.isVector2 || v.isVector3) return { $v: v.toArray() };
        if (v.isMatrix4) return { $m: v.toArray() };
        if (v instanceof THREE.Shape) return { $s: v.toJSON() };
        if (Array.isArray(v)) return v.map(encodePlain);
        const out = {};
        Object.keys(v).forEach(k => { out[k] = encodePlain(v[k]); });
        return out;
      }
      function decodePlain(v) {
        if (v == null || typeof v !== 'object') return v;
        if (v.$v) return v.$v.length === 2 ? new THREE.Vector2(...v.$v) : new THREE.Vector3(...v.$v);
        if (v.$m) return new THREE.Matrix4().fromArray(v.$m);
        if (v.$s) return new THREE.Shape().fromJSON(v.$s);
        if (Array.isArray(v)) return v.map(decodePlain);
        const out = {};
        Object.keys(v).forEach(k => { out[k] = decodePlain(v[k]); });
        return out;
      }

      // Rebuild one saved record. Also reads the older format (coordinates as
      // plain number lists, already in world space, no 'm').
      function objectFromRecord(rec) {
        let o;
        if (rec.kind === 'group') {
          o = new THREE.Group();
          o.userData.isGroup = true;
          const kids = rec.children.map(objectFromRecord);
          const box = new THREE.Box3();
          kids.forEach(k => { k.updateMatrixWorld(true); box.expandByObject(k); });
          if (!box.isEmpty()) box.getCenter(o.position);
          o.updateMatrixWorld(true);
          kids.forEach(k => attachKeepWorld(k, o));
        } else if (rec.kind === 'sketch') {
          o = buildSketchGroup(decodePlain(rec.data));
          new THREE.Matrix4().fromArray(rec.m).decompose(o.position, o.quaternion, o.scale);
        } else {
          const g = new THREE.BufferGeometry();
          g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rec.p), 3));
          if (rec.c) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(rec.c), 3));
          g.computeVertexNormals();
          o = new THREE.Mesh(g, new THREE.MeshStandardMaterial({
            color: rec.color, vertexColors: !!rec.vColors, side: THREE.DoubleSide,
            roughness: rec.rough == null ? 0.55 : rec.rough, metalness: rec.metal || 0
          }));
          if (rec.m) new THREE.Matrix4().fromArray(rec.m).decompose(o.position, o.quaternion, o.scale);
          else recenterMeshTransform(o);         // so the gizmo sits on the part, not at the origin
          o.castShadow = true; o.receiveShadow = true;
          if (rec.isSketch) o.userData.isSketch = true;
        }
        if (rec.name) o.name = rec.name;
        if (rec.label) o.userData.name = rec.label;
        o.visible = !rec.hidden;
        return o;
      }

      // Cheap fingerprint of everything serializeScene() would write. The 20-second
      // safety timer compares it with the last saved one, so an idle (or Paint-mode)
      // session no longer re-serialises every vertex of every object for nothing.
      let _lastSessionSig = null;
      function sessionSignature() {
        let s = objects.length + '|';
        objects.forEach(o => {
          s += o.uuid + ':' + o.name + ':' + o.visible + ':' + o.matrix.elements.join(',');
          o.traverse(c => {
            const pos = c.geometry && c.geometry.attributes && c.geometry.attributes.position;
            if (!pos) return;
            const col = c.geometry.attributes.color;
            const m = Array.isArray(c.material) ? c.material[0] : c.material;
            s += '#' + c.geometry.uuid + '.' + pos.version + '.' + pos.count + (col ? '.' + col.version : '') + (m && m.color ? '.' + m.color.getHex() : '');
          });
          s += ';';
        });
        return s;
      }
      function autosaveTick() {
        const paintEl = document.getElementById('paint-app');
        if (paintEl && paintEl.style.display !== 'none') return;   // 3D scene can't change while painting
        if (objects.length && sessionSignature() === _lastSessionSig) return;
        saveSession();
      }

      // Set once this visit has put something on the plate. Until then an empty
      // scene means "nothing built yet", not "the user deleted everything", so it
      // must not wipe a session they haven't recovered (or chose not to, for now).
      let _sessionTouched = false;
      let _sessionInfo = null;      // { savedAt, count } of what's stored, for the status line

      function saveSession() {
        try {
          if (!objects.length) { if (_sessionTouched) clearSession(); return; }
          _sessionTouched = true;
          _lastSessionSig = sessionSignature();
          const data = { v: 2, savedAt: Date.now(), objects: serializeScene() };
          const done = () => { _sessionInfo = { savedAt: data.savedAt, count: data.objects.length }; updateSessionStatus(); };
          if (window.Store && Store.available) {
            Store.set(SESSION_KEY, data)
              .then(() => { localStorage.removeItem(SESSION_KEY); done(); })
              .catch(() => { if (saveSessionText(data)) done(); });
          } else if (saveSessionText(data)) done();
        } catch (e) { console.warn('Autosave failed', e); }
      }
      // Last resort when IndexedDB is unavailable: about 5 MB of text.
      function saveSessionText(data) {
        const json = JSON.stringify(data, (k, v) => v instanceof Float32Array ? Array.from(v, x => +x.toFixed(4)) : v);
        try {
          if (json.length <= 4.8 * 1024 * 1024) { localStorage.setItem(SESSION_KEY, json); return true; }
        } catch (e) { /* storage full or blocked */ }
        banner("⚠️ Model too large to auto-save — export to keep it safe.");
        return false;
      }

      function scheduleSessionSave() {
        if (sessionSaveTimer) clearTimeout(sessionSaveTimer);
        sessionSaveTimer = setTimeout(saveSession, 1200);
      }

      // IndexedDB is asynchronous but the callers here are not, so the session is
      // pulled into a small cache as soon as it's available and read synchronously
      // from there. localStorage is still checked as a fallback for anyone whose
      // data hasn't migrated yet.
      let _sessionCache = null;
      function loadSessionData() {
        if (_sessionCache) return _sessionCache;
        try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; }
        catch (e) { return null; }
      }
      function primeSessionCache() {
        if (!(window.Store && Store.available)) return Promise.resolve(null);
        return Store.get(SESSION_KEY).then(raw => {
          // Sessions saved before v1.10 are JSON text; newer ones are objects.
          try { _sessionCache = typeof raw === 'string' ? JSON.parse(raw) : (raw || null); } catch (e) {}
          return _sessionCache;
        }).catch(() => null);
      }

      function restoreSession(data) {
        if (!data || !data.objects) return;
        const loaded = data.objects.map(objectFromRecord);     // build first, so a bad file can't empty the scene
        xrayClearAll();
        detachGroupPivot();
        objects.forEach(o => scene.remove(o));
        selected = []; transformControl.detach();
        objects = loaded;
        objects.forEach(o => scene.add(o));
        historyTimeline = []; historyIndex = -1;
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Recovered your previous session — ${objects.length} object${objects.length!==1?'s':''}.`);
      }

      function clearSession() {
        clearTimeout(sessionSaveTimer);
        _sessionCache = null; _sessionInfo = null; _lastSessionSig = null;
        try { localStorage.removeItem(SESSION_KEY); } catch (e) {}
        if (window.Store && Store.available) Store.del(SESSION_KEY).catch(() => {});
        updateSessionStatus();
      }

      function updateSessionStatus() {
        const el = document.getElementById('session-status');
        if (!el) return;
        const d = !_sessionInfo && loadSessionData();
        const info = _sessionInfo || (d && d.savedAt ? { savedAt: d.savedAt, count: d.objects.length } : null);
        if (!info) { el.textContent = 'No auto-saved session yet.'; return; }
        const secs = Math.round((Date.now() - info.savedAt) / 1000);
        const when = secs < 60 ? 'just now' : secs < 3600 ? `${Math.round(secs/60)} min ago` : `${Math.round(secs/3600)} hr ago`;
        el.textContent = `Auto-saved ${when} · ${info.count} object${info.count !== 1 ? 's' : ''}`;
      }

      // Deep-clone userData for history snapshots WITHOUT destroying THREE.js objects.
      // A plain JSON round-trip turns THREE.Shape / Matrix4 / Vector3 into dead plain
      // objects (losing .getPoints(), etc.), which is why revolve/push-pull/loft broke
      // on a sketch after an undo. Here we copy plain values but keep any object that
      // has a .clone() method (Shapes, matrices, vectors) as a real clone.
      function cloneUserData(ud) {
        const cloneVal = (v) => {
          if (v == null || typeof v !== 'object') return v;
          if (typeof v.clone === 'function') return v.clone();      // THREE.Shape, Matrix4, Vector3, …
          if (Array.isArray(v)) return v.map(cloneVal);
          const out = {};
          for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) out[k] = cloneVal(v[k]);
          return out;
        };
        return cloneVal(ud || {});
      }

      // Copy an object and everything under it. Object3D.clone() shares geometry
      // and materials with the original, so painting one copy would paint both.
      function deepClone(src, copyGeometry) {
        const dst = src.clone();
        const pair = (a, b) => {
          if (a.geometry) b.geometry = copyGeometry(a.geometry);
          if (a.material) b.material = Array.isArray(a.material) ? a.material.map(m => m.clone()) : a.material.clone();
          b.userData = cloneUserData(a.userData);
          a.children.forEach((c, i) => pair(c, b.children[i]));
        };
        pair(src, dst);
        return dst;
      }

      // Undo steps share geometry. Copying every vertex of every object at every
      // step made each edit slower as the scene grew and held up to 60 full copies
      // in memory; now a mesh is copied only when it has changed since the last
      // step. Anything that edits vertices must set needsUpdate (it has to anyway,
      // or the change wouldn't show), which is what bumps the version checked here.
      const _geoSnaps = new WeakMap();      // live geometry -> { sig, snap }
      function geometrySignature(g) {
        const sig = [g.index, g.index && g.index.version];
        Object.keys(g.attributes).forEach(k => sig.push(k, g.attributes[k], g.attributes[k].version));
        return sig;
      }
      function snapshotGeometry(g) {
        const sig = geometrySignature(g), had = _geoSnaps.get(g);
        if (had && had.sig.length === sig.length && had.sig.every((v, i) => v === sig[i])) return had.snap;
        const snap = g.clone();
        _geoSnaps.set(g, { sig, snap });
        return snap;
      }

      // Run fn with X-ray ghosting lifted, so the blue wireframe look is never
      // recorded as an object's real material.
      function withoutXray(fn) {
        const ghosted = objects.filter(o => _xrayOrig.has(o.uuid));
        ghosted.forEach(xrayRestore);
        try { return fn(); } finally { ghosted.forEach(xrayApply); }
      }

      // Is this live object still exactly what the snapshot recorded? Tells undo
      // which parts it can leave alone, and saveHistory when there's nothing to save.
      function sameObject(o, snap) {
        if (o.type !== snap.type || o.visible !== snap.visible || o.name !== snap.name || o.children.length !== snap.children.length) return false;
        const near = (a, b) => { const x = a.toArray(), y = b.toArray(); return [0, 1, 2].every(i => Math.abs(x[i] - y[i]) < 1e-5); };
        if (!near(o.position, snap.position) || !near(o.scale, snap.scale) || Math.abs(o.quaternion.dot(snap.quaternion)) < 1 - 1e-10) return false;
        if (o.geometry && snapshotGeometry(o.geometry) !== snap.geometry) return false;
        if (o.material) {
          const a = [].concat(o.material), b = [].concat(snap.material);
          if (a.length !== b.length || a.some((m, i) => m.type !== b[i].type || (m.color && !m.color.equals(b[i].color)) ||
            ['vertexColors', 'opacity', 'transparent', 'wireframe', 'roughness', 'metalness', 'map', 'side'].some(k => m[k] !== b[i][k]))) return false;
        }
        try { if (JSON.stringify(encodePlain(o.userData)) !== JSON.stringify(encodePlain(snap.userData))) return false; } catch (e) { return false; }
        return o.children.every((c, i) => sameObject(c, snap.children[i]));
      }

      // For things that arrive in a burst, like holding an arrow key: one step for
      // the lot, recorded when it stops.
      let _historySoon = null;
      function saveHistorySoon() { clearTimeout(_historySoon); _historySoon = setTimeout(saveHistory, 450); }

      function saveHistory(label) {
        checkPartsSoon();
        updateGridExtent();
        // If a group pivot is active, release it first so every object's transform
        // is expressed in world/scene space before we snapshot, then rebuild it.
        const hadPivot = !!groupPivot;
        if (hadPivot) detachGroupPivot();
        if (objects.length) _sessionTouched = true;
        clearTimeout(_historySoon); _historySoon = null;

        // A click that changed nothing shouldn't cost an extra press of Undo.
        const now = historyTimeline[historyIndex];
        if (now && !label && withoutXray(() => now.length === objects.length && objects.every((o, i) => sameObject(o, now[i])))) {
          if (hadPivot && selected.length > 1) attachGizmoToSelection();
          return;
        }

        if (historyIndex < historyTimeline.length - 1) { historyTimeline = historyTimeline.slice(0, historyIndex + 1); }
        objects.forEach(stableId);   // give each object an identity that survives clone()
        const snapshot = withoutXray(() => objects.map(o => deepClone(o, snapshotGeometry)));
        snapshot.forEach(o => setEmissive(o, 0x000000));   // not the selection glow either
        // Carry a label and a small preview alongside the objects, so the history
        // panel can show what each step was. Non-enumerable-ish extras on the array
        // keep the rest of the restore path untouched.
        snapshot.label = label || describeChange(historyTimeline[historyIndex], snapshot);
        snapshot.at = Date.now();
        snapshot.thumb = null;
        historyTimeline.push(snapshot);
        if (historyTimeline.length > HISTORY_LIMIT) historyTimeline.shift();
        // Work out what this step changed while both snapshots are to hand; the
        // render loop uses it to ring the affected areas on the thumbnail.
        _thumbWanted = snapshot;
        _thumbMarks = changedObjects(historyTimeline[historyTimeline.length - 2], snapshot);
        historyIndex = historyTimeline.length - 1;

        if (hadPivot && selected.length > 1) attachGizmoToSelection();
        scheduleSessionSave();   // keep the crash-recovery copy fresh
        renderHistoryPanel();
      }

      // Work out a readable label by diffing against the previous snapshot, so the
      // many saveHistory() calls don't each have to say what they did.
      function describeChange(prev, next) {
        if (!prev) return 'Start';
        const nameOf = (o) => o.userData.name || o.name || (o.userData.isSketch ? 'sketch' : o.type === 'Group' ? 'group' : 'part');
        const some = (list, verb) => verb + ' ' + (list.length === 1 ? nameOf(list[0]) : list.length + ' parts');
        const { added, removed } = changedObjects(prev, next);
        if (added.length && removed.length) return some(added, 'Made');
        if (added.length) return some(added, 'Added');
        if (removed.length) return some(removed, 'Deleted');
        const was = new Map(prev.map(o => [o.userData.msId, o])), what = {};
        next.forEach(o => {
          const p = was.get(o.userData.msId); if (!p) return;
          const kind = shapeDiffers(p, o) ? 'Changed' : p.visible !== o.visible ? (o.visible ? 'Showed' : 'Hid') : p.name !== o.name || p.userData.name !== o.userData.name ? 'Renamed'
            : p.scale.distanceTo(o.scale) > 1e-5 ? 'Resized' : Math.abs(p.quaternion.dot(o.quaternion)) < 1 - 1e-9 ? 'Turned'
            : p.position.distanceTo(o.position) > 1e-5 ? 'Moved' : p.material && !Array.isArray(p.material) && p.material.color && !p.material.color.equals(o.material.color) ? 'Coloured' : null;
          if (kind) (what[kind] = what[kind] || []).push(o);
        });
        const kinds = Object.keys(what);
        return kinds.length === 1 ? some(what[kinds[0]], kinds[0]) : 'Edited';
      }
      function shapeDiffers(a, b) { return a.geometry !== b.geometry || a.children.length !== b.children.length || a.children.some((c, i) => shapeDiffers(c, b.children[i])); }

      // Render the live scene into a small square preview for the history list.
      // The WebGL canvas is created without preserveDrawingBuffer, so its pixels
      // are only readable immediately after a draw — we therefore grab the thumb
      // inside the render loop rather than straight away, and patch it into the
      // snapshot once it arrives.
      let _thumbWanted = null;   // the snapshot awaiting its preview
      let _thumbMarks = null;    // { added, removed } for that snapshot's glow
      // three.js assigns a fresh uuid on clone(), so snapshots can't be diffed by
      // uuid — every object would look both added and removed. We stamp our own id
      // into userData instead, which cloneUserData carries across faithfully.
      let _msIdSeq = 0;
      function stableId(obj) {
        if (!obj.userData) obj.userData = {};
        if (!obj.userData.msId) obj.userData.msId = 'ms' + (++_msIdSeq);
        return obj.userData.msId;
      }

      // Work out which objects appeared or vanished between two snapshots, so the
      // thumbnail can highlight them. Frame-diffing would be wrong here: orbiting
      // the camera changes every pixel without changing the model.
      function changedObjects(prev, next) {
        const key = o => (o.userData && o.userData.msId) || o.uuid;
        const prevIds = new Set((prev || []).map(key));
        const nextIds = new Set((next || []).map(key));
        const added = (next || []).filter(o => !prevIds.has(key(o)));
        const removed = (prev || []).filter(o => !nextIds.has(key(o)));
        return { added, removed };
      }


      // Ring the region an object occupies, so the history thumb shows at a glance
      // what this step added (green) or removed (red).
      // Trace the silhouette of the objects that changed, rather than boxing them.
      // We re-render just those objects to an offscreen target, read back which
      // pixels they cover, and outline that shape — so the highlight follows the
      // actual item (as the paint side's glow does) instead of drawing a rectangle
      // around empty space.
      function silhouetteMask(objs, S) {
        if (!objs || !objs.length || !renderer) return null;
        try {
          const rt = new THREE.WebGLRenderTarget(S, S);
          const stencil = new THREE.Scene();
          const flat = new THREE.MeshBasicMaterial({ color: 0xffffff });
          const clones = [];
          objs.forEach(o => {
            if (!o.geometry) return;
            const m = new THREE.Mesh(o.geometry, flat);
            m.position.copy(o.position); m.quaternion.copy(o.quaternion); m.scale.copy(o.scale);
            stencil.add(m); clones.push(m);
          });
          if (!clones.length) { rt.dispose(); return null; }
          const prevTarget = renderer.getRenderTarget();
          const prevClear = renderer.getClearColor(new THREE.Color()).clone();
          const prevAlpha = renderer.getClearAlpha();
          renderer.setRenderTarget(rt);
          renderer.setClearColor(0x000000, 1);
          renderer.clear();
          renderer.render(stencil, camera);
          const buf = new Uint8Array(S * S * 4);
          renderer.readRenderTargetPixels(rt, 0, 0, S, S, buf);
          renderer.setRenderTarget(prevTarget);
          renderer.setClearColor(prevClear, prevAlpha);
          rt.dispose(); flat.dispose();

          // readRenderTargetPixels gives bottom-up rows; flip to match the canvas
          const mask = new Uint8Array(S * S);
          let any = false;
          for (let y = 0; y < S; y++) {
            for (let x = 0; x < S; x++) {
              const src = ((S - 1 - y) * S + x) * 4;
              if (buf[src] > 40) { mask[y * S + x] = 1; any = true; }
            }
          }
          return any ? mask : null;
        } catch (e) { return null; }
      }

      // Outline a mask on the thumbnail, matching the paint side's change-glow look.
      function glowMask(g, mask, S, rgb) {
        const k = S / 40;
        const R = Math.max(1, Math.round(1.4 * k));
        const grown = new Uint8Array(S * S);
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          if (!mask[y * S + x]) continue;
          for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
            if (dx * dx + dy * dy > R * R) continue;
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && ny >= 0 && nx < S && ny < S) grown[ny * S + nx] = 1;
          }
        }
        const edge = [];
        for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
          const p = y * S + x;
          if (!grown[p]) continue;
          const l = x > 0 && grown[p - 1], r = x < S - 1 && grown[p + 1];
          const u = y > 0 && grown[p - S], d = y < S - 1 && grown[p + S];
          if (!l || !r || !u || !d) edge.push(p);
        }
        if (!edge.length) return;
        const stamp = (colour, thick, alpha) => {
          const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
          const cx = cv.getContext('2d');
          const im = cx.createImageData(S, S);
          const put = (x, y) => {
            if (x < 0 || y < 0 || x >= S || y >= S) return;
            const i = (y * S + x) * 4;
            im.data[i] = colour[0]; im.data[i+1] = colour[1]; im.data[i+2] = colour[2]; im.data[i+3] = 255;
          };
          for (const p of edge) {
            const x = p % S, y = (p / S) | 0;
            put(x, y);
            if (thick) { put(x-1,y); put(x+1,y); put(x,y-1); put(x,y+1); }
          }
          cx.putImageData(im, 0, 0);
          g.save(); g.globalAlpha = alpha; g.drawImage(cv, 0, 0); g.restore();
        };
        stamp([8, 10, 14], true, 0.5);
        stamp(rgb, false, 1);
      }

      function grabThumbNow(marks) {
        try {
          if (!renderer) return null;
          const src = renderer.domElement;
          if (!src.width || !src.height) return null;
          const S = 48;
          const c = document.createElement('canvas');
          c.width = S; c.height = S;
          const g = c.getContext('2d');
          g.fillStyle = '#181514'; g.fillRect(0, 0, S, S);
          const s = Math.min(src.width, src.height);
          g.drawImage(src, (src.width - s) / 2, (src.height - s) / 2, s, s, 0, 0, S, S);
          if (marks) {
            // Added objects are still in the scene, so their silhouette can be
            // rendered. Removed ones are gone — fall back to projecting the
            // bounding box of the copy held in the previous snapshot.
            const addMask = silhouetteMask(marks.added, S);
            if (addMask) glowMask(g, addMask, S, [45, 212, 160]);
            const remMask = silhouetteMask(marks.removed, S);
            if (remMask) glowMask(g, remMask, S, [245, 101, 101]);
          }
          return c.toDataURL('image/png');
        } catch (e) { return null; }
      }
      // Called from the render loop right after renderer.render(), while the
      // drawing buffer still holds this frame. Tracks the snapshot by identity so
      // it stays correct even when the timeline shifts at its cap.
