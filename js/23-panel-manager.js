    // ── Show and hide parts of the screen ────────────────────────────────────
    // Everything the View menu can switch on or off: the side panel, each of its
    // tabs, each section inside them, and the bars around the view. Remembered on
    // this device. Hiding only ever hides: every command stays in the menus.
    //
    // To make a new panel section switchable, add it to TABS below.
    (function () {
      const KEY = 'modelsmith_layout_v2';
      // Each tab lists its sections as [element id, name].
      const TABS = {
        model: [
          { id: 'tab-select', sel: '#side-tabs [data-tab="select"]', label: 'Objects', items: [
            ['sec-select-mini', 'Object list'], ['sec-align', 'Line up (when 2 or more are selected)']] },
          { id: 'tab-create', sel: '#side-tabs [data-tab="create"]', label: 'Create', items: [
            ['sec-primitives', 'Basic shapes'], ['sec-shapes', 'Shape library'], ['sec-mylib', 'My objects'], ['sec-text3d', '3D text'],
            ['sec-img3d', 'Image to 3D'], ['sec-qr3d', 'QR code / barcode'], ['sec-photo3d', 'Photos to 3D'],
            ['sec-revolve', 'Revolve'], ['sec-loft', 'Loft']] },
          { id: 'tab-edit', sel: '#side-tabs [data-tab="edit"]', label: 'Edit', items: [
            ['sec-combine', 'Join together'], ['sec-booleans', 'Cut and overlap'], ['sec-mirror', 'Mirror'],
            ['sec-shell', 'Hollow out'], ['sec-array', 'Repeat (array)'], ['sec-smooth', 'Smooth'], ['sec-snapping', 'Snapping']] },
          { id: 'tab-ie', sel: '#side-tabs [data-tab="ie"]', label: 'Files', items: [
            ['sec-import', 'Import'], ['sec-export', 'Export'], ['sec-printcheck', 'Print check'], ['sec-saves', 'Saved versions'], ['sec-session', 'Auto-save']] }
        ],
        paint: [
          { id: 'ptab-layers', sel: '#paint-tabs [data-ptab="layers"]', label: 'Layers', items: [
            ['pl-blend-box', 'Blend and opacity'], ['pl-foot', 'Buttons under the list'], ['lsub-fx', 'Effects'], ['lsub-mask', 'Mask'], ['lsub-new', 'Create and arrange'],
            ['lsub-qr2d', 'QR code / barcode']] },
          { id: 'ptab-colour', sel: '#paint-tabs [data-ptab="colour"]', label: 'Colour', items: [
            ['dk-fgbg', 'Front and back colour'], ['dock-swatches', 'Wheel and swatches']] },
          { id: 'ptab-tool', sel: '#paint-tabs [data-ptab="tool"]', label: 'Properties', items: [] },
          { id: 'ptab-image', sel: '#paint-tabs [data-ptab="image"]', label: 'Image', items: [
            ['psub-adjust', 'Brightness and colour'], ['psub-levels', 'Levels'], ['psub-curves', 'Curves'],
            ['psub-canvas', 'Canvas size'], ['psub-filters', 'Filters'], ['psub-distort', 'Distort']] },
          { id: 'ptab-files', sel: '#paint-tabs [data-ptab="files"]', label: 'Files', items: [
            ['psub-import', 'Import'], ['psub-export', 'Export'], ['psub-to3d', 'Send to 3D'], ['psub-project', 'Project']] }
        ]
      };
      // The bars around the view: hidden with a class on <body>.
      const BARS = {
        model: [['tools', 'Tool strip'], ['options', 'Options bar'], ['status', 'Status bar'], ['cube', 'View cube'], ['start', '“Start a model” card']],
        paint: [['tools', 'Tool strip'], ['options', 'Options bar'], ['status', 'Status bar'], ['rulers', 'Rulers'], ['guides', 'Guides']]
      };
      // Off to begin with, because the menus already do the same job.
      const OFF = new Set(['dk-fgbg', 'tab-create', 'tab-ie', 'ptab-files', 'lsub-fx', 'lsub-mask', 'lsub-new', 'lsub-qr2d', 'psub-canvas', 'psub-filters', 'psub-distort']);

      let state = {};
      try { state = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) {}
      const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {} };
      const isOn = (id) => id in state ? state[id] : !OFF.has(id);
      const all = () => [...TABS.model, ...TABS.paint];
      const tabOf = (id) => all().find(t => t.items.some(i => i[0] === id));
      const el = (id) => { const t = all().find(x => x.id === id); return t ? document.querySelector(t.sel) : document.getElementById(id); };
      const phone = () => window.msSide && msSide.isDrawer();
      const scopeOfTab = (t) => TABS.model.includes(t) ? 'model' : 'paint';

      function apply() {
        all().forEach(t => [t.id, ...t.items.map(i => i[0])].forEach(id => { const e = el(id); if (e) e.classList.toggle('pn-off', !isOn(id)); }));
        [...BARS.model, ...BARS.paint].forEach(([id]) => document.body.classList.toggle('no-' + id, !isOn(id)));
        document.body.classList.toggle('hints-off', !isOn('hints'));
        document.querySelectorAll('.app-container').forEach(c => c.classList.toggle('panel-right', isOn('right')));
        document.querySelectorAll('.sidebar').forEach(s => s.classList.toggle('collapsed', !isOn('side') && !phone()));
        // Don't sit on a tab that has just been hidden.
        ['model', 'paint'].forEach(ws => {
          const cur = TABS[ws].find(t => { const b = el(t.id); return b && b.classList.contains('active'); });
          const next = TABS[ws].find(t => isOn(t.id));
          if (cur && !isOn(cur.id) && next) el(next.id).click();
        });
        // The 3D view measures itself on resize; the panel takes 0.2 s to slide.
        window.dispatchEvent(new Event('resize'));
        setTimeout(() => window.dispatchEvent(new Event('resize')), 230);
      }

      function set(id, on) {
        state[id] = on;
        const t = tabOf(id) || all().find(x => x.id === id);
        if (t && on) { state[t.id] = true; if (!phone()) state.side = true; }
        // No tabs left means nothing to show: put the panel away as well.
        if (t && !on && !TABS[scopeOfTab(t)].some(x => isOn(x.id))) state.side = false;
        if (id === 'side' && on && !TABS[Keys.scopeNow()].some(x => isOn(x.id))) state[TABS[Keys.scopeNow()][0].id] = true;
        save(); apply();
        if (t && on) el(t.id).click();       // turn to it, so you can see what changed
      }
      function toggleSide() {
        if (phone()) { msSide.isOpen() ? msSide.close() : msSide.open(); return; }
        set('side', !isOn('side'));
      }
      // Turn to a section, switching on whatever was hiding it.
      function reveal(id) {
        const t = tabOf(id); if (!t) return;
        if (!isOn(id) || !isOn(t.id) || (!isOn('side') && !phone())) set(id, true);
        el(t.id).click();
        if (phone()) msSide.open();
        const e = document.getElementById(id);
        if (e.classList.contains('section-collapsed')) e.querySelector('.section-label').click();
        setTimeout(() => { e.scrollIntoView({ block: 'start', behavior: 'smooth' }); e.classList.add('pn-flash'); setTimeout(() => e.classList.remove('pn-flash'), 900); }, 60);
      }
      function each(ws, on) {
        TABS[ws].forEach(t => [t.id, ...t.items.map(i => i[0])].forEach(id => { state[id] = on; }));
        BARS[ws].forEach(([id]) => { state[id] = on; });
        state.side = state.hints = on; save(); apply();
      }
      function reset() { state = {}; save(); apply(); }

      // The part of the View menu that belongs to this file.
      function menu(ws) {
        const tick = (id, label) => ({ label, check: () => isOn(id), fn: () => set(id, !isOn(id)) });
        return [
          { menulabel: 'Side panel' },
          { label: 'Show side panel', k: 'panel', check: () => phone() ? msSide.isOpen() : isOn('side'), fn: () => { if (phone()) msMenus.close(); toggleSide(); } },
          ...TABS[ws].map(t => t.items.length ? { label: t.label + ' tab', icon: 'panel', items: () => [
            tick(t.id, 'Show this tab'), { sep: true }, ...t.items.map(([id, label]) => ({ ...tick(id, label), check: () => isOn(t.id) && isOn(id), fn: () => set(id, !(isOn(t.id) && isOn(id))) }))] }
            : tick(t.id, t.label + ' tab')),
          ...(phone() ? [] : [{ ...tick('right', 'Panel on the right') }]),
          { sep: true }, { menulabel: 'Around the view' },
          ...BARS[ws].map(([id, label]) => tick(id, label)),
          tick('hints', 'Tips in the panels'),
          { sep: true },
          { label: 'Show everything', icon: 'display', fn: () => each(ws, true) },
          { label: 'Back to the usual layout', icon: 'reset', fn: reset }
        ];
      }

      window.msLayout = { isOn, set, reveal, menu, toggleSide, reset, apply };
      function boot() {
        // Carry over choices made in earlier versions.
        try {
          const L = localStorage, old = JSON.parse(L.getItem('modelsmith_panelitems_v1') || '[]');
          old.forEach(id => { if (el(id)) state[id] = true; });
          if (L.getItem('modelsmith_hints_off') === '1') state.hints = false;
          if (L.getItem('modelsmith_panel_side') === 'left') state.right = false;
          ['modelsmith_panelitems_v1', 'modelsmith_hints_off', 'modelsmith_panel_side', 'modelsmith_panels_v1'].forEach(k => L.removeItem(k));
          save();
        } catch (e) {}
        apply();
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
    })();
