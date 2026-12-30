
    // ═══════════════════════════════════════════════════════════════════════════
    //   CORE ARCHITECTURE & STATE MANAGEMENT
    // ═══════════════════════════════════════════════════════════════════════════
    const Builder = (function() {
      let scene, camera, renderer, grid, controls, transformControl;
      let currentGridSize = 300; // grows automatically as bigger objects are added
      let objects = [];
      let selected = []; 
      let sketchLayerCount = 0;
      let clipboard = null;   // stored geometry/material for copy → paste
      let lastImage3DFile = null;   // remembers the last image for Image→3D re-generation
      let multiSelectMode = false;   // when on, plain clicks add/remove from the selection
      let shiftHeld = false;         // Shift key currently down (aspect-lock while sketching/scaling)
      let aspectLock3D = false;      // touch toggle equivalent of holding Shift
      let groupPivot = null;         // invisible anchor the gizmo drives when 2+ objects are selected
      let snapEnabled = false;       // face-snapping: dragged objects snap flush to others
      let centerSnapEnabled = false; // centre/inline snapping: line up object middles
      let _dragTruePos = null;       // true unsnapped position tracked during a gizmo drag
      let _scaleStart = null;        // object scale captured at drag start, for Shift-uniform scaling
      const SNAP_DIST = 3;           // world-mm proximity that triggers a snap
      let pivotPrevMatrix = null;    // last pivot world matrix, to compute per-frame deltas
      let movePivot = null;          // invisible, never-rotated proxy the Move gizmo drives —
                                      // keeps the arrows world-axis-aligned no matter the
                                      // real object's own rotation, so "up" always means +Z
      let moveGizmoTarget = null;    // the real object/groupPivot the move proxy is puppeting
      const movePivotLastPos = new THREE.Vector3();
      
      let historyTimeline = [];
      let historyIndex = -1;
      const HISTORY_LIMIT = 60;   // how many steps the history panel keeps
      let currentMode = 'select'; 
      let isMouseDown = false;

      let activeSketch = {
        plane: new THREE.Plane(new THREE.Vector3(0,0,1), 0),
        origin: new THREE.Vector3(), u: new THREE.Vector3(), v: new THREE.Vector3(), n: new THREE.Vector3(),
        gridVisual: null,
        segments: [], 
        tempPoints: [], 
        arcStage: 0, 
        visualizerGroup: new THREE.Group(),
        tool: null,
        isSnapped: false,
        undoStack: [],   // snapshots of `segments` before each drawn element (for sketch undo)
        redoStack: []
      };

      let sculptBrush = {
        type: 'add',
        radius: 15,
        intensity: 3,
        ring: null   // circular cursor showing brush footprint on the surface
      };

      let sliceState = {
        armed: false,
        // Rotation of the cut plane about each of the three build-plate axes
        // (X = left/right, Y = forward/back, Z = up/down — see computeSliceNormal).
        // At all-zero the plane is flat, i.e. a horizontal cut.
        rotX: 0, rotY: 0, rotZ: 0,
        offset: 0,
        keep: 'both',
        planeHelper: null,
        dragging: false,     // true while the plane itself is being dragged
        customNormal: null   // set when the plane is rotated by hand
      };

      let pushDir = 'pull';   // 'pull' = extrude along +normal, 'push' = along -normal

      // Edge rounding (see 07 and 09)
      let filletState = {
        mesh: null, topo: null,   // the solid being worked on and its analysed edges
        edges: [],                // = topo.edges
        picked: new Set(),        // indices into edges[]
        hovered: -1, hoverSet: null,
        profile: 'round',         // or 'chamfer'
        max: 0,                   // largest size that fits the picks
        preview: null,            // { mesh, of, geo, key } while a result is being shown
        lineGroup: null
      };

      let paintMode = 'brush';        // 'brush' = freehand radius paint, 'face' = flood one face, 'object' = whole mesh
      let paintColor = '#c2895f';     // current paint colour
      let paintBrushSize = 6;         // world-mm radius of the paint brush
      let paintOpacity = 1;           // 0..1 — brush opacity (lower builds up gradually)
      let paintStroke = { active: false, mesh: null, lastWorld: null };  // tracks an in-progress brush drag

      // Ruler / measuring tool state — never touches `objects`, so it can't be
      // selected, exported, or undone; it's purely a visual guide.
      let measureState = { p1: null, p2: null, marker1: null, marker2: null, line: null, preview: null, label: null };

      // Direct face push/pull: click any flat face on a solid (tessellated into
      // many triangles or not) to select it, then Apply extends/insets it.
      // Push/pull can hold several picked faces at once. Each entry is
      // {mesh, triIndex, highlightMesh}. Applying push/pull acts on all of them.
      let pushPullFaceState = { faces: [] };

      const raycaster = new THREE.Raycaster();
      const mouse = new THREE.Vector2();
      const lastPointerScreen = { x: 0, y: 0 };   // for positioning the length overlay
      let dimTypedActive = false;                  // true while the length box has a typed value

      function start() {
        // Default Euler order for every new object's .rotation is 'ZYX' instead
        // of three.js's usual 'XYZ'. This matters for the Rotate HUD: with 'ZYX'
        // the Z angle is applied first, about the untouched world Z axis, and X/Y
        // (roll/pitch) are layered on top of that afterwards — so editing the Z
        // field always spins the object about true world-up, no matter what its
        // current tilt is. With the default 'XYZ' order, Z would be the *last*
        // rotation applied, about whatever direction the object's own local Z
        // axis had already been tilted to — i.e. it'd follow the shape instead
        // of staying vertical, which was the actual bug.
        THREE.Euler.DefaultOrder = 'ZYX';

        const container = document.getElementById('bld-viewport');
        scene = new THREE.Scene(); scene.background = new THREE.Color(0x1f1c1a);
        // Soft vertical backdrop (lighter at the horizon) instead of a flat void.
        try {
          const bgc = document.createElement('canvas'); bgc.width = 4; bgc.height = 256;
          const bx = bgc.getContext('2d'); const gr = bx.createLinearGradient(0, 0, 0, 256);
          gr.addColorStop(0, '#2b2623'); gr.addColorStop(1, '#171413');
          bx.fillStyle = gr; bx.fillRect(0, 0, 4, 256);
          const bt = new THREE.CanvasTexture(bgc); bt.magFilter = THREE.LinearFilter; bt.minFilter = THREE.LinearFilter;
          scene.background = bt;
        } catch (e) {}

        camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 1, 2000);
        // Z is the app's vertical (up/down) axis; X is left/right, Y is forward/back.
        camera.up.set(0, 0, 1);
        camera.position.set(120, -160, 130);   // front-right 3/4 view, matching the view cube's home

        renderer = new THREE.WebGLRenderer({ antialias: true });
        renderer.setSize(container.clientWidth, container.clientHeight);
        renderer.shadowMap.enabled = true;
        container.appendChild(renderer.domElement);

        controls = new THREE.OrbitControls(camera, renderer.domElement);
        // Any camera movement (orbit, pan, zoom, and the damping tail-off) needs
        // frames, so ask for them explicitly now that the loop idles when still.
        controls.addEventListener('change', () => { if (window.invalidateView3D) window.invalidateView3D(); });
        controls.enableDamping = true; controls.dampingFactor = 0.05;
        controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.PAN };
        // One-finger touch is left free for the app's own tools (select, drag,
        // sketch, sculpt, paint, fillet-pick, measure) — same idea as LEFT being
        // null above. Two fingers pinch-zoom and rotate the camera.
        controls.touches = { ONE: null, TWO: THREE.TOUCH.DOLLY_ROTATE };

        transformControl = new THREE.TransformControls(camera, renderer.domElement);
        transformControl.setSpace('world'); 
        movePivot = new THREE.Object3D(); movePivot.visible = false; scene.add(movePivot);
        transformControl.addEventListener('dragging-changed', e => { 
          controls.enabled = !e.value;
          invalidate();
          // Track when the slice plane itself is the thing being dragged.
          sliceState.dragging = e.value && transformControl.object === sliceState.planeHelper;
          if (e.value) {
            // starting a drag — seed the true position from where the object is now
            _dragTruePos = moveGizmoTarget ? moveGizmoTarget.position.clone() : null;
            // Remember the scale at grab time so Shift-uniform scaling can measure
            // which axis the user pulled and mirror it onto the others.
            const so = transformControl.object;
            _scaleStart = so ? so.scale.clone() : null;
          } else {
            _dragTruePos = null;   // drag ended; snapped position (if any) is committed
            _scaleStart = null;
            saveHistory();
          }
        });
        transformControl.addEventListener('change', updateFloatingHUD);
        // Move gizmo always drives `movePivot`, which never rotates — so its
        // arrows stay locked to true world X/Y/Z no matter how the selected
        // object is oriented. Each frame we take however far the proxy moved
        // and apply that same world-space delta straight to the real object's
        // position, leaving its rotation untouched. Face snapping (below)
        // then nudges the real object, and we resync the (invisible) proxy
        // back onto it so next frame's delta is measured correctly again.
        transformControl.addEventListener('objectChange', () => {
          invalidate();
          if (moveGizmoTarget && transformControl.object === movePivot) {
            // Stability guard: if the thing we're puppeting was removed from the
            // scene (deleted, sliced, replaced by a boolean) mid-interaction, stop
            // rather than write to a detached object and corrupt state.
            if (moveGizmoTarget !== groupPivot && !moveGizmoTarget.parent) {
              transformControl.detach(); moveGizmoTarget = null; _dragTruePos = null; return;
            }
            const delta = movePivot.position.clone().sub(movePivotLastPos);
            // Accumulate the drag on the object's TRUE, unsnapped position. Snapping
            // then computes a fresh offset from that each frame instead of stacking
            // on top of the previous frame's snap — which is what made the object
            // fight the finger and dodge, especially on touch where frames jump.
            if (!_dragTruePos) _dragTruePos = moveGizmoTarget.position.clone();
            _dragTruePos.add(delta);
            moveGizmoTarget.position.copy(_dragTruePos);
            if ((snapEnabled || centerSnapEnabled) && transformControl.getMode() === 'translate') applyObjectSnap();
            // proxy follows the true position so next delta is measured cleanly
            movePivot.position.copy(_dragTruePos);
            movePivotLastPos.copy(movePivot.position);
          } else if ((snapEnabled || centerSnapEnabled) && transformControl.getMode() === 'translate') {
            applyObjectSnap();
          }
          // Shift-uniform scaling: in scale mode, when Shift is held (or the toggle is
          // on), whichever axis the user drags is mirrored onto the other two so the
          // object grows evenly and keeps its proportions.
          if (transformControl.getMode() === 'scale' && (shiftHeld || aspectLock3D) && _scaleStart) {
            const o = transformControl.object;
            if (o && o.scale) {
              // Find the axis that changed most relative to its starting value.
              const rx = o.scale.x / (_scaleStart.x || 1);
              const ry = o.scale.y / (_scaleStart.y || 1);
              const rz = o.scale.z / (_scaleStart.z || 1);
              // Pick the ratio furthest from 1 — that's the one the user is pulling.
              let r = rx;
              if (Math.abs(rz - 1) > Math.abs(r - 1)) r = rz;
              if (Math.abs(ry - 1) > Math.abs(rx - 1) && Math.abs(ry - 1) > Math.abs(rz - 1)) r = ry;
              o.scale.set(_scaleStart.x * r, _scaleStart.y * r, _scaleStart.z * r);
              o.updateMatrixWorld(true);
            }
          }
        });
        // Softer reds, greens and blues than the stock arrows
        const tone = { ff0000: 0xd8584f, '00ff00': 0x6fae52, '0000ff': 0x4b86cf, ffff00: 0xd9a441, '00ffff': 0x9aa3ab, ff00ff: 0x9aa3ab };
        transformControl.traverse(o => { const c = o.material && o.material.color; if (c && tone[c.getHexString()] !== undefined) c.setHex(tone[c.getHexString()]); });
        scene.add(transformControl);

        const ambLight = new THREE.AmbientLight(0xffffff, 0.5); scene.add(ambLight);
        const dirLight = new THREE.DirectionalLight(0xffffff, 0.8); dirLight.position.set(100, 50, 200); scene.add(dirLight);
        setupDisplayEngine(ambLight, dirLight);

        // The build plate is the horizontal (X/Y) plane at Z=0. GridHelper is
        // authored lying flat in the X/Z plane by default, so tip it up onto X/Y.
        grid = new THREE.GridHelper(300, 30, 0x7d5a44, 0x3d3530); scene.add(grid);
        grid.rotation.x = Math.PI / 2;
        grid.material.opacity = 0.5; grid.material.transparent = true;
        currentGridSize = 300;

        const pMat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, visible: false });   // only there to be tapped
        activeSketch.gridVisual = new THREE.Mesh(new THREE.PlaneGeometry(200, 200, 20, 20), pMat);
        const sketchGrid = new THREE.GridHelper(200, 20, 0xa9c4e4, 0x86a3c6);
        sketchGrid.rotation.x = Math.PI / 2; sketchGrid.material.transparent = true; sketchGrid.material.opacity = 0.45; sketchGrid.raycast = () => {};
        activeSketch.gridVisual.add(sketchGrid);
        activeSketch.gridVisual.visible = false; scene.add(activeSketch.gridVisual);
        scene.add(activeSketch.visualizerGroup);

        // Slice plane visual (orange), hidden until armed
        const sliceMat = new THREE.MeshBasicMaterial({ color: 0xf5a623, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false });
        sliceState.planeHelper = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), sliceMat);
        const sliceEdge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(1,1)), new THREE.LineBasicMaterial({ color: 0xf5a623 }));
        sliceState.planeHelper.add(sliceEdge);
        sliceState.planeHelper.visible = false;
        scene.add(sliceState.planeHelper);

        // Sculpt brush ring cursor — a flat ring of unit radius (scaled to brush
        // size) that we lay tangent to the surface under the pointer so you can
        // see exactly where and how big the brush footprint is.
        const ringGeo = new THREE.RingGeometry(0.92, 1.0, 48);
        const ringMat = new THREE.MeshBasicMaterial({ color: 0x2dd4a0, side: THREE.DoubleSide, transparent: true, opacity: 0.9, depthTest: false });
        sculptBrush.ring = new THREE.Mesh(ringGeo, ringMat);
        sculptBrush.ring.renderOrder = 999;
        sculptBrush.ring.visible = false;
        scene.add(sculptBrush.ring);

        renderer.domElement.addEventListener('pointerdown', onPointerDown);
        renderer.domElement.addEventListener('pointermove', onPointerMove);
        renderer.domElement.addEventListener('pointerup', onPointerUp);
        window.addEventListener('keydown', onKeyDown);
        // Track Shift globally so sketch shapes and the scale gizmo can lock aspect
        // ratio while it's held (mirrors the paint studio's Shift behaviour).
        window.addEventListener('keydown', e => { if (e.key === 'Shift') shiftHeld = true; });
        window.addEventListener('keyup',   e => { if (e.key === 'Shift') shiftHeld = false; });
        window.addEventListener('blur',    () => { shiftHeld = false; });
        renderer.domElement.addEventListener('contextmenu', e => e.preventDefault());

        setupDOMEvents(); 
        saveHistory(); 
        animate(); 
        updateStatus();
        setActiveTool('select');   // set up initial panel visibility
        restoreUploadedFonts();    // bring back any fonts the user uploaded before

        // Crash recovery: if a previous session was auto-saved, offer to restore it.
        // Do this after init so the scene/renderer exist. We don't auto-clobber an
        // (empty) fresh scene's save until the user decides.
        // Wait for the database read before deciding whether there's anything to
        // recover — otherwise a session stored in IndexedDB would look absent.
        primeSessionCache().then(() => offerSessionRecovery());
        function offerSessionRecovery() {
        const savedSession = loadSessionData();
        if (savedSession && savedSession.objects && savedSession.objects.length) {
          const secs = Math.round((Date.now() - (savedSession.savedAt||Date.now()))/1000);
          const when = secs < 90 ? 'a moment ago' : secs < 3600 ? `about ${Math.round(secs/60)} minutes ago` : `about ${Math.round(secs/3600)} hours ago`;
          setTimeout(() => {
            // Autosave may have run while we waited, if they started building straight away.
            if (_sessionTouched) return;
            const n = savedSession.objects.length;
            // Saying no keeps it on disk until something new is built, so a mis-tap
            // doesn't lose the work for good.
            msAsk({ title: 'Carry on where you left off?', text: `Your last session was saved ${when}, with ${n} part${n !== 1 ? 's' : ''} on the plate.`, yes: 'Restore it', no: 'Start fresh' }).then(yes => {
              if (yes && !_sessionTouched) restoreSession(savedSession);
              updateSessionStatus();
            });
          }, 400);
        }
        }

        // Periodic safety save, plus a final save when the tab is hidden/closed
        // (covers iOS swipe-away and browser crashes reasonably well).
        setInterval(autosaveTick, 20000);
        document.addEventListener('visibilitychange', () => { if (document.hidden) saveSession(); });
        window.addEventListener('pagehide', saveSession);
        window.addEventListener('beforeunload', saveSession);

        banner("Systems Initialized. Ready to build.");
      }

      // Render loop.
      //
      // Previously this rendered the 3D scene ~60 times a second no matter what —
      // including the entire time you were working in the 2D studio, and while the
      // app sat in the background. On a tablet that's a constant drain for no
      // benefit. Now it skips the work when the 3D view isn't actually on screen,
      // and idles at a low tick rate when nothing is moving, waking instantly on any
      // interaction.
      // Kept as a hook so callers can signal "something changed" — it also forces a
      // resize/redraw when returning from the 2D studio.
      function invalidate() { _needsRender = true; _shadowsDirty = true; }
      let _needsRender = true;
      window.invalidate3D = invalidate;

      function animate() {
        requestAnimationFrame(animate);
        // Not visible? Do nothing at all.
        if (document.hidden) return;
        const paintEl = document.getElementById('paint-app');
        if (paintEl && paintEl.style.display !== 'none') return;

        const now = performance.now();
        stepCameraTween(now);
        if (controls && controls.update()) _needsRender = true;   // orbit / damping tail
        if (sliceState.armed) { updateSlicePlaneHelper(); _needsRender = true; }
        if (_thumbWanted) _needsRender = true;

        // On-demand drawing: every frame while something is happening, a 4 fps
        // heartbeat otherwise (which also catches any change that forgot to ask
        // for a redraw). Resizes redraw immediately (see the ResizeObserver),
        // which was the real cause of the old "blank viewport" problem.
        const active = now < _activeUntil;
        if (!_needsRender && !active && now - _lastRender < 250) { _lastFrameAt = 0; return; }
        adaptResolution(now);
        renderFrame(now);
      }

      // ══ Display engine (v1.9) ═══════════════════════════════════════════════
      // Everything that decides how the 3D view looks and how often it draws:
      //  • adaptive quality — full effects on a desktop, scaled back on a tablet,
      //    and the pixel ratio nudged down/up automatically if frames get slow;
      //  • studio lighting: soft shadows onto the plate, image-based reflections
      //    (generated here, so it stays fully offline) and a hemisphere fill;
      //  • crisp feature-edge outlines, a hover highlight and a live size box;
      //  • on-demand rendering: full frame rate while you interact, a slow 4 fps
      //    heartbeat when nothing is happening, nothing at all when hidden.
      const DISPLAY_KEY = 'modelsmith_display_v1';
      const display = Object.assign(
        { quality: 'auto', shadows: true, reflections: true, edges: true, hover: true, sizebox: true, faults: true },
        (() => { try { return JSON.parse(localStorage.getItem(DISPLAY_KEY) || '{}') || {}; } catch (e) { return {}; } })()
      );
      function saveDisplay() { try { localStorage.setItem(DISPLAY_KEY, JSON.stringify(display)); } catch (e) {} }

      // iPadOS reports itself as a Mac, so "Mac + multi-touch" means iPad.
      const IS_TABLET = ((navigator.maxTouchPoints || 0) > 0 && /iPad|iPhone|Android/.test(navigator.userAgent)) ||
        ((navigator.maxTouchPoints || 0) > 1 &&
         ((window.matchMedia && matchMedia('(pointer: coarse)').matches) || /Macintosh/.test(navigator.userAgent)));
      const DEVICE_DPR = window.devicePixelRatio || 1;
      const QUALITY = {
        high:     { dprMax: Math.min(DEVICE_DPR, 2),   shadowSize: 2048, edgeTriLimit: 160000 },
        balanced: { dprMax: Math.min(DEVICE_DPR, 1.5), shadowSize: 1024, edgeTriLimit: 90000 },
        saver:    { dprMax: 1,                         shadowSize: 1024, edgeTriLimit: 40000 }
      };
      function qualityTier() {
        if (display.quality !== 'auto') return display.quality;
        return IS_TABLET ? 'balanced' : 'high';
      }
      function qualityCfg() { return QUALITY[qualityTier()] || QUALITY.high; }
      let _dpr = 1;               // current (possibly adapted) pixel ratio
      const _frameTimes = [];      // recent frame intervals while actively drawing

      let _plate = null, _keyLight = null, _ambLight = null, _hemiLight = null, _envTex = null, _shadowCatcher = null;
      let _shadowsDirty = true, _lastShadowAt = 0;
      let _activeUntil = 0, _lastRender = 0, _lastFrameAt = 0;

      // Anything that edits the scene calls invalidate(); camera-only motion
      // calls invalidateView() so shadows aren't recomputed just for orbiting.
      function invalidateView() { _needsRender = true; }
      window.invalidateView3D = invalidateView;
      function kickActive(ms) { _activeUntil = Math.max(_activeUntil, performance.now() + (ms || 1200)); }

      function applyPixelRatio(v) {
        const cfg = qualityCfg();
        _dpr = Math.max(1, Math.min(cfg.dprMax, v));
        if (Math.abs(renderer.getPixelRatio() - _dpr) > 0.01) {
          renderer.setPixelRatio(_dpr);
          const c = document.getElementById('bld-viewport');
          renderer.setSize(c.clientWidth, c.clientHeight);
          _needsRender = true;
        }
      }

      // A small procedural "photo studio": dark room, one big overhead softbox,
      // a warm key panel and a cool fill. Pre-filtered once into an environment
      // map, which is what gives surfaces their soft reflections and form.
      function buildStudioEnvironment() {
        try {
          const pm = new THREE.PMREMGenerator(renderer);
          const env = new THREE.Scene();
          const room = new THREE.Mesh(new THREE.BoxGeometry(10, 10, 10),
            new THREE.MeshBasicMaterial({ color: 0x1c2027, side: THREE.BackSide }));
          env.add(room);
          const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshBasicMaterial({ color: 0x0c0d10 }));
          floor.position.z = -4.9; env.add(floor);
          const panel = (w, h, x, y, z, k, hex) => {
            const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: hex, side: THREE.DoubleSide }));
            m.material.color.multiplyScalar(k);
            m.position.set(x, y, z); m.up.set(0, 0, 1); m.lookAt(0, 0, 0); env.add(m);
          };
          panel(6, 4, 0, 0, 4.9, 0.95, 0xffffff);     // overhead softbox
          panel(3, 4, 4.9, -2.5, 1.5, 1.1, 0xfff0dd); // warm key
          panel(3, 3, -4.9, 2, 1, 0.55, 0xd8e6ff);     // cool fill
          panel(8, 1, 0, 4.9, 0.5, 0.45, 0xffffff);    // rim strip
          const rt = pm.fromScene(env, 0.035);
          pm.dispose();
          env.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
          return rt.texture;
        } catch (e) { console.warn('Studio environment unavailable', e); return null; }
      }

      function setupDisplayEngine(ambLight, dirLight) {
        _ambLight = ambLight; _keyLight = dirLight;
        _hemiLight = new THREE.HemisphereLight(0xe4ecff, 0x2a241e, 0.0);
        _hemiLight.position.set(0, 0, 1);
        scene.add(_hemiLight);
        scene.add(_keyLight.target);
        _keyLight.shadow.bias = -0.0004;
        _keyLight.shadow.normalBias = 0.35;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.shadowMap.autoUpdate = false;

        // Invisible plane at the build plate that only shows shadows, so parts
        // read as sitting ON the plate instead of floating over a grid.
        // A slightly lighter, unlit build-plate surface under the grid gives the
        // shadows something to fall on (on the near-black background they were
        // invisible) and makes the printable area obvious at a glance.
        _plate = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
          new THREE.MeshBasicMaterial({ color: 0x25201d, depthWrite: true }));
        _plate.position.z = -0.06; _plate.renderOrder = -2;
        _plate.raycast = () => {}; _plate.userData.isHelper = true;
        scene.add(_plate);
        _shadowCatcher = new THREE.Mesh(new THREE.PlaneGeometry(1, 1),
          new THREE.ShadowMaterial({ opacity: 0.28, depthWrite: false }));
        _shadowCatcher.position.z = -0.03;
        _shadowCatcher.raycast = () => {};
        _shadowCatcher.receiveShadow = true;
        _shadowCatcher.renderOrder = -1;
        _shadowCatcher.userData.isHelper = true;
        scene.add(_shadowCatcher);

        _envTex = buildStudioEnvironment();
        applyDisplaySettings();
        setupDisplayDialog();
        setupTools3D();
        applyPixelRatio(qualityCfg().dprMax);

        // Size changes that aren't window resizes (sidebar drag, panels opening,
        // rotating an iPad) — without this the view stretched until the next
        // window resize. Re-render straight away so the canvas never flashes blank.
        const vp = document.getElementById('bld-viewport');
        if (window.ResizeObserver) {
          new ResizeObserver(() => {
            const w = vp.clientWidth, h = vp.clientHeight;
            if (!w || !h) return;
            camera.aspect = w / h; camera.updateProjectionMatrix();
            renderer.setSize(w, h);
            _needsRender = true; renderFrame(performance.now());
          }).observe(vp);
        }

        // Any real input wakes the loop to full rate for a moment. Plain mouse
        // hovering elsewhere in the UI doesn't — that's where the idle savings are.
        const wake = () => { kickActive(1500); _shadowsDirty = true; };
        ['pointerdown', 'pointerup', 'keydown', 'keyup', 'input', 'change', 'wheel'].forEach(ev =>
          window.addEventListener(ev, wake, { passive: true, capture: true }));
        window.addEventListener('pointermove', e => { if (e.buttons) wake(); }, { passive: true, capture: true });
        // Moving over the view itself keeps frames flowing — tool previews (sketch
        // rubber-band lines, gizmo axis highlights, measure) follow the pointer.
        vp.addEventListener('pointermove', e => { kickActive(350); onHoverMove(e); }, { passive: true });
        vp.addEventListener('pointerleave', () => setHovered(null));
        vp.addEventListener('dblclick', onViewportDoubleClick);

        // Bigger gizmo handles on touch screens — easier to grab with a finger.
        if (IS_TABLET && transformControl.setSize) transformControl.setSize(1.3);
        // Hold Shift while rotating to snap to 15° steps.
        window.addEventListener('keydown', e => { if (e.key === 'Shift' && transformControl.setRotationSnap) transformControl.setRotationSnap(THREE.MathUtils.degToRad(15)); });
        const restoreRot = () => transformControl.setRotationSnap(snap.rotate ? THREE.MathUtils.degToRad(snap.rotate) : null);
        window.addEventListener('keyup',   e => { if (e.key === 'Shift') restoreRot(); });
        window.addEventListener('blur',    restoreRot);

        // While dragging the gizmo, the size tag becomes a live readout of how far
        // the part has moved (or its angles, when rotating).
        transformControl.addEventListener('dragging-changed', e => {
          _dragStartCentre = null; _sizeKey = '';
          if (e.value && selected.length) {
            const bx = new THREE.Box3(); selected.forEach(o => { o.updateMatrixWorld(true); bx.expandByObject(o); });
            if (!bx.isEmpty()) _dragStartCentre = bx.getCenter(new THREE.Vector3());
          }
        });

        controls.dampingFactor = 0.14;     // settles quickly instead of drifting
        controls.rotateSpeed = 0.9;
        controls.zoomSpeed = 1.1;
        controls.screenSpacePanning = true;
      }

      function applyDisplaySettings() {
        const refl = display.reflections && !!_envTex;
        scene.environment = refl ? _envTex : null;
        // Rebalance the lights so the scene is equally bright with or without
        // reflections (the environment contributes a lot of the fill light).
        _ambLight.intensity  = refl ? 0.07 : 0.40;
        _hemiLight.intensity = refl ? 0.24 : 0.28;
        _keyLight.intensity  = refl ? 0.62 : 0.72;
        const sh = display.shadows && qualityTier() !== 'saver';
        renderer.shadowMap.enabled = sh;
        _keyLight.castShadow = sh;
        _shadowCatcher.visible = sh;
        const size = qualityCfg().shadowSize;
        if (_keyLight.shadow.mapSize.x !== size) {
          _keyLight.shadow.mapSize.set(size, size);
          if (_keyLight.shadow.map) { _keyLight.shadow.map.dispose(); _keyLight.shadow.map = null; }
        }
        // Materials must recompile when shadows/environment switch on or off.
        scene.traverse(o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.needsUpdate = true); });
        if (!display.hover) setHovered(null);
        _frameTimes.length = 0;
        applyPixelRatio(qualityCfg().dprMax);
        _shadowsDirty = true; _needsRender = true;
      }
      window.msDisplay = { get: () => Object.assign({}, display),
        set: (k, v) => { display[k] = v; saveDisplay(); applyDisplaySettings(); },
        tier: qualityTier, dpr: () => _dpr,
        debug: () => ({ key: _keyLight, catcher: _shadowCatcher, env: _envTex, edges: edgeGroup }) };


      // ══ Extra 3D tools (v1.10) ══════════════════════════════════════════════
      // ── View cube + standard views ──────────────────────────────────────────
      // A small cube in the corner that turns with the camera. Click a face to
      // look straight at that side; the button underneath goes back to 3/4 view.
      const VIEW_DIRS = {
        top: [0, -0.0015, 1], bottom: [0, -0.0015, -1], front: [0, -1, 0], back: [0, 1, 0],
        right: [1, 0, 0], left: [-1, 0, 0], iso: [0.78, -1, 0.72]
      };
      function setStandardView(name) {
        const d = VIEW_DIRS[name]; if (!d) return;
        const dist = camera.position.distanceTo(controls.target) || 150;
        const dir = new THREE.Vector3(...d).normalize();
        flyCamera(controls.target.clone().addScaledVector(dir, dist), controls.target.clone(), 450);
        banner(name === 'iso' ? '3/4 view.' : name.charAt(0).toUpperCase() + name.slice(1) + ' view.');
      }
      window.msSetView = setStandardView;
      let _cubeFaces = null, _cubeHost = null;
      const CUBE_FACES = [   // name, right axis, up axis (world); normal = right × up
        ['top',    [1, 0, 0],  [0, 1, 0]],  ['bottom', [1, 0, 0], [0, -1, 0]],
        ['front',  [1, 0, 0],  [0, 0, 1]],  ['back',  [-1, 0, 0], [0, 0, 1]],
        ['right',  [0, 1, 0],  [0, 0, 1]],  ['left',  [0, -1, 0], [0, 0, 1]]
      ];
      function buildViewCube() {
        const vp = document.getElementById('bld-viewport');
        _cubeHost = document.createElement('div');
        _cubeHost.className = 'ms-viewcube';
        _cubeHost.innerHTML = '<div class="vc-stage"></div><button class="vc-home" title="3/4 view">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3 4 7.5v9L12 21l8-4.5v-9L12 3Z"/><path d="M4 7.5 12 12l8-4.5M12 12v9"/></svg></button>';
        vp.appendChild(_cubeHost);
        const stage = _cubeHost.querySelector('.vc-stage');
        _cubeFaces = CUBE_FACES.map(([name, r, u]) => {
          const el = document.createElement('button');
          el.className = 'vc-face'; el.textContent = name.toUpperCase(); el.title = name.charAt(0).toUpperCase() + name.slice(1) + ' view';
          el.onclick = (e) => { e.stopPropagation(); setStandardView(name); };
          stage.appendChild(el);
          const R = new THREE.Vector3(...r), U = new THREE.Vector3(...u);
          return { el, R, U, N: new THREE.Vector3().crossVectors(R, U) };
        });
        _cubeHost.querySelector('.vc-home').onclick = (e) => { e.stopPropagation(); setStandardView('iso'); };
        ['pointerdown', 'dblclick'].forEach(ev => _cubeHost.addEventListener(ev, e => e.stopPropagation()));
      }
      const _vcM = new THREE.Matrix4();
      function syncViewCube() {
        if (!_cubeFaces) return;
        const H = 26;   // half size in px
        _vcM.extractRotation(camera.matrixWorldInverse);
        const e = _vcM.elements;   // column-major; view = R * world
        // CSS space = diag(1,-1,1) * view
        const mc = (v) => { const x = e[0] * v.x + e[4] * v.y + e[8] * v.z, y = e[1] * v.x + e[5] * v.y + e[9] * v.z, z = e[2] * v.x + e[6] * v.y + e[10] * v.z; return [x, -y, z]; };
        _cubeFaces.forEach(f => {
          const c0 = mc(f.R), c1 = mc(f.U.clone().negate()), c2 = mc(f.N), t = mc(f.N.clone().multiplyScalar(H));
          f.el.style.transform = `matrix3d(${c0[0]},${c0[1]},${c0[2]},0,${c1[0]},${c1[1]},${c1[2]},0,${c2[0]},${c2[1]},${c2[2]},0,${t[0]},${t[1]},${t[2]},1)`;
          f.el.classList.toggle('facing', c2[2] > 0.92);
        });
      }

      // ── Lay flat ────────────────────────────────────────────────────────────
      // Click the face that should sit on the build plate: the part is turned so
      // that face points straight down, then dropped onto the plate.
      let _layFlatArmed = false;
      function armLayFlat() {
        if (!objects.some(o => !o.userData.isSketch)) return banner('Nothing to lay flat yet.');
        _layFlatArmed = true;
        renderer.domElement.style.cursor = 'crosshair';
        banner('Lay flat — click the face that should sit on the build plate. Esc cancels.');
      }
      function disarmLayFlat(msg) { _layFlatArmed = false; renderer.domElement.style.cursor = ''; if (msg) banner(msg); }
      function onLayFlatPointer(e) {
        if (!_layFlatArmed || e.button !== 0) return;
        e.stopPropagation(); e.preventDefault();
        const r = renderer.domElement.getBoundingClientRect();
        _hoverNdc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        _hoverRay.setFromCamera(_hoverNdc, camera);
        const hit = _hoverRay.intersectObjects(objects.filter(o => o.visible && !o.userData.isSketch), true)[0];
        if (!hit || !hit.face) return disarmLayFlat('No face there — Lay flat cancelled.');
        const root = hoverRoot(hit.object);
        const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, -1));
        root.updateMatrixWorld(true);
        const c = new THREE.Box3().setFromObject(root).getCenter(new THREE.Vector3());
        root.quaternion.premultiply(q);
        root.position.sub(c).applyQuaternion(q).add(c);
        root.updateMatrixWorld(true);
        const b = new THREE.Box3().setFromObject(root);
        root.position.z -= b.min.z;
        root.updateMatrixWorld(true);
        disarmLayFlat();
        selected = [root]; refreshSelectionVisual(); attachGizmoToSelection(); updateFloatingHUD(); updateStatus();
        saveHistory(); invalidate();
        banner('Laid flat on that face and dropped onto the plate.');
      }

      // ── Section view ────────────────────────────────────────────────────────
      // Cut the view (not the model) with a plane to see inside: wall thickness,
      // cavities, inserts. The cut face is filled in the accent colour.
      const section = { on: false, axis: 'z', pos: 0, flip: false, plane: new THREE.Plane(new THREE.Vector3(0, 0, -1), 0) };
      const _capMat = new THREE.MeshBasicMaterial({ color: 0xd9895a, side: THREE.BackSide, clippingPlanes: [section.plane],
        polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
      const _capGroup = new THREE.Group(); _capGroup.userData.isHelper = true;
      const _capMap = new Map();
      function sectionBounds() {
        const b = new THREE.Box3();
        objects.forEach(o => { if (o.visible && !o.userData.isSketch) b.expandByObject(o); });
        if (b.isEmpty()) b.set(new THREE.Vector3(-10, -10, 0), new THREE.Vector3(10, 10, 20));
        return b;
      }
      function updateSectionPlane() {
        const n = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] }[section.axis];
        const s = section.flip ? 1 : -1;
        section.plane.normal.set(n[0] * s, n[1] * s, n[2] * s);
        section.plane.constant = -s * section.pos;   // keeps the side below/behind pos
        _needsRender = true; _shadowsDirty = true;
      }
      function syncSection() {
        renderer.localClippingEnabled = section.on;
        if (!_capGroup.parent) scene.add(_capGroup);
        _capGroup.visible = section.on;
        const planes = section.on ? [section.plane] : null;
        const seen = new Set();
        objects.forEach(root => {
          if (!root.visible || root.userData.isSketch) return;
          root.traverse(m => {
            if (!m.isMesh || !m.geometry || !m.material) return;
            (Array.isArray(m.material) ? m.material : [m.material]).forEach(mt => {
              const has = !!(mt.clippingPlanes && mt.clippingPlanes.length && mt.clippingPlanes[0] === section.plane);
              if (section.on && !has) { mt.clippingPlanes = [section.plane]; mt.clipShadows = true; mt.needsUpdate = true; }
              else if (!section.on && mt.clippingPlanes && mt.clippingPlanes.length) { mt.clippingPlanes = null; mt.needsUpdate = true; }
            });
            if (!section.on) return;
            let cap = _capMap.get(m.uuid);
            if (!cap || cap.geometry !== m.geometry) {
              if (cap) _capGroup.remove(cap);
              cap = new THREE.Mesh(m.geometry, _capMat); cap.matrixAutoUpdate = false; cap.raycast = () => {};
              _capMap.set(m.uuid, cap); _capGroup.add(cap);
            }
            cap.matrix.copy(m.matrixWorld); seen.add(m.uuid);
          });
        });
        _capMap.forEach((cap, id) => { if (!seen.has(id)) { _capGroup.remove(cap); _capMap.delete(id); } });
      }
      function openSectionPanel() {
        const p = document.getElementById('sec-view-panel');
        const on = !p.classList.contains('open');
        p.classList.toggle('open', on);
        section.on = on;
        if (on) {
          const b = sectionBounds();
          const a = section.axis;
          const lo = b.min[a], hi = b.max[a];
          const sl = document.getElementById('sv-pos');
          sl.min = (lo - 1).toFixed(1); sl.max = (hi + 1).toFixed(1); sl.step = Math.max(0.05, (hi - lo) / 400).toFixed(2);
          section.pos = (lo + hi) / 2; sl.value = section.pos;
          document.getElementById('sv-pos-val').textContent = section.pos.toFixed(1) + ' mm';
        }
        [_edgeMat, _edgeMatSel, _edgeMatHover].forEach(m => { m.clippingPlanes = on ? [section.plane] : null; m.needsUpdate = true; });
        updateSectionPlane(); syncSection();
        banner(on ? 'Section view on — drag the slider to move the cut. The model itself is not changed.' : 'Section view off.');
      }
      function wireSectionPanel() {
        const $s = id => document.getElementById(id);
        document.querySelectorAll('#sv-axis .toggle-btn').forEach(b => b.onclick = () => {
          document.querySelectorAll('#sv-axis .toggle-btn').forEach(x => x.classList.toggle('active', x === b));
          section.axis = b.dataset.axis;
          const bb = sectionBounds(), lo = bb.min[section.axis], hi = bb.max[section.axis];
          const sl = $s('sv-pos'); sl.min = (lo - 1).toFixed(1); sl.max = (hi + 1).toFixed(1); sl.step = Math.max(0.05, (hi - lo) / 400).toFixed(2);
          section.pos = (lo + hi) / 2; sl.value = section.pos; $s('sv-pos-val').textContent = section.pos.toFixed(1) + ' mm';
          updateSectionPlane();
        });
        $s('sv-pos').oninput = e => { section.pos = +e.target.value; $s('sv-pos-val').textContent = section.pos.toFixed(1) + ' mm'; updateSectionPlane(); kickActive(300); };
        $s('sv-flip').onclick = () => { section.flip = !section.flip; updateSectionPlane(); };
        $s('sv-close').onclick = () => { if (section.on) openSectionPanel(); };
      }

      // ── Model info ──────────────────────────────────────────────────────────
      // Volume, surface area, size and a print-weight / filament estimate for the
      // selection (or everything), so a part can be costed before slicing.
      const MATERIALS = { PLA: 1.24, PETG: 1.27, TPU: 1.21, 'Nylon PA12': 1.01, ABS: 1.04, ASA: 1.07 };
      function measureObjects(list) {
        let vol = 0, area = 0, tris = 0, open = 0;
        const box = new THREE.Box3();
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
        list.forEach(root => root.traverse(m => {
          if (!m.isMesh || !m.geometry || !m.geometry.attributes.position) return;
          m.updateMatrixWorld(true); box.expandByObject(m);
          const g = m.geometry, p = g.attributes.position, idx = g.index;
          const N = idx ? idx.count : p.count;
          const Q = 1e3, ids = new Map(); let nv = 0; const edge = new Map();
          const vid = (v) => { const k = Math.round(v.x * Q) + ',' + Math.round(v.y * Q) + ',' + Math.round(v.z * Q); let i = ids.get(k); if (i === undefined) { i = nv++; ids.set(k, i); } return i; };
          for (let i = 0; i < N; i += 3) {
            a.fromBufferAttribute(p, idx ? idx.getX(i) : i).applyMatrix4(m.matrixWorld);
            b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1).applyMatrix4(m.matrixWorld);
            c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2).applyMatrix4(m.matrixWorld);
            vol += a.dot(ab.copy(b).cross(c)) / 6;
            area += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
            tris++;
            const va = vid(a), vb = vid(b), vc = vid(c);
            [[va, vb], [vb, vc], [vc, va]].forEach(([x, y]) => { if (x === y) return; const k = x < y ? x * 4194304 + y : y * 4194304 + x; edge.set(k, (edge.get(k) || 0) + 1); });
          }
          edge.forEach(v => { if (v === 1) open++; });
        }));
        return { vol: Math.abs(vol), area, tris, open, size: box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3()) };
      }
      function refreshModelInfo() {
        const $m = id => document.getElementById(id);
        const list = selected.length ? selected : objects.filter(o => o.visible && !o.userData.isSketch);
        if (!list.length) { $m('mi-out').innerHTML = '<div class="mi-empty">Nothing in the scene yet.</div>'; return; }
        const r = measureObjects(list);
        const dens = MATERIALS[$m('mi-mat').value] || 1.24;
        const infill = (+$m('mi-infill').value) / 100;
        const wall = +$m('mi-wall').value;
        const volCm3 = r.vol / 1000;
        // shell (walls + top/bottom) approximated as surface area × wall thickness
        const shell = Math.min(r.vol, r.area * wall) / 1000;
        const printed = shell + Math.max(0, volCm3 - shell) * infill;
        const grams = printed * dens;
        const metres = printed / (Math.PI * 0.0875 * 0.0875) / 100;   // 1.75 mm filament
        $m('mi-infill-val').textContent = Math.round(infill * 100) + '%';
        $m('mi-wall-val').textContent = wall.toFixed(1) + ' mm';
        const row = (k, v, cls) => `<div class="mi-row${cls ? ' ' + cls : ''}"><span>${k}</span><b>${v}</b></div>`;
        $m('mi-out').innerHTML =
          `<div class="mi-scope">${selected.length ? selected.length + ' selected object' + (selected.length > 1 ? 's' : '') : 'Whole scene (' + list.length + ' object' + (list.length > 1 ? 's' : '') + ')'}</div>` +
          row('Size (W × D × H)', `${r.size.x.toFixed(1)} × ${r.size.y.toFixed(1)} × ${r.size.z.toFixed(1)} mm`) +
          row('Volume', `${volCm3.toFixed(2)} cm³`) +
          row('Surface area', `${(r.area / 100).toFixed(1)} cm²`) +
          row('Triangles', r.tris.toLocaleString()) +
          row('Watertight', r.open ? `No — ${r.open} open edge${r.open > 1 ? 's' : ''} (try Fix model)` : 'Yes', r.open ? 'warn' : 'ok') +
          '<div class="mi-sep"></div>' +
          row('Solid weight', `${(volCm3 * dens).toFixed(1)} g`) +
          row('Estimated print', `${grams.toFixed(1)} g · ${metres.toFixed(2)} m`, 'hi');
      }
      function openModelInfo() {
        refreshModelInfo();
        document.getElementById('mi-backdrop').classList.add('open');
        document.getElementById('mi-dialog').classList.add('open');
      }
      function wireModelInfo() {
        const $m = id => document.getElementById(id);
        const sel = $m('mi-mat');
        if (sel && !sel.options.length) Object.keys(MATERIALS).forEach(k => { const o = document.createElement('option'); o.value = k; o.textContent = `${k} (${MATERIALS[k]} g/cm³)`; sel.appendChild(o); });
        ['mi-mat', 'mi-infill', 'mi-wall'].forEach(id => { const el = $m(id); if (el) el.oninput = el.onchange = refreshModelInfo; });
        const close = () => { $m('mi-backdrop').classList.remove('open'); $m('mi-dialog').classList.remove('open'); };
        ['mi-close', 'mi-done', 'mi-backdrop'].forEach(id => { const el = $m(id); if (el) el.onclick = close; });
      }

      // ── Snapping ────────────────────────────────────────────────────────────
      const snap = { move: 0, rotate: 0 };
      function setMoveSnap(mm) {
        snap.move = mm; transformControl.setTranslationSnap(mm || null);
        banner(mm ? `Moves snap to a ${mm} mm grid.` : 'Move snapping off.');
      }
      function setRotateSnap(deg) {
        snap.rotate = deg; transformControl.setRotationSnap(deg ? THREE.MathUtils.degToRad(deg) : null);
        banner(deg ? `Rotation snaps to ${deg}° steps.` : 'Rotation snapping off.');
      }
      window.msTools3D = {
        view: setStandardView, layFlat: armLayFlat, section: openSectionPanel, info: openModelInfo,
        moveSnap: setMoveSnap, rotateSnap: setRotateSnap, snapState: () => Object.assign({}, snap)
      };

      let _emptyCard = null;
      let _emptyClosed = false;       // closed with its ✕: stays away until the next start
      function syncEmptyState() {
        if (!_emptyCard) return;
        if (_emptyClosed && !msLayout.isOn('start')) _emptyClosed = false;   // so View can bring it back
        const empty = !_emptyClosed && activeTool === 'select' && !objects.length && currentMode !== 'sketching';
        if (_emptyCard._shown !== empty) { _emptyCard._shown = empty; _emptyCard.classList.toggle('show', empty); }
      }
      function setupTools3D() {
        const vp0 = document.getElementById('bld-viewport');
        _emptyCard = document.createElement('div');
        _emptyCard.className = 'ms-empty';
        _emptyCard.innerHTML = '<div class="me-card"><b>Start a model</b><span>Add a shape, bring in a scan, or sketch a profile.</span>' +
          '<div class="me-row"><button data-me="box">Cube</button><button data-me="cylinder">Cylinder</button><button data-me="sphere">Sphere</button></div>' +
          '<div class="me-row"><button data-me="import">Import STL / OBJ…</button><button data-me="sketch">Sketch</button><button data-me="more">More shapes…</button></div>' +
          '<div class="me-tip">Tip: press <kbd>Ctrl K</kbd> to search every command.</div>' +
          '<label class="hud-check me-never"><input type="checkbox">Don’t show this again</label>' +
          '<button class="me-x" title="Close and start with a blank screen" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>';
        _emptyCard.addEventListener('pointerdown', e => e.stopPropagation());
        _emptyCard.querySelector('.me-x').onclick = () => { _emptyClosed = true; syncEmptyState(); };
        _emptyCard.querySelector('.me-never input').onchange = (e) => {
          e.target.checked = false;      // clean for when it is switched back on
          msLayout.set('start', false);
          banner('Blank screen from now on. View > “Start a model” card brings it back.');
        };
        _emptyCard.querySelectorAll('[data-me]').forEach(b => b.onclick = () => {
          const k = b.dataset.me;
          if (k === 'import') { const z = document.getElementById('bld-dropzone'); if (z) z.click(); }
          else if (k === 'more') document.getElementById('tool-add').click();
          else if (k === 'sketch') { const t = document.getElementById('tool-sketch'); if (t) t.click(); }
          else { const pb = document.querySelector('.bld-prim[data-prim="' + k + '"]'); if (pb) pb.click(); }
        });
        vp0.appendChild(_emptyCard);
        const sp = document.createElement('div');
        sp.id = 'sec-view-panel'; sp.className = 'ms-float-panel';
        sp.innerHTML = '<div class="mfp-head"><b>Section view</b><button class="mfp-x" id="sv-close" aria-label="Close section view">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>' +
          '<div class="toggle-group" id="sv-axis"><button class="toggle-btn" data-axis="x">X</button><button class="toggle-btn" data-axis="y">Y</button><button class="toggle-btn active" data-axis="z">Z</button></div>' +
          '<div class="param-label" style="margin-top:8px;">Cut at <span class="val" id="sv-pos-val">0 mm</span></div>' +
          '<input type="range" id="sv-pos" min="0" max="20" step="0.1" value="10">' +
          '<button class="mini-btn" id="sv-flip" style="width:100%;margin-top:6px;">Show other side</button>';
        vp0.appendChild(sp);
        const md = document.createElement('div');
        md.innerHTML = '<div class="mask-backdrop" id="mi-backdrop"></div>' +
          '<div class="mask-dialog mi-dialog" id="mi-dialog" role="dialog" aria-label="Model info">' +
          '<div class="mask-head"><b>Model info</b><button class="mask-close" id="mi-close" aria-label="Close"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg></button></div>' +
          '<div class="mask-body"><div id="mi-out"></div>' +
          '<div class="param-label" style="margin-top:12px;">Material</div><select id="mi-mat" class="ms-select"></select>' +
          '<div class="param-label" style="margin-top:8px;">Infill <span class="val" id="mi-infill-val">20%</span></div><input type="range" id="mi-infill" min="0" max="100" step="5" value="20">' +
          '<div class="param-label">Wall + top/bottom thickness <span class="val" id="mi-wall-val">1.2 mm</span></div><input type="range" id="mi-wall" min="0.4" max="4" step="0.1" value="1.2">' +
          '<div class="hint" style="text-align:left;margin-top:6px;">Estimate for 1.75 mm filament. Your slicer will be more exact (supports, brim and purge are not included).</div>' +
          '<div class="btn-grid" style="grid-template-columns:1fr;margin-top:10px;"><button class="mini-btn primary" id="mi-done">Done</button></div></div></div>';
        while (md.firstChild) document.body.appendChild(md.firstChild);
        buildViewCube();
        wireSectionPanel();
        wireModelInfo();
        const vp = document.getElementById('bld-viewport');
        vp.addEventListener('pointerdown', onLayFlatPointer, { capture: true });
      }

      // Display settings dialog (View → Display…)
      function setupDisplayDialog() {
        const $d = id => document.getElementById(id);
        const HINTS = {
          auto: IS_TABLET ? 'Auto picks Balanced on this tablet and lowers resolution briefly if frames drop.'
                          : 'Auto picks High on this computer and lowers resolution briefly if frames drop.',
          high: 'Sharpest image and 2048 px shadows. Best on a desktop GPU.',
          balanced: 'Slightly softer image and lighter shadows. Good for iPad.',
          saver: 'Native resolution, no shadows. Longest battery life.'
        };
        function sync() {
          const d = msDisplay.get();
          document.querySelectorAll('#ds-quality .toggle-btn').forEach(b => b.classList.toggle('active', b.dataset.q === d.quality));
          document.querySelectorAll('#ds-dialog [data-ds]').forEach(cb => { cb.checked = !!d[cb.dataset.ds]; });
          const sh = document.querySelector('#ds-dialog [data-ds="shadows"]');
          if (sh) sh.disabled = msDisplay.tier() === 'saver';
          $d('ds-qhint').textContent = HINTS[d.quality] || '';
        }
        function open() { sync(); $d('ds-backdrop').classList.add('open'); $d('ds-dialog').classList.add('open'); }
        function close() { $d('ds-backdrop').classList.remove('open'); $d('ds-dialog').classList.remove('open'); }
        window.openDisplaySettings = open;
        document.querySelectorAll('#ds-quality .toggle-btn').forEach(b => b.onclick = () => { msDisplay.set('quality', b.dataset.q); sync(); });
        document.querySelectorAll('#ds-dialog [data-ds]').forEach(cb => cb.onchange = () => { msDisplay.set(cb.dataset.ds, cb.checked); sync(); });
        ['ds-close', 'ds-done', 'ds-backdrop'].forEach(id => { const el = $d(id); if (el) el.onclick = close; });
      }

      // Fit the key light's shadow camera tightly around whatever is on the
      // plate — a tight frustum is what keeps shadow edges crisp.
      const _shBox = new THREE.Box3(), _shC = new THREE.Vector3(), _shS = new THREE.Vector3();
      const _keyDir = new THREE.Vector3(0.55, -0.45, 0.85).normalize();
      function fitShadowCamera() {
        _shBox.makeEmpty();
        objects.forEach(o => { if (o.visible && !o.userData.isSketch) _shBox.expandByObject(o); });
        if (_shBox.isEmpty()) _shBox.set(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 20));
        _shBox.getCenter(_shC); _shBox.getSize(_shS);
        const r = Math.max(10, _shS.length() * 0.5) * 1.15;
        _keyLight.target.position.copy(_shC);
        _keyLight.position.copy(_shC).addScaledVector(_keyDir, r * 3);
        const cam = _keyLight.shadow.camera;
        cam.left = -r; cam.right = r; cam.top = r; cam.bottom = -r;
        cam.near = r * 0.5; cam.far = r * 5;
        cam.updateProjectionMatrix();
        _keyLight.target.updateMatrixWorld();
        _keyLight.updateMatrixWorld();
      }

      // Keep the depth range proportional to how far away the camera is. A huge
      // near/far ratio is what made edges and coplanar faces shimmer.
      function fitCameraClipping() {
        const d = camera.position.distanceTo(controls.target);
        const near = Math.max(0.05, d / 250);
        const far = Math.max(2000, d * 60);
        if (Math.abs(camera.near - near) / near > 0.05 || camera.far !== far) {
          camera.near = near; camera.far = far; camera.updateProjectionMatrix();
        }
      }

      // ── Feature-edge outlines ──────────────────────────────────────────────
      // Stock EdgesGeometry draws every unmatched edge — after a boolean that
      // includes the T-junction seams the solver leaves across flat faces, which
      // showed as stray dashed lines. This version pairs unmatched edges with the
      // collinear edges they overlap, so only genuine creases get a line.
      function featureEdgePositions(geo, angleDeg) {
        const pos = geo.attributes.position; if (!pos) return new Float32Array(0);
        const idx = geo.index;
        const triN = idx ? idx.count / 3 : pos.count / 3;
        const cosT = Math.cos(THREE.MathUtils.degToRad(angleDeg));
        const Q = 1e4;
        const vid = new Map(); const vx = [];
        const vIndex = (i) => {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const k = Math.round(x * Q) + ',' + Math.round(y * Q) + ',' + Math.round(z * Q);
          let id = vid.get(k);
          if (id === undefined) { id = vx.length / 3; vid.set(k, id); vx.push(x, y, z); }
          return id;
        };
        const tn = new Float32Array(triN * 3); const tv = new Int32Array(triN * 3);
        const valid = new Uint8Array(triN);
        const thin = new Uint8Array(triN);   // needle-thin slivers have unreliable normals
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let t = 0; t < triN; t++) {
          const i0 = idx ? idx.getX(t * 3) : t * 3, i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1, i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;
          const v0 = vIndex(i0), v1 = vIndex(i1), v2 = vIndex(i2);
          tv[t * 3] = v0; tv[t * 3 + 1] = v1; tv[t * 3 + 2] = v2;
          if (v0 === v1 || v1 === v2 || v0 === v2) continue;
          a.set(vx[v0 * 3], vx[v0 * 3 + 1], vx[v0 * 3 + 2]);
          b.set(vx[v1 * 3], vx[v1 * 3 + 1], vx[v1 * 3 + 2]);
          c.set(vx[v2 * 3], vx[v2 * 3 + 1], vx[v2 * 3 + 2]);
          b.sub(a); c.sub(a);
          const e2 = Math.max(b.lengthSq(), c.lengthSq(), b.distanceToSquared(c));
          b.cross(c);
          const L = b.length(); if (L < 1e-10) continue;
          if (isNeedle(L, e2)) thin[t] = 1;
          b.divideScalar(L); tn[t * 3] = b.x; tn[t * 3 + 1] = b.y; tn[t * 3 + 2] = b.z; valid[t] = 1;
        }
        const out = [];
        const dotT = (p, q) => tn[p * 3] * tn[q * 3] + tn[p * 3 + 1] * tn[q * 3 + 1] + tn[p * 3 + 2] * tn[q * 3 + 2];
        const edges = new Map();
        const near = new Map(), over = new Map();        // needles: who is next to them
        if (thin.some(v => v)) {
          const link = (t, o, len) => { if (thin[t]) { if (!near.has(t)) near.set(t, []); near.get(t).push([o, len]); } };
          for (let t = 0; t < triN; t++) if (valid[t]) for (let e = 0; e < 3; e++) {
            const p = tv[t * 3 + e], q = tv[t * 3 + (e + 1) % 3], k = p < q ? p * 4194304 + q : q * 4194304 + p, o = over.get(k);
            if (o === undefined) { over.set(k, t); continue; }
            if (!thin[t] && !thin[o]) continue;
            const len = Math.hypot(vx[p * 3] - vx[q * 3], vx[p * 3 + 1] - vx[q * 3 + 1], vx[p * 3 + 2] - vx[q * 3 + 2]);
            link(t, o, len); link(o, t, len);
          }
          settleNeedles(near.keys(), t => near.get(t), dotT, (t, o) => { for (let k = 0; k < 3; k++) tn[t * 3 + k] = tn[o * 3 + k]; thin[t] = 0; });
        }
        for (let t = 0; t < triN; t++) {
          if (!valid[t]) continue;
          for (let e = 0; e < 3; e++) {
            const p = tv[t * 3 + e], q = tv[t * 3 + (e + 1) % 3];
            const k = p < q ? p * 4194304 + q : q * 4194304 + p;   // unique numeric key
            const hit = edges.get(k);
            if (hit === undefined) edges.set(k, t);
            else if (hit >= 0) {
              if (!thin[hit] && !thin[t] && dotT(hit, t) < cosT) out.push(p, q);
              edges.set(k, -1);        // paired
            }
          }
        }
        // Unpaired edges: group by the infinite line they lie on, then pair up
        // overlapping stretches from different triangles.
        const lines = new Map();
        const d = new THREE.Vector3(), o = new THREE.Vector3(), P = new THREE.Vector3();
        edges.forEach((t, k) => {
          if (t < 0) return;
          const p = Math.floor(k / 4194304), q = k - p * 4194304;
          P.set(vx[p * 3], vx[p * 3 + 1], vx[p * 3 + 2]);
          d.set(vx[q * 3] - P.x, vx[q * 3 + 1] - P.y, vx[q * 3 + 2] - P.z);
          const len = d.length(); if (len < 1e-9) return;
          d.divideScalar(len);
          // canonical direction (first significant component positive)
          if (d.x < -1e-6 || (Math.abs(d.x) <= 1e-6 && (d.y < -1e-6 || (Math.abs(d.y) <= 1e-6 && d.z < 0)))) d.negate();
          const t0 = P.dot(d);
          o.copy(P).addScaledVector(d, -t0);    // closest point on the line to the origin
          const key = Math.round(d.x * 500) + ',' + Math.round(d.y * 500) + ',' + Math.round(d.z * 500) + '|' +
                      Math.round(o.x * 50) + ',' + Math.round(o.y * 50) + ',' + Math.round(o.z * 50);
          const t1 = t0 + (vx[q * 3] - P.x) * d.x + (vx[q * 3 + 1] - P.y) * d.y + (vx[q * 3 + 2] - P.z) * d.z;
          let arr = lines.get(key); if (!arr) { arr = []; lines.set(key, arr); }
          arr.push({ s: Math.min(t0, t1), e: Math.max(t0, t1), tri: t, dx: d.x, dy: d.y, dz: d.z, ox: o.x, oy: o.y, oz: o.z, used: false });
        });
        const seg = [];
        const pushSeg = (L, s, e) => seg.push(L.ox + L.dx * s, L.oy + L.dy * s, L.oz + L.dz * s, L.ox + L.dx * e, L.oy + L.dy * e, L.oz + L.dz * e);
        lines.forEach(arr => {
          arr.sort((m, n) => m.s - n.s);
          for (let i = 0; i < arr.length; i++) {
            const A = arr[i];
            for (let j = i + 1; j < arr.length && arr[j].s < A.e - 1e-6; j++) {
              const B = arr[j];
              if (B.tri === A.tri) continue;
              const s = Math.max(A.s, B.s), e = Math.min(A.e, B.e);
              if (e - s < 1e-6) continue;
              A.used = B.used = true;
              if (!thin[A.tri] && !thin[B.tri] && dotT(A.tri, B.tri) < cosT) pushSeg(A, s, e);
            }
            if (!A.used) {
              // Might still be covered later by an edge that started earlier —
              // only a truly open border stays unused after the full sweep.
            }
          }
          for (const A of arr) if (!A.used) pushSeg(A, A.s, A.e);   // open boundary
        });
        const f = new Float32Array(out.length * 3 + seg.length);
        for (let i = 0; i < out.length; i++) { const v = out[i]; f[i * 3] = vx[v * 3]; f[i * 3 + 1] = vx[v * 3 + 1]; f[i * 3 + 2] = vx[v * 3 + 2]; }
        f.set(seg, out.length * 3);
        return f;
      }
      window.__featureEdges = featureEdgePositions;

      const edgeGroup = new THREE.Group(); edgeGroup.userData.isHelper = true;
      const _edgeMat      = new THREE.LineBasicMaterial({ color: 0x2b2521, transparent: true, opacity: 0.9 });
      const _edgeMatSel   = new THREE.LineBasicMaterial({ color: 0xf08a3c, transparent: true, opacity: 1.0 });
      const _edgeMatHover = new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 });
      const _edgeCache = new Map();   // mesh uuid -> { lines, key, seenKey, since }
      let _edgeBuildsThisFrame = 0;

      function meshTriCount(m) { const g = m.geometry; return g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0); }

      function syncEdges(now) {
        if (!edgeGroup.parent) scene.add(edgeGroup);
        edgeGroup.visible = !!display.edges;
        if (!display.edges) return;
        _edgeBuildsThisFrame = 0;
        const limit = qualityCfg().edgeTriLimit;
        const seen = new Set();
        const selSet = new Set(); selected.forEach(s => s.traverse(c => selSet.add(c)));
        const hovSet = new Set(); if (_hovered) _hovered.traverse(c => hovSet.add(c));
        objects.forEach(root => {
          if (!root.visible || root.userData.isSketch || !root.parent) return;
          root.traverse(m => {
            if (!m.isMesh || !m.geometry || !m.visible) return;
            const mat = Array.isArray(m.material) ? m.material[0] : m.material;
            if (!mat || mat.wireframe) return;           // x-rayed / wire display
            if (filletState.preview && filletState.preview.of === m) return;   // its stand-in has its own
            const pa = m.geometry.attributes.position; if (!pa) return;
            if (meshTriCount(m) > limit) return;
            // Nudge the surface back a hair so the outline wins the depth test.
            if (!mat.polygonOffset) { mat.polygonOffset = true; mat.polygonOffsetFactor = 1; mat.polygonOffsetUnits = 1; mat.needsUpdate = true; }
            const key = m.geometry.uuid + ':' + pa.version + ':' + (m.geometry.index ? m.geometry.index.version : 0);
            let e = _edgeCache.get(m.uuid);
            if (!e) { e = { lines: null, key: null, seenKey: null, since: 0 }; _edgeCache.set(m.uuid, e); }
            if (e.key !== key) {
              if (e.seenKey !== key) { e.seenKey = key; e.since = now; }
              // Geometry being actively reshaped (sculpt, live scale edits):
              // wait until it has been still for a moment before re-outlining.
              const stable = !e.lines || now - e.since > 220;
              if (stable && _edgeBuildsThisFrame < 1) {
                _edgeBuildsThisFrame++;
                creaseNormals(m.geometry, CREASE_DEG);
                const arr = featureEdgePositions(m.geometry, CREASE_DEG);
                const g = new THREE.BufferGeometry();
                g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
                if (e.lines) { e.lines.geometry.dispose(); e.lines.geometry = g; }
                else {
                  e.lines = new THREE.LineSegments(g, _edgeMat);
                  e.lines.matrixAutoUpdate = false; e.lines.raycast = () => {};
                  edgeGroup.add(e.lines);
                }
                e.key = key;
              } else {
                if (e.lines) e.lines.visible = false;
                _needsRender = true;     // come back next frame to finish
                seen.add(m.uuid);
                return;
              }
            }
            if (!e.lines) return;
            e.lines.visible = true;
            e.lines.matrix.copy(m.matrixWorld);
            e.lines.material = selSet.has(m) ? _edgeMatSel : (hovSet.has(m) ? _edgeMatHover : _edgeMat);
            seen.add(m.uuid);
          });
        });
        _edgeCache.forEach((e, id) => {
          if (seen.has(id)) return;
          if (e.lines) { edgeGroup.remove(e.lines); e.lines.geometry.dispose(); }
          _edgeCache.delete(id);
        });
      }

      // ── Hover highlight ────────────────────────────────────────────────────
      let _hovered = null, _hoverPending = null, _hoverAt = 0;
      const _hoverRay = new THREE.Raycaster(), _hoverNdc = new THREE.Vector2();
      function hoverRoot(obj) {
        let o = obj;
        while (o && !objects.includes(o)) o = o.parent;
        if (o && o.parent === groupPivot) return o;
        return o;
      }
      function setHovered(o) {
        if (o === _hovered) return;
        const prev = _hovered; _hovered = o;
        if (prev && !selected.includes(prev) && prev.parent) setEmissive(prev, 0x000000);
        if (o && !selected.includes(o) && !_xrayOrig.has(o.uuid)) setEmissive(o, 0x141414);
        renderer.domElement.style.cursor = o ? 'pointer' : '';
        _needsRender = true;
      }
      function onHoverMove(e) {
        if (!display.hover || e.pointerType === 'touch' || e.buttons) return;
        if (activeTool !== 'select' || currentMode !== 'select') { if (_hovered) setHovered(null); return; }
        if (transformControl && (transformControl.dragging || transformControl.axis)) { if (_hovered) setHovered(null); return; }
        _hoverPending = e;
        _needsRender = true;     // resolved in the render loop, at most once a frame
      }
      function resolveHover(now) {
        if (!_hoverPending || now - _hoverAt < 40) return;
        const e = _hoverPending; _hoverPending = null; _hoverAt = now;
        const r = renderer.domElement.getBoundingClientRect();
        _hoverNdc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        _hoverRay.setFromCamera(_hoverNdc, camera);
        const targets = objects.filter(o => o.visible && !o.userData.isSketch);
        let total = 0; targets.forEach(o => o.traverse(m => { if (m.isMesh && m.geometry) total += meshTriCount(m); }));
        if (total > 600000) return;          // too heavy to test every mouse move
        const hit = _hoverRay.intersectObjects(targets, true)[0];
        const h = hit ? hoverRoot(hit.object) : null;
        // A selection change resets highlights, so re-assert the hover tint.
        if (h && h === _hovered && !selected.includes(h) && !_xrayOrig.has(h.uuid)) setEmissive(h, 0x141414);
        setHovered(h);
      }

      // Double-click an object to glide the camera onto it; double-click empty
      // space to frame the whole build.
      function onViewportDoubleClick(e) {
        if (activeTool !== 'select' || currentMode !== 'select') return;
        const r = renderer.domElement.getBoundingClientRect();
        _hoverNdc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        _hoverRay.setFromCamera(_hoverNdc, camera);
        const hit = _hoverRay.intersectObjects(objects.filter(o => o.visible && !o.userData.isSketch), true)[0];
        frameObjects(hit ? [hoverRoot(hit.object)] : null);
      }

      // ── Smooth camera moves ────────────────────────────────────────────────
      let _camTween = null;
      function flyCamera(toPos, toTarget, ms) {
        _camTween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: toPos.clone(), t1: toTarget.clone(),
                      start: performance.now(), dur: ms || 420 };
        kickActive(_camTween.dur + 200);
      }
      function stepCameraTween(now) {
        if (!_camTween) return;
        const k = Math.min(1, (now - _camTween.start) / _camTween.dur);
        const s = 1 - Math.pow(1 - k, 3);
        camera.position.lerpVectors(_camTween.p0, _camTween.p1, s);
        controls.target.lerpVectors(_camTween.t0, _camTween.t1, s);
        if (k >= 1) _camTween = null;
        _needsRender = true;
      }
      // Cancel a glide the moment the user grabs the camera themselves.
      window.addEventListener('pointerdown', () => { _camTween = null; }, { capture: true });
      window.addEventListener('wheel', () => { _camTween = null; }, { capture: true, passive: true });

      // ── Lines with real thickness ───────────────────────────────────────────
      // Browsers draw ordinary WebGL lines one pixel wide whatever width is asked
      // for, which is why sketches and picked edges were so hard to see. This
      // draws each segment as a flat strip a set number of pixels wide.
      const _fatVert = `
        uniform vec2 res; uniform float width; uniform float pull;
        attribute vec3 iA; attribute vec3 iB;
        void main() {
          vec4 a = modelViewMatrix * vec4(iA, 1.0), b = modelViewMatrix * vec4(iB, 1.0);
          float n = -0.01;                                   // keep both ends in front of the camera
          if (a.z > n && b.z > n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          if (a.z > n) a = mix(a, b, (a.z - n) / (a.z - b.z)); else if (b.z > n) b = mix(b, a, (b.z - n) / (b.z - a.z));
          vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
          vec2 pa = ca.xy / ca.w * res, pb = cb.xy / cb.w * res;
          vec2 d = pb - pa; float l = length(d); d = l > 0.001 ? d / l : vec2(1.0, 0.0);
          vec4 c = position.x < 0.5 ? ca : cb;
          vec2 off = (vec2(-d.y, d.x) * position.y + d * (position.x < 0.5 ? -0.35 : 0.35)) * width;
          c.xy += off / res * c.w;
          // Sit a hair nearer the camera than the surface. Measured as a share of the
          // distance, so edges round the back never show through at the corners.
          vec4 v = position.x < 0.5 ? a : b; v.xyz *= 1.0 - pull; v = projectionMatrix * v;
          c.z = v.z / v.w * c.w;
          gl_Position = c;
        }`;
      const _fatFrag = 'uniform vec3 color; uniform float opacity; void main() { gl_FragColor = vec4(color, opacity); }';
      // positions: flat list, two points per segment. Options: color, width (px),
      // opacity, onTop (ignore what's in front), order.
      function fatLines(positions, o) {
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        const buf = new THREE.InstancedInterleavedBuffer(positions instanceof Float32Array ? positions : new Float32Array(positions), 6, 1);
        g.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 3, 0));
        g.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 3, 3));
        g.instanceCount = buf.count;
        const mat = new THREE.ShaderMaterial({
          uniforms: { res: { value: new THREE.Vector2(1, 1) }, width: { value: 1 }, pull: { value: o.onTop ? 0 : 0.0008 }, color: { value: new THREE.Color(o.color) }, opacity: { value: o.opacity == null ? 1 : o.opacity } },
          vertexShader: _fatVert, fragmentShader: _fatFrag, transparent: true, depthTest: !o.onTop, depthWrite: false, side: THREE.DoubleSide
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.renderOrder = o.order || 990;
        mesh.onBeforeRender = (r) => { r.getDrawingBufferSize(mat.uniforms.res.value); mat.uniforms.width.value = o.width * r.getPixelRatio(); };
        return mesh;
      }
      function emptyGroup(group) {
        while (group.children.length) {
          const c = group.children[0]; group.remove(c);
          c.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.userData.ownMaterial || (x.material && x.material.isShaderMaterial)) x.material.dispose(); });
        }
      }
      // Finger or mouse? Touch needs a bigger target.
      const pickPx = (mousePx, touchPx) => (window.matchMedia && matchMedia('(pointer: coarse)').matches) ? touchPx : mousePx;

      // Shade curved surfaces smoothly while keeping real edges crisp: corners of
      // neighbouring triangles share a direction only when they nearly face the
      // same way. Shapes stay exactly the same; only the lighting changes.
      function creaseNormals(geo, deg) {
        const pos = geo.attributes.position; if (!pos || geo.index || pos.count < 9) return;
        const p = pos.array, n = pos.count, cosC = Math.cos(deg * Math.PI / 180);
        const fn = new Float32Array(n), ids = new Int32Array(n), map = new Map();
        const unit = new Float32Array(n);
        for (let i = 0; i < n; i += 3) {
          const o = i * 3, ax = p[o+3]-p[o], ay = p[o+4]-p[o+1], az = p[o+5]-p[o+2], bx = p[o+6]-p[o], by = p[o+7]-p[o+1], bz = p[o+8]-p[o+2];
          const x = ay*bz-az*by, y = az*bx-ax*bz, z = ax*by-ay*bx, l = Math.hypot(x, y, z) || 1;
          fn[i] = x; fn[i+1] = y; fn[i+2] = z; unit[i] = x/l; unit[i+1] = y/l; unit[i+2] = z/l;
        }
        const corners = [];
        for (let i = 0; i < n; i++) {
          const k = Math.round(p[i*3]*1e4) + ',' + Math.round(p[i*3+1]*1e4) + ',' + Math.round(p[i*3+2]*1e4);
          let id = map.get(k); if (id === undefined) { id = corners.length; map.set(k, id); corners.push([]); }
          ids[i] = id; corners[id].push(i - i % 3);
        }
        const out = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          const f = i - i % 3, ux = unit[f], uy = unit[f+1], uz = unit[f+2]; let x = 0, y = 0, z = 0;
          const near = corners[ids[i]];
          if (near.length > 200) { x = ux; y = uy; z = uz; }
          else for (const g of near) if (ux*unit[g] + uy*unit[g+1] + uz*unit[g+2] > cosC) { x += fn[g]; y += fn[g+1]; z += fn[g+2]; }
          const l = Math.hypot(x, y, z);
          if (l > 1e-20) { out[i*3] = x/l; out[i*3+1] = y/l; out[i*3+2] = z/l; } else { out[i*3] = ux; out[i*3+1] = uy; out[i*3+2] = uz; }
        }
        geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
      }
      // ── Size box ───────────────────────────────────────────────────────────
      // A thin box around the selection with its overall W × D × H — the
      // numbers you need for an orthotic, right on the part.
      let _sizeBox = null, _sizeLabel = null, _sizeKey = '', _dragStartCentre = null;
      const _sb = new THREE.Box3(), _sbSize = new THREE.Vector3(), _sbTop = new THREE.Vector3();
      function ensureSizeBox() {
        if (_sizeBox) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 3), 3));
        _sizeBox = new THREE.LineSegments(g, new THREE.LineDashedMaterial({ color: 0xe3e5e7, dashSize: 1.6, gapSize: 1.2, transparent: true, opacity: 0.75, depthTest: false }));
        _sizeBox.renderOrder = 998; _sizeBox.raycast = () => {}; _sizeBox.userData.isHelper = true;
        _sizeBox.frustumCulled = false;
        scene.add(_sizeBox);
        _sizeLabel = document.createElement('div');
        _sizeLabel.className = 'ms-sizetag';
        document.getElementById('bld-viewport').appendChild(_sizeLabel);
      }
      function syncSizeBox() {
        const show = display.sizebox && selected.length && activeTool === 'select' && currentMode === 'select' &&
                     !selected.some(o => o.userData.isSketch);
        if (!show) { if (_sizeBox) { _sizeBox.visible = false; _sizeLabel.style.display = 'none'; } return; }
        ensureSizeBox();
        let key = '';
        selected.forEach(o => { o.updateMatrixWorld(true); const el = o.matrixWorld.elements;
          key += o.uuid + (el[0] + el[5] * 3 + el[10] * 7 + el[12] * 11 + el[13] * 13 + el[14] * 17 + el[1] * 19 + el[4] * 23).toFixed(4);
          o.traverse(m => { if (m.geometry && m.geometry.attributes.position) key += m.geometry.attributes.position.version; }); });
        if (key !== _sizeKey) {
          _sizeKey = key;
          _sb.makeEmpty(); selected.forEach(o => _sb.expandByObject(o));
          if (_sb.isEmpty()) { _sizeBox.visible = false; _sizeLabel.style.display = 'none'; return; }
          const n = _sb.min, x = _sb.max;
          const P = [[n.x,n.y,n.z],[x.x,n.y,n.z],[x.x,x.y,n.z],[n.x,x.y,n.z],[n.x,n.y,x.z],[x.x,n.y,x.z],[x.x,x.y,x.z],[n.x,x.y,x.z]];
          const E = [0,1,1,2,2,3,3,0,4,5,5,6,6,7,7,4,0,4,1,5,2,6,3,7];
          const arr = _sizeBox.geometry.attributes.position.array;
          E.forEach((vi, i) => { arr[i * 3] = P[vi][0]; arr[i * 3 + 1] = P[vi][1]; arr[i * 3 + 2] = P[vi][2]; });
          _sizeBox.geometry.attributes.position.needsUpdate = true;
          _sizeBox.geometry.computeBoundingSphere();
          _sizeBox.computeLineDistances();
          _sb.getSize(_sbSize);
          const mode = transformControl.getMode ? transformControl.getMode() : 'translate';
          const f = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
          if (transformControl.dragging && mode === 'translate' && _dragStartCentre) {
            const c = _sb.getCenter(new THREE.Vector3()).sub(_dragStartCentre);
            _sizeLabel.innerHTML = 'Δ X <b>' + f(c.x) + '</b> Y <b>' + f(c.y) + '</b> Z <b>' + f(c.z) + '</b> mm';
          } else if (transformControl.dragging && mode === 'rotate' && transformControl.object) {
            const r = transformControl.object.rotation, d = THREE.MathUtils.radToDeg;
            _sizeLabel.innerHTML = 'X <b>' + Math.round(d(r.x)) + '°</b> Y <b>' + Math.round(d(r.y)) + '°</b> Z <b>' + Math.round(d(r.z)) + '°</b>' + (shiftHeld ? ' · 15° snap' : '');
          } else {
            _sizeLabel.innerHTML = '<b>' + _sbSize.x.toFixed(1) + '</b> × <b>' + _sbSize.y.toFixed(1) + '</b> × <b>' + _sbSize.z.toFixed(1) + '</b> mm';
          }
        }
        _sizeBox.visible = true;
        // pin the label just above the top of the box, following the camera
        _sbTop.set((_sb.min.x + _sb.max.x) / 2, (_sb.min.y + _sb.max.y) / 2, _sb.max.z).project(camera);
        const vp = renderer.domElement;
        if (_sbTop.z > 1 || Math.abs(_sbTop.x) > 1.1 || Math.abs(_sbTop.y) > 1.1) { _sizeLabel.style.display = 'none'; return; }
        _sizeLabel.style.display = 'block';
        _sizeLabel.style.transform = 'translate(' + Math.round((_sbTop.x + 1) / 2 * vp.clientWidth) + 'px,' +
                                     Math.round((1 - _sbTop.y) / 2 * vp.clientHeight) + 'px) translate(-50%, calc(-100% - 10px))';
      }

      // ── Frame scheduling ───────────────────────────────────────────────────
      function renderFrame(now) {
        _needsRender = false;
        stepCameraTween(now);
        if (controls) controls.update();
        fitCameraClipping();
        resolveHover(now);
        scene.updateMatrixWorld();
        syncEdges(now);
        syncSizeBox();
        syncFaults();
        syncViewCube();
        syncEmptyState();
        if (section.on) syncSection();
        if (_plate.userData.size !== currentGridSize) {      // follow the grid as it grows
          _plate.userData.size = currentGridSize;
          _plate.scale.set(currentGridSize, currentGridSize, 1);
          _shadowCatcher.scale.set(currentGridSize, currentGridSize, 1);
        }
        _plate.visible = !!(grid && grid.visible);
        if (renderer.shadowMap.enabled && (_shadowsDirty || now - _lastShadowAt > 400)) {
          fitShadowCamera();
          renderer.shadowMap.needsUpdate = true;
          _shadowsDirty = false; _lastShadowAt = now;
        }
        renderer.render(scene, camera);
        _lastRender = now;
        serviceThumbQueue();
      }

      // Adaptive resolution: if continuous frames are slow, drop the pixel ratio
      // a notch; if they're comfortably fast, creep back up to the tier's max.
      function adaptResolution(now) {
        if (display.quality !== 'auto') return;
        if (_lastFrameAt && now - _lastFrameAt < 120) _frameTimes.push(now - _lastFrameAt);
        _lastFrameAt = now;
        if (_frameTimes.length < 45) return;
        const s = _frameTimes.slice().sort((p, q) => p - q);
        const med = s[s.length >> 1];
        _frameTimes.length = 0;
        if (med > 30 && _dpr > 1) applyPixelRatio(_dpr - 0.25);
        else if (med < 17 && _dpr < qualityCfg().dprMax) applyPixelRatio(_dpr + 0.25);
      }

      // Frame the camera to a set of objects (or all of them), so nothing gets lost
      // off-screen after an operation moves or creates geometry far from the origin.
      function frameObjects(objs) {
        const list = (objs && objs.length ? objs : objects).filter(o => o.visible && o.geometry && !o.userData.isSketch);
        if (!list.length) { banner('Nothing to frame.'); return; }
        const box = new THREE.Box3();
        list.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
        if (box.isEmpty()) return;
        const centre = box.getCenter(new THREE.Vector3());
        const size = box.getSize(new THREE.Vector3());
        const radius = size.length() * 0.5 || 10;   // bounding sphere, so corners never clip
        // distance so the sphere fits the vertical FOV with a little margin
        // Fit whichever way is tighter — on a portrait iPad the width is.
        const vfov = camera.fov * Math.PI / 180;
        const hfov = 2 * Math.atan(Math.tan(vfov / 2) * camera.aspect);
        const fov = Math.min(vfov, hfov);
        const dist = (radius / Math.sin(fov / 2)) * 1.12;
        // keep the current view direction, just reposition along it
        const dir = camera.position.clone().sub(controls.target).normalize();
        if (dir.lengthSq() < 1e-6) dir.set(0.6, 0.9, 0.7).normalize();
        flyCamera(centre.clone().addScaledVector(dir, dist), centre, 420);
      }

      // Strip zero-area triangles while leaving every other attribute — crucially
      // the normals — untouched. Degenerate slivers are what break the boolean
      // solver; recomputing normals is not needed and actively harms curved shapes.
      function dropDegenerateTriangles(geometry) {
        const src = geometry.index ? geometry.toNonIndexed() : geometry;
        const pos = src.attributes.position;
        const keep = [];
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let i = 0; i < pos.count; i += 3) {
          a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i+1); c.fromBufferAttribute(pos, i+2);
          if (b.clone().sub(a).cross(c.clone().sub(a)).lengthSq() >= 1e-16) keep.push(i);
        }
        if (keep.length * 3 === pos.count) return src;   // nothing to drop
        const out = new THREE.BufferGeometry();
        const copy = (name, size) => {
          const at = src.attributes[name];
          if (!at) return;
          const arr = new Float32Array(keep.length * 3 * size);
          let o = 0;
          keep.forEach(i => {
            for (let j = 0; j < 3; j++) {
              for (let k = 0; k < size; k++) arr[o++] = at.array[(i + j) * size + k];
            }
          });
          out.setAttribute(name, new THREE.BufferAttribute(arr, size));
        };
        copy('position', 3); copy('normal', 3); copy('color', 3); copy('uv', 2);
        return out;
      }

      function makeGeometryCSGReady(geometry) {
        const cleanGeo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
        for (let attr in cleanGeo.attributes) {
          if (attr !== 'position' && attr !== 'normal' && attr !== 'color' && attr !== 'uv') {
            cleanGeo.deleteAttribute(attr);
          }
        }
        cleanGeo.computeVertexNormals();
        return cleanGeo;
      }

      // Midpoint-subdivide a triangle-soup geometry: every triangle becomes four by
      // splitting each edge at its midpoint. This raises mesh resolution so large
      // shapes look smooth and the sculpt brush has fine vertices to push around.
      // Vertex colours (if present) are interpolated so paint survives.
      function subdivideGeometry(geometry, iterations = 1) {
        let geo = geometry.index ? geometry.toNonIndexed() : geometry.clone();
        for (let iter = 0; iter < iterations; iter++) {
          const pos = geo.attributes.position;
          const col = geo.attributes.color;
          const outPos = [];
          const outCol = col ? [] : null;
          const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
          const mid = (p, q) => [(p.x+q.x)/2, (p.y+q.y)/2, (p.z+q.z)/2];
          const midC = (i, j) => [
            (col.getX(i)+col.getX(j))/2, (col.getY(i)+col.getY(j))/2, (col.getZ(i)+col.getZ(j))/2
          ];
          for (let i = 0; i < pos.count; i += 3) {
            A.fromBufferAttribute(pos, i); B.fromBufferAttribute(pos, i+1); C.fromBufferAttribute(pos, i+2);
            const a = [A.x,A.y,A.z], b = [B.x,B.y,B.z], c = [C.x,C.y,C.z];
            const ab = mid(A,B), bc = mid(B,C), ca = mid(C,A);
            // four sub-triangles
            outPos.push(...a,...ab,...ca, ...ab,...b,...bc, ...ca,...bc,...c, ...ab,...bc,...ca);
            if (outCol) {
              const ca_i=col.getX(i), cai=[col.getX(i),col.getY(i),col.getZ(i)];
              const cb=[col.getX(i+1),col.getY(i+1),col.getZ(i+1)];
              const cc=[col.getX(i+2),col.getY(i+2),col.getZ(i+2)];
              const cab=midC(i,i+1), cbc=midC(i+1,i+2), cca=midC(i+2,i);
              outCol.push(...cai,...cab,...cca, ...cab,...cb,...cbc, ...cca,...cbc,...cc, ...cab,...cbc,...cca);
            }
          }
          const ng = new THREE.BufferGeometry();
          ng.setAttribute('position', new THREE.BufferAttribute(new Float32Array(outPos), 3));
          if (outCol) ng.setAttribute('color', new THREE.BufferAttribute(new Float32Array(outCol), 3));
          ng.computeVertexNormals();
          geo = ng;
        }
        return geo;
      }

      // Raise the resolution of the selected mesh(es) by one subdivision pass.
      function subdivideSelected() {
        const targets = selected.filter(o => o.geometry && !o.userData.isSketch);
        if (!targets.length) { banner("Select a solid first to increase its resolution."); return; }
        let totalTris = 0;
        targets.forEach(m => {
          const before = m.geometry.attributes.position.count / 3;
          if (before > 300000) { banner("That mesh is already very dense — skipping to keep things responsive."); return; }
          const sub = subdivideGeometry(m.geometry, 1);
          m.geometry.dispose();
          m.geometry = sub;
          totalTris += sub.attributes.position.count / 3;
        });
        saveHistory(); updateStatus();
        banner(`Resolution increased — now ${Math.round(totalTris/1000)}k triangles.`);
      }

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
      // ═══════════════════════════════════════════════════════════════════════
      //   PAINT — recolour a whole object, or flood a single coplanar face region.
      //   Uses per-vertex colours so one mesh can hold many colours (a box can have
      //   six differently coloured faces) without splitting into multiple materials.
      // ═══════════════════════════════════════════════════════════════════════

      // Make a mesh ready for vertex-colour painting: switch to a non-indexed
      // geometry with a colour attribute seeded from the material's current colour,
      // and flip the material to use vertex colours (keeping white so colours show true).
      function ensureVertexColors(mesh) {
        if (mesh.userData.vcReady) return;
        let g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        mesh.geometry = g;
        const pos = g.attributes.position;
        const base = (mesh.material && mesh.material.color) ? mesh.material.color.clone() : new THREE.Color(0x8a9bb8);
        if (!g.attributes.color) {
          const colors = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) { colors[i*3]=base.r; colors[i*3+1]=base.g; colors[i*3+2]=base.b; }
          g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        }
        if (!Array.isArray(mesh.material)) {
          mesh.material.vertexColors = true;
          mesh.material.color.setHex(0xffffff);   // white so vertex colours render at true hue
          mesh.material.needsUpdate = true;
        }
        mesh.userData.vcReady = true;
      }

      function paintWholeObject(mesh, hex) {
        ensureVertexColors(mesh);
        const col = new THREE.Color(hex);
        const c = mesh.geometry.attributes.color;
        for (let i = 0; i < c.count; i++) { c.setXYZ(i, col.r, col.g, col.b); }
        c.needsUpdate = true;
      }

      // Flood-fill one coplanar face region (all triangles reachable from the clicked
      // triangle that share an edge and lie in the same plane) with the colour.
      // ── Flat artwork → 3D ───────────────────────────────────────────────────
      // Two ways to bring a painted image across, distinct from Image → 3D (which
      // extrudes a heightmap):
      //   applyImageTexture — wrap it onto an existing object's surface as colour
      //   createImagePlane  — drop it in as a flat picture on the build plate
      function planarUV(geom) {
        // Box-planar projection: each triangle is mapped along whichever axis its
        // normal points down most. CSG'd solids lose their UVs, so this gives them
        // a sensible wrap instead of nothing.
        const pos = geom.attributes.position;
        geom.computeBoundingBox();
        const bb = geom.boundingBox;
        const size = new THREE.Vector3(); bb.getSize(size);
        const uvs = new Float32Array(pos.count * 2);
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
        for (let i = 0; i < pos.count; i += 3) {
          a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i + 1); c.fromBufferAttribute(pos, i + 2);
          n.crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
          const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
          for (let k = 0; k < 3; k++) {
            const p = new THREE.Vector3().fromBufferAttribute(pos, i + k);
            let u, v;
            if (ax >= ay && ax >= az)      { u = (p.y - bb.min.y) / (size.y || 1); v = (p.z - bb.min.z) / (size.z || 1); }
            else if (ay >= ax && ay >= az) { u = (p.x - bb.min.x) / (size.x || 1); v = (p.z - bb.min.z) / (size.z || 1); }
            else                           { u = (p.x - bb.min.x) / (size.x || 1); v = (p.y - bb.min.y) / (size.y || 1); }
            uvs[(i + k) * 2] = u; uvs[(i + k) * 2 + 1] = v;
          }
        }
        geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
      }

      function applyImageTexture(dataURL, opts) {
        opts = opts || {};
        if (!window.THREE) { banner("⚠️ 3D isn't ready yet."); return false; }
        const targets = selected.filter(o => o.geometry && !o.userData.isSketch);
        if (!targets.length) { banner("Select an object first, then apply the texture."); return false; }
        const img = new Image();
        img.onload = () => {
          const tex = new THREE.Texture(img);
          tex.needsUpdate = true;
          const rep = opts.repeat || 1;
          tex.wrapS = tex.wrapT = rep > 1 ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
          if (rep > 1) tex.repeat.set(rep, rep);
          if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
          targets.forEach(mesh => {
            if (!mesh.geometry.attributes.uv) planarUV(mesh.geometry);
            const old = mesh.material;
            mesh.material = new THREE.MeshStandardMaterial({
              map: tex,
              color: 0xffffff,        // white base so the artwork shows at true hue
              roughness: (old && old.roughness != null) ? old.roughness : 0.5,
              metalness: (old && old.metalness != null) ? old.metalness : 0,
              transparent: true,
              side: THREE.DoubleSide
            });
            mesh.userData.textured = true;
          });
          saveHistory(); updateStatus();
          banner(`Texture applied to ${targets.length} object${targets.length > 1 ? 's' : ''}.`);
        };
        img.onerror = () => banner("⚠️ Couldn't read that image.");
        img.src = dataURL;
        return true;
      }

      function createImagePlane(dataURL, mm) {
        if (!window.THREE) { banner("⚠️ 3D isn't ready yet."); return false; }
        const img = new Image();
        img.onload = () => {
          const ar = img.width / Math.max(1, img.height);
          const w = mm || 40, h = w / ar;
          const geo = new THREE.PlaneGeometry(w, h);   // Z is up here, so a plane
          const tex = new THREE.Texture(img);          // already lies flat
          tex.needsUpdate = true;
          if (THREE.sRGBEncoding !== undefined) tex.encoding = THREE.sRGBEncoding;
          const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
            map: tex, color: 0xffffff, roughness: 0.85, transparent: true, side: THREE.DoubleSide
          }));
          mesh.position.z = 0.05;      // a hair above the plate to avoid z-fighting
          mesh.name = 'Artwork';
          mesh.userData.isImagePlane = true;
          mesh.castShadow = false; mesh.receiveShadow = true;
          scene.add(mesh); objects.push(mesh);
          selected.forEach(o => setEmissive(o, 0x000000));
          selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh);
          saveHistory(); updateStatus(); updateFloatingHUD();
          banner(`Artwork placed as a ${w.toFixed(0)}×${h.toFixed(0)} mm image.`);
        };
        img.onerror = () => banner("⚠️ Couldn't read that image.");
        img.src = dataURL;
        return true;
      }

      window.ModelSmith3D = Object.assign(window.ModelSmith3D || {}, { applyImageTexture, createImagePlane });

      // Expose the 3D timeline to the shared history panel. That panel's script
      // runs after this one, so registrations go into a queue it drains on load.
      (window.__historyPending = window.__historyPending || []).push(['model', {
        list: () => historyTimeline,
        index: () => historyIndex,
        jump: (i) => jumpToHistory(i),
        state: () => window.ms3D ? ms3D.state() : {},
        limit: HISTORY_LIMIT
      }]);

      function paintFaceRegion(mesh, faceIndex, hex) {
        ensureVertexColors(mesh);
        const g = mesh.geometry;
        const pos = g.attributes.position;
        const col = g.attributes.color;
        const triCount = pos.count / 3;
        if (faceIndex == null || faceIndex < 0 || faceIndex >= triCount) return;

        // Triangle normal helper (local space is fine — we compare within one mesh).
        const triN = (ti) => {
          const a = new THREE.Vector3().fromBufferAttribute(pos, ti*3);
          const b = new THREE.Vector3().fromBufferAttribute(pos, ti*3+1);
          const c = new THREE.Vector3().fromBufferAttribute(pos, ti*3+2);
          return new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).normalize();
        };
        const triVerts = (ti) => [0,1,2].map(k => new THREE.Vector3().fromBufferAttribute(pos, ti*3+k));

        // Build a shared-edge adjacency by matching vertex positions (rounded key).
        const key = (v) => `${v.x.toFixed(2)}_${v.y.toFixed(2)}_${v.z.toFixed(2)}`;
        const edgeMap = new Map();
        for (let ti = 0; ti < triCount; ti++) {
          const vs = triVerts(ti).map(key);
          for (let e = 0; e < 3; e++) {
            const k = [vs[e], vs[(e+1)%3]].sort().join('|');
            if (!edgeMap.has(k)) edgeMap.set(k, []);
            edgeMap.get(k).push(ti);
          }
        }

        const startN = triN(faceIndex);
        const visited = new Set([faceIndex]);
        const stack = [faceIndex];
        while (stack.length) {
          const ti = stack.pop();
          const vs = triVerts(ti).map(key);
          for (let e = 0; e < 3; e++) {
            const k = [vs[e], vs[(e+1)%3]].sort().join('|');
            (edgeMap.get(k) || []).forEach(nb => {
              if (visited.has(nb)) return;
              if (triN(nb).dot(startN) > 0.995) { visited.add(nb); stack.push(nb); } // same plane
            });
          }
        }

        const c = new THREE.Color(hex);
        visited.forEach(ti => { for (let k = 0; k < 3; k++) col.setXYZ(ti*3+k, c.r, c.g, c.b); });
        col.needsUpdate = true;
        return visited.size;
      }

      // Paint every vertex within the brush radius of a world-space hit point. Used
      // for freehand brushing — colours blend toward the target so overlapping
      // strokes build up smoothly. Auto-densifies a too-coarse mesh once so the
      // brush has vertices fine enough to leave a clean mark.
      function paintBrushAt(mesh, worldPoint, hex, worldRadius, opacity) {
        ensureVertexColors(mesh);
        // densify once if the surface is too coarse for the brush (like sculpt does)
        if (!mesh.userData._paintDensified) {
          const pos0 = mesh.geometry.attributes.position;
          const scale = (mesh.scale.x + mesh.scale.y + mesh.scale.z) / 3;
          let sum = 0, cnt = 0;
          const a = new THREE.Vector3(), b = new THREE.Vector3();
          for (let i = 0; i < Math.min(pos0.count, 300); i += 3) { a.fromBufferAttribute(pos0, i); b.fromBufferAttribute(pos0, i+1); sum += a.distanceTo(b); cnt++; }
          const avgEdge = (cnt ? sum/cnt : 1) * scale;
          let passes = 0, edge = avgEdge;
          while (edge > worldRadius / 2.5 && passes < 3 && (mesh.geometry.attributes.position.count/3) < 400000) { passes++; edge /= 2; }
          if (passes > 0) { const s = subdivideGeometry(mesh.geometry, passes); mesh.geometry.dispose(); mesh.geometry = s; }
          mesh.userData._paintDensified = true;
        }

        const g = mesh.geometry;
        const pos = g.attributes.position;
        const col = g.attributes.color;
        const target = new THREE.Color(hex);
        const flow = (opacity == null ? 1 : opacity);   // 0..1 — how strongly this dab tints
        // work in local space: convert the world hit point and radius into the mesh
        const localPt = mesh.worldToLocal(worldPoint.clone());
        const localRadius = worldRadius / ((mesh.scale.x + mesh.scale.y + mesh.scale.z) / 3);
        const r2 = localRadius * localRadius;
        let painted = 0;
        const v = new THREE.Vector3();
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i);
          const dx = v.x - localPt.x, dy = v.y - localPt.y, dz = v.z - localPt.z;
          const d2 = dx*dx + dy*dy + dz*dz;
          if (d2 <= r2) {
            const t = 1 - Math.sqrt(d2) / localRadius;      // 1 at centre → 0 at edge
            const w = Math.min(1, t * 1.6) * flow;          // soft edge × opacity
            col.setX(i, col.getX(i) * (1-w) + target.r * w);
            col.setY(i, col.getY(i) * (1-w) + target.g * w);
            col.setZ(i, col.getZ(i) * (1-w) + target.b * w);
            painted++;
          }
        }
        if (painted) col.needsUpdate = true;
        return painted;
      }

      // Paint a continuous smear from `fromWorld` to `toWorld` by stamping overlapping
      // dabs along the segment. This is what makes a fast drag read as a solid line
      // instead of a dotted trail of separate dabs. Spacing is a fraction of the brush
      // radius so consecutive stamps overlap. To avoid double-darkening where stamps
      // overlap within one stroke (which would make the line patchy at low opacity),
      // we paint each spanned vertex only once per call at the strongest weight.
      function paintBrushSmear(mesh, fromWorld, toWorld, hex, worldRadius, opacity) {
        ensureVertexColors(mesh);
        // (densify handled by paintBrushAt's first call, but ensure it here too)
        if (!mesh.userData._paintDensified) { paintBrushAt(mesh, toWorld, hex, worldRadius, 0); }

        const g = mesh.geometry;
        const pos = g.attributes.position;
        const col = g.attributes.color;
        const target = new THREE.Color(hex);
        const flow = (opacity == null ? 1 : opacity);

        const scale = (mesh.scale.x + mesh.scale.y + mesh.scale.z) / 3;
        const localRadius = worldRadius / scale;
        const A = mesh.worldToLocal(fromWorld.clone());
        const B = mesh.worldToLocal(toWorld.clone());
        const seg = B.clone().sub(A);
        const segLen = seg.length();
        const r2 = localRadius * localRadius;

        // For each vertex, find its distance to the segment (not just the endpoint),
        // so the whole swept capsule gets painted evenly in one pass.
        const v = new THREE.Vector3(), ap = new THREE.Vector3();
        let painted = 0;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i);
          ap.copy(v).sub(A);
          let tt = segLen > 1e-9 ? ap.dot(seg) / (segLen*segLen) : 0;
          tt = Math.max(0, Math.min(1, tt));
          const cx = A.x + seg.x*tt, cy = A.y + seg.y*tt, cz = A.z + seg.z*tt;
          const dx = v.x-cx, dy = v.y-cy, dz = v.z-cz;
          const d2 = dx*dx + dy*dy + dz*dz;
          if (d2 <= r2) {
            const dist = Math.sqrt(d2);
            const t = 1 - dist / localRadius;
            const w = Math.min(1, t * 1.6) * flow;
            col.setX(i, col.getX(i) * (1-w) + target.r * w);
            col.setY(i, col.getY(i) * (1-w) + target.g * w);
            col.setZ(i, col.getZ(i) * (1-w) + target.b * w);
            painted++;
          }
        }
        if (painted) col.needsUpdate = true;
        return painted;
      }

      // Reset a mesh back to the default grey solid (drops vertex colours).
      function resetObjectColor(mesh) {        if (mesh.geometry.attributes.color) mesh.geometry.deleteAttribute('color');
        if (!Array.isArray(mesh.material)) {
          mesh.material.vertexColors = false;
          mesh.material.color.setHex(0x8a9bb8);
          mesh.material.needsUpdate = true;
        }
        mesh.userData.vcReady = false;
      }

      // Click handler while the Paint tool is active.
      function handlePaintClick() {
        const targets = objects.filter(o => o.visible && !o.userData.isSketch && o.geometry);
        const hits = raycaster.intersectObjects(targets, true);
        if (!hits.length) return false;
        let mesh = hits[0].object;
        while (mesh.parent && mesh.parent !== scene && !mesh.geometry) mesh = mesh.parent;
        if (!mesh.geometry) return false;

        if (paintMode === 'object') {
          paintWholeObject(mesh, paintColor);
          banner("Object painted.");
          saveHistory();
        } else if (paintMode === 'face') {
          const n = paintFaceRegion(mesh, hits[0].faceIndex, paintColor);
          banner(n ? `Painted a face (${n} triangle${n>1?'s':''}).` : "Painted.");
          saveHistory();
        } else { // brush — first dab; further dabs come from drag, one undo per stroke
          paintBrushAt(mesh, hits[0].point, paintColor, paintBrushSize, paintOpacity);
          paintStroke.active = true;
          paintStroke.mesh = mesh;
          paintStroke.lastWorld = hits[0].point.clone();
        }
        return true;
      }

      // Continue a brush stroke as the pointer drags across the surface. We paint a
      // continuous smear from the previous point to the current one so quick drags
      // draw a solid line rather than a dotted trail.
      function handlePaintStroke() {
        if (!paintStroke.active) return;
        const targets = objects.filter(o => o.visible && !o.userData.isSketch && o.geometry);
        const hits = raycaster.intersectObjects(targets, true);
        if (!hits.length) return;
        let mesh = hits[0].object;
        while (mesh.parent && mesh.parent !== scene && !mesh.geometry) mesh = mesh.parent;
        if (!mesh.geometry) return;
        const here = hits[0].point;
        // If we're still on the same mesh and have a previous point, smear between
        // them; otherwise just stamp a dab (e.g. first move, or moved onto a new mesh).
        if (paintStroke.lastWorld && mesh === paintStroke.mesh) {
          paintBrushSmear(mesh, paintStroke.lastWorld, here, paintColor, paintBrushSize, paintOpacity);
        } else {
          paintBrushAt(mesh, here, paintColor, paintBrushSize, paintOpacity);
        }
        paintStroke.mesh = mesh;
        paintStroke.lastWorld = here.clone();
      }

      // End a brush stroke (pointer up): record one history entry for the whole stroke.
      function endPaintStroke() {
        if (paintStroke.active) { paintStroke.active = false; paintStroke.mesh = null; paintStroke.lastWorld = null; saveHistory(); }
      }

      // Apply a true tangent-arc fillet to each picked edge. For a box/extrusion
      // edge (two flat faces meeting along a straight line) this builds the exact
      // rounded surface: both faces are inset by the setback and a cylindrical arc
      // of `radius` tangent to both faces is stitched across the edge.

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
      // ── Ruler / measuring tool ──────────────────────────────────────────
      // Draws a small marker at each clicked point and a dashed "ghost" line
      // between them with a floating distance label. Nothing here is added to
      // `objects`, so it never gets selected, exported, or affects undo.
      // Points snap onto the nearest mesh vertex (corner/edge point) under the
      // cursor, judged in screen space so it works at any zoom level.
      let measureHoverMarker = null;

      function makeMeasureMarker(pt, color) {
        const geo = new THREE.SphereGeometry(1.3, 12, 12);
        const mat = new THREE.MeshBasicMaterial({ color: color || 0x5dd6ff, depthTest: false, transparent: true, opacity: 0.9 });
        const m = new THREE.Mesh(geo, mat);
        m.position.copy(pt);
        m.renderOrder = 999;
        scene.add(m);
        return m;
      }

      function makeMeasureLabelSprite(text) {
        const canvas = document.createElement('canvas');
        canvas.width = 176; canvas.height = 50;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = 'rgba(18,20,26,0.88)';
        if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(2, 2, 172, 46, 9); ctx.fill(); }
        else { ctx.fillRect(2, 2, 172, 46); }
        ctx.strokeStyle = '#5dd6ff'; ctx.lineWidth = 2;
        if (ctx.roundRect) { ctx.beginPath(); ctx.roundRect(2, 2, 172, 46, 9); ctx.stroke(); }
        ctx.font = '600 20px "JetBrains Mono", monospace';
        ctx.fillStyle = '#eaf6ff';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(text, 88, 26);
        const tex = new THREE.CanvasTexture(canvas);
        tex.needsUpdate = true;
        const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, depthWrite: false, transparent: true });
        const spr = new THREE.Sprite(mat);
        spr.scale.set(9.5, 2.7, 1);
        spr.renderOrder = 1000;
        return spr;
      }

      // Project a world point to on-screen pixel coordinates (relative to the
      // viewport canvas) so snapping distance stays consistent at any zoom.
      function measureScreenPos(worldPt) {
        const p = worldPt.clone().project(camera);
        const rect = renderer.domElement.getBoundingClientRect();
        return { x: (p.x + 1) / 2 * rect.width, y: (1 - p.y) / 2 * rect.height };
      }

      // Look at every vertex of the hit mesh and snap onto the nearest one to
      // the cursor, provided it's within a small pixel radius. Returns null if
      // nothing is close enough, so the raw surface hit point is used instead.
      function findMeasureSnapVertex(obj, screenPt) {
        const geo = obj.geometry;
        if (!geo || !geo.attributes || !geo.attributes.position) return null;
        const pos = geo.attributes.position;
        const m = obj.matrixWorld;
        const v = new THREE.Vector3();
        const threshold = 20; // px
        let best = null, bestDist = threshold;
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(m);
          const s = measureScreenPos(v);
          const dx = s.x - screenPt.x, dy = s.y - screenPt.y;
          const d = Math.sqrt(dx*dx + dy*dy);
          if (d < bestDist) { bestDist = d; best = v.clone(); }
        }
        return best;
      }

      // Resolves the point a measure click/hover should use right now: a
      // snapped vertex if one is close by, otherwise the raw raycast hit.
      // Returns { point, snapped } or null if nothing is under the cursor.
      function getMeasurePoint() {
        const selectable = objects.filter(o => o.visible);
        const intersects = raycaster.intersectObjects(selectable, true);
        if (!intersects.length) return null;
        const hit = intersects[0];
        const snapVertex = findMeasureSnapVertex(hit.object, lastPointerScreen);
        return snapVertex ? { point: snapVertex, snapped: true } : { point: hit.point.clone(), snapped: false };
      }

      function clearMeasurePreview() {
        if (measureState.preview) { scene.remove(measureState.preview); measureState.preview = null; }
      }

      function clearMeasureHover() {
        if (measureHoverMarker) { scene.remove(measureHoverMarker); measureHoverMarker = null; }
      }

      function clearMeasure() {
        [measureState.marker1, measureState.marker2, measureState.line, measureState.preview, measureState.label].forEach(o => {
          if (o) scene.remove(o);
        });
        measureState = { p1: null, p2: null, marker1: null, marker2: null, line: null, preview: null, label: null };
        const ro = document.getElementById('measure-readout'); if (ro) ro.textContent = '—';
      }

      function drawMeasureLine() {
        if (measureState.line) { scene.remove(measureState.line); measureState.line = null; }
        if (measureState.label) { scene.remove(measureState.label); measureState.label = null; }
        clearMeasurePreview();

        const geo = new THREE.BufferGeometry().setFromPoints([measureState.p1, measureState.p2]);
        const mat = new THREE.LineDashedMaterial({ color: 0x5dd6ff, dashSize: 3, gapSize: 2, depthTest: false, transparent: true, opacity: 0.95 });
        const line = new THREE.Line(geo, mat);
        line.computeLineDistances();
        line.renderOrder = 998;
        scene.add(line);
        measureState.line = line;

        const dist = measureState.p1.distanceTo(measureState.p2);
        const mid = measureState.p1.clone().add(measureState.p2).multiplyScalar(0.5);
        const label = makeMeasureLabelSprite(dist.toFixed(2) + ' mm');
        label.position.copy(mid);
        scene.add(label);
        measureState.label = label;

        const ro = document.getElementById('measure-readout'); if (ro) ro.textContent = dist.toFixed(2) + ' mm';
        banner(`Distance: ${dist.toFixed(2)} mm — click again to start a new measurement.`);
      }

      // Runs on every pointer move while the ruler tool is active: shows a
      // hover marker at the point a click would land on right now (brighter
      // green when snapped to a vertex), and updates the live ghost preview
      // line once the first point has been placed.
      function updateMeasurePreview() {
        const found = getMeasurePoint();
        if (!found) { clearMeasureHover(); clearMeasurePreview(); return; }
        const { point: pt, snapped } = found;

        if (!measureHoverMarker) measureHoverMarker = makeMeasureMarker(pt, snapped ? 0x2dd4a0 : 0x5dd6ff);
        measureHoverMarker.position.copy(pt);
        measureHoverMarker.material.color.setHex(snapped ? 0x2dd4a0 : 0x5dd6ff);
        measureHoverMarker.visible = true;

        if (measureState.p1 && !measureState.p2) {
          if (measureState.preview) scene.remove(measureState.preview);
          const geo = new THREE.BufferGeometry().setFromPoints([measureState.p1, pt]);
          const mat = new THREE.LineDashedMaterial({ color: 0x5dd6ff, dashSize: 2, gapSize: 2, depthTest: false, transparent: true, opacity: 0.45 });
          const line = new THREE.Line(geo, mat);
          line.computeLineDistances();
          line.renderOrder = 997;
          scene.add(line);
          measureState.preview = line;
        } else {
          clearMeasurePreview();
        }
      }

      function handleMeasureClick() {
        const found = getMeasurePoint();
        if (!found) { banner("⚠️ Click on a solid's surface (near a corner to snap) to place a measuring point."); return; }
        const pt = found.point;

        if (measureState.p1 && measureState.p2) clearMeasure();

        if (!measureState.p1) {
          measureState.p1 = pt;
          measureState.marker1 = makeMeasureMarker(pt);
          banner(found.snapped ? "Point 1 snapped to a vertex — click a second point to measure." : "Point 1 set — click a second point to measure the distance.");
        } else {
          measureState.p2 = pt;
          measureState.marker2 = makeMeasureMarker(pt);
          drawMeasureLine();
        }
      }

      function updateMouse(e) {
        const rect = renderer.domElement.getBoundingClientRect();
        mouse.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        mouse.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        lastPointerScreen.x = e.clientX - rect.left;
        lastPointerScreen.y = e.clientY - rect.top;
        raycaster.setFromCamera(mouse, camera);
      }

      // Sketch snapping options — toggleable, so free drawing is still possible.
      let sketchSnap = { grid: false, gridSize: 5, points: true, angle: false, angleStep: 15 };

      // Snaps within a fixed distance on screen, whatever the zoom: ends first,
      // then middles and centres, then anywhere along a line. `free` skips the
      // angle rules (used while dragging points).
      function snapPoint(pt, free) {
        activeSketch.isSnapped = false; activeSketch.snapKind = null; activeSketch.guide = null;
        const px = sketchPx(), reach = pickPx(11, 20) * px, tmp = activeSketch.tempPoints || [];
        const take = (p, kind) => { pt.copy(p); activeSketch.isSnapped = true; activeSketch.snapKind = kind; return pt; };
        if (sketchSnap.points && !(free && activeSketch.drag && !activeSketch.drag.moved)) {
          const segs = activeSketch.drag ? activeSketch.drag.orig : activeSketch.segments;
          let best = null, bd = reach, kind = null;
          const see = (p, k, bias) => { if (activeSketch.drag && p.distanceTo(activeSketch.drag.from) < 0.01) return; const d = pt.distanceTo(p) + bias * px; if (d < bd) { bd = d; best = p; kind = k; } };
          tmp.forEach(p => see(p, 'end', 0));
          const curves = new Map();
          segs.forEach(s => {
            if (s.c) { let l = curves.get(s.c); if (!l) curves.set(s.c, l = []); l.push(s); return; }
            see(s.p1, 'end', 0); see(s.p2, 'end', 0);
            see(s.p1.clone().add(s.p2).multiplyScalar(0.5), 'middle', 2);
          });
          curves.forEach(l => {
            const count = new Map(), key = p => p.x.toFixed(2) + ',' + p.y.toFixed(2);
            l.forEach(s => [s.p1, s.p2].forEach(p => { const k = key(p), h = count.get(k); if (h) h.n++; else count.set(k, { n: 1, p }); }));
            let ends = 0; count.forEach(h => { if (h.n === 1) { ends++; see(h.p, 'end', 0); } });
            if (!ends && l.length > 7) { const c = new THREE.Vector2(); l.forEach(s => c.add(s.p1)); see(c.divideScalar(l.length), 'middle', 2); }   // centre of a circle
          });
          if (best) return take(best, kind);
          if (!free) {
            bd = reach * 0.6;
            segs.forEach(s => {
              const d = s.p2.clone().sub(s.p1), t = pt.clone().sub(s.p1).dot(d) / d.lengthSq(); if (t < 0 || t > 1) return;
              const q = s.p1.clone().addScaledVector(d, t), dist = q.distanceTo(pt); if (dist < bd) { bd = dist; best = q; }
            });
            if (best) return take(best, 'line');
          }
        }
        if (!free && tmp.length && (activeSketch.tool === 'line' || activeSketch.tool === 'arc3')) {
          const a = tmp[tmp.length - 1], dx = pt.x - a.x, dy = pt.y - a.y, len = Math.hypot(dx, dy);
          if (len > 0.01) {
            // Angle lock if it's on; otherwise a gentle pull to level and square.
            const step = (sketchSnap.angle || shiftHeld ? sketchSnap.angleStep : 90) * Math.PI / 180, raw = Math.atan2(dy, dx), ang = Math.round(raw / step) * step;
            if (sketchSnap.angle || shiftHeld || Math.abs(raw - ang) * len < 6 * px) {
              const dir = new THREE.Vector2(Math.cos(ang), Math.sin(ang)); let l = len * Math.cos(raw - ang);
              if (sketchSnap.grid) l = Math.round(l / sketchSnap.gridSize) * sketchSnap.gridSize || l;
              activeSketch.guide = { from: a.clone(), dir };
              return take(a.clone().addScaledVector(dir, l), 'angle');
            }
          }
        }
        if (sketchSnap.grid) { const g = sketchSnap.gridSize; return take(new THREE.Vector2(Math.round(pt.x / g) * g, Math.round(pt.y / g) * g), 'grid'); }
        return pt;
      }

      let _tap = null;                  // a finger that hasn't lifted yet
      function onPointerDown(e, lifted) {
        if (e.pointerType === 'touch' && !lifted) {
          if (!e.isPrimary) { if (_tap) { _tap = null; if (currentMode === 'sketching') { activeSketch.drag = null; renderSegments(); } } return; }
          const waits = (currentMode === 'sketching' && activeSketch.tool !== 'move') || currentMode === 'arm_plane' || activeTool === 'fillet';
          if (waits) { _tap = { id: e.pointerId, x: e.clientX, y: e.clientY }; updateMouse(e); if (currentMode === 'sketching') handleSketchMove(); return; }
        }
        if (e.button !== 0 || (transformControl && transformControl.axis !== null)) return;
        isMouseDown = true;
        updateMouse(e);

        if (currentMode === 'sketching') { handleSketchDown(); return; }
        if (currentMode === 'sculpt') { handleSculptStroke(); return; }
        if (currentMode === 'measure') { handleMeasureClick(); return; }

        // Array centre pick: the next click on the model sets the rotation centre.
        if (arrayPickingCentre) {
          const hits = raycaster.intersectObjects(objects.filter(o => o.visible), true);
          if (hits.length) {
            arrayCentrePoint = hits[0].point.clone();
            const st = document.getElementById('array-centre-status');
            if (st) st.textContent = `Centre: picked point (${arrayCentrePoint.x.toFixed(1)}, ${arrayCentrePoint.y.toFixed(1)})`;
            banner("Rotation centre set. Now press Create array.");
          } else {
            banner("No surface there — click on your object to set the centre.");
          }
          arrayPickingCentre = false;
          currentMode = 'select';
          return;
        }

        // Fillet tool: clicking an edge picks/unpicks it (doesn't change selection).
        if (activeTool === 'fillet' && filletState.edges.length) {
          if (filletClickPick()) return;
        }

        // Push/Pull tool: clicking a face on a solid selects that face directly
        // (as an alternative to picking a baked sketch layer from the panel).
        // Shift-click or multi-select mode adds more faces to push/pull together.
        if (activeTool === 'pushpull') {
          if (handlePushPullFaceClick(e)) return;
        }

        // Paint tool: clicking the model paints it, doesn't select/transform.
        if (activeTool === 'paint') {
          handlePaintClick();
          return;
        }

        const selectable = objects.filter(o => o.visible);
        const intersects = raycaster.intersectObjects(selectable, true);

        if (currentMode === 'arm_plane') {
          if (intersects.length > 0) {
            const fn = intersects[0].face
              ? intersects[0].face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(intersects[0].object.matrixWorld)).normalize()
              : new THREE.Vector3(0, 0, 1);
            initSketchPlane(intersects[0].point, fn);
          } else initSketchPlane(new THREE.Vector3(0,0,0), new THREE.Vector3(0,0,1));
          return;
        }

        if (intersects.length > 0) {
          let target = intersects[0].object;
          while (target.parent && target.parent !== scene && !target.userData.isSketch && target.parent !== groupPivot) { target = target.parent; }
          // if the hit object is currently parented under the group pivot, resolve to it
          if (target.parent === groupPivot) { /* keep target */ }

          if (activeTool === 'fillet') {
            selectOnly(target);
            transformControl.detach();
            beginFilletEdgePicking();
          } else if (multiSelectMode || e.shiftKey) {
            toggleInSelection(target);
          } else {
            selectOnly(target);
          }
        } else {
          // clicking empty space clears (unless holding shift, which keeps the set)
          if (!(multiSelectMode || e.shiftKey)) {
            clearSelection();
            if (activeTool === 'fillet') resetFillet();
          }
        }
        updateStatus(); updateFloatingHUD();
      }

      function onPointerMove(e) {
        updateMouse(e);
        if (currentMode === 'sketching') { handleSketchMove(); }
        else if (currentMode === 'sculpt') {
          updateSculptRing();
          if (isMouseDown) handleSculptStroke();
        }
        else if (activeTool === 'paint') {
          if (isMouseDown && paintMode === 'brush') handlePaintStroke();
        }
        else if (activeTool === 'fillet') { filletHover(); }
        else if (currentMode === 'measure') { updateMeasurePreview(); }
      }

      // Lays the ring cursor tangent to the surface under the pointer, sized to the
      // brush radius, so you always see the exact sculpt footprint.
      function updateSculptRing() {
        if (!sculptBrush.ring) return;
        const targetable = objects.filter(o => !o.userData.isSketch && o.visible);
        const hits = raycaster.intersectObjects(targetable, true);
        if (hits.length === 0) { sculptBrush.ring.visible = false; return; }
        const hit = hits[0];
        if (!hit.face) { sculptBrush.ring.visible = false; return; }
        // world-space surface normal
        const n = hit.face.normal.clone().applyMatrix3(new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld)).normalize();
        sculptBrush.ring.position.copy(hit.point).addScaledVector(n, 0.05); // lift slightly to avoid z-fight
        sculptBrush.ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
        sculptBrush.ring.scale.setScalar(sculptBrush.radius);
        sculptBrush.ring.material.color.setHex(sculptBrush.type === 'add' ? 0x2dd4a0 : 0xf5a623);
        sculptBrush.ring.visible = true;
      }

      function onPointerUp(e) {
        if (_tap && e && e.pointerId === _tap.id) {
          const slid = Math.hypot(e.clientX - _tap.x, e.clientY - _tap.y) > 14; _tap = null;
          // when sketching, sliding is how you aim: the point lands where you let go
          if (!slid || currentMode === 'sketching') onPointerDown(e, true);
        }
        if (currentMode === 'sketching') handleSketchUp();
        if (isMouseDown && currentMode === 'sculpt') { saveHistory(); }
        if (activeTool === 'paint') endPaintStroke();
        isMouseDown = false;
      }

      function setEmissive(obj, hex) {
        if (obj.material) {
          if (!Array.isArray(obj.material)) { if(obj.material.emissive) obj.material.emissive.setHex(hex); } 
          else { obj.material.forEach(m => { if(m.emissive) m.emissive.setHex(hex); }); }
        }
        if(obj.children) obj.children.forEach(c => setEmissive(c, hex));
      }

      // ── Central selection management ────────────────────────────────────────
      // Keeps the highlight state and the transform gizmo in sync with `selected`.
      // One object → gizmo attaches directly. Two or more → the gizmo drives an
      // invisible pivot at their combined centre and every selected object follows
      // the pivot's motion, so they move/rotate/scale together as a set.
      // ── X-ray ───────────────────────────────────────────────────────────────
      // When the thing you've selected sits inside something else, the enclosing
      // object hides it completely — which is exactly the case when you're
      // checking a cavity, a mould pattern or a hollowed part. Any object that
      // encloses the selection is switched to a translucent blue wireframe so you
      // can see through it, while the selection itself stays solid.
      const _xrayOrig = new Map();       // uuid -> saved material state

      function xrayRestore(o) {
        const saved = _xrayOrig.get(o.uuid);
        if (!saved) return;
        o.traverse(c => {
          if (!c.isMesh || !c.material) return;
          const s = saved.get(c.uuid);
          if (!s) return;
          c.material.transparent = s.transparent;
          c.material.opacity = s.opacity;
          c.material.wireframe = s.wireframe;
          c.material.depthWrite = s.depthWrite;
          if (c.material.color && s.color !== undefined) c.material.color.setHex(s.color);
          c.material.needsUpdate = true;
        });
        _xrayOrig.delete(o.uuid);
      }
      function xrayApply(o) {
        if (_xrayOrig.has(o.uuid)) return;      // already ghosted
        const saved = new Map();
        o.traverse(c => {
          if (!c.isMesh || !c.material) return;
          saved.set(c.uuid, {
            transparent: c.material.transparent,
            opacity: c.material.opacity,
            wireframe: c.material.wireframe,
            depthWrite: c.material.depthWrite,
            color: c.material.color ? c.material.color.getHex() : undefined
          });
          c.material.transparent = true;
          c.material.opacity = 0.22;
          c.material.wireframe = true;
          c.material.depthWrite = false;      // so the solid inside always shows
          if (c.material.color) c.material.color.setHex(0x4da6ff);
          c.material.needsUpdate = true;
        });
        _xrayOrig.set(o.uuid, saved);
      }
      function xrayClearAll() {
        [...(_xrayOrig.keys())].forEach(id => {
          const o = objects.find(x => x.uuid === id);
          if (o) xrayRestore(o); else _xrayOrig.delete(id);
        });
      }
      // Does `outer` fully contain `inner`? Bounding boxes are enough here — the
      // point is "you can't see it", not an exact containment proof, and a box
      // test costs nothing on a scene of hundreds of parts.
      function xrayEncloses(outer, inner) {
        outer.updateMatrixWorld(true); inner.updateMatrixWorld(true);
        const bo = new THREE.Box3().setFromObject(outer);
        const bi = new THREE.Box3().setFromObject(inner);
        if (bo.isEmpty() || bi.isEmpty()) return false;
        // A small tolerance so a part touching the inside face still counts.
        const eps = 0.05;
        return bo.min.x - eps <= bi.min.x && bo.max.x + eps >= bi.max.x &&
               bo.min.y - eps <= bi.min.y && bo.max.y + eps >= bi.max.y &&
               bo.min.z - eps <= bi.min.z && bo.max.z + eps >= bi.max.z &&
               // and it must be genuinely bigger, or every object "encloses" itself
               bo.getSize(new THREE.Vector3()).length() > bi.getSize(new THREE.Vector3()).length() * 1.02;
      }
      let xrayEnabled = true;
      window.setXray = (on) => { xrayEnabled = on; refreshSelectionVisual(); if (window.invalidate3D) invalidate3D(); };
      window.getXray = () => xrayEnabled;
      // Test hook: report which objects are currently ghosted.
      window.__bounds = () => objects.map(o => { o.updateMatrixWorld(true);
        const b=new THREE.Box3().setFromObject(o); const s=b.getSize(new THREE.Vector3());
        return { name:(o.userData.name||o.name||'?'),
                 min:[+b.min.x.toFixed(1),+b.min.y.toFixed(1),+b.min.z.toFixed(1)],
                 max:[+b.max.x.toFixed(1),+b.max.y.toFixed(1),+b.max.z.toFixed(1)] }; });
      window.__xrayState = () => objects.map(o => {
        let wf=false, op=1;
        o.traverse(c => { if (c.isMesh && c.material) { wf = wf || !!c.material.wireframe; op = c.material.opacity; } });
        return { name: (o.userData.name||o.name||'?'), ghosted: wf, opacity: op };
      });

      function refreshSelectionVisual() {
        objects.forEach(o => setEmissive(o, 0x000000));
        selected.forEach(o => setEmissive(o, 0x12100e));

        xrayClearAll();
        if (!xrayEnabled || !selected.length) return;
        objects.forEach(o => {
          if (selected.includes(o) || o.userData.isSketch || !o.visible) return;
          // Ghost it if it encloses ANY selected object.
          if (selected.some(s => xrayEncloses(o, s))) xrayApply(o);
        });
      }

      function attachGizmoToSelection() {
        detachGroupPivot();
        // Stability: drop any objects that are no longer in the scene (deleted or
        // replaced by an operation) so a stale reference can't corrupt the pivot.
        selected = selected.filter(o => o && (o.parent === scene || o.parent === groupPivot));
        if (activeTool === 'fillet' || activeTool === 'pushpull') { transformControl.detach(); moveGizmoTarget = null; return; }   // arrows would catch the taps
        if (selected.length === 0) { transformControl.detach(); moveGizmoTarget = null; return; }
        if (selected.length === 1) { attachGizmoTarget(selected[0]); return; }

        // Multiple: build a pivot at the centre of all selected objects.
        const centre = new THREE.Vector3();
        const box = new THREE.Box3();
        selected.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
        box.getCenter(centre);

        groupPivot = new THREE.Object3D();
        groupPivot.position.copy(centre);
        scene.add(groupPivot);
        groupPivot.updateMatrixWorld(true);
        pivotPrevMatrix = groupPivot.matrixWorld.clone();

        // Parent each selected object under the pivot WITHOUT changing its world
        // transform, so dragging the pivot moves the whole set rigidly.
        // NOTE: this deliberately does NOT use THREE.SceneUtils.attach — in r128 that
        // is a deprecation stub that takes no arguments and silently does nothing, so
        // the objects never actually got parented and multi-select drags moved an
        // empty pivot. attachKeepWorld below is the real implementation.
        selected.forEach(o => attachKeepWorld(o, groupPivot));
        attachGizmoTarget(groupPivot);
      }

      // Attaches the gizmo to `target`. In Move mode this goes through
      // `movePivot` — an invisible proxy that's kept at the target's position
      // but is NEVER rotated — so the move arrows are always aligned to true
      // world X/Y/Z regardless of the target's own rotation, and dragging
      // "up" always moves it along world Z. Rotate/scale attach directly,
      // since those need to actually spin/resize the real object.
      function attachGizmoTarget(target) {
        transformControl.setSpace('world');
        const mode = transformControl.getMode ? transformControl.getMode() : 'translate';
        if (mode === 'translate') {
          moveGizmoTarget = target;
          movePivot.position.copy(target.position);
          movePivot.quaternion.identity();
          movePivotLastPos.copy(movePivot.position);
          transformControl.attach(movePivot);
        } else {
          moveGizmoTarget = null;
          transformControl.attach(target);
        }
      }

      // Reparent `child` under `parent` preserving its world transform (r128 has no
      // SceneUtils by default, so do it manually).
      function attachKeepWorld(child, parent) {
        child.updateMatrixWorld(true); parent.updateMatrixWorld(true);
        const world = child.matrixWorld.clone();
        parent.add(child);
        const inv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
        child.matrix.copy(inv.multiply(world));
        child.matrix.decompose(child.position, child.quaternion, child.scale);
        child.updateMatrixWorld(true);
      }

      // Release objects from the pivot back to the scene, keeping world transforms.
      function detachGroupPivot() {
        if (!groupPivot) return;
        [...groupPivot.children].forEach(c => attachKeepWorld(c, scene));
        scene.remove(groupPivot);
        groupPivot = null; pivotPrevMatrix = null;
      }

      // Replace the whole selection (single object or none).
      function selectOnly(obj) {
        selected = obj ? [obj] : [];
        refreshSelectionVisual();
        attachGizmoToSelection();
        updateStatus(); updateFloatingHUD();
      }

      // Toggle one object in/out of the current selection (multi-select).
      function toggleInSelection(obj) {
        if (!obj) return;
        detachGroupPivot();   // release pivot before changing membership
        const i = selected.indexOf(obj);
        if (i >= 0) selected.splice(i, 1); else selected.push(obj);
        refreshSelectionVisual();
        attachGizmoToSelection();
        updateStatus(); updateFloatingHUD();
      }

      // Select every top-level solid/sketch at once.
      function selectAllObjects() {
        selected = objects.slice();
        refreshSelectionVisual();
        attachGizmoToSelection();
        updateStatus(); updateFloatingHUD();
      }

      function clearSelection() {
        detachGroupPivot();
        selected = [];
        refreshSelectionVisual();
        transformControl.detach();
        updateStatus(); updateFloatingHUD();
      }

      // Snap the object(s) being dragged so their outer faces sit flush against
      // nearby objects. Uses world axis-aligned bounding boxes: for each of the
      // three axes we compare the moved box's min/max faces to every other object's
      // min/max faces and, if the closest pair is within SNAP_DIST, shift by exactly
      // the gap so the two faces coincide (touching, no overlap). One axis snaps at
      // a time (the nearest), which feels predictable when sliding pieces together.
      function applyObjectSnap() {
        // What is the gizmo driving? A single object, or the group pivot.
        const driven = (selected.length > 1 && groupPivot) ? groupPivot : selected[0];
        if (!driven) return;

        // Build the world AABB of the moved selection.
        const movingBox = new THREE.Box3();
        if (driven === groupPivot) groupPivot.children.forEach(c => movingBox.expandByObject(c));
        else movingBox.expandByObject(driven);
        if (movingBox.isEmpty()) return;

        // Candidate stationary objects (visible solids not in the selection).
        const others = objects.filter(o =>
          o.visible && !o.userData.isSketch && !selected.includes(o) && o !== groupPivot
        );
        if (others.length === 0) return;

        const axes = ['x', 'y', 'z'];
        let bestGap = SNAP_DIST, bestAxis = null, bestShift = 0;

        const movingCenter = new THREE.Vector3(); movingBox.getCenter(movingCenter);

        others.forEach(o => {
          const ob = new THREE.Box3().setFromObject(o);
          if (ob.isEmpty()) return;
          const otherCenter = new THREE.Vector3(); ob.getCenter(otherCenter);
          axes.forEach(ax => {
            // The two perpendicular axes must overlap so the faces actually front
            // each other; otherwise the objects aren't lined up to snap on `ax`.
            const o1 = ax === 'x' ? 'y' : 'x', o2 = ax === 'z' ? 'y' : 'z';
            const overlap = (a, b, p) => a.min[p] <= b.max[p] - 0.05 && a.max[p] >= b.min[p] + 0.05;
            const perpOverlap = overlap(movingBox, ob, o1) && overlap(movingBox, ob, o2);

            const candidates = [];

            if (snapEnabled && perpOverlap) {
              // Face snapping: bring two faces into flush contact. Only meaningful
              // when the objects front each other on the perpendicular axes.
              candidates.push(
                ob.min[ax] - movingBox.max[ax],  // my +face meets their -face
                ob.max[ax] - movingBox.min[ax],  // my -face meets their +face
                ob.min[ax] - movingBox.min[ax],  // align -faces
                ob.max[ax] - movingBox.max[ax]   // align +faces
              );
            }

            if (centerSnapEnabled) {
              // Center/inline snapping lines up the MIDDLES rather than the faces.
              // This needs no perpendicular overlap — that's what lets you drop a
              // small peg concentric inside a ring, or sit two parts in a row with
              // their centre-lines matching. Aligning the moving centre to the
              // other's centre on one axis leaves the other two axes free, so a
              // single call can make objects concentric (snap all three over
              // successive drags) or merely co-linear.
              candidates.push(otherCenter[ax] - movingCenter[ax]);
              // Also allow snapping the moving centre onto the other's faces — an
              // object's midline meeting the edge of another reads as "inline".
              candidates.push(ob.min[ax] - movingCenter[ax]);
              candidates.push(ob.max[ax] - movingCenter[ax]);
            }

            candidates.forEach(shift => {
              const d = Math.abs(shift);
              if (d > 0.02 && d < bestGap) { bestGap = d; bestAxis = ax; bestShift = shift; }
            });
          });
        });

        if (bestAxis) {
          driven.position[bestAxis] += bestShift;
          driven.updateMatrixWorld(true);
        }
      }

      // The correct sketch-plane → world matrix for a baked sketch, accounting for
      // the origin-recenter (so revolve/loft place geometry correctly even after the
      // sketch has been moved with the gizmo). projectionMatrix maps 2D→original
      // world; the group may since have been recentred and/or moved, so compose:
      //   groupWorld * translate(-originShift) * projectionMatrix
      function sketchWorldMatrix(grp) {
        grp.updateMatrixWorld(true);
        const proj = grp.userData.projectionMatrix || new THREE.Matrix4();
        const shift = grp.userData.originShift
          ? new THREE.Matrix4().makeTranslation(-grp.userData.originShift.x, -grp.userData.originShift.y, -grp.userData.originShift.z)
          : new THREE.Matrix4();
        return new THREE.Matrix4().multiplyMatrices(grp.matrixWorld, new THREE.Matrix4().multiplyMatrices(shift, proj));
      }

      function recenterMeshTransform(mesh) {
        mesh.geometry.computeBoundingBox();
        let center = new THREE.Vector3();
        mesh.geometry.boundingBox.getCenter(center);
        mesh.geometry.translate(-center.x, -center.y, -center.z);
        // ADD rather than overwrite: every caller except splitDisconnectedShells
        // creates a brand-new mesh at (0,0,0) right before this runs, so add and
        // overwrite were indistinguishable there. But splitDisconnectedShells
        // first copies the PARENT piece's already-correct world position onto
        // each new shell, then calls this a second time to give that shell its
        // own pivot -- and geometry.boundingBox at that point is in the
        // parent's local (already-shifted) frame, so the centre this computes
        // is an offset WITHIN that frame, not a world position. Overwriting
        // position with it discarded the real world offset and pulled every
        // disconnected shell back toward the parent's centre -- which is
        // exactly why a cut that split an object (text almost always does,
        // since letters are separate shells) moved the pieces to the origin
        // instead of leaving them where they were cut.
        mesh.position.add(center);
        mesh.updateMatrixWorld();
      }

      // Move a baked sketch GROUP's origin to the centre of the drawn shape, so the
      // move/scale/rotate gizmo sits on the geometry instead of at the plane origin.
      // We shift the child meshes/lines into local space around that centre and set
      // the group's position to the centre — the shape stays visually put, but its
      // transform origin (and the gizmo) is now on the shape.
      function recenterSketchGroup(group) {
        if (!group || !group.userData || !group.userData.isSketch) return;
        const box = new THREE.Box3();
        group.children.forEach(ch => { if (ch.geometry) { ch.geometry.computeBoundingBox(); box.expandByObject(ch); } });
        if (!isFinite(box.min.x)) return;
        const centre = new THREE.Vector3(); box.getCenter(centre);
        group.children.forEach(ch => { if (ch.geometry) ch.geometry.translate(-centre.x, -centre.y, -centre.z); });
        group.position.copy(centre);
        // Remember the recenter offset so revolve/loft (which use the original
        // plane-space projectionMatrix) can compensate for the group's new origin.
        group.userData.originShift = centre.clone();
        group.updateMatrixWorld(true);
      }

      function findSpatialIntersectionTarget(meshA) {
        meshA.updateMatrixWorld();
        let boxA = new THREE.Box3().setFromObject(meshA);
        
        for (let i = 0; i < objects.length; i++) {
          let meshB = objects[i];
          if (meshB === meshA || meshB.userData.isSketch || !meshB.visible) continue;
          
          meshB.updateMatrixWorld();
          let boxB = new THREE.Box3().setFromObject(meshB);
          
          if (boxA.intersectsBox(boxB)) return meshB;
        }
        return null;
      }

      // Every solid that overlaps the cutter — so one cut can carve several separate
      // (unmerged) bodies at once, instead of stopping at the first one it finds.
      function findAllIntersectionTargets(meshA) {
        meshA.updateMatrixWorld(true);
        const boxA = new THREE.Box3().setFromObject(meshA);
        const hits = [];
        objects.forEach(o => {
          if (o === meshA || o.userData.isSketch || !o.visible) return;
          o.updateMatrixWorld(true);
          const boxB = new THREE.Box3().setFromObject(o);
          if (boxA.intersectsBox(boxB)) hits.push(o);
        });
        return hits;
      }

      // Collect the real geometry-bearing meshes inside an object — a group returns
      // all its child solids, a plain mesh returns itself. Lets booleans work on
      // groups (which have no geometry of their own).
      function collectSolidMeshes(obj) {
        const out = [];
        const walk = (o) => {
          if (o.userData && o.userData.isSketch) return;
          if (o.geometry && o.geometry.attributes && o.geometry.attributes.position) out.push(o);
          if (o.children) o.children.forEach(walk);
        };
        walk(obj);
        return out;
      }

      // Split a mesh's geometry into separate objects wherever the triangles form
      // disconnected shells (e.g. cutting a tube out of a block leaves the block and
      // the loose inner core). Returns an array of new meshes, or null if it's one
      // connected piece.
      // strict = false (default): pieces count as joined if they share even one
      // vertex. That is what the Cut / mould tools want, because boolean output can
      // contain T-junctions that a stricter rule would shatter.
      // strict = true: pieces are joined only along shared edges, so bodies that
      // merely touch at a corner or along a line can be separated (used by Ungroup).
      function splitDisconnectedShells(mesh, strict) {
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = g.attributes.position;
        if (pos.count / 3 < 2) return null;
        const { comp, nComp, triCount } = labelLooseShells(pos, null, !!strict);
        if (nComp < 2) return null;   // single connected body — nothing to split

        // build one mesh per component. Bucket the triangles by shell in a single
        // pass first - scanning every triangle once per shell is O(shells x tris)
        // and crawls on scans/imports made of hundreds of loose pieces.
        const col = g.attributes.color;
        const made = [];
        const bucket = Array.from({ length: nComp }, () => []);
        for (let t = 0; t < triCount; t++) if (comp[t] >= 0) bucket[comp[t]].push(t);
        for (let c = 0; c < nComp; c++) {
          const verts = [], cols = [];
          for (const t of bucket[c]) {
            for (let k = 0; k < 3; k++) {
              const i = t*3+k;
              verts.push(pos.getX(i), pos.getY(i), pos.getZ(i));
              if (col) cols.push(col.getX(i), col.getY(i), col.getZ(i));
            }
          }
          if (!verts.length) continue;
          const ng = new THREE.BufferGeometry();
          ng.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
          if (cols.length) ng.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
          ng.computeVertexNormals();
          const m = new THREE.Mesh(ng, Array.isArray(mesh.material) ? mesh.material[0].clone() : mesh.material.clone());
          m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.scale.copy(mesh.scale);
          recenterMeshTransform(m);
          m.castShadow = true; m.receiveShadow = true;
          made.push(m);
        }
        return made.length > 1 ? made : null;
      }

      // Label every triangle with the loose part ("shell") it belongs to.
      // Vertices are welded by rounded position. Zero-area triangles are ignored
      // (comp = -1). Returns { comp, nComp, triCount }.
      //   loose  (strict = false): triangles sharing any vertex are one part.
      //   strict (strict = true):  triangles are joined only along an EDGE used by
      //     exactly two triangles (a normal manifold seam). Bodies that touch at a
      //     corner, or along a line (four triangles on one edge), stay separate.
      //     Slivers of 1-2 triangles that share a vertex with another part are
      //     re-attached to it, since those are almost always T-junction artefacts
      //     in the file rather than real loose pieces.
      function labelLooseShells(pos, idx, strict) {
        const n = idx ? idx.count : pos.count;
        const triCount = Math.floor(n / 3);
        const ids = new Int32Array(pos.count).fill(-1);
        const wmap = new Map();
        const vid = (i) => {
          if (ids[i] >= 0) return ids[i];
          const k = pos.getX(i).toFixed(3) + '_' + pos.getY(i).toFixed(3) + '_' + pos.getZ(i).toFixed(3);
          let id = wmap.get(k);
          if (id === undefined) { id = wmap.size; wmap.set(k, id); }
          return (ids[i] = id);
        };
        const tv = new Int32Array(triCount * 3);
        for (let i = 0; i < triCount * 3; i++) tv[i] = vid(idx ? idx.getX(i) : i);
        const nv = wmap.size + 1;
        const ok = new Uint8Array(triCount);
        for (let t = 0; t < triCount; t++) {
          const a = tv[t * 3], b = tv[t * 3 + 1], c = tv[t * 3 + 2];
          ok[t] = (a !== b && b !== c && a !== c) ? 1 : 0;
        }
        const parent = new Int32Array(triCount);
        for (let t = 0; t < triCount; t++) parent[t] = t;
        const find = (x) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
        const join = (a, b) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };
        if (!strict) {
          // any shared vertex joins
          const vFirst = new Int32Array(nv).fill(-1);
          for (let t = 0; t < triCount; t++) {
            if (!ok[t]) continue;
            for (let k = 0; k < 3; k++) {
              const v = tv[t * 3 + k];
              if (vFirst[v] < 0) vFirst[v] = t; else join(vFirst[v], t);
            }
          }
        } else {
          const ekey = (a, b) => (a < b ? a * nv + b : b * nv + a);
          // pass 1: how many triangles use each edge
          const uses = new Map();
          for (let t = 0; t < triCount; t++) {
            if (!ok[t]) continue;
            for (let k = 0; k < 3; k++) {
              const key = ekey(tv[t * 3 + k], tv[t * 3 + (k + 1) % 3]);
              uses.set(key, (uses.get(key) || 0) + 1);
            }
          }
          // pass 2: join the two triangles on every edge used by exactly two triangles
          const first = new Map();
          for (let t = 0; t < triCount; t++) {
            if (!ok[t]) continue;
            for (let k = 0; k < 3; k++) {
              const key = ekey(tv[t * 3 + k], tv[t * 3 + (k + 1) % 3]);
              if (uses.get(key) !== 2) continue;
              const o = first.get(key);
              if (o === undefined) first.set(key, t); else join(o, t);
            }
          }
          // pass 3: re-attach tiny slivers (<= 2 triangles) that touch another part
          const size = new Map();
          for (let t = 0; t < triCount; t++) if (ok[t]) { const r = find(t); size.set(r, (size.get(r) || 0) + 1); }
          const vFirst = new Int32Array(nv).fill(-1);
          for (let t = 0; t < triCount; t++) {
            if (!ok[t]) continue;
            for (let k = 0; k < 3; k++) {
              const v = tv[t * 3 + k];
              if (vFirst[v] < 0) { vFirst[v] = t; continue; }
              const ra = find(vFirst[v]), rb = find(t);
              if (ra !== rb && (size.get(ra) <= 2 || size.get(rb) <= 2)) {
                const merged = size.get(ra) + size.get(rb);
                join(ra, rb); size.set(find(ra), merged);
              }
            }
          }
        }
        const comp = new Int32Array(triCount).fill(-1);
        const label = new Map();
        let nComp = 0;
        for (let t = 0; t < triCount; t++) {
          if (!ok[t]) continue;
          const r = find(t);
          let l = label.get(r);
          if (l === undefined) { l = nComp++; label.set(r, l); }
          comp[t] = l;
        }
        return { comp, nComp, triCount };
      }

      // How many disconnected shells a geometry is made of (same rule as
      // splitDisconnectedShells, but no geometry is built), so an import can tell the
      // user it has loose parts without paying for a full split.
      function countLooseShells(geometry) {
        const pos = geometry && geometry.attributes && geometry.attributes.position;
        if (!pos) return 0;
        return labelLooseShells(pos, geometry.index, true).nComp;
      }

      // Builds a recentered mesh from a world-space CSG result. Colour comes
      // from the per-vertex colour attribute baked into the geometry (each
      // input solid's own colour, carried through the boolean by the CSG
      // engine) — not from whichever material happens to get passed in — so
      // e.g. a black block with red text on it keeps both colours after a
      // boolean/merge instead of the whole thing flattening to one colour.
      function csgToRecenteredMesh(csgResult, material) {
        const geo = window.CSGEngine.toGeometry(csgResult); // world-space geometry
        const mat = material.clone();
        mat.vertexColors = true;
        mat.color.setRGB(1, 1, 1); // avoid tinting the baked-in vertex colours
        const mesh = new THREE.Mesh(geo, mat);
        recenterMeshTransform(mesh);
        mesh.castShadow = true; mesh.receiveShadow = true;
        return mesh;
      }

      async function executeAutoBoolean(operation) {
        if (selected.length !== 1) return banner("⚠️ Select exactly 1 solid (or group) to use as the cutter.");
        if (selected[0].userData.isSketch) return banner("⚠️ Booleans work on solids — extrude the sketch first.");
        const cutterObj = selected[0];
        // A group has no geometry of its own; use its child solids as the cutter.
        const cutterMeshes = collectSolidMeshes(cutterObj);
        if (!cutterMeshes.length) return banner("⚠️ That selection has no solid geometry.");

        // Every overlapping body — so a single cut carves all of them, merged or not.
        const targetObjs = findAllIntersectionTargets(cutterObj);
        if (!targetObjs.length) return banner("⚠️ Bounds Error: The selected object must overlap another solid.");

        // Expand groups into their child solids so grouped targets can be cut too.
        const targetMeshes = [];
        targetObjs.forEach(t => collectSolidMeshes(t).forEach(m => targetMeshes.push({ mesh: m, root: t })));
        if (!targetMeshes.length) return banner("⚠️ Nothing solid to cut — the overlapping object has no geometry.");

        const triCount = (m) => (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
        let totalTris = cutterMeshes.reduce((s,m)=>s+triCount(m),0) + targetMeshes.reduce((s,t)=>s+triCount(t.mesh),0);
        // Only the slow solver needs a warning: closed solids take milliseconds.
        const slow = totalTris > 16000 && !cutterMeshes.concat(targetMeshes.map(t => t.mesh)).every(m => window.CSGEngine.fromMesh(m).isFastReady);
        if (slow && !window._boolHeavyOK) {
          const proceed = await msAsk({ title: 'This cut may take a while', text: `These shapes are very detailed (${Math.round(totalTris/1000)}k triangles), so the app may pause while it works. Lower-resolution shapes cut faster.`, yes: 'Carry on' });
          if (!proceed) { banner("Boolean cancelled."); return; }
          window._boolHeavyOK = true;
        }
        banner(targetMeshes.length > 1 ? `Cutting ${targetMeshes.length} bodies…` : "Computing boolean topology...");

        setTimeout(() => {
          try {
            xrayClearAll();        // or the see-through look would be baked into the result
            const CSG = window.CSGEngine;
            // Combine all cutter pieces into one CSG solid (handles grouped cutters).
            let bCut = CSG.fromMesh(cutterMeshes[0]);
            for (let i = 1; i < cutterMeshes.length; i++) bCut = bCut.union(CSG.fromMesh(cutterMeshes[i]));

            const created = [];
            const consumed = new Set();

            if (operation === 'split') {
              // Split: for each target, keep both the outside remainder and the
              // overlapping core as separate bodies.
              targetMeshes.forEach(({ mesh, root }) => {
                const bT = CSG.fromMesh(mesh);
                const outMesh = csgToRecenteredMesh(bT.subtract(bCut), mesh.material.clone());
                const inMesh  = csgToRecenteredMesh(bT.intersect(bCut), mesh.material.clone());
                [outMesh, inMesh].forEach(m => {
                  if (!m.geometry.attributes.position.count) return;
                  const parts = splitDisconnectedShells(m);
                  if (parts) parts.forEach(p => created.push(p)); else created.push(m);
                });
                consumed.add(root);
              });
            } else {
              targetMeshes.forEach(({ mesh, root }) => {
                const bT = CSG.fromMesh(mesh);
                let res;
                if (operation === 'union') res = bT.union(bCut);
                else if (operation === 'subtract') res = bT.subtract(bCut);   // target minus cutter
                else if (operation === 'intersect') res = bT.intersect(bCut);
                if (!res || !res.triangleCount) return;   // nothing left of this body
                const outMesh = csgToRecenteredMesh(res, mesh.material.clone());
                if (!outMesh.geometry.attributes.position.count) return;
                // Cutting can leave loose pieces (e.g. a tube's core inside a block) —
                // hand each disconnected shell back as its own object.
                const parts = splitDisconnectedShells(outMesh);
                if (parts) parts.forEach(p => created.push(p)); else created.push(outMesh);
                consumed.add(root);
              });
            }

            if (!created.length) return banner("⚠️ The result was empty — do the solids actually overlap?");

            // Remove the originals we replaced, plus the cutter (except for union,
            // where the cutter is absorbed into the result anyway).
            consumed.forEach(root => { scene.remove(root); objects = objects.filter(o => o !== root); });
            scene.remove(cutterObj); objects = objects.filter(o => o !== cutterObj);
            transformControl.detach();

            objects.forEach(o => setEmissive(o, 0x000000));
            created.forEach(m => { m.castShadow = true; m.receiveShadow = true; scene.add(m); objects.push(m); });
            selected = [created[0]]; setEmissive(created[0], 0x12100e); attachGizmoTarget(created[0]);
            transformControl.setSpace('world');
            saveHistory(); updateStatus(); updateFloatingHUD();
            const pieces = created.length;
            banner(`${operation === 'subtract' ? 'Cut' : operation === 'intersect' ? 'Intersect' : operation === 'split' ? 'Split' : 'Merge'} complete — ${pieces} piece${pieces>1?'s':''}.`);
          } catch(err) {
            console.error(err); banner("⚠️ CSG error — try nudging the objects so faces overlap cleanly.");
          } finally { refreshSelectionVisual(); }
          updateStatus(); updateFloatingHUD();
        }, 30);
      }

      function finalizeCSGOutput(resMesh, oldA, oldB) {
        resMesh.castShadow = true; resMesh.receiveShadow = true;
        scene.remove(oldA); scene.remove(oldB);
        objects = objects.filter(o => o !== oldA && o !== oldB);
        scene.add(resMesh); objects.push(resMesh);
        selected = [resMesh]; setEmissive(resMesh, 0x12100e); attachGizmoTarget(resMesh);
        transformControl.setSpace('world');
        saveHistory();
      }

      // ═══════════════════════════════════════════════════════════════════════════
      //   SLICE / CUT TOOL
      // ═══════════════════════════════════════════════════════════════════════════
      function computeSliceNormal() {
        // The engine itself is Z-up now, so this is a direct mapping — no
        // remapping between "user axes" and "engine axes" needed any more:
        //   Tilt X (front↔back)     → rotate about X
        //   Tilt Y (left↔right)     → rotate about Y
        //   Spin Z (about vertical) → rotate about Z
        // Starting flat (all sliders at 0) gives a horizontal cut, i.e. the
        // plane's rest orientation is exactly the up/down (Z) plane.
        // If the plane has been rotated by hand with the gizmo, that wins — the
        // sliders can't express every orientation, and silently snapping back to
        // them would undo the drag. Touching any tilt slider clears this and hands
        // control back to the sliders.
        if (sliceState.customNormal) return sliceState.customNormal.clone().normalize();
        const base = new THREE.Vector3(0, 0, 1);
        const euler = new THREE.Euler(
          THREE.MathUtils.degToRad(sliceState.rotX),
          THREE.MathUtils.degToRad(sliceState.rotY),
          THREE.MathUtils.degToRad(sliceState.rotZ),
          'XYZ'
        );
        return base.applyEuler(euler).normalize();
      }

      function computeSlicePoint() {
        const normal = computeSliceNormal();
        const c = new THREE.Vector3();
        if (selected.length > 0 && !selected[0].userData.isSketch) selected[0].getWorldPosition(c);
        return { point: c.addScaledVector(normal, sliceState.offset), normal };
      }

      function updateSlicePlaneHelper() {
        if (selected.length === 0 || selected[0].userData.isSketch) { sliceState.planeHelper.visible = false; return; }
        const { point, normal } = computeSlicePoint();
        const box = new THREE.Box3().setFromObject(selected[0]);
        const size = box.getSize(new THREE.Vector3()).length() * 0.8 || 60;
        // While the user is dragging the plane, don't fight them by snapping it back
        // to the object — instead read the drag back into the offset so the slider
        // stays in step and the cut happens exactly where the plane was left.
        if (sliceState.dragging) {
          // Rotating: the plane's own +Z is the cut normal, so read it straight off
          // the helper. This is what makes the rotate gizmo actually steer the cut
          // rather than just spinning the visual.
          if (transformControl.getMode && transformControl.getMode() === 'rotate') {
            const n = new THREE.Vector3(0, 0, 1).applyQuaternion(sliceState.planeHelper.quaternion).normalize();
            if (n.lengthSq() > 0.5) sliceState.customNormal = n;
          } else {
            // Moving: project the shift onto the normal to get the offset.
            const centre = new THREE.Vector3();
            selected[0].getWorldPosition(centre);
            const along = sliceState.planeHelper.position.clone().sub(centre).dot(normal);
            sliceState.offset = along;
            const off = document.getElementById('slice-off');
            if (off) {
              const lo = parseFloat(off.min), hi = parseFloat(off.max);
              off.value = Math.max(lo, Math.min(hi, along));
              const lbl = document.getElementById('slice-off-val');
              if (lbl) lbl.textContent = (Math.round(along * 10) / 10) + ' mm';
            }
          }
          // Keep the size right but leave position/orientation as dragged.
          sliceState.planeHelper.scale.set(size, size, 1);
          sliceState.planeHelper.visible = true;
          return;
        }
        sliceState.planeHelper.position.copy(point);
        sliceState.planeHelper.scale.set(size, size, 1);
        sliceState.planeHelper.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), normal);
        sliceState.planeHelper.visible = true;
      }

      function armSlice() {
        const btn = document.getElementById('bld-slice-arm');
        if (selected.length === 0 || selected[0].userData.isSketch) return banner("⚠️ Select a solid mesh, then arm the slice plane.");
        sliceState.armed = !sliceState.armed;
        btn.classList.toggle('active', sliceState.armed);
        if (!sliceState.armed) {
          sliceState.planeHelper.visible = false;
          // Hand the gizmo back to the object.
          attachGizmoToSelection();
        }
        else {
          // Size the offset slider to the actual object so large parts can be sliced
          // anywhere across their span — the old fixed ±100 mm couldn't reach the far
          // side of anything bigger than 200 mm.
          const box = new THREE.Box3();
          selected.forEach(o => { if (!o.userData.isSketch) box.expandByObject(o); });
          if (!box.isEmpty()) {
            const size = box.getSize(new THREE.Vector3());
            const reach = Math.ceil(Math.max(size.x, size.y, size.z) * 0.6 + 10);
            const off = document.getElementById('slice-off');
            off.min = -reach; off.max = reach;
            off.step = reach > 400 ? 1 : 0.5;
          }
        }
        if (sliceState.armed) {
          // Put the move gizmo on the plane itself so the cut can be positioned by
          // dragging it, not just with the offset slider. Dragging reads back into
          // the offset, so the slider and the handle always agree.
          sliceState.customNormal = null;      // start from the slider orientation
          updateSlicePlaneHelper();
          transformControl.setSpace('world');
          if (transformControl.setMode) transformControl.setMode('translate');
          moveGizmoTarget = null;              // drive the plane directly
          transformControl.attach(sliceState.planeHelper);
        }
        banner(sliceState.armed
          ? "Slice plane armed — drag to move it, or switch the gizmo to Rotate to angle the cut. Then Perform Slice."
          : "Slice disarmed.");
      }

      // Cut a closed solid. Returns { crossed, pieces } or null if it isn't one.
      function sliceSolid(mesh, point, normal) {
        const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        const cut = window.CSGEngine.fromMesh(mesh).split(normal, point, mat && mat.color);
        if (!cut) return null;
        const painted = !!mesh.geometry.attributes.color, sides = [];
        if (sliceState.keep !== 'negative') sides.push(cut.front);
        if (sliceState.keep !== 'positive') sides.push(cut.back);
        const pieces = sides.filter(s => s.triangleCount).map(s => {
          const g = window.CSGEngine.toGeometry(s);
          if (!painted) { if (mat.vertexColors) g.attributes.color.array.fill(1); else g.deleteAttribute('color'); }
          const m = new THREE.Mesh(g, mat.clone());
          recenterMeshTransform(m);
          return m;
        });
        return { crossed: !!(cut.front.triangleCount && cut.back.triangleCount), pieces };
      }

      // Split one triangle by a plane; append resulting tris to pos/neg arrays and
      // record the cut edge so we can cap the exposed cross-section afterwards.
      // Slice vertices carry both a position and a colour so paint survives the cut.
      // Each vertex is {p: Vector3, c: Vector3|null}. At a cut point we lerp both.
      function clipTri(a, b, c, normal, planePoint, posT, negT, cutSeg) {
        const E = 1e-4;   // tolerance: vertices within this of the plane count as "on it"
        const verts = [a, b, c];
        const ds = verts.map(v => normal.dot(v.p.clone().sub(planePoint)));
        // sign per vertex: +1 above, -1 below, 0 on the plane
        const sgn = ds.map(d => d > E ? 1 : (d < -E ? -1 : 0));

        // Entirely on one side (treating on-plane as compatible with either side).
        if (sgn.every(s => s >= 0)) { posT.push([a,b,c]); 
          // if it also lies flat ON the plane, it contributes to neither cap edge
          if (!(sgn.every(s => s === 0))) maybeEdge(verts, sgn, cutSeg);
          return;
        }
        if (sgn.every(s => s <= 0)) { negT.push([a,b,c]);
          if (!(sgn.every(s => s === 0))) maybeEdge(verts, sgn, cutSeg);
          return;
        }

        // Genuinely straddles: split along the two crossing points.
        const posP = [], negP = [], cross = [];
        const lerpV = (u, w, t) => ({
          p: u.p.clone().lerp(w.p, t),
          c: (u.c && w.c) ? u.c.clone().lerp(w.c, t) : (u.c || w.c || null)
        });
        for (let i=0;i<3;i++){
          const cur=verts[i], cd=ds[i], nx=verts[(i+1)%3], nd=ds[(i+1)%3];
          const cs = sgn[i], nsg = sgn[(i+1)%3];
          if (cs >= 0) posP.push(cur);
          if (cs <= 0) negP.push(cur);
          if (cs === 0) cross.push(cur);                 // a vertex sitting on the plane is a boundary point
          else if ((cs > 0 && nsg < 0) || (cs < 0 && nsg > 0)) {
            const t = cd/(cd-nd);
            const ip = lerpV(cur, nx, t);
            posP.push(ip); negP.push(ip); cross.push(ip);
          }
        }
        for (let i=1;i<posP.length-1;i++) posT.push([posP[0], posP[i], posP[i+1]]);
        for (let i=1;i<negP.length-1;i++) negT.push([negP[0], negP[i], negP[i+1]]);
        if (cross.length >= 2) cutSeg.push([cross[0], cross[1]]);
      }

      // If exactly two of a triangle's vertices lie ON the plane, that shared edge is
      // part of the cut boundary — emit it so the cap loop closes even when the plane
      // grazes existing mesh edges (common on tessellated spheres at the equator).
      function maybeEdge(verts, sgn, cutSeg) {
        const on = [];
        for (let i=0;i<3;i++) if (sgn[i] === 0) on.push(verts[i]);
        if (on.length === 2) cutSeg.push([on[0], on[1]]);
      }

      function buildLoopsFromSegments(segs) {
        // Weld endpoints first. Cut points computed from two different triangles can
        // differ by a few nanometres, and a tight exact-ish match would then fail to
        // join them — the loop walk would stop early and the cap would be triangulated
        // from a partial boundary, leaving the gaps seen on sliced faces.
        const weld = makeWelder(1e-3);
        const S = [];
        const seen = new Set();
        segs.forEach(s => {
          const a = { p: weld(s[0].p), c: s[0].c };
          const b = { p: weld(s[1].p), c: s[1].c };
          if (a.p === b.p) return;                     // degenerate: plane grazed a vertex
          // Drop duplicate boundary edges. A triangle sitting on the plane can have
          // its shared edge reported from both the positive and negative side, and a
          // repeated segment derails the walk — it gets consumed as a "next" step that
          // leads nowhere, closing the loop early and leaving a hole in the cap.
          const ka = keyOfPoint(a.p), kb = keyOfPoint(b.p);
          const key = ka < kb ? ka + '|' + kb : kb + '|' + ka;
          if (seen.has(key)) return;
          seen.add(key);
          S.push({ a, b, used: false });
        });
        const loops = [];
        // Index segments by welded endpoint so the walk is a lookup, not a linear scan.
        const at = new Map();
        const put = (pt, i) => { if (!at.has(pt)) at.set(pt, []); at.get(pt).push(i); };
        S.forEach((s, i) => { put(s.a.p, i); put(s.b.p, i); });
        const nextFrom = (pt) => {
          const list = at.get(pt) || [];
          for (const i of list) {
            if (S[i].used) continue;
            return { i, end: (S[i].a.p === pt) ? 'a' : 'b' };
          }
          return null;
        };
        for (let i = 0; i < S.length; i++) {
          if (S[i].used) continue;
          S[i].used = true;
          const loop = [S[i].a, S[i].b];
          let end = S[i].b.p;
          let guard = 0;
          while (guard++ < S.length + 2) {
            const m = nextFrom(end);
            if (!m) break;
            S[m.i].used = true;
            const nx = m.end === 'a' ? S[m.i].b : S[m.i].a;
            if (nx.p === loop[0].p) break;             // closed
            loop.push(nx);
            end = nx.p;
          }
          if (loop.length >= 3) loops.push(loop);
        }
        return loops;
      }

      function addSliceCaps(cutSeg, normal, planePoint, posT, negT, capColor) {
        if (cutSeg.length === 0) return;
        const loops = buildLoopsFromSegments(cutSeg);
        let u = new THREE.Vector3(Math.abs(normal.x)>0.9?0:1, Math.abs(normal.x)>0.9?1:0, 0);
        u.sub(normal.clone().multiplyScalar(u.dot(normal))).normalize();
        const v = new THREE.Vector3().crossVectors(normal, u).normalize();
        loops.forEach(loop => {
          // Drop consecutive duplicate points — triangulateShape silently loses
          // triangles when a loop contains repeats, which shows up as a gap.
          const clean = [];
          loop.forEach(pt => {
            const prev = clean[clean.length - 1];
            if (!prev || prev.p.distanceToSquared(pt.p) > 1e-12) clean.push(pt);
          });
          while (clean.length > 1 && clean[0].p.distanceToSquared(clean[clean.length-1].p) <= 1e-12) clean.pop();
          if (clean.length < 3) return;
          let pts2d = clean.map(pt => { const rel=pt.p.clone().sub(planePoint); return new THREE.Vector2(rel.dot(u), rel.dot(v)); });
          // triangulateShape expects a consistent winding; feed it CCW and remember
          // if we had to flip so the loop and the 2D points stay in step.
          let ring = clean;
          if (THREE.ShapeUtils.area(pts2d) < 0) { pts2d = pts2d.slice().reverse(); ring = clean.slice().reverse(); }
          let idx; try { idx = THREE.ShapeUtils.triangulateShape(pts2d, []); } catch(e){ return; }
          // If triangulation collapsed (fewer tris than an n-gon needs), fall back to
          // a fan around the centroid so the face is still solid rather than holed.
          if (!idx || idx.length < ring.length - 2) {
            const cen = { p: new THREE.Vector3(), c: capColor ? capColor.clone() : null };
            ring.forEach(pt => cen.p.add(pt.p));
            cen.p.multiplyScalar(1 / ring.length);
            idx = null;
            for (let i = 0; i < ring.length; i++) {
              const a = { p: cen.p.clone(), c: cen.c ? cen.c.clone() : null };
              const b = ring[i], c = ring[(i + 1) % ring.length];
              const mk = (pt) => ({ p: pt.p.clone(), c: capColor ? capColor.clone() : (pt.c ? pt.c.clone() : null) });
              const A = mk(a), B = mk(b), C = mk(c);
              const tn = new THREE.Vector3().crossVectors(B.p.clone().sub(A.p), C.p.clone().sub(A.p)).normalize();
              if (tn.dot(normal) > 0) { posT.push([A,C,B]); negT.push([A,B,C]); }
              else { posT.push([A,B,C]); negT.push([A,C,B]); }
            }
            return;
          }
          idx.forEach(t => {
            // cap vertices get the object's cap colour (its base paint) if present
            const mk = (pt) => ({ p: pt.p.clone(), c: capColor ? capColor.clone() : (pt.c ? pt.c.clone() : null) });
            const a=mk(ring[t[0]]), b=mk(ring[t[1]]), c=mk(ring[t[2]]);
            const tn = new THREE.Vector3().crossVectors(b.p.clone().sub(a.p), c.p.clone().sub(a.p)).normalize();
            if (tn.dot(normal) > 0) { posT.push([a,c,b]); negT.push([a,b,c]); }
            else { posT.push([a,b,c]); negT.push([a,c,b]); }
          });
        });
      }

      function trisToWorldMesh(tris, material) {
        const arr = new Float32Array(tris.length*9);
        const anyColor = tris.some(t => t.some(v => v.c));
        const cols = anyColor ? new Float32Array(tris.length*9) : null;
        tris.forEach((t,i)=>{ t.forEach((v,j)=>{
          arr[i*9+j*3]=v.p.x; arr[i*9+j*3+1]=v.p.y; arr[i*9+j*3+2]=v.p.z;
          if (cols) { const c=v.c; cols[i*9+j*3]=c?c.x:1; cols[i*9+j*3+1]=c?c.y:1; cols[i*9+j*3+2]=c?c.z:1; }
        }); });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr,3));
        // Carry paint through the cut: if any vertex had a colour, attach a colour
        // buffer (interpolated across cut edges) so the pieces keep their paint.
        if (cols) g.setAttribute('color', new THREE.BufferAttribute(cols,3));
        else if (material.vertexColors) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(arr.length).fill(1), 3));
        g.computeVertexNormals();
        // Render both sides so a freshly cut face is never a dark back-face, even at
        // grazing angles or if a boundary triangle ends up wound the other way.
        material.side = THREE.DoubleSide;
        const m = new THREE.Mesh(g, material);
        recenterMeshTransform(m);
        m.castShadow = true; m.receiveShadow = true;
        return m;
      }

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

      // ═══════════════════════════════════════════════════════════════════════════
      //   IMPORT  (STL binary/ascii · OBJ · 3MF)
      // ═══════════════════════════════════════════════════════════════════════════
      function addImportedGeometry(geometry, name) {
        geometry = makeGeometryCSGReady(geometry);
        const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8a9bb8, roughness: 0.45 }));
        recenterMeshTransform(mesh);
        mesh.userData.name = String(name).replace(/\.[^.]+$/, '');   // label it after the file; split parts build on this
        mesh.position.z = Math.max(mesh.position.z, 10);
        mesh.castShadow = true; mesh.receiveShadow = true;
        scene.add(mesh); objects.push(mesh);
        selected.forEach(o=>setEmissive(o,0x000000));
        selected=[mesh]; setEmissive(mesh,0x12100e); attachGizmoTarget(mesh);
        saveHistory(); updateStatus(); updateFloatingHUD();
        // Tell the user when the file is really several loose pieces, since Ungroup
        // can split them. Skipped on very dense meshes so a big import stays instant.
        let loose = 0;
        try { if (geometry.attributes.position.count <= 450000) loose = countLooseShells(geometry); } catch (e) {}
        banner(loose > 1 ? `Imported ${name} \u2014 it has ${loose} separate parts. Use Modify \u2192 Ungroup to split them.`
                         : `Imported ${name}.`);
      }

      // Same idea as addImportedGeometry, but for a multi-part 3MF: clamps the
      // WHOLE group above the build plate together (by the same amount), so
      // parts that are meant to sit at different relative heights — like a
      // multi-piece assembly — don't each get independently snapped to Z=10
      // and end up flattened onto one plane.
      function addImportedGeometryParts(parts, baseName) {
        const meshes = parts.map(({ geometry, name }) => {
          geometry = makeGeometryCSGReady(geometry);
          const mesh = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0x8a9bb8, roughness: 0.45 }));
          recenterMeshTransform(mesh);
          mesh.castShadow = true; mesh.receiveShadow = true;
          mesh.name = name;
          return mesh;
        });

        let minZ = Infinity;
        meshes.forEach(m => { const box = new THREE.Box3().setFromObject(m); if (isFinite(box.min.z)) minZ = Math.min(minZ, box.min.z); });
        const lift = isFinite(minZ) ? Math.max(0, 10 - minZ) : 0;
        meshes.forEach(m => { m.position.z += lift; scene.add(m); objects.push(m); });

        selected.forEach(o => setEmissive(o, 0x000000));
        selected = meshes.slice();
        selected.forEach(m => setEmissive(m, 0x12100e));
        if (meshes.length) attachGizmoTarget(meshes[0]);
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Imported ${meshes.length} separate objects from ${baseName}.`);
      }

      // ═══════════════════════════════════════════════════════════════════════════
      //   3D TEXT — type a string, pick a font, get an extruded solid.
      // ═══════════════════════════════════════════════════════════════════════════
      const fontCache = {};
      const uploadedFonts = {};   // key → parsed THREE font from an uploaded TTF/OTF
      function loadFont3D(key) {
        return new Promise((resolve, reject) => {
          if (uploadedFonts[key]) return resolve(uploadedFonts[key]);
          if (fontCache[key]) return resolve(fontCache[key]);
          if (!window.THREE) return reject(new Error('3D not ready'));
          // Built-ins live in the page, so they work offline and on first load.
          if (window.MODELSMITH_FONTS && window.MODELSMITH_FONTS[key]) {
            const f = new THREE.Font(window.MODELSMITH_FONTS[key].data);
            fontCache[key] = f;
            return resolve(f);
          }
          reject(new Error('Unknown font'));
        });
      }

      // Convert an uploaded TTF/OTF (parsed by opentype.js) into a THREE.Font.
      //
      // We build the glyph table by asking the font's own cmap for each character we
      // care about (charToGlyph), rather than walking raw glyph indices and trusting
      // glyph.unicode — many fonts (especially OTF/CFF families like Avenir) don't
      // populate .unicode on every glyph, or order glyphs unexpectedly, which left
      // the table half-empty or mis-keyed.
      //
      // Two coordinate subtleties, both of which broke uploaded fonts before:
      //  1. opentype gives y-DOWN coordinates; three.js glyph space is y-UP, so we
      //     negate y.
      //  2. Negating y REVERSES each contour's winding — and three.js decides
      //     "solid outline vs hole" purely from winding (Font.toShapes() runs with
      //     isCCW undefined, so clockwise == solid). With winding inverted, outlines
      //     were read as holes and vice-versa, shredding every letter with a counter
      //     (e, s, o, a) while simple ones like T looked fine. Reversing each
      //     contour's point order after the flip restores the original winding.
      function opentypeToThreeFont(otFont, familyName) {
        const upm = otFont.unitsPerEm || 1000;
        const glyphs = {};

        // The characters worth converting: printable ASCII plus common Latin-1.
        const chars = [];
        for (let c = 32; c <= 126; c++) chars.push(String.fromCharCode(c));
        for (let c = 160; c <= 255; c++) chars.push(String.fromCharCode(c));
        // plus a few typographic extras people paste in
        '‘’“”–—…•°±×÷€£'.split('').forEach(c => chars.push(c));

        const emitGlyph = (ch, g) => {
          if (!g) return;
          const path = g.getPath(0, 0, upm);   // size = upm keeps native font units

          // Split the command stream into contours so each can be reversed on its own.
          const contours = [];
          let cur = null;
          path.commands.forEach(cmd => {
            if (cmd.type === 'M') { if (cur && cur.length) contours.push(cur); cur = [cmd]; }
            else if (cmd.type === 'Z') { if (cur) { cur.push(cmd); contours.push(cur); cur = null; } }
            else if (cur) cur.push(cmd);
          });
          if (cur && cur.length) contours.push(cur);

          let o = '';
          contours.forEach(cmds => {
            const segs = [];
            let startX = 0, startY = 0;
            cmds.forEach(c => {
              if (c.type === 'M') { startX = c.x; startY = -c.y; }
              else if (c.type === 'L') segs.push({ t: 'l', x: c.x, y: -c.y });
              else if (c.type === 'Q') segs.push({ t: 'q', x1: c.x1, y1: -c.y1, x: c.x, y: -c.y });
              else if (c.type === 'C') segs.push({ t: 'b', x1: c.x1, y1: -c.y1, x2: c.x2, y2: -c.y2, x: c.x, y: -c.y });
            });
            if (!segs.length) return;

            // Reverse the contour: walk segments backwards so the last point becomes
            // the start and each curve's control points swap ends. This undoes the
            // winding flip caused by negating y.
            //
            // IMPORTANT — three.js's font path parser (Font.js) reads curve commands
            // ENDPOINT FIRST, then the control points:
            //   'q' → q <endX> <endY> <ctrlX> <ctrlY>
            //   'b' → b <endX> <endY> <ctrl1X> <ctrl1Y> <ctrl2X> <ctrl2Y>
            // (it parses cpx,cpy first then calls quadraticCurveTo(cp1, cp) /
            //  bezierCurveTo(cp1, cp2, cp)). Emitting controls first — the natural
            // reading order — silently corrupted every curve, which is why round
            // letters (e, o, s, c, a) shattered while straight ones (T, l, i) were
            // fine.
            const last = segs[segs.length - 1];
            o += `m ${last.x} ${last.y} `;
            for (let s = segs.length - 1; s >= 0; s--) {
              const seg = segs[s];
              // where this segment starts from, i.e. where the REVERSED curve ends
              const prev = s > 0 ? segs[s - 1] : { x: startX, y: startY };
              if (seg.t === 'l') {
                o += `l ${prev.x} ${prev.y} `;
              } else if (seg.t === 'q') {
                // reversed quad: end at prev, single control unchanged
                o += `q ${prev.x} ${prev.y} ${seg.x1} ${seg.y1} `;
              } else if (seg.t === 'b') {
                // reversed cubic: end at prev, controls swapped (x2 becomes first)
                o += `b ${prev.x} ${prev.y} ${seg.x2} ${seg.y2} ${seg.x1} ${seg.y1} `;
              }
            }
            o += 'z ';
          });

          const ha = (g.advanceWidth != null) ? g.advanceWidth : upm * 0.5;
          glyphs[ch] = { ha, x_min: 0, x_max: ha, o: o.trim() };
        };

        chars.forEach(ch => {
          let g = null;
          try { g = otFont.charToGlyph(ch); } catch (e) { g = null; }
          // charToGlyph returns .notdef (index 0) for unmapped chars — skip those,
          // except for space which legitimately has no outline.
          if (!g) return;
          if (g.index === 0 && ch !== ' ') return;
          emitGlyph(ch, g);
        });

        // Space often has no contours; make sure it still advances the cursor.
        if (!glyphs[' ']) {
          const sp = (() => { try { return otFont.charToGlyph(' '); } catch(e) { return null; } })();
          const ha = (sp && sp.advanceWidth) ? sp.advanceWidth : upm * 0.3;
          glyphs[' '] = { ha, x_min: 0, x_max: ha, o: '' };
        }

        const data = {
          glyphs,
          familyName,
          ascender: (otFont.ascender ?? upm * 0.8),
          descender: (otFont.descender ?? -upm * 0.2),
          underlinePosition: -100,
          underlineThickness: 50,
          boundingBox: { yMin: -upm*0.2, xMin: -upm*0.1, yMax: upm*0.8, xMax: upm },
          resolution: upm,
          original_font_information: { font_family_name: familyName }
        };
        return new THREE.Font(data);
      }

      // Identify a font file from its first four bytes rather than its extension —
      // extensions are often wrong or missing, and the real reason an upload fails
      // is almost always the container format, which we can name precisely.
      function sniffFontFormat(buf) {
        const b = new Uint8Array(buf, 0, Math.min(4, buf.byteLength));
        const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
        const n = (b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3];
        if (tag === 'wOFF') return 'woff';
        if (tag === 'wOF2') return 'woff2';
        if (tag === 'ttcf') return 'ttc';
        if (tag === 'OTTO') return 'otf';
        if (tag === 'true' || tag === 'typ1') return 'ttf';
        if (n === 0x00010000) return 'ttf';
        return 'unknown';
      }

      function handleFontUpload(file) {
        if (!window.opentype) { banner("⚠️ The font parser isn't available — reload the app and try again."); return; }
        banner("Reading font…");
        const reader = new FileReader();
        reader.onload = () => {
          try {
            // Check the container first so we can give a useful message instead of
            // a generic parse failure.
            const fmt = sniffFontFormat(reader.result);
            if (fmt === 'woff' || fmt === 'woff2') {
              banner("⚠️ That's a " + fmt.toUpperCase() + " web font, which can't be read directly. Convert it to .ttf or .otf and try again.");
              return;
            }
            if (fmt === 'ttc') {
              banner("⚠️ That's a font collection (.ttc) holding several fonts. Extract the one you want as a .ttf and try again.");
              return;
            }
            const otFont = opentype.parse(reader.result);
            const family = (otFont.names && otFont.names.fontFamily && (otFont.names.fontFamily.en || Object.values(otFont.names.fontFamily)[0])) || file.name.replace(/\.[^.]+$/i, '');
            const key = 'user_' + family.replace(/\s+/g, '_') + '_' + Date.now();
            const threeFont = opentypeToThreeFont(otFont, family);
            uploadedFonts[key] = threeFont;

            // Sanity check: if the font produced no usable glyphs, say so plainly
            // instead of silently generating broken text later.
            const glyphCount = Object.keys(threeFont.data.glyphs || {}).length;
            if (glyphCount < 10) {
              banner("⚠️ Only " + glyphCount + " letters could be read from that font — it may be an icon font or use an unusual encoding. Try a standard .ttf.");
              return;
            }

            // Remember it so it's still here next time the app opens.
            saveUploadedFont(key, family, threeFont);

            addFontOption(key, family, true);
            // Offer it in the 2D studio too — the store is shared, so a font
            // uploaded on either side should be usable on both.
            try {
              const psel = document.getElementById('ps-font');
              if (psel && !psel.querySelector('option[value="' + key + '"]')) {
                const o2 = document.createElement('option');
                o2.value = key; o2.textContent = family + ' (uploaded)';
                psel.appendChild(o2);
              }
            } catch (e) { /* 2D not ready yet; it reads the store on init anyway */ }
            banner(`Font "${family}" ready — available in both 3D and 2D.`);
          } catch (err) {
            console.error('Font upload failed:', err);
            banner("⚠️ Couldn't read that font: " + ((err && err.message) || 'unrecognised format') + ". A standard .ttf usually works best.");
          }
        };
        reader.onerror = () => banner("⚠️ Couldn't read that font file.");
        reader.readAsArrayBuffer(file);
      }

      // ── Uploaded font persistence ────────────────────────────────────────────
      // We store the CONVERTED three.js font data (not the raw file) — it's compact
      // JSON and skips re-parsing on load. Kept in localStorage so uploads survive
      // closing the app.
      // Bumped to v2. Fonts uploaded before the glyph-conversion fixes were cached
      // in their broken form, so they stayed shattered forever even after the code
      // was corrected — re-uploading was the only cure, and nothing said so. A new
      // key retires those stale conversions; the old entry is cleaned up and the
      // user is told to re-add the font once.
      const FONT_STORE_KEY = 'modelsmith_fonts_v2';


      function addFontOption(key, family, select) {
        const sel = document.getElementById('text3d-font');
        if (!sel || sel.querySelector(`option[value="${key}"]`)) return;
        const opt = document.createElement('option');
        opt.value = key; opt.textContent = family + ' (uploaded)';
        sel.appendChild(opt);
        if (select) sel.value = key;
      }

      function loadFontStore() {
        try { const raw = localStorage.getItem(FONT_STORE_KEY); return raw ? JSON.parse(raw) : {}; }
        catch (e) { return {}; }
      }

      function saveUploadedFont(key, family, threeFont) {
        try {
          const store = loadFontStore();
          store[key] = { family, data: threeFont.data };
          const json = JSON.stringify(store);
          // localStorage is ~5MB; a big font can be over 1MB of JSON. If we'd blow
          // the budget, drop the oldest entries until it fits.
          if (json.length > 4.5 * 1024 * 1024) {
            const keys = Object.keys(store);
            while (keys.length > 1 && JSON.stringify(store).length > 4.5 * 1024 * 1024) {
              delete store[keys.shift()];
            }
          }
          localStorage.setItem(FONT_STORE_KEY, JSON.stringify(store));
        } catch (e) {
          banner("Font loaded for this session (too large to remember permanently).");
        }
      }

      // Rebuild previously uploaded fonts on startup.
      function restoreUploadedFonts() {
        const store = loadFontStore();
        Object.keys(store).forEach(key => {
          try {
            const rec = store[key];
            if (!rec || !rec.data) return;
            uploadedFonts[key] = new THREE.Font(rec.data);
            addFontOption(key, rec.family, false);
          } catch (e) { /* skip a corrupt entry */ }
        });
      }

      // ═══════════════════════════════════════════════════════════════════════════
      //   SCREW THREAD — build a helical thread as a solid. The outer surface radius
      //   varies as a triangular (ISO-style) wave along the helix, wrapped around a
      //   core. Generated directly as a vertex grid so it stays watertight and
      //   CSG-ready (e.g. to cut an internal thread into a part).
      // ═══════════════════════════════════════════════════════════════════════════
      // ── Preview generators for the builder dialogs ─────────────────────────
      // Each returns geometry built from the CURRENT panel settings using the same
      // code path the Add button uses, so the preview cannot drift from the real
      // result. Kept deliberately cheap: previews use coarser detail than the
      // final build, since they re-run on every slider move.
      window.MS_PREVIEW = {
        text3d: () => {
          const txt = (document.getElementById('text3d-input') || {}).value || '';
          if (!txt.trim()) return null;
          const fontKey = (document.getElementById('text3d-font') || {}).value;
          const font = fontCache && fontCache[fontKey];
          // Fonts load asynchronously. Kick the load off and ask the dialog to
          // re-preview once it lands, otherwise the first preview is always empty
          // and never recovers.
          if (!font) {
            loadFont3D(fontKey).then(() => {
              if (window.MS_PREVIEW_REFRESH) window.MS_PREVIEW_REFRESH();
            }).catch(() => {});
            return null;
          }
          const size = parseFloat((document.getElementById('text3d-size') || {}).value) || 10;
          const depth = parseFloat((document.getElementById('text3d-depth') || {}).value) || 4;
          const warpEl = document.getElementById('text3d-warp');
          const amtEl = document.getElementById('text3d-warp-amt');
          const warp = warpEl ? warpEl.value : 'none';
          const amount = (parseFloat(amtEl ? amtEl.value : 40) || 40) / 100;
          let geo = (warp && warp !== 'none')
            ? buildWarpedTextGeometry(font, txt, size, depth, warp, amount) : null;
          if (!geo) {
            const segs = Math.max(6, Math.min(12, Math.round(size * 0.6)));   // coarser for preview
            geo = new THREE.ExtrudeGeometry(textShapes(font, txt, size, segs), {
              depth, bevelEnabled: false, curveSegments: segs, steps: 1 });
            geo.rotateX(Math.PI / 2);
          }
          geo.center();
          return geo;
        },
        img3d: () => {
          // Only meaningful once an image has been dropped in.
          if (!window._img3dLastImage) return null;
          const el = (id, d) => { const e = document.getElementById(id); return e ? parseFloat(e.value) : d; };
          const mode = document.querySelector('#img3d-mode .toggle-btn.active');
          if (!mode || mode.dataset.mode !== 'relief') return null;
          return buildReliefGeometry(window._img3dLastImage, {
            footprint: el('img3d-size', 60), relief: el('img3d-relief', 6),
            base: el('img3d-base', 2),
            res: Math.min(80, parseInt(el('img3d-res', 160), 10)),   // coarse preview
            smooth: parseInt(el('img3d-rsmooth', 1), 10) || 0,
            flatten: parseInt(el('img3d-flatten', 0), 10) || 0,
            invert: !document.getElementById('img3d-invert').checked
          });
        }
      };

      function buildThreadGeometry(opts) {
        const {
          diameter = 10,     // outer (major) diameter
          pitch = 1.5,       // distance between adjacent crests
          length = 20,       // axial length
          handedness = 'right'
        } = opts;

        const radialSegments = 48, stepsPerPitch = 12;

        const majorR = diameter / 2;
        const threadDepth = Math.min(pitch * 0.6134, majorR * 0.6); // ISO metric-ish depth
        const minorR = Math.max(0.4, majorR - threadDepth);
        const dir = handedness === 'left' ? -1 : 1;
        const totalSteps = Math.max(6, Math.round((length / pitch) * stepsPerPitch));

        const positions = [];
        const V = (x,y,z) => new THREE.Vector3(x,y,z);
        const addTri = (a, b, c) => { positions.push(a.x,a.y,a.z, b.x,b.y,b.z, c.x,c.y,c.z); };

        // radius as a triangular wave within one pitch (crest at middle, root at ends)
        const profileRadius = (phaseFrac) => {
          const tri = 1 - Math.abs(((phaseFrac % 1) + 1) % 1 * 2 - 1);
          return minorR + tri * (majorR - minorR);
        };

        // A solid, watertight thread: just the outer threaded wall plus a flat
        // disc cap at each end running straight to the axis. (An earlier version
        // also built a separate full cylindrical "core" entirely inside this
        // shell for extra safety — but a second, fully-enclosed surface nested
        // inside the first is exactly what breaks inside/outside solid
        // classification in the boolean engine: a ray through the centre crosses
        // two separate closed boundaries instead of one, so the very middle of
        // the thread was coming back classified as NOT solid. One shell, wound
        // consistently outward, is both simpler and correct.
        const grid = [];
        for (let i = 0; i <= totalSteps; i++) {
          const z = (i / totalSteps) * length;
          const row = [];
          for (let j = 0; j <= radialSegments; j++) {
            const a = (j / radialSegments) * Math.PI * 2;
            const localPhase = (z / pitch) + dir * (j / radialSegments);
            const r = profileRadius(localPhase);
            row.push(V(Math.cos(a) * r, Math.sin(a) * r, z));
          }
          grid.push(row);
        }

        // outer threaded surface (normals point outward)
        for (let i = 0; i < totalSteps; i++) {
          for (let j = 0; j < radialSegments; j++) {
            const a = grid[i][j], b = grid[i][j+1], c = grid[i+1][j+1], d = grid[i+1][j];
            addTri(a, b, c); addTri(a, c, d);
          }
        }

        // Flat disc caps, fanned straight from the axis out to the thread's own
        // profile ring at each end — this alone closes the solid.
        const discAt = (i, z, faceUp) => {
          const centre = V(0, 0, z);
          for (let j = 0; j < radialSegments; j++) {
            const p = grid[i][j], q = grid[i][j+1];
            if (faceUp) addTri(centre, p, q); else addTri(centre, q, p);
          }
        };
        discAt(totalSteps, length, true);
        discAt(0, 0, false);

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
        geo.computeVertexNormals();
        geo.center();
        return geo;
      }

      // ── Glyph hole detection ────────────────────────────────────────────────
      // three.js decides which contours of a glyph are holes purely from their
      // winding direction. Fonts do not agree on that convention, and several of
      // the built-in ones wind a counter the same way as its outer ring — so the
      // hole in e, d, a, o, etc. came back as a SEPARATE SOLID sitting inside the
      // letter, which is the shattered, filled-in look those glyphs had.
      //
      // Winding is unreliable, so this ignores it and works out nesting
      // geometrically: a contour enclosed by an odd number of other contours is a
      // hole, by the standard even-odd rule. That holds no matter how the font was
      // authored, which is why this fixes every font rather than one at a time.
      function pointInContour(pt, pts) {
        let inside = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
          const xi = pts[i].x, yi = pts[i].y, xj = pts[j].x, yj = pts[j].y;
          if (((yi > pt.y) !== (yj > pt.y)) &&
              (pt.x < (xj - xi) * (pt.y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
        }
        return inside;
      }
      function renestGlyphShapes(shapes, divisions) {
        // Flatten every contour the font gave us, however it chose to group them.
        // `divisions` sets how finely curved segments are sampled — this is what
        // actually controls how smooth round letters look.
        const d = Math.max(4, divisions || 12);
        const contours = [];
        shapes.forEach(s => {
          try { contours.push(s.extractPoints(d).shape); } catch (e) { return; }
          (s.holes || []).forEach(h => { try { contours.push(h.getPoints(d)); } catch (e) {} });
        });
        const items = contours
          .filter(p => p && p.length > 2)
          .map(p => ({ pts: p, area: Math.abs(THREE.ShapeUtils.area(p)) }))
          .filter(c => c.area > 1e-9)
          .sort((a, b) => b.area - a.area);      // biggest first, so parents precede children
        if (!items.length) return shapes;

        // Depth = how many other contours enclose this one.
        items.forEach((c, i) => {
          c.depth = 0; c.parent = null;
          const probe = c.pts[0];
          for (let j = 0; j < items.length; j++) {
            if (j === i) continue;
            if (items[j].area <= c.area) continue;          // only larger can contain
            if (pointInContour(probe, items[j].pts)) {
              c.depth++;
              // nearest (smallest) enclosing contour is the real parent
              if (!c.parent || items[j].area < c.parent.area) c.parent = items[j];
            }
          }
        });

        // Normalise winding before building the shapes.
        //
        // Detecting holes geometrically (above) says WHICH contours are holes, but
        // ExtrudeGeometry still relies on winding direction to build the side walls
        // facing the right way: an outer ring must run counter-clockwise and a hole
        // clockwise. Fonts don't guarantee that, and after re-nesting we were
        // handing it holes wound the same way as their outer. The extrusion then
        // came out with inverted faces around every counter, so the mesh was not a
        // closed solid — which is why cutting text into an object engraved only the
        // outlines instead of removing the letter bodies.
        const wind = (pts, wantCCW) => {
          const ccw = THREE.ShapeUtils.area(pts) > 0;
          return ccw === wantCCW ? pts : pts.slice().reverse();
        };
        const out = [];
        items.forEach(c => {
          if (c.depth % 2 === 0) {                          // even → a solid outline
            c.shape = new THREE.Shape(wind(c.pts, true));   // outer: counter-clockwise
            out.push(c.shape);
          }
        });
        items.forEach(c => {
          if (c.depth % 2 === 1 && c.parent && c.parent.shape) {   // odd → a hole
            c.parent.shape.holes.push(new THREE.Path(wind(c.pts, false)));  // hole: clockwise
          }
        });
        return out.length ? out : shapes;
      }
      // Build glyph shapes with holes resolved properly.
      function textShapes(font, text, size, divisions) {
        const raw = font.generateShapes(text, size);
        try { return renestGlyphShapes(raw, divisions); } catch (e) { return raw; }
      }

      // Warp a 3D glyph the same way the 2D studio warps its text. `t` is how far
      // along the string this glyph sits (0..1). The transform is applied to the
      // whole glyph rather than its individual points, so outlines stay crisp and
      // the extrusion never self-intersects.
      function warp3DGlyph(geo, mode, t, amount, size, runWidth) {
        if (!mode || mode === 'none' || !amount) return;
        const c = (t - 0.5) * 2;            // -1 at the left, +1 at the right
        const m = new THREE.Matrix4();
        switch (mode) {
          case 'arch': case 'arc': {
            const depth = size * 1.6 * amount;
            const dir = mode === 'arch' ? 1 : -1;
            geo.translate(0, 0, dir * depth * (1 - c * c));
            // Lean each glyph into the curve so it follows the tangent.
            geo.rotateY(dir * c * amount * 0.9);
            break;
          }
          // Same centring fix as the 2D side: scale about the glyph's middle so the
          // letters swell (or pinch) evenly top and bottom, rather than only rising.
          case 'bulge': {
            const s = 1 + (1 - c * c) * amount;
            const mid = size * 0.35;
            geo.translate(0, 0, -mid);
            m.makeScale(1, 1, s); geo.applyMatrix4(m);
            geo.translate(0, 0, mid);
            break;
          }
          case 'waist': {
            const s = Math.max(0.15, 1 - (1 - c * c) * amount * 0.75);
            const mid = size * 0.35;
            geo.translate(0, 0, -mid);
            m.makeScale(1, 1, s); geo.applyMatrix4(m);
            geo.translate(0, 0, mid);
            break;
          }
          case 'skew':
            // Shear the height axis along the run direction.
            m.set(1, 0, 0, 0,  0, 1, 0, 0,  amount * 0.9, 0, 1, 0,  0, 0, 0, 1);
            geo.applyMatrix4(m);
            break;
          case 'rise':
            geo.translate(0, 0, c * size * amount);
            break;
          case 'wave':
            geo.translate(0, 0, Math.sin(t * Math.PI * 2) * size * 0.55 * amount);
            geo.rotateY(-Math.cos(t * Math.PI * 2) * amount * 0.5);
            break;
          case 'fan':
            // Splay the run outward like a rainbow — each glyph rotates about the
            // run's centre rather than its own.
            geo.rotateZ(-c * amount * 0.8);
            break;
        }
      }

      // Build the text as ONE geometry per glyph so each can be warped
      // independently, then merge. Without this a warp would have to deform the
      // whole string as a single mesh, which distorts the letterforms themselves.
      function buildWarpedTextGeometry(font, text, size, depth, warp, amount) {
        const shapes = [];
        const scale = size / (font.data.resolution || 1000);
        // Measure the run first so each glyph knows how far along it sits.
        let total = 0;
        for (const ch of text) {
          const g = font.data.glyphs[ch];
          total += (g && g.ha ? g.ha : (font.data.resolution || 1000) * 0.5) * scale;
        }
        if (total <= 0) total = 1;

        const parts = [];
        let cursor = 0;
        for (const ch of text) {
          const g = font.data.glyphs[ch];
          const adv = (g && g.ha ? g.ha : (font.data.resolution || 1000) * 0.5) * scale;
          if (g && g.o && ch.trim()) {
            const segs = Math.max(8, Math.min(24, Math.round(size * 0.9)));
            const geo = new THREE.ExtrudeGeometry(textShapes(font, ch, size, segs), {
              depth, bevelEnabled: false, curveSegments: segs, steps: 1
            });
            geo.rotateX(Math.PI / 2);
            geo.translate(cursor, 0, 0);
            warp3DGlyph(geo, warp, (cursor + adv / 2) / total, amount, size, total);
            parts.push(geo);
          }
          cursor += adv;
        }
        if (!parts.length) return null;
        // Merge into a single buffer geometry, carrying the NORMALS across as well.
        // The warp transforms are applied with applyMatrix4/translate/rotate, all of
        // which update normals correctly — so the per-glyph normals are still right
        // and keep curved letters smoothly shaded. Previously only positions were
        // merged and the normals were recomputed flat, which faceted every curve.
        let totalVerts = 0;
        parts.forEach(p => { totalVerts += p.attributes.position.count; });
        const pos = new Float32Array(totalVerts * 3);
        const nrm = new Float32Array(totalVerts * 3);
        let off = 0, hasNormals = true;
        parts.forEach(p => {
          const src = p.index ? p.toNonIndexed() : p;
          const a = src.attributes.position;
          const n = src.attributes.normal;
          if (!n) hasNormals = false;
          for (let i = 0; i < a.count; i++) {
            pos[off] = a.getX(i); pos[off+1] = a.getY(i); pos[off+2] = a.getZ(i);
            if (n) { nrm[off] = n.getX(i); nrm[off+1] = n.getY(i); nrm[off+2] = n.getZ(i); }
            off += 3;
          }
        });
        const out = new THREE.BufferGeometry();
        out.setAttribute('position', new THREE.BufferAttribute(pos.subarray(0, off), 3));
        if (hasNormals) out.setAttribute('normal', new THREE.BufferAttribute(nrm.subarray(0, off), 3));
        else out.computeVertexNormals();
        parts.forEach(p => p.dispose());
        return out;
      }

      async function generate3DText() {
        const text = (document.getElementById('text3d-input').value || '').trim();
        if (!text) return banner("⚠️ Type some text first.");
        const fontKey = document.getElementById('text3d-font').value;
        const size = parseFloat(document.getElementById('text3d-size').value) || 10;
        const depth = parseFloat(document.getElementById('text3d-depth').value) || 4;
        const warpEl = document.getElementById('text3d-warp');
        const amtEl = document.getElementById('text3d-warp-amt');
        const warp = warpEl ? warpEl.value : 'none';
        const amount = (parseFloat(amtEl ? amtEl.value : 40) || 40) / 100;

        banner("Building 3D text…");
        try {
          const font = await loadFont3D(fontKey);
          let geo = (warp && warp !== 'none')
            ? buildWarpedTextGeometry(font, text, size, depth, warp, amount)
            : null;
          if (!geo) {
            // curveSegments controls how finely each curved part of a glyph is
            // approximated. It was 6, which is very coarse — the bowls of letters
            // like e, a, c and d came out visibly polygonal, and the flat facets
            // caught the light unevenly. Scale it with the text size so small text
            // stays cheap and large text prints smooth.
            const segs = Math.max(8, Math.min(24, Math.round(size * 0.9)));
            // Extrude our own hole-corrected shapes rather than using TextGeometry,
            // which would re-derive the holes from winding and reintroduce the bug.
            geo = new THREE.ExtrudeGeometry(textShapes(font, text, size, segs), {
              depth, bevelEnabled: false, curveSegments: segs, steps: 1
            });
            geo.rotateX(Math.PI / 2);
          }
          // TextGeometry's native letter-height axis is Y; the builders above have
          // already stood it up so letter height runs along Z, the app's vertical.
          geo.computeBoundingBox();
          const center = new THREE.Vector3();
          geo.boundingBox.getCenter(center);
          geo.translate(-center.x, -center.y, -center.z);

          // Deliberately NOT makeGeometryCSGReady() here. That helper recomputes
          // vertex normals, and on a non-indexed soup that forces flat shading —
          // which turns every curve segment of a glyph into a visible facet and is
          // why 3D text looked chunky and unevenly lit. TextGeometry already
          // supplies correct normals (smooth around curves, hard at the extrusion
          // edges), so they're kept. Degenerate triangles are dropped instead,
          // which is the part that actually matters for later booleans.
          const clean = dropDegenerateTriangles(geo);
          const mesh = new THREE.Mesh(clean, new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.3 }));
          mesh.position.z = 12; mesh.castShadow = true; mesh.receiveShadow = true;
          scene.add(mesh); objects.push(mesh);
          selected.forEach(o => setEmissive(o, 0x000000));
          selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh);
          saveHistory(); updateStatus(); updateFloatingHUD();
          banner(`Added 3D text "${text}".`);
        } catch (err) {
          console.error(err);
          banner("⚠️ Couldn't load that font (needs an internet connection) — try again or pick another font.");
        }
      }

      // ═══════════════════════════════════════════════════════════════════════════
      //   IMAGE → 3D — rasterize a flat image (e.g. a shape drawn in Paint) into
      //   an extruded pixel-block solid. Dark (or opaque) pixels become material,
      //   light (or transparent) pixels stay empty; the result sits flat like a
      //   plaque, extruded upward by the chosen thickness.
      // ═══════════════════════════════════════════════════════════════════════════
      function rasterizeImageToGrid(img, maxDim, threshold, polarity = 'dark') {
        const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
        const scale = maxDim / Math.max(iw, ih);
        const cols = Math.max(1, Math.round(iw * scale));
        const rows = Math.max(1, Math.round(ih * scale));
        const canvas = document.createElement('canvas');
        canvas.width = cols; canvas.height = rows;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, cols, rows);
        const data = ctx.getImageData(0, 0, cols, rows).data;
        const grid = [];
        for (let r = 0; r < rows; r++) {
          const row = [];
          for (let c = 0; c < cols; c++) {
            const i = (r * cols + c) * 4;
            const a = data[i+3];
            const lum = 0.299*data[i] + 0.587*data[i+1] + 0.114*data[i+2];
            // Transparent pixels are always "empty". Otherwise the shape is either
            // the dark part (lum < threshold) or the light part, per polarity.
            let on = a >= 16 && (polarity === 'dark' ? lum < threshold : lum >= threshold);
            row.push(on);
          }
          grid.push(row);
        }
        return { grid, cols, rows };
      }

      // Emit only the outward-facing faces of the solid (skip a face wherever the
      // neighbouring cell is also filled, since that face is buried inside the
      // model) — a simple greedy face-culling extrusion of the pixel grid.
      function buildExtrudedGridGeometry(grid, cols, rows, cellSize, depth) {
        const at = (r, c) => (r >= 0 && r < rows && c >= 0 && c < cols) ? grid[r][c] : false;
        const out = [];
        const P = (x,y,z) => new THREE.Vector3(x,y,z);
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            if (!grid[r][c]) continue;
            const x0 = c*cellSize, x1 = (c+1)*cellSize;
            const z0 = r*cellSize, z1 = (r+1)*cellSize;
            const y0 = 0, y1 = depth;
            pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y0,z1), P(x0,y0,z1), new THREE.Vector3(0,-1,0)); // bottom
            pushQuadOutward(out, P(x0,y1,z0), P(x1,y1,z0), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,1,0));  // top
            if (!at(r,c-1)) pushQuadOutward(out, P(x0,y0,z0), P(x0,y0,z1), P(x0,y1,z1), P(x0,y1,z0), new THREE.Vector3(-1,0,0));
            if (!at(r,c+1)) pushQuadOutward(out, P(x1,y0,z0), P(x1,y0,z1), P(x1,y1,z1), P(x1,y1,z0), new THREE.Vector3(1,0,0));
            if (!at(r-1,c)) pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y1,z0), P(x0,y1,z0), new THREE.Vector3(0,0,-1));
            if (!at(r+1,c)) pushQuadOutward(out, P(x0,y0,z1), P(x1,y0,z1), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,0,1));
          }
        }
        const arr = new Float32Array(out.length * 9);
        out.forEach((t,i) => { for (let j=0;j<3;j++){ arr[i*9+j*3]=t[j].x; arr[i*9+j*3+1]=t[j].y; arr[i*9+j*3+2]=t[j].z; } });
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        g.computeVertexNormals();
        return g;
      }

      // Trace the filled region of a boolean grid into closed polygon contours
      // using marching squares on the cell corners, then simplify + smooth them.
      // This turns a pixel blob into clean vector outlines we can extrude smoothly.
      function traceContours(grid, cols, rows) {
        // Sample "inside" at integer corner coordinates (a corner is inside if any
        // of its 4 surrounding cells is filled → gives a tight outline around the shape).
        const inside = (x, y) => {
          if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
          return grid[y][x];
        };
        // Build a padded corner field: corner (cx,cy) covers cells; use cell-centre
        // occupancy directly by treating each filled cell as a unit square. We march
        // over the grid-with-1-cell border so edges close.
        const W = cols + 2, H = rows + 2;
        const val = (cx, cy) => inside(cx - 1, cy - 1) ? 1 : 0;

        // Collect boundary segments between filled and empty cells (Moore-style).
        // Each filled cell contributes edges where its neighbour is empty; we then
        // chain those unit edges into closed loops.
        const edges = new Map(); // "x,y" -> list of "x,y" (directed boundary)
        const key = (x, y) => x + ',' + y;
        const addSeg = (ax, ay, bx, by) => {
          if (!edges.has(key(ax, ay))) edges.set(key(ax, ay), []);
          edges.get(key(ax, ay)).push([bx, by]);
        };
        for (let cy = 0; cy < rows; cy++) {
          for (let cx = 0; cx < cols; cx++) {
            if (!grid[cy][cx]) continue;
            const x0 = cx, y0 = cy, x1 = cx + 1, y1 = cy + 1;
            // wind boundary CCW so filled is on the left
            if (!inside(cx, cy - 1)) addSeg(x0, y0, x1, y0); // top edge
            if (!inside(cx + 1, cy)) addSeg(x1, y0, x1, y1); // right
            if (!inside(cx, cy + 1)) addSeg(x1, y1, x0, y1); // bottom
            if (!inside(cx - 1, cy)) addSeg(x0, y1, x0, y0); // left
          }
        }

        // Chain segments into closed loops.
        const loops = [];
        const usedFrom = new Set();
        edges.forEach((list, from) => {
          list.forEach((to, idx) => {
            const startKey = from + '>' + idx;
            if (usedFrom.has(startKey)) return;
            // walk
            const loop = [];
            let curKey = from, curIdx = idx, guard = 0;
            let cur = from.split(',').map(Number);
            while (guard++ < 100000) {
              const outs = edges.get(curKey);
              if (!outs || !outs.length) break;
              // pick first unused outgoing
              let chosen = -1;
              for (let i = 0; i < outs.length; i++) {
                if (!usedFrom.has(curKey + '>' + i)) { chosen = i; break; }
              }
              if (chosen < 0) break;
              usedFrom.add(curKey + '>' + chosen);
              const nxt = outs[chosen];
              loop.push([cur[0], cur[1]]);
              cur = nxt;
              curKey = key(nxt[0], nxt[1]);
              if (curKey === from) { break; }
            }
            if (loop.length >= 4) loops.push(loop);
          });
        });
        return loops;
      }

      // Chaikin smoothing: rounds a polygon by cutting corners, `iters` times.
      function smoothLoop(loop, iters) {
        let pts = loop.map(p => [p[0], p[1]]);
        for (let k = 0; k < iters; k++) {
          const out = [];
          const n = pts.length;
          for (let i = 0; i < n; i++) {
            const a = pts[i], b = pts[(i + 1) % n];
            out.push([a[0]*0.75 + b[0]*0.25, a[1]*0.75 + b[1]*0.25]);
            out.push([a[0]*0.25 + b[0]*0.75, a[1]*0.25 + b[1]*0.75]);
          }
          pts = out;
        }
        return pts;
      }

      // Drop points that are nearly collinear, to keep the contour light.
      function simplifyLoop(pts, tol) {
        if (pts.length < 4) return pts;
        const out = [pts[0]];
        for (let i = 1; i < pts.length - 1; i++) {
          const a = out[out.length - 1], b = pts[i], c = pts[i + 1];
          const abx = b[0]-a[0], aby = b[1]-a[1], bcx = c[0]-b[0], bcy = c[1]-b[1];
          const cross = abx*bcy - aby*bcx;
          const lenA = Math.hypot(abx, aby), lenB = Math.hypot(bcx, bcy);
          if (Math.abs(cross) > tol * lenA * lenB || lenA < 1e-6) out.push(b);
        }
        out.push(pts[pts.length - 1]);
        return out;
      }

      // Signed area (shoelace) — used to tell outer contours (CCW) from holes (CW).
      function loopArea(pts) {
        let a = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i], q = pts[(i + 1) % pts.length];
          a += p[0]*q[1] - q[0]*p[1];
        }
        return a / 2;
      }

      // Point-in-polygon (ray cast), for assigning holes to their outer shape.
      function pointInLoop(pt, loop) {
        let inside = false;
        for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
          const xi = loop[i][0], yi = loop[i][1], xj = loop[j][0], yj = loop[j][1];
          if (((yi > pt[1]) !== (yj > pt[1])) &&
              (pt[0] < (xj - xi) * (pt[1] - yi) / (yj - yi) + xi)) inside = !inside;
        }
        return inside;
      }

      // ── Image → 3D relief (heightmap) ──────────────────────────────────────
      // The existing importer traces the image's OUTLINE and extrudes it flat — a
      // stamp of the silhouette. This instead reads the image's brightness as
      // HEIGHT, so shading in the picture becomes real depth: a photo of a logo or
      // a scan of a foot comes out as a contoured surface rather than a flat plate.
      //
      // Every pixel becomes a vertex on a grid, the grid is triangulated, and skirt
      // walls plus a base are added so the result is a closed solid that can be cut,
      // filleted, and printed rather than an open sheet.
      function buildReliefGeometry(img, opts) {
        const o = Object.assign({
          footprint: 60,     // mm across the longest side
          relief: 6,         // mm from the lowest point to the highest
          base: 2,           // mm of solid plate underneath
          res: 160,          // grid samples across the longest side
          invert: false,     // light = high, or dark = high
          smooth: 1,         // blur passes over the height data
          flatten: 0         // clamp the darkest N% to the base (kills noise)
        }, opts || {});

        // Sample the image into a grid.
        const ar = img.width / img.height;
        const nx = Math.max(8, Math.round(ar >= 1 ? o.res : o.res * ar));
        const ny = Math.max(8, Math.round(ar >= 1 ? o.res / ar : o.res));
        const c = document.createElement('canvas');
        c.width = nx; c.height = ny;
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0, nx, ny);
        const px = cx.getImageData(0, 0, nx, ny).data;

        // Perceptual luminance — a plain RGB average makes reds and blues read at
        // the wrong height, which matters on coloured scans.
        let h = new Float32Array(nx * ny);
        for (let i = 0, n = nx * ny; i < n; i++) {
          const r = px[i*4], g = px[i*4+1], b = px[i*4+2], a = px[i*4+3] / 255;
          let v = (0.2126*r + 0.7152*g + 0.0722*b) / 255;
          v *= a;                              // transparent areas sit at the base
          h[i] = o.invert ? 1 - v : v;
        }

        // Blur to take the edge off compression noise and dithering, which would
        // otherwise print as a rough, speckled surface.
        for (let s = 0; s < o.smooth; s++) {
          const t = new Float32Array(h.length);
          for (let y = 0; y < ny; y++) for (let x = 0; x < nx; x++) {
            let sum = 0, cnt = 0;
            for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
              const xx = x+dx, yy = y+dy;
              if (xx < 0 || yy < 0 || xx >= nx || yy >= ny) continue;
              sum += h[yy*nx+xx]; cnt++;
            }
            t[y*nx+x] = sum / cnt;
          }
          h = t;
        }

        // Normalise to the actual range present, so a low-contrast photo still uses
        // the full relief depth instead of coming out nearly flat.
        let lo = Infinity, hi = -Infinity;
        for (let i = 0; i < h.length; i++) { if (h[i] < lo) lo = h[i]; if (h[i] > hi) hi = h[i]; }
        const span = (hi - lo) || 1;
        const cut = o.flatten / 100;
        for (let i = 0; i < h.length; i++) {
          let v = (h[i] - lo) / span;
          v = v <= cut ? 0 : (v - cut) / (1 - cut || 1);
          h[i] = v;
        }

        const w = o.footprint, d = o.footprint / ar;
        const sx = w / (nx - 1), sy = d / (ny - 1);
        const X = (i) => -w/2 + i * sx;
        const Y = (j) => -d/2 + j * sy;
        const Z = (i, j) => o.base + h[j*nx + i] * o.relief;

        const pos = [];
        const tri = (ax,ay,az, bx,by,bz, cx2,cy2,cz) => { pos.push(ax,ay,az, bx,by,bz, cx2,cy2,cz); };

        // Top surface.
        for (let j = 0; j < ny-1; j++) for (let i = 0; i < nx-1; i++) {
          const x0=X(i), x1=X(i+1), y0=Y(j), y1=Y(j+1);
          const z00=Z(i,j), z10=Z(i+1,j), z01=Z(i,j+1), z11=Z(i+1,j+1);
          tri(x0,y0,z00, x1,y0,z10, x1,y1,z11);
          tri(x0,y0,z00, x1,y1,z11, x0,y1,z01);
        }
        // Flat base — subdivided on the SAME grid as the skirt walls. Using a
        // single large quad here left the base edges unsplit while the walls were
        // split per column, so the corner vertices never matched up and the solid
        // came out with hundreds of open edges (and so couldn't be booleaned).
        const x0=-w/2, x1=w/2, y0=-d/2, y1=d/2;
        for (let j = 0; j < ny-1; j++) for (let i = 0; i < nx-1; i++) {
          const ax=X(i), bx=X(i+1), ay=Y(j), by=Y(j+1);
          tri(ax,ay,0, bx,by,0, bx,ay,0);
          tri(ax,ay,0, ax,by,0, bx,by,0);
        }
        // Skirt walls joining the surface to the base, so the solid is closed.
        for (let i = 0; i < nx-1; i++) {
          const xa=X(i), xb=X(i+1);
          tri(xa,y0,0, xb,y0,0, xb,y0,Z(i+1,0));
          tri(xa,y0,0, xb,y0,Z(i+1,0), xa,y0,Z(i,0));
          tri(xb,y1,0, xa,y1,0, xa,y1,Z(i,ny-1));
          tri(xb,y1,0, xa,y1,Z(i,ny-1), xb,y1,Z(i+1,ny-1));
        }
        for (let j = 0; j < ny-1; j++) {
          const ya=Y(j), yb=Y(j+1);
          tri(x1,ya,0, x1,yb,0, x1,yb,Z(nx-1,j+1));
          tri(x1,ya,0, x1,yb,Z(nx-1,j+1), x1,ya,Z(nx-1,j));
          tri(x0,yb,0, x0,ya,0, x0,ya,Z(0,j));
          tri(x0,yb,0, x0,ya,Z(0,j), x0,yb,Z(0,j+1));
        }

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
        geo.computeVertexNormals();
        return geo;
      }

      // Read the chosen mode and hand off to the relief builder when asked.
      function img3dMode() {
        const b = document.querySelector('#img3d-mode .toggle-btn.active');
        return b ? b.dataset.mode : 'outline';
      }
      function importImageAsRelief(file) {
        const el = (id) => document.getElementById(id);
        const opts = {
          footprint: parseFloat(el('img3d-size') ? el('img3d-size').value : 60) || 60,
          relief:    parseFloat(el('img3d-relief') ? el('img3d-relief').value : 6) || 6,
          base:      parseFloat(el('img3d-base') ? el('img3d-base').value : 2) || 2,
          res:       parseInt(el('img3d-res') ? el('img3d-res').value : 160, 10) || 160,
          smooth:    parseInt(el('img3d-rsmooth') ? el('img3d-rsmooth').value : 1, 10) || 0,
          flatten:   parseInt(el('img3d-flatten') ? el('img3d-flatten').value : 0, 10) || 0,
          invert:    !el('img3d-invert').checked      // the box reads "Light areas are highest"
        };
        banner('Reading image…');
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            window._img3dLastImage = img;   // so the dialog can preview it
            try {
              banner('Building relief — this can take a moment at high detail…');
              const geo = buildReliefGeometry(img, opts);
              const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.45 }));
              mesh.userData.name = (file.name || 'Relief').replace(/\.[^.]+$/, '');
              recenterMeshTransform(mesh);
              mesh.castShadow = true; mesh.receiveShadow = true;
              mesh.position.add(freeSpotOnPlate(new THREE.Box3().setFromObject(mesh)));
              scene.add(mesh); objects.push(mesh);
              selected = [mesh];
              refreshSelectionVisual(); attachGizmoToSelection();
              saveHistory(); updateStatus(); updateFloatingHUD();
              if (window.invalidate3D) window.invalidate3D();
              const tris = geo.attributes.position.count / 3;
              banner(`Relief created — ${tris.toLocaleString()} triangles. Lower "Surface detail" if it feels heavy.`);
            } catch (err) {
              console.error('Relief build failed:', err);
              banner('⚠️ Couldn\'t build a relief from that image: ' + ((err && err.message) || err));
            }
            URL.revokeObjectURL(img.src);
          };
          img.onerror = () => banner('⚠️ Couldn\'t read that image.');
          img.src = reader.result;
        };
        reader.onerror = () => banner('⚠️ Couldn\'t read that file.');
        reader.readAsDataURL(file);
      }

      // ── QR code: exact grid extrusion (no image round-trip) ─────────────────
      // The QR panel used to render the code to a PNG and feed it through
      // importImageTo3D() like a dropped photo. That pipeline downsamples through
      // a canvas with smoothing ON by default (rasterizeImageToGrid never turns
      // it off, since a traced photo usually WANTS soft edges), then rounds
      // corners further for a natural-looking outline. Both steps blur and merge
      // module edges — fine for a logo, fatal for a QR code, where a scanner
      // expects every module to be an exact square: the printed codes came out
      // with melted, rounded modules that would not scan.
      //
      // The fix is to skip rasterization and tracing entirely. The QR matrix IS
      // already an exact boolean grid, so this extrudes it directly: one
      // axis-aligned box per dark module, sharing the app's build-face-culling
      // technique (skip a face wherever the neighbouring module is also filled,
      // since that face is buried inside the solid). No pixels, no contours, no
      // smoothing pass exists to round anything.
      window.buildQR3DFromGrid = function (modules, size, opts) {
        opts = opts || {};
        const footprint = opts.footprint || 40;
        const depth = opts.depth || 3;
        const quiet = opts.quiet != null ? opts.quiet : 4;   // standard QR light margin
        const n = size + quiet * 2;
        const cell = footprint / n;

        const at = (r, c) => {
          const rr = r - quiet, cc = c - quiet;
          return rr >= 0 && rr < size && cc >= 0 && cc < size && modules[rr][cc];
        };
        const out = [];
        let moduleCount = 0;
        const P = (x, y, z) => new THREE.Vector3(x, y, z);
        for (let r = 0; r < n; r++) {
          for (let c = 0; c < n; c++) {
            if (!at(r, c)) continue;
            moduleCount++;
            const x0 = c * cell, x1 = (c + 1) * cell;
            const y0 = r * cell, y1 = (r + 1) * cell;
            const z0 = 0, z1 = depth;
            pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y1,z0), P(x0,y1,z0), new THREE.Vector3(0,0,-1)); // bottom
            pushQuadOutward(out, P(x0,y0,z1), P(x1,y0,z1), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,0,1));  // top
            if (!at(r,c-1)) pushQuadOutward(out, P(x0,y0,z0), P(x0,y1,z0), P(x0,y1,z1), P(x0,y0,z1), new THREE.Vector3(-1,0,0));
            if (!at(r,c+1)) pushQuadOutward(out, P(x1,y0,z0), P(x1,y1,z0), P(x1,y1,z1), P(x1,y0,z1), new THREE.Vector3(1,0,0));
            if (!at(r-1,c)) pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y0,z1), P(x0,y0,z1), new THREE.Vector3(0,-1,0));
            if (!at(r+1,c)) pushQuadOutward(out, P(x0,y1,z0), P(x1,y1,z0), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,1,0));
          }
        }
        if (!out.length) { banner('⚠️ That QR code has no dark modules to build.'); return null; }
        const arr = new Float32Array(out.length * 9);
        out.forEach((t, i) => { for (let j = 0; j < 3; j++) { arr[i*9+j*3]=t[j].x; arr[i*9+j*3+1]=t[j].y; arr[i*9+j*3+2]=t[j].z; } });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        geo.computeBoundingBox();
        const c2 = new THREE.Vector3(); geo.boundingBox.getCenter(c2);
        geo.translate(-c2.x, -c2.y, 0);   // centre in X/Y, keep the base sitting at z=0
        geo.computeVertexNormals();

        const clean = makeGeometryCSGReady(geo);
        const mesh = new THREE.Mesh(clean, new THREE.MeshStandardMaterial({ color: 0x8a9bb8, roughness: 0.45, side: THREE.DoubleSide }));
        mesh.geometry.computeBoundingBox();
        mesh.position.z = 0.01;
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.name = 'QR code';
        mesh.position.add(freeSpotOnPlate(new THREE.Box3().setFromObject(mesh)));
        scene.add(mesh); objects.push(mesh);
        selected.forEach(o => setEmissive(o, 0x000000));
        selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh);
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Built ${moduleCount} dark modules as exact squares — no smoothing, so it scans.`);
        return mesh;
      };

      // ── Barcode: exact bar extrusion (same reasoning as the QR builder) ─────
      // A barcode's width array already strictly alternates bar, space, bar,
      // space... (that's what "symbol bar/space widths" means), so unlike the
      // QR grid there's no adjacent-module face-culling to do at all: a space
      // always separates one bar from the next, so every bar is simply its own
      // free-standing box. Straight from the encoder's own width array — no
      // image, no rasterizing, no smoothing pass to round anything.
      window.buildBarcode3DFromWidths = function (widths, opts) {
        opts = opts || {};
        const footprint = opts.footprint || 60;
        const barHeight = opts.barHeight || 18;
        const depth = opts.depth || 3;
        const quiet = opts.quiet != null ? opts.quiet : 10;   // standard quiet zone, in narrow-bar units
        const totalUnits = quiet * 2 + widths.reduce((a, b) => a + b, 0);
        const cell = footprint / totalUnits;

        const out = [];
        const P = (x, y, z) => new THREE.Vector3(x, y, z);
        const box = (x0, x1, y0, y1, z0, z1) => {
          pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y1,z0), P(x0,y1,z0), new THREE.Vector3(0,0,-1));
          pushQuadOutward(out, P(x0,y0,z1), P(x1,y0,z1), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,0,1));
          pushQuadOutward(out, P(x0,y0,z0), P(x0,y1,z0), P(x0,y1,z1), P(x0,y0,z1), new THREE.Vector3(-1,0,0));
          pushQuadOutward(out, P(x1,y0,z0), P(x1,y1,z0), P(x1,y1,z1), P(x1,y0,z1), new THREE.Vector3(1,0,0));
          pushQuadOutward(out, P(x0,y0,z0), P(x1,y0,z0), P(x1,y0,z1), P(x0,y0,z1), new THREE.Vector3(0,-1,0));
          pushQuadOutward(out, P(x0,y1,z0), P(x1,y1,z0), P(x1,y1,z1), P(x0,y1,z1), new THREE.Vector3(0,1,0));
        };
        let x = quiet * cell, barCount = 0;
        widths.forEach((w, i) => {
          const wide = w * cell;
          if (i % 2 === 0) {   // even index = bar (dark); odd = space (light)
            box(x, x + wide, 0, barHeight, 0, depth);
            barCount++;
          }
          x += wide;
        });
        if (!barCount) { banner('⚠️ That barcode has no bars to build.'); return null; }

        const arr = new Float32Array(out.length * 9);
        out.forEach((t, i) => { for (let j = 0; j < 3; j++) { arr[i*9+j*3]=t[j].x; arr[i*9+j*3+1]=t[j].y; arr[i*9+j*3+2]=t[j].z; } });
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
        geo.computeBoundingBox();
        const c2 = new THREE.Vector3(); geo.boundingBox.getCenter(c2);
        geo.translate(-c2.x, -c2.y, 0);
        geo.computeVertexNormals();

        const clean = makeGeometryCSGReady(geo);
        const mesh = new THREE.Mesh(clean, new THREE.MeshStandardMaterial({ color: 0x8a9bb8, roughness: 0.45, side: THREE.DoubleSide }));
        mesh.geometry.computeBoundingBox();
        mesh.position.z = 0.01;
        mesh.castShadow = true; mesh.receiveShadow = true;
        mesh.userData.name = 'Barcode';
        mesh.position.add(freeSpotOnPlate(new THREE.Box3().setFromObject(mesh)));
        scene.add(mesh); objects.push(mesh);
        selected.forEach(o => setEmissive(o, 0x000000));
        selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh);
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Built ${barCount} bars as exact rectangles \u2014 no smoothing, so it scans.`);
        return mesh;
      };

      // Exposed so the QR panel (a separate script scope) can hand off a
      // generated image the same way a dropped file would arrive here. Kept for
      // the (currently unused) relief mode, which still goes through an image.
      window.importImageTo3D = (f) => importImageTo3D(f);
      function importImageTo3D(file) {
        if (img3dMode() === 'relief') return importImageAsRelief(file);
        const footprint = parseFloat(document.getElementById('img3d-size').value) || 40;
        const depth = parseFloat(document.getElementById('img3d-depth').value) || 5;
        const threshold = parseFloat(document.getElementById('img3d-thresh').value) || 128;
        const detail = parseInt(document.getElementById('img3d-detail').value, 10) || 220;
        const smoothIters = parseInt(document.getElementById('img3d-smooth').value, 10);
        const polarity = (document.querySelector('#img3d-polarity .toggle-btn.active') || {}).dataset?.pol || 'dark';

        banner("Reading image…");
        const reader = new FileReader();
        reader.onload = () => {
          const img = new Image();
          img.onload = () => {
            try {
              const { grid, cols, rows } = rasterizeImageToGrid(img, detail, threshold, polarity);
              let onCount = 0; grid.forEach(row => row.forEach(v => { if (v) onCount++; }));
              if (!onCount) { banner("⚠️ Couldn't find a shape — try flipping Dark/Light or adjusting the threshold."); return; }
              if (onCount === cols * rows) { banner("⚠️ The whole image reads as the shape — try flipping Dark/Light or adjusting the threshold."); return; }

              // Trace outlines → smooth → build THREE.Shapes with holes.
              let loops = traceContours(grid, cols, rows);
              if (!loops.length) { banner("⚠️ Couldn't trace an outline — try a bolder shape or more detail."); return; }
              loops = loops
                .map(l => simplifyLoop(smoothLoop(l, smoothIters), 0.02))
                .filter(l => Math.abs(loopArea(l)) > 1.5); // drop specks
              if (!loops.length) { banner("⚠️ Only tiny specks found — use a bolder shape."); return; }

              // Separate outer contours (larger, CCW) from holes (inside another loop).
              loops.sort((a, b) => Math.abs(loopArea(b)) - Math.abs(loopArea(a)));
              const outers = [], holes = [];
              loops.forEach(l => {
                const centroid = l.reduce((s, p) => [s[0]+p[0], s[1]+p[1]], [0,0]).map(v => v / l.length);
                const container = outers.find(o => pointInLoop(centroid, o.pts));
                if (container) holes.push({ pts: l, parent: container });
                else outers.push({ pts: l, holes: [] });
              });
              holes.forEach(h => h.parent.holes.push(h.pts));

              // Normalize coordinates to the requested footprint, centre at origin.
              const scale = footprint / Math.max(cols, rows);
              const toXY = (p) => new THREE.Vector2((p[0] - cols/2) * scale, (rows/2 - p[1]) * scale);

              const shapes = outers.map(o => {
                const shape = new THREE.Shape(o.pts.map(toXY));
                o.holes.forEach(h => shape.holes.push(new THREE.Path(h.map(toXY))));
                return shape;
              });

              const geo = new THREE.ExtrudeGeometry(shapes, {
                depth, bevelEnabled: false, curveSegments: 2, steps: 1
              });
              // ExtrudeGeometry builds thickness along +Z, which is already the
              // app's vertical axis — the footprint lies flat on the build plate
              // (X/Y) and the extrusion stands straight up, no rotation needed.
              geo.computeBoundingBox();
              const c = new THREE.Vector3(); geo.boundingBox.getCenter(c);
              geo.translate(-c.x, -c.y, -c.z);

              const clean = makeGeometryCSGReady(geo);
              const mesh = new THREE.Mesh(clean, new THREE.MeshStandardMaterial({ color: 0x8a9bb8, roughness: 0.45, side: THREE.DoubleSide }));
              mesh.geometry.computeBoundingBox();
              const h2 = (mesh.geometry.boundingBox.max.z - mesh.geometry.boundingBox.min.z) / 2;
              mesh.position.z = h2 + 0.01;
              mesh.castShadow = true; mesh.receiveShadow = true;
              mesh.position.add(freeSpotOnPlate(new THREE.Box3().setFromObject(mesh)));
              scene.add(mesh); objects.push(mesh);
              selected.forEach(o => setEmissive(o, 0x000000));
              selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh);
              saveHistory(); updateStatus(); updateFloatingHUD();
              banner(`Converted image to a smooth 3D solid (${outers.length} shape${outers.length>1?'s':''}, ${holes.length} hole${holes.length!==1?'s':''}).`);
            } catch (err) {
              console.error(err); banner("⚠️ Couldn't convert that image — try a simpler, bolder shape.");
            }
          };
          img.onerror = () => banner("⚠️ Couldn't read that image file.");
          img.src = reader.result;
        };
        reader.onerror = () => banner("⚠️ Couldn't read that file.");
        reader.readAsDataURL(file);
      }

      // Every importer ends here. Triangles with a missing or impossible corner are
      // dropped whole, so one bad number in a file can't scramble or hide the rest.
      function geometryFromTriangles(positions, none) {
        const good = [], ok = (v) => Math.abs(v) < 1e7;      // false for NaN too
        for (let i = 0; i + 8 < positions.length; i += 9) {
          let fine = true; for (let k = 0; k < 9; k++) if (!ok(positions[i + k])) { fine = false; break; }
          if (fine) for (let k = 0; k < 9; k++) good.push(positions[i + k]);
        }
        if (!good.length) throw new Error(none);
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(good, 3));
        g.computeVertexNormals();
        return g;
      }

      function parseSTL(buffer) {
        const dv = new DataView(buffer);
        // Detect ASCII: binary STL has 80-byte header + uint32 tri count; check for "solid" + plausibility
        const isAscii = (() => {
          const header = new TextDecoder().decode(new Uint8Array(buffer, 0, Math.min(80, buffer.byteLength))).trim().toLowerCase();
          if (!header.startsWith('solid')) return false;
          if (buffer.byteLength < 84) return true;
          const n = dv.getUint32(80, true);
          return (84 + n*50) !== buffer.byteLength;
        })();

        const positions = [];
        if (isAscii) {
          const txt = new TextDecoder().decode(new Uint8Array(buffer));
          const re = /vertex\s+([\-\d.eE+]+)\s+([\-\d.eE+]+)\s+([\-\d.eE+]+)/g;
          let m; while ((m = re.exec(txt)) !== null) positions.push(+m[1], +m[2], +m[3]);
        }
        // Some programs start a binary file with "solid" as well.
        if (!positions.length) {
          // Clamp the declared triangle count to what the file can actually hold —
          // a corrupt/hostile header would otherwise read past the buffer.
          if (buffer.byteLength < 84) throw new Error('STL file is truncated');
          const n = Math.min(dv.getUint32(80, true), Math.floor((buffer.byteLength - 84) / 50)); let off = 84;
          for (let i=0;i<n;i++){ off += 12; for (let j=0;j<3;j++){ positions.push(dv.getFloat32(off,true), dv.getFloat32(off+4,true), dv.getFloat32(off+8,true)); off += 12; } off += 2; }
        }
        return geometryFromTriangles(positions, 'No triangles found in this STL');
      }

      function parseOBJ(text) {
        const v = [], positions = [];
        const lines = text.split('\n');
        for (const line of lines) {
          const p = line.trim().split(/\s+/);
          if (p[0] === 'v') v.push([+p[1], +p[2], +p[3]]);
          else if (p[0] === 'f') {
            const idx = p.slice(1).map(tok => { let i = parseInt(tok.split('/')[0],10); if (i<0) i = v.length + i + 1; return i-1; });
            for (let i=1;i<idx.length-1;i++){ const t = [v[idx[0]], v[idx[i]], v[idx[i+1]]]; if (t[0] && t[1] && t[2]) t.forEach(q => positions.push(q[0], q[1], q[2])); }
          }
        }
        return geometryFromTriangles(positions, 'No faces found in this OBJ');
      }

      // Minimal ZIP reader supporting stored (0) and deflated (8) entries, using
      // the browser's DecompressionStream for deflate — no external libraries.
      // Also handles ZIP64 (both the whole-archive EOCD64 and per-entry 64-bit
      // size/offset fields), which larger 3MF packages commonly use — without
      // it, the placeholder 0xFFFFFFFF values were being read as real offsets,
      // walking the reader off the end of the buffer ("offset is outside the
      // bounds of the data view").
      async function unzipStore(buffer) {
        const dv = new DataView(buffer); const files = Object.create(null); const u8 = new Uint8Array(buffer);
        // Find End Of Central Directory
        let eocd = -1;
        for (let i = buffer.byteLength - 22; i >= 0; i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
        if (eocd < 0) throw new Error('Bad 3MF (no EOCD)');

        let cdOff = dv.getUint32(eocd + 16, true);
        let count = dv.getUint16(eocd + 10, true);

        // ZIP64: standard EOCD fields are 0xFFFF/0xFFFFFFFF placeholders when
        // the real values don't fit. The real ones live in a separate ZIP64
        // EOCD record, found via a locator directly before the standard EOCD.
        if (count === 0xFFFF || cdOff === 0xFFFFFFFF) {
          const locatorOff = eocd - 20;
          if (locatorOff >= 0 && dv.getUint32(locatorOff, true) === 0x07064b50) {
            // 8-byte offset; the low 32 bits are enough for any file under 4GB,
            // which covers every realistic 3MF.
            const zip64EocdOff = dv.getUint32(locatorOff + 8, true);
            if (zip64EocdOff + 4 <= buffer.byteLength && dv.getUint32(zip64EocdOff, true) === 0x06064b50) {
              cdOff = dv.getUint32(zip64EocdOff + 48, true);
              count = dv.getUint32(zip64EocdOff + 32, true);
            }
          }
        }

        const decoded = [];
        for (let i=0;i<count;i++){
          if (cdOff + 46 > buffer.byteLength || dv.getUint32(cdOff,true) !== 0x02014b50) break;
          const method = dv.getUint16(cdOff+10, true);
          let compSize = dv.getUint32(cdOff+20, true);
          const nameLen = dv.getUint16(cdOff+28, true);
          const extraLen = dv.getUint16(cdOff+30, true);
          const commLen = dv.getUint16(cdOff+32, true);
          let lho = dv.getUint32(cdOff+42, true);
          const name = new TextDecoder().decode(u8.subarray(cdOff+46, cdOff+46+nameLen));

          // Per-entry ZIP64 extra field: real 64-bit values (low 32 bits used)
          // replace whichever standard fields were 0xFFFFFFFF placeholders, in
          // this fixed order: uncompressed size, compressed size, local header
          // offset, disk number — each present only if its standard field was
          // the placeholder.
          if (compSize === 0xFFFFFFFF || lho === 0xFFFFFFFF) {
            const uncompSizeStd = dv.getUint32(cdOff+24, true);
            let exOff = cdOff + 46 + nameLen;
            const exEnd = exOff + extraLen;
            while (exOff + 4 <= exEnd) {
              const tag = dv.getUint16(exOff, true);
              const size = dv.getUint16(exOff + 2, true);
              if (tag === 0x0001) {
                let p = exOff + 4;
                const pEnd = p + size;
                if (uncompSizeStd === 0xFFFFFFFF && p + 8 <= pEnd) { p += 8; }
                if (compSize === 0xFFFFFFFF && p + 8 <= pEnd) { compSize = dv.getUint32(p, true); p += 8; }
                if (lho === 0xFFFFFFFF && p + 8 <= pEnd) { lho = dv.getUint32(p, true); p += 8; }
              }
              exOff += 4 + size;
            }
          }

          // local header to find data start
          if (lho + 30 > buffer.byteLength) break;
          const lNameLen = dv.getUint16(lho+26, true);
          const lExtraLen = dv.getUint16(lho+28, true);
          const dataStart = lho + 30 + lNameLen + lExtraLen;
          const comp = u8.subarray(dataStart, dataStart + compSize);
          decoded.push({ name, method, comp });
          cdOff += 46 + nameLen + extraLen + commLen;
        }
        // Only the model parts are needed, not the thumbnails and slicer settings.
        let room = 512 * 1024 * 1024;      // for the whole file, unpacked
        for (const e of decoded) {
          if (!/\.(model|rels)$/i.test(e.name)) continue;
          files[e.name] = e.method === 0 ? e.comp.slice() : await inflateRaw(e.comp, room);
          room -= files[e.name].length;
          if (room < 0) throw new Error('3MF is too large to unpack safely');
        }
        return files;
      }

      async function inflateRaw(bytes, room) {
        if (typeof DecompressionStream !== 'undefined') {
          const ds = new DecompressionStream('deflate-raw');
          const stream = new Blob([bytes]).stream().pipeThrough(ds);
          // Read in chunks and stop at a cap, so a tiny "zip bomb" 3MF can't
          // inflate into gigabytes and take the tab down.
          const reader = stream.getReader();
          const chunks = []; let total = 0;
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.length;
            if (total > room) { reader.cancel().catch(() => {}); throw new Error('3MF is too large to unpack safely'); }
            chunks.push(value);
          }
          const out = new Uint8Array(total); let o = 0;
          for (const c of chunks) { out.set(c, o); o += c.length; }
          return out;
        }
        throw new Error('Deflate not supported in this browser for 3MF import');
      }

      // Parses a 3MF package into one or more printable objects. Handles the
      // structure Bambu Studio / PrusaSlicer actually write: the mesh data for
      // each part commonly lives in its OWN file under 3D/Objects/*.model,
      // with the root 3D/3dmodel.model just referencing those object ids via
      // <build><item> and/or <components><component>. A naive reader that
      // only looks at the root file's own <vertex>/<triangle> tags finds
      // nothing there — which is exactly why those files were importing blank.
      async function parse3MF(buffer) {
        const files = await unzipStore(buffer);

        const modelParts = Object.keys(files).filter(f => f.toLowerCase().endsWith('.model'));
        if (!modelParts.length) throw new Error('No model part found in the 3MF');

        // Prefer the part named by the package relationships; fall back to the
        // conventional path, then to just the first .model file found.
        let rootPath = null;
        if (files['_rels/.rels']) {
          try {
            const relsXml = new TextDecoder().decode(files['_rels/.rels']);
            const relsDoc = new DOMParser().parseFromString(relsXml, 'application/xml');
            for (const rel of relsDoc.getElementsByTagName('Relationship')) {
              const type = rel.getAttribute('Type') || '';
              if (/3dmodel$/i.test(type)) {
                let target = rel.getAttribute('Target') || '';
                if (target.startsWith('/')) target = target.slice(1);
                if (files[target]) { rootPath = target; break; }
              }
            }
          } catch (e) { /* fall through to the conventional lookup below */ }
        }
        if (!rootPath) rootPath = modelParts.find(p => /3dmodel\.model$/i.test(p)) || modelParts[0];

        // Parse every .model part and index every <object> by file and id. Two
        // files may use the same id, so a reference says which file it means;
        // without that, look in its own file, then anywhere.
        const objectsById = new Map(), anywhere = new Map();
        const keep = (path, id, obj) => { obj.path = path; objectsById.set(path + '#' + id, obj); if (!anywhere.has(id)) anywhere.set(id, obj); };
        const pathOf = (el) => { const p = el.getAttribute('p:path') || [...el.attributes].filter(a => a.localName === 'path').map(a => a.value)[0]; return p ? p.replace(/^\//, '') : null; };
        const parsedDocs = {};
        for (const path of modelParts) {
          const xml = new TextDecoder().decode(files[path]);
          const doc = new DOMParser().parseFromString(xml, 'application/xml');
          parsedDocs[path] = doc;
          for (const objEl of doc.getElementsByTagName('object')) {
            const id = objEl.getAttribute('id');
            if (id == null) continue;
            const meshEl = objEl.getElementsByTagName('mesh')[0];
            if (meshEl) {
              const vertsEl = meshEl.getElementsByTagName('vertices')[0];
              const trisEl = meshEl.getElementsByTagName('triangles')[0];
              const verts = vertsEl ? [...vertsEl.getElementsByTagName('vertex')].map(v => [+v.getAttribute('x'), +v.getAttribute('y'), +v.getAttribute('z')]) : [];
              const tris = trisEl ? [...trisEl.getElementsByTagName('triangle')].map(t => [+t.getAttribute('v1'), +t.getAttribute('v2'), +t.getAttribute('v3')]) : [];
              keep(path, id, { verts, tris });
            } else {
              const compsEl = objEl.getElementsByTagName('components')[0];
              if (compsEl) {
                const comps = [...compsEl.getElementsByTagName('component')].map(c => ({
                  objectid: c.getAttribute('objectid'), path: pathOf(c),
                  transform: c.getAttribute('transform') || null
                }));
                keep(path, id, { components: comps });
              }
            }
          }
        }

        // 3MF's 12-number transform is a row-vector (v·M) 4x3 matrix with
        // translation in the last row; convert to THREE's column-vector form.
        const parseTransform = (str) => {
          if (!str) return null;
          const n = str.trim().split(/\s+/).map(Number);
          if (n.length !== 12 || n.some(Number.isNaN)) return null;
          const m = new THREE.Matrix4();
          m.set(
            n[0], n[3], n[6], n[9],
            n[1], n[4], n[7], n[10],
            n[2], n[5], n[8], n[11],
            0,    0,    0,    1
          );
          return m;
        };

        // Resolves an object id into flat {verts, tris, matrix} leaves,
        // recursing through <components> and composing their transforms.
        // Parts can repeat parts that repeat parts, so a tiny file could ask for
        // billions of triangles. Stop well before that hangs the page.
        let steps = 0, triangles = 0;
        function resolveObject(id, path, parentMatrix, seen) {
          const obj = objectsById.get(path + '#' + id) || anywhere.get(id);
          if (!obj || seen.has(obj)) return []; // missing, or a part that contains itself
          seen = new Set(seen); seen.add(obj);
          triangles += obj.tris ? obj.tris.length : 0;
          if (++steps > 100000 || triangles > 8e6) throw new Error('3MF is too complex to open safely');
          if (obj.verts) return [{ verts: obj.verts, tris: obj.tris, matrix: parentMatrix }];
          const out = [];
          (obj.components || []).forEach(c => {
            const local = parseTransform(c.transform) || new THREE.Matrix4();
            for (const leaf of resolveObject(c.objectid, c.path || obj.path, parentMatrix.clone().multiply(local), seen)) out.push(leaf);
          });
          return out;
        }

        const rootDoc = parsedDocs[rootPath];
        const items = [...rootDoc.getElementsByTagName('item')].map(it => ({
          objectid: it.getAttribute('objectid'), path: pathOf(it) || rootPath,
          transform: it.getAttribute('transform') || null
        }));
        if (!items.length) throw new Error('No build items found in the 3MF');

        // Sizes are in the file's own unit; this app works in millimetres.
        const mm = { micron: 0.001, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 }[(rootDoc.documentElement.getAttribute('unit') || '').toLowerCase()] || 1;
        const results = [];
        items.forEach((item, idx) => {
          const baseMatrix = new THREE.Matrix4().makeScale(mm, mm, mm).multiply(parseTransform(item.transform) || new THREE.Matrix4());
          const leaves = resolveObject(item.objectid, item.path, baseMatrix, new Set());
          const positions = [];
          leaves.forEach(leaf => {
            leaf.tris.forEach(([a,b,c]) => {
              if (!leaf.verts[a] || !leaf.verts[b] || !leaf.verts[c]) return;
              [a,b,c].forEach(vi => {
                const v = leaf.verts[vi];
                const p = new THREE.Vector3(v[0], v[1], v[2]).applyMatrix4(leaf.matrix);
                positions.push(p.x, p.y, p.z);
              });
            });
          });
          if (positions.length) results.push({ positions, name: `part_${idx+1}` });
        });
        return results;
      }

      async function importFile(file) {
        const name = file.name; const lower = name.toLowerCase();
        try {
          if (lower.endsWith('.stl')) {
            const buf = await file.arrayBuffer();
            addImportedGeometry(parseSTL(buf), name);
          } else if (lower.endsWith('.obj')) {
            const txt = await file.text();
            addImportedGeometry(parseOBJ(txt), name);
          } else if (lower.endsWith('.3mf')) {
            const buf = await file.arrayBuffer();
            const parts = await parse3MF(buf);
            if (!parts.length) throw new Error('No printable geometry found in this 3MF');
            const base = name.replace(/\.3mf$/i, '');
            const geoms = parts.map(part => {
              const g = geometryFromTriangles(part.positions, 'No printable geometry found in this 3MF');
              return { geometry: g, name: `${base}_${part.name}` };
            });
            if (geoms.length > 1) addImportedGeometryParts(geoms, name);
            else addImportedGeometry(geoms[0].geometry, name);
          } else {
            banner("⚠️ Unsupported file type. Use STL, OBJ, or 3MF.");
          }
        } catch (err) { console.error(err); banner(`⚠️ Failed to import ${name}: ${err.message}`); }
      }

      // ══ Photos to 3D ════════════════════════════════════════════════════════
      // Makes a solid from several photos of one object, on this device.
      //  1. cutOut() separates the object from a plain background in each photo.
      //  2. photoViews() works out where each photo was taken from, and its scale.
      //  3. carve() keeps only what lies inside every outline, as a field of
      //     distances (above zero is inside), and skinField() turns it into a mesh.
      //  4. colourFrom() paints each point from the photos that face it.
      // Outlines can't show a dent or a hollow, so those come out filled in.
      const PHOTO_PX = 560;                      // photos are worked on at this size
      const PHOTO_SIDES = [['0', 'Front'], ['90', 'Right side'], ['180', 'Back'], ['270', 'Left side'], ['top', 'Top'], ['bottom', 'Underneath'],
        ['45', 'Front right corner'], ['135', 'Back right corner'], ['225', 'Back left corner'], ['315', 'Front left corner']];
      const photos = [];                         // { name, img, turn, side, level, W, H, rgb, mask, sd, box, thumb, issue }
      let photoStamp = 0, photoWay = 'sides', photoReading = 0, photoMatch = null, settled = null;

      // Squared distance from each pixel to the nearest one where on(i) is true.
      function distanceTo(on, W, H) {
        const n = Math.max(W, H), f = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1), out = new Float64Array(W * H);
        for (let i = 0; i < W * H; i++) out[i] = on(i) ? 0 : 1e12;
        const line = (from, step, len) => {
          for (let q = 0; q < len; q++) f[q] = out[from + q * step];
          let k = 0; v[0] = 0; z[0] = -Infinity; z[1] = Infinity;
          for (let q = 1; q < len; q++) {
            let s;
            do { const p = v[k]; s = (f[q] + q * q - f[p] - p * p) / (2 * q - 2 * p); } while (s <= z[k] && --k >= 0);
            k++; v[k] = q; z[k] = s; z[k + 1] = Infinity;
          }
          k = 0;
          for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const d = q - v[k]; out[from + q * step] = d * d + f[v[k]]; }
        };
        for (let x = 0; x < W; x++) line(x, W, H);
        for (let y = 0; y < H; y++) line(y * W, 1, W);
        return out;
      }
      // Connected areas of pixels: [{ list, edge }], where edge means it touches the border.
      function pixelAreas(on, W, H) {
        const seen = new Uint8Array(W * H), out = [];
        for (let s = 0; s < W * H; s++) {
          if (seen[s] || !on(s)) continue;
          const list = [s]; seen[s] = 1; let edge = false;
          for (let i = 0; i < list.length; i++) {
            const p = list[i], x = p % W, y = (p / W) | 0;
            if (!x || !y || x === W - 1 || y === H - 1) edge = true;
            const go = (q) => { if (!seen[q] && on(q)) { seen[q] = 1; list.push(q); } };
            if (x) go(p - 1); if (x < W - 1) go(p + 1); if (y) go(p - W); if (y < H - 1) go(p + W);
          }
          out.push({ list, edge });
        }
        return out;
      }

      // Fit a smooth colour surface to the background, so uneven light is allowed for.
      function fitBackground(ch, W, H, use) {
        const N = 6, A = new Float64Array(N * N), B = [0, 1, 2].map(() => new Float64Array(N)), b = new Float64Array(N);
        const basis = (i) => { const x = (i % W) / W - 0.5, y = ((i / W) | 0) / H - 0.5; b[0] = 1; b[1] = x; b[2] = y; b[3] = x * x; b[4] = x * y; b[5] = y * y; };
        for (const i of use) { basis(i); for (let r = 0; r < N; r++) { for (let c = 0; c < N; c++) A[r * N + c] += b[r] * b[c]; for (let k = 0; k < 3; k++) B[k][r] += b[r] * ch[k][i]; } }
        for (let r = 0; r < N; r++) A[r * N + r] += use.length * 1e-6;
        for (let p = 0; p < N; p++) for (let r = 0; r < N; r++) {
          if (r === p) continue;
          const m = A[r * N + p] / A[p * N + p];
          for (let c = 0; c < N; c++) A[r * N + c] -= m * A[p * N + c];
          for (let k = 0; k < 3; k++) B[k][r] -= m * B[k][p];
        }
        const co = B.map(q => q.map((v, r) => v / A[r * N + r]));
        return (i, k) => { basis(i); let s = 0; for (let r = 0; r < N; r++) s += co[k][r] * b[r]; return s; };
      }

      // Which pixels belong to the object? level above 1 keeps more of the photo.
      function cutOut(px, W, H, level, gaps) {
        const n = W * H, mask = new Uint8Array(n);
        let clear = 0; for (let i = 0; i < n; i++) if (px[i * 4 + 3] < 16) clear++;
        if (clear > n * 0.02) for (let i = 0; i < n; i++) mask[i] = px[i * 4 + 3] >= 128 ? 1 : 0;      // already cut out
        else {
          const ch = [0, 1, 2].map(() => new Float32Array(n));          // brightness, then two of colour
          for (let i = 0; i < n; i++) { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2]; ch[0][i] = (r + g + b) / 3; ch[1][i] = r - g; ch[2][i] = (r + g) / 2 - b; }
          const apart = (bg, i) => {
            let l = ch[0][i] - bg(i, 0); const a = ch[1][i] - bg(i, 1), b = ch[2][i] - bg(i, 2);
            if (l < 0 && Math.hypot(a, b) < 14) l *= 0.5;                // darker but the same colour is mostly shadow
            return Math.hypot(l, a, b);
          };
          const rim = Math.max(3, Math.round(Math.min(W, H) * 0.04)), edge = [];
          for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) if (x < rim || y < rim || x >= W - rim || y >= H - rim) edge.push(y * W + x);
          let use = edge, bg = fitBackground(ch, W, H, use);
          for (let t = 0; t < 4; t++) {                                  // leave out whatever isn't background
            const d = edge.map(i => apart(bg, i)), mid = d.slice().sort((a, b) => a - b)[d.length >> 1];
            use = edge.filter((_, k) => d[k] <= Math.max(6, mid * 1.8)); bg = fitBackground(ch, W, H, use);
          }
          let far = new Float32Array(n), T = 20;
          for (let t = 0; t < 3; t++) {
            const raw = new Float32Array(n); for (let i = 0; i < n; i++) raw[i] = apart(bg, i);
            for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
              let s = 0, c = 0;
              for (let v = Math.max(0, y - 1); v <= Math.min(H - 1, y + 1); v++) for (let u = Math.max(0, x - 1); u <= Math.min(W - 1, x + 1); u++) { s += raw[v * W + u]; c++; }
              far[y * W + x] = s / c;
            }
            // the split that best separates near from far
            const hist = new Float64Array(160); for (let i = 0; i < n; i++) hist[Math.min(159, far[i] | 0)]++;
            let total = 0; hist.forEach((c, k) => { total += c * k; });
            let w = 0, sum = 0, top = -1;
            hist.forEach((c, k) => { w += c; sum += c * k; if (!w || w === n) return; const m0 = sum / w, m1 = (total - sum) / (n - w), s = w * (n - w) * (m0 - m1) ** 2; if (s > top) { top = s; T = k + 1; } });
            T = Math.max(9, Math.min(34, T * 0.6));
            if (t < 2) { const more = []; for (let i = 0; i < n; i += 5) if (far[i] < T * 0.8) more.push(i); if (more.length > 200) bg = fitBackground(ch, W, H, more); }
          }
          T /= level;
          mask.fill(1);
          pixelAreas(i => far[i] < T, W, H).forEach(a => {
            let s = 0; a.list.forEach(i => { s += far[i]; });
            if (a.edge || (gaps && a.list.length > n * 0.0012 && s / a.list.length < T * 0.6)) a.list.forEach(i => { mask[i] = 0; });
          });
        }
        // Wipe specks and hairs, then keep the main object.
        const out = distanceTo(i => !mask[i], W, H), core = new Uint8Array(n); for (let i = 0; i < n; i++) core[i] = out[i] > 2.5 ? 1 : 0;
        const back = distanceTo(i => !!core[i], W, H); for (let i = 0; i < n; i++) mask[i] = mask[i] && back[i] <= 4 ? 1 : 0;
        const areas = pixelAreas(i => !!mask[i], W, H).sort((a, b) => b.list.length - a.list.length);
        areas.forEach((a, k) => { if (k && a.list.length < areas[0].list.length * 0.15) a.list.forEach(i => { mask[i] = 0; }); });
        return { mask, cropped: areas.length > 0 && areas[0].edge, share: areas.length ? areas[0].list.length / n : 0 };
      }

      function readPhoto(p) {
        const iw = p.img.naturalWidth, ih = p.img.naturalHeight, side = p.turn % 2, k = Math.min(1, PHOTO_PX / Math.max(iw, ih));
        const w = Math.max(8, Math.round(iw * k)), h = Math.max(8, Math.round(ih * k)), W = p.W = side ? h : w, H = p.H = side ? w : h;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high';
        g.translate(W / 2, H / 2); g.rotate(p.turn * Math.PI / 2); g.drawImage(p.img, -w / 2, -h / 2, w, h);
        const data = g.getImageData(0, 0, W, H), px = data.data, cut = cutOut(px, W, H, p.level, document.getElementById('ph-gaps').checked), n = W * H;
        p.stamp = ++photoStamp; p.mask = cut.mask; p.ok = cut.share > 0.004 && cut.share < 0.97;
        p.issue = !p.ok ? 'Couldn\'t find the object. Move the slider, or use a plainer background.' : cut.cropped ? 'The object touches the edge of this photo.' : '';
        p.box = null; p.sd = null; p.rgb = null;
        if (p.ok) {
          const inn = distanceTo(i => !p.mask[i], W, H), out = distanceTo(i => !!p.mask[i], W, H);
          p.sd = new Float32Array(n); for (let i = 0; i < n; i++) p.sd[i] = p.mask[i] ? Math.min(1e4, Math.sqrt(inn[i])) - 0.5 : 0.5 - Math.sqrt(out[i]);
          let x0 = W, y0 = H, x1 = 0, y1 = 0;
          for (let i = 0; i < n; i++) if (p.mask[i]) { const x = i % W, y = (i / W) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          p.box = { x0, y0, x1: x1 + 1, y1: y1 + 1 };
          // Colours a little way in from the outline, spread outwards, so no background gets on the object.
          const rgb = p.rgb = new Uint8Array(n * 3), seen = new Uint8Array(n), list = [];
          for (let i = 0; i < n; i++) if (p.sd[i] > 2.5) { seen[i] = 1; list.push(i); rgb[i * 3] = px[i * 4]; rgb[i * 3 + 1] = px[i * 4 + 1]; rgb[i * 3 + 2] = px[i * 4 + 2]; }
          for (let k2 = 0; k2 < list.length; k2++) {
            const i = list[k2], x = i % W, y = (i / W) | 0;
            const go = (q) => { if (seen[q]) return; seen[q] = 1; list.push(q); for (let c2 = 0; c2 < 3; c2++) rgb[q * 3 + c2] = rgb[i * 3 + c2]; };
            if (x) go(i - 1); if (x < W - 1) go(i + 1); if (y) go(i - W); if (y < H - 1) go(i + W);
          }
        }
        for (let i = 0; i < n; i++) if (!p.mask[i]) { px[i * 4] = px[i * 4] * 0.16 + 14; px[i * 4 + 1] = px[i * 4 + 1] * 0.14 + 11; px[i * 4 + 2] = px[i * 4 + 2] * 0.14 + 9; px[i * 4 + 3] = 255; }
        g.setTransform(1, 0, 0, 1, 0, 0); g.putImageData(data, 0, 0); p.thumb = c;
        photoMatch = null;
      }

      // Where each photo looks from. The object stands on z = 0, front facing -Y.
      function photoViews(height) {
        const use = photos.filter(p => p.ok), wide = (p) => p.box.x1 - p.box.x0, tall = (p) => p.box.y1 - p.box.y0, mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
        const base = (p) => ({ p, cx: (p.box.x0 + p.box.x1) / 2, off: 0 });
        const around = (p, deg) => { const a = deg * Math.PI / 180; return { ...base(p), ux: Math.cos(a), uy: Math.sin(a), dir: new THREE.Vector3(Math.sin(a), -Math.cos(a), 0), cy: p.box.y1, sy: tall(p) / height, sx: tall(p) / height, free: true }; };
        const views = [];
        let hx, hy;
        if (photoWay === 'sides') {
          const of = (...k) => use.filter(p => k.includes(p.side)), fb = of('0', '180'), lr = of('90', '270'), tb = of('top', 'bottom');
          const ratio = (l) => mean(l.map(p => wide(p) / tall(p)));
          let w = fb.length ? ratio(fb) * height : 0, d = lr.length ? ratio(lr) * height : 0;
          if (!w && !d) throw new Error('Add a photo of the front or a side as well.');
          if (!w) w = tb.length ? ratio(tb) * d : d; if (!d) d = tb.length ? w / ratio(tb) : w;
          hx = w / 2; hy = d / 2;
          use.forEach(p => {
            if (p.side === 'top' || p.side === 'bottom') {
              const s = p.side === 'top' ? 1 : -1;
              views.push({ ...base(p), ux: 1, uy: 0, flat: s, dir: new THREE.Vector3(0, 0, s), cy: (p.box.y0 + p.box.y1) / 2, sx: wide(p) / w, sy: tall(p) / d });
            } else {
              const v = around(p, +p.side), a = +p.side % 180;
              if (a === 0) { v.sx = wide(p) / w; v.free = false; } else if (a === 90) { v.sx = wide(p) / d; v.free = false; }
              views.push(v);
            }
          });
        } else {
          const turn = +document.getElementById('ph-turn').value, all = photos.length, highs = use.map(tall), high = mean(highs);
          // Same size in every photo means the camera stayed put, so the middle of
          // the turn is the average of where the object sits.
          const still = use.every(p => Math.abs(tall(p) / high - 1) < 0.03 && p.W === use[0].W);
          const axis = mean(use.map(p => (p.box.x0 + p.box.x1) / 2));
          photos.forEach((p, i) => { if (!p.ok) return; const v = around(p, turn * i * 360 / all); if (still) { v.sx = high / height; v.off = (axis - v.cx) / v.sx; } views.push(v); });
        }
        settleViews(views, height);
        if (photoWay !== 'sides') { hx = 0; views.forEach(v => { hx = Math.max(hx, wide(v.p) / 2 / v.sx + Math.abs(v.off)); }); hy = hx; }
        views.forEach(v => { v.px = v.cx + v.off * v.sx; v.py = v.flat ? v.cy : v.cy - height / 2 * v.sy; v.near = 0; });
        const set = { views, hx, hy, height };
        // Six square-on photos can't show whether a face is flat or bulging, so they
        // are taken as if from far away, which keeps flat faces flat.
        return photoWay === 'round' ? allowForDistance(set) : set;
      }
      // Where a point lands in a photo. near is 1 / the camera's distance: things
      // closer to the camera look bigger. Zero means so far away it makes no odds.
      const across = (v, x, y, k) => v.px + (x * v.ux + y * v.uy) * k * v.sx;
      const down = (v, y, z, k) => v.py - (v.flat ? v.flat * y : z) * k * v.sy;       // z from the middle of the object
      const swell = (v, x, y, z) => 1 / (1 - (x * v.dir.x + y * v.dir.y + z * v.dir.z) * v.near);

      // Photos taken close up are distorted. Try some camera distances and keep the
      // one where the outlines agree best.
      function allowForDistance(set) {
        const size = Math.hypot(set.hx * 2, set.hy * 2, set.height), start = set.views, px = start.map(v => v.p.box.y1 - v.p.box.y0);
        const avg = px.reduce((s, v) => s + v, 0) / px.length, sameLens = start.every(v => v.p.W === start[0].p.W);
        const score = (s) => { const m = matchOf(s, carve(s, 44)); return m.reduce((t, q) => t + (1 - q.share), 0) / m.length; };
        let best = set, low = score(set);
        for (const far of [6, 4, 3, 2.2, 1.7]) {
          // a photo where the object looks smaller was taken from further back
          let views = start.map((v, i) => ({ ...v, near: 1 / (size * far) * (sameLens ? Math.max(0.6, Math.min(1.6, px[i] / avg)) : 1) }));
          for (let t = 0; t < 4; t++) {
            const g = carve({ ...set, views }, 36), ext = views.map(() => [Infinity, -Infinity, Infinity, -Infinity]);
            for (let k = 0, q = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, q++) {
              if (g.F[q] <= -g.cell / 2 || g.F[q] > g.cell) continue;       // the skin is enough
              const x = g.ox + i * g.cell, y = g.oy + j * g.cell, z = g.oz + k * g.cell - set.height / 2, l = Math.hypot(x, y, z) || 1, m = 1 + g.F[q] / l;
              views.forEach((v, n) => {
                const s = swell(v, x, y, z) * m, a = (x * v.ux + y * v.uy) * s, b = -z * s, e = ext[n];
                if (a < e[0]) e[0] = a; if (a > e[1]) e[1] = a; if (b < e[2]) e[2] = b; if (b > e[3]) e[3] = b;
              });
            }
            if (ext.some(e => !(e[1] > e[0] && e[3] > e[2]))) { views = null; break; }
            views = views.map((v, n) => {        // rescale so the solid fills the same frame as the object in the photo
              const e = ext[n], w = e[1] - e[0], h = e[3] - e[2], B = v.p.box, s = (w * (B.x1 - B.x0) + h * (B.y1 - B.y0)) / (w * w + h * h);
              return { ...v, sx: s, sy: s, px: (B.x0 + B.x1) / 2 - (e[0] + e[1]) / 2 * s, py: (B.y0 + B.y1) / 2 - (e[2] + e[3]) / 2 * s };
            });
          }
          if (!views) continue;
          const next = { ...set, views, far }, s = score(next);
          if (s < low - 0.002) { low = s; best = next; }
        }
        return best;
      }

      // Slide photos sideways until the outlines agree: a good fit leaves none of
      // an outline without some solid behind it.
      function settleViews(views, height) {
        const side = views.filter(v => !v.flat), free = side.filter(v => v.free);
        if (side.length < 3 || !free.length) return;
        const S = 16, R = 64, reach = Math.max(...side.map(v => (v.p.box.x1 - v.p.box.x0) / 2 / v.sx + Math.abs(v.off))) * 1.1, cell = 2 * reach / R, B = Math.ceil(reach * 1.5 / cell) * 2;
        const inside = (v, u, z) => { const x = Math.floor(v.cx + (u + v.off) * v.sx), y = Math.floor(v.cy - z * v.sy); return x >= 0 && y >= 0 && x < v.p.W && y < v.p.H && v.p.mask[y * v.p.W + x] === 1; };
        const bins = side.map(() => new Uint8Array(B)), at = new Int32Array(side.length), on = side.map(() => new Uint8Array(B));
        const bad = () => {
          let miss = 0, all = 0;
          for (let s = 0; s < S; s++) {
            const z = (s + 0.5) / S * height;
            side.forEach((v, k) => { bins[k].fill(0); for (let b = 0; b < B; b++) on[k][b] = inside(v, (b - B / 2 + 0.5) * cell * 1.5, z) ? 1 : 0; });
            for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
              const x = -reach + (i + 0.5) * cell, y = -reach + (j + 0.5) * cell; let k = 0;
              for (; k < side.length; k++) { const v = side[k], b = at[k] = Math.floor((x * v.ux + y * v.uy) / (cell * 1.5) + B / 2); if (b < 0 || b >= B || !on[k][b]) break; }
              if (k === side.length) for (k = 0; k < side.length; k++) bins[k][at[k]] = 1;
            }
            for (let k = 0; k < side.length; k++) for (let b = 0; b < B; b++) if (on[k][b]) { all++; if (!bins[k][b]) miss++; }
          }
          return all ? miss / all : 1;
        };
        let best = bad();
        for (const step of [0.12, 0.06, 0.03, 0.015]) for (let again = 0; again < 3; again++) {
          let moved = false;
          for (const v of free) for (const s of [step * reach, -step * reach]) {
            const was = v.off; v.off = was + s; const now = bad();
            if (now < best - 0.0004) { best = now; moved = true; } else v.off = was;
          }
          if (!moved) break;
        }
      }

      function carve(set, detail, room = 0) {
        const { views, hx, hy, height } = set, cell = Math.max(hx * 2, hy * 2, height) / detail, pad = 2 + room;
        const nx = Math.ceil(hx * 2 / cell) + pad * 2 + 1, ny = Math.ceil(hy * 2 / cell) + pad * 2 + 1, nz = Math.ceil(height / cell) + pad * 2 + 1;
        const ox = -(nx - 1) / 2 * cell, oy = -(ny - 1) / 2 * cell, oz = -pad * cell - 0.37 * cell, F = new Float32Array(nx * ny * nz);
        for (let k = 0, q = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++, q++) {
          const z = oz + k * cell; F[q] = Math.min(z, height - z, hx - Math.abs(ox + i * cell), hy - Math.abs(oy + j * cell));
        }
        const far = (8 + room * 2) * cell;                    // no need to be exact well outside
        const look = (p, u, v) => {              // distance to the outline in pixels, blended between pixels
          u -= 0.5; v -= 0.5;
          const cu = Math.max(0, Math.min(p.W - 1.001, u)), cv = Math.max(0, Math.min(p.H - 1.001, v)), i = cu | 0, j = cv | 0, a = cu - i, b = cv - j, q = j * p.W + i, d = p.sd;
          const s = (d[q] * (1 - a) + d[q + 1] * a) * (1 - b) + (d[q + p.W] * (1 - a) + d[q + p.W + 1] * a) * b, out = Math.hypot(u - cu, v - cv);
          return out > 0.01 ? Math.min(s, 0) - out : s;
        };
        views.forEach(v => {
          const s = 2 / (v.sx + v.sy);
          for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) {
            const y = oy + j * cell, z = oz + k * cell - height / 2; let q = (k * ny + j) * nx;
            for (let i = 0; i < nx; i++, q++) { if (F[q] < -far) continue; const x = ox + i * cell, m = swell(v, x, y, z), d = look(v.p, across(v, x, y, m), down(v, y, z, m)) * s / m; if (d < F[q]) F[q] = d; }
          }
        });
        return { F, nx, ny, nz, ox, oy, oz, cell };
      }

      // How much of each outline the finished solid accounts for, 0 to 1.
      function matchOf(set, g) {
        return set.views.map(v => {
          const size = g.cell * 1.6 * (1 + v.near * Math.hypot(set.hx, set.hy, set.height / 2)), W = Math.ceil(v.p.W / v.sx / size) + 2, H = Math.ceil(v.p.H / v.sy / size) + 2, hit = new Uint8Array(W * H);
          for (let k = 0, q = 0; k < g.nz; k++) for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++, q++) {
            if (g.F[q] <= -g.cell * 0.5) continue;
            const x = g.ox + i * g.cell, y = g.oy + j * g.cell, z = g.oz + k * g.cell - set.height / 2, m = swell(v, x, y, z);
            const a = Math.floor(across(v, x, y, m) / v.sx / size), b = Math.floor(down(v, y, z, m) / v.sy / size);
            if (a >= 0 && b >= 0 && a < W && b < H) hit[b * W + a] = 1;
          }
          let all = 0, got = 0;
          for (let b = 0; b < H; b++) for (let a = 0; a < W; a++) {
            const x = Math.floor((a + 0.5) * size * v.sx), y = Math.floor((b + 0.5) * size * v.sy);
            if (x < v.p.W && y < v.p.H && v.p.mask[y * v.p.W + x]) { all++; got += hit[b * W + a]; }
          }
          return { p: v.p, share: all ? got / all : 0 };
        });
      }

      // Round off the edges where outlines meet. Averaging the distances leaves flat
      // and gently curved areas where they are, and only eases the corners.
      function softenField(g, reach) {
        const r = Math.round(reach); if (r < 1) return;
        const { nx, ny, nz } = g, n = Math.max(nx, ny, nz), line = new Float32Array(n);
        const run = (from, step, len) => {
          let sum = 0; const at = (i) => line[i < 0 ? 0 : i >= len ? len - 1 : i];
          for (let i = 0; i < len; i++) line[i] = g.F[from + i * step];
          for (let i = -r; i <= r; i++) sum += at(i);
          for (let i = 0; i < len; i++) { g.F[from + i * step] = sum / (2 * r + 1); sum += at(i + r + 1) - at(i - r); }
        };
        for (let t = 0; t < 2; t++) {
          for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) run((k * ny + j) * nx, 1, nx);
          for (let k = 0; k < nz; k++) for (let i = 0; i < nx; i++) run(k * ny * nx + i, nx, ny);
          for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) run(j * nx + i, nx * ny, nz);
        }
      }

      // The surface where the field crosses zero. Each cube is split into six
      // tetrahedra, which can't leave holes however awkward the shape.
      function skinField(g) {
        const { F, nx, ny, nz, ox, oy, oz, cell } = g, V = [], T = [], made = new Map(), tiny = cell * 1e-3;
        for (let i = 0; i < F.length; i++) if (Math.abs(F[i]) < tiny) F[i] = F[i] < 0 ? -tiny : tiny;
        const step = [0, 1, nx, nx + 1, nx * ny, nx * ny + 1, nx * ny + nx, nx * ny + nx + 1];
        const tets = [[0, 1, 3, 7], [0, 3, 2, 7], [0, 2, 6, 7], [0, 6, 4, 7], [0, 4, 5, 7], [0, 5, 1, 7]];
        const point = (q, a, b) => {
          if (a > b) { const t = a; a = b; b = t; }
          const lo = q + step[a], key = lo * 8 + (b - a); let id = made.get(key);
          if (id !== undefined) return id;
          const hi = q + step[b], t = F[lo] / (F[lo] - F[hi]), d = b - a, x = lo % nx, y = ((lo / nx) | 0) % ny, z = (lo / (nx * ny)) | 0;
          id = V.length / 3; made.set(key, id);
          V.push(ox + (x + (d & 1 ? t : 0)) * cell, oy + (y + (d & 2 ? t : 0)) * cell, oz + (z + (d & 4 ? t : 0)) * cell);
          return id;
        };
        for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
          const q = (k * ny + j) * nx + i; let c = 0; for (let m = 0; m < 8; m++) if (F[q + step[m]] > 0) c++;
          if (!c || c === 8) continue;
          for (const t of tets) {
            const inn = [], out = []; t.forEach((m, at) => (F[q + step[m]] > 0 ? inn : out).push(at));
            if (!inn.length || !out.length) continue;
            const P = (a, b) => point(q, t[a], t[b]);
            // whether the corners, in this order, are an even shuffle of the tetrahedron
            const order = [...inn, ...out]; let odd = false; for (let a = 0; a < 4; a++) for (let b = a + 1; b < 4; b++) if (order[a] > order[b]) odd = !odd;
            const tri = (a, b, d) => { if (odd) T.push(a, d, b); else T.push(a, b, d); };
            const [a, b, d, e] = order;
            if (inn.length === 1) tri(P(a, b), P(a, d), P(a, e));
            else if (inn.length === 3) tri(P(a, e), P(b, e), P(d, e));
            else { const p = P(a, d), r = P(a, e), s = P(b, e), u = P(b, d); tri(p, r, s); tri(p, s, u); }
          }
        }
        // Turn it the right way out if need be, and lose loose specks.
        let vol = 0; for (let i = 0; i < T.length; i += 3) { const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3; vol += V[a] * (V[b + 1] * V[c + 2] - V[b + 2] * V[c + 1]) + V[a + 1] * (V[b + 2] * V[c] - V[b] * V[c + 2]) + V[a + 2] * (V[b] * V[c + 1] - V[b + 1] * V[c]); }
        if (vol < 0) for (let i = 0; i < T.length; i += 3) { const t = T[i + 1]; T[i + 1] = T[i + 2]; T[i + 2] = t; }
        const uf = joiner(V.length / 3), count = new Map(); for (let i = 0; i < T.length; i += 3) { uf.join(T[i], T[i + 1]); uf.join(T[i], T[i + 2]); }
        for (let i = 0; i < T.length; i += 3) { const r = uf.find(T[i]); count.set(r, (count.get(r) || 0) + 1); }
        const most = Math.max(0, ...count.values()), keep = [];
        for (let i = 0; i < T.length; i += 3) if (count.get(uf.find(T[i])) > most * 0.02) keep.push(T[i], T[i + 1], T[i + 2]);
        return { V: new Float32Array(V), T: keep };
      }

      // Take off the fine ripple left by the pixels without shrinking the shape.
      function relax(V, T, times) {
        const n = V.length / 3;
        for (let r = 0; r < times * 2; r++) {
          const sum = new Float32Array(V.length), num = new Uint16Array(n), k = r % 2 ? -0.53 : 0.5;
          for (let i = 0; i < T.length; i += 3) for (let e = 0; e < 3; e++) {
            const a = T[i + e], b = T[i + (e + 1) % 3]; num[a]++; for (let c = 0; c < 3; c++) sum[a * 3 + c] += V[b * 3 + c];
          }
          for (let i = 0; i < n; i++) if (num[i]) for (let c = 0; c < 3; c++) V[i * 3 + c] += k * (sum[i * 3 + c] / num[i] - V[i * 3 + c]);
        }
      }

      function colourFrom(set, g, V, T) {
        const n = V.length / 3, N = new Float32Array(V.length), out = new Float32Array(V.length);
        for (let i = 0; i < T.length; i += 3) {
          const a = T[i] * 3, b = T[i + 1] * 3, c = T[i + 2] * 3, ux = V[b] - V[a], uy = V[b + 1] - V[a + 1], uz = V[b + 2] - V[a + 2], wx = V[c] - V[a], wy = V[c + 1] - V[a + 1], wz = V[c + 2] - V[a + 2];
          const x = uy * wz - uz * wy, y = uz * wx - ux * wz, z = ux * wy - uy * wx; for (const p of [a, b, c]) { N[p] += x; N[p + 1] += y; N[p + 2] += z; }
        }
        const solidAt = (x, y, z) => { const i = Math.round((x - g.ox) / g.cell), j = Math.round((y - g.oy) / g.cell), k = Math.round((z - g.oz) / g.cell);
          return i < 0 || j < 0 || k < 0 || i >= g.nx || j >= g.ny || k >= g.nz ? null : g.F[(k * g.ny + j) * g.nx + i] > g.cell * 0.3; };
        for (let q = 0; q < n; q++) {
          const x = V[q * 3], y = V[q * 3 + 1], z = V[q * 3 + 2], l = Math.hypot(N[q * 3], N[q * 3 + 1], N[q * 3 + 2]) || 1, a = N[q * 3] / l, b = N[q * 3 + 1] / l, c = N[q * 3 + 2] / l;
          let w = 0, best = -2; const rgb = [0, 0, 0], spare = [0.7, 0.7, 0.7];
          for (const v of set.views) {
            const f = a * v.dir.x + b * v.dir.y + c * v.dir.z; if (f <= 0.05 && f <= best) continue;
            const p = v.p, zm = z - set.height / 2, m2 = swell(v, x, y, zm), px = Math.max(0, Math.min(p.W - 1, Math.floor(across(v, x, y, m2)))), py = Math.max(0, Math.min(p.H - 1, Math.floor(down(v, y, zm, m2)))), o = (py * p.W + px) * 3;
            if (f > best) { best = f; for (let k = 0; k < 3; k++) spare[k] = p.rgb[o + k] / 255; }
            if (f <= 0.05) continue;
            let hidden = false;                  // is another part of the object in the way?
            for (let s = 2.5; s < 400; s++) { const h = solidAt(x + (a + v.dir.x * s) * g.cell, y + (b + v.dir.y * s) * g.cell, z + (c + v.dir.z * s) * g.cell); if (h === null) break; if (h) { hidden = true; break; } }
            if (hidden) continue;
            const m = f * f * f * f; w += m; for (let k = 0; k < 3; k++) rgb[k] += m * p.rgb[o + k] / 255;
          }
          for (let k = 0; k < 3; k++) out[q * 3 + k] = w > 1e-4 ? rgb[k] / w : spare[k];
        }
        return out;
      }

      // Lining the photos up is the slow part, so it's done once and kept until a
      // photo, its order or the way round changes. Always worked out at 50 mm tall;
      // the finished shape is scaled to the height asked for.
      function settledPhotos() {
        const key = [photoWay, photoWay === 'round' && document.getElementById('ph-turn').value, ...photos.map(p => p.stamp + (photoWay === 'sides' ? p.side : ''))].join();
        if (!settled || settled.key !== key) settled = { key, set: photoViews(50) };
        return settled.set;
      }
      function buildFromPhotos(detail, colour) {
        const ready = photos.filter(p => p.ok);
        if (ready.length < 3) throw new Error(photos.length > 2 ? 'The object couldn\'t be found in enough of the photos. Use a plainer background, or move the cut-out sliders.' : 'Add at least 3 photos. 6 or more gives a much better shape.');
        const height = +document.getElementById('ph-height').value;
        if (!(height >= 1 && height <= 1000)) throw new Error('The height must be between 1 and 1000 mm.');
        const set = settledPhotos(), reach = +document.getElementById('ph-smooth').value / 100 * detail, g = carve(set, detail, Math.round(reach) * 2);
        photoMatch = matchOf(set, g);
        softenField(g, reach);
        const { V, T } = skinField(g);
        if (T.length < 90) throw new Error('These photos don\'t fit together. Check which side each one shows, and the cut-outs.');
        relax(V, T, 3);
        let z0 = Infinity, z1 = -Infinity; for (let i = 2; i < V.length; i += 3) { if (V[i] < z0) z0 = V[i]; if (V[i] > z1) z1 = V[i]; }
        const C = colour ? colourFrom(set, g, V, T) : null, pos = new Float32Array(T.length * 3), col = C && new Float32Array(T.length * 3);
        T.forEach((v, i) => { for (let k = 0; k < 3; k++) { pos[i * 3 + k] = V[v * 3 + k]; if (C) col[i * 3 + k] = C[v * 3 + k]; } });
        let geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (C) geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
        else geo = CSGEngine.simplify(geo, g.cell * 0.04);   // flat areas don't need thousands of triangles
        geo.scale(height / (z1 - z0), height / (z1 - z0), height / (z1 - z0));       // exactly the height asked for
        geo.computeVertexNormals();
        return geo;
      }

      // ── The panel ───────────────────────────────────────────────────────────
      const photoColour = () => document.getElementById('ph-colour').checked;
      function photosChanged() {
        photoMatch = null; renderPhotos();
        if (photos.filter(p => p.ok).length < 3 || photoReading) { if (window.MS_PREVIEW_REFRESH) MS_PREVIEW_REFRESH(); return; }
        document.getElementById('ph-note').textContent = 'Working out the shape…';
        clearTimeout(photoWait); photoWait = setTimeout(() => { if (window.MS_PREVIEW_REFRESH) MS_PREVIEW_REFRESH(); }, 60);
      }
      let photoWait = 0;
      const breathe = () => new Promise(r => setTimeout(r, 0));

      async function addPhotos(files) {
        const list = Array.from(files).filter(f => f.type.startsWith('image/') || /\.(png|jpe?g|webp|bmp|gif|heic)$/i.test(f.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
        const failed = [];
        photoReading += list.length; renderPhotos();
        for (const f of list) {
          if (photos.length >= 36) { photoReading--; continue; }
          const url = URL.createObjectURL(f), img = new Image();
          try {
            await new Promise((ok, no) => { img.onload = ok; img.onerror = no; img.src = url; });
            const p = { name: f.name, img, turn: 0, level: 1, side: nextSide(f.name) };
            readPhoto(p); photos.push(p);
          } catch (e) { failed.push(f.name); }
          URL.revokeObjectURL(url);
          photoReading--; renderPhotos(); await breathe();
        }
        photosChanged();
        if (failed.length) banner('⚠️ Couldn\'t read ' + failed.join(', ') + '. Save as JPG or PNG and try again.');
        else if (photos.length >= 36) banner('That\'s the most photos it can use (36).');
      }
      // Go by the file name if it says, otherwise the next side without a photo.
      function nextSide(name) {
        const used = new Set(photos.map(p => p.side)), said = [['front', '0'], ['back', '180'], ['rear', '180'], ['left', '270'], ['right', '90'], ['top', 'top'], ['bottom', 'bottom'], ['under', 'bottom']].filter(([w]) => name.toLowerCase().includes(w));
        if (said.length === 1) return said[0][1];
        return (PHOTO_SIDES.find(([v]) => !used.has(v)) || PHOTO_SIDES[0])[0];
      }

      function renderPhotos() {
        const box = document.getElementById('ph-list'), round = photoWay === 'round';
        document.getElementById('ph-turn-row').style.display = round ? '' : 'none';
        document.getElementById('ph-help').textContent = round
          ? 'Take 8 to 12 photos at even steps in one full circle, starting at the front, and add them in order. If you turned the object instead, turning it clockwise (seen from above) counts as moving to the right.'
          : 'Take the front, back, both sides, top and underneath, square on. Then check each photo below says the right side.';
        box.textContent = '';
        photos.forEach((p, i) => {
          const row = document.createElement('div'); row.className = 'ph-row';
          const pic = document.createElement('div'); pic.className = 'ph-pic'; pic.appendChild(p.thumb); pic.title = p.name;
          const main = document.createElement('div'); main.className = 'ph-main';
          const press = (text, title, fn, off) => { const b = document.createElement('button'); b.className = 'mini-btn'; b.textContent = text; b.title = title; b.setAttribute('aria-label', title); b.disabled = !!off; b.onclick = fn; return b; };
          const line = document.createElement('div'); line.className = 'ph-line';
          if (round) {
            const at = document.createElement('span'); at.textContent = (i + 1) + '. ' + (i ? Math.round(i * 360 / photos.length) + '°' : 'Front');
            const swap = (d) => () => { [photos[i], photos[i + d]] = [photos[i + d], photos[i]]; photosChanged(); };
            line.append(at, press('↑', 'Move earlier', swap(-1), !i), press('↓', 'Move later', swap(1), i === photos.length - 1));
          } else {
            const pick = document.createElement('select'); PHOTO_SIDES.forEach(([v, t]) => pick.add(new Option(t, v))); pick.value = p.side; pick.setAttribute('aria-label', 'Which side this photo shows');
            pick.onchange = () => { p.side = pick.value; photosChanged(); }; line.appendChild(pick);
          }
          line.append(press('⟳', 'Turn this photo', () => { p.turn = (p.turn + 1) % 4; readPhoto(p); photosChanged(); }), press('✕', 'Remove this photo', () => { photos.splice(i, 1); photosChanged(); }));
          const cut = document.createElement('label'); cut.className = 'ph-cut'; cut.append('Cut-out');
          const bar = document.createElement('input'); Object.assign(bar, { type: 'range', min: -1.5, max: 1.5, step: 0.1, value: Math.log(p.level) }); bar.title = 'Left removes more background, right keeps more of the object';
          bar.onchange = () => { p.level = Math.exp(+bar.value); readPhoto(p); photosChanged(); }; cut.appendChild(bar);
          main.append(line, cut);
          const m = photoMatch && photoMatch.find(q => q.p === p), issue = p.issue || (m && m.share < 0.88 ? 'Doesn\'t fit the others. Check ' + (round ? 'the order' : 'which side it shows') + ' and the cut-out.' : '');
          if (issue) { const s = document.createElement('div'); s.className = 'ph-issue'; s.textContent = issue; main.appendChild(s); }
          row.append(pic, main); box.appendChild(row);
        });
        const n = photos.length, note = document.getElementById('ph-note');
        note.textContent = photoReading ? 'Reading photos, ' + photoReading + ' to go…' : !n ? '' : n < 3 ? 'Add ' + (3 - n) + ' more to see a shape. 6 or more is best.' : n < 6 ? n + ' photos. 6 or more gives a better shape.' : n + ' photos.';
      }

      function wirePhotos() {
        const $p = (id) => document.getElementById(id), drop = $p('ph-drop'), input = $p('ph-input');
        drop.onclick = () => input.click();
        drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
        input.onchange = () => { addPhotos(Array.from(input.files)); input.value = ''; };
        ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('dragover'); }));
        ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('dragover'); }));
        drop.addEventListener('drop', e => addPhotos(e.dataTransfer.files));
        document.querySelectorAll('#ph-way .toggle-btn').forEach(b => { b.onclick = () => { photoWay = b.dataset.way; document.querySelectorAll('#ph-way .toggle-btn').forEach(x => x.classList.toggle('active', x === b)); photosChanged(); }; });
        $p('ph-turn').onchange = photosChanged;
        $p('ph-gaps').onchange = () => { photos.forEach(readPhoto); photosChanged(); };
        // The preview also says which photos don't fit.
        window.MS_PREVIEW.photos = () => {
          if (photoReading || photos.filter(p => p.ok).length < 3) return null;
          const note = $p('ph-note');
          try { const g = buildFromPhotos(56, photoColour()); renderPhotos(); return g; }
          catch (e) { renderPhotos(); note.textContent = e.message; return null; }
        };
        $p('bld-photo3d-run').onclick = () => {
          if (photoReading) return banner('Still reading the photos. Try again in a moment.');
          banner('Making the 3D object…');
          setTimeout(() => {
            try {
              const colour = photoColour(), geo = buildFromPhotos(+$p('ph-detail').value, colour);
              const mesh = new THREE.Mesh(geo, new THREE.MeshStandardMaterial(colour ? { color: 0xffffff, vertexColors: true, roughness: 0.75 } : { color: 0xb0b8c8, roughness: 0.45 }));
              recenterMeshTransform(mesh);
              placeNewSolid(mesh, 'Object from photos');
              const poor = photos.filter(p => p.issue || photoMatch.some(m => m.p === p && m.share < 0.88)).length;
              banner(poor ? `Made from ${photos.length} photos, but ${poor} of them may be wrong. Open Photos to 3D to check them.` : `Made a 3D object from ${photos.length} photos.`);
            } catch (e) { console.warn('Photos to 3D:', e); banner('⚠️ ' + e.message); }
          }, 40);
        };
        renderPhotos();
      }

      // ═══════════════════════════════════════════════════════════════════════════
      //   EXPORT  (STL binary · OBJ · 3MF)
      // ═══════════════════════════════════════════════════════════════════════════
      // ── Print check ─────────────────────────────────────────────────────────
      // Runs the checks that decide whether a model will actually print, before you
      // commit to hours on the machine. Everything here is measured from the mesh
      // itself rather than guessed at.
      function runPrintCheck(opts) {
        const o = Object.assign({ nozzle: 0.4, minWall: 0.8, overhang: 45, bed: [256, 256, 256] }, opts || {});
        const meshes = gatherExportMeshes();
        if (!meshes.length) return { empty: true };

        let tris = 0, degenerate = 0, flipped = 0;
        let overhangArea = 0, totalArea = 0;
        const bbox = new THREE.Box3();
        const up = new THREE.Vector3(0, 0, 1);   // engine is Z-up

        meshes.forEach(mesh => {
          mesh.updateMatrixWorld(true);
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
          const pos = g.attributes.position;
          const m = mesh.matrixWorld;
          const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
          for (let i = 0; i < pos.count; i += 3) {
            a.fromBufferAttribute(pos, i).applyMatrix4(m);
            b.fromBufferAttribute(pos, i+1).applyMatrix4(m);
            c.fromBufferAttribute(pos, i+2).applyMatrix4(m);
            bbox.expandByPoint(a); bbox.expandByPoint(b); bbox.expandByPoint(c);
            tris++;

            const e1 = b.clone().sub(a), e2 = c.clone().sub(a);
            const n = e1.clone().cross(e2);
            const area = n.length() * 0.5;
            if (area < 1e-9) { degenerate++; continue; }
            totalArea += area;
            n.normalize();

            // Overhang: how far the face tips away from vertical. A downward-facing
            // face steeper than the threshold needs support.
            const tilt = Math.acos(Math.max(-1, Math.min(1, n.dot(up)))) * 180 / Math.PI;
            if (tilt > 90 + (90 - o.overhang)) overhangArea += area;

          }
        });

        // Measure ACTUAL wall thickness by ray casting.
        //
        // The obvious shortcut — flagging small triangles — is wrong: triangle size
        // is a function of tessellation, not thickness, so a finely meshed sphere
        // looks "thin" while being solid throughout. Instead we fire a ray from a
        // sample of surface points back into the solid along the inward normal and
        // measure how far it travels before leaving. That distance IS the wall.
        let thinSpots = 0, thinnest = Infinity, probes = 0;
        const maxSpan = bbox.getSize(new THREE.Vector3()).length() || 100;
        try {
          const ray = new THREE.Raycaster();
          ray.firstHitOnly = false;
          const sampleTargets = meshes.slice(0, 12);
          const step = Math.max(1, Math.floor(tris / 400));   // cap the work
          let t = 0;
          for (const mesh of sampleTargets) {
            const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
            const pos = g.attributes.position;
            const m = mesh.matrixWorld;
            const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
            for (let i = 0; i < pos.count; i += 3, t++) {
              if (t % step) continue;
              a.fromBufferAttribute(pos, i).applyMatrix4(m);
              b.fromBufferAttribute(pos, i+1).applyMatrix4(m);
              c.fromBufferAttribute(pos, i+2).applyMatrix4(m);
              const n = b.clone().sub(a).cross(c.clone().sub(a));
              if (n.lengthSq() < 1e-12) continue;
              n.normalize().multiplyScalar(-1);                 // point inward
              const centre = a.clone().add(b).add(c).multiplyScalar(1/3);
              ray.set(centre.clone().addScaledVector(n, 1e-3), n);
              // Range must comfortably exceed the wall being looked for. Capping it
              // at a small multiple of the minimum meant a thick part's far side sat
              // beyond the ray and nothing was ever measured — the check silently
              // reported "not measured" on perfectly good models.
              ray.far = Math.max(o.minWall * 20, maxSpan);
              // Raycasting skips back faces by default, and a ray travelling INTO a
              // solid only ever exits through one — so every probe missed and no
              // thickness was measured at all. Flip the material to double-sided for
              // the duration of the probe and restore it afterwards.
              const prevSide = mesh.material && mesh.material.side;
              if (mesh.material) mesh.material.side = THREE.DoubleSide;
              const hits = ray.intersectObject(mesh, false);
              if (mesh.material && prevSide !== undefined) mesh.material.side = prevSide;
              if (hits.length) {
                probes++;
                const d = hits[0].distance;
                if (d < thinnest) thinnest = d;
                if (d < o.minWall) thinSpots++;
              }
            }
          }
        } catch (e) { probes = 0; }

        // The same check that marks faults in the view, so the two always agree.
        const checks = meshes.map(m => checkNow(m.geometry)), faulty = checks.filter(c => !c.ok);
        const open = checks.reduce((s, c) => s + (c.open || 0), 0), nonManifold = checks.reduce((s, c) => s + (c.extra || 0), 0);
        const unchecked = checks.filter(c => c.skipped).length, flat = checks.filter(c => c.flat).length;

        const size = new THREE.Vector3();
        bbox.getSize(size);
        const fitsBed = size.x <= o.bed[0] && size.y <= o.bed[1] && size.z <= o.bed[2];

        return {
          meshes: meshes.length, tris,
          open, nonManifold, degenerate,
          watertight: !faulty.length, faults: faulty.length ? faultWords(faulty) : '', unchecked, flat,
          thinSpots, thinnest: (thinnest === Infinity ? null : thinnest), probes,
          overhangPct: totalArea > 0 ? (overhangArea / totalArea) * 100 : 0,
          size: { x: size.x, y: size.y, z: size.z },
          fitsBed, bed: o.bed,
          minZ: bbox.min.z,
          nozzle: o.nozzle, minWall: o.minWall, overhang: o.overhang
        };
      }

      // Render the result as a readable report rather than a wall of numbers.
      function renderPrintCheck(r) {
        const box = document.getElementById('pc-results');
        if (!box) return;
        if (!r || r.empty) {
          box.innerHTML = '<div class="pc-row pc-warn"><span>Nothing to check — the scene is empty.</span></div>';
          return;
        }
        const rows = [];
        const row = (state, label, detail) =>
          rows.push('<div class="pc-row pc-' + state + '"><span class="pc-dot"></span><div><b>' +
                    label + '</b>' + (detail ? '<br><span class="pc-detail">' + detail + '</span>' : '') + '</div></div>');

        if (!r.watertight) row('bad', 'The model has a fault', r.faults.charAt(0).toUpperCase() + r.faults.slice(1) +
          '. Slicers may guess wrongly here. Press Fix model to put it right.');
        else if (r.unchecked) row('warn', 'Too detailed to check for faults', 'One or more parts have over 1.5 million triangles.');
        else if (r.flat) row('warn', 'Flat part', 'A flat picture has no thickness, so it won\'t print as it is.');
        else row('ok', 'Solid', 'No holes or faults, so it\'s safe to slice.');

        if (r.degenerate) row('warn', r.degenerate + ' zero-area triangle' + (r.degenerate === 1 ? '' : 's'),
          'Harmless to print, but they can upset booleans. Exporting cleans them up.');

        if (!r.probes) row('warn', 'Wall thickness not measured',
          'Couldn\'t sample this model — check thin areas by eye.');
        else if (r.thinSpots) row('bad', 'Thin walls',
          'Measured down to ' + r.thinnest.toFixed(2) + ' mm, below your ' + r.minWall +
          ' mm minimum. Thin areas may not print, or will come out weak.');
        else row('ok', 'Wall thickness',
          'Thinnest measured section is ' + (r.thinnest != null ? r.thinnest.toFixed(2) + ' mm' : 'above the limit') +
          ' — clears the ' + r.minWall + ' mm minimum.');

        const op = r.overhangPct;
        if (op > 25) row('bad', 'Heavy overhangs', op.toFixed(0) + '% of the surface is steeper than ' +
          r.overhang + '°. Expect supports, or reorient the part.');
        else if (op > 8) row('warn', 'Some overhangs', op.toFixed(0) + '% steeper than ' + r.overhang +
          '° — supports likely in places.');
        else row('ok', 'Overhangs', op.toFixed(0) + '% steep faces — should print unsupported.');

        const s = r.size;
        const dims = s.x.toFixed(1) + ' × ' + s.y.toFixed(1) + ' × ' + s.z.toFixed(1) + ' mm';
        if (r.fitsBed) row('ok', 'Fits the bed', dims + ' within ' + r.bed.join(' × ') + ' mm.');
        else row('bad', 'Too big for the bed', dims + ' exceeds ' + r.bed.join(' × ') +
          ' mm. Scale it down or split it.');

        if (Math.abs(r.minZ) > 0.05) row('warn', 'Not sitting on the build plate',
          'Lowest point is ' + r.minZ.toFixed(2) + ' mm from zero. Most slicers drop it automatically.');

        const bad = rows.filter(x => x.indexOf('pc-bad') >= 0).length;
        const warn = rows.filter(x => x.indexOf('pc-warn') >= 0).length;
        const head = '<div class="pc-summary">' +
          (bad ? '<b style="color:var(--danger,#e06c6c);">' + bad + ' problem' + (bad === 1 ? '' : 's') + '</b>'
               : (warn ? '<b style="color:var(--accent);">Ready, with ' + warn + ' note' + (warn === 1 ? '' : 's') + '</b>'
                       : '<b style="color:#6cc07a;">Ready to print</b>')) +
          ' · ' + r.meshes + ' part' + (r.meshes === 1 ? '' : 's') + ', ' + r.tris.toLocaleString() + ' triangles</div>';
        box.innerHTML = head + rows.join('');
      }

      function gatherExportMeshes() {
        // Collect renderable meshes, descending into groups. Some objects (combined
        // parts, imported multi-mesh models, baked sketch groups) are THREE.Groups
        // with no geometry of their own — their child meshes must still be exported,
        // otherwise those parts silently vanish from the STL/OBJ.
        const out = [];
        const visit = (o) => {
          if (!o.visible || o.userData.isSketch) return;
          if (o.geometry && o.type === 'Mesh') out.push(o);
          if (o.children && o.children.length) o.children.forEach(visit);
        };
        objects.forEach(visit);
        return out;
      }

      function collectWorldTriangles() {
        const tris = [];
        gatherExportMeshes().forEach(mesh => {
          mesh.updateMatrixWorld(true);
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
          const pos = g.attributes.position;
          for (let i=0;i<pos.count;i+=3){
            const a=new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
            const b=new THREE.Vector3().fromBufferAttribute(pos,i+1).applyMatrix4(mesh.matrixWorld);
            const c=new THREE.Vector3().fromBufferAttribute(pos,i+2).applyMatrix4(mesh.matrixWorld);
            tris.push([a,b,c]);
          }
        });
        return tris;
      }

      // Save/share a generated file. Desktop browsers get a normal download. iOS
      // Safari ignores the <a download> attribute (the file silently never appears),
      // so when the Web Share API can handle files we hand the file to the native
      // share sheet instead — the user can then "Save to Files", AirDrop, etc. A
      // final fallback opens the blob in a new tab so it's never simply lost.
      async function downloadBlob(blob, filename) {
        const file = (typeof File !== 'undefined')
          ? new File([blob], filename, { type: blob.type || 'application/octet-stream' })
          : null;

        // Prefer native share on devices that support sharing files (iOS/iPadOS,
        // Android). This is what makes exports actually save on iPhone/iPad.
        if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
          try {
            await navigator.share({ files: [file], title: filename });
            return;
          } catch (err) {
            if (err && err.name === 'AbortError') return;   // user dismissed the sheet
            // otherwise fall through to the download/open fallbacks
          }
        }

        // Standard desktop download path.
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url; link.download = filename; link.rel = 'noopener';
        document.body.appendChild(link);
        link.click();

        setTimeout(() => { URL.revokeObjectURL(url); if (link.parentNode) link.parentNode.removeChild(link); }, 1500);
      }

      // Resolves the export filename: uses the name field, falls back to a prompt,
      // strips any extension the user typed, sanitizes it, and appends `.ext`.
      function resolveExportName(ext) {
        const field = document.getElementById('export-name');
        let name = field ? field.value.trim() : '';
        if (!name) {
          // No OS prompt here — the name field in the panel is the single place to
          // set this, so an empty field just falls back to a sensible default and
          // fills the field in so it's visible and editable.
          name = 'model';
          if (field) { field.value = name; field.focus(); }
          banner('Exporting as "model" — change the name in the field above if you want something else.');
        }
        if (!name) name = 'model';
        name = name.replace(/\.(stl|obj|3mf)$/i, '')       // drop any extension typed
                   .replace(/[^a-z0-9._ -]/gi, '_')        // sanitize
                   .replace(/\s+/g, '_');
        if (!name) name = 'model';
        return `${name}.${ext}`;
      }

      function exportSTL() {
        const tris = collectWorldTriangles();
        if (!tris.length) return banner("⚠️ Nothing to export.");
        const fname = resolveExportName('stl'); if (!fname) return;
        const buffer = new ArrayBuffer(84 + tris.length*50);
        const dv = new DataView(buffer);
        dv.setUint32(80, tris.length, true);
        let off = 84;
        tris.forEach(([a,b,c]) => {
          const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
          dv.setFloat32(off, n.x, true); dv.setFloat32(off+4, n.y, true); dv.setFloat32(off+8, n.z, true); off+=12;
          [a,b,c].forEach(p => { dv.setFloat32(off, p.x, true); dv.setFloat32(off+4, p.y, true); dv.setFloat32(off+8, p.z, true); off+=12; });
          dv.setUint16(off, 0, true); off+=2;
        });
        downloadBlob(new Blob([buffer], {type:'application/octet-stream'}), fname);
        banner(`Exported ${fname}`);
      }

      function exportOBJ() {
        const meshes = gatherExportMeshes();
        if (!meshes.length) return banner("⚠️ Nothing to export.");
        const fname = resolveExportName('obj'); if (!fname) return;

        // Painting apps like Procreate reject models whose UVs overlap or repeat
        // (which a triplanar/position-based projection always does). When "unwrap
        // for painting" is on, we instead give every triangle its own unique cell in
        // a packed 0..1 UV atlas — no overlaps, no repeats — so those apps accept it.
        const unwrapForPaint = !document.getElementById('export-keepuv') || !document.getElementById('export-keepuv').checked;

        let out = '# Exported from ModelSmith\n'; let base = 1;
        meshes.forEach((mesh, mi) => {
          mesh.updateMatrixWorld(true);
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
          const pos = g.attributes.position;
          const nrm = g.attributes.normal;
          const uvAttr = g.attributes.uv; // real UVs if this mesh still has them
          const nm = new THREE.Matrix3().getNormalMatrix(mesh.matrixWorld);
          out += `o object_${mi+1}\n`;

          for (let i=0;i<pos.count;i++){
            const p=new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
            out += `v ${p.x.toFixed(5)} ${p.y.toFixed(5)} ${p.z.toFixed(5)}\n`;
          }

          const uvLines = [];
          if (unwrapForPaint) {
            // pack triangles into a square grid; each triangle → its own half-cell
            const triCount = pos.count / 3;
            const cols = Math.max(1, Math.ceil(Math.sqrt(triCount)));
            const cell = 1 / cols;
            const pad = cell * 0.06;      // small gutter so bleed doesn't cross cells
            for (let t=0;t<triCount;t++){
              const cx = (t % cols) * cell, cy = Math.floor(t / cols) * cell;
              const x0=cx+pad, y0=cy+pad, x1=cx+cell-pad, y1=cy+cell-pad;
              // three corners of a triangle inside the cell
              uvLines.push(`vt ${x0.toFixed(5)} ${y0.toFixed(5)}\n`);
              uvLines.push(`vt ${x1.toFixed(5)} ${y0.toFixed(5)}\n`);
              uvLines.push(`vt ${x0.toFixed(5)} ${y1.toFixed(5)}\n`);
            }
          } else {
            for (let i=0;i<pos.count;i++){
              const p=new THREE.Vector3().fromBufferAttribute(pos,i).applyMatrix4(mesh.matrixWorld);
              let uv;
              if (uvAttr) { uv = { x: uvAttr.getX(i), y: uvAttr.getY(i) }; }
              else {
                let n = new THREE.Vector3(0,0,1);
                if (nrm) n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
                uv = window.CSGEngine.triplanarUV(p, n);
              }
              uvLines.push(`vt ${uv.x.toFixed(5)} ${uv.y.toFixed(5)}\n`);
            }
          }
          out += uvLines.join('');

          for (let i=0;i<pos.count;i+=3){
            const a=base+i, b=base+i+1, c=base+i+2;
            out += `f ${a}/${a} ${b}/${b} ${c}/${c}\n`;
          }
          base += pos.count;
        });
        downloadBlob(new Blob([out], {type:'text/plain'}), fname);
        banner(`Exported ${fname}`);
      }

      function export3MF() {
        const meshes = gatherExportMeshes();
        if (!meshes.length) return banner("⚠️ Nothing to export.");
        const fname = resolveExportName('3mf'); if (!fname) return;

        // One shared colour list for the whole file — every object (or, for a
        // vertex-painted mesh, every vertex) just references an index into it.
        const colorList = [];
        const tmpColor = new THREE.Color();
        const colorIndex = (hexStr) => {
          let idx = colorList.indexOf(hexStr);
          if (idx === -1) { idx = colorList.length; colorList.push(hexStr); }
          return idx;
        };
        const hexOf = (r, g, b) => {
          tmpColor.setRGB(r, g, b);
          return '#' + tmpColor.getHexString().toUpperCase();
        };

        const objectsXml = [];
        const buildItems = [];
        let nextId = 2; // id 1 is the shared colour group

        meshes.forEach(mesh => {
          mesh.updateMatrixWorld(true);
          const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
          const pos = g.attributes.position;
          const hasVertexColor = !Array.isArray(mesh.material) && mesh.material.vertexColors && g.attributes.color;
          const colAttr = hasVertexColor ? g.attributes.color : null;

          // Dedup vertices (position-based), same technique as before, but also
          // remember which colour-group index each deduped vertex maps to.
          const map = new Map(); const verts = []; const vertColorIdx = [];
          const key = (p) => `${p.x.toFixed(4)}_${p.y.toFixed(4)}_${p.z.toFixed(4)}`;
          const indices = [];
          for (let i = 0; i < pos.count; i++) {
            const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
            const k = key(p);
            let id = map.get(k);
            if (id === undefined) {
              id = verts.length; verts.push(p); map.set(k, id);
              if (colAttr) vertColorIdx.push(colorIndex(hexOf(colAttr.getX(i), colAttr.getY(i), colAttr.getZ(i))));
            }
            indices.push(id);
          }

          const objId = nextId++;
          let defaultColorIdx;
          if (colAttr) {
            defaultColorIdx = vertColorIdx[0] || 0;
          } else {
            const mc = (!Array.isArray(mesh.material) && mesh.material.color) ? mesh.material.color : new THREE.Color(0x8a9bb8);
            defaultColorIdx = colorIndex(hexOf(mc.r, mc.g, mc.b));
          }

          let xml = `  <object id="${objId}" type="model" pid="1" pindex="${defaultColorIdx}">\n   <mesh>\n    <vertices>\n`;
          verts.forEach(p => { xml += `     <vertex x="${p.x.toFixed(5)}" y="${p.y.toFixed(5)}" z="${p.z.toFixed(5)}"/>\n`; });
          xml += `    </vertices>\n    <triangles>\n`;
          for (let i = 0; i < indices.length; i += 3) {
            const a = indices[i], b = indices[i+1], c = indices[i+2];
            const perVert = colAttr ? ` p1="${vertColorIdx[a]}" p2="${vertColorIdx[b]}" p3="${vertColorIdx[c]}"` : '';
            xml += `     <triangle v1="${a}" v2="${b}" v3="${c}"${perVert}/>\n`;
          }
          xml += `    </triangles>\n   </mesh>\n  </object>\n`;
          objectsXml.push(xml);
          buildItems.push(`  <item objectid="${objId}"/>\n`);
        });

        const colorGroupXml = `  <m:colorgroup id="1">\n` +
          colorList.map(hex => `   <m:color color="${hex}"/>\n`).join('') +
          `  </m:colorgroup>\n`;

        const model = `<?xml version="1.0" encoding="UTF-8"?>\n` +
          `<model unit="millimeter" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02" xmlns:m="http://schemas.microsoft.com/3dmanufacturing/material/2015/02">\n` +
          ` <resources>\n${colorGroupXml}${objectsXml.join('')} </resources>\n` +
          ` <build>\n${buildItems.join('')} </build>\n</model>\n`;

        const rels = `<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">\n <Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/>\n</Relationships>\n`;
        const contentTypes = `<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">\n <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>\n <Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/>\n</Types>\n`;

        const zipBlob = zipStore([
          { name: '[Content_Types].xml', data: contentTypes },
          { name: '_rels/.rels', data: rels },
          { name: '3D/3dmodel.model', data: model }
        ]);
        downloadBlob(zipBlob, fname);
        banner(`Exported ${fname} — ${meshes.length} separate object${meshes.length > 1 ? 's' : ''}, coloured.`);
      }

      // Minimal STORED (no compression) ZIP writer — valid .3mf container.
      function zipStore(entries) {
        const enc = new TextEncoder();
        const parts = []; const central = []; let offset = 0;
        const crcTable = (function(){ let c, t=[]; for(let n=0;n<256;n++){ c=n; for(let k=0;k<8;k++) c = (c&1)?(0xEDB88320^(c>>>1)):(c>>>1); t[n]=c>>>0; } return t; })();
        function crc32(bytes){ let crc=0xFFFFFFFF; for(let i=0;i<bytes.length;i++) crc=(crc>>>8)^crcTable[(crc^bytes[i])&0xFF]; return (crc^0xFFFFFFFF)>>>0; }
        function u16(n){ return new Uint8Array([n&0xff,(n>>8)&0xff]); }
        function u32(n){ return new Uint8Array([n&0xff,(n>>8)&0xff,(n>>16)&0xff,(n>>24)&0xff]); }

        entries.forEach(e => {
          const nameBytes = enc.encode(e.name);
          const dataBytes = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
          const crc = crc32(dataBytes);
          const local = [];
          local.push(u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(dataBytes.length), u32(dataBytes.length), u16(nameBytes.length), u16(0), nameBytes, dataBytes);
          const localBlob = concatU8(local);
          parts.push(localBlob);
          const cen = [];
          cen.push(u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(dataBytes.length), u32(dataBytes.length), u16(nameBytes.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nameBytes);
          central.push(concatU8(cen));
          offset += localBlob.length;
        });
        const centralBlob = concatU8(central);
        const eocd = concatU8([ u32(0x06054b50), u16(0), u16(0), u16(entries.length), u16(entries.length), u32(centralBlob.length), u32(offset), u16(0) ]);
        return new Blob([concatU8(parts), centralBlob, eocd], { type: 'model/3mf' });
      }

      function concatU8(arrs) {
        let len = 0; arrs.forEach(a => len += a.length); const out = new Uint8Array(len); let o=0;
        arrs.forEach(a => { out.set(a, o); o += a.length; }); return out;
      }

      // Ensure the mesh has fine enough triangles for the current brush before
      // sculpting. If the average triangle edge in the hit region is large relative
      // to the brush, subdivide the whole mesh a step. This is what makes sculpting
      // high-resolution: the brush always has plenty of vertices to move.
      function ensureSculptResolution(mesh, worldBrushRadius) {
        const geo = mesh.geometry;
        const pos = geo.attributes.position;
        // sample a few triangle edge lengths (in local space) → world scale
        const scale = (mesh.scale.x + mesh.scale.y + mesh.scale.z) / 3;
        let sampleN = Math.min(pos.count, 300);
        let sumEdge = 0, cnt = 0;
        const a = new THREE.Vector3(), b = new THREE.Vector3();
        for (let i = 0; i < sampleN; i += 3) {
          a.fromBufferAttribute(pos, i); b.fromBufferAttribute(pos, i+1);
          sumEdge += a.distanceTo(b); cnt++;
        }
        const avgEdgeWorld = (cnt ? sumEdge / cnt : 1) * scale;
        // aim for ~6 vertices across the brush; subdivide (up to 3 passes) if coarse
        let passes = 0;
        let edge = avgEdgeWorld;
        while (edge > worldBrushRadius / 3 && passes < 3 && (geo.attributes.position.count/3) < 400000) {
          passes++; edge /= 2;
        }
        if (passes > 0) {
          const sub = subdivideGeometry(mesh.geometry, passes);
          mesh.geometry.dispose();
          mesh.geometry = sub;
        }
      }

      function handleSculptStroke() {
        const targetable = objects.filter(o => !o.userData.isSketch && o.visible);
        const intersects = raycaster.intersectObjects(targetable, true);
        if (intersects.length === 0) return;

        const hit = intersects[0];
        const mesh = hit.object;

        // Densify under the brush the first time we touch a too-coarse mesh so the
        // stroke has fine vertices to work with (high-resolution sculpting).
        if (!mesh.userData._sculptDensified) {
          ensureSculptResolution(mesh, sculptBrush.radius);
          mesh.userData._sculptDensified = true;
        }

        const geo = mesh.geometry;
        const posAttr = geo.attributes.position;
        if (!posAttr) return;

        if (!hit.face) return;
        const localHitPoint = hit.point.clone();
        mesh.worldToLocal(localHitPoint);

        const localNormal = hit.face.normal.clone().normalize();
        const localRadius = sculptBrush.radius / mesh.scale.x;
        // Gentle per-stroke displacement. The multiplier is deliberately small so
        // sculpting builds up gradually instead of denting the surface in one pass;
        // hold or drag repeatedly to push further. (Was 0.05 — far too aggressive.)
        const strength = sculptBrush.intensity * (sculptBrush.type === 'add' ? 0.008 : -0.008);

        let changed = false;
        const r2 = localRadius * localRadius;
        for (let i = 0; i < posAttr.count; i++) {
          const vx = posAttr.getX(i), vy = posAttr.getY(i), vz = posAttr.getZ(i);
          const dx = vx - localHitPoint.x, dy = vy - localHitPoint.y, dz = vz - localHitPoint.z;
          const d2 = dx*dx + dy*dy + dz*dz;
          if (d2 < r2) {
            const dist = Math.sqrt(d2);
            // smooth cosine falloff → rounder, cleaner deformation than pow(,2)
            const t = dist / localRadius;
            const weight = 0.5 * (1 + Math.cos(Math.PI * t));
            posAttr.setX(i, vx + localNormal.x * strength * weight);
            posAttr.setY(i, vy + localNormal.y * strength * weight);
            posAttr.setZ(i, vz + localNormal.z * strength * weight);
            changed = true;
          }
        }

        if (changed) {
          posAttr.needsUpdate = true;
          geo.computeVertexNormals();
        }
      }

      function initSketchPlane(origin, norm) {
        activeSketch.origin.copy(origin); activeSketch.n.copy(norm).normalize();
        activeSketch.plane.setFromNormalAndCoplanarPoint(activeSketch.n, activeSketch.origin);

        // Build a right-handed frame (u × v = n) whose orientation follows the face's
        // tilt. We derive u by projecting the world "up" (Z) onto the face plane, so
        // the drawing axes lean with the surface — a rectangle drawn on a slightly
        // tilted face lies flat and stays aligned to that tilt, rather than snapping
        // to world axes. Only when the face is itself nearly horizontal (normal ≈ ±Z,
        // where world-up projects to nothing) do we fall back to world X.
        const n = activeSketch.n;
        let up = new THREE.Vector3(0, 0, 1);
        if (Math.abs(n.dot(up)) > 0.94) up = new THREE.Vector3(1, 0, 0); // face is horizontal
        // u = component of up lying in the face plane
        activeSketch.u.copy(up).addScaledVector(n, -up.dot(n)).normalize();
        activeSketch.v.crossVectors(n, activeSketch.u).normalize(); // v = n × u ⇒ u × v = n

        activeSketch.gridVisual.position.copy(activeSketch.origin);
        activeSketch.gridVisual.quaternion.setFromUnitVectors(new THREE.Vector3(0,0,1), activeSketch.n);
        activeSketch.gridVisual.visible = true;

        activeSketch.segments = []; activeSketch.tempPoints = []; activeSketch.arcStage = 0;
        clearSketchHistory();
        currentMode = 'sketching'; transformControl.detach(); selected=[]; updateFloatingHUD();
        document.getElementById('sketch-tools').style.display = 'block';
        updateFloatingHUD(); setSketchTool('line');
        // turn to face the drawing surface
        const face = activeSketch.n.clone(); if (face.dot(camera.position.clone().sub(activeSketch.origin)) < 0) face.negate();
        flyCamera(activeSketch.origin.clone().addScaledVector(face, Math.min(260, Math.max(90, camera.position.distanceTo(activeSketch.origin)))).add(new THREE.Vector3(0, Math.abs(face.z) > 0.99 ? -0.5 : 0, 0)), activeSketch.origin.clone(), 380);
        banner('Now draw. ' + SKETCH_TIPS.line);
      }

      function getSketchPt2D() {
        const pt = new THREE.Vector3();
        if(raycaster.ray.intersectPlane(activeSketch.plane, pt)) {
          let rel = pt.sub(activeSketch.origin);
          return new THREE.Vector2(rel.dot(activeSketch.u), rel.dot(activeSketch.v));
        }
        return null;
      }

      function pt3D(x, y) {
        return activeSketch.origin.clone().addScaledVector(activeSketch.u, x).addScaledVector(activeSketch.v, y);
      }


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

      // ── Direct face push/pull ────────────────────────────────────────────
      // Finds every triangle connected to (and coplanar with) the clicked one,
      // so a face that's tessellated into many small triangles still reads as
      // one clickable face. Returns null if the geometry can't be read.
      function findCoplanarFaceTriangles(mesh, seedTriIndex) {
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geo.attributes.position;
        const triCount = pos.count / 3;
        if (seedTriIndex >= triCount) return null;

        const triNormal = (t) => {
          const a = new THREE.Vector3().fromBufferAttribute(pos, t*3+0);
          const b = new THREE.Vector3().fromBufferAttribute(pos, t*3+1);
          const c = new THREE.Vector3().fromBufferAttribute(pos, t*3+2);
          return new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
        };
        const triVerts = (t) => [0,1,2].map(k => new THREE.Vector3().fromBufferAttribute(pos, t*3+k));

        const normal = triNormal(seedTriIndex);
        const seedV = triVerts(seedTriIndex);
        const planeConst = normal.dot(seedV[0]);
        const planeEps = 5e-3, normalEps = 0.999;

        const keyOf = (p) => `${p.x.toFixed(4)}_${p.y.toFixed(4)}_${p.z.toFixed(4)}`;
        const edgeKey = (a,b) => { const ka=keyOf(a), kb=keyOf(b); return ka<kb ? ka+'|'+kb : kb+'|'+ka; };
        const edgeToTris = new Map();
        for (let t = 0; t < triCount; t++) {
          const v = triVerts(t);
          for (let e = 0; e < 3; e++) {
            const k = edgeKey(v[e], v[(e+1)%3]);
            if (!edgeToTris.has(k)) edgeToTris.set(k, []);
            edgeToTris.get(k).push(t);
          }
        }

        const isCoplanar = (t) => {
          if (triNormal(t).dot(normal) < normalEps) return false;
          return triVerts(t).every(v => Math.abs(normal.dot(v) - planeConst) < planeEps);
        };

        const included = new Set([seedTriIndex]);
        const queue = [seedTriIndex];
        while (queue.length) {
          const t = queue.pop();
          const v = triVerts(t);
          for (let e = 0; e < 3; e++) {
            const k = edgeKey(v[e], v[(e+1)%3]);
            (edgeToTris.get(k) || []).forEach(t2 => {
              if (!included.has(t2) && isCoplanar(t2)) { included.add(t2); queue.push(t2); }
            });
          }
        }
        return { included, normal, triCount, point: seedV[0].clone(), planeConst };
      }

      function clearPushPullFaceHighlight() {
        pushPullFaceState.faces.forEach(f => { if (f.highlightMesh) scene.remove(f.highlightMesh); });
        pushPullFaceState.faces = [];
      }

      // Find a triangle on the mesh's current geometry lying on the given plane
      // (local normal + constant). Used to re-locate a picked face after the mesh
      // geometry was rebuilt by an earlier push/pull on the same object.
      function findSeedTriByPlane(mesh, planeNormal, planeConst) {
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geo.attributes.position;
        const triCount = pos.count / 3;
        const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
        for (let t = 0; t < triCount; t++) {
          a.fromBufferAttribute(pos, t*3); b.fromBufferAttribute(pos, t*3+1); c.fromBufferAttribute(pos, t*3+2);
          const n = new THREE.Vector3().crossVectors(b.clone().sub(a), c.clone().sub(a)).normalize();
          if (n.dot(planeNormal) < 0.999) continue;
          if (Math.abs(n.dot(a) - planeConst) < 0.01) return t;
        }
        return -1;
      }

      function makeFaceHighlightMesh(mesh, found) {
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geo.attributes.position;
        const positions = [];
        found.included.forEach(t => {
          for (let k = 0; k < 3; k++) {
            const v = new THREE.Vector3().fromBufferAttribute(pos, t*3+k).addScaledVector(found.normal, 0.05);
            positions.push(v.x, v.y, v.z);
          }
        });
        const hGeo = new THREE.BufferGeometry();
        hGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        const hMat = new THREE.MeshBasicMaterial({ color: 0xf5a623, transparent: true, opacity: 0.45, depthTest: true, side: THREE.DoubleSide });
        const hMesh = new THREE.Mesh(hGeo, hMat);
        hMesh.position.copy(mesh.position); hMesh.quaternion.copy(mesh.quaternion); hMesh.scale.copy(mesh.scale);
        hMesh.renderOrder = 999;
        scene.add(hMesh);
        return hMesh;
      }

      // Add a face to the push/pull selection (or toggle it off if already picked).
      // additive = keep existing picks (multi-select / shift); otherwise replace.
      function addPushPullFace(mesh, found, additive) {
        const seed = [...found.included][0];
        const existingIdx = pushPullFaceState.faces.findIndex(f => f.mesh === mesh && f.included && f.included.has(seed));
        if (existingIdx >= 0) {
          scene.remove(pushPullFaceState.faces[existingIdx].highlightMesh);
          pushPullFaceState.faces.splice(existingIdx, 1);
          return;
        }
        if (!additive) clearPushPullFaceHighlight();
        const highlightMesh = makeFaceHighlightMesh(mesh, found);
        // Record the face's local-space plane (normal + constant) so we can re-find
        // its triangles even after another face on the same mesh rebuilds geometry.
        pushPullFaceState.faces.push({
          mesh, triIndex: seed, included: found.included, highlightMesh,
          planeNormal: found.normal.clone(), planeConst: found.normal.dot(found.point || new THREE.Vector3())
        });
      }

      function handlePushPullFaceClick(e) {
        const selectable = objects.filter(o => o.visible && !o.userData.isSketch);
        const intersects = raycaster.intersectObjects(selectable, true);
        if (!intersects.length || intersects[0].faceIndex == null) {
          clearPushPullFaceHighlight();
          banner("⚠️ Click a flat face on a solid to select it.");
          return true;
        }
        let mesh = intersects[0].object;
        while (mesh.parent && mesh.parent !== scene && mesh.parent !== groupPivot && !mesh.userData.isSketch) mesh = mesh.parent;
        const found = findCoplanarFaceTriangles(mesh, intersects[0].faceIndex);
        if (!found) { banner("⚠️ Couldn't read that face."); return true; }
        const additive = multiSelectMode || (e && e.shiftKey);
        addPushPullFace(mesh, found, additive);
        selected = []; transformControl.detach();
        const n = pushPullFaceState.faces.length;
        banner(n === 0 ? "Face deselected."
          : n === 1 ? `Face selected — set direction & distance, then Apply. (Shift-click or multi-select to add more faces.)`
          : `${n} faces selected — set direction & distance, then Apply.`);
        return true;
      }

      // Extends (pull) or insets (push) a directly-picked face in place: moves
      // that coplanar patch of triangles along its own normal and stitches new
      // side walls to the rest of the (unchanged) solid, so the mesh stays
      // watertight. Vertex colours (if the object is painted) are carried over.
      function applyFacePushPull(mesh, seedTriIndex, depth) {
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geo.attributes.position;
        const colAttr = geo.attributes.color;
        const triCount = pos.count / 3;

        const readTri = (t) => {
          const v = [], c = [];
          for (let k = 0; k < 3; k++) {
            v.push(new THREE.Vector3().fromBufferAttribute(pos, t*3+k));
            c.push(colAttr ? new THREE.Vector3(colAttr.getX(t*3+k), colAttr.getY(t*3+k), colAttr.getZ(t*3+k)) : null);
          }
          return { v, c };
        };
        const allTris = []; for (let t = 0; t < triCount; t++) allTris.push(readTri(t));
        const triNormal = (tri) => new THREE.Vector3().crossVectors(tri.v[1].clone().sub(tri.v[0]), tri.v[2].clone().sub(tri.v[0])).normalize();

        const seed = allTris[seedTriIndex];
        const normal = triNormal(seed);
        const planeConst = normal.dot(seed.v[0]);
        const planeEps = 5e-3, normalEps = 0.999;

        const keyOf = (p) => `${p.x.toFixed(4)}_${p.y.toFixed(4)}_${p.z.toFixed(4)}`;
        const edgeKey = (a,b) => { const ka=keyOf(a), kb=keyOf(b); return ka<kb ? ka+'|'+kb : kb+'|'+ka; };
        const edgeToTris = new Map();
        allTris.forEach((tri, t) => {
          for (let e = 0; e < 3; e++) {
            const k = edgeKey(tri.v[e], tri.v[(e+1)%3]);
            if (!edgeToTris.has(k)) edgeToTris.set(k, []);
            edgeToTris.get(k).push(t);
          }
        });
        const isCoplanar = (t) => {
          if (triNormal(allTris[t]).dot(normal) < normalEps) return false;
          return allTris[t].v.every(v => Math.abs(normal.dot(v) - planeConst) < planeEps);
        };
        const included = new Set([seedTriIndex]);
        const queue = [seedTriIndex];
        while (queue.length) {
          const t = queue.pop();
          const tri = allTris[t];
          for (let e = 0; e < 3; e++) {
            const k = edgeKey(tri.v[e], tri.v[(e+1)%3]);
            (edgeToTris.get(k) || []).forEach(t2 => {
              if (!included.has(t2) && isCoplanar(t2)) { included.add(t2); queue.push(t2); }
            });
          }
        }

        const moveVec = normal.clone().multiplyScalar(depth);

        // Boundary edges of the patch: an edge with only one incident triangle
        // from WITHIN the patch borders the rest of the solid.
        const patchEdgeCount = new Map();
        included.forEach(t => {
          const tri = allTris[t];
          for (let e = 0; e < 3; e++) patchEdgeCount.set(edgeKey(tri.v[e], tri.v[(e+1)%3]), (patchEdgeCount.get(edgeKey(tri.v[e], tri.v[(e+1)%3]))||0) + 1);
        });
        const boundaryEdges = [];
        included.forEach(t => {
          const tri = allTris[t];
          for (let e = 0; e < 3; e++) {
            const a = tri.v[e], b = tri.v[(e+1)%3];
            if (patchEdgeCount.get(edgeKey(a,b)) === 1) boundaryEdges.push({ a, b, ca: tri.c[e], cb: tri.c[(e+1)%3] });
          }
        });

        const centroid = new THREE.Vector3(); let ncount = 0;
        included.forEach(t => allTris[t].v.forEach(v => { centroid.add(v); ncount++; }));
        centroid.multiplyScalar(1 / Math.max(1, ncount));

        const hasColor = !!colAttr;
        const outPos = [], outCol = [];
        const pushTri = (a,b,c, ca,cb,cc) => {
          [a,b,c].forEach(v => outPos.push(v.x, v.y, v.z));
          if (hasColor) [ca,cb,cc].forEach(cv => outCol.push(cv?cv.x:1, cv?cv.y:1, cv?cv.z:1));
        };

        allTris.forEach((tri, t) => { if (!included.has(t)) pushTri(tri.v[0], tri.v[1], tri.v[2], tri.c[0], tri.c[1], tri.c[2]); });
        included.forEach(t => {
          const tri = allTris[t];
          const mv = tri.v.map(v => v.clone().add(moveVec));
          pushTri(mv[0], mv[1], mv[2], tri.c[0], tri.c[1], tri.c[2]);
        });
        boundaryEdges.forEach(({a,b,ca,cb}) => {
          const a2 = a.clone().add(moveVec), b2 = b.clone().add(moveVec);
          const mid = a.clone().add(b).multiplyScalar(0.5);
          const hint = new THREE.Vector3().crossVectors(normal, b.clone().sub(a));
          if (hint.lengthSq() < 1e-10) return;
          hint.normalize();
          if (hint.dot(mid.clone().sub(centroid)) < 0) hint.negate();
          const n2 = new THREE.Vector3().crossVectors(b.clone().sub(a), b2.clone().sub(a));
          if (n2.dot(hint) < 0) { pushTri(a, a2, b2, ca, ca, cb); pushTri(a, b2, b, ca, cb, cb); }
          else { pushTri(a, b, b2, ca, cb, cb); pushTri(a, b2, a2, ca, cb, ca); }
        });

        const newGeo = new THREE.BufferGeometry();
        newGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
        if (hasColor) newGeo.setAttribute('color', new THREE.Float32BufferAttribute(outCol, 3));
        newGeo.computeVertexNormals();

        mesh.geometry.dispose();
        mesh.geometry = newGeo;
        mesh.geometry.computeBoundingBox();
        return { faceTriCount: included.size, boundaryCount: boundaryEdges.length };
      }

      function extrudeSelectedSketch() {


        if(selected.length === 0 || !selected[0].userData.isSketch) return banner("⚠️ Select a sketch layer from the list first.");
        const sketchGrp = selected[0];
        const depth = Math.abs(parseFloat(document.getElementById('bld-exh').value) || 15);
        const shapes = sketchGrp.userData.shapes;

        // Full world transform of the sketch plane (bake-time projection composed
        // with any recenter + move the user applied to the layer since).
        const tf = sketchWorldMatrix(sketchGrp);

        // Push in = extrude along the plane's -normal; pull out = along +normal.
        // ExtrudeGeometry always extrudes toward +Z, so for "push" we negate Z
        // before applying the plane transform.
        const dirMatrix = new THREE.Matrix4();
        if (pushDir === 'push') dirMatrix.makeScale(1, 1, -1);

        const baseMat = new THREE.MeshStandardMaterial({color: 0x3d8ef5, roughness: 0.4});

        shapes.forEach(sh => {
          let geo = new THREE.ExtrudeGeometry(sh, { depth: depth, bevelEnabled: false, steps: 1 });
          // Keep the extrusion's clean flat faces (straight edges, no chopped-up
          // triangles). The sculpt brush densifies on demand now, so there's no need
          // to pre-tessellate here — that was what left tiny triangles on the walls.
          geo = makeGeometryCSGReady(geo);

          // Apply direction flip, then bake the plane transform into the vertices so
          // they sit at true WORLD positions; recenter with identity mesh rotation so
          // the solid behaves like a primitive under the move/scale gizmo.
          geo.applyMatrix4(dirMatrix);
          geo.applyMatrix4(tf);
          geo.computeBoundingBox();
          const center = new THREE.Vector3();
          geo.boundingBox.getCenter(center);
          geo.translate(-center.x, -center.y, -center.z);

          const mesh = new THREE.Mesh(geo, baseMat.clone());
          mesh.position.copy(center);
          mesh.castShadow = true; mesh.receiveShadow = true;
          mesh.updateMatrixWorld(true);
          scene.add(mesh); objects.push(mesh);
        });

        sketchGrp.visible = false;
        selected = []; transformControl.detach();
        saveHistory(); updateStatus();
        banner(`${pushDir === 'push' ? 'Pushed in' : 'Pulled out'} ${shapes.length} profile(s) by ${depth} mm.`);
      }

      function updateLayersUI() {
        const list = document.getElementById('layers-list');
        list.innerHTML = '';
        const sketches = objects.filter(o => o.userData.isSketch);
        
        if (sketches.length === 0) {
          list.innerHTML = `<div class="empty-note">Nothing drawn yet.</div>`;
          return;
        }

        const layerIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 2 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5"/></svg>`;
        const eyeOn = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
        const eyeOff = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9.9 4.24A9.1 9.1 0 0 1 12 4c6.5 0 10 7 10 7a13 13 0 0 1-1.7 2.5M6.6 6.6A13 13 0 0 0 2 11s3.5 7 10 7a9 9 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/></svg>`;
        const editIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4 12.5-12.5Z"/></svg>`;
        const trashIcon = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>`;

        sketches.forEach((sk) => {
          const div = document.createElement('div');
          div.className = `layer-item ${selected.includes(sk) ? 'active' : ''}`;
          div.innerHTML = `
            <span class="layer-name">${layerIcon}</span>
            <div class="layer-actions">
              <span class="layer-action edit-btn" title="Edit sketch">${editIcon}</span>
              <span class="layer-action vis-toggle" title="Toggle visibility">${sk.visible ? eyeOn : eyeOff}</span>
              <span class="layer-action del-btn" title="Delete layer">${trashIcon}</span>
            </div>
          `;
          
          // Names can come from a file, so they only ever go in as text.
          div.querySelector('.layer-name').append(sk.name || 'Sketch');
          div.querySelector('.layer-name').onclick = () => {
            clearPushPullFaceHighlight();
            selectOnly(sk);
          };

          div.querySelector('.edit-btn').onclick = (e) => {
            e.stopPropagation();
            editBakedSketch(sk);
          };

          div.querySelector('.vis-toggle').onclick = (e) => {
            e.stopPropagation();
            sk.visible = !sk.visible;
            updateStatus(); 
          };

          div.querySelector('.del-btn').onclick = (e) => {
            e.stopPropagation();
            scene.remove(sk);
            objects = objects.filter(o => o !== sk);
            if(selected.includes(sk)) { selected = []; transformControl.detach(); }
            saveHistory(); updateStatus();
          };
          list.appendChild(div);
        });
      }

      // Rebuilds the build-plate grid at a new size (GridHelper's size is baked
      // into its geometry at construction, so growing it means replacing it).
      function rebuildGrid(size) {
        const divisions = Math.max(10, Math.round(size / 10));
        scene.remove(grid);
        grid.geometry.dispose(); grid.material.dispose();
        grid = new THREE.GridHelper(size, divisions, 0x7d5a44, 0x3d3530);
        grid.rotation.x = Math.PI / 2;
        grid.material.opacity = 0.5; grid.material.transparent = true;
        scene.add(grid);
        currentGridSize = size;
      }

      // Checks the current model's footprint against the build plate and grows
      // the plate (never shrinks it, to avoid distracting resize "thrashing"
      // while editing) if something now extends past its edge.
      function updateGridExtent() {
        const box = new THREE.Box3();
        let any = false;
        objects.forEach(o => { if (o.visible && !o.userData.isSketch) { box.expandByObject(o); any = true; } });
        if (!any || !isFinite(box.min.x)) return;
        const spanX = box.max.x - box.min.x;
        const spanY = box.max.y - box.min.y; // Y is the other horizontal axis (Z is vertical)
        const neededSpan = Math.max(spanX, spanY) * 1.6; // margin so the plate clearly reads bigger than the model
        const targetSize = Math.max(300, Math.ceil(neededSpan / 50) * 50);
        if (targetSize > currentGridSize) rebuildGrid(targetSize);
      }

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
      // ── Object browser ──────────────────────────────────────────────────────
      // Renders each top-level object on its own so you can see what's in the
      // scene. Thumbnails are drawn once into a shared offscreen renderer and
      // cached against the object's geometry, so a scene of 30 parts doesn't cost
      // 30 live renderers — that would be the obvious way to do this and it would
      // bring a tablet to a halt.
      let _obRenderer = null, _obScene = null, _obCam = null;
      const _obCache = new Map();          // uuid -> { url, key }

      function obEnsureRenderer() {
        if (_obRenderer) return true;
        try {
          _obRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
          _obRenderer.setSize(128, 128);
          _obScene = new THREE.Scene();
          _obCam = new THREE.PerspectiveCamera(35, 1, 0.1, 5000);
          const key = new THREE.DirectionalLight(0xffffff, 0.95);
          key.position.set(3, -4, 6);
          const fill = new THREE.DirectionalLight(0xffffff, 0.35);
          fill.position.set(-4, 3, 2);
          _obScene.add(key, fill, new THREE.AmbientLight(0xffffff, 0.55));
          return true;
        } catch (e) { _obRenderer = null; return false; }
      }

      // A cheap signature that changes whenever the look of an object changes, so
      // cached thumbnails refresh when they should and not otherwise.
      function obKey(o) {
        let tris = 0, mat = '';
        o.traverse(c => {
          if (c.isMesh && c.geometry && c.geometry.attributes.position) {
            tris += c.geometry.attributes.position.count;
            if (!mat && c.material && c.material.color) mat = c.material.color.getHexString();
          }
        });
        return tris + '|' + mat + '|' + (o.userData.name || o.name || '');
      }

      function obThumb(o) {
        const cached = _obCache.get(o.uuid);
        const key = obKey(o);
        if (cached && cached.key === key) return cached.url;
        if (!obEnsureRenderer()) return null;
        // Clone so the live scene is never disturbed by the framing we do here.
        let clone;
        try { clone = o.clone(true); } catch (e) { return null; }
        clone.position.set(0, 0, 0);
        clone.rotation.set(0, 0, 0);
        clone.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(clone);
        if (box.isEmpty()) return null;
        const c = box.getCenter(new THREE.Vector3());
        const r = box.getSize(new THREE.Vector3()).length() * 0.5 || 1;
        clone.position.sub(c);
        _obScene.add(clone);
        const d = r / Math.tan((35 * Math.PI / 180) / 2) * 1.25;
        _obCam.position.set(d * 0.62, -d * 0.72, d * 0.55);
        _obCam.up.set(0, 0, 1);
        _obCam.lookAt(0, 0, 0);
        _obCam.near = Math.max(0.01, d - r * 4); _obCam.far = d + r * 6;
        _obCam.updateProjectionMatrix();
        let url = null;
        try {
          _obRenderer.render(_obScene, _obCam);
          url = _obRenderer.domElement.toDataURL('image/png');
        } catch (e) { url = null; }
        _obScene.remove(clone);
        if (url) _obCache.set(o.uuid, { url, key });
        return url;
      }

      // Most objects carry no name, so derive something readable from what they
      // are. A tile labelled "Object" three times over is no more use than no
      // label at all.
      function obLabel(o, kids) {
        if (o.userData && o.userData.name) return o.userData.name;
        if (o.name) return o.name;
        if (kids > 1) return 'Group (' + kids + ')';
        let type = '';
        o.traverse(c => { if (!type && c.isMesh && c.geometry) type = c.geometry.type || ''; });
        const map = {
          BoxGeometry: 'Cube', SphereGeometry: 'Sphere', CylinderGeometry: 'Cylinder',
          ConeGeometry: 'Cone', TorusGeometry: 'Torus', TextGeometry: 'Text',
          ExtrudeGeometry: 'Extrusion', LatheGeometry: 'Revolve', PlaneGeometry: 'Plane'
        };
        if (map[type]) return map[type];
        // Anything booleaned or edited becomes a plain BufferGeometry, so fall
        // back to its size, which at least distinguishes one part from another.
        try {
          const b = new THREE.Box3().setFromObject(o);
          const s = b.getSize(new THREE.Vector3());
          return Math.round(s.x) + '\u00d7' + Math.round(s.y) + '\u00d7' + Math.round(s.z) + ' mm';
        } catch (e) { return 'Object'; }
      }

      function renderObjectBrowser() {
        const grid = document.getElementById('ob-grid');
        if (!grid) return;
        const list = objects.filter(o => o && !o.userData.isSketch);
        const cnt = document.getElementById('ob-count');
        if (cnt) cnt.textContent = list.length ? String(list.length) : '';
        grid.innerHTML = '';
        if (!list.length) {
          const e = document.createElement('div');
          e.className = 'ob-empty';
          e.textContent = 'Nothing in the scene yet.';
          grid.appendChild(e);
          return;
        }
        list.forEach(o => {
          // A div rather than a button: the rename field sits inside the tile, and
          // pressing space inside an input nested in a <button> activates the
          // button and steals focus — which committed the name early, turning
          // "Heel wedge" into "Heel".
          const t = document.createElement('div');
          t.setAttribute('role', 'button');
          t.tabIndex = 0;
          t.className = 'ob-tile' + (selected.includes(o) ? ' sel' : '') + (o.visible === false ? ' ob-hidden' : '');
          const url = obThumb(o);
          if (url) {
            const img = document.createElement('img');
            img.src = url; img.alt = '';
            img.style.cssText = 'width:100%; height:100%; display:block; object-fit:cover;';
            t.appendChild(img);
          }
          // Groups select as one thing, so they read as one tile — the badge says
          // how many parts are inside.
          let kids = 0;
          if (o.type === 'Group' || (o.children && o.children.some(c => c.isMesh))) {
            o.traverse(c => { if (c.isMesh) kids++; });
          }
          if (kids > 1) {
            const b = document.createElement('span');
            b.className = 'ob-badge'; b.textContent = kids;
            t.appendChild(b);
          }
          const fault = faultOf(o);
          if (fault) {
            const b = document.createElement('span');
            b.className = 'ob-fault'; b.textContent = '!'; b.setAttribute('aria-label', 'Has a fault: ' + fault.text);
            t.appendChild(b);
          }
          const nm = document.createElement('span');
          nm.className = 'ob-name';
          nm.textContent = obLabel(o, kids);
          t.appendChild(nm);
          t.title = nm.textContent + (fault ? ' has a fault: ' + fault.text : ' — click the name to rename');
          // Click the name to rename, the way Finder and Explorer do. The first
          // click on a tile selects it; clicking the name after that renames,
          // so selecting never accidentally starts an edit.
          nm.onclick = (ev) => {
            if (!selected.includes(o)) return;      // let the tile handle selection
            ev.stopPropagation();
            msInlineRename(nm, o.userData.name || o.name || '', (v) => {
              o.userData.name = v;
              renderObjectBrowser(); updateStatus(); saveHistory();
            }, () => renderObjectBrowser());
          };
          t.onclick = (e) => {
            if (e.shiftKey || multiSelectMode) {
              const i = selected.indexOf(o);
              if (i >= 0) selected.splice(i, 1); else selected.push(o);
            } else selected = [o];
            refreshSelectionVisual(); attachGizmoToSelection();
            updateStatus(); updateFloatingHUD(); renderObjectBrowser();
            if (window.invalidate3D) invalidate3D();
          };
          t.ondblclick = () => {
            selected = [o];
            refreshSelectionVisual(); attachGizmoToSelection();
            frameObjects(selected);
            renderObjectBrowser();
          };
          grid.appendChild(t);
        });
      }
      window.renderObjectBrowser = renderObjectBrowser;

      function serviceThumbQueue() {
        if (!_thumbWanted) return;
        const snap = _thumbWanted; _thumbWanted = null;
        const marks = _thumbMarks; _thumbMarks = null;
        snap.thumb = grabThumbNow(marks);
        renderHistoryPanel();
      }

      function triggerUndo() {
        if (currentMode === 'sketching') { sketchUndo(); return; }
        settleHistory();
        if (historyIndex <= 0) return banner('Nothing to undo.');
        goToStep(historyIndex - 1, 'Undone: ' + (historyTimeline[historyIndex].label || 'last change'));
      }

      function triggerRedo() {
        if (currentMode === 'sketching') { sketchRedo(); return; }
        settleHistory();
        if (historyIndex >= historyTimeline.length - 1) return banner('Nothing to redo.');
        goToStep(historyIndex + 1, 'Redone: ' + (historyTimeline[historyIndex + 1].label || 'last change'));
      }

      // Jump straight to any point in the timeline. Stepping back doesn't discard
      // anything — the later steps stay available until you make a new edit, which
      // is what replaces them.
      function jumpToHistory(i) {
        settleHistory();
        if (i < 0 || i >= historyTimeline.length || i === historyIndex) return;
        goToStep(i, historyTimeline[i].label || 'Jumped');
      }
      function goToStep(i, msg) {
        if (transformControl.dragging) return;        // let go of the part first
        historyIndex = i;
        restoreStateFromSnapshot(historyTimeline[i]);
        renderHistoryPanel(); scheduleSessionSave();
        banner(msg);
      }
      // A change still waiting to be recorded has to be a step before undo can
      // take it back.
      function settleHistory() { if (_historySoon) saveHistory(); }

      // ── Edit actions (shared by toolbar buttons and keyboard shortcuts) ──
      function deleteSelected() {
        if (!selected.length) { banner("Nothing selected to delete."); return; }
        detachGroupPivot();
        const n = selected.length;
        selected.forEach(s => scene.remove(s));
        objects = objects.filter(o => !selected.includes(o));
        selected = []; transformControl.detach();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(n > 1 ? `Deleted ${n} objects.` : "Deleted.");
      }

      // Drop each selected solid straight down (along the build-plate's vertical
      // axis) so its lowest point rests exactly on the plate — like letting go
      // of it and having gravity settle it flat. Each object settles on its own;
      // horizontal position is untouched.
      function settleSelected() {
        const targets = selected.filter(o => !o.userData.isSketch);
        if (!targets.length) return banner("⚠️ Select one or more solids to settle onto the build plate.");
        targets.forEach(obj => {
          const box = new THREE.Box3().setFromObject(obj);
          if (!isFinite(box.min.z)) return;
          obj.position.z -= box.min.z;
        });
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(targets.length > 1 ? `Settled ${targets.length} objects onto the build plate.` : "Settled onto the build plate.");
      }

      // Centres the selection on the build plate (X0, Y0) and settles it.
      // A multi-object selection or a group is treated as ONE unit for the X/Y
      // move — the combined bounding box straddles the origin, so objects keep
      // their positions relative to each other rather than collapsing onto one
      // point. Settling afterwards stays per-object, matching settleSelected()
      // above, so each part still rests flush on the plate rather than being
      // offset by whichever object happens to be tallest.
      function centreSelected() {
        const targets = selected.filter(o => !o.userData.isSketch);
        if (!targets.length) return banner("⚠️ Select one or more objects to centre on the plate.");
        const box = new THREE.Box3();
        targets.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
        if (!isFinite(box.min.x)) return;
        const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
        targets.forEach(o => { o.position.x -= cx; o.position.y -= cy; });
        targets.forEach(o => {
          const b = new THREE.Box3().setFromObject(o);
          if (isFinite(b.min.z)) o.position.z -= b.min.z;
        });
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(targets.length > 1 ? `Centred ${targets.length} objects on the plate.` : "Centred on the plate.");
      }

      function cloneObject(src, offset = 25) {
        const c = withoutXray(() => deepClone(src, g => g.clone()));
        c.traverse(o => { delete o.userData.msId; });    // a copy is a new object, not the same one twice
        c.position.x += offset;
        return c;
      }

      // ── Group / Ungroup / Merge ─────────────────────────────────────────────
      // Group: bundle the selected objects under one container so they move, copy
      // and delete as a single unit (reversible). Ungroup: dissolve it back into
      // its members. Merge: fuse selected solids into one mesh via boolean union
      // (not reversible except by undo).
      function groupSelected() {
        if (selected.length < 2) { banner("Select two or more objects to group."); return; }
        detachGroupPivot();

        const grp = new THREE.Group();
        grp.userData.isGroup = true;
        grp.name = "Group " + (objects.filter(o => o.userData.isGroup).length + 1);

        // Centre the group on the members so its gizmo pivot is sensible.
        const box = new THREE.Box3();
        selected.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
        const centre = new THREE.Vector3(); box.getCenter(centre);
        grp.position.copy(centre);
        scene.add(grp); grp.updateMatrixWorld(true);

        const members = [...selected];
        members.forEach(o => {
          attachKeepWorld(o, grp);
          objects = objects.filter(x => x !== o);   // members live inside the group now
        });
        objects.push(grp);

        selectOnly(grp);
        saveHistory(); updateStatus();
        banner(`Grouped ${members.length} objects.`);
      }

      // Ungroup does two things: it dissolves a group into its members, and it
      // splits a single mesh that is really several loose, non-touching pieces
      // (typical of an imported OBJ/3MF/STL scan or assembly) into one object per
      // piece, each keeping its place in the scene.
      function ungroupSelected() {
        const groups = selected.filter(o => o.userData.isGroup);
        const meshes = selected.filter(o => !o.userData.isGroup && !o.userData.isSketch &&
          o.geometry && o.geometry.attributes && o.geometry.attributes.position);
        if (groups.length === 0 && meshes.length === 0) {
          banner("Select a group to ungroup, or a model made of separate parts to split.");
          return;
        }
        detachGroupPivot();

        let freed = [];
        groups.forEach(grp => {
          [...grp.children].forEach(child => {
            attachKeepWorld(child, scene);
            objects.push(child);
            freed.push(child);
          });
          scene.remove(grp);
          objects = objects.filter(o => o !== grp);
        });
        const dissolved = freed.length;

        // Loose parts. Largest piece first so "part 1" is the main body.
        let split = 0, tooMany = 0;
        const MAX_PARTS = 500;
        meshes.forEach(m => {
          let parts = null;
          try { parts = splitDisconnectedShells(m, true); } catch (e) { parts = null; }
          if (!parts) return;
          if (parts.length > MAX_PARTS) { tooMany = parts.length; return; }
          const tris = (p) => p.geometry.attributes.position.count;
          parts.sort((a, b) => tris(b) - tris(a));
          const base = (m.userData && m.userData.name) || m.name || '';
          scene.remove(m);
          objects = objects.filter(o => o !== m);
          parts.forEach((p, i) => {
            p.userData.name = base ? base + ' \u2013 part ' + (i + 1) : 'Part ' + (i + 1);
            scene.add(p); p.updateMatrixWorld(true);
            objects.push(p);
            freed.push(p);
          });
          split += parts.length;
        });

        if (!freed.length) {
          banner(tooMany
            ? `\u26a0\ufe0f That model has ${tooMany} loose pieces \u2014 too many to split into separate objects (limit ${MAX_PARTS}).`
            : "Nothing to ungroup \u2014 it's one connected piece.");
          return;
        }

        selected = freed;
        refreshSelectionVisual();
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(split && !dissolved ? `Split into ${split} separate parts.`
             : split ? `Ungrouped and split into ${freed.length} objects.`
             : `Ungrouped into ${freed.length} objects.`);
      }

      // Fuse all selected solids into a single mesh (chained boolean union).
      function mergeSelected() {
        const solids = selected.filter(o => !o.userData.isSketch && !o.userData.isGroup && o.geometry);
        if (solids.length < 2) { banner("Select two or more solids to merge."); return; }
        detachGroupPivot();
        banner("Merging solids…");

        setTimeout(() => {
          try {
            const CSG = window.CSGEngine;
            let acc = CSG.fromMesh(solids[0]);
            for (let i = 1; i < solids.length; i++) {
              acc = acc.union(CSG.fromMesh(solids[i]));
            }
            const merged = csgToRecenteredMesh(acc, solids[0].material.clone());
            merged.castShadow = true; merged.receiveShadow = true;

            solids.forEach(s => { scene.remove(s); });
            objects = objects.filter(o => !solids.includes(o));
            scene.add(merged); objects.push(merged);

            selectOnly(merged);
            saveHistory(); updateStatus(); updateFloatingHUD();
            banner(`Merged ${solids.length} solids into one.`);
          } catch (err) {
            console.error(err); banner("⚠️ Merge failed — try nudging the solids so they overlap, or merge fewer at once.");
          }
        }, 30);
      }

      function duplicateSelected() {
        if (!selected.length) { banner("Nothing selected to duplicate."); return; }
        detachGroupPivot();
        const copies = selected.map(s => cloneObject(s, 25));
        objects.forEach(o => setEmissive(o, 0x000000));
        copies.forEach(c => { scene.add(c); objects.push(c); });
        selected = copies;
        refreshSelectionVisual();
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(copies.length > 1 ? `Duplicated ${copies.length} objects.` : "Duplicated.");
      }

      let mirrorKeepOriginal = false;

      // Mirror an object's geometry across a plane through its own centre, along the
      // given world axis. We flip that coordinate of every vertex and reverse the
      // triangle winding so faces still point outward (otherwise the solid renders
      // inside-out). With "keep original" on, a mirrored copy is added alongside.
      function mirrorGeometryInPlace(mesh, axis) {
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone();
        const pos = g.attributes.position;
        const arr = pos.array;
        const ai = axis === 'x' ? 0 : axis === 'y' ? 1 : 2;
        // flip the axis coordinate on every vertex
        for (let i = 0; i < pos.count; i++) arr[i*3 + ai] = -arr[i*3 + ai];
        // reverse winding per triangle (swap vertices 2 and 3) so faces stay outward
        for (let i = 0; i < pos.count; i += 3) {
          for (let k = 0; k < 3; k++) {
            const a = (i+1)*3 + k, b = (i+2)*3 + k;
            const tmp = arr[a]; arr[a] = arr[b]; arr[b] = tmp;
          }
        }
        pos.needsUpdate = true;
        // carry vertex colours if present (swap the same way)
        if (g.attributes.color) {
          const col = g.attributes.color.array;
          for (let i = 0; i < pos.count; i += 3) {
            for (let k = 0; k < 3; k++) {
              const a = (i+1)*3 + k, b = (i+2)*3 + k;
              const tmp = col[a]; col[a] = col[b]; col[b] = tmp;
            }
          }
          g.attributes.color.needsUpdate = true;
        }
        g.computeVertexNormals();
        mesh.geometry.dispose();
        mesh.geometry = g;
      }

      function mirrorSelected(axis) {
        const targets = selected.filter(o => o.geometry && !o.userData.isSketch);
        if (!targets.length) { banner("Select a solid to mirror."); return; }
        detachGroupPivot();

        if (mirrorKeepOriginal) {
          // Add mirrored copies, keep originals; mirror the copy's local geometry and
          // reflect its position across the selection's centre on that axis.
          const centre = new THREE.Vector3();
          const box = new THREE.Box3(); targets.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
          box.getCenter(centre);
          const ai = axis === 'x' ? 'x' : axis === 'y' ? 'y' : 'z';
          const copies = targets.map(s => {
            const c = cloneObject(s, 0);
            mirrorGeometryInPlace(c, axis);
            c.position[ai] = 2 * centre[ai] - s.position[ai];  // reflect position across centre
            return c;
          });
          objects.forEach(o => setEmissive(o, 0x000000));
          copies.forEach(c => { scene.add(c); objects.push(c); });
          selected = copies;
        } else {
          targets.forEach(s => mirrorGeometryInPlace(s, axis));
        }
        refreshSelectionVisual();
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(mirrorKeepOriginal ? `Added mirrored copy across ${axis.toUpperCase()}.` : `Mirrored across ${axis.toUpperCase()}.`);
      }

      // ═══════════════════════════════════════════════════════════════════════
      //   NEW MODELING TOOLS  (shell, chamfer, array, align, smooth, revolve, loft)
      // ═══════════════════════════════════════════════════════════════════════

      // Helper: register a finished mesh in the scene as a normal solid.
      function registerSolid(mesh, selectIt) {
        mesh.castShadow = true; mesh.receiveShadow = true;
        scene.add(mesh); objects.push(mesh);
        if (selectIt) { objects.forEach(o => setEmissive(o, 0x000000)); selected = [mesh]; setEmissive(mesh, 0x12100e); attachGizmoTarget(mesh); }
      }

      // Helper: pull a mesh's triangles into world space as [{x,y,z}×3] arrays.
      function meshWorldTris(mesh) {
        mesh.updateMatrixWorld(true);
        const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = g.attributes.position, m = mesh.matrixWorld, tris = [];
        for (let i = 0; i < pos.count; i += 3) tris.push([
          V3().fromBufferAttribute(pos, i).applyMatrix4(m),
          V3().fromBufferAttribute(pos, i+1).applyMatrix4(m),
          V3().fromBufferAttribute(pos, i+2).applyMatrix4(m)
        ]);
        return tris;
      }

      // ── SHELL / HOLLOW ──────────────────────────────────────────────────────
      // Turn a solid into a wall of the given thickness by making an inner copy,
      // shrunk along its own vertex normals, then subtracting it (CSG) from the
      // original. This is the key orthotics operation — a scanned solid becomes a
      // wearable shell. Returns to the caller via CSG boolean.
      function shellSelected(thickness) {
        const mesh = selected.find(o => o.geometry && !o.userData.isSketch);
        if (!mesh) return banner("⚠️ Select a solid to shell/hollow.");
        if (!(thickness > 0)) return banner("⚠️ Enter a wall thickness > 0.");
        banner("Hollowing out — this can take a moment on detailed meshes…");
        setTimeout(() => {
          try {
            mesh.updateMatrixWorld(true);
            const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
            const pos = g.attributes.position;
            const sc = (mesh.scale.x + mesh.scale.y + mesh.scale.z) / 3;
            const t = thickness / sc;

            // Build the INNER cavity surface.
            //
            // The previous version pushed each TRIANGLE along its own face normal
            // independently. That produces a disconnected soup of triangles — the
            // shared corners come apart — and a BSP solver can't subtract a
            // non-manifold soup, which is why hollowing produced spikes and
            // fragments. The inner surface has to stay a CLOSED mesh.
            //
            // So: weld the vertices, average a normal per welded vertex, and move
            // each one inward. Connectivity is preserved exactly, so the result is
            // still closed. Sharp corners are the known weak spot — a vertex whose
            // faces disagree strongly would over-travel — so the offset is damped
            // by how much its faces agree.
            const key = (x, y, z) => Math.round(x*1e4)+'_'+Math.round(y*1e4)+'_'+Math.round(z*1e4);
            const vmap = new Map();      // key -> index into uniq
            const uniq = [];             // {p, n, w}
            const tri = [];              // triples of uniq indices
            {
              const a2 = new THREE.Vector3(), b2 = new THREE.Vector3(), c2 = new THREE.Vector3();
              const fn = new THREE.Vector3();
              for (let i = 0; i < pos.count; i += 3) {
                a2.fromBufferAttribute(pos, i); b2.fromBufferAttribute(pos, i+1); c2.fromBufferAttribute(pos, i+2);
                fn.crossVectors(b2.clone().sub(a2), c2.clone().sub(a2));
                const area = fn.length() * 0.5;
                if (area < 1e-12) continue;               // skip degenerate faces
                fn.normalize();
                const ids = [a2, b2, c2].map(v => {
                  const k = key(v.x, v.y, v.z);
                  let id = vmap.get(k);
                  if (id === undefined) {
                    id = uniq.length;
                    vmap.set(k, id);
                    uniq.push({ p: v.clone(), n: new THREE.Vector3(), w: 0 });
                  }
                  // area-weighted normal accumulation
                  uniq[id].n.addScaledVector(fn, area);
                  uniq[id].w += area;
                  return id;
                });
                tri.push(ids);
              }
            }
            if (!tri.length) throw new Error('that mesh has no usable faces');
            // Offset each welded vertex inward along its averaged normal.
            const shrunk = uniq.map(v => {
              const nn = v.n.clone().normalize();
              return v.p.clone().addScaledVector(nn, -t);
            });
            const innerVerts = [];
            tri.forEach(([ia, ib, ic]) => {
              const A = shrunk[ia], B = shrunk[ib], C = shrunk[ic];
              // Reverse winding so the cavity's surface faces inward.
              innerVerts.push(A.x,A.y,A.z, C.x,C.y,C.z, B.x,B.y,B.z);
            });
            const innerGeo = new THREE.BufferGeometry();
            innerGeo.setAttribute('position', new THREE.Float32BufferAttribute(innerVerts, 3));
            innerGeo.computeVertexNormals();
            const innerMesh = new THREE.Mesh(innerGeo, mesh.material.clone());
            innerMesh.applyMatrix4(mesh.matrixWorld);
            innerMesh.updateMatrixWorld(true);

            // If the walls are thicker than the part, the offset surface turns
            // itself inside out. Catch that here rather than handing the solver
            // geometry it will turn into confetti.
            {
              const ip = innerGeo.attributes.position;
              let vol = 0;
              const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
              for (let i = 0; i < ip.count; i += 3) {
                p0.fromBufferAttribute(ip, i); p1.fromBufferAttribute(ip, i+1); p2.fromBufferAttribute(ip, i+2);
                vol += p0.dot(p1.clone().cross(p2)) / 6;
              }
              const bbox = new THREE.Box3().setFromObject(mesh);
              const s = bbox.getSize(new THREE.Vector3());
              const outerVol = s.x * s.y * s.z;
              if (Math.abs(vol) < outerVol * 0.002) {
                throw new Error('walls that thick would close the cavity — try a thinner wall');
              }
            }

            // No boolean needed. A hollow solid IS its outer surface plus an
            // inward-facing inner surface — two closed shells in one mesh, which
            // is exactly what a slicer reads as a hollow part.
            //
            // Subtracting with the BSP engine was measurably worse: with both
            // input meshes verified closed (0 open edges each), the subtract still
            // returned 3 open edges on a cube and 512 on a sphere. Concatenating
            // the two surfaces is watertight by construction and far faster.
            const outPos = [];
            {
              const op = g.attributes.position;
              for (let i2 = 0; i2 < op.count; i2++) {
                outPos.push(op.getX(i2), op.getY(i2), op.getZ(i2));
              }
              const ipos = innerGeo.attributes.position;
              for (let i2 = 0; i2 < ipos.count; i2++) {
                outPos.push(ipos.getX(i2), ipos.getY(i2), ipos.getZ(i2));
              }
            }
            const outGeo = new THREE.BufferGeometry();
            outGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3));
            // The whole hollowing pass above works in the mesh's own LOCAL space
            // (matching how its vertex-welding and wall-thickness math was
            // written and verified), so outGeo's vertices are still local at
            // this point -- not yet transformed by the object's position,
            // rotation or scale. Baking matrixWorld in now, once, converts the
            // finished shell to world space before anything downstream treats
            // it as if it already were: recenterMeshTransform() computes a
            // fresh mesh's centre from whatever frame its geometry is in, and
            // without this the result would be centred in the ORIGINAL
            // object's local frame, e.g. near (0,0,0) for a primitive whose own
            // geometry starts there — moving the hollowed part to the origin
            // instead of leaving it where the solid was.
            outGeo.applyMatrix4(mesh.matrixWorld);
            outGeo.computeVertexNormals();

            // Sanity check: a valid shell has clearly MORE triangles than the solid
            // (outer walls + inner walls). If the boolean collapsed, bail cleanly
            // rather than replacing the good solid with a broken one.
            if (outGeo.attributes.position.count < pos.count) {
              banner("⚠️ Shell failed on this mesh — try a smaller thickness, or Smooth it first.");
              return;
            }

            const shelled = new THREE.Mesh(outGeo, mesh.material.clone());
            shelled.material.side = THREE.DoubleSide;
            recenterMeshTransform(shelled);
            scene.remove(mesh); objects = objects.filter(o => o !== mesh);
            transformControl.detach();
            registerSolid(shelled, true);
            saveHistory(); updateStatus(); updateFloatingHUD();
            banner(`Hollowed to a ${thickness} mm shell.`);
          } catch (e) { console.error(e); banner("⚠️ Shell failed on this mesh — try a smaller thickness or lower detail."); }
        }, 30);
      }


      // ── ARRAY / PATTERN ─────────────────────────────────────────────────────
      // Linear: N copies spaced by (dx,dy,dz) mm. Circular: N copies revolved
      // around the world Z axis through the selection centre.
      function arrayLinear(count, dx, dy, dz) {
        // Array works on solids AND baked sketch layers (so you can lay out a row or
        // grid of holes/perforations to cut later).
        const targets = selected.filter(o => o.geometry || o.userData.isSketch);
        if (!targets.length) return banner("⚠️ Select a solid or a sketch to repeat.");
        if (count < 2) return banner("⚠️ Count must be 2 or more.");
        detachGroupPivot();
        const made = [];
        targets.forEach(src => {
          for (let i = 1; i < count; i++) {
            const c = cloneObject(src, 0);
            c.position.x = src.position.x + dx * i;
            c.position.y = src.position.y + dy * i;
            c.position.z = src.position.z + dz * i;
            made.push(c);
          }
        });
        objects.forEach(o => setEmissive(o, 0x000000));
        made.forEach(c => { scene.add(c); objects.push(c); });
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Linear array — added ${made.length} cop${made.length===1?'y':'ies'}.`);
      }

      // A custom rotation centre for circular array, set by picking a point in the
      // viewport. null = use the object's own centre.
      let arrayCentrePoint = null;
      let arrayPickingCentre = false;   // true while waiting for a centre-point click

      function arrayCircular(count) {
        const targets = selected.filter(o => o.geometry || o.userData.isSketch);
        if (!targets.length) return banner("⚠️ Select a solid or a sketch to repeat.");
        if (count < 2) return banner("⚠️ Count must be 2 or more.");
        detachGroupPivot();

        // Rotation centre: the picked point if the user set one, otherwise the true
        // centre of the selected geometry's bounding box (NOT the object's transform
        // origin, which for a baked sketch sits at the plane origin, not the shape).
        let centre;
        if (arrayCentrePoint) {
          centre = arrayCentrePoint.clone();
        } else {
          const box = new THREE.Box3();
          targets.forEach(o => { o.updateMatrixWorld(true); box.expandByObject(o); });
          centre = new THREE.Vector3(); box.getCenter(centre);
        }

        const made = [];
        targets.forEach(src => {
          // Pivot each copy about `centre` in the XY plane (around world Z). We work
          // from the copy's own bounding-box centre so the shape orbits correctly even
          // when its transform origin is elsewhere (the sketch-on-plane case).
          src.updateMatrixWorld(true);
          const srcBox = new THREE.Box3().setFromObject(src);
          const srcCentre = new THREE.Vector3(); srcBox.getCenter(srcCentre);
          const rel = srcCentre.clone().sub(centre);   // offset of the shape from the pivot
          for (let i = 1; i < count; i++) {
            const ang = (Math.PI * 2 / count) * i;
            const c = cloneObject(src, 0);
            const cos = Math.cos(ang), sin = Math.sin(ang);
            // where the copy's shape-centre should land after rotating about the pivot
            const newX = centre.x + rel.x * cos - rel.y * sin;
            const newY = centre.y + rel.x * sin + rel.y * cos;
            // shift the copy by (new shape centre − old shape centre), then spin it
            c.position.x += (newX - srcCentre.x);
            c.position.y += (newY - srcCentre.y);
            c.rotateZ(ang);   // spin the copy to match its new orientation
            made.push(c);
          }
        });
        objects.forEach(o => setEmissive(o, 0x000000));
        made.forEach(c => { scene.add(c); objects.push(c); });
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Circular array — added ${made.length} cop${made.length===1?'y':'ies'}${arrayCentrePoint ? ' around your picked point' : ''}.`);
      }

      // Enter "pick a rotation centre" mode: the next viewport click sets the point.
      function beginArrayCentrePick() {
        arrayPickingCentre = true;
        currentMode = 'array_pick_centre';
        banner("Click a point on your object to set the rotation centre.");
      }

      // ── ALIGN / DISTRIBUTE ──────────────────────────────────────────────────
      // Align the selected objects on an axis: min / centre / max face.
      function alignSelected(axis, mode) {
        const targets = selected.filter(o => o.geometry && !o.userData.isSketch);
        if (targets.length < 2) return banner("⚠️ Select 2 or more objects to align.");
        detachGroupPivot();
        const ai = axis; // 'x'|'y'|'z'
        const boxes = targets.map(o => { o.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(o); return { o, b }; });
        let target;
        if (mode === 'min') target = Math.min(...boxes.map(x => x.b.min[ai]));
        else if (mode === 'max') target = Math.max(...boxes.map(x => x.b.max[ai]));
        else target = boxes.reduce((s,x)=>s+(x.b.min[ai]+x.b.max[ai])/2,0)/boxes.length; // centre
        boxes.forEach(({o,b}) => {
          let cur;
          if (mode === 'min') cur = b.min[ai];
          else if (mode === 'max') cur = b.max[ai];
          else cur = (b.min[ai]+b.max[ai])/2;
          o.position[ai] += (target - cur);
        });
        refreshSelectionVisual(); attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Aligned ${targets.length} objects on ${axis.toUpperCase()} (${mode}).`);
      }

      // Distribute: even spacing between object centres along an axis.
      function distributeSelected(axis) {
        const targets = selected.filter(o => o.geometry && !o.userData.isSketch);
        if (targets.length < 3) return banner("⚠️ Select 3 or more objects to distribute.");
        detachGroupPivot();
        const ai = axis;
        const items = targets.map(o => { o.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(o); return { o, c: (b.min[ai]+b.max[ai])/2 }; });
        items.sort((p,q) => p.c - q.c);
        const first = items[0].c, last = items[items.length-1].c;
        const step = (last - first) / (items.length - 1);
        items.forEach((it, i) => { const targetC = first + step * i; it.o.position[ai] += (targetC - it.c); });
        refreshSelectionVisual(); attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(`Distributed ${targets.length} objects evenly on ${axis.toUpperCase()}.`);
      }

      // ── MESH SMOOTHING (Laplacian) ──────────────────────────────────────────
      // Average each vertex toward the mean of its neighbours, softening bumps and
      // scan noise. Operates on a welded copy so shared edges move together, then
      // writes the smoothed positions back to the (non-indexed) render geometry.
      function smoothSelected(iterations, strength) {
        const mesh = selected.find(o => o.geometry && !o.userData.isSketch);
        if (!mesh) return banner("⚠️ Select a solid to smooth.");
        banner("Smoothing…");
        setTimeout(() => {
          try {
            const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
            const pos = g.attributes.position;
            const n = pos.count;
            // Weld vertices by position so we can find neighbours across triangles.
            const keyOf = (i) => `${pos.getX(i).toFixed(3)},${pos.getY(i).toFixed(3)},${pos.getZ(i).toFixed(3)}`;
            const map = new Map();     // key -> unique id
            const ids = new Int32Array(n);
            const uniq = [];           // id -> {x,y,z}
            for (let i = 0; i < n; i++) {
              const k = keyOf(i);
              let id = map.get(k);
              if (id === undefined) { id = uniq.length; map.set(k, id); uniq.push(new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i))); }
              ids[i] = id;
            }
            // adjacency from triangle edges
            const adj = uniq.map(() => new Set());
            for (let i = 0; i < n; i += 3) {
              const a = ids[i], b = ids[i+1], c = ids[i+2];
              adj[a].add(b); adj[a].add(c); adj[b].add(a); adj[b].add(c); adj[c].add(a); adj[c].add(b);
            }
            const s = Math.max(0, Math.min(1, strength));
            for (let it = 0; it < iterations; it++) {
              const next = uniq.map(v => v.clone());
              for (let u = 0; u < uniq.length; u++) {
                const nb = adj[u]; if (!nb.size) continue;
                const avg = new THREE.Vector3();
                nb.forEach(j => avg.add(uniq[j]));
                avg.multiplyScalar(1 / nb.size);
                next[u].lerp(avg, s);
              }
              for (let u = 0; u < uniq.length; u++) uniq[u].copy(next[u]);
            }
            // write back
            for (let i = 0; i < n; i++) { const v = uniq[ids[i]]; pos.setX(i, v.x); pos.setY(i, v.y); pos.setZ(i, v.z); }
            pos.needsUpdate = true;
            g.computeVertexNormals();
            if (mesh.geometry !== g) { mesh.geometry.dispose(); mesh.geometry = g; }
            saveHistory(); updateStatus();
            banner(`Smoothed (${iterations} pass${iterations>1?'es':''}).`);
          } catch (e) { console.error(e); banner("⚠️ Smoothing failed on this mesh."); }
        }, 30);
      }

      // ── REVOLVE (lathe a sketch profile around an axis) ─────────────────────
      // Takes the most recent baked sketch (or the active sketch profile) and spins
      // its 2D outline around the sketch's local V (vertical) axis to make a solid
      // of revolution — heel cups, sockets, cylindrical posts, etc.
      function revolveSketch(segmentsCount, degrees, axis, offset) {
        // find a baked sketch layer to revolve
        const sketchGrp = [...selected, ...objects].find(o => o.userData && o.userData.isSketch && o.userData.shapes);
        if (!sketchGrp) return banner("⚠️ Finish a closed sketch first, select it, then Revolve.");
        const shapes = sketchGrp.userData.shapes;
        if (!shapes || !shapes.length) return banner("⚠️ That sketch has no closed profile.");
        try {
          const seg = Math.max(3, Math.min(256, segmentsCount|0));
          const arc = THREE.MathUtils.degToRad(Math.max(10, Math.min(360, degrees)));
          const closed = degrees >= 360;
          const tf = sketchWorldMatrix(sketchGrp);   // sketch-plane → world (recenter-aware)
          const raxis = axis || 'y';
          const off = offset || 0;
          let built = 0;

          shapes.forEach(shape => {
            const pts2d = shape.getPoints(96);
            // Profile lives on the sketch plane (local x = u, y = v). We revolve each
            // point around the chosen local axis line. For a vertical axis the
            // "radius" is the point's distance from x = `off`; for horizontal it's the
            // distance from y = `off`. The axis line lies in the sketch plane, so the
            // swept 3rd dimension is the sketch-plane normal (local +Z).
            const profile = pts2d.map(p => {
              if (raxis === 'y') return { radius: p.x - off, along: p.y };  // spin about vertical line x=off
              return { radius: p.y - off, along: p.x };                     // spin about horizontal line y=off
            });

            const verts = [];
            const ringA = new THREE.Vector3(), ringB = new THREE.Vector3();
            // Build a local point from (radius, along, angle) back into sketch-local
            // 3D coords, then into world with tf.
            const localToWorld = (radius, along, ang) => {
              const cs = Math.cos(ang), sn = Math.sin(ang);
              // rotate the radius vector in the (plane-axis, normal) space
              let lx, ly, lz;
              if (raxis === 'y') { lx = off + radius * cs; ly = along; lz = radius * sn; }
              else               { lx = along;             ly = off + radius * cs; lz = radius * sn; }
              return new THREE.Vector3(lx, ly, lz).applyMatrix4(tf);
            };
            const P = profile.length;
            for (let s = 0; s < seg; s++) {
              const a0 = arc * (s / seg), a1 = arc * ((s+1) / seg);
              for (let i = 0; i < P - 1; i++) {
                const p0 = profile[i], p1 = profile[i+1];
                const v00 = localToWorld(p0.radius, p0.along, a0);
                const v01 = localToWorld(p0.radius, p0.along, a1);
                const v10 = localToWorld(p1.radius, p1.along, a0);
                const v11 = localToWorld(p1.radius, p1.along, a1);
                // two triangles per quad
                verts.push(v00.x,v00.y,v00.z, v10.x,v10.y,v10.z, v11.x,v11.y,v11.z);
                verts.push(v00.x,v00.y,v00.z, v11.x,v11.y,v11.z, v01.x,v01.y,v01.z);
              }
            }
            // Cap the two open ends when it's a partial sweep (fan each end face).
            if (!closed) {
              const capFan = (ang, flip) => {
                for (let i = 1; i < P - 1; i++) {
                  const a = localToWorld(profile[0].radius, profile[0].along, ang);
                  const b = localToWorld(profile[i].radius, profile[i].along, ang);
                  const c = localToWorld(profile[i+1].radius, profile[i+1].along, ang);
                  if (flip) verts.push(a.x,a.y,a.z, c.x,c.y,c.z, b.x,b.y,b.z);
                  else      verts.push(a.x,a.y,a.z, b.x,b.y,b.z, c.x,c.y,c.z);
                }
              };
              capFan(0, false); capFan(arc, true);
            }

            const geo = new THREE.BufferGeometry();
            geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
            geo.computeVertexNormals();
            const mesh = new THREE.Mesh(makeGeometryCSGReady(geo), new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.45, side: THREE.DoubleSide }));
            recenterMeshTransform(mesh);
            registerSolid(mesh, built === 0);
            built++;
          });
          saveHistory(); updateStatus(); updateFloatingHUD();
          banner(`Revolved ${built} profile${built>1?'s':''} (${degrees}° around ${raxis === 'y' ? 'vertical' : 'horizontal'} axis).`);
        } catch (e) { console.error(e); banner("⚠️ Revolve failed — check the profile and axis position."); }
      }

      // ── LOFT (connect two selected sketch profiles) ─────────────────────────
      // Builds a skin between two baked sketch layers by matching their outline
      // points and bridging with quads. Great for tapered transitions/struts.
      // Extract the ordered outer boundary loop of a coplanar face region as a ring
      // of world-space points — the solid-face equivalent of a sketch profile, so we
      // can loft to/from real faces, not just sketches. `pick` is {mesh, seedTri}.
      function faceBoundaryRing(mesh, seedTri) {
        const info = findCoplanarFaceTriangles(mesh, seedTri);
        if (!info) return null;
        mesh.updateMatrixWorld(true);
        const geo = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geo.attributes.position;
        const inc = info.included;
        const keyOf = (p) => `${p.x.toFixed(4)}_${p.y.toFixed(4)}_${p.z.toFixed(4)}`;
        // Count how many included triangles use each undirected edge; boundary edges
        // are used exactly once.
        const edgeCount = new Map(); const edgePts = new Map();
        const vAt = (t,k) => new THREE.Vector3().fromBufferAttribute(pos, t*3+k);
        inc.forEach(t => {
          const v = [vAt(t,0), vAt(t,1), vAt(t,2)];
          for (let e=0;e<3;e++){
            const a=v[e], b=v[(e+1)%3];
            const ka=keyOf(a), kb=keyOf(b); const k = ka<kb ? ka+'|'+kb : kb+'|'+ka;
            edgeCount.set(k, (edgeCount.get(k)||0)+1);
            if (!edgePts.has(k)) edgePts.set(k, [a, b]);
          }
        });
        const boundary = [];
        edgeCount.forEach((c,k)=>{ if (c===1) boundary.push(edgePts.get(k)); });
        if (!boundary.length) return null;
        // Chain boundary edges into an ordered loop.
        const used = new Array(boundary.length).fill(false);
        const ring = [boundary[0][0].clone(), boundary[0][1].clone()]; used[0]=true;
        let guard = 0;
        while (guard++ < boundary.length + 5) {
          const end = ring[ring.length-1];
          let found = -1, flip = false;
          for (let i=0;i<boundary.length;i++){
            if (used[i]) continue;
            if (boundary[i][0].distanceTo(end) < 1e-3) { found=i; flip=false; break; }
            if (boundary[i][1].distanceTo(end) < 1e-3) { found=i; flip=true; break; }
          }
          if (found < 0) break;
          used[found]=true;
          const next = flip ? boundary[found][0] : boundary[found][1];
          if (next.distanceTo(ring[0]) < 1e-3) break; // closed
          ring.push(next.clone());
        }
        // to world space
        return ring.map(p => p.clone().applyMatrix4(mesh.matrixWorld));
      }

      // Resample a closed ring to exactly N evenly-spaced points (arc-length).
      function resampleRing(ring, N) {
        // total perimeter
        const segs = [];
        let total = 0;
        for (let i=0;i<ring.length;i++){ const a=ring[i], b=ring[(i+1)%ring.length]; const d=a.distanceTo(b); segs.push(d); total+=d; }
        if (total < 1e-6) return ring.slice(0, N);
        const out = []; const step = total / N;
        for (let n=0;n<N;n++){
          let target = n * step;
          // walk to the right segment
          let acc = 0; let i=0;
          for (i=0;i<ring.length;i++){ if (acc + segs[i] >= target || i===ring.length-1) break; acc += segs[i]; }
          const a = ring[i], b = ring[(i+1)%ring.length];
          const f = segs[i] > 1e-9 ? (target - acc)/segs[i] : 0;
          out.push(a.clone().lerp(b, Math.max(0, Math.min(1, f))));
        }
        return out;
      }

      function loftSelectedSketches() {
        const N = 80;
        // Gather up to two loft profiles. Priority: picked push/pull faces (solid
        // faces), then selected baked sketch layers. This lets you loft face→face,
        // sketch→sketch, or face→sketch.
        const rings = [];
        // (1) any picked faces from the Push/Pull face picker
        if (pushPullFaceState.faces && pushPullFaceState.faces.length) {
          pushPullFaceState.faces.forEach(f => {
            if (rings.length >= 2) return;
            const seed = (f.included && f.included.size) ? [...f.included][0] : f.triIndex;
            const r = faceBoundaryRing(f.mesh, seed);
            if (r && r.length >= 3) rings.push(resampleRing(r, N));
          });
        }
        // (2) selected baked sketches
        const sketches = selected.filter(o => o.userData && o.userData.isSketch && o.userData.shapes && o.userData.shapes.length);
        sketches.forEach(grp => {
          if (rings.length >= 2) return;
          const shape = grp.userData.shapes[0];
          const tf = sketchWorldMatrix(grp);
          const pts = shape.getSpacedPoints(N);
          rings.push(pts.map(p => new THREE.Vector3(p.x, p.y, 0).applyMatrix4(tf)));
        });

        if (rings.length < 2) return banner("⚠️ Loft needs two profiles — pick two solid faces (Push/Pull tool), or select two sketches, or one of each.");

        try {
          let A = rings[0].slice();
          let B = rings[1].slice();

          // Centroids of each ring, and the loft axis (the line joining them).
          const centroid = (r) => { const c = new THREE.Vector3(); r.forEach(p => c.add(p)); return c.multiplyScalar(1 / r.length); };
          const cA = centroid(A), cB = centroid(B);
          const axis = cB.clone().sub(cA);
          if (axis.lengthSq() < 1e-9) axis.set(0, 1, 0);
          axis.normalize();

          // Signed winding of a ring about the loft axis (viewed along +axis). We use
          // the sum of signed angles swept by successive vertices around the centroid.
          const windingSign = (r, c) => {
            // build an in-plane basis perpendicular to the axis
            let u = new THREE.Vector3(1, 0, 0);
            if (Math.abs(axis.dot(u)) > 0.9) u.set(0, 1, 0);
            u.sub(axis.clone().multiplyScalar(u.dot(axis))).normalize();
            const v = new THREE.Vector3().crossVectors(axis, u).normalize();
            let total = 0;
            for (let i = 0; i < r.length; i++) {
              const p0 = r[i].clone().sub(c), p1 = r[(i + 1) % r.length].clone().sub(c);
              const a0 = Math.atan2(p0.dot(v), p0.dot(u));
              const a1 = Math.atan2(p1.dot(v), p1.dot(u));
              let d = a1 - a0;
              while (d > Math.PI) d -= 2 * Math.PI;
              while (d < -Math.PI) d += 2 * Math.PI;
              total += d;
            }
            return total; // ~ +2π for CCW, -2π for CW about the axis
          };

          // Make both rings wind the SAME way around the axis. If they differ, reverse
          // B — this is what stops the criss-cross "bowtie" skin.
          if (windingSign(A, cA) * windingSign(B, cB) < 0) B.reverse();

          // Now rotate B so its start vertex is angularly aligned with A's start, using
          // the shared in-plane basis (angle match, not just nearest 3D point — more
          // reliable when the two faces are different sizes or offset).
          let u = new THREE.Vector3(1, 0, 0);
          if (Math.abs(axis.dot(u)) > 0.9) u.set(0, 1, 0);
          u.sub(axis.clone().multiplyScalar(u.dot(axis))).normalize();
          const v = new THREE.Vector3().crossVectors(axis, u).normalize();
          const angleOf = (p, c) => { const d = p.clone().sub(c); return Math.atan2(d.dot(v), d.dot(u)); };
          const aStart = angleOf(A[0], cA);
          let bestOff = 0, bestD = Infinity;
          for (let o = 0; o < B.length; o++) {
            let da = Math.abs(angleOf(B[o], cB) - aStart);
            if (da > Math.PI) da = 2 * Math.PI - da;
            if (da < bestD) { bestD = da; bestOff = o; }
          }
          const Bo = B.map((_, i) => B[(i + bestOff) % B.length]);

          const verts = [];
          const push = (p) => verts.push(p.x, p.y, p.z);
          for (let i = 0; i < N; i++) {
            const i2 = (i + 1) % N;
            // two triangles per quad bridging ring A → ring B
            push(A[i]); push(A[i2]); push(Bo[i2]);
            push(A[i]); push(Bo[i2]); push(Bo[i]);
          }
          // Cap both open ends so the loft is a closed solid.
          const capFan = (ring, flip) => { for (let i = 1; i < ring.length - 1; i++) { if (!flip) { push(ring[0]); push(ring[i]); push(ring[i+1]); } else { push(ring[0]); push(ring[i+1]); push(ring[i]); } } };
          capFan(A, false); capFan(Bo, true);
          const geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
          geo.computeVertexNormals();
          const mesh = new THREE.Mesh(makeGeometryCSGReady(geo), new THREE.MeshStandardMaterial({ color: 0xb0b8c8, roughness: 0.45, side: THREE.DoubleSide }));
          recenterMeshTransform(mesh);
          registerSolid(mesh, true);
          saveHistory(); updateStatus(); updateFloatingHUD();
          banner("Lofted a skin between the two profiles.");
        } catch (e) { console.error(e); banner("⚠️ Loft failed — try two simple, similar profiles."); }
      }

      function copySelected() {
        if (!selected.length) { banner("Nothing selected to copy."); return; }
        detachGroupPivot();
        clipboard = selected.map(s => cloneObject(s, 0));
        if (selected.length > 1) attachGizmoToSelection();
        banner(clipboard.length > 1 ? `Copied ${clipboard.length} objects.` : "Copied.");
      }

      function cutSelected() {
        if (!selected.length) { banner("Nothing selected to cut."); return; }
        detachGroupPivot();
        clipboard = selected.map(s => cloneObject(s, 0));
        const n = selected.length;
        selected.forEach(s => scene.remove(s));
        objects = objects.filter(o => !selected.includes(o));
        selected = []; transformControl.detach();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(n > 1 ? `Cut ${n} objects.` : "Cut.");
      }

      function pasteClipboard() {
        if (!clipboard || !clipboard.length) { banner("Clipboard is empty."); return; }
        detachGroupPivot();
        const pasted = clipboard.map(src => {
          const c = cloneObject(src, 20);   // offset so it doesn't overlap the original
          c.position.z += 20;
          return c;
        });
        objects.forEach(o => setEmissive(o, 0x000000));
        pasted.forEach(c => { scene.add(c); objects.push(c); });
        selected = pasted;
        refreshSelectionVisual();
        attachGizmoToSelection();
        saveHistory(); updateStatus(); updateFloatingHUD();
        banner(pasted.length > 1 ? `Pasted ${pasted.length} objects.` : "Pasted.");
      }

      function restoreStateFromSnapshot(snapshot) {
        const idOf = (o) => o.userData.msId;
        const picked = selected.map(idOf), before = new Set(objects.map(idOf));
        xrayClearAll();
        detachGroupPivot();
        transformControl.detach(); selected = [];
        clearPushPullFaceHighlight();
        const editing = activeTool === 'fillet' && filletState.mesh && idOf(filletState.mesh);
        resetFillet();
        // Parts this step didn't touch stay as they are. The ones that did change
        // still share geometry with what's on the graphics card where they can.
        const now = new Map(objects.map(o => [idOf(o), o])), stay = new Set();
        snapshot.forEach(s => { const o = now.get(idOf(s)); if (o && sameObject(o, s)) stay.add(o); });
        const live = new Map();
        objects.forEach(o => {
          if (stay.has(o)) return;
          scene.remove(o);
          o.traverse(c => { if (c.geometry) live.set(snapshotGeometry(c.geometry), c.geometry); });
        });
        const reuse = (snap) => {
          const g = live.get(snap);
          if (g) { live.delete(snap); return g; }
          const copy = snap.clone();
          _geoSnaps.set(copy, { sig: geometrySignature(copy), snap });
          return copy;
        };
        objects = snapshot.map(s => {
          const o = now.get(idOf(s));
          if (stay.has(o)) return o;
          const made = deepClone(s, reuse); scene.add(made); return made;
        });
        // Keep hold of what was selected; if that has gone, take what came back.
        if (['select', 'slice', 'mold'].includes(activeTool)) {
          selected = objects.filter(o => picked.includes(idOf(o)));
          if (!selected.length) selected = objects.filter(o => !before.has(idOf(o)));
        }
        refreshSelectionVisual();
        if (activeTool === 'slice' && sliceState.armed) transformControl.attach(sliceState.planeHelper);
        else attachGizmoToSelection();
        if (editing) {                    // stay on the same part so more edges can be picked
          const same = objects.find(o => idOf(o) === editing);
          if (same) { selected = [same]; beginFilletEdgePicking(); }
        }
        updateStatus(); updateFloatingHUD();
      }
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


      // ── Commands ─────────────────────────────────────────────────────────────
      // What the menus and the keyboard shortcuts run. One entry per command, so
      // a menu item, its shortcut and its button always do the same thing.
      const click = (id) => document.getElementById(id).click();
      const _tool = (t) => () => { if (activeTool !== t) setActiveTool(t); };
      const _gizmo = (id) => () => { if (activeTool !== 'select' && activeTool !== 'slice') setActiveTool('select'); click(id); };

      // Esc backs out one step at a time: what you're in the middle of, then the
      // tool, then the selection.
      function stepBack() {
        if (transformControl.dragging) return;
        if (_layFlatArmed) return disarmLayFlat('Lay flat cancelled.');
        if (currentMode === 'measure' && (measureState.p1 || measureState.p2)) { clearMeasure(); return banner('Measurement cleared.'); }
        if (activeTool === 'fillet' && filletState.picked.size) return click('bld-fillet-clear');
        if (activeTool !== 'select') return setActiveTool('select');
        if (selected.length) clearSelection();
      }

      // Arrow keys move the selection across the plate as you see it on screen.
      function nudge(right, away, up) {
        return (e) => {
          if (!selected.length || transformControl.dragging || !['select', 'slice', 'mold'].includes(activeTool)) return false;
          const step = (e && e.shiftKey ? 10 : 1), d = new THREE.Vector3(0, 0, up * step);
          if (right || away) {
            const v = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0);      // the camera's right
            const x = Math.abs(v.x) >= Math.abs(v.y) ? new THREE.Vector3(Math.sign(v.x) || 1, 0, 0) : new THREE.Vector3(0, Math.sign(v.y), 0);
            d.copy(right ? x.multiplyScalar(right * step) : new THREE.Vector3(-x.y, x.x, 0).multiplyScalar(away * step));
          }
          const o = selected.length > 1 && groupPivot ? groupPivot : selected[0];
          o.position.add(d); o.updateMatrixWorld(true);
          if (moveGizmoTarget === o) { movePivot.position.copy(o.position); movePivotLastPos.copy(o.position); movePivot.updateMatrixWorld(); }
          updateFloatingHUD(); invalidate();
          saveHistorySoon();
        };
      }

      const COMMANDS = {
        undo: triggerUndo, redo: triggerRedo, history: () => msHistory.toggle(),
        cut: cutSelected, copy: copySelected, paste: pasteClipboard,
        duplicate: duplicateSelected, delete: deleteSelected,
        selectAll: selectAllObjects, selectNone: clearSelection, deselect: stepBack,
        invertSelection() {
          const rest = objects.filter(o => !selected.includes(o));
          clearSelection(); selected = rest;
          refreshSelectionVisual(); attachGizmoToSelection(); updateStatus(); updateFloatingHUD();
        },
        group: groupSelected, ungroup: ungroupSelected, merge: mergeSelected,
        drop: settleSelected, centre: centreSelected,
        open: () => click('bld-dropzone'),
        save: () => { saveSession(); banner('Saved on this device.'); },
        export: () => openExportModel(),
        add: () => openBuilderDialog('shapes'),
        newScene,
        toolSelect: _tool('select'), toolSketch: _tool('sketch'), toolPushpull: _tool('pushpull'), toolSculpt: _tool('sculpt'),
        toolSlice: _tool('slice'), toolFillet: _tool('fillet'), toolMold: _tool('mold'), toolPaint: _tool('paint'), toolMeasure: _tool('measure'),
        gizmoMove: _gizmo('gizmo-translate'), gizmoRotate: _gizmo('gizmo-rotate'), gizmoScale: _gizmo('gizmo-scale'),
        nudgeLeft: nudge(-1, 0, 0), nudgeRight: nudge(1, 0, 0), nudgeUp: nudge(0, 1, 0), nudgeDown: nudge(0, -1, 0), raise: nudge(0, 0, 1), lower: nudge(0, 0, -1),
        frameSel: () => frameObjects(selected.length ? selected : null), frameAll: () => frameObjects(null),
        viewFront: () => setStandardView('front'), viewRight: () => setStandardView('right'), viewTop: () => setStandardView('top'), viewIso: () => setStandardView('iso'),
        sectionView: openSectionPanel,
        xray: () => { setXray(!getXray()); banner(getXray() ? 'Parts around your selection turn see-through.' : 'Parts around your selection stay solid.'); },
        panel: () => msLayout.toggleSide(), shortcuts: () => openShortcuts(),
        // For ticks and greyed-out items in the menus
        state: () => ({
          selected: selected.length, clipboard: !!(clipboard && clipboard.length), section: section.on, xray: xrayEnabled,
          canUndo: activeTool === 'sketch' || historyIndex > 0, canRedo: activeTool === 'sketch' || historyIndex < historyTimeline.length - 1,
          multi: multiSelectMode, mirrorKeep: mirrorKeepOriginal, faceSnap: snapEnabled, centreSnap: centerSnapEnabled
        })
      };
      window.ms3D = COMMANDS;
      Object.assign(Keys.run.model, COMMANDS);
      Object.assign(Keys.run.sketch, { active: () => currentMode === 'sketching' });
      Keys.list('sketch').forEach(a => { Keys.run.sketch[a.id] = () => setSketchTool(a.id); });

      // Start again. The undo history is kept, so a slip can still be put right.
      async function newScene() {
        if (objects.length && !await msAsk({ title: 'Start a new scene?', text: 'This clears everything on the plate, including the auto-saved copy. You can still undo it until you close the app.', yes: 'Start new', danger: true })) return;
        setActiveTool('select');
        detachGroupPivot(); xrayClearAll();
        objects.forEach(o => scene.remove(o));
        objects = []; selected = []; transformControl.detach();
        saveHistory('New scene'); clearSession(); updateStatus(); updateFloatingHUD();
        banner('New scene. Undo brings the old one back.');
      }

      // Keys that belong to what you're drawing, on top of the shared shortcuts.
      function onKeyDown(e) {
        if (e.defaultPrevented || Keys.scopeNow() !== 'model') return;
        if (currentMode === 'sketching') {
          if (e.key === 'Escape') { finishSketchPath(); return; }
          // Undo works even while the size box has the focus.
          if (e.ctrlKey || e.metaKey) {
            if (Keys.is('model', 'undo', e)) { e.preventDefault(); sketchUndo(); return; }
            if (Keys.is('model', 'redo', e)) { e.preventDefault(); sketchRedo(); return; }
          }
          if (e.key === 'Enter' && !/^(INPUT|TEXTAREA|BUTTON)$/.test(e.target.tagName)) { if (!finishSketchPath()) bakeSketch(); }
        }
      }
      // ── Tool rail: switch active tool and show only the relevant panels ──
      let activeTool = 'select';
      // Which sidebar sections are visible for each tool. Shared sections
      // (layers, extrude, import/export, workspace) always stay available.
      const TOOL_PANELS = {
        sketch: ['sketch-panel', 'layer-panel'],
        sculpt: ['sec-sculpt', 'sec-smooth'],
        pushpull: ['layer-panel', 'sec-extrude', 'sec-revolve', 'sec-loft'],
        slice:  ['sec-slice'],
        mold:   ['sec-mold'],
        fillet: ['sec-fillet'],
        paint: ['sec-paint'],
        measure: ['sec-measure']
      };
      // While the Select tool is active, the sidebar shows one of these four
      // groups depending on which tab is chosen — instead of dumping every
      // section on screen at once.
      const TAB_PANELS = {
        select: ['sec-select-mini', 'sec-align'],
        create: ['sec-primitives', 'sec-shapes', 'sec-mylib', 'sec-text3d', 'sec-img3d', 'sec-photo3d', 'sec-qr3d', 'sec-revolve', 'sec-loft'],
        edit:   ['sec-combine', 'sec-booleans', 'sec-mirror', 'sec-shell', 'sec-array', 'sec-smooth', 'sec-snapping'],
        ie:     ['sec-saves', 'sec-printcheck', 'sec-import', 'sec-export', 'sec-session']
      };
      // Select is the resting tab again now that it holds the object browser.
      let activePanelTab = 'select';
      const ALL_PANELS = ['sec-select-mini','sec-primitives','sec-shapes','sec-mylib','sec-text3d','sec-img3d','sec-qr3d','sec-booleans','sec-fillet','sec-paint','sec-sculpt','sketch-panel','layer-panel','sec-extrude','sec-slice','sec-import','sec-export','sec-printcheck','sec-saves','sec-session','sec-snapping','sec-mirror','sec-combine','sec-measure','sec-photo3d','sec-shell','sec-array','sec-align','sec-smooth','sec-revolve','sec-loft','sec-mold'];

      function setActivePanelTab(tab) {
        activePanelTab = tab;
        document.querySelectorAll('#side-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
        // Looking at another panel should NOT cancel the tool you're using. This
        // used to call setActiveTool('select'), so glancing at Edit mid-sketch
        // dropped you out of the sketch tool and its tab vanished from the bar —
        // which read as tabs disappearing at random. The tool stays active and
        // keeps its tab; only picking a different tool changes it.
        const visible = TAB_PANELS[tab] || [];
        ALL_PANELS.forEach(id => {
          const el = document.getElementById(id);
          if (el) el.style.display = visible.includes(id) ? '' : 'none';
        });
        const title = document.getElementById('panel-title');
        if (title) title.textContent = { select:'Objects', create:'Create', edit:'Edit', ie:'Files' }[tab] || 'Panel';
      }

      // Nice display names for the dynamic tool tab.
      const TOOL_TAB_LABEL = { sketch: 'Sketch', sculpt: 'Sculpt', pushpull: 'Push/Pull', slice: 'Slice', mold: 'Mould', fillet: 'Round', paint: 'Paint', measure: 'Measure' };

      function setActiveTool(tool) {
        activeTool = tool;
        document.getElementById('floating-hud').dataset.tool = tool;

        // Rail button highlight (skip the multi-select toggle, which isn't a tool)
        document.querySelectorAll('#tool-rail button[data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));

        // Dynamic tool tab: when a real tool is active, reveal a tab for it next to
        // Edit and mark it active (instead of the tool silently taking over whatever
        // main tab was selected). Picking Select hides the tool tab again.
        const toolTab = document.getElementById('tool-tab');
        if (toolTab) {
          if (tool === 'select') {
            // Keep the label showing the last real tool used — the tab is hidden
            // now, but when it reappears it should not flash a generic "Tool".
            toolTab.style.display = 'none';
            document.querySelectorAll('#side-tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === activePanelTab));
          } else {
            toolTab.textContent = TOOL_TAB_LABEL[tool] || tool;
            toolTab.style.display = '';
            document.querySelectorAll('#side-tabs button').forEach(b => b.classList.toggle('active', b === toolTab));
          }
        }

        // Show/hide sidebar sections
        const visible = tool === 'select' ? (TAB_PANELS[activePanelTab] || []) : (TOOL_PANELS[tool] || []);
        ALL_PANELS.forEach(id => { const el = document.getElementById(id); if (el) el.style.display = visible.includes(id) ? '' : 'none'; });

        // Leaving sketch/sculpt/slice cleanly resets their transient state
        if (tool !== 'sketch') {
          document.getElementById('sketch-tools').style.display = 'none';
          hideDimOverlay();
          if (currentMode === 'sketching' || currentMode === 'arm_plane') {
            activeSketch.gridVisual.visible = false;
            finishSketchPath(); emptyGroup(activeSketch.visualizerGroup);
          }
        }
        if (tool !== 'sculpt') {
          const stg = document.getElementById('bld-sculpt-toggle');
          stg.classList.remove('active');
          stg.textContent = 'Arm sculpting brush';
          if (sculptBrush.ring) sculptBrush.ring.visible = false;
        }
        if (tool !== 'slice') {
          sliceState.armed = false; sliceState.planeHelper.visible = false;
          const sa = document.getElementById('bld-slice-arm'); if (sa) sa.classList.remove('active');
        }
        if (tool !== 'fillet') {
          resetFillet();
        }
        if (tool !== 'measure') { clearMeasure(); clearMeasureHover(); }
        if (tool !== 'pushpull') { clearPushPullFaceHighlight(); }

        // Panel title + contextual footer tip per tool
        const TITLES = { select: 'Select', sketch: 'Sketch', sculpt: 'Sculpt', pushpull: 'Push / Pull', slice: 'Slice / Cut', mold: 'Mould / cast', fillet: 'Round edges', paint: 'Paint', measure: 'Measure' };
        const TAB_TITLES = { select: 'Select', create: 'Create', edit: 'Edit', ie: 'Import / Export' };
        const TIPS = {
          select: 'Tap to select. Drag the arrows, or type exact numbers in the bar.',
          sketch: 'Tap a surface, draw a closed shape, then press Finish.',
          sculpt: 'Arm the brush, then drag across a surface to add or carve.',
          pushpull: 'Tap a flat face or pick a sketch, set the distance, then Apply.',
          slice: 'Arm the plane, dial in the cut, then perform the slice.',
          mold: 'Select a solid, pick a mould type, then generate.',
          fillet: 'Tap edges, or a face for all its edges. Set the size, then Apply.',
          paint: 'Pick a colour, then click the model to paint it.',
          measure: 'Click two points to measure the distance between them.'
        };
        const pt = document.getElementById('panel-title');
        if (pt) pt.textContent = tool === 'select' ? (TAB_TITLES[activePanelTab] || 'Select') : (TITLES[tool] || tool);
        const ft = document.getElementById('bld-footer-tip'); if (ft) ft.textContent = TIPS[tool] || '';

        // Set the interaction mode
        if (tool === 'select') { currentMode = 'select'; banner('Select — tap an object to move, turn or resize it.'); }
        else if (tool === 'sketch') {
          transformControl.detach(); selected = [];
          if (activeSketch.segments.length) {         // pick up an unfinished drawing
            currentMode = 'sketching'; activeSketch.gridVisual.visible = true;
            document.getElementById('sketch-tools').style.display = 'block';
            setSketchTool(activeSketch.tool || 'line');
          } else { currentMode = 'arm_plane'; renderSegments(); banner('Sketch — tap the grid or a flat face to draw on it.'); }
        }
        else if (tool === 'sculpt') {
          currentMode = 'select'; // arms only when the brush button is pressed
          transformControl.detach(); selected = [];
          banner("Sculpt — arm the brush, then drag a surface.");
        }
        else if (tool === 'slice') { currentMode = 'select'; banner("Slice — select a solid, arm the plane, then perform slice."); }
        else if (tool === 'mold') {
          // Selection must stay live and clickable: the mold is generated from
          // whatever solid you have selected, so this behaves like Select.
          currentMode = 'select';
          banner('Mould — select a solid, choose the type, then Generate.');
        }
        else if (tool === 'fillet') {
          currentMode = 'select';
          transformControl.detach();
          beginFilletEdgePicking();
          banner(filletState.mesh ? 'Round edges — tap an edge, or a face for all the edges around it.' : 'Round edges — tap a solid to start.');
        }
        else if (tool === 'paint') {
          currentMode = 'select';
          transformControl.detach();
          banner("Paint — pick a colour, then click the model.");
        }
        else if (tool === 'measure') {
          currentMode = 'measure';
          transformControl.detach();
          selected = [];
          banner("Measure — click a point, then a second point, to see the distance between them.");
        }
        else if (tool === 'pushpull') {
          currentMode = 'select'; transformControl.detach();
          const sketches = objects.filter(o => o.userData.isSketch);
          if (sketches.length === 0) banner('Push / pull — tap a flat face on a solid. Shift-tap for more.');
          else banner('Push / pull — tap a flat face, or pick a finished sketch, then Apply.');
        }

        updateStatus(); updateFloatingHUD(); renderHistoryPanel();
      }

      // Shows the field group that matches the active gizmo mode and fills every
      // group from the selected object, so switching Move/Rotate/Scale instantly
      // reveals position (mm), roll/pitch/yaw (°), or size (mm) respectively.
      function updateFloatingHUD() {
        const hud = document.getElementById('floating-hud');
        // these tools use the bar whether or not anything is selected
        const own = ['fillet', 'paint', 'slice', 'pushpull'].includes(activeTool) || (activeTool === 'sketch' && currentMode === 'sketching');
        if (selected.length === 0) { hud.style.display = own ? 'flex' : 'none'; return; }
        hud.style.display = 'flex';
        // With 2+ objects, the gizmo drives the pivot — reflect the pivot's transform.
        const obj = (selected.length > 1 && groupPivot) ? groupPivot : selected[0];

        const mode = (transformControl && transformControl.getMode) ? transformControl.getMode() : 'translate';
        const moveG = document.getElementById('hud-move');
        const rotG  = document.getElementById('hud-rotate');
        const scaleG= document.getElementById('hud-scale');
        moveG.style.display  = mode === 'translate' ? 'flex' : 'none';
        rotG.style.display   = mode === 'rotate'    ? 'flex' : 'none';
        scaleG.style.display = mode === 'scale'     ? 'flex' : 'none';

        // Position (world mm)
        const setIf = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
        setIf('hud-pos-x', obj.position.x.toFixed(1));
        setIf('hud-pos-y', obj.position.y.toFixed(1));
        setIf('hud-pos-z', obj.position.z.toFixed(1));

        // Rotation as roll (X) / pitch (Y) / yaw (Z) in degrees
        setIf('hud-rot-x', Math.round(THREE.MathUtils.radToDeg(obj.rotation.x)));
        setIf('hud-rot-y', Math.round(THREE.MathUtils.radToDeg(obj.rotation.y)));
        setIf('hud-rot-z', Math.round(THREE.MathUtils.radToDeg(obj.rotation.z)));

        // Size (world-aligned bounding box, mm) — sketches have no meaningful size
        if (!obj.userData.isSketch && obj.geometry && obj.geometry.attributes.position) {
          const sz = new THREE.Vector3(); new THREE.Box3().setFromObject(obj).getSize(sz);
          setIf('hud-size-x', sz.x.toFixed(1));
          setIf('hud-size-y', sz.y.toFixed(1));
          setIf('hud-size-z', sz.z.toFixed(1));
        }
      }

      function applyHUDSize() {
        if(selected.length===0 || selected[0].userData.isSketch) return;
        const obj = selected[0];
        const gBox = new THREE.Box3().setFromBufferAttribute(obj.geometry.attributes.position);
        const sz = new THREE.Vector3(); gBox.getSize(sz);
        const tx=parseFloat(document.getElementById('hud-size-x').value), ty=parseFloat(document.getElementById('hud-size-y').value), tz=parseFloat(document.getElementById('hud-size-z').value);
        if(tx>0 && sz.x>0) obj.scale.x = tx/sz.x; if(ty>0 && sz.y>0) obj.scale.y = ty/sz.y; if(tz>0 && sz.z>0) obj.scale.z = tz/sz.z;
        saveHistory(); banner("Size applied.");
      }

      // Live edit of position / rotation fields — typing moves the object immediately.
      function bindHudLiveFields() {
        const posMap = { 'hud-pos-x':'x', 'hud-pos-y':'y', 'hud-pos-z':'z' };
        Object.entries(posMap).forEach(([id, axis]) => {
          document.getElementById(id).oninput = (e) => {
            if (selected.length === 0) return;
            const v = parseFloat(e.target.value); if (isNaN(v)) return;
            const o = selected.length > 1 && groupPivot ? groupPivot : selected[0];
            o.position[axis] = v; o.updateMatrixWorld(true);
            if (moveGizmoTarget === o) { movePivot.position.copy(o.position); movePivotLastPos.copy(o.position); movePivot.updateMatrixWorld(); }
          };
        });
        const rotMap = { 'hud-rot-x':'x', 'hud-rot-y':'y', 'hud-rot-z':'z' };
        Object.entries(rotMap).forEach(([id, axis]) => {
          document.getElementById(id).oninput = (e) => {
            if (selected.length === 0) return;
            const v = parseFloat(e.target.value); if (isNaN(v)) return;
            const o = selected.length > 1 && groupPivot ? groupPivot : selected[0];
            o.rotation[axis] = THREE.MathUtils.degToRad(v); o.updateMatrixWorld(true);
          };
        });
        // Commit position/rotation changes to history on blur/Enter
        ['hud-pos-x','hud-pos-y','hud-pos-z','hud-rot-x','hud-rot-y','hud-rot-z'].forEach(id => {
          const el = document.getElementById(id);
          el.onchange = () => { if (selected.length) saveHistory(); };
          el.onkeydown = (e) => { if (e.key === 'Enter') el.blur(); };
        });
      }

      function setupDOMEvents() {
        // Undo/redo for the 3D scene. When the Paint studio is on screen a
        // capture-phase handler (wired near the Paint module) intercepts these
        // first and routes them to the artwork history instead.
        document.getElementById('bld-undo').onclick = triggerUndo;
        document.getElementById('bld-redo').onclick = triggerRedo;

        // Tool rail
        document.getElementById('tool-add').onclick = () => { if (activeTool !== 'select') setActiveTool('select'); openBuilderDialog('shapes'); };
        document.querySelectorAll('#tool-rail button[data-tool]').forEach(b => { b.onclick = () => setActiveTool(b.dataset.tool); });

        function setGizmoMode(mode, btnId) {
          transformControl.setMode(mode);
          // While the slice plane is armed the gizmo belongs to the plane, so
          // switching Move/Rotate must keep it there rather than snapping back to
          // the object — otherwise Rotate would spin the model instead of the cut.
          if (sliceState.armed && sliceState.planeHelper) {
            moveGizmoTarget = null;
            transformControl.attach(sliceState.planeHelper);
            ['gizmo-translate','gizmo-rotate','gizmo-scale'].forEach(id => document.getElementById(id).classList.toggle('active', id === btnId));
            updateFloatingHUD();
            return;
          }
          const target = (selected.length > 1 && groupPivot) ? groupPivot : selected[0];
          if (target) attachGizmoTarget(target);
          ['gizmo-translate','gizmo-rotate','gizmo-scale'].forEach(id => document.getElementById(id).classList.toggle('active', id === btnId));
          updateFloatingHUD();   // swap which field group is shown
        }
        document.getElementById('gizmo-translate').onclick=()=>setGizmoMode('translate','gizmo-translate');
        document.getElementById('gizmo-rotate').onclick=()=>setGizmoMode('rotate','gizmo-rotate');
        document.getElementById('gizmo-scale').onclick=()=>setGizmoMode('scale','gizmo-scale');
        const aspBtn = document.getElementById('gizmo-aspect');
        if (aspBtn) aspBtn.onclick = () => {
          aspectLock3D = !aspectLock3D;
          aspBtn.classList.toggle('active', aspectLock3D);
          banner(aspectLock3D ? 'Lock ratio on — even scaling and square sketches. (Or hold Shift.)' : 'Lock ratio off.');
        };
        document.getElementById('hud-apply-size').onclick=applyHUDSize;
        bindHudLiveFields();

        document.querySelectorAll('.bld-prim').forEach(b => b.onclick = () => {
          let g, t=b.dataset.prim;
          // Higher default tessellation so shapes read as smooth, and so they hold up
          // when scaled up. Spheres/cylinders/cones especially benefit from more
          // segments; the box is subdivided so it takes fillets and sculpting well.
          if(t==='box') g=new THREE.BoxGeometry(20,20,20,24,24,24); else if(t==='cylinder') g=new THREE.CylinderGeometry(10,10,25,96,32);
          else if(t==='sphere') g=new THREE.SphereGeometry(12,96,64); else if(t==='cone') g=new THREE.ConeGeometry(10,25,96,32);
          else if(t==='wedge') g=makeWedgeGeometry(20,20,20);
          // These are all authored with their natural "height" along Y; stand
          // them up so height runs along Z, the app's vertical axis.
          g.rotateX(Math.PI / 2);

          g = makeGeometryCSGReady(g);
          let m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({color:0xb0b8c8, roughness:0.38, metalness:0.05})); m.castShadow=true; m.receiveShadow=true;
          // Sit it exactly on the build plate (the old fixed height left the cube
          // floating 2 mm up and the cylinder/cone sunk 0.5 mm into the plate).
          g.computeBoundingBox(); m.position.z = -g.boundingBox.min.z;
          // Record what this started as. makeGeometryCSGReady() returns a plain
          // BufferGeometry, so the original type is gone by the time anything
          // wants to label it — the object browser included.
          if (activeTool !== 'select') setActiveTool('select');
          placeNewSolid(m, { box:'Cube', cylinder:'Cylinder', sphere:'Sphere', cone:'Cone', wedge:'Wedge' }[t] || 'Object');
        });

        document.getElementById('bld-boolean-subtract').onclick = () => executeAutoBoolean('subtract');
        document.getElementById('bld-boolean-intersect').onclick = () => executeAutoBoolean('intersect');
        document.getElementById('bld-boolean-split').onclick = () => executeAutoBoolean('split');

        // Round / bevel edges
        document.querySelectorAll('#fillet-profile .toggle-btn, #t3-fillet-profile button').forEach(b => b.onclick = () => {
          filletState.profile = b.dataset.fprof;
          document.querySelectorAll('[data-fprof]').forEach(x => x.classList.toggle('active', x.dataset.fprof === filletState.profile));
          document.getElementById('bld-fillet-rad-lbl').textContent = filletIsChamfer() ? 'Bevel size' : 'Radius';
          filletPicksChanged();
        });
        document.getElementById('bld-fillet-run').onclick = filletPickedEdges;
        document.getElementById('bld-fillet-clear').onclick = clearFilletPicks;
        document.getElementById('bld-fillet-all').onclick = pickAllFilletEdges;
        document.querySelectorAll('#fillet-pickmode .toggle-btn').forEach(b => b.onclick = () => {
          document.querySelectorAll('#fillet-pickmode .toggle-btn').forEach(x => x.classList.toggle('active', x === b));
          filletPickOpts.connected = b.dataset.fpm === 'connected';
          document.getElementById('fillet-tol-row').style.display = filletPickOpts.connected ? '' : 'none';
        });
        document.getElementById('fillet-tol').oninput = (e) => {
          filletPickOpts.tol = +e.target.value;
          document.getElementById('fillet-tol-val').textContent = e.target.value;
        };
        document.getElementById('bld-fillet-rad').oninput = (e) => {
          document.getElementById('bld-fillet-rad-val').textContent = parseFloat(e.target.value).toFixed(1) + ' mm';
          if (filletState.mesh) { updateFilletCount(); scheduleFilletPreview(); }
        };

        // ── Paint tool wiring ──
        const paintColorInput = document.getElementById('paint-color');
        const paintHexInput = document.getElementById('paint-hex');
        const setPaintColor = (hex) => {
          hex = hex.trim();
          if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return;
          paintColor = hex;
          paintColorInput.value = hex;
          paintHexInput.value = hex.toUpperCase();
        };
        paintColorInput.oninput = (e) => setPaintColor(e.target.value);
        paintHexInput.oninput = (e) => { if (/^#[0-9a-fA-F]{6}$/.test(e.target.value.trim())) setPaintColor(e.target.value); };

        document.querySelectorAll('#paint-mode .toggle-btn').forEach(b => {
          b.onclick = () => {
            paintMode = b.dataset.pmode;
            document.querySelectorAll('#paint-mode .toggle-btn').forEach(x => x.classList.remove('active'));
            b.classList.add('active');
            const brushOpts = document.getElementById('paint-brush-opts');
            if (brushOpts) brushOpts.style.display = paintMode === 'brush' ? '' : 'none';
            document.getElementById('paint-hint').textContent =
              paintMode === 'object' ? 'Object mode — click any solid to recolour the whole thing.'
              : paintMode === 'face' ? 'Face mode — click a face to flood just that surface.'
              : 'Brush mode — click and drag across the surface to paint freehand.';
          };
        });

        document.getElementById('paint-brush-size').oninput = (e) => {
          paintBrushSize = parseFloat(e.target.value);
          document.getElementById('paint-brush-val').textContent = e.target.value + " mm";
        };
        document.getElementById('paint-opacity').oninput = (e) => {
          paintOpacity = parseFloat(e.target.value) / 100;
          document.getElementById('paint-opacity-val').textContent = e.target.value + "%";
        };

        // Preset swatches (a practical clinical/material palette + primaries).
        const PAINT_SWATCHES = ['#4CC4D6','#E0A84A','#5EC98A','#E0685F','#8A9BB8','#B7E36A','#C77DFF','#F5F5F5',
                                '#2B6CB0','#D69E2E','#276749','#9B2C2C','#1A202C','#718096','#DD6B20','#000000'];
        const swWrap = document.getElementById('paint-swatches');
        PAINT_SWATCHES.forEach(hex => {
          const sw = document.createElement('button');
          sw.style.cssText = `width:100%; aspect-ratio:1; border-radius:5px; border:1px solid var(--line); background:${hex}; cursor:pointer; padding:0;`;
          sw.title = hex;
          sw.onclick = () => setPaintColor(hex);
          swWrap.appendChild(sw);
        });

        document.getElementById('paint-reset').onclick = () => {
          const targets = selected.length ? selected.filter(o => o.geometry && !o.userData.isSketch) : [];
          if (!targets.length) { banner("Select an object first, or click one with Paint to reset it."); return; }
          targets.forEach(resetObjectColor);
          saveHistory(); banner("Reset to default grey.");
        };

        const sculptToggle = document.getElementById('bld-sculpt-toggle');
        sculptToggle.onclick = () => {
          if (currentMode === 'sculpt') {
            currentMode = 'select';
            sculptToggle.classList.remove('active');
            sculptToggle.textContent = 'Arm sculpting brush';
            if (sculptBrush.ring) sculptBrush.ring.visible = false;
            banner("Sculpt brush disarmed.");
          } else {
            currentMode = 'sculpt';
            transformControl.detach();
            selected = [];
            sculptToggle.classList.add('active');
            sculptToggle.textContent = 'Disarm brush';
            banner("Sculpt brush active — drag across a surface.");
          }
          updateStatus();
        };

        document.getElementById('sculpt-add-btn').onclick = () => {
          sculptBrush.type = 'add';
          document.getElementById('sculpt-add-btn').classList.add('active');
          document.getElementById('sculpt-rem-btn').classList.remove('active');
        };
        document.getElementById('sculpt-rem-btn').onclick = () => {
          sculptBrush.type = 'remove';
          document.getElementById('sculpt-rem-btn').classList.add('active');
          document.getElementById('sculpt-add-btn').classList.remove('active');
        };

        document.getElementById('bld-sculpt-rad').oninput = (e) => {
          sculptBrush.radius = parseFloat(e.target.value);
          document.getElementById('bld-sculpt-rad-val').textContent = e.target.value + " mm";
        };
        document.getElementById('bld-sculpt-str').oninput = (e) => {
          sculptBrush.intensity = parseFloat(e.target.value);
          document.getElementById('bld-sculpt-str-val').textContent = e.target.value;
        };
        document.getElementById('bld-sculpt-subdivide').onclick = subdivideSelected;

        document.getElementById('bld-plane-arm').onclick = () => { currentMode='arm_plane'; transformControl.detach(); hideDimOverlay(); banner('Tap the grid or a flat face to draw on it.'); };
        
        document.querySelectorAll('.bld-sketch-tool').forEach(b => { b.onclick = () => setSketchTool(b.dataset.stool); });
        document.getElementById('t3-sketch-done').onclick = finishSketchPath;
        document.getElementById('t3-sketch-finish').onclick = bakeSketch;
        document.getElementById('sk-round-all').onclick = roundAllCorners;
        document.getElementById('bld-sketch-bake').onclick = bakeSketch;

        // Sketch snapping controls
        const skSnapPoints = document.getElementById('sk-snap-points');
        if (skSnapPoints) skSnapPoints.onchange = e => { sketchSnap.points = e.target.checked; };
        const skSnapAngle = document.getElementById('sk-snap-angle');
        if (skSnapAngle) skSnapAngle.onchange = e => {
          sketchSnap.angle = e.target.checked;
          document.getElementById('sk-snap-angle-row').style.display = e.target.checked ? '' : 'none';
        };
        const skSnapAngleStep = document.getElementById('sk-snap-angle-step');
        if (skSnapAngleStep) skSnapAngleStep.onchange = e => { sketchSnap.angleStep = parseInt(e.target.value) || 15; };
        const skSnapGrid = document.getElementById('sk-snap-grid');
        if (skSnapGrid) skSnapGrid.onchange = e => {
          sketchSnap.grid = e.target.checked;
          document.getElementById('sk-snap-grid-row').style.display = e.target.checked ? '' : 'none';
        };
        const skSnapGridSize = document.getElementById('sk-snap-grid-size');
        if (skSnapGridSize) skSnapGridSize.oninput = e => {
          sketchSnap.gridSize = parseInt(e.target.value) || 5;
          document.getElementById('sk-snap-grid-val').textContent = e.target.value + ' mm';
        };

        // Corner-fillet radius: keep slider and exact box in sync.
        const skFilletSlider = document.getElementById('sk-fillet-rad');
        skFilletSlider.oninput = (e) => { document.getElementById('sk-fillet-rad-val').textContent = e.target.value + ' mm'; };

        // Dimension box: Enter commits, Esc cancels the shape. For the rectangle,
        // Tab hops width → height; Enter from either field builds the shape.
        const dimInput  = document.getElementById('dim-entry-input');
        const dimInput2 = document.getElementById('dim-entry-input2');
        [dimInput, dimInput2].forEach(inp => {
          // Tapping the field (on mobile especially) selects its contents so the
          // shown value can be typed over immediately.
          inp.addEventListener('focus', () => { setTimeout(() => inp.select(), 0); });
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
              e.preventDefault(); e.stopPropagation();
              commitTypedDimension();
            } else if (e.key === 'Escape') {
              e.preventDefault(); e.stopPropagation();
              activeSketch.tempPoints = []; activeSketch.arcStage = 0;
              renderSegments(); hideDimOverlay();
            } else if (e.key === 'Tab' && inp === dimInput && dimInput2.style.display !== 'none') {
              e.preventDefault(); dimInput2.focus(); dimInput2.select();
            }
          });
        });
        // Push / Pull: keep slider and exact-value input in sync
        const exhSlider = document.getElementById('bld-exh');
        const exactInput = document.getElementById('pushpull-exact');
        exhSlider.oninput = (e) => {
          document.getElementById('bld-exh-val').textContent = e.target.value + " mm";
          if (exactInput) exactInput.value = e.target.value;
        };
        if (exactInput) exactInput.oninput = (e) => {
          const v = parseFloat(e.target.value);
          if (!isNaN(v)) { document.getElementById('bld-exh-val').textContent = v + " mm"; if (v >= 1 && v <= 100) exhSlider.value = v; }
        };
        document.querySelectorAll('#pushpull-dir .toggle-btn, #t3-pp-dir button').forEach(b => {
          b.onclick = () => {
            pushDir = b.dataset.dir;
            document.querySelectorAll('#pushpull-dir .toggle-btn, #t3-pp-dir button').forEach(x => x.classList.toggle('active', x.dataset.dir === pushDir));
          };
        });
        document.getElementById('bld-extrude-btn').onclick = () => {
          if (pushPullFaceState.faces.length) {
            const depth = Math.abs(parseFloat(document.getElementById('bld-exh').value) || 15);
            const signedDepth = pushDir === 'push' ? -depth : depth;
            // Apply to each picked face. Re-find each face's seed triangle by its
            // stored plane just before applying, because pushing one face rebuilds
            // that mesh's geometry and invalidates triangle indices for the rest.
            const faces = [...pushPullFaceState.faces];
            let count = 0;
            faces.forEach(f => {
              try {
                let seed = f.triIndex;
                if (f.planeNormal) {
                  const found = findSeedTriByPlane(f.mesh, f.planeNormal, f.planeConst);
                  if (found >= 0) seed = found;
                }
                const res = applyFacePushPull(f.mesh, seed, signedDepth);
                if (res) count++;
              } catch (err) { console.error('push/pull face failed', err); }
            });
            clearPushPullFaceHighlight();
            saveHistory(); updateStatus(); updateFloatingHUD();
            banner(`${pushDir === 'push' ? 'Pushed in' : 'Pulled out'} ${count} face${count!==1?'s':''} by ${depth} mm.`);
          } else {
            extrudeSelectedSketch();
          }
        };

        // ── Slice tool ────────────────────────────────────────────────
        document.getElementById('bld-slice-arm').onclick = armSlice;
        // Mold tool
        const moldGo = document.getElementById('bld-mold-go');
        if (moldGo) moldGo.onclick = generateMold;
        [['mold-wall','mold-wall-val',' mm'], ['mold-sprue','mold-sprue-val',' mm'],
         ['mold-peg','mold-peg-val',' mm'], ['mold-clear','mold-clear-val',' mm'],
         ['mold-peglen','mold-peglen-val','\u00d7']]
          .forEach(([id, valId, suffix]) => {
            const el = document.getElementById(id), out = document.getElementById(valId);
            if (!el || !out) return;
            const upd = () => { out.textContent = el.value + suffix; };
            el.oninput = upd; upd();
          });
        document.getElementById('bld-slice-run').onclick = performSlice;
        // Touching a tilt slider clears any hand-rotation, so the sliders take back
        // control rather than appearing dead after the plane has been dragged round.
        document.getElementById('slice-rx').oninput = e => { sliceState.customNormal = null; sliceState.rotX = parseFloat(e.target.value); document.getElementById('slice-rx-val').textContent = e.target.value + "°"; };
        document.getElementById('slice-ry').oninput = e => { sliceState.customNormal = null; sliceState.rotY = parseFloat(e.target.value); document.getElementById('slice-ry-val').textContent = e.target.value + "°"; };
        document.getElementById('slice-rz').oninput = e => { sliceState.customNormal = null; sliceState.rotZ = parseFloat(e.target.value); document.getElementById('slice-rz-val').textContent = e.target.value + "°"; };
        document.getElementById('slice-off').oninput = e => { sliceState.offset = parseFloat(e.target.value); document.getElementById('slice-off-val').textContent = e.target.value + " mm"; };
        [['slice-keep-both','both'],['slice-keep-pos','positive'],['slice-keep-neg','negative']].forEach(([id,val]) => {
          document.getElementById(id).onclick = () => { sliceState.keep = val; ['slice-keep-both','slice-keep-pos','slice-keep-neg'].forEach(x=>document.getElementById(x).classList.remove('active')); document.getElementById(id).classList.add('active'); };
        });

        // ── Import ────────────────────────────────────────────────────
        const dropzone = document.getElementById('bld-dropzone');
        const fileInput = document.getElementById('bld-file-input');
        dropzone.onclick = () => fileInput.click();
        fileInput.onchange = e => { Array.from(e.target.files).forEach(f => importFile(f)); fileInput.value = ''; };
        ['dragenter','dragover'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.add('dragover'); }));
        ['dragleave','drop'].forEach(ev => dropzone.addEventListener(ev, e => { e.preventDefault(); dropzone.classList.remove('dragover'); }));
        dropzone.addEventListener('drop', e => { if (e.dataTransfer.files.length) Array.from(e.dataTransfer.files).forEach(f => importFile(f)); });

        // ── Image → 3D ────────────────────────────────────────────────
        const img3dZone = document.getElementById('bld-img3d-dropzone');
        const img3dInput = document.getElementById('bld-img3d-input');
        const loadImg3d = (file, all) => {
          // Several pictures at once means several views of one object.
          const pics = Array.from(all || []).filter(f => f.type.startsWith('image/'));
          if (pics.length > 1) { openBuilderDialog('photos'); addPhotos(pics); return; }
          lastImage3DFile = file;
          importImageTo3D(file);
        };
        // Mode toggle: outline (silhouette stamp) vs relief (brightness as height).
        const relOpts = document.getElementById('img3d-relief-opts');
        document.querySelectorAll('#img3d-mode .toggle-btn').forEach(btn => {
          btn.onclick = () => {
            document.querySelectorAll('#img3d-mode .toggle-btn').forEach(x => x.classList.toggle('active', x === btn));
            if (relOpts) relOpts.style.display = btn.dataset.mode === 'relief' ? '' : 'none';
          };
        });
        [['img3d-relief','img3d-relief-val',' mm'], ['img3d-base','img3d-base-val',' mm'],
         ['img3d-res','img3d-res-val',''], ['img3d-rsmooth','img3d-rsmooth-val',''],
         ['img3d-flatten','img3d-flatten-val','%']].forEach(([id,valId,suffix]) => {
          const el = document.getElementById(id), out = document.getElementById(valId);
          if (!el || !out) return;
          const upd = () => { out.textContent = el.value + suffix; };
          el.oninput = upd; upd();
        });
        img3dZone.onclick = () => img3dInput.click();
        img3dInput.onchange = e => { if (e.target.files.length) loadImg3d(e.target.files[0], e.target.files); img3dInput.value = ''; };
        ['dragenter','dragover'].forEach(ev => img3dZone.addEventListener(ev, e => { e.preventDefault(); img3dZone.classList.add('dragover'); }));
        ['dragleave','drop'].forEach(ev => img3dZone.addEventListener(ev, e => { e.preventDefault(); img3dZone.classList.remove('dragover'); }));
        img3dZone.addEventListener('drop', e => { if (e.dataTransfer.files.length) loadImg3d(e.dataTransfer.files[0], e.dataTransfer.files); });
        document.getElementById('bld-img3d-regen').onclick = () => {
          if (lastImage3DFile) importImageTo3D(lastImage3DFile);
          else banner("Load an image first.");
        };

        wirePhotos();

        // Show/hide toggles for the Image and Text panels: users can collapse them
        // to keep the sidebar tidy, or open them to set up options before importing.
        // 3D Text, Image → 3D and Shell each used to carry their own
        // small show/hide button next to the standard section chevron, so those
        // headers showed two controls that did the same thing. They now collapse
        // from the header like every other section, and the helper that drove the
        // old buttons has gone with them.

        const img3dSize = document.getElementById('img3d-size');
        img3dSize.oninput = e => { document.getElementById('img3d-size-val').textContent = e.target.value + " mm"; };
        const img3dDepth = document.getElementById('img3d-depth');
        img3dDepth.oninput = e => { document.getElementById('img3d-depth-val').textContent = e.target.value + " mm"; };
        const img3dThresh = document.getElementById('img3d-thresh');
        img3dThresh.oninput = e => { document.getElementById('img3d-thresh-val').textContent = e.target.value; };
        const img3dDetail = document.getElementById('img3d-detail');
        img3dDetail.oninput = e => { document.getElementById('img3d-detail-val').textContent = e.target.value + " px"; };
        const img3dSmooth = document.getElementById('img3d-smooth');
        img3dSmooth.oninput = e => { document.getElementById('img3d-smooth-val').textContent = e.target.value; };
        document.querySelectorAll('#img3d-polarity .toggle-btn').forEach(b => {
          b.onclick = () => {
            document.querySelectorAll('#img3d-polarity .toggle-btn').forEach(x => x.classList.remove('active'));
            b.classList.add('active');
          };
        });

        // ── 3D Text ───────────────────────────────────────────────────
        // ── Named save states ────────────────────────────────────────────────
        // A full snapshot of the 3D scene under a name you choose, so you can get
        // back to a specific agreed version rather than stepping through undo.
        function svRender(list) {
          const box = document.getElementById('sv-list');
          if (!box) return;
          if (!list || !list.length) {
            box.innerHTML = '<div class="pc-row"><span class="pc-detail">No saved versions yet.</span></div>';
            return;
          }
          box.innerHTML = '';
          list.forEach(rec => {
            const row = document.createElement('div');
            row.className = 'pc-row';
            row.style.justifyContent = 'space-between';
            const age = (() => {
              const s = Math.round((Date.now() - rec.savedAt) / 1000);
              if (s < 60) return 'just now';
              if (s < 3600) return Math.round(s/60) + ' min ago';
              if (s < 86400) return Math.round(s/3600) + ' hr ago';
              return new Date(rec.savedAt).toLocaleDateString();
            })();
            const info = document.createElement('div');
            // Built with textContent: rec.name is user-supplied (and can come back from an
            // imported/stored session), so it must never be parsed as HTML.
            const nameEl = document.createElement('b');
            nameEl.textContent = rec.name || 'Untitled';
            const detailEl = document.createElement('span');
            detailEl.className = 'pc-detail';
            detailEl.textContent = age + ' · ' + (rec.count || 0) + ' object' + (rec.count === 1 ? '' : 's');
            info.append(nameEl, document.createElement('br'), detailEl);
            const btns = document.createElement('div');
            btns.style.cssText = 'display:flex; gap:5px; flex-shrink:0;';
            const load = document.createElement('button');
            load.className = 'mini-btn'; load.textContent = 'Open';
            load.onclick = async () => {
              if (objects.length && !await msAsk({ title: 'Open “' + rec.name + '”?', text: 'It replaces what is on the plate now.', yes: 'Open' })) return;
              if (window.closeToolDialog) closeToolDialog();
              Store.getSave(rec.id).then(full => {
                if (!full || !full.data) return banner('⚠️ That version could not be read.');
                restoreSession(full.data);
                banner('Opened "' + rec.name + '".');
              }).catch(() => banner('⚠️ Could not open that version.'));
            };
            const del = document.createElement('button');
            del.className = 'mini-btn danger'; del.textContent = 'Delete';
            del.onclick = async () => {
              if (!await msAsk({ title: 'Delete “' + rec.name + '”?', text: 'This saved version will be gone for good.', yes: 'Delete', danger: true })) return;
              Store.delSave(rec.id).then(svRefresh).catch(() => {});
            };
            btns.append(load, del);
            row.append(info, btns);
            box.appendChild(row);
          });
        }
        function svRefresh() {
          if (!(window.Store && Store.available)) return;
          Store.listSaves().then(svRender).catch(() => {});
          Store.usage().then(u => {
            const el = document.getElementById('sv-usage');
            if (!el || !u || !u.quota) return;
            const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
            el.textContent = 'Using ' + mb(u.used) + ' of about ' + mb(u.quota) + ' available on this device.';
          }).catch(() => {});
        }
        const svSave = document.getElementById('sv-save');
        if (svSave) svSave.onclick = () => {
          if (!(window.Store && Store.available)) return banner('⚠️ This browser cannot store saved versions.');
          if (!objects.length) return banner('⚠️ Nothing to save yet.');
          const field = document.getElementById('sv-name');
          const name = (field && field.value.trim()) || ('Version ' + new Date().toLocaleString());
          const rec = {
            id: 'sv_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7),
            name, savedAt: Date.now(), count: objects.length,
            data: { v: 2, savedAt: Date.now(), objects: serializeScene() }
          };
          Store.putSave(rec)
            .then(() => { if (field) field.value = ''; svRefresh(); banner('Saved "' + name + '".'); })
            .catch(err => { console.error(err); banner('⚠️ Could not save that version.'); });
        };
        svRefresh();

        setupShapeLibrary();

        // ── Mould type switch ─────────────────────────────────────────────────
        // Three different jobs share this panel (see 12-mold-containment.js). Only the
        // settings that apply to the chosen one are shown.
        let moldKind = 'block';
        const MOLD_NOTES = {
          block: 'Print it, clamp it and pour resin, plaster or wax straight in. The app turns your part so it lifts out cleanly.',
          tray: 'One piece with the shape sunk into the top. For flat-backed things: soap, chocolate, candles, badges and tiles. Make several at once with columns and rows.',
          cast: 'Makes a box for pouring your own rubber mould around the part. Good for detailed shapes and undercuts, and for making many copies.'
        };
        function syncMoldKind() {
          const note = document.getElementById('mold-kind-note');
          if (note) note.textContent = MOLD_NOTES[moldKind];
          const show = (id, on) => { document.getElementById(id).style.display = on ? '' : 'none'; };
          ['block', 'cast', 'tray'].forEach(k => show(k + '-opts', k === moldKind));
          show('sprue-opts', moldKind !== 'tray');       // a tray is poured straight in, no funnel
          document.getElementById('bld-mold-go').textContent =
            { block: 'Generate mould', cast: 'Generate silicone mould box', tray: 'Generate tray mould' }[moldKind];
        }
        document.querySelectorAll('#mold-kind .toggle-btn').forEach(b => {
          b.onclick = () => {
            moldKind = b.dataset.kind;
            document.querySelectorAll('#mold-kind .toggle-btn').forEach(x => x.classList.toggle('active', x === b));
            syncMoldKind();
          };
        });
        [['cast-gap','cast-gap-val',' mm'], ['cast-wall','cast-wall-val',' mm'], ['cast-base','cast-base-val',' mm'],
         ['cast-lid','cast-lid-val',' mm'], ['cast-clear','cast-clear-val',' mm'],
         ['tray-wall','tray-wall-val',' mm'], ['tray-floor','tray-floor-val',' mm'], ['tray-cols','tray-cols-val',''], ['tray-rows','tray-rows-val','']]
          .forEach(([id, vid, suf]) => {
            const el = document.getElementById(id), out = document.getElementById(vid);
            if (!el || !out) return;
            const upd = () => { out.textContent = el.value + suf; };
            el.oninput = upd; upd();
          });
        syncMoldKind();
        window.currentMoldKind = () => moldKind;

        // Print check
        const pcRun = document.getElementById('pc-run');
        if (pcRun) pcRun.onclick = () => {
          const num = (id, dflt) => { const e = document.getElementById(id); return e ? (parseFloat(e.value) || dflt) : dflt; };
          banner('Checking model…');
          try {
            const r = runPrintCheck({
              nozzle: num('pc-nozzle', 0.4),
              minWall: num('pc-wall', 0.8),
              overhang: num('pc-over', 45),
              bed: [num('pc-bed-x', 256), num('pc-bed-y', 256), num('pc-bed-z', 256)]
            });
            renderPrintCheck(r);
            banner(r.empty ? 'Nothing to check yet.'
                 : (r.watertight && r.fitsBed ? 'Check complete — no blocking problems.'
                                              : 'Check complete — see the report.'));
          } catch (err) {
            console.error('Print check failed:', err);
            banner('⚠️ Couldn\'t finish the check: ' + ((err && err.message) || err));
          }
        };
        [['pc-nozzle','pc-nozzle-val',' mm'], ['pc-wall','pc-wall-val',' mm'],
         ['pc-over','pc-over-val','\u00b0']].forEach(([id, valId, suffix]) => {
          const el = document.getElementById(id), out = document.getElementById(valId);
          if (!el || !out) return;
          const upd = () => { out.textContent = el.value + suffix; };
          el.oninput = upd; upd();
        });

        document.getElementById('bld-text3d-run').onclick = generate3DText;
        // If stale (pre-fix) uploaded fonts were discarded on load, say so once —
        // otherwise the font would just silently vanish from the list.
        if (window.__fontsRetired) {
          const n = window.__fontsRetired; window.__fontsRetired = 0;
          setTimeout(() => banner(n + ' uploaded font' + (n===1?'':'s') +
            ' had to be re-read after a glyph fix — please upload again.'), 1200);
        }
        const t3dAmt = document.getElementById('text3d-warp-amt');
        const t3dAmtVal = document.getElementById('text3d-warp-amt-val');
        if (t3dAmt && t3dAmtVal) {
          const upd = () => { t3dAmtVal.textContent = t3dAmt.value + '%'; };
          t3dAmt.oninput = upd; upd();
        }
        const fontFileInput = document.getElementById('bld-text3d-fontfile');
        document.getElementById('bld-text3d-upload').onclick = () => fontFileInput.click();
        fontFileInput.onchange = e => { if (e.target.files.length) handleFontUpload(e.target.files[0]); fontFileInput.value = ''; };
        const text3dSize = document.getElementById('text3d-size');
        const text3dSizeExact = document.getElementById('text3d-size-exact');
        text3dSize.oninput = e => {
          document.getElementById('text3d-size-val').textContent = parseFloat(e.target.value).toFixed(1) + " mm";
          if (text3dSizeExact) text3dSizeExact.value = e.target.value;
        };
        if (text3dSizeExact) text3dSizeExact.oninput = e => {
          const v = parseFloat(e.target.value);
          if (!isNaN(v)) { document.getElementById('text3d-size-val').textContent = v.toFixed(1) + " mm"; if (v>=2 && v<=60) text3dSize.value = v; }
        };
        const text3dDepth = document.getElementById('text3d-depth');
        const text3dDepthExact = document.getElementById('text3d-depth-exact');
        text3dDepth.oninput = e => {
          document.getElementById('text3d-depth-val').textContent = parseFloat(e.target.value).toFixed(1) + " mm";
          if (text3dDepthExact) text3dDepthExact.value = e.target.value;
        };
        if (text3dDepthExact) text3dDepthExact.oninput = e => {
          const v = parseFloat(e.target.value);
          if (!isNaN(v)) { document.getElementById('text3d-depth-val').textContent = v.toFixed(1) + " mm"; if (v>=0.5 && v<=30) text3dDepth.value = v; }
        };

        // ── Export ────────────────────────────────────────────────────
        ['bld-repair-mesh', 'bld-fix', 'ob-fix'].forEach(id => { document.getElementById(id).onclick = () => fixModel(); });
        document.getElementById('bld-export-stl').onclick = exportSTL;
        document.getElementById('bld-export-obj').onclick = exportOBJ;
        document.getElementById('bld-export-3mf').onclick = export3MF;

        // ── Session (auto-save / crash recovery) ──
        document.getElementById('bld-session-save').onclick = COMMANDS.save;
        document.getElementById('bld-session-clear').onclick = newScene;
        updateSessionStatus();
        setInterval(updateSessionStatus, 15000);

        document.getElementById('bld-duplicate').onclick = duplicateSelected;
        document.getElementById('bld-settle').onclick = settleSelected;
        document.getElementById('bld-centre').onclick = centreSelected;
        document.getElementById('bld-delete').onclick = deleteSelected;

        // ── Mirror ────────────────────────────────────────────────────
        document.getElementById('bld-mirror-x').onclick = () => mirrorSelected('x');
        document.getElementById('bld-mirror-y').onclick = () => mirrorSelected('y');
        document.getElementById('bld-mirror-z').onclick = () => mirrorSelected('z');
        document.getElementById('bld-mirror-keep').onclick = (e) => {
          mirrorKeepOriginal = !mirrorKeepOriginal;
          const btn = e.currentTarget;
          btn.classList.toggle('active', mirrorKeepOriginal);
          btn.textContent = 'Keep original: ' + (mirrorKeepOriginal ? 'on' : 'off');
        };
        document.getElementById('bld-measure-clear').onclick = () => { clearMeasure(); banner("Measurement cleared."); };

        document.getElementById('bld-group').onclick = groupSelected;
        document.getElementById('bld-ungroup').onclick = ungroupSelected;
        document.getElementById('bld-merge').onclick = mergeSelected;

        document.getElementById('bld-snap-toggle').onclick = (e) => {
          snapEnabled = !snapEnabled;
          const btn = e.currentTarget;
          btn.classList.toggle('active', snapEnabled);
          setOnOff(btn, 'Face snap', snapEnabled);
          banner(snapEnabled ? "Face snapping on — drag a solid near another to snap flush." : "Face snapping off.");
        };

        document.getElementById('bld-center-snap-toggle').onclick = (e) => {
          centerSnapEnabled = !centerSnapEnabled;
          const btn = e.currentTarget;
          btn.classList.toggle('active', centerSnapEnabled);
          setOnOff(btn, 'Line-up snap', centerSnapEnabled);
          banner(centerSnapEnabled ? "Center/inline snapping on — drag a solid so its middle lines up with another." : "Center/inline snapping off.");
        };

        // ── New modeling tools wiring ──
        // Shell / hollow
        document.getElementById('shell-thick').oninput = e => document.getElementById('shell-thick-val').textContent = e.target.value + ' mm';
        document.getElementById('bld-shell-run').onclick = () => shellSelected(parseFloat(document.getElementById('shell-thick').value));


        // Array
        document.querySelectorAll('#array-type .toggle-btn').forEach(b => b.onclick = () => {
          document.querySelectorAll('#array-type .toggle-btn').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
          const linear = b.dataset.atype === 'linear';
          document.getElementById('array-linear-opts').style.display = linear ? '' : 'none';
          document.getElementById('array-circ-hint').style.display = linear ? 'none' : '';
          const cc = document.getElementById('array-circ-centre'); if (cc) cc.style.display = linear ? 'none' : '';
        });
        document.getElementById('array-count').oninput = e => document.getElementById('array-count-val').textContent = e.target.value;
        ['dx','dy','dz'].forEach(ax => { const el = document.getElementById('array-'+ax); if (el) el.oninput = e => document.getElementById('array-'+ax+'-val').textContent = e.target.value + ' mm'; });
        const pickCentreBtn = document.getElementById('bld-array-pickcentre');
        if (pickCentreBtn) pickCentreBtn.onclick = () => beginArrayCentrePick();
        document.getElementById('bld-array-run').onclick = () => {
          const count = parseInt(document.getElementById('array-count').value);
          const type = (document.querySelector('#array-type .toggle-btn.active')||{}).dataset.atype;
          if (type === 'circular') arrayCircular(count);
          else arrayLinear(count, parseFloat(document.getElementById('array-dx').value), parseFloat(document.getElementById('array-dy').value), parseFloat(document.getElementById('array-dz').value));
          // clear the picked centre after use so the next array defaults to middle
          arrayCentrePoint = null;
          const st = document.getElementById('array-centre-status'); if (st) st.textContent = 'Centre: middle of object';
        };

        // Align / distribute
        let alignAxis = 'x';
        document.querySelectorAll('#align-axis .toggle-btn').forEach(b => b.onclick = () => {
          alignAxis = b.dataset.axis;
          document.querySelectorAll('#align-axis .toggle-btn').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
        });
        document.getElementById('bld-align-min').onclick = () => alignSelected(alignAxis, 'min');
        document.getElementById('bld-align-mid').onclick = () => alignSelected(alignAxis, 'mid');
        document.getElementById('bld-align-max').onclick = () => alignSelected(alignAxis, 'max');
        document.getElementById('bld-distribute').onclick = () => distributeSelected(alignAxis);

        // Smooth
        document.getElementById('smooth-str').oninput = e => document.getElementById('smooth-str-val').textContent = e.target.value + '%';
        document.getElementById('smooth-pass').oninput = e => document.getElementById('smooth-pass-val').textContent = e.target.value;
        document.getElementById('bld-smooth-run').onclick = () => smoothSelected(parseInt(document.getElementById('smooth-pass').value), parseFloat(document.getElementById('smooth-str').value)/100);

        // Revolve
        document.getElementById('revolve-deg').oninput = e => document.getElementById('revolve-deg-val').textContent = e.target.value + '°';
        document.getElementById('revolve-seg').oninput = e => document.getElementById('revolve-seg-val').textContent = e.target.value;
        document.getElementById('revolve-off').oninput = e => document.getElementById('revolve-off-val').textContent = e.target.value + ' mm';
        let revolveAxis = 'y';
        document.querySelectorAll('#revolve-axis .toggle-btn').forEach(b => b.onclick = () => {
          revolveAxis = b.dataset.raxis;
          document.querySelectorAll('#revolve-axis .toggle-btn').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
        });
        document.getElementById('bld-revolve-run').onclick = () => revolveSketch(
          parseInt(document.getElementById('revolve-seg').value),
          parseFloat(document.getElementById('revolve-deg').value),
          revolveAxis,
          parseFloat(document.getElementById('revolve-off').value)
        );

        // Loft
        document.getElementById('bld-loft-run').onclick = loftSelectedSketches;

        // Multi-select toggle — now lives in the Selection pane. When on, plain
        // clicks add/remove objects from the selection (handy on touch screens).
        // Change the "Name: on" wording inside a button, leaving its icon alone.
        function setOnOff(btn, label, on) {
          const w = document.createTreeWalker(btn, NodeFilter.SHOW_TEXT);
          while (w.nextNode()) w.currentNode.data = w.currentNode.data.replace(new RegExp(label + ': (on|off)'), label + ': ' + (on ? 'on' : 'off'));
        }
        function setMultiSelect(on) {
          multiSelectMode = on;
          const btn = document.getElementById('bld-multiselect-toggle');
          if (btn) {
            btn.classList.toggle('active', on);
            setOnOff(btn, 'Multi-select', on);
          }
          banner(on ? "Multi-select on — click objects to add or remove them." : "Multi-select off.");
        }
        const msBtn = document.getElementById('bld-multiselect-toggle');
        if (msBtn) msBtn.onclick = () => setMultiSelect(!multiSelectMode);
        document.querySelectorAll('#side-tabs button[data-tab]').forEach(b => b.onclick = () => {
          if (b.dataset.tab === 'tool') {
            // clicking the dynamic tool tab just keeps the current tool active
            if (activeTool && activeTool !== 'select') setActiveTool(activeTool);
          } else {
            setActivePanelTab(b.dataset.tab);
          }
        });
        const container = document.getElementById('bld-viewport');
        window.addEventListener('resize', () => { camera.aspect = container.clientWidth/container.clientHeight; camera.updateProjectionMatrix(); renderer.setSize(container.clientWidth, container.clientHeight); });
      }

      function updateStatus() { 
        document.getElementById('bld-count').textContent=objects.length; 
        const n = selected.length;
        document.body.dataset.sel = n;
        document.getElementById('bld-sel').textContent = n === 0 ? "none" : (n === 1 ? "1 item" : n + " items");
        const mc = document.getElementById('multiselect-count'); if (mc) mc.textContent = n;
        const smc = document.getElementById('select-mini-count'); if (smc) smc.textContent = n;
        updateLayersUI();
        // Keep the object browser in step with the scene.
        if (window.renderObjectBrowser) renderObjectBrowser();
        checkPartsSoon();
      }
      function banner(msg) {
        const el=document.getElementById('bld-banner');
        el.textContent=msg;
        el.classList.add('show');
        if(window.bannerTimeout) clearTimeout(window.bannerTimeout);
        window.bannerTimeout = setTimeout(()=>el.classList.remove('show'),4200);
      }

      return { start };
    })();

    window.onload = Builder.start;
  