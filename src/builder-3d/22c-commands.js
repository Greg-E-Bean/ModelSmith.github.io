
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
