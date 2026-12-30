    // ── Keyboard shortcuts ───────────────────────────────────────────────────
    // One registry and one listener for both workspaces. Each action has an id, a
    // label and a default key; what the user changes is kept in localStorage.
    // The 3D and 2D sides only say what each id DOES, by filling Keys.run.model
    // and Keys.run.paint. Menus and tooltips ask Keys.label() for the key to show,
    // so what is on screen always matches what works.
    (function () {
      const KEY_STORE = 'modelsmith_keys_v1';
      // alt: a second key that always works too, unless something else uses it.
      // hold: keeps going while the key is held down.
      const DEFAULTS = {
        model: [
          { id: 'undo',        label: 'Undo',                 key: 'ctrl+z', hold: true },
          { id: 'redo',        label: 'Redo',                 key: 'ctrl+y', alt: 'ctrl+shift+z', hold: true },
          { id: 'history',     label: 'History',              key: 'h' },
          { id: 'cut',         label: 'Cut',                  key: 'ctrl+x' },
          { id: 'copy',        label: 'Copy',                 key: 'ctrl+c' },
          { id: 'paste',       label: 'Paste',                key: 'ctrl+v' },
          { id: 'duplicate',   label: 'Duplicate',            key: 'ctrl+d' },
          { id: 'delete',      label: 'Delete',               key: 'delete', alt: 'backspace' },
          { id: 'selectAll',   label: 'Select all',           key: 'ctrl+a' },
          { id: 'deselect',    label: 'Cancel / deselect',    key: 'escape' },
          { id: 'group',       label: 'Group',                key: 'ctrl+g' },
          { id: 'ungroup',     label: 'Ungroup',              key: 'ctrl+shift+g' },
          { id: 'merge',       label: 'Merge into one',       key: 'ctrl+m' },
          { id: 'drop',        label: 'Drop to plate',        key: 'd' },
          { id: 'centre',      label: 'Centre on plate',      key: 'c' },
          { id: 'open',        label: 'Import model',         key: 'ctrl+o' },
          { id: 'save',        label: 'Save now',             key: 'ctrl+s' },
          { id: 'export',      label: 'Export model',         key: 'ctrl+e' },
          { id: 'add',         label: 'Shape library',        key: 'a' },
          { id: 'toolSelect',  label: 'Select tool',          key: 'v' },
          { id: 'toolSketch',  label: 'Sketch tool',          key: 'k' },
          { id: 'toolPushpull', label: 'Push / pull tool',    key: 'p' },
          { id: 'toolSculpt',  label: 'Sculpt tool',          key: 's' },
          { id: 'toolSlice',   label: 'Slice tool',           key: 'l' },
          { id: 'toolFillet',  label: 'Round or bevel tool',  key: 'e' },
          { id: 'toolMold',    label: 'Mould tool',           key: 'o' },
          { id: 'toolPaint',   label: 'Paint tool',           key: 'b' },
          { id: 'toolMeasure', label: 'Measure tool',         key: 'u' },
          { id: 'gizmoMove',   label: 'Move',                 key: 'g' },
          { id: 'gizmoRotate', label: 'Rotate',               key: 'r' },
          { id: 'gizmoScale',  label: 'Scale',                key: 't' },
          { id: 'lockRatio',   label: 'Lock ratio (hold)',    key: 'shift' },
          { id: 'nudgeLeft',   label: 'Nudge left 1 mm',      key: 'arrowleft',  hold: true },
          { id: 'nudgeRight',  label: 'Nudge right 1 mm',     key: 'arrowright', hold: true },
          { id: 'nudgeUp',     label: 'Nudge away 1 mm',      key: 'arrowup',    hold: true },
          { id: 'nudgeDown',   label: 'Nudge closer 1 mm',    key: 'arrowdown',  hold: true },
          { id: 'raise',       label: 'Raise 1 mm',           key: 'pageup',     hold: true },
          { id: 'lower',       label: 'Lower 1 mm',           key: 'pagedown',   hold: true },
          { id: 'frameSel',    label: 'Zoom to selection',    key: 'f' },
          { id: 'frameAll',    label: 'Zoom to everything',   key: 'shift+f' },
          { id: 'viewFront',   label: 'Front view',           key: '1' },
          { id: 'viewRight',   label: 'Right view',           key: '3' },
          { id: 'viewTop',     label: 'Top view',             key: '7' },
          { id: 'viewIso',     label: '3/4 view',             key: '0' },
          { id: 'sectionView', label: 'Section view',         key: 'x' },
          { id: 'xray',        label: 'X-ray',                key: 'shift+x' },
          { id: 'panel',       label: 'Side panel on / off',  key: '\\' },
          { id: 'palette',     label: 'Search commands',      key: 'ctrl+k' },
          { id: 'shortcuts',   label: 'Keyboard shortcuts',   key: 'f1' }
        ],
        // While drawing a sketch these come first.
        sketch: [
          { id: 'line',   label: 'Line',         key: 'l' },
          { id: 'arc3',   label: 'Arc',          key: 'a' },
          { id: 'spline', label: 'Curve',        key: 's' },
          { id: 'rect',   label: 'Rectangle',    key: 'r' },
          { id: 'circle', label: 'Circle',       key: 'c' },
          { id: 'fillet', label: 'Round corner', key: 'e' },
          { id: 'move',   label: 'Move points',  key: 'm' },
          { id: 'erase',  label: 'Trim',         key: 't' }
        ],
        paint: [
          { id: 'undo',       label: 'Undo',                key: 'ctrl+z', hold: true },
          { id: 'redo',       label: 'Redo',                key: 'ctrl+y', alt: 'ctrl+shift+z', hold: true },
          { id: 'history',    label: 'History',             key: 'shift+h' },
          { id: 'cut',        label: 'Cut',                 key: 'ctrl+x' },
          { id: 'copy',       label: 'Copy',                key: 'ctrl+c' },
          { id: 'paste',      label: 'Paste',               key: 'ctrl+v' },
          { id: 'clear',      label: 'Delete selected',     key: 'delete', alt: 'backspace' },
          { id: 'fillFg',     label: 'Fill with main colour', key: 'alt+backspace', alt: 'alt+delete' },
          { id: 'fillBg',     label: 'Fill with second colour', key: 'ctrl+backspace', alt: 'ctrl+delete' },
          { id: 'selectAll',  label: 'Select all',          key: 'ctrl+a' },
          { id: 'deselect',   label: 'Deselect',            key: 'ctrl+d' },
          { id: 'invertSel',  label: 'Invert selection',    key: 'ctrl+shift+i' },
          { id: 'open',       label: 'Open image as layer', key: 'ctrl+o' },
          { id: 'export',     label: 'Export image',        key: 'ctrl+shift+e' },
          { id: 'newLayer',   label: 'New layer',           key: 'shift+n' },
          { id: 'dupLayer',   label: 'Duplicate layer',     key: 'ctrl+j' },
          { id: 'mergeDown',  label: 'Merge down',          key: 'ctrl+e' },
          { id: 'group',      label: 'Group',               key: 'ctrl+g' },
          { id: 'ungroup',    label: 'Ungroup objects',     key: 'ctrl+shift+g' },
          { id: 'clipLayer',  label: 'Clip to layer below', key: 'ctrl+alt+g' },
          { id: 'layerUp',    label: 'Bring forward',       key: 'ctrl+]' },
          { id: 'layerDown',  label: 'Send backward',       key: 'ctrl+[' },
          { id: 'levels',     label: 'Levels',              key: 'ctrl+l' },
          { id: 'hueSat',     label: 'Hue and saturation',  key: 'ctrl+u' },
          { id: 'invertColors', label: 'Invert colours',    key: 'ctrl+i' },
          { id: 'moveTool',   label: 'Move tool',           key: 'v' },
          { id: 'transform',  label: 'Transform',           key: 'ctrl+t', alt: 'q' },
          { id: 'objectTool', label: 'Select objects / edit points', key: 'a' },
          { id: 'marquee',    label: 'Rectangle / oval select', key: 'm' },
          { id: 'lasso',      label: 'Lasso',               key: 'l' },
          { id: 'magic',      label: 'Magic select',        key: 'w' },
          { id: 'crop',       label: 'Crop',                key: 'c' },
          { id: 'picker',     label: 'Colour picker',       key: 'i' },
          { id: 'brush',      label: 'Brushes',             key: 'b' },
          { id: 'pencil',     label: 'Pencil',              key: 'n' },
          { id: 'eraser',     label: 'Eraser',              key: 'e' },
          { id: 'fill',       label: 'Fill / gradient',     key: 'g' },
          { id: 'clone',      label: 'Clone stamp',         key: 's' },
          { id: 'tone',       label: 'Dodge / burn',        key: 'o' },
          { id: 'pen',        label: 'Pen',                 key: 'p' },
          { id: 'text',       label: 'Text',                key: 't' },
          { id: 'shapeTool',  label: 'Shapes',              key: 'u' },
          { id: 'hand',       label: 'Hand (or hold Space)', key: 'h' },
          { id: 'zoom',       label: 'Zoom',                key: 'z' },
          { id: 'nudgeLeft',  label: 'Nudge left',          key: 'arrowleft',  hold: true },
          { id: 'nudgeRight', label: 'Nudge right',         key: 'arrowright', hold: true },
          { id: 'nudgeUp',    label: 'Nudge up',            key: 'arrowup',    hold: true },
          { id: 'nudgeDown',  label: 'Nudge down',          key: 'arrowdown',  hold: true },
          { id: 'sizeDown',   label: 'Smaller brush',       key: '[', hold: true },
          { id: 'sizeUp',     label: 'Bigger brush',        key: ']', hold: true },
          { id: 'swapColors', label: 'Swap the two colours', key: 'x' },
          { id: 'defaultColors', label: 'Black and white',  key: 'd' },
          { id: 'zoomIn',     label: 'Zoom in',             key: '=', alt: 'ctrl+=', hold: true },
          { id: 'zoomOut',    label: 'Zoom out',            key: '-', alt: 'ctrl+-', hold: true },
          { id: 'zoomFit',    label: 'Fit to screen',       key: 'ctrl+0' },
          { id: 'panel',      label: 'Side panel on / off', key: '\\' },
          { id: 'palette',    label: 'Search commands',     key: 'ctrl+k' },
          { id: 'shortcuts',  label: 'Keyboard shortcuts',  key: 'f1' }
        ]
      };
      let overrides = {};
      try { overrides = JSON.parse(localStorage.getItem(KEY_STORE) || '{}'); } catch (e) { overrides = {}; }

      // Normalise a keyboard event into the same shape as a stored binding.
      function eventKey(e) {
        const parts = [];
        if (e.ctrlKey || e.metaKey) parts.push('ctrl');
        if (e.shiftKey) parts.push('shift');
        if (e.altKey) parts.push('alt');
        let k = (e.key || '').toLowerCase();
        if (k === ' ') k = 'space';
        if (!['control','meta','shift','alt'].includes(k)) parts.push(k);
        return parts.join('+');
      }
      const actions = (scope) => DEFAULTS[scope] || [];
      function get(scope, id) {
        const o = overrides[scope] && overrides[scope][id];
        if (o !== undefined) return o;
        const d = actions(scope).find(a => a.id === id);
        return d ? d.key : null;
      }
      // The action a key press means in this workspace, if any.
      function match(scope, e) {
        const k = eventKey(e);
        return actions(scope).find(a => get(scope, a.id) === k) || actions(scope).find(a => a.alt === k) || null;
      }
      function is(scope, id, e) { const a = match(scope, e); return !!a && a.id === id; }
      function setBinding(scope, id, key) {
        if (!overrides[scope]) overrides[scope] = {};
        overrides[scope][id] = key;
        try { localStorage.setItem(KEY_STORE, JSON.stringify(overrides)); } catch (e) {}
      }
      function resetAll() {
        overrides = {};
        try { localStorage.removeItem(KEY_STORE); } catch (e) {}
      }
      // Which action (if any) already uses this key in the same workspace.
      function conflict(scope, id, key) {
        return actions(scope).find(a => a.id !== id && get(scope, a.id) === key) || null;
      }
      const MAC = navigator.platform.indexOf('Mac') >= 0;
      const NAMES = { ctrl: MAC ? '\u2318' : 'Ctrl', shift: 'Shift', alt: 'Alt', escape: 'Esc', delete: 'Del', space: 'Space', enter: 'Enter',
        arrowleft: '\u2190', arrowright: '\u2192', arrowup: '\u2191', arrowdown: '\u2193', pageup: 'PgUp', pagedown: 'PgDn', '=': '+' };
      const pretty = (k) => !k ? '' : k.split('+').map(p => NAMES[p] || p.toUpperCase()).join(' ');
      const label = (scope, id) => pretty(get(scope, id));

      // ── The listener ──
      const run = { model: {}, paint: {}, sketch: {} };
      const scopeNow = () => { const p = document.getElementById('paint-app'); return p && p.style.display !== 'none' ? 'paint' : 'model'; };

      // Is this key press meant for a form field? A slider, a tick box or a button
      // that still has the focus must not swallow Ctrl+Z.
      function typing(e) {
        const t = e.target;
        if (!t || !t.tagName) return false;
        if (t.isContentEditable || t.tagName === 'TEXTAREA') return true;
        const mod = e.ctrlKey || e.metaKey;
        if (t.tagName === 'SELECT') return !mod;
        if (t.tagName !== 'INPUT') return false;
        if (t.type === 'range') return !mod && /^(Arrow|Page|Home|End)/.test(e.key);
        if (/^(checkbox|radio|button|submit|color|file)$/.test(t.type)) return false;
        // A number that hasn't been altered: undo means the model, not the text.
        if (t.type === 'number' && mod && /^[zy]$/i.test(e.key) && !t._msTyped) return false;
        return true;
      }
      document.addEventListener('input', (e) => { if (e.isTrusted) e.target._msTyped = true; }, true);
      ['change', 'focusin'].forEach(ev => document.addEventListener(ev, (e) => { e.target._msTyped = false; }, true));

      // The window on top, if one is open. Shortcuts pause behind it; Esc shuts it.
      const topWindow = () => [...document.querySelectorAll('.mask-dialog.open, .bd-dialog.open, .fx-dialog.open, .cp-wrap.open, .ms-welcome')].pop();
      window.addEventListener('keydown', (e) => {
        if (e.defaultPrevented || e.isComposing) return;
        const win = topWindow(), escape = e.key === 'Escape';
        if (win) {
          if (!escape) return;
          const x = win.querySelector('.mask-close, .fx-dlg-close, #mw-go');
          if (x) { e.preventDefault(); x.click(); }
          return;
        }
        if (escape) {
          const pop = document.querySelector('.history-pop.open .hist-close, .color-pop.open .cp-close');
          if (pop) { e.preventDefault(); pop.click(); return; }
        }
        if (typing(e)) return;
        const scope = scopeNow();
        let act = null, fn = null;
        if (scope === 'model' && run.sketch.active && run.sketch.active()) {
          act = match('sketch', e); fn = act && run.sketch[act.id];
          // Mid-drawing, a stray letter must not throw you into another tool.
          if (!fn) { act = match('model', e); if (!act || !/^(undo|redo|save|frameSel|frameAll|panel|palette|shortcuts|history|toolSelect)$/.test(act.id)) return; }
        }
        if (!fn) { act = match(scope, e) || shifted(scope, e); fn = act && run[scope][act.id]; }
        if (!fn) return;
        if (e.repeat && !act.hold) { e.preventDefault(); return; }
        if (fn(e) !== false) e.preventDefault();
      });
      // Shift with a nudge key means a bigger step.
      function shifted(scope, e) {
        if (!e.shiftKey || !/^(Arrow|Page)/.test(e.key)) return null;
        return actions(scope).find(a => /^(nudge|raise|lower)/.test(a.id) && 'shift+' + get(scope, a.id) === eventKey(e)) || null;
      }

      window.Keys = { DEFAULTS, get, is, match, setBinding, resetAll, conflict, eventKey, pretty, label, run, scopeNow,
                      list: (scope) => actions(scope).map(a => ({ ...a, key: get(scope, a.id) })) };
    })();
