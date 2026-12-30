
    // ── Keyboard shortcuts dialog ────────────────────────────────────────────
    (function () {
      let scope = 'model', capturing = null;
      const $ = (id) => document.getElementById(id);

      function render() {
        const box = $('keys-detail'); if (!box || !window.Keys) return;
        box.innerHTML = '';
        const title = document.createElement('div');
        title.className = 'fx-detail-title';
        title.textContent = scope === 'model' ? '3D workspace' : '2D studio';
        const hint = document.createElement('div');
        hint.className = 'fx-detail-hint';
        hint.textContent = 'Click a shortcut then press the keys you want. Escape cancels, Backspace clears it.';
        box.append(title, hint);
        const row1 = (scope, a) => {
          const row = document.createElement('div');
          row.className = 'fx-row';
          const lab = document.createElement('span');
          lab.textContent = a.label;
          const btn = document.createElement('button');
          btn.className = 'mini-btn';
          btn.style.minWidth = '104px';
          const id = scope + ':' + a.id, on = capturing === id;
          btn.textContent = on ? 'Press a key…' : Keys.pretty(a.key) || '—';
          if (on) btn.classList.add('primary');
          btn.onclick = () => { capturing = on ? null : id; msg(''); render(); };
          row.append(lab, btn);
          box.appendChild(row);
        };
        Keys.list(scope).forEach(a => row1(scope, a));
        if (scope === 'model') {
          const t = document.createElement('div'); t.className = 'fx-detail-title'; t.style.marginTop = '16px'; t.textContent = 'While drawing a sketch';
          box.appendChild(t);
          Keys.list('sketch').forEach(a => row1('sketch', a));
        }
      }
      function msg(t) { const m = $('keys-msg'); if (m) m.textContent = t || ''; }

      // While the dialog is open it swallows every keystroke, so rebinding can use
      // keys that would otherwise trigger tools underneath.
      window.addEventListener('keydown', (e) => {
        const dlg = $('keys-dialog');
        if (!dlg || !dlg.classList.contains('open')) return;
        if (!capturing) {
          if (e.key === 'Escape') { e.preventDefault(); close(); }
          return;
        }
        e.preventDefault(); e.stopPropagation();
        if (e.key === 'Escape') { capturing = null; msg('Cancelled.'); render(); return; }
        if (e.key === 'Backspace') { Keys.setBinding(...capturing.split(':'), ''); capturing = null; msg('Cleared.'); render(); return; }
        // ignore lone modifier presses so a combo can be built up
        if (['Control','Meta','Shift','Alt'].includes(e.key)) return;
        const k = Keys.eventKey(e);
        const [sc, id] = capturing.split(':'), clash = Keys.conflict(sc, id, k);
        // One key, one job: whatever had it before gives it up.
        if (clash) Keys.setBinding(sc, clash.id, '');
        Keys.setBinding(sc, id, k);
        msg(clash ? 'Saved. “' + clash.label + '” no longer has a key.' : 'Saved.');
        capturing = null;
        render();
      }, true);

      window.openShortcuts = open;
      function open() {
        scope = Keys.scopeNow();
        document.querySelectorAll('#keys-tabs .fx-item').forEach(x => x.classList.toggle('sel', x.dataset.kscope === scope));
        const b = $('keys-backdrop'), d = $('keys-dialog');
        if (!b || !d) return;
        capturing = null; msg('');
        b.classList.add('open'); d.classList.add('open');
        render();
      }
      function close() {
        const b = $('keys-backdrop'), d = $('keys-dialog');
        if (b) b.classList.remove('open');
        if (d) d.classList.remove('open');
        capturing = null;
      }
      window.addEventListener('load', () => {
        const cl = $('keys-close'); if (cl) cl.onclick = close;
        const dn = $('keys-done'); if (dn) dn.onclick = close;
        const bd = $('keys-backdrop'); if (bd) bd.onclick = close;
        const rs = $('keys-reset');
        if (rs) rs.onclick = () => { Keys.resetAll(); msg('All shortcuts restored to defaults.'); render(); };
        document.querySelectorAll('#keys-tabs .fx-item').forEach(t => {
          t.onclick = () => {
            scope = t.dataset.kscope;
            document.querySelectorAll('#keys-tabs .fx-item').forEach(x => x.classList.toggle('sel', x === t));
            capturing = null; msg(''); render();
          };
        });
      });
    })();
  