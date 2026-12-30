    // ── Menus ────────────────────────────────────────────────────────────────
    // One menu bar for both workspaces. Each side hands over its list of menus:
    //
    //   { label, fn, icon, k }     a command. k is its shortcut id, so the key
    //                              shown is always the one that works
    //   { label, check: () => … }  a tick. The menu stays open when it's clicked
    //   { label, items: () => […] } a menu inside the menu
    //   { menulabel } { sep }      a heading, a line
    //   adv: true                  only shown in Advanced
    //   off: () => …               greyed out while true
    //
    // The list is read again each time a menu opens, so ticks are never stale.
    (function () {
      const ICONS = {
        import: '<path d="M12 3v12M7.5 10.5 12 15l4.5-4.5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
        export: '<path d="M12 15V3M7.5 7.5 12 3l4.5 4.5"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
        folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5Z"/>',
        save: '<path d="M5 3h11l3 3v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M7 3v5h8V3M7 21v-7h10v7"/>',
        trash: '<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>',
        undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
        redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
        history: '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><path d="M12 7v5l4 2"/>',
        selall: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3 2.2"/><path d="m8 12 3 3 5-6"/>',
        desel: '<rect x="3.5" y="3.5" width="17" height="17" rx="2" stroke-dasharray="3 2.2"/><path d="m9 9 6 6M15 9l-6 6"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        keys: '<rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h1M10.5 10h1M14.5 10h1M7 14h10"/>',
        centre: '<circle cx="12" cy="12" r="3"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4"/>',
        drop: '<path d="M12 3v11M8 10l4 4 4-4"/><path d="M3.5 19.5h17"/>',
        dup: '<rect x="8" y="8" width="12.5" height="12.5" rx="2"/><path d="M16 8V5.5A2 2 0 0 0 14 3.5H5.5a2 2 0 0 0-2 2V14a2 2 0 0 0 2 2H8"/>',
        text: '<path d="M4 6.5V4h16v2.5M12 4v16M9 20h6"/>',
        image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.8"/><path d="m21 16-5.5-5.5L5 20"/>',
        camera: '<path d="M4 7.5h3.5L9 5h6l1.5 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13" r="3.6"/>',
        qr: '<rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="14" y="3.5" width="6.5" height="6.5" rx="1"/><rect x="3.5" y="14" width="6.5" height="6.5" rx="1"/><path d="M14 14h2.5v2.5H14zM18 18h2.5v2.5H18zM14 18.5v2M18.5 14h2"/>',
        subtract: '<rect x="3" y="3" width="12" height="12" rx="2"/><path d="M15 9h4a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-4" stroke-dasharray="2.5 2"/>',
        group: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="13" width="8" height="8" rx="1.5"/><path d="M11 7h3a3 3 0 0 1 3 3v3" opacity=".6"/>',
        merge: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
        mirror: '<path d="M12 3v18" stroke-dasharray="2.5 2"/><path d="M9 7 4 17h5ZM15 7l5 10h-5Z"/>',
        layflat: '<path d="M3.5 20.5h17"/><path d="m7 16.5 5-9 5 9Z"/><path d="M12 3v2" opacity=".6"/>',
        shell: '<rect x="3.5" y="3.5" width="17" height="17" rx="3"/><rect x="7.5" y="7.5" width="9" height="9" rx="1.5"/>',
        repair: '<path d="M14.5 6.5a4 4 0 0 0-5.3 5.3L3.5 17.5l3 3 5.7-5.7a4 4 0 0 0 5.3-5.3l-2.5 2.5-2.5-.5-.5-2.5Z"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
        measure: '<rect x="2.5" y="8" width="19" height="8" rx="1.6"/><path d="M6.5 8v3M10.5 8v4.5M14.5 8v3M18.5 8v4.5"/>',
        fillet: '<path d="M4.5 20V11.5a7 7 0 0 1 7-7h8.5"/>',
        slice: '<path d="M4 8.5 12 4.5l8 4v8l-8 4-8-4Z"/><path d="M2.5 13.5 21.5 10" stroke-dasharray="2.6 2.2"/>',
        select: '<path d="M5.5 3.5 18.5 10l-5.7 1.7-2.3 5.8Z"/>',
        section: '<path d="M4 8.5 12 4.5l8 4v8l-8 4-8-4Z"/><path d="M4 12.5l8 4 8-4" fill="currentColor" fill-opacity=".25"/>',
        frame: '<path d="M3 8V4.5A1.5 1.5 0 0 1 4.5 3H8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16M8 21H4.5A1.5 1.5 0 0 1 3 19.5V16"/><rect x="8" y="8" width="8" height="8" rx="1"/>',
        cube: '<path d="M12 2.5 3.5 7v10l8.5 4.5 8.5-4.5V7Z"/><path d="M3.5 7 12 11.5 20.5 7M12 11.5v10"/>',
        display: '<circle cx="12" cy="12" r="3.5"/><path d="M2.5 12S6 5 12 5s9.5 7 9.5 7-3.5 7-9.5 7-9.5-7-9.5-7Z"/>',
        layer: '<path d="m12 3 9 5-9 5-9-5Z"/><path d="m3 13 9 5 9-5" opacity=".7"/>',
        crop: '<path d="M6 2.5V18h15.5"/><path d="M2.5 6H18v15.5"/>',
        rotate: '<path d="M20 12a8 8 0 1 1-2.3-5.7"/><path d="M20 3.5v5h-5"/>',
        flip: '<path d="M12 3v18" stroke-dasharray="2.5 2"/><path d="M8.5 7 3.5 12l5 5ZM15.5 7l5 5-5 5Z"/>',
        adjust: '<circle cx="12" cy="12" r="9"/><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18Z" fill="currentColor" fill-opacity=".35"/>',
        blur: '<circle cx="12" cy="12" r="3.5"/><circle cx="12" cy="12" r="8" stroke-dasharray="2 2.6" opacity=".6"/>',
        invert: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18Z" fill="currentColor"/>',
        zoomin: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M11 8v6M8 11h6"/>',
        zoomout: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5M8 11h6"/>',
        to3d: '<path d="M12 2.5 3.5 7v10l8.5 4.5 8.5-4.5V7Z"/><path d="M8.5 12h7M12 8.5v7" opacity=".7"/>',
        newdoc: '<path d="M6 2.5h8l4.5 4.5v13a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5v-16A1.5 1.5 0 0 1 6 2.5Z"/><path d="M14 2.5V7h4.5M11.5 11v6M8.5 14h6"/>',
        views: '<rect x="3" y="3" width="8" height="8" rx="1.3"/><rect x="13" y="3" width="8" height="8" rx="1.3"/><rect x="3" y="13" width="8" height="8" rx="1.3"/><rect x="13" y="13" width="8" height="8" rx="1.3"/>',
        sphere: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="9" ry="3.6"/><ellipse cx="12" cy="12" rx="3.6" ry="9"/>',
        cylinder: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12a7 3 0 0 0 14 0V6"/>',
        cone: '<path d="M12 3 4.5 18"/><path d="M12 3l7.5 15"/><ellipse cx="12" cy="18" rx="7.5" ry="3"/>',
        wedge: '<path d="M3 19h18L21 8 3 19Z"/><path d="M21 8 9 12l-6 7"/>',
        cut: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M8 8l12 11M8 16 20 5"/>',
        paste: '<rect x="5" y="4.5" width="14" height="16" rx="2"/><path d="M9 4.5V3h6v1.5M9 11h6M9 15h4"/>',
        intersect: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/><path d="M12 6.8a6 6 0 0 1 0 10.4 6 6 0 0 1 0-10.4Z" fill="currentColor" fill-opacity=".45"/>',
        align: '<path d="M4 3v18"/><rect x="7" y="5" width="12" height="5" rx="1"/><rect x="7" y="14" width="7" height="5" rx="1"/>',
        array: '<rect x="3" y="8" width="5" height="8" rx="1"/><rect x="9.5" y="8" width="5" height="8" rx="1"/><rect x="16" y="8" width="5" height="8" rx="1"/>',
        smooth: '<path d="M3 15c3 0 3-6 6-6s3 6 6 6 3-6 6-6"/>',
        mesh: '<path d="M12 3 3 19h18Z"/><path d="M7.5 11h9L12 19Z"/>',
        thread: '<path d="M8 3h8M9 3v18l3-1 3 1V3M9 7l6-2M9 11l6-2M9 15l6-2M9 19l6-2"/>',
        revolve: '<path d="M12 3v18" stroke-dasharray="2.5 2"/><path d="M15 6c4 1 5 3 5 6s-1 5-5 6"/><path d="M9 6C5 7 4 9 4 12s1 5 5 6" opacity=".5"/>',
        loft: '<ellipse cx="12" cy="5" rx="4" ry="1.8"/><ellipse cx="12" cy="19" rx="8" ry="2.4"/><path d="M8 5 4 19M16 5l4 14"/>',
        sketch: '<path d="M3 20.5h8.5"/><path d="M15.4 4.1a2.1 2.1 0 0 1 3 3L8.6 16.9l-4 1 1-4Z"/>',
        pushpull: '<path d="m4 13.5 8 3.5 8-3.5-8-3.5Z"/><path d="M4 13.5V18l8 3.5 8-3.5v-4.5M12 10V2.5M9.3 5.2 12 2.5l2.7 2.7"/>',
        brush: '<path d="M14.5 5.5 18 2a2.1 2.1 0 0 1 3 3l-3.5 3.5Z"/><path d="m13.5 6.5 4 4L11 17l-4 1 1-4Z"/>',
        mould: '<rect x="3" y="9.5" width="7.5" height="11.5" rx="1.4"/><rect x="13.5" y="9.5" width="7.5" height="11.5" rx="1.4"/><path d="M8.5 3h7l-2.3 4h-2.4Z"/>',
        check: '<path d="m9 11.5 3 3 8-8.5"/><path d="M20 12v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9"/>',
        panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
        magnet: '<path d="M5 4h4v8a3 3 0 0 0 6 0V4h4v8a7 7 0 0 1-14 0ZM5 8h4M15 8h4"/>',
        mask: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="12" cy="12" r="4.5" fill="currentColor" fill-opacity=".4"/>',
        up: '<path d="M12 20V5M6 11l6-6 6 6"/>',
        down: '<path d="M12 4v15M6 13l6 6 6-6"/>',
        warp: '<path d="M4 5c5 3 11-3 16 0v14c-5-3-11 3-16 0Z"/><path d="M4 12c5 3 11-3 16 0M12 5v14" opacity=".6"/>',
        help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9a2.8 2.8 0 0 1 5.4 1c0 1.9-2.6 2.5-2.6 2.5M12 17h.01"/>',
        reset: '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/>'
      };
      const icon = (k) => ICONS[k] ? '<svg class="mi-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' + ICONS[k] + '</svg>'
        : (k && k[0] === '<' ? k : '<span class="mi-ic"></span>');
      const TICK = '<svg class="mi-tick" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>';
      const simple = () => document.body.classList.contains('ms-simple');
      const phone = () => innerWidth <= 700;
      const bars = {};                      // scope -> its menus
      let open = null;                      // { drop, btn } of the menu that is showing

      const kids = (it) => typeof it.items === 'function' ? it.items() : it.items;
      // Leave out what Simple hides, then any heading or line left with nothing under it.
      function visible(items) {
        const list = items.filter(it => it && !(it.adv && simple()));
        return list.filter((it, i) => {
          if (it.menulabel) return list[i + 1] && !list[i + 1].sep && !list[i + 1].menulabel;
          if (it.sep) return i > 0 && list.slice(i + 1).some((x, j, a) => !x.sep && !(x.menulabel && (!a[j + 1] || a[j + 1].sep || a[j + 1].menulabel))) && !list[i - 1].sep;
          return true;
        });
      }

      function close() {
        if (!open) return;
        open.btn.classList.remove('open'); open.btn.setAttribute('aria-expanded', 'false');
        open.drop.classList.remove('open'); open.drop.innerHTML = '';
        open = null;
      }
      function refresh() {
        if (open) open.drop.querySelectorAll('.menu-item').forEach(b => {
          if (b._it.check) { const on = !!b._it.check(); b.classList.toggle('on', on); b.setAttribute('aria-checked', on); }
          b.disabled = !!(b._it.off && b._it.off());
        });
      }
      function rows(items, scope) {
        const out = document.createDocumentFragment();
        visible(items).forEach(it => {
          if (it.sep || it.menulabel) {
            const d = document.createElement('div'); d.className = it.sep ? 'menu-sep' : 'menu-label';
            if (it.menulabel) d.textContent = it.menulabel;
            out.appendChild(d); return;
          }
          const b = document.createElement('button');
          b.className = 'menu-item' + (it.items ? ' has-sub' : ''); b._it = it; b.tabIndex = -1;
          b.setAttribute('role', it.check ? 'menuitemcheckbox' : 'menuitem');
          b.innerHTML = (it.check ? TICK : icon(it.icon)) + '<span class="mi-text"></span>';
          b.querySelector('.mi-text').textContent = it.label;
          const key = it.k && window.Keys && Keys.label(scope, it.k);
          if (key) { const k = document.createElement('span'); k.className = 'mi-key'; k.textContent = key; b.appendChild(k); }
          if (it.items) {
            b.setAttribute('aria-haspopup', 'true');
            b.insertAdjacentHTML('beforeend', '<svg class="mi-more" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>');
            const sub = document.createElement('div'); sub.className = 'menu-sub'; sub.setAttribute('role', 'menu');
            b._sub = sub; b._fill = () => { sub.innerHTML = ''; sub.appendChild(rows(kids(it), scope)); };
            b.onclick = () => showSub(b, !(phone() && sub.classList.contains('open')));
            b.onpointerenter = (e) => { if (e.pointerType === 'mouse' && !phone()) showSub(b, true); };
            out.append(b, sub); return;
          }
          b.onclick = () => {
            if (!it.check) close();
            try { it.fn(); } catch (e) { console.error(e); }
            if (it.check) refresh();
          };
          b.onpointerenter = (e) => { if (e.pointerType === 'mouse' && !phone() && !b.closest('.menu-sub')) shutSubs(b.parentElement); };
          out.appendChild(b);
        });
        return out;
      }
      const shutSubs = (within) => within.querySelectorAll('.menu-sub.open').forEach(s => { s.classList.remove('open'); s.previousElementSibling.classList.remove('open'); });
      function showSub(b, on) {
        shutSubs(b.parentElement);
        if (!on) return;
        b._fill(); b._sub.classList.add('open'); b.classList.add('open'); refresh();
        const s = b._sub.style; s.left = s.top = s.maxHeight = '';
        if (phone()) return;                // unfolds in place
        const r = b.getBoundingClientRect(), w = b._sub.offsetWidth;
        s.maxHeight = (innerHeight - 16) + 'px';
        s.left = (r.right + w + 6 < innerWidth ? r.right + 2 : Math.max(8, r.left - w - 2)) + 'px';
        s.top = Math.max(8, Math.min(r.top - 5, innerHeight - b._sub.offsetHeight - 8)) + 'px';
      }
      function show(btn, focus) {
        close();
        const drop = btn.nextElementSibling;
        drop.appendChild(rows(kids(btn._menu), btn._scope));
        drop.classList.add('open'); btn.classList.add('open'); btn.setAttribute('aria-expanded', 'true');
        open = { btn, drop }; refresh();
        drop.style.marginLeft = drop.style.maxHeight = '';
        const r = drop.getBoundingClientRect();
        drop.style.maxHeight = (innerHeight - r.top - 10) + 'px';
        if (!phone() && r.right > innerWidth - 8) drop.style.marginLeft = (innerWidth - 8 - r.right) + 'px';
        if (focus) { const f = drop.querySelector('.menu-item:not(:disabled)'); if (f) f.focus(); }
      }

      function build(barId, scope, menus) {
        bars[scope] = menus;
        const bar = document.getElementById(barId); if (!bar) return;
        bar.innerHTML = ''; bar.setAttribute('role', 'menubar');
        menus.forEach(m => {
          const wrap = document.createElement('div'), btn = document.createElement('button'), drop = document.createElement('div');
          wrap.style.position = 'relative';
          btn.className = 'menu-btn'; btn.textContent = m.name; btn._menu = m; btn._scope = scope;
          btn.setAttribute('aria-haspopup', 'true'); btn.setAttribute('aria-expanded', 'false');
          drop.className = 'menu-drop'; drop.setAttribute('role', 'menu');
          btn.onclick = () => btn.classList.contains('open') ? close() : show(btn);
          // With a menu open, moving along the bar switches menus
          btn.onpointerenter = (e) => { if (e.pointerType === 'mouse' && open && open.btn !== btn) show(btn); };
          wrap.append(btn, drop); bar.appendChild(wrap);
        });
      }

      document.addEventListener('pointerdown', (e) => { if (open && !e.target.closest('.menubar')) close(); }, true);
      // Only a real change of width: showing a panel also announces a resize.
      let wide = innerWidth;
      window.addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; if (!phone()) close(); } });
      window.addEventListener('keydown', (e) => {
        if (!open) return;
        const at = document.activeElement, inMenu = open.drop.contains(at), list = inMenu ? at.parentElement : open.drop;
        const items = [...list.children].filter(x => x.classList.contains('menu-item') && !x.disabled), i = items.indexOf(at);
        const go = (n) => { const b = items[(n + items.length) % items.length]; if (b) b.focus(); };
        const next = (d) => { const all = [...open.btn.closest('.menubar').querySelectorAll('.menu-btn')]; show(all[(all.indexOf(open.btn) + d + all.length) % all.length], true); };
        if (e.key === 'Escape') { const b = open.btn; close(); b.blur(); }
        else if (e.key === 'ArrowDown') go(i + 1);
        else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1);
        else if (e.key === 'ArrowRight') { if (at._sub) { showSub(at, true); const f = at._sub.querySelector('.menu-item'); if (f) f.focus(); } else next(1); }
        else if (e.key === 'ArrowLeft') { if (list.classList.contains('menu-sub')) { list.previousElementSibling.focus(); shutSubs(list.parentElement); } else next(-1); }
        else if ((e.key === 'Enter' || e.key === ' ') && inMenu) at.click();
        else if (e.ctrlKey || e.metaKey) { close(); return; }
        else return;
        e.preventDefault(); e.stopPropagation();
      }, true);

      // Every command as a flat list, for the search box.
      function list(scope) {
        const out = [];
        const walk = (items, where, adv) => {
          let group = '';
          items.forEach(it => {
            if (!it) return;
            if (it.sep) { group = ''; return; }
            if (it.menulabel) { group = it.menulabel; return; }
            const a = adv || !!it.adv;
            if (it.items) { walk(kids(it), where + ' \u203a ' + it.label, a); return; }
            out.push({ label: it.label, find: it.find || '', where: where + (group ? ' \u203a ' + group : ''), key: it.k ? Keys.label(scope, it.k) : '', adv: a && simple(), run: it.fn, on: it.check && it.check() });
          });
        };
        (bars[scope] || []).forEach(m => walk(kids(m), m.name, false));
        return out;
      }
      window.msMenus = { build, list, close, icon };
    })();
