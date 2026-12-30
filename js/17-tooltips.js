
    // ── Tooltips ──────────────────────────────────────────────────────────────
    // The browser's own tooltips open outside the app, so every title is turned
    // into a data-tip, shown here in the app's style after a short hover (mouse
    // and pen only). data-k names the shortcut to show beside it.
    (function () {
      let tip = null, timer = null, target = null;
      function hide() { clearTimeout(timer); timer = null; if (tip) tip.classList.remove('show'); target = null; }
      function place(el) {
        const r = el.getBoundingClientRect();
        tip.style.left = '0px'; tip.style.top = '0px';
        const tw = tip.offsetWidth, th = tip.offsetHeight;
        let x = r.left + r.width / 2 - tw / 2, y = r.bottom + 8;
        if (y + th > innerHeight - 6) y = r.top - th - 8;
        x = Math.max(6, Math.min(innerWidth - tw - 6, x));
        tip.style.left = Math.round(x) + 'px'; tip.style.top = Math.round(y) + 'px';
      }
      function adopt(el) {
        const t = el.getAttribute('title'); if (t === null) return;
        el.removeAttribute('title');
        if (!t) return;
        el.setAttribute('data-tip', t);
        if (!el.hasAttribute('aria-label') && !el.textContent.trim()) el.setAttribute('aria-label', t);
      }
      const sweep = (n) => { if (n.nodeType !== 1) return; if (n.hasAttribute('title')) adopt(n); n.querySelectorAll('[title]').forEach(adopt); };
      new MutationObserver(list => list.forEach(m => m.type === 'attributes' ? adopt(m.target) : m.addedNodes.forEach(sweep)))
        .observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
      sweep(document.body);
      document.addEventListener('pointerover', (e) => {
        if (e.pointerType === 'touch') return;
        const el = e.target.closest && e.target.closest('[data-tip]');
        if (!el || el === target) return;
        hide(); target = el;
        timer = setTimeout(() => {
          if (!target || !document.body.contains(target)) return;
          if (!tip) { tip = document.createElement('div'); tip.className = 'ms-tip'; document.body.appendChild(tip); }
          const txt = target.getAttribute('data-tip') || '';
          const key = target.dataset.k && Keys.label(Keys.scopeNow(), target.dataset.k);
          tip.innerHTML = '';
          const span = document.createElement('span'); span.textContent = txt; tip.appendChild(span);
          if (key) { const k = document.createElement('kbd'); k.textContent = key; tip.appendChild(k); }
          place(target); tip.classList.add('show');
        }, 420);
      }, true);
      document.addEventListener('pointerout', (e) => { if (target && (!e.relatedTarget || !target.contains(e.relatedTarget))) hide(); }, true);
      ['pointerdown', 'wheel', 'keydown', 'scroll'].forEach(ev => document.addEventListener(ev, hide, true));
    })();
  