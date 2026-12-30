      // ── Properties: the selected objects, or the chosen adjustment ───────────
      const objectMode = () => (tool === 'objsel' || tool === 'vedit') && osel.length > 0 && !!objLayer();
      const setNum = (id, v) => { const e = $(id); if (e && document.activeElement !== e) e.value = Math.round(v * 10) / 10; };

      // Bring the options bar and the Properties tab into step with what's selected.
      // `light` is for the middle of a drag: only the numbers.
      function syncProps(light) {
        const l = active(), on = objectMode(), g = on ? objGizmo() : null;
        const box = $('obj-box'), none = $('obj-none'), adj = $('adj-box'); if (!box) return;
        if (g) {
          const b = g.a ? { x0: g.cx - g.w / 2, y0: g.cy - g.h / 2 } : joinBounds(osel.map(shapeBounds));
          setNum('op-x', b.x0); setNum('op-y', b.y0); setNum('op-w', g.w); setNum('op-h', g.h); setNum('op-a', ((g.a * 180 / Math.PI) % 360 + 360) % 360);
        }
        if (light) return;
        box.hidden = !on; none.hidden = on;
        if (on) {
          const s = osel[0];
          $('obj-title').textContent = osel.length > 1 ? osel.length + ' objects' : ({ rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', path: 'Path', arrow: 'Arrow' }[s.type] || s.type[0].toUpperCase() + s.type.slice(1));
          $('op-opacity').value = Math.round((s.opacity == null ? 1 : s.opacity) * 100); $('op-opacity-val').textContent = $('op-opacity').value + '%';
          document.querySelectorAll('#obj-box [data-need]').forEach(b => { b.disabled = unitsOf(osel).length < +b.dataset.need; });
          // The style controls show, and change, what's selected.
          pen0.fillOn = !!s.fill && s.fill !== 'transparent'; if (pen0.fillOn) pen0.fill = s.fill;
          pen0.strokeOn = s.strokeOn !== false; pen0.stroke = s.stroke || '#000000'; pen0.dash = s.dash || 0;
          pen0.radius = s.radius || 0; toolSizes.shape = s.width || 2; syncSizeUI();
        }
        syncStyleUI();
        // An adjustment layer brings its own sliders.
        const isAdj = !!(l && l.kind === 'adjust' && l.adj);
        adj.hidden = !isAdj; $('psec-tool').classList.toggle('adjusting', isAdj);
        if (isAdj) buildAdjustPanel(l);
      }
      function syncStyleUI() {
        $('ps-vfill').checked = pen0.fillOn; $('ps-vstroke').checked = pen0.strokeOn;
        $('ps-fillwell').style.background = pen0.fill; $('ps-strokewell').style.background = pen0.stroke;
        $('ps-dash').value = String(pen0.dash || 0); if (document.activeElement !== $('ps-radius')) $('ps-radius').value = Math.round(pen0.radius);
      }
      function setStyle(patch) {
        Object.assign(pen0, patch); syncStyleUI();
        if (!objectMode()) return;
        const l = objLayer(); if (blockedLayer(l)) return;
        osel.forEach(s => {
          if ('fillOn' in patch || 'fill' in patch) s.fill = pen0.fillOn ? pen0.fill : 'transparent';
          if ('strokeOn' in patch) s.strokeOn = pen0.strokeOn;
          if ('stroke' in patch || 'strokeOn' in patch) s.stroke = pen0.stroke;
          if ('dash' in patch) { if (pen0.dash) s.dash = pen0.dash; else delete s.dash; }
          if ('radius' in patch && s.type === 'rect') s.radius = pen0.radius;
          if ('width' in patch) s.width = patch.width;
          if (s.strokeOn === false && (!s.fill || s.fill === 'transparent')) s.strokeOn = true;      // never leave it invisible
        });
        objChanging('Changed style');
      }
      // Changing the main colour with a shape tool in hand changes the fill, or the
      // stroke when there's no fill.
      let lastMain = null;
      function mainColourChanged(hex) {
        const first = lastMain === null, same = lastMain === hex; lastMain = hex;
        if (first || same || !(DRAG_SHAPES.test(tool) || /^(pen|objsel|vedit)$/.test(tool))) { if (!same) { pen0.fill = hex; if ($('ps-fillwell')) syncStyleUI(); } return; }
        setStyle(pen0.fillOn || !pen0.strokeOn ? { fill: hex, fillOn: true } : { stroke: hex });
      }

      function buildAdjustPanel(l) {
        const box = $('adj-ctl'), def = ADJUST[l.adj.type]; $('adj-title').textContent = def.name;
        if (box._for === l && box._type === l.adj.type && box.contains(document.activeElement)) return;
        box._for = l; box._type = l.adj.type; box.textContent = '';
        def.ctl.forEach(([k, label, min, max, dflt, div]) => {
          const show = (v) => div ? (v / div).toFixed(2) : String(v), row = document.createElement('div'), val = document.createElement('span'), r = document.createElement('input');
          row.className = 'param-label'; row.textContent = label + ' '; val.className = 'val'; val.textContent = show(l.adj.p[k]); row.append(val);
          Object.assign(r, { type: 'range', min, max, step: 1 }); r.value = l.adj.p[k]; r.setAttribute('aria-label', label);
          let queued = 0;
          r.oninput = () => { l.adj.p[k] = +r.value; val.textContent = show(+r.value); if (!queued) queued = requestAnimationFrame(() => { queued = 0; composite(); }); };
          r.onchange = () => { composite(); pushHistory(def.name); };
          r.ondblclick = () => { r.value = dflt; r.oninput(); r.onchange(); };
          box.append(row, r);
        });
        if (!def.ctl.length) { const h = document.createElement('div'); h.className = 'hint'; h.textContent = 'Nothing to set. Use the layer’s opacity or a mask to soften it.'; box.append(h); }
      }

      // A small menu that opens from a button in a panel.
      function panelMenu(btn, items) {
        closeFlyout();
        const f = document.createElement('div'); f.className = 'rail-flyout panel-menu';
        items.forEach(([label, fn]) => { const b = document.createElement('button'); b.className = 'rail-fly-btn'; b.textContent = label; b.onclick = () => { closeFlyout(); fn(); }; f.append(b); });
        document.body.append(f); flyout = f;
        const r = btn.getBoundingClientRect();
        f.style.left = Math.max(8, Math.min(r.left, innerWidth - f.offsetWidth - 8)) + 'px';
        f.style.top = Math.max(8, r.top - f.offsetHeight - 6 > 8 ? r.top - f.offsetHeight - 6 : Math.min(r.bottom + 6, innerHeight - f.offsetHeight - 8)) + 'px';
        setTimeout(() => document.addEventListener('pointerdown', function away(e) { if (f.contains(e.target)) return; document.removeEventListener('pointerdown', away, true); if (flyout === f) closeFlyout(); }, true), 0);
      }

      function wireProps() {
        $('ps-vfill').onchange = (e) => setStyle({ fillOn: e.target.checked });
        $('ps-vstroke').onchange = (e) => setStyle({ strokeOn: e.target.checked });
        $('ps-fillwell').onclick = (e) => pickColourFor(() => pen0.fill, (hex) => setStyle({ fill: hex, fillOn: true }), e.currentTarget);
        $('ps-strokewell').onclick = (e) => pickColourFor(() => pen0.stroke, (hex) => setStyle({ stroke: hex, strokeOn: true }), e.currentTarget);
        $('ps-dash').onchange = (e) => setStyle({ dash: e.target.value === '0' ? 0 : e.target.value });
        $('ps-radius').oninput = (e) => setStyle({ radius: Math.max(0, +e.target.value || 0) });
        // Exact position, size and turn
        const typed = (id, fn) => { $(id).onchange = (e) => { const v = parseFloat(e.target.value), g = objGizmo(); if (!isFinite(v) || !g || blockedLayer(objLayer())) return syncProps(); fn(v, g, osel.map(copyOf)); objChanged('Changed object'); }; };
        const cornerOf = (g) => g.a ? { x: g.cx - g.w / 2, y: g.cy - g.h / 2 } : (b => ({ x: b.x0, y: b.y0 }))(joinBounds(osel.map(shapeBounds)));
        typed('op-x', (v, g) => { const d = v - cornerOf(g).x; osel.forEach(s => moveShape(s, d, 0)); });
        typed('op-y', (v, g) => { const d = v - cornerOf(g).y; osel.forEach(s => moveShape(s, 0, d)); });
        const size = (axis) => (v, g, orig) => {
          if (v <= 0) return; const k = v / Math.max(0.01, axis ? g.h : g.w), keep = $('op-keep').checked || (orig.length > 1 && orig.some(s => s.rot));
          const kx = axis && !keep ? 1 : k, ky = !axis && !keep ? 1 : k, c = turned(g.cx - g.w / 2 * (1 - kx), g.cy - g.h / 2 * (1 - ky), g.cx, g.cy, g.a);
          scaleObjects(orig, g, { cx: c.x, cy: c.y, kx, ky });
        };
        typed('op-w', size(0)); typed('op-h', size(1));
        typed('op-a', (v, g, orig) => turnObjects(orig, g, v * Math.PI / 180 - g.a));
        $('op-opacity').oninput = (e) => { $('op-opacity-val').textContent = e.target.value + '%'; if (!objectMode()) return; osel.forEach(s => { s.opacity = +e.target.value / 100; }); objChanging('Changed opacity'); };
        document.querySelectorAll('[data-align]').forEach(b => { b.onclick = () => alignTo(b.dataset.align); });
        document.querySelectorAll('[data-spread]').forEach(b => { b.onclick = () => spreadObjects(b.dataset.spread === 'x'); });
        document.querySelectorAll('[data-arrange]').forEach(b => { b.onclick = () => arrangeObjects(b.dataset.arrange); });
        document.querySelectorAll('[data-combine]').forEach(b => { b.onclick = () => combineObjects(b.dataset.combine); });
        // Options bar: selection, crop, transform and pen
        document.querySelectorAll('[data-selmode]').forEach(b => { b.onclick = () => { selMode = b.dataset.selmode; document.querySelectorAll('[data-selmode]').forEach(x => x.classList.toggle('active', x === b)); }; });
        $('ps-crop-ratio').onchange = cropShape; $('ps-crop-ok').onclick = applyCrop; $('ps-crop-no').onclick = () => setTool('move');
        $('ps-pen-done').onclick = () => finishPen(); $('ps-pen-close').onclick = () => finishPen(true);
        // Layers panel
        $('pl-lock').onclick = toggleLock; $('pl-clip').onclick = toggleClip;
        $('pl-foot-fx').onclick = () => { const l = active(); if (l && l.kind === 'adjust') return banner('An adjustment can’t have effects.'); $('fx-open').click(); };
        $('pl-foot-mask').onclick = () => { const l = active(); if (!l || l.kind === 'group') return banner('Pick a layer, not a group.'); if (l.mask) openMaskDialog(l); else addMaskFromSelection(); };
        $('pl-foot-adj').onclick = (e) => panelMenu(e.currentTarget, Object.entries(ADJUST).map(([k, d]) => [d.name, () => addAdjustment(k)]));
        // Image size
        const ratio = () => W / H; const iw = $('is-w'), ih = $('is-h');
        iw.oninput = () => { if ($('is-keep').checked) ih.value = Math.max(1, Math.round(iw.value / ratio())); };
        ih.oninput = () => { if ($('is-keep').checked) iw.value = Math.max(1, Math.round(ih.value * ratio())); };
        $('is-go').onclick = () => resizeImage(+iw.value, +ih.value);
        $('pi-blur-r').oninput = (e) => { $('pi-blur-val').textContent = e.target.value + ' px'; };
        syncStyleUI();
      }
      // With something selected, the mask keeps just that.
      function addMaskFromSelection() {
        const l = active(); if (!sel) return addMask();
        if (floatSel) dropSelection();
        ensureMask(l); l.maskCtx.fillStyle = '#000'; l.maskCtx.fillRect(0, 0, W, H); l.maskCtx.drawImage(selMaskToCanvas(), 0, 0); l._maskRev = (l._maskRev || 0) + 1;
        clearSelection(); composite(); pushHistory('Added mask'); renderLayerList(); banner('Mask added from the selection.');
      }
      function openImageSize() { $('is-w').value = W; $('is-h').value = H; openToolDialog('psub-imgsize', 'Image size', 'is-go', 'Resize'); }
