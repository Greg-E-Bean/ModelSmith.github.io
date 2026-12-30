
    // ── Simple / Advanced mode ────────────────────────────────────────────────
    // Simple shows the everyday tools with plain labels; Advanced shows all of
    // them. It only hides things — every command still works the same, is still
    // reachable from Command search, and its keyboard shortcut still works.
    (function () {
      const KEY = 'modelsmith_uimode_v1';
      const SEEN = 'modelsmith_welcome_v1';
      const ADV_TOOLS_3D = ['sculpt'];
      const ADV_TOOLS_2D = msPaintTools.adv;

      const svgOf = (k) => msMenus.icon(k);

      function mode() { try { return localStorage.getItem(KEY) || 'simple'; } catch (e) { return 'simple'; } }
      function apply(m) {
        document.body.classList.toggle('ms-simple', m === 'simple');
        document.body.classList.toggle('ms-advanced', m !== 'simple');
        document.querySelectorAll('#ui-mode button').forEach(b => b.classList.toggle('active', b.dataset.ui === m));
        // leaving an Advanced-only tool active in Simple would strand the user
        if (m === 'simple') {
          const a = document.querySelector('#tool-rail button[data-tool].active');
          if (a && ADV_TOOLS_3D.includes(a.dataset.tool)) { const s = document.getElementById('tool-select'); if (s) s.click(); }
        }
      }
      function set(m) {
        try { localStorage.setItem(KEY, m); } catch (e) {}
        apply(m);
        const msg = m === 'simple' ? 'Simple mode — the everyday tools. Switch to Advanced any time for everything.' : 'Advanced mode — every tool and option is shown.';
        ['bld-banner', 'paint-banner'].forEach(id => {
          const el = document.getElementById(id); if (!el || el.offsetParent === null) return;
          el.textContent = msg; el.classList.add('show');
          clearTimeout(el._uiT); el._uiT = setTimeout(() => el.classList.remove('show'), 3200);
        });
      }
      window.msUIMode = { get: mode, set };

      function welcome() {
        let seen = false; try { seen = !!localStorage.getItem(SEEN); } catch (e) {}
        if (seen) return;
        const w = document.createElement('div');
        w.className = 'ms-welcome';
        w.innerHTML = '<div class="mw-backdrop"></div><div class="mw-card" role="dialog" aria-label="Welcome">' +
          '<div class="mw-head"><div class="mw-logo">' + svgOf('cube').replace('mi-ic', '') + '</div><div><b>Welcome to ModelSmith</b><span>Design 3D-printed parts and prepare artwork, all offline.</span></div></div>' +
          '<div class="mw-spaces"><div><i>' + svgOf('cube').replace('mi-ic', '') + '</i><b>3D workspace</b><span>Shapes, scans, cuts, rounding and export for printing.</span></div>' +
          '<div><i>' + svgOf('image').replace('mi-ic', '') + '</i><b>2D studio</b><span>Paint, layers and filters — and send artwork to 3D.</span></div></div>' +
          '<div class="mw-q">How would you like to start?</div>' +
          '<div class="mw-modes"><button data-pick="simple" class="on"><b>Simple</b><span>The everyday tools, with labels. Best if you are new.</span></button>' +
          '<button data-pick="advanced"><b>Advanced</b><span>Every tool, option and panel.</span></button></div>' +
          '<div class="mw-foot"><span>You can switch at any time — top bar, or press <kbd>Ctrl K</kbd> to search every command.</span><button class="mini-btn primary" id="mw-go">Get started</button></div></div>';
        document.body.appendChild(w);
        let pick = 'simple';
        w.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { pick = b.dataset.pick; w.querySelectorAll('[data-pick]').forEach(x => x.classList.toggle('on', x === b)); });
        const done = () => { try { localStorage.setItem(SEEN, '1'); } catch (e) {} set(pick); w.remove(); };
        w.querySelector('#mw-go').onclick = done;
        w.querySelector('.mw-backdrop').onclick = done;
        requestAnimationFrame(() => w.classList.add('open'));
      }

      function init() {
        const actions = document.querySelector('.header-actions');
        if (actions && !document.getElementById('ui-mode')) {
          const t = document.createElement('div');
          t.className = 'ui-mode'; t.id = 'ui-mode';
          t.innerHTML = '<button data-ui="simple" data-tip="Simple — the everyday tools, with labels">Simple</button><button data-ui="advanced" data-tip="Advanced — every tool and option">Advanced</button>';
          // (hidden on a small screen, where the View menu has it instead)
          actions.insertBefore(t, actions.firstChild);
          t.querySelectorAll('button').forEach(b => b.onclick = () => set(b.dataset.ui));
        }
        ADV_TOOLS_3D.forEach(tl => { const b = document.getElementById('tool-' + tl); if (b) b.classList.add('rail-adv'); });
        const style = document.createElement('style');
        style.textContent = ADV_TOOLS_2D.map(t => `body.ms-simple .rail-fly-btn[data-ptool="${t}"]`).join(',') + '{display:none!important}';
        document.head.appendChild(style);
        apply(mode());
        setTimeout(welcome, 900);
      }
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
    })();
  