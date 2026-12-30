    // ── 3D menu bar ──────────────────────────────────────────────────────────
    // Every 3D command, each in one place:
    //   File     the document          Edit     undo, clipboard, selection
    //   Create   new things            Arrange  where parts sit
    //   Modify   change a part         Tools    the tool strip
    //   View     looking around, and what is on screen
    // Outside the 3D engine's own script, which stops early without WebGL: the
    // menu should still be there. Commands live in src/builder-3d/22c-commands.js.
    (function () {
      function boot() {
        const hit = (id) => { const e = document.getElementById(id); if (e) e.click(); };
        const prim = (p) => () => { const b = document.querySelector('[data-prim="' + p + '"]'); if (b) b.click(); };
        const dlg = (sec, title, run, lbl) => () => openToolDialog(sec, title, run, lbl);
        const cmd = (name, ...a) => () => window.ms3D && ms3D[name](...a);
        const is = (name) => () => !!(window.ms3D && ms3D.state()[name]);
        const none = () => !!window.ms3D && !ms3D.state().selected;            // nothing selected
        const few = (n) => () => !!window.ms3D && ms3D.state().selected < n;
        const T3 = () => window.msTools3D || {};
        const snap = (kind, set, values, unit) => () => values.map(v => ({ label: v ? v + unit : 'Off', check: () => T3().snapState()[kind] === v, fn: () => T3()[set](v) }));

        msMenus.build('model-menubar', 'model', [
          { name: 'File', items: [
            { label: 'New scene…',           icon: 'newdoc', fn: cmd('newScene') },
            { label: 'Import model…',        icon: 'import', k: 'open', fn: cmd('open') },
            { sep: true },
            { label: 'Save now',             icon: 'save', k: 'save', fn: cmd('save') },
            { label: 'Saved versions…',      icon: 'folder', fn: dlg('sec-saves', 'Saved versions') },
            { label: 'Save selection to My objects', icon: 'folder', off: none, fn: () => msLibrary.save('') },
            { sep: true },
            { label: 'Export model…',        icon: 'export', k: 'export', fn: cmd('export') }
          ]},
          { name: 'Edit', items: [
            { label: 'Undo',       icon: 'undo', k: 'undo', off: () => window.ms3D && !ms3D.state().canUndo, fn: cmd('undo') },
            { label: 'Redo',       icon: 'redo', k: 'redo', off: () => window.ms3D && !ms3D.state().canRedo, fn: cmd('redo') },
            { label: 'History…',   icon: 'history', k: 'history', fn: () => msHistory.toggle() },
            { sep: true },
            { label: 'Cut',        icon: 'cut', k: 'cut', off: none, fn: cmd('cut') },
            { label: 'Copy',       icon: 'dup', k: 'copy', off: none, fn: cmd('copy') },
            { label: 'Paste',      icon: 'paste', k: 'paste', off: () => window.ms3D && !ms3D.state().clipboard, fn: cmd('paste') },
            { label: 'Duplicate',  icon: 'dup', k: 'duplicate', off: none, fn: cmd('duplicate') },
            { label: 'Delete',     icon: 'trash', k: 'delete', off: none, fn: cmd('delete') },
            { sep: true },
            { label: 'Select all', icon: 'selall', k: 'selectAll', fn: cmd('selectAll') },
            { label: 'Deselect',   icon: 'desel', k: 'deselect', off: none, fn: cmd('selectNone') },
            { label: 'Select everything else', icon: 'invert', off: none, adv: true, fn: cmd('invertSelection') },
            { label: 'Tap to add to selection', check: is('multi'), fn: () => hit('bld-multiselect-toggle') }
          ]},
          { name: 'Create', items: [
            { menulabel: 'Basic shapes' },
            { label: 'Cube',     icon: 'cube', fn: prim('box') },
            { label: 'Sphere',   icon: 'sphere', fn: prim('sphere') },
            { label: 'Cylinder', icon: 'cylinder', fn: prim('cylinder') },
            { label: 'Cone',     icon: 'cone', fn: prim('cone') },
            { label: 'Wedge',    icon: 'wedge', adv: true, fn: prim('wedge') },
            { sep: true },
            { label: 'Shape library…',     icon: 'views', k: 'add', find: 'screw thread bolt nut tube torus prism pyramid star heart gear plate bracket tray', fn: cmd('add') },
            { label: 'My objects…',        icon: 'folder', fn: () => { msLibrary.refresh(); openToolDialog('sec-mylib', 'My objects'); } },
            { sep: true },
            { label: '3D text…',           icon: 'text', fn: () => openBuilderDialog('text3d') },
            { label: 'Image to 3D…',       icon: 'image', fn: () => openBuilderDialog('img3d') },
            { label: 'Photos to 3D…',      icon: 'camera', fn: () => openBuilderDialog('photos') },
            { label: 'Image from text…',   icon: 'image', fn: () => openTextToImage() },
            { label: 'QR code / barcode…', icon: 'qr', fn: dlg('sec-qr3d', 'QR code / barcode', 'bld-qr3d-go', 'Add to scene') },
            { sep: true },
            { menulabel: 'From a finished sketch' },
            { label: 'Revolve…',           icon: 'revolve', adv: true, fn: dlg('sec-revolve', 'Revolve', 'bld-revolve-run', 'Revolve') },
            { label: 'Loft…',              icon: 'loft', adv: true, fn: dlg('sec-loft', 'Loft', 'bld-loft-run', 'Loft') }
          ]},
          { name: 'Arrange', items: [
            { label: 'Centre on plate',    icon: 'centre', k: 'centre', off: none, fn: cmd('centre') },
            { label: 'Drop to plate',      icon: 'drop', k: 'drop', off: none, fn: cmd('drop') },
            { label: 'Lay flat on a face', icon: 'layflat', fn: () => T3().layFlat && T3().layFlat() },
            { label: 'Line up…',           icon: 'align', off: few(2), fn: dlg('sec-align', 'Line up') },
            { sep: true },
            { menulabel: 'Mirror' },
            { label: 'Left to right (X)',  icon: 'mirror', off: none, fn: () => hit('bld-mirror-x') },
            { label: 'Front to back (Y)',  icon: 'mirror', off: none, fn: () => hit('bld-mirror-y') },
            { label: 'Top to bottom (Z)',  icon: 'mirror', off: none, fn: () => hit('bld-mirror-z') },
            { label: 'Keep the original',  check: is('mirrorKeep'), fn: () => hit('bld-mirror-keep') },
            { sep: true },
            { label: 'Repeat in a row or circle…', icon: 'array', off: none, adv: true, fn: dlg('sec-array', 'Repeat', 'bld-array-run', 'Create copies') },
            { sep: true },
            { label: 'Group',              icon: 'group', k: 'group', off: few(2), fn: cmd('group') },
            { label: 'Ungroup',            icon: 'group', k: 'ungroup', off: none, fn: cmd('ungroup') },
            { sep: true },
            { menulabel: 'Snapping' },
            { label: 'Faces together',     check: is('faceSnap'), fn: () => hit('bld-snap-toggle') },
            { label: 'Middles in line',    check: is('centreSnap'), fn: () => hit('bld-center-snap-toggle') },
            { label: 'Move in steps of',   icon: 'magnet', items: snap('move', 'moveSnap', [0, 0.5, 1, 5], ' mm') },
            { label: 'Turn in steps of',   icon: 'rotate', items: snap('rotate', 'rotateSnap', [0, 5, 15, 45], '\u00b0') }
          ]},
          { name: 'Modify', items: [
            { menulabel: 'Combine parts' },
            { label: 'Merge into one',        icon: 'merge', k: 'merge', off: few(2), fn: cmd('merge') },
            { label: 'Cut one from another',  icon: 'subtract', off: few(2), fn: () => hit('bld-boolean-subtract') },
            { label: 'Keep only the overlap', icon: 'intersect', off: few(2), adv: true, fn: () => hit('bld-boolean-intersect') },
            { label: 'Split where they cross', icon: 'slice', off: few(2), adv: true, fn: () => hit('bld-boolean-split') },
            { sep: true },
            { menulabel: 'Selected part' },
            { label: 'Hollow out…',           icon: 'shell', off: none, fn: dlg('sec-shell', 'Hollow out', 'bld-shell-run', 'Hollow out') },
            { label: 'Smooth…',               icon: 'smooth', off: none, adv: true, fn: dlg('sec-smooth', 'Smooth', 'bld-smooth-run', 'Smooth') },
            { label: 'Add more detail',       icon: 'mesh', off: none, adv: true, fn: () => hit('bld-sculpt-subdivide') },
            { label: 'Fix model',             icon: 'repair', fn: () => hit('bld-repair-mesh') }
          ]},
          { name: 'Tools', items: [
            { label: 'Select and move',  icon: 'select', k: 'toolSelect', fn: cmd('toolSelect') },
            { sep: true },
            { label: 'Sketch',           icon: 'sketch', k: 'toolSketch', fn: cmd('toolSketch') },
            { label: 'Push / pull',      icon: 'pushpull', k: 'toolPushpull', fn: cmd('toolPushpull') },
            { label: 'Sculpt',           icon: 'smooth', k: 'toolSculpt', adv: true, fn: cmd('toolSculpt') },
            { sep: true },
            { label: 'Slice',            icon: 'slice', k: 'toolSlice', fn: cmd('toolSlice') },
            { label: 'Round or bevel edges', icon: 'fillet', k: 'toolFillet', fn: cmd('toolFillet') },
            { label: 'Make a mould',     icon: 'mould', k: 'toolMold', fn: cmd('toolMold') },
            { label: 'Paint',            icon: 'brush', k: 'toolPaint', fn: cmd('toolPaint') },
            { sep: true },
            { label: 'Measure',          icon: 'measure', k: 'toolMeasure', fn: cmd('toolMeasure') },
            { label: 'Check for printing…', icon: 'check', fn: dlg('sec-printcheck', 'Check for printing') },
            { label: 'Weight and cost…', icon: 'info', fn: () => T3().info && T3().info() }
          ]},
          { name: 'View', items: () => [
            { label: 'Zoom to selection',  icon: 'frame', k: 'frameSel', fn: cmd('frameSel') },
            { label: 'Zoom to everything', icon: 'frame', k: 'frameAll', fn: cmd('frameAll') },
            { label: 'Look from',          icon: 'views', items: [
              { label: 'Top',      icon: 'views', k: 'viewTop',   fn: () => T3().view('top') },
              { label: 'Front',    icon: 'views', k: 'viewFront', fn: () => T3().view('front') },
              { label: 'Right',    icon: 'views', k: 'viewRight', fn: () => T3().view('right') },
              { label: '3/4 view', icon: 'views', k: 'viewIso',   fn: () => T3().view('iso') } ] },
            { label: 'Cut-away view',      k: 'sectionView', check: is('section'), fn: cmd('sectionView') },
            { label: 'See through outer parts', k: 'xray', adv: true, check: is('xray'), fn: cmd('xray') },
            { sep: true },
            ...msLayout.menu('model'),
            { sep: true },
            ...msHelpMenu(),
            { label: 'Display quality…',   icon: 'display', fn: () => openDisplaySettings() }
          ]}
        ]);
        // The 3D view measured itself before the menu bar took its place.
        [60, 400].forEach(t => setTimeout(() => window.dispatchEvent(new Event('resize')), t));
      }
      // The same few entries end both View menus.
      window.msHelpMenu = () => [
        ...(innerWidth <= 900 ? [{ label: 'Simple layout', check: () => msUIMode.get() === 'simple', fn: () => msUIMode.set(msUIMode.get() === 'simple' ? 'advanced' : 'simple') }] : []),
        { label: 'Keyboard shortcuts…', icon: 'keys', k: 'shortcuts', fn: () => openShortcuts() }
      ];
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
    })();
