
    // ═══════════════════════════════════════════════════════════════════════════
    //   PAINT STUDIO
    //   A layered raster + vector drawing workspace living alongside the 3D
    //   modeller. Each layer owns its own offscreen canvas; the visible canvas is
    //   a composite re-drawn whenever something changes. Vector layers keep a list
    //   of editable shapes and are re-rendered from that list, so they stay crisp
    //   and re-editable until rasterised.
    // ═══════════════════════════════════════════════════════════════════════════
    const Paint = (function () {
      let W = 1024, H = 1024;
      let layers = [];             // { id, name, canvas, ctx, visible, opacity, blend, kind, shapes[] }
      let activeId = null;
      let tool = 'brush';
      let zoom = 1;
      let history = [], histIndex = -1;
      const MAX_HIST = 60;

      const view = document.getElementById('paint-canvas');
      let vctx = view ? view.getContext('2d') : null;
      const wrap = document.getElementById('canvas-wrap');

      const $ = (id) => document.getElementById(id);
      const banner = (msg) => {
        const b = $('paint-banner'); if (!b) return;
        b.textContent = msg; b.classList.add('show');
        clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove('show'), 2600);
      };

      // ── Tool rail definition ────────────────────────────────────────────────
      // Tools are grouped; the rail shows only the active tool of each group, with
      // a chevron that flies out the alternatives. `last` remembers which member
      // of the group was most recently used.
      const ICON = {
        objsel: '<path d="M6 3 18.5 12.5l-6 .9 3.3 6.4-2.6 1.3-3.2-6.5L6 18.500Z" fill="currentColor"/>',
        polylasso: '<path d="M3.500 9 9 3.500l11.500 4-3 8.500-9 1Z"/><path d="M8.500 17c1.500 1.800.5 4-2 4"/>',
        crop: '<path d="M6.500 2.500v15h15"/><path d="M2.500 6.500h15v15"/>',
        hand: '<path d="M8 12.500V5.700a1.500 1.500 0 0 1 3 0V11V4.200a1.500 1.500 0 0 1 3 0V11V5.700a1.500 1.500 0 0 1 3 0V13V9.200a1.500 1.500 0 0 1 3 0V15a6.500 6.500 0 0 1-6.500 6.500c-3 0-4.500-1.300-6-3.700L4.200 13.500a1.500 1.500 0 0 1 2.500-1.600Z"/>',
        zoom: '<circle cx="10.500" cy="10.500" r="6.500"/><path d="m20.500 20.500-5.200-5.200"/>',
        triangle: '<path d="M12 4 21 19H3Z"/>',
        hexagon: '<path d="M12 2.5 20.5 7.2v9.6L12 21.5 3.5 16.8V7.2Z"/>',
        polygon: '<path d="M12 2.5 21.5 9.4 17.9 20.6H6.1L2.5 9.4Z"/>',
        star: '<path d="m12 2.8 2.9 5.9 6.5.95-4.7 4.6 1.1 6.5-5.8-3.05-5.8 3.05 1.1-6.5-4.7-4.6 6.5-.95Z"/>',
        arrow: '<path d="M2.5 12h15"/><path d="m13.5 6.5 7 5.5-7 5.5Z"/>',
        brush: '<path d="M14.5 5.5 18 2a2.1 2.1 0 0 1 3 3l-3.5 3.5Z"/><path d="m13.5 6.5 4 4L11 17l-4 1 1-4Z"/><path d="M6 18c-1.5.5-2.5 2-3 4 2-.5 3.5-1.5 4-3"/>',
        pencil: '<path d="M16.5 3.5 20.5 7.5 8 20H4v-4Z"/><path d="m14.5 5.5 4 4"/><path d="M4.5 16.5 7.5 19.5"/>',
        marker: '<path d="M15.5 3.5 20.5 8.5 11 18l-5-5Z"/><path d="M6 13 3 20l7-3"/><path d="m13.5 5.5 5 5"/>',
        airbrush: '<rect x="6" y="9" width="8" height="13" rx="2"/><path d="M9 9V5a1.5 1.5 0 0 1 1.5-1.5h1A1.5 1.5 0 0 1 13 5v4"/><path d="M14 6h3"/><circle cx="19.5" cy="4" r=".7"/><circle cx="21.5" cy="6.5" r=".7"/><circle cx="19" cy="9" r=".7"/><circle cx="22" cy="10" r=".7"/>',
        calligraphy: '<path d="M3 21c4-1 7-4 9-8l6-11"/><path d="M18 2l3 2-4 9-3-2Z"/>',
        spray: '<circle cx="7" cy="7" r=".7"/><circle cx="12" cy="5" r=".7"/><circle cx="17" cy="8" r=".7"/><circle cx="9" cy="12" r=".7"/><circle cx="14" cy="11" r=".7"/><circle cx="19" cy="14" r=".7"/><circle cx="6" cy="17" r=".7"/><circle cx="11" cy="18" r=".7"/><circle cx="16" cy="19" r=".7"/>',
        eraser: '<path d="m19 20-9.5.02L3 13.5a2 2 0 0 1 0-2.83l7.6-7.6a2 2 0 0 1 2.83 0l6.36 6.37a2 2 0 0 1 0 2.83L13 18"/><path d="M21 20h-9"/>',
        smudge: '<path d="M15.5 4.5a4.5 4.5 0 0 1 0 6.4l-3.2 3.2a1 1 0 0 1-1.4 0L8.3 11.5a1 1 0 0 1 0-1.4l3.2-3.2a4.5 4.5 0 0 1 4-2.4Z" opacity=".95"/><path d="M9 15.5c-2 1-4 1.6-6 1.8" opacity=".75"/><path d="M10.5 18c-2.5 1-5 1.7-7.5 2" opacity=".5"/><path d="M12.5 20.3c-2.5.6-5 1-7 1.2" opacity=".3"/>',
        blurbrush: '<circle cx="12" cy="12" r="4"/><circle cx="12" cy="12" r="8" opacity=".45" stroke-dasharray="2 3"/>',
        dodge: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1"/>',
        burn: '<path d="M12 3s5 5 5 9.5a5 5 0 0 1-10 0C7 8 12 3 12 3Z"/><path d="M12 21c-2 0-3.5-1.2-3.5-3 0-2 3.5-4 3.5-4s3.5 2 3.5 4c0 1.8-1.5 3-3.5 3Z" opacity=".5"/>',
        clone: '<path d="M10 2.5h4a1 1 0 0 1 1 1V6a2 2 0 0 0 2 2h0v2H5V8h0a2 2 0 0 0 2-2V3.5a1 1 0 0 1 1-1Z"/><rect x="5" y="10" width="14" height="3" rx="1"/><path d="M7 13v6a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-6"/>',
        fill: '<path d="m9 4 9 9-7.5 7.5a2.1 2.1 0 0 1-3 0L2 14a2.1 2.1 0 0 1 0-3L9 4Z"/><path d="m9 4-2-2"/><path d="M20 15s2 2.5 2 4a2 2 0 1 1-4 0c0-1.5 2-4 2-4Z"/>',
        gradient: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 18h18" opacity=".9"/><path d="M3 15h18" opacity=".65"/><path d="M3 12h18" opacity=".45"/><path d="M3 9h18" opacity=".28"/><path d="M3 6h18" opacity=".14"/>',
        picker: '<path d="m19 2 3 3-9 9-3-3 9-9Z"/><path d="m10 11-7 7v3h3l7-7"/>',
        line: '<path d="M4 20 20 4"/><circle cx="4" cy="20" r="2"/><circle cx="20" cy="4" r="2"/>',
        rect: '<rect x="3" y="5" width="18" height="14" rx="2"/>',
        ellipse: '<ellipse cx="12" cy="12" rx="9" ry="7"/>',
        pen: '<path d="M3 21c0-6 4-10 8-12"/><path d="m12 2 7 5-4 8-6-4Z"/><path d="m9 11 6 4"/><circle cx="3" cy="21" r="1.3"/>',
        vedit: '<path d="M5 19 19 5"/><rect x="2" y="16" width="5" height="5" rx="1"/><rect x="17" y="3" width="5" height="5" rx="1"/>',
        move: '<path d="M12 3v18M3 12h18"/><path d="m12 3 2.5 2.5M12 3 9.5 5.5M12 21l2.5-2.5M12 21l-2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5"/>',
        transform: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="3 2"/><rect x="2" y="2" width="4" height="4" rx="1"/><rect x="18" y="2" width="4" height="4" rx="1"/><rect x="2" y="18" width="4" height="4" rx="1"/><rect x="18" y="18" width="4" height="4" rx="1"/>',
        selrect: '<path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2" stroke-dasharray="3 2"/>',
        seloval: '<ellipse cx="12" cy="12" rx="9" ry="7" stroke-dasharray="3 2"/>',
        lasso: '<path d="M7 20c-2 0-4-1.5-4-3.5S5 13 7 13c1 0 2 .4 2.6 1"/><path d="M3.5 16.5C3.5 9.6 8.6 4 15 4c3.9 0 6.5 2.4 6.5 5.6 0 3.4-2.8 6.4-6.4 6.4-2.6 0-4.6-1.6-4.6-3.7 0-1.9 1.5-3.3 3.4-3.3"/>',
        magic: '<path d="m3 21 9-9"/><path d="M12.5 6.5 15 4l2.5 2.5L20 4"/><path d="M15 4v6"/><path d="m14 12 3-3 4 4-3 3z"/><path d="M6 6l1 2 2 1-2 1-1 2-1-2-2-1 2-1z"/>',
        selmove: '<path d="M5 9l-3 3 3 3M9 5l3-3 3 3M15 19l-3 3-3-3M19 9l3 3-3 3M2 12h20M12 2v20" stroke-dasharray="2.5 2"/>',
        text: '<path d="M4 6V4h16v2"/><path d="M12 4v16"/><path d="M9 20h6"/>'
      };
      const svg = (k) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">${ICON[k] || ''}</svg>`;
      const GROUP_CAP = { move: 'Move', object: 'Objects', marquee: 'Select', lasso: 'Lasso', magic: 'Magic', crop: 'Crop', eye: 'Picker', paint: 'Paint', erase: 'Erase', ink: 'Fill', retouch: 'Retouch', pen: 'Pen', type: 'Text', vector: 'Shapes', hand: 'Hand', zoom: 'Zoom' };

      // Order and grouping follow the tool strip people know from Photoshop.
      const TOOL_GROUPS = [
        { id: 'move', last: 'move', tools: [
          { t: 'move', label: 'Move — a layer, or the selected pixels' },
          { t: 'transform', label: 'Transform — resize and turn' }
        ]},
        { id: 'object', last: 'objsel', tools: [
          { t: 'objsel', label: 'Select objects — move, resize and turn shapes' },
          { t: 'vedit', label: 'Edit points — change a shape’s outline' }
        ]},
        { id: 'marquee', last: 'selrect', tools: [
          { t: 'selrect', label: 'Rectangle select' },
          { t: 'seloval', label: 'Oval select' }
        ]},
        { id: 'lasso', last: 'lasso', tools: [
          { t: 'lasso', label: 'Lasso select — draw freehand' },
          { t: 'polylasso', label: 'Straight-edge lasso — click corner to corner' }
        ]},
        { id: 'magic', last: 'magic', tools: [{ t: 'magic', label: 'Magic select — same colour' }] },
        { id: 'crop', last: 'crop', tools: [{ t: 'crop', label: 'Crop' }] },
        { id: 'eye', last: 'picker', tools: [{ t: 'picker', label: 'Colour picker' }] },
        { id: 'paint', last: 'brush', tools: [
          { t: 'brush', label: 'Brush' },
          { t: 'pencil', label: 'Pencil — hard edge' },
          { t: 'marker', label: 'Marker — builds up' },
          { t: 'airbrush', label: 'Airbrush' },
          { t: 'calligraphy', label: 'Calligraphy nib' },
          { t: 'spray', label: 'Spray / stipple' }
        ]},
        { id: 'erase', last: 'eraser', tools: [{ t: 'eraser', label: 'Eraser' }] },
        { id: 'ink', last: 'fill', tools: [
          { t: 'fill', label: 'Fill' },
          { t: 'gradient', label: 'Gradient' }
        ]},
        { id: 'retouch', last: 'clone', tools: [
          { t: 'clone', label: 'Clone stamp — Alt+click to set source' },
          { t: 'smudge', label: 'Smudge' },
          { t: 'blurbrush', label: 'Blur brush' },
          { t: 'dodge', label: 'Dodge — lighten' },
          { t: 'burn', label: 'Burn — darken' }
        ]},
        { id: 'pen', last: 'pen', tools: [{ t: 'pen', label: 'Pen — click for corners, drag for curves' }] },
        { id: 'type', last: 'text', tools: [{ t: 'text', label: 'Text — click to place' }] },
        { id: 'vector', last: 'rect', tools: [
          { t: 'rect', label: 'Rectangle' },
          { t: 'ellipse', label: 'Ellipse' },
          { t: 'line', label: 'Line' },
          { t: 'triangle', label: 'Triangle' },
          { t: 'hexagon', label: 'Hexagon' },
          { t: 'polygon', label: 'Polygon — set sides in the options bar' },
          { t: 'star', label: 'Star — set points in the options bar' },
          { t: 'arrow', label: 'Arrow' }
        ]},
        { id: 'hand', last: 'hand', tools: [{ t: 'hand', label: 'Hand — move the view (or hold Space)' }] },
        { id: 'zoom', last: 'zoom', tools: [{ t: 'zoom', label: 'Zoom — click in, Alt+click out' }] }
      ];
      const groupOf = (t) => TOOL_GROUPS.find(g => g.tools.some(x => x.t === t));
      // Shortcut id for a tool, where it isn't simply the tool's own name.
      const KEY_ID = { move: 'moveTool', objsel: 'objectTool', vedit: 'objectTool', selrect: 'marquee', seloval: 'marquee', polylasso: 'lasso',
        gradient: 'fill', dodge: 'tone', burn: 'tone', marker: 'brush', airbrush: 'brush', calligraphy: 'brush', spray: 'brush',
        rect: 'shapeTool', ellipse: 'shapeTool', line: 'shapeTool', triangle: 'shapeTool', hexagon: 'shapeTool', polygon: 'shapeTool', star: 'shapeTool', arrow: 'shapeTool' };
      const keyOf = (t) => Keys.label('paint', KEY_ID[t] || t);
      // Tools that Simple leaves out
      const ADV = new Set(['calligraphy', 'spray', 'smudge', 'blurbrush', 'dodge', 'burn', 'clone', 'gradient',
        'hexagon', 'polygon', 'star', 'pen', 'vedit', 'polylasso']);
      const shortName = (l) => l.replace(/ — .*/, '');
      const toolItem = ({ t, label }) => ({ label: shortName(label), icon: svg(t).replace('<svg', '<svg class="mi-ic"'), k: KEY_ID[t] || t, adv: ADV.has(t), fn: () => setTool(t) });
      const toolMenu = () => TOOL_GROUPS.map(g => g.tools.length === 1 ? toolItem(g.tools[0])
        : { label: GROUP_CAP[g.id], icon: svg(g.tools[0].t).replace('<svg', '<svg class="mi-ic"'), adv: g.tools.every(x => ADV.has(x.t)), items: g.tools.map(toolItem) });
      window.msPaintTools = { adv: [...ADV], list: () => TOOL_GROUPS.flatMap(g => g.tools), set: (t) => setTool(t) };
      const labelOf = (t) => { const g = groupOf(t); const e = g && g.tools.find(x => x.t === t); return e ? e.label : t; };

      function buildRail() {
        const rail = $('paint-rail'); if (!rail) return;
        rail.querySelectorAll('.rail-slot, .rail-sep').forEach(e => e.remove());
        const after = rail.firstChild;        // the colours, on a wide screen
        TOOL_GROUPS.forEach((g, gi) => {
          if (gi && /^(marquee|paint|pen|hand)$/.test(g.id)) { const sep = document.createElement('div'); sep.className = 'rail-sep'; rail.insertBefore(sep, after); }
          const slot = document.createElement('div');
          slot.className = 'rail-slot' + (g.tools.every(x => ADV.has(x.t)) ? ' rail-adv' : ''); slot.dataset.group = g.id;
          const main = document.createElement('button');
          main.className = 'rail-main'; main.dataset.ptool = g.last;
          main.innerHTML = svg(g.last) + `<span class="rail-cap">${GROUP_CAP[g.id] || ''}</span>`;
          main.dataset.tip = labelOf(g.last); main.dataset.k = KEY_ID[g.last] || g.last;
          main.onclick = () => setTool(g.last);
          slot.appendChild(main);
          if (g.tools.length > 1) {
            const chev = document.createElement('button');
            chev.className = 'rail-chev'; chev.title = 'More tools';
            chev.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="m8 10 4 4 4-4"/></svg>';
            chev.onclick = (e) => { e.stopPropagation(); openFlyout(g, slot); };
            // Right-click or press and hold the tool itself does the same.
            let hold = null;
            slot.addEventListener('contextmenu', (e) => { e.preventDefault(); openFlyout(g, slot); });
            slot.addEventListener('pointerdown', () => { hold = setTimeout(() => openFlyout(g, slot), 450); });
            ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => slot.addEventListener(ev, () => clearTimeout(hold)));
            slot.appendChild(chev);
          }
          rail.insertBefore(slot, after);
        });
        refreshRail();
      }

      let flyout = null;
      function closeFlyout() { if (flyout) { flyout.remove(); flyout = null; } }
      function openFlyout(g, slot) {
        closeFlyout();
        const f = document.createElement('div');
        f.className = 'rail-flyout';
        g.tools.forEach(({ t, label }) => {
          const b = document.createElement('button');
          b.className = 'rail-fly-btn' + (t === tool ? ' active' : '') + (ADV.has(t) ? ' rail-adv' : '');
          b.dataset.ptool = t;
          b.innerHTML = svg(t) + `<span>${label}</span>` + (keyOf(t) ? `<kbd class="mi-key">${keyOf(t)}</kbd>` : '');
          b.onclick = () => { setTool(t); closeFlyout(); };
          f.appendChild(b);
        });
        document.body.appendChild(f);
        const r = slot.getBoundingClientRect();
        if (wideScreen()) { f.style.left = (r.right + 4) + 'px'; f.style.top = Math.max(8, Math.min(r.top - 4, window.innerHeight - f.offsetHeight - 8)) + 'px'; }
        else { f.style.left = Math.max(8, Math.min(r.left, window.innerWidth - f.offsetWidth - 8)) + 'px'; f.style.top = (r.bottom + 4) + 'px'; }
        flyout = f;
        setTimeout(() => document.addEventListener('pointerdown', onDocDown, { once: true }), 0);
        function onDocDown(e) { if (f.contains(e.target)) { setTimeout(() => document.addEventListener('pointerdown', onDocDown, { once: true }), 0); return; } closeFlyout(); }
      }

      function refreshRail() {
        document.querySelectorAll('#paint-rail .rail-slot').forEach(slot => {
          const g = TOOL_GROUPS.find(x => x.id === slot.dataset.group);
          const main = slot.querySelector('.rail-main');
          main.dataset.ptool = g.last;
          main.innerHTML = svg(g.last) + `<span class="rail-cap">${GROUP_CAP[g.id] || ''}</span>`;
          main.dataset.tip = labelOf(g.last); main.dataset.k = KEY_ID[g.last] || g.last;
          main.onclick = () => setTool(g.last);
          slot.classList.toggle('active', g.tools.some(x => x.t === tool));
          if (!wideScreen() && slot.matches('.active')) { const r = slot.parentElement; if (slot.offsetLeft < r.scrollLeft || slot.offsetLeft + slot.offsetWidth > r.scrollLeft + r.clientWidth) r.scrollLeft = slot.offsetLeft - r.clientWidth / 2; }
        });
      }

      function setTool(t) {
        if (tool === 'pen' && penPts.length) finishPen();
        // Objects have their own box with handles, so Transform means that one.
        if (t === 'transform' && active() && active().kind === 'vector') { t = 'objsel'; selectAllObjects(); }
        const before = tool;
        polyPts = null; crop = null; snapLines = [];
        if (liveText && t !== 'text') commitText();   // settle live text on tool change
        if (xform && t !== 'transform') commitTransform();  // settle a transform on tool change
        // a lifted selection is committed when you move on to another tool
        if (floatSel && t !== 'selmove' && t !== 'move') dropSelection();
        tool = t;
        const g = groupOf(t); if (g) g.last = t;
        vHover = null;
        if (t === 'vedit') vSel = osel.length === 1 && objLayer() ? { shapeIndex: objLayer().shapes.indexOf(osel[0]) } : null;
        else vSel = null;
        if (vSel && vSel.shapeIndex < 0) vSel = null;
        refreshRail();
        syncHud();
        syncToolContext(t);
        syncSizeUI();
        // Ring tools hide the OS cursor — the drawn ring IS the cursor, and two
        // overlapping pointers is worse than one.
        setCursor();
        if (t === 'transform') { beginTransform(); if (!xform) { tool = 'move'; groupOf('move').last = 'move'; refreshRail(); syncHud(); syncToolContext(tool); setCursor(); return; } xform.back = before === 'transform' ? 'move' : before; }
        if (t === 'crop') startCrop();
        composite();
        syncProps();
        banner(labelOf(t));
      }

      // ── Colour system ───────────────────────────────────────────────────────
      // Kept as HSV internally (that's what the picker manipulates) and converted
      // to hex/rgba on demand. fg/bg mirror the classic two-swatch model.
      let fg = { h: 25, s: 0.51, v: 0.76, a: 1 };
      let bg = { h: 215, s: 0.30, v: 0.11, a: 1 };
      let swatches = [];
      const SW_KEY = 'modelsmith_paint_swatches_v1';

      function hsv2rgb(h, s, v) {
        h = ((h % 360) + 360) % 360;
        const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
        let r = 0, g = 0, b = 0;
        if (h < 60) { r = c; g = x; }
        else if (h < 120) { r = x; g = c; }
        else if (h < 180) { g = c; b = x; }
        else if (h < 240) { g = x; b = c; }
        else if (h < 300) { r = x; b = c; }
        else { r = c; b = x; }
        return { r: Math.round((r + m) * 255), g: Math.round((g + m) * 255), b: Math.round((b + m) * 255) };
      }
      function rgb2hsv(r, g, b) {
        r /= 255; g /= 255; b /= 255;
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
        let h = 0;
        if (d) {
          if (mx === r) h = 60 * (((g - b) / d) % 6);
          else if (mx === g) h = 60 * ((b - r) / d + 2);
          else h = 60 * ((r - g) / d + 4);
        }
        return { h: ((h % 360) + 360) % 360, s: mx ? d / mx : 0, v: mx };
      }
      const hex2 = (n) => n.toString(16).padStart(2, '0');
      function toHex(c) { const { r, g, b } = hsv2rgb(c.h, c.s, c.v); return '#' + hex2(r) + hex2(g) + hex2(b); }
      function toRGBA(c) { const { r, g, b } = hsv2rgb(c.h, c.s, c.v); return `rgba(${r},${g},${b},${c.a})`; }

      // Build a linear or radial gradient between two drag points, honouring the Type
      // selector. Radial grows from the start point out to the release point. Shared
      // by the live preview (onMove) and the commit (onUp).
      function makeGradient(ctx, x0, y0, x1, y1) {
        const radial = $('ps-grad-type') && $('ps-grad-type').value === 'radial';
        const g = radial
          ? ctx.createRadialGradient(x0, y0, 0, x0, y0, Math.hypot(x1 - x0, y1 - y0) || 1)
          : ctx.createLinearGradient(x0, y0, x1, y1);
        g.addColorStop(0, toRGBA(fg));
        g.addColorStop(1, ($('ps-gtobg') && $('ps-gtobg').checked) ? toRGBA(bg) : toRGBA({ ...fg, a: 0 }));
        return g;
      }
      function fromHex(hex, keepA) {
        const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex.trim());
        if (!m) return null;
        const h = rgb2hsv(parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16));
        h.a = keepA == null ? 1 : keepA;
        return h;
      }

      function syncColorUI() {
        if (colourTarget) colourTarget.set(toHex(fg));
        else {
          if (liveText) { liveText.colour = toolColor(); composite(); }
          mainColourChanged(toHex(fg));
        }
        const hexv = toHex(fg);
        const { r, g, b } = hsv2rgb(fg.h, fg.s, fg.v);
        const set = (id, v) => { const e = $(id); if (e && document.activeElement !== e) e.value = v; };
        set('ps-hex', hexv.toUpperCase());
        set('ps-r', r); set('ps-g', g); set('ps-b', b);
        const sv = $('ps-sv'); if (sv) sv.style.background = `hsl(${fg.h}, 100%, 50%)`;
        const dot = $('ps-sv-dot');
        if (dot) { dot.style.left = (fg.s * 100) + '%'; dot.style.top = ((1 - fg.v) * 100) + '%'; dot.style.background = hexv; }
        const hd = $('ps-hue-dot'); if (hd) { hd.style.left = (fg.h / 360 * 100) + '%'; hd.style.background = `hsl(${fg.h},100%,50%)`; }
        const ad = $('ps-alpha-dot'); if (ad) { ad.style.left = (fg.a * 100) + '%'; ad.style.background = hexv; }
        const af = $('ps-alpha-fill');
        if (af) af.style.background = `linear-gradient(to right, ${toRGBA({ ...fg, a: 0 })}, ${toRGBA({ ...fg, a: 1 })})`;
        const pv = $('ps-preview'); if (pv) pv.style.setProperty('--cp-current', toRGBA(fg));
        const sf = $('ps-sw-fg'); if (sf) sf.style.background = toRGBA(fg);
        const sb = $('ps-sw-bg'); if (sb) sb.style.background = toRGBA(bg);
        // keep the wheel and swatch chip in step with any colour change
        if (window.redrawWheel) window.redrawWheel();
        if (window.syncFgBg) window.syncFgBg();
      }

      // ── The picker, borrowed ──
      // Fill, Stroke and other colour buttons use the same picker as the main
      // colour. While it's borrowed, the main colour is put aside.
      let colourTarget = null;
      function pickColourFor(get, set, btn) {
        const pop = $('ps-color-pop'), same = colourTarget && colourTarget.btn === btn;
        endColourTarget(); if (same) { pop.classList.remove('open'); return; }
        colourTarget = { keep: fg, set: () => {}, btn }; fg = fromHex(get()) || { ...fg }; pop.classList.add('open'); syncColorUI(); colourTarget.set = set; placePicker(btn);
      }
      function endColourTarget() { if (!colourTarget) return; fg = colourTarget.keep; colourTarget = null; syncColorUI(); }
      // Next to the button that opened it, kept on the screen.
      function placePicker(btn) {
        const pop = $('ps-color-pop'), a = pop.offsetParent.getBoundingClientRect(), r = btn.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
        const side = r.left < a.left + 60 && wideScreen(), x = side ? r.right - a.left + 8 : r.left - a.left + r.width / 2 - w / 2;
        const y = side ? r.bottom - a.top - h : r.top - a.top > h + 12 ? r.top - a.top - h - 8 : r.bottom - a.top + 8;
        pop.style.left = Math.max(8, Math.min(a.width - w - 8, x)) + 'px'; pop.style.top = Math.max(8, Math.min(a.height - h - 8, y)) + 'px';
      }
      function renderSwatches() {
        const box = $('ps-swatches'); if (!box) return;
        box.innerHTML = '';
        swatches.forEach((hx, i) => {
          const b = document.createElement('button');
          b.className = 'cp-sw'; b.style.background = hx; b.title = hx + ' — click to use, long-press to remove';
          b.onclick = () => { const c = fromHex(hx, fg.a); if (c) { fg = c; syncColorUI(); } };
          let t = null;
          const rm = () => { swatches.splice(i, 1); saveSwatches(); renderSwatches(); };
          b.onpointerdown = () => { t = setTimeout(rm, 650); };
          b.onpointerup = b.onpointerleave = () => clearTimeout(t);
          b.oncontextmenu = (e) => { e.preventDefault(); rm(); };
          box.appendChild(b);
        });
      }
      function saveSwatches() { try { localStorage.setItem(SW_KEY, JSON.stringify(swatches)); } catch (e) {} }
      function loadSwatches() {
        try { const r = localStorage.getItem(SW_KEY); if (r) { swatches = JSON.parse(r); return; } } catch (e) {}
        swatches = ['#1a1d23','#ffffff','#c2895f','#e0685f','#e0a84a','#b7e36a','#5dd6ff','#7b6cff','#ff7ab8',
                    '#8b95a5','#d8dee8','#8a5a3a','#7a2f2a','#8a6420','#4e7a2a','#2a5f7a','#3a2f7a','#7a3a5c'];
      }

      // Drag handling shared by the SV field and the two rails.
      function railDrag(el, onMove) {
        if (!el) return;
        const run = (e) => {
          const r = el.getBoundingClientRect();
          onMove(
            Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
            Math.max(0, Math.min(1, (e.clientY - r.top) / r.height))
          );
          syncColorUI();
        };
        el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); run(e); });
        el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) run(e); });
      }

      function wireColor() {
        loadSwatches(); renderSwatches();
        railDrag($('ps-sv'), (x, y) => { fg.s = x; fg.v = 1 - y; });
        railDrag($('ps-hue'), (x) => { fg.h = x * 360; });
        railDrag($('ps-alpha'), (x) => { fg.a = x; });

        const pop = $('ps-color-pop');
        $('ps-color-open').onclick = (e) => { e.stopPropagation(); endColourTarget(); pop.classList.toggle('open'); syncColorUI(); placePicker($('ps-color-open')); };
        new MutationObserver(() => { if (!pop.classList.contains('open')) endColourTarget(); }).observe(pop, { attributes: true, attributeFilter: ['class'] });
        $('ps-color-close').onclick = () => pop.classList.remove('open');
        document.addEventListener('pointerdown', (e) => {
          if (!pop.classList.contains('open')) return;
          if (pop.contains(e.target) || $('ps-color-open').contains(e.target) || e.target.closest('.colour-well')) return;
          pop.classList.remove('open');
        });
        $('ps-swap').onclick = () => { const t = fg; fg = bg; bg = t; syncColorUI(); };
        $('ps-sw-add').onclick = () => {
          const hx = toHex(fg);
          if (!swatches.includes(hx)) { swatches.unshift(hx); if (swatches.length > 27) swatches.pop(); saveSwatches(); renderSwatches(); }
        };
        $('ps-hex').oninput = (e) => { const c = fromHex(e.target.value, fg.a); if (c) { fg = c; syncColorUI(); } };
        ['ps-r', 'ps-g', 'ps-b'].forEach(id => {
          $(id).oninput = () => {
            const r = +$('ps-r').value || 0, g = +$('ps-g').value || 0, b = +$('ps-b').value || 0;
            const h = rgb2hsv(Math.min(255, r), Math.min(255, g), Math.min(255, b));
            fg = { ...h, a: fg.a }; syncColorUI();
          };
        });
        syncColorUI();
      }

      // ── Selection ───────────────────────────────────────────────────────────
      // A selection is a 1-channel mask the size of the canvas. Painting is clipped
      // to it, and it can be moved/cut. `selPath` keeps a vector outline where we
      // have one (rect/oval/lasso) purely for drawing the marching-ants overlay.
      let sel = null;            // Uint8Array (W*H) or null = no selection
      let selBounds = null;      // {x0,y0,x1,y1}
      let selDrag = null;        // in-progress selection gesture
      let selAnts = 0;           // marching-ants phase
      let selMoveState = null;

      function clearSelection() {
        if (floatSel) dropSelection(false);
        sel = null; selBounds = null; composite();
      }

      function selFromMask(mask) {
        let x0 = W, y0 = H, x1 = -1, y1 = -1, any = false;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          if (mask[y * W + x]) { any = true; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        }
        if (!any) { sel = null; selBounds = null; return; }
        sel = mask; selBounds = { x0, y0, x1, y1 };
      }

      // ── Adding to a selection, taking away, and soft edges ──
      let selMode = 'new', polyPts = null, polyOp = 'new', polyHover = null;
      // Shift adds, Alt takes away, both together keep the overlap. Otherwise it's
      // whichever button is pressed in the options bar.
      const selOp = (e) => !sel ? 'new' : e.shiftKey && e.altKey ? 'meet' : e.shiftKey ? 'add' : e.altKey ? 'sub' : selMode;
      function setSelection(m, op) {
        if (floatSel) dropSelection();
        if (sel && op && op !== 'new') for (let i = 0; i < m.length; i++) m[i] = op === 'add' ? sel[i] | m[i] : op === 'sub' ? (sel[i] && !m[i] ? 1 : 0) : sel[i] & m[i];
        m._feather = Math.max(0, Math.min(200, parseFloat($('ps-feather').value) || 0));
        selFromMask(m);
      }
      function selectPath(draw, op) { setSelection(maskFromDraw(draw), op); composite(); banner(sel ? 'Selected. Painting stays inside it.' : 'Nothing selected.'); }
      // The selection's box, with room for a soft edge.
      function selRect() {
        const f = Math.ceil((sel._feather || 0) * 1.5), b = selBounds;
        return { x0: Math.max(0, b.x0 - f), y0: Math.max(0, b.y0 - f), x1: Math.min(W - 1, b.x1 + f), y1: Math.min(H - 1, b.y1 + f) };
      }
      function drawSelDrag() {
        const line = (fn) => { vctx.save(); vctx.lineWidth = 1 / zoom; vctx.beginPath(); fn(); vctx.strokeStyle = 'rgba(0,0,0,.6)'; vctx.stroke(); vctx.setLineDash([4 / zoom, 4 / zoom]); vctx.strokeStyle = '#fff'; vctx.stroke(); vctx.restore(); };
        if (polyPts && polyPts.length) line(() => { polyPts.forEach((p, i) => i ? vctx.lineTo(p.x, p.y) : vctx.moveTo(p.x, p.y)); if (polyHover) vctx.lineTo(polyHover.x, polyHover.y); });
        if (!selDrag) return;
        const d = selDrag;
        line(() => {
          if (tool === 'selrect') vctx.rect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
          else if (tool === 'seloval') vctx.ellipse((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2, Math.abs(d.x1 - d.x0) / 2, Math.abs(d.y1 - d.y0) / 2, 0, 0, Math.PI * 2);
          else d.pts.forEach((p, i) => i ? vctx.lineTo(p.x, p.y) : vctx.moveTo(p.x, p.y));
        });
      }
      function polyDown(e, p) {
        if (!polyPts) { polyPts = [{ x: p.x, y: p.y }]; polyOp = selOp(e); drawOverlay(); return; }
        if (polyPts.length > 2 && near(polyPts[0], p, coarse() ? 20 : 10)) return polyDone();
        polyPts.push({ x: p.x, y: p.y }); drawOverlay();
      }
      function polyDone() {
        const q = polyPts; polyPts = null; polyHover = null; if (!q || q.length < 3) { drawOverlay(); return; }
        selectPath(x => { x.beginPath(); q.forEach((p, i) => i ? x.lineTo(p.x, p.y) : x.moveTo(p.x, p.y)); x.closePath(); x.fill(); }, polyOp);
      }

      // Rasterise a shape into a selection mask via an offscreen canvas.
      function maskFromDraw(drawFn) {
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d');
        x.fillStyle = '#fff'; drawFn(x);
        const d = x.getImageData(0, 0, W, H).data;
        const m = new Uint8Array(W * H);
        for (let i = 0, p = 0; i < d.length; i += 4, p++) if (d[i + 3] > 127) m[p] = 1;
        return m;
      }

      // Magic select: choose pixels close in colour to the one clicked.
      //   similarity  0%  = only a near-exact colour match
      //             100%  = everything (the whole canvas)
      // "Global" matches anywhere on the canvas rather than only the touching
      // region, and "Invert" selects everything except the match — handy for
      // grabbing a subject by clicking its background.
      // Samples a CLEAN flatten, never the on-screen canvas, which also carries
      // overlay graphics (ants, handles) that would corrupt the match.
      function magicSelect(sx, sy, op) {
        sx = Math.floor(sx); sy = Math.floor(sy);
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) return;
        const pct = parseInt($('ps-tol') ? $('ps-tol').value : 25) || 0;
        const invert = $('ps-invert') && $('ps-invert').checked;
        const global = $('ps-global') && $('ps-global').checked;
        // Map 0-100% onto colour distance. A linear map saturates almost at once
        // (everything within ~30% matches), so the top of the slider would do
        // nothing; squaring it keeps the low end fine-grained — where the useful
        // work happens on gradients — while still reaching "select everything".
        const maxDist = Math.sqrt(4 * 255 * 255);
        const limit = Math.pow(pct / 100, 2) * maxDist;

        const d = flatten().getContext('2d').getImageData(0, 0, W, H).data;
        const s = (sy * W + sx) * 4;
        const tr = d[s], tg = d[s + 1], tb = d[s + 2], ta = d[s + 3];
        const close = (i) => {
          const dr = d[i] - tr, dg = d[i + 1] - tg, db = d[i + 2] - tb, da = d[i + 3] - ta;
          return Math.sqrt(dr * dr + dg * dg + db * db + da * da) <= limit;
        };

        const m = new Uint8Array(W * H);
        if (global) {
          for (let p = 0; p < W * H; p++) if (close(p * 4)) m[p] = 1;
        } else {
          const stack = [[sx, sy]];
          while (stack.length) {
            const [x, y] = stack.pop();
            if (x < 0 || y < 0 || x >= W || y >= H) continue;
            const p = y * W + x;
            if (m[p]) continue;
            if (!close(p * 4)) continue;
            m[p] = 1;
            stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
          }
        }
        if (invert) for (let p = 0; p < m.length; p++) m[p] = m[p] ? 0 : 1;
        setSelection(m, op);
      }

      // Flip the current selection inside-out.
      function invertSelection() {
        if (floatSel) dropSelection();
        if (!sel) { selFromMask(new Uint8Array(W * H).fill(1)); composite(); return; }
        const m = new Uint8Array(W * H);
        for (let p = 0; p < sel.length; p++) m[p] = sel[p] ? 0 : 1;
        m._feather = sel._feather;
        selFromMask(m); composite();
      }

      // Build a canvas holding the selection as an alpha mask, for clipping.
      let selMaskCanvas = null;
      function selMaskToCanvas() {
        if (!sel) return null;
        if (selMaskCanvas && selMaskCanvas._for === sel) return selMaskCanvas;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d');
        const img = x.createImageData(W, H);
        for (let p = 0; p < sel.length; p++) { if (sel[p]) { const i = p * 4; img.data[i] = 255; img.data[i+1] = 255; img.data[i+2] = 255; img.data[i+3] = 255; } }
        x.putImageData(img, 0, 0);
        let out = c;
        if (sel._feather) { out = document.createElement('canvas'); out.width = W; out.height = H; const o = out.getContext('2d'); o.filter = `blur(${sel._feather / 2}px)`; o.drawImage(c, 0, 0); }
        out._for = sel; selMaskCanvas = out;
        return out;
      }

      // Apply a drawing operation restricted to the selection: draw into a scratch
      // canvas, mask it, then blit onto the layer.
      function withSelection(l, fn) {
        if (!sel) { fn(l.ctx); return; }
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d', { willReadFrequently: true });
        fn(x);
        x.globalCompositeOperation = 'destination-in';
        x.drawImage(selMaskToCanvas(), 0, 0);
        l.ctx.drawImage(c, 0, 0);
      }

      // Marching ants outline, drawn from the mask's edge pixels.
      // A quiet, slowly-crawling dotted outline. Deliberately soft: one thin line
      // that drifts a few pixels a second, rather than a hard black/white strobe.
      function drawAnts() {
        if (!sel || !selBounds) return;
        vctx.save();
        const px = 1 / zoom;                 // keep the line hairline at any zoom
        vctx.lineWidth = 1.25 * px;
        vctx.setLineDash([3 * px, 4 * px]);  // dotted, with clear gaps
        vctx.lineDashOffset = -selAnts * px;
        vctx.lineCap = 'round';
        if (sel._path == null) {           // worked out once for each selection
          const q = sel._path = new Path2D(), { x0, y0, x1, y1 } = selBounds;
          for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const p = y * W + x;
            if (!sel[p]) continue;
            if (!x || !sel[p - 1]) { q.moveTo(x, y); q.lineTo(x, y + 1); }
            if (x === W - 1 || !sel[p + 1]) { q.moveTo(x + 1, y); q.lineTo(x + 1, y + 1); }
            if (!y || !sel[p - W]) { q.moveTo(x, y); q.lineTo(x + 1, y); }
            if (y === H - 1 || !sel[p + W]) { q.moveTo(x, y + 1); q.lineTo(x + 1, y + 1); }
          }
        }
        // a soft dark halo underneath keeps the dots readable on light artwork,
        // without the hard alternating flash of a classic two-tone marquee
        vctx.strokeStyle = 'rgba(0,0,0,.45)';
        vctx.lineWidth = 2.5 * px;
        vctx.setLineDash([]);
        vctx.globalAlpha = 0.35;
        vctx.stroke(sel._path);
        vctx.globalAlpha = 1;
        vctx.setLineDash([3 * px, 4 * px]);
        vctx.lineDashOffset = -selAnts * px;
        vctx.lineWidth = 1.25 * px;
        vctx.strokeStyle = 'rgba(255,255,255,.95)';
        vctx.stroke(sel._path);
        vctx.restore();
      }

      // Which HUD groups each tool needs. The bottom bar shows only these, so it
      // always reflects the settings that actually apply to the current tool.
      const HUD_FOR = {
        brush:       ['colour','size','flow','hard','zoom'],
        pencil:      ['colour','size','flow','zoom'],
        marker:      ['colour','size','flow','hard','zoom'],
        airbrush:    ['colour','size','flow','zoom'],
        calligraphy: ['colour','size','flow','nib','zoom'],
        spray:       ['colour','size','flow','zoom'],
        eraser:      ['size','flow','hard','zoom'],
        smudge:      ['size','flow','zoom'],
        blurbrush:   ['size','flow','hard','zoom'],
        dodge:       ['size','flow','hard','zoom'],
        burn:        ['size','flow','hard','zoom'],
        clone:       ['size','flow','clonesrc','zoom'],
        triangle:    ['vecfill','size','dash','ratio'],
        hexagon:     ['vecfill','size','dash','ratio'],
        polygon:     ['sides','vecfill','size','dash','ratio'],
        star:        ['sides','vecfill','size','dash','ratio'],
        arrow:       ['vecfill','size','angle'],
        fill:        ['colour','tol','zoom'],
        gradient:    ['colour','flow','grad','zoom'],
        picker:      ['colour','zoom'],
        rect:        ['vecfill','size','corner','dash','ratio'],
        ellipse:     ['vecfill','size','dash','ratio'],
        line:        ['vecfill','size','dash','angle'],
        pen:         ['vecfill','size','dash','angle','pen'],
        objsel:      ['vecfill','size','corner','dash'],
        vedit:       ['vecfill','size','dash'],
        text:        ['colour','text','warp','zoom'],
        move:        ['autosel','align','zoom'],
        transform:   ['xform'],
        crop:        ['crop'],
        hand:        ['zoom'],
        zoom:        ['zoom'],
        puppet:      ['zoom'],
        selrect:     ['selmode','feather','selops','ratio'],
        seloval:     ['selmode','feather','selops','ratio'],
        lasso:       ['selmode','feather','selops'],
        polylasso:   ['selmode','feather','selops'],
        magic:       ['selmode','tol','feather','selops'],
        selmove:     ['selops','zoom']
      };
      // Which contextual settings block belongs to each tool. Mirrors the tool
      // families so the Tool tab shows brush settings for brushes, shape settings
      // for shapes, and so on.
      const TOOL_CTX = {
        brush:'brush', pencil:'brush', marker:'brush', airbrush:'brush', calligraphy:'brush',
        spray:'brush', eraser:'brush', smudge:'brush', blurbrush:'brush', clone:'brush',
        dodge:'brush', burn:'brush',
        line:'shape', rect:'shape', ellipse:'shape', triangle:'shape', hexagon:'shape',
        polygon:'shape', star:'shape', arrow:'shape', pen:'shape', objsel:'object', vedit:'object',
        text:'text',
        selrect:'select', seloval:'select', lasso:'select', polylasso:'select', magic:'select', selmove:'select',
        transform:'transform',
        fill:'none', gradient:'none', picker:'none', move:'none'
      };
      const CTX_LABEL = { object:'Object', brush:'Brush', shape:'Shape', text:'Text', select:'Selection', transform:'Transform', none:'Tool' };

      function syncToolContext(t) {
        const ctx = TOOL_CTX[t] || 'none';
        document.querySelectorAll('#psec-tool .tool-ctx').forEach(el => {
          el.style.display = el.dataset.ctx === ctx ? '' : 'none';
        });
        const name = $('tool-ctx-name');
        if (name) name.textContent = CTX_LABEL[ctx] || 'Tool';
        // mirror the polygon/star sides control both ways
        if (ctx === 'shape' && $('pb-sides-mirror') && $('ps-sides')) {
          $('pb-sides-mirror').value = $('ps-sides').value;
          if ($('pb-sides-val')) $('pb-sides-val').textContent = $('ps-sides').value;
        }
        // Bring the Tool tab forward when the picked tool actually has settings to
        // show (brush/shape/text), echoing how the 3D sketch tab appears on demand.
        // Tools with nothing extra (fill, picker, move) don't yank the panel around,
        // and we never override the Layers/Image/Files tab if the user is sitting
        // there on purpose AND the tool has no settings.
        if (_wired && ctx !== 'none' && !(wideScreen() && _userPickedTab === 'colour')) {
          showPaintTab('tool');
        }
      }

      // Switch the paint sidebar to a given tab. Extracted so picking a tool can
      // bring its settings forward automatically, the way selecting Sketch on the
      // 3D side reveals the sketch tab.
      //
      // On a wide screen the layers have their own space under the tabs and always
      // show; the tabs only choose what sits above them.
      let _upper = 'colour';
      function showPaintTab(t, force) {
        const wide = wideScreen();
        if (wide && t === 'layers') t = _upper; else if (t !== 'layers') _upper = t;
        if (force) _userPickedTab = t;
        document.querySelectorAll('#paint-tabs button[data-ptab]').forEach(x =>
          x.classList.toggle('active', x.dataset.ptab === t));
        const btn = document.querySelector('#paint-tabs button[data-ptab="' + t + '"]');
        if (btn && $('paint-panel-title')) $('paint-panel-title').textContent = btn.textContent;
        ['layers','colour','tool','image','files'].forEach(k => {   // 'files' still hidden//shown so its controls keep working
          const el = $('psec-' + k); if (el) el.style.display = (k === t || (wide && k === 'layers')) ? '' : 'none';
        });
        // The History and Swatches docks belong with Layers, so they follow it
        // rather than being hidden behind their own tab.
        document.querySelectorAll('[data-ptab-keep]').forEach(el => {
          el.style.display = (el.dataset.ptabKeep === t) ? '' : 'none';
        });
      }
      // Remember the last tab the user chose by hand, so we don't yank them to Tool
      // if they're deliberately sitting on Layers while trying tools.
      let _userPickedTab = 'layers';
      let _wired = false;


      function syncHud() {
        const want = HUD_FOR[tool] || ['zoom'];
        document.querySelectorAll('#paint-hud .hud-group').forEach(g => {
          g.style.display = want.includes(g.dataset.for) ? '' : 'none';
        });
        const n = $('ps-toolname');
        if (n) { n.innerHTML = svg(tool); const s = document.createElement('span'); s.textContent = shortName(labelOf(tool)); n.append(s); }
        const fin = $('ps-pen-done'); if (fin) { fin.disabled = penPts.length < 2; $('ps-pen-close').disabled = penPts.length < 3; }
      }

      // ── The view: pan, zoom, rulers, guides and snapping ────────────────────
      // Artwork is drawn on #paint-canvas at its real size. Handles, outlines and
      // guides are drawn on a second canvas that covers the whole view at screen
      // resolution, so they stay sharp at any zoom and can run past the artwork.
      let panX = 0, panY = 0;
      let overlayCv = null, overlayCtx = null, rulerTop = null, rulerLeft = null;
      const RULER = 18;
      const wideScreen = () => window.matchMedia('(min-width: 901px)').matches;
      const viewOn = (id) => !window.msLayout || msLayout.isOn(id);
      const cssVar = (n) => getComputedStyle(document.body).getPropertyValue(n).trim() || '#c2895f';

      function setupView() {
        const vp = $('paint-viewport'); if (!vp) return;
        overlayCv = document.createElement('canvas'); overlayCv.className = 'ps-overlay';
        overlayCtx = overlayCv.getContext('2d');
        rulerTop = document.createElement('canvas'); rulerTop.className = 'ps-ruler top';
        rulerLeft = document.createElement('canvas'); rulerLeft.className = 'ps-ruler left';
        rulerTop.title = rulerLeft.title = 'Drag out a guide. Drag a guide off the picture to remove it.';
        vp.append(overlayCv, rulerTop, rulerLeft);
        // Pointer down anywhere in the view counts, so handles beyond the edge of
        // the artwork can be grabbed and strokes can start outside it.
        vp.addEventListener('pointerdown', viewDown, { passive: false });
        vp.addEventListener('pointermove', viewMove, { passive: false });
        vp.addEventListener('pointerup', viewUp);
        vp.addEventListener('pointercancel', viewUp);
        vp.addEventListener('pointerleave', () => { if (cursorPos) { cursorPos = null; drawOverlay(); } });
        vp.addEventListener('contextmenu', (e) => e.preventDefault());
        vp.addEventListener('wheel', viewWheel, { passive: false });
        window.addEventListener('keydown', (e) => {
          if (e.code !== 'Space' || liveText || Keys.scopeNow() !== 'paint' || /^(INPUT|TEXTAREA|SELECT)$/.test((e.target || {}).tagName)) return;
          if (document.querySelector('.menu-drop.open, .mask-dialog.open, .bd-dialog.open, .fx-dialog.open')) return;
          e.preventDefault();
          if (!spaceDown) { spaceDown = true; setCursor('grab'); }
        });
        window.addEventListener('keyup', (e) => { if (e.code === 'Space' && spaceDown) { spaceDown = false; setCursor(); } });
        window.addEventListener('blur', () => { if (spaceDown) { spaceDown = false; setCursor(); } });
        window.matchMedia('(min-width: 901px)').addEventListener('change', placeBars);
        placeBars();
      }

      // On a wide screen the colours sit at the foot of the tool strip and the zoom
      // in the status bar. On a phone both join the bar along the bottom.
      function placeBars() {
        const hud = $('paint-hud'), col = document.querySelector('.hud-group[data-for="colour"]'), z = document.querySelector('.hud-group[data-for="zoom"]');
        if (wideScreen()) { $('paint-rail').append(col); $('ps-status-zoom').append(z); col.style.display = z.style.display = ''; }
        else { hud.prepend(col); hud.append(z); }
        syncHud(); showPaintTab(_userPickedTab);
        if ($('paint-app').style.display !== 'none') fitZoom();
      }

      const CURSORS = { move: 'move', selmove: 'move', objsel: 'default', vedit: 'default', text: 'text', hand: 'grab', zoom: 'zoom-in', picker: 'crosshair' };
      function setCursor(c) {
        const v = c || (spaceDown ? 'grab' : RING_TOOLS.test(tool) ? 'none' : CURSORS[tool] || 'crosshair');
        view.style.cursor = v; const vp = $('paint-viewport'); if (vp) vp.style.cursor = v;
      }

      // ── Drawing the overlay ──
      function drawOverlay() {
        if (!overlayCtx) return;
        const vp = $('paint-viewport'), dpr = Math.min(3, window.devicePixelRatio || 1);
        const vw = vp.clientWidth, vh = vp.clientHeight; if (!vw || !vh) return;
        if (overlayCv.width !== Math.round(vw * dpr) || overlayCv.height !== Math.round(vh * dpr)) {
          overlayCv.width = Math.round(vw * dpr); overlayCv.height = Math.round(vh * dpr);
        }
        const c = overlayCtx, o = viewOrigin();
        c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, overlayCv.width, overlayCv.height);
        c.setTransform(zoom * dpr, 0, 0, zoom * dpr, o.x * dpr, o.y * dpr);
        const keep = vctx; vctx = c;          // the drawing code below all uses vctx
        try {
          drawGuides(); drawAnts(); drawSelDrag(); drawVectorHandles(); drawObjectBox(); drawPenOverlay();
          drawTransformOverlay(); drawCropOverlay(); drawLiveText(); drawPuppetOverlay(); drawSnapLines(); drawBrushCursor();
        } finally { vctx = keep; }
      }
      // Where the artwork's top left corner sits in the view, in screen pixels.
      function viewOrigin() {
        const vp = $('paint-viewport');
        return { x: Math.round((vp.clientWidth - W * zoom) / 2 + panX), y: Math.round((vp.clientHeight - H * zoom) / 2 + panY) };
      }

      // ── Pan and zoom ──
      function clampPan() {
        const vp = $('paint-viewport'), mx = (vp.clientWidth + W * zoom) / 2 - 60, my = (vp.clientHeight + H * zoom) / 2 - 60;
        panX = Math.max(-mx, Math.min(mx, panX)); panY = Math.max(-my, Math.min(my, panY));
      }
      function zoomTo(z, cx, cy) {
        const r = $('paint-viewport').getBoundingClientRect(), o = viewOrigin();
        if (cx == null) { cx = r.left + r.width / 2; cy = r.top + r.height / 2; }
        const px = (cx - r.left - o.x) / zoom, py = (cy - r.top - o.y) / zoom;
        zoom = Math.max(0.05, Math.min(32, z));
        panX = cx - r.left - px * zoom - (r.width - W * zoom) / 2;
        panY = cy - r.top - py * zoom - (r.height - H * zoom) / 2;
        sizeWrap();
      }
      function viewWheel(e) {
        if (e.target.closest('.ps-ruler') && !e.ctrlKey) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1;
        const dx = e.deltaX * unit, dy = e.deltaY * unit;
        if (e.ctrlKey || e.metaKey || e.altKey) { zoomTo(zoom * Math.exp(-Math.max(-60, Math.min(60, dy)) * 0.006), e.clientX, e.clientY); return; }
        if (e.shiftKey && !dx) panX -= dy; else { panX -= dx; panY -= dy; }
        sizeWrap();
      }

      // ── Pointers: what belongs to the view, before any tool sees it ──
      let spaceDown = false, panDrag = null, pinch = null, guideDrag = null;
      const fingers = new Map();
      function viewDown(e) {
        endColourTarget();
        const vp = $('paint-viewport');
        if (e.pointerType === 'touch') {
          fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
          if (fingers.size === 2) { abortGesture(e); startPinch(); }
          if (fingers.size > 1) { e.preventDefault(); return; }
        }
        const ruler = e.target.closest('.ps-ruler');
        if (ruler) { vp.setPointerCapture(e.pointerId); guideDrag = { axis: ruler === rulerTop ? 'h' : 'v', i: -1 }; e.preventDefault(); return; }
        if (e.button === 1 || spaceDown || tool === 'hand') {
          e.preventDefault(); vp.setPointerCapture(e.pointerId);
          panDrag = { x: e.clientX, y: e.clientY, px: panX, py: panY }; setCursor('grabbing'); return;
        }
        if (e.button > 1) return;
        if (tool === 'zoom') { zoomTo(e.altKey ? zoom / 1.5 : zoom * 1.5, e.clientX, e.clientY); return; }
        if (tool === 'move' || tool === 'objsel') {
          const g = guideAt(pos(e)); if (g) { vp.setPointerCapture(e.pointerId); guideDrag = g; return; }
        }
        onDown(e);
      }
      function viewMove(e) {
        if (fingers.has(e.pointerId)) fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch) { e.preventDefault(); movePinch(); return; }
        if (guideDrag) {
          const p = pos(e), list = guides[guideDrag.axis], v = Math.round(guideDrag.axis === 'h' ? p.y : p.x);
          if (guideDrag.i < 0) { guideDrag.i = list.length; list.push(v); } else list[guideDrag.i] = v;
          drawOverlay(); return;
        }
        if (panDrag) { panX = panDrag.px + e.clientX - panDrag.x; panY = panDrag.py + e.clientY - panDrag.y; sizeWrap(); return; }
        const at = $('ps-status-pos');
        if (at && wideScreen()) { const p = pos(e), inside = p.x >= 0 && p.y >= 0 && p.x < W && p.y < H; at.textContent = inside ? Math.floor(p.x) + ', ' + Math.floor(p.y) : ''; }
        if (tool === 'hand' || tool === 'zoom' || spaceDown) return;
        onMove(e);
      }
      function viewUp(e) {
        fingers.delete(e.pointerId);
        if (pinch) { if (!fingers.size) pinch = null; return; }
        if (guideDrag) {
          const g = guideDrag; guideDrag = null;
          const v = guides[g.axis][g.i], max = g.axis === 'h' ? H : W;
          if (g.i >= 0) { if (v < 0 || v > max) guides[g.axis].splice(g.i, 1); saveSoon(); }
          drawOverlay(); return;
        }
        if (panDrag) { panDrag = null; setCursor(); return; }
        if (tool === 'hand' || tool === 'zoom') return;
        onUp(e);
      }
      function pinchNow() {
        const [a, b] = [...fingers.values()];
        return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
      function startPinch() { pinch = pinchNow(); }
      function movePinch() {
        if (fingers.size < 2) return;
        const n = pinchNow();
        panX += n.x - pinch.x; panY += n.y - pinch.y;
        zoomTo(zoom * n.d / pinch.d, n.x, n.y); pinch = n;
      }
      // A second finger means "move the view", so whatever the first one began is
      // taken back rather than left as a stray mark.
      function abortGesture(e) {
        if (!drawing && !penDrag) return;
        const l = active();
        if (tool === 'pen') { penPts.pop(); penDrag = false; previewShape = null; composite(); return; }
        if (RING_TOOLS.test(tool) && l) {
          drawing = false; last = null; strokeScratch = null;
          if (_strokeRaf) { cancelAnimationFrame(_strokeRaf); _strokeRaf = 0; _strokeLayer = null; }
          const s = history[histIndex] && history[histIndex].layers.find(x => x.id === l.id), masked = maskEditing && l.id === maskEditLayerId;
          const png = s && (masked ? s.mask : s.data);
          if (png) withPixels(png, (img) => {
            if (!img) return;
            l.ctx.setTransform(1, 0, 0, 1, 0, 0); l.ctx.clearRect(0, 0, W, H); l.ctx.drawImage(img, 0, 0);
            if (!masked && l.texts && l.texts.length) renderTextLayer(l);
            touch(l); composite();
          });
          return;
        }
        if (selDrag || DRAG_SHAPES.test(tool) || tool === 'gradient') {
          drawing = false; selDrag = null; previewShape = null; shapeStart = null; gradStart = null; composite(); return;
        }
        onUp(e);
      }

      // ── Rulers ──
      function drawRulers() {
        if (!rulerTop || !wideScreen() || !viewOn('rulers')) return;
        const vp = $('paint-viewport'), dpr = window.devicePixelRatio || 1, o = viewOrigin();
        let step = 1; for (const s of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]) { step = s; if (s * zoom >= 56) break; }
        const line = cssVar('--s-650'), ink = cssVar('--text-muted'), back = cssVar('--s-850');
        [[rulerTop, vp.clientWidth, o.x, true], [rulerLeft, vp.clientHeight, o.y, false]].forEach(([cv, len, from, across]) => {
          const w = across ? len : RULER, h = across ? RULER : len;
          cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.width = w + 'px'; cv.style.height = h + 'px';
          const c = cv.getContext('2d'); c.setTransform(dpr, 0, 0, dpr, 0, 0);
          c.fillStyle = back; c.fillRect(0, 0, w, h);
          c.strokeStyle = line; c.fillStyle = ink; c.font = '10px Inter, sans-serif'; c.lineWidth = 1; c.beginPath();
          const small = step / (step % 5 === 0 && step >= 5 ? 5 : 2);
          for (let v = Math.floor(-from / zoom / step) * step; v * zoom + from < len; v += small) {
            const at = Math.round(v * zoom + from) + 0.5, big = Math.abs(v / step - Math.round(v / step)) < 1e-6;
            if (at < RULER) continue;
            const a = big ? 0 : RULER - 5;
            if (across) { c.moveTo(at, a); c.lineTo(at, RULER); } else { c.moveTo(a, at); c.lineTo(RULER, at); }
            if (!big) continue;
            const t = String(Math.round(v));
            if (across) c.fillText(t, at + 3, 10);
            else { c.save(); c.translate(10, at + 3); c.rotate(-Math.PI / 2); c.textAlign = 'right'; c.fillText(t, 0, 0); c.restore(); }
          }
          c.stroke();
        });
      }

      // ── Guides ──
      let guides = { v: [], h: [] };
      function guideAt(p) {
        if (!viewOn('guides')) return null;
        const near = 4 / zoom;
        for (const axis of ['v', 'h']) { const i = guides[axis].findIndex(g => Math.abs(g - (axis === 'v' ? p.x : p.y)) < near); if (i >= 0) return { axis, i }; }
        return null;
      }
      // Long lines across the whole view, not just the artwork.
      function viewSpan() { const vp = $('paint-viewport'), o = viewOrigin(); return { x0: -o.x / zoom, y0: -o.y / zoom, x1: (vp.clientWidth - o.x) / zoom, y1: (vp.clientHeight - o.y) / zoom }; }
      function longLine(axis, v) {
        const s = viewSpan();
        vctx.beginPath();
        if (axis === 'v') { vctx.moveTo(v, s.y0); vctx.lineTo(v, s.y1); } else { vctx.moveTo(s.x0, v); vctx.lineTo(s.x1, v); }
        vctx.stroke();
      }
      function drawGuides() {
        if (!viewOn('guides')) return;
        vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1 / zoom;
        guides.v.forEach(v => longLine('v', v)); guides.h.forEach(v => longLine('h', v));
      }
      function clearGuides() { guides = { v: [], h: [] }; drawOverlay(); saveSoon(); banner('Guides cleared.'); }

      // ── Snapping ──
      // A box being moved (or a single point, as a box with no size) is nudged so an
      // edge or its middle lines up with a guide, the picture, or another object.
      let snapOn = true, snapLines = [];
      try { snapOn = localStorage.getItem('modelsmith_paint_snap') !== '0'; } catch (e) {}
      function toggleSnap() { snapOn = !snapOn; try { localStorage.setItem('modelsmith_paint_snap', snapOn ? '1' : '0'); } catch (e) {} banner(snapOn ? 'Snapping on. Hold Ctrl to move freely.' : 'Snapping off.'); }
      function snapTargets(skip) {
        const t = { v: [0, W / 2, W], h: [0, H / 2, H] };
        if (viewOn('guides')) { t.v.push(...guides.v); t.h.push(...guides.h); }
        layers.forEach(l => {
          if (l.kind !== 'vector' || !effVisible(l)) return;
          l.shapes.forEach(s => { if (skip && skip.includes(s)) return; const b = shapeBounds(s); t.v.push(b.x0, (b.x0 + b.x1) / 2, b.x1); t.h.push(b.y0, (b.y0 + b.y1) / 2, b.y1); });
        });
        return t;
      }
      function snapBox(b, targets, e) {
        snapLines = [];
        if (!snapOn || (e && (e.ctrlKey || e.metaKey))) return { dx: 0, dy: 0 };
        const reach = 6 / zoom;
        const best = (vals, list, axis) => {
          let d = reach, by = 0, at = null;
          vals.forEach(v => list.forEach(t => { if (Math.abs(t - v) < d) { d = Math.abs(t - v); by = t - v; at = t; } }));
          if (at != null) snapLines.push([axis, at]);
          return by;
        };
        return { dx: best([b.x0, (b.x0 + b.x1) / 2, b.x1], targets.v, 'v'), dy: best([b.y0, (b.y0 + b.y1) / 2, b.y1], targets.h, 'h') };
      }
      function snapPoint(p, e, targets) {
        const d = snapBox({ x0: p.x, y0: p.y, x1: p.x, y1: p.y }, targets || snapTargets(), e);
        return { ...p, x: p.x + d.dx, y: p.y + d.dy };
      }
      function drawSnapLines() {
        if (!snapLines.length || !(drawing || penDrag)) return;
        vctx.strokeStyle = '#e8649a'; vctx.lineWidth = 1 / zoom;
        snapLines.forEach(([a, v]) => longLine(a, v));
      }
      // ── Text ────────────────────────────────────────────────────────────────
      // Draws with the same fonts as the 3D side. three.js typeface JSON stores each
      // glyph as an SVG-ish command string ("m/l/q/b/z", endpoint-first for curves)
      // in font units; we walk that directly onto a Path2D, so no three.js needed.
      let textPlace = null;   // { x, y, str } while typing
      let lastMagic = null;   // last magic-select click, so settings can re-run it

      // Walk a three.js typeface glyph outline onto a Path2D.
      //
      // Two things matter here, both easy to get wrong:
      //  1. Curve commands are ENDPOINT-FIRST — 'q endX endY ctrlX ctrlY' and
      //     'b endX endY c1X c1Y c2X c2Y' — not controls-first as you'd expect.
      //  2. The Y axis is ALREADY flipped in the stored data (opentypeToThreeFont
      //     negates it at conversion time, because font units are Y-up and canvas
      //     is Y-down). Negating again here would flip it back AND leave each
      //     curve's controls mismatched with its endpoints — which shattered every
      //     round letter (e, o, s, a) while straight ones (T, l, i) looked fine.
      function glyphPath(glyph, upm, size) {
        const p = new Path2D();
        if (!glyph || !glyph.o) return p;
        const t = glyph.o.split(/\s+/);
        const k = size / upm;
        let i = 0;
        const n = () => parseFloat(t[i++]) * k;
        while (i < t.length) {
          const c = t[i++];
          if (c === 'm') { const x = n(), y = n(); p.moveTo(x, y); }
          else if (c === 'l') { const x = n(), y = n(); p.lineTo(x, y); }
          else if (c === 'q') {           // q endX endY ctrlX ctrlY
            const ex = n(), ey = n(), cx1 = n(), cy1 = n();
            p.quadraticCurveTo(cx1, cy1, ex, ey);
          } else if (c === 'b') {         // b endX endY c1X c1Y c2X c2Y
            const ex = n(), ey = n(), c1x = n(), c1y = n(), c2x = n(), c2y = n();
            p.bezierCurveTo(c1x, c1y, c2x, c2y, ex, ey);
          } else if (c === 'z') { p.closePath(); }
        }
        return p;
      }

      // Draw a string; returns its measured width so we can centre/preview it.
      // Text warping. Each glyph is positioned along the run as usual, then given an
      // extra transform based on how far along it sits (t, from 0 to 1). Because the
      // transform is applied to the whole glyph rather than its individual points,
      // the outlines stay crisp — no re-tessellation and no broken curves.
      //   arch / arc   — glyphs ride a curve and rotate to follow its tangent
      //   bulge        — scaled taller in the middle, or at the ends for a waist
      //   skew         — a horizontal shear, for an italic or "in motion" look
      //   rise         — a straight diagonal climb
      //   wave         — a sine that runs along the string
      // Roughly half the cap height — where a glyph's visual centre sits above its
      // baseline. Used so symmetric warps grow evenly in both directions.
      const MID_RATIO = 0.35;
      function warpGlyph(ctx, mode, t, amount, size, total) {
        if (!mode || mode === 'none' || !amount) return;
        const c = (t - 0.5) * 2;                    // -1 at the left, +1 at the right
        switch (mode) {
          case 'arch': case 'arc': {
            const depth = size * 1.6 * amount;
            const dir = mode === 'arch' ? -1 : 1;
            ctx.translate(0, dir * depth * (c * c - 1) * -1);
            ctx.rotate(dir * -c * amount * 0.9);
            break;
          }
          // Bulge and waist scale about the glyph's MIDDLE, not its baseline.
          // ctx.scale() works about the current origin, which sits on the baseline,
          // so scaling there only pushed the tops of the letters up and left the
          // bottoms flat. Shifting to the glyph's centre first makes it grow (or
          // pinch) evenly above and below, which is what these effects should do.
          case 'bulge': {
            const s = 1 + (1 - c * c) * amount;
            const mid = -size * MID_RATIO;      // glyph centre, in pre-flip canvas space
            ctx.translate(0, mid); ctx.scale(1, s); ctx.translate(0, -mid);
            break;
          }
          case 'waist': {
            const s = Math.max(0.15, 1 - (1 - c * c) * amount * 0.75);
            const mid = -size * MID_RATIO;
            ctx.translate(0, mid); ctx.scale(1, s); ctx.translate(0, -mid);
            break;
          }
          case 'skew':
            // Shear scaled by size so the lean is obvious at any point size.
            ctx.transform(1, 0, -amount * 0.9, 1, 0, 0);
            break;
          case 'rise':
            ctx.translate(0, -c * size * amount);
            break;
          case 'wave':
            ctx.translate(0, Math.sin(t * Math.PI * 2) * size * 0.55 * amount);
            ctx.rotate(Math.cos(t * Math.PI * 2) * amount * 0.5);
            break;
        }
      }
      function drawText(ctx, data, str, x, y, size, fill, warp, amount) {
        if (!data || !data.glyphs) return 0;
        const upm = data.resolution || 1000;
        let cursor = 0;
        // Total advance is needed up front so each glyph knows how far along it is.
        const total = measureText(data, str, size) || 1;
        ctx.save();
        ctx.fillStyle = fill;
        for (const ch of str) {
          const g = data.glyphs[ch];
          if (!g) { cursor += (upm * 0.4) * (size / upm); continue; }
          if (g.o) {
            ctx.save();
            ctx.translate(x + cursor, y);
            if (warp && warp !== 'none') {
              const adv = (g.ha || upm * 0.5) * (size / upm);
              warpGlyph(ctx, warp, (cursor + adv / 2) / total, amount || 0, size, total);
            }
            // Stored outlines are Y-up (font convention, as three.js expects); the
            // canvas is Y-down, so the axis is flipped once here at draw time.
            // This is a context transform, so it mirrors the finished path and
            // cannot distort it. Note the distinction: negating Y per-coordinate
            // INSIDE glyphPath would desynchronise each curve's controls from its
            // endpoints and shatter round glyphs — that's a different bug, and why
            // the flip belongs here and nowhere else.
            ctx.scale(1, -1);
            ctx.fill(glyphPath(g, upm, size));
            ctx.restore();
          }
          cursor += (g.ha || upm * 0.5) * (size / upm);
        }
        ctx.restore();
        return cursor;
      }
      function measureText(data, str, size) {
        if (!data || !data.glyphs) return 0;
        const upm = data.resolution || 1000;
        let w = 0;
        for (const ch of str) {
          const g = data.glyphs[ch];
          w += ((g && g.ha) || upm * 0.5) * (size / upm);
        }
        return w;
      }

      // Fonts available to the paint side: the same built-ins the 3D tool uses
      // (fetched once and cached) plus anything the user uploaded.
      const paintFonts = {};    // key -> typeface data
      function paintFontData(key) {
        if (paintFonts[key]) return Promise.resolve(paintFonts[key]);
        // uploaded fonts are already converted and stored by the 3D side
        try {
          const store = JSON.parse(localStorage.getItem('modelsmith_fonts_v2') || '{}');
          if (store[key] && store[key].data) { paintFonts[key] = store[key].data; return Promise.resolve(paintFonts[key]); }
        } catch (e) {}
        // Built-ins are embedded in the page — no network needed.
        if (window.MODELSMITH_FONTS && window.MODELSMITH_FONTS[key]) {
          paintFonts[key] = window.MODELSMITH_FONTS[key].data;
          return Promise.resolve(paintFonts[key]);
        }
        return Promise.reject(new Error('Unknown font: ' + key));
      }

      // Keep the paint font dropdown in step with the 3D one (incl. uploads).
      // Uploaded fonts are read straight from storage rather than scraped from the
      // 3D <select>, so they're available even if the 3D side hasn't started yet.
      function syncFontList() {
        const mine = $('ps-font');
        if (!mine) return;
        const keep = mine.value;
        mine.innerHTML = '';
        const add = (v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; mine.appendChild(o); };
        // built-ins are embedded in the page (see MODELSMITH_FONTS)
        Object.keys(window.MODELSMITH_FONTS || {}).forEach(k => add(k, window.MODELSMITH_FONTS[k].family));
        try {
          const store = JSON.parse(localStorage.getItem('modelsmith_fonts_v2') || '{}');
          Object.keys(store).forEach(k => {
            if (store[k] && store[k].data) add(k, (store[k].family || k) + ' (uploaded)');
          });
        } catch (e) { /* no uploads stored */ }
        if (keep && [...mine.options].some(o => o.value === keep)) mine.value = keep;
      }

      // ── Live text ───────────────────────────────────────────────────────────
      // Text stays live after you place it: draggable, and re-renderable with a
      // different font, size or colour. It's only baked into the layer's pixels
      // when you commit it (Enter, another tool, or clicking elsewhere), so you
      // can keep adjusting until it's right.
      let liveText = null;    // { str, x, y, key, size, colour, warp, amount }
      let textDrag = null;
      let caretOn = true, caretTimer = null;

      // Begin (or resume) typing directly on the canvas. `existing` carries the
      // font/size/colour of a committed object being re-edited.
      function startLiveText(p, prefill, existing) {
        const key = existing ? existing.key : ($('ps-font') ? $('ps-font').value : 'ms_sans');
        const size = existing ? existing.size
                              : (parseInt($('ps-textsize') ? $('ps-textsize').value : 48) || 48);
        liveText = {
          str: prefill || '',
          x: p.x, y: p.y,
          key, size,
          colour: existing ? existing.colour : toolColor(),
          warp: existing && existing.warp ? existing.warp : ($('ps-warp') ? $('ps-warp').value : 'none'),
          amount: existing && existing.amount != null ? existing.amount
                  : (parseInt($('ps-warp-amt') ? $('ps-warp-amt').value : 40) || 40) / 100,
          // Editing an existing text object must NOT spawn another layer.
          editing: !!existing
        };
        ensureTextFont(key).then(() => composite()).catch(() => {});
        startCaret();
        focusTextCapture();
        composite();
        banner('Type to add text · Enter commits · Esc discards');
      }

      // Touch keyboards only appear for a focused, editable element — a canvas can
      // never summon one, so on a tablet the live text had no way to receive input.
      // This hidden field is focused whenever text goes live: iOS/Android raise the
      // keyboard for it, and whatever is typed is mirrored straight into liveText.
      // It's positioned over the caret (not off-screen) because browsers refuse to
      // show the keyboard for a field outside the viewport, and kept visually
      // invisible so it never covers the artwork.
      let textCapture = null;
      function ensureTextCapture() {
        if (textCapture) return textCapture;
        const el = document.createElement('textarea');
        el.id = 'ps-text-capture';
        el.setAttribute('autocomplete', 'off');
        el.setAttribute('autocorrect', 'off');
        el.setAttribute('autocapitalize', 'off');
        el.setAttribute('spellcheck', 'false');
        el.style.cssText = 'position:fixed; opacity:0; pointer-events:none; z-index:-1;' +
                           'width:1px; height:1px; padding:0; border:0; margin:0;' +
                           'resize:none; overflow:hidden; background:transparent; color:transparent;';
        document.body.appendChild(el);
        // Mirror the field into the live text. Using 'input' rather than key events
        // means IME composition, autocorrect and paste all work.
        el.addEventListener('input', () => {
          if (!liveText) return;
          liveText.str = el.value;
          composite();
        });
        el.addEventListener('keydown', (ev) => {
          if (!liveText) return;
          if (ev.key === 'Enter') { ev.preventDefault(); commitText(); }
          else if (ev.key === 'Escape') {
            ev.preventDefault();
            liveText = null; textDrag = null; stopCaret(); blurTextCapture();
            composite(); banner('Text discarded.');
          }
        });
        textCapture = el;
        return el;
      }
      function focusTextCapture() {
        const el = ensureTextCapture();
        el.value = liveText ? liveText.str : '';
        // Sit it under the caret so the browser counts it as on-screen.
        try {
          const b = liveTextBox();
          if (b && view) {
            const r = view.getBoundingClientRect();
            el.style.left = Math.round(r.left + (b.x + b.w) * zoom) + 'px';
            el.style.top  = Math.round(r.top  + b.y * zoom) + 'px';
          }
        } catch (e) { /* positioning is a nicety, not a requirement */ }
        setTimeout(() => { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }, 0);
      }
      // Keep the hidden field matching liveText when the desktop path edits it, so
      // switching between typing on a keyboard and a tablet mid-edit stays coherent.
      function syncTextCapture() {
        if (textCapture && liveText) textCapture.value = liveText.str;
      }
      function blurTextCapture() {
        if (textCapture) { try { textCapture.blur(); } catch (e) {} }
      }
      // A blinking caret makes it obvious the canvas is accepting keystrokes.
      function startCaret() {
        stopCaret();
        caretOn = true;
        caretTimer = setInterval(() => { caretOn = !caretOn; if (liveText) composite(); }, 530);
      }
      function stopCaret() {
        if (caretTimer) { clearInterval(caretTimer); caretTimer = null; }
        caretOn = true;
      }

      function ensureTextFont(key) {
        return paintFontData(key).then(d => { paintFonts[key] = d; return d; });
      }

      // Where the live text sits, in canvas coords. Centred on its anchor.
      function liveTextBox() {
        if (!liveText) return null;
        const data = paintFonts[liveText.key];
        if (!data) return null;
        const w = measureText(data, liveText.str, liveText.size);
        const h = liveText.size;
        return { x: liveText.x - w / 2, y: liveText.y - h * 0.35, w, h };
      }
      function hitLiveText(p) {
        const b = liveTextBox();
        if (!b) return false;
        const pad = 6;
        return p.x >= b.x - pad && p.x <= b.x + b.w + pad &&
               p.y >= b.y - pad && p.y <= b.y + b.h + pad;
      }

      // Draw the live text plus a light frame, as an overlay on the composite.
      function drawLiveText() {
        if (!liveText) return;
        const data = paintFonts[liveText.key];
        if (!data) return;
        const w = measureText(data, liveText.str, liveText.size);
        drawText(vctx, data, liveText.str, liveText.x - w / 2, liveText.y + liveText.size * 0.35,
                 liveText.size, liveText.colour, liveText.warp, liveText.amount);
        const b = liveTextBox();
        if (!b) return;
        vctx.save();
        vctx.strokeStyle = 'rgba(90,200,255,.9)';
        vctx.lineWidth = 1 / zoom;
        vctx.setLineDash([4 / zoom, 3 / zoom]);
        vctx.strokeRect(b.x - 4 / zoom, b.y - 4 / zoom, b.w + 8 / zoom, b.h + 8 / zoom);
        vctx.restore();
        // Blinking caret at the end of the run, so it's clear the canvas has focus
        // and an empty text box is still visible before anything is typed.
        if (caretOn) {
          vctx.save();
          vctx.fillStyle = liveText.colour || '#000';
          vctx.fillRect(b.x + b.w + 2 / zoom, b.y, Math.max(1.5 / zoom, liveText.size * 0.05), b.h);
          vctx.restore();
        }
      }

      // Bake the live text into the active layer.
      // Commit the live text to the active layer AS AN EDITABLE OBJECT. Rather than
      // baking straight to pixels (which makes it permanent and un-retypeable), the
      // text is stored on the layer and re-rendered from its string/font/size. The
      // text tool can hit-test these later to re-open them for editing. A separate
      // "flatten text" bakes them to pixels only when the user explicitly wants that.
      // When a vector shape is drawn and the current layer can't hold shapes, make
      // a vector layer for it automatically — the way Photoshop, Affinity and
      // Illustrator all behave. Otherwise the shape silently stamps into pixels and
      // is no longer editable, which is a surprise you only notice later.
      function layerForShape() {
        const l = active();
        if (l && l.kind === 'vector') return l;
        const auto = $('ps-autovec');
        if (auto && !auto.checked) return l;          // user opted out
        const nl = addLayer('vector', 'Shape');
        return nl;
      }

      function commitText() {
        if (!liveText) return;
        const data = paintFonts[liveText.key];
        // New text gets its OWN layer, the way Photoshop and Affinity do — so it
        // can be moved, restyled, masked and reordered without disturbing whatever
        // was underneath. Editing existing text (liveText.editing) stays on the
        // layer it already belongs to.
        let l;
        if (liveText.editing) {
          l = active();
        } else {
          const label = (liveText.str || '').trim().slice(0, 22) || 'Text';
          l = addLayer('raster', label);
        }
        if (!l || !data) { liveText = null; composite(); return; }
        if (!l.texts) l.texts = [];
        l.texts.push({
          str: liveText.str, x: liveText.x, y: liveText.y,
          key: liveText.key, size: liveText.size, colour: liveText.colour,
          warp: liveText.warp, amount: liveText.amount
        });
        const s = liveText.str;
        liveText = null; textDrag = null; stopCaret(); blurTextCapture();
        renderTextLayer(l);
        composite(); pushHistory('Text'); renderLayerList();
        banner('Text added on its own layer — click it with the Text tool to edit.');
      }

      // Re-render a layer's editable text objects. Text sits in its own scratch that
      // composites over the layer's painted pixels, so editing a caption never
      // disturbs brushwork underneath. We keep the raw painted pixels in _paint and
      // rebuild canvas = paint + texts on every change.
      function renderTextLayer(l) {
        if (!l.texts || !l.texts.length) {
          // nothing to overlay — if we had stashed paint, restore it
          if (l._paint) { l.ctx.setTransform(1,0,0,1,0,0); l.ctx.clearRect(0,0,W,H); l.ctx.drawImage(l._paint,0,0); }
          touch(l);
          return;
        }
        // stash the painted pixels the first time (before any text overlay)
        if (!l._paint) {
          l._paint = document.createElement('canvas'); l._paint.width = W; l._paint.height = H;
          l._paint.getContext('2d').drawImage(l.canvas, 0, 0);
        }
        l.ctx.setTransform(1,0,0,1,0,0);
        l.ctx.clearRect(0,0,W,H);
        l.ctx.drawImage(l._paint, 0, 0);
        l.texts.forEach(t => {
          const data = paintFonts[t.key];
          if (!data) { ensureTextFont(t.key).then(() => { renderTextLayer(l); composite(); }); return; }
          const w = measureText(data, t.str, t.size);
          drawText(l.ctx, data, t.str, t.x - w / 2, t.y + t.size * 0.35, t.size, t.colour, t.warp, t.amount);
        });
        touch(l);
      }

      // Find an editable text object at a point (topmost first), for re-editing.
      function hitLayerText(l, p) {
        if (!l.texts) return -1;
        for (let i = l.texts.length - 1; i >= 0; i--) {
          const t = l.texts[i];
          const data = paintFonts[t.key];
          if (!data) continue;
          const w = measureText(data, t.str, t.size), h = t.size;
          const bx = t.x - w / 2, by = t.y - h * 0.35;
          if (p.x >= bx - 6 && p.x <= bx + w + 6 && p.y >= by - 6 && p.y <= by + h + 6) return i;
        }
        return -1;
      }

      // Re-render the live text when its font/size/colour is changed from the HUD.
      function updateLiveText(patch) {
        if (!liveText) return false;
        Object.assign(liveText, patch);
        if (patch.key) ensureTextFont(patch.key).then(() => composite())
          .catch(() => banner("⚠️ Couldn't load that font."));
        else composite();
        return true;
      }

      // ── In-app text entry ───────────────────────────────────────────────────
      // Replaces window.prompt(), which sits outside the app, can't be styled, and
      // on iPad covers the canvas you're trying to place text on. The popover opens
      // next to the click and is clamped to the viewport.
      let textTarget = null;
      function askForText(e, p, prefill) {
        const pop = $('ps-text-pop'), input = $('ps-text-input');
        if (!pop || !input) return;
        textTarget = { x: p.x, y: p.y };
        input.value = prefill || '';
        pop.style.display = 'block';
        // position near the pointer, kept on screen
        const r = pop.getBoundingClientRect();
        const px = (e && e.clientX != null) ? e.clientX : window.innerWidth / 2;
        const py = (e && e.clientY != null) ? e.clientY : window.innerHeight / 2;
        const x = Math.max(8, Math.min(window.innerWidth - r.width - 8, px + 12));
        const y = Math.max(8, Math.min(window.innerHeight - r.height - 8, py + 12));
        pop.style.left = x + 'px';
        pop.style.top = y + 'px';
        setTimeout(() => input.focus(), 0);
      }
      function closeTextPop() {
        const pop = $('ps-text-pop');
        if (pop) pop.style.display = 'none';
        textTarget = null;
      }
      function acceptText() {
        const input = $('ps-text-input');
        const str = input ? input.value.trim() : '';
        if (!str || !textTarget) { closeTextPop(); return; }
        liveText = {
          str, x: textTarget.x, y: textTarget.y,
          key: (textTarget.key || $('ps-font').value),
          size: (textTarget.size || parseInt($('ps-textsize').value) || 72),
          colour: (textTarget.colour || toolColor())
        };
        closeTextPop();
        ensureTextFont(liveText.key).then(() => composite())
          .catch(() => banner("⚠️ Couldn't load that font — try another, or upload a TTF/OTF."));
        banner('Drag to move it. Change the font and size in the options bar. Enter, or another tool, sets it down.');
      }

      // ── Brush cursor ────────────────────────────────────────────────────────
      // A ring showing exactly what the tool will affect. Essential for the eraser
      // (which leaves no colour to aim by) and useful for every brush-family tool.
      // Drawn as an overlay in canvas space, so it scales correctly with zoom.
      let cursorPos = null;
      const RING_TOOLS = /^(brush|pencil|marker|airbrush|calligraphy|spray|eraser|smudge|blurbrush|dodge|burn|clone)$/;

      function drawBrushCursor() {
        if (!cursorPos || !RING_TOOLS.test(tool) || drawing) return;
        const r = toolSize() / 2;
        if (r <= 0) return;
        vctx.save();
        vctx.lineWidth = 1 / zoom;
        // dark ring under a light one, so it reads on any artwork
        vctx.strokeStyle = 'rgba(0,0,0,.65)';
        vctx.beginPath(); vctx.arc(cursorPos.x, cursorPos.y, r + 0.7 / zoom, 0, Math.PI * 2); vctx.stroke();
        vctx.strokeStyle = tool === 'eraser' ? 'rgba(255,140,140,.95)' : 'rgba(255,255,255,.9)';
        vctx.beginPath(); vctx.arc(cursorPos.x, cursorPos.y, r, 0, Math.PI * 2); vctx.stroke();
        // a centre dot helps when the ring is large
        if (r > 6 / zoom) {
          vctx.fillStyle = 'rgba(255,255,255,.7)';
          vctx.beginPath(); vctx.arc(cursorPos.x, cursorPos.y, 0.8 / zoom, 0, Math.PI * 2); vctx.fill();
        }
        vctx.restore();
      }

      // ── Floating selection ──────────────────────────────────────────────────
      // Moving a selection lifts its pixels out of the layer into `floatSel`, a
      // small canvas that can be dragged repeatedly. The layer keeps a hole where
      // they came from until the float is dropped (on deselect, tool change, or
      // any other edit), at which point it's stamped back at its final position.
      let floatSel = null;   // { canvas, x, y, mask, w, h, mx, my }

      function liftSelection(l) {
        if (!sel || !selBounds || floatSel) return;
        const { x0, y0, x1, y1 } = selRect();
        const w = x1 - x0 + 1, h = y1 - y0 + 1;
        const c = document.createElement('canvas'); c.width = w; c.height = h;
        const cx2 = c.getContext('2d', { willReadFrequently: true });
        // copy just the selection's bounding box, then mask it to the exact shape
        cx2.drawImage(l.canvas, x0, y0, w, h, 0, 0, w, h);
        const mcv = document.createElement('canvas'); mcv.width = w; mcv.height = h;
        const mx = mcv.getContext('2d');
        mx.drawImage(selMaskToCanvas(), -x0, -y0);
        cx2.globalCompositeOperation = 'destination-in';
        cx2.drawImage(mcv, 0, 0);
        // punch the hole in the layer
        l.ctx.save();
        l.ctx.globalCompositeOperation = 'destination-out';
        l.ctx.drawImage(selMaskToCanvas(), 0, 0);
        l.ctx.restore();
        floatSel = { canvas: c, x: x0, y: y0, w, h, maskCanvas: mcv, feather: sel._feather };
        composite();
      }

      // Stamp a floating selection back down and forget it.
      function dropSelection(push) {
        const l = active();
        if (!floatSel || !l) return;
        l.ctx.drawImage(floatSel.canvas, Math.round(floatSel.x), Math.round(floatSel.y));
        touch(l);
        floatSel = null;
        composite();
        if (push !== false) { pushHistory(); renderLayerList(); }
      }

      // Rebuild the selection mask to follow the float's current position, so the
      // marching ants track the pixels as they move.
      function syncFloatMask() {
        if (!floatSel) return;
        const m = new Uint8Array(W * H);
        const fx = Math.round(floatSel.x), fy = Math.round(floatSel.y);
        const md = floatSel.maskCanvas.getContext('2d').getImageData(0, 0, floatSel.w, floatSel.h).data;
        for (let y = 0; y < floatSel.h; y++) for (let x = 0; x < floatSel.w; x++) {
          if (md[(y * floatSel.w + x) * 4 + 3] > 127) {
            const gx = x + fx, gy = y + fy;
            if (gx >= 0 && gy >= 0 && gx < W && gy < H) m[gy * W + gx] = 1;
          }
        }
        m._feather = floatSel.feather;
        selFromMask(m);
      }

      // ── Layers ──────────────────────────────────────────────────────────────
      let layerSeq = 1;
      function makeLayer(name, kind) {
        const c = document.createElement('canvas');
        c.width = W; c.height = H;
        const l = {
          id: 'L' + (layerSeq++), name: name || `Layer ${layerSeq - 1}`,
          canvas: c, ctx: c.getContext('2d', { willReadFrequently: true }),
          visible: true, opacity: 1, blend: 'source-over',
          kind: kind || 'raster', shapes: [], groupId: null
        };
        return l;
      }
      // Layer groups are folder entries that live inline in the `layers` array,
      // marked with kind:'group'. Real layers point at their parent via groupId.
      // A group carries its own visibility/opacity/collapsed state; children inherit
      // visibility and multiply their opacity by the group's when compositing.
      function makeGroup(name) {
        return {
          id: 'G' + (layerSeq++), name: name || 'Group',
          kind: 'group', visible: true, opacity: 1, collapsed: false, groupId: null
        };
      }
      // The group entry a layer belongs to (or null). Groups themselves aren't nested.
      function layerGroupOf(l) {
        if (!l || !l.groupId) return null;
        return layers.find(x => x.kind === 'group' && x.id === l.groupId) || null;
      }
      // Effective visibility/opacity fold in the parent group's state.
      function effVisible(l) {
        if (!l.visible) return false;
        const g = layerGroupOf(l);
        return g ? g.visible : true;
      }
      function effOpacity(l) {
        const g = layerGroupOf(l);
        return l.opacity * (g ? g.opacity : 1);
      }
      const active = () => layers.find(l => l.id === activeId) || null;

      function addLayer(kind, name) {
        exitMaskEdit();
        const l = makeLayer(name, kind);
        const idx = layers.findIndex(x => x.id === activeId);
        layers.splice(idx < 0 ? layers.length : idx + 1, 0, l);
        activeId = l.id;
        renderLayerList(); composite(); pushHistory();
        return l;
      }

      // ── Composite ───────────────────────────────────────────────────────────
      // ── Layer effects ───────────────────────────────────────────────────────
      // Photoshop-style non-destructive effects. Each layer may carry an `fx`
      // object; the pixels on the layer itself are never modified, so effects can
      // be re-tuned or switched off at any time.
      //
      // Render order matches Photoshop: outer effects (drop shadow, outer glow)
      // paint BELOW the layer, then the layer, then inner effects (inner shadow,
      // inner glow, bevel) and finally the stroke on top.
      function defaultFX() {
        return {
          shadow: { on:false, color:'#000000', opacity:0.5, blur:8,  dx:4, dy:4, spread:0, blend:'normal' },
          glowOut:{ on:false, color:'#ffd479', opacity:0.7, blur:12, spread:0, blend:'normal' },
          innerShadow:{ on:false, color:'#000000', opacity:0.5, blur:8, dx:2, dy:2, blend:'normal' },
          innerGlow:{ on:false, color:'#ffffff', opacity:0.6, blur:10, blend:'normal' },
          satin:  { on:false, color:'#000000', opacity:0.4, blur:14, dx:10, dy:10, invert:true, blend:'multiply' },
          colorOv:{ on:false, color:'#c2895f', opacity:1, blend:'normal' },
          gradOv: { on:false, opacity:1, blend:'normal', angle:90, style:'linear',
                    c1:'#c2895f', c2:'#5dd6ff', reverse:false },
          patternOv:{ on:false, opacity:0.5, blend:'normal', kind:'checks', scale:16,
                    color:'#000000' },
          stroke: { on:false, color:'#000000', opacity:1, width:3, align:'outside', blend:'normal',
                    fill:'solid', c1:'#c2895f', c2:'#5dd6ff', angle:90 },
          bevel:  { on:false, depth:4, blur:4, light:0.6, shadow:0.6, angle:135, style:'inner' }
        };
      }
      // Effect blend modes reuse canvas composite ops; 'normal' maps to source-over.
      const FX_BLEND = { normal:'source-over', multiply:'multiply', screen:'screen',
        overlay:'overlay', darken:'darken', lighten:'lighten', 'color-dodge':'color-dodge',
        'color-burn':'color-burn', 'hard-light':'hard-light', 'soft-light':'soft-light',
        difference:'difference', exclusion:'exclusion', hue:'hue', saturation:'saturation',
        color:'color', luminosity:'luminosity' };
      const fxOp = (b) => FX_BLEND[b] || 'source-over';
      // Return a layer's effects with every key guaranteed present.
      //
      // The renderer reads f.stroke.on, f.satin.on and so on directly, so a single
      // missing key threw a TypeError mid-composite — and because that happened
      // partway through drawing, the layer rendered as nothing at all. Any FX
      // object that didn't carry all ten effects would do it: PSD imports that
      // only specify the effects the file actually uses, effects saved by an older
      // build, or a hand-set object. Filling in the defaults makes the renderer
      // safe against partial data instead of relying on every producer to be
      // exhaustive. The merged result is cached on the layer so this isn't redone
      // on every frame.
      function layerFX(l) {
        if (!l || !l.fx) return null;
        const keys = ['shadow','glowOut','innerShadow','innerGlow','satin','colorOv','gradOv','patternOv','stroke','bevel'];
        let missing = false;
        for (const k of keys) { if (!l.fx[k]) { missing = true; break; } }
        if (missing) {
          const base = defaultFX();
          for (const k of keys) {
            l.fx[k] = Object.assign(base[k], l.fx[k] || {});
          }
        }
        return l.fx;
      }
      const FX_KEYS = ['shadow','glowOut','innerShadow','innerGlow','satin','colorOv','gradOv','patternOv','stroke','bevel'];
      function fxActive(l) {
        const f = layerFX(l); if (!f) return false;
        return FX_KEYS.some(k => f[k] && f[k].on);
      }
      const _fxPool = {};
      function fxCanvas(key) {
        const c = _fxPool[key] || (_fxPool[key] = document.createElement('canvas'));
        if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
        const x = c.getContext('2d', { willReadFrequently: true });
        x.setTransform(1,0,0,1,0,0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over';
        x.filter = 'none'; x.clearRect(0,0,W,H);
        return { c, x };
      }
      // A gradient spanning the canvas at the given angle (degrees, 0 = left→right).
      function fxGradient(ctx, angle, c1, c2, style, reverse) {
        let g;
        if (style === 'radial') {
          g = ctx.createRadialGradient(W/2, H/2, 0, W/2, H/2, Math.max(W,H)/2);
        } else {
          const rad = (angle || 0) * Math.PI / 180;
          const dx = Math.cos(rad), dy = -Math.sin(rad);
          const half = (Math.abs(dx)*W + Math.abs(dy)*H) / 2;
          g = ctx.createLinearGradient(W/2 - dx*half, H/2 - dy*half, W/2 + dx*half, H/2 + dy*half);
        }
        const a = reverse ? c2 : c1, b = reverse ? c1 : c2;
        g.addColorStop(0, a); g.addColorStop(1, b);
        return g;
      }
      // Simple procedural patterns — no external assets, so this still works offline.
      function fxPattern(kind, scale, colour, key) {
        const { c, x } = fxCanvas(key);
        const s = Math.max(2, scale | 0);
        x.fillStyle = colour;
        if (kind === 'checks') {
          for (let y = 0; y < H; y += s) for (let px = 0; px < W; px += s)
            if (((px / s | 0) + (y / s | 0)) % 2 === 0) x.fillRect(px, y, s, s);
        } else if (kind === 'stripes') {
          for (let px = -H; px < W; px += s * 2) {
            x.save(); x.translate(px, 0); x.rotate(-Math.PI/4);
            x.fillRect(0, 0, s, (W + H) * 2); x.restore();
          }
        } else if (kind === 'dots') {
          for (let y = s/2; y < H; y += s) for (let px = s/2; px < W; px += s) {
            x.beginPath(); x.arc(px, y, s * 0.28, 0, Math.PI*2); x.fill();
          }
        } else if (kind === 'grid') {
          x.strokeStyle = colour; x.lineWidth = Math.max(1, s/10);
          for (let px = 0; px <= W; px += s) { x.beginPath(); x.moveTo(px,0); x.lineTo(px,H); x.stroke(); }
          for (let y = 0; y <= H; y += s) { x.beginPath(); x.moveTo(0,y); x.lineTo(W,y); x.stroke(); }
        } else if (kind === 'noise') {
          const img = x.createImageData(W, H); const d = img.data;
          const rgb = fxHexToRgb(colour);
          for (let i = 0; i < d.length; i += 4) {
            const v = Math.random();
            d[i]=rgb.r; d[i+1]=rgb.g; d[i+2]=rgb.b; d[i+3]= v > 0.5 ? 255 : 0;
          }
          x.putImageData(img, 0, 0);
        }
        return c;
      }
      function fxHexToRgb(h) {
        const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(h || '#000000');
        return m ? { r: parseInt(m[1],16), g: parseInt(m[2],16), b: parseInt(m[3],16) } : { r:0,g:0,b:0 };
      }
      // Fill the shape's silhouette with an arbitrary paint (gradient / pattern / colour).
      function fxFillShape(shape, paintFn, key) {
        const { c, x } = fxCanvas(key);
        x.drawImage(shape, 0, 0);
        x.globalCompositeOperation = 'source-in';
        paintFn(x);
        return c;
      }
      // A solid colour shaped like `src`'s alpha — the basis of shadows and glows.
      function fxSilhouette(src, colour, key) {
        const { c, x } = fxCanvas(key);
        x.drawImage(src, 0, 0);
        x.globalCompositeOperation = 'source-in';
        x.fillStyle = colour; x.fillRect(0,0,W,H);
        return c;
      }
      // Grow (or shrink) an alpha shape by redrawing it offset in a ring. Canvas has
      // no dilate, so this approximates one — good enough for spread and stroke.
      function fxSpread(src, amount, key) {
        if (amount <= 0) return src;
        const { c, x } = fxCanvas(key);
        const steps = Math.min(16, Math.max(8, Math.round(amount * 2)));
        for (let i = 0; i < steps; i++) {
          const a = (i / steps) * Math.PI * 2;
          x.drawImage(src, Math.cos(a) * amount, Math.sin(a) * amount);
        }
        x.drawImage(src, 0, 0);
        return c;
      }
      // Inverted alpha of a shape, clipped back to the shape — used by inner effects.
      function fxInnerMask(shape, blur, dx, dy, colour, key) {
        const { c, x } = fxCanvas(key);
        // fill the whole plane, then punch the shape out of it (offset if asked),
        // blur the result, and finally clip to the original shape
        x.fillStyle = colour; x.fillRect(0,0,W,H);
        x.globalCompositeOperation = 'destination-out';
        if (blur > 0) x.filter = `blur(${blur}px)`;
        x.drawImage(shape, dx, dy);
        x.filter = 'none';
        x.globalCompositeOperation = 'destination-in';
        x.drawImage(shape, 0, 0);
        return c;
      }
      // Draw everything that belongs UNDER the layer pixels.
      function fxDrawBelow(ctx, shape, f) {
        if (f.glowOut.on && f.glowOut.opacity > 0) {
          const grown = fxSpread(shape, f.glowOut.spread || 0, 'gspread');
          const sil = fxSilhouette(grown, f.glowOut.color, 'gsil');
          ctx.save();
          ctx.globalAlpha = f.glowOut.opacity;
          ctx.globalCompositeOperation = fxOp(f.glowOut.blend);
          if (f.glowOut.blur > 0) ctx.filter = `blur(${f.glowOut.blur}px)`;
          ctx.drawImage(sil, 0, 0);
          ctx.restore();
        }
        if (f.shadow.on && f.shadow.opacity > 0) {
          const grown = fxSpread(shape, f.shadow.spread || 0, 'sspread');
          const sil = fxSilhouette(grown, f.shadow.color, 'ssil');
          ctx.save();
          ctx.globalAlpha = f.shadow.opacity;
          ctx.globalCompositeOperation = fxOp(f.shadow.blend);
          if (f.shadow.blur > 0) ctx.filter = `blur(${f.shadow.blur}px)`;
          ctx.drawImage(sil, f.shadow.dx, f.shadow.dy);
          ctx.restore();
        }
      }
      // Draw everything that belongs ON TOP of the layer pixels.
      function fxDrawAbove(ctx, shape, f) {
        if (f.innerShadow.on && f.innerShadow.opacity > 0) {
          const m = fxInnerMask(shape, f.innerShadow.blur, f.innerShadow.dx, f.innerShadow.dy, f.innerShadow.color, 'ish');
          ctx.save(); ctx.globalAlpha = f.innerShadow.opacity;
          ctx.globalCompositeOperation = fxOp(f.innerShadow.blend);
          ctx.drawImage(m, 0, 0); ctx.restore();
        }
        if (f.innerGlow.on && f.innerGlow.opacity > 0) {
          const m = fxInnerMask(shape, f.innerGlow.blur, 0, 0, f.innerGlow.color, 'igl');
          ctx.save(); ctx.globalAlpha = f.innerGlow.opacity;
          ctx.globalCompositeOperation = fxOp(f.innerGlow.blend);
          ctx.drawImage(m, 0, 0); ctx.restore();
        }
        // Satin: the shape blurred against an offset copy of itself, clipped inside.
        // Gives the soft folded-fabric sheen Photoshop produces.
        if (f.satin.on && f.satin.opacity > 0) {
          const sil = fxSilhouette(shape, f.satin.color, 'satsil');
          const { c, x } = fxCanvas('satin');
          if (f.satin.blur > 0) x.filter = `blur(${f.satin.blur}px)`;
          x.drawImage(sil, f.satin.dx, f.satin.dy);
          x.drawImage(sil, -f.satin.dx, -f.satin.dy);
          x.filter = 'none';
          if (f.satin.invert) {
            // invert alpha within the shape so the sheen sits in the gaps
            const inv = fxCanvas('satinv');
            inv.x.drawImage(fxSilhouette(shape, f.satin.color, 'satsil2'), 0, 0);
            inv.x.globalCompositeOperation = 'destination-out';
            inv.x.drawImage(c, 0, 0);
            x.clearRect(0,0,W,H);
            x.drawImage(inv.c, 0, 0);
          }
          x.globalCompositeOperation = 'destination-in';
          x.drawImage(shape, 0, 0);
          ctx.save(); ctx.globalAlpha = f.satin.opacity;
          ctx.globalCompositeOperation = fxOp(f.satin.blend);
          ctx.drawImage(c, 0, 0); ctx.restore();
        }
        // Colour overlay
        if (f.colorOv.on && f.colorOv.opacity > 0) {
          const fill = fxFillShape(shape, (x) => { x.fillStyle = f.colorOv.color; x.fillRect(0,0,W,H); }, 'colov');
          ctx.save(); ctx.globalAlpha = f.colorOv.opacity;
          ctx.globalCompositeOperation = fxOp(f.colorOv.blend);
          ctx.drawImage(fill, 0, 0); ctx.restore();
        }
        // Gradient overlay
        if (f.gradOv.on && f.gradOv.opacity > 0) {
          const fill = fxFillShape(shape, (x) => {
            x.fillStyle = fxGradient(x, f.gradOv.angle, f.gradOv.c1, f.gradOv.c2, f.gradOv.style, f.gradOv.reverse);
            x.fillRect(0,0,W,H);
          }, 'gradov');
          ctx.save(); ctx.globalAlpha = f.gradOv.opacity;
          ctx.globalCompositeOperation = fxOp(f.gradOv.blend);
          ctx.drawImage(fill, 0, 0); ctx.restore();
        }
        // Pattern overlay
        if (f.patternOv.on && f.patternOv.opacity > 0) {
          const pat = fxPattern(f.patternOv.kind, f.patternOv.scale, f.patternOv.color, 'patsrc');
          const fill = fxFillShape(shape, (x) => { x.drawImage(pat, 0, 0); }, 'patov');
          ctx.save(); ctx.globalAlpha = f.patternOv.opacity;
          ctx.globalCompositeOperation = fxOp(f.patternOv.blend);
          ctx.drawImage(fill, 0, 0); ctx.restore();
        }
        if (f.bevel.on) {
          // Emboss: a light pass offset toward the light, a dark pass away from it,
          // both clipped inside the shape. Cheap, but reads convincingly as relief.
          const rad = (f.bevel.angle || 135) * Math.PI / 180;
          const ox = Math.cos(rad) * (f.bevel.depth || 4);
          const oy = -Math.sin(rad) * (f.bevel.depth || 4);
          const lit = fxInnerMask(shape, f.bevel.blur, ox, oy, '#ffffff', 'bvl');
          ctx.save(); ctx.globalAlpha = f.bevel.light; ctx.globalCompositeOperation = 'screen';
          ctx.drawImage(lit, 0, 0); ctx.restore();
          const drk = fxInnerMask(shape, f.bevel.blur, -ox, -oy, '#000000', 'bvd');
          ctx.save(); ctx.globalAlpha = f.bevel.shadow; ctx.globalCompositeOperation = 'multiply';
          ctx.drawImage(drk, 0, 0); ctx.restore();
        }
        if (f.stroke.on && f.stroke.width > 0 && f.stroke.opacity > 0) {
          const w = f.stroke.width;
          const grown = fxSpread(shape, w, 'stgrow');
          const { c, x } = fxCanvas('stroke');
          x.drawImage(grown, 0, 0);
          if (f.stroke.align === 'outside') {
            // ring = grown minus original
            x.globalCompositeOperation = 'destination-out';
            x.drawImage(shape, 0, 0);
          } else if (f.stroke.align === 'inside') {
            // ring = original minus shrunk; approximate by clipping the ring inside
            const { c: c2, x: x2 } = fxCanvas('stroke2');
            x2.drawImage(shape, 0, 0);
            x2.globalCompositeOperation = 'destination-out';
            // shrink: erase a grown copy of the inverse
            const inv = fxCanvas('stinv');
            inv.x.fillStyle = '#fff'; inv.x.fillRect(0,0,W,H);
            inv.x.globalCompositeOperation = 'destination-out';
            inv.x.drawImage(shape, 0, 0);
            const invGrown = fxSpread(inv.c, w, 'stinvg');
            x2.drawImage(invGrown, 0, 0);
            x.globalCompositeOperation = 'source-over';
            x.clearRect(0,0,W,H);
            x.drawImage(shape, 0, 0);
            x.globalCompositeOperation = 'destination-out';
            x.drawImage(c2, 0, 0);
          } else { // centre
            // A centred stroke straddles the edge: half its width outside the
            // shape, half inside. So the ring is (shape grown by w/2) minus
            // (shape shrunk by w/2).
            //
            // The previous version started from the FULL-width grown shape and
            // subtracted a half-grown inverse, which cancelled out and left an
            // empty ring — centre strokes drew nothing at all.
            const halfGrown = fxSpread(shape, w / 2, 'stcgrow');
            // Shrink = invert, grow, invert back.
            const inv2 = fxCanvas('stinv2');
            inv2.x.fillStyle = '#fff'; inv2.x.fillRect(0, 0, W, H);
            inv2.x.globalCompositeOperation = 'destination-out';
            inv2.x.drawImage(shape, 0, 0);
            const invGrown2 = fxSpread(inv2.c, w / 2, 'stinvg2');
            const shrunk = fxCanvas('stshrunk');
            shrunk.x.drawImage(shape, 0, 0);
            shrunk.x.globalCompositeOperation = 'destination-out';
            shrunk.x.drawImage(invGrown2, 0, 0);
            // ring = halfGrown - shrunk
            x.globalCompositeOperation = 'source-over';
            x.clearRect(0, 0, W, H);
            x.drawImage(halfGrown, 0, 0);
            x.globalCompositeOperation = 'destination-out';
            x.drawImage(shrunk.c, 0, 0);
          }
          x.globalCompositeOperation = 'source-in';
          // Stroke can be a flat colour or its own gradient.
          if (f.stroke.fill === 'gradient') {
            x.fillStyle = fxGradient(x, f.stroke.angle, f.stroke.c1, f.stroke.c2, 'linear', false);
          } else {
            x.fillStyle = f.stroke.color;
          }
          x.fillRect(0,0,W,H);
          ctx.save(); ctx.globalAlpha = f.stroke.opacity;
          ctx.globalCompositeOperation = fxOp(f.stroke.blend);
          ctx.drawImage(c, 0, 0); ctx.restore();
        }
      }
      // Render one layer's pixels plus its effects into a single canvas, ready to be
      // composited with the layer's own blend mode and opacity.
      function renderLayerWithFX(l, pixels) {
        const f = layerFX(l);
        const { c, x } = fxCanvas('fxout');
        fxDrawBelow(x, pixels, f);
        x.drawImage(pixels, 0, 0);
        fxDrawAbove(x, pixels, f);
        return c;
      }

      // Draw one layer (mask, effects, blend, opacity, floating selection) onto `c`.
      // composite() calls this for the visible canvas; the stroke cache below calls it
      // to flatten the layers around the one being edited.
      function drawLayerTo(c, l) {
        if (l.kind === 'group') return;           // folder entries don't draw
        if (!effVisible(l) || effOpacity(l) <= 0) return;
        if (l.kind === 'adjust') { if (l.adj) drawAdjustment(c, l); return; }
        const base = l.clip ? clipBase(l) : null;
        if (base && !effVisible(base)) return;
        // Effects apply to the masked result, so a mask trims the glow/shadow too.
        let src = shownPixels(l, 'mask');
        const lifted = l.id === activeId && !(maskEditing && l.id === maskEditLayerId) && (floatSel || xform);
        if (lifted) {              // lifted pixels ride with their own layer until dropped
          const { c: t, x } = fxCanvas('lift'); x.drawImage(src, 0, 0);
          if (floatSel) x.drawImage(floatSel.canvas, Math.round(floatSel.x), Math.round(floatSel.y));
          if (xform) stampTransform(x);
          src = t;
        }
        if (fxActive(l)) src = renderLayerWithFX(l, src);
        if (base) {
          const { c: t, x } = fxCanvas('clip'); x.drawImage(src, 0, 0);
          x.globalCompositeOperation = 'destination-in'; x.drawImage(shownPixels(base, 'clipbase'), 0, 0); x.globalCompositeOperation = 'source-over';
          src = t;
        }
        c.globalAlpha = effOpacity(l);
        c.globalCompositeOperation = l.blend || 'source-over';
        c.drawImage(src, 0, 0);
        c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
      }

      // ── Stroke cache ───────────────────────────────────────────────────────
      // While a stroke/drag is in progress only the ACTIVE layer changes, yet every
      // redraw used to re-composite all layers at full canvas size. So after the
      // second redraw of a drag we flatten the layers below the active one (and
      // the ones above it, when they all use normal blending — otherwise they
      // depend on what's underneath and are drawn live) into two canvases, and each
      // redraw becomes: below, live active layer, above. The result is identical to
      // the full composite. The cache lives only while `drawing` is true and is
      // thrown away on pointer-down, on any change to a layer's properties or pixel
      // revision, and as soon as a composite happens with no drag in progress.
      let _sc = null, _scTicks = 0;
      function _scSig() {
        let s = activeId + '|' + W + 'x' + H + '|';
        for (const l of layers) {
          s += l.id + ':' + l.kind + ':' + (l.visible ? 1 : 0) + ':' + l.opacity + ':' + (l.blend || '') + ':' +
               (l.groupId || '') + ':' + (l.mask ? 'm' + (l.id === activeId ? '' : l._maskRev || 0) : '') + (fxActive(l) ? 'f' : '') + (l.clip ? 'c' : '') + (l.adj ? JSON.stringify(l.adj) : '') +
               (l.id === activeId ? '' : ':' + (l._rev || 0)) + ';';
        }
        return s;
      }
      function _scBuild() {
        const idx = layers.findIndex(l => l.id === activeId);
        if (idx < 0) return null;
        const flat = (list) => {
          const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
          const cx = cv.getContext('2d');
          list.forEach(l => drawLayerTo(cx, l));
          cx.globalAlpha = 1; cx.globalCompositeOperation = 'source-over';
          return cv;
        };
        const aboveList = layers.slice(idx + 1);
        const aboveNormal = aboveList.every(l => (!l.blend || l.blend === 'source-over') && !l.clip && l.kind !== 'adjust');
        return {
          sig: _scSig(), idx,
          below: idx > 0 ? flat(layers.slice(0, idx)) : null,
          above: aboveNormal && aboveList.length ? flat(aboveList) : null
        };
      }

      function composite() {
        if (!vctx) return;
        vctx.setTransform(1, 0, 0, 1, 0, 0);
        vctx.clearRect(0, 0, W, H);
        let sc = null;
        if (!drawing) { _sc = null; _scTicks = 0; }
        else if (layers.length >= 3 && ++_scTicks >= 2) {
          if (_sc && _sc.sig !== _scSig()) _sc = null;
          if (!_sc) _sc = _scBuild();
          sc = _sc;
        }
        if (sc) {
          if (sc.below) vctx.drawImage(sc.below, 0, 0);
          drawLayerTo(vctx, layers[sc.idx]);
          vctx.globalAlpha = 1; vctx.globalCompositeOperation = 'source-over';   // drawLayerTo leaves the layer's own blend/opacity set
          if (sc.above) vctx.drawImage(sc.above, 0, 0);
          else for (let i = sc.idx + 1; i < layers.length; i++) drawLayerTo(vctx, layers[i]);
        } else {
          layers.forEach(l => drawLayerTo(vctx, l));
        }
        vctx.globalAlpha = 1; vctx.globalCompositeOperation = 'source-over';
        // overlays sit on top of the artwork and are never baked into a layer
        drawOverlay();
      }

      // Marching-ants animation: only runs while a selection exists and the studio
      // is on screen, so it costs nothing the rest of the time.
      // Crawl the dashes slowly (~7px/sec) and only repaint ~12 times a second.
      // The old version advanced every frame, which read as a harsh flicker.
      let _antsLast = 0;
      function antsTick(ts) {
        const on = sel && $('paint-app') && $('paint-app').style.display !== 'none' && !drawing;
        if (on && ts - _antsLast > 80) {
          _antsLast = ts;
          selAnts = (selAnts + 0.6) % 7;
          drawOverlay();
        }
        requestAnimationFrame(antsTick);
      }

      // Re-draw a vector layer from its shape list.
      // Build the path for a shape into a 2D context. Shared by the live preview and
      // the committed vector render, so the two can never disagree about geometry.
      function shapePath(c, s) {
        const x1 = s.x1, y1 = s.y1, x2 = s.x2, y2 = s.y2;
        const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
        const rx = Math.abs(x2 - x1) / 2, ry = Math.abs(y2 - y1) / 2;
        // Regular n-gon inscribed in the drag box, flat-ish side down.
        const poly = (n, rot) => {
          for (let i = 0; i < n; i++) {
            const a = rot + (i * 2 * Math.PI) / n;
            const px = cx + rx * Math.cos(a), py = cy + ry * Math.sin(a);
            i ? c.lineTo(px, py) : c.moveTo(px, py);
          }
          c.closePath();
        };
        // A turned shape is drawn turned about its own middle.
        const spin = s.rot && s.type !== 'path';
        if (spin) { c.save(); c.translate(cx, cy); c.rotate(s.rot); c.translate(-cx, -cy); }
        switch (s.type) {
          case 'line': c.moveTo(x1, y1); c.lineTo(x2, y2); break;
          case 'rect': {
            const x = Math.min(x1, x2), y = Math.min(y1, y2), r = Math.min(s.radius || 0, rx, ry);
            if (r > 0) c.roundRect(x, y, rx * 2, ry * 2, r); else c.rect(x, y, rx * 2, ry * 2);
            break;
          }
          case 'ellipse': c.ellipse(cx, cy, rx, ry, 0, 0, Math.PI*2); break;
          case 'triangle': poly(3, -Math.PI/2); break;
          case 'hexagon':  poly(6, -Math.PI/2); break;
          case 'polygon':  poly(s.sides || 5, -Math.PI/2); break;
          case 'star': {
            const n = s.points || 5, inner = (s.inner != null ? s.inner : 0.42);
            for (let i = 0; i < n * 2; i++) {
              const a = -Math.PI/2 + (i * Math.PI) / n;
              const f = i % 2 ? inner : 1;
              const px = cx + rx * f * Math.cos(a), py = cy + ry * f * Math.sin(a);
              i ? c.lineTo(px, py) : c.moveTo(px, py);
            }
            c.closePath();
            break;
          }
          case 'arrow': {
            // Shaft from the drag start to the head, with the head scaled to the
            // stroke width so it stays proportional at any size.
            const dx = x2 - x1, dy = y2 - y1;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len, uy = dy / len;
            const head = Math.min(len * 0.34, Math.max(12, (s.width || 4) * 4));
            const halfW = head * 0.5;
            const bx = x2 - ux * head, by = y2 - uy * head;   // base of the head
            const px = -uy, py = ux;                          // perpendicular
            const shaft = Math.max(1, halfW * 0.34);
            c.moveTo(x1 + px * shaft, y1 + py * shaft);
            c.lineTo(bx + px * shaft, by + py * shaft);
            c.lineTo(bx + px * halfW, by + py * halfW);
            c.lineTo(x2, y2);
            c.lineTo(bx - px * halfW, by - py * halfW);
            c.lineTo(bx - px * shaft, by - py * shaft);
            c.lineTo(x1 - px * shaft, y1 - py * shaft);
            c.closePath();
            break;
          }
          case 'path':
            contours(s).forEach(({ pts, closed }) => {
              if (pts.length < 2) return;
              c.moveTo(pts[0].x, pts[0].y);
              for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
                const a = pts[i - 1], b = pts[i % pts.length];
                if (a.ox == null && b.ix == null) c.lineTo(b.x, b.y);
                else c.bezierCurveTo(a.ox ?? a.x, a.oy ?? a.y, b.ix ?? b.x, b.iy ?? b.y, b.x, b.y);
              }
              if (closed) c.closePath();
            });
            break;
        }
        if (spin) c.restore();
      }
      const dashOf = (s) => { const w = s.width || 2; return s.dash === 'dots' ? [0.01, w * 2.2] : s.dash ? [w * 3, w * 2.5] : []; };
      function paintShape(c, s) {
        c.save();
        if (s.opacity != null) c.globalAlpha *= s.opacity;
        c.lineCap = 'round'; c.lineJoin = 'round';
        c.strokeStyle = s.stroke || '#000'; c.fillStyle = s.fill || 'transparent';
        c.lineWidth = s.width || 2; c.setLineDash(dashOf(s));
        c.beginPath();
        shapePath(c, s);
        if (s.fill && s.fill !== 'transparent') c.fill(s.rule || 'nonzero');
        if (s.strokeOn !== false) c.stroke();
        c.restore();
      }

      function renderVector(l) {
        const c = l.ctx;
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, W, H);
        l.shapes.forEach(s => paintShape(c, s));
      }

      // ── Free transform ──────────────────────────────────────────────────────
      // Lifts the selection (or whole layer) into a buffer and lets you scale,
      // rotate and move it via a bounding box before committing. Stored as centre,
      // scale (sx,sy) and angle; the buffer is redrawn through that each frame and
      // only baked back on Apply.
      let xform = null;
      // ── Extra filters ───────────────────────────────────────────────────────
      // Each works on the active layer's pixels and pushes one history step, so a
      // filter can be undone like any other edit.
      function pixelOp(fn, label) {
        const l = active();
        if (!l || l.kind === 'group') return banner('Select a layer first.');
        const img = l.ctx.getImageData(0, 0, W, H);
        fn(img.data, W, H);
        l.ctx.putImageData(img, 0, 0);
        touch(l); composite(); pushHistory(); saveSoon();
        if (label) banner(label);
      }
      // A 3x3 convolution, used by emboss and edge detection. Reads from a copy so
      // neighbouring results don't feed back into each other mid-pass.
      function convolve3(data, w, h, k, bias, mono) {
        const src = new Uint8ClampedArray(data);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
          let r=0, g=0, b=0;
          for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
            const xx = Math.min(w-1, Math.max(0, x+i)), yy = Math.min(h-1, Math.max(0, y+j));
            const o = (yy*w + xx) * 4, kv = k[(j+1)*3 + (i+1)];
            r += src[o]*kv; g += src[o+1]*kv; b += src[o+2]*kv;
          }
          const o = (y*w + x) * 4;
          if (mono) { const v = (r+g+b)/3 + bias; data[o]=data[o+1]=data[o+2]=v; }
          else { data[o]=r+bias; data[o+1]=g+bias; data[o+2]=b+bias; }
        }
      }
      function filterSepia() {
        pixelOp(d => {
          for (let i = 0; i < d.length; i += 4) {
            const r=d[i], g=d[i+1], b=d[i+2];
            d[i]   = r*0.393 + g*0.769 + b*0.189;
            d[i+1] = r*0.349 + g*0.686 + b*0.168;
            d[i+2] = r*0.272 + g*0.534 + b*0.131;
          }
        }, 'Sepia applied.');
      }
      function filterEmboss() {
        pixelOp((d,w,h) => convolve3(d, w, h, [-2,-1,0, -1,1,1, 0,1,2], 0, true), 'Emboss applied.');
      }
      function filterEdges() {
        pixelOp((d,w,h) => convolve3(d, w, h, [0,1,0, 1,-4,1, 0,1,0], 128, true), 'Edges found.');
      }
      function filterNoise() {
        pixelOp(d => {
          for (let i = 0; i < d.length; i += 4) {
            const n = (Math.random() - 0.5) * 60;
            d[i] += n; d[i+1] += n; d[i+2] += n;      // same offset keeps hue intact
          }
        }, 'Noise added.');
      }
      function filterPixelate() {
        const size = 10;
        pixelOp((d,w,h) => {
          for (let y = 0; y < h; y += size) for (let x = 0; x < w; x += size) {
            let r=0,g=0,b=0,a=0,n=0;
            for (let j = 0; j < size && y+j < h; j++) for (let i = 0; i < size && x+i < w; i++) {
              const o = ((y+j)*w + (x+i))*4;
              r+=d[o]; g+=d[o+1]; b+=d[o+2]; a+=d[o+3]; n++;
            }
            r/=n; g/=n; b/=n; a/=n;
            for (let j = 0; j < size && y+j < h; j++) for (let i = 0; i < size && x+i < w; i++) {
              const o = ((y+j)*w + (x+i))*4;
              d[o]=r; d[o+1]=g; d[o+2]=b; d[o+3]=a;
            }
          }
        }, 'Pixelated.');
      }
      function filterVignette() {
        pixelOp((d,w,h) => {
          const cx = w/2, cy = h/2, max = Math.hypot(cx, cy);
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const o = (y*w + x)*4;
            const t = Math.hypot(x-cx, y-cy) / max;
            const f = 1 - Math.pow(Math.max(0, t - 0.45) / 0.55, 2) * 0.85;
            d[o]*=f; d[o+1]*=f; d[o+2]*=f;
          }
        }, 'Vignette applied.');
      }
      function filterRipple() {
        const l = active();
        if (!l || l.kind === 'group') return banner('Select a layer first.');
        const src = document.createElement('canvas');
        src.width = W; src.height = H;
        src.getContext('2d').drawImage(l.canvas, 0, 0);
        const s = src.getContext('2d').getImageData(0,0,W,H).data;
        const out = l.ctx.getImageData(0,0,W,H);
        const d = out.data;
        const amp = 12, len = 40;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          const sx = Math.round(x + Math.sin(y / len) * amp);
          const sy = Math.round(y + Math.sin(x / len) * amp);
          const o = (y*W + x)*4;
          if (sx < 0 || sy < 0 || sx >= W || sy >= H) { d[o+3] = 0; continue; }
          const p = (sy*W + sx)*4;
          d[o]=s[p]; d[o+1]=s[p+1]; d[o+2]=s[p+2]; d[o+3]=s[p+3];
        }
        l.ctx.putImageData(out, 0, 0);
        touch(l); composite(); pushHistory(); saveSoon();
        banner('Ripple applied.');
      }

      // ── Puppet warp ─────────────────────────────────────────────────────────
      // Drop pins on the layer, drag them, and the image deforms to follow.
      //
      // How it works: the layer is covered with a triangle mesh. Each mesh vertex is
      // bound to the pins by inverse-distance weighting, so dragging a pin moves
      // nearby vertices a lot and distant ones barely at all. Every triangle is then
      // drawn with an affine transform mapping its original corners to its moved
      // ones. That gives smooth, local deformation without needing a real physics
      // solver, and it's fast enough to preview live on a tablet.
      let puppet = null;   // { pins:[{x,y,ox,oy}], grid, src, drag }

      function puppetBegin() {
        const l = active();
        if (!l || l.kind === 'group') { banner('Select a layer first.'); return; }
        if (l.kind === 'vector') { banner('Rasterize the vector layer first (Layers → Create & arrange).'); return; }
        // Snapshot the layer so every preview re-warps the ORIGINAL pixels rather
        // than compounding blur by warping an already-warped image.
        const src = document.createElement('canvas');
        src.width = W; src.height = H;
        src.getContext('2d').drawImage(l.canvas, 0, 0);
        // Two resolutions. A 12x12 grid over a 1024px canvas gives ~85px cells,
        // which is what made the result look faceted. Measured cost of a full
        // warp pass: 12x12 = 20ms, 32x32 = 26ms, 72x72 = ~140ms. So drag at 32
        // (still responsive) and rebuild at 72 when you commit, where a moment's
        // wait is worth a smooth result.
        puppet = { pins: [], src, n: 32, nFine: 72, drag: null, layerId: l.id };
        setTool('puppet');
        composite();
        banner('Puppet warp — tap to add pins, then drag them. Enter applies, Esc cancels.');
      }

      // Weight of pin p on point (x,y): closer pins dominate, and the falloff is
      // smooth so the surface doesn't crease.
      function puppetWeights(x, y, pins) {
        const w = [];
        let total = 0;
        for (let i = 0; i < pins.length; i++) {
          const dx = x - pins[i].ox, dy = y - pins[i].oy;
          const d2 = dx*dx + dy*dy;
          const v = 1 / (d2 * d2 + 1e-6);              // inverse distance^4
          w.push(v); total += v;
        }
        if (total > 0) for (let i = 0; i < w.length; i++) w[i] /= total;
        return w;
      }
      // Where does an original point end up, given the current pin positions?
      function puppetMap(x, y) {
        const pins = puppet.pins;
        if (!pins.length) return { x, y };
        const w = puppetWeights(x, y, pins);
        let dx = 0, dy = 0;
        for (let i = 0; i < pins.length; i++) {
          dx += w[i] * (pins[i].x - pins[i].ox);
          dy += w[i] * (pins[i].y - pins[i].oy);
        }
        return { x: x + dx, y: y + dy };
      }

      // Draw one triangle of the source through the affine transform that carries
      // its original corners onto its warped ones.
      // Nudge a triangle's corners outward from its own centroid. Clipping to an
      // exact triangle leaves a half-pixel antialiased edge on every side, and
      // with thousands of triangles those show up as a fine grid of seams. A
      // small overlap hides them completely.
      function puppetExpand(p0, p1, p2, amt) {
        const cx = (p0.x + p1.x + p2.x) / 3, cy = (p0.y + p1.y + p2.y) / 3;
        const grow = (p) => {
          const dx = p.x - cx, dy = p.y - cy;
          const d = Math.hypot(dx, dy) || 1;
          return { x: p.x + (dx / d) * amt, y: p.y + (dy / d) * amt };
        };
        return [grow(p0), grow(p1), grow(p2)];
      }
      function puppetDrawTri(ctx, img, s0, s1, s2, d0, d1, d2) {
        const x0=s0.x, y0=s0.y, x1=s1.x, y1=s1.y, x2=s2.x, y2=s2.y;
        const u0=d0.x, v0=d0.y, u1=d1.x, v1=d1.y, u2=d2.x, v2=d2.y;
        const den = x0*(y2-y1) - x1*y2 + x2*y1 + (x1-x2)*y0;
        if (Math.abs(den) < 1e-9) return;
        const a = -(y0*(u2-u1) - y1*u2 + y2*u1 + (y1-y2)*u0) / den;
        const b =  (y1*v2 + y0*(v1-v2) - y2*v1 + (y2-y1)*v0) / den;
        const c =  (x0*(u2-u1) - x1*u2 + x2*u1 + (x1-x2)*u0) / den;
        const d = -(x1*v2 + x0*(v1-v2) - x2*v1 + (x2-x1)*v0) / den;
        const e =  (x0*(y2*u1 - y1*u2) + y0*(x1*u2 - x2*u1) + (x2*y1 - x1*y2)*u0) / den;
        const f =  (x0*(y2*v1 - y1*v2) + y0*(x1*v2 - x2*v1) + (x2*y1 - x1*y2)*v0) / den;
        ctx.save();
        const [e0, e1, e2] = puppetExpand({x:u0,y:v0}, {x:u1,y:v1}, {x:u2,y:v2}, 0.7);
        ctx.beginPath();
        ctx.moveTo(e0.x, e0.y); ctx.lineTo(e1.x, e1.y); ctx.lineTo(e2.x, e2.y); ctx.closePath();
        ctx.clip();
        ctx.transform(a, b, c, d, e, f);
        ctx.drawImage(img, 0, 0);
        ctx.restore();
      }

      // Rebuild the warped layer from the snapshot.
      function puppetApplyToCanvas(ctx, res) {
        const n = res || puppet.n, sx = W / n, sy = H / n;
        ctx.clearRect(0, 0, W, H);
        if (!puppet.pins.length) { ctx.drawImage(puppet.src, 0, 0); return; }
        // Cache the mapped grid so each vertex is only solved once.
        const map = [];
        for (let j = 0; j <= n; j++) {
          map[j] = [];
          for (let i = 0; i <= n; i++) map[j][i] = puppetMap(i*sx, j*sy);
        }
        for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
          const s00={x:i*sx,y:j*sy}, s10={x:(i+1)*sx,y:j*sy},
                s01={x:i*sx,y:(j+1)*sy}, s11={x:(i+1)*sx,y:(j+1)*sy};
          const d00=map[j][i], d10=map[j][i+1], d01=map[j+1][i], d11=map[j+1][i+1];
          puppetDrawTri(ctx, puppet.src, s00, s10, s11, d00, d10, d11);
          puppetDrawTri(ctx, puppet.src, s00, s11, s01, d00, d11, d01);
        }
      }
      function puppetPreview() {
        const l = layers.find(x => x.id === puppet.layerId);
        if (!l) return;
        puppetApplyToCanvas(l.ctx);
        touch(l);
        composite();
      }
      function puppetCommit() {
        if (!puppet) return;
        // Final pass at the fine grid — this is the version that gets kept.
        const l = layers.find(x => x.id === puppet.layerId);
        if (l) { puppetApplyToCanvas(l.ctx, puppet.nFine); touch(l); composite(); }
        const n = puppet.pins.length;
        puppet = null;
        setTool('brush');
        pushHistory(); saveSoon(); composite();
        banner(n ? `Puppet warp applied (${n} pin${n===1?'':'s'}).` : 'Puppet warp cancelled — no pins.');
      }
      function puppetCancel() {
        if (!puppet) return;
        const l = layers.find(x => x.id === puppet.layerId);
        if (l) { l.ctx.clearRect(0,0,W,H); l.ctx.drawImage(puppet.src, 0, 0); touch(l); }
        puppet = null;
        setTool('brush');
        composite();
        banner('Puppet warp cancelled.');
      }
      // Pin handles drawn over the canvas.
      // Puppet overlay: the deformation grid plus the pins. Without this you're
      // dragging invisible handles and can't tell what the warp is doing — the
      // pins existed but were never drawn, because the draw call had been wired
      // into the wrong handler and never ran.
      function drawPuppetOverlay() {
        if (!puppet) return;
        const z = zoom || 1;
        vctx.save();

        // A light grid showing how the surface is being deformed. Drawn coarser
        // than the actual warp mesh so it reads as guidance, not noise.
        const g = 10, sx = W / g, sy = H / g;
        vctx.strokeStyle = 'rgba(194,137,95,.42)';
        vctx.lineWidth = 1 / z;
        for (let j2 = 0; j2 <= g; j2++) {
          vctx.beginPath();
          for (let i2 = 0; i2 <= g; i2++) {
            const p = puppetMap(i2 * sx, j2 * sy);
            if (i2 === 0) vctx.moveTo(p.x, p.y); else vctx.lineTo(p.x, p.y);
          }
          vctx.stroke();
        }
        for (let i2 = 0; i2 <= g; i2++) {
          vctx.beginPath();
          for (let j2 = 0; j2 <= g; j2++) {
            const p = puppetMap(i2 * sx, j2 * sy);
            if (j2 === 0) vctx.moveTo(p.x, p.y); else vctx.lineTo(p.x, p.y);
          }
          vctx.stroke();
        }

        // Pins on top, with a line back to where each one started.
        const r = 8 / z;
        puppet.pins.forEach((p, i) => {
          const moved = (p.x !== p.ox || p.y !== p.oy);
          if (moved) {
            vctx.beginPath();
            vctx.moveTo(p.ox, p.oy); vctx.lineTo(p.x, p.y);
            vctx.setLineDash([4 / z, 4 / z]);
            vctx.lineWidth = 1.4 / z;
            vctx.strokeStyle = 'rgba(194,137,95,.75)';
            vctx.stroke();
            vctx.setLineDash([]);
            // faint marker at the original position
            vctx.beginPath(); vctx.arc(p.ox, p.oy, 3 / z, 0, Math.PI * 2);
            vctx.fillStyle = 'rgba(194,137,95,.45)'; vctx.fill();
          }
          const active = (puppet.drag === i);
          // white halo so a pin stays visible over dark artwork
          vctx.beginPath(); vctx.arc(p.x, p.y, r + 1.6 / z, 0, Math.PI * 2);
          vctx.fillStyle = 'rgba(255,255,255,.9)'; vctx.fill();
          vctx.beginPath(); vctx.arc(p.x, p.y, r, 0, Math.PI * 2);
          vctx.fillStyle = active ? '#e0a071' : '#c2895f'; vctx.fill();
          vctx.beginPath(); vctx.arc(p.x, p.y, r * 0.34, 0, Math.PI * 2);
          vctx.fillStyle = '#16191e'; vctx.fill();
        });
        vctx.restore();
      }


      function beginTransform() {
        const l = active();
        if (!l || l.kind === 'group' || l.kind === 'adjust') return banner('Pick a layer with something on it first.');
        if (blockedLayer(l)) return;
        if (floatSel) dropSelection();
        if (maskEditing) return banner('Finish editing the mask first (turn off Edit mask), then transform.');
        if (xform) return;
        let sx0, sy0, w, h, src;
        if (sel && selBounds) {
          const { x0, y0, x1, y1 } = selRect();
          w = x1 - x0 + 1; h = y1 - y0 + 1; sx0 = x0; sy0 = y0;
          src = document.createElement('canvas'); src.width = w; src.height = h;
          const sc = src.getContext('2d');
          sc.drawImage(l.canvas, x0, y0, w, h, 0, 0, w, h);
          sc.globalCompositeOperation='destination-in'; sc.drawImage(selMaskToCanvas(), -x0, -y0);
          l.ctx.save(); l.ctx.globalCompositeOperation='destination-out'; l.ctx.drawImage(selMaskToCanvas(),0,0); l.ctx.restore();
        } else {
          const b = layerBounds(l);
          if (!b) return banner('This layer is empty.');
          sx0 = b.x0; sy0 = b.y0; w = b.x1 - b.x0; h = b.y1 - b.y0;
          src = document.createElement('canvas'); src.width = w; src.height = h;
          src.getContext('2d').drawImage(l.canvas, -sx0, -sy0);
          l.ctx.clearRect(0, 0, W, H);
        }
        xform = { canvas: src, w, h, cx: sx0 + w/2, cy: sy0 + h/2, sx: 1, sy: 1, angle: 0, mode: null, grab: null,
                  ocx: sx0 + w/2, ocy: sy0 + h/2,      // ocx/ocy = original centre, for a true cancel
                  texts: l.texts, paint: l._paint };
        l.texts = []; l._paint = null;          // resized text becomes pixels; Cancel puts it back
        touch(l); composite();
        banner('Drag a handle to resize, outside the box to turn. Enter to apply, Esc to cancel.');
      }
      const xformBox = () => ({ cx: xform.cx, cy: xform.cy, w: xform.w * Math.abs(xform.sx), h: xform.h * Math.abs(xform.sy), a: xform.angle });
      function stampTransform(c) {
        c.save(); c.translate(xform.cx, xform.cy); c.rotate(xform.angle); c.scale(xform.sx, xform.sy); c.imageSmoothingQuality = 'high';
        c.drawImage(xform.canvas, -xform.w / 2, -xform.h / 2); c.restore();
      }
      function drawTransformOverlay() { if (xform) gizDraw(xformBox()); }
      function transformDown(e, p) {
        if (!xform) return;
        const g = xformBox(); xform.grab = { ...gizHit(g, p, true), p, g, sx: xform.sx, sy: xform.sy }; drawing = true;
      }
      function transformMove(e, p) {
        if (!xform) return;
        const d = xform.grab, g = d && d.g;
        if (!drawing || !d) { const b = xformBox(); setCursor(gizCursor(b, gizHit(b, p, true))); return; }
        if (d.mode === 'move') {
          let dx = p.x - d.p.x, dy = p.y - d.p.y;
          if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
          xform.cx = g.cx + dx; xform.cy = g.cy + dy;
        } else if (d.mode === 'rotate') {
          let a = g.a + Math.atan2(p.y - g.cy, p.x - g.cx) - Math.atan2(d.p.y - g.cy, d.p.x - g.cx);
          if (e.shiftKey) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
          xform.angle = a;
        } else {
          const r = gizScale(g, d.hx, d.hy, p, $('pt-keep-aspect').checked !== e.shiftKey, e.altKey);
          xform.cx = r.cx; xform.cy = r.cy; xform.sx = d.sx * r.kx; xform.sy = d.sy * r.ky;
        }
        composite();
      }
      function endTransform(keep) {
        if (!xform) return; const back = xform.back || 'move';
        if (keep) commitTransform(); else cancelTransform();
        if (tool === 'transform') setTool(back);
      }
      function commitTransform() {
        const l = active();
        if (!xform || !l) { xform = null; return; }
        stampTransform(l.ctx);
        if (sel) { sel = null; selBounds = null; }
        xform = null; touch(l);
        composite(); pushHistory('Transform'); renderLayerList();
        banner('Transform applied.');
      }
      function cancelTransform() {
        const l = active();
        if (!xform || !l) { xform = null; return; }
        // Put the pixels back exactly where they came from — original centre, no
        // scale or rotation — so cancel is a true undo of the lift.
        l.ctx.save();
        l.ctx.translate(xform.ocx, xform.ocy);
        l.ctx.drawImage(xform.canvas, -xform.w/2, -xform.h/2);
        l.ctx.restore();
        l.texts = xform.texts; l._paint = xform.paint;
        xform = null; touch(l);
        composite(); banner('Transform cancelled.');
      }

      // ── Layer masks ─────────────────────────────────────────────────────────
      // A mask is a separate canvas whose alpha gates the layer at composite time
      // (see composite()). Painting on the mask is done by temporarily pointing the
      // layer's own canvas/ctx at the mask — so the entire brush pipeline works on
      // it unchanged — and swapping back when you stop editing the mask.
      let maskEditing = false;
      let maskEditLayerId = null;   // which layer's mask we're editing (may differ from active)
      // Exit mask editing safely, restoring whichever layer we swapped — not just
      // whatever is active now, since the active layer can change underneath us.
      function exitMaskEdit() {
        if (!maskEditing) return;
        const l = layers.find(x => x.id === maskEditLayerId);
        if (l) restoreFromMask(l);
        maskEditing = false; maskEditLayerId = null;
        syncMaskButton();
      }
      function ensureMask(l) {
        if (l.mask) return;
        const m = document.createElement('canvas'); m.width = W; m.height = H;
        const mx = m.getContext('2d', { willReadFrequently: true });
        mx.fillStyle = '#fff'; mx.fillRect(0, 0, W, H);   // white = fully visible
        l.mask = m; l.maskCtx = mx; l._maskRev = (l._maskRev || 0) + 1;
      }
      function addMask() {
        const l = active(); if (!l) return;
        if (l.mask) return banner('This layer already has a mask.');
        ensureMask(l); touch(l);
        composite(); pushHistory('Added mask'); renderLayerList();
        banner('Mask added — turn on "Edit mask" and paint black to hide.');
      }
      function toggleMaskPaint() {
        const l = active(); if (!l) return;
        if (!l.mask) { addMask(); }
        maskEditing = !maskEditing;
        if (maskEditing) {
          // point the layer's drawing surface at the mask
          l._realCanvas = l.canvas; l._realCtx = l.ctx;
          l.canvas = l.mask; l.ctx = l.maskCtx;
          maskEditLayerId = l.id;
          banner('Editing mask — black hides, white reveals. Turn off to paint the layer again.');
        } else {
          restoreFromMask(l);
          maskEditLayerId = null;
          banner('Back to painting the layer.');
        }
        const btn = $('pl-mask-paint');
        if (btn) { btn.classList.toggle('active', maskEditing); btn.textContent = maskEditing ? 'Editing mask ✓' : 'Edit mask'; }
        renderLayerList();
      }
      function syncMaskButton() {
        const btn = $('pl-mask-paint');
        if (btn) { btn.classList.toggle('active', maskEditing); btn.textContent = maskEditing ? 'Editing mask ✓' : 'Edit mask'; }
      }
      function restoreFromMask(l) {
        if (l._realCanvas) { l.canvas = l._realCanvas; l.ctx = l._realCtx; l._realCanvas = null; l._realCtx = null; }
      }
      function invertMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask on this layer.');
        const img = l.maskCtx.getImageData(0, 0, W, H); const d = img.data;
        for (let i = 0; i < d.length; i += 4) { d[i]=255-d[i]; d[i+1]=255-d[i+1]; d[i+2]=255-d[i+2]; }
        l.maskCtx.putImageData(img, 0, 0); l._maskRev = (l._maskRev || 0) + 1; touch(l);
        composite(); pushHistory('Inverted mask'); banner('Mask inverted.');
      }
      function applyMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask to apply.');
        exitMaskEdit();     // stop editing first
        // bake: multiply the layer by the mask's luminance, then discard the mask
        const real = l.canvas;
        const rx = real.getContext('2d');
        if (l.kind === 'adjust') return banner('An adjustment keeps its mask. Paint on the mask to change it.');
        if (l.kind === 'vector') l.shapes = [], l.kind = 'raster';       // the result can only be pixels
        l.texts = []; l._paint = null;
        rx.globalCompositeOperation = 'destination-in';
        rx.drawImage(maskAlpha(l), 0, 0);
        rx.globalCompositeOperation = 'source-over';
        l.mask = null; l.maskCtx = null; touch(l);
        syncMaskButton();
        composite(); pushHistory('Applied mask'); renderLayerList();
        banner('Mask baked into the layer.');
      }
      function deleteMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask to delete.');
        exitMaskEdit();
        l.mask = null; l.maskCtx = null; touch(l);
        syncMaskButton();
        composite(); pushHistory('Deleted mask'); renderLayerList();
        banner('Mask removed — layer is fully visible again.');
      }


      // ── Vector objects: geometry ────────────────────────────────────────────
      // Two sorts of shape live in a vector layer's list:
      //   box shapes   x1,y1,x2,y2 and an optional turn `rot` about their middle
      //   point shapes 'line' and 'arrow' (two ends) and 'path'
      // A path point is {x,y} with optional curve handles ix,iy (coming in) and
      // ox,oy (going out). `more` holds further outlines, such as holes.
      const BOXY = /^(rect|ellipse|triangle|hexagon|polygon|star)$/;
      const contours = (s) => [{ pts: s.pts || [], closed: !!s.closed }, ...(s.more || []).map(pts => ({ pts, closed: true }))];
      const mapPt = (p, f) => {
        const q = f(p.x, p.y), r = { ...p, x: q.x, y: q.y };
        if (p.ix != null) { const a = f(p.ix, p.iy); r.ix = a.x; r.iy = a.y; }
        if (p.ox != null) { const a = f(p.ox, p.oy); r.ox = a.x; r.oy = a.y; }
        return r;
      };
      const turned = (x, y, cx, cy, a) => { const c = Math.cos(a), s = Math.sin(a); return { x: cx + (x - cx) * c - (y - cy) * s, y: cy + (x - cx) * s + (y - cy) * c }; };

      // The shape's own box, before any turn.
      function shapeBox(s) {
        if (s.type !== 'path') return { x0: Math.min(s.x1, s.x2), y0: Math.min(s.y1, s.y2), x1: Math.max(s.x1, s.x2), y1: Math.max(s.y1, s.y2) };
        const b = { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity };
        contours(s).forEach(c => flattenContour(c.pts, c.closed, 8).forEach(p => { b.x0 = Math.min(b.x0, p.x); b.y0 = Math.min(b.y0, p.y); b.x1 = Math.max(b.x1, p.x); b.y1 = Math.max(b.y1, p.y); }));
        return b;
      }
      // The upright box around the shape as it is seen.
      function shapeBounds(s) {
        const b = shapeBox(s); if (!s.rot) return b;
        const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        const q = [[b.x0, b.y0], [b.x1, b.y0], [b.x1, b.y1], [b.x0, b.y1]].map(([x, y]) => turned(x, y, cx, cy, s.rot));
        return { x0: Math.min(...q.map(p => p.x)), y0: Math.min(...q.map(p => p.y)), x1: Math.max(...q.map(p => p.x)), y1: Math.max(...q.map(p => p.y)) };
      }
      const joinBounds = (list) => list.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }));

      // Curves as a run of straight steps. Pass `n` steps for speed, or leave it out
      // for steps short enough not to show.
      function flattenContour(pts, closed, n) {
        const out = []; if (!pts.length) return out;
        out.push({ x: pts[0].x, y: pts[0].y });
        for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
          const a = pts[i - 1], b = pts[i % pts.length];
          if (a.ox == null && b.ix == null) { if (i < pts.length) out.push({ x: b.x, y: b.y }); continue; }
          const c1x = a.ox ?? a.x, c1y = a.oy ?? a.y, c2x = b.ix ?? b.x, c2y = b.iy ?? b.y;
          const len = Math.hypot(c1x - a.x, c1y - a.y) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(b.x - c2x, b.y - c2y);
          const k = n || Math.max(6, Math.min(64, Math.ceil(Math.sqrt(len) * 1.6)));
          for (let j = 1; j <= k; j++) {
            if (j === k && i === pts.length) break;
            const t = j / k, u = 1 - t;
            out.push({ x: u*u*u*a.x + 3*u*u*t*c1x + 3*u*t*t*c2x + t*t*t*b.x, y: u*u*u*a.y + 3*u*u*t*c1y + 3*u*t*t*c2y + t*t*t*b.y });
          }
        }
        return out;
      }

      function moveShape(s, dx, dy) {
        if (s.type === 'path') { const f = (x, y) => ({ x: x + dx, y: y + dy }); s.pts = s.pts.map(p => mapPt(p, f)); if (s.more) s.more = s.more.map(c => c.map(p => mapPt(p, f))); }
        else { s.x1 += dx; s.x2 += dx; s.y1 += dy; s.y2 += dy; }
      }
      // Rebuild `s` from an earlier copy `o`, with every point moved by `f`. A box
      // shape can't hold a slant, so it takes its new middle, size and turn.
      function placeShape(s, o, f, kx, ky, turn) {
        if (s.type === 'path') { s.pts = o.pts.map(p => mapPt(p, f)); if (o.more) s.more = o.more.map(c => c.map(p => mapPt(p, f))); return; }
        if (!BOXY.test(s.type)) { const a = f(o.x1, o.y1), b = f(o.x2, o.y2); s.x1 = a.x; s.y1 = a.y; s.x2 = b.x; s.y2 = b.y; return; }
        const c = f((o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2), hw = (o.x2 - o.x1) / 2 * Math.abs(kx), hh = (o.y2 - o.y1) / 2 * Math.abs(ky);
        s.x1 = c.x - hw; s.x2 = c.x + hw; s.y1 = c.y - hh; s.y2 = c.y + hh;
        s.rot = (o.rot || 0) + (turn || 0); if (Math.abs(s.rot) < 1e-9) delete s.rot;
      }

      // Any shape as a path with points and curves you can edit.
      function toPath(s) {
        if (s.type === 'path') return copyOf(s);
        const p = { ...copyOf(s), type: 'path', closed: s.type !== 'line' };
        ['x1', 'y1', 'x2', 'y2', 'rot', 'radius', 'sides', 'points', 'inner'].forEach(k => delete p[k]);
        const b = shapeBox(s), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, rx = (b.x1 - b.x0) / 2, ry = (b.y1 - b.y0) / 2, K = 0.5522847498;
        if (s.type === 'ellipse') {
          p.pts = [[0, -1, 1, 0], [1, 0, 0, 1], [0, 1, -1, 0], [-1, 0, 0, -1]].map(([x, y, tx, ty]) => ({ smooth: true,
            x: cx + x * rx, y: cy + y * ry, ox: cx + (x + tx * K) * rx, oy: cy + (y + ty * K) * ry, ix: cx + (x - tx * K) * rx, iy: cy + (y - ty * K) * ry }));
        } else if (s.type === 'rect' && s.radius) {
          const r = Math.min(s.radius, rx, ry), k = r * (1 - K);
          p.pts = [
            { x: b.x0 + r, y: b.y0, ix: b.x0 + k, iy: b.y0 }, { x: b.x1 - r, y: b.y0, ox: b.x1 - k, oy: b.y0 },
            { x: b.x1, y: b.y0 + r, ix: b.x1, iy: b.y0 + k }, { x: b.x1, y: b.y1 - r, ox: b.x1, oy: b.y1 - k },
            { x: b.x1 - r, y: b.y1, ix: b.x1 - k, iy: b.y1 }, { x: b.x0 + r, y: b.y1, ox: b.x0 + k, oy: b.y1 },
            { x: b.x0, y: b.y1 - r, ix: b.x0, iy: b.y1 - k }, { x: b.x0, y: b.y0 + r, ox: b.x0, oy: b.y0 + k }];
        } else {
          p.pts = [];
          const rec = { moveTo: (x, y) => p.pts.push({ x, y }), lineTo: (x, y) => p.pts.push({ x, y }), closePath() {}, save() {}, restore() {}, translate() {}, rotate() {},
            rect: (x, y, w, h) => p.pts.push({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }) };
          shapePath(rec, { ...s, rot: 0 });
        }
        if (s.rot) p.pts = p.pts.map(q => mapPt(q, (x, y) => turned(x, y, cx, cy, s.rot)));
        return p;
      }

      // ── The box with handles, shared by objects and Transform ──
      // g = { cx, cy, w, h, a }. Handles are named by side: hx, hy in -1, 0, 1.
      const HANDLES = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
      const coarse = () => window.matchMedia('(pointer: coarse)').matches;
      const gizPoint = (g, hx, hy) => turned(g.cx + hx * g.w / 2, g.cy + hy * g.h / 2, g.cx, g.cy, g.a);
      function gizHit(g, p, anywhere) {
        const r = (coarse() ? 18 : 9) / zoom;
        let best = null, bd = r;
        HANDLES.forEach(([hx, hy]) => {
          if (hx * hy === 0 && Math.min(g.w, g.h) * zoom < 40) return;      // too small for side handles
          const q = gizPoint(g, hx, hy), d = Math.hypot(q.x - p.x, q.y - p.y);
          if (d < bd) { bd = d; best = { mode: 'scale', hx, hy }; }
        });
        if (best) return best;
        const l = turned(p.x, p.y, g.cx, g.cy, -g.a);
        if (Math.abs(l.x - g.cx) <= g.w / 2 && Math.abs(l.y - g.cy) <= g.h / 2) return { mode: 'move' };
        const near = HANDLES.some(([hx, hy]) => { if (!hx || !hy) return false; const q = gizPoint(g, hx, hy); return Math.hypot(q.x - p.x, q.y - p.y) < (coarse() ? 44 : 28) / zoom; });
        return near || anywhere ? { mode: 'rotate' } : null;
      }
      // The far side stays put (or the middle does, with Alt).
      function gizScale(g, hx, hy, p, keep, fromMiddle) {
        const l = turned(p.x, p.y, g.cx, g.cy, -g.a), lx = l.x - g.cx, ly = l.y - g.cy, hw = Math.max(0.5, g.w / 2), hh = Math.max(0.5, g.h / 2);
        const ax = fromMiddle ? 0 : -hx * hw, ay = fromMiddle ? 0 : -hy * hh;
        let kx = hx ? (lx - ax) / (hx * hw - ax) : 1, ky = hy ? (ly - ay) / (hy * hh - ay) : 1;
        if (keep && hx && hy) { const dx = hx * hw - ax, dy = hy * hh - ay; kx = ky = ((lx - ax) * dx + (ly - ay) * dy) / (dx * dx + dy * dy); }
        const safe = (k) => Math.abs(k) < 0.01 ? (k < 0 ? -0.01 : 0.01) : k;
        kx = safe(kx); ky = safe(ky);
        const c = turned(g.cx + ax * (1 - kx), g.cy + ay * (1 - ky), g.cx, g.cy, g.a);
        return { cx: c.x, cy: c.y, kx, ky };
      }
      function gizDraw(g) {
        const px = 1 / zoom, col = '#4fb8d8';
        vctx.save(); vctx.strokeStyle = col; vctx.lineWidth = 1.25 * px; vctx.beginPath();
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => { const q = gizPoint(g, a, b); i ? vctx.lineTo(q.x, q.y) : vctx.moveTo(q.x, q.y); });
        vctx.closePath(); vctx.stroke();
        const r = (coarse() ? 6 : 4) * px;
        HANDLES.forEach(([hx, hy]) => {
          if (hx * hy === 0 && Math.min(g.w, g.h) * zoom < 40) return;
          const q = gizPoint(g, hx, hy);
          vctx.save(); vctx.translate(q.x, q.y); vctx.rotate(g.a); vctx.fillStyle = '#fff'; vctx.fillRect(-r, -r, 2 * r, 2 * r); vctx.strokeRect(-r, -r, 2 * r, 2 * r); vctx.restore();
        });
        vctx.restore();
      }
      function gizCursor(g, hit) {
        if (!hit) return 'default';
        if (hit.mode === 'move') return 'move';
        if (hit.mode === 'rotate') return 'alias';
        const a = Math.atan2(hit.hy * g.h, hit.hx * g.w) + g.a, k = ((Math.round(a / (Math.PI / 4)) % 4) + 4) % 4;
        return ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'][k];
      }

      // ── Selecting objects ───────────────────────────────────────────────────
      let osel = [];           // the selected shapes, all in the active layer
      let objDrag = null;
      const scratchCtx = document.createElement('canvas').getContext('2d');
      function overShape(s, p, inside) {
        const c = scratchCtx; c.beginPath(); shapePath(c, s);
        c.lineWidth = Math.max(s.strokeOn !== false ? s.width || 2 : 0, (coarse() ? 18 : 8) / zoom);
        if (s.type !== 'line' && (inside || (s.fill && s.fill !== 'transparent')) && c.isPointInPath(p.x, p.y)) return true;
        return (s.strokeOn !== false || !s.fill || s.fill === 'transparent' || inside) && c.isPointInStroke(p.x, p.y);
      }
      // The object under the pointer, topmost first, in any vector layer that shows.
      // Painted parts win; the empty middle of an outline counts if nothing else does.
      function objectAt(p, only) {
        for (const inside of [false, true]) for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i];
          if (l.kind !== 'vector' || l.locked || !effVisible(l) || (only && l !== only)) continue;
          for (let k = l.shapes.length - 1; k >= 0; k--) if (overShape(l.shapes[k], p, inside)) return { l, s: l.shapes[k], i: k };
        }
        return null;
      }
      const objLayer = () => { const l = active(); return l && l.kind === 'vector' ? l : null; };
      const withGroup = (l, list) => { const g = new Set(list.map(s => s.gid).filter(Boolean)); return l.shapes.filter(s => list.includes(s) || g.has(s.gid)); };
      function objGizmo() {
        const l = objLayer(); if (!l) return null;
        osel = osel.filter(s => l.shapes.includes(s)); if (!osel.length) return null;
        const one = osel.length === 1 ? osel[0] : null, b = one ? shapeBox(one) : joinBounds(osel.map(shapeBounds));
        return { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0, a: one && one.rot || 0 };
      }
      function setObjects(list) { osel = list; vSel = null; syncProps(); drawOverlay(); }
      function selectAllObjects() { const l = objLayer(); if (l) setObjects(l.shapes.slice()); }

      function objDown(e, p) {
        const g = objGizmo(), hit = g && gizHit(g, p);
        const start = (mode, extra) => {
          objDrag = { mode, p, g: objGizmo(), orig: osel.map(copyOf), snap: snapTargets(osel), moved: false, ...extra }; drawing = true;
        };
        if (hit && hit.mode !== 'move' && !e.shiftKey) { start(hit.mode, hit); return; }
        const o = objectAt(p);
        if (!o && !(hit && hit.mode === 'move')) {
          objDrag = { mode: 'marquee', p, q: p, add: e.shiftKey ? osel.slice() : [] }; drawing = true;
          if (!e.shiftKey) setObjects([]);
          return;
        }
        if (o) {
          if (o.l !== active()) { exitMaskEdit(); activeId = o.l.id; osel = []; renderLayerList(); }
          const mates = withGroup(o.l, [o.s]);
          if (e.shiftKey) { setObjects(osel.includes(o.s) ? osel.filter(s => !mates.includes(s)) : [...osel, ...mates]); if (!osel.includes(o.s)) return; }
          else if (!osel.includes(o.s)) setObjects(mates);
        }
        start('move', { copy: e.altKey });
      }
      function objMove(e, p) {
        if (!objDrag) { const g = objGizmo(), h = g && gizHit(g, p); setCursor(h && h.mode !== 'move' ? gizCursor(g, h) : objectAt(p) ? 'move' : 'default'); return; }
        const d = objDrag, l = active();
        if (d.mode === 'marquee') {
          d.q = p; const b = { x0: Math.min(d.p.x, p.x), y0: Math.min(d.p.y, p.y), x1: Math.max(d.p.x, p.x), y1: Math.max(d.p.y, p.y) };
          const v = l && l.kind === 'vector' ? l : layers.slice().reverse().find(x => x.kind === 'vector' && effVisible(x) && !x.locked);
          if (v) {
            const got = v.shapes.filter(s => { const q = shapeBounds(s); return q.x0 <= b.x1 && q.x1 >= b.x0 && q.y0 <= b.y1 && q.y1 >= b.y0; });
            if (got.length && v !== l) { activeId = v.id; renderLayerList(); d.add = []; }
            if (v === active()) osel = withGroup(v, [...new Set([...d.add, ...got])]);
          }
          drawOverlay(); return;
        }
        if (!d.moved && Math.hypot(p.x - d.p.x, p.y - d.p.y) * zoom < 3) return;
        if (!d.moved && d.copy) {            // Alt-drag leaves the original behind
          const news = osel.map(copyOf); regroup(news); l.shapes.push(...news); osel = news;
        }
        d.moved = true;
        const g = d.g;
        if (d.mode === 'move') {
          let dx = p.x - d.p.x, dy = p.y - d.p.y;
          if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
          const b = joinBounds(d.orig.map(shapeBounds)), s = snapBox({ x0: b.x0 + dx, y0: b.y0 + dy, x1: b.x1 + dx, y1: b.y1 + dy }, d.snap, e);
          osel.forEach((o, i) => { Object.assign(o, copyOf(d.orig[i])); moveShape(o, dx + s.dx, dy + s.dy); });
        } else if (d.mode === 'scale') {
          const q = g.a ? p : snapPoint(p, e, d.snap);
          scaleObjects(d.orig, g, gizScale(g, d.hx, d.hy, q, e.shiftKey || aspectLock || (d.orig.length > 1 && d.orig.some(s => s.rot)), e.altKey));
        } else {
          let a = Math.atan2(p.y - g.cy, p.x - g.cx) - Math.atan2(d.p.y - g.cy, d.p.x - g.cx);
          if (e.shiftKey) a = Math.round((a + g.a) / (Math.PI / 12)) * (Math.PI / 12) - g.a;
          turnObjects(d.orig, g, a);
        }
        renderVector(l); composite(); syncProps(true);
      }
      function objUp() {
        const d = objDrag; objDrag = null; drawing = false; snapLines = [];
        if (d && d.mode !== 'marquee' && d.moved) objChanged({ move: d.copy ? 'Copied object' : 'Moved object', scale: 'Resized object', rotate: 'Turned object' }[d.mode]);
        else { composite(); syncProps(); }
      }
      function scaleObjects(orig, g, r) {
        const f = (x, y) => { const q = turned(x, y, g.cx, g.cy, -g.a), k = turned(r.cx + (q.x - g.cx) * r.kx, r.cy + (q.y - g.cy) * r.ky, r.cx, r.cy, g.a); return k; };
        osel.forEach((s, i) => placeShape(s, orig[i], f, r.kx, r.ky, 0));
      }
      function turnObjects(orig, g, a) { osel.forEach((s, i) => placeShape(s, orig[i], (x, y) => turned(x, y, g.cx, g.cy, a), 1, 1, a)); }

      function objChanged(label) {
        const l = objLayer(); if (!l) return;
        renderVector(l); composite(); pushHistory(label); renderLayerList(); syncProps();
      }
      // For sliders and the colour picker: show each change, record one step.
      let objTimer = null;
      function objChanging(label) {
        const l = objLayer(); if (!l) return;
        renderVector(l); composite(); clearTimeout(objTimer);
        objTimer = setTimeout(() => { objTimer = null; touch(l); pushHistory(label); renderLayerList(); }, 450);
      }
      function drawObjectBox() {
        if (tool !== 'objsel') return;
        const px = 1 / zoom;
        if (objDrag && objDrag.mode === 'marquee') {
          const { p, q } = objDrag;
          vctx.fillStyle = 'rgba(79,184,216,.12)'; vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = px;
          vctx.fillRect(p.x, p.y, q.x - p.x, q.y - p.y); vctx.strokeRect(p.x, p.y, q.x - p.x, q.y - p.y);
        }
        const g = objGizmo(); if (!g) return;
        vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = px;
        osel.forEach(s => { vctx.beginPath(); shapePath(vctx, s); vctx.stroke(); });
        gizDraw(g);
      }

      // ── What you can do to the selected objects ─────────────────────────────
      const needObjects = (n) => { const l = objLayer(); if (l && l.locked) { banner('This layer is locked.'); return true; } if (l) osel = osel.filter(s => l.shapes.includes(s)); if (l && osel.length >= n) return false; banner(n > 1 ? 'Select two or more objects first, with the Select objects tool.' : 'Select an object first, with the Select objects tool.'); return true; };
      let gidSeq = 1;
      const newGid = () => 'g' + Date.now().toString(36) + (gidSeq++);
      function regroup(list) { const m = {}; list.forEach(s => { if (s.gid) s.gid = m[s.gid] || (m[s.gid] = newGid()); }); }
      function groupObjects(on) {
        if (needObjects(on ? 2 : 1)) return;
        const id = newGid(); osel.forEach(s => { if (on) s.gid = id; else delete s.gid; });
        objChanged(on ? 'Grouped objects' : 'Ungrouped objects'); banner(on ? 'Grouped. They now move as one.' : 'Ungrouped.');
      }
      function deleteObjects() { const l = objLayer(); if (needObjects(1)) return; l.shapes = l.shapes.filter(s => !osel.includes(s)); osel = []; objChanged('Deleted object'); }
      function duplicateObjects() {
        if (needObjects(1)) return;
        const l = objLayer(), news = osel.map(copyOf); regroup(news); news.forEach(s => moveShape(s, 16, 16)); l.shapes.push(...news); osel = news; objChanged('Duplicated object');
      }
      function arrangeObjects(to) {
        if (needObjects(1)) return;
        const l = objLayer(), a = l.shapes, is = (s) => osel.includes(s), rest = a.filter(s => !is(s)), mine = a.filter(is);
        if (to === 'front') l.shapes = [...rest, ...mine];
        else if (to === 'back') l.shapes = [...mine, ...rest];
        else if (to === 'up') { for (let i = a.length - 2; i >= 0; i--) if (is(a[i]) && !is(a[i + 1])) [a[i], a[i + 1]] = [a[i + 1], a[i]]; }
        else for (let i = 1; i < a.length; i++) if (is(a[i]) && !is(a[i - 1])) [a[i], a[i - 1]] = [a[i - 1], a[i]];
        objChanged('Arranged objects');
      }
      function flipObjects(across) {
        if (needObjects(1)) return;
        const b = joinBounds(osel.map(shapeBounds)), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        const f = (x, y) => across ? { x: 2 * cx - x, y } : { x, y: 2 * cy - y };
        osel.forEach(s => {
          // Shapes that aren't the same both ways round have to become paths.
          if (/^(triangle|polygon|star)$/.test(s.type)) { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); }
          const o = copyOf(s); placeShape(s, o, f, 1, 1, 0); if (o.rot) s.rot = -o.rot;
        });
        objChanged('Flipped objects');
      }
      function objectsToPaths() {
        if (needObjects(1)) return;
        osel.forEach(s => { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); });
        objChanged('Turned into paths'); banner('Now paths. Use Edit points to change them.');
      }
      // Line up with each other, or with the picture when there's only one.
      // Works on objects, or on whole layers with the Move tool.
      function alignTo(how) {
        const objects = tool === 'objsel' || tool === 'vedit', l = active();
        if (objects && needObjects(1)) return;
        if (!objects && (!l || blockedLayer(l))) return;
        const units = objects ? unitsOf(osel) : null;
        const boxes = objects ? units.map(u => joinBounds(u.map(shapeBounds))) : [layerBounds(l)];
        if (boxes.some(b => !b)) return banner('This layer is empty.');
        const page = boxes.length < 2, b = page ? { x0: 0, y0: 0, x1: W, y1: H } : joinBounds(boxes);
        const shift = boxes.map(q => ({ left: [b.x0 - q.x0, 0], centre: [(b.x0 + b.x1 - q.x0 - q.x1) / 2, 0], right: [b.x1 - q.x1, 0],
          top: [0, b.y0 - q.y0], middle: [0, (b.y0 + b.y1 - q.y0 - q.y1) / 2], bottom: [0, b.y1 - q.y1] })[how]);
        if (objects) { units.forEach((u, i) => u.forEach(s => moveShape(s, ...shift[i]))); objChanged('Lined up'); }
        else { layerMover(l)(Math.round(shift[0][0]), Math.round(shift[0][1])); composite(); pushHistory('Lined up'); renderLayerList(); }
      }
      function unitsOf(list) { const m = new Map(); list.forEach(s => { const k = s.gid || s; if (!m.has(k)) m.set(k, []); m.get(k).push(s); }); return [...m.values()]; }
      function spreadObjects(across) {
        if (needObjects(3)) return;
        const u = unitsOf(osel).map(list => ({ list, b: joinBounds(list.map(shapeBounds)) })), a = across ? 'x' : 'y';
        if (u.length < 3) return banner('Select three or more to space out.');
        u.sort((p, q) => p.b[a + 0] + p.b[a + 1] - q.b[a + 0] - q.b[a + 1]);
        const size = u.reduce((n, q) => n + q.b[a + 1] - q.b[a + 0], 0), span = u[u.length - 1].b[a + 1] - u[0].b[a + 0], gap = (span - size) / (u.length - 1);
        let at = u[0].b[a + 0];
        u.forEach(q => { const d = at - q.b[a + 0]; q.list.forEach(s => moveShape(s, across ? d : 0, across ? 0 : d)); at += q.b[a + 1] - q.b[a + 0] + gap; });
        objChanged('Spaced out');
      }
      // Unite, cut, overlap and leave-out, on the real outlines: the result is a
      // path you can still edit and recolour.
      function combineObjects(how) {
        if (needObjects(2)) return;
        const l = objLayer(), list = l.shapes.filter(s => osel.includes(s));       // back to front
        if (list.some(s => s.type === 'line' || (s.type === 'path' && !s.closed))) return banner('Lines and open paths have no inside to combine. Leave them out, or close them first.');
        const outline = (s) => contours(toPath(s)).map(c => flattenContour(c.pts, true).map(p => [p.x, p.y]));
        const res = window.CSGEngine && CSGEngine.flat && CSGEngine.flat(how, list.map(outline));
        if (!res) return banner('Combining needs a part that hasn’t loaded. Try again in a moment.');
        if (!res.length) return banner(how === 'intersect' ? 'Those objects don’t overlap.' : 'Nothing would be left.');
        const style = how === 'subtract' ? list[0] : list[list.length - 1], s = { ...toPath(style), closed: true };
        const path = res.map(c => c.map(([x, y]) => ({ x, y })));
        s.pts = path[0]; delete s.more; if (path.length > 1) s.more = path.slice(1); delete s.gid;
        const at = l.shapes.indexOf(style); l.shapes.splice(at, 1, s); l.shapes = l.shapes.filter(x => !list.includes(x));
        osel = [s]; objChanged({ unite: 'United', subtract: 'Cut out', intersect: 'Kept the overlap', exclude: 'Left out the overlap' }[how]);
      }

      // ── Moving whole layers ─────────────────────────────────────────────────
      function layerBounds(l) {
        if (l.kind === 'vector') return l.shapes.length ? joinBounds(l.shapes.map(shapeBounds)) : null;
        const src = l._realCanvas || l.canvas, d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (let y = 0, i = 3; y < H; y++) for (let x = 0; x < W; x++, i += 4) if (d[i] > 4) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        return x1 < 0 ? null : { x0, y0, x1: x1 + 1, y1: y1 + 1 };
      }
      // Returns a function that puts the layer (dx, dy) from where it is now. Shapes
      // and text move as shapes and text, so they stay editable; a mask goes along.
      function layerMover(l) {
        const dup = (cv) => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(cv, 0, 0); return c; };
        const put = (x, cv, dx, dy) => { x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, W, H); x.drawImage(cv, dx, dy); };
        const mask = l.mask && dup(l.mask), texts = copyOf(l.texts) || [], shapes = l.kind === 'vector' ? copyOf(l.shapes) : null, refs = shapes && l.shapes.slice();
        const base = shapes ? null : dup(texts.length && l._paint ? l._paint : l.canvas);
        return (dx, dy) => {
          if (shapes) { refs.forEach((s, i) => { Object.assign(s, copyOf(shapes[i])); moveShape(s, dx, dy); }); renderVector(l); }
          else {
            if (texts.length && l._paint) put(l._paint.getContext('2d'), base, dx, dy); else put(l.ctx, base, dx, dy);
            if (texts.length) { l.texts = texts.map(t => ({ ...t, x: t.x + dx, y: t.y + dy })); renderTextLayer(l); }
          }
          if (mask) { put(l.maskCtx, mask, dx, dy); if (l.maskCtx) { l.maskCtx.save(); l.maskCtx.globalCompositeOperation = 'destination-over'; l.maskCtx.fillStyle = '#fff'; l.maskCtx.fillRect(0, 0, W, H); l.maskCtx.restore(); } l._maskRev = (l._maskRev || 0) + 1; }
          touch(l);
        };
      }
      const blockedLayer = (l) => { if (l && l.locked) { banner('This layer is locked. Unlock it in the Layers panel first.'); return true; } return false; };
      // Topmost layer with something painted under the pointer.
      function layerAt(p) {
        const x = Math.floor(p.x), y = Math.floor(p.y); if (x < 0 || y < 0 || x >= W || y >= H) return null;
        for (let i = layers.length - 1; i >= 0; i--) {
          const l = layers[i]; if (l.kind === 'group' || l.kind === 'adjust' || l.locked || !effVisible(l)) continue;
          if (l.ctx.getImageData(x, y, 1, 1).data[3] > 20) return l;
        }
        return null;
      }
      let moveJob = null, nudgeTimer = null;
      function moveDown(e, p, l) {
        const auto = $('ps-autosel');
        if (auto && auto.checked) { const u = layerAt(p); if (u && u.id !== activeId) { activeId = u.id; l = u; renderLayerList(); } }
        const list = l.kind === 'group' ? layers.filter(x => x.groupId === l.id && !x.locked) : [l];
        if (l.kind !== 'group' && blockedLayer(l)) return;
        if (!list.length) return banner('This group is empty.');
        const boxes = list.filter(x => x.kind !== 'adjust').map(layerBounds).filter(Boolean);
        moveJob = { p, go: list.map(layerMover), box: boxes.length ? joinBounds(boxes) : null, snap: snapTargets(list.flatMap(x => x.shapes || [])), moved: false };
        drawing = true;
      }
      function moveDragged(e, p) {
        const j = moveJob; let dx = p.x - j.p.x, dy = p.y - j.p.y;
        if (!j.moved && Math.hypot(dx, dy) * zoom < 3) return;
        j.moved = true;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        if (j.box) { const s = snapBox({ x0: j.box.x0 + dx, y0: j.box.y0 + dy, x1: j.box.x1 + dx, y1: j.box.y1 + dy }, j.snap, e); dx += s.dx; dy += s.dy; }
        dx = Math.round(dx); dy = Math.round(dy); j.go.forEach(f => f(dx, dy)); _sc = null; composite();
      }
      function moveEnd() { const j = moveJob; moveJob = null; drawing = false; snapLines = []; composite(); if (j.moved) { pushHistory('Moved layer'); renderLayerList(); } }
      // Arrow keys: objects, lifted pixels, or the layer.
      function nudge(dx, dy, e) {
        if (liveText || xform || crop) return false;
        const k = e.shiftKey ? 10 : 1; dx *= k; dy *= k;
        if (tool === 'objsel' && osel.length) { if (needObjects(1)) return; osel.forEach(s => moveShape(s, dx, dy)); objChanging('Moved object'); syncProps(true); return; }
        if (tool !== 'move' && tool !== 'selmove') return false;
        const l = active(); if (!l) return;
        if (sel && l.kind === 'raster') {
          if (blockedLayer(l)) return;
          if (!floatSel) liftSelection(l);
          floatSel.x += dx; floatSel.y += dy; syncFloatMask(); composite();
        } else {
          const list = l.kind === 'group' ? layers.filter(x => x.groupId === l.id && !x.locked) : [l];
          if (l.kind !== 'group' && blockedLayer(l)) return;
          list.forEach(x => layerMover(x)(dx, dy)); composite();
        }
        clearTimeout(nudgeTimer); nudgeTimer = setTimeout(() => { nudgeTimer = null; pushHistory('Moved layer'); renderLayerList(); }, 450);
      }

      // ── Cut, copy and paste ─────────────────────────────────────────────────
      // Objects copy as objects; otherwise the selected pixels (or the whole layer).
      const CLIP_MARK = 'ModelSmith artwork';
      let clip = null;
      function copyArt(cut, merged) {
        if ((tool === 'objsel' || tool === 'vedit') && !merged) {
          if (tool === 'vedit' && vSel && objLayer()) osel = [objLayer().shapes[vSel.shapeIndex]].filter(Boolean);
          if (needObjects(1)) return false;
          clip = { shapes: objLayer().shapes.filter(s => osel.includes(s)).map(copyOf), n: 0 };
          if (cut) deleteObjects(); banner(cut ? 'Cut.' : 'Copied.'); return true;
        }
        const l = active(); if (!l || (!merged && (l.kind === 'group' || l.kind === 'adjust'))) { banner('Pick a layer to copy from.'); return false; }
        if (floatSel) dropSelection();
        const b = sel ? { ...selBounds, x1: selBounds.x1 + 1, y1: selBounds.y1 + 1 } : { x0: 0, y0: 0, x1: W, y1: H };
        const c = document.createElement('canvas'); c.width = b.x1 - b.x0; c.height = b.y1 - b.y0; const x = c.getContext('2d');
        x.drawImage(merged ? flatten() : l.canvas, -b.x0, -b.y0);
        if (sel) { x.globalCompositeOperation = 'destination-in'; x.drawImage(selMaskToCanvas(), -b.x0, -b.y0); }
        clip = { canvas: c, x: b.x0, y: b.y0 };
        if (cut && !clearPixels('Cut')) return false;
        banner(cut ? 'Cut.' : 'Copied.'); return true;
      }
      function pasteArt() {
        if (!clip) return banner('Nothing copied yet.');
        if (clip.shapes) {
          const l0 = objLayer(), l = l0 && !l0.locked ? l0 : addLayer('vector', 'Shape'), news = clip.shapes.map(copyOf);
          clip.n++; regroup(news); news.forEach(s => moveShape(s, 16 * clip.n, 16 * clip.n)); l.shapes.push(...news);
          setTool('objsel'); osel = news; objChanged('Pasted'); return;
        }
        clearSelection();
        const l = makeLayer('Pasted', 'raster'); l.ctx.drawImage(clip.canvas, clip.x, clip.y); insertLayer(l); pushHistory('Pasted'); banner('Pasted as a new layer.');
      }
      function insertLayer(l) {
        exitMaskEdit();
        const i = layers.findIndex(x => x.id === activeId), near = layers[i];
        if (near && near.kind !== 'group') l.groupId = near.groupId || null;
        layers.splice(i < 0 ? layers.length : i + 1, 0, l); activeId = l.id; renderLayerList(); composite();
      }
      // A pixel layer you may paint on, or null with a word about why not.
      function pixelLayer() {
        const l = active();
        if (!l || l.kind === 'group' || l.kind === 'vector' || l.kind === 'adjust') { banner('Pick a pixel layer first.'); return null; }
        return blockedLayer(l) ? null : l;
      }
      function clearPixels(label) {
        const l = pixelLayer(); if (!l) return false;
        if (floatSel) { floatSel = null; } else {
          l.ctx.save(); l.ctx.setTransform(1, 0, 0, 1, 0, 0); l.ctx.globalCompositeOperation = 'destination-out';
          if (sel) l.ctx.drawImage(selMaskToCanvas(), 0, 0); else l.ctx.fillRect(0, 0, W, H); l.ctx.restore();
        }
        if (!sel) { l.texts = []; l._paint = null; }
        touch(l); composite(); pushHistory(label || 'Cleared'); renderLayerList(); return true;
      }
      function fillPixels(col) {
        const l = pixelLayer(); if (!l) return;
        if (floatSel) dropSelection();
        withSelection(l, (x) => { x.save(); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.fillStyle = toRGBA(col); x.fillRect(0, 0, W, H); x.restore(); });
        touch(l); composite(); pushHistory('Filled'); renderLayerList();
      }
      // Ctrl+J: the selected pixels as a new layer, or a copy of the whole layer.
      function layerViaCopy() {
        const l = active();
        if (tool === 'objsel' && osel.length) return duplicateObjects();
        if (!sel || !l || l.kind !== 'raster') return $('pl-dup').click();
        const c = clip; if (!copyArt(false)) return; const mine = clip; clip = c;
        clearSelection(); const n = makeLayer(l.name + ' copy', 'raster'); n.ctx.drawImage(mine.canvas, mine.x, mine.y); insertLayer(n); pushHistory('Layer from selection'); banner('Selection copied to a new layer.');
      }
      function wireClipboard() {
        const here = () => Keys.scopeNow() === 'paint' && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || '') && !document.querySelector('.mask-dialog.open, .bd-dialog.open, .fx-dialog.open');
        ['copy', 'cut'].forEach(ev => document.addEventListener(ev, (e) => {
          if (!here() || String(getSelection()) || !copyArt(ev === 'cut')) return;
          e.preventDefault(); e.clipboardData.setData('text/plain', CLIP_MARK);
        }));
        document.addEventListener('paste', (e) => {
          if (!here()) return;
          const img = [...(e.clipboardData.items || [])].find(i => /^image\//.test(i.type));
          // Whatever was copied last wins: a picture from elsewhere replaces ours.
          if (img) { placeImage(img.getAsFile()); banner('Pasted picture as a new layer.'); }
          else if (clip) pasteArt();
          else return;
          e.preventDefault();
        });
      }
      // ── Pen ─────────────────────────────────────────────────────────────────
      // Click for a corner, press and drag for a curve. Click the first point to
      // close the shape; double-click, Enter or Finish leaves it open.
      let penPts = [], penDrag = false, penHover = null;
      const near = (a, b, px) => Math.hypot(a.x - b.x, a.y - b.y) * zoom < px;
      function penDown(e, p) {
        if (penPts.length > 1 && near(penPts[0], p, coarse() ? 20 : 10)) { finishPen(true); return; }
        const lock = vSnapEnabled || aspectLock || e.shiftKey, q = penPts.length && lock ? snapAngle(penPts[penPts.length - 1], p, 'line', e.shiftKey) : snapPoint(p, e);
        penPts.push({ x: q.x, y: q.y }); penDrag = true; penHover = null; syncHud(); penPreview();
      }
      function penMove(e, p) {
        const l = penPts[penPts.length - 1]; if (!l) return;
        if (penDrag) {
          if (l.ox == null && near(l, p, 4)) return;
          l.ox = p.x; l.oy = p.y; l.ix = 2 * l.x - p.x; l.iy = 2 * l.y - p.y; l.smooth = true;
        } else penHover = (vSnapEnabled || aspectLock || e.shiftKey) ? snapAngle(l, p, 'line', e.shiftKey) : p;
        penPreview();
      }
      function penUp() { penDrag = false; penPreview(); }
      function penPreview() {
        const pts = penPts.concat(penHover && !penDrag ? [{ x: penHover.x, y: penHover.y }] : []);
        const st = shapeStyle('path');
        previewShape = { type: 'path', pts, ...st, fill: 'transparent', strokeOn: true, stroke: st.strokeOn ? st.stroke : st.fill };
        drawPreview();
      }
      function finishPen(close) {
        // The second click of a double-click leaves a point on top of the last one.
        while (penPts.length > 1 && near(penPts[penPts.length - 1], penPts[penPts.length - 2], 3)) penPts.pop();
        const pts = penPts; penPts = []; penDrag = false; penHover = null; previewShape = null; snapLines = []; syncHud();
        if (pts.length < 2) { composite(); return; }
        const closed = close === true, st = shapeStyle('path');
        // An open path with only a fill would show as a stray wedge: draw it as a line.
        if (!closed && !st.strokeOn) { st.strokeOn = true; st.stroke = st.fill; st.fill = 'transparent'; }
        addShape({ type: 'path', pts, closed, ...st }, 'Path');
      }
      function cancelPen() { penPts = []; penDrag = false; penHover = null; previewShape = null; syncHud(); composite(); }
      function drawPenOverlay() {
        if (tool !== 'pen' || !penPts.length) return;
        penPts.forEach((p, i) => pointMarks(p, i === penPts.length - 1, i === 0));
      }
      function pointMarks(p, on, big) {
        const px = 1 / zoom, r = (coarse() ? 5.5 : 3.5) * px * (big ? 1.25 : 1);
        vctx.save(); vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1.2 * px;
        if (p.ox != null || p.ix != null) {
          vctx.beginPath();
          [[p.ix, p.iy], [p.ox, p.oy]].forEach(([x, y]) => { if (x != null) { vctx.moveTo(p.x, p.y); vctx.lineTo(x, y); } });
          vctx.stroke(); vctx.fillStyle = '#4fb8d8';
          [[p.ix, p.iy], [p.ox, p.oy]].forEach(([x, y]) => { if (x != null) { vctx.beginPath(); vctx.arc(x, y, r * 0.95, 0, 7); vctx.fill(); } });
        }
        vctx.fillStyle = on ? '#4fb8d8' : '#fff'; vctx.fillRect(p.x - r, p.y - r, 2 * r, 2 * r); vctx.strokeRect(p.x - r, p.y - r, 2 * r, 2 * r); vctx.restore();
      }

      // ── Shape styles ────────────────────────────────────────────────────────
      // What the next shape will look like. While objects are selected the same
      // controls change them instead.
      const pen0 = { fillOn: true, fill: '#c2895f', strokeOn: false, stroke: '#1a1613', radius: 0, dash: 0 };
      function shapeStyle(type) {
        const s = { fill: pen0.fillOn ? pen0.fill : 'transparent', stroke: pen0.stroke, strokeOn: pen0.strokeOn, width: toolSizes.shape };
        if (!pen0.fillOn && !pen0.strokeOn) s.strokeOn = true;
        if (type === 'line') { if (!pen0.strokeOn && pen0.fillOn) s.stroke = pen0.fill; s.strokeOn = true; s.fill = 'transparent'; }
        if (type === 'rect' && pen0.radius) s.radius = pen0.radius;
        if (pen0.dash) s.dash = pen0.dash;
        return s;
      }
      function addShape(s, name) {
        const l = layerForShape(); if (!l || blockedLayer(l)) { composite(); return; }
        if (l.kind === 'vector') { l.shapes.push(s); renderVector(l); vSel = null; osel = [s]; }
        else if (l.kind === 'raster') withSelection(l, (c) => paintShape(c, s));
        else { composite(); return banner('Pick a layer to draw on first.'); }
        composite(); pushHistory(name || labelForTool()); renderLayerList();
      }

      // ── Edit points (vedit) ─────────────────────────────────────────────────
      // One shape at a time shows its points. vSel = { shapeIndex, handleIndex,
      // contour, part: 'point' | 'in' | 'out' }.
      const vShape = () => { const l = objLayer(); return l && vSel ? l.shapes[vSel.shapeIndex] : null; };
      function shapeHandles(s) {
        if (s.type === 'path') return contours(s).flatMap((c, ci) => c.pts.map((p, i) => ({ x: p.x, y: p.y, p, ci, i })));
        const q = [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }];
        return s.rot ? q.map(p => turned(p.x, p.y, (s.x1 + s.x2) / 2, (s.y1 + s.y2) / 2, s.rot)) : q;
      }
      function setHandle(s, i, x, y) {
        if (s.type === 'path') { const h = shapeHandles(s)[i]; if (h) Object.assign(h.p, mapPt(h.p, (a, b) => ({ x: a + x - h.x, y: b + y - h.y }))); return; }
        if (!s.rot) { if (i === 0) { s.x1 = x; s.y1 = y; } else { s.x2 = x; s.y2 = y; } return; }
        const far = shapeHandles(s)[1 - i], cx = (far.x + x) / 2, cy = (far.y + y) / 2, a = turned(far.x, far.y, cx, cy, -s.rot), b = turned(x, y, cx, cy, -s.rot);
        const [p, q] = i === 0 ? [b, a] : [a, b]; s.x1 = p.x; s.y1 = p.y; s.x2 = q.x; s.y2 = q.y;
      }
      function hitHandle(l, p) {
        const s = vShape(), r = (coarse() ? 20 : 9) / zoom; if (!s) return null;
        const hs = shapeHandles(s); let best = null, bd = r;
        hs.forEach((h, i) => {
          const d = Math.hypot(h.x - p.x, h.y - p.y); if (d < bd) { bd = d; best = { shapeIndex: vSel.shapeIndex, handleIndex: i, part: 'point' }; }
          if (h.p) [['in', h.p.ix, h.p.iy], ['out', h.p.ox, h.p.oy]].forEach(([part, x, y]) => { if (x == null) return; const k = Math.hypot(x - p.x, y - p.y); if (k < bd) { bd = k; best = { shapeIndex: vSel.shapeIndex, handleIndex: i, part }; } });
        });
        return best;
      }
      function pointsDown(e, p) {
        let l = objLayer();
        const h = l && hitHandle(l, p);
        if (h) { vSel = { ...h, mode: 'handle', from: copyOf(vShape()), grab: p, pull: e.altKey && h.part === 'point' }; drawing = true; composite(); return; }
        const o = objectAt(p);
        if (!o) { vSel = null; syncProps(); composite(); return; }
        if (o.l !== l) { exitMaskEdit(); activeId = o.l.id; renderLayerList(); }
        vSel = { shapeIndex: o.i, mode: 'shape', grab: p, orig: copyOf(o.s) }; osel = [o.s]; drawing = true; syncProps(); composite();
      }
      function pointsMove(e, p) {
        const l = objLayer(), s = vShape();
        if (!drawing || !vSel || !s) {
          const h = l && hitHandle(l, p), changed = JSON.stringify(h) !== JSON.stringify(vHover); vHover = h;
          setCursor(h ? 'pointer' : objectAt(p) ? 'move' : 'default'); if (changed) drawOverlay(); return;
        }
        if (vSel.mode === 'shape') { Object.assign(s, copyOf(vSel.orig)); moveShape(s, p.x - vSel.grab.x, p.y - vSel.grab.y); vSel.moved = true; }
        else {
          vSel.moved = true;
          const h = shapeHandles(s)[vSel.handleIndex], a = h && h.p;
          if (a && (vSel.pull || vSel.part !== 'point')) {
            const out = vSel.pull || vSel.part === 'out', both = vSel.pull || (a.smooth && !e.altKey);
            if (e.altKey && !vSel.pull) a.smooth = false; if (vSel.pull) a.smooth = true;
            const m = { x: 2 * a.x - p.x, y: 2 * a.y - p.y };
            if (out) { a.ox = p.x; a.oy = p.y; if (both) { a.ix = m.x; a.iy = m.y; } } else { a.ix = p.x; a.iy = p.y; if (both) { a.ox = m.x; a.oy = m.y; } }
          } else { const q = snapPoint(p, e, vSel.snap || (vSel.snap = snapTargets([s]))); setHandle(s, vSel.handleIndex, q.x, q.y); }
        }
        renderVector(l); composite(); syncProps(true);
      }
      function pointsUp() {
        const moved = drawing && vSel && vSel.moved; drawing = false; snapLines = [];
        if (vSel) { vSel.mode = null; vSel.moved = false; vSel.snap = null; }
        if (moved) { pushHistory('Edited points'); renderLayerList(); }
        composite(); syncProps();
      }
      // Double-click a point to switch it between corner and curve, or the outline
      // to add a point there.
      function pointsDouble(p) {
        const l = objLayer(); let s = vShape(); if (!l || !s || l.locked) return;
        const h = hitHandle(l, p);
        if (s.type !== 'path') { if (h) return; const q = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, q); }
        if (h && h.part === 'point') {
          const a = shapeHandles(s)[h.handleIndex], c = contours(s)[a.ci].pts, i = a.i, q = a.p;
          if (q.ix != null || q.ox != null) { delete q.ix; delete q.iy; delete q.ox; delete q.oy; delete q.smooth; }
          else {
            const b = c[(i - 1 + c.length) % c.length], n = c[(i + 1) % c.length], dx = (n.x - b.x) / 5, dy = (n.y - b.y) / 5;
            Object.assign(q, { ix: q.x - dx, iy: q.y - dy, ox: q.x + dx, oy: q.y + dy, smooth: true });
          }
        } else if (!addPointAt(s, p)) { renderVector(l); composite(); return; }
        renderVector(l); composite(); pushHistory('Edited points'); renderLayerList();
      }
      function addPointAt(s, p) {
        let best = null, bd = (coarse() ? 20 : 10) / zoom;
        contours(s).forEach((c, ci) => { for (let i = 0; i < c.pts.length - (c.closed ? 0 : 1); i++) {
          const a = c.pts[i], b = c.pts[(i + 1) % c.pts.length], cv = [a, { x: a.ox ?? a.x, y: a.oy ?? a.y }, { x: b.ix ?? b.x, y: b.iy ?? b.y }, b];
          for (let k = 1; k < 40; k++) { const t = k / 40, u = 1 - t, straight = a.ox == null && b.ix == null;
            const q = straight ? { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t } : { x: u*u*u*cv[0].x + 3*u*u*t*cv[1].x + 3*u*t*t*cv[2].x + t*t*t*cv[3].x, y: u*u*u*cv[0].y + 3*u*u*t*cv[1].y + 3*u*t*t*cv[2].y + t*t*t*cv[3].y };
            const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = { ci, i, t, cv, a, b, straight }; } }
        } });
        if (!best) return false;
        const { ci, i, t, cv, a, b, straight } = best, mid = (m, n) => ({ x: m.x + (n.x - m.x) * t, y: m.y + (n.y - m.y) * t });
        let n;
        if (straight) n = mid(a, b);
        else {       // split the curve so its shape doesn't change
          const q0 = mid(cv[0], cv[1]), q1 = mid(cv[1], cv[2]), q2 = mid(cv[2], cv[3]), r0 = mid(q0, q1), r1 = mid(q1, q2), m = mid(r0, r1);
          a.ox = q0.x; a.oy = q0.y; b.ix = q2.x; b.iy = q2.y; n = { x: m.x, y: m.y, ix: r0.x, iy: r0.y, ox: r1.x, oy: r1.y, smooth: true };
        }
        const at = shapeHandles(s).findIndex(h => h.ci === ci && h.i === i);
        (ci ? s.more[ci - 1] : s.pts).splice(i + 1, 0, n); vSel.handleIndex = at + 1; vSel.part = 'point'; return true;
      }
      function deletePoint() {
        const l = objLayer(), s = vShape(); if (!l || !s || blockedLayer(l)) return false;
        const h = vSel.handleIndex != null && s.type === 'path' ? shapeHandles(s)[vSel.handleIndex] : null, c = h && (h.ci ? s.more[h.ci - 1] : s.pts);
        if (h && c.length > 2) { c.splice(h.i, 1); vSel.handleIndex = null; }
        else if (h && h.ci) { s.more.splice(h.ci - 1, 1); vSel.handleIndex = null; }
        else { l.shapes.splice(vSel.shapeIndex, 1); vSel = null; osel = []; }
        renderVector(l); composite(); pushHistory(h ? 'Deleted point' : 'Deleted object'); renderLayerList(); syncProps(); return true;
      }
      function drawVectorHandles() {
        if (tool !== 'vedit') return;
        const l = objLayer(), s = vShape(); if (!l || !s) return;
        vctx.save(); vctx.strokeStyle = '#4fb8d8'; vctx.lineWidth = 1.2 / zoom; vctx.beginPath(); shapePath(vctx, s); vctx.stroke(); vctx.restore();
        shapeHandles(s).forEach((h, i) => {
          const on = vSel.handleIndex === i, hov = vHover && vHover.handleIndex === i;
          // On a busy path only the chosen point shows its curve handles.
          pointMarks(h.p && (on || shapeHandles(s).length < 24) ? h.p : { x: h.x, y: h.y }, on, hov);
        });
      }
      // ── History (snapshot every layer's pixels) ─────────────────────────────
      // Encoding a layer to PNG is by far the most expensive thing in a snapshot,
      // and snapshots run on every stroke (history) and every autosave. Most of that
      // work is wasted: a stroke touches one layer, but every layer was being
      // re-encoded from scratch each time.
      //
      // So each layer caches its own PNG, tagged with a revision number. touch(l)
      // bumps the revision when a layer's pixels change; layerPNG(l) re-encodes only
      // when the cache is behind. Unchanged layers hand back the SAME string, so
      // successive history steps also share it in memory rather than duplicating it.
      function touch(l) {
        if (l) {
          l._rev = (l._rev || 0) + 1;
          // While mask editing, l.canvas points at the mask — so a touch means the
          // mask changed. Bump its rev so the composite rebuilds the alpha ramp.
          if (maskEditing && l.id === maskEditLayerId) l._maskRev = (l._maskRev || 0) + 1;
        }
      }
      function touchAll() { layers.forEach(touch); }
      // Undo used to decode a picture for every layer at every step, which is why
      // holding Ctrl+Z showed nothing until you let go. The most recent pixels are
      // kept ready to draw instead; older steps still come from their picture.
      const PIXEL_ROOM = (navigator.maxTouchPoints > 1 ? 64 : 192) * 1024 * 1024;
      const pixels = new Map();           // picture -> canvas, oldest first
      let pixelBytes = 0;
      function keepPixels(png, src) {
        if (pixels.has(png)) return;
        const size = src.width * src.height * 4;
        if (size > PIXEL_ROOM / 4) return;
        const c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
        c.getContext('2d').drawImage(src, 0, 0);
        pixels.set(png, c); pixelBytes += size;
        for (const [k, v] of pixels) { if (pixelBytes <= PIXEL_ROOM) break; pixels.delete(k); pixelBytes -= v.width * v.height * 4; }
      }
      // Hand over the pixels of a stored picture: at once if they're to hand.
      function withPixels(png, then) {
        const hit = pixels.get(png);
        if (hit) { then(hit); return; }
        const img = new Image();
        img.onload = () => { keepPixels(png, img); then(img); };
        img.onerror = () => then(null);
        img.src = png;
      }

      function layerPNG(l) {
        if (l._pngRev === l._rev && l._png != null) return l._png;
        // While a mask is being edited, l.canvas points at the mask — the real
        // pixels live on _realCanvas, so encode that. Otherwise prefer the paint-only
        // base when the layer carries editable text.
        let src = l._realCanvas || l.canvas;
        if (!l._realCanvas && l.texts && l.texts.length && l._paint) src = l._paint;
        l._png = src.toDataURL();
        l._pngRev = l._rev || 0;
        keepPixels(l._png, src);
        return l._png;
      }

      const maskPNG = (l) => { const png = l.mask.toDataURL(); keepPixels(png, l.mask); return png; };
      const copyOf = (v) => v ? JSON.parse(JSON.stringify(v)) : v;

      function snapshot() {
        return {
          W, H, activeId, guides: copyOf(guides),
          layers: layers.map(l => {
            if (l.kind === 'group') {
              return { id: l.id, name: l.name, visible: l.visible, opacity: l.opacity,
                       kind: 'group', collapsed: !!l.collapsed, locked: !!l.locked };
            }
            return {
              id: l.id, name: l.name, visible: l.visible, opacity: l.opacity,
              blend: l.blend, kind: l.kind, groupId: l.groupId || null, clip: !!l.clip, locked: !!l.locked, adj: copyOf(l.adj) || null,
              shapes: JSON.parse(JSON.stringify(l.shapes || [])),
              texts: JSON.parse(JSON.stringify(l.texts || [])),
              mask: l.mask ? maskPNG(l) : null,
              fx: l.fx ? JSON.parse(JSON.stringify(l.fx)) : null,
              data: layerPNG(l)
            };
          })
        };
      }
      function refreshDocks() {
        if (window.renderSwatchDock) window.renderSwatchDock();
      }
      let _hold = null;          // while set, steps are gathered into one (see onPixels)
      function pushHistory(label) {
        if (_hold) { _hold.label = label || _hold.label; return; }
        clearTimeout(objTimer); objTimer = null;
        try {
          // The tool that triggered this almost always drew on the active layer;
          // bumping it here is the catch-all that keeps the PNG cache honest without
          // instrumenting every draw call. Layer-structural ops (merge/clear/resize)
          // additionally call touch()/touchAll() at their own site.
          touch(active());
          if (histIndex < history.length - 1) history = history.slice(0, histIndex + 1);
          const snap = snapshot();
          snap.label = label || labelForTool();
          snap.at = Date.now();
          snap.thumb = historyThumb();
          history.push(snap);
          if (history.length > MAX_HIST) history.shift();
          histIndex = history.length - 1;
          if (window.renderHistoryPanel) window.renderHistoryPanel();
          saveSoon();
        } catch (e) { /* snapshots are best-effort */ }
        refreshDocks();
      }

      // A readable name for whatever just happened, derived from the active tool.
      function labelForTool() {
        const nice = {
          brush: 'Brush stroke', pencil: 'Pencil stroke', marker: 'Marker stroke',
          airbrush: 'Airbrush', calligraphy: 'Calligraphy', spray: 'Spray',
          eraser: 'Erased', smudge: 'Smudged', blurbrush: 'Blurred',
          dodge: 'Dodged', burn: 'Burned', clone: 'Cloned',
          fill: 'Filled', gradient: 'Gradient', text: 'Added text',
          rect: 'Rectangle', ellipse: 'Ellipse', line: 'Line', pen: 'Path',
          triangle: 'Triangle', hexagon: 'Hexagon', polygon: 'Polygon', star: 'Star', arrow: 'Arrow',
          vedit: 'Edited points', move: 'Moved layer', selmove: 'Moved selection'
        };
        return nice[tool] || 'Edit';
      }

      // Small preview of the whole artwork for the history list, with a glow marking
      // whatever changed in this step. The glow is worked out by diffing this frame
      // against the previous one at thumbnail scale — cheap, and exact about where
      // the change actually landed.
      let _lastThumbPixels = null;
      const THUMB_S = 80;   // rendered at 2x; displayed ~34px, so it stays crisp
      // Lay the artwork into a thumbnail-sized canvas. Shared by the thumbnail and
      // its diff baseline so the two can never drift out of alignment — if they did,
      // every step would diff as entirely changed.
      function paintThumbCanvas() {
        const S = THUMB_S;
        const c = document.createElement('canvas');
        c.width = S; c.height = S;
        const g = c.getContext('2d', { willReadFrequently: true });
        g.fillStyle = '#181514'; g.fillRect(0, 0, S, S);
        // Inset the artwork slightly: the canvas is usually square, so without this
        // a change touching a border has nowhere to put its outline and the glow
        // gets clipped against the thumbnail edge.
        const inset = Math.round(3 * (S / 40));
        const avail = S - inset * 2;
        const s = Math.min(avail / W, avail / H);
        const dw = W * s, dh = H * s;
        g.drawImage(flatten(), (S - dw) / 2, (S - dh) / 2, dw, dh);
        return { c, g, S };
      }

      function historyThumb() {
        try {
          const { c, g, S } = paintThumbCanvas();

          const now = g.getImageData(0, 0, S, S);
          const prev = _lastThumbPixels;
          _lastThumbPixels = new Uint8ClampedArray(now.data);

          if (prev) {
            // Mark cells that differ from the previous step. A generous threshold
            // keeps faint airbrush work visible without lighting up on noise.
            const mask = new Uint8Array(S * S);
            let any = false;
            for (let p = 0; p < S * S; p++) {
              const i = p * 4;
              const d = Math.abs(now.data[i] - prev[i]) + Math.abs(now.data[i+1] - prev[i+1]) +
                        Math.abs(now.data[i+2] - prev[i+2]) + Math.abs(now.data[i+3] - prev[i+3]);
              if (d > 24) { mask[p] = 1; any = true; }
            }
            if (any) drawChangeGlow(g, mask, S);
          }
          return c.toDataURL('image/png');
        } catch (e) { return null; }
      }

      // Ring the area that changed. Earlier versions traced the changed pixels
      // themselves, but at 40px a brush stroke is only a couple of pixels thick, so
      // every pixel counts as an edge and the "outline" became a solid bar covering
      // the very thing it was pointing at. Boxing the region instead keeps the
      // artwork visible underneath.
      // Trace the shape of what actually changed, rather than boxing it. The mask
      // already knows precisely which pixels moved, so a stroke lights up as a
      // stroke and a rectangle as a rectangle.
      //
      // Compositing notes, both learned the hard way:
      //  - 'lighter' (additive) is invisible on white artwork — 255 can't brighten.
      //  - Drawing the glow ON the change buries it. So the halo is drawn as a
      //    blurred, expanded copy of the mask with the change itself punched back
      //    out of it, leaving a soft ring hugging the actual shape.
      function drawChangeGlow(g, mask, S) {
        const k = S / 40;   // geometry below is tuned against a 40px thumbnail

        // Grow the changed region a little, then trace the boundary of THAT. Tracing
        // the raw mask gives a broken, dotted line, because a thin brush stroke is
        // nearly all edge — every pixel qualifies. Dilating first merges the change
        // into one solid region so its outline comes out as a single clean contour
        // that sits just outside the artwork rather than on top of it.
        const R = Math.max(1, Math.round(1.6 * k));
        const grown = new Uint8Array(S * S);
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            if (!mask[y * S + x]) continue;
            for (let dy = -R; dy <= R; dy++) {
              for (let dx = -R; dx <= R; dx++) {
                if (dx * dx + dy * dy > R * R) continue;   // round, not square
                const nx = x + dx, ny = y + dy;
                if (nx >= 0 && ny >= 0 && nx < S && ny < S) grown[ny * S + nx] = 1;
              }
            }
          }
        }

        // boundary of the grown region
        const edge = [];
        for (let y = 0; y < S; y++) {
          for (let x = 0; x < S; x++) {
            const p = y * S + x;
            if (!grown[p]) continue;
            const l = x > 0 && grown[p - 1], r = x < S - 1 && grown[p + 1];
            const u = y > 0 && grown[p - S], d = y < S - 1 && grown[p + S];
            if (!l || !r || !u || !d) edge.push(p);
          }
        }
        if (!edge.length) return;

        const stamp = (colour, thick, alpha) => {
          const cv = document.createElement('canvas'); cv.width = S; cv.height = S;
          const cx = cv.getContext('2d');
          const im = cx.createImageData(S, S);
          const put = (x, y) => {
            if (x < 0 || y < 0 || x >= S || y >= S) return;
            const i = (y * S + x) * 4;
            im.data[i] = colour[0]; im.data[i + 1] = colour[1];
            im.data[i + 2] = colour[2]; im.data[i + 3] = 255;
          };
          for (const p of edge) {
            const x = p % S, y = (p / S) | 0;
            put(x, y);
            if (thick) { put(x - 1, y); put(x + 1, y); put(x, y - 1); put(x, y + 1); }
          }
          cx.putImageData(im, 0, 0);
          g.save(); g.globalAlpha = alpha; g.drawImage(cv, 0, 0); g.restore();
        };

        // Dark backing first, then a bright core on top. Two tones mean the line
        // stays visible whether the artwork behind it is light or dark — a single
        // colour disappears against artwork of the same shade.
        stamp([8, 10, 14], true, 0.5);
        stamp([255, 190, 80], false, 1);
      }
      // Recompute the change-glow baseline from whatever is currently on the canvas.
      // Called after undo/redo/jump so the next edit's glow marks the edit, not the
      // difference the jump itself made.
      function resetThumbBaseline() {
        try {
          const { g, S } = paintThumbCanvas();
          _lastThumbPixels = new Uint8ClampedArray(g.getImageData(0, 0, S, S).data);
        } catch (e) { _lastThumbPixels = null; }
      }

      let restoreGen = 0;
      // onReady fires once every layer's image has actually decoded. Layer data is
      // restored through Image.onload, so anything that needs the real pixels — such
      // as taking the opening history snapshot — must wait for this rather than for
      // restore() merely returning.
      function restore(snap, onReady) {
        const gen = ++restoreGen;   // stale async loads from an earlier restore are dropped
        W = snap.W; H = snap.H;
        guides = copyOf(snap.guides) || { v: [], h: [] };
        view.width = W; view.height = H; sizeWrap();
        // One extra, so nothing is drawn until every layer below is in place.
        let pending = snap.layers.length + 1;
        const done = () => { if (gen === restoreGen && --pending === 0) { composite(); renderLayerList(); syncProps(); resetThumbBaseline(); if (onReady) onReady(); } };
        layers = snap.layers.map(s => {
          if (s.kind === 'group') {
            // Group folder entry — no pixels to load, so count it done immediately.
            const g = makeGroup(s.name);
            g.id = s.id; g.visible = s.visible; g.opacity = s.opacity; g.collapsed = !!s.collapsed; g.locked = !!s.locked;
            done();
            return g;
          }
          const l = makeLayer(s.name, s.kind);
          l.id = s.id; l.visible = s.visible; l.opacity = s.opacity;
          l.blend = s.blend;
          // Copies: editing the layer must not reach back into the saved step.
          l.shapes = copyOf(s.shapes) || []; l.texts = copyOf(s.texts) || [];
          l.groupId = s.groupId || null; l.clip = !!s.clip; l.locked = !!s.locked; l.adj = copyOf(s.adj) || null;
          l.fx = s.fx ? Object.assign(defaultFX(), copyOf(s.fx)) : null;
          withPixels(s.data, (img) => {
            if (img && gen === restoreGen) {
              l.ctx.drawImage(img, 0, 0);
              // these pixels are the paint-only base; keep a copy and lay any
              // editable text objects on top
              if (l.texts && l.texts.length) {
                l._paint = document.createElement('canvas'); l._paint.width = W; l._paint.height = H;
                l._paint.getContext('2d').drawImage(img, 0, 0);
                renderTextLayer(l);
              }
            }
            done();
          });
          l._rev = 0; l._pngRev = 0; l._png = s.data;
          if (s.mask) {
            const mm = document.createElement('canvas'); mm.width = W; mm.height = H;
            const mmx = mm.getContext('2d', { willReadFrequently: true });
            pending++;
            withPixels(s.mask, (img) => { if (img && gen === restoreGen) { mmx.drawImage(img, 0, 0); l._maskRev = (l._maskRev || 0) + 1; } done(); });
            l.mask = mm; l.maskCtx = mmx; l._maskRev = (l._maskRev||0)+1; l._maskAlphaRev = -1;
          }
          return l;
        });
        activeId = snap.activeId;
        done();
      }
      // Undo/redo/jump must discard any in-flight state first. A floating selection
      // or live text holds pixels that aren't in the layer yet; restoring underneath
      // them would leave them stranded on top of the older artwork — the "undo keeps
      // the item" bug.
      function dropTransient() {
        if (floatSel) { floatSel = null; }        // discard, don't stamp
        if (liveText) { liveText = null; textDrag = null; }
        // Exit mask-editing / transform so their canvas swaps don't survive across a
        // history restore (which rebuilds the layers underneath them).
        exitMaskEdit();
        if (xform) { xform = null; }
        sel = null; selBounds = null; selMoveState = null;
        osel = []; vSel = null; penPts = []; penHover = null; previewShape = null; polyPts = null; crop = null;
        if (tool === 'transform' || tool === 'crop') setTool('move');
      }
      function goToStep(i, msg) {
        if (drawing) return;                 // finish the stroke first
        dropTransient();
        histIndex = i;
        restore(history[i]); saveSoon();
        banner(msg); refreshDocks();
        if (window.renderHistoryPanel) window.renderHistoryPanel();
      }
      // A nudge or a slider is recorded a moment later. Record it now, so undo
      // steps back over it rather than past it.
      function flushPending() {
        if (!objTimer && !nudgeTimer) return;
        clearTimeout(nudgeTimer); nudgeTimer = null;
        pushHistory('Moved or changed'); renderLayerList();
      }
      function undo() {
        flushPending();
        if (histIndex <= 0) return banner('Nothing to undo.');
        goToStep(histIndex - 1, 'Undone: ' + (history[histIndex].label || 'last change'));
      }
      function redo() {
        flushPending();
        if (histIndex >= history.length - 1) return banner('Nothing to redo.');
        goToStep(histIndex + 1, 'Redone: ' + (history[histIndex + 1].label || 'last change'));
      }

      // Jump to any step. Later steps stay reachable until a new edit replaces them.
      function jumpToStep(i) {
        if (i < 0 || i >= history.length || i === histIndex) return;
        goToStep(i, history[i].label || 'Jumped');
      }

      // ── Persistence ─────────────────────────────────────────────────────────
      const SAVE_KEY = 'modelsmith_paint_v1';
      let saveTimer = null;
      let _saveWarned = false;
      function saveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(save, 1200); }
      function save() {
        let json;
        try { json = JSON.stringify(snapshot()); } catch (e) { return; }
        // IndexedDB has room for full-resolution layers, imported PSDs and custom
        // brushes, all of which used to compete for the same ~5MB as everything
        // else and could push the autosave over the edge without warning.
        if (window.Store && Store.available) {
          Store.set(SAVE_KEY, json)
            .then(() => { _saveWarned = false; localStorage.removeItem(SAVE_KEY); })
            .catch(() => {
              try { localStorage.setItem(SAVE_KEY, json); _saveWarned = false; }
              catch (e2) {
                if (!_saveWarned) {
                  _saveWarned = true;
                  banner('⚠️ Artwork too large to auto-save — export it from the Files tab to keep it safe.');
                }
              }
            });
          return;
        }
        try {
          localStorage.setItem(SAVE_KEY, json);
          _saveWarned = false;
        }
        catch (e) {
          if (!_saveWarned) {
            _saveWarned = true;
            banner('⚠️ Artwork too large to auto-save — export it from the Files tab to keep it safe.');
          }
        }
      }
      function load(onReady) {
        // Try IndexedDB first, then fall back to any legacy localStorage copy.
        if (window.Store && Store.available) {
          Store.get(SAVE_KEY).then(raw => {
            if (!raw) raw = localStorage.getItem(SAVE_KEY);
            if (!raw) { if (onReady) onReady(); return; }
            try { restore(JSON.parse(raw), onReady); } catch (e) { if (onReady) onReady(); }
          }).catch(() => {
            try {
              const raw = localStorage.getItem(SAVE_KEY);
              if (raw) restore(JSON.parse(raw), onReady); else if (onReady) onReady();
            } catch (e) { if (onReady) onReady(); }
          });
          return true;
        }
        try {
          const raw = localStorage.getItem(SAVE_KEY);
          if (!raw) return false;
          restore(JSON.parse(raw), onReady);
          return true;
        } catch (e) { return false; }
      }

      // ── Canvas sizing / zoom ────────────────────────────────────────────────
      function sizeWrap() {
        if (!wrap) return;
        clampPan();
        const o = viewOrigin();
        wrap.style.left = o.x + 'px'; wrap.style.top = o.y + 'px';
        wrap.style.width = (W * zoom) + 'px';
        wrap.style.height = (H * zoom) + 'px';
        view.style.width = (W * zoom) + 'px';
        view.style.height = (H * zoom) + 'px';
        view.style.imageRendering = zoom >= 3 ? 'pixelated' : '';     // see real pixels when close in
        drawRulers(); drawOverlay();
        const ds = $('ps-status-size'); if (ds) ds.textContent = W + ' × ' + H + ' px';
        const zv = $('ps-zoom-val'); if (zv) zv.textContent = Math.round(zoom * 100) + '%';
      }
      function fitZoom() {
        const vp = $('paint-viewport'); if (!vp) return;
        // Leave room for the floating tool rail (top) and brush bar (bottom) so
        // "Fit" shows the whole canvas instead of tucking its edges under them.
        const wide = wideScreen(), padX = wide ? 2 * RULER + 30 : 30, padY = wide ? 2 * RULER + 30 : vp.clientHeight > 520 ? 190 : 96;
        panX = wide ? RULER / 2 : 0; panY = wide ? RULER / 2 : -14;
        zoom = Math.min((vp.clientWidth - padX) / W, (vp.clientHeight - padY) / H, 1);
        zoom = Math.max(0.05, zoom);
        sizeWrap();
      }

      // ── Pointer → canvas coords ─────────────────────────────────────────────
      function pos(e) {
        const r = view.getBoundingClientRect();
        return { x: (e.clientX - r.left) / zoom, y: (e.clientY - r.top) / zoom, p: e.pressure > 0 ? e.pressure : 0.5 };
      }

      // ── Brush ───────────────────────────────────────────────────────────────
      // Deterministic pseudo-random from a seed. Bristle/chalk/spatter need scatter
      // that stays PUT — a Math.random() stamp would shimmer differently on every
      // repaint, and a stroke re-rendered from history wouldn't match what you drew.
      function tipRnd(seed) {
        let s = seed >>> 0;
        return () => {
          s = (s * 1664525 + 1013904223) >>> 0;
          return s / 4294967296;
        };
      }

      // The angle for tips that have a direction (flat, oval, diamond).
      function tipAngle() {
        const e = $('pb-angle');
        return ((parseInt(e ? e.value : 45) || 0) * Math.PI) / 180;
      }

      // Paint one stamp of the current tip. Every tip honours size, colour,
      // hardness and alpha so they stay interchangeable across the brush family.
      function brushStamp(ctx, x, y, size, color, hardness, shape, alpha, seed) {
        const r = Math.max(0.5, size / 2);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = color;

        // A soft round dab — the building block most tips are made from.
        const dab = (cx, cy, rad, a) => {
          if (rad <= 0) return;
          ctx.globalAlpha = a;
          if (hardness >= 0.99) {
            ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
          } else {
            const g = ctx.createRadialGradient(cx, cy, rad * hardness, cx, cy, rad);
            g.addColorStop(0, color);
            g.addColorStop(1, hexA(color, 0));
            ctx.fillStyle = g;
            ctx.beginPath(); ctx.arc(cx, cy, rad, 0, Math.PI * 2); ctx.fill();
            ctx.fillStyle = color;
          }
        };

        switch (shape) {
          case 'square':
            ctx.fillRect(x - r, y - r, size, size);
            break;

          case 'diamond':
            ctx.translate(x, y); ctx.rotate(tipAngle());
            ctx.beginPath();
            ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
            ctx.closePath(); ctx.fill();
            break;

          case 'flat': {
            // A chisel nib: wide across, thin along. Rotating the context keeps the
            // nib's angle fixed regardless of stroke direction, which is what makes
            // the line swell and thin like real calligraphy.
            ctx.translate(x, y); ctx.rotate(tipAngle());
            const thin = Math.max(0.6, r * 0.28);
            ctx.fillRect(-r, -thin, size, thin * 2);
            break;
          }

          case 'oval': {
            ctx.translate(x, y); ctx.rotate(tipAngle());
            const ry = Math.max(0.5, r * 0.42);
            if (hardness >= 0.99) {
              ctx.beginPath(); ctx.ellipse(0, 0, r, ry, 0, 0, Math.PI * 2); ctx.fill();
            } else {
              // scale a radial gradient into an ellipse so softness follows the shape
              ctx.save();
              ctx.scale(1, ry / r);
              const g = ctx.createRadialGradient(0, 0, r * hardness, 0, 0, r);
              g.addColorStop(0, color); g.addColorStop(1, hexA(color, 0));
              ctx.fillStyle = g;
              ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
              ctx.restore();
            }
            break;
          }

          case 'bristle': {
            // Individual hairs, fixed relative to the tip so the stroke reads as one
            // brush dragged along rather than a cloud of dots.
            const n = Math.max(6, Math.min(28, Math.round(size * 0.9)));
            const rnd = tipRnd(1337);
            ctx.translate(x, y); ctx.rotate(tipAngle());
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.sqrt(rnd()) * r;
              const hr = Math.max(0.4, r * (0.06 + rnd() * 0.1));
              dab(Math.cos(a) * d, Math.sin(a) * d * 0.55, hr, alpha * (0.35 + rnd() * 0.5));
            }
            break;
          }

          case 'chalk': {
            // Grain: a soft core with holes punched through it, so it reads as
            // pigment catching on paper tooth.
            dab(x, y, r, alpha * 0.55);
            const n = Math.max(8, Math.min(40, Math.round(size * 1.4)));
            const rnd = tipRnd(90210);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.sqrt(rnd()) * r;
              dab(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.4, r * 0.16 * rnd()), alpha * rnd() * 0.9);
            }
            break;
          }

          case 'spatter': {
            // Scattered specks well beyond the nominal radius — an ink flick.
            const n = Math.max(4, Math.min(24, Math.round(size * 0.5)));
            const rnd = tipRnd(4242);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.pow(rnd(), 0.6) * r * 1.5;
              dab(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.4, r * 0.22 * rnd()), alpha * (0.4 + rnd() * 0.6));
            }
            break;
          }

          case 'grass': {
            // Blades fanning upward from the stamp point — drag along the ground and
            // it grows a strip of grass. Blades tilt around the tip angle.
            const n = Math.max(4, Math.min(16, Math.round(size * 0.6)));
            const rnd = tipRnd(2024);
            ctx.translate(x, y); ctx.rotate(tipAngle());
            for (let i = 0; i < n; i++) {
              const spread = (rnd() - 0.5) * r * 1.6;      // horizontal position along the base
              const lean = (rnd() - 0.5) * 0.5;            // slight sideways lean
              const h = r * (1.1 + rnd() * 1.3);           // blade height
              const w = Math.max(0.6, r * (0.10 + rnd() * 0.10));
              ctx.save();
              ctx.translate(spread, 0);
              ctx.rotate(lean);
              ctx.beginPath();
              ctx.moveTo(-w, 0);
              ctx.quadraticCurveTo(w * 0.4, -h * 0.6, w * 0.3, -h);   // curved blade
              ctx.quadraticCurveTo(w * 0.2, -h * 0.6, w, 0);
              ctx.closePath();
              ctx.globalAlpha = alpha * (0.55 + rnd() * 0.45);
              ctx.fill();
              ctx.restore();
            }
            break;
          }

          case 'leaves': {
            // Small leaf/petal shapes scattered around the tip — good for foliage,
            // confetti, or a hedge texture when dragged.
            const n = Math.max(3, Math.min(12, Math.round(size * 0.4)));
            const rnd = tipRnd(7777);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.sqrt(rnd()) * r;
              const lr = Math.max(1, r * (0.25 + rnd() * 0.28));
              ctx.save();
              ctx.translate(x + Math.cos(a) * d, y + Math.sin(a) * d);
              ctx.rotate(rnd() * Math.PI * 2);
              ctx.globalAlpha = alpha * (0.5 + rnd() * 0.5);
              ctx.beginPath();
              ctx.moveTo(0, -lr);
              ctx.quadraticCurveTo(lr * 0.7, 0, 0, lr);      // pointed-oval leaf
              ctx.quadraticCurveTo(-lr * 0.7, 0, 0, -lr);
              ctx.closePath();
              ctx.fill();
              ctx.restore();
            }
            break;
          }

          case 'fur': {
            // Soft fluffy clumps — overlapping faint dabs, like fur, wool or clouds.
            const n = Math.max(6, Math.min(30, Math.round(size * 1.1)));
            const rnd = tipRnd(5150);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.pow(rnd(), 0.7) * r;
              dab(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.6, r * (0.28 + rnd() * 0.3)), alpha * (0.12 + rnd() * 0.25));
            }
            break;
          }

          case 'sparkle': {
            // Four-point stars of varying size — sparkles, stars, glints.
            const n = Math.max(2, Math.min(8, Math.round(size * 0.25)));
            const rnd = tipRnd(31337);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.sqrt(rnd()) * r;
              const sr = Math.max(1.2, r * (0.2 + rnd() * 0.4));
              const thin = Math.max(0.4, sr * 0.16);
              ctx.save();
              ctx.translate(x + Math.cos(a) * d, y + Math.sin(a) * d);
              ctx.rotate(rnd() * Math.PI);
              ctx.globalAlpha = alpha * (0.6 + rnd() * 0.4);
              ctx.beginPath();
              // vertical spike
              ctx.moveTo(0, -sr); ctx.lineTo(thin, 0); ctx.lineTo(0, sr); ctx.lineTo(-thin, 0); ctx.closePath();
              ctx.fill();
              ctx.beginPath();
              // horizontal spike
              ctx.moveTo(-sr, 0); ctx.lineTo(0, -thin); ctx.lineTo(sr, 0); ctx.lineTo(0, thin); ctx.closePath();
              ctx.fill();
              ctx.restore();
            }
            break;
          }

          case 'dots': {
            // Evenly-ish scattered round dots — stippling, halftone, texture fills.
            const n = Math.max(3, Math.min(18, Math.round(size * 0.5)));
            const rnd = tipRnd(1212);
            for (let i = 0; i < n; i++) {
              const a = rnd() * Math.PI * 2;
              const d = Math.sqrt(rnd()) * r;
              dab(x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.5, r * (0.10 + rnd() * 0.14)), alpha * (0.6 + rnd() * 0.4));
            }
            break;
          }

          default:
            if (shape && shape.startsWith('custom:')) {
              // Custom imported brush: stamp the tinted image. The image's own alpha
              // is the brush shape; we colourize it to the current paint colour.
              const cb = customBrushes[shape];
              if (cb && cb.tinted) {
                ctx.save();
                ctx.globalAlpha = alpha;
                if (ANGLED_TIPS.test(shape) || cb.angled) { ctx.translate(x, y); ctx.rotate(tipAngle()); ctx.drawImage(cb.tintedFor(color), -r, -r, size, size); }
                else ctx.drawImage(cb.tintedFor(color), x - r, y - r, size, size);
                ctx.restore();
              } else {
                dab(x, y, r, alpha);
              }
            } else {
              dab(x, y, r, alpha);   // round
            }
        }
        ctx.restore();
      }

      function hexA(hex, a) {
        const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        if (!m) return `rgba(0,0,0,${a})`;
        return `rgba(${parseInt(m[1],16)},${parseInt(m[2],16)},${parseInt(m[3],16)},${a})`;
      }

      // ── Flood fill ──────────────────────────────────────────────────────────
      function floodFill(l, sx, sy, hex) {
        sx = Math.floor(sx); sy = Math.floor(sy);
        if (sx < 0 || sy < 0 || sx >= W || sy >= H) return;
        const img = l.ctx.getImageData(0, 0, W, H);
        const d = img.data;
        const idx = (x, y) => (y * W + x) * 4;
        const s = idx(sx, sy);
        const tr = d[s], tg = d[s+1], tb = d[s+2], ta = d[s+3];
        const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        const fr = parseInt(m[1],16), fg = parseInt(m[2],16), fb = parseInt(m[3],16);
        if (tr===fr && tg===fg && tb===fb && ta===255) return;
        const tol = 32;
        const near = (i) => Math.abs(d[i]-tr)<=tol && Math.abs(d[i+1]-tg)<=tol && Math.abs(d[i+2]-tb)<=tol && Math.abs(d[i+3]-ta)<=tol;
        const stack = [[sx, sy]];
        const seen = new Uint8Array(W * H);
        while (stack.length) {
          const [x, y] = stack.pop();
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const p = y * W + x;
          if (seen[p]) continue;
          const i = p * 4;
          if (!near(i)) continue;
          seen[p] = 1;
          d[i] = fr; d[i+1] = fg; d[i+2] = fb; d[i+3] = 255;
          stack.push([x+1,y],[x-1,y],[x,y+1],[x,y-1]);
        }
        l.ctx.putImageData(img, 0, 0);
      }

      // ── Drawing state ───────────────────────────────────────────────────────
      let drawing = false, last = null, dist = 0;
      let shapeStart = null, previewShape = null;
      let vSnapEnabled = false;   // vector angle-snap: lock lines/boxes to 0/45/90°
      let aspectLock = false;     // toggle button; when on (or Shift held) shapes keep
                                  // a locked aspect — squares, circles, 45° lines
      // Shapes drawn by dragging a box (or a line, for arrow)
      const DRAG_SHAPES = /^(line|rect|ellipse|triangle|hexagon|polygon|star|arrow)$/;

      // With angle-snap on, constrain a drag endpoint relative to its start so lines
      // and boxes lock to horizontal, vertical, or 45° diagonals — the same "hold to
      // straighten" behaviour most editors give you, but as a toggle rather than a
      // held key so it works on a touchscreen. Lines snap to 8 directions; boxes and
      // other shapes snap to a square (equal width/height) when near the diagonal,
      // which is what keeps circles round and squares square.
      // `lock` (Shift held or the aspect-lock toggle) forces the constraint on even
      // when angle-snap is off: lines snap to 45° steps, boxes/ellipses become
      // perfect squares/circles.
      function snapAngle(start, end, kind, lock) {
        const forced = lock || aspectLock;
        if (!vSnapEnabled && !forced) return end;
        const dx = end.x - start.x, dy = end.y - start.y;
        if (dx === 0 && dy === 0) return end;
        if (kind === 'line' || kind === 'arrow') {
          const ang = Math.atan2(dy, dx);
          // Increment is user-selectable: 45° gives the 8 cardinals/diagonals,
          // 30° adds the isometric angles, 15° is fine enough for gentle slopes.
          // A hard lock always uses 45° so a held Shift gives clean diagonals.
          const deg = forced ? 45 : (parseInt($('ps-vsnap-step') ? $('ps-vsnap-step').value : 45) || 45);
          const step = (deg * Math.PI) / 180;
          const snapped = Math.round(ang / step) * step;
          const len = Math.hypot(dx, dy);
          return { x: start.x + Math.cos(snapped) * len, y: start.y + Math.sin(snapped) * len,
                   p: end.p };
        }
        // box-like shapes. With a hard lock, always force a perfect square/circle.
        // Otherwise (angle-snap only) force it just when the drag is already near-square.
        const ax = Math.abs(dx), ay = Math.abs(dy);
        const ratio = Math.min(ax, ay) / (Math.max(ax, ay) || 1);
        if (forced || ratio > 0.8) {
          const s = Math.max(ax, ay);
          return { x: start.x + Math.sign(dx || 1) * s, y: start.y + Math.sign(dy || 1) * s,
                   p: end.p };
        }
        return end;
      }

      let moveStart = null, moveSnapshot = null;
      let cloneSrc = null, cloneOffset = null;   // clone stamp source point + offset
      let cloneArmed = false;                    // next tap sets the source (touch-friendly)
      let gradStart = null;
      let vSel = null;      // the shape and point being edited (see 09c-pen.js)
      let vHover = null;

      // Each tool remembers its own size. A 40px brush and a 2px pencil are both
      // reasonable defaults, and sharing one slider between them means constantly
      // resetting it. Sizes are grouped by what the tool is for, so all the brushes
      // share a size but the eraser and the shape tools keep their own.
      const SIZE_GROUP = {
        brush:'paint', pencil:'pencil', marker:'paint', airbrush:'paint',
        calligraphy:'paint', spray:'paint',
        eraser:'eraser',
        smudge:'retouch', blurbrush:'retouch', dodge:'retouch', burn:'retouch', clone:'retouch',
        rect:'shape', ellipse:'shape', line:'shape', pen:'shape', objsel:'shape', vedit:'shape',
        polygon:'shape', star:'shape', arrow:'shape', triangle:'shape', hexagon:'shape'
      };
      const sizeFor = (t) => SIZE_GROUP[t] || 'paint';
      const toolSizes = { paint: 12, pencil: 3, eraser: 30, retouch: 24, shape: 4 };
      function toolSize() { return toolSizes[sizeFor(tool)] || 12; }
      // Push the active tool's stored size into the slider (and vice versa).
      function syncSizeUI() {
        const s = $('ps-size'); if (!s) return;
        s.value = toolSize();
        const v = $('ps-size-val'); if (v) v.textContent = s.value;
        const n = $('ps-size-label'); if (n) n.textContent = sizeFor(tool) === 'shape' ? 'Width' : 'Size';
      }
      function toolAlpha() { return ((parseInt($('ps-flow').value) || 100) / 100) * fg.a; }
      function toolColor() { return toHex(fg); }
      function hardness() { const e = $('ps-hard'); return (parseInt(e ? e.value : 80) || 80) / 100; }
      function spacing() { return Math.max(1, (parseInt($('pb-space').value) || 12) / 100 * toolSize()); }
      // Only the directional tips have a meaningful angle; hide the slider otherwise
      // so the panel doesn't offer a control that does nothing.
      const ANGLED_TIPS = /^(flat|oval|diamond|bristle|grass)$/;
      function syncTipUI() {
        const row = $('pb-angle-row');
        if (row) row.style.display = ANGLED_TIPS.test(brushShape()) ? '' : 'none';
        drawTipPreviews();
      }

      // Paint a miniature of each tip onto its own button, using that tip's real
      // stamp code — so the swatch can't drift out of step with what it draws.
      function drawTipPreviews() {
        document.querySelectorAll('#pb-shape .tip-btn').forEach(btn => {
          const shape = btn.dataset.shape;
          let cv = btn.querySelector('canvas');
          if (!cv) { cv = document.createElement('canvas'); btn.insertBefore(cv, btn.firstChild); }
          const S = 44;
          cv.width = S; cv.height = S;
          const c = cv.getContext('2d');
          c.clearRect(0, 0, S, S);
          try {
            // a short diagonal drag, so directional tips show their character
            const n = 7;
            for (let i = 0; i < n; i++) {
              const t = i / (n - 1);
              brushStamp(c, 10 + t * 24, 30 - t * 16, 13, '#e8e4dd', 0.65, shape, 0.5);
            }
          } catch (e) { /* preview is cosmetic */ }
        });
      }

      // Called for every brush stamp, so remember the active tip button: selecting a tip
      // clears 'active' everywhere first, so a cached button that is still connected and
      // still active is by definition the one — the DOM query only reruns after a change.
      let _shapeBtn = null;
      function brushShape() {
        if (!_shapeBtn || !_shapeBtn.isConnected || !_shapeBtn.classList.contains('active')) {
          _shapeBtn = document.querySelector('#pb-shape .tip-btn.active, #pb-custom-tips .tip-btn.active');
        }
        return _shapeBtn ? _shapeBtn.dataset.shape : 'round';
      }

      // ── Custom imported brushes ─────────────────────────────────────────────
      // A custom brush is an image whose alpha defines the stamp shape. We keep a
      // white "mask" version and tint it to the current colour on demand (cached per
      // colour). Definitions persist in localStorage as data URLs.
      const customBrushes = {};   // key 'custom:<id>' -> { img, tinted, tintedFor, angled }
      const CUSTOM_BRUSH_KEY = 'modelsmith_brushes_v1';

      function makeCustomBrush(key, dataURL) {
        const img = new Image();
        const rec = { img, tinted: null, _cacheColor: null, _cacheCanvas: null, angled: false, dataURL };
        rec.tintedFor = (color) => {
          if (rec._cacheColor === color && rec._cacheCanvas) return rec._cacheCanvas;
          const s = 128;
          const cv = document.createElement('canvas'); cv.width = s; cv.height = s;
          const c = cv.getContext('2d');
          // draw the brush image, then use it as an alpha mask over a solid colour
          c.clearRect(0, 0, s, s);
          c.drawImage(img, 0, 0, s, s);
          c.globalCompositeOperation = 'source-in';
          c.fillStyle = color; c.fillRect(0, 0, s, s);
          c.globalCompositeOperation = 'source-over';
          rec._cacheColor = color; rec._cacheCanvas = cv;
          return cv;
        };
        img.onload = () => { rec.tinted = true; renderCustomTips(); drawTipPreviews(); };
        img.src = dataURL;
        customBrushes[key] = rec;
        return rec;
      }

      function loadCustomBrushes() {
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem(CUSTOM_BRUSH_KEY) || '{}'); } catch (e) {}
        Object.keys(saved).forEach(key => makeCustomBrush(key, saved[key]));
        renderCustomTips();
      }
      function persistCustomBrushes() {
        const out = {};
        Object.keys(customBrushes).forEach(k => { out[k] = customBrushes[k].dataURL; });
        try { localStorage.setItem(CUSTOM_BRUSH_KEY, JSON.stringify(out)); }
        catch (e) { banner('⚠️ Not enough room to save the brush on this device.'); }
      }

      function renderCustomTips() {
        const wrap = $('pb-custom-tips'); if (!wrap) return;
        wrap.innerHTML = '';
        Object.keys(customBrushes).forEach(key => {
          const btn = document.createElement('button');
          btn.className = 'tip-btn'; btn.dataset.shape = key;
          btn.title = 'Custom brush — tap to use, long-press / right-click to remove';
          const cv = document.createElement('canvas'); cv.width = 44; cv.height = 44;
          const c = cv.getContext('2d');
          try {
            const n = 7;
            for (let i = 0; i < n; i++) { const t = i/(n-1); brushStamp(c, 10+t*24, 30-t*16, 15, '#e8e4dd', 1, key, 0.6); }
          } catch (e) {}
          btn.appendChild(cv);
          const nm = document.createElement('span'); nm.className = 'tip-name'; nm.textContent = 'Custom';
          btn.appendChild(nm);
          btn.onclick = () => {
            document.querySelectorAll('#pb-shape .tip-btn, #pb-custom-tips .tip-btn').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            syncTipUI();
          };
          // remove via right-click / long-press
          const remove = async () => {
            if (!await msAsk({ title: 'Remove this brush?', text: 'Artwork made with it stays as it is.', yes: 'Remove', danger: true })) return;
            delete customBrushes[key]; persistCustomBrushes(); renderCustomTips();
          };
          btn.oncontextmenu = (e) => { e.preventDefault(); clearTimeout(lp); remove(); };
          let lp = null;
          btn.onpointerdown = (e) => { if (e.button === 0) lp = setTimeout(remove, 650); };
          btn.onpointerup = btn.onpointerleave = () => { if (lp) clearTimeout(lp); };
          wrap.appendChild(btn);
        });
      }

      function importBrushImages(files) {
        let count = 0;
        Array.from(files).forEach(file => {
          if (!file.type.startsWith('image/')) return;
          const reader = new FileReader();
          reader.onload = () => {
            const key = 'custom:' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
            makeCustomBrush(key, reader.result);
            persistCustomBrushes();
            count++;
            banner('Custom brush added — find it under the tips.');
          };
          reader.readAsDataURL(file);
        });
      }

      function onDown(e) {
        _sc = null; _scTicks = 0;   // a new gesture starts from a fresh layer cache
        let l = active();
        // If a group folder is selected, painting has no target — hop to the group's
        // topmost real layer (or warn if it's empty) so a stroke still lands somewhere.
        // The Move tool moves the whole group instead.
        if (tool === 'move' && l && l.kind === 'group') { $('paint-viewport').setPointerCapture(e.pointerId); moveDown(e, pos(e), l); return; }
        if (l && l.kind === 'group') {
          const child = [...layers].reverse().find(x => x.kind !== 'group' && x.groupId === l.id);
          if (child) { activeId = child.id; l = child; renderLayerList(); syncLayerControls(); }
          else { banner('This group is empty — add or move a layer into it first.'); return; }
        }
        if (!l) return;
        // On touch/pen, stop the browser running its own gesture (scroll, long-press
        // selection, iOS magnifier) in parallel with our drag — that parallel handling
        // is what made shapes "dodge" the finger. Mouse is unaffected.
        if (e.pointerType !== 'mouse' && e.cancelable) e.preventDefault();
        $('paint-viewport').setPointerCapture(e.pointerId);
        const p = pos(e);
        if (tool === 'crop') { cropDown(e, p); return; }
        if (tool === 'objsel') { objDown(e, p); return; }
        if (tool === 'polylasso') { polyDown(e, p); return; }
        if (tool === 'pen') { penDown(e, p); return; }
        if (tool === 'transform') { transformDown(e, p); return; }

        // --- selection tools ---
        if (tool === 'selrect' || tool === 'seloval' || tool === 'lasso') {
          selDrag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y, pts: [{ x: p.x, y: p.y }], op: selOp(e), held: e.shiftKey && !!sel };
          drawing = true; return;
        }
        if (tool === 'magic') {
          lastMagic = { x: p.x, y: p.y, op: selOp(e), was: sel };
          magicSelect(p.x, p.y, lastMagic.op);
          composite();
          banner(sel ? 'Selected matching area — paint is now limited to it.' : 'Nothing matched there.');
          return;
        }
        if (tool === 'selmove' || (tool === 'move' && sel && l.kind === 'raster')) {
          if (!sel) return banner('Make a selection first.');
          if (blockedLayer(l)) return;
          // Lift the selected pixels into a "floating" buffer the first time we
          // start moving. After that the float and its mask travel together, so
          // repeated drags keep moving the same pixels instead of re-cutting the
          // layer at the original spot (which used to slice anything half-outside).
          if (!floatSel) liftSelection(l);
          selMoveState = { start: p, ox: floatSel.x, oy: floatSel.y };
          drawing = true; return;
        }

        if (tool === 'text') {
          // Clicking existing live text grabs it to drag; clicking away settles it.
          if (liveText) {
            if (hitLiveText(p)) { textDrag = { dx: p.x - liveText.x, dy: p.y - liveText.y }; drawing = true; return; }
            commitText();
          }
          // Clicking an already-committed text object re-opens it for editing rather
          // than stacking a new one on top — this is what makes text re-typeable.
          // Any layer's text can be clicked, whichever layer is active.
          const own = [l, ...layers.slice().reverse()].find(x => x.texts && !x.locked && effVisible(x) && hitLayerText(x, p) >= 0);
          if (own && own !== l) { exitMaskEdit(); l = own; activeId = l.id; renderLayerList(); }
          const hit = own ? hitLayerText(l, p) : -1;
          if (hit >= 0) {
            const t = l.texts[hit];
            // lift it out of the baked set while editing so it isn't shown twice
            l.texts.splice(hit, 1);
            renderTextLayer(l); composite();
            startLiveText({ x: t.x, y: t.y }, t.str, t);
            if ($('ps-textsize')) { $('ps-textsize').value = t.size; if ($('ps-textsize-val')) $('ps-textsize-val').textContent = t.size; }
            if ($('ps-font')) $('ps-font').value = t.key;
            return;
          }
          // Start an empty live text at the click point and type straight onto the
          // canvas — no popover. Keystrokes are handled by the text keyboard hook
          // below, and the caret blinks at the insertion point.
          startLiveText(p);
          return;
        }

        if (tool === 'picker') {
          // read from a clean flatten so ants/handles can't be picked up as colour
          const d = flatten().getContext('2d').getImageData(Math.floor(p.x), Math.floor(p.y), 1, 1).data;
          if (d[3] > 0) {
            const h = rgb2hsv(d[0], d[1], d[2]);
            fg = { ...h, a: fg.a };
            syncColorUI();
            banner('Picked ' + toHex(fg).toUpperCase());
          }
          return;
        }
        if (tool === 'fill') {
          // On an object, Fill recolours the object.
          const o = l.kind === 'vector' && objectAt(p);
          if (o) {
            if (o.l !== l) { activeId = o.l.id; l = o.l; }
            if (o.s.type === 'line' || (o.s.type === 'path' && !o.s.closed && o.s.strokeOn !== false)) o.s.stroke = toolColor(); else o.s.fill = toolColor();
            renderVector(l); composite(); pushHistory('Filled'); renderLayerList(); return;
          }
          if (p.x < 0 || p.y < 0 || p.x >= W || p.y >= H) return;
          l = paintTarget(l); if (!l) return;
          if (sel && !sel[Math.floor(p.y) * W + Math.floor(p.x)]) return banner('That point is outside the selection.');
          const before = sel ? l.ctx.getImageData(0, 0, W, H) : null;
          floodFill(l, p.x, p.y, toolColor());
          if (sel) {
            // keep only the part of the fill that falls inside the selection
            const filled = document.createElement('canvas'); filled.width = W; filled.height = H;
            const fx = filled.getContext('2d');
            fx.drawImage(l.canvas, 0, 0);
            fx.globalCompositeOperation = 'destination-in';
            fx.drawImage(selMaskToCanvas(), 0, 0);
            l.ctx.setTransform(1, 0, 0, 1, 0, 0);
            l.ctx.putImageData(before, 0, 0);
            l.ctx.save(); l.ctx.globalCompositeOperation = 'destination-out';
            l.ctx.drawImage(selMaskToCanvas(), 0, 0); l.ctx.restore();
            l.ctx.drawImage(filled, 0, 0);
          }
          composite(); pushHistory(); return;
        }
        // Clone source can be set with Alt/Cmd+click on a desktop, or by arming the
        // "Set source" button first — tablets have no modifier keys, so without the
        // button the tool was unusable on touch.
        if (tool === 'clone' && (e.altKey || e.metaKey || cloneArmed)) {
          cloneSrc = { x: p.x, y: p.y }; cloneOffset = null;
          cloneArmed = false; if (window.syncCloneUI) window.syncCloneUI();
          banner('Clone source set — now paint elsewhere.'); return;
        }
        if (tool === 'clone' && !cloneSrc) {
          banner('Tap "Set source" (or Alt+click) to pick what to clone from.'); return;
        }
        if (tool === 'puppet' && puppet) {
          // Grab an existing pin if one is under the finger, otherwise drop a new one.
          const r = 12 / zoom;
          const pt = p;
          let hit = -1;
          for (let i = puppet.pins.length - 1; i >= 0; i--) {
            const pin = puppet.pins[i];
            if (Math.hypot(pin.x - pt.x, pin.y - pt.y) <= r) { hit = i; break; }
          }
          if (hit < 0) {
            puppet.pins.push({ x: pt.x, y: pt.y, ox: pt.x, oy: pt.y });
            hit = puppet.pins.length - 1;
            puppetPreview();
          }
          puppet.drag = hit;
          drawing = true;
          composite();
          return;
        }
        if (tool === 'vedit') { pointsDown(e, p); return; }
        if (tool === 'gradient') {
          if (!paintTarget(l)) return;
          gradStart = p; drawing = true; return;
        }
        if (tool === 'move') { moveDown(e, p, l); return; }
        if (DRAG_SHAPES.test(tool)) {
          if (l.kind === 'vector' && blockedLayer(l)) return;
          shapeStart = snapPoint(p, e); drawing = true; return;
        }

        // brush / eraser / smudge / retouch — clipped to the selection if there is one
        l = paintTarget(l); if (!l) return;
        drawing = true; last = p; dist = 0;
        beginStroke(l);
        strokeAt(l, p, p);
        compositeStroke(l);
      }

      // The layer a brush should land on. Shapes and text stay editable, so paint
      // over them goes on a new layer; tools that change what is already there need
      // a pixel layer.
      function paintTarget(l) {
        if (maskEditing && l.id === maskEditLayerId) return l;
        if (blockedLayer(l)) return null;
        if (l.kind === 'raster' && !(l.texts && l.texts.length)) return l;
        if (/^(eraser|smudge|blurbrush|dodge|burn)$/.test(tool)) {
          banner(l.kind === 'adjust' ? 'An adjustment has no pixels. Add a mask to limit it.' : 'That works on pixels. Turn this layer into pixels first, or use a mask.');
          return null;
        }
        const n = addLayer('raster'); banner('Painting on a new layer, so the one below stays editable.');
        return n;
      }

      // Pixel-level helpers shared by the retouch brushes (blur/dodge/burn).
      function patchOp(ctx, x, y, size, fn) {
        const s = Math.max(3, Math.ceil(size));
        const x0 = Math.floor(x - s / 2), y0 = Math.floor(y - s / 2);
        const cx0 = Math.max(0, x0), cy0 = Math.max(0, y0);
        const cx1 = Math.min(W, x0 + s), cy1 = Math.min(H, y0 + s);
        const w = cx1 - cx0, h = cy1 - cy0;
        if (w <= 0 || h <= 0) return;
        const img = ctx.getImageData(cx0, cy0, w, h);
        fn(img, w, h, x - cx0, y - cy0, s / 2);
        ctx.putImageData(img, cx0, cy0);
      }
      // circular falloff weight for a pixel inside the brush
      const falloff = (dx, dy, r, hard) => {
        const d = Math.hypot(dx, dy) / r;
        if (d > 1) return 0;
        return hard >= 0.99 ? 1 : Math.min(1, (1 - d) / Math.max(0.001, 1 - hard));
      };

      // When a selection is active, brush work is drawn onto a scratch layer that
      // mirrors the target, then masked and blitted back — so strokes stop at the
      // selection edge. Retouch tools (blur/dodge/burn/smudge/clone) read pixels
      // directly, so they operate on the scratch copy too and stay consistent.
      let strokeScratch = null;
      function beginStroke(l) {
        if (!sel) { strokeScratch = null; return; }
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.drawImage(l.canvas, 0, 0);
        strokeScratch = { canvas: c, ctx: x, before: l.ctx.getImageData(0, 0, W, H) };
      }
      function endStroke(l) {
        if (!strokeScratch) return;
        // Keep only what changed inside the selection: restore the original, then
        // paint the scratch result back through the mask.
        const masked = document.createElement('canvas'); masked.width = W; masked.height = H;
        const mx = masked.getContext('2d');
        mx.drawImage(strokeScratch.canvas, 0, 0);
        mx.globalCompositeOperation = 'destination-in';
        mx.drawImage(selMaskToCanvas(), 0, 0);
        l.ctx.setTransform(1, 0, 0, 1, 0, 0);
        l.ctx.putImageData(strokeScratch.before, 0, 0);
        l.ctx.save();
        l.ctx.globalCompositeOperation = 'destination-out';
        l.ctx.drawImage(selMaskToCanvas(), 0, 0);
        l.ctx.restore();
        l.ctx.drawImage(masked, 0, 0);
        strokeScratch = null;
        touch(l);
      }
      // Live preview mid-stroke: show the layer as it will land, without committing.
      function compositeStroke(l) {
        if (!strokeScratch) { composite(); return; }
        const masked = document.createElement('canvas'); masked.width = W; masked.height = H;
        const mx = masked.getContext('2d');
        mx.drawImage(strokeScratch.canvas, 0, 0);
        mx.globalCompositeOperation = 'destination-in';
        mx.drawImage(selMaskToCanvas(), 0, 0);
        // temporarily swap the layer's pixels for the preview
        const keep = l.canvas;
        const prev = document.createElement('canvas'); prev.width = W; prev.height = H;
        const px = prev.getContext('2d');
        px.putImageData(strokeScratch.before, 0, 0);
        px.save(); px.globalCompositeOperation = 'destination-out';
        px.drawImage(selMaskToCanvas(), 0, 0); px.restore();
        px.drawImage(masked, 0, 0);
        l.canvas = prev;
        composite();
        drawAnts();
        l.canvas = keep;
      }

      function strokeAt(l, from, to) {
        const ctx = (strokeScratch ? strokeScratch.ctx : l.ctx);
        const pressure = ($('pb-pressure').checked && to.p) ? (0.35 + to.p * 0.65) : 1;
        const size = toolSize() * pressure;
        const alpha = toolAlpha();
        const hard = hardness();
        const shape = brushShape();
        const col = toolColor();

        switch (tool) {
          case 'eraser':
            ctx.save();
            ctx.globalCompositeOperation = 'destination-out';
            brushStamp(ctx, to.x, to.y, size, '#000', hard, shape, alpha);
            ctx.restore();
            break;

          case 'pencil': {
            // Hard-edged, no feathering, no build-up — like a pixel pencil.
            ctx.save();
            ctx.globalAlpha = 1;
            ctx.fillStyle = col;
            const r = Math.max(1, size / 2);
            ctx.beginPath(); ctx.arc(to.x, to.y, r, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
            break;
          }

          case 'marker':
            // Translucent ink that builds where strokes overlap.
            ctx.save();
            ctx.globalCompositeOperation = 'multiply';
            brushStamp(ctx, to.x, to.y, size, col, Math.min(hard, 0.9), shape, alpha * 0.5);
            ctx.restore();
            break;

          case 'airbrush': {
            // Soft, low-opacity build-up — many faint stamps.
            ctx.save();
            brushStamp(ctx, to.x, to.y, size, col, 0.02, 'round', alpha * 0.12);
            ctx.restore();
            break;
          }

          case 'calligraphy': {
            // A flat nib: width depends on stroke direction.
            const ang = Math.atan2(to.y - from.y, to.x - from.x);
            const nib = THREEangle(); // nib angle in radians (from slider)
            const w = Math.max(1, size * Math.abs(Math.sin(ang - nib)) + size * 0.12);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = col;
            ctx.lineWidth = w;
            ctx.lineCap = 'butt';
            ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(to.x, to.y); ctx.stroke();
            ctx.restore();
            break;
          }

          case 'spray': {
            // Random stipple within the brush radius.
            const r = size / 2;
            const n = Math.max(4, Math.round(r * 0.9));
            ctx.save();
            ctx.fillStyle = col;
            for (let i = 0; i < n; i++) {
              const a = Math.random() * Math.PI * 2;
              const d = Math.sqrt(Math.random()) * r;
              ctx.globalAlpha = alpha * (0.25 + Math.random() * 0.5);
              ctx.beginPath();
              ctx.arc(to.x + Math.cos(a) * d, to.y + Math.sin(a) * d, Math.max(0.5, size * 0.03), 0, Math.PI * 2);
              ctx.fill();
            }
            ctx.restore();
            break;
          }

          case 'smudge': {
            const s = Math.max(2, Math.floor(size));
            const sx = Math.floor(from.x - s / 2), sy = Math.floor(from.y - s / 2);
            if (sx >= 0 && sy >= 0 && sx + s <= W && sy + s <= H) {
              const patch = ctx.getImageData(sx, sy, s, s);
              ctx.save(); ctx.globalAlpha = 0.5 * alpha;
              ctx.putImageData(patch, Math.floor(to.x - s / 2), Math.floor(to.y - s / 2));
              ctx.restore();
            }
            break;
          }

          case 'blurbrush':
            // Local box blur weighted by the brush falloff.
            patchOp(ctx, to.x, to.y, size, (img, w, h, bx, by, r) => {
              const src = new Uint8ClampedArray(img.data);
              const at = (x, y, c) => src[((y * w) + x) * 4 + c];
              for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                const wgt = falloff(x - bx, y - by, r, hard) * alpha;
                if (wgt <= 0) continue;
                for (let c = 0; c < 4; c++) {
                  let sum = 0, n = 0;
                  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
                    const nx = x + dx, ny = y + dy;
                    if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
                    sum += at(nx, ny, c); n++;
                  }
                  const i = ((y * w) + x) * 4 + c;
                  img.data[i] = src[i] + (sum / n - src[i]) * wgt;
                }
              }
            });
            break;

          case 'dodge':
          case 'burn': {
            const up = tool === 'dodge';
            patchOp(ctx, to.x, to.y, size, (img, w, h, bx, by, r) => {
              for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
                const wgt = falloff(x - bx, y - by, r, hard) * alpha * 0.28;
                if (wgt <= 0) continue;
                const i = ((y * w) + x) * 4;
                if (img.data[i + 3] === 0) continue;
                for (let c = 0; c < 3; c++) {
                  const v = img.data[i + c];
                  img.data[i + c] = up ? v + (255 - v) * wgt : v * (1 - wgt);
                }
              }
            });
            break;
          }

          case 'clone': {
            if (!cloneSrc) return;
            if (!cloneOffset) cloneOffset = { x: cloneSrc.x - to.x, y: cloneSrc.y - to.y };
            const s = Math.max(2, Math.ceil(size));
            const sx = Math.round(to.x + cloneOffset.x - s / 2), sy = Math.round(to.y + cloneOffset.y - s / 2);
            if (sx < 0 || sy < 0 || sx + s > W || sy + s > H) return;
            // Sample a clean flatten (not the on-screen canvas, which also carries
            // marching ants and vector handles) so clones never pick up overlays.
            const tmp = document.createElement('canvas'); tmp.width = s; tmp.height = s;
            tmp.getContext('2d').drawImage(flatten(), sx, sy, s, s, 0, 0, s, s);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.beginPath();
            ctx.arc(to.x, to.y, s / 2, 0, Math.PI * 2);
            ctx.clip();
            ctx.drawImage(tmp, Math.round(to.x - s / 2), Math.round(to.y - s / 2));
            ctx.restore();
            break;
          }

          default:   // brush
            brushStamp(ctx, to.x, to.y, size, col, hard, shape, alpha);
        }
      }
      // nib angle for the calligraphy tool, in radians
      function THREEangle() { const e = $('ps-nib'); return ((parseInt(e ? e.value : 45) || 45) * Math.PI) / 180; }

      function drawPreview() {
        composite();
        if (!previewShape) return;
        paintShape(vctx, previewShape);
      }

      function onMove(e) {
        const l = active(); if (!l) return;
        // While actively dragging on touch/pen, keep the browser's own gesture from
        // fighting ours — the cause of the touch-only shape dodge.
        if (drawing && e.pointerType !== 'mouse' && e.cancelable) e.preventDefault();
        const p = pos(e);
        // keep the ring under the pointer; repaint only when idle so strokes stay fast
        if (RING_TOOLS.test(tool)) {
          cursorPos = p;
          if (!drawing) drawOverlay();
        }
        if (tool === 'crop') { cropMove(e, p); return; }
        if (tool === 'objsel') { objMove(e, p); return; }
        if (tool === 'polylasso') { if (polyPts) { polyHover = p; drawOverlay(); } return; }
        if (tool === 'pen') { penMove(e, p); return; }
        if (tool === 'vedit') { pointsMove(e, p); return; }
        if (tool === 'transform') { transformMove(e, p); return; }
        if (moveJob) { moveDragged(e, p); return; }

        // --- selection gestures ---
        if (tool === 'puppet' && puppet && drawing && puppet.drag != null) {
          const pin = puppet.pins[puppet.drag];
          if (pin) { pin.x = p.x; pin.y = p.y; puppetPreview(); }
          return;
        }
        if (drawing && selDrag && /^(selrect|seloval|lasso)$/.test(tool)) {
          // Shift (or the Lock ratio toggle) keeps the selection box even — a perfect
          // square for Rectangle select, a circle for Oval select. Lasso is freehand
          // so it's unaffected. Constrain the point first so the marquee preview and
          // the committed selection always agree.
          let sp = p;
          if (tool !== 'lasso' && ((e && e.shiftKey && !selDrag.held) || aspectLock)) {
            const dx = p.x - selDrag.x0, dy = p.y - selDrag.y0;
            const s = Math.max(Math.abs(dx), Math.abs(dy));
            sp = { x: selDrag.x0 + Math.sign(dx || 1) * s, y: selDrag.y0 + Math.sign(dy || 1) * s, p: p.p };
          }
          selDrag.x1 = sp.x; selDrag.y1 = sp.y;
          if (tool === 'lasso') selDrag.pts.push({ x: sp.x, y: sp.y });
          drawOverlay();
          return;
        }
        if (drawing && textDrag && liveText) {
          liveText.x = p.x - textDrag.dx;
          liveText.y = p.y - textDrag.dy;
          composite();
          return;
        }
        if (drawing && selMoveState && floatSel) {
          floatSel.x = selMoveState.ox + (p.x - selMoveState.start.x);
          floatSel.y = selMoveState.oy + (p.y - selMoveState.start.y);
          syncFloatMask();
          composite();
          return;
        }

        if (!drawing) return;

        if (tool === 'gradient' && gradStart) {
          composite();
          vctx.save();
          const g = makeGradient(vctx, gradStart.x, gradStart.y, p.x, p.y);
          vctx.fillStyle = g; vctx.fillRect(0, 0, W, H);
          vctx.strokeStyle = 'rgba(255,255,255,.85)'; vctx.lineWidth = 1;
          vctx.beginPath(); vctx.moveTo(gradStart.x, gradStart.y); vctx.lineTo(p.x, p.y); vctx.stroke();
          vctx.restore();
          return;
        }
        if (DRAG_SHAPES.test(tool)) {
          const e2 = snapAngle(shapeStart, snapPoint(p, e), tool, e && e.shiftKey);
          // Alt draws outward from the middle
          const a = e && e.altKey ? { x: 2 * shapeStart.x - e2.x, y: 2 * shapeStart.y - e2.y } : shapeStart;
          previewShape = {
            type: tool, x1: a.x, y1: a.y, x2: e2.x, y2: e2.y,
            sides: parseInt($('ps-sides') ? $('ps-sides').value : 5) || 5,
            points: parseInt($('ps-sides') ? $('ps-sides').value : 5) || 5,
            ...shapeStyle(tool)
          };
          drawPreview(); return;
        }

        // brush-family: interpolate along the segment for a smooth line
        const dx = p.x - last.x, dy = p.y - last.y;
        const seg = Math.hypot(dx, dy);
        const step = spacing();
        if (seg < step) return;
        const n = Math.floor(seg / step);
        for (let i = 1; i <= n; i++) {
          const t = (step * i) / seg;
          const q = { x: last.x + dx * t, y: last.y + dy * t, p: p.p };
          strokeAt(l, last, q);
        }
        last = { x: last.x + dx * ((step*n)/seg), y: last.y + dy * ((step*n)/seg), p: p.p };
        compositeStrokeSoon(l);
      }

      // Pointer events can arrive several times per frame (pen/high-rate mice), and
      // compositing re-draws every layer at full canvas size. The stroke itself is
      // still painted for every event; only the on-screen redraw is coalesced to
      // once per animation frame. onUp flushes it so the final segment always shows.
      let _strokeRaf = 0, _strokeLayer = null;
      function compositeStrokeSoon(l) {
        _strokeLayer = l;
        if (_strokeRaf) return;
        _strokeRaf = requestAnimationFrame(() => {
          _strokeRaf = 0;
          const sl = _strokeLayer; _strokeLayer = null;
          if (drawing && sl) compositeStroke(sl);
        });
      }

      function onUp(e) {
        if (tool === 'puppet' && puppet) { puppet.drag = null; drawing = false; composite(); return; }
        const l = active();
        if (!l) return;
        if (tool === 'crop') { cropUp(); return; }
        if (tool === 'objsel') { objUp(); return; }
        if (tool === 'pen') { penUp(); return; }
        if (tool === 'polylasso') return;
        if (tool === 'vedit') { pointsUp(); return; }
        if (tool === 'transform') { drawing = false; return; }
        if (moveJob) { moveEnd(); return; }

        // --- finish a selection gesture ---
        if (selDrag && /^(selrect|seloval|lasso)$/.test(tool)) {
          const d = selDrag; selDrag = null; drawing = false;
          const tiny = Math.abs(d.x1 - d.x0) < 2 && Math.abs(d.y1 - d.y0) < 2;
          if (tiny) { if (d.op === 'new') { clearSelection(); banner('Selection cleared.'); } else drawOverlay(); return; }
          selectPath(x => {
            x.beginPath();
            if (tool === 'selrect') x.rect(Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0));
            else if (tool === 'seloval') x.ellipse((d.x0 + d.x1) / 2, (d.y0 + d.y1) / 2, Math.abs(d.x1 - d.x0) / 2, Math.abs(d.y1 - d.y0) / 2, 0, 0, Math.PI * 2);
            else { const q = d.pts; if (q.length < 3) return; x.moveTo(q[0].x, q[0].y); for (let i = 1; i < q.length; i++) x.lineTo(q[i].x, q[i].y); x.closePath(); }
            x.fill();
          }, d.op);
          return;
        }
        if (textDrag) { textDrag = null; drawing = false; return; }
        if (selMoveState) {
          selMoveState = null; drawing = false;
          // NOTE: the float deliberately stays lifted so it can be dragged again.
          // It's committed by dropSelection() on deselect / tool change / edit.
          pushHistory(); renderLayerList(); composite();
          return;
        }

        if (tool === 'gradient' && gradStart && drawing) {
          const p = pos(e);
          const t = paintTarget(l); if (!t) { gradStart = null; drawing = false; composite(); return; }
          const from = gradStart;
          withSelection(t, (c) => {
            c.save(); c.globalAlpha = toolAlpha() / Math.max(0.001, fg.a);
            c.fillStyle = makeGradient(c, from.x, from.y, p.x, p.y); c.fillRect(0, 0, W, H); c.restore();
          });
          gradStart = null; drawing = false;
          composite(); pushHistory(); renderLayerList();
          return;
        }
        if (DRAG_SHAPES.test(tool)) {
          const s = previewShape; previewShape = null; drawing = false; snapLines = [];
          if (s) addShape(s);
          drawing = false; shapeStart = null; return;
        }
        if (_strokeRaf) { cancelAnimationFrame(_strokeRaf); _strokeRaf = 0; _strokeLayer = null; composite(); }
        if (drawing && strokeScratch) { endStroke(l); composite(); }
        if (drawing) { pushHistory(); renderLayerList(); }
        drawing = false; last = null; moveStart = null; moveSnapshot = null;
        cloneOffset = null;   // next clone stroke re-anchors from the source point
      }


      // ── Layer list UI ───────────────────────────────────────────────────────
      function renderLayerList() {
        const box = $('layer-list'); if (!box) return;
        box.innerHTML = '';
        // Walk top-to-bottom in display order (reverse of paint order). Group headers
        // render as folder rows; their children render indented directly beneath and
        // are hidden when the group is collapsed.
        [...layers].reverse().forEach(l => {
          if (l.kind === 'group') { box.appendChild(buildGroupRow(l)); return; }
          // Skip children of a collapsed group.
          const g = layerGroupOf(l);
          if (g && g.collapsed) return;
          box.appendChild(buildLayerRow(l, !!g));
        });
        syncLayerControls();
        syncMaskButton();
      }

      // Rename a layer or group in place. window.prompt() opens an OS dialog that
      // sits outside the app, can't be styled, and on iPad covers the very thing
      // you're renaming. This swaps the label for a real input on the row itself.
      function inlineRename(labelEl, current, commit) {
        const row = labelEl.parentElement;
        if (!row || row.querySelector('.layer-rename')) return;
        const input = document.createElement('input');
        input.type = 'text';
        input.className = 'layer-rename';
        input.value = current || '';
        labelEl.style.display = 'none';
        row.insertBefore(input, labelEl.nextSibling);
        let done = false;
        const finish = (save) => {
          if (done) return; done = true;
          const v = input.value.trim();
          input.remove();
          labelEl.style.display = '';
          if (save && v) commit(v);
          else renderLayerList();
        };
        input.onkeydown = (ev) => {
          ev.stopPropagation();
          if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
          else if (ev.key === 'Escape') { ev.preventDefault(); finish(false); }
        };
        input.onblur = () => finish(true);
        input.onclick = (ev) => ev.stopPropagation();
        input.ondblclick = (ev) => ev.stopPropagation();
        setTimeout(() => { input.focus(); input.select(); }, 0);
      }

      // A folder row: collapse chevron, eye, folder icon, name, child count.
      function buildGroupRow(g) {
        const row = document.createElement('div');
        row.className = 'layer-group-row' + (g.id === activeId ? ' active' : '') + (g.visible ? '' : ' hidden-layer');
        const chev = document.createElement('button');
        chev.className = 'layer-group-chevron' + (g.collapsed ? ' collapsed' : '');
        chev.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
        chev.title = g.collapsed ? 'Expand group' : 'Collapse group';
        chev.onclick = (ev) => { ev.stopPropagation(); g.collapsed = !g.collapsed; renderLayerList(); saveSoon(); };
        const eye = document.createElement('button');
        eye.className = 'layer-eye';
        eye.innerHTML = g.visible
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.9 4.2A10 10 0 0 1 12 4c6 0 10 8 10 8a18 18 0 0 1-2.3 3.2M6.6 6.6A17 17 0 0 0 2 12s4 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/></svg>';
        eye.onclick = (ev) => { ev.stopPropagation(); g.visible = !g.visible; composite(); renderLayerList(); saveSoon(); };
        const ic = document.createElement('span');
        ic.className = 'layer-group-icon';
        ic.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h5l2 3h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Z"/></svg>';
        const nm = document.createElement('div');
        nm.className = 'layer-name'; nm.textContent = g.name;
        nm.ondblclick = (ev) => { ev.stopPropagation();
          inlineRename(nm, g.name, (v) => { g.name = v; renderLayerList(); saveSoon(); }); };
        const count = layers.filter(x => x.groupId === g.id).length;
        const badge = document.createElement('span');
        badge.className = 'layer-kind'; badge.textContent = count + (count === 1 ? ' layer' : ' layers');
        row.append(chev, eye, ic, nm, badge);
        row.onclick = () => { exitMaskEdit(); if (xform) commitTransform(); activeId = g.id; vSel = null; renderLayerList(); composite(); };
        return row;
      }

      // A normal layer row. `inGroup` indents it and marks it as a group child.
      function buildLayerRow(l, inGroup) {
        const row = document.createElement('div');
        row.className = 'layer-row' + (l.id === activeId ? ' active' : '') + (l.visible ? '' : ' hidden-layer') + (inGroup ? ' layer-in-group' : '') + (l.clip ? ' clipped' : '');
        const eye = document.createElement('button');
        eye.className = 'layer-eye';
        eye.innerHTML = l.visible
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9.9 4.2A10 10 0 0 1 12 4c6 0 10 8 10 8a18 18 0 0 1-2.3 3.2M6.6 6.6A17 17 0 0 0 2 12s4 8 10 8a9.7 9.7 0 0 0 5.4-1.6"/><path d="m2 2 20 20"/></svg>';
        eye.onclick = (ev) => { ev.stopPropagation(); l.visible = !l.visible; composite(); renderLayerList(); saveSoon(); };
        // Grip — the visual cue that a row can be dragged.
        row.dataset.layerId = l.id;      // needed by the drag-to-reorder logic
        const grip = document.createElement('div');
        grip.className = 'layer-grip';
        grip.title = 'Drag to reorder';
        grip.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';

        // Thumbnail at 44px with a checkerboard behind it, so transparent areas
        // read as transparent instead of as black — at 26px with no backing you
        // couldn't tell an empty layer from a dark one.
        const TH = 44;
        const th = document.createElement('canvas');
        th.className = 'layer-thumb';
        th.width = TH * 2; th.height = TH * 2;      // 2x for crisp retina rendering
        const tc = th.getContext('2d');
        const sq = 8;
        for (let yy = 0; yy < TH*2; yy += sq) for (let xx = 0; xx < TH*2; xx += sq) {
          tc.fillStyle = (((xx + yy) / sq) % 2) ? '#2a2e35' : '#343941';
          tc.fillRect(xx, yy, sq, sq);
        }
        // Fit the canvas into the square without distorting its aspect ratio.
        if (l.kind === 'adjust') {
          tc.fillStyle = '#2d2825'; tc.fillRect(0, 0, TH * 2, TH * 2); tc.translate(TH, TH); tc.strokeStyle = tc.fillStyle = '#d99a6c'; tc.lineWidth = 5;
          tc.beginPath(); tc.arc(0, 0, 24, 0, 7); tc.stroke(); tc.beginPath(); tc.arc(0, 0, 24, -Math.PI / 2, Math.PI / 2); tc.fill();
        } else if (l.canvas && l.canvas.width && l.canvas.height) {
          const s = Math.min((TH*2) / l.canvas.width, (TH*2) / l.canvas.height);
          const dw = l.canvas.width * s, dh = l.canvas.height * s;
          tc.imageSmoothingQuality = 'high';
          tc.drawImage(l.canvas, ((TH*2) - dw) / 2, ((TH*2) - dh) / 2, dw, dh);
        }

        const info = document.createElement('div');
        info.className = 'layer-info';
        const nm = document.createElement('div');
        nm.className = 'layer-name'; nm.textContent = l.name;
        nm.ondblclick = (ev) => {
          ev.stopPropagation();
          inlineRename(nm, l.name, (v) => { l.name = v; renderLayerList(); saveSoon(); });
        };
        // Clicking the name of the layer you're already on renames it — the same
        // convention as the object browser, and easier on a touch screen than
        // finding a double-tap.
        nm.onclick = (ev) => {
          if (l.id !== activeId) return;           // first click just selects
          ev.stopPropagation();
          inlineRename(nm, l.name, (v) => { l.name = v; renderLayerList(); saveSoon(); });
        };
        const sub = document.createElement('div');
        sub.className = 'layer-sub';
        const bits = [l.kind === 'vector' ? 'Shapes' : l.kind === 'adjust' ? 'Adjustment' : l.texts && l.texts.length ? 'Text' : 'Pixels'];
        if (l.clip) bits.push('clipped');
        if (l.blend && l.blend !== 'source-over' && l.blend !== 'normal') bits.push(($('pl-blend').querySelector('[value="' + l.blend + '"]') || {}).textContent || l.blend);
        if (l.opacity != null && l.opacity < 1) bits.push(Math.round(l.opacity * 100) + '%');
        if (fxActive(l)) bits.push('effects');
        sub.textContent = bits.join(' · ');
        info.append(nm, sub);

        // Quick actions on the row itself: effects and mask, without hunting
        // through the panel below.
        const acts = document.createElement('div');
        acts.className = 'layer-acts';
        const mkAct = (title, svg, on, fn) => {
          const b = document.createElement('button');
          b.className = 'layer-act' + (on ? ' on' : '');
          b.title = title; b.innerHTML = svg;
          b.onclick = (ev) => { ev.stopPropagation(); fn(); };
          return b;
        };
        acts.append(
          mkAct('Layer effects', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/></svg>',
            fxActive(l), () => { activeId = l.id; renderLayerList(); const o = $('fx-open'); if (o) o.click(); }),
          mkAct(l.mask ? 'Layer mask — click to edit' : 'Add layer mask', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M12 3v18"/><path d="M3 12h9" fill="currentColor"/></svg>',
            !!l.mask, () => {
              activeId = l.id;
              if (!l.mask) {
                const btn = $('pl-mask-add');
                if (btn) btn.click();               // create it, then show the dialog
              }
              renderLayerList();
              if (window.openMaskDialog) openMaskDialog(l);
            })
        );
        if (l.locked) acts.append(mkAct('Locked. Click to unlock.', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>', true, () => { activeId = l.id; toggleLock(); }));
        row.append(grip, eye, th, info, acts);

        // ── Drag to reorder ────────────────────────────────────────────────
        // Pointer events rather than HTML5 drag-and-drop, because the latter is
        // unreliable on touch — this needs to work on the iPad. The row follows
        // your finger and a bar shows exactly where it will land.
        grip.addEventListener('pointerdown', (ev) => {
          ev.preventDefault(); ev.stopPropagation();
          grip.setPointerCapture(ev.pointerId);
          const list = row.parentElement;
          if (!list) return;
          row.classList.add('dragging');
          let target = null, place = 'above';

          const clearMarks = () => list.querySelectorAll('.layer-row').forEach(r =>
            r.classList.remove('drop-above', 'drop-below'));

          const onMove = (e) => {
            clearMarks();
            target = null;
            const rows = [...list.querySelectorAll('.layer-row')].filter(r => r !== row);
            for (const r of rows) {
              const b = r.getBoundingClientRect();
              if (e.clientY >= b.top && e.clientY <= b.bottom) {
                target = r;
                place = (e.clientY < b.top + b.height / 2) ? 'above' : 'below';
                r.classList.add(place === 'above' ? 'drop-above' : 'drop-below');
                break;
              }
            }
          };
          const onUp = () => {
            grip.removeEventListener('pointermove', onMove);
            grip.removeEventListener('pointerup', onUp);
            grip.removeEventListener('pointercancel', onUp);
            row.classList.remove('dragging');
            clearMarks();
            if (!target) return;
            const fromId = l.id, toId = target.dataset.layerId;
            if (!toId || toId === fromId) return;
            const from = layers.findIndex(x => x.id === fromId);
            let to = layers.findIndex(x => x.id === toId);
            if (from < 0 || to < 0) return;
            // The list is drawn top-to-bottom as topmost-first, but `layers` is
            // bottom-first — so "above" in the UI means a HIGHER index.
            const moved = layers.splice(from, 1)[0];
            to = layers.findIndex(x => x.id === toId);
            const insertAt = (place === 'above') ? to + 1 : to;
            layers.splice(insertAt, 0, moved);
            activeId = fromId;
            renderLayerList(); composite(); pushHistory('Reordered layers'); saveSoon();
          };
          grip.addEventListener('pointermove', onMove);
          grip.addEventListener('pointerup', onUp);
          grip.addEventListener('pointercancel', onUp);
        });
        if (l.mask) {
          const mth = document.createElement('canvas');
          mth.className = 'layer-mask-chip' + (maskEditing && l.id === activeId ? ' editing' : '');
          mth.width = 20; mth.height = 20;
          mth.title = (maskEditing && l.id === activeId) ? 'Editing mask — click to stop' : 'Layer mask — click to open mask options';
          const mc = mth.getContext('2d');
          mc.fillStyle = '#3a3f47'; mc.fillRect(0,0,20,20);
          mc.fillStyle = '#2a2e35';
          for (let yy=0; yy<20; yy+=5) for (let xx=0; xx<20; xx+=5) if (((xx+yy)/5)%2) mc.fillRect(xx,yy,5,5);
          mc.drawImage(l.mask, 0, 0, 20, 20);
          // Click toggles mask painting (the common action); right-click or a long
          // press opens the full mask options, so both are reachable from the row.
          mth.onclick = (ev) => {
            ev.stopPropagation();
            if (l.id !== activeId) { activeId = l.id; renderLayerList(); syncLayerControls(); composite(); }
            toggleMaskPaint();
          };
          mth.oncontextmenu = (ev) => {
            ev.preventDefault(); ev.stopPropagation();
            if (window.openMaskDialog) openMaskDialog(l);
          };
          let mHold = null;
          mth.addEventListener('pointerdown', () => {
            mHold = setTimeout(() => { if (window.openMaskDialog) openMaskDialog(l); }, 550);
          });
          ['pointerup','pointerleave','pointercancel'].forEach(ev =>
            mth.addEventListener(ev, () => { if (mHold) clearTimeout(mHold); mHold = null; }));
          row.append(mth);
        }
        // Join/leave group toggle: puts the layer into the nearest group above it,
        // or pulls it out if already grouped.
        const gt = document.createElement('button');
        gt.className = 'layer-group-toggle';
        gt.title = inGroup ? 'Remove from group' : 'Add to group above';
        gt.textContent = inGroup ? '⊟' : '⊞';
        gt.onclick = (ev) => { ev.stopPropagation(); toggleLayerGroup(l); };
        row.append(gt);
        row.onclick = () => {
          exitMaskEdit();
          if (xform) commitTransform();
          if (tool === 'transform') setTool('move');
          activeId = l.id; vSel = null; osel = []; renderLayerList(); syncLayerControls(); composite(); syncProps();
          if (l.kind === 'adjust') showPaintTab('tool', true);
        };
        // Double-click the picture of a layer to open its effects.
        th.ondblclick = (ev) => { ev.stopPropagation(); if (l.kind !== 'adjust') $('fx-open').click(); };
        return row;
      }

      // Join the layer to the nearest group header above it in paint order, or if it's
      // already in a group, remove it. Keeps the layer's pixels; only its membership
      // changes.
      function toggleLayerGroup(l) {
        if (l.groupId) { l.groupId = null; renderLayerList(); saveSoon(); return; }
        const idx = layers.indexOf(l);
        let gid = null;
        for (let i = idx + 1; i < layers.length; i++) {   // upward in display = later in array
          if (layers[i].kind === 'group') { gid = layers[i].id; break; }
        }
        if (!gid) { banner('No group above this layer — make a group first.'); return; }
        l.groupId = gid;
        renderLayerList(); composite(); saveSoon();
      }
      // Set during panel wiring; lets syncLayerControls refresh the effects panel
      // without depending on wiring order.
      let _syncFX = null;
      function syncLayerControls() {
        const l = active(); if (!l) return;
        const b = $('pl-blend'); if (b) { b.value = l.blend || 'source-over'; b.disabled = l.kind === 'group' || l.kind === 'adjust'; }
        const lk = $('pl-lock'), cl = $('pl-clip');
        if (lk) { lk.classList.toggle('active', !!l.locked); lk.title = l.locked ? 'Unlock this layer' : 'Lock this layer'; }
        if (cl) { cl.classList.toggle('active', !!l.clip); cl.disabled = l.kind === 'group'; }
        const o = $('pl-opacity'); if (o) o.value = Math.round(l.opacity * 100);
        const ov = $('pl-op-val'); if (ov) ov.textContent = Math.round(l.opacity * 100) + '%';
        if (_syncFX) _syncFX();
      }

      // ── Image adjustments ───────────────────────────────────────────────────
      function applyAdjust() {
        const l = active(); if (!l) return;
        const br = parseInt($('pi-bright').value) || 0;
        const ct = parseInt($('pi-contrast').value) || 0;
        const st = parseInt($('pi-sat').value) || 0;
        const hue = parseInt($('pi-hue').value) || 0;
        if (!br && !ct && !st && !hue) return banner('Nothing to apply — move a slider first.');
        const img = l.ctx.getImageData(0, 0, W, H); const d = img.data;
        const cf = (259 * (ct + 255)) / (255 * (259 - ct));
        for (let i = 0; i < d.length; i += 4) {
          if (d[i+3] === 0) continue;
          let r = d[i], g = d[i+1], b = d[i+2];
          r += br; g += br; b += br;
          r = cf * (r - 128) + 128; g = cf * (g - 128) + 128; b = cf * (b - 128) + 128;
          if (st) {
            const gray = 0.2126*r + 0.7152*g + 0.0722*b;
            const s = 1 + st/100;
            r = gray + (r - gray) * s; g = gray + (g - gray) * s; b = gray + (b - gray) * s;
          }
          if (hue) {
            // rotate hue in HSL space
            const hsl = rgbToHsl(r, g, b);
            hsl[0] = (hsl[0] + hue/360 + 1) % 1;
            const rgb = hslToRgb(hsl[0], hsl[1], hsl[2]);
            r = rgb[0]; g = rgb[1]; b = rgb[2];
          }
          d[i] = Math.max(0, Math.min(255, r));
          d[i+1] = Math.max(0, Math.min(255, g));
          d[i+2] = Math.max(0, Math.min(255, b));
        }
        l.ctx.putImageData(img, 0, 0); touch(l);
        ['pi-bright','pi-contrast','pi-sat','pi-hue'].forEach(id => { $(id).value = 0; });
        $('pi-bright-val').textContent = '0'; $('pi-contrast-val').textContent = '0';
        $('pi-sat-val').textContent = '0'; $('pi-hue-val').textContent = '0°';
        composite(); pushHistory(); renderLayerList(); banner('Adjustment applied.');
      }

      // HSL helpers for hue rotation. r,g,b in 0..255; h,s,l in 0..1.
      function rgbToHsl(r, g, b) {
        r/=255; g/=255; b/=255;
        const mx=Math.max(r,g,b), mn=Math.min(r,g,b); let h,s,l=(mx+mn)/2;
        if (mx===mn) { h=s=0; }
        else { const dd=mx-mn; s=l>0.5?dd/(2-mx-mn):dd/(mx+mn);
          switch(mx){ case r: h=(g-b)/dd+(g<b?6:0); break; case g: h=(b-r)/dd+2; break; default: h=(r-g)/dd+4; }
          h/=6; }
        return [h,s,l];
      }
      function hslToRgb(h, s, l) {
        let r,g,b;
        if (s===0) { r=g=b=l; }
        else { const hue2rgb=(p,q,t)=>{ if(t<0)t+=1; if(t>1)t-=1;
            if(t<1/6)return p+(q-p)*6*t; if(t<1/2)return q; if(t<2/3)return p+(q-p)*(2/3-t)*6; return p; };
          const q=l<0.5?l*(1+s):l+s-l*s; const p=2*l-q;
          r=hue2rgb(p,q,h+1/3); g=hue2rgb(p,q,h); b=hue2rgb(p,q,h-1/3); }
        return [r*255, g*255, b*255];
      }

      // Levels: remap [black..white] to [0..255] with a gamma curve for midtones.
      function applyLevels() {
        const l = active(); if (!l) return;
        const black = parseInt($('pi-lvl-black').value) || 0;
        const white = parseInt($('pi-lvl-white').value) || 255;
        const gamma = (parseInt($('pi-lvl-gamma').value) || 100) / 100;
        if (black >= white) return banner('Black point must be below white point.');
        const lut = new Uint8ClampedArray(256);
        for (let v = 0; v < 256; v++) {
          let t = (v - black) / (white - black);
          t = Math.max(0, Math.min(1, t));
          t = Math.pow(t, 1 / gamma);
          lut[v] = Math.round(t * 255);
        }
        const img = l.ctx.getImageData(0, 0, W, H); const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i+3] === 0) continue;
          d[i] = lut[d[i]]; d[i+1] = lut[d[i+1]]; d[i+2] = lut[d[i+2]];
        }
        l.ctx.putImageData(img, 0, 0); touch(l);
        composite(); pushHistory('Levels'); renderLayerList(); banner('Levels applied.');
      }

      // ── Curves ────────────────────────────────────────────────────────────
      // A draggable tone curve. Control points are held in 0..1 space; the curve is
      // a smooth monotonic interpolation used to build a 256-entry lookup table.
      let curvePts = [{ x: 0, y: 0 }, { x: 1, y: 1 }];
      let curveDragIdx = -1;
      function drawCurveEditor() {
        const cv = $('pi-curve'); if (!cv) return;
        const c = cv.getContext('2d'); const w = cv.width, h = cv.height;
        c.clearRect(0, 0, w, h);
        // grid
        c.strokeStyle = 'rgba(255,255,255,.08)'; c.lineWidth = 1;
        for (let i = 1; i < 4; i++) {
          c.beginPath(); c.moveTo(w*i/4, 0); c.lineTo(w*i/4, h); c.stroke();
          c.beginPath(); c.moveTo(0, h*i/4); c.lineTo(w, h*i/4); c.stroke();
        }
        // diagonal reference
        c.strokeStyle = 'rgba(255,255,255,.12)'; c.beginPath(); c.moveTo(0, h); c.lineTo(w, 0); c.stroke();
        // the curve
        const lut = curveLUT();
        c.strokeStyle = 'var(--accent)'; c.strokeStyle = '#6ea8fe'; c.lineWidth = 2;
        c.beginPath();
        for (let x = 0; x < 256; x++) {
          const px = (x/255)*w, py = h - (lut[x]/255)*h;
          if (x===0) c.moveTo(px, py); else c.lineTo(px, py);
        }
        c.stroke();
        // control points
        curvePts.forEach((p, i) => {
          c.fillStyle = i === curveDragIdx ? '#fff' : '#6ea8fe';
          c.beginPath(); c.arc(p.x*w, h - p.y*h, 4, 0, Math.PI*2); c.fill();
        });
      }
      function curveLUT() {
        const pts = [...curvePts].sort((a,b)=>a.x-b.x);
        const lut = new Uint8ClampedArray(256);
        for (let x = 0; x < 256; x++) {
          const t = x/255;
          // piecewise-linear between control points (monotonic, predictable)
          let seg = 0;
          while (seg < pts.length-1 && t > pts[seg+1].x) seg++;
          const a = pts[seg], b = pts[Math.min(seg+1, pts.length-1)];
          const span = (b.x - a.x) || 1;
          const f = Math.max(0, Math.min(1, (t - a.x)/span));
          lut[x] = Math.round((a.y + (b.y - a.y)*f) * 255);
        }
        return lut;
      }
      function applyCurve() {
        const l = active(); if (!l) return;
        const lut = curveLUT();
        const img = l.ctx.getImageData(0, 0, W, H); const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          if (d[i+3] === 0) continue;
          d[i] = lut[d[i]]; d[i+1] = lut[d[i+1]]; d[i+2] = lut[d[i+2]];
        }
        l.ctx.putImageData(img, 0, 0); touch(l);
        composite(); pushHistory('Curves'); renderLayerList(); banner('Curve applied.');
      }

      // Drag control points to bend the curve; click empty space adds a point.
      function wireCurveEditor() {
        const cv = $('pi-curve'); if (!cv) return;
        const ptAt = (e) => {
          const r = cv.getBoundingClientRect();
          const x = (e.clientX - r.left) / r.width;
          const y = 1 - (e.clientY - r.top) / r.height;
          return { x: Math.max(0, Math.min(1, x)), y: Math.max(0, Math.min(1, y)) };
        };
        const nearest = (p) => {
          let bi = -1, bd = 0.05*0.05;
          curvePts.forEach((q, i) => { const d=(q.x-p.x)**2+(q.y-p.y)**2; if (d<bd){bd=d;bi=i;} });
          return bi;
        };
        cv.addEventListener('pointerdown', (e) => {
          e.preventDefault(); cv.setPointerCapture(e.pointerId);
          const p = ptAt(e);
          let idx = nearest(p);
          if (idx < 0) { curvePts.push(p); curvePts.sort((a,b)=>a.x-b.x); idx = curvePts.indexOf(p); }
          curveDragIdx = idx; drawCurveEditor();
        });
        cv.addEventListener('pointermove', (e) => {
          if (curveDragIdx < 0) return;
          e.preventDefault();
          const p = ptAt(e);
          const pt = curvePts[curveDragIdx];
          if (curveDragIdx > 0 && curveDragIdx < curvePts.length-1) pt.x = p.x;
          pt.y = p.y;
          curvePts.sort((a,b)=>a.x-b.x);
          curveDragIdx = curvePts.indexOf(pt);
          drawCurveEditor();
        });
        const end = () => { curveDragIdx = -1; drawCurveEditor(); };
        cv.addEventListener('pointerup', end);
        cv.addEventListener('pointercancel', end);
      }

      // ── One-click filters ──────────────────────────────────────────────────
      function filterPixels(fn, label) {
        const l = active(); if (!l) return;
        const img = l.ctx.getImageData(0, 0, W, H); const d = img.data;
        fn(d);
        l.ctx.putImageData(img, 0, 0); touch(l);
        composite(); pushHistory(label); renderLayerList(); banner(label + ' applied.');
      }
      // Runs a filter on the active layer's pixels: inside the selection if there is
      // one, and as a single undo step. Text becomes pixels, since a filtered
      // caption can't also be retyped.
      function onPixels(fn) {
        const l = active();
        if (maskEditing && l && l.id === maskEditLayerId) return fn();
        if (!pixelLayer()) return;
        if (floatSel) dropSelection();
        const keep = sel && (() => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(l.canvas, 0, 0); return c; })();
        const texts = l.texts, paint = l._paint; l.texts = []; l._paint = null;
        const rev = l._rev; _hold = {};
        try { fn(); } finally {
          const label = _hold.label, done = l._rev !== rev; _hold = null;
          if (keep && done) {
            const c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
            x.drawImage(l.canvas, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(selMaskToCanvas(), 0, 0);
            l.ctx.save(); l.ctx.setTransform(1, 0, 0, 1, 0, 0); l.ctx.clearRect(0, 0, W, H); l.ctx.drawImage(keep, 0, 0);
            l.ctx.globalCompositeOperation = 'destination-out'; l.ctx.drawImage(selMaskToCanvas(), 0, 0);
            l.ctx.globalCompositeOperation = 'lighter'; l.ctx.drawImage(c, 0, 0); l.ctx.restore(); touch(l);
          }
          if (!done) { l.texts = texts; l._paint = paint; }
          else { composite(); pushHistory(label || 'Filter'); renderLayerList(); }
        }
      }
      function invertLayer() {
        filterPixels(d => { for (let i=0;i<d.length;i+=4){ if(d[i+3]===0)continue; d[i]=255-d[i]; d[i+1]=255-d[i+1]; d[i+2]=255-d[i+2]; } }, 'Invert');
      }
      function thresholdLayer() {
        filterPixels(d => { for (let i=0;i<d.length;i+=4){ if(d[i+3]===0)continue;
          const v = 0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2]; const t = v>=128?255:0;
          d[i]=d[i+1]=d[i+2]=t; } }, 'Threshold');
      }
      function posterizeLayer() {
        const levels = 4; const step = 255/(levels-1);
        filterPixels(d => { for (let i=0;i<d.length;i+=4){ if(d[i+3]===0)continue;
          d[i]=Math.round(d[i]/step)*step; d[i+1]=Math.round(d[i+1]/step)*step; d[i+2]=Math.round(d[i+2]/step)*step; } }, 'Posterize');
      }
      function grayscaleLayer() {
        filterPixels(d => { for (let i=0;i<d.length;i+=4){ if(d[i+3]===0)continue;
          const v = 0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2]; d[i]=d[i+1]=d[i+2]=v; } }, 'Grayscale');
      }
      function sharpenLayer() {
        const l = active(); if (!l) return;
        const src = l.ctx.getImageData(0, 0, W, H); const s = src.data;
        const out = l.ctx.createImageData(W, H); const o = out.data;
        // 3x3 sharpen kernel
        const k = [0,-1,0,-1,5,-1,0,-1,0];
        for (let y=0;y<H;y++) for (let x=0;x<W;x++){
          const idx=(y*W+x)*4;
          if (s[idx+3]===0){ o[idx]=s[idx];o[idx+1]=s[idx+1];o[idx+2]=s[idx+2];o[idx+3]=s[idx+3]; continue; }
          for (let ch=0;ch<3;ch++){
            let acc=0, ki=0;
            for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++){
              const xx=Math.min(W-1,Math.max(0,x+dx)), yy=Math.min(H-1,Math.max(0,y+dy));
              acc += s[(yy*W+xx)*4+ch]*k[ki++];
            }
            o[idx+ch]=Math.max(0,Math.min(255,acc));
          }
          o[idx+3]=s[idx+3];
        }
        l.ctx.putImageData(out, 0, 0); touch(l);
        composite(); pushHistory('Sharpen'); renderLayerList(); banner('Sharpen applied.');
      }

      function blurLayer() {
        const l = active(); if (!l) return;
        const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
        const tc = tmp.getContext('2d');
        const r = Math.max(0.5, parseFloat($('pi-blur-r').value) || 4);
        tc.filter = `blur(${r}px)`; tc.drawImage(l.canvas, 0, 0);
        l.ctx.clearRect(0,0,W,H); l.ctx.drawImage(tmp, 0, 0);
        touch(l); composite(); pushHistory('Blur'); renderLayerList(); banner('Blurred.');
      }
      function flip(horiz) {
        const l = active(); if (!l) return;
        if (l.kind === 'vector') { if (blockedLayer(l)) return; osel = l.shapes.slice(); flipObjects(horiz); return; }
        const tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
        const tc = tmp.getContext('2d');
        tc.translate(horiz ? W : 0, horiz ? 0 : H);
        tc.scale(horiz ? -1 : 1, horiz ? 1 : -1);
        tc.drawImage(l.canvas, 0, 0);
        l.ctx.setTransform(1,0,0,1,0,0);
        l.ctx.clearRect(0,0,W,H); l.ctx.drawImage(tmp, 0, 0); touch(l);
        composite(); pushHistory('Flipped layer'); renderLayerList();
      }

      // ── Whole-image operations (Image menu) ────────────────────────────────
      // Crop, trim, rotate and flip apply to every layer (and its mask) at once,
      // like Photoshop's Image menu. See remakePicture in 16b-adjust-layers.js.
      function imageCropToSelection() {
        if (!sel || !selBounds) return banner('Make a selection first, then Crop to selection.');
        const b = selBounds;
        cropToRect(b.x0, b.y0, b.x1 - b.x0 + 1, b.y1 - b.y0 + 1, 'Cropped to selection');
      }
      function imageTrim() {
        const d = flatten().getContext('2d').getImageData(0, 0, W, H).data;
        let x0 = W, y0 = H, x1 = -1, y1 = -1;
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4 + 3] > 8) {
          if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
        if (x1 < 0) return banner('The canvas is empty — nothing to trim to.');
        if (x0 === 0 && y0 === 0 && x1 === W - 1 && y1 === H - 1) return banner('No empty edges to trim.');
        cropToRect(x0, y0, x1 - x0 + 1, y1 - y0 + 1, 'Trimmed empty edges');
      }
      function imageRotate(deg) {
        const q = ((deg % 360) + 360) % 360;
        const nw = q === 180 ? W : H, nh = q === 180 ? H : W;
        remakePicture(nw, nh, (c, src) => {
          if (q === 90) { c.translate(nw, 0); c.rotate(Math.PI / 2); }
          else if (q === 270) { c.translate(0, nh); c.rotate(-Math.PI / 2); }
          else { c.translate(nw, nh); c.rotate(Math.PI); }
          c.drawImage(src, 0, 0);
        }, (x, y) => q === 90 ? { x: nw - y, y: x } : q === 270 ? { x: y, y: nh - x } : { x: nw - x, y: nh - y }, 1,
        q === 90 ? 'Turned right' : q === 270 ? 'Turned left' : 'Turned upside down', { turn: q * Math.PI / 180, bakeText: true });
      }
      function imageFlip(horiz) {
        remakePicture(W, H, (c, src) => {
          if (horiz) { c.translate(W, 0); c.scale(-1, 1); } else { c.translate(0, H); c.scale(1, -1); }
          c.drawImage(src, 0, 0);
        }, (x, y) => horiz ? { x: W - x, y } : { x, y: H - y }, 1, horiz ? 'Flipped left to right' : 'Flipped top to bottom', { mirror: true, bakeText: true });
      }
      // Grow / shrink the selection by a number of pixels (square dilate/erode,
      // done as separable passes so it stays fast on big canvases).
      function selectionModify(px) {
        if (!sel) return banner('Make a selection first.');
        const r = Math.abs(px) | 0; if (!r) return;
        const grow = px > 0;
        let a = sel, b = new Uint8Array(W * H);
        const pass = (src, dst, horiz) => {
          for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            let v = grow ? 0 : 1;
            for (let k = -r; k <= r; k++) {
              const xx = horiz ? x + k : x, yy = horiz ? y : y + k;
              const inside = xx >= 0 && yy >= 0 && xx < W && yy < H ? src[yy * W + xx] : 0;
              if (grow && inside) { v = 1; break; }
              if (!grow && !inside) { v = 0; break; }
            }
            dst[y * W + x] = v;
          }
        };
        pass(a, b, true); const c2 = new Uint8Array(W * H); pass(b, c2, false);
        selFromMask(c2); composite();
        banner((grow ? 'Grew' : 'Shrank') + ` the selection by ${r} px.`);
      }
      window.msImageOps = { crop: imageCropToSelection, trim: imageTrim, rotate: imageRotate, flip: imageFlip,
                            invertSel: () => { invertSelection(); banner('Selection inverted.'); }, modifySel: selectionModify };

      // Bring an image file in as its own layer, scaled to fit the canvas.
      function placeImage(f) {
        if (!f) return;
        // Photoshop files: import each PSD layer as its own paint layer.
        if (/\.svg$/i.test(f.name || '') || f.type === 'image/svg+xml') { placeSVG(f); return; }
        if (/\.psd$/i.test(f.name || '') || f.type === 'image/vnd.adobe.photoshop') {
          placePSD(f);
          return;
        }
        const img = new Image();
        img.onload = () => {
          const name = (f.name || 'Image').replace(/\.[^.]+$/, '');
          const l = addLayer('raster', name);
          const s = Math.min(W / img.width, H / img.height, 1);
          const dw = img.width * s, dh = img.height * s;
          l.ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
          composite(); renderLayerList(); pushHistory();
          banner(`Added "${name}" (${img.width}×${img.height}).`);
          URL.revokeObjectURL(img.src);
        };
        img.onerror = () => banner('Couldn\'t read that image — try PNG, JPG, BMP, GIF or WebP.');
        img.src = URL.createObjectURL(f);
      }

      // Import a layered Photoshop (.psd) file. Each PSD layer becomes a paint layer,
      // preserving name, opacity, blend mode and visibility. RGB / 8-bit files import
      // fully; anything the parser can't read (16/32-bit, CMYK) falls back to loading
      // the file as a single flattened image so the user still gets their artwork.
      function placePSD(f) {
        const reader = new FileReader();
        reader.onload = () => {
         try {
          let psd;
          try { psd = window.parsePSD(reader.result); }
          catch (err) {
            banner('This PSD needs flattening — importing a single combined layer.');
            placePSDFallback(f);
            return;
          }
          const layers2 = (psd.layers || []).filter(l => l.rgba && l.width > 0 && l.height > 0);
          if (!layers2.length) { placePSDFallback(f); return; }
          const base = (f.name || 'PSD').replace(/\.[^.]+$/, '');
          // PSD stores layers bottom-first; add in that order so stacking matches.
          // Build all layers directly (bypassing addLayer's per-layer composite/history)
          // so a 20-layer PSD is one undo step and one repaint, not twenty.
          exitMaskEdit();
          const scale = Math.min(W / psd.width, H / psd.height, 1);
          const ox = (W - psd.width * scale) / 2, oy = (H - psd.height * scale) / 2;
          let added = 0, lastId = null, fxImported = 0;
          layers2.forEach((pl, i) => {
            const name = pl.name || (base + ' ' + (i + 1));
            const layer = makeLayer(name, 'raster');
            const tmp = document.createElement('canvas');
            tmp.width = pl.rgba.width; tmp.height = pl.rgba.height;
            tmp.getContext('2d').putImageData(new ImageData(pl.rgba.data, pl.rgba.width, pl.rgba.height), 0, 0);
            layer.ctx.drawImage(tmp, ox + pl.left * scale, oy + pl.top * scale, pl.rgba.width * scale, pl.rgba.height * scale);
            if (typeof pl.opacity === 'number') layer.opacity = Math.max(0, Math.min(1, pl.opacity / 255));
            if (pl.blend) layer.blend = pl.blend;
            if (pl.hidden) layer.visible = false;
            // Bring across any layer effects Photoshop stored with this layer.
            // Merge onto our defaults so anything the PSD didn't specify keeps a
            // sensible value, and anything we can't read simply stays off.
            if (pl.fx) {
              const base = defaultFX();
              Object.keys(pl.fx).forEach(k => { if (base[k]) base[k] = Object.assign(base[k], pl.fx[k]); });
              layer.fx = base;
              fxImported++;
            }
            touch(layer);
            layers.push(layer);
            lastId = layer.id;
            added++;
          });
          if (lastId) activeId = lastId;
          composite(); renderLayerList(); pushHistory();
          banner(`Imported "${base}" — ${added} layer${added === 1 ? '' : 's'}` +
                 (fxImported ? `, ${fxImported} with effects` : '') + ` (${psd.width}×${psd.height}).`);
         } catch (err) {
          banner('Couldn\'t import that PSD: ' + (err && err.message || err));
          console.error('PSD import error:', err);
         }
        };
        reader.onerror = () => banner('Couldn\'t read that PSD file.');
        reader.readAsArrayBuffer(f);
      }

      // When a PSD can't be parsed as layers, browsers can't decode PSD as an image
      // either, so we can't recover a preview. Tell the user plainly.
      function placePSDFallback(f) {
        const img = new Image();
        img.onload = () => {
          const name = (f.name || 'PSD').replace(/\.[^.]+$/, '');
          const l = addLayer('raster', name);
          const s = Math.min(W / img.width, H / img.height, 1);
          l.ctx.drawImage(img, (W - img.width * s) / 2, (H - img.height * s) / 2, img.width * s, img.height * s);
          composite(); renderLayerList(); pushHistory();
          banner(`Added "${name}" as a single layer.`);
          URL.revokeObjectURL(img.src);
        };
        img.onerror = () => banner('This PSD uses a mode ModelSmith can\'t read (e.g. 16-bit or CMYK). Re-save it as 8-bit RGB, or export a PNG.');
        img.src = URL.createObjectURL(f);
      }

      // ── Flatten / export ────────────────────────────────────────────────────
      function flatten() {
        const out = document.createElement('canvas'); out.width = W; out.height = H;
        const c = out.getContext('2d');
        layers.forEach(l => drawLayerTo(c, l));       // the same as on screen, masks and all
        return out;
      }
      function downloadCanvas(cv, name) {
        cv.toBlob(b => {
          const url = URL.createObjectURL(b);
          const a = document.createElement('a');
          a.href = url; a.download = name;
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }, 'image/png');
      }

      // ── Adjustment layers ───────────────────────────────────────────────────
      // A layer with no pixels of its own that changes how everything beneath it
      // looks. The artwork is untouched, so it can be retuned or removed any time.
      // A mask, the layer's opacity and clipping all limit it.
      //
      // Each kind gives a colour matrix `m` (3 rows of r, g, b, add) and/or a
      // lookup `lut` applied to every channel.
      const clampByte = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
      const curve256 = (f) => { const t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) t[i] = f(i); return t; };
      const LUM = [0.2126, 0.7152, 0.0722];
      const ADJUST = {
        bright: { name: 'Brightness and contrast', ctl: [['b', 'Brightness', -100, 100, 0], ['c', 'Contrast', -100, 100, 0]],
          make: (p) => { const k = p.c < 0 ? 1 + p.c / 100 : 1 + p.c / 50; return { lut: curve256(v => (v - 128) * k + 128 + p.b * 1.28) }; } },
        levels: { name: 'Levels', ctl: [['b', 'Black point', 0, 254, 0], ['g', 'Midtones', 10, 300, 100, 100], ['w', 'White point', 1, 255, 255]],
          make: (p) => { const w = Math.max(p.b + 1, p.w); return { lut: curve256(v => 255 * Math.pow(Math.max(0, Math.min(1, (v - p.b) / (w - p.b))), 100 / p.g)) }; } },
        hue: { name: 'Hue and saturation', ctl: [['h', 'Hue', -180, 180, 0], ['s', 'Saturation', -100, 100, 0], ['l', 'Lightness', -100, 100, 0]],
          make: (p) => {
            const a = p.h * Math.PI / 180, c = Math.cos(a), n = Math.sin(a), [r, g, b] = LUM, s = p.s < 0 ? 1 + p.s / 100 : 1 + p.s / 50;
            const hue = [[r + c * (1 - r) - n * r, g - c * g - n * g, b - c * b + n * (1 - b)], [r - c * r + n * 0.143, g + c * (1 - g) + n * 0.140, b - c * b - n * 0.283], [r - c * r - n * (1 - r), g - c * g + n * g, b + c * (1 - b) + n * b]];
            const sat = [0, 1, 2].map(i => LUM.map((w, j) => w * (1 - s) + (i === j ? s : 0)));
            const k = 1 - Math.abs(p.l) / 100, add = p.l > 0 ? p.l * 2.55 : 0;
            return { m: sat.flatMap(row => [0, 1, 2].map(j => k * (row[0] * hue[0][j] + row[1] * hue[1][j] + row[2] * hue[2][j])).concat(add)) };
          } },
        balance: { name: 'Colour balance', ctl: [['r', 'Cyan to red', -100, 100, 0], ['g', 'Magenta to green', -100, 100, 0], ['b', 'Yellow to blue', -100, 100, 0]],
          make: (p) => ({ luts: ['r', 'g', 'b'].map(k => curve256(v => v + p[k] * 1.2 * Math.sin(Math.PI * (v / 255) * 0.8 + 0.3))) }) },
        photo: { name: 'Warm or cool filter', ctl: [['t', 'Cool to warm', -100, 100, 35]],
          make: (p) => { const t = p.t / 100; return { m: [1 + 0.18 * t, 0, 0, 0, 0, 1 + 0.03 * t, 0, 0, 0, 0, 1 - 0.3 * t, 0] }; } },
        bw: { name: 'Black and white', ctl: [['r', 'Reds', 0, 200, 40], ['g', 'Greens', 0, 200, 60], ['b', 'Blues', 0, 200, 20]],
          make: (p) => { const n = Math.max(1, p.r + p.g + p.b), k = Math.max(1, n / 120), w = [p.r / 100 / k, p.g / 100 / k, p.b / 100 / k, 0]; return { m: [...w, ...w, ...w] }; } },
        invert: { name: 'Invert', ctl: [], make: () => ({ lut: curve256(v => 255 - v) }) },
        threshold: { name: 'Threshold', ctl: [['t', 'Level', 1, 254, 128]], make: (p) => ({ m: [...LUM, 0, ...LUM, 0, ...LUM, 0], lut: curve256(v => v >= p.t ? 255 : 0) }) },
        posterise: { name: 'Posterise', ctl: [['n', 'Steps', 2, 16, 4]], make: (p) => ({ lut: curve256(v => Math.round(v / 255 * (p.n - 1)) / (p.n - 1) * 255) }) }
      };
      function addAdjustment(type) {
        if (liveText) commitText();
        const l = makeLayer(ADJUST[type].name, 'adjust');
        l.adj = { type, p: Object.fromEntries(ADJUST[type].ctl.map(c => [c[0], c[4]])) };
        if (sel) {                      // a selection becomes the adjustment's mask
          ensureMask(l); l.maskCtx.fillStyle = '#000'; l.maskCtx.fillRect(0, 0, W, H); l.maskCtx.drawImage(selMaskToCanvas(), 0, 0); l._maskRev++;
          clearSelection();
        }
        insertLayer(l); pushHistory('Added ' + ADJUST[type].name.toLowerCase());
        showPaintTab('tool', true); syncProps();
        banner(ADJUST[type].name + ' added as a layer. Change it in Properties.');
      }
      function runAdjustment(d, adj, amount, maskD, clipD) {
        const { m, lut, luts } = ADJUST[adj.type].make(adj.p), L = luts || (lut && [lut, lut, lut]);
        for (let i = 0; i < d.length; i += 4) {
          if (!d[i + 3]) continue;
          let k = amount; if (maskD) k *= maskD[i + 3] / 255; if (clipD) k *= clipD[i + 3] / 255; if (!k) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2]; let x = r, y = g, z = b;
          if (m) { x = clampByte(m[0] * r + m[1] * g + m[2] * b + m[3]); y = clampByte(m[4] * r + m[5] * g + m[6] * b + m[7]); z = clampByte(m[8] * r + m[9] * g + m[10] * b + m[11]); }
          if (L) { x = L[0][x | 0]; y = L[1][y | 0]; z = L[2][z | 0]; }
          d[i] = r + (x - r) * k; d[i + 1] = g + (y - g) * k; d[i + 2] = b + (z - b) * k;
        }
      }
      function drawAdjustment(c, l) {
        const img = c.getImageData(0, 0, W, H), base = l.clip ? clipBase(l) : null;
        if (l.clip && (!base || !effVisible(base))) return;
        const px = (cv) => cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
        runAdjustment(img.data, l.adj, effOpacity(l), l.mask ? px(maskAlpha(l)) : null, base ? px(shownPixels(base, 'adjclip')) : null);
        c.putImageData(img, 0, 0);
      }

      // ── Clipping: a layer that only shows where the one beneath it does ──────
      function clipBase(l) {
        for (let i = layers.indexOf(l) - 1; i >= 0; i--) { const b = layers[i]; if (b.kind === 'group' || b.kind === 'adjust') continue; if (!b.clip) return b; }
        return null;
      }
      function toggleClip() {
        const l = active(); if (!l || l.kind === 'group') return banner('Pick a layer, not a group.');
        if (!l.clip && !clipBase(l)) return banner('There’s no layer beneath this one to clip it to.');
        l.clip = !l.clip; composite(); renderLayerList(); pushHistory(l.clip ? 'Clipped layer' : 'Unclipped layer');
        banner(l.clip ? 'Now only shows where “' + clipBase(l).name + '” does.' : 'No longer clipped.');
      }
      function toggleLock() {
        const l = active(); if (!l) return; l.locked = !l.locked; renderLayerList(); saveSoon(); pushHistory(l.locked ? 'Locked layer' : 'Unlocked layer');
        banner(l.locked ? 'Layer locked.' : 'Layer unlocked.');
      }

      // The mask as see-through-ness: black hides, white shows. Worked out once and
      // kept until the mask changes.
      function maskAlpha(l) {
        const editing = maskEditing && l.id === maskEditLayerId;
        if (editing && drawing) l._maskRev = (l._maskRev || 0) + 1;        // show the mask change as it's painted
        if (l._maskAlphaCanvas == null || l._maskAlphaRev !== l._maskRev) {
          const ma = l._maskAlphaCanvas || (l._maskAlphaCanvas = document.createElement('canvas'));
          ma.width = W; ma.height = H;
          const x = ma.getContext('2d', { willReadFrequently: true });
          x.drawImage(editing ? l.canvas : l.mask, 0, 0);
          const img = x.getImageData(0, 0, W, H), d = img.data;
          for (let i = 0; i < d.length; i += 4) { const lum = LUM[0] * d[i] + LUM[1] * d[i + 1] + LUM[2] * d[i + 2]; d[i] = d[i + 1] = d[i + 2] = 255; d[i + 3] = lum * (d[i + 3] / 255); }
          x.putImageData(img, 0, 0); l._maskAlphaRev = l._maskRev;
        }
        return l._maskAlphaCanvas;
      }
      // A layer's pixels with its mask applied (no effects). `key` names the canvas
      // to work in, so two layers can be prepared at once.
      function shownPixels(l, key) {
        const src = maskEditing && l.id === maskEditLayerId ? l._realCanvas : l.canvas;
        if (!l.mask) return src;
        const { c, x } = fxCanvas(key);
        x.drawImage(src, 0, 0); x.globalCompositeOperation = 'destination-in'; x.drawImage(maskAlpha(l), 0, 0); x.globalCompositeOperation = 'source-over';
        return c;
      }

      // ── Changing the size of the whole picture ──────────────────────────────
      // Every layer follows: pixels, masks, shapes, text and guides. Shapes and text
      // stay editable.
      function remakePicture(nw, nh, draw, point, scale, label, opt = {}) {
        if (liveText) commitText();
        if (floatSel) dropSelection();
        if (xform) commitTransform();
        exitMaskEdit();
        const conv = (src, white) => { const t = document.createElement('canvas'); t.width = nw; t.height = nh; const c = t.getContext('2d', { willReadFrequently: true });
          if (white) { c.fillStyle = '#fff'; c.fillRect(0, 0, nw, nh); } c.imageSmoothingQuality = 'high'; draw(c, src); return t; };
        const old = layers.filter(l => l.kind !== 'group'), done = old.map(l => ({ l, canvas: conv(l.canvas), paint: l._paint && conv(l._paint), mask: l.mask && conv(l.mask, true) }));
        W = nw; H = nh; view.width = W; view.height = H; sel = null; selBounds = null; vSel = null; osel = [];
        done.forEach(({ l, canvas, paint, mask }) => {
          l.canvas = canvas; l.ctx = canvas.getContext('2d', { willReadFrequently: true }); l._paint = paint || null;
          if (mask) { l.mask = mask; l.maskCtx = mask.getContext('2d', { willReadFrequently: true }); l._maskRev = (l._maskRev || 0) + 1; }
          if (l.kind === 'vector') { l.shapes.forEach(s => {
            if (opt.mirror && /^(triangle|polygon|star)$/.test(s.type)) { const p = toPath(s); Object.keys(s).forEach(k => delete s[k]); Object.assign(s, p); }
            placeShape(s, copyOf(s), point, scale, scale, opt.turn); if (opt.mirror && s.rot) s.rot = -s.rot; if (scale !== 1) { s.width = (s.width || 2) * scale; if (s.radius) s.radius *= scale; } }); renderVector(l); }
          if (opt.bakeText) { l.texts = []; l._paint = null; }       // turned or mirrored letters can only be pixels
          else if (l.texts && l.texts.length) { l.texts.forEach(t => { const q = point(t.x, t.y); t.x = q.x; t.y = q.y; t.size *= scale; }); renderTextLayer(l); }
        });
        guides = { v: guides.v.map(v => point(v, 0).x), h: guides.h.map(v => point(0, v).y) };
        ['w', 'h'].forEach(k => { const e = $('pi-' + k), v = k === 'w' ? W : H; if (e) { e.value = v; $('pi-' + k + '-val').textContent = v + ' px'; } });
        touchAll(); fitZoom(); composite(); pushHistory(label); renderLayerList(); syncProps();
        banner(label + `. The picture is now ${W} × ${H}.`);
      }
      function cropToRect(x0, y0, w, h, label) {
        x0 = Math.round(x0); y0 = Math.round(y0); w = Math.round(w); h = Math.round(h);
        if (w < 1 || h < 1) return banner('Nothing to crop to.');
        if (w > 8192 || h > 8192) return banner('That is too big. The limit is 8192 px each way.');
        remakePicture(w, h, (c, src) => c.drawImage(src, -x0, -y0), (x, y) => ({ x: x - x0, y: y - y0 }), 1, label);
      }
      function resizeImage(nw, nh) {
        nw = Math.round(nw); nh = Math.round(nh);
        if (!(nw >= 1 && nh >= 1 && nw <= 8192 && nh <= 8192)) return banner('Use sizes from 1 to 8192 px.');
        const kx = nw / W, ky = nh / H;
        remakePicture(nw, nh, (c, src) => c.drawImage(src, 0, 0, nw, nh), (x, y) => ({ x: x * kx, y: y * ky }), Math.sqrt(kx * ky), 'Image resized');
      }

      // ── Crop tool ───────────────────────────────────────────────────────────
      let crop = null;      // { cx, cy, w, h, a: 0, drag }
      function startCrop() {
        const b = sel ? { x0: selBounds.x0, y0: selBounds.y0, x1: selBounds.x1 + 1, y1: selBounds.y1 + 1 } : { x0: 0, y0: 0, x1: W, y1: H };
        setCrop(b); if (sel) clearSelection(); drawOverlay();
      }
      function setCrop(b) { crop = { cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, w: b.x1 - b.x0, h: b.y1 - b.y0, a: 0, drag: null }; cropInfo(); }
      const cropRect = () => ({ x0: Math.round(crop.cx - crop.w / 2), y0: Math.round(crop.cy - crop.h / 2), x1: Math.round(crop.cx + crop.w / 2), y1: Math.round(crop.cy + crop.h / 2) });
      function cropInfo() { const e = $('ps-crop-size'); if (e && crop) { const r = cropRect(); e.textContent = (r.x1 - r.x0) + ' × ' + (r.y1 - r.y0) + ' px'; } }
      const cropRatio = () => { const v = $('ps-crop-ratio').value; if (v === 'free') return 0; if (v === 'same') return W / H; const [a, b] = v.split(':'); return a / b; };
      function cropShape() {        // fit the frame to the chosen shape
        const r = cropRatio(); if (!crop || !r) return;
        const k = Math.min(crop.w / r, crop.h); crop.w = k * r; crop.h = k; cropInfo(); drawOverlay();
      }
      function cropDown(e, p) { if (!crop) startCrop(); let hit = gizHit(crop, p); if (hit && hit.mode === 'move' && crop.w === W && crop.h === H) hit = null;   // still the whole picture: draw a new frame
        crop.drag = { hit: hit && hit.mode !== 'rotate' ? hit : { mode: 'new' }, p, g: { ...crop } }; drawing = true; }
      function cropMove(e, p) {
        if (!crop) return;
        const d = crop.drag; if (!d) { const h = gizHit(crop, p); setCursor(h && h.mode !== 'rotate' ? gizCursor(crop, h) : 'crosshair'); return; }
        const r = cropRatio(), q = snapPoint(p, e, d.snap || (d.snap = snapTargets()));
        if (d.hit.mode === 'move') { crop.cx = d.g.cx + p.x - d.p.x; crop.cy = d.g.cy + p.y - d.p.y; }
        else if (d.hit.mode === 'new') {
          if (Math.hypot(p.x - d.p.x, p.y - d.p.y) * zoom < 4) return;
          let w = q.x - d.p.x, h = q.y - d.p.y; const k = r || (e.shiftKey ? 1 : 0);
          if (k) { const n = Math.max(Math.abs(w) / k, Math.abs(h)); w = Math.sign(w || 1) * n * k; h = Math.sign(h || 1) * n; }
          Object.assign(crop, { cx: d.p.x + w / 2, cy: d.p.y + h / 2, w: Math.abs(w), h: Math.abs(h) });
        } else {
          const s = gizScale(d.g, d.hit.hx, d.hit.hy, q, !!r || e.shiftKey, e.altKey);
          Object.assign(crop, { cx: s.cx, cy: s.cy, w: d.g.w * Math.abs(s.kx), h: d.g.h * Math.abs(s.ky) });
          if (r && d.hit.hx * d.hit.hy === 0) { if (d.hit.hx) crop.h = crop.w / r; else crop.w = crop.h * r; }
        }
        crop.w = Math.max(1, crop.w); crop.h = Math.max(1, crop.h); cropInfo(); drawOverlay();
      }
      function cropUp() { if (crop) crop.drag = null; drawing = false; snapLines = []; drawOverlay(); }
      function applyCrop() {
        if (!crop) return; const r = cropRect(); crop = null;
        if (r.x0 || r.y0 || r.x1 !== W || r.y1 !== H) cropToRect(r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, 'Cropped');
        setTool('move');
      }
      function drawCropOverlay() {
        if (tool !== 'crop' || !crop) return;
        const s = viewSpan(), r = cropRect(), w = r.x1 - r.x0, h = r.y1 - r.y0;
        vctx.save(); vctx.beginPath(); vctx.rect(s.x0, s.y0, s.x1 - s.x0, s.y1 - s.y0); vctx.rect(r.x0, r.y0, w, h);
        vctx.fillStyle = 'rgba(12,10,9,.62)'; vctx.fill('evenodd');
        vctx.strokeStyle = 'rgba(255,255,255,.4)'; vctx.lineWidth = 1 / zoom; vctx.beginPath();
        for (const t of [1 / 3, 2 / 3]) { vctx.moveTo(r.x0 + w * t, r.y0); vctx.lineTo(r.x0 + w * t, r.y1); vctx.moveTo(r.x0, r.y0 + h * t); vctx.lineTo(r.x1, r.y0 + h * t); }
        vctx.stroke(); vctx.restore(); gizDraw(crop);
      }
      // ── Wiring ──────────────────────────────────────────────────────────────
      function wire() {
        if (!view) return;
        setupView();
        $('paint-viewport').addEventListener('dblclick', (e) => {
          if (e.target.closest('.ps-ruler')) return;
          if (tool === 'pen') finishPen(); else if (tool === 'polylasso') polyDone(); else if (tool === 'crop') applyCrop();
          else if (tool === 'vedit') pointsDouble(pos(e)); else if (tool === 'transform') endTransform(true);
          else if (tool === 'objsel' && osel.length) setTool('vedit');
        });

        buildRail();

        $('ps-tol').oninput = e => $('ps-tol-val').textContent = e.target.value + '%';
        const selAll = () => { selFromMask(new Uint8Array(W * H).fill(1)); composite(); banner('Selected the whole canvas.'); };
        const selNone = () => { clearSelection(); banner('Deselected.'); };
        $('ps-sel-all2').onclick = () => { if ((tool === 'objsel' || tool === 'vedit') && objLayer()) selectAllObjects(); else selAll(); };
        $('ps-sel-none2').onclick = selNone;
        $('ps-sel-invert').onclick = () => { invertSelection(); banner('Selection inverted.'); };
        $('ps-hard').oninput = e => $('ps-hard-val').textContent = e.target.value + '%';
        $('ps-nib').oninput = e => $('ps-nib-val').textContent = e.target.value + '°';
        // Font/size/colour changes re-render live text on the spot, so you can try
        // options against the artwork before setting it down.
        $('ps-textsize').oninput = e => {
          $('ps-textsize-val').textContent = e.target.value;
          updateLiveText({ size: parseInt(e.target.value) || 72 });
        };
        $('ps-font').onchange = e => updateLiveText({ key: e.target.value });
        // in-app text entry
        if ($('ps-text-ok')) $('ps-text-ok').onclick = acceptText;
        if ($('ps-text-cancel')) $('ps-text-cancel').onclick = closeTextPop;
        if ($('ps-text-input')) $('ps-text-input').onkeydown = (ev) => {
          ev.stopPropagation();   // don't let tool shortcuts fire while typing
          if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); acceptText(); }
          else if (ev.key === 'Escape') { ev.preventDefault(); closeTextPop(); }
        };
        // Re-run magic select live when its settings change, so the slider is
        // something you can feel rather than guess at.
        // It starts again from what was selected before the click.
        const againMagic = () => { if (tool !== 'magic' || !lastMagic) return; sel = lastMagic.was; if (sel) selFromMask(sel); magicSelect(lastMagic.x, lastMagic.y, lastMagic.op); composite(); };
        ['ps-invert', 'ps-global'].forEach(id => {
          const el = $(id);
          if (el) el.onchange = againMagic;
        });
        $('ps-tol').onchange = againMagic;
        // text: share the 3D side's font list and uploader
        syncFontList();
        $('ps-font-upload').onclick = () => {
          const b = document.getElementById('bld-text3d-upload');
          if (b) { b.click(); setTimeout(syncFontList, 1500); }
          else banner('Font upload lives on the 3D side — switch to 3D › Create › 3D Text.');
        };
        requestAnimationFrame(antsTick);

        document.querySelectorAll('#paint-tabs button[data-ptab]').forEach(b => {
          b.onclick = () => { _userPickedTab = b.dataset.ptab; showPaintTab(b.dataset.ptab); };
        });
        // Apply the starting tab once. Without this the docks keep whatever
        // visibility their markup had, so the Swatches dock appeared under Layers
        // as well as under Colour — the per-tab rule only took effect after the
        // first manual tab change.
        showPaintTab('layers');

        $('ps-size').oninput = e => {
          $('ps-size-val').textContent = e.target.value;
          toolSizes[sizeFor(tool)] = parseInt(e.target.value) || 12;
          updateLiveText({});   // shape/text previews follow the slider live
          if (sizeFor(tool) === 'shape' && objectMode()) setStyle({ width: toolSizes.shape });
        };
        $('ps-flow').oninput = e => $('ps-flow-val').textContent = e.target.value + '%';
        if ($('ps-sides')) $('ps-sides').oninput = e => {
          $('ps-sides-val').textContent = e.target.value;
          if (previewShape) drawPreview();
        };
        $('pb-space').oninput = e => $('pb-space-val').textContent = e.target.value + '%';
        document.querySelectorAll('#pb-shape .tip-btn').forEach(b => b.onclick = () => {
          document.querySelectorAll('#pb-shape .tip-btn, #pb-custom-tips .tip-btn').forEach(x => x.classList.remove('active'));
          b.classList.add('active');
          syncTipUI();
        });
        if ($('pb-angle')) $('pb-angle').oninput = e => {
          $('pb-angle-val').textContent = e.target.value + '°';
          drawTipPreviews();
        };
        // Custom brush import
        if ($('pb-import-brush') && $('pb-brush-file')) {
          $('pb-import-brush').onclick = () => $('pb-brush-file').click();
          $('pb-brush-file').onchange = e => { importBrushImages(e.target.files); e.target.value = ''; };
        }
        loadCustomBrushes();
        drawTipPreviews(); syncTipUI();
        if ($('pb-sides-mirror')) $('pb-sides-mirror').oninput = e => {
          if ($('ps-sides')) { $('ps-sides').value = e.target.value; $('ps-sides').dispatchEvent(new Event('input')); }
          if ($('pb-sides-val')) $('pb-sides-val').textContent = e.target.value;
        };
        if ($('ps-vsnap')) $('ps-vsnap').onchange = e => {
          vSnapEnabled = e.target.checked;
          banner(vSnapEnabled ? 'Angle-snap on — lines lock to 0/45/90°, boxes to square.' : 'Angle-snap off — freehand shapes.');
        };
        // ── Menu bar ──────────────────────────────────────────────────────────
        // Every 2D command, each in one place. Same menu builder as the 3D side.
        const press = (id) => () => $(id).click();
        const noObj = () => !objectMode(), twoObj = () => !objectMode() || osel.length < 2;
        const noSel = () => !sel, notRaster = () => { const l = active(); return !l || l.kind === 'group'; };
        msMenus.build('paint-menubar', 'paint', [
          { name: 'File', items: [
            { label: 'New artwork…',         icon: 'newdoc', fn: press('pf-clear') },
            { label: 'Open picture, PSD or SVG…', icon: 'import', k: 'open', fn: press('pf-open') },
            { label: 'Image from text…',     icon: 'image', fn: () => openTextToImage() },
            { sep: true },
            { label: 'Export image…',        icon: 'export', k: 'export', fn: () => openExportDialog('all') },
            { label: 'Export this layer…',   icon: 'export', adv: true, off: notRaster, fn: () => openExportDialog('layer') },
            { sep: true },
            { menulabel: 'Send to 3D' },
            { label: 'As a solid shape',         icon: 'to3d', fn: press('pf-to3d') },
            { label: 'As a flat picture',        icon: 'image', adv: true, fn: press('pf-to3d-plane') },
            { label: 'As colour on a 3D part',   icon: 'brush', adv: true, fn: press('pf-to3d-tex') }
          ]},
          { name: 'Edit', items: [
            { label: 'Undo',     icon: 'undo', k: 'undo', off: () => histIndex <= 0, fn: () => undo() },
            { label: 'Redo',     icon: 'redo', k: 'redo', off: () => histIndex >= history.length - 1, fn: () => redo() },
            { label: 'History…', icon: 'history', k: 'history', fn: () => msHistory.toggle() },
            { sep: true },
            { label: 'Cut',         icon: 'cut', k: 'cut', fn: () => copyArt(true) },
            { label: 'Copy',        icon: 'dup', k: 'copy', fn: () => copyArt(false) },
            { label: 'Copy everything visible', icon: 'dup', adv: true, fn: () => copyArt(false, true) },
            { label: 'Paste',       icon: 'paste', k: 'paste', off: () => !clip, fn: () => pasteArt() },
            { label: 'Delete selected', icon: 'trash', k: 'clear', off: () => noSel() && !objectMode(), fn: () => Keys.run.paint.clear() },
            { sep: true },
            { label: 'Fill with main colour',   icon: 'brush', k: 'fillFg', fn: () => fillPixels(fg) },
            { label: 'Fill with second colour', icon: 'brush', k: 'fillBg', adv: true, fn: () => fillPixels(bg) },
            { sep: true },
            { label: 'Reset colours to black and white', icon: 'invert', k: 'defaultColors', fn: () => Keys.run.paint.defaultColors() },
            { label: 'Swap the two colours', icon: 'flip', k: 'swapColors', fn: press('dk-swap') }
          ]},
          { name: 'Select', items: [
            { label: 'Select all',   icon: 'selall', k: 'selectAll', fn: press('ps-sel-all2') },
            { label: 'Deselect',     icon: 'desel', k: 'deselect', off: noSel, fn: press('ps-sel-none2') },
            { label: 'Invert selection', icon: 'invert', k: 'invertSel', adv: true, fn: () => msImageOps.invertSel() },
            { sep: true },
            { label: 'Grow by 4 px',   icon: 'zoomin', off: noSel, adv: true, fn: () => msImageOps.modifySel(4) },
            { label: 'Shrink by 4 px', icon: 'zoomout', off: noSel, adv: true, fn: () => msImageOps.modifySel(-4) }
          ]},
          { name: 'Image', items: [
            { label: 'Image size…',       icon: 'frame', fn: openImageSize },
            { label: 'Canvas size…',      icon: 'crop', fn: () => openCanvasSize() },
            { label: 'Crop to selection', icon: 'crop', off: noSel, fn: () => msImageOps.crop() },
            { label: 'Trim empty edges',  icon: 'crop', adv: true, fn: () => msImageOps.trim() },
            { sep: true },
            { menulabel: 'Whole picture' },
            { label: 'Turn right 90°',     icon: 'rotate', fn: () => msImageOps.rotate(90) },
            { label: 'Turn left 90°',      icon: 'rotate', fn: () => msImageOps.rotate(270) },
            { label: 'Turn upside down',   icon: 'rotate', adv: true, fn: () => msImageOps.rotate(180) },
            { label: 'Flip left to right', icon: 'flip', fn: () => msImageOps.flip(true) },
            { label: 'Flip top to bottom', icon: 'flip', fn: () => msImageOps.flip(false) }
          ]},
          { name: 'Layer', items: [
            { label: 'New layer',        icon: 'layer', k: 'newLayer', fn: press('pl-add') },
            { label: 'New vector layer', icon: 'layer', adv: true, fn: press('pl-add-vec') },
            { label: 'New group',        icon: 'group', adv: true, fn: press('pl-add-group') },
            { label: 'New QR code / barcode…', icon: 'qr', fn: () => msRevealQR2D() },
            { sep: true },
            { label: 'New adjustment layer', icon: 'adjust', items: Object.entries(ADJUST).map(([k, d]) => ({ label: d.name + ' layer', icon: 'adjust', k: { levels: 'levels', hue: 'hueSat' }[k], fn: () => addAdjustment(k) })) },
            { sep: true },
            { label: 'Duplicate, or copy selection to a layer', icon: 'dup', k: 'dupLayer', fn: () => layerViaCopy() },
            { label: 'Delete',           icon: 'trash', fn: press('pl-del') },
            { sep: true },
            { label: 'Locked',              check: () => !!(active() && active().locked), fn: () => toggleLock() },
            { label: 'Clip to layer below', k: 'clipLayer', adv: true, check: () => !!(active() && active().clip), fn: () => toggleClip() },
            { sep: true },
            { label: 'Move up',          icon: 'up', k: 'layerUp', fn: press('pl-up') },
            { label: 'Move down',        icon: 'down', k: 'layerDown', fn: press('pl-down') },
            { label: 'Flip layer left to right', icon: 'flip', adv: true, fn: press('pi-flip-h') },
            { label: 'Flip layer top to bottom', icon: 'flip', adv: true, fn: press('pi-flip-v') },
            { sep: true },
            { label: 'Effects…',         icon: 'adjust', adv: true, fn: press('fx-open') },
            { label: 'Mask',             icon: 'mask', adv: true, items: [
              { label: 'Add mask, from the selection if there is one', icon: 'mask', fn: () => addMaskFromSelection() }, { label: 'Edit mask', icon: 'brush', fn: press('pl-mask-paint') },
              { label: 'Invert mask', icon: 'invert', fn: press('pl-mask-invert') }, { label: 'Apply mask', icon: 'merge', fn: press('pl-mask-apply') },
              { label: 'Delete mask', icon: 'trash', fn: press('pl-mask-del') } ] },
            { sep: true },
            { label: 'Merge down',           icon: 'merge', k: 'mergeDown', fn: press('pl-merge') },
            { label: 'Turn shapes into pixels', icon: 'image', adv: true, fn: press('pl-rasterize') },
            { label: 'Turn text into pixels', icon: 'text', adv: true, fn: press('pl-flatten-text') }
          ]},
          { name: 'Object', items: [
            { label: 'Duplicate object', icon: 'dup', off: noObj, fn: () => duplicateObjects() },
            { label: 'Group objects',   icon: 'group', k: 'group', off: () => osel.length < 2, fn: () => groupObjects(true) },
            { label: 'Ungroup objects', icon: 'group', k: 'ungroup', off: () => !osel.some(s => s.gid), fn: () => groupObjects(false) },
            { sep: true },
            { label: 'Order', icon: 'layer', items: [
              { label: 'Bring to front', icon: 'up', off: noObj, fn: () => arrangeObjects('front') }, { label: 'Bring forward', icon: 'up', off: noObj, fn: () => arrangeObjects('up') },
              { label: 'Send backward', icon: 'down', off: noObj, fn: () => arrangeObjects('down') }, { label: 'Send to back', icon: 'down', off: noObj, fn: () => arrangeObjects('back') } ] },
            { label: 'Line up', icon: 'centre', items: [['left', 'Left edges'], ['centre', 'Centres, across'], ['right', 'Right edges'], ['top', 'Top edges'], ['middle', 'Middles, up and down'], ['bottom', 'Bottom edges']].map(([k, label]) => ({ label, icon: 'centre', fn: () => alignTo(k) })).concat([
              { sep: true }, { label: 'Space out across', icon: 'centre', adv: true, fn: () => spreadObjects(true) }, { label: 'Space out up and down', icon: 'centre', adv: true, fn: () => spreadObjects(false) } ]) },
            { label: 'Combine', icon: 'merge', items: [
              { label: 'Unite into one', icon: 'merge', off: twoObj, fn: () => combineObjects('unite') }, { label: 'Cut the front out of the back', icon: 'subtract', off: twoObj, fn: () => combineObjects('subtract') },
              { label: 'Keep only the overlap', icon: 'merge', off: twoObj, fn: () => combineObjects('intersect') }, { label: 'Leave out the overlap', icon: 'merge', off: twoObj, fn: () => combineObjects('exclude') } ] },
            { sep: true },
            { label: 'Flip object left to right', icon: 'flip', off: noObj, fn: () => flipObjects(true) },
            { label: 'Flip object top to bottom', icon: 'flip', off: noObj, fn: () => flipObjects(false) },
            { label: 'Turn into a path', icon: 'path', adv: true, off: noObj, fn: () => objectsToPaths() }
          ]},
          { name: 'Filter', items: [
            { menulabel: 'Light and colour' },
            { label: 'Brightness and colour…', icon: 'adjust', fn: () => msLayout.reveal('psub-adjust') },
            { label: 'Levels…',     icon: 'adjust', adv: true, fn: () => msLayout.reveal('psub-levels') },
            { label: 'Curves…',     icon: 'adjust', adv: true, fn: () => msLayout.reveal('psub-curves') },
            { label: 'Invert',      icon: 'invert', k: 'invertColors', fn: press('pi-invert') },
            { label: 'Greyscale',   icon: 'invert', fn: press('pi-grayscale') },
            { label: 'Sepia',       icon: 'invert', adv: true, fn: press('pi-sepia') },
            { label: 'Threshold',   icon: 'invert', adv: true, fn: press('pi-threshold') },
            { label: 'Posterise',   icon: 'invert', adv: true, fn: press('pi-posterize') },
            { sep: true },
            { menulabel: 'Style' },
            { label: 'Blur…',       icon: 'blur', fn: press('pi-blur') },
            { label: 'Sharpen',     icon: 'blur', fn: press('pi-sharpen') },
            { label: 'More styles', icon: 'views', adv: true, items: [
              { label: 'Emboss', icon: 'blur', fn: press('pi-emboss') }, { label: 'Find edges', icon: 'blur', fn: press('pi-edges') },
              { label: 'Pixelate', icon: 'views', fn: press('pi-pixelate') }, { label: 'Add noise', icon: 'blur', fn: press('pi-noise') },
              { label: 'Vignette', icon: 'blur', fn: press('pi-vignette') } ] },
            { sep: true },
            { menulabel: 'Distort' },
            { label: 'Puppet warp', icon: 'warp', adv: true, fn: press('pi-puppet') },
            { label: 'Ripple',      icon: 'warp', adv: true, fn: press('pi-ripple') }
          ]},
          { name: 'Tools', items: toolMenu },
          { name: 'View', items: () => [
            { label: 'Zoom in',       icon: 'zoomin', k: 'zoomIn', fn: press('ps-zoom-in') },
            { label: 'Zoom out',      icon: 'zoomout', k: 'zoomOut', fn: press('ps-zoom-out') },
            { label: 'Fit to screen', icon: 'frame', k: 'zoomFit', fn: press('ps-zoom-fit') },
            { sep: true },
            { label: 'Snap to guides and objects', check: () => snapOn, fn: () => toggleSnap() },
            { label: 'Clear guides', icon: 'trash', off: () => !guides.v.length && !guides.h.length, fn: () => clearGuides() },
            { sep: true },
            ...msLayout.menu('paint'),
            { sep: true },
            ...msHelpMenu()
          ]}
        ]);

        // ── Colour wheel ──────────────────────────────────────────────────────
        // A hue ring with a saturation/value square inside it, the way GIMP and
        // Photoshop's wheel picker work. Previously the only picker was a square
        // hidden inside a popover, so choosing a colour meant opening something
        // first. This sits permanently in the swatches dock.
        const wheelCv = $('dk-wheel');
        if (wheelCv) {
          const WC = wheelCv.getContext('2d', { willReadFrequently: true });
          const SZ = 200, R_OUT = 96, R_IN = 74, CX = 100, CY = 100;
          let wheelDrag = null;

          function drawWheel() {
            WC.clearRect(0, 0, SZ, SZ);
            // Hue ring, drawn as fine wedges.
            for (let a = 0; a < 360; a++) {
              const s = (a - 0.6) * Math.PI / 180, e = (a + 1.2) * Math.PI / 180;
              WC.beginPath();
              WC.arc(CX, CY, R_OUT, s, e);
              WC.arc(CX, CY, R_IN, e, s, true);
              WC.closePath();
              WC.fillStyle = 'hsl(' + a + ',100%,50%)';
              WC.fill();
            }
            // Saturation / value square inside the ring, in the current hue.
            const half = R_IN * 0.70;
            const box = { x: CX - half, y: CY - half, w: half * 2, h: half * 2 };
            const g1 = WC.createLinearGradient(box.x, 0, box.x + box.w, 0);
            g1.addColorStop(0, '#fff');
            g1.addColorStop(1, 'hsl(' + Math.round(fg.h) + ',100%,50%)');
            WC.fillStyle = g1; WC.fillRect(box.x, box.y, box.w, box.h);
            const g2 = WC.createLinearGradient(0, box.y, 0, box.y + box.h);
            g2.addColorStop(0, 'rgba(0,0,0,0)');
            g2.addColorStop(1, '#000');
            WC.fillStyle = g2; WC.fillRect(box.x, box.y, box.w, box.h);
            // Hue marker on the ring.
            const ha = fg.h * Math.PI / 180;
            const hx = CX + Math.cos(ha) * (R_IN + R_OUT) / 2;
            const hy = CY + Math.sin(ha) * (R_IN + R_OUT) / 2;
            WC.beginPath(); WC.arc(hx, hy, 6, 0, Math.PI*2);
            WC.strokeStyle = '#fff'; WC.lineWidth = 2.5; WC.stroke();
            WC.strokeStyle = '#000'; WC.lineWidth = 1; WC.stroke();
            // Marker in the square.
            const sx = box.x + fg.s * box.w;
            const sy = box.y + (1 - fg.v) * box.h;
            WC.beginPath(); WC.arc(sx, sy, 6, 0, Math.PI*2);
            WC.strokeStyle = '#fff'; WC.lineWidth = 2.5; WC.stroke();
            WC.strokeStyle = '#000'; WC.lineWidth = 1; WC.stroke();
            wheelCv._box = box;
          }
          function wheelPick(e) {
            const r = wheelCv.getBoundingClientRect();
            const x = (e.clientX - r.left) * (SZ / r.width);
            const y = (e.clientY - r.top) * (SZ / r.height);
            const dx = x - CX, dy = y - CY, dist = Math.hypot(dx, dy);
            const box = wheelCv._box;
            if (wheelDrag === 'ring' || (wheelDrag === null && dist <= R_OUT + 6 && dist >= R_IN - 6)) {
              wheelDrag = 'ring';
              let a = Math.atan2(dy, dx) * 180 / Math.PI;
              if (a < 0) a += 360;
              fg.h = a;
            } else if (wheelDrag === 'sv' || (wheelDrag === null && box &&
                       x >= box.x - 6 && x <= box.x + box.w + 6 && y >= box.y - 6 && y <= box.y + box.h + 6)) {
              wheelDrag = 'sv';
              fg.s = Math.max(0, Math.min(1, (x - box.x) / box.w));
              fg.v = Math.max(0, Math.min(1, 1 - (y - box.y) / box.h));
            } else { return; }
            syncColorUI();
            drawWheel();
            const chip = $('dk-sw-chip'); if (chip) chip.style.background = toolColor();
            const hx2 = $('dk-hex'); if (hx2) hx2.value = toolColor();
          }
          wheelCv.addEventListener('pointerdown', (e) => {
            wheelCv.setPointerCapture(e.pointerId);
            wheelDrag = null; wheelPick(e);
          });
          wheelCv.addEventListener('pointermove', (e) => { if (wheelDrag) wheelPick(e); });
          ['pointerup','pointercancel'].forEach(ev =>
            wheelCv.addEventListener(ev, () => { wheelDrag = null; }));
          const hexIn = $('dk-hex');
          if (hexIn) hexIn.oninput = () => {
            const c = fromHex(hexIn.value, fg.a);
            if (c) { fg = c; syncColorUI(); drawWheel();
              const chip = $('dk-sw-chip'); if (chip) chip.style.background = toolColor(); }
          };
          window.redrawWheel = () => {
            drawWheel();
            const chip = $('dk-sw-chip'); if (chip) chip.style.background = toolColor();
            if (hexIn && document.activeElement !== hexIn) hexIn.value = toolColor();
          };
          drawWheel();
          if (hexIn) hexIn.value = toolColor();
        }

        // ── Layer mask dialog ────────────────────────────────────────────────
        // Opens from a layer's own row. It drives the same underlying actions the
        // old Mask subsection did — those buttons still exist, hidden, so the
        // behaviour is identical and there's only one implementation of each.
        let maskDlgLayer = null;
        function drawMaskPreview() {
          const cv = $('mask-preview'); if (!cv) return;
          const x = cv.getContext('2d');
          x.clearRect(0, 0, cv.width, cv.height);
          const l = maskDlgLayer;
          if (!l || !l.mask) {
            x.fillStyle = '#22262c'; x.fillRect(0, 0, cv.width, cv.height);
            x.fillStyle = '#6a7380'; x.font = '12px sans-serif'; x.textAlign = 'center';
            x.fillText('No mask on this layer', cv.width / 2, cv.height / 2);
            return;
          }
          const s = Math.min(cv.width / W, cv.height / H);
          const dw = W * s, dh = H * s;
          x.fillStyle = '#15181d'; x.fillRect(0, 0, cv.width, cv.height);
          x.drawImage(l.mask, (cv.width - dw) / 2, (cv.height - dh) / 2, dw, dh);
        }
        function openMaskDialog(l) {
          maskDlgLayer = l;
          activeId = l.id;
          const t = $('mask-dlg-title');
          if (t) t.textContent = 'Layer mask — ' + (l.name || 'Layer');
          const hasMask = !!l.mask;
          ['mask-dlg-paint','mask-dlg-invert','mask-dlg-apply','mask-dlg-del'].forEach(id => {
            const b = $(id); if (b) b.disabled = !hasMask;
          });
          drawMaskPreview();
          $('mask-backdrop').classList.add('open');
          $('mask-dialog').classList.add('open');
        }
        function closeMaskDialog() {
          $('mask-backdrop').classList.remove('open');
          $('mask-dialog').classList.remove('open');
          maskDlgLayer = null;
        }
        window.openMaskDialog = openMaskDialog;
        const mbd = $('mask-backdrop'); if (mbd) mbd.onclick = closeMaskDialog;
        const mcl = $('mask-dlg-close'); if (mcl) mcl.onclick = closeMaskDialog;
        // Each button defers to the existing (now hidden) control, so there is
        // exactly one implementation of every mask action.
        const relay = (id, target, close) => {
          const b = $(id); if (!b) return;
          b.onclick = () => {
            const t = $(target); if (t) t.click();
            if (close) closeMaskDialog(); else { drawMaskPreview(); renderLayerList(); }
          };
        };
        relay('mask-dlg-paint',  'pl-mask-paint',  true);
        relay('mask-dlg-invert', 'pl-mask-invert', false);
        relay('mask-dlg-apply',  'pl-mask-apply',  true);
        relay('mask-dlg-del',    'pl-mask-del',    true);

        // ── Colour tab: fg/bg pair and a starting palette ────────────────────
        // Swatches start empty otherwise, which makes the panel look broken on a
        // first run. These are a neutral working set — greys plus the primaries and
        // secondaries — that anyone can paint with immediately and delete if they
        // don't want them.
        const DEFAULT_SWATCHES = [
          '#000000','#404040','#808080','#bfbfbf','#ffffff',
          '#c2895f','#8b5a3c','#e0b060',
          '#e04040','#e08040','#e0d040','#60c060','#40a0c0','#4060c0','#8040c0','#c04090'
        ];
        function syncFgBg() {
          const f = $('dk-fg-sw'), g = $('dk-bg-sw');
          if (f) f.style.background = toHex(fg);
          if (g) g.style.background = toHex(bg);
        }
        const fgSw = $('dk-fg-sw');
        if (fgSw) fgSw.onclick = () => { showPaintTab('colour'); banner('Pick the main colour with the wheel.'); };
        const bgSw = $('dk-bg-sw');
        if (bgSw) bgSw.onclick = () => {
          const t = fg; fg = bg; bg = t; syncColorUI(); syncFgBg();
          banner('Background is now the foreground.');
        };
        const swapBtn = $('dk-swap');
        if (swapBtn) swapBtn.onclick = () => {
          const t = fg; fg = bg; bg = t; syncColorUI(); syncFgBg();
        };
        window.syncFgBg = syncFgBg;
        syncFgBg();

        // ── Stacked docks: history + swatches ────────────────────────────────
        // These sit under the layer list so the three things you use together are
        // visible at once, rather than each hidden behind its own tab.
        const DOCK_KEY = 'modelsmith_docks_v1';
        // Swatches (with the colour wheel) open by default because you reach for
        // colour constantly; History starts collapsed so the wheel is visible
        // without scrolling on a laptop-height panel.
        let dockState = { history: false, swatches: true };
        try {
          const raw = localStorage.getItem(DOCK_KEY);
          if (raw) dockState = Object.assign(dockState, JSON.parse(raw));
        } catch (e) {}
        function applyDocks() {
          document.querySelectorAll('.dock').forEach(d => {
            const head = d.querySelector('.dock-head');
            if (!head) return;
            d.classList.toggle('collapsed', !dockState[head.dataset.dock]);
          });
        }
        document.querySelectorAll('.dock-head').forEach(h => {
          h.onclick = () => {
            const k = h.dataset.dock;
            dockState[k] = !dockState[k];
            applyDocks();
            try { localStorage.setItem(DOCK_KEY, JSON.stringify(dockState)); } catch (e) {}
          };
        });
        applyDocks();

        // Swatches: a saved palette that persists, shown permanently.
        const SW_KEY = 'modelsmith_paint_swatches_v1';
        let swatches = [];
        try {
          const raw = localStorage.getItem(SW_KEY);
          // No stored palette yet (rather than a deliberately emptied one) — seed it.
          swatches = raw ? JSON.parse(raw) : DEFAULT_SWATCHES.slice();
          if (!Array.isArray(swatches)) swatches = DEFAULT_SWATCHES.slice();
        } catch (e) { swatches = DEFAULT_SWATCHES.slice(); }
        function saveSwatches() {
          try { localStorage.setItem(SW_KEY, JSON.stringify(swatches.slice(0, 64))); } catch (e) {}
        }
        window.renderSwatchDock = function renderSwatchDock() {
          const grid = $('dk-sw-grid'); if (!grid) return;
          const chip = $('dk-sw-chip');
          if (chip) chip.style.background = toolColor();
          const cnt = $('dk-sw-count');
          if (cnt) cnt.textContent = swatches.length ? String(swatches.length) : '';
          grid.innerHTML = '';
          swatches.forEach((c, i) => {
            const b = document.createElement('button');
            b.className = 'dk-sw'; b.style.background = c; b.title = c;
            b.onclick = () => {
              const parsed = fromHex(c, fg.a);
              if (parsed) { fg = parsed; syncColorUI(); }
              if (window.renderSwatchDock) renderSwatchDock();
            };
            b.oncontextmenu = (e) => {
              e.preventDefault();
              swatches.splice(i, 1); saveSwatches(); renderSwatchDock();
            };
            let hold = null;
            b.addEventListener('pointerdown', () => {
              hold = setTimeout(() => { swatches.splice(i, 1); saveSwatches(); renderSwatchDock(); }, 600);
            });
            ['pointerup','pointerleave','pointercancel'].forEach(ev =>
              b.addEventListener(ev, () => { if (hold) clearTimeout(hold); hold = null; }));
            grid.appendChild(b);
          });
        };
        const swAdd = $('dk-sw-add');
        if (swAdd) swAdd.onclick = () => {
          const c = toolColor();
          if (!swatches.includes(c)) { swatches.unshift(c); saveSwatches(); }
          renderSwatchDock();
          banner('Saved ' + c + ' to swatches.');
        };
        renderSwatchDock();

        // Text warp — retunes the live text as you drag, so you can see the shape.
        const warpSel = $('ps-warp'), warpAmt = $('ps-warp-amt'), warpVal = $('ps-warp-amt-val');
        const applyWarp = (commit) => {
          if (warpVal && warpAmt) warpVal.textContent = warpAmt.value + '%';
          if (liveText) {
            if (warpSel) liveText.warp = warpSel.value;
            if (warpAmt) liveText.amount = (+warpAmt.value) / 100;
            composite();
          }
          if (commit) saveSoon();
        };
        if (warpSel) warpSel.onchange = () => applyWarp(true);
        if (warpAmt) { warpAmt.oninput = () => applyWarp(false); warpAmt.onchange = () => applyWarp(true); }

        // Clone stamp: arm the next tap to set the source point.
        window.syncCloneUI = function syncCloneUI() {
          const btn = $('ps-clone-src'), st = $('ps-clone-state');
          if (btn) { btn.classList.toggle('primary', cloneArmed); btn.textContent = cloneArmed ? 'Tap the source…' : 'Set source'; }
          if (st) st.textContent = cloneArmed ? 'tap to pick' : (cloneSrc ? 'source set' : 'no source');
        };
        if ($('ps-clone-src')) $('ps-clone-src').onclick = () => {
          cloneArmed = !cloneArmed;
          syncCloneUI();
          banner(cloneArmed ? 'Now tap the part of the image you want to clone from.' : 'Cancelled.');
        };
        if ($('ps-aspect')) $('ps-aspect').onchange = e => {
          aspectLock = e.target.checked;
          banner(aspectLock ? 'Lock ratio on — squares, circles, 45° lines. (Or hold Shift.)' : 'Lock ratio off.');
        };
        wireColor();

        $('pl-add').onclick = () => { addLayer('raster'); banner('Layer added.'); };
        // ── Layer effects dialog ──────────────────────────────────────────────
        // Schema-driven: each effect declares its controls once, and the dialog
        // builds both the sidebar list and the detail pane from this.
        const FX_SCHEMA = [
          { key:'shadow', name:'Drop shadow',
            hint:'A soft copy of the layer offset behind it.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['blur','num','Blur',0,60],['spread','num','Spread',0,20],
                 ['dx','num','Offset X',-60,60],['dy','num','Offset Y',-60,60]] },
          { key:'glowOut', name:'Outer glow',
            hint:'A halo of colour radiating outward from the edges.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['blur','num','Blur',0,60],['spread','num','Spread',0,20]] },
          { key:'innerShadow', name:'Inner shadow',
            hint:'Shading just inside the edges, so the layer looks recessed.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['blur','num','Blur',0,60],['dx','num','Offset X',-40,40],['dy','num','Offset Y',-40,40]] },
          { key:'innerGlow', name:'Inner glow',
            hint:'Light gathering just inside the edges.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['blur','num','Blur',0,60]] },
          { key:'satin', name:'Satin',
            hint:'A soft interior sheen, like light across folded fabric.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['blur','num','Blur',0,60],['dx','num','Offset X',-60,60],['dy','num','Offset Y',-60,60],
                 ['invert','check','Invert']] },
          { key:'colorOv', name:'Colour overlay',
            hint:'Floods the layer with a flat colour.',
            ctl:[['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend']] },
          { key:'gradOv', name:'Gradient overlay',
            hint:'Fills the layer with a gradient between two colours.',
            ctl:[['c1','color','From'],['c2','color','To'],['opacity','pct','Opacity'],
                 ['blend','blend','Blend'],
                 ['style','sel','Style',['linear','radial']],
                 ['angle','deg','Angle',0,360],['reverse','check','Reverse']] },
          { key:'patternOv', name:'Pattern overlay',
            hint:'Tiles a generated pattern across the layer.',
            ctl:[['kind','sel','Pattern',['checks','stripes','dots','grid','noise']],
                 ['color','color','Colour'],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['scale','num','Scale',2,80]] },
          { key:'stroke', name:'Stroke',
            hint:'An outline following the layer\u2019s edges.',
            ctl:[['fill','sel','Fill',['solid','gradient']],
                 ['color','color','Colour'],['c1','color','Gradient from'],['c2','color','Gradient to'],
                 ['angle','deg','Gradient angle',0,360],
                 ['width','num','Width',1,40],['opacity','pct','Opacity'],['blend','blend','Blend'],
                 ['align','sel','Position',['outside','inside','center']]] },
          { key:'bevel', name:'Bevel & emboss',
            hint:'Highlight and shade opposite edges to suggest relief.',
            ctl:[['depth','num','Depth',1,30],['blur','num','Soften',0,30],
                 ['angle','deg','Light angle',0,360],
                 ['light','pct','Highlight'],['shadow','pct','Shadow']] }
        ];
        const FX_BLEND_OPTS = ['normal','multiply','screen','overlay','darken','lighten',
          'color-dodge','color-burn','hard-light','soft-light','difference','exclusion',
          'hue','saturation','color','luminosity'];
        let fxSel = 'shadow';          // which effect the detail pane is showing
        let fxPreview = true;
        let fxBackup = null;           // layer fx snapshot, for Preview off

        function fxTargetLayer() {
          const l = active();
          return (l && l.kind !== 'group') ? l : null;
        }
        function ensureFX() {
          const l = fxTargetLayer(); if (!l) return null;
          if (!l.fx) l.fx = defaultFX();
          return l.fx;
        }
        // One-line description of what's switched on, for the sidebar panel.
        function fxSummaryText(l) {
          if (!l || l.kind === 'group') return 'Select a layer to add effects.';
          if (!l.fx) return 'No effects on this layer.';
          const on = FX_SCHEMA.filter(s => l.fx[s.key] && l.fx[s.key].on).map(s => s.name);
          return on.length ? '<b>' + on.length + '</b> active: ' + on.join(', ') : 'No effects on this layer.';
        }
        function syncFXPanel() {
          const el = $('fx-summary');
          const l = active();
          if (el) el.innerHTML = fxSummaryText(l);
          // Badges let you see what a layer carries without opening the sections.
          const fxb = $('fx-badge');
          if (fxb) {
            const n = (l && l.kind !== 'group' && l.fx)
              ? FX_SCHEMA.filter(s => l.fx[s.key] && l.fx[s.key].on).length : 0;
            fxb.textContent = n ? String(n) : '';
          }
          const mb = $('mask-badge');
          if (mb) mb.textContent = (l && l.kind !== 'group' && l.mask) ? 'on' : '';
        }
        _syncFX = syncFXPanel;

        // Collapsible subsections in the Layers tab. Open/closed state is
        // remembered so the panel comes back the way you left it.
        const LSUB_KEY = 'modelsmith_lsub_v1';
        let lsubState = { fx:true, mask:true, new:true, qr2d:true };
        try {
          const raw = localStorage.getItem(LSUB_KEY);
          if (raw) lsubState = Object.assign(lsubState, JSON.parse(raw));
        } catch (e) { /* corrupt or unavailable — defaults are fine */ }
        function applyLsub() {
          document.querySelectorAll('.lsub').forEach(box => {
            const head = box.querySelector('.lsub-head');
            if (!head) return;
            box.classList.toggle('open', !!lsubState[head.dataset.sub]);
          });
        }
        document.querySelectorAll('.lsub-head').forEach(head => {
          head.onclick = () => {
            const k = head.dataset.sub;
            lsubState[k] = !lsubState[k];
            applyLsub();
            try { localStorage.setItem(LSUB_KEY, JSON.stringify(lsubState)); } catch (e) {}
          };
        });
        applyLsub();

        function fxBuildList() {
          const box = $('fx-list'); if (!box) return;
          const l = fxTargetLayer();
          const f = (l && l.fx) ? l.fx : defaultFX();
          box.innerHTML = '';
          FX_SCHEMA.forEach(s => {
            const row = document.createElement('div');
            row.className = 'fx-item' + (s.key === fxSel ? ' sel' : '') + (f[s.key].on ? ' enabled' : '');
            const cb = document.createElement('input');
            cb.type = 'checkbox'; cb.checked = !!f[s.key].on;
            cb.onclick = (ev) => {
              ev.stopPropagation();
              const fx = ensureFX(); if (!fx) return;
              fx[s.key].on = cb.checked;
              fxSel = s.key;
              fxBuildList(); fxBuildDetail(); composite(); syncFXPanel();
              pushHistory(); saveSoon();
            };
            const nm = document.createElement('span');
            nm.className = 'fx-item-name'; nm.textContent = s.name;
            row.append(cb, nm);
            row.onclick = () => { fxSel = s.key; fxBuildList(); fxBuildDetail(); };
            box.appendChild(row);
          });
        }

        // Live preview of the active layer with its effects applied. Mirrors the
        // mask dialog's preview: you can see the result while tuning, instead of
        // closing the dialog to check and reopening to adjust.
        function fxDrawPreview() {
          const cv = document.getElementById('fx-preview-canvas');
          if (!cv) return;
          const x = cv.getContext('2d');
          const l = active();
          x.clearRect(0, 0, cv.width, cv.height);
          // Checkerboard so transparency reads as transparency.
          const sq = 10;
          for (let yy = 0; yy < cv.height; yy += sq) for (let xx = 0; xx < cv.width; xx += sq) {
            x.fillStyle = (((xx + yy) / sq) % 2) ? '#23272d' : '#2b3038';
            x.fillRect(xx, yy, sq, sq);
          }
          if (!l || l.kind === 'group') return;
          try {
            // renderLayerWithFX gives the layer exactly as it composites, so the
            // preview can't drift from the real result.
            const full = renderLayerWithFX(l, l.canvas);
            const s = Math.min(cv.width / W, cv.height / H);
            const dw = W * s, dh = H * s;
            x.drawImage(full, (cv.width - dw) / 2, (cv.height - dh) / 2, dw, dh);
          } catch (e) { /* preview is optional — never let it break the dialog */ }
        }
        window.fxDrawPreview = fxDrawPreview;

        function fxBuildDetail() {
          // Any rebuild of the detail pane means something changed — keep the
          // preview in step.
          setTimeout(() => { if (window.fxDrawPreview) fxDrawPreview(); }, 0);
          const box = $('fx-detail'); if (!box) return;
          const schema = FX_SCHEMA.find(s => s.key === fxSel) || FX_SCHEMA[0];
          const l = fxTargetLayer();
          box.innerHTML = '';
          const t = document.createElement('div');
          t.className = 'fx-detail-title'; t.textContent = schema.name;
          const h = document.createElement('div');
          h.className = 'fx-detail-hint'; h.textContent = schema.hint;
          box.append(t, h);
          if (!l) {
            const n = document.createElement('div');
            n.className = 'fx-off-note'; n.textContent = 'Select a layer first — groups can\u2019t take effects.';
            box.appendChild(n); return;
          }
          const f = l.fx || defaultFX();
          if (!f[schema.key].on) {
            const n = document.createElement('div');
            n.className = 'fx-off-note';
            n.textContent = 'This effect is off. Tick it in the list to switch it on — the settings below still apply once it is.';
            box.appendChild(n);
          }
          schema.ctl.forEach(([key, type, label, a, b]) => {
            // hide gradient-only stroke fields when the stroke is a flat colour
            if (schema.key === 'stroke') {
              const isGrad = f.stroke.fill === 'gradient';
              if (!isGrad && (key === 'c1' || key === 'c2' || key === 'angle')) return;
              if (isGrad && key === 'color') return;
            }
            const row = document.createElement('div');
            row.className = 'fx-row';
            const lab = document.createElement('span'); lab.textContent = label;
            row.appendChild(lab);
            let input;
            const commit = (live) => {
              const fx = ensureFX(); if (!fx) return;
              let v;
              if (type === 'check') v = input.checked;
              else if (type === 'color' || type === 'sel' || type === 'blend') v = input.value;
              else if (type === 'pct') v = (+input.value) / 100;
              else v = +input.value;
              fx[schema.key][key] = v;
              if (valEl) valEl.textContent = type === 'pct' ? Math.round(v*100) + '%'
                : type === 'deg' ? v + '\u00b0' : v;
              if (fxPreview) composite();
              // Refresh the dialog preview on EVERY change, not just on commit —
              // it was previously inside the !live branch, so dragging a slider
              // updated the canvas behind the dialog but left the preview stale
              // until you let go.
              if (window.fxDrawPreview) fxDrawPreview();
              if (!live) { pushHistory(); saveSoon(); syncFXPanel();
                if (schema.key === 'stroke' && key === 'fill') fxBuildDetail(); }
            };
            let valEl = null;
            if (type === 'color') {
              input = document.createElement('input'); input.type = 'color';
              input.value = f[schema.key][key];
              input.oninput = () => commit(true); input.onchange = () => commit(false);
              row.appendChild(input);
            } else if (type === 'check') {
              input = document.createElement('input'); input.type = 'checkbox';
              input.checked = !!f[schema.key][key];
              input.onchange = () => commit(false);
              row.appendChild(input);
            } else if (type === 'sel' || type === 'blend') {
              input = document.createElement('select'); input.className = 'hud-select';
              (type === 'blend' ? FX_BLEND_OPTS : a).forEach(o => {
                const op = document.createElement('option');
                op.value = o; op.textContent = o.charAt(0).toUpperCase() + o.slice(1).replace(/-/g,' ');
                input.appendChild(op);
              });
              input.value = f[schema.key][key];
              input.onchange = () => commit(false);
              row.appendChild(input);
            } else {
              // numeric: value readout above a full-width slider
              valEl = document.createElement('span');
              valEl.className = 'val';
              const v0 = f[schema.key][key];
              valEl.textContent = type === 'pct' ? Math.round(v0*100) + '%'
                : type === 'deg' ? v0 + '\u00b0' : v0;
              row.appendChild(valEl);
              box.appendChild(row);
              input = document.createElement('input');
              input.type = 'range';
              input.min = type === 'pct' ? 0 : a;
              input.max = type === 'pct' ? 100 : b;
              input.step = type === 'deg' ? 5 : 1;
              input.value = type === 'pct' ? Math.round(v0*100) : v0;
              input.oninput = () => commit(true);
              input.onchange = () => commit(false);
              box.appendChild(input);
              return;
            }
            box.appendChild(row);
          });
        }

        function fxOpenDialog() {
          const l = fxTargetLayer();
          if (!l) return banner('Select a layer first — groups can\u2019t take effects.');
          fxBackup = l.fx ? JSON.parse(JSON.stringify(l.fx)) : null;
          $('fx-dlg-layer').textContent = l.name || '';
          $('fx-backdrop').classList.add('open');
          $('fx-dialog').classList.add('open');
          fxBuildList(); fxBuildDetail();
          if (window.fxDrawPreview) fxDrawPreview();
        }
        function fxCloseDialog() {
          $('fx-backdrop').classList.remove('open');
          $('fx-dialog').classList.remove('open');
          fxBackup = null;
          composite(); syncFXPanel();
        }
        $('fx-open').onclick = fxOpenDialog;
        $('fx-close').onclick = fxCloseDialog;
        $('fx-done').onclick = fxCloseDialog;
        $('fx-backdrop').onclick = fxCloseDialog;
        $('fx-preview').onchange = (e) => {
          fxPreview = e.target.checked;
          const l = fxTargetLayer(); if (!l) return;
          if (!fxPreview) { l._fxHold = l.fx; l.fx = null; }
          else if (l._fxHold !== undefined) { l.fx = l._fxHold; delete l._fxHold; }
          composite();
        };
        $('fx-reset').onclick = () => {
          const fx = ensureFX(); if (!fx) return;
          const fresh = defaultFX();
          fx[fxSel] = fresh[fxSel];
          fxBuildList(); fxBuildDetail(); composite(); syncFXPanel(); pushHistory(); saveSoon();
          banner('Reset ' + (FX_SCHEMA.find(s=>s.key===fxSel)||{}).name + '.');
        };
        $('fx-clear').onclick = () => {
          const l = fxTargetLayer();
          if (!l) return banner('Select a layer first.');
          l.fx = null;
          syncFXPanel(); composite(); renderLayerList();
          if ($('fx-dialog').classList.contains('open')) { fxBuildList(); fxBuildDetail(); }
          pushHistory(); saveSoon();
          banner('Effects cleared.');
        };
        $('fx-rasterize').onclick = () => {
          const l = fxTargetLayer();
          if (!l) return banner('Select a layer first.');
          if (!fxActive(l)) return banner('No effects to bake in.');
          const baked = renderLayerWithFX(l, l.canvas);
          const keep = document.createElement('canvas');
          keep.width = W; keep.height = H;
          keep.getContext('2d').drawImage(baked, 0, 0);
          l.ctx.setTransform(1,0,0,1,0,0);
          l.ctx.globalAlpha = 1; l.ctx.globalCompositeOperation = 'source-over';
          l.ctx.clearRect(0,0,W,H);
          l.ctx.drawImage(keep, 0, 0);
          l.fx = null; touch(l);
          fxBuildList(); fxBuildDetail();
          syncFXPanel(); composite(); renderLayerList(); pushHistory(); saveSoon();
          banner('Effects baked into the layer.');
        };


        $('pl-add-group').onclick = () => {
          // Insert a group header just above the active layer, and drop that layer in.
          const g = makeGroup('Group');
          const l = active();
          let idx = layers.findIndex(x => x.id === activeId);
          if (idx < 0) idx = layers.length - 1;
          // header sits just after the active layer in the array (= above it in display)
          layers.splice(idx + 1, 0, g);
          if (l && l.kind !== 'group') l.groupId = g.id;
          activeId = g.id;
          renderLayerList(); composite(); pushHistory(); banner('Group added.');
        };
        $('pl-add-vec').onclick = () => { addLayer('vector', 'Vector ' + layerSeq); banner('Vector layer added — draw shapes, then edit their points.'); };
        $('pl-rasterize').onclick = () => {
          const l = active();
          if (!l) return;
          if (l.kind !== 'vector') return banner('That layer is already pixels.');
          l.kind = 'raster'; l.shapes = [];
          vSel = null; renderLayerList(); composite(); pushHistory();
          banner('Vector layer baked into pixels.');
        };
        if ($('pl-mask-add')) $('pl-mask-add').onclick = addMaskFromSelection;
        if ($('pl-mask-paint')) $('pl-mask-paint').onclick = toggleMaskPaint;
        if ($('pl-mask-invert')) $('pl-mask-invert').onclick = invertMask;
        if ($('pl-mask-apply')) $('pl-mask-apply').onclick = applyMask;
        if ($('pl-mask-del')) $('pl-mask-del').onclick = deleteMask;
        $('pt-commit').onclick = () => endTransform(true);
        $('pt-cancel').onclick = () => endTransform(false);
        wireProps(); wireClipboard();
        if ($('pl-flatten-text')) $('pl-flatten-text').onclick = () => {
          const l = active();
          if (!l || !l.texts || !l.texts.length) return banner('No editable text on this layer.');
          // the canvas already shows paint+text; just drop the editable objects and
          // the paint-base so it becomes ordinary pixels
          l.texts = []; l._paint = null;
          touch(l); pushHistory('Flattened text'); renderLayerList();
          banner('Text baked into pixels — no longer editable.');
        };
        $('pl-dup').onclick = () => {
          const l = active(); if (!l) return;
          if (l.kind === 'group') return banner('Select a layer to duplicate, not a group.');
          exitMaskEdit();
          const n = makeLayer(l.name + ' copy', l.kind); layers.splice(layers.indexOf(l) + 1, 0, n); activeId = n.id;
          // Everything the layer has: text, mask, effects and adjustment too.
          n.ctx.drawImage(l.texts && l.texts.length && l._paint ? l._paint : l.canvas, 0, 0);
          n.shapes = copyOf(l.shapes) || []; regroup(n.shapes); n.texts = copyOf(l.texts) || []; if (n.texts.length) renderTextLayer(n);
          n.blend = l.blend; n.opacity = l.opacity; n.groupId = l.groupId || null; n.clip = !!l.clip; n.adj = copyOf(l.adj) || null; n.fx = copyOf(l.fx) || null;
          if (l.mask) { ensureMask(n); n.maskCtx.drawImage(l.mask, 0, 0); n._maskRev++; }
          composite(); renderLayerList(); pushHistory();
        };
        $('pl-del').onclick = () => {
          const cur = active();
          if (cur && blockedLayer(cur)) return;
          exitMaskEdit();
          if (xform) cancelTransform();
          const i = layers.findIndex(l => l.id === activeId);
          if (i < 0) return;
          if (cur && cur.kind === 'group') {
            // Deleting a group removes the folder but keeps its layers, ungrouped.
            layers.forEach(x => { if (x.groupId === cur.id) x.groupId = null; });
            layers.splice(i, 1);
            const nextReal = layers.find(x => x.kind !== 'group');
            activeId = nextReal ? nextReal.id : (layers[0] && layers[0].id);
            composite(); renderLayerList(); pushHistory(); banner('Group removed; layers kept.');
            return;
          }
          const realLayers = layers.filter(l => l.kind !== 'group');
          if (realLayers.length <= 1) return banner('Keep at least one layer.');
          layers.splice(i, 1);
          // pick a neighbouring real layer as active
          let ni = Math.max(0, i - 1);
          while (ni < layers.length && layers[ni].kind === 'group') ni++;
          if (ni >= layers.length) { ni = layers.length - 1; while (ni >= 0 && layers[ni].kind === 'group') ni--; }
          activeId = layers[ni] ? layers[ni].id : (layers[0] && layers[0].id);
          composite(); renderLayerList(); pushHistory();
        };
        $('pl-up').onclick = () => {
          const i = layers.findIndex(l => l.id === activeId);
          if (i < layers.length - 1) { [layers[i], layers[i+1]] = [layers[i+1], layers[i]]; composite(); renderLayerList(); pushHistory(); }
        };
        $('pl-down').onclick = () => {
          const i = layers.findIndex(l => l.id === activeId);
          if (i > 0) { [layers[i], layers[i-1]] = [layers[i-1], layers[i]]; composite(); renderLayerList(); pushHistory(); }
        };
        $('pl-merge').onclick = () => {
          const cur = active();
          if (cur && cur.kind === 'group') return banner('Select a layer to merge, not a group.');
          const i = layers.findIndex(l => l.id === activeId);
          if (i <= 0) return banner('Nothing below to merge into.');
          const top = layers[i], below = layers[i-1];
          if (below.kind === 'group') return banner('Can\'t merge into a group header.');
          if (blockedLayer(top) || blockedLayer(below)) return;
          if (below.kind === 'adjust') return banner('There’s an adjustment layer underneath. Move this layer below it first.');
          exitMaskEdit();
          if (top.kind === 'vector' && below.kind === 'vector' && !top.mask && !top.fx && !top.clip && top.opacity === 1 && top.blend === 'source-over') {
            below.shapes.push(...top.shapes); renderVector(below); layers.splice(i, 1); activeId = below.id; osel = [];
            composite(); renderLayerList(); pushHistory('Merged down'); return banner('Merged. The shapes are still editable.');
          }
          below.ctx.save(); drawLayerTo(below.ctx, top); touch(below); below.texts = []; below._paint = null;     // as it looked, mask and effects included
          below.ctx.restore();
          if (below.kind === 'vector') { below.kind = 'raster'; below.shapes = []; }
          layers.splice(i, 1); activeId = below.id;
          composite(); renderLayerList(); pushHistory(); banner('Merged down.');
        };
        $('pl-blend').onchange = e => { const l = active(); if (l) { l.blend = e.target.value; composite(); saveSoon(); } };
        $('pl-opacity').oninput = e => {
          const l = active(); if (!l) return;
          l.opacity = (parseInt(e.target.value) || 0) / 100;
          $('pl-op-val').textContent = e.target.value + '%';
          composite(); saveSoon();
        };

        $('pi-w').oninput = e => $('pi-w-val').textContent = e.target.value + ' px';
        $('pi-h').oninput = e => $('pi-h-val').textContent = e.target.value + ' px';
        $('pi-bright').oninput = e => $('pi-bright-val').textContent = e.target.value;
        $('pi-contrast').oninput = e => $('pi-contrast-val').textContent = e.target.value;
        $('pi-sat').oninput = e => $('pi-sat-val').textContent = e.target.value;
        $('pi-resize').onclick = () => {
          const nw = parseInt($('pi-w').value), nh = parseInt($('pi-h').value);
          cropToRect(0, 0, nw, nh, 'Canvas resized');
        };
        $('pi-apply-adjust').onclick = () => onPixels(applyAdjust);
        $('pi-blur').onclick = () => openToolDialog('psub-blur', 'Blur', 'pi-blur-go', 'Blur');
        $('pi-blur-go').onclick = () => onPixels(blurLayer);
        $('pi-flip-h').onclick = () => flip(true);
        $('pi-flip-v').onclick = () => flip(false);
        // hue slider label
        if ($('pi-hue')) $('pi-hue').oninput = e => { $('pi-hue-val').textContent = e.target.value + '°'; };
        // levels
        if ($('pi-lvl-black')) $('pi-lvl-black').oninput = e => { $('pi-lvl-black-val').textContent = e.target.value; };
        if ($('pi-lvl-white')) $('pi-lvl-white').oninput = e => { $('pi-lvl-white-val').textContent = e.target.value; };
        if ($('pi-lvl-gamma')) $('pi-lvl-gamma').oninput = e => { $('pi-lvl-gamma-val').textContent = (e.target.value/100).toFixed(2); };
        if ($('pi-apply-levels')) $('pi-apply-levels').onclick = () => onPixels(applyLevels);
        // curves
        if ($('pi-apply-curve')) $('pi-apply-curve').onclick = () => onPixels(applyCurve);
        if ($('pi-curve-reset')) $('pi-curve-reset').onclick = () => { curvePts = [{x:0,y:0},{x:1,y:1}]; drawCurveEditor(); };
        wireCurveEditor();
        drawCurveEditor();
        // filters
        if ($('pi-invert')) $('pi-invert').onclick = () => onPixels(invertLayer);
        if ($('pi-threshold')) $('pi-threshold').onclick = () => onPixels(thresholdLayer);
        if ($('pi-posterize')) $('pi-posterize').onclick = () => onPixels(posterizeLayer);
        if ($('pi-sharpen')) $('pi-sharpen').onclick = () => onPixels(sharpenLayer);
        if ($('pi-grayscale')) $('pi-grayscale').onclick = () => onPixels(grayscaleLayer);
        if ($('pi-sepia'))    $('pi-sepia').onclick = () => onPixels(filterSepia);
        if ($('pi-emboss'))   $('pi-emboss').onclick = () => onPixels(filterEmboss);
        if ($('pi-edges'))    $('pi-edges').onclick = () => onPixels(filterEdges);
        if ($('pi-noise'))    $('pi-noise').onclick = () => onPixels(filterNoise);
        if ($('pi-pixelate')) $('pi-pixelate').onclick = () => onPixels(filterPixelate);
        if ($('pi-vignette')) $('pi-vignette').onclick = () => onPixels(filterVignette);
        if ($('pi-ripple'))   $('pi-ripple').onclick = () => onPixels(filterRipple);
        if ($('pi-puppet'))   $('pi-puppet').onclick = () => { if (pixelLayer()) puppetBegin(); };

        $('ps-zoom-in').onclick = () => zoomTo(zoom * 1.25);
        $('ps-zoom-out').onclick = () => zoomTo(zoom / 1.25);
        $('ps-zoom-fit').onclick = fitZoom;
        $('ps-zoom-val').onclick = () => zoomTo(1);

        // files
        const fileIn = document.createElement('input');
        fileIn.type = 'file';
        fileIn.accept = 'image/png,image/jpeg,image/jpg,image/bmp,image/gif,image/webp,.psd,.svg,image/vnd.adobe.photoshop,image/*';
        fileIn.multiple = true;
        fileIn.style.display = 'none';
        document.body.appendChild(fileIn);
        $('pf-open').onclick = () => fileIn.click();
        const plImport = $('pl-import');
        if (plImport) plImport.onclick = () => fileIn.click();
        fileIn.onchange = () => { [...fileIn.files].forEach(placeImage); fileIn.value = ''; };

        // Drag an image straight onto the canvas, or paste one from the clipboard.
        const vp = $('paint-viewport');
        if (vp) {
          ['dragenter', 'dragover'].forEach(ev => vp.addEventListener(ev, e => {
            e.preventDefault(); vp.classList.add('drop-hot');
          }));
          ['dragleave', 'drop'].forEach(ev => vp.addEventListener(ev, e => {
            e.preventDefault(); vp.classList.remove('drop-hot');
          }));
          vp.addEventListener('drop', e => {
            const fs = [...(e.dataTransfer.files || [])].filter(f => /^image\//.test(f.type) || /\.(psd|svg)$/i.test(f.name));
            if (fs.length) fs.forEach(placeImage);
            else banner('That file type isn\'t an image.');
          });
        }
        // Export: name + format. JPG has no alpha, so transparent areas are flattened
        // onto white rather than turning black, which is what the raw encoder would do.
        function exportFormat() {
          const f = ($('pf-format') && $('pf-format').value) || 'png';
          const q = (parseInt($('pf-quality') ? $('pf-quality').value : 92) || 92) / 100;
          const mime = f === 'png' ? 'image/png' : f === 'webp' ? 'image/webp' : 'image/jpeg';
          return { ext: f, mime, q };
        }
        function exportName(fallback) {
          let n = ($('pf-name') && $('pf-name').value || '').trim() || fallback;
          n = n.replace(/[\\/:*?"<>|]+/g, '-').replace(/\.(png|jpe?g|webp)$/i, '');
          return n || fallback;
        }
        function flattenFor(cv, mime) {
          if (mime !== 'image/jpeg') return cv;
          const out = document.createElement('canvas');
          out.width = cv.width; out.height = cv.height;
          const g = out.getContext('2d');
          g.fillStyle = '#fff'; g.fillRect(0, 0, out.width, out.height);
          g.drawImage(cv, 0, 0);
          return out;
        }
      // ── PSD export ──────────────────────────────────────────────────────────
      // PNG/JPG flatten everything, so a multi-layer document loses its structure
      // the moment it leaves the app. This writes a real .psd with each layer kept
      // separate, so work can continue in Photoshop, Affinity, GIMP or Krita.
      //
      // Format notes: PSD is big-endian throughout. Channel data is written
      // uncompressed (compression 0) — larger files than RLE, but simple and hard
      // to get subtly wrong. Layers are stored bottom-up, matching our own order.
      //
      // The buffer is sized EXACTLY up front. An earlier version grew by doubling
      // and blew up on allocation: a 1024x1024 document is 1MB per channel, and
      // four channels per layer adds up fast enough that repeated doubling asks
      // for far more memory than the file actually needs.
      function psdExport(name) {
        const src = layers.filter(l => l.kind !== 'group' && l.kind !== 'adjust' && l.canvas);
        if (!src.length) throw new Error('there are no layers to export');
        const n = W * H;

        // Pull every layer's channels first — needed for sizing and for writing.
        const planes = src.map(l => {
          const d = shownPixels(l, 'psd').getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
          const a = new Uint8Array(n), r = new Uint8Array(n), g = new Uint8Array(n), b = new Uint8Array(n);
          for (let i = 0; i < n; i++) {
            r[i] = d[i*4]; g[i] = d[i*4+1]; b[i] = d[i*4+2]; a[i] = d[i*4+3];
          }
          return { r, g, b, a, layer: l };
        });

        const names = planes.map(p => (p.layer.name || 'Layer').slice(0, 255));
        // Per layer: 16 bounds + 2 channel count + 4*6 channel info + 12 blend
        //            + 4 extra-length + 8 (mask+ranges) + padded name
        const nameLen = (s) => { let L = 1 + s.length; while (L % 4) L++; return L; };
        let recLen = 2;
        planes.forEach((p, k) => { recLen += 16 + 2 + 24 + 12 + 4 + 8 + nameLen(names[k]); });
        const chanLen = planes.length * 4 * (2 + n);
        const layerInfoLen = recLen + chanLen;
        const pad = (layerInfoLen % 2) ? 1 : 0;
        const total = 26 + 4 + 4                    // header + colour mode + resources
                    + 4 + 4 + layerInfoLen + pad + 4 // layer & mask section
                    + 2 + 3 * n;                     // composite
        const buf = new Uint8Array(total);
        let len = 0;
        const u8  = (v) => { buf[len++] = v & 0xff; };
        const u16 = (v) => { u8(v >> 8); u8(v); };
        const u32 = (v) => { u8(v >>> 24); u8(v >>> 16); u8(v >>> 8); u8(v); };
        const str = (s) => { for (let i = 0; i < s.length; i++) u8(s.charCodeAt(i)); };
        const blob = (arr) => { buf.set(arr, len); len += arr.length; };

        // ── Header ──
        str('8BPS'); u16(1); for (let i = 0; i < 6; i++) u8(0);
        u16(3); u32(H); u32(W); u16(8); u16(3);
        u32(0);                     // colour mode data
        u32(0);                     // image resources

        // ── Layer & mask information ──
        u32(4 + layerInfoLen + pad + 4);
        u32(layerInfoLen + pad);
        u16(planes.length);
        planes.forEach((p, k) => {
          u32(0); u32(0); u32(H); u32(W);         // bounds: the full canvas
          u16(4);                                  // channels: A,R,G,B
          [0xffff, 0, 1, 2].forEach(id => { u16(id); u32(2 + n); });
          str('8BIM');
          str(psdBlendKey(p.layer.blend));
          u8(Math.round((p.layer.opacity != null ? p.layer.opacity : 1) * 255));
          u8(p.layer.clip ? 1 : 0);                // clipping
          u8(p.layer.visible === false ? 2 : 0);   // flags: bit 1 = hidden
          u8(0);                                   // filler
          const nm = names[k];
          u32(8 + nameLen(nm));                    // extra data length
          u32(0);                                  // layer mask data
          u32(0);                                  // blending ranges
          const at = len;
          u8(nm.length); str(nm);
          while ((len - at) % 4) u8(0);
        });
        // Channel data, in the order the records declared it.
        planes.forEach(p => {
          [p.a, p.r, p.g, p.b].forEach(ch => { u16(0); blob(ch); });
        });
        if (pad) u8(0);
        u32(0);                                    // global layer mask info

        // ── Composite (what apps show before parsing layers) ──
        const flat = flatten();
        const fd = flat.getContext('2d').getImageData(0, 0, W, H).data;
        u16(0);
        for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) u8(fd[i*4 + c]);
        return buf.subarray(0, len);
      }

      // Map our CSS blend names onto PSD's four-character keys.
      function psdBlendKey(b) {
        const m = { 'source-over':'norm', 'normal':'norm', 'multiply':'mul ', 'screen':'scrn',
          'overlay':'over', 'darken':'dark', 'lighten':'lite', 'color-dodge':'div ',
          'color-burn':'idiv', 'hard-light':'hLit', 'soft-light':'sLit', 'difference':'diff',
          'exclusion':'smud', 'hue':'hue ', 'saturation':'sat ', 'color':'colr', 'luminosity':'lum ' };
        return m[b] || 'norm';
      }

        function doExport(cv, fallback) {
          const { ext, mime, q } = exportFormat();
          const src = flattenFor(cv, mime);
          const url = src.toDataURL(mime, (mime === 'image/jpeg' || mime === 'image/webp') ? q : undefined);
          const a = document.createElement('a');
          a.href = url; a.download = `${exportName(fallback)}.${ext}`;
          document.body.appendChild(a); a.click(); a.remove();
          banner(`Exported ${a.download}.`);
        }
        if ($('pf-format')) $('pf-format').onchange = e => {
          const row = $('pf-quality-row');
          if (row) row.style.display = e.target.value === 'png' ? 'none' : '';   // quality applies to jpg/webp
        };
        if ($('pf-quality')) $('pf-quality').oninput = e => $('pf-quality-val').textContent = e.target.value;
        // ── Canvas size dialog ────────────────────────────────────────────────
        // Width/height lived at the top of the Image tab, above a long column of
        // adjustments — so changing canvas size meant scrolling past filters you
        // weren't using. It's a document-level setting, so it belongs with Edit.
        // Drives the existing resize control, so one implementation.
        function openCanvasSize() {
          const w = $('pi-w'), h = $('pi-h');
          if (w && $('cs-w')) { $('cs-w').value = w.value; $('cs-w-val').textContent = w.value + ' px'; }
          if (h && $('cs-h')) { $('cs-h').value = h.value; $('cs-h-val').textContent = h.value + ' px'; }
          $('cs-backdrop').classList.add('open');
          $('cs-dialog').classList.add('open');
        }
        function closeCanvasSize() {
          $('cs-backdrop').classList.remove('open');
          $('cs-dialog').classList.remove('open');
        }
        window.openCanvasSize = openCanvasSize;
        ['cs-w','cs-h'].forEach(id => {
          const el = $(id); if (!el) return;
          el.oninput = () => { $(id + '-val').textContent = el.value + ' px'; };
        });
        document.querySelectorAll('[data-cspreset]').forEach(b => {
          b.onclick = () => {
            const [pw, ph] = b.dataset.cspreset.split(',');
            $('cs-w').value = pw; $('cs-w-val').textContent = pw + ' px';
            $('cs-h').value = ph; $('cs-h-val').textContent = ph + ' px';
          };
        });
        if ($('cs-close'))  $('cs-close').onclick = closeCanvasSize;
        if ($('cs-cancel')) $('cs-cancel').onclick = closeCanvasSize;
        if ($('cs-backdrop')) $('cs-backdrop').onclick = closeCanvasSize;
        if ($('cs-go')) $('cs-go').onclick = () => {
          const w = $('pi-w'), h = $('pi-h');
          if (w) { w.value = $('cs-w').value; if (w.oninput) w.oninput({ target: w }); }
          if (h) { h.value = $('cs-h').value; if (h.oninput) h.oninput({ target: h }); }
          closeCanvasSize();
          const r = $('pi-resize'); if (r) r.click();
        };

        // ── Export dialog ─────────────────────────────────────────────────────
        // Name and format used to live in the Files panel while the export button
        // was in the File menu, so you had to visit two places to change one
        // thing. This asks for both at the point you export. It writes the values
        // through to the existing Files-panel controls and then triggers the same
        // doExport path, so there's still one implementation of the export itself.
        let expScope = 'all';
        function expSyncExt() {
          const f = $('exp-format');
          const ext = f ? f.value : 'png';
          const e = $('exp-ext'); if (e) e.textContent = '.' + ext;
          const row = $('exp-quality-row');
          // Quality is a lossy-format idea; PNG and PSD are both lossless.
          if (row) row.style.display = /^(png|psd|svg)$/.test(ext) ? 'none' : '';
          // A PSD is the whole layered document by definition, so the scope
          // toggle would be meaningless.
          const scope = $('exp-scope');
          if (scope) scope.style.display = (ext === 'psd') ? 'none' : '';
        }
        function openExportDialog(scope) {
          expScope = scope || 'all';
          document.querySelectorAll('#exp-scope .toggle-btn').forEach(b =>
            b.classList.toggle('active', b.dataset.scope === expScope));
          // Seed from the panel so the dialog reflects whatever is already set.
          const pf = $('pf-format'), pn = $('pf-name'), pq = $('pf-quality');
          if (pf && $('exp-format')) $('exp-format').value = (pf.value === 'jpeg') ? 'jpg' : pf.value;
          if (pq && $('exp-quality')) { $('exp-quality').value = pq.value; $('exp-quality-val').textContent = pq.value; }
          const nameField = $('exp-name');
          if (nameField) {
            const l = active();
            // Suggest from the SCOPE first. Reading the stored panel name first
            // meant "Export current layer" still proposed the whole-image name,
            // so you'd save a single layer under a misleading filename.
            const suggested = (expScope === 'layer')
              ? ((l && l.name) || 'layer')
              : ((pn && pn.value.trim()) || 'artwork');
            nameField.value = suggested;
            delete nameField.dataset.touched;   // fresh dialog, fresh suggestion
          }
          expSyncExt();
          expNote();
          $('exp-backdrop').classList.add('open');
          $('exp-dialog').classList.add('open');
          setTimeout(() => { if (nameField) nameField.select(); }, 30);
        }
        function closeExportDialog() {
          $('exp-backdrop').classList.remove('open');
          $('exp-dialog').classList.remove('open');
        }
        function expNote() {
          const n = $('exp-note'); if (!n) return;
          const fmt = $('exp-format') ? $('exp-format').value : 'png';
          const l = active();
          const bits = [];
          if (expScope === 'layer') bits.push('Exporting "' + ((l && l.name) || 'current layer') + '" only.');
          else bits.push('Exporting all visible layers, flattened.');
          if (fmt === 'jpg') bits.push('JPG has no transparency — transparent areas become white.');
          if (fmt === 'psd') bits.push('PSD keeps every layer separate, with its name, opacity and blend mode. Adjustment layers are left out, so use PNG if you need their look.');
          if (fmt === 'svg') bits.push('SVG keeps shapes as shapes, for Illustrator, Inkscape or a laser cutter. Pixels and text go in as pictures. Adjustment layers are left out.');
          n.textContent = bits.join(' ');
        }
        document.querySelectorAll('#exp-scope .toggle-btn').forEach(b => {
          b.onclick = () => {
            expScope = b.dataset.scope;
            document.querySelectorAll('#exp-scope .toggle-btn').forEach(x =>
              x.classList.toggle('active', x === b));
            const nameField = $('exp-name');
            if (nameField && !nameField.dataset.touched) {
              const l = active();
              nameField.value = expScope === 'layer' ? ((l && l.name) || 'layer') : 'artwork';
            }
            expNote();
          };
        });
        if ($('exp-name')) $('exp-name').oninput = (e) => { e.target.dataset.touched = '1'; };
        if ($('exp-format')) $('exp-format').onchange = () => { expSyncExt(); expNote(); };
        if ($('exp-quality')) $('exp-quality').oninput = (e) => { $('exp-quality-val').textContent = e.target.value; };
        if ($('exp-close'))  $('exp-close').onclick  = closeExportDialog;
        if ($('exp-cancel')) $('exp-cancel').onclick = closeExportDialog;
        if ($('exp-backdrop')) $('exp-backdrop').onclick = closeExportDialog;
        if ($('exp-go')) $('exp-go').onclick = () => {
          // Push the dialog's choices into the panel controls, which are what
          // exportFormat() and exportName() read.
          const pf = $('pf-format'), pn = $('pf-name'), pq = $('pf-quality');
          if (pf) { pf.value = $('exp-format').value; if (pf.onchange) pf.onchange({ target: pf }); }
          if (pq && $('exp-quality')) pq.value = $('exp-quality').value;
          const nm = ($('exp-name').value || '').trim();
          closeExportDialog();
          if (($('exp-format') || {}).value === 'psd') {
            try {
              banner('Building PSD…');
              const data = psdExport(nm);
              const blob = new Blob([data], { type: 'image/vnd.adobe.photoshop' });
              const a = document.createElement('a');
              a.href = URL.createObjectURL(blob);
              a.download = (nm || 'artwork') + '.psd';
              document.body.appendChild(a); a.click(); a.remove();
              setTimeout(() => URL.revokeObjectURL(a.href), 4000);
              const n = layers.filter(l => l.kind !== 'group' && l.canvas).length;
              banner('Exported ' + n + ' layer' + (n === 1 ? '' : 's') + ' as PSD.');
            } catch (err) {
              console.error('PSD export failed:', err);
              banner('\u26a0\ufe0f Couldn\'t build the PSD: ' + ((err && err.message) || err));
            }
            return;
          }
          if ($('exp-format').value === 'svg') {
            const only = expScope === 'layer' ? active() : null, a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([svgExport(only)], { type: 'image/svg+xml' })); a.download = (nm || 'artwork') + '.svg';
            document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1500);
            banner('Saved ' + a.download + '.'); return;
          }
          // doExport reads the name from the shared panel field, so set it for the
          // duration of this export. For a layer export we restore the previous
          // value afterwards, otherwise the layer's name would silently become the
          // default for the next whole-image export.
          const prevName = pn ? pn.value : null;
          if (pn) pn.value = nm;
          try {
            if (expScope === 'layer') {
              const l = active();
              if (!l) return banner('Select a layer first.');
              doExport(l.canvas, l.name || 'layer');
            } else {
              doExport(flatten(), 'artwork');
            }
          } finally {
            if (pn && expScope === 'layer') pn.value = prevName;
          }
        };
        window.openExportDialog = openExportDialog;

        $('pf-png').onclick = () => doExport(flatten(), 'artwork');
        $('pf-png-layer').onclick = () => { const l = active(); if (l) doExport(l.canvas, l.name || 'layer'); };
        $('pf-to3d').onclick = () => {
          const flat = flatten();
          flat.toBlob(b => {
            const f = new File([b], 'artwork.png', { type: 'image/png' });
            // Hand the flattened artwork to the 3D side's Image→3D input.
            const inp = document.getElementById('bld-img3d-input');
            if (!inp) return banner('Image → 3D input not found.');
            const dt = new DataTransfer(); dt.items.add(f);
            inp.files = dt.files;
            inp.dispatchEvent(new Event('change', { bubbles: true }));
            setMode('model');
            openBuilderDialog('img3d');
            banner('Sent to Image → 3D.');
          }, 'image/png');
        };
        $('pf-plane-w').oninput = e => $('pf-plane-w-val').textContent = e.target.value + ' mm';

        // Wrap the artwork onto the currently selected 3D object as colour.
        $('pf-to3d-tex').onclick = () => {
          if (!window.ModelSmith3D || !window.ModelSmith3D.applyImageTexture) {
            return banner("⚠️ The 3D side hasn't finished loading — try again in a moment.");
          }
          const url = flatten().toDataURL('image/png');
          setMode('model');
          // hand over once the 3D workspace is actually on screen
          setTimeout(() => window.ModelSmith3D.applyImageTexture(url, { alpha: true }), 60);
        };

        // Drop the artwork in as a flat picture standing on the build plate.
        $('pf-to3d-plane').onclick = () => {
          if (!window.ModelSmith3D || !window.ModelSmith3D.createImagePlane) {
            return banner("⚠️ The 3D side hasn't finished loading — try again in a moment.");
          }
          const mm = parseInt($('pf-plane-w').value) || 40;
          const url = flatten().toDataURL('image/png');
          setMode('model');
          setTimeout(() => window.ModelSmith3D.createImagePlane(url, mm), 60);
        };

        $('pf-clear').onclick = async () => {
          if (histIndex > 0 && !await msAsk({ title: 'Start new artwork?', text: 'This clears every layer. You can still undo it until you close the app.', yes: 'Start new', danger: true })) return;
          dropTransient();
          const bg = makeLayer('Background', 'raster');
          bg.ctx.fillStyle = '#ffffff'; bg.ctx.fillRect(0, 0, W, H);
          const l1 = makeLayer('Layer 1', 'raster');
          layers = [bg, l1]; activeId = l1.id; guides = { v: [], h: [] }; touchAll(); setObjects([]);
          composite(); renderLayerList(); pushHistory('New artwork');
          banner('New artwork. Undo brings the old one back.');
        };

        // keyboard (only while in paint mode)
        document.addEventListener('keydown', (e) => {
          if (document.getElementById('paint-app').style.display === 'none') return;
          // The hidden text-capture field is a textarea, but it IS the live text
          // editor rather than an unrelated form field — it handles its own keys, so
          // let it through rather than treating focus there as "typing elsewhere".
          const ae = document.activeElement;
          const inCapture = ae && ae.id === 'ps-text-capture';
          const typing = !inCapture && /INPUT|TEXTAREA|SELECT/.test(ae ? ae.tagName : '');
          if (typing) return;
          if (inCapture) return;   // its own listeners handle Enter/Escape/input
          const k = e.key.toLowerCase();
          // While text is live the canvas is the text field, so keystrokes must be
          // consumed here BEFORE any tool shortcut matching — otherwise typing "b"
          // would switch to the brush instead of adding a letter.
          // Puppet warp owns the keyboard while it's active.
          if (puppet) {
            if (k === 'enter')  { e.preventDefault(); puppetCommit(); return; }
            if (k === 'escape') { e.preventDefault(); puppetCancel(); return; }
            if (k === 'backspace') {
              e.preventDefault();
              puppet.pins.pop(); puppetPreview(); composite(); return;
            }
          }
          if (liveText) {
            if (k === 'escape') {
              e.preventDefault();
              liveText = null; textDrag = null; stopCaret(); blurTextCapture(); composite();
              banner('Text discarded.'); return;
            }
            if (k === 'enter') { e.preventDefault(); commitText(); return; }
            if (k === 'backspace') {
              e.preventDefault();
              liveText.str = liveText.str.slice(0, -1);
              syncTextCapture(); composite(); return;
            }
            if (e.key && e.key.length === 1 && !e.ctrlKey && !e.metaKey) {
              e.preventDefault();
              liveText.str += e.key;
              syncTextCapture(); composite(); return;
            }
          }
          if (document.querySelector('.menu-drop.open, .mask-dialog.open, .bd-dialog.open, .fx-dialog.open')) return;
          if (k === 'enter') {
            if (xform) endTransform(true); else if (crop) applyCrop(); else if (polyPts) polyDone(); else if (tool === 'pen' && penPts.length) finishPen(); else return;
            e.preventDefault(); return;
          }
          if (k === 'escape') {
            if (xform) endTransform(false); else if (crop) setTool('move'); else if (penPts.length) cancelPen(); else if (polyPts) { polyPts = null; drawOverlay(); }
            else if (osel.length || vSel) setObjects([]); else if (sel) { clearSelection(); banner('Deselected.'); } else return;
            e.preventDefault(); return;
          }
          if (k === 'backspace' && tool === 'pen' && penPts.length) { e.preventDefault(); penPts.pop(); if (penPts.length) penPreview(); else cancelPen(); return; }
          if (e.ctrlKey || e.metaKey || e.altKey) return;
          // Number keys set how see-through things are: the brush, or the layer.
          if (/^[0-9]$/.test(k) && !e.shiftKey) {
            const v = k === '0' ? 100 : +k * 10, r = $(RING_TOOLS.test(tool) ? 'ps-flow' : 'pl-opacity');
            r.value = v; r.oninput({ target: r }); if (r.onchange) r.onchange({ target: r }); return;
          }
          // Shift and a tool's key steps through the tools that share it.
          if (e.shiftKey && /^[a-z]$/.test(k)) {
            const now = groupOf(tool), all = TOOL_GROUPS.flatMap(g => g.tools).map(x => x.t).filter(t => Keys.get('paint', KEY_ID[t] || t) === k);
            if (all.length > 1 && !Keys.match('paint', e)) { const i = all.indexOf(tool); setTool(all[(i + 1) % all.length]); e.preventDefault(); }
          }
        });

                // What each shortcut does (the keys themselves are in 02-keybindings.js)
        const size = (by) => () => { const r = $('ps-size'); r.value = +r.value + by * Math.max(1, Math.round(r.value / 10)); r.oninput({ target: r }); composite(); };
        const native = (ev, cut) => (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === (cut ? 'x' : 'c')) return false; copyArt(cut); };
        const lastOf = (id) => () => setTool(TOOL_GROUPS.find(g => g.id === id).last);
        const defaultColors = () => { fg = { h: 0, s: 0, v: 0, a: 1 }; bg = { h: 0, s: 0, v: 1, a: 1 }; syncColorUI(); banner('Black and white.'); };
        Object.assign(Keys.run.paint, {
          undo, redo, history: () => msHistory.toggle(),
          selectAll: press('ps-sel-all2'), deselect: press('ps-sel-none2'), invertSel: () => msImageOps.invertSel(),
          open: press('pf-open'), export: () => openExportDialog('all'), newLayer: press('pl-add'), dupLayer: layerViaCopy,
          moveTool: () => setTool('move'), hand: () => setTool('hand'), zoom: () => setTool('zoom'),
          copy: native('copy', false), cut: native('cut', true),
          paste: (e) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v') return false; pasteArt(); },     // the browser hands it over, see wireClipboard
          clear: () => { if (tool === 'vedit' && vSel) deletePoint(); else if (tool === 'objsel') { if (osel.length) deleteObjects(); } else if (sel) clearPixels(); else return false; },
          fillFg: () => fillPixels(fg), fillBg: () => fillPixels(bg),
          defaultColors, mergeDown: press('pl-merge'), group: () => tool === 'objsel' && osel.length > 1 ? groupObjects(true) : $('pl-add-group').click(),
          ungroup: () => groupObjects(false), clipLayer: toggleClip, layerUp: () => osel.length && tool === 'objsel' ? arrangeObjects('up') : $('pl-up').click(), layerDown: () => osel.length && tool === 'objsel' ? arrangeObjects('down') : $('pl-down').click(),
          levels: () => addAdjustment('levels'), hueSat: () => addAdjustment('hue'), invertColors: press('pi-invert'),
          nudgeLeft: (e) => nudge(-1, 0, e), nudgeRight: (e) => nudge(1, 0, e), nudgeUp: (e) => nudge(0, -1, e), nudgeDown: (e) => nudge(0, 1, e),
          sizeDown: size(-1), sizeUp: size(1),
          swapColors: () => $('dk-swap').click(),
          zoomIn: press('ps-zoom-in'), zoomOut: press('ps-zoom-out'), zoomFit: press('ps-zoom-fit'),
          panel: () => msLayout.toggleSide(), shortcuts: () => openShortcuts()
        });
        [['objectTool', 'object'], ['marquee', 'marquee'], ['lasso', 'lasso'], ['brush', 'paint'], ['fill', 'ink'], ['shapeTool', 'vector']].forEach(([k, g]) => { Keys.run.paint[k] = lastOf(g); });
        Keys.run.paint.tone = () => setTool(tool === 'dodge' ? 'burn' : 'dodge');
        ['pencil', 'eraser', 'picker', 'magic', 'transform', 'text', 'clone', 'pen', 'crop']
          .forEach(t => { Keys.run.paint[t] = () => setTool(t); });

        window.addEventListener('resize', () => { if ($('paint-app').style.display !== 'none') sizeWrap(); });
      
        _wired = true;
}

      // ── SVG: the format Illustrator, Inkscape and laser cutters share ────────
      const n2 = (v) => String(Math.round(v * 100) / 100);
      const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      function svgPathData(s) {
        return contours(toPath(s)).map(({ pts, closed }) => {
          let d = 'M' + n2(pts[0].x) + ' ' + n2(pts[0].y);
          for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
            const a = pts[i - 1], b = pts[i % pts.length];
            if (a.ox == null && b.ix == null) { if (i < pts.length) d += 'L' + n2(b.x) + ' ' + n2(b.y); }
            else d += 'C' + [a.ox ?? a.x, a.oy ?? a.y, b.ix ?? b.x, b.iy ?? b.y, b.x, b.y].map(n2).join(' ');
          }
          return d + (closed ? 'Z' : '');
        }).join('');
      }
      // Shapes are written as shapes. Anything made of pixels goes in as a picture.
      function svgExport(only) {
        const out = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
        layers.forEach(l => {
          if (l.kind === 'group' || (only ? l !== only : !effVisible(l))) return;
          const css = l.blend && l.blend !== 'source-over' ? ` style="mix-blend-mode:${xml(l.blend)}"` : '', open = `<g id="${xml(l.id)}"${effOpacity(l) < 1 ? ` opacity="${n2(effOpacity(l))}"` : ''}${css}><title>${xml(l.name)}</title>`;
          if (l.kind === 'adjust') return;
          if (l.kind === 'vector' && !l.mask && !l.clip && !fxActive(l)) {
            out.push(open);
            l.shapes.forEach(s => {
              const stroke = s.strokeOn !== false ? ` stroke="${xml(s.stroke || '#000')}" stroke-width="${n2(s.width || 2)}" stroke-linecap="round" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${dashOf(s).map(n2).join(' ')}"` : ''}` : '';
              out.push(`<path d="${svgPathData(s)}" fill="${s.fill && s.fill !== 'transparent' ? xml(s.fill) : 'none'}"${stroke}${s.opacity != null && s.opacity < 1 ? ` opacity="${n2(s.opacity)}"` : ''}/>`);
            });
            out.push('</g>');
          } else if (layerBounds(l)) {
            const c = document.createElement('canvas'); c.width = W; c.height = H;
            const keep = [l.opacity, l.blend, l.groupId, l.visible]; l.opacity = 1; l.blend = 'source-over'; l.groupId = null; l.visible = true;
            try { drawLayerTo(c.getContext('2d'), l); } finally { [l.opacity, l.blend, l.groupId, l.visible] = keep; }
            out.push(open + `<image width="${W}" height="${H}" xlink:href="${c.toDataURL()}"/></g>`);
          }
        });
        return out.join('\n') + '\n</svg>\n';
      }

      // Reading: every outline in the file becomes a path you can edit.
      function placeSVG(f) {
        const fail = () => banner('Couldn’t find any shapes in that SVG file.');
        f.text().then((text) => {
          const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), root = doc.documentElement;
          if (!root || root.nodeName !== 'svg' || doc.querySelector('parsererror')) return fail();
          // It has to be on the page to be measured. Keep only plain drawing parts,
          // so nothing in the file can run or load anything.
          root.querySelectorAll('script, foreignObject, image, use, animate, animateTransform, set, a, iframe, style[src]').forEach(n => n.remove());
          [root, ...root.querySelectorAll('*')].forEach(n => [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || /href$/i.test(a.name) || /url\s*\(\s*['"]?\s*(?!#)/i.test(a.value)) n.removeAttribute(a.name); }));
          root.querySelectorAll('style').forEach(n => { if (/@import|url\s*\(/i.test(n.textContent)) n.remove(); });
          const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden';
          const shadow = host.attachShadow({ mode: 'open' }), svg = document.importNode(root, true); shadow.appendChild(svg); document.body.appendChild(host);
          const shapes = [];
          try {
            const vb = svg.viewBox.baseVal, bw = vb && vb.width || parseFloat(svg.getAttribute('width')) || W, bh = vb && vb.height || parseFloat(svg.getAttribute('height')) || H;
            svg.setAttribute('width', bw); svg.setAttribute('height', bh); svg.setAttribute('viewBox', [vb && vb.width ? vb.x : 0, vb && vb.width ? vb.y : 0, bw, bh].join(' '));
            const k = Math.min(W / bw, H / bh, 1), ox = (W - bw * k) / 2, oy = (H - bh * k) / 2;
            svg.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon').forEach(n => {
              if (n.closest('defs, clipPath, mask, pattern, symbol, marker')) return;
              const st = getComputedStyle(n); if (st.display === 'none') return;
              const m = n.getCTM(); if (!m) return;
              const at = (x, y) => ({ x: (m.a * x + m.c * y + m.e) * k + ox, y: (m.b * x + m.d * y + m.f) * k + oy });
              const list = svgContours(n).filter(c => c.pts.length > 1); if (!list.length) return;
              const col = (v) => { if (!v || v === 'none') return null; const q = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(v); if (!q) return '#808080'; if (q[4] === '0') return null; return '#' + [1, 2, 3].map(i => hex2(Math.round(+q[i]))).join(''); };
              const fill = n.nodeName === 'line' ? null : col(st.fill), stroke = col(st.stroke), sw = parseFloat(st.strokeWidth);
              if (!fill && !(stroke && sw)) return;
              let op = 1; for (let q = n; q && q !== svg; q = q.parentElement) op *= parseFloat(getComputedStyle(q).opacity);
              const base = { type: 'path', fill: fill || 'transparent', stroke: stroke || '#000000', strokeOn: !!(stroke && sw), width: Math.max(0.1, (sw || 1) * k * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))) };
              if (op < 1) base.opacity = op;
              const all = list.map(c => ({ closed: c.closed, pts: c.pts.map(p => mapPt(p, at)) }));
              if (fill || all.every(c => c.closed)) { const s = { ...base, pts: all[0].pts, closed: all[0].closed || all.length > 1 }; if (all.length > 1) { s.more = all.slice(1).map(c => c.pts); if (st.fillRule === 'evenodd') s.rule = 'evenodd'; } shapes.push(s); }
              else all.forEach(c => shapes.push({ ...base, pts: c.pts, closed: c.closed }));
            });
          } finally { host.remove(); }
          if (!shapes.length) return fail();
          const l = makeLayer((f.name || 'Drawing').replace(/\.svg$/i, ''), 'vector'); l.shapes = shapes; renderVector(l); insertLayer(l); pushHistory('Opened SVG');
          setTool('objsel'); setObjects([]); banner(`Opened ${shapes.length} shape${shapes.length > 1 ? 's' : ''}. Click one to change it.`);
        }).catch(fail);
      }
      // Any SVG outline as lists of points with curve handles.
      function svgContours(n) {
        const g = (a) => { const v = n[a] && n[a].baseVal; return v && v.value != null ? v.value : 0; }, out = [];
        const box = (type, x, y, w, h, r) => { const p = toPath({ type, x1: x, y1: y, x2: x + w, y2: y + h, radius: r }); out.push({ pts: p.pts, closed: true }); };
        switch (n.nodeName) {
          case 'rect': if (g('width') && g('height')) box('rect', g('x'), g('y'), g('width'), g('height'), Math.max(g('rx'), g('ry'))); return out;
          case 'circle': box('ellipse', g('cx') - g('r'), g('cy') - g('r'), 2 * g('r'), 2 * g('r')); return out;
          case 'ellipse': box('ellipse', g('cx') - g('rx'), g('cy') - g('ry'), 2 * g('rx'), 2 * g('ry')); return out;
          case 'line': return [{ pts: [{ x: g('x1'), y: g('y1') }, { x: g('x2'), y: g('y2') }], closed: false }];
          case 'polyline': case 'polygon': return [{ pts: [...n.points].map(p => ({ x: p.x, y: p.y })), closed: n.nodeName === 'polygon' }];
        }
        // Path data: M L H V C S Q T A Z, in either case.
        const tok = (n.getAttribute('d') || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
        const NEED = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
        let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null, lc = null, lq = null;
        const to = (nx, ny, c1, c2) => {
          if (!cur) { cur = { pts: [{ x, y }], closed: false }; out.push(cur); }
          const p = { x: nx, y: ny }; if (c1) { const a = cur.pts[cur.pts.length - 1]; a.ox = c1[0]; a.oy = c1[1]; p.ix = c2[0]; p.iy = c2[1]; } cur.pts.push(p); x = nx; y = ny;
        };
        while (i < tok.length) {
          if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++]; else if (!cmd || /z/i.test(cmd)) break;
          const C = cmd.toUpperCase(), rel = cmd !== C, need = NEED[C]; if (need == null) break;
          let a;
          if (C === 'A') {       // the two flags may be written without spaces
            a = []; for (let k = 0; k < 7 && i < tok.length; k++) {
              if ((k === 3 || k === 4) && /^[01]./.test(tok[i])) { a.push(+tok[i][0]); tok[i] = tok[i].slice(1); } else a.push(+tok[i++]);
            }
          } else { a = tok.slice(i, i + need).map(Number); i += need; }
          if (a.length < need || a.some(isNaN)) break;
          const ax = (v) => rel ? v + x : v, ay = (v) => rel ? v + y : v; let nc = null, nq = null;
          if (C === 'M') { x = ax(a[0]); y = ay(a[1]); sx = x; sy = y; cur = { pts: [{ x, y }], closed: false }; out.push(cur); cmd = rel ? 'l' : 'L'; }
          else if (C === 'L') to(ax(a[0]), ay(a[1])); else if (C === 'H') to(ax(a[0]), y); else if (C === 'V') to(x, ay(a[0]));
          else if (C === 'C' || C === 'S') {
            const c1 = C === 'C' ? [ax(a[0]), ay(a[1])] : lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y], o = C === 'C' ? 2 : 0, c2 = [ax(a[o]), ay(a[o + 1])];
            to(ax(a[o + 2]), ay(a[o + 3]), c1, c2); nc = c2;
          } else if (C === 'Q' || C === 'T') {
            const q = C === 'Q' ? [ax(a[0]), ay(a[1])] : lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y], o = C === 'Q' ? 2 : 0, ex = ax(a[o]), ey = ay(a[o + 1]);
            to(ex, ey, [x + (q[0] - x) * 2 / 3, y + (q[1] - y) * 2 / 3], [ex + (q[0] - ex) * 2 / 3, ey + (q[1] - ey) * 2 / 3]); nq = q;
          } else if (C === 'A') arcTo(x, y, a[0], a[1], a[2], a[3], a[4], ax(a[5]), ay(a[6])).forEach(q => to(q[4], q[5], [q[0], q[1]], [q[2], q[3]]));
          else if (C === 'Z' && cur) {
            const f = cur.pts[0], e = cur.pts[cur.pts.length - 1];
            if (cur.pts.length > 2 && Math.hypot(f.x - e.x, f.y - e.y) < 1e-3) { if (e.ix != null) { f.ix = e.ix; f.iy = e.iy; } cur.pts.pop(); }
            cur.closed = true; x = sx; y = sy; cur = null;
          }
          lc = nc; lq = nq;
        }
        return out;
      }
      // An SVG arc as curves of a quarter turn or less.
      function arcTo(x1, y1, rx, ry, deg, large, sweep, x2, y2) {
        rx = Math.abs(rx); ry = Math.abs(ry); if (!rx || !ry || (x1 === x2 && y1 === y2)) return [[x1, y1, x2, y2, x2, y2]];
        const f = deg * Math.PI / 180, c = Math.cos(f), s = Math.sin(f), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, px = c * dx + s * dy, py = -s * dx + c * dy;
        const grow = Math.sqrt(px * px / (rx * rx) + py * py / (ry * ry)); if (grow > 1) { rx *= grow; ry *= grow; }
        const den = rx * rx * py * py + ry * ry * px * px, k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
        const qx = k * rx * py / ry, qy = -k * ry * px / rx, cx = c * qx - s * qy + (x1 + x2) / 2, cy = s * qx + c * qy + (y1 + y2) / 2;
        const t1 = Math.atan2((py - qy) / ry, (px - qx) / rx); let d = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - t1;
        if (sweep && d < 0) d += 2 * Math.PI; if (!sweep && d > 0) d -= 2 * Math.PI;
        const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9)), st = d / n, h = 4 / 3 * Math.tan(st / 4), out = [];
        const at = (u, v) => [cx + c * rx * u - s * ry * v, cy + s * rx * u + c * ry * v];
        for (let i = 0; i < n; i++) { const a = t1 + i * st, b = a + st;
          out.push([...at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), ...at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), ...at(Math.cos(b), Math.sin(b))]); }
        out[n - 1][4] = x2; out[n - 1][5] = y2; return out;
      }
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
      // ── Mode switching ──────────────────────────────────────────────────────
      function setMode(mode) {
        const model = document.querySelector('.app-container:not(.paint-app)');
        const paint = $('paint-app');
        if (!model || !paint) return;
        const toPaint = mode === 'paint';
        model.style.display = toPaint ? 'none' : '';
        paint.style.display = toPaint ? '' : 'none';
        document.querySelectorAll('#mode-switch .mode-btn').forEach(b =>
          b.classList.toggle('active', b.dataset.mode === mode));
        const sub = document.querySelector('.brand-sub');
        if (sub) sub.textContent = toPaint ? 'paint studio' : 'CAD suite';
        if (toPaint) { if (!layers.length) init(); fitZoom(); composite(); }
        else if (window.invalidate3D) {
          // Coming back to 3D: the render loop idles while the 2D studio is showing,
          // so explicitly ask for frames or the viewport stays blank until you touch
          // something. Two passes — one now, one after layout settles.
          window.invalidate3D();
          setTimeout(() => { if (window.invalidate3D) window.invalidate3D(); }, 60);
          window.dispatchEvent(new Event('resize'));
        }
        if (window.renderHistoryPanel) window.renderHistoryPanel();
        else if (window.dispatchEvent) window.dispatchEvent(new Event('resize'));
      }

      function init() {
        if (!view) return;
        view.width = W; view.height = H;
        // Record the opening state, whether the document is new or restored. Without
        // it the timeline starts empty, the first stroke lands at index 0, and undo
        // has nothing to step back to — the "can't undo my first stroke" bug.
        const baseline = () => {
          if (history.length) return;
          history = []; histIndex = -1;
          pushHistory('Opened');
        };
        // A restored session decodes its layers asynchronously, so the snapshot has
        // to wait for the pixels; otherwise undo would restore a blank canvas.
        if (!load(baseline) || !layers.length) {
          const bg = makeLayer('Background', 'raster');
          bg.ctx.fillStyle = '#ffffff'; bg.ctx.fillRect(0, 0, W, H);
          const l1 = makeLayer('Layer 1', 'raster');
          layers = [bg, l1]; activeId = l1.id;
          baseline();
        }
        fitZoom(); renderLayerList(); composite(); syncHud(); setCursor(); syncFontList();
      }

      // boot
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { wire(); });
      else wire();
      document.querySelectorAll('#mode-switch .mode-btn').forEach(b => b.onclick = () => setMode(b.dataset.mode));

      // ── Collapsible panel sections ──────────────────────────────────────────
      // Make every panel section (both the 3D and Paint side panels) collapse from
      // its header, so unused tool groups don't eat vertical space. Runs once at
      // load; state persists per-section in localStorage.
      function enhanceCollapsibleSections() {
        const CHEVRON = '<svg class="collapse-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>';
        // Sections whose visibility/content is managed dynamically must NOT be made
        // collapsible — wrapping their body fights the code that shows/hides parts of
        // them (e.g. the contextual Tool panel swaps .tool-ctx children in and out).
        const SKIP = new Set(['psec-tool']);
        let saved = {};
        try { saved = JSON.parse(localStorage.getItem('modelsmith_collapsed_v1') || '{}'); } catch (e) {}
        const persist = () => { try { localStorage.setItem('modelsmith_collapsed_v1', JSON.stringify(saved)); } catch (e) {} };

        document.querySelectorAll('.section').forEach(section => {
          if (SKIP.has(section.id) || section.dataset.collapsibleReady) return;
          // Only a real .section-label is a valid collapse header. Never treat a
          // .tool-ctx-name (which changes text as tools switch) as one.
          const header = section.querySelector(':scope > .section-label');
          if (!header) return;
          section.dataset.collapsibleReady = '1';

          // Wrap everything after the header into a body wrapper we can animate.
          const body = document.createElement('div');
          body.className = 'section-body';
          let node = header.nextSibling;
          while (node) { const next = node.nextSibling; body.appendChild(node); node = next; }
          section.appendChild(body);

          header.classList.add('collapsible');
          header.insertAdjacentHTML('beforeend', CHEVRON);

          const key = section.id || header.textContent.trim();
          const setState = (collapsed, animate) => {
            if (collapsed) {
              body.style.height = body.scrollHeight + 'px';
              requestAnimationFrame(() => { section.classList.add('section-collapsed'); body.style.height = '0px'; });
            } else {
              section.classList.remove('section-collapsed');
              body.style.height = body.scrollHeight + 'px';
              const done = () => { if (!section.classList.contains('section-collapsed')) body.style.height = ''; body.removeEventListener('transitionend', done); };
              if (animate) body.addEventListener('transitionend', done); else body.style.height = '';
            }
          };

          if (saved[key]) { section.classList.add('section-collapsed'); body.style.height = '0px'; }

          header.addEventListener('click', (e) => {
            if (e.target.closest('button, input, select, a')) return;
            const nowCollapsed = !section.classList.contains('section-collapsed');
            setState(nowCollapsed, true);
            saved[key] = nowCollapsed; persist();
          });
        });
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', enhanceCollapsibleSections);
      else enhanceCollapsibleSections();

      // Add a finished picture as a new layer, scaled to fit the canvas.
      function placeCanvas(cv, name) {
        exitMaskEdit();
        const l = makeLayer(name, 'raster');
        const s = Math.min(W / cv.width, H / cv.height), dw = cv.width * s, dh = cv.height * s;
        l.ctx.drawImage(cv, (W - dw) / 2, (H - dh) / 2, dw, dh);
        const idx = layers.findIndex(x => x.id === activeId);
        layers.splice(idx < 0 ? layers.length : idx + 1, 0, l);
        activeId = l.id;
        renderLayerList(); composite(); pushHistory('Image from text');
      }

      return { placeCanvas, size: () => ({ W, H }), setMode, addLayer, undo, redo, init, composite,
               _history: () => history, _histIndex: () => histIndex, _jump: jumpToStep, _state: () => ({ canUndo: histIndex > 0, canRedo: histIndex < history.length - 1 }),
               _liveText: () => liveText, _setTool: (t) => setTool(t), _icon: (k) => svg(k),
               _cursorPos: () => cursorPos, _floatSel: () => floatSel, _sel: () => sel,
               _tool: () => tool, _layers: () => layers, _xform: () => xform, _zoom: () => zoom, _vsel: () => vSel,
               _objects: () => osel, _guides: () => guides, _crop: () => crop, _pan: () => ({ panX, panY }) };
    })();
    window.Paint = Paint;

    // Expose the paint timeline to the shared history panel.
    (window.__historyPending = window.__historyPending || []).push(['paint', {
      list: () => Paint._history(),
      index: () => Paint._histIndex(),
      jump: (i) => Paint._jump(i),
      state: () => Paint._state(),
      limit: 60
    }]);

    // The header Undo/Redo must serve whichever workspace is on screen. This is
    // wired here (outside the 3D module's init) so it stays reliable even if the
    // 3D side is still starting up or failed to load — the paint studio doesn't
    // depend on three.js.
    (function wireHeaderHistory() {
      const attach = () => {
        const u = document.getElementById('bld-undo');
        const r = document.getElementById('bld-redo');
        if (!u || !r) return;
        const inPaint = () => {
          const p = document.getElementById('paint-app');
          return p && p.style.display !== 'none';
        };
        u.addEventListener('click', (e) => {
          if (inPaint()) { e.stopImmediatePropagation(); Paint.undo(); }
        }, true);
        r.addEventListener('click', (e) => {
          if (inPaint()) { e.stopImmediatePropagation(); Paint.redo(); }
        }, true);
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', attach);
      else attach();
    })();
  