    // ── Questions, inside the app ────────────────────────────────────────────
    // Used instead of the browser's own confirm box, which opens outside the app
    // and freezes it. Resolves to true or false.
    //
    //   if (await msAsk({ title: 'Delete it?', text: '…', yes: 'Delete', danger: true })) …
    (function () {
      let last = Promise.resolve();
      function show({ title, text, yes, no, danger }) {
        return new Promise(resolve => {
          const back = document.createElement('div'), box = document.createElement('div');
          back.className = 'mask-backdrop ask-back open'; box.className = 'mask-dialog ask open';
          box.setAttribute('role', 'alertdialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title);
          const head = document.createElement('b'); head.textContent = title;
          const body = document.createElement('p'); body.textContent = text || '';
          const row = document.createElement('div'); row.className = 'ask-row';
          const btn = (label, cls, val) => { const b = document.createElement('button'); b.className = 'mini-btn ' + cls; b.textContent = label; b.onclick = () => done(val); row.appendChild(b); return b; };
          const bNo = btn(no || 'Cancel', 'ask-no', false), bYes = btn(yes || 'OK', danger ? 'ask-yes danger' : 'ask-yes primary', true);
          box.append(head, body, row);
          const before = document.activeElement;
          const keys = (e) => {
            e.stopPropagation();
            if (e.key === 'Escape') { e.preventDefault(); done(false); }
            else if (/^(Tab|ArrowLeft|ArrowRight)$/.test(e.key)) { e.preventDefault(); (document.activeElement === bYes ? bNo : bYes).focus(); }
            else if (e.key !== 'Enter' && e.key !== ' ') e.preventDefault();
          };
          function done(val) {
            window.removeEventListener('keydown', keys, true);
            back.remove(); box.remove();
            if (before && before.isConnected && before.focus) before.focus({ preventScroll: true });
            resolve(val);
          }
          back.onclick = () => done(false);
          window.addEventListener('keydown', keys, true);
          document.body.append(back, box);
          (danger ? bNo : bYes).focus();
        });
      }
      // One at a time: a second question waits for the first to be answered.
      window.msAsk = (o) => (last = last.then(() => show(o)));
    })();
